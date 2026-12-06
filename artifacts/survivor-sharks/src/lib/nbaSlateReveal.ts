/** Client mirror of api-server `nba-slate-reveal` (weekend office pools). */

import { etWallClockToUtc } from "./nflSlateReveal";
import { primaryNhlSaturdayEtDate } from "./nhlSlateReveal";

export function isNbaWeekendOfficePool(pool: {
  sport?: string;
  poolType?: string;
}): boolean {
  if (pool.sport !== "nba") return false;
  if (pool.poolType === "nba_ats") return true;
  return pool.poolType === "crazy_8s" || pool.poolType === "fast_break_multiplier";
}

export function nbaSaturdaySixPmLockInstant(
  gameStartIsos: string[],
  saturdayEtFallback?: string | null,
): Date | null {
  const saturday = primaryNhlSaturdayEtDate(gameStartIsos) ?? saturdayEtFallback ?? null;
  if (!saturday) return null;
  return etWallClockToUtc(saturday, 18, 0);
}

export function nbaSaturdaySixPmLockActive(
  gameStartIsos: string[],
  nowMs: number = Date.now(),
  saturdayEtFallback?: string | null,
): boolean {
  const lockAt = nbaSaturdaySixPmLockInstant(gameStartIsos, saturdayEtFallback);
  if (!lockAt) return false;
  return nowMs >= lockAt.getTime();
}