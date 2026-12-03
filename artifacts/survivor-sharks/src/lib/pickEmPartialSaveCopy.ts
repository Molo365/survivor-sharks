/** Short lock wording for pick'em partial-save toasts (sport-aware). */

export function pickEmPartialSaveOpenGameLockPhrase(opts: {
  sport: string;
  pickFrequency?: string | null;
  poolType?: string | null;
}): string {
  const weekly = opts.pickFrequency === "weekly";

  if (opts.sport === "nhl" && weekly) {
    return "each locks at puck drop (unstarted games lock Saturday at 7:00 PM ET)";
  }

  if (opts.sport === "nba" && opts.poolType === "nba_ats") {
    return "each locks five minutes before tip-off (unstarted games lock Saturday at 6:00 PM ET)";
  }

  if (opts.sport === "mlb") {
    return weekly
      ? "each locks 5 minutes before first pitch"
      : "each locks at first pitch";
  }

  if (opts.sport === "nba") {
    return "each locks five minutes before tip-off";
  }

  if (
    opts.sport === "worldcup" ||
    opts.sport === "intl" ||
    opts.sport === "mls" ||
    opts.sport === "superleague" ||
    opts.sport === "championsleague"
  ) {
    return "each locks at kickoff";
  }

  return "each locks 5 minutes before kickoff";
}