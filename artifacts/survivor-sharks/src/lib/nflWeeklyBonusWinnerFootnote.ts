import type { NflPickEmSeasonWeekResults } from "@workspace/api-client-react";
import {
  weeklyBonusTiebreakerCompact,
  type WeeklyBonusTiebreakerCompact,
} from "./weeklyBonusTiebreakerCompact";

export type WeeklyBonusWinnerFootnote = WeeklyBonusTiebreakerCompact & {
  chipLabel: "WEEK_WINNER" | "WEEK_BONUS_WINNER";
  week: number;
};

type WeekPlayer = NflPickEmSeasonWeekResults["players"][number] & {
  weeklyTiebreakerGuess?: number | null;
};

/**
 * Compact note when last week's bonus was decided by combined-yards tiebreaker.
 */
export function weeklyBonusWinnerFootnote(
  week: number,
  results: NflPickEmSeasonWeekResults | null | undefined,
): WeeklyBonusWinnerFootnote | null {
  if (!results?.hasResults || !results.weeklyBonus?.enabled || results.winners.length === 0) {
    return null;
  }

  const topScore = results.winners[0]!.correct;
  const tiedOnScore = results.players.filter((p) => p.correct === topScore);
  if (tiedOnScore.length <= 1) {
    return null;
  }

  const players = tiedOnScore as WeekPlayer[];

  if (results.tiebreakerStatus === "pending") {
    const compact = weeklyBonusTiebreakerCompact({
      tiedPlayers: players,
      winnerUserIds: [],
      actual: results.tiebreakerActual,
      pending: true,
    });
    return { week, chipLabel: "WEEK_WINNER", ...compact };
  }

  if (results.tiebreakerStatus !== "resolved") {
    return null;
  }

  const compact = weeklyBonusTiebreakerCompact({
    tiedPlayers: players,
    winnerUserIds: results.winners.map((w) => w.userId),
    actual: results.tiebreakerActual,
  });

  return {
    week,
    chipLabel: "WEEK_BONUS_WINNER",
    ...compact,
  };
}