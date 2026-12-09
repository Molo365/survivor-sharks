import type { NflConfidenceWeeklyWinnerLeaderboard } from "./nflConfidenceWeeklyWinner";
import { weeklyBonusTiebreakerCompact } from "./weeklyBonusTiebreakerCompact";

export type NflConfidenceWeeklyWinnerFootnote = {
  useTiebreakerTitle: boolean;
  headline: string;
  detail: string | null;
  line: string;
};

/** Compact note when one name won the week on a combined-yards tiebreaker. */
export function nflConfidenceWeeklyWinnerFootnote(
  _week: number,
  data: NflConfidenceWeeklyWinnerLeaderboard | undefined,
): NflConfidenceWeeklyWinnerFootnote | null {
  if (!data || data.players.length === 0) {
    return null;
  }

  const topPoints = Math.max(...data.players.map((p) => p.weekPoints));
  const tiedOnPoints = data.players.filter((p) => p.weekPoints === topPoints);
  if (tiedOnPoints.length <= 1) {
    return null;
  }

  const weekWinners = data.players.filter((p) => p.rank === 1);
  const splitWin =
    weekWinners.length > 1 || weekWinners.some((p) => p.potSplit);

  const actual =
    data.actualPassingYards != null && data.actualRushingYards != null
      ? data.actualPassingYards + data.actualRushingYards
      : data.actualPassingYards;

  if (splitWin) {
    const compact = weeklyBonusTiebreakerCompact({
      tiedPlayers: tiedOnPoints.map((p) => ({
        userId: p.userId,
        weeklyTiebreakerGuess: p.weeklyTiebreakerGuess ?? null,
      })),
      winnerUserIds: weekWinners.map((w) => w.userId),
      actual,
    });
    return {
      useTiebreakerTitle: true,
      headline: "Split on tiebreaker",
      detail: compact.detail,
      line: compact.detail ? `Split on tiebreaker · ${compact.detail}` : "Split on tiebreaker",
    };
  }

  const compact = weeklyBonusTiebreakerCompact({
    tiedPlayers: tiedOnPoints.map((p) => ({
      userId: p.userId,
      weeklyTiebreakerGuess: p.weeklyTiebreakerGuess ?? null,
    })),
    winnerUserIds: weekWinners.map((w) => w.userId),
    actual,
  });

  return {
    useTiebreakerTitle: true,
    ...compact,
  };
}