import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  useGetNflPickEmSeasonGames,
  useSubmitNflPickEmSeasonPicks,
  useGetNflPickEmSeasonLeaderboard,
  useProcessNflPickEmSeasonResults,
  useGetNflPickEmSeasonWeekResults,
  useSetNflPickEmSeasonSandboxWeek,
  useSimulateNflPickEmSeasonGrading,
  useUpdatePool,
  getGetNflPickEmSeasonGamesQueryKey,
  getGetNflPickEmSeasonLeaderboardQueryKey,
  getGetNflPickEmSeasonWeekResultsQueryKey,
  getGetPoolQueryKey,
} from "@workspace/api-client-react";
import type {
  NflPickEmSeasonGame,
  NflPickEmSeasonLeaderboardEntry,
  NflPickEmSeasonSlate,
  NflPickEmSeasonWeekResults,
  NflPickEmSeasonPlayerPick,
} from "@workspace/api-client-react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { PickEmWelcomePanel } from "@/components/PickEmWelcomePanel";
import {
  TiebreakerFieldLabel,
  TiebreakerGuessDescription,
  TiebreakerGuessDialogTitle,
  TiebreakerMatchupLogoStrip,
  type TiebreakerMatchupGame,
} from "@/components/TiebreakerGuessDialogUi";
import {
  TiebreakerStandingsColumnGuess,
  TiebreakerStandingsColumnHeader,
} from "@/components/TiebreakerStandingsColumn";
import { useToast } from "@/hooks/use-toast";
import { nflPickemSeasonWelcomeBlurb } from "@/lib/nflOfficePoolCopy";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Target,
  Trophy,
  LayoutGrid,
  BarChart2,
  ShieldAlert,
  Check,
  X,
  Lock,
  RefreshCw,
  Clock,
  Copy,
  Wifi,
  Loader2,
  Info,
  Users,
  Shuffle,
  Settings2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Play,
} from "lucide-react";
import { NflMatchupStatsTrigger, nflMatchupGameFromTeams } from "@/components/NflMatchupStatsTrigger";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { POOL_TABS_LIST_CLASS, POOL_TAB_TRIGGER_BASE, POOL_TAB_TRIGGER_LIVE } from "@/lib/poolTabStyles";
import { NflPickEmSeasonLiveBoard } from "@/components/NflPickEmSeasonLiveBoard";
import { invalidatePoolQueries } from "@/lib/queryUtils";
import { TiebreakerActualsCard } from "@/components/TiebreakerActualsCard";
import { PickEmSeasonLeaderboard } from "@/components/PickEmSeasonLeaderboard";
import { LeaderChips } from "@/components/LeaderChips";
import { getLeaders, resolveLeaderChipLeftDisplay } from "@/lib/leaderChips";
import { weeklyBonusWinnerFootnote } from "@/lib/nflWeeklyBonusWinnerFootnote";
import { WeeklyBonusTiebreakerNote } from "@/components/WeeklyBonusTiebreakerNote";
import { PickVisibilityNotice } from "@/components/PickVisibilityNotice";
import { CancelPoolButton } from "@/components/CancelPoolButton";
import { BroadcastEmailDialog } from "@/components/BroadcastEmailDialog";
import { PoolSetupSummary } from "@/components/PoolSetupSummary";
import { CommissionerPoolBalances } from "@/components/CommissionerPoolBalances";
import { nflAtsSpreadLabelForTeam } from "@/lib/nflAtsSpreadLabel";

const NFL_TOTAL_WEEKS = 18;

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatGameTimeEt(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatGameDateEt(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

// ── NflGameCard ───────────────────────────────────────────────────────────────

function NflGameCard({
  game,
  pickedTeamId,
  onPick,
  forceReadOnly = false,
  isAtsMode = false,
  nflSeason,
}: {
  game: NflPickEmSeasonGame;
  pickedTeamId: string | null;
  onPick: (gameId: string, teamId: string) => void;
  forceReadOnly?: boolean;
  isAtsMode?: boolean;
  nflSeason?: number;
}) {
  const lineUnavailable = isAtsMode && (game.spread == null || game.favoriteTeamId == null);
  const isFinal = game.status === "final";
  const isLive = game.status === "in_progress";
  const isPPD = game.status === "postponed";
  const isLocked = game.deadlinePassed || forceReadOnly || lineUnavailable;

  const awayWon =
    isFinal &&
    game.awayScore != null &&
    game.homeScore != null &&
    game.awayScore > game.homeScore;
  const homeWon =
    isFinal &&
    game.awayScore != null &&
    game.homeScore != null &&
    game.homeScore > game.awayScore;

  const pickedAway = pickedTeamId === game.awayTeam.id;
  const pickedHome = pickedTeamId === game.homeTeam.id;
  const awayResult = pickedAway ? (game.userPickResult ?? null) : null;
  const homeResult = pickedHome ? (game.userPickResult ?? null) : null;

  function teamBtnClass(isPicked: boolean, result: string | null) {
    if (isPicked && result === "correct")
      return "border-green-500 bg-green-500/10 ring-2 ring-green-500/40";
    if (isPicked && result === "incorrect")
      return "border-destructive bg-destructive/10 ring-2 ring-destructive/30";
    if (isPicked && result === "push")
      return "border-muted-foreground/30 bg-muted/15 ring-1 ring-muted-foreground/15";
    if (isPicked)
      return "border-primary bg-primary/10 ring-2 ring-primary/40";
    return "border-border/40 bg-card/60 hover:border-border";
  }

  function PickBadge({ result }: { result: string | null }) {
    return (
      <div
        className={cn(
          "flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest rounded-full px-1.5 py-0.5",
          result === "correct"
            ? "text-green-400 bg-green-500/15"
            : result === "incorrect"
              ? "text-red-400 bg-red-500/15"
              : result === "push"
                ? "text-muted-foreground/60 bg-muted/20"
                : "text-primary/70 bg-primary/10",
        )}
      >
        {result === "correct" ? (
          <Check className="w-2.5 h-2.5" />
        ) : result === "incorrect" ? (
          <X className="w-2.5 h-2.5" />
        ) : result === "push" ? (
          <span className="leading-none">=</span>
        ) : null}
      </div>
    );
  }

  function TeamBtn({
    team,
    side,
    score,
    isPicked,
    result,
  }: {
    team: NflPickEmSeasonGame["awayTeam"];
    side: "away" | "home";
    score: number | null | undefined;
    isPicked: boolean;
    result: string | null;
  }) {
    const isHome = side === "home";
    const isCorrect = result === "correct";
    const isWrong = result === "incorrect";
    const spreadLabel =
      isAtsMode && game.spread != null && game.favoriteTeamId
        ? nflAtsSpreadLabelForTeam(team.id, game)
        : null;

    return (
      <button
        type="button"
        disabled={isLocked}
        onClick={() => !isLocked && onPick(game.id, team.id)}
        className={cn(
          "flex-1 min-w-0 basis-0 flex items-center gap-1 p-1.5 sm:gap-3 sm:p-4 rounded-xl border-2 transition-all select-none",
          isLocked ? "cursor-default" : "cursor-pointer hover:brightness-110 active:scale-[0.98]",
          teamBtnClass(isPicked, result),
          isHome ? "flex-row-reverse" : "flex-row",
        )}
      >
        {/* Logo in white circle */}
        <div className="shrink-0 rounded-full bg-white/90 p-1 sm:p-1.5 shadow-sm">
          {team.logoUrl ? (
            <img
              src={team.logoUrl}
              alt={team.name}
              className="w-8 h-8 sm:w-12 sm:h-12 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = "none";
              }}
            />
          ) : (
            <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-full bg-muted/40 flex items-center justify-center">
              <span className="font-bebas text-xs text-muted-foreground">
                {team.abbreviation.slice(0, 2)}
              </span>
            </div>
          )}
        </div>

        {/* Team info — compact toward center; score sits in its own column */}
        <div
          className={cn(
            "flex-1 flex flex-col gap-0.5 min-w-0 justify-center",
            isHome ? "items-end text-right" : "items-start text-left",
          )}
        >
          <div
            className={cn(
              "flex flex-wrap items-baseline gap-x-1.5 gap-y-0 max-w-full",
              isHome ? "justify-end" : "justify-start",
            )}
          >
            <span
              className={cn(
                "font-bebas tracking-wide text-base sm:text-xl leading-none shrink-0",
                isPicked ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {team.abbreviation}
            </span>
            {spreadLabel && (
              <span className="font-mono text-xs sm:text-sm font-bold text-yellow-400 tabular-nums leading-none shrink-0">
                {spreadLabel}
              </span>
            )}
          </div>

          <span
            className={cn(
              "hidden sm:block w-full truncate text-[11px] uppercase tracking-wide leading-tight text-muted-foreground/55",
              isPicked && "text-muted-foreground/70",
            )}
          >
            {team.name}
          </span>

          {isPicked && (
            <span className="hidden sm:inline-flex">
              <PickBadge result={result} />
            </span>
          )}
        </div>

        {(isFinal || isLive) && score != null && (
          <div
            className={cn(
              "hidden sm:flex shrink-0 items-center self-stretch",
              isHome ? "pr-1 sm:pr-2 border-r border-border/25" : "pl-1 sm:pl-2 border-l border-border/25",
            )}
          >
            <span
              className={cn(
                "font-bebas text-2xl sm:text-3xl leading-none tabular-nums min-w-[2ch] text-center",
                isLive
                  ? "text-white"
                  : isPicked && isCorrect
                    ? "text-green-400"
                    : isPicked && isWrong
                      ? "text-destructive/70"
                      : isPicked && result === "push"
                        ? "text-muted-foreground/60"
                        : "text-foreground/60",
              )}
            >
              {score}
            </span>
          </div>
        )}
      </button>
    );
  }

  return (
    <div className={cn(
      "shark-card rounded-xl border overflow-hidden relative",
      isLive
        ? "border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.28)]"
        : "border-border/40",
    )}>
      {/* Pulsing live border overlay */}
      {isLive && (
        <span className="absolute inset-0 rounded-xl border-2 border-red-500/50 animate-pulse pointer-events-none z-10" />
      )}
      {/* LIVE badge */}
      {isLive && (
        <span className="absolute top-2 left-2 z-20 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full bg-red-500 text-white leading-none shadow-md">
          <span className="w-1 h-1 rounded-full bg-white animate-pulse inline-block" />
          Live
        </span>
      )}

      <div className="flex items-stretch gap-0 w-full min-w-0 max-w-full">
        <TeamBtn
          team={game.awayTeam}
          side="away"
          score={game.awayScore}
          isPicked={pickedAway}
          result={awayResult}
        />

        {/* Center divider — status / kickoff; mobile final/live scores live here */}
        <div className="flex flex-col items-center justify-center gap-0.5 px-1 min-w-[3.25rem] max-w-[4.25rem] sm:gap-1 sm:px-3 sm:min-w-[88px] sm:max-w-none shrink-0">
          {isLive ? (
            <>
              {(game.awayScore != null || game.homeScore != null) && (
                <div className="sm:hidden font-bebas text-lg leading-none tabular-nums text-foreground/80">
                  {game.awayScore ?? "–"}
                  <span className="text-muted-foreground/35 mx-0.5">-</span>
                  {game.homeScore ?? "–"}
                </div>
              )}
              <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest px-1.5 sm:px-2 py-0.5 rounded-full border bg-red-500/20 text-red-400 border-red-500/50 animate-pulse leading-none whitespace-nowrap">
                ● LIVE
              </span>
              <span className="text-[9px] sm:text-[10px] text-muted-foreground/70 leading-none text-center max-w-full">
                {formatGameDateEt(game.startTime)}
              </span>
              {game.liveDetail && (
                <span className="hidden sm:block font-bebas text-[11px] text-red-300/80 leading-none tracking-wide whitespace-nowrap">
                  {game.liveDetail}
                </span>
              )}
            </>
          ) : isFinal ? (
            <>
              {game.awayScore != null && game.homeScore != null && (
                <div className="sm:hidden font-bebas text-lg leading-none tabular-nums text-foreground/80">
                  {game.awayScore}
                  <span className="text-muted-foreground/35 mx-0.5">-</span>
                  {game.homeScore}
                </div>
              )}
              <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest px-1.5 sm:px-2 py-0.5 rounded-full border bg-muted/30 text-muted-foreground/60 border-border/30 leading-none">
                Final
              </span>
            </>
          ) : isPPD ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-yellow-500/20 text-yellow-400 border-yellow-500/40 leading-none">
              PPD
            </span>
          ) : lineUnavailable ? (
            <span className="text-[10px] font-semibold text-center text-muted-foreground/70 leading-snug px-1">
              Line pending
            </span>
          ) : (
            <>
              <span className="font-bebas text-[10px] sm:text-xs text-muted-foreground/70 tracking-widest uppercase">
                vs
              </span>
              <span className="text-[9px] sm:text-[11px] text-muted-foreground/80 leading-tight font-semibold text-center max-w-full">
                {formatGameDateEt(game.startTime)}
              </span>
              <div className="flex items-center justify-center gap-0.5 mt-0.5 max-w-full">
                <Clock className="hidden sm:block w-3 h-3 text-primary/60 shrink-0" />
                <span className="text-[9px] sm:text-xs text-muted-foreground leading-tight font-semibold text-center">
                  {formatGameTimeEt(game.startTime)}
                </span>
              </div>
            </>
          )}
          {!isPPD && !lineUnavailable && (
            <NflMatchupStatsTrigger
              className="mt-0.5"
              season={nflSeason}
              gameStatus={isFinal ? "final" : game.status}
              game={nflMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
            />
          )}
        </div>

        <TeamBtn
          team={game.homeTeam}
          side="home"
          score={game.homeScore}
          isPicked={pickedHome}
          result={homeResult}
        />
      </div>

    </div>
  );
}

// ── WeekStrip ─────────────────────────────────────────────────────────────────

function WeekStrip({
  currentWeek,
  displayWeek,
  onWeekChange,
  entries,
  currentUserId,
}: {
  currentWeek: number;
  displayWeek: number;
  onWeekChange: (w: number) => void;
  entries: NflPickEmSeasonLeaderboardEntry[];
  currentUserId: number | null;
}) {
  const myEntry = useMemo(
    () => entries.find((e) => e.userId === currentUserId),
    [entries, currentUserId],
  );

  return (
    <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex gap-1 pb-1">
        {Array.from({ length: NFL_TOTAL_WEEKS }, (_, i) => i + 1).map((w) => {
          const isActive = w === displayWeek;
          const isCurrent = w === currentWeek;
          const isFuture = w > currentWeek;
          const weekScore = myEntry?.weeklyScores?.[String(w)] as
            | { correct: number; total: number }
            | undefined;

          return (
            <button
              key={w}
              type="button"
              onClick={isFuture ? undefined : () => onWeekChange(w)}
              disabled={isFuture}
              aria-disabled={isFuture}
              className={cn(
                "shrink-0 flex flex-col items-center justify-center rounded-lg border min-w-[48px] px-2 py-1.5 transition-all",
                isFuture
                  ? "border-border/10 bg-transparent text-muted-foreground/20 cursor-not-allowed opacity-40"
                  : isActive
                    ? "border-primary/60 bg-primary/10 text-primary"
                    : "border-border/30 bg-transparent text-muted-foreground/70 hover:border-border/50 hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "font-bebas text-sm leading-none",
                  isActive
                    ? "text-primary"
                    : isFuture
                      ? "text-muted-foreground/30"
                      : "text-muted-foreground/70",
                )}
              >
                W{w}
              </span>
              {isCurrent && (
                <span className="text-[8px] uppercase tracking-widest text-primary/60 leading-none mt-0.5">
                  now
                </span>
              )}
              {weekScore && (
                <span className="text-[9px] text-muted-foreground/60 leading-none font-mono">
                  {weekScore.correct}/{weekScore.total}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── PickEmPickCard ────────────────────────────────────────────────────────────

function PickEmPickCard({
  game,
  pick,
}: {
  game?: NflPickEmSeasonGame | null;
  pick: NflPickEmSeasonPlayerPick;
}) {
  const isCorrect = pick.result === "correct";
  const isIncorrect = pick.result === "incorrect";
  const isPush = pick.result === "push";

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

  const pickedTeam = game && pick.pickedTeamId
    ? pick.pickedTeamId === game.awayTeam.id
      ? game.awayTeam
      : game.homeTeam
    : null;

  const logoUrl = pickedTeam?.logoUrl ?? null;
  const teamName = pickedTeam?.name ?? pick.pickedTeamName;
  const abbr = pickedTeam?.abbreviation ?? pick.pickedTeamName.slice(0, 3).toUpperCase();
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
            : isPush
              ? "border-muted-foreground/20 bg-muted/[0.06]"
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

      <span
        className={cn(
          "shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded border leading-none",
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
  );
}

// ── PickEmPickDetailPanel ─────────────────────────────────────────────────────

function PickEmPickDetailPanel({
  playerName,
  week,
  weekData,
  isLoading,
  userId,
  onClose,
}: {
  playerName: string;
  week: number;
  weekData: NflPickEmSeasonWeekResults | undefined;
  isLoading: boolean;
  userId: number;
  onClose: () => void;
}) {
  const content = useMemo(() => {
    if (!weekData) return null;
    const player = weekData.players.find((p) => p.userId === userId);
    if (!player) return null;
    if (player.picks.length === 0) return [];

    const pickMap = new Map<string, NflPickEmSeasonPlayerPick>(
      player.picks.map((p) => [p.gameId, p]),
    );
    const now = Date.now();
    const joined = weekData.games
      .filter((game) => new Date(game.startTime).getTime() <= now)
      .map((game) => ({ game: game as NflPickEmSeasonGame | null, pick: pickMap.get(game.id) ?? null }))
      .filter(({ pick }) => pick !== null) as {
        game: NflPickEmSeasonGame | null;
        pick: NflPickEmSeasonPlayerPick;
      }[];

    // Fallback: if game-join yields nothing but picks exist (ESPN ID mismatch or empty
    // game list for this week), render picks directly from player data without game context.
    if (joined.length === 0) {
      return player.picks.map((pick) => ({
        game: null as NflPickEmSeasonGame | null,
        pick,
      }));
    }

    return joined;
  }, [weekData, userId]);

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
            <PickEmPickCard key={pick.gameId} game={game} pick={pick} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground/50 italic py-1">
          No picks submitted this week.
        </p>
      )}
    </div>
  );
}

// ── WeeklyGrid ────────────────────────────────────────────────────────────────

function WeeklyGrid({
  poolId,
  entries,
  currentWeek,
  currentUserId,
}: {
  poolId: number;
  entries: NflPickEmSeasonLeaderboardEntry[];
  currentWeek: number;
  currentUserId: number | null;
}) {
  const [displayWeek, setDisplayWeek] = useState(currentWeek);

  const weekParams = useMemo(() => ({ week: displayWeek }), [displayWeek]);
  const { data: weekData, isLoading } = useGetNflPickEmSeasonWeekResults(
    poolId,
    weekParams,
    {
      query: {
        queryKey: getGetNflPickEmSeasonWeekResultsQueryKey(poolId, weekParams),
        staleTime: 60_000,
        refetchInterval: (query) =>
          query.state.data?.games.some((game) => game.status === "in_progress")
            ? 15_000
            : 60_000,
      },
    },
  );

  const games = weekData?.games ?? [];
  const weekPlayers = weekData?.players ?? [];
  const weeklyTbMeta = (
    weekData as {
      weeklyTiebreaker?: {
        columnHeader?: string | null;
        actual?: number | null;
        tiebreakerMatchup?: TiebreakerMatchupGame;
      };
    } | undefined
  )?.weeklyTiebreaker;
  const weeklyTbColumnHeader = weeklyTbMeta?.columnHeader;
  const showWeeklyTbCol = Boolean(weeklyTbColumnHeader);

  const entryMap = useMemo(
    () => new Map(entries.map((e) => [e.userId, e])),
    [entries],
  );

  const rows = useMemo(() => {
    const weekByUser = new Map(weekPlayers.map((p) => [p.userId, p]));
    const merged = entries.map((e) => {
      const weekPlayer = weekByUser.get(e.userId);
      return {
        ...e,
        picks: weekPlayer?.picks ?? [],
        weeklyTiebreakerGuess:
          (weekPlayer as { weeklyTiebreakerGuess?: number | null } | undefined)
            ?.weeklyTiebreakerGuess ?? null,
        weekCorrect: weekPlayer?.correct ?? 0,
        weekTotal: weekPlayer?.total ?? games.length,
      };
    });
    merged.sort((a, b) => {
      const byWeek = b.weekCorrect - a.weekCorrect;
      if (byWeek !== 0) return byWeek;
      return (a.displayName || a.username).localeCompare(
        b.displayName || b.username,
      );
    });
    let weekRank = 1;
    return merged.map((row, index, sorted) => {
      if (index > 0 && row.weekCorrect < sorted[index - 1]!.weekCorrect) {
        weekRank = index + 1;
      }
      return { ...row, weekRank };
    });
  }, [entries, weekPlayers, games.length]);

  if (entries.length === 0) {
    return (
      <div className="text-center py-16 text-muted-foreground">
        <LayoutGrid className="w-12 h-12 mx-auto mb-4 opacity-30" />
        <p className="font-bebas text-2xl tracking-wide">No picks yet</p>
        <p className="text-sm mt-1">Submit picks to see the grid.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Week navigation */}
      <div className="flex items-center justify-between gap-3 px-1">
        <button
          type="button"
          onClick={() => setDisplayWeek((w) => Math.max(1, w - 1))}
          disabled={displayWeek <= 1}
          className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="text-center">
          <p className="font-bebas text-lg tracking-wide leading-none">
            Week {displayWeek}
          </p>
          {displayWeek === currentWeek && (
            <span className="text-[10px] text-primary/60 font-semibold uppercase tracking-wider">
              This Week
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setDisplayWeek((w) => Math.min(currentWeek, w + 1))}
          disabled={displayWeek >= currentWeek}
          className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      ) : games.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <LayoutGrid className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="font-bebas text-xl tracking-wide">No games this week</p>
        </div>
      ) : (
        <div className="rounded-xl border border-border/40 overflow-hidden">
          <div className="overflow-x-auto">
            <table
              className="w-full text-sm border-collapse"
              style={{
                minWidth: `${Math.max(340, 200 + games.length * 68 + (showWeeklyTbCol ? 92 : 0))}px`,
              }}
            >
              <thead>
                <tr className="border-b border-border/20">
                  <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-widest text-muted-foreground/50 sticky left-0 bg-card z-10">
                    Player
                  </th>
                  {showWeeklyTbCol && weeklyTbColumnHeader && (
                    <th className="px-2 py-2 border-b border-border/20 align-bottom whitespace-nowrap">
                      <TiebreakerStandingsColumnHeader
                        sport="nfl"
                        matchup={weeklyTbMeta?.tiebreakerMatchup ?? null}
                        headerFallback={weeklyTbColumnHeader}
                        actual={weeklyTbMeta?.actual ?? null}
                      />
                    </th>
                  )}
                  {games.map((game) => (
                    <th
                      key={game.id}
                      className="px-1 py-2 text-center min-w-[68px]"
                    >
                      <div className="flex flex-col items-center gap-0.5">
                        <div className="flex items-center gap-0.5 text-[10px] font-semibold text-muted-foreground whitespace-nowrap">
                          <span>{game.awayTeam.abbreviation}</span>
                          <span className="text-muted-foreground/40">@</span>
                          <span>{game.homeTeam.abbreviation}</span>
                        </div>
                        {game.awayScore != null && game.homeScore != null && (
                          <span className="text-[11px] font-bold text-foreground tabular-nums">
                            {game.awayScore}–{game.homeScore}
                          </span>
                        )}
                      </div>
                    </th>
                  ))}
                  <th className="px-2 py-2 text-right text-[11px] font-bold uppercase tracking-widest text-muted-foreground/50 whitespace-nowrap">
                    Week {displayWeek}
                  </th>
                  <th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-widest text-muted-foreground/50 whitespace-nowrap">
                    Season
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rowIdx) => {
                  const isMe = row.userId === currentUserId;
                  const pickMap = new Map(row.picks.map((p) => [p.gameId, p]));
                  const seasonEntry = entryMap.get(row.userId);
                  const seasonPct =
                    seasonEntry && seasonEntry.seasonTotal > 0
                      ? Math.round(
                          (seasonEntry.seasonCorrect /
                            seasonEntry.seasonTotal) *
                            100,
                        )
                      : null;

                  return (
                    <tr
                      key={row.userId}
                      className={cn(
                        "border-b border-border/10 last:border-0",
                        isMe
                          ? "bg-primary/5"
                          : rowIdx % 2 === 0
                            ? "bg-transparent"
                            : "bg-muted/[0.03]",
                      )}
                    >
                      <td
                        className={cn(
                          "px-3 py-2 font-medium whitespace-nowrap sticky left-0 z-10",
                          isMe
                            ? "text-primary bg-[color-mix(in_srgb,var(--color-card)_97%,var(--color-primary)_3%)]"
                            : "text-foreground bg-card",
                        )}
                      >
                        <span
                          className={cn(
                            "font-bebas text-base mr-2 w-5 inline-block text-center",
                            row.weekRank === 1
                              ? "text-yellow-400"
                              : row.weekRank === 2
                                ? "text-zinc-300"
                                : row.weekRank === 3
                                  ? "text-amber-600"
                                  : "text-muted-foreground/40",
                          )}
                          title={`Season rank ${row.rank}`}
                        >
                          {row.weekRank}
                        </span>
                        {row.displayName || row.username}
                        {isMe && (
                          <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">
                            you
                          </span>
                        )}
                      </td>

                      {showWeeklyTbCol && weeklyTbColumnHeader && (
                        <td className="px-2 py-2 align-middle">
                          <TiebreakerStandingsColumnGuess
                            guess={row.weeklyTiebreakerGuess}
                          />
                        </td>
                      )}

                      {games.map((game) => {
                        const pick = pickMap.get(game.id);
                        if (!pick) {
                          return (
                            <td
                              key={game.id}
                              className="px-1 py-2 text-center"
                            >
                              <span className="text-muted-foreground/20 text-xs">
                                —
                              </span>
                            </td>
                          );
                        }

                        if (!pick.pickedTeamId) {
                          return (
                            <td key={game.id} className="px-1 py-2 text-center">
                              <span className="text-muted-foreground/20 text-xs">—</span>
                            </td>
                          );
                        }
                        const pickedIsHome =
                          pick.pickedTeamId === game.homeTeam.id;
                        const team = pickedIsHome
                          ? game.homeTeam
                          : game.awayTeam;
                        const spreadLabel = nflAtsSpreadLabelForTeam(
                          pick.pickedTeamId,
                          game,
                        );

                        return (
                          <td
                            key={game.id}
                            className="px-1 py-2 text-center"
                          >
                            <div
                              className={cn(
                                "inline-flex flex-col items-center gap-0.5 rounded-md px-1.5 py-1 border min-w-[52px]",
                                pick.result === "correct"
                                  ? "border-green-500/40 bg-green-500/10"
                                  : pick.result === "incorrect"
                                    ? "border-red-500/40 bg-red-500/10"
                                    : "border-border/30 bg-muted/10",
                              )}
                            >
                              {team.logoUrl && (
                                <div className="rounded-full bg-white/90 p-0.5 shrink-0">
                                  <img
                                    src={team.logoUrl}
                                    alt={team.abbreviation}
                                    className="w-5 h-5 object-contain"
                                    onError={(e) => {
                                      (
                                        e.currentTarget as HTMLImageElement
                                      ).style.display = "none";
                                    }}
                                  />
                                </div>
                              )}
                              <span
                                className={cn(
                                  "font-bebas text-[11px] tracking-wide leading-none",
                                  pick.result === "correct"
                                    ? "text-green-400"
                                    : pick.result === "incorrect"
                                      ? "text-red-400"
                                      : "text-muted-foreground/70",
                                )}
                              >
                                {team.abbreviation}
                              </span>
                              {spreadLabel && (
                                <span className="font-mono text-[10px] font-semibold text-yellow-400 leading-none">
                                  {spreadLabel}
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}

                      <td className="px-2 py-2 text-right whitespace-nowrap tabular-nums">
                        <span className="font-bebas text-lg text-foreground">
                          {row.weekCorrect}
                        </span>
                        <span className="font-bebas text-sm text-muted-foreground/40">
                          /{row.weekTotal}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {seasonEntry ? (
                          <>
                            <span className="font-bebas text-xl text-foreground">
                              {seasonEntry.seasonCorrect}
                            </span>
                            <span className="font-bebas text-sm text-muted-foreground/40">
                              /{seasonEntry.seasonTotal}
                            </span>
                            {seasonPct !== null && (
                              <div className="text-[10px] text-muted-foreground/50 leading-none">
                                {seasonPct}% · #{row.rank}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-muted-foreground/20 text-xs">
                            —
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex items-center gap-4 text-[10px] text-muted-foreground px-1">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-green-500/20 border border-green-500/30 shrink-0" />
          Win
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-red-500/20 border border-red-500/30 shrink-0" />
          Loss
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-muted/20 border border-border/30 shrink-0" />
          Pending
        </span>
      </div>
    </div>
  );
}

// ── StatsView ─────────────────────────────────────────────────────────────────

function StatsView({
  entries,
  currentUserId,
  weekResults,
}: {
  entries: NflPickEmSeasonLeaderboardEntry[];
  currentUserId: number | null;
  weekResults: NflPickEmSeasonWeekResults | undefined;
}) {
  const totalPlayers = entries.length;
  const totalPicks = entries.reduce((s, e) => s + e.seasonTotal, 0);
  const totalCorrect = entries.reduce((s, e) => s + e.seasonCorrect, 0);
  const avgAccuracy =
    totalPicks > 0 ? Math.round((totalCorrect / totalPicks) * 100) : null;
  const gamesThisWeek = weekResults?.games.length ?? 0;

  const sortedByAccuracy = useMemo(
    () =>
      [...entries]
        .filter((e) => e.seasonTotal > 0)
        .map((e) => ({
          ...e,
          pct: Math.round((e.seasonCorrect / e.seasonTotal) * 100),
        }))
        .sort(
          (a, b) =>
            b.pct - a.pct || b.seasonCorrect - a.seasonCorrect,
        ),
    [entries],
  );

  const gamePickStats = useMemo(() => {
    if (!weekResults?.games || !weekResults?.players) return [];
    return weekResults.games
      .map((game) => {
        const awayCount = weekResults.players.filter((p) =>
          p.picks.some(
            (pick) =>
              pick.gameId === game.id &&
              pick.pickedTeamId === game.awayTeam.id,
          ),
        ).length;
        const homeCount = weekResults.players.filter((p) =>
          p.picks.some(
            (pick) =>
              pick.gameId === game.id &&
              pick.pickedTeamId === game.homeTeam.id,
          ),
        ).length;
        const total = awayCount + homeCount;
        return {
          game,
          awayCount,
          homeCount,
          total,
          awayPct: total > 0 ? Math.round((awayCount / total) * 100) : 50,
          homePct: total > 0 ? Math.round((homeCount / total) * 100) : 50,
        };
      })
      .filter((g) => g.total > 0);
  }, [weekResults]);

  return (
    <div className="space-y-6">
      {/* Summary cards — value first, label below (matches MLB) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border/40 bg-card p-4 text-center">
          <p className="font-bebas text-3xl text-accent">{totalPlayers}</p>
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1 flex items-center justify-center gap-1">
            <Users className="w-3 h-3" /> Players
          </p>
        </div>
        <div className="rounded-xl border border-border/40 bg-card p-4 text-center">
          <p className="font-bebas text-3xl text-primary">{gamesThisWeek}</p>
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1">
            Games This Week
          </p>
        </div>
        <div className="rounded-xl border border-border/40 bg-card p-4 text-center">
          <p className="font-bebas text-3xl text-green-400">
            {avgAccuracy !== null ? `${avgAccuracy}%` : "—"}
          </p>
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1">
            Avg Accuracy
          </p>
        </div>
        <div className="rounded-xl border border-border/40 bg-card p-4 text-center">
          <p className="font-bebas text-3xl text-yellow-400">{totalPicks}</p>
          <p className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1">
            Total Picks
          </p>
        </div>
      </div>

      {/* Accuracy leaderboard */}
      {sortedByAccuracy.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-bebas text-xl tracking-wide text-muted-foreground uppercase">
            Accuracy Leaderboard
          </h3>
          <div className="rounded-xl border border-border/40 overflow-hidden">
            {sortedByAccuracy.map((entry, idx) => {
              const isMe = entry.userId === currentUserId;
              return (
                <div
                  key={entry.userId}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3.5 border-b border-border/20 last:border-0",
                    isMe
                      ? "bg-primary/5"
                      : idx % 2 === 0
                        ? "bg-transparent"
                        : "bg-muted/[0.03]",
                  )}
                >
                  <span
                    className={cn(
                      "font-bebas text-xl w-7 shrink-0 text-center",
                      idx === 0
                        ? "text-yellow-400"
                        : idx === 1
                          ? "text-zinc-300"
                          : idx === 2
                            ? "text-amber-600"
                            : "text-muted-foreground/40",
                    )}
                  >
                    {idx + 1}
                  </span>
                  <span
                    className={cn(
                      "flex-1 font-medium truncate",
                      isMe ? "text-primary" : "text-foreground",
                    )}
                  >
                    {entry.displayName || entry.username}
                    {isMe && (
                      <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">
                        you
                      </span>
                    )}
                  </span>
                  <div className="hidden sm:flex items-center gap-2 shrink-0">
                    <div className="w-28 h-1.5 bg-muted/30 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-green-500/60 rounded-full transition-all"
                        style={{ width: `${entry.pct}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-bebas text-2xl text-green-400">
                      {entry.seasonCorrect}
                    </span>
                    <span className="font-bebas text-xl text-muted-foreground/40">
                      /{entry.seasonTotal}
                    </span>
                    <span className="ml-2 text-xs font-mono text-muted-foreground/60">
                      {entry.pct}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pick distribution */}
      {gamePickStats.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-bebas text-xl tracking-wide text-muted-foreground uppercase">
            Pick Distribution
          </h3>
          <div className="space-y-2">
            {gamePickStats.map(({ game, awayCount, homeCount, awayPct, homePct }) => (
              <div key={game.id} className="rounded-xl border border-border/40 bg-card/60 p-3 space-y-2">
                <div className="flex items-center gap-2 text-xs">
                  <div className="flex items-center gap-1.5 flex-1">
                    {game.awayTeam.logoUrl && (
                      <div className="rounded-full bg-white/90 p-0.5 shrink-0">
                        <img
                          src={game.awayTeam.logoUrl}
                          alt={game.awayTeam.abbreviation}
                          className="w-4 h-4 object-contain"
                        />
                      </div>
                    )}
                    <span className="font-bebas tracking-wide">{game.awayTeam.abbreviation}</span>
                    <span className="text-muted-foreground ml-auto">
                      {awayCount} {awayCount === 1 ? "pick" : "picks"}
                    </span>
                  </div>
                  <span className="text-muted-foreground/40 shrink-0">@</span>
                  <div className="flex items-center gap-1.5 flex-1 flex-row-reverse">
                    {game.homeTeam.logoUrl && (
                      <div className="rounded-full bg-white/90 p-0.5 shrink-0">
                        <img
                          src={game.homeTeam.logoUrl}
                          alt={game.homeTeam.abbreviation}
                          className="w-4 h-4 object-contain"
                        />
                      </div>
                    )}
                    <span className="font-bebas tracking-wide">{game.homeTeam.abbreviation}</span>
                    <span className="text-muted-foreground mr-auto">
                      {homeCount} {homeCount === 1 ? "pick" : "picks"}
                    </span>
                  </div>
                </div>
                <div className="flex rounded-full overflow-hidden h-3">
                  <div
                    className="bg-blue-500/50 h-full transition-all flex items-center justify-end pr-1"
                    style={{ width: `${awayPct}%` }}
                  >
                    {awayPct >= 25 && (
                      <span className="text-[8px] font-bold text-white">{awayPct}%</span>
                    )}
                  </div>
                  <div
                    className="bg-green-500/50 h-full transition-all flex items-center justify-start pl-1"
                    style={{ width: `${homePct}%` }}
                  >
                    {homePct >= 25 && (
                      <span className="text-[8px] font-bold text-white">{homePct}%</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── PickEmSeasonView (main export) ────────────────────────────────────────────

interface PickEmSeasonViewProps {
  poolId: number;
  poolName: string;
  poolDescription?: string;
  commissionerId: number;
  currentWeek: number;
  inviteCode: string;
  sandboxMode: boolean;
  sandboxWeek: number;
  isSuperAdmin: boolean;
  isActive: boolean;
  weeklyBonusEnabled: boolean;
  activeTab?: string;
  onActiveTabChange?: (tab: string) => void;
  detailedView?: boolean;
  onDetailedViewChange?: (v: boolean) => void;
}

function DetailedSeasonLeaderboard({
  entries,
  currentWeek,
  currentUserId,
}: {
  entries: NflPickEmSeasonLeaderboardEntry[];
  currentWeek: number;
  currentUserId: number | null;
}) {
  const weeks = Array.from({ length: currentWeek }, (_, index) => index + 1);

  return (
    <div className="overflow-x-auto rounded-xl border border-border/40">
      <table className="w-full min-w-max border-collapse text-sm">
        <thead>
          <tr className="border-b border-border/30 bg-card">
            <th className="sticky left-0 z-20 w-12 bg-card px-2 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">
              Rank
            </th>
            <th className="sticky left-12 z-20 min-w-40 bg-card px-3 py-2 text-left text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">
              Player
            </th>
            {weeks.map((week) => (
              <th
                key={week}
                className="w-12 px-2 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60"
              >
                W{week}
              </th>
            ))}
            <th className="w-16 px-3 py-2 text-right text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, index) => {
            const isMe = entry.userId === currentUserId;
            const rowBackground = isMe
              ? "bg-primary/5"
              : index % 2 === 0
                ? "bg-transparent"
                : "bg-muted/[0.03]";
            const stickyBackground = isMe ? "bg-[color-mix(in_srgb,var(--color-card)_95%,rgba(168,85,247,0.15)_5%)]" : "bg-card";

            return (
              <tr key={entry.userId} className={cn("border-b border-border/20 last:border-0", rowBackground)}>
                <td className={cn("sticky left-0 z-10 px-2 py-2.5 text-center font-bebas text-lg", stickyBackground)}>
                  {entry.rank}
                </td>
                <td className={cn("sticky left-12 z-10 min-w-40 px-3 py-2.5", stickyBackground)}>
                  <div className="flex items-center gap-1.5">
                    <span className={cn("truncate font-medium", isMe ? "text-primary" : "text-foreground")}>
                      {entry.displayName || entry.username}
                    </span>
                    {isMe && (
                      <span className="shrink-0 text-[9px] font-bold uppercase tracking-widest text-primary/50">
                        you
                      </span>
                    )}
                  </div>
                </td>
                {weeks.map((week) => {
                  const weekScore = entry.weeklyScores?.[String(week)];
                  const score = weekScore && weekScore.total > 0 ? weekScore.correct : "-";

                  return (
                    <td key={week} className="px-2 py-2.5 text-center font-mono tabular-nums text-foreground/80">
                      {score}
                    </td>
                  );
                })}
                <td className="px-3 py-2.5 text-right font-bebas text-lg text-green-400">
                  {entry.seasonCorrect}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PickEmSeasonView({
  poolId,
  poolName,
  poolDescription,
  commissionerId,
  currentWeek,
  inviteCode,
  sandboxMode,
  sandboxWeek,
  isSuperAdmin,
  isActive,
  weeklyBonusEnabled,
  activeTab: controlledActiveTab,
  onActiveTabChange,
  detailedView: controlledDetailedView,
  onDetailedViewChange,
}: PickEmSeasonViewProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isCommissioner = commissionerId === user?.id || user?.role === "admin";

  const [displayWeek, setDisplayWeek] = useState<number>(currentWeek);
  const [internalActiveTab, setInternalActiveTab] = useState("picks");
  const [internalDetailedView, setInternalDetailedView] = useState(false);
  const activeTab = controlledActiveTab ?? internalActiveTab;
  const showDetailedLeaderboard =
    controlledDetailedView ?? internalDetailedView;
  const handleActiveTabChange =
    onActiveTabChange ?? setInternalActiveTab;
  const handleDetailedViewChange =
    onDetailedViewChange ?? setInternalDetailedView;

  // Sync displayWeek when currentWeek changes — guards against React Query serving
  // stale pool data (old currentWeek) on mount and then delivering a higher currentWeek
  // in the fresh response. Without this, displayWeek stays at the stale value and the
  // games query keeps requesting the old week.
  useEffect(() => {
    setDisplayWeek(currentWeek);
  }, [currentWeek]);

  useEffect(() => {
    if (activeTab === "snapshot") {
      handleActiveTabChange("live");
    }
  }, [activeTab, handleActiveTabChange]);

  const [localPicks, setLocalPicks] = useState<Map<string, string>>(new Map());
  const [tbPassingYards, setTbPassingYards] = useState<string>("");
  const [tbRushingYards, setTbRushingYards] = useState<string>("");
  const [weeklyTiebreakerGuess, setWeeklyTiebreakerGuess] = useState<string>("");
  const [sandboxWeekInput, setSandboxWeekInput] = useState<string>(
    String(sandboxWeek),
  );
  const [replayWeek, setReplayWeek] = useState(sandboxWeek ?? 1);
  const [replayDelay, setReplayDelay] = useState(5);
  const [startingReplay, setStartingReplay] = useState(false);
  const [settingsName, setSettingsName] = useState(poolName);
  const [settingsDesc, setSettingsDesc] = useState(poolDescription ?? "");

  const isWeek18 = displayWeek === NFL_TOTAL_WEEKS;

  useEffect(() => {
    setLocalPicks(new Map());
  }, [displayWeek]);

  const gamesParams = useMemo(() => ({ week: displayWeek }), [displayWeek]);

  const slateRef = useRef<NflPickEmSeasonSlate | undefined>(undefined);

  const {
    data: slate,
    isLoading: slateLoading,
    isFetching: slatesFetching,
    refetch: refetchSlate,
  } = useGetNflPickEmSeasonGames(poolId, gamesParams, {
    query: {
      queryKey: getGetNflPickEmSeasonGamesQueryKey(poolId, gamesParams),
      refetchInterval: (): number => {
        const hasLive = slateRef.current?.games?.some(
          (g) => g.status === "in_progress",
        );
        return hasLive ? 30_000 : 60_000;
      },
    },
  });

  useEffect(() => {
    if (!weeklyBonusEnabled) return;
    setWeeklyTiebreakerGuess(
      slate?.weeklyTiebreaker?.guess != null
        ? String(slate.weeklyTiebreaker.guess)
        : "",
    );
  }, [displayWeek, slate?.weeklyTiebreaker?.guess, weeklyBonusEnabled]);

  useEffect(() => {
    slateRef.current = slate;
  }, [slate]);

  const { data: leaderboard, isLoading: lbLoading } =
    useGetNflPickEmSeasonLeaderboard(poolId, {
      query: {
        queryKey: getGetNflPickEmSeasonLeaderboardQueryKey(poolId),
        staleTime: 60 * 1000,
        refetchInterval: (query) =>
          query.state.data?.liveGamesInProgress
            ? 30_000
            : 60_000,
      },
    });

  const prevWeek = currentWeek > 1 ? currentWeek - 1 : null;
  const prevWeekParams = useMemo(
    () => (prevWeek !== null ? { week: prevWeek } : undefined),
    [prevWeek],
  );
  const { data: prevWeekResults } = useGetNflPickEmSeasonWeekResults(
    poolId,
    prevWeekParams,
    {
      query: {
        queryKey: getGetNflPickEmSeasonWeekResultsQueryKey(
          poolId,
          prevWeekParams,
        ),
        enabled: prevWeek !== null,
        staleTime: 10 * 60 * 1000,
      },
    },
  );

  const currentWeekResultsParams = useMemo(
    () => ({ week: currentWeek }),
    [currentWeek],
  );
  const { data: currentWeekResults } = useGetNflPickEmSeasonWeekResults(
    poolId,
    currentWeekResultsParams,
    {
      query: {
        queryKey: getGetNflPickEmSeasonWeekResultsQueryKey(
          poolId,
          currentWeekResultsParams,
        ),
        staleTime: 2 * 60 * 1000,
      },
    },
  );
  const prevWeekWinners =
    prevWeekResults?.hasResults && prevWeekResults.winners.length > 0
      ? prevWeekResults.winners
      : null;
  const prevWeekBonus = prevWeekResults?.weeklyBonus;

  useEffect(() => {
    if (!slate?.games) return;
    setLocalPicks((prev) => {
      const next = new Map(prev);
      for (const g of slate.games) {
        if (g.userPickTeamId && !next.has(g.id)) {
          next.set(g.id, g.userPickTeamId);
        }
      }
      return next;
    });
  }, [slate]);

  function togglePick(gameId: string, teamId: string) {
    setLocalPicks((prev) => {
      const next = new Map(prev);
      if (next.get(gameId) === teamId) {
        next.delete(gameId);
      } else {
        next.set(gameId, teamId);
      }
      return next;
    });
  }

  const submitPicks = useSubmitNflPickEmSeasonPicks();
  const processResults = useProcessNflPickEmSeasonResults();
  const setSandboxWeekMutation = useSetNflPickEmSeasonSandboxWeek();
  const simulateGrading = useSimulateNflPickEmSeasonGrading();
  const updatePoolMutation = useUpdatePool({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetPoolQueryKey(poolId) });
        queryClient.invalidateQueries({ queryKey: getGetNflPickEmSeasonGamesQueryKey(poolId) });
      },
    },
  });

  const { data: replayStatus } = useQuery({
    queryKey: ["replay-status", poolId],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const r = await fetch(`/api/pools/${poolId}/replay/status`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!r.ok) return null;
      return r.json() as Promise<{ active: boolean; summary: { live: number; final: number; pending: number }; games: unknown[] }>;
    },
    enabled: !!sandboxMode && isSuperAdmin,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  const [showIncompleteWarning, setShowIncompleteWarning] = useState(false);
  const [showTbModal, setShowTbModal] = useState(false);
  const [showWeeklyTbModal, setShowWeeklyTbModal] = useState(false);
  const [weeklyTbModalGuess, setWeeklyTbModalGuess] = useState("");
  const pendingPicksRef = useRef<Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>>([]);

  function parseWeeklyBonusGuess(raw: string): number | null {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 0) return null;
    return n;
  }

  const weeklyTiebreakerGame = weeklyBonusEnabled
    ? slate?.games.find((g) => g.id === slate.weeklyTiebreaker?.targetGameId) ?? slate?.games.at(-1) ?? null
    : null;

  function seasonOpenPickableGames(
    games: NonNullable<typeof slate>["games"],
    atsMode: boolean,
  ) {
    return games.filter(
      (g) => !g.deadlinePassed && (!atsMode || g.spread != null),
    );
  }

  function doFinalSubmit(
    picks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>,
    py?: number,
    ry?: number,
    weeklyGuess?: number,
  ) {
    submitPicks.mutate(
      {
        poolId,
        data: {
          week: displayWeek,
          picks,
          ...(py != null ? { tiebreakerPassingYards: py } : {}),
          ...(weeklyBonusEnabled && weeklyGuess != null
            ? { weeklyTiebreakerGuess: weeklyGuess }
            : {}),
        },
      },
      {
        onSuccess: (r) => {
          const ats = slate?.pickemScoringMode === "ats";
          const open = slate ? seasonOpenPickableGames(slate.games, !!ats) : [];
          const stillMissing = open.filter((g) => !localPicks.has(g.id)).length;
          toast({
            title: stillMissing > 0 ? "Picks saved (incomplete)" : "Picks saved!",
            description:
              stillMissing > 0
                ? `${r.saved} pick${r.saved !== 1 ? "s" : ""} saved. ${stillMissing} open game${stillMissing !== 1 ? "s" : ""} still need a winner — each locks at kickoff.`
                : `${r.saved} pick${r.saved !== 1 ? "s" : ""} saved.`,
          });
          void invalidatePoolQueries(queryClient, poolId);
        },
        onError: () =>
          toast({
            variant: "destructive",
            title: "Failed to save picks",
            description: "Please try again.",
          }),
      },
    );
  }

  function handleSubmit(force = false) {
    if (!slate) return;

    const atsMode = slate.pickemScoringMode === "ats";
    const openPickable = seasonOpenPickableGames(slate.games, atsMode);
    const missingOpenGames = openPickable.filter((g) => !localPicks.has(g.id));

    const picks = Array.from(localPicks.entries()).flatMap(
      ([gameId, teamId]) => {
        const game = slate.games.find((g) => g.id === gameId);
        if (!game || game.deadlinePassed) return [];
        const team =
          teamId === game.awayTeam.id ? game.awayTeam : game.homeTeam;
        return [
          {
            gameId,
            pickedTeamId: teamId,
            pickedTeamName: team.name,
          },
        ];
      },
    );

    if (picks.length === 0) {
      toast({
        title: "No open picks to submit",
        description: "All games may have already started.",
      });
      return;
    }

    if (!force && missingOpenGames.length > 0) {
      setShowIncompleteWarning(true);
      return;
    }

    pendingPicksRef.current = picks;

    const existingWeeklyGuess = (() => {
      const parsed = parseWeeklyBonusGuess(weeklyTiebreakerGuess);
      if (parsed != null) return parsed;
      if (slate.weeklyTiebreaker?.guess != null) return slate.weeklyTiebreaker.guess;
      return null;
    })();
    const submittingTbWinner =
      weeklyTiebreakerGame != null
      && picks.some((p) => p.gameId === weeklyTiebreakerGame.id);

    if (weeklyBonusEnabled && weeklyTiebreakerGame) {
      if (submittingTbWinner && existingWeeklyGuess == null) {
        setWeeklyTbModalGuess(weeklyTiebreakerGuess);
        setShowWeeklyTbModal(true);
        return;
      }
      doFinalSubmit(picks, undefined, undefined, existingWeeklyGuess ?? undefined);
      return;
    }

    if (isWeek18) {
      setTbPassingYards("");
      setTbRushingYards("");
      setShowTbModal(true);
      return;
    }

    doFinalSubmit(picks);
  }

  function handleGradeResults() {
    processResults.mutate(
      { poolId, data: { week: currentWeek } },
      {
        onSuccess: (r) => {
          toast({
            title: "Results graded!",
            description: `${r.graded} picks graded for Week ${r.week}.`,
          });
          void invalidatePoolQueries(queryClient, poolId);
        },
        onError: () =>
          toast({
            variant: "destructive",
            title: "Grading failed",
            description: "Please try again.",
          }),
      },
    );
  }

  function handleSimulateGrading() {
    simulateGrading.mutate(
      { poolId },
      {
        onSuccess: (r) => {
          toast({
            title: "Simulation complete!",
            description: `${r.graded} picks graded for Week ${r.week}.`,
          });
          void invalidatePoolQueries(queryClient, poolId);
        },
        onError: () =>
          toast({
            variant: "destructive",
            title: "Simulation failed",
            description: "Please try again.",
          }),
      },
    );
  }

  function handleSetSandboxWeek() {
    const w = parseInt(sandboxWeekInput, 10);
    if (!w || w < 1 || w > NFL_TOTAL_WEEKS || isNaN(w)) return;
    setSandboxWeekMutation.mutate(
      { poolId, data: { week: w } },
      {
        onSuccess: () => {
          toast({ title: `Sandbox week set to Week ${w}` });
          void invalidatePoolQueries(queryClient, poolId);
        },
        onError: () =>
          toast({
            variant: "destructive",
            title: "Failed to set sandbox week",
          }),
      },
    );
  }

  async function handleStartReplay() {
    const token = localStorage.getItem("auth_token");
    setStartingReplay(true);
    try {
      const startTime = new Date(Date.now() + replayDelay * 60_000).toISOString();
      const res = await fetch(`/api/pools/${poolId}/replay/start`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ week: replayWeek, startTime }),
      });
      if (!res.ok) throw new Error("Failed to start replay");
      const data = await res.json();
      toast({ title: "Replay started!", description: `${data.gamesLoaded} games loaded.` });
      queryClient.invalidateQueries({ queryKey: ["replay-status", poolId] });
      queryClient.invalidateQueries({ queryKey: ["games", poolId] });
    } catch {
      toast({ title: "Error", description: "Could not start replay.", variant: "destructive" });
    } finally {
      setStartingReplay(false);
    }
  }

  function copyInvite() {
    navigator.clipboard.writeText(inviteCode);
    toast({ title: "Invite code copied to clipboard!" });
  }

  const isAtsMode = slate?.pickemScoringMode === "ats";
  const openGames =
    slate?.games.filter(
      (g) => !g.deadlinePassed && (!isAtsMode || g.spread != null),
    ) ?? [];
  const openPickedCount = openGames.filter((g) => localPicks.has(g.id)).length;
  const pendingPickCount = openGames.filter((g) => !localPicks.has(g.id)).length;
  // The week is globally locked only after every game has passed its deadline.
  // Individual games continue to lock independently at their own kickoff.
  const allGamesLocked =
    !!slate && slate.games.length > 0 && openGames.length === 0;
  const weekIsLocked = allGamesLocked;
  const hasAnySubmittedPick =
    slate?.games.some((g) => g.userPickTeamId !== null) ?? false;
  const entries = leaderboard?.entries ?? [];
  const currentLbWeek = leaderboard?.currentWeek ?? currentWeek;
  const leaderChipLeaders = useMemo(
    () => getLeaders(entries, currentLbWeek),
    [entries, currentLbWeek],
  );
  const leaderChipLeft = useMemo(
    () => resolveLeaderChipLeftDisplay({
      currentWeek: currentLbWeek,
      leaders: leaderChipLeaders,
      previousWeekNumber: prevWeek,
      previousWeekWinners: prevWeekWinners,
    }),
    [currentLbWeek, leaderChipLeaders, prevWeek, prevWeekWinners],
  );
  const weeklyBonusFootnote = useMemo(() => {
    if (prevWeek == null) return null;
    return weeklyBonusWinnerFootnote(prevWeek, prevWeekResults ?? undefined);
  }, [prevWeek, prevWeekResults]);
  const weeklyBonusTbWinner = useMemo(() => {
    if (
      weeklyBonusFootnote?.chipLabel !== "WEEK_BONUS_WINNER" ||
      prevWeek == null ||
      !prevWeekResults?.winners?.[0]
    ) {
      return { week: null as number | null, userId: null as number | null };
    }
    return {
      week: prevWeek,
      userId: prevWeekResults.winners[0]!.userId,
    };
  }, [weeklyBonusFootnote, prevWeek, prevWeekResults]);
  const actualPassingYards = leaderboard?.actualPassingYards ?? null;
  const actualRushingYards = leaderboard?.actualRushingYards ?? null;
  const tbActualsKnown = actualPassingYards !== null && actualRushingYards !== null;

  const tiebreakerGame = slate?.tiebreakerGameId
    ? (slate.games.find((g) => g.id === slate.tiebreakerGameId) ?? null)
    : null;

  return (
    <>
      {/* Tiebreaker modal — Week 18 intercept */}
      <Dialog open={showTbModal} onOpenChange={(open) => { if (!open) setShowTbModal(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <TiebreakerGuessDialogTitle />
            <TiebreakerGuessDescription
              game={
                tiebreakerGame
                  ? {
                      awayTeam: {
                        name: tiebreakerGame.awayTeam.name,
                        logoUrl: tiebreakerGame.awayTeam.logoUrl,
                      },
                      homeTeam: {
                        name: tiebreakerGame.homeTeam.name,
                        logoUrl: tiebreakerGame.homeTeam.logoUrl,
                      },
                      startTime: tiebreakerGame.startTime,
                    }
                  : null
              }
            >
              <span className="block">
                It&apos;s Week 18 — the final week of the season! In case of a tie, your tiebreaker guess decides the winner.{" "}
                Guess <strong className="text-foreground">combined passing yards</strong> (both teams) for the last scheduled game of the week. Closest guess wins.
              </span>
            </TiebreakerGuessDescription>
          </DialogHeader>
          <TiebreakerMatchupLogoStrip
            tone="yellow"
            game={
              tiebreakerGame
                ? {
                    awayTeam: {
                      name: tiebreakerGame.awayTeam.name,
                      logoUrl: tiebreakerGame.awayTeam.logoUrl,
                    },
                    homeTeam: {
                      name: tiebreakerGame.homeTeam.name,
                      logoUrl: tiebreakerGame.homeTeam.logoUrl,
                    },
                    startTime: tiebreakerGame.startTime,
                  }
                : null
            }
          />
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <TiebreakerFieldLabel>Combined Passing Yards — Tiebreaker Game</TiebreakerFieldLabel>
              <Input
                type="number"
                min={0}
                placeholder="e.g. 450"
                value={tbPassingYards}
                onChange={(e) => setTbPassingYards(e.target.value)}
                className="text-lg font-mono h-12"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter className="flex flex-row gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setShowTbModal(false)}>
              Cancel
            </Button>
            <Button
              className="flex-1 font-bebas text-xl tracking-widest"
              disabled={submitPicks.isPending}
              onClick={() => {
                const py = parseInt(tbPassingYards, 10);
                if (isNaN(py) || py < 0) {
                  toast({
                    variant: "destructive",
                    title: "Enter valid guess",
                    description: "Combined passing yards must be 0 or greater.",
                  });
                  return;
                }
                setShowTbModal(false);
                doFinalSubmit(
                  pendingPicksRef.current,
                  py,
                  undefined,
                  weeklyBonusEnabled ? parseWeeklyBonusGuess(weeklyTiebreakerGuess) ?? undefined : undefined,
                );
              }}
            >
              {submitPicks.isPending ? (
                <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
              ) : (
                "Submit Picks"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Weekly bonus tiebreaker — prompted on submit (last game of week) */}
      <Dialog open={showWeeklyTbModal} onOpenChange={(open) => { if (!open) setShowWeeklyTbModal(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <TiebreakerGuessDialogTitle />
            <TiebreakerGuessDescription
              game={
                weeklyTiebreakerGame
                  ? {
                      awayTeam: {
                        name: weeklyTiebreakerGame.awayTeam.name,
                        logoUrl: weeklyTiebreakerGame.awayTeam.logoUrl,
                      },
                      homeTeam: {
                        name: weeklyTiebreakerGame.homeTeam.name,
                        logoUrl: weeklyTiebreakerGame.homeTeam.logoUrl,
                      },
                      startTime: weeklyTiebreakerGame.startTime,
                    }
                  : null
              }
            >
              <span className="block">
                Enter <strong className="text-foreground">combined passing yards</strong> (both teams) for the last scheduled game of Week {displayWeek}.
                This weekly bonus tiebreaker is saved with your picks.
              </span>
            </TiebreakerGuessDescription>
          </DialogHeader>
          <TiebreakerMatchupLogoStrip
            tone="yellow"
            game={
              weeklyTiebreakerGame
                ? {
                    awayTeam: {
                      name: weeklyTiebreakerGame.awayTeam.name,
                      logoUrl: weeklyTiebreakerGame.awayTeam.logoUrl,
                    },
                    homeTeam: {
                      name: weeklyTiebreakerGame.homeTeam.name,
                      logoUrl: weeklyTiebreakerGame.homeTeam.logoUrl,
                    },
                    startTime: weeklyTiebreakerGame.startTime,
                  }
                : null
            }
          />
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <TiebreakerFieldLabel>Combined Passing Yards — Last Game</TiebreakerFieldLabel>
              <Input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                placeholder="e.g. 450"
                value={weeklyTbModalGuess}
                onChange={(e) => setWeeklyTbModalGuess(e.target.value)}
                className="text-lg font-mono h-12"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter className="flex flex-row gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setShowWeeklyTbModal(false)}>
              Cancel
            </Button>
            <Button
              className="flex-1 font-bebas text-xl tracking-widest"
              disabled={submitPicks.isPending}
              onClick={() => {
                const guess = parseWeeklyBonusGuess(weeklyTbModalGuess);
                if (guess === null) {
                  toast({
                    variant: "destructive",
                    title: "Weekly tiebreaker required",
                    description: "Enter a whole-number guess for combined passing yards (0 or higher).",
                  });
                  return;
                }
                if (weeklyTiebreakerGame && !weeklyTiebreakerGame.deadlinePassed) {
                  const tbPickable =
                    slate?.pickemScoringMode !== "ats"
                    || (weeklyTiebreakerGame.spread != null && weeklyTiebreakerGame.favoriteTeamId != null);
                  if (tbPickable && !localPicks.has(weeklyTiebreakerGame.id)) {
                    toast({
                      variant: "destructive",
                      title: "Pick the tiebreaker game first",
                      description: `Choose a winner for ${weeklyTiebreakerGame.awayTeam.abbreviation} @ ${weeklyTiebreakerGame.homeTeam.abbreviation} — the weekly bonus uses that game, but you still need a side like every other matchup.`,
                    });
                    return;
                  }
                }
                setWeeklyTiebreakerGuess(String(guess));
                setShowWeeklyTbModal(false);
                if (isWeek18) {
                  setTbPassingYards("");
                  setTbRushingYards("");
                  setShowTbModal(true);
                  return;
                }
                doFinalSubmit(pendingPicksRef.current, undefined, undefined, guess);
              }}
            >
              {submitPicks.isPending ? (
                <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
              ) : (
                "Submit Picks"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {!lbLoading && leaderboard && entries.length > 0 && (
        <div className="mb-3">
          <LeaderChips
            left={leaderChipLeft}
            seasonLeader={leaderChipLeaders.season}
            liveGamesInProgress={leaderboard.liveGamesInProgress ?? 0}
            onSelect={() => handleActiveTabChange("leaderboard")}
            weekWinnerFootnoteHeadline={
              activeTab !== "picks" ? weeklyBonusFootnote?.headline : null
            }
            weekWinnerFootnoteDetail={
              activeTab !== "picks" ? weeklyBonusFootnote?.detail : null
            }
            weekWinnerUsedTiebreaker={weeklyBonusFootnote?.chipLabel === "WEEK_BONUS_WINNER"}
          />
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={handleActiveTabChange}
        className="w-full"
      >
        <div className="relative">
          <div>
            <TabsList className={POOL_TABS_LIST_CLASS}>
              <TabsTrigger
                value="picks"
                onClick={() => setDisplayWeek(currentWeek)}
                className={cn(
                  POOL_TAB_TRIGGER_BASE,
                  "border border-primary/20 bg-primary/5 text-primary/70 hover:border-primary/40 hover:bg-primary/10 hover:text-primary data-[state=active]:bg-primary/10 data-[state=active]:text-primary",
                )}
              >
                <span className="sm:hidden">Picks</span>
                <span className="hidden sm:inline">This Week&apos;s Picks</span>
              </TabsTrigger>
              <TabsTrigger
                value="leaderboard"
                className={cn(
                  POOL_TAB_TRIGGER_BASE,
                  "border border-accent/20 bg-accent/5 text-accent/70 hover:border-accent/40 hover:bg-accent/10 hover:text-accent data-[state=active]:bg-accent/10 data-[state=active]:text-accent",
                )}
              >
                <span className="sm:hidden">Board</span>
                <span className="hidden sm:inline">Leaderboard</span>
              </TabsTrigger>
              <TabsTrigger
                value="grid"
                className={cn(
                  POOL_TAB_TRIGGER_BASE,
                  "border border-purple-500/20 bg-purple-500/5 text-purple-400/70 hover:border-purple-500/40 hover:bg-purple-500/10 hover:text-purple-400 data-[state=active]:bg-primary/10 data-[state=active]:text-primary",
                )}
              >
                <span className="sm:hidden">Grid</span>
                <span className="hidden sm:inline">Weekly Grid</span>
              </TabsTrigger>
              <TabsTrigger
                value="live"
                className={cn(POOL_TAB_TRIGGER_BASE, POOL_TAB_TRIGGER_LIVE)}
              >
                Live
              </TabsTrigger>
              {isCommissioner && (
                <TabsTrigger
                  value="commissioner"
                  className={cn(
                    POOL_TAB_TRIGGER_BASE,
                    "border border-amber-500/20 bg-amber-500/5 text-amber-400/70 hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-300 md:ml-auto",
                  )}
                >
                  <span className="sm:hidden">Comm.</span>
                  <span className="hidden sm:inline">Commissioner</span>
                </TabsTrigger>
              )}
            </TabsList>
          </div>
        </div>

        <div className="mt-6">
          {/* ── This Week's Picks ── */}
          <TabsContent value="picks" className="m-0 focus-visible:outline-none">
            <div className="space-y-5">
              <PickEmWelcomePanel
                poolId={poolId}
                userId={user?.id}
                emoji="🏈"
                poolName={poolName}
                poolWeek={sandboxMode ? sandboxWeek : currentWeek}
              >
                <p>
                  Pick the winner of every NFL game each week. Points accumulate all season — whoever has
                  the most correct picks after Week 18 wins. Each game locks at kickoff. At 1:00 PM ET on
                  the week&apos;s main Sunday, everyone&apos;s picks for that week become visible (including
                  Monday night). In Week 18, enter a combined passing-yards tiebreaker on the last game to
                  settle any ties. Good luck! 🦈🏈
                </p>
              </PickEmWelcomePanel>

              {/* Week winner banner */}
              {prevWeekWinners && prevWeek !== null && (
                <div className="rounded-xl border border-yellow-500/25 bg-yellow-500/[0.08] px-4 py-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <Trophy className="w-4 h-4 text-yellow-400 shrink-0" />
                  <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-yellow-200">
                      Week {prevWeek}{" "}
                      {weeklyBonusFootnote?.chipLabel === "WEEK_BONUS_WINNER"
                        ? "bonus winner"
                        : prevWeekResults?.tiebreakerStatus === "pending"
                        ? "tie pending"
                        : `winner${prevWeekWinners.length > 1 ? "s" : ""}`}
                    </span>
                    <span className="text-sm text-yellow-300">
                      {prevWeekWinners
                        .map((w) => w.displayName || w.username)
                        .join(" & ")}
                    </span>
                    <span className="text-yellow-500/50 text-xs">·</span>
                    <span className="text-sm text-yellow-400/70">
                      {prevWeekWinners[0].total > 0
                        ? `${prevWeekWinners[0].correct}/${prevWeekWinners[0].total} correct`
                        : `${prevWeekWinners[0].correct} correct`}
                    </span>
                    {prevWeekBonus?.enabled ? (
                      prevWeekResults?.tiebreakerStatus === "pending" ? (
                        <>
                          <span className="text-yellow-500/50 text-xs">·</span>
                          <span className="text-xs text-yellow-500/70">
                            Bonus payout will finalize after the target game ends
                          </span>
                        </>
                      ) : prevWeekBonus.thresholdMet &&
                      prevWeekBonus.perWinnerAmount != null ? (
                        <>
                          <span className="text-yellow-500/50 text-xs">·</span>
                          <span className="text-sm font-semibold text-yellow-300">
                            ${prevWeekBonus.perWinnerAmount.toFixed(2)} bonus
                            {prevWeekWinners.length > 1 ? " each" : ""}!
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-yellow-500/50 text-xs">·</span>
                          <span className="text-xs text-yellow-500/70">
                            {prevWeekBonus.minPlayers != null &&
                            prevWeekBonus.confirmedPlayerCount != null
                              ? `Weekly bonus unlocks at ${prevWeekBonus.minPlayers} players (${prevWeekBonus.confirmedPlayerCount}/${prevWeekBonus.minPlayers} enrolled)`
                              : "Pool hasn\u2019t reached its weekly prize threshold yet"}
                          </span>
                        </>
                      )
                    ) : null}
                    {weeklyBonusFootnote?.chipLabel === "WEEK_BONUS_WINNER" && weeklyBonusFootnote.detail ? (
                      <>
                        <span className="text-yellow-500/50 text-xs">·</span>
                        <span className="text-xs font-medium text-amber-200/90">
                          Tiebreaker · {weeklyBonusFootnote.detail}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
                </div>
              )}

              {/* Tiebreaker warning banner — Week 18 only, while games are open */}
              {isWeek18 && openGames.length > 0 && !weekIsLocked && (
                <div className="flex items-start gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/[0.08] px-4 py-3">
                  <Shuffle className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-yellow-200 leading-snug">
                      Week 18 — tiebreaker required
                    </p>
                    <p className="text-xs text-yellow-400/70 mt-0.5 leading-snug">
                      When you submit your picks you&apos;ll be asked to guess combined passing yards + rushing yards for the last game of the week. The closest guess breaks any end-of-season tie.
                    </p>
                  </div>
                </div>
              )}

              {/* Week strip */}
              <WeekStrip
                currentWeek={currentWeek}
                displayWeek={displayWeek}
                onWeekChange={setDisplayWeek}
                entries={entries}
                currentUserId={user?.id ?? null}
              />

              {/* Games */}
              {slateLoading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-24 w-full rounded-xl" />
                  ))}
                </div>
              ) : !slate || slate.games.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground">
                  <Trophy className="w-12 h-12 mx-auto mb-4 opacity-30" />
                  <p className="font-bebas text-2xl tracking-wide">
                    {(slate as { scheduleUnavailable?: boolean } | undefined)?.scheduleUnavailable
                      ? "Schedule temporarily unavailable"
                      : "No games this week"}
                  </p>
                  <p className="text-sm mt-1">
                    {(slate as { scheduleUnavailable?: boolean } | undefined)?.scheduleUnavailable
                      ? "We could not load this week from ESPN. Try again in a few minutes."
                      : "Check back when the schedule is posted."}
                  </p>
                  {(slate as { scheduleUnavailable?: boolean } | undefined)?.scheduleUnavailable && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-4 gap-2"
                      disabled={slatesFetching}
                      onClick={() => void refetchSlate()}
                    >
                      {slatesFetching ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      Reload schedule
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-3 min-w-0 max-w-full overflow-x-hidden">
                  {/* Week header */}
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bebas text-2xl tracking-wide leading-none flex items-center gap-2">
                        {weekIsLocked && (
                          <Lock className="w-5 h-5 text-yellow-400/80" />
                        )}
                        Week {slate.week}
                        {slate.week === slate.currentWeek && (
                          <span className="text-sm font-sans font-normal text-primary/50 tracking-normal">
                            Current
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {slate.games.length} game
                        {slate.games.length !== 1 ? "s" : ""}
                        {openGames.length > 0 && (
                          <>
                            {" "}
                            · {openPickedCount} of {openGames.length} open games picked
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {slatesFetching && !slateLoading && (
                        <Wifi className="w-4 h-4 text-muted-foreground/40 animate-pulse" />
                      )}
                      {weekIsLocked && (
                        <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 rounded-full px-2.5 py-1">
                          <Lock className="w-3 h-3" /> Locked
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Submitted + locked confirmation banner */}
                  {weekIsLocked && hasAnySubmittedPick && (
                    <div className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/[0.04] px-4 py-3">
                      <Trophy className="w-4 h-4 text-primary shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-primary/90">
                          Picks submitted!
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Your picks are locked in for Week {slate.week}. Good luck!
                        </p>
                      </div>
                    </div>
                  )}

                  {!isActive && (
                    <div className="rounded-lg border border-muted/40 bg-muted/10 px-4 py-3 flex items-center gap-3 text-sm text-muted-foreground">
                      <span className="text-base">🏁</span>
                      <div>
                        <span className="font-semibold text-foreground/80">Pool Ended</span>
                        <span className="ml-2">This pool has concluded — results are final. No further picks can be made.</span>
                      </div>
                    </div>
                  )}

                  {isAtsMode && slate.games.some((g) => !g.deadlinePassed && g.spread == null) && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-muted-foreground">
                      Some games are waiting on spread lines from ESPN. You can pick each game once its line appears — games without a line are not pickable yet.
                    </div>
                  )}

                  {slate.games.map((game) => (
                    <NflGameCard
                      key={game.id}
                      game={game}
                      pickedTeamId={localPicks.get(game.id) ?? null}
                      onPick={isActive && !weekIsLocked ? togglePick : () => {}}
                      forceReadOnly={weekIsLocked}
                      isAtsMode={isAtsMode}
                      nflSeason={new Date().getFullYear()}
                    />
                  ))}

                  {weeklyBonusEnabled && weeklyTiebreakerGame && openGames.length > 0 && !weekIsLocked && (
                    <div className="flex items-start gap-2 rounded-lg border border-yellow-500/25 bg-yellow-500/5 px-4 py-2.5">
                      <Trophy className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                      <p className="text-xs text-yellow-300/85 leading-relaxed">
                        The <span className="font-semibold text-yellow-300">last game</span> on the slate is the weekly bonus tiebreaker.
                        Pick winners anytime before kickoff. When you submit a pick on{" "}
                        {weeklyTiebreakerGame.awayTeam.abbreviation} @ {weeklyTiebreakerGame.homeTeam.abbreviation} (last game this week), you&apos;ll also enter combined passing yards for the weekly bonus.
                      </p>
                    </div>
                  )}

                  {/* Submit */}
                  {isActive && openGames.length > 0 && (
                    <div className="pt-4 flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between border-t border-border/40">
                      <p className="text-sm text-muted-foreground">
                        {pendingPickCount > 0 ? (
                          <span className="text-yellow-400/80">
                            {pendingPickCount} game{pendingPickCount !== 1 ? "s" : ""} without a pick
                          </span>
                        ) : (
                          <span className="text-green-400/80 flex items-center gap-1">
                            <Check className="w-4 h-4" /> All open games picked
                          </span>
                        )}
                      </p>
                      <Button
                        onClick={() => handleSubmit()}
                        disabled={submitPicks.isPending || localPicks.size === 0}
                        className="font-bebas text-xl tracking-widest px-8 h-12"
                      >
                        {submitPicks.isPending ? (
                          <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
                        ) : (
                          "Submit Picks"
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Incomplete-picks confirmation dialog */}
                  <AlertDialog
                    open={showIncompleteWarning}
                    onOpenChange={setShowIncompleteWarning}
                  >
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Incomplete picks</AlertDialogTitle>
                        <AlertDialogDescription className="space-y-2">
                          <span className="block">
                            You&apos;ve picked{" "}
                            <strong>
                              {openGames.length - pendingPickCount} of{" "}
                              {openGames.length}
                            </strong>{" "}
                            open games this week. Each matchup stays open until kickoff; you can come back and finish anytime.
                            Unpicked games at kickoff count as 0.
                          </span>
                          {weeklyBonusEnabled && weeklyTiebreakerGame && (
                            <span className="block">
                              The weekly bonus ({weeklyTiebreakerGame.awayTeam.abbreviation} @ {weeklyTiebreakerGame.homeTeam.abbreviation}) needs a winner pick and passing-yards guess later — not required to save today&apos;s picks.
                            </span>
                          )}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>
                          Go back and finish picking
                        </AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => {
                            setShowIncompleteWarning(false);
                            handleSubmit(true);
                          }}
                        >
                          Submit anyway
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              )}
            </div>
          </TabsContent>

          {/* ── Leaderboard ── */}
          <TabsContent
            value="leaderboard"
            className="m-0 focus-visible:outline-none"
          >
            <div className="space-y-3">
              {(leaderboard?.liveGamesInProgress ?? 0) > 0 && (
                <p className="text-xs text-muted-foreground">
                  Live points are provisional. Only final results count.
                </p>
              )}
              <PickVisibilityNotice kind="pickem-season" />
              {weeklyBonusFootnote?.headline ? (
                <WeeklyBonusTiebreakerNote
                  headline={weeklyBonusFootnote.headline}
                  detail={weeklyBonusFootnote.detail}
                />
              ) : null}
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <h3 className="font-bebas text-2xl tracking-wide">
                    Season Standings
                  </h3>
                  {!lbLoading && entries.length > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {entries.length} player{entries.length !== 1 ? "s" : ""}
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={showDetailedLeaderboard}
                  onClick={() => handleDetailedViewChange(!showDetailedLeaderboard)}
                  className="shrink-0"
                >
                  Detailed view
                </Button>
              </div>
              {showDetailedLeaderboard ? (
                <DetailedSeasonLeaderboard
                  entries={entries}
                  currentWeek={leaderboard?.currentWeek ?? currentWeek}
                  currentUserId={user?.id ?? null}
                />
              ) : (
                <PickEmSeasonLeaderboard
                  poolId={poolId}
                  entries={entries}
                  currentWeek={currentWeek}
                  currentUserId={user?.id ?? null}
                  actualPassingYards={actualPassingYards}
                  actualRushingYards={actualRushingYards}
                  isLoading={lbLoading}
                  weeklyBonusWinnerWeek={weeklyBonusTbWinner.week}
                  weeklyBonusWinnerUserId={weeklyBonusTbWinner.userId}
                />
              )}
            </div>
          </TabsContent>

          {/* ── Weekly Grid ── */}
          <TabsContent value="grid" className="m-0 focus-visible:outline-none">
            <div className="space-y-3">
              <PickVisibilityNotice kind="pickem-season" />
              {lbLoading ? (
                <div className="space-y-2">
                  {[1, 2, 3, 4].map((i) => (
                    <Skeleton key={i} className="h-14 w-full rounded-lg" />
                  ))}
                </div>
              ) : (
                <WeeklyGrid
                  poolId={poolId}
                  entries={entries}
                  currentWeek={currentWeek}
                  currentUserId={user?.id ?? null}
                />
              )}
            </div>
          </TabsContent>

          <TabsContent value="live" className="m-0 focus-visible:outline-none">
            <NflPickEmSeasonLiveBoard
              poolId={poolId}
              week={currentWeek}
              entries={entries}
              currentUserId={user?.id ?? null}
              liveGamesInProgress={leaderboard?.liveGamesInProgress ?? 0}
              scoringMode={isAtsMode ? "ats" : "straight"}
            />
          </TabsContent>

          {/* ── Commissioner ── */}
          {isCommissioner && (
            <TabsContent
              value="commissioner"
              className="m-0 focus-visible:outline-none"
            >
              <div className="max-w-4xl space-y-6">
                <PoolSetupSummary poolId={poolId} />

                <CommissionerPoolBalances poolId={poolId} />

                <div>
                  <h3 className="font-bebas text-2xl tracking-wide mb-1">
                    Commissioner Tools
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Manage picks, grade results, and control pool settings.
                  </p>
                </div>

                <BroadcastEmailDialog poolId={poolId} sport="nfl" poolType="pickem_season" />

                {/* Invite code */}
                <div className="rounded-xl border border-primary/30 bg-card/60 overflow-hidden relative">
                  <div className="absolute right-0 top-0 bottom-0 w-24 bg-[radial-gradient(ellipse_at_right,rgba(30,144,255,0.08),transparent)] pointer-events-none" />
                  <div className="p-6 space-y-4">
                    <div>
                      <h4 className="font-bebas text-2xl tracking-wide text-primary mb-0.5">
                        Invite Code
                      </h4>
                      <p className="text-sm text-muted-foreground">
                        Share this code to let players join.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                      <div className="bg-background border border-primary/20 px-8 py-4 rounded-md font-mono text-3xl tracking-widest text-foreground font-bold">
                        {inviteCode}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="lg"
                          onClick={copyInvite}
                          className="font-bebas text-xl tracking-wider"
                        >
                          <Copy className="w-5 h-5 mr-2" /> Copy Code
                        </Button>
                        <Button
                          size="lg"
                          variant="outline"
                          className="font-bebas text-xl tracking-wider border-primary/30 hover:bg-primary/10 hover:border-primary/50"
                          onClick={() => {
                            navigator.clipboard.writeText(
                              `${window.location.origin}/join/${inviteCode}`,
                            );
                            toast({
                              title: "Invite link copied!",
                              description:
                                "Share it with anyone to let them join.",
                            });
                          }}
                        >
                          <Copy className="w-5 h-5 mr-2" /> Copy Link
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Pool Settings */}
                <div className="rounded-xl border border-border/40 bg-card/60 p-6 space-y-4">
                  <h4 className="font-bebas text-2xl tracking-wide flex items-center gap-2">
                    <Settings2 className="w-5 h-5 text-primary" /> Pool Settings
                  </h4>
                  <div className="grid gap-2">
                    <Label className="font-bebas text-lg tracking-wide">Pool Name</Label>
                    <Input
                      value={settingsName}
                      onChange={(e) => setSettingsName(e.target.value)}
                      className="bg-background/50"
                      placeholder="Pool name"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="font-bebas text-lg tracking-wide">Description</Label>
                    <Textarea
                      value={settingsDesc}
                      onChange={(e) => setSettingsDesc(e.target.value)}
                      className="bg-background/50 resize-none"
                      rows={3}
                      placeholder="Optional description"
                    />
                  </div>
                  <Button
                    onClick={() => updatePoolMutation.mutate({ poolId, data: { name: settingsName, description: settingsDesc } } as any)}
                    disabled={updatePoolMutation.isPending}
                    className="font-bebas text-lg tracking-wider"
                  >
                    {updatePoolMutation.isPending ? "Saving…" : "Save Settings"}
                  </Button>
                </div>

                {/* Grade results */}
                <div className="rounded-xl border border-border/40 bg-card/60 p-6 space-y-4">
                  <div>
                    <h4 className="font-bebas text-2xl tracking-wide mb-0.5">
                      Grade Results
                    </h4>
                    <p className="text-sm text-muted-foreground">
                      Process Week {currentWeek} results from ESPN. Only run
                      after all games have finished.
                    </p>
                  </div>
                  <Button
                    onClick={handleGradeResults}
                    disabled={processResults.isPending}
                    variant="outline"
                    className="font-bebas text-xl tracking-wider border-green-500/40 text-green-400 hover:bg-green-500/10"
                  >
                    {processResults.isPending ? (
                      <RefreshCw className="w-4 h-4 animate-spin mr-2" />
                    ) : (
                      <Check className="w-4 h-4 mr-2" />
                    )}
                    Grade Week {currentWeek} Results
                  </Button>
                </div>

                {/* Sandbox tools — visible to super admins regardless of current sandboxMode */}
                {isSuperAdmin && (
                  <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/[0.05] p-6 space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h4 className="font-bebas text-2xl tracking-wide text-yellow-300 mb-0.5">
                          Sandbox Tools
                        </h4>
                        <p className="text-sm text-muted-foreground">
                          {sandboxMode
                            ? `Sandbox mode is active — Week ${sandboxWeek}. Super admin only.`
                            : "Sandbox mode is off. Enable to use hardcoded schedule + simulated scores."}
                        </p>
                      </div>
                      <Button
                        onClick={() =>
                          updatePoolMutation.mutate({ poolId, data: { sandboxMode: !sandboxMode } })
                        }
                        disabled={updatePoolMutation.isPending}
                        variant="outline"
                        size="sm"
                        className={
                          sandboxMode
                            ? "font-bebas tracking-wider border-yellow-500/40 text-yellow-300 hover:bg-yellow-500/10 shrink-0"
                            : "font-bebas tracking-wider border-yellow-500/60 text-yellow-200 bg-yellow-500/10 hover:bg-yellow-500/20 shrink-0"
                        }
                      >
                        {updatePoolMutation.isPending ? (
                          <RefreshCw className="w-3 h-3 animate-spin mr-1" />
                        ) : null}
                        {sandboxMode ? "Disable Sandbox" : "Enable Sandbox"}
                      </Button>
                    </div>
                    {sandboxMode && (
                      <>
                        <div className="flex items-center gap-2">
                          <Input
                            type="number"
                            min={1}
                            max={NFL_TOTAL_WEEKS}
                            value={sandboxWeekInput}
                            onChange={(e) => setSandboxWeekInput(e.target.value)}
                            className="w-24 bg-background/60"
                            placeholder="Week"
                          />
                          <Button
                            onClick={handleSetSandboxWeek}
                            disabled={setSandboxWeekMutation.isPending}
                            variant="outline"
                            className="font-bebas text-lg tracking-wider border-yellow-500/40 text-yellow-300 hover:bg-yellow-500/10"
                          >
                            {setSandboxWeekMutation.isPending && (
                              <RefreshCw className="w-4 h-4 animate-spin mr-2" />
                            )}
                            Load Week
                          </Button>
                        </div>
                        <Button
                          onClick={handleSimulateGrading}
                          disabled={simulateGrading.isPending}
                          variant="outline"
                          className="font-bebas text-xl tracking-wider border-yellow-500/40 text-yellow-300 hover:bg-yellow-500/10"
                        >
                          {simulateGrading.isPending ? (
                            <RefreshCw className="w-4 h-4 animate-spin mr-2" />
                          ) : null}
                          Simulate Grading
                        </Button>
                        {/* Replay Mode */}
                        <div className="border-t border-yellow-500/20 pt-4 space-y-4">
                          <p className="text-sm font-semibold text-amber-400 flex items-center gap-2">
                            <Clapperboard className="w-4 h-4" /> Replay Mode
                          </p>
                          <p className="text-xs text-muted-foreground/70">
                            Load real 2025 NFL scores and simulate a live Sunday compressed into ~2 hours.
                          </p>
                          <div className="grid gap-2">
                            <label className="text-xs font-semibold text-amber-300/80 uppercase tracking-widest">Week to Replay</label>
                            <Select value={String(replayWeek)} onValueChange={(v) => setReplayWeek(Number(v))}>
                              <SelectTrigger className="w-[180px] bg-background/50 border-amber-500/20">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {Array.from({ length: 18 }, (_, i) => i + 1).map((w) => (
                                  <SelectItem key={w} value={String(w)}>Week {w}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="grid gap-2">
                            <label className="text-xs font-semibold text-amber-300/80 uppercase tracking-widest">When to Start</label>
                            <select
                              value={replayDelay}
                              onChange={e => setReplayDelay(Number(e.target.value))}
                              className="border border-gray-600 bg-gray-800 text-white rounded px-3 py-2"
                            >
                              <option value={0}>Start immediately</option>
                              <option value={5}>Start in 5 minutes</option>
                              <option value={10}>Start in 10 minutes</option>
                              <option value={15}>Start in 15 minutes</option>
                              <option value={30}>Start in 30 minutes</option>
                            </select>
                          </div>
                          <Button
                            onClick={handleStartReplay}
                            disabled={startingReplay}
                            className="font-bebas text-lg tracking-wider bg-amber-600 hover:bg-amber-500 text-black"
                          >
                            <Play className="w-4 h-4 mr-1.5" />
                            {startingReplay ? "Loading…" : "Load & Start Replay"}
                          </Button>
                          {replayStatus?.active && (
                            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3">
                              <p className="font-semibold text-amber-300 text-sm mb-1">Replay in progress</p>
                              <p className="text-muted-foreground text-xs">
                                🟢 {replayStatus.summary.live} live
                                {" · "}🏁 {replayStatus.summary.final} final
                                {" · "}⏳ {replayStatus.summary.pending} pending
                              </p>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              <CancelPoolButton poolId={poolId} />
              </div>
            </TabsContent>
          )}
        </div>
      </Tabs>
    </>
  );
}
