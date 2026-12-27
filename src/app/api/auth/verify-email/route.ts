import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { emailVerificationTokens, users } from "@/db/schema";
import { createSession, getPublicSiteOrigin, isAdminEmail } from "@/lib/auth";

export async function GET(request: Request) {
  const origin = getPublicSiteOrigin(request.url);
  const token = new URL(request.url).searchParams.get("token")?.slice(0, 128);
  if (!token) return NextResponse.redirect(new URL("/sign-in?verification=invalid", origin));
  const tokenHash = createHash("sha256").update(token).digest("hex");
  try {
    const userId = await db.transaction(async (tx) => {
      const [entry] = await tx.select().from(emailVerificationTokens)
        .where(and(eq(emailVerificationTokens.tokenHash, tokenHash), isNull(emailVerificationTokens.usedAt), gt(emailVerificationTokens.expiresAt, new Date())))
        .for("update").limit(1);
      if (!entry) return null;
      await tx.update(emailVerificationTokens).set({ usedAt: new Date() }).where(eq(emailVerificationTokens.id, entry.id));
      const [user] = await tx.select({ id: users.id, email: users.email, status: users.status }).from(users).where(eq(users.id, entry.userId)).limit(1);
      if (!user || user.status !== "active") return null;
      const updateFields: Partial<typeof users.$inferInsert> = {
        emailVerified: true,
        updatedAt: new Date(),
        ...(isAdminEmail(user.email) ? { role: "admin" } : {}),
      };
      await tx.update(users).set(updateFields).where(eq(users.id, user.id));
      return user.id;
    });
    if (!userId) return NextResponse.redirect(new URL("/sign-in?verification=invalid", origin));
    await createSession(userId);
    return NextResponse.redirect(new URL("/account?verified=1", origin));
  } catch (error) {
    console.error("Email verification failed", error);
    return NextResponse.redirect(new URL("/sign-in?verification=error", origin));
  }
}
