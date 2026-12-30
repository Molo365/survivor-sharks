import { db } from "@workspace/db";
import { entriesTable, poolsTable, usersTable } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import {
  loadWeeklyPickEmCommissionerPaidFlags,
  resolveEntryWeeksCollected,
} from "./weekly-pickem-commissioner-ledger";
import type { CommissionerBalancePlayer, CommissionerBalanceSheet } from "./pickem-season-commissioner-balances";

export { type CommissionerBalancePlayer, type CommissionerBalanceSheet };

export const ONE_SHOT_ENTRY_UNITS = 1;

/** Pools with a single buy-in and end-of-contest prizes (brackets, division predictors). */
export const ONE_SHOT_COMMISSIONER_POOL_TYPES = new Set([
  "nfl_bracket",
  "mlb_bracket",
  "wc_bracket",
  "nfl_division_predictor",
  "nhl_division_predictor",
  "group_stage_predictor",
]);

const PRIZE_PERIOD_PREFIX: Record<string, string> = {
  nfl_bracket: "nfl-bracket",
  mlb_bracket: "mlb-bracket",
  wc_bracket: "wc-bracket",
  nfl_division_predictor: "ndp",
  nhl_division_predictor: "nhl-ndp",
  group_stage_predictor: "gsp",
};

export function oneShotPrizePeriodPrefix(poolType: string): string | null {
  return PRIZE_PERIOD_PREFIX[poolType] ?? null;
}

export function oneShotPrizePeriodKey(poolType: string, userId: number): string {
  const prefix = oneShotPrizePeriodPrefix(poolType);
  if (!prefix) throw new Error(`Unknown one-shot pool type: ${poolType}`);
  return `${prefix}-prize-u${userId}`;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function seasonPrizeAmountFromEntry(prizeAmount: string | number | null): number {
  if (prizeAmount == null) return 0;
  const n = roundMoney(Number(prizeAmount));
  return n > 0 ? n : 0;
}

export function isPaidOneShotCommissionerBalancesPool(pool: {
  poolType: string;
  entryFee: number | null;
}): boolean {
  if (!ONE_SHOT_COMMISSIONER_POOL_TYPES.has(pool.poolType)) return false;
  return pool.entryFee != null && pool.entryFee > 0;
}

export async function buildOneShotCommissionerBalanceSheet(
  pool: typeof poolsTable.$inferSelect,
  poolId: number,
): Promise<CommissionerBalanceSheet> {
  const poolType = String(pool.poolType);
  const prizeKey = (userId: number) => oneShotPrizePeriodKey(poolType, userId);
  const paidFlags = await loadWeeklyPickEmCommissionerPaidFlags(poolId);

  const members = await db
    .select({
      userId: entriesTable.userId,
      username: usersTable.username,
      displayName: usersTable.displayName,
      prizeAmount: entriesTable.prizeAmount,
    })
    .from(entriesTable)
    .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
    .where(eq(entriesTable.poolId, poolId))
    .orderBy(usersTable.username);

  const entryFee = pool.entryFee ?? 0;

  const players: CommissionerBalancePlayer[] = members.map((m) => {
    const seasonPrizeAmount = seasonPrizeAmountFromEntry(m.prizeAmount);
    const seasonPrizePaid =
      seasonPrizeAmount > 0 && paidFlags.periodPaidKeys.has(prizeKey(m.userId));
    const seasonPrizeWon = seasonPrizePaid ? 0 : seasonPrizeAmount;
    const totalWon = seasonPrizeWon;
    const unitsCollected = resolveEntryWeeksCollected(
      m.userId,
      ONE_SHOT_ENTRY_UNITS,
      paidFlags,
    );
    const entryPaid = unitsCollected >= ONE_SHOT_ENTRY_UNITS && entryFee > 0;
    const entryFeeOwed =
      entryFee > 0 ? Math.max(0, entryFee * (ONE_SHOT_ENTRY_UNITS - unitsCollected)) : 0;
    const netBalance = entryFeeOwed - totalWon;

    return {
      userId: m.userId,
      username: m.username,
      displayName: m.displayName,
      entryFeeOwed,
      entryPaid,
      weeklyBonusWon: 0,
      seasonPrizeAmount,
      seasonPrizePaid,
      seasonPrizeWon,
      totalWon,
      netBalance,
      weeklyWins: [],
    };
  });

  const totalEntryExpected = entryFee * members.length;
  const totalEntryCollected = players.reduce(
    (s, p) => s + (entryFee > 0 ? entryFee - p.entryFeeOwed : 0),
    0,
  );
  const totalSeasonOwed = players.reduce((s, p) => s + p.seasonPrizeWon, 0);
  const netToCommissioner = totalEntryCollected - totalSeasonOwed;

  return {
    poolId,
    poolName: pool.name,
    entryFee,
    memberCount: members.length,
    weeklyBonusEnabled: false,
    weeklyBonusThresholdMet: false,
    poolIsActive: pool.isActive,
    weeklyBonusPeriods: [],
    summary: {
      totalEntryExpected,
      totalEntryCollected,
      totalWeeklyOwed: 0,
      totalSeasonOwed,
      totalOwedToPlayers: totalSeasonOwed,
      netToCommissioner,
    },
    players,
  };
}

export type OneShotPlayerLedger = {
  completedWeekCount: number;
  entryFee: number;
  entryWeeksCollected: number;
  entryFeeTotal: number;
  entryFeeRemaining: number;
  weeklyWon: number;
  outstandingNet: number;
};

export async function getOneShotPlayerLedger(
  pool: typeof poolsTable.$inferSelect,
  poolId: number,
  userId: number,
): Promise<OneShotPlayerLedger | null> {
  if (!isPaidOneShotCommissionerBalancesPool(pool)) return null;

  const poolType = String(pool.poolType);
  const [member] = await db
    .select({ userId: entriesTable.userId, prizeAmount: entriesTable.prizeAmount })
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!member) return null;

  const entryFee = pool.entryFee ?? 0;
  const paidFlags = await loadWeeklyPickEmCommissionerPaidFlags(poolId);
  const seasonPrizeAmount = seasonPrizeAmountFromEntry(member.prizeAmount);
  const seasonPrizePaid =
    seasonPrizeAmount > 0
    && paidFlags.periodPaidKeys.has(oneShotPrizePeriodKey(poolType, userId));
  const seasonPrizeOwed = seasonPrizePaid ? 0 : seasonPrizeAmount;

  const entryWeeksCollected = resolveEntryWeeksCollected(
    userId,
    ONE_SHOT_ENTRY_UNITS,
    paidFlags,
  );
  const entryFeeTotal = entryFee * ONE_SHOT_ENTRY_UNITS;
  const entryFeeRemaining = Math.max(
    0,
    entryFee * (ONE_SHOT_ENTRY_UNITS - entryWeeksCollected),
  );

  return {
    completedWeekCount: ONE_SHOT_ENTRY_UNITS,
    entryFee,
    entryWeeksCollected,
    entryFeeTotal,
    entryFeeRemaining,
    weeklyWon: 0,
    outstandingNet: entryFeeRemaining - seasonPrizeOwed,
  };
}