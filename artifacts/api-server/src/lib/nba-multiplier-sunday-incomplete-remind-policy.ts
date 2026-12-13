import type { EspnGame } from "./espn";

const PREGAME_LOCK_MS = 5 * 60 * 1000;

export function nbaMultiplierSundayIncompletePeriodKey(week: number, sundayEt: string): string {
  return `nba-multiplier|week-${week}|sunday-incomplete:${sundayEt}`;
}

export function gameKickoffEtYmd(gameStartIso: string): string | null {
  const kickoff = new Date(gameStartIso);
  if (Number.isNaN(kickoff.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(kickoff);
}

/** True on the slate's closing Sunday (ET). */
export function isNbaWeekendSlateSundayEt(todayEt: string, weekEndEt: string): boolean {
  return todayEt === weekEndEt;
}

export function hasPickableSundayGame(input: {
  games: EspnGame[];
  sundayEt: string;
  now: Date;
  isGamePickable: (game: EspnGame) => boolean;
}): boolean {
  const nowMs = input.now.getTime();
  for (const game of input.games) {
    if (gameKickoffEtYmd(game.date) !== input.sundayEt) continue;
    const kickoff = new Date(game.date).getTime();
    if (!Number.isFinite(kickoff)) continue;
    if (kickoff - PREGAME_LOCK_MS <= nowMs) continue;
    if (
      game.isPostponed
      || game.status === "suspended"
      || game.status === "postponed"
    ) {
      continue;
    }
    if (input.isGamePickable(game)) return true;
  }
  return false;
}

export function hasPickableSundayGameWithLine(input: {
  games: EspnGame[];
  sundayEt: string;
  linedGameIds: ReadonlySet<string>;
  now: Date;
}): boolean {
  return hasPickableSundayGame({
    games: input.games,
    sundayEt: input.sundayEt,
    now: input.now,
    isGamePickable: (game) => input.linedGameIds.has(game.id),
  });
}

export function shouldRunNbaMultiplierSundayIncompleteReminders(input: {
  todayEt: string;
  weekEndEt: string;
  games: EspnGame[];
  sundayEt: string;
  linedGameIds: ReadonlySet<string>;
  now: Date;
}): boolean {
  if (!isNbaWeekendSlateSundayEt(input.todayEt, input.weekEndEt)) return false;
  return hasPickableSundayGameWithLine({
    games: input.games,
    sundayEt: input.sundayEt,
    linedGameIds: input.linedGameIds,
    now: input.now,
  });
}