import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sql } from "drizzle-orm";
import {
  DatabaseConfigurationError,
  assertRealDatabaseForFinancialOp,
  buildPoolConfig,
  db,
  getDatabaseSummary,
  getMigrationDatabaseUrl,
  isDatabaseConfigured,
  isMockDatabaseActive,
  parseDatabaseTarget,
  sanitizeDatabaseError,
} from "../src/db";

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const restore = () => {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).finally === "function") {
      return (result as Promise<void>).finally(restore);
    }
    restore();
    return Promise.resolve();
  } catch (error) {
    restore();
    throw error;
  }
}

describe("database fallback guardrails", () => {
  it("never enables the in-memory mock in production even when USE_IN_MEMORY_DB=true", async () => {
    await withEnv(
      { NODE_ENV: "production", DATABASE_URL: undefined, USE_IN_MEMORY_DB: "true" },
      async () => {
        assert.equal(isDatabaseConfigured(), false);
        assert.equal(isMockDatabaseActive(), false);
        await assert.rejects(() => db.execute(sql`select 1`), DatabaseConfigurationError);
        await assert.rejects(
          () => db.transaction(async () => "should-not-run"),
          DatabaseConfigurationError
        );
      }
    );
  });

  it("fails safely in development when neither DATABASE_URL nor USE_IN_MEMORY_DB is set", async () => {
    await withEnv(
      { NODE_ENV: "development", DATABASE_URL: undefined, USE_IN_MEMORY_DB: "false" },
      async () => {
        assert.equal(isMockDatabaseActive(), false);
        await assert.rejects(() => db.execute(sql`select 1`), DatabaseConfigurationError);
      }
    );
  });

  it("permits the in-memory fallback only in non-production with explicit USE_IN_MEMORY_DB=true", async () => {
    await withEnv(
      { NODE_ENV: "development", DATABASE_URL: undefined, USE_IN_MEMORY_DB: "true" },
      async () => {
        assert.equal(isMockDatabaseActive(), true);
        const result = await db.execute(sql`select 1`);
        assert.ok(result);
      }
    );
  });

  it("blocks financial operations against mock or unconfigured databases in all environments", async () => {
    await withEnv(
      { NODE_ENV: "development", DATABASE_URL: undefined, USE_IN_MEMORY_DB: "true" },
      () => {
        assert.throws(
          () => assertRealDatabaseForFinancialOp("checkout"),
          DatabaseConfigurationError
        );
      }
    );
    await withEnv(
      { NODE_ENV: "production", DATABASE_URL: undefined, USE_IN_MEMORY_DB: "true" },
      () => {
        assert.throws(
          () => assertRealDatabaseForFinancialOp("pesapal_reconciliation"),
          DatabaseConfigurationError
        );
      }
    );
  });
});

describe("Neon PostgreSQL compatibility", () => {
  it("detects Neon pooled connection strings and enforces TLS and compact pool tuning", async () => {
    await withEnv({ PG_POOL_MAX: undefined }, () => {
      const neonPooled =
        "postgresql://user:supersecret@ep-calm-hill-123456-pooler.eu-central-1.aws.neon.tech/zelvanta?sslmode=require";
      const target = parseDatabaseTarget(neonPooled);
      assert.equal(target.isNeon, true);
      assert.equal(target.isPooled, true);
      assert.equal(target.sslEnabled, true);
      assert.deepEqual(target.ssl, { rejectUnauthorized: true });
      assert.equal(target.poolMax, 5);

      const poolCfg = buildPoolConfig(neonPooled);
      assert.equal(poolCfg.max, 5);
      assert.equal(poolCfg.connectionTimeoutMillis, 10_000);
      assert.equal(poolCfg.idleTimeoutMillis, 20_000);
    });
  });

  it("prefers unpooled/direct Neon URL for migrations when configured", async () => {
    const pooled = "postgresql://u:p@ep-abc-pooler.us-east-2.aws.neon.tech/db?sslmode=require";
    const direct = "postgresql://u:p@ep-abc.us-east-2.aws.neon.tech/db?sslmode=require";
    await withEnv(
      { DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: direct, DIRECT_DATABASE_URL: undefined },
      () => {
        assert.equal(getMigrationDatabaseUrl(), direct);
      }
    );
    await withEnv(
      { DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: undefined, DIRECT_DATABASE_URL: direct },
      () => {
        assert.equal(getMigrationDatabaseUrl(), direct);
      }
    );
    await withEnv(
      { DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: undefined, DIRECT_DATABASE_URL: undefined },
      () => {
        assert.equal(getMigrationDatabaseUrl(), pooled);
      }
    );
  });

  it("keeps localhost Postgres without SSL when sslmode is not set", () => {
    const local = parseDatabaseTarget("postgresql://localuser:localpass@127.0.0.1:5432/zelvanta");
    assert.equal(local.isNeon, false);
    assert.equal(local.isPooled, false);
    assert.equal(local.sslEnabled, false);
    assert.equal(local.ssl, undefined);
  });

  it("redacts connection string credentials in error logs and summaries", async () => {
    const secretUrl =
      "postgresql://neon_owner:TOP_SECRET_PASS@ep-abc-pooler.us-east-2.aws.neon.tech/zelvanta?sslmode=require";
    const redacted = sanitizeDatabaseError(new Error(`Connection failed for ${secretUrl}`));
    assert.equal(redacted.includes("TOP_SECRET_PASS"), false);
    assert.ok(redacted.includes("postgresql://[REDACTED]"));

    await withEnv({ DATABASE_URL: secretUrl }, () => {
      const summary = getDatabaseSummary();
      assert.equal(summary.configured, true);
      assert.equal(summary.mode, "postgresql");
      assert.equal(summary.provider, "neon");
      assert.equal(summary.pooled, true);
      assert.equal(summary.sslEnabled, true);
      assert.equal(JSON.stringify(summary).includes("TOP_SECRET_PASS"), false);
    });
  });
});
