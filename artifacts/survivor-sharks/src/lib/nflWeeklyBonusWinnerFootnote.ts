import type { NflPickEmSeasonWeekResults } from "@workspace/api-client-react";

export type WeeklyBonusWinnerFootnote = {
  /** e.g. WEEK 13 BONUS WINNER when a tiebreaker picked the bonus winner */
  chipLabel: "WEEK_WINNER" | "WEEK_BONUS_WINNER";
  line: string;
};

function displayName(p: { displayName?: string | null; username: string }): string {
  return p.displayName?.trim() || p.username;
}

/**
 * Plain-language note for the LeaderChips row when last week's bonus was decided
 * by the combined-passing-yards tiebreaker after a tie on weekly score.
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

  const tiedNames = tiedOnScore.map(displayName).join(" & ");
  const scoreLabel =
    results.winners[0]!.total > 0
      ? `${topScore}/${results.winners[0]!.total} correct`
      : `${topScore} pts`;

  if (results.tiebreakerStatus === "pending") {
    return {
      chipLabel: "WEEK_WINNER",
      line: `Week ${week}: ${tiedNames} tied at ${scoreLabel}. Weekly bonus pays after the tiebreaker game (last kickoff on the slate).`,
    };
  }

  if (results.tiebreakerStatus !== "resolved") {
    return null;
  }

  const winnerLabel = results.winners.map(displayName).join(" & ");
  const actual =
    results.tiebreakerActual != null ? `${results.tiebreakerActual} combined pass yds` : null;

  if (results.winners.length === 1) {
    return {
      chipLabel: "WEEK_BONUS_WINNER",
      line: `Week ${week}: tied at ${scoreLabel} with ${tiedNames}. ${winnerLabel} won the weekly bonus${
        actual ? ` — closest tiebreaker guess (actual ${actual})` : " on the tiebreaker"
      }. Season standings still show everyone’s weekly score.`,
    };
  }

  return {
    chipLabel: "WEEK_BONUS_WINNER",
    line: `Week ${week}: ${tiedNames} tied at ${scoreLabel} and split the weekly bonus after the tiebreaker${
      actual ? ` (actual ${actual})` : ""
    }.`,
  };
}