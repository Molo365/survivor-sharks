import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { Loader2, X } from "lucide-react";
import { TiebreakerActualsCard } from "@/components/TiebreakerActualsCard";
import {
  PoolLeaderboardGrid,
  type WeekCellDescriptor,
  type LeaderboardPlayer,
} from "@/components/PoolLeaderboardGrid";
import {
  useGetNflPickEmSeasonWeekResults,
  getGetNflPickEmSeasonWeekResultsQueryKey,
} from "@workspace/api-client-react";
import type {
  NflPickEmSeasonLeaderboardEntry,
  NflPickEmSeasonWeekResults,
  NflPickEmSeasonGame,
  NflPickEmSeasonPlayerPick,
} from "@workspace/api-client-react";
import { nflAtsSpreadLabelForTeam } from "@/lib/nflAtsSpreadLabel";
import { NflMatchupStatsTrigger, nflMatchupGameFromTeams } from "@/components/NflMatchupStatsTrigger";

// ── PickEm player shape (must satisfy LeaderboardPlayer) ─────────────────────

type PickEmPlayer = NflPickEmSeasonLeaderboardEntry & LeaderboardPlayer;

// ── Pick card (no confidence badge, just team + matchup + W/L) ────────────────

function PickCard({
  game,
  pick,
}: {
  game?: NflPickEmSeasonGame | null;
  pick: NflPickEmSeasonPlayerPick;
}) {
  const isCorrect = pick.result === "correct";
  const isIncorrect = pick.result === "incorrect";

  if (!pick.pickedTeamId) {
    const matchupLabel = game
      ? `${game.awayTeam.abbreviation} @ ${game.homeTeam.abbreviation}`
      : null;
    return (
      <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-border/30 bg-muted/10">
        <div className="shrink-0 w-7 h-7 rounded-full bg-muted/30 flex items-center justify-center">
          <span className="text-muted-foreground/20 text-xs">—</span>
        </div>
        <div className="min-w-0 flex-1">
          {matchupLabel && (
            <p className="text-[10px] text-muted-foreground/50 truncate leading-tight">
              {matchupLabel}
            </p>
          )}
        </div>
      </div>
    );
  }

  const pickedTeam = game
    ? pick.pickedTeamId === game.awayTeam.id
      ? game.awayTeam
      : game.homeTeam
    : null;

  const logoUrl = pickedTeam?.logoUrl ?? null;
  const teamName = pickedTeam?.name ?? pick.pickedTeamName;
  const abbr =
    pickedTeam?.abbreviation ??
    pick.pickedTeamName.slice(0, 3).toUpperCase();
  const matchup = game
    ? `${game.awayTeam.abbreviation} @ ${game.homeTeam.abbreviation}`
    : null;
  const spreadLabel =
    game && pick.pickedTeamId
      ? nflAtsSpreadLabelForTeam(pick.pickedTeamId, game)
      : null;

  return (
    <div
      className={cn(
        "flex items-center gap-2.5 px-3 py-2 rounded-lg border",
        isCorrect
          ? "border-green-500/25 bg-green-500/[0.06]"
          : isIncorrect
            ? "border-destructive/25 bg-destructive/[0.06]"
            : "border-border/30 bg-muted/10",
      )}
    >
      {logoUrl ? (
        <div className="shrink-0 w-7 h-7 rounded-full bg-white/90 p-0.5 flex items-center justify-center">
          <img
            src={logoUrl}
            alt={abbr}
            className="w-full h-full object-contain"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = "none";
            }}
          />
        </div>
      ) : (
        <div className="shrink-0 w-7 h-7 rounded-full bg-muted/30 flex items-center justify-center">
          <span className="text-[9px] font-bold uppercase">{abbr}</span>
        </div>
      )}

      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-foreground truncate leading-tight">
          {teamName}
          {spreadLabel && (
            <span className="ml-1.5 font-mono text-[11px] text-yellow-400">
              {spreadLabel}
            </span>
          )}
        </p>
        {matchup && (
          <p className="text-[10px] text-muted-foreground/50 truncate leading-tight">
            {matchup}
          </p>
        )}
      </div>

      <div className="shrink-0 flex flex-col items-end gap-1">
        {game && (
          <NflMatchupStatsTrigger
            gameStatus={game.status}
            game={nflMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
          />
        )}
        <span
          className={cn(
            "text-[11px] font-bold px-1.5 py-0.5 rounded border leading-none",
            isCorrect
              ? "text-green-400 bg-green-500/10 border-green-500/25"
              : isIncorrect
                ? "text-destructive/80 bg-destructive/10 border-destructive/25"
                : "text-muted-foreground/40 bg-muted/10 border-border/30",
          )}
        >
          {isCorrect ? "✓" : isIncorrect ? "✗" : "–"}
        </span>
      </div>
    </div>
  );
}

// ── Pick detail expand panel ──────────────────────────────────────────────────

function PickEmExpandPanel({
  player,
  week,
  weekData,
  isLoading,
  onClose,
}: {
  player: PickEmPlayer;
  week: number;
  weekData: NflPickEmSeasonWeekResults | undefined;
  isLoading: boolean;
  onClose: () => void;
}) {
  const playerName = player.displayName ?? player.username;

  const content = useMemo(() => {
    if (!weekData) return null;
    const p = weekData.players.find((p) => p.userId === player.userId);
    if (!p || p.picks.length === 0) return [];

    const pickMap = new Map<string, NflPickEmSeasonPlayerPick>(
      p.picks.map((pk) => [pk.gameId, pk]),
    );
    const joined = weekData.games
      .map((g) => ({
        game: g as NflPickEmSeasonGame | null,
        pick: pickMap.get(g.id) ?? null,
      }))
      .filter(({ pick }) => pick !== null) as {
      game: NflPickEmSeasonGame | null;
      pick: NflPickEmSeasonPlayerPick;
    }[];

    // Fallback: if game-join is empty (ESPN ID mismatch) render picks without game context
    if (joined.length === 0) {
      return p.picks.map((pick) => ({
        game: null as NflPickEmSeasonGame | null,
        pick,
      }));
    }
    return joined;
  }, [weekData, player.userId]);

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground/50">
          Week {week} picks — {playerName}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-muted-foreground/40 hover:text-foreground hover:bg-muted/30 transition-colors"
          aria-label="Close picks panel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {isLoading || !weekData ? (
        <div className="flex items-center gap-2 py-2">
          <Loader2 className="w-4 h-4 animate-spin text-muted-foreground/40" />
          <span className="text-sm text-muted-foreground/40">
            Loading picks…
          </span>
        </div>
      ) : content && content.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
          {content.map(({ game, pick }) => (
            <PickCard key={pick.gameId} game={game} pick={pick} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground/50 italic py-1">
          No picks submitted this week.
        </p>
      )}

      {weekData && (() => {
        const p = weekData.players.find((pl) => pl.userId === player.userId) as
          | (typeof weekData.players)[number] & { weeklyTiebreakerGuess?: number | null }
          | undefined;
        const guess = p?.weeklyTiebreakerGuess;
        if (guess == null && weekData.tiebreakerActual == null) return null;
        return (
          <p className="mt-3 text-xs text-muted-foreground/80">
            {guess != null ? (
              <span>
                Tiebreaker guess:{" "}
                <span className="font-semibold tabular-nums text-foreground">{guess}</span>
              </span>
            ) : null}
            {weekData.tiebreakerActual != null ? (
              <span className={guess != null ? " ml-2" : ""}>
                Actual:{" "}
                <span className="font-semibold tabular-nums text-foreground">
                  {weekData.tiebreakerActual}
                </span>
              </span>
            ) : null}
          </p>
        );
      })()}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface PickEmSeasonLeaderboardProps {
  poolId: number;
  entries: NflPickEmSeasonLeaderboardEntry[];
  currentWeek: number;
  currentUserId: number | null;
  actualPassingYards: number | null;
  actualRushingYards: number | null;
  isLoading: boolean;
  /** Week where weekly bonus was won on tiebreaker (shows TB on that cell) */
  weeklyBonusWinnerWeek?: number | null;
  weeklyBonusWinnerUserId?: number | null;
}

export function PickEmSeasonLeaderboard({
  poolId,
  entries,
  currentWeek,
  currentUserId,
  actualPassingYards,
  actualRushingYards,
  isLoading,
  weeklyBonusWinnerWeek = null,
  weeklyBonusWinnerUserId = null,
}: PickEmSeasonLeaderboardProps) {
  const [selectedCell, setSelectedCell] = useState<{
    userId: number;
    week: number;
  } | null>(null);

  const weekResultsParams = useMemo(
    () => (selectedCell ? { week: selectedCell.week } : undefined),
    [selectedCell],
  );

  const { data: weekData, isLoading: weekLoading } =
    useGetNflPickEmSeasonWeekResults(poolId, weekResultsParams, {
      query: {
        queryKey: getGetNflPickEmSeasonWeekResultsQueryKey(
          poolId,
          weekResultsParams,
        ),
        enabled: !!selectedCell,
        staleTime: 5 * 60 * 1000,
      },
    });

  // Week columns: union of all weeks where any player has data, always
  // including currentWeek so the column is visible even before games start.
  const weekColumns = useMemo(() => {
    const set = new Set<number>();
    for (const e of entries) {
      for (const w of Object.keys(e.weeklyScores ?? {})) {
        set.add(Number(w));
      }
    }
    set.add(currentWeek);
    return Array.from(set).sort((a, b) => a - b);
  }, [entries, currentWeek]);

  // ── Render props ──────────────────────────────────────────────────────────

  function renderWeekCell(
    player: PickEmPlayer,
    wk: number,
  ): WeekCellDescriptor {
    const ws = player.weeklyScores?.[String(wk)] as
      | { correct: number; total: number }
      | undefined;

    if (!ws) {
      return {
        clickable: false,
        tooltip: `${player.displayName ?? player.username} — Wk${wk}: no picks`,
        content: <span className="text-muted-foreground/25 text-xs">—</span>,
      };
    }

    const pct = ws.total > 0 ? Math.round((ws.correct / ws.total) * 100) : null;
    const isWeeklyBonusTbWin =
      wk === weeklyBonusWinnerWeek &&
      player.userId === weeklyBonusWinnerUserId;

    return {
      clickable: true,
      tooltip: isWeeklyBonusTbWin
        ? `${player.displayName ?? player.username} — Wk${wk}: ${ws.correct}/${ws.total} · weekly bonus (tiebreaker)`
        : `${player.displayName ?? player.username} — Wk${wk}: ${ws.correct}/${ws.total}`,
      content: (
        <div
          className={cn(
            "flex flex-col items-center min-w-[38px] mx-auto rounded px-0.5",
            isWeeklyBonusTbWin && "ring-1 ring-amber-400/45 bg-amber-500/10",
          )}
        >
          <span
            className={cn(
              "font-bebas text-base leading-none tabular-nums",
              isWeeklyBonusTbWin
                ? "text-amber-200"
                : pct !== null && pct >= 60
                  ? "text-green-400"
                  : pct !== null && pct < 40
                    ? "text-red-400/70"
                    : "text-foreground/80",
            )}
          >
            {ws.correct}
          </span>
          <span className="text-[8px] text-muted-foreground/50 leading-none">
            /{ws.total}
          </span>
          {isWeeklyBonusTbWin ? (
            <span className="text-[7px] font-bold uppercase tracking-wide text-amber-300/90 leading-none mt-0.5">
              TB
            </span>
          ) : null}
        </div>
      ),
    };
  }

  function renderTotal(player: PickEmPlayer) {
    const pct =
      player.seasonTotal > 0
        ? Math.round((player.seasonCorrect / player.seasonTotal) * 100)
        : null;
    return (
      <div className="text-right">
        <span
          className={cn(
            "font-bebas text-xl leading-none tabular-nums",
            player.seasonCorrect > 0 ? "text-green-400" : "text-muted-foreground/30",
          )}
        >
          {player.seasonCorrect}
        </span>
        <span className="font-bebas text-sm text-muted-foreground/40 leading-none">
          /{player.seasonTotal}
        </span>
        {pct !== null && (
          <div className="text-[10px] text-muted-foreground/50 leading-none">
            {pct}%
          </div>
        )}
        {(player.liveCorrect ?? 0) > 0 && (
          <div className="text-[10px] font-semibold text-green-400 leading-none mt-0.5">
            +{player.liveCorrect} live
          </div>
        )}
        {player.potSplit && (
          <div className="text-[9px] font-bold uppercase tracking-wide text-yellow-400/80 leading-none mt-0.5">
            Split
          </div>
        )}
      </div>
    );
  }

  function renderExpandPanel(
    player: PickEmPlayer,
    week: number,
    onClose: () => void,
  ) {
    return (
      <PickEmExpandPanel
        player={player}
        week={week}
        weekData={weekData}
        isLoading={weekLoading}
        onClose={onClose}
      />
    );
  }

  // Find the first rank group (lowest rank number) where potSplit is true —
  // that is the tied group that actually needed tiebreaker resolution.
  // Hardcoding rank === 1 is wrong when the tie falls at a lower rank (e.g.
  // 2nd place), as the true 1st-place finisher would appear instead of the
  // tied pair. Fall back to an empty array so the card is hidden when no
  // split occurred.
  const firstSplitRank = entries.find((e) => e.potSplit)?.rank ?? null;
  const tbCandidates =
    firstSplitRank !== null ? entries.filter((e) => e.rank === firstSplitRank) : [];
  const showSeasonTbActuals = actualPassingYards != null;
  const footer = showSeasonTbActuals ? (
    <TiebreakerActualsCard
      actualPassingYards={actualPassingYards}
      actualRushingYards={actualRushingYards}
      tiedPlayers={tbCandidates.length > 0 ? tbCandidates.map((e) => ({
        userId: e.userId,
        username: e.username,
        displayName: e.displayName ?? null,
        tiebreakerPassingYardsGuess: e.tiebreakerPassingYards ?? null,
        tiebreakerRushingYardsGuess: e.tiebreakerRushingYards ?? null,
        tiebreakerDiff1: e.tiebreakerDiff1 ?? null,
        tiebreakerDiff2: e.tiebreakerDiff2 ?? null,
      })) : []}
    />
  ) : undefined;

  return (
    <PoolLeaderboardGrid
      poolId={poolId}
      players={entries as PickEmPlayer[]}
      weekColumns={weekColumns}
      currentUserId={currentUserId}
      hintKey={`pickem-season-leaderboard-hint-${poolId}`}
      isLoading={isLoading}
      emptyMessage="No Picks Yet"
      emptySubtext="Make picks to appear on the leaderboard."
      renderWeekCell={renderWeekCell}
      renderTotal={renderTotal}
      renderExpandPanel={renderExpandPanel}
      onCellSelect={setSelectedCell}
      footer={footer}
      footnote="Correct/Total picks per week · Total = season cumulative · Click a week cell to view picks"
    />
  );
}
