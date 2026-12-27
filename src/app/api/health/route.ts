import { db, getDatabaseSummary, isDatabaseConfigured } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  const summary = getDatabaseSummary();
  if (!isDatabaseConfigured()) {
    return Response.json(
      {
        ok: false,
        database: summary.mode,
        provider: summary.provider,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    await db.execute(sql`select 1`);
    return Response.json(
      {
        ok: true,
        database: "connected",
        provider: summary.provider,
        pooled: summary.pooled,
        ssl: summary.sslEnabled,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json(
      {
        ok: false,
        database: "unreachable",
        provider: summary.provider,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
