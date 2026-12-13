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

/** Reminder deadlines anchor to Saturday 6 PM ET lock (card/reveal), not first tip-off. */
export function usesNbaWeekendSaturdayOfficeLockReminders(pool: {
  sport: string;
  poolType: string;
}): boolean {
  return pool.sport === "nba"
    && (pool.poolType === "nba_ats" || pool.poolType === "fast_break_multiplier");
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

const NBA_ATS_PREGAME_LOCK_MS = 5 * 60 * 1000;

/**
 * Pick submission for NBA ATS: locks at tip (5-minute pregame) or Saturday 6 PM for unstarted games.
 */
function nbaGameKickoffEtYmd(gameStartIso: string): string | null {
  const kickoff = new Date(gameStartIso);
  if (Number.isNaN(kickoff.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(kickoff);
}

export function nbaWeekendPoolGameSubmissionLocked(opts: {
  pool: { sport: string; poolType: string; sandboxMode?: boolean | null };
  gameStartIso: string;
  slateGameStartIsos: string[];
  saturdayEtFallback?: string | null;
  /** Closing Sunday (ET) of the Fri–Sun slate — enables late spread picks on Sunday games. */
  slateSundayEt?: string | null;
  gameHasSpread?: boolean;
  nowMs?: number;
}): boolean {
  if (opts.pool.sandboxMode) return false;
  if (!isNbaWeekendOfficePool(opts.pool) || opts.pool.poolType !== "nba_ats") {
    return false;
  }
  const now = opts.nowMs ?? Date.now();
  const kickoff = new Date(opts.gameStartIso).getTime();
  if (!Number.isFinite(kickoff)) return false;
  if (now >= kickoff - NBA_ATS_PREGAME_LOCK_MS) return true;
  const saturdayLock = nbaSaturdaySixPmLockActive(
    opts.slateGameStartIsos,
    now,
    opts.saturdayEtFallback,
  );
  if (!saturdayLock) return false;
  const sundayEt = opts.slateSundayEt ?? null;
  if (
    opts.gameHasSpread
    && sundayEt
    && nbaGameKickoffEtYmd(opts.gameStartIso) === sundayEt
  ) {
    return false;
  }
  return true;
}

export function nbaWeekendPoolPeriodLocked(
  pool: { sport: string; poolType: string; sandboxMode?: boolean | null },
  slateGameStartIsos: string[],
  saturdayEtFallback?: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (pool.sandboxMode || !isNbaWeekendOfficePool(pool)) return false;
  return nbaSaturdaySixPmLockActive(slateGameStartIsos, nowMs, saturdayEtFallback);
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
  if (!isNbaWeekendOfficePool(opts.pool) || opts.pool.poolType !== "nba_ats") return false;
  return nbaSaturdaySixPmLockActive(
    opts.slateGameStartIsos,
    now,
    opts.saturdayEtFallback,
  );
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
  return nbaSaturdaySixPmLockActive(
    opts.slateGameStartIsos,
    opts.nowMs ?? Date.now(),
    opts.saturdayEtFallback,
  );
}
