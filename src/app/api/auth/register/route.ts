import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, emailVerificationTokens, users } from "@/db/schema";
import { createSession, hashPassword, isAdminEmail } from "@/lib/auth";
import { sendVerificationEmail } from "@/lib/email";
import { cleanText, readJson, requestSecurity } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 6, 10 * 60_000);
  if (blocked) return blocked;
  const input = await readJson(request, 8_192);
  if (!input) return Response.json({ error: "Invalid request body." }, { status: 400 });

  const fullName = cleanText(input.fullName, 80);
  const email = cleanText(input.email, 254).toLowerCase();
  const phone = cleanText(input.phone, 24) || null;
  const password = typeof input.password === "string" ? input.password : "";
  if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10 || password.length > 200) {
    return Response.json({ error: "Enter a name, valid email, and password of at least 10 characters." }, { status: 400 });
  }

  try {
    const passwordHash = await hashPassword(password);
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const [user] = await db.transaction(async (tx) => {
      const created = await tx.insert(users).values({
        fullName,
        email,
        phone,
        passwordHash,
        role: "customer",
      }).returning({ id: users.id, fullName: users.fullName, email: users.email, role: users.role });
      await tx.insert(emailVerificationTokens).values({
        userId: created[0].id,
        tokenHash,
        expiresAt: new Date(Date.now() + 30 * 60_000),
      });
      return created;
    });
    await createSession(user.id);
    await db.insert(auditLogs).values({ actorId: user.id, action: "account.registered", targetType: "user", targetId: user.id });

    const origin = new URL(request.url).origin;
    const verified = await sendVerificationEmail(user.email, user.fullName, `${origin}/api/auth/verify-email?token=${encodeURIComponent(token)}`);
    return Response.json({
      user,
      emailDeliveryConfigured: verified,
      message: verified ? "Account created. Check your email to verify your address." : "Account created. Email verification is pending provider configuration.",
      adminProvisioningRequired: isAdminEmail(user.email),
    }, { status: 201 });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return Response.json({ error: "An account with this email already exists." }, { status: 409 });
    }
    console.error("Account registration failed", error);
    return Response.json({ error: "We could not create the account right now. Please try again." }, { status: 500 });
  }
}
