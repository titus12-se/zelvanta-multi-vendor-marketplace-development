import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, passwordResetTokens, users } from "@/db/schema";
import { hashPassword } from "@/lib/auth";
import { readJson, requestSecurity } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 8, 15 * 60_000);
  if (blocked) return blocked;
  const input = await readJson(request, 4_096);
  if (!input) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const token = typeof input.token === "string" ? input.token.trim().slice(0, 128) : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!token || password.length < 10 || password.length > 200) {
    return Response.json(
      { error: "Provide a valid reset token and a new password of at least 10 characters." },
      { status: 400 }
    );
  }

  const tokenHash = createHash("sha256").update(token).digest("hex");
  try {
    const passwordHash = await hashPassword(password);
    const now = new Date();
    const updatedUserId = await db.transaction(async (tx) => {
      const [entry] = await tx
        .select()
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now)
          )
        )
        .for("update")
        .limit(1);

      if (!entry) return null;

      const [user] = await tx
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.id, entry.userId))
        .for("update")
        .limit(1);

      if (!user || user.status !== "active") return null;

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
      await tx.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, user.id));
      await tx.insert(auditLogs).values({
        actorId: user.id,
        action: "account.password_reset_completed",
        targetType: "user",
        targetId: user.id,
      });
      return user.id;
    });

    if (!updatedUserId) {
      return Response.json({ error: "Reset link is invalid or has expired." }, { status: 400 });
    }
    return Response.json({ ok: true, message: "Your password has been updated. You can now sign in." });
  } catch (error) {
    console.error("Password reset failed", error);
    return Response.json({ error: "We could not reset your password right now." }, { status: 500 });
  }
}
