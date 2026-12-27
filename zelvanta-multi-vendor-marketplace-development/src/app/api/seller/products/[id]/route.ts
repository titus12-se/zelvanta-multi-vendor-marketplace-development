import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, orderItems, products } from "@/db/schema";
import { getCurrentUser, getSellerForUser } from "@/lib/auth";
import { cleanText, isSafeImageUrl, readJson, requestSecurity } from "@/lib/security";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const blocked = requestSecurity(request, 25);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const seller = await getSellerForUser(user.id);
  if (!seller || seller.status !== "approved") return Response.json({ error: "An approved seller account is required." }, { status: 403 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Invalid product." }, { status: 400 });
  const input = await readJson(request, 24_000);
  if (!input) return Response.json({ error: "Invalid listing data." }, { status: 400 });
  const changes: Partial<typeof products.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = cleanText(input.name, 120);
    if (name.length < 3) return Response.json({ error: "Product name is too short." }, { status: 400 });
    changes.name = name;
  }
  if (input.description !== undefined) {
    const description = cleanText(input.description, 5_000);
    if (description.length < 20) return Response.json({ error: "Add a more detailed product description." }, { status: 400 });
    changes.description = description;
  }
  if (input.price !== undefined) {
    const price = Number(input.price);
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000_000) return Response.json({ error: "Enter a valid price." }, { status: 400 });
    changes.price = price.toFixed(2);
  }
  if (input.discountPrice !== undefined) {
    const discount = input.discountPrice === "" || input.discountPrice === null ? null : Number(input.discountPrice);
    if (discount !== null && (!Number.isFinite(discount) || discount <= 0)) return Response.json({ error: "Enter a valid discount price." }, { status: 400 });
    changes.discountPrice = discount === null ? null : discount.toFixed(2);
  }
  if (input.stock !== undefined) {
    const stock = Number(input.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 100_000) return Response.json({ error: "Enter a valid stock quantity." }, { status: 400 });
    changes.stock = stock;
  }
  if (input.status !== undefined) {
    if (! ["active", "inactive", "draft"].includes(String(input.status))) return Response.json({ error: "Invalid listing status." }, { status: 400 });
    changes.status = input.status as "active" | "inactive" | "draft";
  }
  if (input.images !== undefined) {
    if (!Array.isArray(input.images) || input.images.length > 6 || input.images.some((image) => !isSafeImageUrl(image))) return Response.json({ error: "Use up to six secure HTTPS image URLs." }, { status: 400 });
    changes.images = input.images as string[];
  }
  try {
    const [updated] = await db.update(products).set(changes).where(and(eq(products.id, id), eq(products.sellerId, seller.id))).returning({ id: products.id, slug: products.slug, status: products.status });
    if (!updated) return Response.json({ error: "Product not found in your store." }, { status: 404 });
    await db.insert(auditLogs).values({ actorId: user.id, action: "product.updated", targetType: "product", targetId: id });
    return Response.json({ product: updated });
  } catch (error) {
    console.error("Product update failed", error);
    return Response.json({ error: "The listing could not be updated." }, { status: 500 });
  }
}

export async function DELETE(request: Request, context: Context) {
  const blocked = requestSecurity(request, 15);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const seller = await getSellerForUser(user.id);
  if (!seller || seller.status !== "approved") return Response.json({ error: "An approved seller account is required." }, { status: 403 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Invalid product." }, { status: 400 });
  const [product] = await db.select({ id: products.id }).from(products).where(and(eq(products.id, id), eq(products.sellerId, seller.id))).limit(1);
  if (!product) return Response.json({ error: "Product not found in your store." }, { status: 404 });
  const [history] = await db.select({ count: sql<number>`count(*)::int` }).from(orderItems).where(eq(orderItems.productId, id));
  const action = Number(history?.count) > 0 ? "deactivated" : "deleted";
  if (action === "deactivated") await db.update(products).set({ status: "inactive", updatedAt: new Date() }).where(and(eq(products.id, id), eq(products.sellerId, seller.id)));
  else await db.delete(products).where(and(eq(products.id, id), eq(products.sellerId, seller.id)));
  await db.insert(auditLogs).values({ actorId: user.id, action: `product.${action}`, targetType: "product", targetId: id });
  return Response.json({ ok: true, action });
}
