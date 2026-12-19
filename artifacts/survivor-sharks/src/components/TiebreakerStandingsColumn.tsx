import { cn } from "@/lib/utils";
import { tiebreakerStatLabel, type TiebreakerSport } from "@/lib/tiebreakerLabels";
import type { TiebreakerMatchupGame } from "@/components/TiebreakerGuessDialogUi";

function parseNhlSogTiebreakerHeader(header: string): { away: string; home: string; actualLabel: string } | null {
  const m = header.match(/^([A-Za-z]{2,4})\/([A-Za-z]{2,4})\s+SOG\s+\(([^)]+)\)\s*$/i);
  if (!m) return null;
  return { away: m[1].toUpperCase(), home: m[2].toUpperCase(), actualLabel: m[3] };
}

function parseNbaPtsTiebreakerHeader(header: string): { away: string; home: string; actualLabel: string } | null {
  const m = header.match(/^([A-Za-z]{2,4})\/([A-Za-z]{2,4})\s+PTS\s+\(([^)]+)\)\s*$/i);
  if (!m) return null;
  return { away: m[1].toUpperCase(), home: m[2].toUpperCase(), actualLabel: m[3] };
}

function parseNflPassTiebreakerHeader(header: string): { away: string; home: string; actualLabel: string } | null {
  const m = header.match(/^([A-Za-z]{2,4})\/([A-Za-z]{2,4})\s+PASS\s+\(([^)]+)\)\s*$/i);
  if (!m) return null;
  return { away: m[1].toUpperCase(), home: m[2].toUpperCase(), actualLabel: m[3] };
}

function parseTiebreakerHeaderFallback(header: string): { away: string; home: string; actualLabel: string } | null {
  return (
    parseNhlSogTiebreakerHeader(header)
    ?? parseNbaPtsTiebreakerHeader(header)
    ?? parseNflPassTiebreakerHeader(header)
  );
}

function abbrevPair(
  matchup: TiebreakerMatchupGame | null | undefined,
  headerFallback?: string | null,
): { away: string; home: string } | null {
  if (matchup) {
    const away = matchup.awayTeam.abbreviation ?? matchup.awayTeam.name;
    const home = matchup.homeTeam.abbreviation ?? matchup.homeTeam.name;
    if (away && home) return { away: away.toUpperCase(), home: home.toUpperCase() };
  }
  if (headerFallback) {
    const parsed = parseTiebreakerHeaderFallback(headerFallback);
    if (parsed) return { away: parsed.away, home: parsed.home };
  }
  return null;
}

const STAT_BOARD_LINE: Record<TiebreakerSport, string> = {
  nfl: "Combined pass yds",
  mlb: "Combined runs",
  nhl: "Combined SOG",
  nba: "Combined pts",
};

/** Compact yellow TB column for standings tables (abbreviations only — logos stay on submit dialogs). */
export function TiebreakerStandingsColumnHeader({
  sport = "nhl",
  matchup,
  headerFallback,
  actual,
  layout = "compact",
  className,
}: {
  sport?: TiebreakerSport;
  matchup?: TiebreakerMatchupGame | null;
  headerFallback?: string | null;
  actual?: number | null;
  /** Stacked: ref game and actual on separate lines (tighter mobile boards). */
  layout?: "compact" | "stacked";
  className?: string;
}) {
  const pair = abbrevPair(matchup, headerFallback);
  const parsed = headerFallback ? parseTiebreakerHeaderFallback(headerFallback) : null;
  const actualLabel =
    actual != null
      ? String(actual)
      : parsed?.actualLabel && parsed.actualLabel !== "TBD"
        ? parsed.actualLabel
        : null;

  const actualDisplay = actualLabel ?? "TBD";

  const actualBadge = (
    <span
      className={cn(
        "shrink-0 inline-flex items-center justify-center min-w-[2.25rem] h-7 px-1.5 rounded",
        "border border-yellow-500/50 bg-yellow-500/[0.06] font-bebas tabular-nums leading-none text-yellow-400",
        actualDisplay === "TBD" ? "text-xs tracking-wide" : "text-lg",
      )}
      title="Official combined actual"
    >
      {actualDisplay}
    </span>
  );

  const matchupLine = pair ? (
    <p
      className={cn(
        "font-semibold tracking-wide tabular-nums text-right leading-snug",
        layout === "stacked" ? "text-[10px] sm:text-[11px]" : "text-[9px] sm:text-[10px]",
      )}
    >
      <span className="underline decoration-yellow-400/50 underline-offset-2">{pair.away}</span>
      <span className="text-yellow-400/45 mx-0.5">{layout === "stacked" ? "@" : "/"}</span>
      <span className="underline decoration-yellow-400/50 underline-offset-2">{pair.home}</span>
    </p>
  ) : null;

  if (layout === "stacked") {
    return (
      <div
        className={cn(
          "flex flex-col items-end gap-1 text-yellow-400/90 pl-2 border-l border-yellow-500/20",
          "min-w-[5.5rem] max-w-[6.75rem] sm:min-w-[7.25rem] sm:max-w-none py-0.5",
          className,
        )}
      >
        <span className="text-[8px] sm:text-[9px] font-bold uppercase tracking-wider leading-none">
          Tiebreaker
        </span>
        <span className="text-[9px] sm:text-[10px] font-medium normal-case text-yellow-400/75 leading-snug text-right">
          <span className="sm:hidden">{STAT_BOARD_LINE[sport]}</span>
          <span className="hidden sm:inline">{tiebreakerStatLabel(sport)}</span>
        </span>
        {matchupLine && (
          <span className="text-[8px] uppercase tracking-wider text-yellow-400/50 leading-none">Ref game</span>
        )}
        {matchupLine}
        {actualBadge}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "text-right leading-tight text-yellow-400/90 pl-1.5 sm:pl-2 border-l border-yellow-500/20 min-w-[6.75rem] sm:min-w-[7.25rem]",
        className,
      )}
    >
      <span className="block text-[8px] sm:text-[9px] font-bold uppercase tracking-wider">Tiebreaker</span>
      <span className="block text-[8px] sm:text-[9px] font-medium normal-case text-yellow-400/80 leading-snug">
        {tiebreakerStatLabel(sport)}
      </span>
      <div className="mt-1 flex items-center justify-end gap-1.5">
        {matchupLine}
        {actualBadge}
      </div>
    </div>
  );
}

export function TiebreakerStandingsColumnGuess({
  guess,
  className,
}: {
  guess: number | null | undefined;
  className?: string;
}) {
  return (
    <div className={cn("text-right tabular-nums pl-1.5 sm:pl-2 border-l border-yellow-500/20 min-w-[2.25rem]", className)}>
      <span className="font-bebas text-lg sm:text-xl leading-none text-yellow-400">
        {guess ?? "—"}
      </span>
    </div>
  );
}
