import type { EspnGame } from "./espn";
import { nbaWeekendPoolGameSubmissionLocked } from "./nba-slate-reveal";
import {
  hasPickableSundayGame,
  isNbaWeekendSlateSundayEt,
} from "./nba-multiplier-sunday-incomplete-remind-policy";

export function nbaAtsSundayIncompletePeriodKey(week: number, sundayEt: string): string {
  return `nba-ats|week-${week}|sunday-incomplete:${sundayEt}`;
}

export function shouldRunNbaAtsSundayIncompleteReminders(input: {
  todayEt: string;
  weekEndEt: string;
  games: EspnGame[];
  sundayEt: string;
  now: Date;
  slateGameStartIsos: string[];
  saturdayEt: string | null;
  spreadsByGameId: ReadonlySet<string>;
}): boolean {
  if (!isNbaWeekendSlateSundayEt(input.todayEt, input.weekEndEt)) return false;
  return hasPickableSundayGame({
    games: input.games,
    sundayEt: input.sundayEt,
    now: input.now,
    isGamePickable: (game) => {
      if (!input.spreadsByGameId.has(game.id)) return false;
      return !nbaWeekendPoolGameSubmissionLocked({
        pool: { sport: "nba", poolType: "nba_ats", sandboxMode: false },
        gameStartIso: game.date,
        slateGameStartIsos: input.slateGameStartIsos,
        saturdayEtFallback: input.saturdayEt,
        slateSundayEt: input.sundayEt,
        gameHasSpread: true,
        nowMs: input.now.getTime(),
      });
    },
  });
}