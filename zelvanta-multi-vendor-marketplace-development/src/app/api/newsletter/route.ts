import { sql } from "drizzle-orm";
import { db } from "@/db";
import { newsletterSubscribers } from "@/db/schema";
import { readJson, requestSecurity, cleanText } from "@/lib/security";

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 5, 10 * 60_000);
  if (blocked) return blocked;
  const input = await readJson(request, 4_096);
  const email = cleanText(input?.email, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: "Enter a valid email address." }, { status: 400 });
  try {
    await db.insert(newsletterSubscribers).values({ email }).onConflictDoNothing({ target: newsletterSubscribers.email });
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    console.error("Newsletter subscription failed", error);
    return Response.json({ error: "We could not save your email right now." }, { status: 500 });
  }
}
