import type { NflConfidenceWeeklyWinnerLeaderboard } from "./nflConfidenceWeeklyWinner";

function displayName(p: { displayName: string | null; username: string }): string {
  return p.displayName?.trim() || p.username;
}

export type NflConfidenceWeeklyWinnerFootnote = {
  useTiebreakerTitle: boolean;
  line: string;
};

/** Explain why one name won the week when the board shows a tie on points. */
export function nflConfidenceWeeklyWinnerFootnote(
  week: number,
  data: NflConfidenceWeeklyWinnerLeaderboard | undefined,
): NflConfidenceWeeklyWinnerFootnote | null {
  if (!data || data.actualPassingYards == null || data.players.length === 0) {
    return null;
  }

  const topPoints = Math.max(...data.players.map((p) => p.weekPoints));
  const tiedOnPoints = data.players.filter((p) => p.weekPoints === topPoints);
  if (tiedOnPoints.length <= 1) {
    return null;
  }

  const tiedNames = tiedOnPoints.map(displayName).join(" & ");
  const weekWinners = data.players.filter((p) => p.rank === 1);
  const splitWin =
    weekWinners.length > 1 || weekWinners.some((p) => p.potSplit);
  const winnerLabel = weekWinners.map(displayName).join(" & ");

  const actualPass = data.actualPassingYards;
  const actualRush = data.actualRushingYards;
  const actualParts: string[] = [];
  if (actualPass != null) actualParts.push(`${actualPass} pass yds`);
  if (actualRush != null) actualParts.push(`${actualRush} rush yds`);
  const actualLabel = actualParts.length > 0 ? actualParts.join(", ") : null;

  if (splitWin) {
    return {
      useTiebreakerTitle: true,
      line: `Week ${week}: ${tiedNames} tied at ${topPoints} pts and split the week after the combined-yards tiebreaker${
        actualLabel ? ` (actual ${actualLabel})` : ""
      }.`,
    };
  }

  return {
    useTiebreakerTitle: true,
    line: `Week ${week}: tied at ${topPoints} pts with ${tiedNames}. ${winnerLabel} won the week${
      actualLabel
        ? ` — closest combined passing-yards tiebreaker (actual ${actualLabel})`
        : " on the tiebreaker"
    }. The leaderboard still shows each player’s weekly points.`,
  };
}