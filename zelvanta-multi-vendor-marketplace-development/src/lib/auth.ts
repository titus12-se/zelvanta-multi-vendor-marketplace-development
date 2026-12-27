import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";

const scrypt = promisify(scryptCallback);
const cookieName = "zelvanta_session";
const maxAgeSeconds = 60 * 60 * 24 * 7;

const globalAuth = globalThis as typeof globalThis & { __zelvantaEphemeralSecret?: string };
function sessionSecret() {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (process.env.NODE_ENV === "production") {
    // Ephemeral only for previews: production deployments must set SESSION_SECRET.
    return globalAuth.__zelvantaEphemeralSecret ??= randomBytes(48).toString("hex");
  }
  return "local-development-only-change-before-deployment";
}

export type CurrentUser = {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: "customer" | "seller" | "admin";
  emailVerified: boolean;
};

function signature(value: string) {
  return createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = await scrypt(password, salt, 64) as Buffer;
  return `scrypt:${salt}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [algorithm, salt, expectedHex] = stored.split(":");
  if (algorithm !== "scrypt" || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = await scrypt(password, salt, expected.length) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function createSession(userId: string) {
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + maxAgeSeconds })).toString("base64url");
  const token = `${payload}.${signature(payload)}`;
  const jar = await cookies();
  jar.set(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.set(cookieName, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  try {
    const jar = await cookies();
    const token = jar.get(cookieName)?.value;
    if (!token) return null;
    const [payload, provided, extra] = token.split(".");
    if (!payload || !provided || extra) return null;
    const expected = Buffer.from(signature(payload));
    const actual = Buffer.from(provided);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: string; exp?: number };
    if (!data.sub || !data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    const [user] = await db.select({
      id: users.id,
      fullName: users.fullName,
      email: users.email,
      phone: users.phone,
      role: users.role,
      emailVerified: users.emailVerified,
      status: users.status,
    }).from(users).where(eq(users.id, data.sub)).limit(1);
    if (!user || user.status !== "active") return null;
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      role: user.role,
      emailVerified: user.emailVerified,
    };
  } catch {
    return null;
  }
}

export async function getSellerForUser(userId: string) {
  const { sellers } = await import("@/db/schema");
  const [seller] = await db.select().from(sellers).where(eq(sellers.userId, userId)).limit(1);
  return seller ?? null;
}

export function isAdminEmail(email: string) {
  const allowlist = (process.env.ZELVANTA_ADMIN_EMAILS ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return allowlist.includes(email.toLowerCase());
}
