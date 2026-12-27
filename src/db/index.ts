import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

function createMockPool(): Pool {
  return {
    query: async () => ({ rows: [] }),
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release: () => {},
    }),
    end: async () => {},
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

const databaseUrl = process.env.DATABASE_URL;

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

let pool: Pool;
let db: ReturnType<typeof drizzle>;

try {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }
  pool =
    globalForDb.__arenaNextJsPostgresqlPool ??
    new Pool({
      connectionString: databaseUrl,
    });
  if (process.env.NODE_ENV !== "production") {
    globalForDb.__arenaNextJsPostgresqlPool = pool;
  }
  db = drizzle(pool);
} catch {
  console.warn("[AI Studio] Database not connected — using mock");
  pool = createMockPool();
  db = createMockDb();
}

export { pool, db };
