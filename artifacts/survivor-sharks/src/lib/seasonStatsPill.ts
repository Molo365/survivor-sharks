/** Season-stats pill is for pre-game research; hide once the game is final. */
export function showSeasonStatsPill(gameStatus: string | null | undefined): boolean {
  if (!gameStatus) return true;
  const normalized = gameStatus.toLowerCase();
  if (normalized === "final" || normalized.includes("final")) return false;
  return true;
}