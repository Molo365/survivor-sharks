/** User-facing pool format label for badges (dashboard cards, pool header). */
export function poolTypeBadgeLabel(pool: {
  poolType: string;
  sport: string;
  pickFrequency?: string | null;
}): string | null {
  const pt = pool.poolType as string;
  if (pt === "pickem") {
    if (pool.sport === "championsleague" && pool.pickFrequency === "weekly") {
      return "Season Pick-Ems";
    }
    return pool.pickFrequency === "weekly" ? "Weekly Pick-Ems" : "Daily Pick-Ems";
  }
  if (pt === "crazy_8s" && pool.sport === "nhl") return "Hit the Ice";
  if (pt === "crazy_8s" && pool.sport === "nba") return "Fast Break";
  if (pt === "fast_break_multiplier") return "Fast Break Multiplier";
  if (pt === "crazy_8s") return "High Heat";
  if (pt === "pickem_season") return "Pick-Em Season";
  if (pt === "nfl_confidence") return "Confidence — Season";
  if (pt === "nfl_confidence_weekly") return "Confidence — Weekly";
  if (pt === "nba_ats") return "Weekend Pick-Ems";
  return null;
}