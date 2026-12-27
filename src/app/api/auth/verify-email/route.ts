import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { emailVerificationTokens, users } from "@/db/schema";
import { createSession, isAdminEmail } from "@/lib/auth";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token")?.slice(0, 128);
  if (!token) return NextResponse.redirect(new URL("/sign-in?verification=invalid", request.url));
  const tokenHash = createHash("sha256").update(token).digest("hex");
  try {
    const userId = await db.transaction(async (tx) => {
      const [entry] = await tx.select().from(emailVerificationTokens)
        .where(and(eq(emailVerificationTokens.tokenHash, tokenHash), isNull(emailVerificationTokens.usedAt), gt(emailVerificationTokens.expiresAt, new Date())))
        .for("update").limit(1);
      if (!entry) return null;
      await tx.update(emailVerificationTokens).set({ usedAt: new Date() }).where(eq(emailVerificationTokens.id, entry.id));
      const [user] = await tx.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, entry.userId)).limit(1);
      if (!user) return null;
      await tx.update(users).set({ emailVerified: true, role: isAdminEmail(user.email) ? "admin" : undefined, updatedAt: new Date() }).where(eq(users.id, user.id));
      return user.id;
    });
    if (!userId) return NextResponse.redirect(new URL("/sign-in?verification=invalid", request.url));
    await createSession(userId);
    return NextResponse.redirect(new URL("/account?verified=1", request.url));
  } catch (error) {
    console.error("Email verification failed", error);
    return NextResponse.redirect(new URL("/sign-in?verification=error", request.url));
  }
}
