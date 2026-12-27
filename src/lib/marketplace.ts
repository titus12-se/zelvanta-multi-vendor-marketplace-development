import { and, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { categories, products, reviews, sellers, services } from "@/db/schema";

export type CatalogProduct = {
  id: string;
  sellerId: string;
  name: string;
  slug: string;
  description: string;
  price: string;
  discountPrice: string | null;
  images: string[];
  kind: "physical" | "digital";
  condition: string;
  stock: number;
  isDemo: boolean;
  sellerName: string;
  sellerSlug: string;
  sellerCity: string;
  sellerDemo: boolean;
  categoryName: string | null;
  categorySlug: string | null;
  rating: number | null;
  reviewCount: number;
  createdAt: Date;
};

export type CatalogService = {
  id: string;
  name: string;
  slug: string;
  description: string;
  startingPrice: string;
  city: string;
  images: string[];
  durationMinutes: number;
  isDemo: boolean;
  sellerName: string;
  sellerSlug: string;
  categoryName: string | null;
};

const productColumns = {
  id: products.id,
  sellerId: products.sellerId,
  name: products.name,
  slug: products.slug,
  description: products.description,
  price: products.price,
  discountPrice: products.discountPrice,
  images: products.images,
  kind: products.kind,
  condition: products.condition,
  stock: products.stock,
  isDemo: products.isDemo,
  sellerName: sellers.storeName,
  sellerSlug: sellers.slug,
  sellerCity: sellers.city,
  sellerDemo: sellers.isDemo,
  categoryName: categories.name,
  categorySlug: categories.slug,
  createdAt: products.createdAt,
};

export async function getProducts(options: {
  limit?: number;
  query?: string;
  category?: string;
  sellerId?: string;
  kind?: "physical" | "digital";
  min?: number;
  max?: number;
  sort?: string;
} = {}): Promise<CatalogProduct[]> {
  const where = [eq(products.status, "active"), eq(sellers.status, "approved")];
  const search = options.query?.trim().slice(0, 100);
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    where.push(or(ilike(products.name, pattern), ilike(products.description, pattern), ilike(products.brand, pattern), ilike(sellers.storeName, pattern))!);
  }
  if (options.category) where.push(eq(categories.slug, options.category));
  if (options.sellerId) where.push(eq(products.sellerId, options.sellerId));
  if (options.kind) where.push(eq(products.kind, options.kind));
  const effectivePrice = sql<string>`COALESCE(CASE WHEN ${products.discountPrice} IS NOT NULL AND ${products.discountPrice} < ${products.price} THEN ${products.discountPrice} ELSE NULL END, ${products.price})`;
  if (Number.isFinite(options.min) && options.min! >= 0) where.push(gte(effectivePrice, String(options.min)));
  if (Number.isFinite(options.max) && options.max! > 0) where.push(lte(effectivePrice, String(options.max)));

  const sort = options.sort === "price-asc"
    ? effectivePrice
    : options.sort === "price-desc"
      ? desc(effectivePrice)
      : options.sort === "popular"
        ? desc(products.viewCount)
        : options.sort === "oldest"
        ? products.createdAt
        : desc(products.createdAt);
  return db.select({
    ...productColumns,
    rating: sql<number | null>`avg(${reviews.rating})`,
    reviewCount: sql<number>`count(${reviews.id})::int`,
  }).from(products)
    .innerJoin(sellers, eq(products.sellerId, sellers.id))
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .leftJoin(reviews, and(eq(reviews.productId, products.id), eq(reviews.status, "published")))
    .where(and(...where))
    .groupBy(products.id, sellers.id, categories.id)
    .orderBy(sort)
    .limit(Math.min(Math.max(options.limit ?? 12, 1), 60));
}

export async function getProductBySlug(slug: string) {
  const [product] = await db.select({
    ...productColumns,
    sellerId: sellers.id,
    sellerDescription: sellers.description,
    sellerWhatsapp: sellers.whatsapp,
    rating: sql<number | null>`avg(${reviews.rating})`,
    reviewCount: sql<number>`count(${reviews.id})::int`,
  }).from(products)
    .innerJoin(sellers, eq(products.sellerId, sellers.id))
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .leftJoin(reviews, and(eq(reviews.productId, products.id), eq(reviews.status, "published")))
    .where(and(eq(products.slug, slug), eq(products.status, "active"), eq(sellers.status, "approved")))
    .groupBy(products.id, sellers.id, categories.id)
    .limit(1);
  return product ?? null;
}

export async function incrementProductView(productId: string) {
  await db
    .update(products)
    .set({ viewCount: sql`${products.viewCount} + 1` })
    .where(eq(products.id, productId));
}

export async function getCategories(type?: "physical" | "digital" | "service") {
  return db.select().from(categories).where(and(eq(categories.active, true), type ? eq(categories.type, type) : undefined)).orderBy(categories.sortOrder, categories.name);
}

export async function getStores(limit = 6) {
  return db.select({
    id: sellers.id,
    name: sellers.storeName,
    slug: sellers.slug,
    description: sellers.description,
    city: sellers.city,
    logoUrl: sellers.logoUrl,
    bannerUrl: sellers.bannerUrl,
    isDemo: sellers.isDemo,
    productCount: sql<number>`count(${products.id})::int`,
  }).from(sellers)
    .leftJoin(products, and(eq(products.sellerId, sellers.id), eq(products.status, "active")))
    .where(eq(sellers.status, "approved"))
    .groupBy(sellers.id)
    .orderBy(desc(sql`count(${products.id})`), sellers.storeName)
    .limit(Math.min(Math.max(limit, 1), 24));
}

export async function getStoreBySlug(slug: string) {
  const [store] = await db.select().from(sellers).where(and(eq(sellers.slug, slug), eq(sellers.status, "approved"))).limit(1);
  if (!store) return null;
  const items = await getProducts({ sellerId: store.id, limit: 48 });
  return { store, products: items };
}

export async function getServices(limit = 8): Promise<CatalogService[]> {
  return db.select({
    id: services.id,
    name: services.name,
    slug: services.slug,
    description: services.description,
    startingPrice: services.startingPrice,
    city: services.city,
    images: services.images,
    durationMinutes: services.durationMinutes,
    isDemo: services.isDemo,
    sellerName: sellers.storeName,
    sellerSlug: sellers.slug,
    categoryName: categories.name,
  }).from(services)
    .innerJoin(sellers, eq(services.sellerId, sellers.id))
    .leftJoin(categories, eq(services.categoryId, categories.id))
    .where(and(eq(services.status, "active"), eq(sellers.status, "approved")))
    .orderBy(desc(services.createdAt))
    .limit(limit);
}

export function formatUGX(amount: string | number) {
  const value = typeof amount === "number" ? amount : Number(amount);
  return new Intl.NumberFormat("en-UG", {
    style: "currency",
    currency: "UGX",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);
}

export function firstImage(images: string[] | null | undefined) {
  return images?.[0] || "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=80";
}
