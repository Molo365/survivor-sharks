import type { Router } from "express";
import { db, poolsTable, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import { applyWeeklyPickEmCommissionerLedgerPatch } from "./weekly-pickem-commissioner-ledger";
import {
  buildOneShotCommissionerBalanceSheet,
  isPaidOneShotCommissionerBalancesPool,
  ONE_SHOT_ENTRY_UNITS,
} from "./one-shot-pool-commissioner-balances";

async function authorizeOneShotCommissioner(
  poolId: number,
  userId: number,
  expectedPoolType: string,
): Promise<
  | { ok: false; status: number; error: string }
  | { ok: true; pool: typeof poolsTable.$inferSelect }
> {
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) return { ok: false, status: 404, error: "Pool not found" };
  if ((pool.poolType as string) !== expectedPoolType) {
    return { ok: false, status: 400, error: "Wrong pool type for this endpoint" };
  }
  if (!isPaidOneShotCommissionerBalancesPool(pool)) {
    return { ok: false, status: 400, error: "Not a paid pool" };
  }

  const isCommissioner = pool.commissionerId === userId;
  const [userRow] = await db
    .select({ role: usersTable.role })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!isCommissioner && userRow?.role !== "admin") {
    return { ok: false, status: 403, error: "Commissioner or admin only" };
  }

  return { ok: true, pool };
}

/** GET/PATCH /commissioner-balances on a pool sub-router. */
export function mountOneShotCommissionerBalances(
  router: Router,
  expectedPoolType: string,
): void {
  router.get("/commissioner-balances", requireAuth, async (req, res) => {
    const poolId = Number(req.params.poolId);
    const auth = await authorizeOneShotCommissioner(poolId, req.user!.id, expectedPoolType);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const sheet = await buildOneShotCommissionerBalanceSheet(auth.pool, poolId);
    res.json(sheet);
  });

  router.patch("/commissioner-balances", requireAuth, async (req, res) => {
    const poolId = Number(req.params.poolId);
    const auth = await authorizeOneShotCommissioner(poolId, req.user!.id, expectedPoolType);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const body = req.body as {
      entryPaid?: { userId: number; paid: boolean };
      periodPaid?: { periodKey: string; paid: boolean };
      mergeDeviceState?: { entryUserIds?: number[]; periodKeys?: string[] };
    };

    const hasPatch =
      body?.entryPaid != null ||
      body?.periodPaid != null ||
      (body?.mergeDeviceState != null &&
        ((body.mergeDeviceState.entryUserIds?.length ?? 0) > 0 ||
          (body.mergeDeviceState.periodKeys?.length ?? 0) > 0));

    if (!hasPatch) {
      res.status(400).json({ error: "No ledger update provided" });
      return;
    }

    try {
      await applyWeeklyPickEmCommissionerLedgerPatch(poolId, body, {
        maxEntryWeeks: ONE_SHOT_ENTRY_UNITS,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid ledger update";
      res.status(400).json({ error: message });
      return;
    }

    const sheet = await buildOneShotCommissionerBalanceSheet(auth.pool, poolId);
    res.json(sheet);
  });
}