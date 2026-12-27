import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, sellers, users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { cleanText, readJson, requestSecurity } from "@/lib/security";

function makeSlug(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
}

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 4, 60 * 60_000);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in before applying to sell." }, { status: 401 });
  if (!user.emailVerified) return Response.json({ error: "Verify your email before applying. Configure an email provider to receive the verification link." }, { status: 403 });
  const input = await readJson(request, 12_000);
  if (!input) return Response.json({ error: "Invalid application." }, { status: 400 });
  const storeName = cleanText(input.storeName, 64);
  const description = cleanText(input.description, 700);
  const city = cleanText(input.city, 80) || "Kampala";
  const phone = cleanText(input.phone, 24);
  const whatsapp = cleanText(input.whatsapp, 24);
  const payoutMethod = cleanText(input.payoutMethod, 30);
  const accountName = cleanText(input.accountName, 100);
  const accountNumber = cleanText(input.accountNumber, 48);
  if (storeName.length < 3 || description.length < 20 || phone.length < 7) return Response.json({ error: "Add a store name, at least 20 characters about your store, and a valid contact phone." }, { status: 400 });
  if (payoutMethod && !["mobile_money", "bank_transfer"].includes(payoutMethod)) return Response.json({ error: "Choose a supported payout preference." }, { status: 400 });
  if (accountNumber && !payoutMethod) return Response.json({ error: "Choose a payout method before entering payout details." }, { status: 400 });

  try {
    const [existing] = await db.select({ id: sellers.id, status: sellers.status, slug: sellers.slug }).from(sellers).where(eq(sellers.userId, user.id)).limit(1);
    if (existing) return Response.json({ seller: existing, message: "Your seller application is already on file." }, { status: 200 });
    const slug = `${makeSlug(storeName) || "store"}-${randomBytes(3).toString("hex")}`;
    const result = await db.transaction(async (tx) => {
      const [created] = await tx.insert(sellers).values({
        userId: user.id,
        storeName,
        slug,
        description,
        city,
        phone,
        whatsapp: whatsapp || phone,
        payoutDetails: payoutMethod ? { method: payoutMethod, accountName, accountNumber } : undefined,
        status: "pending",
      }).returning({ id: sellers.id, slug: sellers.slug, status: sellers.status, storeName: sellers.storeName });
      await tx.update(users).set({ role: "seller", phone, updatedAt: new Date() }).where(eq(users.id, user.id));
      await tx.insert(auditLogs).values({ actorId: user.id, action: "seller.application_submitted", targetType: "seller", targetId: created.id });
      return created;
    });
    return Response.json({ seller: result, message: "Application submitted. An administrator must approve your store before you can publish listings." }, { status: 201 });
  } catch (error) {
    console.error("Seller application failed", error);
    return Response.json({ error: "We could not submit your application right now." }, { status: 500 });
  }
}
