import { pesapalConfigured } from "@/lib/payments/pesapal";

export async function GET() {
  const online = pesapalConfigured();
  return Response.json({
    cashOnDelivery: true,
    online,
    providers: online ? ["mtn_mobile_money", "airtel_money", "card"] : [],
    onlineNotice: online ? null : "Online payments require approved Pesapal merchant credentials and an active notification URL.",
  }, { headers: { "Cache-Control": "no-store" } });
}
