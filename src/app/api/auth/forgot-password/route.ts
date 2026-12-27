import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, passwordResetTokens, users } from "@/db/schema";
import { getPublicSiteOrigin } from "@/lib/auth";
import { sendPasswordResetEmail } from "@/lib/email";
import { cleanText, readJson, requestSecurity } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 5, 15 * 60_000);
  if (blocked) return blocked;
  const input = await readJson(request, 4_096);
  if (!input) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const email = cleanText(input.email, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  // Always return the same generic success message to prevent account enumeration.
  const genericResponse = Response.json({
    ok: true,
    message: "If an active account matches that email, a password reset link will be sent.",
  });

  try {
    const [user] = await db
      .select({ id: users.id, fullName: users.fullName, email: users.email, status: users.status })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || user.status !== "active") {
      return genericResponse;
    }

    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 60_000);

    await db.transaction(async (tx) => {
      // Invalidate any prior unused reset tokens for this user.
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
      await tx.insert(passwordResetTokens).values({ userId: user.id, tokenHash, expiresAt });
      await tx.insert(auditLogs).values({
        actorId: user.id,
        action: "account.password_reset_requested",
        targetType: "user",
        targetId: user.id,
      });
    });

    const origin = getPublicSiteOrigin(request.url);
    await sendPasswordResetEmail(
      user.email,
      user.fullName,
      `${origin}/reset-password?token=${encodeURIComponent(token)}`
    );
    return genericResponse;
  } catch (error) {
    console.error("Password reset request failed", error);
    return Response.json({ error: "We could not process that request right now." }, { status: 500 });
  }
}
