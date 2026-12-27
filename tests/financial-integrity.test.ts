import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getTableName, type SQL } from "drizzle-orm";
import {
  amountsEqual,
  calculateCommission,
  canTransitionPaymentState,
  fromMinorUnits,
  normalizeCommissionPercent,
  recordCodCollection,
  recordOnlinePaymentVerified,
  recordOrderRefundReversal,
  releaseOrderEarningsToAvailable,
  requestSellerPayout,
  resolveSellerPayout,
  toMinorUnits,
  type DbOrTx,
} from "../src/lib/payments/ledger";
import {
  checkouts,
  ledgerEntries,
  orders,
  payments,
  payoutRequests,
  sellerBalances,
} from "../src/db/schema";

type Row = Record<string, unknown>;

/**
 * Deterministic stateful fake Drizzle transaction harness that mirrors unique
 * reference idempotency, balance numeric deltas, order locking, and updates
 * used by `src/lib/payments/ledger.ts`.
 */
function createLedgerHarness() {
  const tables: Record<string, Row[]> = {
    [getTableName(checkouts)]: [],
    [getTableName(orders)]: [],
    [getTableName(payments)]: [],
    [getTableName(sellerBalances)]: [],
    [getTableName(ledgerEntries)]: [],
    [getTableName(payoutRequests)]: [],
    audit_logs: [],
  };

  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  function extractEquals(node: unknown): Record<string, unknown> {
    const conds: Record<string, unknown> = {};
    const walk = (item: unknown) => {
      if (!item || typeof item !== "object") return;
      const chunks = (item as { queryChunks?: unknown[] }).queryChunks;
      if (!Array.isArray(chunks)) return;
      let pendingCol: string | null = null;
      for (const chunk of chunks) {
        if (chunk && typeof chunk === "object" && "name" in chunk && typeof chunk.name === "string") {
          pendingCol = chunk.name;
        } else if (chunk && typeof chunk === "object" && "value" in chunk && pendingCol) {
          const val = (chunk as { value: unknown }).value;
          if (!Array.isArray(val)) {
            conds[pendingCol] = val;
            pendingCol = null;
          }
        } else if (chunk && typeof chunk === "object" && "queryChunks" in chunk) {
          walk(chunk);
        }
      }
    };
    walk(node);
    return conds;
  }

  const colMap: Record<string, string> = {
    seller_id: "sellerId",
    order_id: "orderId",
    checkout_id: "checkoutId",
    payment_state: "paymentState",
    commission_amount: "commissionAmount",
    seller_earnings: "sellerEarnings",
    completed_at: "completedAt",
    paid_out: "paidOut",
    admin_note: "adminNote",
    resolved_at: "resolvedAt",
    verified_at: "verifiedAt",
    provider_payload: "providerPayload",
    updated_at: "updatedAt",
  };

  function matchRow(row: Row, whereClause: unknown): boolean {
    if (!whereClause) return true;
    const eqs = extractEquals(whereClause);
    return Object.entries(eqs).every(([sqlCol, expected]) => {
      const prop = colMap[sqlCol] ?? sqlCol;
      return row[prop] === expected;
    });
  }

  function applyNumericSqlExpr(current: string, expr: unknown): string {
    if (typeof expr === "string" || typeof expr === "number") {
      return fromMinorUnits(toMinorUnits(expr));
    }
    const chunks = (expr as SQL | undefined)?.queryChunks ?? [];
    let text = "";
    const params: number[] = [];
    for (const chunk of chunks) {
      if (typeof chunk === "string" || typeof chunk === "number") {
        params.push(Number(chunk));
        text += ` ${String(chunk)} `;
      } else if (chunk && typeof chunk === "object" && "value" in chunk) {
        const v = (chunk as { value: unknown }).value;
        if (Array.isArray(v)) {
          text += v.join("");
        } else if (typeof v === "string" || typeof v === "number") {
          params.push(Number(v));
          text += ` ${String(v)} `;
        }
      } else if (chunk && typeof chunk === "object" && "name" in chunk) {
        text += ` ${(chunk as { name: string }).name} `;
      }
    }
    const currentMinor = toMinorUnits(current || "0");
    const isGreatest = text.includes("GREATEST(0,");
    const isSubtract = text.includes(" - ");
    const deltaMinor = params.length && Number.isFinite(params[0]) ? toMinorUnits(params[0]) : 0;
    let next = isSubtract ? currentMinor - deltaMinor : currentMinor + deltaMinor;
    if (isGreatest && next < 0) next = 0;
    return fromMinorUnits(next);
  }

  const tx = {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
        let filter: unknown;
        let max = Infinity;
        const exec = async () => {
          const rows = (tables[tableName] ?? []).filter((r) => matchRow(r, filter)).slice(0, max);
          if (!fields) return rows.map((r) => ({ ...r }));
          return rows.map((r) => {
            const out: Row = {};
            for (const key of Object.keys(fields)) out[key] = r[key];
            return out;
          });
        };
        const builder = {
          where: (w: unknown) => { filter = w; return builder; },
          for: () => builder,
          limit: (n: number) => { max = n; return builder; },
          then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => exec().then(res, rej),
        };
        return builder;
      },
    }),
    insert: (table: unknown) => {
      const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
      return {
        values: (input: Row | Row[]) => {
          const items = Array.isArray(input) ? input : [input];
          let ignoreConflict = false;
          let conflictUpdate: Record<string, unknown> | null = null;
          let doReturn = false;
          const run = async () => {
            const rows = (tables[tableName] ??= []);
            const affected: Row[] = [];
            for (const item of items) {
              const conflictKey =
                tableName === getTableName(ledgerEntries)
                  ? "reference"
                  : tableName === getTableName(payoutRequests)
                    ? "reference"
                    : tableName === getTableName(sellerBalances)
                      ? "sellerId"
                      : null;
              const existing =
                conflictKey && item[conflictKey] != null
                  ? rows.find((r) => r[conflictKey] === item[conflictKey])
                  : undefined;
              if (existing) {
                if (ignoreConflict) continue;
                if (conflictUpdate) {
                  for (const [k, v] of Object.entries(conflictUpdate)) {
                    if (k === "pending" || k === "available" || k === "paidOut") {
                      existing[k] = applyNumericSqlExpr(String(existing[k] ?? "0"), v);
                    } else {
                      existing[k] = v;
                    }
                  }
                  affected.push({ ...existing });
                }
                continue;
              }
              const row: Row = {
                id: item.id ?? nextId(tableName),
                ...item,
              };
              rows.push(row);
              affected.push({ ...row });
            }
            return doReturn ? affected : [];
          };
          const builder = {
            onConflictDoNothing: () => { ignoreConflict = true; return builder; },
            onConflictDoUpdate: (cfg: { set: Record<string, unknown> }) => { conflictUpdate = cfg.set; return builder; },
            returning: () => { doReturn = true; return builder; },
            then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej),
          };
          return builder;
        },
      };
    },
    update: (table: unknown) => {
      const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
      return {
        set: (changes: Record<string, unknown>) => {
          let filter: unknown;
          let doReturn = false;
          const run = async () => {
            const matched = (tables[tableName] ?? []).filter((r) => matchRow(r, filter));
            for (const row of matched) {
              for (const [k, v] of Object.entries(changes)) {
                if (v && typeof v === "object" && "queryChunks" in v) {
                  row[k] = applyNumericSqlExpr(String(row[k] ?? "0"), v);
                } else {
                  row[k] = v;
                }
              }
            }
            return doReturn ? matched.map((r) => ({ ...r })) : [];
          };
          const builder = {
            where: (w: unknown) => { filter = w; return builder; },
            returning: () => { doReturn = true; return builder; },
            then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej),
          };
          return builder;
        },
      };
    },
    delete: () => ({ where: async () => [] }),
  } as unknown as DbOrTx;

  return { tables, tx };
}

describe("commission and minor-unit math", () => {
  it("computes exact 6% commission with zero rounding drift", () => {
    const basic = calculateCommission("100000.00");
    assert.equal(basic.commissionPercent, 6);
    assert.equal(basic.commissionAmount, "6000.00");
    assert.equal(basic.sellerEarnings, "94000.00");

    for (const sample of ["100.05", "33333.33", "0.01", "145000", "999999.99"]) {
      const split = calculateCommission(sample, 6);
      assert.equal(
        split.commissionMinor + split.sellerEarningsMinor,
        split.subtotalMinor,
        `Conservation violated for ${sample}`
      );
    }
  });

  it("clamps commission rates to [0, 20] and falls back to 6%", () => {
    assert.equal(normalizeCommissionPercent(undefined), 6);
    assert.equal(normalizeCommissionPercent({ percent: 10 }), 10);
    assert.equal(normalizeCommissionPercent({ percent: 99 }), 20);
    assert.equal(normalizeCommissionPercent({ percent: -5 }), 0);
  });

  it("compares monetary amounts accurately in minor units", () => {
    assert.equal(amountsEqual("100000.00", 100000), true);
    assert.equal(amountsEqual("100000.01", "100000.00"), false);
  });
});

describe("payment state machine", () => {
  it("prevents terminal states from reverting", () => {
    assert.equal(canTransitionPaymentState("pending", "paid"), true);
    assert.equal(canTransitionPaymentState("paid", "refunded"), true);
    assert.equal(canTransitionPaymentState("paid", "failed"), false);
    assert.equal(canTransitionPaymentState("failed", "paid"), false);
    assert.equal(canTransitionPaymentState("refunded", "paid"), false);
    assert.equal(canTransitionPaymentState("cancelled", "paid"), false);
  });
});

describe("idempotent ledger, balances, refunds, COD, and payouts", () => {
  it("credits pending balance once on online verification and releases once to available on completion", async () => {
    const h = createLedgerHarness();
    const order = {
      id: "ord-1",
      checkoutId: "chk-1",
      sellerId: "sel-1",
      status: "confirmed",
      method: "mtn_mobile_money",
      paymentState: "paid",
      commissionAmount: "6000.00",
      sellerEarnings: "94000.00",
      completedAt: null as Date | null,
    };
    h.tables.orders.push(order);

    const first = await recordOnlinePaymentVerified(h.tx, order);
    const replay = await recordOnlinePaymentVerified(h.tx, order);
    assert.equal(first.credited, true);
    assert.equal(replay.credited, false);
    assert.equal(h.tables.ledger_entries.length, 2);
    assert.equal(h.tables.seller_balances[0].pending, "94000.00");
    assert.equal(h.tables.seller_balances[0].available, "0.00");

    const rel1 = await releaseOrderEarningsToAvailable(h.tx, "ord-1");
    const rel2 = await releaseOrderEarningsToAvailable(h.tx, "ord-1");
    assert.equal(rel1.released, true);
    assert.equal(rel2.released, false);
    assert.equal(h.tables.seller_balances[0].pending, "0.00");
    assert.equal(h.tables.seller_balances[0].available, "94000.00");
  });

  it("reverses refunds from pending before completion and available after completion without duplicates", async () => {
    const h = createLedgerHarness();
    const pendingOrder = {
      id: "ord-pending",
      sellerId: "sel-1",
      method: "card",
      commissionAmount: "3000.00",
      sellerEarnings: "47000.00",
      completedAt: null,
    };
    await recordOnlinePaymentVerified(h.tx, pendingOrder);
    const r1 = await recordOrderRefundReversal(h.tx, pendingOrder);
    const r2 = await recordOrderRefundReversal(h.tx, pendingOrder);
    assert.equal(r1.reversed, true);
    assert.equal(r1.bucket, "pending");
    assert.equal(r2.reversed, false);
    assert.equal(h.tables.seller_balances[0].pending, "0.00");

    const completedOrder = {
      id: "ord-done",
      checkoutId: "chk-2",
      sellerId: "sel-2",
      method: "airtel_money",
      paymentState: "paid",
      commissionAmount: "6000.00",
      sellerEarnings: "94000.00",
      completedAt: null,
    };
    h.tables.orders.push(completedOrder);
    await recordOnlinePaymentVerified(h.tx, completedOrder);
    await releaseOrderEarningsToAvailable(h.tx, "ord-done");
    const doneRow = h.tables.orders[0];
    const r3 = await recordOrderRefundReversal(h.tx, {
      id: "ord-done",
      sellerId: "sel-2",
      method: "airtel_money",
      commissionAmount: "6000.00",
      sellerEarnings: "94000.00",
      completedAt: doneRow.completedAt as Date,
    });
    assert.equal(r3.reversed, true);
    assert.equal(r3.bucket, "available");
    assert.equal(h.tables.seller_balances[1].available, "0.00");
  });

  it("handles multi-vendor COD collection accurately and only marks checkout paid when all orders are paid", async () => {
    const h = createLedgerHarness();
    h.tables.checkouts.push({ id: "chk-cod", paymentState: "pending" });
    h.tables.orders.push(
      {
        id: "ord-cod-1",
        checkoutId: "chk-cod",
        sellerId: "sel-a",
        method: "cash_on_delivery",
        status: "confirmed",
        paymentState: "pending",
        commissionAmount: "6000.00",
        sellerEarnings: "94000.00",
      },
      {
        id: "ord-cod-2",
        checkoutId: "chk-cod",
        sellerId: "sel-b",
        method: "cash_on_delivery",
        status: "confirmed",
        paymentState: "pending",
        commissionAmount: "3000.00",
        sellerEarnings: "47000.00",
      }
    );
    h.tables.payments.push(
      { id: "pay-1", orderId: "ord-cod-1", provider: "cash_on_delivery", status: "pending" },
      { id: "pay-2", orderId: "ord-cod-2", provider: "cash_on_delivery", status: "pending" }
    );

    const first = await recordCodCollection(h.tx, { orderId: "ord-cod-1", actorId: "sel-a-user" });
    assert.equal(first.ok, true);
    assert.equal(h.tables.checkouts[0].paymentState, "pending");
    assert.equal(h.tables.seller_balances[0].available, "-6000.00");

    const replay = await recordCodCollection(h.tx, { orderId: "ord-cod-1", actorId: "sel-a-user" });
    assert.equal(replay.alreadyPaid, true);
    assert.equal(h.tables.seller_balances[0].available, "-6000.00");

    await recordCodCollection(h.tx, {
      orderId: "ord-cod-2",
      actorId: "admin-1",
      collector: "platform",
    });
    assert.equal(h.tables.checkouts[0].paymentState, "paid");
    assert.equal(h.tables.seller_balances[1].available, "47000.00");
  });

  it("enforces balance limits and idempotency for seller payout requests and resolutions", async () => {
    const h = createLedgerHarness();
    h.tables.seller_balances.push({
      sellerId: "sel-payout",
      pending: "0.00",
      available: "100000.00",
      paidOut: "0.00",
    });

    const overdraft = await requestSellerPayout(h.tx, {
      sellerId: "sel-payout",
      amount: "150000.00",
      reference: "po-over",
      actorId: "seller-user",
    });
    assert.equal(overdraft.ok, false);

    const req1 = await requestSellerPayout(h.tx, {
      sellerId: "sel-payout",
      amount: "60000.00",
      reference: "po-1",
      actorId: "seller-user",
    });
    assert.equal(req1.ok, true);
    assert.equal(h.tables.seller_balances[0].available, "40000.00");

    const resolved = await resolveSellerPayout(h.tx, {
      payoutRequestId: req1.requestId!,
      action: "paid",
      adminId: "admin-1",
    });
    assert.equal(resolved.ok, true);
    assert.equal(h.tables.seller_balances[0].paidOut, "60000.00");

    // Cannot resolve twice
    const replay = await resolveSellerPayout(h.tx, {
      payoutRequestId: req1.requestId!,
      action: "rejected",
      adminId: "admin-1",
    });
    assert.equal(replay.ok, false);

    // Rejection restores available balance
    const req2 = await requestSellerPayout(h.tx, {
      sellerId: "sel-payout",
      amount: "25000.00",
      reference: "po-2",
      actorId: "seller-user",
    });
    assert.equal(req2.ok, true);
    assert.equal(h.tables.seller_balances[0].available, "15000.00");
    await resolveSellerPayout(h.tx, {
      payoutRequestId: req2.requestId!,
      action: "rejected",
      adminId: "admin-1",
    });
    assert.equal(h.tables.seller_balances[0].available, "40000.00");
  });
});
