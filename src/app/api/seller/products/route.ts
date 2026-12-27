import { randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, categories, products } from "@/db/schema";
import { getCurrentUser, getSellerForUser } from "@/lib/auth";
import { cleanText, isSafeImageUrl, readJson, requestSecurity } from "@/lib/security";

function slugify(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 56);
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const seller = await getSellerForUser(user.id);
  if (!seller) return Response.json({ error: "Seller application not found." }, { status: 404 });
  const listings = await db.select().from(products).where(eq(products.sellerId, seller.id)).orderBy(desc(products.createdAt)).limit(100);
  return Response.json({ products: listings.map(({ isDemo: _isDemo, ...item }) => item), seller: { id: seller.id, name: seller.storeName, slug: seller.slug, status: seller.status } });
}

export async function POST(request: Request) {
  const blocked = requestSecurity(request, 20);
  if (blocked) return blocked;
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const seller = await getSellerForUser(user.id);
  if (!seller || seller.status !== "approved") return Response.json({ error: "Only an approved seller can publish listings." }, { status: 403 });
  const input = await readJson(request, 24_000);
  if (!input) return Response.json({ error: "Invalid listing data." }, { status: 400 });
  const name = cleanText(input.name, 120);
  const description = cleanText(input.description, 5_000);
  const categorySlug = cleanText(input.categorySlug, 100);
  const brand = cleanText(input.brand, 100) || null;
  const kind = input.kind === "digital" ? "digital" : input.kind === "physical" ? "physical" : null;
  const condition = ["new", "like-new", "used", "refurbished"].includes(String(input.condition)) ? String(input.condition) : "new";
  const parseStrictNumber = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (typeof value === "string" && value.trim() !== "") return Number(value.trim());
    return NaN;
  };
  const price = parseStrictNumber(input.price);
  const discountPrice = input.discountPrice === "" || input.discountPrice == null ? null : parseStrictNumber(input.discountPrice);
  const stock = parseStrictNumber(input.stock);
  const images = Array.isArray(input.images) ? input.images.slice(0, 6) : [];
  if (name.length < 3 || description.length < 20 || !kind || !Number.isFinite(price) || price < 1 || price > 1_000_000_000 || !Number.isInteger(stock) || stock < 0 || stock > 100_000) return Response.json({ error: "Enter a name, description, valid price, listing type, and stock quantity." }, { status: 400 });
  if (discountPrice !== null && (!Number.isFinite(discountPrice) || discountPrice <= 0 || discountPrice >= price)) return Response.json({ error: "A discounted price must be greater than zero and less than the standard price." }, { status: 400 });
  if (images.some((image) => !isSafeImageUrl(image))) return Response.json({ error: "Product images must be valid secure HTTPS image URLs." }, { status: 400 });
  try {
    const [category] = await db.select({ id: categories.id, type: categories.type }).from(categories).where(and(eq(categories.slug, categorySlug), eq(categories.active, true))).limit(1);
    if (!category || category.type !== kind) return Response.json({ error: "Choose a valid category for this listing type." }, { status: 400 });
    const slug = `${slugify(name) || "product"}-${randomBytes(3).toString("hex")}`;
    const [created] = await db.transaction(async (tx) => {
      const row = await tx.insert(products).values({
        sellerId: seller.id,
        categoryId: category.id,
        name,
        slug,
        description,
        brand,
        kind,
        condition,
        price: price.toFixed(2),
        discountPrice: discountPrice?.toFixed(2) ?? null,
        stock,
        images: images as string[],
        status: "active",
      }).returning({ id: products.id, slug: products.slug, status: products.status });
      await tx.insert(auditLogs).values({ actorId: user.id, action: "product.created", targetType: "product", targetId: row[0].id });
      return row;
    });
    return Response.json({ product: created }, { status: 201 });
  } catch (error) {
    console.error("Product creation failed", error);
    return Response.json({ error: "The listing could not be created." }, { status: 500 });
  }
}
