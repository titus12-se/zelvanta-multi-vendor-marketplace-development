import { and, eq, sql } from "drizzle-orm";
import { assertRealDatabaseForFinancialOp, db } from "@/db";
import {
  auditLogs,
  checkouts,
  deliveryTracking,
  orderItems,
  orders,
  payments,
  products,
} from "@/db/schema";
import { getPesapalTransaction } from "@/lib/payments/pesapal";
import {
  amountsEqual,
  canTransitionPaymentState,
  recordOnlinePaymentVerified,
  recordOrderRefundReversal,
  type PaymentState,
} from "@/lib/payments/ledger";

export async function reconcilePesapal(trackingId: string, expectedCheckoutNumber?: string) {
  assertRealDatabaseForFinancialOp("pesapal_reconciliation");
  const [record] = await db
    .select({ payment: payments, checkout: checkouts })
    .from(payments)
    .innerJoin(checkouts, eq(payments.checkoutId, checkouts.id))
    .where(and(eq(payments.provider, "pesapal"), eq(payments.providerReference, trackingId)))
    .limit(1);

  if (!record) return { ok: false as const, state: "not_found", message: "Payment reference was not found." };
  if (expectedCheckoutNumber && expectedCheckoutNumber !== record.checkout.checkoutNumber) {
    return { ok: false as const, state: "mismatch", message: "Checkout reference does not match." };
  }

  const provider = await getPesapalTransaction(trackingId);
  if (
    provider.order_tracking_id !== trackingId ||
    provider.merchant_reference !== record.checkout.checkoutNumber
  ) {
    await db.insert(auditLogs).values({
      actorId: record.checkout.buyerId,
      action: "payment.reference_mismatch",
      targetType: "checkout",
      targetId: record.checkout.id,
      details: { provider: "pesapal" },
    });
    return { ok: false as const, state: "mismatch", message: "The provider reference did not match our checkout." };
  }

  if (
    provider.amount === undefined ||
    !Number.isFinite(Number(provider.amount)) ||
    Number(provider.amount) <= 0 ||
    !amountsEqual(provider.amount, record.checkout.amount) ||
    provider.currency?.toUpperCase() !== "UGX"
  ) {
    await db.insert(auditLogs).values({
      actorId: record.checkout.buyerId,
      action: "payment.amount_currency_mismatch",
      targetType: "checkout",
      targetId: record.checkout.id,
      details: {
        expectedCurrency: "UGX",
        receivedCurrency: provider.currency ?? null,
      },
    });
    return { ok: false as const, state: "mismatch", message: "Payment amount or currency needs manual reconciliation." };
  }

  const statusCode = Number(provider.status_code);
  if (!Number.isInteger(statusCode) || ![1, 2, 3].includes(statusCode)) {
    return {
      ok: true as const,
      state: "pending",
      message: "Payment is not complete yet. We will check again when the provider notifies us.",
    };
  }

  const nextState: PaymentState = statusCode === 1 ? "paid" : statusCode === 3 ? "refunded" : "failed";

  const outcome = await db.transaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, record.payment.id))
      .for("update")
      .limit(1);
    const [checkout] = await tx
      .select()
      .from(checkouts)
      .where(eq(checkouts.id, record.checkout.id))
      .for("update")
      .limit(1);
    if (!payment || !checkout) return "not_found";

    // Strict idempotency & state-machine enforcement: terminal states cannot revert.
    if (payment.status === nextState) return nextState;
    if (!canTransitionPaymentState(payment.status, nextState)) {
      await tx.insert(auditLogs).values({
        actorId: checkout.buyerId,
        action: "payment.invalid_state_transition",
        targetType: "checkout",
        targetId: checkout.id,
        details: { from: payment.status, to: nextState, provider: "pesapal" },
      });
      return payment.status;
    }

    const checkoutOrders = await tx
      .select()
      .from(orders)
      .where(eq(orders.checkoutId, checkout.id))
      .for("update");

    const verifiedPayload = {
      statusCode,
      status: provider.payment_status_description ?? null,
      confirmationCode: provider.confirmation_code ?? null,
    };

    await tx
      .update(payments)
      .set({ status: nextState, verifiedAt: new Date(), providerPayload: verifiedPayload })
      .where(eq(payments.id, payment.id));

    if (nextState === "paid") {
      await tx.update(checkouts).set({ paymentState: "paid" }).where(eq(checkouts.id, checkout.id));
      for (const order of checkoutOrders) {
        if (order.status === "pending_payment") {
          await tx
            .update(orders)
            .set({
              status: "confirmed",
              paymentState: "paid",
              confirmedAt: order.confirmedAt ?? new Date(),
              updatedAt: new Date(),
            })
            .where(eq(orders.id, order.id));
          await tx.insert(deliveryTracking).values({
            orderId: order.id,
            status: "payment_verified",
            message: "Payment confirmed by Pesapal server-side transaction verification.",
          });
        }
        await recordOnlinePaymentVerified(tx, order, "Pesapal");
      }
      await tx.insert(auditLogs).values({
        actorId: checkout.buyerId,
        action: "payment.verified",
        targetType: "checkout",
        targetId: checkout.id,
        details: { provider: "pesapal", orderCount: checkoutOrders.length },
      });
      return "paid";
    }

    if (nextState === "failed") {
      for (const order of checkoutOrders) {
        if (order.status !== "pending_payment") continue;
        const [cancelled] = await tx
          .update(orders)
          .set({ status: "cancelled", paymentState: "failed", updatedAt: new Date() })
          .where(and(eq(orders.id, order.id), eq(orders.status, "pending_payment")))
          .returning({ id: orders.id });
        if (!cancelled) continue;
        const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
        for (const line of lines) {
          if (line.productId) {
            await tx
              .update(products)
              .set({ stock: sql`${products.stock} + ${line.quantity}`, updatedAt: new Date() })
              .where(eq(products.id, line.productId));
          }
        }
      }
      await tx.update(checkouts).set({ paymentState: "failed" }).where(eq(checkouts.id, checkout.id));
      await tx.insert(auditLogs).values({
        actorId: checkout.buyerId,
        action: "payment.failed",
        targetType: "checkout",
        targetId: checkout.id,
        details: { provider: "pesapal" },
      });
      return "failed";
    }

    await tx.update(checkouts).set({ paymentState: "refunded" }).where(eq(checkouts.id, checkout.id));
    await tx
      .update(orders)
      .set({ status: "refunded", paymentState: "refunded", updatedAt: new Date() })
      .where(eq(orders.checkoutId, checkout.id));

    for (const order of checkoutOrders) {
      if (order.paymentState !== "paid" && payment.status !== "paid") continue;
      await recordOrderRefundReversal(tx, order, "Pesapal reported a transaction reversal.");
    }

    await tx.insert(auditLogs).values({
      actorId: checkout.buyerId,
      action: "payment.reversed",
      targetType: "checkout",
      targetId: checkout.id,
      details: { provider: "pesapal", statusCode },
    });
    return "refunded";
  });

  return {
    ok: outcome !== "not_found",
    state: outcome,
    message:
      outcome === "paid"
        ? "Payment verified."
        : outcome === "failed"
          ? "Provider confirmed the payment failed."
          : outcome === "refunded"
            ? "Provider reported a reversal; records were updated."
            : "Payment status updated.",
  };
}
