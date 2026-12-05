import { formatCalendarDateEt, formatDateEtDash, type EspnGame } from "./espn";

function dayOfWeekEtYmd(ymd: string): number {
  const [y, m, day] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, day!)).getUTCDay();
}

function addDaysEtYmd(ymd: string, delta: number): string {
  const [y, m, day] = ymd.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1, day!));
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Sat/Sun ET days covering the picks (adds missing partner day on the same weekend). */
export function expandNhlSatSunWeekendFromPickDates(pickDates: string[]): string[] {
  const days = new Set<string>();
  for (const d of pickDates) {
    days.add(d);
    const dow = dayOfWeekEtYmd(d);
    if (dow === 6) days.add(addDaysEtYmd(d, 1));
    else if (dow === 0) days.add(addDaysEtYmd(d, -1));
  }
  return [...days].sort();
}

function picksAllOnAnchorWeekend(pickDates: string[], anchorDays: string[]): boolean {
  const anchor = new Set(anchorDays);
  return pickDates.every((d) => anchor.has(d));
}

/** ESPN scoreboard `dates=` for tiebreaker loads (includes +1 day for late ET Sunday games). */
export function nhlPickemTiebreakerEspnFetchDays(weekendDaysEt: string[]): string[] {
  if (weekendDaysEt.length === 0) return weekendDaysEt;
  const days = new Set(weekendDaysEt);
  const last = weekendDaysEt.at(-1)!;
  days.add(addDaysEtYmd(last, 1));
  return [...days].sort();
}

function gameEtCalendarDays(g: EspnGame): string[] {
  const d = new Date(g.date);
  return [...new Set([formatCalendarDateEt(d), formatDateEtDash(d)])];
}

function gameOnWeekendEt(g: EspnGame, weekendDays: string[]): boolean {
  return gameEtCalendarDays(g).some((d) => weekendDays.includes(d));
}

/** Pick dates win when pool week anchors drift from stored pick `gameDate`s. */
export function deriveNhlPickemWeekendDaysFromPicks(
  picks: { gameDate: string }[],
  anchorDays: string[],
): string[] {
  if (picks.length === 0) return anchorDays;
  const fromPicks = [...new Set(picks.map((p) => p.gameDate))].sort();
  if (!picksAllOnAnchorWeekend(fromPicks, anchorDays)) {
    return expandNhlSatSunWeekendFromPickDates(fromPicks);
  }
  return [...new Set([...anchorDays, ...fromPicks])].sort();
}

export function lastSundayEtFromWeekendDays(days: string[]): string | undefined {
  const sundays = days.filter((d) => {
    const [y, m, day] = d.split("-").map(Number);
    return new Date(Date.UTC(y!, m! - 1, day!)).getUTCDay() === 0;
  });
  return sundays.at(-1) ?? days.at(-1);
}

/**
 * Load the full NHL pick-em weekend (Saturday + Sunday ET) for tiebreaker actuals.
 * Validates against pick gameIds/dates; re-fetches canonical weekend days when the
 * slate fetch is stale or missing picks — but always returns the complete weekend,
 * not only games players picked (same rule as auto-eliminator weekly closure).
 */
export async function resolveNhlPickemTiebreakerSlate(
  espnGames: EspnGame[],
  picks: { gameId: string; gameDate: string }[],
  seasonType: number,
  weekendDaysEt: string[],
  fetchDate: (espnYyyymmdd: string) => Promise<EspnGame[]>,
): Promise<EspnGame[]> {
  const pickIds = new Set(picks.map((p) => p.gameId));
  const pickDates = [...new Set(picks.map((p) => p.gameDate))].sort();
  const effectiveWeekendDays =
    picks.length > 0 && !picksAllOnAnchorWeekend(pickDates, weekendDaysEt)
      ? expandNhlSatSunWeekendFromPickDates(pickDates)
      : picks.length > 0 && pickDates.some((d) => !weekendDaysEt.includes(d))
        ? [...new Set([...weekendDaysEt, ...pickDates])].sort()
        : weekendDaysEt;
  const espnFetchDays = nhlPickemTiebreakerEspnFetchDays(effectiveWeekendDays);

  let slate = espnGames.filter(
    (g) => g.seasonType === seasonType && gameOnWeekendEt(g, effectiveWeekendDays),
  );
  const picksOnSlate =
    picks.length === 0
    || [...pickIds].every((id) => slate.some((g) => g.id === id));
  const picksInWeekend =
    picks.length === 0
    || picks.every((p) => effectiveWeekendDays.includes(p.gameDate));

  if (slate.length > 0 && picksOnSlate && picksInWeekend) return slate;

  const seen = new Set<string>();
  const loaded: EspnGame[] = [];
  for (const gameDate of espnFetchDays) {
    const dayGames = await fetchDate(gameDate.replace(/-/g, ""));
    for (const g of dayGames) {
      if (g.seasonType !== seasonType || seen.has(g.id)) continue;
      const include = picks.length > 0
        ? pickIds.has(g.id) || gameOnWeekendEt(g, effectiveWeekendDays)
        : gameOnWeekendEt(g, effectiveWeekendDays);
      if (!include) continue;
      seen.add(g.id);
      loaded.push(g);
    }
  }
  return loaded.length > 0 ? loaded : slate;
}

/**
 * Tiebreaker reference game for NHL weekly pick-em: latest kickoff on the
 * weekend's last slate day (Sunday ET date from week bounds), else latest on
 * the full Sat–Sun slate — same rule as prev-week-results / auto-eliminator.
 */
export function pickNhlWeeklyTiebreakerGame<T extends { date: string }>(
  games: T[],
  weekendEndEt?: string,
): T | null {
  if (games.length === 0) return null;
  const sorted = [...games].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );
  if (weekendEndEt) {
    const onEndDay = sorted.filter(
      (g) => formatCalendarDateEt(new Date(g.date)) === weekendEndEt
        || formatDateEtDash(new Date(g.date)) === weekendEndEt,
    );
    if (onEndDay.length > 0) return onEndDay[onEndDay.length - 1]!;
  }
  return sorted[sorted.length - 1] ?? null;
}

export function isNhlWeeklyPickemPool(pool: {
  sport: string;
  poolType: string;
  pickFrequency: string;
}): boolean {
  return pool.sport === "nhl" && pool.poolType === "pickem" && pool.pickFrequency === "weekly";
}

export function isNbaAtsPickemPool(pool: { poolType: string }): boolean {
  return pool.poolType === "nba_ats";
}

/** Standings: reveal when kickoffReveal is true (office pool lock or game started). */
export function revealTiebreakerGuessForStandings(
  pool: { sport: string; poolType: string; pickFrequency: string },
  guess: number | null,
  kickoffReveal: boolean,
): boolean {
  if (guess == null) return false;
  return kickoffReveal;
}

export function formatNhlSogTiebreakerColumnHeader(
  awayAbbreviation: string,
  homeAbbreviation: string,
  actualShotsOnGoal: number | null,
): string {
  const actual = actualShotsOnGoal != null ? String(actualShotsOnGoal) : "TBD";
  return `${awayAbbreviation}/${homeAbbreviation} SOG (${actual})`;
}

/** Fast Break / NBA Crazy 8s weekend grid — combined points on last game. */
export function formatNbaPointsTiebreakerColumnHeader(
  awayAbbreviation: string,
  homeAbbreviation: string,
  actualCombinedPoints: number | null,
): string {
  const actual = actualCombinedPoints != null ? String(actualCombinedPoints) : "TBD";
  return `${awayAbbreviation}/${homeAbbreviation} PTS (${actual})`;
}