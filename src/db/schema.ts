import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const accountRole = pgEnum("account_role", ["customer", "seller", "admin"]);
export const accountStatus = pgEnum("account_status", ["active", "suspended"]);
export const sellerStatus = pgEnum("seller_status", ["pending", "approved", "rejected", "suspended"]);
export const categoryType = pgEnum("category_type", ["physical", "digital", "service"]);
export const productKind = pgEnum("product_kind", ["physical", "digital"]);
export const productStatus = pgEnum("product_status", ["draft", "active", "inactive", "removed"]);
export const orderStatus = pgEnum("order_status", ["pending_payment", "confirmed", "processing", "dispatched", "delivered", "completed", "cancelled", "refunded"]);
export const paymentStatus = pgEnum("payment_status", ["pending", "paid", "failed", "refunded", "cancelled"]);
export const paymentMethod = pgEnum("payment_method", ["cash_on_delivery", "mtn_mobile_money", "airtel_money", "card"]);
export const ledgerKind = pgEnum("ledger_kind", ["sale", "commission", "payout", "refund", "adjustment"]);
export const bookingStatus = pgEnum("booking_status", ["pending", "accepted", "rejected", "paid", "completed", "cancelled"]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  fullName: text("full_name").notNull(),
  email: text("email").notNull().unique(),
  phone: text("phone"),
  passwordHash: text("password_hash").notNull(),
  role: accountRole("role").notNull().default("customer"),
  status: accountStatus("status").notNull().default("active"),
  emailVerified: boolean("email_verified").notNull().default(false),
  phoneVerified: boolean("phone_verified").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("users_role_idx").on(table.role), index("users_created_at_idx").on(table.createdAt)]);

export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("email_verify_user_idx").on(table.userId)]);

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("password_reset_user_idx").on(table.userId), index("password_reset_expires_idx").on(table.expiresAt)]);

export const sellers = pgTable("sellers", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  storeName: text("store_name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  city: text("city").notNull().default("Kampala"),
  country: text("country").notNull().default("Uganda"),
  phone: text("phone"),
  whatsapp: text("whatsapp"),
  logoUrl: text("logo_url"),
  bannerUrl: text("banner_url"),
  payoutDetails: jsonb("payout_details").$type<{ method?: string; accountName?: string; accountNumber?: string }>(),
  status: sellerStatus("status").notNull().default("pending"),
  isDemo: boolean("is_demo").notNull().default(false),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("sellers_status_idx").on(table.status), index("sellers_city_idx").on(table.city)]);

export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  type: categoryType("type").notNull().default("physical"),
  parentId: uuid("parent_id").references((): any => categories.id, { onDelete: "set null" }),
  icon: text("icon").notNull().default("package"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => [index("categories_type_active_idx").on(table.type, table.active)]);

export const products = pgTable("products", {
  id: uuid("id").defaultRandom().primaryKey(),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "restrict" }),
  categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  brand: text("brand"),
  kind: productKind("kind").notNull().default("physical"),
  condition: text("condition").notNull().default("new"),
  price: numeric("price", { precision: 14, scale: 2 }).notNull(),
  discountPrice: numeric("discount_price", { precision: 14, scale: 2 }),
  stock: integer("stock").notNull().default(0),
  images: jsonb("images").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  variations: jsonb("variations").$type<Array<{ name: string; options: string[] }>>().notNull().default(sql`'[]'::jsonb`),
  deliveryOptions: jsonb("delivery_options").$type<string[]>().notNull().default(sql`'["seller_delivery","collection"]'::jsonb`),
  status: productStatus("status").notNull().default("draft"),
  isDemo: boolean("is_demo").notNull().default(false),
  viewCount: integer("view_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("products_category_status_idx").on(table.categoryId, table.status),
  index("products_seller_status_idx").on(table.sellerId, table.status),
  index("products_created_at_idx").on(table.createdAt),
  index("products_price_idx").on(table.price),
]);

export const services = pgTable("services", {
  id: uuid("id").defaultRandom().primaryKey(),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "restrict" }),
  categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull(),
  images: jsonb("images").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  startingPrice: numeric("starting_price", { precision: 14, scale: 2 }).notNull(),
  city: text("city").notNull().default("Kampala"),
  durationMinutes: integer("duration_minutes").notNull().default(60),
  availability: jsonb("availability").$type<Array<{ day: string; start: string; end: string }>>().notNull().default(sql`'[]'::jsonb`),
  status: productStatus("status").notNull().default("draft"),
  isDemo: boolean("is_demo").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("services_status_category_idx").on(table.status, table.categoryId)]);

export const cartItems = pgTable("cart_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  quantity: integer("quantity").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("cart_items_user_product_unique").on(table.userId, table.productId)]);

export const wishlists = pgTable("wishlists", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("wishlists_user_product_unique").on(table.userId, table.productId)]);

export const checkouts = pgTable("checkouts", {
  id: uuid("id").defaultRandom().primaryKey(),
  checkoutNumber: text("checkout_number").notNull().unique(),
  buyerId: uuid("buyer_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  method: paymentMethod("method").notNull(),
  paymentState: paymentStatus("payment_state").notNull().default("pending"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("checkouts_buyer_idempotency_unique").on(table.buyerId, table.idempotencyKey), index("checkouts_buyer_created_idx").on(table.buyerId, table.createdAt)]);

export const orders = pgTable("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  checkoutId: uuid("checkout_id").notNull().references(() => checkouts.id, { onDelete: "restrict" }),
  orderNumber: text("order_number").notNull().unique(),
  buyerId: uuid("buyer_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "restrict" }),
  status: orderStatus("status").notNull().default("pending_payment"),
  method: paymentMethod("method").notNull(),
  paymentState: paymentStatus("payment_state").notNull().default("pending"),
  subtotal: numeric("subtotal", { precision: 14, scale: 2 }).notNull(),
  deliveryAmount: numeric("delivery_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  commissionAmount: numeric("commission_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  sellerEarnings: numeric("seller_earnings", { precision: 14, scale: 2 }).notNull().default("0"),
  currency: text("currency").notNull().default("UGX"),
  deliveryAddress: jsonb("delivery_address").$type<{ name?: string; phone?: string; district?: string; address?: string; notes?: string }>(),
  deliveryMode: text("delivery_mode").notNull().default("seller_delivery"),
  trackingReference: text("tracking_reference"),
  idempotencyKey: text("idempotency_key"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("orders_checkout_idx").on(table.checkoutId),
  index("orders_buyer_created_idx").on(table.buyerId, table.createdAt),
  index("orders_seller_created_idx").on(table.sellerId, table.createdAt),
  index("orders_status_idx").on(table.status),
]);

export const orderItems = pgTable("order_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "restrict" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  productName: text("product_name").notNull(),
  unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
  quantity: integer("quantity").notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
}, (table) => [index("order_items_order_idx").on(table.orderId)]);

export const deliveryPartners = pgTable("delivery_partners", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  contactPhone: text("contact_phone"),
  zones: jsonb("zones").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deliveryTracking = pgTable("delivery_tracking", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  partnerId: uuid("partner_id").references(() => deliveryPartners.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  trackingReference: text("tracking_reference"),
  location: text("location"),
  message: text("message").notNull(),
  estimatedAt: timestamp("estimated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("delivery_tracking_order_idx").on(table.orderId, table.createdAt)]);

export const digitalAccess = pgTable("digital_access", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderItemId: uuid("order_item_id").notNull().references(() => orderItems.id, { onDelete: "restrict" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  privateStoragePath: text("private_storage_path").notNull(),
  downloadLimit: integer("download_limit").notNull().default(5),
  downloadCount: integer("download_count").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("digital_access_item_user_unique").on(table.orderItemId, table.userId)]);

export const payments = pgTable("payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  checkoutId: uuid("checkout_id").notNull().references(() => checkouts.id, { onDelete: "restrict" }),
  orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
  provider: text("provider").notNull(),
  providerReference: text("provider_reference").unique(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("UGX"),
  status: paymentStatus("status").notNull().default("pending"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  providerPayload: jsonb("provider_payload"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("payments_checkout_idx").on(table.checkoutId),
  index("payments_order_idx").on(table.orderId),
]);

export const sellerBalances = pgTable("seller_balances", {
  sellerId: uuid("seller_id").primaryKey().references(() => sellers.id, { onDelete: "cascade" }),
  pending: numeric("pending", { precision: 14, scale: 2 }).notNull().default("0"),
  available: numeric("available", { precision: 14, scale: 2 }).notNull().default("0"),
  paidOut: numeric("paid_out", { precision: 14, scale: 2 }).notNull().default("0"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ledgerEntries = pgTable("ledger_entries", {
  id: uuid("id").defaultRandom().primaryKey(),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "restrict" }),
  orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
  kind: ledgerKind("kind").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("UGX"),
  description: text("description").notNull(),
  reference: text("reference").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("ledger_seller_created_idx").on(table.sellerId, table.createdAt)]);

export const payoutRequests = pgTable("payout_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  status: text("status").notNull().default("requested"),
  reference: text("reference").unique(),
  adminNote: text("admin_note"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (table) => [
  index("payout_requests_status_idx").on(table.status),
  index("payout_requests_seller_idx").on(table.sellerId, table.requestedAt),
]);

export const bookings = pgTable("bookings", {
  id: uuid("id").defaultRandom().primaryKey(),
  serviceId: uuid("service_id").notNull().references(() => services.id, { onDelete: "restrict" }),
  customerId: uuid("customer_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  status: bookingStatus("status").notNull().default("pending"),
  message: text("message").notNull().default(""),
  quotedPrice: numeric("quoted_price", { precision: 14, scale: 2 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("bookings_customer_idx").on(table.customerId, table.createdAt),
  uniqueIndex("bookings_active_slot_unique").on(table.serviceId, table.startsAt).where(sql`status in ('pending', 'accepted', 'paid')`),
]);

export const reviews = pgTable("reviews", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "restrict" }),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "restrict" }),
  rating: integer("rating").notNull(),
  body: text("body").notNull().default(""),
  sellerResponse: text("seller_response"),
  status: text("status").notNull().default("published"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("reviews_verified_purchase_unique").on(table.userId, table.orderId, table.productId)]);

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  buyerId: uuid("buyer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sellerId: uuid("seller_id").notNull().references(() => sellers.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("conversations_buyer_idx").on(table.buyerId), index("conversations_seller_idx").on(table.sellerId)]);

export const messages = pgTable("messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  senderId: uuid("sender_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  body: text("body").notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("messages_conversation_created_idx").on(table.conversationId, table.createdAt)]);

export const notifications = pgTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  body: text("body").notNull(),
  href: text("href"),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("notifications_user_created_idx").on(table.userId, table.createdAt)]);

export const promotions = pgTable("promotions", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  code: text("code").unique(),
  placement: text("placement").notNull().default("homepage"),
  discountPercent: integer("discount_percent"),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  active: boolean("active").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const reports = pgTable("reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  reporterId: uuid("reporter_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  targetType: text("target_type").notNull(),
  targetId: uuid("target_id").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("reports_status_created_idx").on(table.status, table.createdAt)]);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id"),
  details: jsonb("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("audit_logs_created_idx").on(table.createdAt)]);

export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const newsletterSubscribers = pgTable("newsletter_subscribers", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
