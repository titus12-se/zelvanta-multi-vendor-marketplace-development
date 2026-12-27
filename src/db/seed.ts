import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, isDatabaseConfigured, pool } from "@/db";
import { categories, products, sellers, services, users } from "@/db/schema";

const categorySeeds = [
  ["Electronics", "electronics", "physical", "smartphone"],
  ["Fashion & clothing", "fashion", "physical", "shirt"],
  ["Shoes", "shoes", "physical", "footprints"],
  ["Beauty & personal care", "beauty-personal-care", "physical", "sparkles"],
  ["Home & furniture", "home-living", "physical", "house"],
  ["Food & groceries", "food-groceries", "physical", "shopping-basket"],
  ["Phones & accessories", "phones-accessories", "physical", "smartphone"],
  ["Sports & fitness", "sports-fitness", "physical", "dumbbell"],
  ["Automotive", "automotive", "physical", "car"],
  ["Agriculture", "agriculture", "physical", "sprout"],
  ["Books & stationery", "books-stationery", "physical", "book-open"],
  ["Baby products", "baby-products", "physical", "baby"],
  ["Construction materials", "construction-materials", "physical", "hammer"],
  ["E-books", "e-books", "digital", "book-open"],
  ["Software", "software", "digital", "code"],
  ["Digital templates", "digital-templates", "digital", "layout-template"],
  ["Graphics & designs", "graphics-designs", "digital", "palette"],
  ["Online courses", "online-courses", "digital", "graduation-cap"],
  ["Music & audio", "music-audio", "digital", "music"],
  ["Digital subscriptions", "digital-subscriptions", "digital", "badge-check"],
  ["Web development", "web-development", "service", "code"],
  ["Graphic design", "graphic-design", "service", "palette"],
  ["Photography", "photography", "service", "camera"],
  ["Catering", "catering", "service", "chef-hat"],
  ["Cleaning", "cleaning", "service", "sparkles"],
  ["Plumbing", "plumbing", "service", "wrench"],
  ["Electrical services", "electrical-services", "service", "zap"],
  ["Repairs", "repairs", "service", "settings"],
  ["Transport", "transport", "service", "truck"],
  ["Professional consulting", "professional-consulting", "service", "briefcase-business"],
  ["Other professional services", "other-services", "service", "badge-check"],
] as const;

const previewStores = [
  { name: "Demo Market Finds", slug: "demo-market-finds", email: "market-preview@example.invalid", city: "Kampala", description: "A sample storefront for previewing independent local goods." },
  { name: "Demo Home & Form", slug: "demo-home-form", email: "home-preview@example.invalid", city: "Jinja", description: "A sample home and lifestyle storefront. Preview content only." },
  { name: "Demo Digital Studio", slug: "demo-digital-studio", email: "digital-preview@example.invalid", city: "Kampala", description: "A sample creator storefront for exploring digital listings." },
];

async function seed() {
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is required to seed PostgreSQL. Refusing to run against mock storage.");
  }
  for (const [index, [name, slug, type, icon]] of categorySeeds.entries()) {
    await db.insert(categories).values({ name, slug, type, icon, sortOrder: index + 1 }).onConflictDoNothing({ target: categories.slug });
  }
  const categoryRows = await db.select().from(categories);
  const categoryId = (slug: string) => categoryRows.find((category) => category.slug === slug)?.id ?? null;
  const storeIds = new Map<string, string>();
  for (const [index, store] of previewStores.entries()) {
    await db.insert(users).values({ fullName: store.name, email: store.email, passwordHash: "preview-account-login-disabled", role: "seller", emailVerified: false }).onConflictDoNothing({ target: users.email });
    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, store.email)).limit(1);
    if (!user) continue;
    await db.insert(sellers).values({
      userId: user.id,
      storeName: store.name,
      slug: store.slug,
      description: store.description,
      city: store.city,
      country: "Uganda",
      status: "approved",
      isDemo: true,
    }).onConflictDoNothing({ target: sellers.slug });
    const [seller] = await db.select({ id: sellers.id }).from(sellers).where(eq(sellers.slug, store.slug)).limit(1);
    if (seller) storeIds.set(store.slug, seller.id);
    if (index === 0) console.log("Preview seller seeded; account credentials are intentionally unusable.");
  }
  const catalog = [
    { store: "demo-market-finds", name: "Handwoven market tote", slug: "preview-handwoven-tote", category: "fashion", kind: "physical", price: "68000", stock: 8, image: "https://images.pexels.com/photos/16063802/pexels-photo-16063802.jpeg?auto=compress&cs=tinysrgb&w=900" },
    { store: "demo-market-finds", name: "Everyday wireless headphones", slug: "preview-wireless-headphones", category: "electronics", kind: "physical", price: "145000", stock: 5, image: "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=80" },
    { store: "demo-market-finds", name: "Studio ceramic serving set", slug: "preview-ceramic-serving-set", category: "home-living", kind: "physical", price: "92000", stock: 4, image: "https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=900&q=80" },
    { store: "demo-home-form", name: "Natural fibre basket pair", slug: "preview-fibre-baskets", category: "home-living", kind: "physical", price: "54000", stock: 7, image: "https://images.pexels.com/photos/32879941/pexels-photo-32879941.jpeg?auto=compress&cs=tinysrgb&w=900" },
    { store: "demo-home-form", name: "Hand-finished timber wall shelf", slug: "preview-timber-shelf", category: "home-living", kind: "physical", price: "185000", stock: 3, image: "https://images.unsplash.com/photo-1594620302200-9a762244a156?auto=format&fit=crop&w=900&q=80" },
    { store: "demo-home-form", name: "Cotton everyday wrap", slug: "preview-cotton-wrap", category: "fashion", kind: "physical", price: "47000", stock: 6, image: "https://images.pexels.com/photos/35856106/pexels-photo-35856106.jpeg?auto=compress&cs=tinysrgb&w=900" },
    { store: "demo-digital-studio", name: "Small business brand workbook", slug: "preview-brand-workbook", category: "e-books", kind: "digital", price: "18000", stock: 999, image: "https://images.unsplash.com/photo-1455390582262-044cdead277a?auto=format&fit=crop&w=900&q=80" },
    { store: "demo-digital-studio", name: "Social media launch template kit", slug: "preview-social-template-kit", category: "digital-templates", kind: "digital", price: "32000", stock: 999, image: "https://images.unsplash.com/photo-1558655146-d09347e92766?auto=format&fit=crop&w=900&q=80" },
  ] as const;
  for (const item of catalog) {
    const sellerId = storeIds.get(item.store);
    if (!sellerId) continue;
    await db.insert(products).values({
      sellerId,
      categoryId: categoryId(item.category),
      name: item.name,
      slug: item.slug,
      description: "Preview listing used to demonstrate the ZELVANTA marketplace experience. This is sample content, not a live commercial offer. Contact the platform team before treating availability or delivery as confirmed.",
      kind: item.kind,
      condition: "new",
      price: item.price,
      discountPrice: null,
      stock: item.stock,
      images: [item.image],
      status: "active",
      isDemo: true,
    }).onConflictDoNothing({ target: products.slug });
  }
  const serviceSeeds = [
    { seller: "demo-market-finds", name: "Small business product photography", slug: "preview-product-photography", category: "photography", price: "85000", city: "Kampala" },
    { seller: "demo-home-form", name: "Home styling consultation", slug: "preview-home-styling", category: "professional-consulting", price: "65000", city: "Jinja" },
  ];
  for (const service of serviceSeeds) {
    const sellerId = storeIds.get(service.seller);
    if (!sellerId) continue;
    await db.insert(services).values({
      sellerId,
      categoryId: categoryId(service.category),
      name: service.name,
      slug: service.slug,
      description: "Preview service listing only. This sample does not accept real bookings or represent an active provider.",
      startingPrice: service.price,
      city: service.city,
      durationMinutes: 60,
      status: "active",
      isDemo: true,
    }).onConflictDoUpdate({ target: services.slug, set: { isDemo: true } });
  }
  console.log(`Preview catalog is ready: ${categoryRows.length} categories, ${catalog.length} sample listings (marked isDemo), and ${serviceSeeds.length} sample services.`);
}

seed().catch((error) => {
  console.error("Database seed failed", error);
  process.exitCode = 1;
}).finally(async () => {
  await pool.end();
});
