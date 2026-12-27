import { reconcilePesapal } from "@/lib/payments/reconcile";
import { rateLimitRequest, readJson } from "@/lib/security";

export const runtime = "nodejs";

async function handle(request: Request, trackingId: string | null, checkoutNumber: string | null) {
  const limited = rateLimitRequest(request, 60, 60_000);
  if (limited) return limited;
  if (!trackingId || trackingId.length > 100 || !checkoutNumber || checkoutNumber.length > 50) {
    return Response.json({ error: "Invalid notification." }, { status: 400 });
  }
  try {
    const result = await reconcilePesapal(trackingId, checkoutNumber);
    if (!result.ok && result.state !== "not_found") {
      console.warn("Pesapal notification needs review", result.state);
    }
    return Response.json({ received: true, state: result.state }, { status: 200 });
  } catch (error) {
    console.error("Pesapal IPN reconciliation failed", error);
    return Response.json({ received: false }, { status: 503 });
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return handle(request, url.searchParams.get("OrderTrackingId"), url.searchParams.get("OrderMerchantReference"));
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const body = (await readJson(request, 8_192)) ?? {};
  const trackingId =
    url.searchParams.get("OrderTrackingId") ?? (typeof body.OrderTrackingId === "string" ? body.OrderTrackingId : null);
  const checkoutNumber =
    url.searchParams.get("OrderMerchantReference") ??
    (typeof body.OrderMerchantReference === "string" ? body.OrderMerchantReference : null);
  return handle(request, trackingId, checkoutNumber);
}
