/** Client mirror of api-server `nhl-slate-reveal` for pick visibility guards. */

import { etWallClockToUtc } from "./nflSlateReveal";

function formatCalendarDateEt(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

function dayOfWeekSaturdayEt(instant: Date): boolean {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
  }).format(instant) === "Sat";
}

export function primaryNhlSaturdayEtDate(gameStartIsos: string[]): string | null {
  const saturdayCounts = new Map<string, number>();
  for (const iso of gameStartIsos) {
    if (!iso) continue;
    const instant = new Date(iso);
    if (!dayOfWeekSaturdayEt(instant)) continue;
    const etDate = formatCalendarDateEt(instant);
    saturdayCounts.set(etDate, (saturdayCounts.get(etDate) ?? 0) + 1);
  }
  if (saturdayCounts.size === 0) return null;
  return [...saturdayCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
}

export function nhlSaturdaySevenPmLockInstant(
  gameStartIsos: string[],
  saturdayEtFallback?: string | null,
): Date | null {
  const saturday = primaryNhlSaturdayEtDate(gameStartIsos) ?? saturdayEtFallback ?? null;
  if (!saturday) return null;
  return etWallClockToUtc(saturday, 19, 0);
}

export function nhlSaturdaySevenPmLockActive(
  gameStartIsos: string[],
  nowMs: number = Date.now(),
  saturdayEtFallback?: string | null,
): boolean {
  const lockAt = nhlSaturdaySevenPmLockInstant(gameStartIsos, saturdayEtFallback);
  if (!lockAt) return false;
  return nowMs >= lockAt.getTime();
}

export function isNhlWeekendOfficePool(pool: {
  sport?: string;
  poolType?: string;
  pickFrequency?: string | null;
}): boolean {
  if (pool.sport !== "nhl") return false;
  if (pool.poolType === "crazy_8s") return true;
  return pool.poolType === "pickem" && pool.pickFrequency === "weekly";
}