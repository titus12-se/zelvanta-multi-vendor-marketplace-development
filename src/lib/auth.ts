import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";

const scrypt = promisify(scryptCallback);
export const SESSION_COOKIE_NAME = "zelvanta_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SessionConfigurationError extends Error {
  constructor(message = "SESSION_SECRET must be set to at least 32 characters in production.") {
    super(message);
    this.name = "SessionConfigurationError";
  }
}

const globalAuth = globalThis as typeof globalThis & { __zelvantaDevSessionSecret?: string };

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) return configured;

  if (process.env.NODE_ENV === "production") {
    throw new SessionConfigurationError();
  }

  // Non-production only: generate a random per-process key instead of a hardcoded literal.
  return (globalAuth.__zelvantaDevSessionSecret ??= randomBytes(48).toString("hex"));
}

export type CurrentUser = {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: "customer" | "seller" | "admin";
  emailVerified: boolean;
};

function signPayload(value: string): string {
  return createHmac("sha256", getSessionSecret()).update(value).digest("base64url");
}

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Password must be a non-empty string.");
  }
  const salt = randomBytes(16).toString("hex");
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (typeof password !== "string" || password.length === 0 || typeof stored !== "string") {
    return false;
  }
  const parts = stored.split(":");
  if (parts.length !== 3) return false;
  const [algorithm, salt, expectedHex] = parts;
  if (
    algorithm !== "scrypt" ||
    !/^[0-9a-f]{32}$/i.test(salt) ||
    !/^[0-9a-f]{128}$/i.test(expectedHex)
  ) {
    return false;
  }
  const expected = Buffer.from(expectedHex, "hex");
  const actual = (await scrypt(password, salt, expected.length)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createSessionToken(userId: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  if (!UUID_PATTERN.test(userId)) {
    throw new Error("Invalid user identifier for session token.");
  }
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      iat: nowSeconds,
      exp: nowSeconds + SESSION_MAX_AGE_SECONDS,
    })
  ).toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

export function verifySessionToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): { userId: string; exp: number; iat: number } | null {
  if (typeof token !== "string" || token.length === 0) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, provided] = parts;
  if (!payload || !provided) return null;

  let expected: Buffer;
  try {
    expected = Buffer.from(signPayload(payload));
  } catch (error) {
    if (error instanceof SessionConfigurationError) throw error;
    return null;
  }
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: unknown;
      exp?: unknown;
      iat?: unknown;
    };
    if (typeof data.sub !== "string" || !UUID_PATTERN.test(data.sub)) return null;
    if (typeof data.exp !== "number" || !Number.isInteger(data.exp)) return null;
    if (data.exp <= nowSeconds) return null;
    if (data.exp > nowSeconds + SESSION_MAX_AGE_SECONDS + 60) return null;
    const iat = typeof data.iat === "number" && Number.isInteger(data.iat) ? data.iat : data.exp - SESSION_MAX_AGE_SECONDS;
    if (iat > nowSeconds + 60) return null;
    return { userId: data.sub, exp: data.exp, iat };
  } catch {
    return null;
  }
}

export async function createSession(userId: string) {
  const token = createSessionToken(userId);
  const jar = await cookies();
  jar.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  try {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;
    const verified = verifySessionToken(token);
    if (!verified) return null;
    const [user] = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        role: users.role,
        emailVerified: users.emailVerified,
        status: users.status,
      })
      .from(users)
      .where(eq(users.id, verified.userId))
      .limit(1);
    if (!user || user.status !== "active") return null;
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      role: user.role,
      emailVerified: user.emailVerified,
    };
  } catch (error) {
    if (error instanceof SessionConfigurationError) {
      console.error("[auth]", error.message);
    }
    return null;
  }
}

export async function getSellerForUser(userId: string) {
  const { sellers } = await import("@/db/schema");
  const [seller] = await db.select().from(sellers).where(eq(sellers.userId, userId)).limit(1);
  return seller ?? null;
}

export function isAdminEmail(email: string) {
  const allowlist = (process.env.ZELVANTA_ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(email.trim().toLowerCase());
}

export function getPublicSiteOrigin(requestUrl: string): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" || (parsed.protocol === "http:" && process.env.NODE_ENV !== "production")) {
        return parsed.origin;
      }
    } catch {
      // Fall back to request URL origin when NEXT_PUBLIC_SITE_URL is invalid.
    }
  }
  return new URL(requestUrl).origin;
}
