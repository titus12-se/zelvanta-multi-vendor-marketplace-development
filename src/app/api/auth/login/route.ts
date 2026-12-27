import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, verifyPassword } from "@/lib/auth";
import { cleanText, readJson, requestSecurity } from "@/lib/security";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 8, 10 * 60_000);
  if (blocked) return blocked;
  const input = await readJson(request, 8_192);
  if (!input) return Response.json({ error: "Invalid request body." }, { status: 400 });
  const email = cleanText(input.email, 254).toLowerCase();
  const password = typeof input.password === "string" ? input.password.slice(0, 200) : "";
  try {
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || user.status !== "active" || !(await verifyPassword(password, user.passwordHash))) {
      return Response.json({ error: "Email or password is incorrect." }, { status: 401 });
    }
    await createSession(user.id);
    return Response.json({ user: { id: user.id, fullName: user.fullName, email: user.email, role: user.role, emailVerified: user.emailVerified } });
  } catch (error) {
    console.error("Login failed", error);
    return Response.json({ error: "We could not sign you in right now." }, { status: 500 });
  }
}
