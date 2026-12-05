import { formatDateEtDash } from "./espn";

/**
 * Tiebreaker reference game for NHL weekly pick-em: latest kickoff on the
 * weekend's last slate day (Sunday ET date from week bounds), else latest on
 * the full Sat–Sun slate — same rule as prev-week-results.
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
      (g) => formatDateEtDash(new Date(g.date)) === weekendEndEt,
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
