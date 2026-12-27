import { and, eq, sql } from "drizzle-orm";
import type { db as appDb } from "@/db";
import {
  auditLogs,
  checkouts,
  ledgerEntries,
  orders,
  payments,
  payoutRequests,
  sellerBalances,
} from "@/db/schema";

export type DbOrTx = Pick<typeof appDb, "select" | "insert" | "update" | "delete">;

export const DEFAULT_COMMISSION_PERCENT = 6;
export const MIN_COMMISSION_PERCENT = 0;
export const MAX_COMMISSION_PERCENT = 20;

export type PaymentState = "pending" | "paid" | "failed" | "refunded" | "cancelled";

const ALLOWED_PAYMENT_TRANSITIONS: Record<PaymentState, ReadonlyArray<PaymentState>> = {
  pending: ["pending", "paid", "failed", "refunded", "cancelled"],
  paid: ["paid", "refunded"],
  failed: ["failed"],
  refunded: ["refunded"],
  cancelled: ["cancelled"],
};

export function canTransitionPaymentState(from: PaymentState, to: PaymentState): boolean {
  return ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

/**
 * Converts a decimal currency value to integer minor units (1/100th of UGX)
 * so arithmetic and equality checks avoid floating-point drift.
 */
export function toMinorUnits(value: string | number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error("Invalid monetary amount.");
  }
  return Math.round((numeric + Number.EPSILON) * 100);
}

export function fromMinorUnits(minor: number): string {
  if (!Number.isSafeInteger(minor)) {
    throw new Error("Monetary calculation exceeded safe precision.");
  }
  return (minor / 100).toFixed(2);
}

export function amountsEqual(a: string | number, b: string | number): boolean {
  try {
    return toMinorUnits(a) === toMinorUnits(b);
  } catch {
    return false;
  }
}

export function normalizeCommissionPercent(raw: unknown): number {
  const value =
    typeof raw === "number"
      ? raw
      : typeof raw === "object" && raw !== null && "percent" in raw
        ? Number((raw as { percent?: unknown }).percent)
        : NaN;
  if (!Number.isFinite(value)) return DEFAULT_COMMISSION_PERCENT;
  return Math.max(MIN_COMMISSION_PERCENT, Math.min(value, MAX_COMMISSION_PERCENT));
}

/**
 * Calculates platform commission and seller earnings using integer minor units,
 * guaranteeing commissionMinor + sellerEarningsMinor === subtotalMinor.
 */
export function calculateCommission(
  subtotal: string | number,
  commissionPercent: number = DEFAULT_COMMISSION_PERCENT
): {
  subtotal: string;
  commissionAmount: string;
  sellerEarnings: string;
  commissionPercent: number;
  subtotalMinor: number;
  commissionMinor: number;
  sellerEarningsMinor: number;
} {
  const safePercent = normalizeCommissionPercent(commissionPercent);
  const subtotalMinor = toMinorUnits(subtotal);
  if (subtotalMinor < 0) {
    throw new Error("Order subtotal cannot be negative.");
  }
  const commissionMinor = Math.round((subtotalMinor * safePercent) / 100);
  const sellerEarningsMinor = subtotalMinor - commissionMinor;

  return {
    subtotal: fromMinorUnits(subtotalMinor),
    commissionAmount: fromMinorUnits(commissionMinor),
    sellerEarnings: fromMinorUnits(sellerEarningsMinor),
    commissionPercent: safePercent,
    subtotalMinor,
    commissionMinor,
    sellerEarningsMinor,
  };
}

/**
 * Credits seller pending balance and records sale + commission ledger entries
 * when an online payment is verified by the provider. Safe under replay.
 */
export async function recordOnlinePaymentVerified(
  tx: DbOrTx,
  order: {
    id: string;
    sellerId: string;
    commissionAmount: string;
    sellerEarnings: string;
  },
  providerLabel = "Pesapal"
): Promise<{ credited: boolean }> {
  const saleRef = `sale:${order.id}`;
  const commissionRef = `commission:${order.id}`;

  const insertedSale = await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "sale",
      amount: fromMinorUnits(toMinorUnits(order.sellerEarnings)),
      currency: "UGX",
      description: `Net seller earnings pending fulfilment (${providerLabel} verified).`,
      reference: saleRef,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference })
    .returning({ id: ledgerEntries.id });

  await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "commission",
      amount: fromMinorUnits(toMinorUnits(order.commissionAmount)),
      currency: "UGX",
      description: `Platform commission recorded (${providerLabel} verified).`,
      reference: commissionRef,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference });

  if (!insertedSale.length) {
    return { credited: false };
  }

  const earningsAmount = fromMinorUnits(toMinorUnits(order.sellerEarnings));
  await tx
    .insert(sellerBalances)
    .values({ sellerId: order.sellerId, pending: earningsAmount, available: "0.00", paidOut: "0.00" })
    .onConflictDoUpdate({
      target: sellerBalances.sellerId,
      set: {
        pending: sql`${sellerBalances.pending} + ${earningsAmount}::numeric`,
        updatedAt: new Date(),
      },
    });

  return { credited: true };
}

/**
 * Moves a paid online order's earnings from pending to available when fulfilled.
 * Uses SELECT ... FOR UPDATE on the order row and an idempotent release reference.
 */
export async function releaseOrderEarningsToAvailable(
  tx: DbOrTx,
  orderId: string
): Promise<{ released: boolean; reason?: string }> {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .for("update")
    .limit(1);

  if (!order) return { released: false, reason: "order_not_found" };
  if (order.paymentState !== "paid") return { released: false, reason: "not_paid" };
  if (order.method === "cash_on_delivery") return { released: false, reason: "cod_settled_separately" };
  if (order.completedAt) return { released: false, reason: "already_completed" };

  const earningsAmount = fromMinorUnits(toMinorUnits(order.sellerEarnings));
  const releaseRef = `release:${order.id}`;

  const [releaseMarker] = await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "adjustment",
      amount: "0.00",
      currency: "UGX",
      description: `Pending earnings of UGX ${earningsAmount} released to available balance.`,
      reference: releaseRef,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference })
    .returning({ id: ledgerEntries.id });

  if (!releaseMarker) {
    return { released: false, reason: "already_released" };
  }

  await tx
    .update(orders)
    .set({ status: "completed", completedAt: new Date(), updatedAt: new Date() })
    .where(eq(orders.id, order.id));

  await tx
    .insert(sellerBalances)
    .values({ sellerId: order.sellerId, pending: "0.00", available: earningsAmount, paidOut: "0.00" })
    .onConflictDoUpdate({
      target: sellerBalances.sellerId,
      set: {
        pending: sql`GREATEST(0, ${sellerBalances.pending} - ${earningsAmount}::numeric)`,
        available: sql`${sellerBalances.available} + ${earningsAmount}::numeric`,
        updatedAt: new Date(),
      },
    });

  return { released: true };
}

/**
 * Reverses seller earnings and commission ledger entries for a refunded order.
 * Deducts from `available` if already released/completed, or from `pending` otherwise.
 */
export async function recordOrderRefundReversal(
  tx: DbOrTx,
  order: {
    id: string;
    sellerId: string;
    commissionAmount: string;
    sellerEarnings: string;
    completedAt: Date | null;
    method: string;
  },
  reason = "Payment reversed by provider."
): Promise<{ reversed: boolean; bucket?: "pending" | "available" }> {
  const saleRef = `reversal-sale:${order.id}`;
  const commissionRef = `reversal-commission:${order.id}`;
  const earningsMinor = toMinorUnits(order.sellerEarnings);
  const commissionMinor = toMinorUnits(order.commissionAmount);
  const negEarnings = fromMinorUnits(-earningsMinor);
  const negCommission = fromMinorUnits(-commissionMinor);
  const posEarnings = fromMinorUnits(earningsMinor);

  const insertedReversal = await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "refund",
      amount: negEarnings,
      currency: "UGX",
      description: `Seller earnings reversed. ${reason}`,
      reference: saleRef,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference })
    .returning({ id: ledgerEntries.id });

  await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "refund",
      amount: negCommission,
      currency: "UGX",
      description: `Platform commission reversed. ${reason}`,
      reference: commissionRef,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference });

  if (!insertedReversal.length) {
    return { reversed: false };
  }

  // Only online payments held by the platform move through pending -> available.
  if (order.method === "cash_on_delivery") {
    const codRows = await tx
      .select({ providerPayload: payments.providerPayload })
      .from(payments)
      .where(and(eq(payments.orderId, order.id), eq(payments.provider, "cash_on_delivery")))
      .limit(1);
    const collector =
      (codRows[0]?.providerPayload as { collector?: unknown } | null)?.collector === "platform"
        ? "platform"
        : "seller";
    const balanceDelta = collector === "platform" ? negEarnings : fromMinorUnits(commissionMinor);
    await tx
      .insert(sellerBalances)
      .values({ sellerId: order.sellerId, pending: "0.00", available: balanceDelta, paidOut: "0.00" })
      .onConflictDoUpdate({
        target: sellerBalances.sellerId,
        set: {
          available: sql`${sellerBalances.available} + ${balanceDelta}::numeric`,
          updatedAt: new Date(),
        },
      });
    return { reversed: true, bucket: "available" };
  }

  const bucket: "pending" | "available" = order.completedAt ? "available" : "pending";
  await tx
    .insert(sellerBalances)
    .values({
      sellerId: order.sellerId,
      pending: bucket === "pending" ? negEarnings : "0.00",
      available: bucket === "available" ? negEarnings : "0.00",
      paidOut: "0.00",
    })
    .onConflictDoUpdate({
      target: sellerBalances.sellerId,
      set:
        bucket === "available"
          ? {
              available: sql`${sellerBalances.available} - ${posEarnings}::numeric`,
              updatedAt: new Date(),
            }
          : {
              pending: sql`${sellerBalances.pending} - ${posEarnings}::numeric`,
              updatedAt: new Date(),
            },
    });

  return { reversed: true, bucket };
}

/**
 * Records explicit cash-on-delivery collection inside a row-locked transaction.
 * When the seller collects cash directly, the seller owes platform commission
 * (`available -= commissionAmount`). When the platform collects cash, seller
 * receives `available += sellerEarnings`.
 */
export async function recordCodCollection(
  tx: DbOrTx,
  input: {
    orderId: string;
    actorId: string;
    collector?: "seller" | "platform";
    note?: string;
  }
): Promise<{ ok: boolean; alreadyPaid?: boolean; error?: string }> {
  const collector = input.collector ?? "seller";
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, input.orderId))
    .for("update")
    .limit(1);

  if (!order) return { ok: false, error: "Order not found." };
  if (order.method !== "cash_on_delivery") {
    return { ok: false, error: "Order is not a cash-on-delivery order." };
  }
  if (order.status === "cancelled" || order.status === "refunded") {
    return { ok: false, error: "Cannot record cash collection on a cancelled or refunded order." };
  }
  if (order.paymentState === "paid") {
    return { ok: true, alreadyPaid: true };
  }

  const now = new Date();
  const earningsAmount = fromMinorUnits(toMinorUnits(order.sellerEarnings));
  const commissionAmount = fromMinorUnits(toMinorUnits(order.commissionAmount));

  await tx
    .update(payments)
    .set({ status: "paid", verifiedAt: now, providerPayload: { collector, note: input.note ?? null } })
    .where(and(eq(payments.orderId, order.id), eq(payments.provider, "cash_on_delivery")));

  await tx
    .update(orders)
    .set({ paymentState: "paid", confirmedAt: order.confirmedAt ?? now, updatedAt: now })
    .where(eq(orders.id, order.id));

  // Mark the parent checkout paid only when every seller order in it is paid.
  const siblingOrders = await tx
    .select({ id: orders.id, paymentState: orders.paymentState })
    .from(orders)
    .where(eq(orders.checkoutId, order.checkoutId))
    .for("update");
  const allPaid = siblingOrders.every((row) => row.id === order.id || row.paymentState === "paid");
  if (allPaid) {
    await tx.update(checkouts).set({ paymentState: "paid" }).where(eq(checkouts.id, order.checkoutId));
  }

  const insertedSale = await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "sale",
      amount: earningsAmount,
      currency: "UGX",
      description:
        collector === "seller"
          ? "Cash on delivery collected directly by seller."
          : "Cash on delivery collected by platform.",
      reference: `sale:${order.id}`,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference })
    .returning({ id: ledgerEntries.id });

  await tx
    .insert(ledgerEntries)
    .values({
      sellerId: order.sellerId,
      orderId: order.id,
      kind: "commission",
      amount: commissionAmount,
      currency: "UGX",
      description: `Platform commission for cash-on-delivery order (${collector} collected).`,
      reference: `commission:${order.id}`,
    })
    .onConflictDoNothing({ target: ledgerEntries.reference });

  if (insertedSale.length) {
    const balanceDelta =
      collector === "seller"
        ? fromMinorUnits(-toMinorUnits(order.commissionAmount))
        : earningsAmount;
    await tx
      .insert(sellerBalances)
      .values({ sellerId: order.sellerId, pending: "0.00", available: balanceDelta, paidOut: "0.00" })
      .onConflictDoUpdate({
        target: sellerBalances.sellerId,
        set: {
          available: sql`${sellerBalances.available} + ${balanceDelta}::numeric`,
          updatedAt: now,
        },
      });
  }

  await tx.insert(auditLogs).values({
    actorId: input.actorId,
    action: "payment.cod_collected",
    targetType: "order",
    targetId: order.id,
    details: { collector, commissionAmount, earningsAmount },
  });

  return { ok: true };
}

/**
 * Reserves a seller payout request atomically from `available` balance.
 */
export async function requestSellerPayout(
  tx: DbOrTx,
  input: { sellerId: string; amount: string | number; reference: string; actorId: string }
): Promise<{ ok: boolean; requestId?: string; error?: string }> {
  let amountMinor: number;
  try {
    amountMinor = toMinorUnits(input.amount);
  } catch {
    return { ok: false, error: "Invalid payout amount." };
  }
  if (amountMinor <= 0) return { ok: false, error: "Payout amount must be greater than zero." };
  if (!input.reference || input.reference.length > 100) {
    return { ok: false, error: "A unique payout reference is required." };
  }

  const [balance] = await tx
    .select()
    .from(sellerBalances)
    .where(eq(sellerBalances.sellerId, input.sellerId))
    .for("update")
    .limit(1);

  const availableMinor = balance ? toMinorUnits(balance.available) : 0;
  if (amountMinor > availableMinor) {
    return { ok: false, error: "Requested payout exceeds available seller balance." };
  }

  const amountStr = fromMinorUnits(amountMinor);
  const [created] = await tx
    .insert(payoutRequests)
    .values({
      sellerId: input.sellerId,
      amount: amountStr,
      status: "requested",
      reference: input.reference,
    })
    .onConflictDoNothing({ target: payoutRequests.reference })
    .returning({ id: payoutRequests.id });

  if (!created) {
    return { ok: false, error: "Duplicate payout reference." };
  }

  await tx
    .update(sellerBalances)
    .set({
      available: sql`${sellerBalances.available} - ${amountStr}::numeric`,
      updatedAt: new Date(),
    })
    .where(eq(sellerBalances.sellerId, input.sellerId));

  await tx.insert(auditLogs).values({
    actorId: input.actorId,
    action: "payout.requested",
    targetType: "payout_request",
    targetId: created.id,
    details: { sellerId: input.sellerId, amount: amountStr },
  });

  return { ok: true, requestId: created.id };
}

/**
 * Resolves a pending seller payout request as `paid` or `rejected` atomically.
 */
export async function resolveSellerPayout(
  tx: DbOrTx,
  input: {
    payoutRequestId: string;
    action: "paid" | "rejected";
    adminId: string;
    adminNote?: string;
  }
): Promise<{ ok: boolean; error?: string }> {
  const [request] = await tx
    .select()
    .from(payoutRequests)
    .where(eq(payoutRequests.id, input.payoutRequestId))
    .for("update")
    .limit(1);

  if (!request) return { ok: false, error: "Payout request not found." };
  if (request.status !== "requested") {
    return { ok: false, error: `Payout request is already ${request.status}.` };
  }

  await tx
    .select()
    .from(sellerBalances)
    .where(eq(sellerBalances.sellerId, request.sellerId))
    .for("update")
    .limit(1);

  const now = new Date();
  const amountMinor = toMinorUnits(request.amount);
  const amountStr = fromMinorUnits(amountMinor);

  await tx
    .update(payoutRequests)
    .set({ status: input.action, adminNote: input.adminNote ?? null, resolvedAt: now })
    .where(eq(payoutRequests.id, request.id));

  if (input.action === "paid") {
    const [inserted] = await tx
      .insert(ledgerEntries)
      .values({
        sellerId: request.sellerId,
        kind: "payout",
        amount: fromMinorUnits(-amountMinor),
        currency: "UGX",
        description: `Seller payout disbursed (${request.reference ?? request.id}).`,
        reference: `payout:${request.id}`,
      })
      .onConflictDoNothing({ target: ledgerEntries.reference })
      .returning({ id: ledgerEntries.id });

    if (inserted) {
      await tx
        .update(sellerBalances)
        .set({
          paidOut: sql`${sellerBalances.paidOut} + ${amountStr}::numeric`,
          updatedAt: now,
        })
        .where(eq(sellerBalances.sellerId, request.sellerId));
    }
  } else {
    await tx
      .update(sellerBalances)
      .set({
        available: sql`${sellerBalances.available} + ${amountStr}::numeric`,
        updatedAt: now,
      })
      .where(eq(sellerBalances.sellerId, request.sellerId));
  }

  await tx.insert(auditLogs).values({
    actorId: input.adminId,
    action: `payout.${input.action}`,
    targetType: "payout_request",
    targetId: request.id,
    details: { sellerId: request.sellerId, amount: amountStr },
  });

  return { ok: true };
}
