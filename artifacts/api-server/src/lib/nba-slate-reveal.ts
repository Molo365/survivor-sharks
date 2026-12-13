import { etWallClockToUtc } from "./nfl-slate-reveal";
import { primaryNhlSaturdayEtDate } from "./nhl-slate-reveal";

/** NBA weekend office pools lock and reveal at 6:00 PM ET on the primary Saturday (Fri–Sun slate). */
export function isNbaWeekendOfficePool(pool: {
  sport: string;
  poolType: string;
}): boolean {
  if (pool.sport !== "nba") return false;
  if (pool.poolType === "nba_ats") return true;
  return pool.poolType === "crazy_8s" || pool.poolType === "fast_break_multiplier";
}

/** Reminder deadlines anchor to Saturday 6 PM ET (multiplier email tracks only; not ATS pick lock). */
export function usesNbaWeekendSaturdayOfficeLockReminders(pool: {
  sport: string;
  poolType: string;
}): boolean {
  return pool.sport === "nba" && pool.poolType === "fast_break_multiplier";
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

export const NBA_ATS_PREGAME_LOCK_MS = 5 * 60 * 1000;

export function nbaWeekendSlateLastKickoffMs(slateGameStartIsos: string[]): number | null {
  const kickoffs = slateGameStartIsos
    .map((iso) => new Date(iso).getTime())
    .filter(Number.isFinite);
  if (kickoffs.length === 0) return null;
  return Math.max(...kickoffs);
}

/**
 * Pick submission for NBA ATS: locks five minutes before that game's tip-off only.
 */
export function nbaWeekendPoolGameSubmissionLocked(opts: {
  pool: { sport: string; poolType: string; sandboxMode?: boolean | null };
  gameStartIso: string;
  slateGameStartIsos: string[];
  saturdayEtFallback?: string | null;
  nowMs?: number;
}): boolean {
  if (opts.pool.sandboxMode) return false;
  if (!isNbaWeekendOfficePool(opts.pool) || opts.pool.poolType !== "nba_ats") {
    return false;
  }
  const now = opts.nowMs ?? Date.now();
  const kickoff = new Date(opts.gameStartIso).getTime();
  if (!Number.isFinite(kickoff)) return false;
  return now >= kickoff - NBA_ATS_PREGAME_LOCK_MS;
}

export function nbaWeekendPoolPeriodLocked(
  pool: { sport: string; poolType: string; sandboxMode?: boolean | null },
  slateGameStartIsos: string[],
  _saturdayEtFallback?: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (pool.sandboxMode || !isNbaWeekendOfficePool(pool)) return false;
  if (pool.poolType === "nba_ats") {
    const lastKickoff = nbaWeekendSlateLastKickoffMs(slateGameStartIsos);
    return lastKickoff != null && nowMs >= lastKickoff - NBA_ATS_PREGAME_LOCK_MS;
  }
  return nbaSaturdaySixPmLockActive(slateGameStartIsos, nowMs, _saturdayEtFallback);
}

export function nbaWeekendPoolOpponentPickRevealed(opts: {
  pool: { sport: string; poolType: string; sandboxMode?: boolean | null };
  isOwnPick: boolean;
  result: string | null | undefined;
  gameStartIso: string | null | undefined;
  slateGameStartIsos: string[];
  saturdayEtFallback?: string | null;
  gameStarted?: boolean;
  nowMs?: number;
}): boolean {
  if (opts.isOwnPick) return true;
  if (opts.pool.sandboxMode) return opts.result != null && opts.result !== "pending";
  if (opts.result != null && opts.result !== "pending") return true;
  const now = opts.nowMs ?? Date.now();
  const started =
    opts.gameStarted ??
    (opts.gameStartIso != null && new Date(opts.gameStartIso).getTime() <= now);
  if (started) return true;
  return false;
}

export function nbaWeekendPoolTiebreakerGuessRevealed(opts: {
  pool: { sport: string; poolType: string; sandboxMode?: boolean | null; isActive?: boolean };
  requesterUserId: number;
  rowUserId: number;
  slateGameStartIsos: string[];
  saturdayEtFallback?: string | null;
  actualsKnown?: boolean;
  nowMs?: number;
}): boolean {
  if (opts.requesterUserId === opts.rowUserId) return true;
  if (opts.actualsKnown) return true;
  if (opts.pool.isActive === false) return true;
  if (opts.pool.sandboxMode) return true;
  if (!isNbaWeekendOfficePool(opts.pool)) return false;
  if (opts.pool.poolType === "nba_ats") {
    const lastKickoff = nbaWeekendSlateLastKickoffMs(opts.slateGameStartIsos);
    const now = opts.nowMs ?? Date.now();
    return lastKickoff != null && now >= lastKickoff;
  }
  return nbaSaturdaySixPmLockActive(
    opts.slateGameStartIsos,
    opts.nowMs ?? Date.now(),
    opts.saturdayEtFallback,
  );
}
