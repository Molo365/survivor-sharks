/** Player row that may include a weekly combined-yards guess (NFL office pools). */
export type WeeklyTiebreakerGuessPlayer = {
  userId: number;
  weeklyTiebreakerGuess?: number | null;
};

export type WeeklyBonusTiebreakerCompact = {
  headline: string;
  /** e.g. `310 to 280 · actual 328` */
  detail: string | null;
  /** Single scannable line for chips and banners */
  line: string;
};

function formatGuessPair(guesses: number[]): string {
  if (guesses.length === 0) return "";
  if (guesses.length === 1) return String(guesses[0]);
  if (guesses.length === 2) return `${guesses[0]} to ${guesses[1]}`;
  return guesses.join(" · ");
}

/**
 * Short copy when weekly bonus (or week win) came down to combined-yards guesses.
 * Reused across NFL season chips, picks banner, and Confidence Weekly.
 */
export function weeklyBonusTiebreakerCompact(opts: {
  tiedPlayers: WeeklyTiebreakerGuessPlayer[];
  winnerUserIds: number[];
  actual: number | null;
  pending?: boolean;
}): WeeklyBonusTiebreakerCompact {
  const { tiedPlayers, winnerUserIds, actual, pending } = opts;
  const winnerSet = new Set(winnerUserIds);

  if (pending) {
    const line = "Points tie · tiebreaker pending";
    return { headline: "Points tie", detail: "tiebreaker pending", line };
  }

  const withGuess = tiedPlayers
    .map((p) => ({
      userId: p.userId,
      guess: p.weeklyTiebreakerGuess,
    }))
    .filter((p): p is { userId: number; guess: number } => typeof p.guess === "number");

  const sortedGuesses = [
    ...withGuess.filter((p) => winnerSet.has(p.userId)).map((p) => p.guess),
    ...withGuess
      .filter((p) => !winnerSet.has(p.userId))
      .map((p) => p.guess)
      .sort((a, b) => b - a),
  ];

  const guessPart = formatGuessPair(sortedGuesses);
  const actualPart = actual != null ? `actual ${actual}` : null;

  let detail: string | null = null;
  if (guessPart && actualPart) detail = `${guessPart} · ${actualPart}`;
  else if (guessPart) detail = guessPart;
  else if (actualPart) detail = actualPart;

  const headline = "Tiebreaker winner";
  const line = detail ? `${headline} · ${detail}` : headline;

  return { headline, detail, line };
}