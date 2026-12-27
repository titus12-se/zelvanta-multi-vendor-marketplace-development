import { randomBytes } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { assertRealDatabaseForFinancialOp, DatabaseConfigurationError, db } from "@/db";
import { auditLogs, cartItems, checkouts, orderItems, orders, payments, platformSettings, products, sellers } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { pesapalConfigured, submitPesapalOrder } from "@/lib/payments/pesapal";
import {
  calculateCommission,
  fromMinorUnits,
  normalizeCommissionPercent,
  toMinorUnits,
} from "@/lib/payments/ledger";
import { cleanText, readJson, requestSecurity } from "@/lib/security";

type CartRequestItem = { id: string; quantity: number };
type CheckoutLine = { productId: string; name: string; unitPriceMinor: number; unitPrice: number; quantity: number; sellerId: string };
type SellerBucket = { sellerId: string; lines: CheckoutLine[]; subtotalMinor: number };

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 12);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in before placing an order." }, { status: 401 });
  const input = await readJson(request, 18_000);
  if (!input) return Response.json({ error: "Invalid checkout request." }, { status: 400 });
  const method = ["cash_on_delivery", "mtn_mobile_money", "airtel_money", "card"].includes(String(input.method)) ? String(input.method) as "cash_on_delivery" | "mtn_mobile_money" | "airtel_money" | "card" : null;
  const idempotencyKey = typeof input.idempotencyKey === "string" && /^[a-zA-Z0-9-]{16,80}$/.test(input.idempotencyKey) ? input.idempotencyKey : "";
  const deliveryMode = input.deliveryMode === "customer_collection" ? "customer_collection" : input.deliveryMode === "seller_delivery" ? "seller_delivery" : null;
  const rawItems = Array.isArray(input.items) ? input.items as CartRequestItem[] : [];
  if (!method || !idempotencyKey || !deliveryMode || rawItems.length < 1 || rawItems.length > 30) return Response.json({ error: "Choose a delivery option and payment method, and check your cart items." }, { status: 400 });
  if (method !== "cash_on_delivery" && !pesapalConfigured()) return Response.json({ error: "Online payments are not enabled yet. Set up a Pesapal merchant account and server credentials; no payment has been attempted." }, { status: 503 });
  if (method !== "cash_on_delivery" && !user.emailVerified) return Response.json({ error: "Verify your email before using online checkout." }, { status: 403 });
  try {
    assertRealDatabaseForFinancialOp("checkout");
  } catch (error) {
    if (error instanceof DatabaseConfigurationError) {
      return Response.json({ error: "Checkout is temporarily unavailable because PostgreSQL is not configured." }, { status: 503 });
    }
    throw error;
  }

  const requested = new Map<string, number>();
  for (const line of rawItems) {
    if (!line || typeof line.id !== "string" || !/^[0-9a-f-]{36}$/i.test(line.id) || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 25) return Response.json({ error: "A cart item or quantity is invalid." }, { status: 400 });
    requested.set(line.id, (requested.get(line.id) ?? 0) + line.quantity);
  }
  if ([...requested.values()].some((quantity) => quantity > 25)) return Response.json({ error: "A maximum of 25 units per listing can be purchased at once." }, { status: 400 });
  const addressInput = typeof input.address === "object" && input.address !== null ? input.address as Record<string, unknown> : {};
  const address = {
    name: cleanText(addressInput.name, 100),
    phone: cleanText(addressInput.phone, 24),
    district: cleanText(addressInput.district, 80),
    address: cleanText(addressInput.address, 240),
    notes: cleanText(addressInput.notes, 300),
  };

  let result: { checkoutId: string; checkoutNumber: string; amount: number; method: string; orders: Array<{ id: string; orderNumber: string; sellerId: string; subtotal: number }> };
  try {
    const previous = await db.select().from(checkouts).where(and(eq(checkouts.buyerId, user.id), eq(checkouts.idempotencyKey, idempotencyKey))).limit(1);
    if (previous[0]) {
      const checkout = previous[0];
      const existingOrders = await db.select({ id: orders.id, orderNumber: orders.orderNumber, sellerId: orders.sellerId, subtotal: orders.subtotal }).from(orders).where(eq(orders.checkoutId, checkout.id));
      const priorPayment = await db.select().from(payments).where(eq(payments.checkoutId, checkout.id)).limit(1);
      const redirectUrl = (priorPayment[0]?.providerPayload as { redirectUrl?: string } | null)?.redirectUrl;
      if (checkout.paymentState === "failed" || checkout.paymentState === "cancelled") return Response.json({ error: "This checkout attempt failed. Please start a new checkout." }, { status: 409 });
      return Response.json({ checkout: { id: checkout.id, number: checkout.checkoutNumber, amount: Number(checkout.amount), paymentState: checkout.paymentState }, orders: existingOrders, redirectUrl });
    }

    const addressNeeded = deliveryMode === "seller_delivery";
    if (addressNeeded && (address.name.length < 2 || address.phone.length < 7 || address.district.length < 2 || address.address.length < 5)) return Response.json({ error: "Add a recipient name, phone, district and delivery address." }, { status: 400 });

    result = await db.transaction(async (tx) => {
      const settingRows = await tx.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, "commission_percent")).limit(1);
      const commissionPercent = normalizeCommissionPercent(settingRows[0]?.value);
      const catalog = await tx.select({
        id: products.id,
        name: products.name,
        price: products.price,
        discountPrice: products.discountPrice,
        stock: products.stock,
        status: products.status,
        kind: products.kind,
        sellerId: sellers.id,
        sellerStatus: sellers.status,
      }).from(products).innerJoin(sellers, eq(products.sellerId, sellers.id)).where(inArray(products.id, [...requested.keys()])).for("update", { of: products });
      if (catalog.length !== requested.size) throw new Error("One or more products are no longer available.");
      const bySeller = new Map<string, SellerBucket>();
      for (const product of catalog) {
        const quantity = requested.get(product.id) ?? 0;
        if (product.status !== "active" || product.sellerStatus !== "approved") throw new Error(`${product.name} is not available to purchase.`);
        if (quantity < 1 || product.stock < quantity) throw new Error(`${product.name} does not have enough stock for your requested quantity.`);
        const effectiveRaw = product.discountPrice && Number(product.discountPrice) < Number(product.price) ? product.discountPrice : product.price;
        const unitPriceMinor = toMinorUnits(effectiveRaw);
        if (unitPriceMinor <= 0) throw new Error("A listing has an invalid price.");
        const unitPrice = unitPriceMinor / 100;
        const bucket = bySeller.get(product.sellerId) ?? { sellerId: product.sellerId, lines: [], subtotalMinor: 0 };
        bucket.lines.push({ productId: product.id, name: product.name, unitPriceMinor, unitPrice, quantity, sellerId: product.sellerId });
        bucket.subtotalMinor += unitPriceMinor * quantity;
        bySeller.set(product.sellerId, bucket);
      }

      const totalMinor = [...bySeller.values()].reduce((sum, bucket) => sum + bucket.subtotalMinor, 0);
      const total = totalMinor / 100;
      const checkoutNumber = `ZVC-${randomBytes(9).toString("hex").toUpperCase()}`;
      const [createdCheckout] = await tx.insert(checkouts).values({ checkoutNumber, buyerId: user.id, method, paymentState: "pending", amount: fromMinorUnits(totalMinor), idempotencyKey }).returning({ id: checkouts.id, checkoutNumber: checkouts.checkoutNumber });
      const createdOrders: Array<{ id: string; orderNumber: string; sellerId: string; subtotal: number }> = [];
      let orderSequence = 1;
      for (const bucket of bySeller.values()) {
        for (const line of bucket.lines) {
          const [reserved] = await tx.update(products).set({ stock: sql`${products.stock} - ${line.quantity}`, updatedAt: new Date() }).where(and(eq(products.id, line.productId), gte(products.stock, line.quantity))).returning({ id: products.id });
          if (!reserved) throw new Error(`${line.name} sold out while your order was being prepared. Please refresh your cart.`);
        }
        const split = calculateCommission(fromMinorUnits(bucket.subtotalMinor), commissionPercent);
        const orderNumber = `${checkoutNumber}-${orderSequence++}`;
        const [createdOrder] = await tx.insert(orders).values({
          checkoutId: createdCheckout.id,
          orderNumber,
          buyerId: user.id,
          sellerId: bucket.sellerId,
          status: method === "cash_on_delivery" ? "confirmed" : "pending_payment",
          method,
          paymentState: "pending",
          subtotal: split.subtotal,
          deliveryAmount: "0.00",
          discountAmount: "0.00",
          commissionAmount: split.commissionAmount,
          sellerEarnings: split.sellerEarnings,
          deliveryMode,
          deliveryAddress: deliveryMode === "seller_delivery" ? address : null,
          idempotencyKey,
        }).returning({ id: orders.id, orderNumber: orders.orderNumber, sellerId: orders.sellerId });
        await tx.insert(orderItems).values(bucket.lines.map((line) => ({
          orderId: createdOrder.id,
          productId: line.productId,
          productName: line.name,
          unitPrice: fromMinorUnits(line.unitPriceMinor),
          quantity: line.quantity,
          lineTotal: fromMinorUnits(line.unitPriceMinor * line.quantity),
        })));
        if (method === "cash_on_delivery") {
          await tx.insert(payments).values({ checkoutId: createdCheckout.id, orderId: createdOrder.id, provider: "cash_on_delivery", idempotencyKey: `cod:${createdOrder.id}`, amount: split.subtotal, status: "pending" });
        }
        createdOrders.push({ id: createdOrder.id, orderNumber: createdOrder.orderNumber, sellerId: createdOrder.sellerId, subtotal: bucket.subtotalMinor / 100 });
      }
      await tx.insert(auditLogs).values({ actorId: user.id, action: "checkout.created", targetType: "checkout", targetId: createdCheckout.id, details: { orderCount: createdOrders.length, method, commissionPercent } });
      if (method === "cash_on_delivery") await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
      return { checkoutId: createdCheckout.id, checkoutNumber: createdCheckout.checkoutNumber, amount: total, method, orders: createdOrders };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "We could not create your order.";
    if (/unique|duplicate/i.test(message)) return Response.json({ error: "This checkout was already submitted. Refresh your account to see its status." }, { status: 409 });
    return Response.json({ error: message }, { status: 409 });
  }

  if (method === "cash_on_delivery") return Response.json({ checkout: { id: result.checkoutId, number: result.checkoutNumber, amount: result.amount, paymentState: "pending" }, orders: result.orders, message: "Order placed. Cash is due to the seller on delivery or collection; it is not recorded as paid until the seller confirms collection." }, { status: 201 });

  try {
    const callback = new URL(process.env.PESAPAL_CALLBACK_URL!);
    callback.searchParams.set("checkout", result.checkoutNumber);
    const payment = await submitPesapalOrder({
      merchantReference: result.checkoutNumber,
      amount: result.amount,
      description: `${result.orders.length} seller order${result.orders.length === 1 ? "" : "s"} from ZELVANTA`,
      email: user.email,
      phone: user.phone,
      firstName: user.fullName,
      callbackUrl: callback.toString(),
    });
    if (!payment.order_tracking_id || !payment.redirect_url) throw new Error("Pesapal did not return a valid payment page.");
    await db.transaction(async (tx) => {
      await tx.insert(payments).values({
        checkoutId: result.checkoutId,
        provider: "pesapal",
        providerReference: payment.order_tracking_id,
        idempotencyKey: result.checkoutId,
        amount: result.amount.toFixed(2),
        status: "pending",
        providerPayload: { redirectUrl: payment.redirect_url, merchantReference: payment.merchant_reference },
      });
      await tx.insert(auditLogs).values({ actorId: user.id, action: "payment.initiated", targetType: "checkout", targetId: result.checkoutId, details: { provider: "pesapal" } });
    });
    return Response.json({ checkout: { id: result.checkoutId, number: result.checkoutNumber, amount: result.amount }, redirectUrl: payment.redirect_url }, { status: 201 });
  } catch (error) {
    console.error("Pesapal initiation failed", error);
    await db.transaction(async (tx) => {
      await tx.update(checkouts).set({ paymentState: "failed" }).where(and(eq(checkouts.id, result.checkoutId), eq(checkouts.paymentState, "pending")));
      const cancelledOrders = await tx
        .update(orders)
        .set({ paymentState: "failed", status: "cancelled", updatedAt: new Date() })
        .where(and(eq(orders.checkoutId, result.checkoutId), eq(orders.status, "pending_payment")))
        .returning({ id: orders.id });
      for (const cancelledOrder of cancelledOrders) {
        const lines = await tx.select({ productId: orderItems.productId, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, cancelledOrder.id));
        for (const line of lines) {
          if (line.productId) {
            await tx.update(products).set({ stock: sql`${products.stock} + ${line.quantity}`, updatedAt: new Date() }).where(eq(products.id, line.productId));
          }
        }
      }
      await tx.insert(auditLogs).values({ actorId: user.id, action: "payment.initiation_failed", targetType: "checkout", targetId: result.checkoutId, details: { provider: "pesapal", cancelledOrders: cancelledOrders.length } });
    });
    return Response.json({ error: "The payment provider could not start checkout. No payment is marked successful; try again or choose cash on delivery." }, { status: 502 });
  }
}
