import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { products, sellers, wishlists } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { readJson, requestSecurity } from "@/lib/security";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in to view your saved items." }, { status: 401 });
  const result = await db.select({ id: products.id, name: products.name, slug: products.slug, price: products.price, discountPrice: products.discountPrice, images: products.images, sellerName: sellers.storeName, sellerSlug: sellers.slug })
    .from(wishlists).innerJoin(products, eq(wishlists.productId, products.id)).innerJoin(sellers, eq(products.sellerId, sellers.id))
    .where(and(eq(wishlists.userId, user.id), eq(products.status, "active"), eq(sellers.status, "approved")))
    .orderBy(desc(wishlists.createdAt));
  return Response.json({ items: result });
}

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 30);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in to save products to your account." }, { status: 401 });
  const input = await readJson(request, 4_096);
  const productId = typeof input?.productId === "string" ? input.productId : "";
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return Response.json({ error: "Invalid product." }, { status: 400 });
  const [product] = await db.select({ id: products.id }).from(products).innerJoin(sellers, eq(products.sellerId, sellers.id)).where(and(eq(products.id, productId), eq(products.status, "active"), eq(sellers.status, "approved"))).limit(1);
  if (!product) return Response.json({ error: "Product not found." }, { status: 404 });
  await db.insert(wishlists).values({ userId: user.id, productId }).onConflictDoNothing();
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const blocked = requestSecurity(request, 30);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in to update your saved items." }, { status: 401 });
  const input = await readJson(request, 4_096);
  const productId = typeof input?.productId === "string" ? input.productId : "";
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return Response.json({ error: "Invalid product." }, { status: 400 });
  await db.delete(wishlists).where(and(eq(wishlists.userId, user.id), eq(wishlists.productId, productId)));
  return Response.json({ ok: true });
}
