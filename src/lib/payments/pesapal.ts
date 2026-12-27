type PesapalEnvelope = { status?: string; error?: { message?: string } | null; message?: string };
let cachedToken: { value: string; expiresAt: number } | null = null;

export function pesapalConfigured() {
  return Boolean(process.env.PESAPAL_CONSUMER_KEY && process.env.PESAPAL_CONSUMER_SECRET && process.env.PESAPAL_NOTIFICATION_ID && process.env.PESAPAL_CALLBACK_URL);
}

function apiBase() {
  return process.env.PESAPAL_ENV === "production"
    ? "https://pay.pesapal.com/v3/api"
    : "https://cybqa.pesapal.com/pesapalv3/api";
}

async function getToken() {
  if (!pesapalConfigured()) throw new Error("Pesapal credentials are not configured.");
  if (cachedToken && cachedToken.expiresAt > Date.now() + 45_000) return cachedToken.value;
  const response = await fetch(`${apiBase()}/Auth/RequestToken`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ consumer_key: process.env.PESAPAL_CONSUMER_KEY, consumer_secret: process.env.PESAPAL_CONSUMER_SECRET }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const result = (await response.json()) as { token?: string; expiryDate?: string } & PesapalEnvelope;
  if (!response.ok || result.status !== "200" || !result.token) throw new Error("Pesapal authentication failed.");
  const parsedExpiry = result.expiryDate ? Date.parse(result.expiryDate) : NaN;
  cachedToken = {
    value: result.token,
    expiresAt: Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 4 * 60_000,
  };
  return cachedToken.value;
}

async function authorizedFetch<T extends PesapalEnvelope>(path: string, init: RequestInit = {}) {
  const token = await getToken();
  const response = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...init.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const result = (await response.json()) as T;
  if (!response.ok || result.status !== "200" || result.error) throw new Error(result.error?.message || "Pesapal request failed.");
  return result;
}

export async function submitPesapalOrder(input: {
  merchantReference: string;
  amount: number;
  description: string;
  email: string;
  phone?: string | null;
  firstName: string;
  callbackUrl: string;
}) {
  const cancelUrl = new URL(input.callbackUrl);
  cancelUrl.searchParams.set("cancelled", "1");
  return authorizedFetch<{ order_tracking_id?: string; merchant_reference?: string; redirect_url?: string } & PesapalEnvelope>("/Transactions/SubmitOrderRequest", {
    method: "POST",
    body: JSON.stringify({
      id: input.merchantReference,
      currency: "UGX",
      amount: input.amount,
      description: input.description.slice(0, 100),
      callback_url: input.callbackUrl,
      cancellation_url: cancelUrl.toString(),
      notification_id: process.env.PESAPAL_NOTIFICATION_ID,
      billing_address: {
        email_address: input.email,
        phone_number: input.phone || "",
        country_code: "UG",
        first_name: input.firstName.slice(0, 50),
      },
    }),
  });
}

export async function getPesapalTransaction(orderTrackingId: string) {
  return authorizedFetch<{
    order_tracking_id?: string;
    merchant_reference?: string;
    amount?: number;
    currency?: string;
    status_code?: number;
    payment_status_description?: string;
    confirmation_code?: string;
  } & PesapalEnvelope>(`/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`, { method: "GET" });
}
