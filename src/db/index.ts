import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

export class DatabaseConfigurationError extends Error {
  readonly code = "DB_NOT_CONFIGURED";
  constructor(message = "Database connection is not configured.") {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
}

export type DatabaseSummary = {
  configured: boolean;
  mode: "postgresql" | "mock" | "unconfigured";
  provider: "neon" | "postgresql" | "none";
  pooled: boolean;
  sslEnabled: boolean;
  poolMax: number;
};

/**
 * Redacts any credential-bearing PostgreSQL connection URL before logging.
 */
export function sanitizeDatabaseError(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown database error";
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[REDACTED]");
}

/**
 * Parses a PostgreSQL connection string safely (without returning or logging
 * credentials) and determines Neon/pooling/TLS settings for `node-postgres`.
 */
export function parseDatabaseTarget(connectionString: string): {
  isNeon: boolean;
  isPooled: boolean;
  sslEnabled: boolean;
  ssl: PoolConfig["ssl"];
  poolMax: number;
} {
  let hostname = "";
  let sslMode = "";
  try {
    const parsed = new URL(connectionString);
    hostname = parsed.hostname.toLowerCase();
    sslMode = (parsed.searchParams.get("sslmode") ?? "").toLowerCase();
  } catch {
    // Let pg report malformed URL errors cleanly without exposing raw input.
  }

  const isLocalHost =
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "";
  const isNeon = hostname.endsWith(".neon.tech");
  const isPooled = isNeon && hostname.includes("-pooler.");
  const explicitDisable = sslMode === "disable";
  const sslEnabled =
    !explicitDisable &&
    (isNeon ||
      sslMode === "require" ||
      sslMode === "verify-ca" ||
      sslMode === "verify-full" ||
      sslMode === "no-verify" ||
      (!isLocalHost && sslMode !== "prefer"));

  // Neon always requires TLS; `rejectUnauthorized: true` verifies the certificate chain.
  const ssl: PoolConfig["ssl"] = sslEnabled ? { rejectUnauthorized: true } : undefined;

  // Keep pools compact on Neon Free tier so serverless/Next.js instances don't exhaust limits.
  const defaultMax = isNeon ? 5 : 10;
  const parsedMax = Number(process.env.PG_POOL_MAX);
  const poolMax = Number.isFinite(parsedMax) && parsedMax > 0
    ? Math.max(1, Math.min(Math.trunc(parsedMax), 50))
    : defaultMax;

  return { isNeon, isPooled, sslEnabled, ssl, poolMax };
}

export function buildPoolConfig(connectionString: string): PoolConfig {
  const target = parseDatabaseTarget(connectionString);
  return {
    connectionString,
    ssl: target.ssl,
    max: target.poolMax,
    idleTimeoutMillis: 20_000,
    // Neon Free computes can take a few seconds to wake from scale-to-zero.
    connectionTimeoutMillis: target.isNeon ? 10_000 : 5_000,
    allowExitOnIdle: process.env.NODE_ENV !== "production",
  };
}

/**
 * Returns the connection URL for Drizzle migrations/DDL: prefers Neon's direct
 * unpooled connection string when provided, otherwise falls back to DATABASE_URL.
 */
export function getMigrationDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.DIRECT_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ""
  );
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

/**
 * The in-memory fallback is strictly opt-in for local development only.
 * Production builds/runtimes NEVER silently execute against in-memory storage.
 */
export function isMockDatabaseActive(): boolean {
  return (
    !isDatabaseConfigured() &&
    process.env.NODE_ENV !== "production" &&
    process.env.USE_IN_MEMORY_DB === "true"
  );
}

export function getDatabaseSummary(): DatabaseSummary {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const target = parseDatabaseTarget(databaseUrl);
    return {
      configured: true,
      mode: "postgresql",
      provider: target.isNeon ? "neon" : "postgresql",
      pooled: target.isPooled,
      sslEnabled: target.sslEnabled,
      poolMax: target.poolMax,
    };
  }
  if (isMockDatabaseActive()) {
    return {
      configured: false,
      mode: "mock",
      provider: "none",
      pooled: false,
      sslEnabled: false,
      poolMax: 0,
    };
  }
  return {
    configured: false,
    mode: "unconfigured",
    provider: "none",
    pooled: false,
    sslEnabled: false,
    poolMax: 0,
  };
}

/**
 * Financial mutations (checkout, payment reconciliation, ledger writes, COD,
 * refunds, payouts) must NEVER execute against an in-memory mock database.
 */
export function assertRealDatabaseForFinancialOp(operation: string): void {
  if (!isDatabaseConfigured()) {
    const message =
      process.env.NODE_ENV === "production"
        ? `Cannot run financial operation "${operation}": DATABASE_URL is required in production.`
        : `Cannot run financial operation "${operation}": real PostgreSQL DATABASE_URL is required (in-memory mock is blocked for financial operations).`;
    throw new DatabaseConfigurationError(message);
  }
}

function createMockPool(): Pool {
  return {
    query: async () => ({ rows: [] }),
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release: () => {},
    }),
    end: async () => {},
    on: () => {},
  } as unknown as Pool;
}

function createMockDb(): ReturnType<typeof drizzle> {
  const createChain = (): unknown => {
    const target = () => createChain();
    return new Proxy(target, {
      get(_t, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown[]) => unknown) => Promise.resolve([]).then(resolve);
        }
        if (prop === "catch") {
          return (reject: (r: unknown) => unknown) => Promise.resolve([]).catch(reject);
        }
        if (prop === "finally") {
          return (cb: () => void) => Promise.resolve([]).finally(cb);
        }
        if (prop === Symbol.toStringTag) return "MockQueryBuilder";
        return () => createChain();
      },
    });
  };

  const mockDb = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "transaction") {
          return async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb);
        }
        if (prop === "execute") {
          return async () => ({ rows: [] });
        }
        if (prop === "then" || prop === "catch" || prop === "finally") {
          return undefined;
        }
        return () => createChain();
      },
    }
  );

  return mockDb as ReturnType<typeof drizzle>;
}

function createUnavailableDb(): ReturnType<typeof drizzle> {
  const fail = () => {
    const message =
      process.env.NODE_ENV === "production"
        ? "DATABASE_URL is required in production. Refusing to fall back to in-memory storage."
        : "DATABASE_URL is not configured. Set DATABASE_URL or explicitly opt into USE_IN_MEMORY_DB=true for development.";
    return Promise.reject(new DatabaseConfigurationError(message));
  };

  const createFailingChain = (): unknown => {
    const target = () => createFailingChain();
    return new Proxy(target, {
      get(_t, prop) {
        if (prop === "then") {
          return (onFulfilled: unknown, onRejected: unknown) =>
            fail().then(onFulfilled as undefined, onRejected as undefined);
        }
        if (prop === "catch") {
          return (onRejected: unknown) => fail().catch(onRejected as undefined);
        }
        if (prop === "finally") {
          return (onFinally: unknown) => fail().finally(onFinally as undefined);
        }
        if (prop === Symbol.toStringTag) return "UnavailableQueryBuilder";
        return () => createFailingChain();
      },
    });
  };

  return new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "transaction" || prop === "execute") {
          return () => fail();
        }
        if (prop === "then" || prop === "catch" || prop === "finally") {
          return undefined;
        }
        return () => createFailingChain();
      },
    }
  ) as ReturnType<typeof drizzle>;
}

const globalForDb = globalThis as typeof globalThis & {
  __zelvantaPgPool?: Pool;
  __zelvantaPgPoolUrl?: string;
  __zelvantaPgDb?: ReturnType<typeof drizzle>;
  __zelvantaMockDbWarned?: boolean;
};

let activeMode: "real" | "mock" | "unavailable" | null = null;
let activePool: Pool | null = null;
let activeDb: ReturnType<typeof drizzle> | null = null;
let activeDatabaseUrl: string | undefined;

function resolveDb() {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (databaseUrl) {
    if (
      activeMode === "real" &&
      activeDb &&
      activePool &&
      activeDatabaseUrl === databaseUrl
    ) {
      return { pool: activePool, db: activeDb };
    }

    // Reuse one shared pool per worker in both dev and production to avoid connection leaks.
    let poolInstance = globalForDb.__zelvantaPgPool;
    let dbInstance = globalForDb.__zelvantaPgDb;
    if (!poolInstance || !dbInstance || globalForDb.__zelvantaPgPoolUrl !== databaseUrl) {
      poolInstance = new Pool(buildPoolConfig(databaseUrl));
      poolInstance.on("error", (error) => {
        console.error("[db] Unexpected idle PostgreSQL client error:", sanitizeDatabaseError(error));
      });
      dbInstance = drizzle(poolInstance);
      globalForDb.__zelvantaPgPool = poolInstance;
      globalForDb.__zelvantaPgPoolUrl = databaseUrl;
      globalForDb.__zelvantaPgDb = dbInstance;
    }

    activeMode = "real";
    activePool = poolInstance;
    activeDb = dbInstance;
    activeDatabaseUrl = databaseUrl;
    return { pool: activePool, db: activeDb };
  }

  if (isMockDatabaseActive()) {
    if (activeMode === "mock" && activeDb && activePool) {
      return { pool: activePool, db: activeDb };
    }
    if (!globalForDb.__zelvantaMockDbWarned) {
      console.warn(
        "[db] USE_IN_MEMORY_DB=true is active in non-production mode. No data will be persisted."
      );
      globalForDb.__zelvantaMockDbWarned = true;
    }
    activeMode = "mock";
    activePool = createMockPool();
    activeDb = createMockDb();
    activeDatabaseUrl = undefined;
    return { pool: activePool, db: activeDb };
  }

  activeMode = "unavailable";
  activePool = null;
  activeDb = createUnavailableDb();
  activeDatabaseUrl = undefined;
  return {
    pool: {
      query: async () => {
        throw new DatabaseConfigurationError();
      },
      connect: async () => {
        throw new DatabaseConfigurationError();
      },
      end: async () => {},
      on: () => {},
    } as unknown as Pool,
    db: activeDb,
  };
}

/**
 * Lazy proxy delegates to the resolved real PostgreSQL pool (Neon pooled or
 * standard Postgres) or—only when explicitly opted in during non-production
 * development—the mock client. Production without DATABASE_URL fails safely
 * on every query and transaction.
 */
export const pool = new Proxy({} as Pool, {
  get(_t, prop) {
    const resolved = resolveDb().pool;
    const value = Reflect.get(resolved, prop, resolved);
    return typeof value === "function" ? value.bind(resolved) : value;
  },
});

export const db = new Proxy({} as ReturnType<typeof drizzle>, {
  get(_t, prop) {
    if (prop === "then" || prop === "catch" || prop === "finally") {
      return undefined;
    }
    const resolved = resolveDb().db;
    const value = Reflect.get(resolved, prop, resolved);
    return typeof value === "function" ? value.bind(resolved) : value;
  },
});
