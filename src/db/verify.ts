import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  buildPoolConfig,
  getMigrationDatabaseUrl,
  isDatabaseConfigured,
  parseDatabaseTarget,
  sanitizeDatabaseError,
} from "./index";

const EXPECTED_TABLES = [
  "users",
  "email_verification_tokens",
  "password_reset_tokens",
  "sellers",
  "categories",
  "products",
  "services",
  "cart_items",
  "wishlists",
  "checkouts",
  "orders",
  "order_items",
  "delivery_partners",
  "delivery_tracking",
  "digital_access",
  "payments",
  "seller_balances",
  "ledger_entries",
  "payout_requests",
  "bookings",
  "reviews",
  "conversations",
  "messages",
  "notifications",
  "promotions",
  "reports",
  "audit_logs",
  "platform_settings",
  "newsletter_subscribers",
] as const;

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL is not configured. Skipping live PostgreSQL verification.");
    process.exitCode = 1;
    return;
  }

  const appUrl = process.env.DATABASE_URL!.trim();
  const migrationUrl = getMigrationDatabaseUrl();
  const appTarget = parseDatabaseTarget(appUrl);
  const migrationTarget = parseDatabaseTarget(migrationUrl);

  console.log("Database configuration summary (credentials redacted):");
  console.log(`- App connection: ${appTarget.isNeon ? "Neon" : "PostgreSQL"} (${appTarget.isPooled ? "pooled" : "direct"}, ssl=${appTarget.sslEnabled}, max=${appTarget.poolMax})`);
  console.log(`- Migration connection: ${migrationTarget.isNeon ? "Neon" : "PostgreSQL"} (${migrationTarget.isPooled ? "pooled" : "direct"}, ssl=${migrationTarget.sslEnabled})`);

  const verificationPool = new Pool({ ...buildPoolConfig(appUrl), max: 1 });
  let client;
  try {
    client = await verificationPool.connect();
    const meta = await client.query<{ version: string; current_database: string; current_schema: string }>(
      "SELECT version(), current_database(), current_schema()"
    );
    const info = meta.rows[0];
    console.log(`- Connected database: ${info.current_database} (schema: ${info.current_schema})`);
    console.log(`- Server version: ${info.version}`);

    const migCheck = await client.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations') AS exists"
    );
    if (migCheck.rows[0]?.exists) {
      const migCount = await client.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
      );
      console.log(`- Applied Drizzle migrations: ${migCount.rows[0]?.count ?? "0"}`);
    } else {
      console.log("- Applied Drizzle migrations: 0 (drizzle.__drizzle_migrations not yet created)");
    }

    const tableRows = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    );
    const present = new Set(tableRows.rows.map((row) => row.table_name));
    const missing = EXPECTED_TABLES.filter((table) => !present.has(table));
    console.log(`- Expected tables present: ${EXPECTED_TABLES.length - missing.length}/${EXPECTED_TABLES.length}`);
    if (missing.length > 0) {
      console.error(`- Missing tables: ${missing.join(", ")}`);
      process.exitCode = 1;
      return;
    }

    // Disposable read/write test inside a rolled-back transaction (leaves zero data behind).
    const probeEmail = `zelvanta-verify-${randomUUID()}@example.invalid`;
    await client.query("BEGIN");
    try {
      await client.query("INSERT INTO newsletter_subscribers (email) VALUES ($1)", [probeEmail]);
      const readBack = await client.query<{ email: string }>(
        "SELECT email FROM newsletter_subscribers WHERE email = $1",
        [probeEmail]
      );
      if (readBack.rows[0]?.email !== probeEmail) {
        throw new Error("Transactional read-back verification did not return inserted row.");
      }
      console.log("- Transactional write/read check: VERIFIED (rolled back cleanly)");
    } finally {
      await client.query("ROLLBACK");
    }
  } catch (error) {
    console.error("PostgreSQL verification failed:", sanitizeDatabaseError(error));
    process.exitCode = 1;
  } finally {
    client?.release();
    await verificationPool.end();
  }
}

void main();
