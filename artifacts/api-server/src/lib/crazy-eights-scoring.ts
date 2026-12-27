const FAST_BREAK_MULTIPLIER_PTS_DECIMALS = 2;

export function roundFastBreakMultiplierPoints(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** FAST_BREAK_MULTIPLIER_PTS_DECIMALS;
  return Math.round(n * factor) / factor;
}

export function crazyEightsCorrectPickPoints(
  poolType: string,
  pick: { confidencePoints: number | null; lockedDecimalOdds: number | null; result: string | null },
): number {
  if (pick.result !== "correct" || pick.confidencePoints == null) return 0;
  const cp = Number(pick.confidencePoints);
  if (!Number.isFinite(cp) || cp <= 0) return 0;
  if (poolType === "fast_break_multiplier") {
    const dec = pick.lockedDecimalOdds;
    if (dec == null || !Number.isFinite(dec) || dec < 1) return 0;
    return roundFastBreakMultiplierPoints(cp * dec);
  }
  return cp;
}
