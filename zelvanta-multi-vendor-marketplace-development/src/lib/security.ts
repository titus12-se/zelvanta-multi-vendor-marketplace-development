const buckets = new Map<string, { count: number; resetAt: number }>();

export function requestSecurity(request: Request, maxRequests = 30, windowMs = 60_000): Response | null {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin) {
    try {
      if (new URL(origin).host !== host) return Response.json({ error: "Cross-origin request rejected." }, { status: 403 });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    }
  } else if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json({ error: "A same-origin request is required." }, { status: 403 });
  }

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip") || "unknown";
  const key = `${ip}:${url.pathname}`;
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  current.count += 1;
  if (current.count > maxRequests) return Response.json({ error: "Too many requests. Please try again shortly." }, { status: 429 });
  if (buckets.size > 5_000) {
    for (const [entry, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(entry);
  }
  return null;
}

export async function readJson(request: Request, maxBytes = 32_768): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) return null;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > maxBytes) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function cleanText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, maxLength);
}

export function isSafeImageUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  } catch {
    return false;
  }
}
