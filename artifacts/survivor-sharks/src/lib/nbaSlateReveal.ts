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

function offsetEtDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Opponent standings totals (ceiling / pick counts) stay hidden until Sat 6 PM ET lock. */
export function nbaMultiplierOpponentStandingsMasked(opts: {
  friAnchorEt: string | null | undefined;
  gameStartIsos: string[];
  isOwnRow: boolean;
  sandboxMode?: boolean;
  nowMs?: number;
}): boolean {
  if (opts.sandboxMode || opts.isOwnRow) return false;
  const saturdayEt = opts.friAnchorEt ? offsetEtDate(opts.friAnchorEt, 1) : null;
  return !nbaSaturdaySixPmLockActive(opts.gameStartIsos, opts.nowMs, saturdayEt);
}