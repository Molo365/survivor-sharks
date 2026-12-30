import {
  buildOneShotCommissionerBalanceSheet,
  getOneShotPlayerLedger,
  isPaidOneShotCommissionerBalancesPool,
  oneShotPrizePeriodKey,
  type CommissionerBalancePlayer,
  type CommissionerBalanceSheet,
  type OneShotPlayerLedger,
} from "./one-shot-pool-commissioner-balances";

export {
  type CommissionerBalancePlayer,
  type CommissionerBalanceSheet,
};

export function nflBracketSeasonPrizePeriodKey(userId: number): string {
  return oneShotPrizePeriodKey("nfl_bracket", userId);
}

export function isNflBracketCommissionerBalancesPool(pool: {
  poolType: string;
  entryFee: number | null;
}): boolean {
  return (
    (pool.poolType as string) === "nfl_bracket"
    && isPaidOneShotCommissionerBalancesPool(pool)
  );
}

export async function buildNflBracketCommissionerBalanceSheet(
  pool: Parameters<typeof buildOneShotCommissionerBalanceSheet>[0],
  poolId: number,
): Promise<CommissionerBalanceSheet> {
  return buildOneShotCommissionerBalanceSheet(pool, poolId);
}

export type NflBracketPlayerLedger = OneShotPlayerLedger;

export async function getNflBracketPlayerLedger(
  pool: Parameters<typeof getOneShotPlayerLedger>[0],
  poolId: number,
  userId: number,
): Promise<NflBracketPlayerLedger | null> {
  return getOneShotPlayerLedger(pool, poolId, userId);
}