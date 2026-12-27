import { reconcilePesapal } from "@/lib/payments/reconcile";

export const runtime = "nodejs";

async function handle(trackingId: string | null, checkoutNumber: string | null) {
  if (!trackingId || trackingId.length > 100 || !checkoutNumber || checkoutNumber.length > 50) return Response.json({ error: "Invalid notification." }, { status: 400 });
  try {
    const result = await reconcilePesapal(trackingId, checkoutNumber);
    if (!result.ok && result.state !== "not_found") console.warn("Pesapal notification needs review", result.state);
    return Response.json({ received: true, state: result.state }, { status: 200 });
  } catch (error) {
    console.error("Pesapal IPN reconciliation failed", error);
    return Response.json({ received: false }, { status: 503 });
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return handle(url.searchParams.get("OrderTrackingId"), url.searchParams.get("OrderMerchantReference"));
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  let body: Record<string, unknown> = {};
  try { body = await request.json() as Record<string, unknown>; } catch { /* query-string IPN remains supported */ }
  const trackingId = url.searchParams.get("OrderTrackingId") ?? (typeof body.OrderTrackingId === "string" ? body.OrderTrackingId : null);
  const checkoutNumber = url.searchParams.get("OrderMerchantReference") ?? (typeof body.OrderMerchantReference === "string" ? body.OrderMerchantReference : null);
  return handle(trackingId, checkoutNumber);
}
