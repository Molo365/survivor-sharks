import React, { useState, useEffect, useMemo, useRef, Fragment, useCallback } from "react";
import { CancelPoolButton } from "@/components/CancelPoolButton";
import {
  useGetPickEmDailyPicks,
  useGetPickEmGames,
  useGetPickEmWeekGames,
  useSubmitPickEmPicks,
  useGetPickEmLeaderboard,
  useGetPickEmYesterdayWinner,
  useGetPickEmDailyResults,
  useGetPickEmPrevWeekResults,
  getGetPickEmGamesQueryKey,
  getGetPickEmWeekGamesQueryKey,
  getGetPickEmLeaderboardQueryKey,
  getGetPickEmYesterdayWinnerQueryKey,
  getGetPickEmDailyResultsQueryKey,
  getGetPickEmPrevWeekResultsQueryKey,
  useGetPoolPickStatus,
  getGetPoolPickStatusQueryKey,
  useGetPool,
  useGetPoolSchedule,
  useUpdatePool,
  useGetPickEmDashboardStats,
  getGetPoolQueryKey,
  getGetPoolScheduleQueryKey,
} from "@workspace/api-client-react";
import type { PickEmGame, PickEmSlate, MlsWeekGames, PickEmLeaderboard, PickEmLeaderboardGame, PickEmLeaderboardEntry, PickEmPlayerPick, PickEmDailyBreakdown, PickEmDailyPickDetail, PoolSchedule, PoolPickEmStatLastWinnersItem, PickEmPrevWeekResults } from "@workspace/api-client-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { PickEmTiebreakerCard } from "@/components/PickEmTiebreakerCard";
import {
  TiebreakerStandingsColumnGuess,
  TiebreakerStandingsColumnHeader,
} from "@/components/TiebreakerStandingsColumn";
import { PickEmWelcomePanel } from "@/components/PickEmWelcomePanel";
import { NHL_WEEKEND_PICKEM_VISIBILITY_NOTICE } from "@/lib/nhlOfficePoolCopy";
import { pickEmPartialSaveOpenGameLockPhrase } from "@/lib/pickEmPartialSaveCopy";
import { NBA_WEEKEND_ATS_VISIBILITY_NOTICE } from "@/lib/nbaOfficePoolCopy";
import { NBA_ATS_MAX_PICKS } from "@/lib/nbaAtsPicks";
import { NBA_WEEKEND_PICKS_OPEN_SENTENCE } from "@/lib/platformWeekCopy";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { WcScheduleView } from "@/components/WcScheduleView";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CrazyEightsPeriodResults, useNbaAtsPeriodResults } from "@/components/CrazyEightsPeriodResults";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Target, ShieldAlert, Clock, Check, X, Trophy, RefreshCw, Copy, Wifi, LayoutGrid, BarChart2, BarChart3, Users, ChevronLeft, ChevronRight, ChevronDown, CheckCircle2, XCircle, Lock, Shuffle, Zap, Play, OctagonX, Settings2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { POOL_TABS_LIST_CLASS, POOL_TAB_TRIGGER_BASE, POOL_TAB_TRIGGER_LIVE } from "@/lib/poolTabStyles";
import { MemberNameButton } from "@/components/PoolMemberIdentity";
import { invalidatePoolQueries } from "@/lib/queryUtils";
import { pickEmNhlMobileTeamCode } from "@/lib/pickEmTeamLabel";
import { getVisiblePickEmPick, type PickRevealPoolContext } from "@/lib/pickReveal";
import { generateWeeklyLeaderboardDays } from "@/lib/pickEmLeaderboardDays";
import { PoolLivePlaceholder } from "@/components/PoolLivePlaceholder";
import { PickEmLiveBoard } from "@/components/PickEmLiveBoard";
import { CommissionerWeeklyPickEmPayouts } from "@/components/CommissionerWeeklyPickEmPayouts";
import { CommissionerWeeklyPickEmBalances } from "@/components/CommissionerWeeklyPickEmBalances";
import type { PickEmLiveGame } from "@/lib/pickEmLivePickCell";
import { SoccerLineupSheet } from "@/components/SoccerLineupSheet";
import {
  TiebreakerFieldLabel,
  TiebreakerGuessDescription,
  TiebreakerGuessDialogTitle,
  TiebreakerMatchupLogoStrip,
  type TiebreakerMatchupGame,
} from "@/components/TiebreakerGuessDialogUi";
import { AtsGameCard } from "@/components/AtsGameCard";
import { AtsCommissionerSpreads } from "@/components/AtsCommissionerSpreads";
import { PickStatusIndicator } from "@/components/PickStatusIndicator";
import { PoolSetupSummary } from "@/components/PoolSetupSummary";
import { BroadcastEmailDialog } from "@/components/BroadcastEmailDialog";
import { BaseballLiveState } from "@/components/BaseballLiveState";
import { PickPeriodBar } from "@/components/PickPeriodBar";
import {
  PrevWeekPickEmWinnerBanner,
  type PrevWeekWinnerGroup,
} from "@/components/PrevWeekPickEmWinnerBanner";
import { PickEmWeeklyPickDetailDialog } from "@/components/PickEmWeeklyPickDetailDialog";
import { WeeklyPickEmPoolClosedPanel } from "@/components/WeeklyPickEmPoolClosedPanel";
import { WeeklyPickEmResultsHistory } from "@/components/WeeklyPickEmResultsHistory";
import {
  buildPrevWeekWinnerGroups,
  groupPrevWeekWinners,
} from "@/lib/pickEmPrevWeekWinners";
import { NflMatchupStatsTrigger, nflMatchupGameFromTeams } from "@/components/NflMatchupStatsTrigger";
import { NbaMatchupStatsTrigger, nbaMatchupGameFromTeams } from "@/components/NbaMatchupStatsTrigger";
import { nbaSeasonYearFromDate } from "@/lib/nbaSeasonYear";
import { NhlMatchupStatsTrigger, nhlMatchupGameFromTeams } from "@/components/NhlMatchupStatsTrigger";
import { nhlSeasonYearFromDate } from "@/lib/nhlSeasonYear";
import {
  SoccerFormTrigger,
  soccerFormGameFromPickEm,
} from "@/components/SoccerFormTrigger";

type PickEmPeriodListItem = {
  key: string;
  label: string;
  weekStart: string;
  weekEnd: string;
  status: "current" | "completed";
  canPick: boolean;
  weekNumber?: number;
};

type PickEmPeriodListResponse = {
  periods: PickEmPeriodListItem[];
  defaultKey: string | null;
  previousPeriod?: {
    key: string;
    weekStart: string;
    weekEnd: string;
  };
};

function authedFetch<T>(url: string): Promise<T> {
  const token = localStorage.getItem("auth_token");
  return fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: "include",
  }).then((r) => {
    if (!r.ok) throw new Error("Request failed");
    return r.json() as Promise<T>;
  });
}

function dashboardLastWinnersToGroups(
  winners: PoolPickEmStatLastWinnersItem[] | null | undefined,
): PrevWeekWinnerGroup[] {
  if (!winners?.length) return [];
  const correct = winners[0].correct;
  const picked = winners[0].picked;
  const prizeWon = winners[0].prizeWon ?? null;
  return [{
    entries: winners.map((winner) => ({
      rank: 1,
      userId: winner.userId,
      username: winner.username,
      displayName: winner.displayName,
      correct: winner.correct,
      picked: winner.picked,
      prizeWon: winner.prizeWon ?? null,
      picks: [],
      dailyBreakdown: [],
    })),
    correct,
    picked,
    prizeWon,
  }];
}

function pickRefetchInterval(data: PickEmSlate | undefined): number {
  if (!data || data.games.length === 0) return 5 * 60 * 1000;
  const hasLive = data.games.some((g) => g.status === "in_progress");
  if (hasLive) return 30 * 1000;
  const allFinal = data.games.every((g) => g.status === "final");
  if (allFinal) return 5 * 60 * 1000;
  return 60 * 1000;
}

interface PickEmViewProps {
  poolId: number;
  poolName: string;
  poolDescription?: string;
  commissionerId: number;
  inviteCode: string;
  sport?: string;
  pickFrequency?: string;
  isRecurring?: boolean;
  entryFee?: number | null;
}

const WC_PICK_OPTIONS = ["home_win", "draw", "away_win"] as const;
type WcPickOption = (typeof WC_PICK_OPTIONS)[number];
const WC_PICK_LABELS: Record<WcPickOption, string> = {
  away_win: "Away Win",
  draw: "Draw",
  home_win: "Home Win",
};
const WC_PICK_SHORT: Record<WcPickOption, string> = {
  away_win: "AW",
  draw: "D",
  home_win: "HW",
};

type HomeAwaySide = "HOME" | "AWAY";

function HomeAwayBadge({ side }: { side: HomeAwaySide }) {
  return (
    <span className="inline-flex items-center text-[8px] font-bold uppercase tracking-widest px-1 py-0.5 rounded-full border bg-muted/20 text-muted-foreground/60 border-border/30 leading-none whitespace-nowrap">
      {side}
    </span>
  );
}

function WcGameCard({
  game,
  pickedOption,
  onPick,
  showHomeAwayLabels = false,
  soccerFormSport,
}: {
  game: PickEmGame;
  pickedOption: WcPickOption | null;
  onPick: (opt: WcPickOption) => void;
  showHomeAwayLabels?: boolean;
  /** When set (e.g. championsleague), show blue Form button on the matchup. */
  soccerFormSport?: string;
}) {
  const isFinal = game.status === "final" || (game.status?.toUpperCase().includes("FINAL") ?? false);
  const isLive = !isFinal && (game.status === "in_progress" || game.status?.toUpperCase() === "STATUS_IN_PROGRESS");
  const isPostponed = !isFinal && game.status === "postponed";
  const isLocked = game.deadlinePassed || isLive || isPostponed;

  const result = pickedOption ? game.userPickResult : null;
  const isCorrect = result === "correct";
  const isWrong = result === "incorrect";
  const isPickPostponed = result === "postponed";

  return (
    <div
      className={cn(
        "shark-card rounded-xl border overflow-hidden relative",
        isLive ? "border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.28)]" : "border-border/40",
      )}
    >
      {isLive && (
        <span className="absolute inset-0 rounded-xl border-2 border-red-500/50 animate-pulse pointer-events-none z-10" />
      )}
      {isLive && (
        <span className="absolute top-2 left-2 z-20 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full bg-red-500 text-white leading-none shadow-md">
          <span className="w-1 h-1 rounded-full bg-white animate-pulse inline-block" />
          Live
        </span>
      )}

      {/* Teams row */}
      <div className="flex items-center justify-between px-4 py-3 gap-2">
        {/* Away team */}
        <div className="flex items-center gap-2 flex-1">
          {game.awayTeam.logoUrl && (
            <div className="shrink-0 rounded-full bg-white/90 p-1.5 shadow-sm">
              <img src={game.awayTeam.logoUrl} alt={game.awayTeam.name} className="w-8 h-8 object-contain" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
            </div>
          )}
          <div>
            <div className="flex items-center gap-1 flex-wrap">
              <div className="font-bebas tracking-wide text-sm leading-tight text-muted-foreground">{game.awayTeam.name}</div>
              {showHomeAwayLabels && <HomeAwayBadge side="AWAY" />}
            </div>
            {(isFinal || isLive) && game.awayScore != null && (
              <div className="font-bebas text-2xl leading-none text-foreground">{game.awayScore}</div>
            )}
          </div>
        </div>

        {/* Center */}
        <div className="flex flex-col items-center gap-0.5 shrink-0">
          {isLive ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-red-500/20 text-red-400 border-red-500/50 animate-pulse leading-none whitespace-nowrap">
              ● LIVE{game.liveDetail ? ` · ${game.liveDetail}` : ""}
            </span>
          ) : isFinal ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-muted/30 text-muted-foreground/60 border-border/30 leading-none">Final</span>
          ) : isPostponed ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-yellow-500/20 text-yellow-400 border-yellow-500/40 leading-none">PPD</span>
          ) : (
            <div className="flex items-center gap-0.5">
              <Clock className="w-2.5 h-2.5 text-primary/50 shrink-0" />
              <span className="text-[9px] text-muted-foreground/60 font-medium whitespace-nowrap">{formatTime(game.startTime)}</span>
            </div>
          )}
          {soccerFormSport && !isPostponed && (
            <SoccerFormTrigger
              className="mt-0.5"
              sport={soccerFormSport}
              game={soccerFormGameFromPickEm(game)}
            />
          )}
        </div>

        {/* Home team */}
        <div className="flex items-center gap-2 flex-1 justify-end text-right">
          <div>
            <div className="flex items-center justify-end gap-1 flex-wrap">
              {showHomeAwayLabels && <HomeAwayBadge side="HOME" />}
              <div className="font-bebas tracking-wide text-sm leading-tight text-muted-foreground">{game.homeTeam.name}</div>
            </div>
            {(isFinal || isLive) && game.homeScore != null && (
              <div className="font-bebas text-2xl leading-none text-foreground">{game.homeScore}</div>
            )}
          </div>
          {game.homeTeam.logoUrl && (
            <div className="shrink-0 rounded-full bg-white/90 p-1.5 shadow-sm">
              <img src={game.homeTeam.logoUrl} alt={game.homeTeam.name} className="w-8 h-8 object-contain" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
            </div>
          )}
        </div>
      </div>

      {/* 3-way pick buttons */}
      <div className="grid grid-cols-3 gap-1 px-3 pb-3">
        {(["away_win", "draw", "home_win"] as WcPickOption[]).map((opt) => {
          const isPicked = pickedOption === opt;
          const label = opt === "away_win"
            ? `${game.awayTeam.abbreviation} Win`
            : opt === "home_win"
              ? `${game.homeTeam.abbreviation} Win`
              : "Draw";
          return (
            <button
              key={opt}
              type="button"
              disabled={isLocked}
              onClick={() => !isLocked && onPick(opt)}
              className={cn(
                "rounded-lg border-2 px-2 py-2 text-center font-bebas text-sm tracking-wide transition-all select-none",
                isLocked ? "cursor-default" : "cursor-pointer hover:brightness-110 active:scale-[0.98]",
                isPicked && !isCorrect && !isWrong
                  ? "border-primary bg-primary/10 ring-2 ring-primary/40 text-foreground"
                  : isPicked && isCorrect
                    ? "border-green-500 bg-green-500/10 ring-2 ring-green-500/40 text-green-400"
                    : isPicked && isWrong
                      ? "border-destructive bg-destructive/10 ring-2 ring-destructive/30 text-destructive/80"
                      : "border-border/40 bg-card/60 text-muted-foreground hover:border-border",
              )}
            >
              {label}
              {isPicked && isCorrect && <Check className="w-3 h-3 inline ml-1 text-green-400" />}
              {isPicked && isWrong && <X className="w-3 h-3 inline ml-1" />}
              {isPicked && isPickPostponed && <span className="text-[9px] ml-1 font-bold">PPD</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function formatTime(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

interface GameCardProps {
  game: PickEmGame;
  pickedTeamId: string | null;
  onPick: (teamId: string) => void;
  isTiebreakerGame?: boolean;
  /** NHL: ESPN tri-code on phones; full name + record/goalie unchanged on wider screens. */
  nhlMobileTriCode?: boolean;
  showNflMatchupStats?: boolean;
  nflSeason?: number;
  showNbaMatchupStats?: boolean;
  nbaSeason?: number;
  showNhlMatchupStats?: boolean;
  nhlSeason?: number;
}

function GameCard({
  game,
  pickedTeamId,
  onPick,
  isTiebreakerGame,
  nhlMobileTriCode,
  showNflMatchupStats = false,
  nflSeason,
  showNbaMatchupStats = false,
  nbaSeason,
  showNhlMatchupStats = false,
  nhlSeason,
}: GameCardProps) {
  const isFinal = game.status === "final" || (game.status?.toUpperCase().includes("FINAL") ?? false);
  const isLive = !isFinal && (game.status === "in_progress" || game.status?.toUpperCase() === "STATUS_IN_PROGRESS");
  const isPostponed = !isFinal && game.status === "postponed";
  const isLocked = game.deadlinePassed || isLive || isPostponed;

  function teamBtn(
    team: PickEmGame["awayTeam"],
    side: "away" | "home",
    score: number | null | undefined,
    record: string | null | undefined,
    pitcher: PickEmGame["awayPitcher"],
  ) {
    const isPicked = pickedTeamId === team.id;
    const result = isPicked ? game.userPickResult : null;
    const isCorrect = result === "correct";
    const isWrong = result === "incorrect";
    const isPickPostponed = result === "postponed";
    const isPush = result === "push";
    const isHome = side === "home";

    // Build pitcher line e.g. "Spencer Miles (5-4) 3.45 ERA"
    const pitcherRecord = pitcher?.wins != null && pitcher?.losses != null ? `(${pitcher.wins}-${pitcher.losses})` : null;
    const pitcherEra = pitcher?.era != null ? `${pitcher.era} ERA` : null;
    const pitcherLine = pitcher?.name
      ? [pitcher.name, pitcherRecord, pitcherEra].filter(Boolean).join(" ")
      : null;

    const logo = (
      <div className="shrink-0 rounded-full bg-white/90 p-1.5 shadow-sm">
        <img
          src={
            team.logoUrl ??
            `https://a.espncdn.com/i/teamlogos/mlb/500/${team.abbreviation.toLowerCase()}.png`
          }
          alt={team.name}
          className="w-10 h-10 sm:w-12 sm:h-12 object-contain"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = "none";
          }}
        />
      </div>
    );

    const info = (
      <div className={cn("flex-1 flex flex-col gap-0.5 min-w-0", isHome ? "items-end text-right" : "items-start text-left")}>
        {/* Team name */}
        <span className={cn("font-bebas tracking-wide leading-tight", isPicked ? "text-foreground" : "text-muted-foreground")}>
          {nhlMobileTriCode ? (
            <>
              <span className="sm:hidden text-xl">{pickEmNhlMobileTeamCode(team)}</span>
              <span className="hidden sm:inline text-base sm:text-xl">{team.name}</span>
            </>
          ) : (
            <span className="text-base sm:text-xl">{team.name}</span>
          )}
        </span>

        {/* Record */}
        {record && (
          <span className="text-[12px] text-white font-semibold tabular-nums leading-none">
            {record}
          </span>
        )}

        {/* Pitcher — scheduled games only */}
        {pitcherLine && !isFinal && !isLive && (
          <span className="text-[10px] leading-snug break-words" style={{ color: "#cccccc" }}>
            {pitcherLine}
          </span>
        )}

        {/* Score — live or final */}
        {(isFinal || isLive) && score != null && (
          <span className={cn(
            "font-bebas text-3xl leading-none mt-0.5",
            isLive
              ? "text-white"
              : isPicked && isCorrect
                ? "text-green-400"
                : isPicked && isWrong
                  ? "text-destructive/70"
                  : isPicked && isPush
                    ? "text-muted-foreground/60"
                    : "text-foreground/60",
          )}>
            {score}
          </span>
        )}

        {/* Graded-result indicator only — pending picks rely on the blue border */}
        {isPicked && (isCorrect || isWrong || isPickPostponed || isPush) && (
          <div className="flex items-center gap-1 mt-0.5">
            {isCorrect ? (
              <span className="text-green-400 flex items-center">
                <Check className="w-3 h-3" />
              </span>
            ) : isWrong ? (
              <span className="text-destructive/80 flex items-center">
                <X className="w-3 h-3" />
              </span>
            ) : isPickPostponed ? (
              <span className="text-[10px] font-bold uppercase tracking-widest text-yellow-400">
                PPD
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60">
                TIE
              </span>
            )}
          </div>
        )}
      </div>
    );

    return (
      <button
        key={team.id}
        type="button"
        disabled={isLocked}
        onClick={() => !isLocked && onPick(team.id)}
        className={cn(
          "flex-1 flex items-center gap-2 p-2.5 sm:gap-3 sm:p-4 rounded-xl border-2 transition-all select-none",
          isLocked ? "cursor-default" : "cursor-pointer hover:brightness-110 active:scale-[0.98]",
          isPicked && !isCorrect && !isWrong && !isPush
            ? "border-primary bg-primary/10 ring-2 ring-primary/40"
            : isPicked && isCorrect
              ? "border-green-500 bg-green-500/10 ring-2 ring-green-500/40"
              : isPicked && isWrong
                ? "border-destructive bg-destructive/10 ring-2 ring-destructive/30"
                : isPicked && isPush
                  ? "border-muted-foreground/30 bg-muted/15 ring-1 ring-muted-foreground/15"
                  : "border-border/40 bg-card/60 hover:border-border",
          isHome ? "flex-row-reverse" : "flex-row",
        )}
      >
        {logo}
        {info}
      </button>
    );
  }

  return (
    <div className={cn(
      "shark-card rounded-xl border overflow-hidden relative",
      isLive
        ? "border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.28)]"
        : isTiebreakerGame
          ? "border-yellow-500/50 shadow-[0_0_14px_rgba(234,179,8,0.18)]"
          : "border-border/40",
    )}>
      {/* Tiebreaker glow overlay */}
      {isTiebreakerGame && !isLive && (
        <span className="absolute inset-0 rounded-xl border border-yellow-500/30 pointer-events-none z-10" />
      )}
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
      {/* TIEBREAKER badge */}
      {isTiebreakerGame && (
        <span className="absolute top-2 right-2 z-20 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full bg-yellow-500/20 text-yellow-400 border border-yellow-500/40 leading-none">
          <Shuffle className="w-2.5 h-2.5" />
          Tiebreaker
        </span>
      )}
      <div className="flex items-stretch gap-0">
        {teamBtn(game.awayTeam, "away", game.awayScore, game.awayRecord, game.awayPitcher)}

        {/* Center divider */}
        <div className="flex flex-col items-center justify-center gap-1 px-2 min-w-[72px] sm:px-3 sm:min-w-[88px]">
          {isLive ? (
            <BaseballLiveState detail={game.liveDetail} bases={game.liveBaseRunners} outs={game.liveOuts} />
          ) : isFinal ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-muted/30 text-muted-foreground/60 border-border/30 leading-none">
              Final
            </span>
          ) : isPostponed ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-yellow-500/20 text-yellow-400 border-yellow-500/40 leading-none">
              PPD
            </span>
          ) : (
            <>
              <span className="font-bebas text-xs text-muted-foreground/70 tracking-widest uppercase">
                vs
              </span>
              <div className="flex items-center gap-1 mt-0.5">
                <Clock className="w-3 h-3 text-primary/60 shrink-0" />
                <span className="text-[11px] sm:text-xs text-muted-foreground leading-tight font-semibold whitespace-nowrap">
                  {formatTime(game.startTime)}
                </span>
              </div>
            </>
          )}
          {showNflMatchupStats && !isPostponed && (
            <NflMatchupStatsTrigger
              className="mt-0.5"
              season={nflSeason}
              gameStatus={game.status}
              game={nflMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
            />
          )}
          {showNbaMatchupStats && !isPostponed && (
            <NbaMatchupStatsTrigger
              className="mt-0.5"
              season={nbaSeason}
              gameStatus={game.status}
              game={nbaMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
            />
          )}
          {showNhlMatchupStats && !isPostponed && (
            <NhlMatchupStatsTrigger
              className="mt-0.5"
              season={nhlSeason}
              gameStatus={game.status}
              game={nhlMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
            />
          )}
        </div>

        {teamBtn(game.homeTeam, "home", game.homeScore, game.homeRecord, game.homePitcher)}
      </div>
    </div>
  );
}

// ── Picks Grid (leaderboard with per-player per-game picks) ──────────────────

interface PicksGridProps {
  games: PickEmLeaderboardGame[];
  entries: PickEmLeaderboardEntry[];
  currentUserId: number | null;
  week: number;
  isWc?: boolean;
  phase?: string | null;
  showHomeAwayLabels?: boolean;
  pickRevealPool?: PickRevealPoolContext;
}

function PicksGrid({
  games,
  entries,
  currentUserId,
  week,
  isWc,
  phase,
  showHomeAwayLabels = false,
  pickRevealPool,
}: PicksGridProps) {
  const slateGameStartTimes = games.map((game) => game.startTime).filter(Boolean) as string[];
  const title = isWc
    ? phase === "knockout_stage" ? "Knockout Stage Grid"
      : phase === "group_stage" ? "Group Stage Grid"
      : "Picks Grid"
    : `Week ${week} Standings`;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-bebas text-2xl tracking-wide text-foreground">
          {title}
        </h3>
        <span className="text-xs text-muted-foreground">
          {entries.length} player{entries.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Scrollable picks grid */}
      <div className="rounded-xl border border-border/40 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-separate border-spacing-0" style={{ minWidth: `${Math.max(400, 220 + games.length * (isWc ? 68 : 72))}px` }}>
            <tbody>
              {entries.map((entry, idx) => {
                const isMe = entry.userId === currentUserId;
                const pickMap = new Map(entry.picks.map((p) => [p.gameId, p]));
                const pct = entry.picked > 0
                  ? Math.round((entry.correct / entry.picked) * 100)
                  : null;

                return (
                  <tr
                    key={entry.userId}
                    className={cn(
                      idx < entries.length - 1 && "[&>td]:border-b-2 [&>td]:border-white/20",
                      isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
                    )}
                  >
                    {/* Sticky player info */}
                    <td className={cn(
                      "sticky left-0 z-10 px-3 py-2.5 border-r border-border/30 bg-card",
                      isMe && "ring-inset ring-1 ring-primary/20",
                    )}>
                      <div className="flex items-center gap-2">
                        <span className={cn(
                          "font-bebas text-base w-5 shrink-0",
                          entry.rank === 1 ? "text-yellow-400"
                          : entry.rank === 2 ? "text-zinc-300"
                          : entry.rank === 3 ? "text-amber-600"
                          : "text-muted-foreground/40",
                        )}>
                          {entry.rank}
                        </span>
                        <span className={cn("font-medium text-sm truncate max-w-[110px]", isMe ? "text-primary" : "text-foreground")}>
                          {entry.displayName || entry.username}
                          {isMe && (
                            <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>
                          )}
                        </span>
                      </div>
                    </td>

                    {/* Per-game pick cells */}
                    {games.map((game) => {
                      const pick = pickMap.get(game.id);
                      // The API redacts unopened opponent picks. Keep the presentation
                      // equally strict if a stale response is still in the query cache.
                      const visiblePick = getVisiblePickEmPick(pick, {
                        entryUserId: entry.userId,
                        currentUserId,
                        gameStartTime: game.startTime,
                        sandboxMode: pickRevealPool?.sandboxMode,
                        pool: pickRevealPool,
                        slateGameStartTimes,
                      });

                      if (isWc) {
                        const pickedOpt = (visiblePick?.pickedTeamId ?? null) as WcPickOption | null;
                        const result = visiblePick?.result ?? null;

                        const sectionCn = (opt: WcPickOption) => {
                          const active = pickedOpt === opt;
                          if (!active) return "border border-border/20 bg-transparent";
                          if (result === "correct") return "border border-green-500/70 bg-green-500/15 shadow-[0_0_8px_rgba(34,197,94,0.3)]";
                          if (result === "incorrect") return "border border-red-500/70 bg-red-500/15 shadow-[0_0_8px_rgba(239,68,68,0.3)]";
                          return "border border-primary/70 bg-primary/15 shadow-[0_0_8px_rgba(99,102,241,0.3)]";
                        };

                        const abbrevCn = (opt: WcPickOption) => {
                          const active = pickedOpt === opt;
                          if (!active) return "text-muted-foreground/25";
                          if (result === "correct") return "text-green-400";
                          if (result === "incorrect") return "text-red-400";
                          return "text-foreground";
                        };

                        const TeamSection = ({ opt, team }: { opt: "home_win" | "away_win"; team: typeof game.homeTeam }) => (
                          <div className={cn("flex flex-col items-center justify-center gap-[3px] rounded-md py-1.5 px-1 transition-all", sectionCn(opt))}>
                            {showHomeAwayLabels && <HomeAwayBadge side={opt === "home_win" ? "HOME" : "AWAY"} />}
                            <div className={cn("rounded-full p-[3px] shrink-0 transition-all", pickedOpt === opt ? "bg-white/90" : "bg-white/15")}>
                              {team.logoUrl
                                ? <img src={team.logoUrl} alt="" className="w-[18px] h-[18px] object-contain block" />
                                : <div className="w-[18px] h-[18px] rounded-full bg-muted/40 flex items-center justify-center">
                                    <span className="font-bebas text-[7px] text-muted-foreground">{team.abbreviation?.slice(0, 1)}</span>
                                  </div>
                              }
                            </div>
                            <span className={cn("font-bebas text-[10px] tracking-wider leading-none", abbrevCn(opt))}>
                              {team.abbreviation}
                            </span>
                            {pickedOpt === opt && result === "correct" && <Check className="w-2.5 h-2.5 text-green-400" />}
                            {pickedOpt === opt && result === "incorrect" && <X className="w-2.5 h-2.5 text-red-400" />}
                          </div>
                        );

                        return (
                          <td key={game.id} className="px-[3px] py-1.5 align-middle">
                            <div className="flex flex-col gap-[2px]" style={{ width: 60 }}>
                              <TeamSection opt="home_win" team={game.homeTeam} />
                              {/* Draw section */}
                              <div className={cn("flex flex-col items-center justify-center rounded-md py-[5px] px-1 transition-all", sectionCn("draw"))}>
                                <span className={cn(
                                  "font-bebas text-[9px] tracking-[0.1em] leading-none select-none",
                                  pickedOpt === "draw"
                                    ? result === "correct" ? "text-green-400"
                                      : result === "incorrect" ? "text-red-400"
                                      : "text-foreground"
                                    : "text-muted-foreground/25",
                                )}>DRAW</span>
                                {pickedOpt === "draw" && result === "correct" && <Check className="w-2.5 h-2.5 text-green-400 mt-0.5" />}
                                {pickedOpt === "draw" && result === "incorrect" && <X className="w-2.5 h-2.5 text-red-400 mt-0.5" />}
                              </div>
                              <TeamSection opt="away_win" team={game.awayTeam} />
                            </div>
                          </td>
                        );
                      }

                      // Non-WC pick cells
                      if (!visiblePick || !visiblePick.pickedTeamId) {
                        return (
                          <td key={game.id} className="px-1 py-2 text-center">
                            <span className="text-muted-foreground/20 text-xs">—</span>
                          </td>
                        );
                      }

                      const isAway = visiblePick.pickedTeamId === game.awayTeam.id;
                      const team = isAway ? game.awayTeam : game.homeTeam;

                      return (
                        <td key={game.id} className="px-1 py-2 text-center">
                          <div className={cn(
                            "inline-flex flex-col items-center gap-0.5 rounded-md px-1.5 py-1 border text-center min-w-[52px]",
                            visiblePick.result === "correct"
                              ? "border-green-500/40 bg-green-500/10"
                              : visiblePick.result === "incorrect"
                              ? "border-red-500/40 bg-red-500/10"
                              : visiblePick.result === "push"
                              ? "border-muted-foreground/25 bg-muted/10"
                              : "border-border/30 bg-muted/10",
                          )}>
                            {team.logoUrl && (
                              <div className="rounded-full bg-white/90 p-0.5 shrink-0">
                                <img src={team.logoUrl} alt={team.abbreviation} className="w-4 h-4 object-contain" />
                              </div>
                            )}
                            <span className={cn(
                              "font-bebas text-[11px] tracking-wide leading-none",
                              visiblePick.result === "correct" ? "text-green-400"
                              : visiblePick.result === "incorrect" ? "text-red-400"
                              : visiblePick.result === "push" ? "text-muted-foreground/60"
                              : "text-muted-foreground/70",
                            )}>
                              {team.abbreviation}
                            </span>
                            {visiblePick.result === "correct" && <Check className="w-2.5 h-2.5 text-green-400" />}
                            {visiblePick.result === "incorrect" && <X className="w-2.5 h-2.5 text-red-400" />}
                            {visiblePick.result === "push" && <span className="text-[8px] font-bold tracking-widest text-muted-foreground/50 leading-none">TIE</span>}
                          </div>
                        </td>
                      );
                    })}

                    {/* Score summary */}
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <span className="font-bebas text-lg text-green-400">{entry.correct}</span>
                      <span className="font-bebas text-lg text-muted-foreground/40">/{entry.picked}</span>
                      {pct !== null && (
                        <span className="ml-1.5 font-mono text-[10px] text-primary/50">{pct}%</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-[10px] text-muted-foreground/40 text-center">
        Scroll right to see all games · Results update automatically
      </p>
    </div>
  );
}

// ── Stats View ────────────────────────────────────────────────────────────────

interface StatsViewProps {
  games: PickEmLeaderboardGame[];
  entries: PickEmLeaderboardEntry[];
  currentUserId: number | null;
  isWc?: boolean;
  showHomeAwayLabels?: boolean;
}

function StatsView({ games, entries, currentUserId, isWc, showHomeAwayLabels = false }: StatsViewProps) {
  const playerStats = [...entries]
    .map((entry) => ({
      ...entry,
      pct: entry.picked > 0 ? Math.round((entry.correct / entry.picked) * 100) : null,
    }))
    .sort((a, b) => {
      const pa = a.pct ?? -1;
      const pb = b.pct ?? -1;
      return pb - pa || b.correct - a.correct;
    });

  const withPicks = playerStats.filter((p) => p.picked > 0);
  const avgPct =
    withPicks.length > 0
      ? Math.round(withPicks.reduce((s, p) => s + (p.pct ?? 0), 0) / withPicks.length)
      : null;

  const gamePickStats = games
    .map((game) => {
      const awayCount = entries.filter((e) =>
        e.picks.some((p) => p.gameId === game.id && p.pickedTeamId !== null && p.pickedTeamId === game.awayTeam.id),
      ).length;
      const homeCount = entries.filter((e) =>
        e.picks.some((p) => p.gameId === game.id && p.pickedTeamId !== null && p.pickedTeamId === game.homeTeam.id),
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

  return (
    <div className="space-y-6">
      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-card border border-border/40 rounded-xl p-4 text-center">
          <div className="font-bebas text-3xl text-accent">{entries.length}</div>
          <div className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1 flex items-center justify-center gap-1">
            <Users className="w-3 h-3" /> Players
          </div>
        </div>
        <div className="bg-card border border-border/40 rounded-xl p-4 text-center">
          <div className="font-bebas text-3xl text-green-400">{avgPct != null ? `${avgPct}%` : "—"}</div>
          <div className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1">Avg Accuracy</div>
        </div>
        <div className="bg-card border border-border/40 rounded-xl p-4 text-center">
          <div className="font-bebas text-3xl text-primary">{games.length}</div>
          <div className="text-[10px] text-muted-foreground uppercase tracking-wider mt-1">{isWc ? "Matches" : "Games Today"}</div>
        </div>
      </div>

      {/* Player accuracy */}
      {playerStats.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-bebas text-xl tracking-wide text-muted-foreground uppercase">
            Player Accuracy
          </h3>
          <div className="rounded-xl border border-border/40 overflow-hidden">
            {playerStats.map((entry, idx) => {
              const isMe = entry.userId === currentUserId;
              const pct = entry.pct ?? 0;
              return (
                <div
                  key={entry.userId}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3 border-b border-border/20 last:border-0",
                    isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
                  )}
                >
                  <span
                    className={cn(
                      "font-bebas text-lg w-5 shrink-0 text-center",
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
                  <span className={cn("flex-1 font-medium text-sm truncate", isMe && "text-primary")}>
                    {entry.displayName || entry.username}
                    {isMe && (
                      <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">
                        you
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="w-20 h-1.5 bg-muted/30 rounded-full overflow-hidden hidden sm:block">
                      <div
                        className="h-full bg-green-500/60 rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="font-bebas text-lg text-green-400 w-5 text-right">{entry.correct}</span>
                    <span className="font-bebas text-lg text-muted-foreground/40 w-8">/{entry.picked}</span>
                    <span className="font-mono text-xs text-muted-foreground/70 w-10 text-right">
                      {entry.pct != null ? `${entry.pct}%` : "—"}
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
                    <span className="font-bebas tracking-wide flex items-center gap-1">
                      {showHomeAwayLabels && <HomeAwayBadge side="AWAY" />}
                      {game.awayTeam.abbreviation}
                    </span>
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
                    <span className="font-bebas tracking-wide flex items-center gap-1">
                      {showHomeAwayLabels && <HomeAwayBadge side="HOME" />}
                      {game.homeTeam.abbreviation}
                    </span>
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

      {entries.length === 0 && (
        <div className="text-center py-16 text-muted-foreground">
          <BarChart2 className="w-12 h-12 mx-auto mb-4 opacity-30" />
          <p className="font-bebas text-2xl tracking-wide">No picks yet today</p>
          <p className="text-sm mt-1">Stats appear once players submit picks.</p>
        </div>
      )}
    </div>
  );
}

function getTodayEt(): string {
  const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
  return new Date(Date.now() - FIVE_HOURS_MS).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function offsetDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function daysBetweenYmd(startYmd: string, endYmd: string): number {
  const [y1, m1, d1] = startYmd.split("-").map(Number);
  const [y2, m2, d2] = endYmd.split("-").map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((b - a) / 86_400_000);
}


// ── Weekly Leaderboard ────────────────────────────────────────────────────────

const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dayAbbrev(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return SHORT_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function formatNbaAtsDayHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(Date.UTC(y!, m! - 1, d!, 17, 0, 0)));
}

function formatNbaAtsRangeLabel(dates: string[]): string {
  if (dates.length === 0) return "This weekend";
  if (dates.length === 1) return formatNbaAtsDayHeading(dates[0]);
  const short = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
  });
  const fmt = (ds: string) => {
    const [y, m, d] = ds.split("-").map(Number);
    return short.format(new Date(Date.UTC(y!, m! - 1, d!, 17, 0, 0)));
  };
  return `${fmt(dates[0])} – ${fmt(dates[dates.length - 1])}`;
}

function etDateFromPickEmGame(game: PickEmGame): string {
  const et = (game as { etDate?: string | null }).etDate;
  if (et) return et;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(game.startTime));
}

function hasNbaAtsLine(game: PickEmGame): boolean {
  const spread = (game as { spread?: number | null }).spread;
  const favoriteTeamId = (game as { favoriteTeamId?: string | null }).favoriteTeamId;
  return spread != null && favoriteTeamId != null;
}

type NbaAtsDayGroup = { date: string; label: string; games: PickEmGame[] };

function groupPickEmGamesByEtDay(games: PickEmGame[]): NbaAtsDayGroup[] {
  const map = new Map<string, PickEmGame[]>();
  for (const game of games) {
    const date = etDateFromPickEmGame(game);
    const list = map.get(date) ?? [];
    list.push(game);
    map.set(date, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, dayGames]) => ({
      date,
      label: formatNbaAtsDayHeading(date),
      games: dayGames,
    }));
}

// ── Daily pick detail panel ───────────────────────────────────────────────────

function DailyPickPanel({ poolId, userId, date, isNbaAts }: { poolId: number; userId: number; date: string; isNbaAts?: boolean }) {
  const { data: picks, isLoading } = useGetPickEmDailyPicks(poolId, { date, userId });

  if (isLoading) {
    return (
      <div className="px-3 py-3 space-y-2 border-t border-border/10 bg-muted/5">
        {[1, 2, 3].map((i) => <Skeleton key={i} className="h-9 w-full rounded-lg" />)}
      </div>
    );
  }

  if (!picks || picks.length === 0) {
    return (
      <div className="px-3 py-3 text-sm text-center text-muted-foreground border-t border-border/10 bg-muted/5">
        No picks recorded for this day.
      </div>
    );
  }

  return (
    <div className="px-3 py-3 space-y-1.5 border-t border-border/10 bg-muted/5">
      {picks.map((pick: PickEmDailyPickDetail) => {
        // 3-way pools (mls/superleague) store "home_win"/"draw"/"away_win" in pickedTeamId,
        // not an actual team ID. Detect and branch accordingly.
        const WC_OPTIONS_PANEL = ["home_win", "draw", "away_win"] as const;
        const is3wayPick = pick.pickedTeamId != null &&
          (WC_OPTIONS_PANEL as readonly string[]).includes(pick.pickedTeamId);
        const isDraw = is3wayPick && pick.pickedTeamId === "draw";
        const pickedIsHome = is3wayPick
          ? pick.pickedTeamId === "home_win"
          : pick.pickedTeamId === pick.homeTeam.id;
        const opponent = isDraw ? null : (pickedIsHome ? pick.awayTeam : pick.homeTeam);
        const hasScore = pick.homeScore !== null && pick.awayScore !== null;
        // For draws: show both scores in home–away order so both values are visible.
        const pickedScore   = (pickedIsHome || isDraw) ? pick.homeScore : pick.awayScore;
        const opponentScore = (pickedIsHome || isDraw) ? pick.awayScore : pick.homeScore;

        // NBA ATS: show the line from the picked team's perspective.
        // favourite covers at -spread; underdog covers at +spread.
        const spreadLabel = isNbaAts && pick.spread != null && pick.favoriteTeamId != null
          ? (pick.pickedTeamId === pick.favoriteTeamId ? `-${pick.spread}` : `+${pick.spread}`)
          : null;

        return (
          <div
            key={pick.gameId}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2.5 border",
              pick.result === "correct"
                ? "bg-green-500/[0.08] border-green-500/20"
                : pick.result === "incorrect"
                ? "bg-red-500/[0.08] border-red-500/20"
                : pick.result === "push"
                ? "bg-muted/[0.08] border-muted-foreground/15"
                : "bg-card/40 border-border/20",
            )}
          >
            {/* Result icon */}
            <div className="shrink-0 w-4">
              {pick.result === "correct" ? (
                <CheckCircle2 className="w-4 h-4 text-green-400" />
              ) : pick.result === "incorrect" ? (
                <XCircle className="w-4 h-4 text-red-400" />
              ) : pick.result === "push" ? (
                <div className="w-4 h-4 rounded-full border border-muted-foreground/30 flex items-center justify-center">
                  <span className="text-[9px] font-bold text-muted-foreground/50 leading-none">=</span>
                </div>
              ) : (
                <div className="w-4 h-4 rounded-full border-2 border-primary/30" />
              )}
            </div>

            {/* Picked team + spread (ATS only) */}
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              {pick.pickedTeamLogoUrl && (
                <img src={pick.pickedTeamLogoUrl} alt="" className="w-5 h-5 object-contain shrink-0" />
              )}
              <span className={cn(
                "font-medium text-sm truncate",
                pick.result === "correct" ? "text-green-300"
                  : pick.result === "incorrect" ? "text-red-300"
                  : pick.result === "push" ? "text-muted-foreground/70"
                  : "text-foreground",
              )}>
                {pick.pickedTeamName}
              </span>
              {spreadLabel && (
                <span className="text-xs font-mono text-muted-foreground/60 shrink-0">{spreadLabel}</span>
              )}
            </div>

            {/* Opponent / matchup context */}
            <span className="text-xs text-muted-foreground shrink-0">
              {isDraw
                ? `${pick.homeTeam.abbreviation} v ${pick.awayTeam.abbreviation}`
                : `vs ${opponent!.abbreviation}`}
            </span>

            {/* Score */}
            {hasScore && (
              <span className="text-xs font-mono shrink-0 tabular-nums">
                <span className={cn(
                  pick.result === "correct" ? "text-green-400" :
                  pick.result === "incorrect" ? "text-red-400" :
                  pick.result === "push" ? "text-muted-foreground/60" :
                  "text-muted-foreground/70",
                )}>
                  {pickedScore}–{opponentScore}
                </span>
                {pick.result === "correct" && <span className="ml-1 text-[10px] font-bold text-green-400">W</span>}
                {pick.result === "incorrect" && <span className="ml-1 text-[10px] font-bold text-red-400">L</span>}
                {pick.result === "push" && <span className="ml-1 text-[10px] font-bold text-muted-foreground/50">TIE</span>}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Compact standings list (tournament / daily) ───────────────────────────────

function PickEmCompactStandings({
  title,
  subtitle,
  entries,
  currentUserId,
}: {
  title: string;
  subtitle?: string;
  entries: PickEmLeaderboardEntry[];
  currentUserId: number | null;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-bebas text-2xl tracking-wide text-foreground">{title}</h3>
          {subtitle ? (
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed max-w-xl">{subtitle}</p>
          ) : null}
        </div>
        <span className="text-xs text-muted-foreground shrink-0">
          {entries.length} player{entries.length !== 1 ? "s" : ""}
        </span>
      </div>
      <div className="rounded-xl border border-border/40 overflow-hidden">
        {entries.map((entry, idx) => {
          const isMe = entry.userId === currentUserId;
          const denominator = entry.picked;
          const pct =
            denominator > 0
              ? Math.round((entry.correct / denominator) * 100)
              : null;
          return (
            <div
              key={entry.userId}
              className={cn(
                "flex items-center gap-3 px-4 py-3.5 border-b border-border/20 last:border-0",
                isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
              )}
            >
              <span
                className={cn(
                  "font-bebas text-xl w-7 shrink-0 text-center",
                  entry.rank === 1
                    ? "text-yellow-400"
                    : entry.rank === 2
                      ? "text-zinc-300"
                      : entry.rank === 3
                        ? "text-amber-600"
                        : "text-muted-foreground/40",
                )}
              >
                {entry.rank}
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
                    style={{ width: `${pct ?? 0}%` }}
                  />
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="font-bebas text-2xl text-green-400">{entry.correct}</span>
                <span className="font-bebas text-xl text-muted-foreground/40">/{denominator}</span>
                {pct !== null && (
                  <span className="ml-2 text-xs font-mono text-muted-foreground/60">{pct}%</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Weekly leaderboard ────────────────────────────────────────────────────────

interface WeeklyLeaderboardProps {
  poolId: number;
  entries: PickEmLeaderboardEntry[];
  currentUserId: number | null;
  weekStart: string;
  weekEnd: string;
  weekNumber: number;
  enableWeekPickModal?: boolean;
  isNbaAts?: boolean;
  isSuperLeague?: boolean;
  showTiebreakerColumn?: boolean;
  tiebreakerSport?: "nhl" | "nba";
  tiebreakerColumnHeader?: string | null;
  tiebreakerActualShotsOnGoal?: number | null;
  tiebreakerActualPoints?: number | null;
  tiebreakerMatchup?: TiebreakerMatchupGame | null;
}

function WeeklyLeaderboard({
  poolId,
  entries,
  currentUserId,
  weekStart,
  weekEnd,
  weekNumber,
  enableWeekPickModal,
  isNbaAts,
  isSuperLeague,
  showTiebreakerColumn,
  tiebreakerSport = "nhl",
  tiebreakerColumnHeader,
  tiebreakerActualShotsOnGoal,
  tiebreakerActualPoints,
  tiebreakerMatchup,
}: WeeklyLeaderboardProps) {
  const todayEt = getTodayEt();
  const days = generateWeeklyLeaderboardDays(weekStart, weekEnd, { isNbaAts, isSuperLeague });
  const [openCell, setOpenCell] = useState<{ userId: number; date: string } | null>(null);
  const [weekPickDetail, setWeekPickDetail] = useState<{
    userId: number;
    playerLabel: string;
  } | null>(null);
  const { data: pickStatuses } = useGetPoolPickStatus(poolId, {
    query: {
      enabled: !!poolId,
      queryKey: getGetPoolPickStatusQueryKey(poolId),
      refetchInterval: 30_000,
    },
  });
  const pickStatusByUserId = new Map((pickStatuses ?? []).map((status) => [status.userId, status.pickStatus]));

  function toggleCell(userId: number, date: string) {
    setOpenCell((prev) =>
      prev?.userId === userId && prev.date === date ? null : { userId, date },
    );
  }

  const fmtDate = (d: string) =>
    new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  const tbCol = showTiebreakerColumn && tiebreakerColumnHeader;
  const minWidth = Math.max(380, 168 + days.length * 44 + 80 + (tbCol ? 96 : 0));
  const tbActualRaw = tiebreakerSport === "nba" ? tiebreakerActualPoints : tiebreakerActualShotsOnGoal;
  const tbActual = (() => {
    if (tbActualRaw != null) return tbActualRaw;
    if (!tiebreakerColumnHeader) return null;
    const sogMatch = tiebreakerColumnHeader.match(/\bSOG\s*\((\d+)\)/i);
    if (sogMatch) return Number(sogMatch[1]);
    const ptsMatch = tiebreakerColumnHeader.match(/\bPTS\s*\((\d+)\)/i);
    return ptsMatch ? Number(ptsMatch[1]) : null;
  })();
  const tbGuess = (entry: PickEmLeaderboardEntry) =>
    tiebreakerSport === "nba" ? entry.tiebreakerPointsGuess : entry.tiebreakerShotsOnGoalGuess;

  /** Short slates (CL matchdays, Fri–Mon, NHL Sat–Sun): one mobile row with name + day chips + total. */
  const mobileInlineDays = days.length <= 4 && (days.length <= 2 || !tbCol);
  const mobileRowTight = mobileInlineDays && !!tbCol && days.length === 2;

  function renderWeekTotal(entry: PickEmLeaderboardEntry, pct: number | null, compact?: boolean) {
    const inner = (
      <>
        <span className={cn("font-bebas text-foreground", compact ? "text-lg leading-none" : "text-xl")}>
          {entry.correct}
        </span>
        <span className={cn("font-bebas text-muted-foreground/40", compact ? "text-xs leading-none" : "text-sm")}>
          /{entry.picked}
        </span>
        {pct !== null && (
          <div className={cn("text-muted-foreground/50 leading-none", compact ? "text-[9px]" : "text-[10px]")}>
            {pct}%
          </div>
        )}
      </>
    );
    if (enableWeekPickModal && entry.picked > 0) {
      return (
        <button
          type="button"
          className="text-right rounded-md px-1 py-0.5 hover:bg-muted/40 transition-colors cursor-pointer underline decoration-transparent hover:decoration-yellow-500/30 underline-offset-2"
          title={`View ${entry.displayName || entry.username}'s week picks`}
          onClick={() => setWeekPickDetail({
            userId: entry.userId,
            playerLabel: entry.displayName || entry.username,
          })}
        >
          {inner}
        </button>
      );
    }
    return <div className="text-right pr-1">{inner}</div>;
  }

  function renderDayControl(
    entry: PickEmLeaderboardEntry,
    date: string,
    breakdownMap: Map<string, PickEmDailyBreakdown>,
    isPanelOpen: boolean,
    layout: "table" | "stack" | "inline",
    rowBg?: string,
  ) {
    const day = breakdownMap.get(date);
    const isPast = date < todayEt;
    const isToday = date === todayEt;
    const isCellOpen = isPanelOpen && openCell?.date === date;
    const compact = layout === "inline";
    const cellSize = compact
      ? (mobileRowTight ? "w-6 h-6" : "w-7 h-7")
      : "w-9 h-9";

    const cellInner = day ? (() => {
      const allCorrect = day.correct === day.picked && day.picked > 0;
      return (
        <button
          type="button"
          title={`View ${dayAbbrev(date)} picks`}
          onClick={() => toggleCell(entry.userId, date)}
          className={cn(
            cellSize,
            "flex flex-col items-center justify-center rounded-md border transition-all cursor-pointer",
            layout === "table" ? "mx-auto" : "",
            isCellOpen
              ? "ring-2 ring-primary/50 border-primary/50 bg-primary/10"
              : allCorrect
              ? "bg-green-500/10 border-green-500/30 hover:bg-green-500/20"
              : "bg-muted/20 border-border/30 hover:bg-muted/30",
          )}
        >
          <span className={cn(
            "font-bebas leading-none",
            compact ? "text-xs" : "text-sm",
            isCellOpen ? "text-primary" : allCorrect ? "text-green-400" : "text-foreground",
          )}>
            {day.correct}
          </span>
          <span className={cn("text-muted-foreground/50 leading-none", compact ? "text-[7px]" : "text-[8px]")}>
            /{day.picked}
          </span>
        </button>
      );
    })() : (isPast || isToday) ? (
      <div className={cn(
        cellSize,
        "flex items-center justify-center rounded-md border",
        layout === "table" ? "mx-auto" : "",
        isToday ? "border-primary/20 bg-primary/5" : "border-border/15 bg-transparent",
      )}>
        <span className={cn(compact ? "text-[10px]" : "text-xs", isToday ? "text-primary/30" : "text-muted-foreground/20")}>—</span>
      </div>
    ) : (
      <div className={cn(
        cellSize,
        "flex items-center justify-center rounded-md border border-border/10 bg-transparent",
        layout === "table" ? "mx-auto" : "",
      )}>
        <span className="text-[10px] text-muted-foreground/15">·</span>
      </div>
    );

    if (layout === "inline" || layout === "stack") {
      const labelClass = cn(
        "font-bold uppercase tracking-wider leading-none",
        compact ? "text-[7px]" : "text-[9px]",
        date === todayEt ? "text-primary" : "text-muted-foreground/50",
      );
      return (
        <div
          key={date}
          className={cn(
            "flex flex-col items-center shrink-0",
            compact ? "gap-0 min-w-[1.85rem]" : "gap-0.5 min-w-[2.35rem]",
          )}
        >
          <span className={labelClass}>{dayAbbrev(date)}</span>
          {cellInner}
        </div>
      );
    }

    return (
      <td key={date} className={cn("px-0.5 py-1.5 text-center", rowBg)}>
        {cellInner}
      </td>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-bebas text-2xl tracking-wide text-foreground">This Week's Standings</h3>
        <div className="text-right">
          <span className="text-xs text-muted-foreground shrink-0 block">{fmtDate(weekStart)} – {fmtDate(weekEnd)}</span>
        </div>
      </div>

      {/* Mobile: wrap day cells under each player — no sideways scroll */}
      <div className="md:hidden rounded-xl border border-border/40 overflow-hidden divide-y divide-border/20">
        {entries.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">No picks yet this week.</p>
        ) : entries.map((entry, idx) => {
          const isMe = entry.userId === currentUserId;
          const breakdownMap = new Map((entry.dailyBreakdown ?? []).map((db: PickEmDailyBreakdown) => [db.date, db]));
          const pct = entry.picked > 0 ? Math.round((entry.correct / entry.picked) * 100) : null;
          const isPanelOpen = openCell?.userId === entry.userId;

          return (
            <div
              key={entry.userId}
              className={cn(
                mobileInlineDays ? "px-2.5 py-2" : "px-3 py-3",
                isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
              )}
            >
              <div className={cn("flex items-center min-w-0", mobileInlineDays ? "gap-1" : "gap-2")}>
                <span className={cn(
                  "font-bebas shrink-0 text-center",
                  mobileInlineDays ? "text-sm w-4" : "text-base w-5",
                  entry.rank === 1 ? "text-yellow-400" : entry.rank === 2 ? "text-zinc-300" : entry.rank === 3 ? "text-amber-600" : "text-muted-foreground/40",
                )}>
                  {entry.rank}
                </span>
                <span className={cn(
                  "font-medium truncate min-w-0",
                  mobileInlineDays
                    ? cn("text-xs flex-1", mobileRowTight ? "max-w-[28%] sm:max-w-[34%]" : "max-w-[38%]")
                    : "text-sm flex-1",
                  isMe ? "text-primary" : "text-foreground",
                )}>
                  <PickStatusIndicator status={pickStatusByUserId.get(entry.userId)} className={cn("align-middle", mobileInlineDays ? "mr-1" : "mr-1.5")} />
                  <MemberNameButton
                    userId={entry.userId}
                    sheetExtras={{ rank: entry.rank, subtitle: `${entry.correct}/${entry.picked} correct this week` }}
                    className={cn("inline", isMe ? "text-primary" : "text-foreground")}
                    asChildWrapper
                  >
                    {entry.displayName || entry.username}
                  </MemberNameButton>
                  {isMe && (
                    <span className={cn(
                      "ml-0.5 font-bold uppercase tracking-widest text-primary/50",
                      mobileInlineDays ? "text-[8px]" : "text-[9px]",
                    )}>
                      you
                    </span>
                  )}
                </span>
                {mobileInlineDays ? (
                  <div className={cn("flex items-center shrink-0", mobileRowTight ? "gap-px" : "gap-0.5")}>
                    {days.map((date) => renderDayControl(entry, date, breakdownMap, isPanelOpen, "inline"))}
                  </div>
                ) : null}
                <div className={cn("flex items-center shrink-0", mobileInlineDays ? "gap-0.5 ml-auto text-right" : "gap-3")}>
                  {renderWeekTotal(entry, pct, mobileInlineDays || mobileRowTight)}
                  {tbCol && tiebreakerColumnHeader && (
                    <TiebreakerStandingsColumnGuess
                      guess={tbGuess(entry)}
                      className={mobileRowTight ? "min-w-[2.25rem] scale-[0.92] origin-right" : "min-w-[2.75rem]"}
                    />
                  )}
                </div>
              </div>
              {!mobileInlineDays ? (
                <div
                  className={cn(
                    "mt-2.5 flex gap-x-2 gap-y-2",
                    days.length > 4 ? "flex-wrap" : "flex-nowrap",
                  )}
                >
                  {days.map((date) => renderDayControl(entry, date, breakdownMap, isPanelOpen, "stack"))}
                </div>
              ) : null}
              {isPanelOpen && openCell && (
                <div className={cn("rounded-lg border border-border/30 overflow-hidden", mobileInlineDays ? "mt-2" : "mt-3")}>
                  <DailyPickPanel poolId={poolId} userId={entry.userId} date={openCell.date} isNbaAts={isNbaAts} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="hidden md:block rounded-xl border border-border/40 overflow-hidden">
        <div className="overflow-x-auto">
          <table
            className="w-full text-sm border-separate border-spacing-0 table-fixed"
            style={{ minWidth: `${minWidth}px` }}
          >
            <colgroup>
              <col className="w-[10.5rem]" />
              {days.map((date) => (
                <col key={date} className="w-11" />
              ))}
              <col className="w-[4.5rem]" />
              {tbCol && tiebreakerColumnHeader ? <col className="w-24" /> : null}
            </colgroup>
            <thead>
              <tr className="bg-muted/[0.05]">
                <th className="sticky left-0 z-20 bg-card px-2 py-2 border-b border-border/30 border-r border-border/20 text-left font-bebas text-xs tracking-wider text-muted-foreground/40 w-[10.5rem] max-w-[10.5rem]">
                  Player
                </th>
                {days.map((date) => (
                  <th key={date} className={cn(
                    "px-1 py-2 text-center border-b border-border/30 font-bold text-[9px] uppercase tracking-wider whitespace-nowrap",
                    date === todayEt ? "text-primary" : "text-muted-foreground/40",
                  )} style={{ width: 40 }}>
                    {dayAbbrev(date)}
                  </th>
                ))}
                <th className="px-3 py-2 text-right border-b border-border/30 font-bold text-[9px] uppercase tracking-wider text-muted-foreground/40 whitespace-nowrap" style={{ width: 72 }}>
                  Total
                </th>
                {tbCol && tiebreakerColumnHeader && (
                  <th
                    className="px-2 py-2 border-b border-border/30 whitespace-nowrap align-bottom"
                    style={{ width: 108 }}
                  >
                    <TiebreakerStandingsColumnHeader
                      sport={tiebreakerSport}
                      matchup={tiebreakerMatchup}
                      headerFallback={tiebreakerColumnHeader}
                      actual={tbActual}
                    />
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={days.length + 2 + (tbCol ? 1 : 0)} className="py-10 text-center text-sm text-muted-foreground">
                    No picks yet this week.
                  </td>
                </tr>
              ) : entries.map((entry, idx) => {
                const isMe = entry.userId === currentUserId;
                const breakdownMap = new Map((entry.dailyBreakdown ?? []).map((db: PickEmDailyBreakdown) => [db.date, db]));
                const pct = entry.picked > 0 ? Math.round((entry.correct / entry.picked) * 100) : null;
                const isPanelOpen = openCell?.userId === entry.userId;
                const rowBg = isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]";

                return (
                  <Fragment key={entry.userId}>
                    <tr className={cn("border-b border-border/10", isPanelOpen && "border-b-0")}>
                      {/* Sticky player cell */}
                      <td className={cn(
                        "sticky left-0 z-20 px-2 py-2.5 border-r border-border/20 w-[10.5rem] max-w-[10.5rem]",
                        isMe ? "bg-[hsl(215,50%,7%)]" : "bg-card",
                      )}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={cn(
                            "font-bebas text-base w-5 shrink-0 text-center",
                            entry.rank === 1 ? "text-yellow-400" : entry.rank === 2 ? "text-zinc-300" : entry.rank === 3 ? "text-amber-600" : "text-muted-foreground/40",
                          )}>
                            {entry.rank}
                          </span>
                          <span className={cn("font-medium text-sm truncate min-w-0 flex-1", isMe ? "text-primary" : "text-foreground")}>
                            <PickStatusIndicator status={pickStatusByUserId.get(entry.userId)} className="mr-1.5 align-middle" />
                            <MemberNameButton
                              userId={entry.userId}
                              sheetExtras={{ rank: entry.rank, subtitle: `${entry.correct}/${entry.picked} correct this week` }}
                              className={cn("inline", isMe ? "text-primary" : "text-foreground")}
                              asChildWrapper
                            >
                              {entry.displayName || entry.username}
                            </MemberNameButton>
                            {isMe && <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>}
                          </span>
                        </div>
                      </td>

                      {/* Per-day cells */}
                      {days.map((date) => renderDayControl(entry, date, breakdownMap, isPanelOpen, "table", rowBg))}

                      {/* Weekly total */}
                      <td className={cn("px-3 py-2.5 text-right pr-1", rowBg)}>
                        {renderWeekTotal(entry, pct)}
                      </td>

                      {tbCol && (
                        <td className={cn("px-2 py-2.5", rowBg)}>
                          <TiebreakerStandingsColumnGuess guess={tbGuess(entry)} />
                        </td>
                      )}
                    </tr>

                    {/* Expandable detail panel */}
                    {isPanelOpen && openCell && (
                      <tr className="border-b border-border/10">
                        <td colSpan={days.length + 2 + (tbCol ? 1 : 0)} className="p-0">
                          <DailyPickPanel poolId={poolId} userId={entry.userId} date={openCell.date} isNbaAts={isNbaAts} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {weekPickDetail && (
        <PickEmWeeklyPickDetailDialog
          poolId={poolId}
          week={weekNumber}
          userId={weekPickDetail.userId}
          playerLabel={weekPickDetail.playerLabel}
          open={weekPickDetail !== null}
          onOpenChange={(open) => { if (!open) setWeekPickDetail(null); }}
          isNbaAts={isNbaAts}
        />
      )}
    </div>
  );
}

function DayResultsModal({
  open,
  onClose,
  poolId,
  date,
  currentUserId,
}: {
  open: boolean;
  onClose: () => void;
  poolId: number;
  date: string;
  currentUserId: number;
}) {
  const params = useMemo(() => ({ date }), [date]);
  const { data, isLoading } = useGetPickEmDailyResults(poolId, params, {
    query: {
      queryKey: getGetPickEmDailyResultsQueryKey(poolId, params),
      enabled: open && !!date,
      staleTime: 5 * 60 * 1000,
    },
  });

  const games = data?.games ?? [];
  const players = data?.players ?? [];

  // Build teamId → abbreviation map for compact cell labels
  const teamAbbrMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of games) {
      m.set(g.awayTeam.id, g.awayTeam.abbreviation);
      m.set(g.homeTeam.id, g.homeTeam.abbreviation);
    }
    return m;
  }, [games]);

  const minWidth = Math.max(400, 220 + games.length * 76);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-[min(95vw,960px)] p-0 gap-0 flex flex-col overflow-hidden max-h-[90vh]">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border/40 shrink-0">
          <DialogTitle className="font-bebas text-2xl tracking-wide flex items-center gap-2">
            <Trophy className="w-5 h-5 text-yellow-400" />
            {data?.label ?? date} · Results
          </DialogTitle>
          {data && (
            <DialogDescription>
              {players.length} player{players.length !== 1 ? "s" : ""} · {games.length} game{games.length !== 1 ? "s" : ""}
              {!data.hasResults && " · not yet graded"}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="overflow-auto flex-1 p-4">
          {isLoading ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full rounded-lg" />
              ))}
            </div>
          ) : !data?.hasResults || players.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
              <Trophy className="w-9 h-9 text-muted-foreground/20" />
              <p className="text-sm text-muted-foreground">
                {players.length === 0
                  ? "No picks recorded for this day."
                  : "Results haven't been graded yet."}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-border/40 overflow-hidden">
              <div className="overflow-x-auto">
                <table
                  className="w-full text-sm border-separate border-spacing-0"
                  style={{ minWidth: `${minWidth}px` }}
                >
                  <thead>
                    <tr className="bg-muted/[0.05]">
                      {/* Sticky player header */}
                      <th className="sticky left-0 z-10 bg-muted/[0.05] px-3 py-2 border-b border-border/30 border-r border-border/20 text-left font-bebas text-xs tracking-wider text-muted-foreground/40">
                        Player
                      </th>
                      {games.map((game) => (
                        <th
                          key={game.id}
                          className="px-1 py-2 text-center border-b border-border/30 font-mono text-[10px] font-medium text-muted-foreground/60 whitespace-nowrap"
                          style={{ width: 76 }}
                        >
                          <div>{game.awayTeam.abbreviation} @ {game.homeTeam.abbreviation}</div>
                          {game.awayScore != null && game.homeScore != null && (
                            <div className="text-[9px] text-muted-foreground/35 font-normal mt-0.5">
                              {game.awayScore}–{game.homeScore}
                            </div>
                          )}
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right border-b border-border/30 font-bebas text-xs text-muted-foreground/40 whitespace-nowrap">
                        Score
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {players.map((player, idx) => {
                      const isMe = player.userId === currentUserId;
                      const pickMap = new Map(player.picks.map((p) => [p.gameId, p]));
                      return (
                        <tr
                          key={player.userId}
                          className={cn(
                            idx < players.length - 1 && "[&>td]:border-b-2 [&>td]:border-white/20",
                            isMe
                              ? "bg-primary/5"
                              : idx % 2 === 0
                              ? "bg-transparent"
                              : "bg-muted/[0.03]",
                          )}
                        >
                          {/* Sticky player column */}
                          <td
                            className={cn(
                              "sticky left-0 z-10 px-3 py-2.5 border-r border-border/30 bg-card",
                              isMe && "ring-inset ring-1 ring-primary/20",
                            )}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {player.rank === 1 ? (
                                <Trophy className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
                              ) : (
                                <span
                                  className={cn(
                                    "font-bebas text-sm w-[14px] text-center shrink-0",
                                    player.rank === 2 ? "text-zinc-300"
                                    : player.rank === 3 ? "text-amber-600"
                                    : "text-muted-foreground/35",
                                  )}
                                >
                                  {player.rank}
                                </span>
                              )}
                              <span
                                className={cn(
                                  "font-medium text-sm truncate max-w-[120px]",
                                  isMe ? "text-primary" : "text-foreground",
                                )}
                              >
                                {player.displayName || player.username}
                              </span>
                              {isMe && (
                                <span className="text-[9px] font-bold uppercase tracking-widest text-primary/50 shrink-0">
                                  you
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Per-game pick cells */}
                          {games.map((game) => {
                            const pick = pickMap.get(game.id);
                            if (!pick || !pick.pickedTeamId) {
                              return (
                                <td key={game.id} className="px-1 py-2.5 text-center">
                                  <span className="text-muted-foreground/25 text-xs">—</span>
                                </td>
                              );
                            }
                            const isCorrect = pick.result === "correct";
                            const isWrong = pick.result === "incorrect";
                            const isPostponed = pick.result === "postponed";
                            const isPush = pick.result === "push";
                            const abbr = teamAbbrMap.get(pick.pickedTeamId) ?? pick.pickedTeamName.slice(0, 4);
                            return (
                              <td key={game.id} className="px-1 py-2.5 text-center">
                                <span
                                  className={cn(
                                    "inline-block px-1.5 py-0.5 rounded text-[11px] font-bold font-mono tracking-wide",
                                    isCorrect && "bg-green-500/10 text-green-400 border border-green-500/25",
                                    isWrong && "bg-red-500/10 text-red-400 border border-red-500/25",
                                    isPostponed && "bg-yellow-500/8 text-yellow-500/60 border border-yellow-500/20",
                                    isPush && "bg-muted/10 text-muted-foreground/50 border border-muted-foreground/20",
                                    !isCorrect && !isWrong && !isPostponed && !isPush && "bg-muted/10 text-muted-foreground/50 border border-border/20",
                                  )}
                                >
                                  {abbr}
                                </span>
                              </td>
                            );
                          })}

                          {/* Score */}
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <span className="font-bebas text-base text-foreground">{player.correct}</span>
                            <span className="font-bebas text-base text-muted-foreground/40">/{player.total}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Previous-week results modal ───────────────────────────────────────────────

function PrevWeekResultsModal({
  open,
  onClose,
  poolId,
  currentWeek,
  weekStart: defaultWeekStart,
  weekEnd: defaultWeekEnd,
  entries: defaultEntries,
  currentUserId,
  tiebreakerActualRuns: defaultTbRuns,
  tiebreakerActualStrikeouts: defaultTbSO,
  tiebreakerActualShotsOnGoal: defaultTbShots,
  tiebreakerActualPenaltyMinutes: defaultTbPIM,
  isNbaAts,
  isSuperLeague,
  tiebreakerColumnHeader: defaultTbHeader,
  tiebreakerMatchup: defaultTbMatchup,
  showTiebreakerColumn,
  tiebreakerSport = "nhl",
  tiebreakerActualPoints: defaultTbPoints,
  periodLabel,
  hidePrizeColumn = false,
  initialWeek,
  defaultPeriodStart,
  completedPeriods,
  singlePreviousPeriod = false,
}: {
  open: boolean;
  onClose: () => void;
  poolId: number;
  /** Total weeks played so far in this pool (pool.currentWeek). Used to bound the week selector. */
  currentWeek: number;
  weekStart: string;
  weekEnd: string;
  entries: PickEmLeaderboardEntry[];
  currentUserId: number | null;
  tiebreakerActualRuns?: number | null;
  tiebreakerActualStrikeouts?: number | null;
  tiebreakerActualShotsOnGoal?: number | null;
  tiebreakerActualPenaltyMinutes?: number | null;
  isNbaAts?: boolean;
  isSuperLeague?: boolean;
  tiebreakerColumnHeader?: string | null;
  tiebreakerMatchup?: TiebreakerMatchupGame | null;
  showTiebreakerColumn?: boolean;
  tiebreakerSport?: "nhl" | "nba";
  tiebreakerActualPoints?: number | null;
  /** Champions League matchday label (e.g. League Phase). */
  periodLabel?: string | null;
  /** Hide per-period prize column — season pot pays out after the Final. */
  hidePrizeColumn?: boolean;
  /** When set, modal opens on this completed week instead of the latest. */
  initialWeek?: number;
  /** Super League / MLS: Fri–Mon or Mon–Sun period key (YYYY-MM-DD week start). */
  defaultPeriodStart?: string;
  completedPeriods?: PickEmPeriodListItem[];
  /** Super League banner: only the just-finished weekend, not full period history. */
  singlePreviousPeriod?: boolean;
}) {
  // maxWeek is the most-recently completed week (currentWeek - 1); the default view.
  const maxWeek = Math.max(1, currentWeek - 1);
  const [selectedWeek, setSelectedWeek] = useState(maxWeek);

  // Reset whenever the modal is opened (honor commissioner / deep-link week when provided).
  useEffect(() => {
    if (!open) return;
    const week =
      initialWeek != null && initialWeek >= 1 && initialWeek <= maxWeek ? initialWeek : maxWeek;
    setSelectedWeek(week);
  }, [open, maxWeek, initialWeek]);

  const isDefaultWeek = selectedWeek === maxWeek;
  const defaultWeekParams = { week: selectedWeek };

  const completedCalendarPeriods = useMemo(() => {
    if (!isSuperLeague || !completedPeriods?.length) return [];
    const completed = [...completedPeriods]
      .filter((p) => p.status === "completed")
      .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    if (singlePreviousPeriod && defaultPeriodStart) {
      const match = completed.find((p) => p.weekStart === defaultPeriodStart);
      return match ? [match] : completed.slice(-1);
    }
    return completed;
  }, [isSuperLeague, completedPeriods, singlePreviousPeriod, defaultPeriodStart]);

  const initialPeriodStart = defaultPeriodStart ?? defaultWeekStart;
  const [selectedPeriodStart, setSelectedPeriodStart] = useState(initialPeriodStart);

  useEffect(() => {
    if (!open || !isSuperLeague) return;
    setSelectedPeriodStart(initialPeriodStart);
  }, [open, isSuperLeague, initialPeriodStart]);

  const canonicalPeriodStart = useMemo(() => {
    const exact = completedCalendarPeriods.find((p) => p.key === selectedPeriodStart);
    if (exact) return exact.weekStart;
    const containing = completedCalendarPeriods.find(
      (p) => selectedPeriodStart >= p.weekStart && selectedPeriodStart <= p.weekEnd,
    );
    return containing?.weekStart ?? selectedPeriodStart;
  }, [completedCalendarPeriods, selectedPeriodStart]);

  const periodIndex = completedCalendarPeriods.findIndex(
    (p) => p.weekStart === canonicalPeriodStart || p.key === selectedPeriodStart,
  );

  const { data: calendarPeriodData, isFetching: isCalendarPeriodFetching } = useQuery({
    queryKey: ["pickem-prev-week-period", poolId, canonicalPeriodStart],
    queryFn: async () => {
      const periodQuery = encodeURIComponent(canonicalPeriodStart);
      const periodMeta = completedCalendarPeriods.find((p) => p.weekStart === canonicalPeriodStart);
      const lb = await authedFetch<PickEmLeaderboard>(
        `/api/pools/${poolId}/pickem/leaderboard?periodStart=${periodQuery}`,
      );
      const weekStart = periodMeta?.weekStart ?? lb.weekStart ?? canonicalPeriodStart;
      const weekEnd = periodMeta?.weekEnd ?? lb.weekEnd ?? weekStart;
      if (lb.entries?.length) {
        return {
          hasResults: true,
          weekStart,
          weekEnd,
          entries: lb.entries,
        } satisfies PickEmPrevWeekResults;
      }
      return await authedFetch<PickEmPrevWeekResults>(
        `/api/pools/${poolId}/pickem/prev-week-results?periodStart=${periodQuery}`,
      );
    },
    enabled: open && isSuperLeague && canonicalPeriodStart.length > 0,
    staleTime: 30 * 60 * 1000,
  });

  // Parent may pass an empty entries array (e.g. Super League banner used dashboard fallback).
  const { data: defaultWeekData, isFetching: isDefaultWeekFetching } = useGetPickEmPrevWeekResults(
    poolId,
    defaultWeekParams,
    {
      query: {
        queryKey: getGetPickEmPrevWeekResultsQueryKey(poolId, defaultWeekParams),
        enabled: open && !isSuperLeague && isDefaultWeek && defaultEntries.length === 0,
        staleTime: 30 * 60 * 1000,
      },
    },
  );

  // Fetch data for weeks other than the most recent one.
  const { data: altWeekData, isFetching: isAltFetching } = useGetPickEmPrevWeekResults(
    poolId,
    { week: selectedWeek },
    {
      query: {
        queryKey: getGetPickEmPrevWeekResultsQueryKey(poolId, { week: selectedWeek }),
        enabled: open && !isSuperLeague && !isDefaultWeek,
        staleTime: 30 * 60 * 1000,
      },
    },
  );

  const defaultWeekSource = defaultEntries.length > 0 ? null : defaultWeekData;

  const activeCalendarPeriod = completedCalendarPeriods.find(
    (p) => p.weekStart === canonicalPeriodStart,
  );

  // Resolve display data — Super League uses calendar periods; others use week counter.
  const weekStart = isSuperLeague
    ? (activeCalendarPeriod?.weekStart ?? calendarPeriodData?.weekStart ?? defaultWeekStart)
    : isDefaultWeek
      ? (defaultWeekSource?.weekStart ?? defaultWeekStart)
      : (altWeekData?.weekStart ?? defaultWeekStart);
  const weekEnd = isSuperLeague
    ? (activeCalendarPeriod?.weekEnd ?? calendarPeriodData?.weekEnd ?? defaultWeekEnd)
    : isDefaultWeek
      ? (defaultWeekSource?.weekEnd ?? defaultWeekEnd)
      : (altWeekData?.weekEnd ?? defaultWeekEnd);
  const entries = isSuperLeague
    ? (calendarPeriodData?.entries ?? [])
    : isDefaultWeek
      ? (defaultEntries.length > 0 ? defaultEntries : (defaultWeekSource?.entries ?? []))
      : (altWeekData?.entries ?? []);
  const tiebreakerActualRuns = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerActualRuns?: number } | undefined)?.tiebreakerActualRuns ?? null)
    : isDefaultWeek
      ? (defaultWeekSource ? ((defaultWeekSource as any).tiebreakerActualRuns ?? null) : (defaultTbRuns ?? null))
      : ((altWeekData as any)?.tiebreakerActualRuns ?? null);
  const tiebreakerActualStrikeouts = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerActualStrikeouts?: number } | undefined)?.tiebreakerActualStrikeouts ?? null)
    : isDefaultWeek
      ? (defaultWeekSource ? ((defaultWeekSource as any).tiebreakerActualStrikeouts ?? null) : (defaultTbSO ?? null))
      : ((altWeekData as any)?.tiebreakerActualStrikeouts ?? null);
  const tiebreakerActualShotsOnGoal = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerActualShotsOnGoal?: number } | undefined)?.tiebreakerActualShotsOnGoal ?? null)
    : isDefaultWeek
      ? (defaultWeekSource ? ((defaultWeekSource as any).tiebreakerActualShotsOnGoal ?? null) : (defaultTbShots ?? null))
      : ((altWeekData as any)?.tiebreakerActualShotsOnGoal ?? null);
  const tiebreakerActualPenaltyMinutes = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerActualPenaltyMinutes?: number } | undefined)?.tiebreakerActualPenaltyMinutes ?? null)
    : isDefaultWeek
      ? (defaultWeekSource ? ((defaultWeekSource as any).tiebreakerActualPenaltyMinutes ?? null) : (defaultTbPIM ?? null))
      : ((altWeekData as any)?.tiebreakerActualPenaltyMinutes ?? null);
  const tiebreakerColumnHeader = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerColumnHeader?: string } | undefined)?.tiebreakerColumnHeader ?? null)
    : isDefaultWeek
      ? (defaultWeekSource
        ? ((defaultWeekSource as { tiebreakerColumnHeader?: string }).tiebreakerColumnHeader ?? defaultTbHeader ?? null)
        : (defaultTbHeader ?? null))
      : ((altWeekData as { tiebreakerColumnHeader?: string })?.tiebreakerColumnHeader ?? defaultTbHeader ?? null);
  const tiebreakerMatchup = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerMatchup?: TiebreakerMatchupGame } | undefined)?.tiebreakerMatchup ?? null)
    : isDefaultWeek
      ? (defaultWeekSource
        ? ((defaultWeekSource as { tiebreakerMatchup?: TiebreakerMatchupGame }).tiebreakerMatchup ?? defaultTbMatchup ?? null)
        : (defaultTbMatchup ?? null))
      : ((altWeekData as { tiebreakerMatchup?: TiebreakerMatchupGame })?.tiebreakerMatchup ?? defaultTbMatchup ?? null);
  const tiebreakerActualPoints = isSuperLeague
    ? ((calendarPeriodData as { tiebreakerActualPoints?: number } | undefined)?.tiebreakerActualPoints ?? null)
    : isDefaultWeek
      ? (defaultWeekSource
        ? ((defaultWeekSource as { tiebreakerActualPoints?: number }).tiebreakerActualPoints ?? defaultTbPoints ?? null)
        : (defaultTbPoints ?? null))
      : ((altWeekData as { tiebreakerActualPoints?: number })?.tiebreakerActualPoints ?? defaultTbPoints ?? null);
  const tbCol = showTiebreakerColumn && tiebreakerColumnHeader;
  const tbActual = tiebreakerSport === "nba" ? tiebreakerActualPoints : tiebreakerActualShotsOnGoal;
  const tbGuess = (entry: PickEmLeaderboardEntry) =>
    tiebreakerSport === "nba" ? entry.tiebreakerPointsGuess : entry.tiebreakerShotsOnGoalGuess;
  const isLoadingAlt = !isSuperLeague && !isDefaultWeek && isAltFetching && !altWeekData;
  const isLoadingDefault = isSuperLeague
    ? isCalendarPeriodFetching && !calendarPeriodData
    : isDefaultWeek && defaultEntries.length === 0 && isDefaultWeekFetching && !defaultWeekData;

  const days = generateWeeklyLeaderboardDays(weekStart, weekEnd, { isNbaAts, isSuperLeague });
  const [openCell, setOpenCell] = useState<{ userId: number; date: string } | null>(null);

  function toggleCell(userId: number, date: string) {
    setOpenCell((prev) =>
      prev?.userId === userId && prev.date === date ? null : { userId, date },
    );
  }

  const fmtDate = (d: string) =>
    new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  const minWidth = Math.max(
    420,
    150 + days.length * 44 + 80 + 72 + (hidePrizeColumn ? 0 : 72) + (tbCol ? 92 : 0),
  );

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-[min(95vw,960px)] p-0 gap-0 flex flex-col overflow-hidden max-h-[90vh]">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-border/40 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="font-bebas text-2xl tracking-wide flex items-center gap-2">
              <Trophy className="w-5 h-5 text-yellow-400" />
              {hidePrizeColumn
                ? `${periodLabel ? `${periodLabel} · ` : ""}${fmtDate(weekStart)} – ${fmtDate(weekEnd)} · Matchday Results`
                : `Week of ${fmtDate(weekStart)} – ${fmtDate(weekEnd)} · Final Results`}
            </DialogTitle>
            {isSuperLeague && completedCalendarPeriods.length > 1 ? (
              <div className="flex items-center gap-1 shrink-0 max-w-[14rem]">
                <button
                  type="button"
                  disabled={periodIndex <= 0}
                  onClick={() => {
                    const prev = completedCalendarPeriods[periodIndex - 1];
                    if (prev) setSelectedPeriodStart(prev.key);
                  }}
                  className={cn(
                    "w-7 h-7 flex items-center justify-center rounded-md transition-colors shrink-0",
                    periodIndex <= 0
                      ? "text-muted-foreground/25 cursor-not-allowed"
                      : "hover:bg-muted/20 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-medium text-muted-foreground text-center leading-tight truncate">
                  {completedCalendarPeriods[periodIndex]?.label ?? "Weekend"}
                </span>
                <button
                  type="button"
                  disabled={periodIndex < 0 || periodIndex >= completedCalendarPeriods.length - 1}
                  onClick={() => {
                    const next = completedCalendarPeriods[periodIndex + 1];
                    if (next) setSelectedPeriodStart(next.key);
                  }}
                  className={cn(
                    "w-7 h-7 flex items-center justify-center rounded-md transition-colors shrink-0",
                    periodIndex < 0 || periodIndex >= completedCalendarPeriods.length - 1
                      ? "text-muted-foreground/25 cursor-not-allowed"
                      : "hover:bg-muted/20 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            ) : maxWeek > 1 && !isSuperLeague ? (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={selectedWeek <= 1}
                  onClick={() => setSelectedWeek((w) => Math.max(1, w - 1))}
                  className={cn(
                    "w-7 h-7 flex items-center justify-center rounded-md transition-colors",
                    selectedWeek <= 1
                      ? "text-muted-foreground/25 cursor-not-allowed"
                      : "hover:bg-muted/20 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-medium text-muted-foreground min-w-[4.5rem] text-center tabular-nums">
                  Week {selectedWeek}
                </span>
                <button
                  type="button"
                  disabled={selectedWeek >= maxWeek}
                  onClick={() => setSelectedWeek((w) => Math.min(maxWeek, w + 1))}
                  className={cn(
                    "w-7 h-7 flex items-center justify-center rounded-md transition-colors",
                    selectedWeek >= maxWeek
                      ? "text-muted-foreground/25 cursor-not-allowed"
                      : "hover:bg-muted/20 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            ) : null}
          </div>
          <DialogDescription>
            {isLoadingAlt || isLoadingDefault
              ? "Loading…"
              : hidePrizeColumn
                ? `${entries.length} player${entries.length !== 1 ? "s" : ""} · Matchday standings (season prize pays out after the Final)`
                : `${entries.length} player${entries.length !== 1 ? "s" : ""} · Final standings`}
          </DialogDescription>
        </DialogHeader>

        <div className="overflow-auto flex-1 p-4">
          {isLoadingAlt || isLoadingDefault ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
              <RefreshCw className="w-6 h-6 text-muted-foreground/30 animate-spin" />
              <p className="text-sm text-muted-foreground">Loading results…</p>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
              <Trophy className="w-9 h-9 text-muted-foreground/20" />
              <p className="text-sm text-muted-foreground">No picks recorded for this week.</p>
            </div>
          ) : (
            <div className="space-y-4">
            <div className="rounded-xl border border-border/40 overflow-hidden">
              <div className="overflow-x-auto">
                <table
                  className="w-full text-sm border-separate border-spacing-0"
                  style={{ minWidth: `${minWidth}px` }}
                >
                  <thead>
                    <tr className="bg-muted/[0.05]">
                      <th className="sticky left-0 z-20 bg-card px-3 py-2 border-b border-border/30 border-r border-border/20 text-left font-bebas text-xs tracking-wider text-muted-foreground/40 min-w-[150px]">
                        Player
                      </th>
                      {days.map((date) => (
                        <th key={date} className="px-1 py-2 text-center border-b border-border/30 font-bold text-[9px] uppercase tracking-wider text-muted-foreground/40 whitespace-nowrap" style={{ width: 44 }}>
                          {dayAbbrev(date)}
                          <div className="text-[8px] font-normal normal-case text-muted-foreground/30">{fmtDate(date)}</div>
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right border-b border-border/30 font-bold text-[9px] uppercase tracking-wider text-muted-foreground/40 whitespace-nowrap" style={{ width: 72 }}>
                        Total
                      </th>
                      {!hidePrizeColumn && (
                        <th className="px-3 py-2 text-right border-b border-border/30 font-bold text-[9px] uppercase tracking-wider text-muted-foreground/40 whitespace-nowrap" style={{ width: 72 }}>
                          Prize
                        </th>
                      )}
                      {tbCol && tiebreakerColumnHeader && (
                        <th
                          className="px-2 py-2 border-b border-border/30 whitespace-nowrap align-bottom"
                          style={{ width: 108 }}
                        >
                          <TiebreakerStandingsColumnHeader
                            sport={tiebreakerSport}
                            matchup={tiebreakerMatchup}
                            headerFallback={tiebreakerColumnHeader}
                            actual={tbActual}
                          />
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {[...entries].sort((a, b) => a.rank - b.rank).map((entry, idx) => {
                      const isMe = entry.userId === currentUserId;
                      const isWinner = entry.rank === 1;
                      const breakdownMap = new Map((entry.dailyBreakdown ?? []).map((db: PickEmDailyBreakdown) => [db.date, db]));
                      const pct = entry.picked > 0 ? Math.round((entry.correct / entry.picked) * 100) : null;
                      const isPanelOpen = openCell?.userId === entry.userId;
                      const rowBg = isWinner
                        ? "bg-yellow-500/5"
                        : isMe
                        ? "bg-primary/5"
                        : idx % 2 === 0
                        ? "bg-transparent"
                        : "bg-muted/[0.03]";

                      return (
                        <Fragment key={entry.userId}>
                          <tr className={cn("border-b border-border/10", isPanelOpen && "border-b-0")}>
                            <td className={cn(
                              "sticky left-0 z-20 px-3 py-2.5 border-r border-border/20 min-w-[150px]",
                              isWinner ? "bg-[hsl(48,40%,5%)]" : isMe ? "bg-[hsl(215,50%,7%)]" : "bg-card",
                            )}>
                              <div className="flex items-center gap-2">
                                <span className={cn(
                                  "font-bebas text-base w-5 shrink-0 text-center",
                                  isWinner ? "text-yellow-400" : entry.rank === 2 ? "text-zinc-300" : entry.rank === 3 ? "text-amber-600" : "text-muted-foreground/40",
                                )}>
                                  {isWinner ? "🏆" : entry.rank}
                                </span>
                                <span className={cn("font-medium text-sm truncate", isWinner ? "text-yellow-200" : isMe ? "text-primary" : "text-foreground")}>
                                  {entry.displayName || entry.username}
                                  {isMe && <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>}
                                </span>
                              </div>
                            </td>

                            {days.map((date) => {
                              const day = breakdownMap.get(date);
                              const isCellOpen = isPanelOpen && openCell?.date === date;

                              if (!day) {
                                return (
                                  <td key={date} className={cn("px-0.5 py-1.5 text-center", rowBg)}>
                                    <div className="w-9 h-9 flex items-center justify-center rounded-md border border-border/15 bg-transparent mx-auto">
                                      <span className="text-xs text-muted-foreground/20">—</span>
                                    </div>
                                  </td>
                                );
                              }

                              const allCorrect = day.correct === day.picked && day.picked > 0;
                              const noneCorrect = day.correct === 0 && day.picked > 0;

                              return (
                                <td key={date} className={cn("px-0.5 py-1.5 text-center", rowBg)}>
                                  <button
                                    type="button"
                                    title={`View ${dayAbbrev(date)} picks`}
                                    onClick={() => toggleCell(entry.userId, date)}
                                    className={cn(
                                      "w-9 h-9 flex flex-col items-center justify-center rounded-md border mx-auto transition-all cursor-pointer",
                                      isCellOpen
                                        ? "ring-2 ring-primary/50 border-primary/50 bg-primary/10"
                                        : allCorrect
                                        ? "bg-green-500/10 border-green-500/30 hover:bg-green-500/20"
                                        : noneCorrect
                                        ? "bg-red-500/8 border-red-500/20 hover:bg-red-500/15"
                                        : "bg-muted/20 border-border/30 hover:bg-muted/30",
                                    )}
                                  >
                                    <span className={cn(
                                      "font-bebas text-sm leading-none",
                                      isCellOpen ? "text-primary" : allCorrect ? "text-green-400" : noneCorrect ? "text-red-400/70" : "text-foreground",
                                    )}>
                                      {day.correct}
                                    </span>
                                    <span className="text-[8px] text-muted-foreground/50 leading-none">/{day.picked}</span>
                                  </button>
                                </td>
                              );
                            })}

                            <td className={cn("px-3 py-2.5 text-right pr-1", rowBg)}>
                              <span className={cn("font-bebas text-xl", isWinner ? "text-yellow-300" : "text-foreground")}>{entry.correct}</span>
                              <span className="font-bebas text-sm text-muted-foreground/40">/{entry.picked}</span>
                              {pct !== null && <div className="text-[10px] text-muted-foreground/50 leading-none">{pct}%</div>}
                            </td>
                            {!hidePrizeColumn && (
                              <td className={cn("px-3 py-2.5 text-right", rowBg)}>
                                {(entry as any).prizeWon != null ? (
                                  <span className="font-bebas text-lg text-yellow-300">${(entry as any).prizeWon}</span>
                                ) : (
                                  <span className="text-muted-foreground/25 text-xs">—</span>
                                )}
                              </td>
                            )}
                            {tbCol && (
                              <td className={cn("px-2 py-2.5", rowBg)}>
                                <TiebreakerStandingsColumnGuess guess={tbGuess(entry)} />
                              </td>
                            )}
                          </tr>

                          {isPanelOpen && openCell && (
                            <tr className="border-b border-border/10">
                              <td colSpan={days.length + 2 + (hidePrizeColumn ? 0 : 1) + (tbCol ? 1 : 0)} className="p-0">
                                <DailyPickPanel poolId={poolId} userId={entry.userId} date={openCell.date} isNbaAts={isNbaAts} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            {/* MLB tiebreaker actuals — mirrors live leaderboard */}
            {entries.some(e => e.tiebreakerRunsGuess != null) && (
              <PickEmTiebreakerCard
                sport="mlb"
                actualRuns={tiebreakerActualRuns}
                tiedPlayers={entries
                  .filter(e => e.tiebreakerRunsGuess != null)
                  .map(e => ({
                    userId: e.userId,
                    username: e.username,
                    displayName: e.displayName ?? null,
                    tiebreakerRunsGuess: e.tiebreakerRunsGuess ?? null,
                    tiebreakerRunsDiff: e.tiebreakerRunsDiff ?? null,
                  }))}
              />
            )}
            {/* NHL tiebreaker actuals — mirrors live leaderboard */}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PickEmSandboxPanel({ poolId }: { poolId: number }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: pool } = useGetPool(poolId, {
    query: { queryKey: getGetPoolQueryKey(poolId) },
  });

  const [sandboxWeek, setSandboxWeek] = useState<number>(1);
  const [localSandboxMode, setLocalSandboxMode] = useState(false);
  const [togglingMode, setTogglingMode] = useState(false);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState<{ week: number; graded: number } | null>(null);

  const initRef = useRef<number | null>(null);

  useEffect(() => {
    if (pool && initRef.current !== pool.id) {
      initRef.current = pool.id;
      setSandboxWeek((pool as any).sandboxWeek ?? pool.currentWeek);
      setLocalSandboxMode((pool as any).sandboxMode ?? false);
    }
  }, [pool]);

  const panelSport = (pool?.sport ?? "nhl") as "mlb" | "nhl" | "nba";
  const sandboxMaxWeek = panelSport === "mlb" ? 27 : panelSport === "nba" ? 12 : 26;
  const sandboxScheduleLabel =
    panelSport === "mlb"
      ? "2025 MLB regular-season schedule"
      : panelSport === "nba"
        ? "2025-26 NBA regular-season schedule"
        : "2025-26 NHL regular-season schedule";

  const handleToggleSandbox = async (enabled: boolean) => {
    setTogglingMode(true);
    try {
      const token = localStorage.getItem("auth_token");
      const res = await fetch(`/api/admin/pools/${poolId}/sandbox-mode`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ sandboxMode: enabled }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      setLocalSandboxMode(enabled);
      toast({
        title: enabled ? "Sandbox enabled" : "Sandbox disabled",
        description: enabled ? `Picks now use the ${sandboxScheduleLabel}.` : "Picks now use the live schedule.",
      });
      queryClient.invalidateQueries({ queryKey: getGetPoolQueryKey(poolId) });
      queryClient.invalidateQueries({ queryKey: getGetPickEmGamesQueryKey(poolId, undefined) });
    } catch (err) {
      toast({ variant: "destructive", title: "Failed to toggle sandbox", description: (err as Error).message });
    } finally {
      setTogglingMode(false);
    }
  };

  const handleLoadSandboxWeek = async () => {
    setLoadingWeek(true);
    try {
      const token = localStorage.getItem("auth_token");
      const res = await fetch(`/api/pools/${poolId}/schedule/sandbox-week`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ week: sandboxWeek }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      toast({ title: `Week ${sandboxWeek} loaded`, description: "Game slate updated for sandbox week." });
      queryClient.invalidateQueries({ queryKey: getGetPoolQueryKey(poolId) });
      queryClient.invalidateQueries({ queryKey: getGetPickEmGamesQueryKey(poolId, undefined) });
    } catch (err) {
      toast({ variant: "destructive", title: "Failed to load week", description: (err as Error).message });
    } finally {
      setLoadingWeek(false);
    }
  };

  const handleSimulateGrading = async () => {
    setSimulating(true);
    setSimResult(null);
    try {
      const token = localStorage.getItem("auth_token");
      const res = await fetch(`/api/pools/${poolId}/pickem/simulate-grading`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ week: sandboxWeek }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      const data = await res.json();
      setSimResult({ week: data.week, graded: data.graded });
      toast({ title: "Grading complete", description: `${data.graded} picks graded for week ${data.week}.` });
      queryClient.invalidateQueries({ queryKey: getGetPickEmLeaderboardQueryKey(poolId, undefined) });
      queryClient.invalidateQueries({ queryKey: getGetPickEmGamesQueryKey(poolId, undefined) });
    } catch (err) {
      toast({ variant: "destructive", title: "Simulation failed", description: (err as Error).message });
    } finally {
      setSimulating(false);
    }
  };

  return (
    <Card className="border-yellow-500/30 bg-[linear-gradient(145deg,rgba(234,179,8,0.06)_0%,rgba(10,14,26,1)_100%)]">
      <CardHeader>
        <CardTitle className="font-bebas text-2xl tracking-wide text-yellow-400 flex items-center gap-2">
          <Zap className="w-5 h-5" /> Sandbox Mode
        </CardTitle>
        <CardDescription className="text-muted-foreground/80">
          Use the {sandboxScheduleLabel} for testing — picks stay unlocked in sandbox until you simulate grading.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-semibold text-sm text-foreground">Enable Sandbox</p>
            <p className="text-xs text-muted-foreground mt-0.5">Serve anchor-season games instead of the live schedule</p>
          </div>
          <Switch checked={localSandboxMode} disabled={togglingMode} onCheckedChange={handleToggleSandbox} />
        </div>
        {localSandboxMode && (
          <>
            <div className="flex items-end gap-3">
              <div className="grid gap-2 flex-1 max-w-[160px]">
                <Label className="font-bebas text-lg tracking-wide text-yellow-300/80">Week (1–{sandboxMaxWeek})</Label>
                <Input
                  type="number"
                  min={1}
                  max={sandboxMaxWeek}
                  value={sandboxWeek}
                  onChange={e => setSandboxWeek(Math.min(sandboxMaxWeek, Math.max(1, parseInt(e.target.value) || 1)))}
                  className="bg-background/50 border-yellow-500/20 w-full"
                />
              </div>
              <Button
                onClick={handleLoadSandboxWeek}
                disabled={loadingWeek}
                className="h-10 font-bebas text-lg tracking-wider bg-yellow-600 hover:bg-yellow-500 text-black shrink-0"
              >
                <Play className="w-4 h-4 mr-1.5" />
                {loadingWeek ? "Loading…" : "Load Week"}
              </Button>
            </div>
            <div className="flex items-center gap-3">
              <Button
                onClick={handleSimulateGrading}
                disabled={simulating}
                variant="outline"
                className="font-bebas text-lg tracking-wider border-yellow-500/30 text-yellow-400 hover:bg-yellow-500/10 hover:border-yellow-500/60"
              >
                <BarChart3 className="w-4 h-4 mr-1.5" />
                {simulating ? "Grading…" : "Simulate Grading"}
              </Button>
              {simResult && (
                <span className="text-xs text-yellow-400 font-semibold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {simResult.graded} picks graded for week {simResult.week}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground/60 leading-relaxed">
              "Load Week" updates the pool's current week so picks target that week's games.
              "Simulate Grading" scores all pending picks against the sandbox schedule's final results.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function PickEmView({ poolId, poolName, poolDescription, commissionerId, inviteCode, sport = "mlb", pickFrequency, isRecurring = true, entryFee }: PickEmViewProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const updatePool = useUpdatePool();
  const [confirmRecurringOpen, setConfirmRecurringOpen] = useState(false);
  const [settingsName, setSettingsName] = useState(poolName);
  const [settingsDesc, setSettingsDesc] = useState(poolDescription ?? "");
  const isWc = sport === "worldcup";
  const is3way = sport === "worldcup" || sport === "intl" || sport === "mls" || sport === "superleague" || sport === "championsleague";
  const isWeekly = pickFrequency === "weekly" && !is3way;
  const isCommissioner = commissionerId === user?.id || user?.role === "admin";
  const isMlb = sport === "mlb" && !is3way;
  const isNhl = sport === "nhl" && !is3way;
  const isNhlWeekly = isNhl && isWeekly;
  const isNflPickEm = sport === "nfl";
  const nflStatsSeason = isNflPickEm ? new Date().getFullYear() : undefined;
  const isNbaPickEm = sport === "nba";
  const nbaStatsSeason = isNbaPickEm ? nbaSeasonYearFromDate() : undefined;
  const isNhlPickEm = isNhl;
  const nhlStatsSeason = isNhlPickEm ? nhlSeasonYearFromDate() : undefined;
  const showSoccerHomeAwayLabels = sport === "mls" || sport === "superleague" || sport === "championsleague";
  // The existing combined weekly slate UI is also used for a UEFA competition
  // period: dates come from ESPN phase/matchday metadata, not a calendar week.
  const isMlsWeekly = (sport === "mls" || sport === "superleague" || sport === "championsleague") && pickFrequency === "weekly";
  const isRecurringWeeklyPickEm =
    pickFrequency === "weekly" && isRecurring && (isWeekly || isMlsWeekly) && !isWc;
  const isNhlWeeklyRecurring = isNhlWeekly && isRecurring;
  /** NHL weekly pick-em uses period-scoped leaderboard for every completed week (not only recurring). */
  const isWeeklyPeriodHistory = isMlsWeekly || isNhlWeekly;
  const weeklyPeriodLabel =
    sport === "championsleague"
      ? "Matchday"
      : sport === "nhl"
        ? "Week"
        : sport === "superleague"
          ? "Weekend"
          : "Week";
  const [selectedPeriodStart, setSelectedPeriodStart] = useState<string | null>(null);
  const [championsLbScope, setChampionsLbScope] = useState<"matchday" | "tournament">("matchday");
  const [soccerLbScope, setSoccerLbScope] = useState<"season" | "period">("season");

  useEffect(() => {
    setSelectedPeriodStart(null);
    setChampionsLbScope("matchday");
    setSoccerLbScope("season");
  }, [poolId]);

  const { data: pickEmPeriods, isLoading: pickEmPeriodsLoading } = useQuery({
    queryKey: ["pickem-periods", poolId],
    queryFn: () => authedFetch<PickEmPeriodListResponse>(`/api/pools/${poolId}/pickem/periods`),
    enabled: isWeeklyPeriodHistory,
    staleTime: 5 * 60 * 1000,
  });

  const activePeriodStart =
    selectedPeriodStart
    ?? pickEmPeriods?.defaultKey
    ?? pickEmPeriods?.periods.find((p) => p.status === "current")?.key
    ?? undefined;

  const { data: poolDetail } = useGetPool(poolId, {
    query: { queryKey: getGetPoolQueryKey(poolId), staleTime: 5 * 60 * 1000 },
  });
  const isSandbox = poolDetail?.sandboxMode === true;
  const isLiveNhlWeekly = isNhlWeekly && !isSandbox;
  const isNbaAts = (poolDetail?.poolType as string) === "nba_ats";
  const isLiveNbaAts = isNbaAts && !isSandbox;
  const { data: nbaAtsPeriodResults = [] } = useNbaAtsPeriodResults(poolId, isNbaAts && isRecurring);
  const weeklyStartsAt = (isMlb || sport === "mls") && isWeekly ? poolDetail?.initialPeriodStart : null;

  const todayEt = getTodayEt();
  const [selectedDate, setSelectedDate] = useState<string>(() => todayEt);
  const isToday = selectedDate === todayEt;
  const dateParams = isToday ? undefined : { date: selectedDate };

  const yesterdayDate = useMemo(() => offsetDate(todayEt, -1), [todayEt]);
  const [resultsModalDate, setResultsModalDate] = useState<string | null>(null);
  const [weekResultsOpen, setWeekResultsOpen] = useState(false);
  const [weekResultsInitialWeek, setWeekResultsInitialWeek] = useState<number | undefined>(
    undefined,
  );
  /** When set, prev-week modal opens on that calendar period (weekly winners chart). */
  const [weekResultsPeriodKey, setWeekResultsPeriodKey] = useState<string | null>(null);
  const [prevWeekPickDetail, setPrevWeekPickDetail] = useState<{
    userId: number;
    playerLabel: string;
    week: number;
  } | null>(null);
  const [partialSubmitOpen, setPartialSubmitOpen] = useState(false);
  const [partialSubmitMissingCount, setPartialSubmitMissingCount] = useState(0);

  // Auto-open the Final Results modal when the page is loaded with ?results=true
  // (e.g. by clicking the "Last winner" line on the dashboard PoolCard).
  // Clean the param from the URL immediately so a refresh doesn't re-open it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("results") === "true") {
      setWeekResultsOpen(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const yesterdayParams = { date: yesterdayDate };
  const { data: yesterdayWinner } = useGetPickEmYesterdayWinner(
    poolId,
    yesterdayParams,
    { query: { queryKey: getGetPickEmYesterdayWinnerQueryKey(poolId, yesterdayParams), enabled: isToday && !isWc, staleTime: 5 * 60 * 1000 } },
  );

  const { data: prevWeekResults } = useGetPickEmPrevWeekResults(poolId, undefined, {
    query: {
      queryKey: getGetPickEmPrevWeekResultsQueryKey(poolId),
      enabled: isWeekly || isMlsWeekly,
      staleTime: 10 * 60 * 1000,
    },
  });
  const { data: pickEmDashboardStats } = useGetPickEmDashboardStats({
    query: {
      enabled: isMlsWeekly,
      staleTime: 5 * 60 * 1000,
      select: (stats) => stats.find((stat) => stat.poolId === poolId),
    },
  });
  const prevWeekWinnerGroups = buildPrevWeekWinnerGroups(prevWeekResults);
  const dashboardPrevWeekGroups = dashboardLastWinnersToGroups(pickEmDashboardStats?.lastWinners);
  const effectivePrevWeekWinnerGroups =
    prevWeekWinnerGroups.length > 0 ? prevWeekWinnerGroups : dashboardPrevWeekGroups;
  const prevPeriodLabel = (prevWeekResults as { periodLabel?: string } | undefined)?.periodLabel;
  const prevWeekBannerDates = useMemo(() => {
    if (pickEmPeriods?.previousPeriod?.weekStart && pickEmPeriods.previousPeriod.weekEnd) {
      return {
        weekStart: pickEmPeriods.previousPeriod.weekStart,
        weekEnd: pickEmPeriods.previousPeriod.weekEnd,
      };
    }
    if (prevWeekResults?.weekStart && prevWeekResults.weekEnd) {
      return { weekStart: prevWeekResults.weekStart, weekEnd: prevWeekResults.weekEnd };
    }
    if (!pickEmPeriods?.periods.length) return null;
    const currentKey =
      pickEmPeriods.defaultKey
      ?? pickEmPeriods.periods.find((p) => p.status === "current")?.key;
    const prior = currentKey
      ? pickEmPeriods.periods
        .filter((p) => p.weekStart < currentKey)
        .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
        .at(-1)
      : pickEmPeriods.periods.filter((p) => p.status === "completed").at(-1);
    if (prior?.weekStart && prior.weekEnd) {
      return { weekStart: prior.weekStart, weekEnd: prior.weekEnd };
    }
    return null;
  }, [pickEmPeriods, prevWeekResults]);
  const weekResultsPeriodMeta = useMemo(() => {
    if (!weekResultsPeriodKey || !pickEmPeriods?.periods?.length) return null;
    return pickEmPeriods.periods.find((p) => p.key === weekResultsPeriodKey) ?? null;
  }, [weekResultsPeriodKey, pickEmPeriods]);
  const weekResultsModalDates = weekResultsPeriodMeta
    ? {
        weekStart: weekResultsPeriodMeta.weekStart,
        weekEnd: weekResultsPeriodMeta.weekEnd,
      }
    : prevWeekBannerDates;
  const openWeekResultsForPeriod = useCallback((periodKey: string) => {
    setWeekResultsPeriodKey(periodKey);
    setWeekResultsOpen(true);
  }, []);
  const showPrevWeekWinnerBanner =
    effectivePrevWeekWinnerGroups.length > 0 && prevWeekBannerDates != null;
  const enableWeeklyWinnerPickDetail = isWeekly && !isMlsWeekly;
  const prevWeekNumberForPicks =
    (prevWeekResults as { weekNumber?: number } | undefined)?.weekNumber
    ?? Math.max(1, (poolDetail?.currentWeek ?? 1) - 1);
  const openPrevWeekWinnerPicks = useCallback(
    (opts: { userId: number; playerLabel: string }) => {
      setPrevWeekPickDetail({ ...opts, week: prevWeekNumberForPicks });
    },
    [prevWeekNumberForPicks],
  );

  const [localPicks, setLocalPicks] = useState<Map<string, string>>(new Map());
  const [nbaAtsWaitingOpen, setNbaAtsWaitingOpen] = useState(false);

  // Tiebreaker dialog state — MLB
  const [showTiebreaker, setShowTiebreaker] = useState(false);
  const [tbRuns, setTbRuns] = useState("");
  // Tiebreaker dialog state — NHL
  const [showNhlTiebreaker, setShowNhlTiebreaker] = useState(false);
  const [tbShots, setTbShots] = useState("");
  const [showNbaAtsTiebreaker, setShowNbaAtsTiebreaker] = useState(false);
  const [tbPoints, setTbPoints] = useState("");
  const pendingAtsPicksRef = React.useRef<Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string; gameDate?: string }>>([]);
  const pendingPicksRef = React.useRef<Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>>([]);
  const pendingSatPicksRef = React.useRef<Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>>([]);
  const nhlWeekendPollGamesRef = useRef<PickEmGame[]>([]);
  const mlsWeeklyPollGamesRef = useRef<PickEmGame[]>([]);
  const pendingDateRef = React.useRef<string | null>(null);
  const nhlTiebreakerDismissedUntilSubmitRef = useRef(false);
  const [savingNhlTiebreaker, setSavingNhlTiebreaker] = useState(false);
  const [lineupGame, setLineupGame] = useState<{
    gameId: string;
    leagueSlug: string;
    awayAbbr: string;
    homeAbbr: string;
  } | null>(null);

  const {
    data: slate,
    isLoading: gamesLoading,
    isFetching: gamesFetching,
  } = useGetPickEmGames(poolId, dateParams, {
    query: {
      queryKey: getGetPickEmGamesQueryKey(poolId, dateParams),
      refetchInterval: (query) =>
        (isNbaAts || isToday) ? pickRefetchInterval(query.state.data) : false,
    },
  });
  const poolStartsAt = weeklyStartsAt
    ?? (isNbaAts
      ? ((slate as { startsAt?: string } | undefined)?.startsAt ?? poolDetail?.initialPeriodStart ?? null)
      : null);

  const poolEndedSoccerWeekly =
    (sport === "mls" || sport === "superleague")
    && pickFrequency === "weekly"
    && poolDetail?.isActive === false;
  const periodLbKey =
    poolEndedSoccerWeekly && soccerLbScope === "season" ? undefined : activePeriodStart;
  const periodLeaderboardParams = periodLbKey ? { periodStart: periodLbKey } : undefined;
  const showWeeklyPickEmHistory =
    (sport === "mls" || sport === "superleague") && pickFrequency === "weekly";
  const showWeeklyPickEmPrizes =
    (poolDetail?.entryFee ?? 0) > 0 && (isRecurring || poolEndedSoccerWeekly);
  const {
    data: leaderboardDefault,
    isLoading: lbLoadingDefault,
    dataUpdatedAt: lbUpdatedDefault,
    isFetching: lbFetchingDefault,
  } = useGetPickEmLeaderboard(poolId, undefined, {
    query: {
      queryKey: getGetPickEmLeaderboardQueryKey(poolId),
      enabled: !isWeeklyPeriodHistory,
      refetchInterval: () =>
        pickRefetchInterval(
          isNhlWeekly
            ? ({ games: nhlWeekendPollGamesRef.current } as PickEmSlate)
            : isMlsWeekly
              ? ({ games: mlsWeeklyPollGamesRef.current } as PickEmSlate)
              : slate,
        ),
    },
  });
  const {
    data: leaderboardPeriod,
    isLoading: lbLoadingPeriod,
    dataUpdatedAt: lbUpdatedPeriod,
    isFetching: lbFetchingPeriod,
  } = useQuery({
    queryKey: getGetPickEmLeaderboardQueryKey(poolId, periodLeaderboardParams),
    queryFn: () => authedFetch<PickEmLeaderboard>(
      `/api/pools/${poolId}/pickem/leaderboard${activePeriodStart ? `?periodStart=${encodeURIComponent(activePeriodStart)}` : ""}`,
    ),
    enabled: isWeeklyPeriodHistory && pickEmPeriods !== undefined,
    refetchInterval: () =>
      pickRefetchInterval(
        isNhlWeekly
          ? ({ games: nhlWeekendPollGamesRef.current } as PickEmSlate)
          : isMlsWeekly
            ? ({ games: mlsWeeklyPollGamesRef.current } as PickEmSlate)
            : slate,
      ),
  });
  const leaderboard = isWeeklyPeriodHistory ? leaderboardPeriod : leaderboardDefault;
  const lbLoading = isWeeklyPeriodHistory ? lbLoadingPeriod : lbLoadingDefault;
  const lbDataUpdatedAt = isWeeklyPeriodHistory ? lbUpdatedPeriod : lbUpdatedDefault;
  const lbFetching = isWeeklyPeriodHistory ? lbFetchingPeriod : lbFetchingDefault;

  type PickEmLeaderboardWithTournament = PickEmLeaderboard & {
    tournamentEntries?: PickEmLeaderboardEntry[];
  };
  const championsTournamentEntries =
    sport === "championsleague"
      ? (leaderboard as PickEmLeaderboardWithTournament | undefined)?.tournamentEntries
      : undefined;
  const leaderboardEntriesForDisplay =
    sport === "championsleague" && championsLbScope === "tournament"
      ? (championsTournamentEntries ?? [])
      : (leaderboard?.entries ?? []);

  const submitPicks = useSubmitPickEmPicks();

  // MLS weekly combined view — fetch the full Mon–Sun slate in one request.
  const { data: mlsWeekDataPeriod, isLoading: mlsWeekLoadingPeriod } = useQuery({
    queryKey: [...getGetPickEmWeekGamesQueryKey(poolId), { periodStart: activePeriodStart }],
    queryFn: () => authedFetch<MlsWeekGames>(
      `/api/pools/${poolId}/pickem/week-games${activePeriodStart ? `?periodStart=${encodeURIComponent(activePeriodStart)}` : ""}`,
    ),
    enabled: isMlsWeekly && pickEmPeriods !== undefined,
    refetchInterval: (query) => {
      const days = (query.state.data as MlsWeekGames | undefined)?.days ?? [];
      const games = days.flatMap((d) => d.games);
      return pickRefetchInterval({ games } as PickEmSlate);
    },
    staleTime: 30_000,
  });
  const mlsWeekData = isMlsWeekly ? mlsWeekDataPeriod : undefined;
  const mlsWeekLoading = isMlsWeekly ? mlsWeekLoadingPeriod : false;

  const activeNhlWeekNumber = useMemo(() => {
    if (!isNhlWeeklyRecurring || !pickEmPeriods?.periods.length) {
      return poolDetail?.currentWeek ?? 1;
    }
    const match = pickEmPeriods.periods.find((p) => p.key === activePeriodStart);
    return match?.weekNumber ?? poolDetail?.currentWeek ?? 1;
  }, [isNhlWeeklyRecurring, pickEmPeriods, activePeriodStart, poolDetail?.currentWeek]);

  const viewingPastPeriod = isMlsWeekly
    ? Boolean(mlsWeekData?.viewingPastPeriod)
    : isNhlWeeklyRecurring
      ? activeNhlWeekNumber < (poolDetail?.currentWeek ?? 1)
      : false;

  const poolCurrentWeek = poolDetail?.currentWeek ?? 1;

  /** Completed pick-em week whose prizes the commissioner card should list. */
  const commissionerPayoutWeekNumber = useMemo(() => {
    if (!isRecurringWeeklyPickEm || sport === "championsleague") return null;
    if (poolCurrentWeek <= 1) return null;

    if (isNhlWeeklyRecurring && pickEmPeriods?.periods.length) {
      if (viewingPastPeriod) return activeNhlWeekNumber;
      return poolCurrentWeek - 1;
    }

    if (isMlsWeekly && pickEmPeriods?.periods.length && activePeriodStart) {
      if (!viewingPastPeriod) return poolCurrentWeek - 1;
      const currentKey =
        pickEmPeriods.defaultKey
        ?? pickEmPeriods.periods.find((p) => p.status === "current")?.key;
      const currentPeriod = pickEmPeriods.periods.find((p) => p.key === currentKey);
      const currentWeekStart = currentPeriod?.weekStart ?? currentKey;
      if (!currentWeekStart) return poolCurrentWeek - 1;
      const weeksBack = Math.round(daysBetweenYmd(activePeriodStart, currentWeekStart) / 7);
      const weekNum = poolCurrentWeek - weeksBack;
      return weekNum >= 1 && weekNum < poolCurrentWeek ? weekNum : null;
    }

    return poolCurrentWeek - 1;
  }, [
    isRecurringWeeklyPickEm,
    sport,
    poolCurrentWeek,
    isNhlWeeklyRecurring,
    pickEmPeriods,
    viewingPastPeriod,
    activeNhlWeekNumber,
    isMlsWeekly,
    activePeriodStart,
  ]);

  const commissionerPayoutWeekParams =
    commissionerPayoutWeekNumber != null ? { week: commissionerPayoutWeekNumber } : undefined;
  const defaultPrevWeekNumber = Math.max(1, poolCurrentWeek - 1);
  const commissionerUsesDefaultPrevWeek =
    commissionerPayoutWeekNumber != null
    && commissionerPayoutWeekNumber === defaultPrevWeekNumber
    && commissionerPayoutWeekNumber < poolCurrentWeek;

  const { data: commissionerPayoutWeekFetched } = useGetPickEmPrevWeekResults(
    poolId,
    commissionerPayoutWeekParams,
    {
      query: {
        queryKey: getGetPickEmPrevWeekResultsQueryKey(poolId, commissionerPayoutWeekParams),
        enabled:
          isCommissioner
          && isRecurringWeeklyPickEm
          && sport !== "championsleague"
          && commissionerPayoutWeekNumber != null
          && commissionerPayoutWeekNumber >= 1
          && commissionerPayoutWeekNumber < poolCurrentWeek
          && !commissionerUsesDefaultPrevWeek,
        staleTime: 10 * 60 * 1000,
      },
    },
  );

  const commissionerPayoutResults =
    sport === "championsleague"
      ? prevWeekResults ?? null
      : commissionerPayoutWeekNumber == null
        || commissionerPayoutWeekNumber < 1
        || commissionerPayoutWeekNumber >= poolCurrentWeek
        ? null
        : commissionerUsesDefaultPrevWeek
          ? prevWeekResults
          : commissionerPayoutWeekFetched;

  const commissionerPayoutWinnerGroups = commissionerPayoutResults?.hasResults
    ? groupPrevWeekWinners(commissionerPayoutResults.entries)
    : [];
  const commissionerPayoutPeriodLabel = (
    commissionerPayoutResults as { periodLabel?: string } | undefined
  )?.periodLabel;

  // For NHL weekly: fetch the full weekend schedule (both Sat + Sun) so we can
  // show all games on one combined page and derive day labels.
  // For sandbox weekly pools (non-NHL): still fetch so we can land on the first
  // day with games instead of real-world today.
  const { data: scheduleDataDefault } = useGetPoolSchedule(poolId, {
    query: {
      queryKey: getGetPoolScheduleQueryKey(poolId),
      enabled: (isNhlWeekly && !isNhlWeeklyRecurring) || (isSandbox && isWeekly),
      staleTime: 10 * 60 * 1000,
    },
  });
  const { data: scheduleDataRecurring } = useQuery({
    queryKey: [...getGetPoolScheduleQueryKey(poolId), { week: activeNhlWeekNumber }],
    queryFn: () => authedFetch<PoolSchedule>(
      `/api/pools/${poolId}/schedule?week=${activeNhlWeekNumber}`,
    ),
    enabled: isNhlWeeklyRecurring && pickEmPeriods !== undefined,
    staleTime: 10 * 60 * 1000,
  });
  const scheduleData = isNhlWeeklyRecurring ? scheduleDataRecurring : scheduleDataDefault;

  // NHL weekly combined view — dates for Saturday and Sunday derived from the
  // schedule endpoint. These are the anchor dates used to fetch per-day game
  // slates (including user picks and per-game deadlinePassed) via GET /games.
  const satDate = isNhlWeekly ? (scheduleData?.days?.[0]?.date ?? null) : null;
  const sunDate = isNhlWeekly ? (scheduleData?.days?.[1]?.date ?? null) : null;
  const satDateParams = satDate ? { date: satDate } : undefined;
  const sunDateParams = sunDate ? { date: sunDate } : undefined;

  const { data: satSlate, isLoading: satLoading } = useGetPickEmGames(poolId, satDateParams, {
    query: {
      queryKey: getGetPickEmGamesQueryKey(poolId, satDateParams),
      enabled: isNhlWeekly && !!satDate,
      refetchInterval: (query) => pickRefetchInterval(query.state.data),
    },
  });
  const { data: sunSlate, isLoading: sunLoading } = useGetPickEmGames(poolId, sunDateParams, {
    query: {
      queryKey: getGetPickEmGamesQueryKey(poolId, sunDateParams),
      enabled: isNhlWeekly && !!sunDate,
      refetchInterval: (query) => pickRefetchInterval(query.state.data),
    },
  });

  // One-shot: redirect selectedDate to the first sandbox day with games.
  const sandboxDefaultApplied = useRef(false);
  useEffect(() => {
    if (sandboxDefaultApplied.current) return;
    if (!isSandbox || !scheduleData?.days) return;
    const firstWithGames = scheduleData.days.find((d) => d.games.length > 0);
    if (!firstWithGames) return;
    sandboxDefaultApplied.current = true;
    setSelectedDate(firstWithGames.date);
  }, [isSandbox, scheduleData]);

  // NHL weekly combined view — merge Sat + Sun slates into grouped day objects.
  // Uses scheduleData.days for date/label structure; game content (picks, deadlinePassed)
  // comes from the per-day GET /games slates which include userPickTeamId and per-game state.
  const nhlWeeklyDays = isNhlWeekly
    ? (scheduleData?.days ?? []).map((d) => ({
        date: d.date,
        label: d.label,
        games: d.date === satDate
          ? (satSlate?.games ?? [])
          : d.date === sunDate
            ? (sunSlate?.games ?? [])
            : [],
      }))
    : [];
  const nhlWeeklyAllGames = nhlWeeklyDays.flatMap((d) => d.games);
  if (isNhlWeekly) {
    nhlWeekendPollGamesRef.current = nhlWeeklyAllGames;
  }

  const nhlTiebreakerGame = useMemo(() => {
    if (!isNhlWeekly) return null;
    const fromSunday = (sunSlate?.games ?? []).find((g) => g.isTiebreakerGame);
    if (fromSunday) return fromSunday;
    const sorted = [...nhlWeeklyAllGames].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
    );
    return sorted.at(-1) ?? null;
  }, [isNhlWeekly, sunSlate?.games, nhlWeeklyAllGames]);

  const nbaAtsTiebreakerGame = useMemo(() => {
    if (!isNbaAts || !slate?.games?.length) return null;
    const tbId = leaderboard?.games?.find((g) => g.isTiebreakerGame)?.id;
    if (tbId) {
      return slate.games.find((g) => g.id === tbId) ?? null;
    }
    const sorted = [...slate.games].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
    );
    return sorted.at(-1) ?? null;
  }, [isNbaAts, leaderboard?.games, slate?.games]);

  const nhlLiveBoardGames = useMemo((): PickEmLiveGame[] => {
    if (!isNhlWeekly || !leaderboard?.games?.length) return [];
    const detailById = new Map(nhlWeeklyAllGames.map((g) => [g.id, g]));
    return leaderboard.games.map((lg) => {
      const d = detailById.get(lg.id);
      return {
        id: lg.id,
        startTime: lg.startTime,
        status: d?.status ?? lg.status,
        liveDetail: d?.liveDetail ?? null,
        awayScore: d?.awayScore ?? null,
        homeScore: d?.homeScore ?? null,
        awayTeam: { id: lg.awayTeam.id, abbreviation: lg.awayTeam.abbreviation },
        homeTeam: { id: lg.homeTeam.id, abbreviation: lg.homeTeam.abbreviation },
      };
    });
  }, [isNhlWeekly, leaderboard?.games, nhlWeeklyAllGames]);

  const nbaAtsLiveBoardGames = useMemo((): PickEmLiveGame[] => {
    if (!isNbaAts || !leaderboard?.games?.length) return [];
    const pickedGameIds = new Set<string>();
    for (const entry of leaderboard.entries) {
      for (const pick of entry.picks) {
        if (pick.pickedTeamId) pickedGameIds.add(pick.gameId);
      }
    }
    if (pickedGameIds.size === 0) return [];
    const detailById = new Map((slate?.games ?? []).map((g) => [g.id, g]));
    return leaderboard.games
      .filter((lg) => pickedGameIds.has(lg.id))
      .map((lg) => {
        const d = detailById.get(lg.id);
        const spreadGame = d as { spread?: number | null; favoriteTeamId?: string | null } | undefined;
        return {
          id: lg.id,
          startTime: lg.startTime,
          status: d?.status ?? lg.status,
          liveDetail: d?.liveDetail ?? null,
          awayScore: d?.awayScore ?? null,
          homeScore: d?.homeScore ?? null,
          awayTeam: { id: lg.awayTeam.id, abbreviation: lg.awayTeam.abbreviation },
          homeTeam: { id: lg.homeTeam.id, abbreviation: lg.homeTeam.abbreviation },
          spread: spreadGame?.spread ?? null,
          favoriteTeamId: spreadGame?.favoriteTeamId ?? null,
        };
      });
  }, [isNbaAts, leaderboard?.games, leaderboard?.entries, slate?.games]);

  // MLS weekly combined view — derive typed day/game arrays from the week-games response.
  const mlsWeeklyDays: MlsWeekGames["days"] = isMlsWeekly ? (mlsWeekData?.days ?? []) : [];
  const mlsWeeklyAllGames = mlsWeeklyDays.flatMap((d) => d.games);
  if (isMlsWeekly) {
    mlsWeeklyPollGamesRef.current = mlsWeeklyAllGames;
  }

  const soccerWeeklyLiveBoardGames = useMemo((): PickEmLiveGame[] => {
    if (!isMlsWeekly || !leaderboard?.games?.length) return [];
    const detailById = new Map(mlsWeeklyAllGames.map((g) => [g.id, g]));
    return leaderboard.games.map((lg) => {
      const d = detailById.get(lg.id);
      return {
        id: lg.id,
        startTime: lg.startTime,
        status: d?.status ?? lg.status,
        liveDetail: d?.liveDetail ?? null,
        awayScore: d?.awayScore ?? null,
        homeScore: d?.homeScore ?? null,
        awayTeam: { id: lg.awayTeam.id, abbreviation: lg.awayTeam.abbreviation },
        homeTeam: { id: lg.homeTeam.id, abbreviation: lg.homeTeam.abbreviation },
      };
    });
  }, [isMlsWeekly, leaderboard?.games, mlsWeeklyAllGames]);

  const soccerLivePeriodLabel = useMemo(() => {
    if (!isMlsWeekly) return "";
    if (sport === "championsleague") {
      const weekPhase = (mlsWeekData as {
        phase?: { label?: string | null; legLabel?: string | null } | string | null;
      } | undefined)?.phase;
      if (weekPhase && typeof weekPhase === "object") {
        const label = weekPhase.label?.trim();
        const leg = weekPhase.legLabel?.trim();
        if (label && leg) return `${label} - ${leg}`;
        if (label) return label;
      }
      if (typeof weekPhase === "string" && weekPhase.trim()) return weekPhase.trim();
      const lbPhase = leaderboard?.phase;
      if (typeof lbPhase === "string" && lbPhase.trim()) return lbPhase.trim();
      return weeklyPeriodLabel;
    }
    if (sport === "superleague") return "Weekend";
    return weeklyPeriodLabel;
  }, [isMlsWeekly, sport, leaderboard?.phase, mlsWeekData, weeklyPeriodLabel]);

  // Tiebreaker derived values — needs leaderboard.weekEnd for weekly Sunday detection
  const weekSunday = leaderboard?.weekEnd ?? null;
  // Sandbox NHL/MLB weekly pools operate on anchor-week dates, so selectedDate
  // (e.g. "2025-10-11") never equals todayEt (real-world calendar date). Bypass
  // the isToday gate for sandbox pools so the tiebreaker can fire. Live pools
  // keep isToday as-is to prevent prompts while browsing past days' slates.
  const isRelevantDay = isToday || (isSandbox && (isMlb || isNhl) && isWeekly);
  const isLastDayOfWeek = (isMlb || isNhl) && isWeekly && isRelevantDay && (isSandbox || weekSunday === todayEt);
  const needsTiebreaker = (isMlb || isNhl) && isRelevantDay && (!isWeekly || isLastDayOfWeek);
  const currentNhlTiebreakerGuess = isLiveNhlWeekly
    ? leaderboard?.entries.find((entry) => entry.userId === user?.id)
    : undefined;
  const hasSundayPicksSaved = (sunSlate?.games ?? []).some((g) => g.userPickTeamId);
  const missingNhlTiebreakerGuess =
    isLiveNhlWeekly && (currentNhlTiebreakerGuess?.tiebreakerShotsOnGoalGuess == null);
  const showNhlTiebreakerPrompt =
    missingNhlTiebreakerGuess && hasSundayPicksSaved && !viewingPastPeriod;

  const currentNbaAtsTiebreakerGuess = isLiveNbaAts
    ? leaderboard?.entries.find((entry) => entry.userId === user?.id)
    : undefined;
  const hasAtsPicksSaved = (slate?.games ?? []).some((g) => g.userPickTeamId);
  const missingNbaAtsTiebreakerGuess =
    isLiveNbaAts && (currentNbaAtsTiebreakerGuess?.tiebreakerPointsGuess == null);
  const showNbaAtsTiebreakerPrompt =
    missingNbaAtsTiebreakerGuess && hasAtsPicksSaved && !viewingPastPeriod;

  function openNbaAtsTiebreakerDialog(
    pendingPicks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string; gameDate?: string }>,
  ) {
    pendingAtsPicksRef.current = pendingPicks;
    setTbPoints(
      currentNbaAtsTiebreakerGuess?.tiebreakerPointsGuess != null
        ? String(currentNbaAtsTiebreakerGuess.tiebreakerPointsGuess)
        : "",
    );
    setShowNbaAtsTiebreaker(true);
  }

  function openNhlTiebreakerDialog(
    pendingSunPicks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>,
    pendingSatPicks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }> = [],
  ) {
    nhlTiebreakerDismissedUntilSubmitRef.current = false;
    pendingPicksRef.current = pendingSunPicks;
    pendingSatPicksRef.current = pendingSatPicks;
    pendingDateRef.current = sunDate ?? null;
    setTbShots(
      currentNhlTiebreakerGuess?.tiebreakerShotsOnGoalGuess != null
        ? String(currentNhlTiebreakerGuess.tiebreakerShotsOnGoalGuess)
        : "",
    );
    setShowNhlTiebreaker(true);
  }

  // Recovery only: Sunday picks on file but SOG never saved (legacy bug / cancelled dialog).
  useEffect(() => {
    if (!showNhlTiebreakerPrompt || showNhlTiebreaker || savingNhlTiebreaker || !leaderboard) return;
    if (nhlTiebreakerDismissedUntilSubmitRef.current) return;
    openNhlTiebreakerDialog([]);
  }, [showNhlTiebreakerPrompt, showNhlTiebreaker, savingNhlTiebreaker, leaderboard]);

  useEffect(() => {
    if (!showNbaAtsTiebreakerPrompt || showNbaAtsTiebreaker || !leaderboard) return;
    openNbaAtsTiebreakerDialog([]);
  }, [showNbaAtsTiebreakerPrompt, showNbaAtsTiebreaker, leaderboard]);

  useEffect(() => {
    setLocalPicks(new Map());
  }, [selectedDate]);

  useEffect(() => {
    if (!slate?.games) return;
    setLocalPicks((prev) => {
      const next = new Map(prev);
      for (const game of slate.games) {
        const savedPick = is3way ? game.userPickOption : game.userPickTeamId;
        if (savedPick && !next.has(game.id)) {
          next.set(game.id, savedPick);
        }
      }
      return next;
    });
  }, [slate, is3way]);

  // NHL weekly: hydrate localPicks from Saturday and Sunday slates separately.
  useEffect(() => {
    if (!isNhlWeekly || !satSlate?.games) return;
    setLocalPicks((prev) => {
      const next = new Map(prev);
      for (const game of satSlate.games) {
        if (game.userPickTeamId && !next.has(game.id)) next.set(game.id, game.userPickTeamId);
      }
      return next;
    });
  }, [isNhlWeekly, satSlate]);

  useEffect(() => {
    if (!isNhlWeekly || !sunSlate?.games) return;
    setLocalPicks((prev) => {
      const next = new Map(prev);
      for (const game of sunSlate.games) {
        if (game.userPickTeamId && !next.has(game.id)) next.set(game.id, game.userPickTeamId);
      }
      return next;
    });
  }, [isNhlWeekly, sunSlate]);

  // MLS weekly: hydrate localPicks from the week-games response (userPickOption stored per game).
  useEffect(() => {
    if (!isMlsWeekly || !mlsWeekData?.days) return;
    setLocalPicks((prev) => {
      const next = new Map(prev);
      for (const day of mlsWeekData.days) {
        for (const game of day.games) {
          if (game.userPickOption && !next.has(game.id)) next.set(game.id, game.userPickOption);
        }
      }
      return next;
    });
  }, [isMlsWeekly, mlsWeekData]);

  function togglePick(gameId: string, teamId: string) {
    setLocalPicks((prev) => {
      const next = new Map(prev);
      if (next.get(gameId) === teamId) {
        next.delete(gameId);
      } else {
        const addingNew = !next.has(gameId);
        if (isNbaAts && addingNew && next.size >= NBA_ATS_MAX_PICKS) {
          toast({
            title: `${NBA_ATS_MAX_PICKS}-pick limit`,
            description: `You can only pick ${NBA_ATS_MAX_PICKS} games per weekend. Deselect one to choose another.`,
          });
          return prev;
        }
        next.set(gameId, teamId);
      }
      return next;
    });
  }

  function showPickEmSavedToast(saved: number, missingOpenGames: number) {
    const openGameLockPhrase = pickEmPartialSaveOpenGameLockPhrase({
      sport,
      pickFrequency,
      poolType: poolDetail?.poolType,
    });
    toast({
      title: missingOpenGames > 0 ? "Picks saved (incomplete)" : "Picks saved!",
      description:
        missingOpenGames > 0
          ? `${saved} pick${saved !== 1 ? "s" : ""} saved. ${missingOpenGames} open game${missingOpenGames !== 1 ? "s" : ""} still need a pick — ${openGameLockPhrase}. You can return and finish before then.`
          : `${saved} pick${saved !== 1 ? "s" : ""} saved. All open games are covered.`,
    });
  }

  function handleSubmit() {
    const confirmPartial =
      pendingPickCount > 0
      && (isMlsWeekly || (!isNhlWeekly && !isNbaAts));
    if (confirmPartial) {
      setPartialSubmitMissingCount(pendingPickCount);
      setPartialSubmitOpen(true);
      return;
    }
    runPickEmSubmit();
  }

  function runPickEmSubmit() {
    // NHL weekly combined view: delegate to the multi-day submit path.
    if (isNhlWeekly) {
      void handleNhlWeeklySubmit();
      return;
    }
    // MLS weekly combined view: delegate to the per-day MLS submit path.
    if (isMlsWeekly) {
      void handleMlsWeeklySubmit();
      return;
    }
    // NBA ATS weekend view: delegate to the ATS submit path.
    if (isNbaAts) {
      void handleAtsSubmit();
      return;
    }

    if (!slate) return;

    const picks = Array.from(localPicks.entries())
      .map(([gameId, pickValue]) => {
        const game = slate.games.find((g) => g.id === gameId);
        if (!game || game.deadlinePassed) return null;
        if (is3way) {
          const label = WC_PICK_LABELS[pickValue as WcPickOption] ?? pickValue;
          return { gameId, pickedTeamId: pickValue, pickedTeamName: label };
        }
        const team = pickValue === game.awayTeam.id ? game.awayTeam : game.homeTeam;
        return { gameId, pickedTeamId: pickValue, pickedTeamName: team.name };
      })
      .filter(Boolean) as Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>;

    if (picks.length === 0) {
      toast({
        title: "No open picks to submit",
        description: "All games may have already started.",
      });
      return;
    }

    // MLB/NHL pools: intercept submit to collect tiebreaker guesses first
    if (needsTiebreaker) {
      pendingPicksRef.current = picks;
      if (isNhl) {
        setTbShots("");
        setShowNhlTiebreaker(true);
      } else {
        setTbRuns("");
        setShowTiebreaker(true);
      }
      return;
    }

    doFinalSubmit(picks, undefined, undefined, pendingPickCount);
  }

  // NHL weekly combined submit: builds per-day pick lists and calls POST /picks
  // once per day (Saturday then Sunday). The tiebreaker intercept fires on Sunday
  // when needsTiebreaker is true; Saturday picks are submitted immediately before
  // the dialog opens so they aren't lost while the user fills in guesses.
  async function handleNhlWeeklySubmit() {
    const satGameIds = new Set((satSlate?.games ?? []).map((g) => g.id));
    const sunGameIds = new Set((sunSlate?.games ?? []).map((g) => g.id));

    function buildDayPicks(gameIds: Set<string>) {
      return Array.from(localPicks.entries())
        .map(([gameId, pickValue]) => {
          if (!gameIds.has(gameId)) return null;
          const game = nhlWeeklyAllGames.find((g) => g.id === gameId);
          if (!game || game.deadlinePassed) return null;
          const team = pickValue === game.awayTeam.id ? game.awayTeam : game.homeTeam;
          return { gameId, pickedTeamId: pickValue, pickedTeamName: team.name };
        })
        .filter(Boolean) as Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>;
    }

    const satPicks = buildDayPicks(satGameIds);
    const sunPicks = buildDayPicks(sunGameIds);

    // Live NHL weekly picks that include Sunday's games always collect the
    // tiebreaker, even when submitted before Sunday. Sandbox keeps its existing
    // Sunday-only behavior through needsTiebreaker.
    const canSaveNhlTiebreakerOnly = showNhlTiebreakerPrompt;

    if (satPicks.length === 0 && sunPicks.length === 0) {
      if (canSaveNhlTiebreakerOnly) {
        openNhlTiebreakerDialog([]);
        return;
      }
      toast({ title: "No open picks to submit", description: "All games may have already started." });
      return;
    }

    const needsNhlTiebreakerDialog =
      isLiveNhlWeekly
      && missingNhlTiebreakerGuess
      && (sunPicks.length > 0 || canSaveNhlTiebreakerOnly);
    const needsSandboxTiebreakerDialog = !isLiveNhlWeekly && needsTiebreaker && sunPicks.length > 0;

    if (needsNhlTiebreakerDialog || needsSandboxTiebreakerDialog) {
      // Hold Saturday picks until tiebreaker is confirmed — avoids Saturday-on-server / no-SOG state.
      openNhlTiebreakerDialog(sunPicks, satPicks);
      return;
    }

    // Normal path: submit Saturday then Sunday sequentially.
    let totalSaved = 0;
    if (satPicks.length > 0 && satDate) {
      try {
        const res = await submitPicks.mutateAsync({
          poolId,
          data: {
            picks: satPicks,
            date: satDate,
            ...(isLiveNhlWeekly && sunPicks.length === 0 ? { sendConfirmation: true } : {}),
          },
        });
        totalSaved += res.saved;
      } catch {
        toast({ variant: "destructive", title: "Failed to save picks", description: "Please try again." });
        return;
      }
    }
    if (sunPicks.length > 0 && sunDate) {
      try {
        const res = await submitPicks.mutateAsync({
          poolId,
          data: {
            picks: sunPicks,
            date: sunDate,
            ...(isLiveNhlWeekly ? { sendConfirmation: true } : {}),
          },
        });
        totalSaved += res.saved;
      } catch {
        toast({ variant: "destructive", title: "Failed to save picks", description: "Please try again." });
        return;
      }
    }
    showPickEmSavedToast(totalSaved, pendingPickCount);
    void invalidatePoolQueries(queryClient, poolId);
  }

  // MLS weekly combined submit: iterates each day-group, submits open picks per day.
  async function handleMlsWeeklySubmit() {
    const picks = mlsWeeklyDays.flatMap((day) => {
        const dayGameIds = new Set(day.games.map((g) => g.id));
        return Array.from(localPicks.entries())
          .map(([gameId, pickValue]) => {
            if (!dayGameIds.has(gameId)) return null;
            const game = day.games.find((g) => g.id === gameId);
            if (!game || game.deadlinePassed) return null;
            const label = WC_PICK_LABELS[pickValue as WcPickOption] ?? pickValue;
            return { gameId, pickedTeamId: pickValue, pickedTeamName: label, gameDate: day.date };
          })
          .filter(Boolean) as Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string; gameDate: string }>;
      });

    if (picks.length === 0) {
      toast({ title: "No open picks to submit", description: "All games may have already started." });
      return;
    }
    try {
      const result = await submitPicks.mutateAsync({ poolId, data: { picks } });
      showPickEmSavedToast(result.saved, pendingPickCount);
      void invalidatePoolQueries(queryClient, poolId);
    } catch {
      toast({ variant: "destructive", title: "Failed to save picks", description: "Please try again." });
    }
  }

  // NBA ATS weekend submit: each game carries its own ET calendar date (etDate from server).
  async function handleAtsSubmit() {
    if (!slate) return;
    const picks = Array.from(localPicks.entries())
      .map(([gameId, teamId]) => {
        const game = slate.games.find((g) => g.id === gameId);
        if (!game || game.deadlinePassed) return null;
        if ((game as { spread?: number | null }).spread == null) return null;
        const team = teamId === game.awayTeam.id ? game.awayTeam : game.homeTeam;
        const etDate = (game as any).etDate as string | undefined;
        return {
          gameId,
          pickedTeamId: teamId,
          pickedTeamName: team.name,
          ...(etDate ? { gameDate: etDate } : {}),
        };
      })
      .filter(Boolean) as Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string; gameDate?: string }>;

    if (picks.length === 0) {
      if (showNbaAtsTiebreakerPrompt) {
        openNbaAtsTiebreakerDialog([]);
        return;
      }
      toast({ title: "No open picks to submit", description: "All games may have already started." });
      return;
    }

    if (picks.length > NBA_ATS_MAX_PICKS) {
      toast({
        variant: "destructive",
        title: `${NBA_ATS_MAX_PICKS}-pick limit`,
        description: `Submit at most ${NBA_ATS_MAX_PICKS} spread picks for this weekend.`,
      });
      return;
    }

    if (isLiveNbaAts && missingNbaAtsTiebreakerGuess) {
      openNbaAtsTiebreakerDialog(picks);
      return;
    }

    try {
      const res = await submitPicks.mutateAsync({ poolId, data: { picks } });
      toast({ title: "Picks saved!", description: `${res.saved} pick${res.saved !== 1 ? "s" : ""} saved.` });
      void invalidatePoolQueries(queryClient, poolId);
    } catch {
      toast({ variant: "destructive", title: "Failed to save picks", description: "Please try again." });
    }
  }

  async function finalizeAtsWithTiebreaker(
    picks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string; gameDate?: string }>,
    points: number,
  ): Promise<void> {
    if (picks.length > 0) {
      const res = await submitPicks.mutateAsync({
        poolId,
        data: { picks, tiebreakerPoints: points },
      });
      pendingAtsPicksRef.current = [];
      toast({
        title: "Picks saved!",
        description: `${res.saved} pick${res.saved !== 1 ? "s" : ""} saved with tiebreaker.`,
      });
    } else {
      await saveNbaAtsTiebreakerOnly(points);
      pendingAtsPicksRef.current = [];
      toast({ title: "Tiebreaker saved!" });
    }
    void invalidatePoolQueries(queryClient, poolId);
  }

  async function saveNbaAtsTiebreakerOnly(points: number): Promise<void> {
    const token = localStorage.getItem("auth_token");
    const res = await fetch(`/api/pools/${poolId}/pickem/tiebreaker`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: "include",
      body: JSON.stringify({ tiebreakerPoints: points }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? "Failed to save tiebreaker");
    }
  }

  async function finalizeNhlWeeklyWithTiebreaker(
    satPicks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>,
    sunPicks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>,
    shots: number,
  ): Promise<void> {
    let totalSaved = 0;
    if (satPicks.length > 0 && satDate) {
      const satRes = await submitPicks.mutateAsync({
        poolId,
        data: {
          picks: satPicks,
          date: satDate,
          ...(isLiveNhlWeekly && sunPicks.length === 0 ? { sendConfirmation: true } : {}),
        },
      });
      totalSaved += satRes.saved;
    }
    if (sunPicks.length > 0 && sunDate) {
      const sunRes = await submitPicks.mutateAsync({
        poolId,
        data: {
          picks: sunPicks,
          date: sunDate,
          tiebreakerShotsOnGoal: shots,
          ...(isLiveNhlWeekly ? { sendConfirmation: true } : {}),
        },
      });
      totalSaved += sunRes.saved;
    } else {
      await saveNhlTiebreakerOnly(shots);
    }
    pendingSatPicksRef.current = [];
    pendingPicksRef.current = [];
    pendingDateRef.current = null;
    toast({
      title: "Picks saved!",
      description:
        totalSaved > 0
          ? `${totalSaved} pick${totalSaved !== 1 ? "s" : ""} saved with tiebreaker.`
          : "Tiebreaker saved!",
    });
    await invalidatePoolQueries(queryClient, poolId);
  }

  async function saveNhlTiebreakerOnly(shots: number): Promise<void> {
    const token = localStorage.getItem("auth_token");
    const res = await fetch(`/api/pools/${poolId}/pickem/tiebreaker`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: "include",
      body: JSON.stringify({ tiebreakerShotsOnGoal: shots }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error || "Failed to save tiebreaker");
    }
  }

  function doFinalSubmit(
    picks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>,
    tiebreakerRuns?: number,
    tiebreakerShotsOnGoal?: number,
    missingOpenGames = 0,
  ) {
    // For NHL weekly: tiebreaker is for Sunday picks; pendingDateRef holds the
    // Sunday date set by handleNhlWeeklySubmit before opening the dialog.
    const submitDate = pendingDateRef.current ?? selectedDate;
    pendingDateRef.current = null;

    submitPicks.mutate(
      {
        poolId,
        data: {
          picks,
          date: submitDate,
          ...(typeof tiebreakerRuns === "number" ? { tiebreakerRuns } : {}),
          ...(typeof tiebreakerShotsOnGoal === "number" ? { tiebreakerShotsOnGoal } : {}),
          ...(isLiveNhlWeekly ? { sendConfirmation: true } : {}),
        },
      },
      {
        onSuccess: (result) => {
          showPickEmSavedToast(result.saved, missingOpenGames);
          void invalidatePoolQueries(queryClient, poolId);
        },
        onError: () => {
          toast({ variant: "destructive", title: "Failed to save picks", description: "Please try again." });
        },
      },
    );
  }

  function copyInvite() {
    navigator.clipboard.writeText(inviteCode);
    toast({ title: "Invite code copied to clipboard!" });
  }

  // Combined view overrides — NHL uses Sat+Sun merged data; MLS uses full week data.
  const openGames = isNhlWeekly
    ? nhlWeeklyAllGames.filter((g) => !g.deadlinePassed)
    : isMlsWeekly
    ? mlsWeeklyAllGames.filter((g) => !g.deadlinePassed)
    : (slate?.games.filter((g) => !g.deadlinePassed) ?? []);
  const lockedGames = isNhlWeekly
    ? nhlWeeklyAllGames.filter((g) => g.deadlinePassed)
    : isMlsWeekly
    ? mlsWeeklyAllGames.filter((g) => g.deadlinePassed)
    : (slate?.games.filter((g) => g.deadlinePassed) ?? []);
  const pendingPickCount = (isNbaAts
    ? openGames.filter((g) => (g as { spread?: number | null }).spread != null)
    : openGames
  ).filter((g) => !localPicks.has(g.id)).length;

  const nbaAtsDaysGrouped = useMemo(() => {
    if (!isNbaAts || !slate?.games.length) return [];
    return groupPickEmGamesByEtDay(slate.games);
  }, [isNbaAts, slate?.games]);

  const nbaAtsReadyDaysGrouped = useMemo(() => {
    if (!isNbaAts || !slate?.games.length) return [];
    return groupPickEmGamesByEtDay(slate.games.filter(hasNbaAtsLine));
  }, [isNbaAts, slate?.games]);

  const nbaAtsWaitingDaysGrouped = useMemo(() => {
    if (!isNbaAts || !slate?.games.length) return [];
    return groupPickEmGamesByEtDay(slate.games.filter((g) => !hasNbaAtsLine(g)));
  }, [isNbaAts, slate?.games]);

  const nbaAtsLinesReadyCount = useMemo(() => {
    if (!isNbaAts || !slate?.games.length) return 0;
    const fromApi = (slate as { linesReadyCount?: number }).linesReadyCount;
    if (typeof fromApi === "number") return fromApi;
    return slate.games.filter(hasNbaAtsLine).length;
  }, [isNbaAts, slate]);

  const nbaAtsAtPickLimit = isNbaAts && localPicks.size >= NBA_ATS_MAX_PICKS;

  const pickRevealPool = useMemo((): PickRevealPoolContext | undefined => {
    const formatEtYmd = (instant: Date) => new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(instant);
    const shiftCalendarDay = (ymd: string, deltaDays: number): string => {
      const d = new Date(`${ymd}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + deltaDays);
      return formatEtYmd(d);
    };
    if (isLiveNhlWeekly) {
      return {
        sport: "nhl",
        poolType: "pickem",
        pickFrequency: "weekly",
        sandboxMode: false,
        saturdayEtFallback: leaderboard?.weekEnd ? shiftCalendarDay(leaderboard.weekEnd, -1) : null,
      };
    }
    if (isNbaAts && !isSandbox) {
      return {
        sport: "nba",
        poolType: "nba_ats",
        sandboxMode: false,
        saturdayEtFallback: leaderboard?.weekStart ? shiftCalendarDay(leaderboard.weekStart, 1) : null,
      };
    }
    return undefined;
  }, [isLiveNhlWeekly, isNbaAts, isSandbox, leaderboard?.weekEnd, leaderboard?.weekStart]);

  const nbaAtsRangeLabel = useMemo(() => {
    if (!isNbaAts) return "";
    const fromApi = (slate as { weekLabel?: string } | undefined)?.weekLabel;
    if (fromApi) return fromApi;
    return formatNbaAtsRangeLabel(nbaAtsDaysGrouped.map((d) => d.date));
  }, [isNbaAts, slate, nbaAtsDaysGrouped]);

  const slateLocked = isNhlWeekly
    ? (viewingPastPeriod || (scheduleData?.deadlinePassed ?? false))
    : isMlsWeekly
    ? viewingPastPeriod || (openGames.length === 0 && mlsWeeklyAllGames.length > 0)
    : (slate?.deadlinePassed ?? false);
  const myPickCount = isNhlWeekly
    ? nhlWeeklyAllGames.filter((g) => !!g.userPickTeamId).length
    : isMlsWeekly
    ? mlsWeeklyAllGames.filter((g) => !!g.userPickOption).length
    : (slate?.games.filter((g) => is3way ? !!g.userPickOption : !!g.userPickTeamId).length ?? 0);

  const nextPickLockEtLabel = useMemo(() => {
    const games = isNhlWeekly ? nhlWeeklyAllGames : isMlsWeekly ? mlsWeeklyAllGames : (slate?.games ?? []);
    const stillOpen = games.filter((g) => !g.deadlinePassed);
    if (!stillOpen.length) return null;
    const withUnpicked = stillOpen.filter((g) => !localPicks.has(g.id));
    const focus = withUnpicked.length > 0 ? withUnpicked : stillOpen;
    const firstMs = Math.min(...focus.map((g) => new Date(g.startTime).getTime()));
    const lockMs = firstMs - 5 * 60 * 1000;
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(new Date(lockMs));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNhlWeekly, nhlWeeklyAllGames, isMlsWeekly, mlsWeeklyAllGames, slate, localPicks]);

  // NHL weekly combined loading/empty — both day slates must resolve before rendering.
  const nhlWeeklyLoading = isNhlWeekly && (!scheduleData || (!!satDate && satLoading) || (!!sunDate && sunLoading));
  const nhlWeeklyEmpty = isNhlWeekly && !nhlWeeklyLoading && nhlWeeklyAllGames.length === 0;
  const nhlWeeklyPoolClosed = isNhlWeekly && (satSlate?.poolClosed ?? false);

  // MLS weekly combined loading/empty/closed.
  const mlsWeeklyLoading = isMlsWeekly && (pickEmPeriodsLoading || mlsWeekLoading);
  const mlsWeeklyEmpty = isMlsWeekly && !mlsWeeklyLoading && mlsWeeklyAllGames.length === 0;
  const mlsWeeklyPoolClosed = isMlsWeekly && ((mlsWeekData as any)?.poolClosed ?? false);

  const pickEmGridTabLabel = is3way ? "Pick Grid" : isNhlWeekly ? "Weekend Grid" : "Daily Grid";

  return (
    <>
    {resultsModalDate && (
      <DayResultsModal
        open={!!resultsModalDate}
        onClose={() => setResultsModalDate(null)}
        poolId={poolId}
        date={resultsModalDate}
        currentUserId={user?.id ?? 0}
      />
    )}
    {weekResultsOpen && weekResultsModalDates && (
      <PrevWeekResultsModal
        open={weekResultsOpen}
        isNbaAts={isNbaAts}
        isSuperLeague={sport === "superleague"}
        onClose={() => {
          setWeekResultsOpen(false);
          setWeekResultsInitialWeek(undefined);
          setWeekResultsPeriodKey(null);
        }}
        poolId={poolId}
        currentWeek={poolDetail?.currentWeek ?? 1}
        initialWeek={weekResultsInitialWeek}
        weekStart={weekResultsModalDates.weekStart}
        weekEnd={weekResultsModalDates.weekEnd}
        defaultPeriodStart={
          weekResultsPeriodKey
          ?? pickEmPeriods?.previousPeriod?.key
          ?? weekResultsModalDates.weekStart
        }
        completedPeriods={pickEmPeriods?.periods}
        singlePreviousPeriod={sport === "superleague" && !weekResultsPeriodKey}
        entries={weekResultsPeriodKey ? [] : (prevWeekResults?.entries ?? [])}
        currentUserId={user?.id ?? null}
        tiebreakerActualRuns={(prevWeekResults as any)?.tiebreakerActualRuns ?? null}
        tiebreakerActualStrikeouts={(prevWeekResults as any)?.tiebreakerActualStrikeouts ?? null}
        tiebreakerActualShotsOnGoal={(prevWeekResults as any)?.tiebreakerActualShotsOnGoal ?? null}
        tiebreakerActualPenaltyMinutes={(prevWeekResults as any)?.tiebreakerActualPenaltyMinutes ?? null}
        tiebreakerColumnHeader={(prevWeekResults as { tiebreakerColumnHeader?: string } | undefined)?.tiebreakerColumnHeader ?? null}
        tiebreakerMatchup={(prevWeekResults as { tiebreakerMatchup?: TiebreakerMatchupGame } | undefined)?.tiebreakerMatchup ?? null}
        showTiebreakerColumn={(isNhl && isWeekly) || isNbaAts}
        tiebreakerSport={isNbaAts ? "nba" : "nhl"}
        tiebreakerActualPoints={(prevWeekResults as { tiebreakerActualPoints?: number } | undefined)?.tiebreakerActualPoints ?? null}
        periodLabel={prevPeriodLabel}
        hidePrizeColumn={sport === "championsleague"}
      />
    )}
    {prevWeekPickDetail && (
      <PickEmWeeklyPickDetailDialog
        poolId={poolId}
        week={prevWeekPickDetail.week}
        userId={prevWeekPickDetail.userId}
        playerLabel={prevWeekPickDetail.playerLabel}
        open={prevWeekPickDetail !== null}
        onOpenChange={(open) => { if (!open) setPrevWeekPickDetail(null); }}
        isNbaAts={isNbaAts}
      />
    )}
    {/* MLB Tiebreaker Dialog */}
    <Dialog open={showTiebreaker} onOpenChange={(open) => { if (!open) setShowTiebreaker(false); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <TiebreakerGuessDialogTitle />
          <TiebreakerGuessDescription
            game={
              (() => {
                const g = slate?.games.find((x) => x.isTiebreakerGame);
                if (!g) return null;
                return {
                  awayTeam: { name: g.awayTeam.name, logoUrl: g.awayTeam.logoUrl },
                  homeTeam: { name: g.homeTeam.name, logoUrl: g.homeTeam.logoUrl },
                  startTime: g.startTime,
                } satisfies TiebreakerMatchupGame;
              })()
            }
          >
            <span className="block">
              In case of a tie, the player closest to combined runs scored for this game wins. Equally close splits the prize.
            </span>
          </TiebreakerGuessDescription>
        </DialogHeader>
        <TiebreakerMatchupLogoStrip
          tone="yellow"
          game={
            (() => {
              const g = slate?.games.find((x) => x.isTiebreakerGame);
              if (!g) return null;
              return {
                awayTeam: { name: g.awayTeam.name, logoUrl: g.awayTeam.logoUrl },
                homeTeam: { name: g.homeTeam.name, logoUrl: g.homeTeam.logoUrl },
                startTime: g.startTime,
              };
            })()
          }
        />
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <TiebreakerFieldLabel>Runs Scored — Tiebreaker Game</TiebreakerFieldLabel>
            <Input
              type="number"
              min={0}
              placeholder="e.g. 42"
              value={tbRuns}
              onChange={(e) => setTbRuns(e.target.value)}
              className="text-lg font-mono h-12"
              autoFocus
            />
          </div>
        </div>
        <DialogFooter className="flex flex-row gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setShowTiebreaker(false)}>
            Cancel
          </Button>
          <Button
            className="flex-1 font-bebas text-xl tracking-widest"
            onClick={() => {
              const runs = parseInt(tbRuns, 10);
              if (isNaN(runs) || runs < 0) {
                toast({ variant: "destructive", title: "Enter valid guess", description: "Combined runs scored must be ≥ 0." });
                return;
              }
              setShowTiebreaker(false);
              doFinalSubmit(pendingPicksRef.current, runs);
            }}
          >
            Submit Picks
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* NHL Tiebreaker Dialog */}
    <Dialog
      open={showNhlTiebreaker}
      onOpenChange={(open) => {
        if (open) {
          setShowNhlTiebreaker(true);
          return;
        }
        if (savingNhlTiebreaker) return;
        nhlTiebreakerDismissedUntilSubmitRef.current = true;
        setShowNhlTiebreaker(false);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <TiebreakerGuessDialogTitle />
          <TiebreakerGuessDescription
            game={
              nhlTiebreakerGame
                ? {
                    awayTeam: {
                      name: nhlTiebreakerGame.awayTeam.name,
                      logoUrl: nhlTiebreakerGame.awayTeam.logoUrl,
                    },
                    homeTeam: {
                      name: nhlTiebreakerGame.homeTeam.name,
                      logoUrl: nhlTiebreakerGame.homeTeam.logoUrl,
                    },
                    startTime: nhlTiebreakerGame.startTime,
                  }
                : null
            }
          >
            <span className="block">
              {isLiveNhlWeekly
                ? "Picks that include Sunday's games need a tiebreaker guess on the last game of Sunday's slate."
                : "It's the last day of the week! In case of a tie, your tiebreaker guess decides the winner."}
            </span>
            <span className="block">
              Guess <strong className="text-foreground">combined shots on goal</strong> (both teams) for this game. Closest guess wins; same distance splits the prize.
            </span>
          </TiebreakerGuessDescription>
        </DialogHeader>
        <TiebreakerMatchupLogoStrip
          tone="yellow"
          size="sm"
          game={
            nhlTiebreakerGame
              ? {
                  awayTeam: {
                    name: nhlTiebreakerGame.awayTeam.name,
                    abbreviation: nhlTiebreakerGame.awayTeam.abbreviation,
                    logoUrl: nhlTiebreakerGame.awayTeam.logoUrl,
                  },
                  homeTeam: {
                    name: nhlTiebreakerGame.homeTeam.name,
                    abbreviation: nhlTiebreakerGame.homeTeam.abbreviation,
                    logoUrl: nhlTiebreakerGame.homeTeam.logoUrl,
                  },
                  startTime: nhlTiebreakerGame.startTime,
                }
              : null
          }
        />
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <TiebreakerFieldLabel>Shots on Goal — Tiebreaker Game</TiebreakerFieldLabel>
            <Input
              type="number"
              min={0}
              placeholder="e.g. 58"
              value={tbShots}
              onChange={(e) => setTbShots(e.target.value)}
              className="text-lg font-mono h-12"
              autoFocus
            />
          </div>
        </div>
        <DialogFooter className="flex flex-row gap-2">
          <Button
            variant="outline"
            className="flex-1"
            disabled={savingNhlTiebreaker}
            onClick={() => {
              nhlTiebreakerDismissedUntilSubmitRef.current = true;
              setShowNhlTiebreaker(false);
            }}
          >
            Cancel
          </Button>
          <Button
            className="flex-1 font-bebas text-xl tracking-widest"
            disabled={savingNhlTiebreaker}
            onClick={() => {
              const shots = parseInt(tbShots, 10);
              if (isNaN(shots) || shots < 0) {
                toast({ variant: "destructive", title: "Enter valid guess", description: "Combined shots on goal must be ≥ 0." });
                return;
              }
              const pendingSun = pendingPicksRef.current;
              const pendingSat = pendingSatPicksRef.current;
              setSavingNhlTiebreaker(true);
              void finalizeNhlWeeklyWithTiebreaker(pendingSat, pendingSun, shots)
                .then(() => setShowNhlTiebreaker(false))
                .catch((e: Error) => {
                  toast({
                    variant: "destructive",
                    title: "Failed to save picks",
                    description: e.message || "Please try again.",
                  });
                })
                .finally(() => setSavingNhlTiebreaker(false));
            }}
          >
            {savingNhlTiebreaker
              ? "Saving…"
              : pendingPicksRef.current.length === 0 && pendingSatPicksRef.current.length === 0
                ? "Save Tiebreaker"
                : "Submit Picks"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* NBA Pick'em tiebreaker dialog */}
    <Dialog open={showNbaAtsTiebreaker} onOpenChange={(open) => { if (!open) setShowNbaAtsTiebreaker(false); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <TiebreakerGuessDialogTitle />
          <TiebreakerGuessDescription
            game={
              nbaAtsTiebreakerGame
                ? {
                    awayTeam: {
                      name: nbaAtsTiebreakerGame.awayTeam.name,
                      logoUrl: nbaAtsTiebreakerGame.awayTeam.logoUrl,
                    },
                    homeTeam: {
                      name: nbaAtsTiebreakerGame.homeTeam.name,
                      logoUrl: nbaAtsTiebreakerGame.homeTeam.logoUrl,
                    },
                    startTime: nbaAtsTiebreakerGame.startTime,
                  }
                : null
            }
          >
            <span className="block">
              Live weekend picks need a tiebreaker guess on the last game of the Fri–Sun slate.
            </span>
            <span className="block">
              Guess <strong className="text-foreground">combined points</strong> (both teams) for this game. Closest guess wins; same distance splits the prize.
            </span>
          </TiebreakerGuessDescription>
        </DialogHeader>
        <TiebreakerMatchupLogoStrip
          tone="yellow"
          game={
            nbaAtsTiebreakerGame
              ? {
                  awayTeam: {
                    name: nbaAtsTiebreakerGame.awayTeam.name,
                    logoUrl: nbaAtsTiebreakerGame.awayTeam.logoUrl,
                  },
                  homeTeam: {
                    name: nbaAtsTiebreakerGame.homeTeam.name,
                    logoUrl: nbaAtsTiebreakerGame.homeTeam.logoUrl,
                  },
                  startTime: nbaAtsTiebreakerGame.startTime,
                }
              : null
          }
        />
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <TiebreakerFieldLabel>Combined Points — Tiebreaker Game</TiebreakerFieldLabel>
            <Input
              type="number"
              min={0}
              placeholder="e.g. 224"
              value={tbPoints}
              onChange={(e) => setTbPoints(e.target.value)}
              className="text-lg font-mono h-12"
              autoFocus
            />
          </div>
        </div>
        <DialogFooter className="flex flex-row gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setShowNbaAtsTiebreaker(false)}>
            Cancel
          </Button>
          <Button
            className="flex-1 font-bebas text-xl tracking-widest"
            onClick={() => {
              const points = parseInt(tbPoints, 10);
              if (isNaN(points) || points < 0) {
                toast({ variant: "destructive", title: "Enter valid guess", description: "Combined points must be ≥ 0." });
                return;
              }
              setShowNbaAtsTiebreaker(false);
              const pending = pendingAtsPicksRef.current;
              void finalizeAtsWithTiebreaker(pending, points).catch((e: Error) => {
                toast({
                  variant: "destructive",
                  title: "Failed to save picks",
                  description: e.message || "Please try again.",
                });
              });
            }}
          >
            {pendingAtsPicksRef.current.length === 0 ? "Save Tiebreaker" : "Submit Picks"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <AlertDialog open={partialSubmitOpen} onOpenChange={setPartialSubmitOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {partialSubmitMissingCount} game{partialSubmitMissingCount !== 1 ? "s" : ""} still without a pick
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            <span>
              {sport === "superleague"
                ? "Super League"
                : sport === "championsleague"
                  ? "Champions League"
                  : sport === "mls"
                    ? "MLS"
                    : "This pool"}{" "}
              expects a pick on every match in the period (Home Win, Draw, or Away Win where applicable).
              You can save what you have now and finish later.
            </span>
            <span className="block">
              Each match locks <strong>5 minutes before kickoff</strong>. Email reminders will keep nudging you until
              every open match in the slate has a saved pick.
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go back</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setPartialSubmitOpen(false);
              runPickEmSubmit();
            }}
          >
            Save picks anyway
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <SoccerLineupSheet
      open={lineupGame !== null}
      onClose={() => setLineupGame(null)}
      gameId={lineupGame?.gameId ?? ""}
      leagueSlug={lineupGame?.leagueSlug ?? ""}
      awayAbbr={lineupGame?.awayAbbr ?? ""}
      homeAbbr={lineupGame?.homeAbbr ?? ""}
    />

    <Tabs defaultValue="picks" className="w-full">
      <div className="relative">
        <div>
        <TabsList className={POOL_TABS_LIST_CLASS}>
          <TabsTrigger
            value="picks"
            className={cn(
              POOL_TAB_TRIGGER_BASE,
              "border border-primary/20 bg-primary/5 text-primary/70 hover:border-primary/40 hover:bg-primary/10 hover:text-primary data-[state=active]:bg-primary/10 data-[state=active]:text-primary",
            )}
          >
            <span className="sm:hidden">Picks</span>
            <span className="hidden sm:inline">Today&apos;s Picks</span>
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
            <span className="hidden sm:inline">{pickEmGridTabLabel}</span>
          </TabsTrigger>
          {!isWc && (
            <TabsTrigger
              value="live"
              className={cn(POOL_TAB_TRIGGER_BASE, POOL_TAB_TRIGGER_LIVE)}
            >
              Live
            </TabsTrigger>
          )}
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

      {isWeeklyPeriodHistory && (
        <PickPeriodBar
          periods={pickEmPeriods?.periods ?? []}
          activeKey={activePeriodStart}
          onChange={setSelectedPeriodStart}
          viewingPast={viewingPastPeriod}
          periodLabel={weeklyPeriodLabel}
        />
      )}

      <div className="mt-3 md:mt-8">
        {/* ── Today's Picks ── */}
        <TabsContent value="picks" className="m-0 focus-visible:outline-none">
          <div className="space-y-6">
            <PickEmWelcomePanel
              poolId={poolId}
              userId={user?.id}
              emoji="🎯"
              poolName={poolName}
              poolWeek={poolDetail?.currentWeek ?? 1}
            >
              <p>
                {is3way
                  ? sport === "championsleague"
                    ? "Welcome to Champions League Pick-Ems! Pick Home Win, Draw, or Away Win for every match in each matchday, from league phase through the knockout rounds. Each match locks at kickoff, and every knockout leg is picked separately. Matchday standings show who led that slate; the season prize pot is awarded after the Final based on total correct picks across the tournament. Tied players split equally. Postponed matches are voided. Good luck! ⚽"
                    : sport === "mls"
                    ? "Pick the winner of every MLS match — Home Win, Draw, or Away Win. Most correct picks by end of week wins the prize pot. Each match locks at kickoff. Good luck! ⚽"
                    : sport === "superleague"
                    ? "Welcome to Super League Pick-Ems! Pick Home Win, Draw, or Away Win for this weekend's matches across Europe's top leagues. You can change any pick until that match kicks off. Most correct picks each week wins the prize pot. Tied players split equally. Postponed matches are voided. Good luck! ⚽"
                    : "🌍 Welcome to World Cup 2026 Pick-Ems! Pick Home Win, Draw, or Away Win for every group stage match. 💡 Pro tip: Pick all 72 matches now before June 11 kickoff so you never miss a game — you can change any pick until that match kicks off. Most correct picks by July 2 wins the prize pot. Tied players split equally. Postponed matches are voided. Good luck! 🦈⚽"
                  : pickFrequency === "weekly"
                  ? (isNbaAts
                      ? `Pick up to ${NBA_ATS_MAX_PICKS} NBA games on the Friday–Sunday slate against the spread (your dirty dozen). The full schedule is here; picks unlock per game when ESPN posts the line — spreads often arrive Wed–Fri. Most correct covers among your picks wins the prize pot. ${NBA_WEEKEND_ATS_VISIBILITY_NOTICE} Good luck! 🏀📈`
                      : isNhl
                      ? `Pick the winner of every NHL game on Saturday and Sunday. Picks accumulate over the weekend — whoever has the most correct picks by Sunday wins the prize pot. ${NHL_WEEKEND_PICKEM_VISIBILITY_NOTICE} Good luck! 🏒✏️`
                      : "Pick the winner of every MLB game each day. Picks accumulate all week — whoever has the most correct picks by Sunday wins the prize pot. Each game locks at first pitch. Postponed games are voided. Good luck! 🦈⚾")
                  : "Pick the winner of every MLB game today. Whoever has the most correct picks by end of day wins. Each game locks at first pitch. Postponed games are voided. Good luck! 🦈⚾"}
              </p>
            </PickEmWelcomePanel>

          {isWc ? (
            <WcScheduleView poolId={poolId} commissionerId={commissionerId} />
          ) : nhlWeeklyLoading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <Skeleton key={i} className="h-24 w-full rounded-xl" />
              ))}
            </div>
          ) : nhlWeeklyEmpty ? (
            <div className="space-y-6">
              {showPrevWeekWinnerBanner && prevWeekBannerDates && (
                <PrevWeekPickEmWinnerBanner
                  groups={effectivePrevWeekWinnerGroups}
                  weekStart={prevWeekBannerDates.weekStart}
                  weekEnd={prevWeekBannerDates.weekEnd}
                  onViewResults={() => setWeekResultsOpen(true)}
                  onViewWinnerPicks={enableWeeklyWinnerPickDetail ? openPrevWeekWinnerPicks : undefined}
                />
              )}
              <div className="text-center py-16 text-muted-foreground">
                <Trophy className="w-12 h-12 mx-auto mb-4 opacity-30" />
                <p className="font-bebas text-2xl tracking-wide">No games this weekend</p>
                <p className="text-sm mt-1">Check back when the schedule is posted.</p>
              </div>
            </div>
          ) : isNhlWeekly ? (
            <div className="space-y-6">
              {/* Live NHL tiebreaker banner — shown while Sunday games remain open */}
              {isLiveNhlWeekly && (sunSlate?.games ?? []).some((game) => !game.deadlinePassed) && !slateLocked && (
                <div className="flex items-start gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/8 px-4 py-3">
                  <Shuffle className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-yellow-200 leading-snug">
                      Sunday picks require a tiebreaker guess
                    </p>
                    <p className="text-xs text-yellow-400/70 mt-0.5 leading-snug">
                      Picks that include Sunday&apos;s games need a tiebreaker guess on the last game of Sunday&apos;s slate.
                    </p>
                  </div>
                </div>
              )}

              {/* Last Week's Winner banner */}
              {showPrevWeekWinnerBanner && prevWeekBannerDates && (
                <PrevWeekPickEmWinnerBanner
                  groups={effectivePrevWeekWinnerGroups}
                  weekStart={prevWeekBannerDates.weekStart}
                  weekEnd={prevWeekBannerDates.weekEnd}
                  onViewResults={() => setWeekResultsOpen(true)}
                  onViewWinnerPicks={enableWeeklyWinnerPickDetail ? openPrevWeekWinnerPicks : undefined}
                />
              )}

              {/* Static weekend header — no day-navigation for combined view */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="font-bebas text-2xl text-foreground tracking-wide leading-none">
                    {scheduleData?.weekLabel ?? "This Weekend"}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {nhlWeeklyAllGames.length} game{nhlWeeklyAllGames.length !== 1 ? "s" : ""}
                    {" · "}
                    {localPicks.size} pick{localPicks.size !== 1 ? "s" : ""} selected
                    {isLiveNhlWeekly && !slateLocked && " · Pool locks Saturday 7:00 PM ET"}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {nhlWeeklyAllGames.some((g) => g.status === "in_progress") ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-red-500/10 text-red-400 border-red-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse inline-block" />
                      Live · updates every 30s
                    </span>
                  ) : !nhlWeeklyAllGames.every((g) => g.status === "final") && slateLocked ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-primary/10 text-primary/70 border-primary/20">
                      <Wifi className="w-2.5 h-2.5" />
                      Auto-updates every min
                    </span>
                  ) : null}
                  {slateLocked && (
                    <span className="text-xs font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-muted/20 text-muted-foreground/70 border-border/30">
                      {isLiveNhlWeekly ? "Pool locked · Sat 7 PM ET" : "Slate Locked"}
                    </span>
                  )}
                </div>
              </div>

              {/* Pool ended — full takeover */}
              {nhlWeeklyPoolClosed ? (
                <div className="space-y-5">
                  <div className="flex flex-col items-center justify-center py-10 text-center border border-dashed border-border/50 rounded-lg bg-card/30">
                    <Trophy className="w-16 h-16 text-yellow-500/60 mb-4" />
                    <h3 className="font-bebas text-3xl tracking-widest mb-2 text-muted-foreground/70">POOL ENDED</h3>
                    <p className="text-muted-foreground">Results are final.</p>
                  </div>
                  {leaderboard && leaderboard.entries.length > 0 && (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-5">
                        <p className="text-yellow-400/80 font-bebas text-lg tracking-wider mb-2 uppercase">
                          {leaderboard.entries.filter(e => e.correct === leaderboard!.entries[0].correct).length > 1 ? "Co-Winners" : "Winner"}
                        </p>
                        {leaderboard.entries
                          .filter(e => e.correct === leaderboard!.entries[0].correct)
                          .map(w => (
                            <div key={w.userId} className="flex items-center gap-2 flex-wrap">
                              <span className="text-xl">🏆</span>
                              <MemberNameButton
                                userId={w.userId}
                                sheetExtras={{ subtitle: `${w.correct}/${w.picked} correct` }}
                                className="font-semibold text-foreground text-lg inline"
                              >
                                {w.displayName || w.username}
                              </MemberNameButton>
                              {w.userId === user?.id && <span className="text-xs text-primary/60 font-medium">(you)</span>}
                              <span className="text-muted-foreground text-sm">— {w.correct}/{w.picked} correct</span>
                            </div>
                          ))}
                      </div>
                      <div className="rounded-xl border border-border/40 overflow-hidden">
                        {leaderboard.entries.map((entry, idx) => {
                          const isMe = entry.userId === user?.id;
                          return (
                            <div
                              key={entry.userId}
                              className={cn(
                                "flex items-center gap-3 px-4 py-3 border-b border-border/20 last:border-0",
                                isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
                              )}
                            >
                              <span className={cn("font-bebas text-xl w-7 shrink-0 text-center", idx === 0 ? "text-yellow-400" : idx === 1 ? "text-zinc-300" : idx === 2 ? "text-amber-600" : "text-muted-foreground/40")}>
                                {idx + 1}
                              </span>
                              <span className={cn("flex-1 font-medium truncate min-w-0", isMe ? "text-primary" : "text-foreground")}>
                                <MemberNameButton
                                  userId={entry.userId}
                                  sheetExtras={{ rank: idx + 1, subtitle: `${entry.correct}/${entry.picked} correct` }}
                                  className={cn("inline truncate max-w-full", isMe ? "text-primary" : "text-foreground")}
                                  asChildWrapper
                                >
                                  {entry.displayName || entry.username}
                                </MemberNameButton>
                                {isMe && <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>}
                              </span>
                              <span className="shrink-0 text-right">
                                <span className="font-bebas text-2xl text-green-400">{entry.correct}</span>
                                <span className="font-bebas text-xl text-muted-foreground/40">/{entry.picked}</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Grouped game list: Saturday section then Sunday section */}
                  {nhlWeeklyDays.map((day) => (
                    <div key={day.date} className="space-y-3">
                      <div className="flex items-center gap-2">
                        <h4 className="font-bebas text-lg tracking-wide text-muted-foreground/80 leading-none">
                          {day.label}
                        </h4>
                        <div className="flex-1 h-px bg-border/30" />
                        <span className="text-xs text-muted-foreground/50">
                          {day.games.length} game{day.games.length !== 1 ? "s" : ""}
                        </span>
                      </div>
                      {day.games.length === 0 ? (
                        <p className="text-sm text-muted-foreground/50 px-1 py-4 text-center">No games scheduled.</p>
                      ) : (
                        day.games.map((game, idx) => {
                          const isSundaySlot = day.date === sunDate;
                          const showTiebreakerBadge = isSundaySlot && idx === day.games.length - 1 && needsTiebreaker;
                          return (
                            <GameCard
                              key={game.id}
                              game={game}
                              pickedTeamId={localPicks.get(game.id) ?? game.userPickTeamId ?? null}
                              onPick={(teamId) => { if (!viewingPastPeriod) togglePick(game.id, teamId); }}
                              isTiebreakerGame={showTiebreakerBadge}
                              nhlMobileTriCode
                              showNhlMatchupStats={isNhlPickEm}
                              nhlSeason={nhlStatsSeason}
                            />
                          );
                        })
                      )}
                    </div>
                  ))}

                  {/* Submit bar */}
                  {(isToday || isSandbox) && (openGames.length > 0 || showNhlTiebreakerPrompt) && (
                    <div className="pt-4 flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between border-t border-border/40">
                      <p className="text-sm text-muted-foreground">
                        {showNhlTiebreakerPrompt && openGames.length === 0 ? (
                          <span className="text-yellow-400/80">Add your tiebreaker guess for this week</span>
                        ) : pendingPickCount > 0 ? (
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
                        onClick={handleSubmit}
                        disabled={submitPicks.isPending || (localPicks.size === 0 && !showNhlTiebreakerPrompt)}
                        className="font-bebas text-xl tracking-widest px-8 h-12"
                      >
                        {submitPicks.isPending ? (
                          <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
                        ) : showNhlTiebreakerPrompt && openGames.length === 0 ? (
                          "Save Tiebreaker"
                        ) : (
                          "Submit Picks"
                        )}
                      </Button>
                    </div>
                  )}

                  {/* Missed-week notice — shown after the slate locks if the user never submitted picks */}
                  {slateLocked && myPickCount === 0 && (
                    <div className="flex items-center gap-3 rounded-lg border border-border/40 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
                      <Clock className="w-4 h-4 shrink-0 text-muted-foreground/50" />
                      <span>Picks were not submitted before this week's slate locked.</span>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : mlsWeeklyLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-24 w-full rounded-xl" />
              ))}
            </div>
          ) : mlsWeeklyEmpty ? (
            <div className="space-y-6">
              {showPrevWeekWinnerBanner && prevWeekBannerDates && (
                <PrevWeekPickEmWinnerBanner
                  groups={effectivePrevWeekWinnerGroups}
                  weekStart={prevWeekBannerDates.weekStart}
                  weekEnd={prevWeekBannerDates.weekEnd}
                  periodLabel={prevPeriodLabel}
                  onViewResults={() => setWeekResultsOpen(true)}
                  onViewWinnerPicks={enableWeeklyWinnerPickDetail ? openPrevWeekWinnerPicks : undefined}
                />
              )}
              <div className="text-center py-16 text-muted-foreground">
                <p className="text-lg font-medium">
                  {sport === "championsleague"
                    ? "No Champions League matches available"
                    : sport === "superleague"
                      ? "No Super League fixtures this weekend"
                      : "No games scheduled this week"}
                </p>
                <p className="text-sm mt-1 text-muted-foreground/60">
                  {sport === "championsleague"
                    ? "The next matchday appears here one week before its first kickoff."
                    : sport === "superleague"
                      ? "During international breaks there may be no Fri–Mon slate. Check back when fixtures are posted."
                      : "Check back when the schedule is posted."}
                </p>
              </div>
            </div>
          ) : mlsWeeklyPoolClosed ? (
            <div className="space-y-6">
              {showWeeklyPickEmHistory && (
                <WeeklyPickEmResultsHistory
                  poolId={poolId}
                  sport={sport}
                  showPrizes={showWeeklyPickEmPrizes}
                  variant="chart"
                  onSelectPeriod={openWeekResultsForPeriod}
                />
              )}
              {leaderboard && leaderboard.entries.length > 0 ? (
                <WeeklyPickEmPoolClosedPanel
                  entries={leaderboard.entries}
                  currentUserId={user?.id}
                  cumulativeStandings={
                    (leaderboard as PickEmLeaderboard & { standingsScope?: string }).standingsScope === "pool_cumulative"
                  }
                />
              ) : (
                <WeeklyPickEmPoolClosedPanel entries={[]} currentUserId={user?.id} />
              )}
            </div>
          ) : isMlsWeekly ? (
            <div className="space-y-6">
              {/* Last Week's Winner banner */}
              {showPrevWeekWinnerBanner && prevWeekBannerDates && (
                <PrevWeekPickEmWinnerBanner
                  groups={effectivePrevWeekWinnerGroups}
                  weekStart={prevWeekBannerDates.weekStart}
                  weekEnd={prevWeekBannerDates.weekEnd}
                  periodLabel={prevPeriodLabel}
                  onViewResults={() => setWeekResultsOpen(true)}
                  onViewWinnerPicks={enableWeeklyWinnerPickDetail ? openPrevWeekWinnerPicks : undefined}
                />
              )}

              {/* Static week header — no day-navigation for combined view */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="font-bebas text-2xl text-foreground tracking-wide leading-none">
                    {sport === "championsleague"
                      ? `${(mlsWeekData as any)?.phase?.label ?? "Champions League"}${(mlsWeekData as any)?.phase?.legLabel ? ` - ${(mlsWeekData as any).phase.legLabel}` : ""}`
                      : "This Week"}
                    {mlsWeekData?.weekStart && mlsWeekData.weekEnd && (
                      <span className="ml-2 font-sans text-sm font-normal text-muted-foreground/70 tracking-normal">
                        {new Date(mlsWeekData.weekStart + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                        {" – "}
                        {new Date(mlsWeekData.weekEnd + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                      </span>
                    )}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {mlsWeeklyAllGames.length} game{mlsWeeklyAllGames.length !== 1 ? "s" : ""}
                    {" · "}
                    {localPicks.size} pick{localPicks.size !== 1 ? "s" : ""} selected
                    {pendingPickCount > 0 && (
                      <span className="text-yellow-400/90">
                        {" · "}
                        {pendingPickCount} still need a pick
                      </span>
                    )}
                  </p>
                  {sport === "superleague" && nextPickLockEtLabel && (
                    <p className="text-[11px] text-muted-foreground/80 mt-0.5">
                      Each match locks 5 min before kickoff
                      {pendingPickCount > 0 && (
                        <>
                          {" "}
                          · next unpicked locks around <span className="text-foreground/90">{nextPickLockEtLabel}</span>
                        </>
                      )}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {mlsWeeklyAllGames.some((g) => g.status === "in_progress") ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-red-500/10 text-red-400 border-red-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse inline-block" />
                      Live · updates every min
                    </span>
                  ) : !mlsWeeklyAllGames.every((g) => g.status === "final") && slateLocked ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-primary/10 text-primary/70 border-primary/20">
                      <Wifi className="w-2.5 h-2.5" />
                      Auto-updates every min
                    </span>
                  ) : null}
                  {slateLocked && (
                    <span className="text-xs font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-muted/20 text-muted-foreground/70 border-border/30">
                      Slate Locked
                    </span>
                  )}
                </div>
              </div>

              {/* Day-grouped game list */}
              {mlsWeeklyDays.map((day) => (
                <div key={day.date} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <h4 className="font-bebas text-lg tracking-wide text-muted-foreground/80 leading-none">
                      {day.label}
                    </h4>
                    <div className="flex-1 h-px bg-border/30" />
                    <span className="text-xs text-muted-foreground/50">
                      {day.games.length} game{day.games.length !== 1 ? "s" : ""}
                    </span>
                  </div>
                  {day.games.map((game) => (
                    <Fragment key={game.id}>
                      {sport === "championsleague" && (game as any).phaseLabel && (
                        <p className="text-xs font-semibold uppercase tracking-wider text-primary/70">
                          {(game as any).phaseLabel}{(game as any).legLabel ? ` - ${(game as any).legLabel}` : ""}
                        </p>
                      )}
                      <WcGameCard
                        game={game}
                        pickedOption={(localPicks.get(game.id) ?? game.userPickOption ?? null) as WcPickOption | null}
                        onPick={(opt) => { if (!viewingPastPeriod) togglePick(game.id, opt); }}
                        showHomeAwayLabels={showSoccerHomeAwayLabels}
                        soccerFormSport={sport === "championsleague" ? "championsleague" : undefined}
                      />
                    </Fragment>
                  ))}
                </div>
              ))}

              {/* Submit bar */}
              {openGames.length > 0 && (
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
                    onClick={handleSubmit}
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
            </div>
          ) : isNbaAts ? (
            (slate as { poolNotStarted?: boolean })?.poolNotStarted && poolStartsAt ? (
              <div className="text-center py-16 text-muted-foreground">
                <Clock className="w-12 h-12 mx-auto mb-4 opacity-40" />
                <p className="font-bebas text-2xl tracking-wide text-foreground">
                  Picks open {new Intl.DateTimeFormat("en-US", {
                    timeZone: "UTC",
                    weekday: "long",
                    month: "short",
                    day: "numeric",
                  }).format(new Date(`${poolStartsAt}T12:00:00Z`))}
                </p>
                <p className="text-sm mt-1 max-w-md mx-auto">
                  You&apos;re early — spread lines for that weekend aren&apos;t up yet. Invite your group now; {NBA_WEEKEND_PICKS_OPEN_SENTENCE.toLowerCase()}
                </p>
              </div>
            ) : (
            /* NBA Weekend ATS — shows full Fri/Sat/Sun slate with spread lines */
            <div className="space-y-6">
              {/* Last Week's Winner banner */}
              {showPrevWeekWinnerBanner && prevWeekBannerDates && (
                <PrevWeekPickEmWinnerBanner
                  groups={effectivePrevWeekWinnerGroups}
                  weekStart={prevWeekBannerDates.weekStart}
                  weekEnd={prevWeekBannerDates.weekEnd}
                  onViewResults={() => setWeekResultsOpen(true)}
                  onViewWinnerPicks={enableWeeklyWinnerPickDetail ? openPrevWeekWinnerPicks : undefined}
                />
              )}

              {/* Weekend header */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="font-bebas text-2xl text-foreground tracking-wide leading-none">
                    {nbaAtsRangeLabel || "This week"}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {gamesLoading ? "Loading…" : (
                      <>
                        {nbaAtsLinesReadyCount} line{nbaAtsLinesReadyCount !== 1 ? "s" : ""} ready
                        {" · "}
                        {slate?.games.length ?? 0} on slate
                        {" · "}
                        <span className={nbaAtsAtPickLimit ? "text-yellow-400/90" : undefined}>
                          {localPicks.size === 0
                            ? `Up to ${NBA_ATS_MAX_PICKS} picks`
                            : `${localPicks.size}/${NBA_ATS_MAX_PICKS} picks`}
                        </span>
                        {gamesFetching && !gamesLoading && (
                          <span className="text-muted-foreground/50"> · refreshing…</span>
                        )}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(slate?.games ?? []).some((g) => g.status === "in_progress") && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-red-500/10 text-red-400 border-red-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse inline-block" />
                      Live · updates every min
                    </span>
                  )}
                  {/* Waiting-for-results badge: slate locked but not all games finished yet */}
                  {slateLocked && !(slate?.games ?? []).every((g) => g.status === "final") && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-primary/10 text-primary/70 border-primary/20">
                      <Wifi className="w-2.5 h-2.5" />
                      Auto-updates every min
                    </span>
                  )}
                  {slateLocked && (
                    <span className="text-xs font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-muted/20 text-muted-foreground/70 border-border/30">
                      Slate Locked
                    </span>
                  )}
                </div>
              </div>

              {/* Pool ended — full takeover with leaderboard + graded game cards */}
              {(slate?.poolClosed ?? false) ? (
                <div className="space-y-5">
                  <div className="flex flex-col items-center justify-center py-10 text-center border border-dashed border-border/50 rounded-lg bg-card/30">
                    <Trophy className="w-16 h-16 text-yellow-500/60 mb-4" />
                    <h3 className="font-bebas text-3xl tracking-widest mb-2 text-muted-foreground/70">POOL ENDED</h3>
                    <p className="text-muted-foreground">Results are final.</p>
                  </div>
                  {leaderboard && leaderboard.entries.length > 0 && (() => {
                    const maxCorrect = leaderboard.entries[0]?.correct ?? 0;
                    const topPlayers = leaderboard.entries.filter((e) => e.correct === maxCorrect);
                    const hasPtsData = topPlayers.some((e) => e.tiebreakerPointsDiff != null);

                    let actualWinners = topPlayers;
                    let tiebreakerWasUsed = false;

                    if (hasPtsData && topPlayers.length > 1) {
                      const minDiff = Math.min(
                        ...topPlayers.map((e) => e.tiebreakerPointsDiff ?? Infinity),
                      );
                      const ptsWinners = topPlayers.filter(
                        (e) => (e.tiebreakerPointsDiff ?? Infinity) === minDiff,
                      );
                      tiebreakerWasUsed = ptsWinners.length < topPlayers.length;
                      if (tiebreakerWasUsed) actualWinners = ptsWinners;
                    }

                    return (
                      <div className="space-y-4">
                        <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-5">
                          <p className="text-yellow-400/80 font-bebas text-lg tracking-wider mb-2 uppercase">
                            {actualWinners.length > 1 ? "Co-Winners" : "Winner"}
                          </p>
                          {actualWinners.map(w => (
                            <div key={w.userId} className="flex items-center gap-2 flex-wrap">
                              <span className="text-xl">🏆</span>
                              <span className="font-semibold text-foreground text-lg">{w.displayName || w.username}</span>
                              {w.userId === user?.id && <span className="text-xs text-primary/60 font-medium">(you)</span>}
                              <span className="text-muted-foreground text-sm">— {w.correct}/{w.picked} correct</span>
                            </div>
                          ))}
                        </div>

                        {/* Tiebreaker breakdown — shown only when margin resolved a tied correct count */}
                        {tiebreakerWasUsed && (
                          <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-5 py-4">
                            <p className="text-sky-400/80 font-bebas text-sm tracking-wider mb-3 uppercase">Tiebreaker — Combined Points Guess</p>
                            <div className="space-y-1">
                              {topPlayers
                                .slice()
                                .sort((a, b) => (a.tiebreakerPointsDiff ?? Infinity) - (b.tiebreakerPointsDiff ?? Infinity))
                                .map((e) => {
                                  const isWinner = actualWinners.some((w) => w.userId === e.userId);
                                  return (
                                    <div key={e.userId} className={cn("flex items-center justify-between text-sm", isWinner ? "text-foreground font-medium" : "text-muted-foreground")}>
                                      <span>{e.displayName || e.username}{e.userId === user?.id ? " (you)" : ""}</span>
                                      <span className="font-mono tabular-nums">
                                        guess {e.tiebreakerPointsGuess ?? "—"}
                                        {e.tiebreakerPointsDiff != null ? ` · off by ${e.tiebreakerPointsDiff}` : ""}
                                      </span>
                                    </div>
                                  );
                                })}
                            </div>
                          </div>
                        )}

                        <div className="rounded-xl border border-border/40 overflow-hidden">
                          {leaderboard.entries.map((entry, idx) => {
                            const isMe = entry.userId === user?.id;
                            return (
                              <div
                                key={entry.userId}
                                className={cn(
                                  "flex items-center gap-3 px-4 py-3 border-b border-border/20 last:border-0",
                                  isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
                                )}
                              >
                                <span className={cn("font-bebas text-xl w-7 shrink-0 text-center", idx === 0 ? "text-yellow-400" : idx === 1 ? "text-zinc-300" : idx === 2 ? "text-amber-600" : "text-muted-foreground/40")}>
                                  {idx + 1}
                                </span>
                                <span className={cn("flex-1 font-medium truncate min-w-0", isMe ? "text-primary" : "text-foreground")}>
                                  <MemberNameButton
                                    userId={entry.userId}
                                    sheetExtras={{ rank: idx + 1, subtitle: `${entry.correct}/${entry.picked} correct` }}
                                    className={cn("inline truncate max-w-full", isMe ? "text-primary" : "text-foreground")}
                                    asChildWrapper
                                  >
                                    {entry.displayName || entry.username}
                                  </MemberNameButton>
                                  {isMe && <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>}
                                </span>
                                <span className="shrink-0 text-right">
                                  {tiebreakerWasUsed && entry.correct === maxCorrect && entry.tiebreakerPointsGuess != null && (
                                    <span className="font-mono text-xs text-sky-400/70 mr-2 tabular-nums">
                                      TB {entry.tiebreakerPointsGuess}
                                    </span>
                                  )}
                                  <span className="font-bebas text-2xl text-green-400">{entry.correct}</span>
                                  <span className="font-bebas text-xl text-muted-foreground/40">/{entry.picked}</span>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                  {/* Graded game cards — each shows final margin vs spread */}
                  {nbaAtsDaysGrouped.length > 0 && (
                    <div className="space-y-6">
                      <h4 className="font-bebas text-lg tracking-wide text-muted-foreground/80">Game Results</h4>
                      {nbaAtsDaysGrouped.map((day) => (
                        <div key={day.date} className="space-y-3">
                          <div className="flex items-center gap-2">
                            <h5 className="font-bebas text-lg tracking-wide text-muted-foreground/80 leading-none">
                              {day.label}
                            </h5>
                            <div className="flex-1 h-px bg-border/30" />
                            <span className="text-xs text-muted-foreground/50">
                              {day.games.length} game{day.games.length !== 1 ? "s" : ""}
                            </span>
                          </div>
                          {day.games.map((game) => (
                            <AtsGameCard
                              key={game.id}
                              game={game}
                              pickedTeamId={game.userPickTeamId ?? null}
                              onPick={() => {}}
                            />
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : gamesLoading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}
                </div>
              ) : !slate?.games.length ? (
                <div className="text-center py-16 text-muted-foreground">
                  <Trophy className="w-12 h-12 mx-auto mb-4 opacity-30" />
                  <p className="font-bebas text-2xl tracking-wide">No games this weekend</p>
                  <p className="text-sm mt-1">Check back when the Fri–Sun NBA schedule is posted.</p>
                </div>
              ) : (
                <>
                  {/* Spread-pending notice: shown when at least one game has no line set yet */}
                  {nbaAtsWaitingDaysGrouped.length > 0 && !slateLocked && (
                    <div className="flex items-start gap-2 px-4 py-3 rounded-xl border border-yellow-500/30 bg-yellow-500/8">
                      <span className="text-yellow-400 text-sm mt-0.5">⚡</span>
                      <p className="text-sm text-yellow-200/80">
                        Spread lines appear when ESPN posts them (often Wed–Fri). Pick up to {NBA_ATS_MAX_PICKS} games once a line is in — check back; this page refreshes automatically.
                      </p>
                    </div>
                  )}
                  {nbaAtsAtPickLimit && !slateLocked && (
                    <div className="flex items-start gap-2 px-4 py-3 rounded-xl border border-primary/25 bg-primary/5">
                      <span className="text-primary text-sm mt-0.5">12</span>
                      <p className="text-sm text-muted-foreground">
                        You&apos;ve hit the {NBA_ATS_MAX_PICKS}-pick cap. Deselect a game to swap in another.
                      </p>
                    </div>
                  )}
                  <div className="space-y-6">
                    {nbaAtsReadyDaysGrouped.map((day) => (
                      <div key={day.date} className="space-y-3">
                        <div className="flex items-center gap-2">
                          <h4 className="font-bebas text-lg tracking-wide text-muted-foreground/80 leading-none">
                            {day.label}
                          </h4>
                          <div className="flex-1 h-px bg-border/30" />
                          <span className="text-xs text-muted-foreground/50">
                            {day.games.length} game{day.games.length !== 1 ? "s" : ""}
                          </span>
                        </div>
                        {day.games.map((game) => (
                          <AtsGameCard
                            key={game.id}
                            game={game}
                            pickedTeamId={localPicks.get(game.id) ?? game.userPickTeamId ?? null}
                            selectionBlocked={nbaAtsAtPickLimit}
                            onPick={(teamId) => togglePick(game.id, teamId)}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                  {nbaAtsWaitingDaysGrouped.length > 0 && (
                    <Collapsible open={nbaAtsWaitingOpen} onOpenChange={setNbaAtsWaitingOpen}>
                      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 rounded-xl border border-border/40 bg-muted/20 px-4 py-3 text-left hover:bg-muted/30 transition-colors">
                        <span className="text-sm font-medium text-muted-foreground">
                          Waiting on ESPN lines (
                          {nbaAtsWaitingDaysGrouped.reduce((n, d) => n + d.games.length, 0)} games)
                        </span>
                        <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground transition-transform", nbaAtsWaitingOpen && "rotate-180")} />
                      </CollapsibleTrigger>
                      <CollapsibleContent className="pt-4 space-y-6">
                        {nbaAtsWaitingDaysGrouped.map((day) => (
                          <div key={day.date} className="space-y-3">
                            <div className="flex items-center gap-2">
                              <h4 className="font-bebas text-lg tracking-wide text-muted-foreground/60 leading-none">
                                {day.label}
                              </h4>
                              <div className="flex-1 h-px bg-border/20" />
                            </div>
                            {day.games.map((game) => (
                              <AtsGameCard
                                key={game.id}
                                game={game}
                                pickedTeamId={localPicks.get(game.id) ?? game.userPickTeamId ?? null}
                                onPick={(teamId) => togglePick(game.id, teamId)}
                              />
                            ))}
                          </div>
                        ))}
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                  {(openGames.length > 0 || showNbaAtsTiebreakerPrompt) && (
                    <div className="pt-4 flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between border-t border-border/40">
                      <p className="text-sm text-muted-foreground">
                        {showNbaAtsTiebreakerPrompt && openGames.length === 0 ? (
                          <span className="text-yellow-400/80">Add your tiebreaker guess for this weekend</span>
                        ) : localPicks.size === 0 && nbaAtsLinesReadyCount === 0 ? (
                          <span className="text-muted-foreground/80">
                            Up to {NBA_ATS_MAX_PICKS} picks when ESPN posts lines
                          </span>
                        ) : localPicks.size === 0 ? (
                          <span className="text-muted-foreground">
                            Up to {NBA_ATS_MAX_PICKS} picks
                            <span className="text-muted-foreground/70">
                              {" "}· {nbaAtsLinesReadyCount} line{nbaAtsLinesReadyCount !== 1 ? "s" : ""} ready
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            {localPicks.size}/{NBA_ATS_MAX_PICKS} picks selected
                            {nbaAtsLinesReadyCount > 0 && (
                              <span className="text-muted-foreground/70">
                                {" "}· {nbaAtsLinesReadyCount} line{nbaAtsLinesReadyCount !== 1 ? "s" : ""} ready
                              </span>
                            )}
                            {nbaAtsWaitingDaysGrouped.length > 0 && localPicks.size < NBA_ATS_MAX_PICKS && (
                              <span className="block text-xs text-muted-foreground/65 mt-1 max-w-md leading-snug">
                                Save anytime — you don&apos;t need all {NBA_ATS_MAX_PICKS} on one day. More games unlock when ESPN posts lines (see below).
                              </span>
                            )}
                          </span>
                        )}
                      </p>
                      <Button
                        onClick={handleSubmit}
                        disabled={submitPicks.isPending || (localPicks.size === 0 && !showNbaAtsTiebreakerPrompt)}
                        className="font-bebas text-xl tracking-widest px-8 h-12"
                      >
                        {submitPicks.isPending ? (
                          <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
                        ) : showNbaAtsTiebreakerPrompt && openGames.length === 0 ? (
                          "Save Tiebreaker"
                        ) : nbaAtsWaitingDaysGrouped.length > 0 && localPicks.size < NBA_ATS_MAX_PICKS ? (
                          "Save Picks"
                        ) : (
                          "Submit Picks"
                        )}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
            )
          ) : gamesLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-24 w-full rounded-xl" />
              ))}
            </div>
          ) : (slate as { poolNotStarted?: boolean })?.poolNotStarted && poolStartsAt ? (
            <div className="text-center py-16 text-muted-foreground">
              <Clock className="w-12 h-12 mx-auto mb-4 opacity-40" />
              <p className="font-bebas text-2xl tracking-wide text-foreground">
                Picks open {new Intl.DateTimeFormat("en-US", {
                  timeZone: "UTC",
                  weekday: "long",
                  month: "short",
                  day: "numeric",
                }).format(new Date(`${poolStartsAt}T12:00:00Z`))}
              </p>
              <p className="text-sm mt-1 max-w-md mx-auto">
                {isNbaAts
                  ? `This pool is ready for members. ${NBA_WEEKEND_PICKS_OPEN_SENTENCE} Lines stay locked once set.`
                  : "This pool is open for invites. Picks will open automatically when the week begins."}
              </p>
            </div>
          ) : !slate || slate.games.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Trophy className="w-12 h-12 mx-auto mb-4 opacity-30" />
              <p className="font-bebas text-2xl tracking-wide">No games today</p>
              <p className="text-sm mt-1">Check back when the schedule is posted.</p>
              <button
                onClick={() => setSelectedDate((d) => offsetDate(d, -1))}
                className="mt-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Yesterday
              </button>
            </div>
          ) : (
            <div className="space-y-6">

              {/* Tiebreaker banner — MLB/NHL Weekly, last day (Sunday) only */}
              {isLastDayOfWeek && !slateLocked && (
                <div className="flex items-start gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/8 px-4 py-3">
                  <Shuffle className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-yellow-200 leading-snug">
                      Final day of the week — tiebreaker required
                    </p>
                    <p className="text-xs text-yellow-400/70 mt-0.5 leading-snug">
                      {isNhl
                        ? "When you submit today you'll be asked to guess combined shots on goal and penalty minutes for the weekend's latest-starting game. Shots difference decides first; penalty minutes only break a shots-difference tie."
                        : "When you submit today you'll be asked for combined runs scored on the last game of today's slate."}
                    </p>
                  </div>
                </div>
              )}

              {/* Last Week's Winner banner (weekly pools only) */}
              {isWeekly && showPrevWeekWinnerBanner && prevWeekBannerDates && (
                <PrevWeekPickEmWinnerBanner
                  groups={effectivePrevWeekWinnerGroups}
                  weekStart={prevWeekBannerDates.weekStart}
                  weekEnd={prevWeekBannerDates.weekEnd}
                  onViewResults={() => setWeekResultsOpen(true)}
                  onViewWinnerPicks={enableWeeklyWinnerPickDetail ? openPrevWeekWinnerPicks : undefined}
                />
              )}

              {/* Yesterday's Winner banner */}
              {isToday && yesterdayWinner?.hasResults && yesterdayWinner.winners.length > 0 && (
                <div className="flex items-center gap-3 rounded-xl border border-yellow-500/25 bg-yellow-500/8 px-4 py-3">
                  <Trophy className="w-4 h-4 text-yellow-400 shrink-0" />
                  <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-yellow-200">
                      Yesterday&apos;s Winner{yesterdayWinner.winners.length > 1 ? "s" : ""}:
                    </span>
                    <span className="text-sm text-yellow-300">
                      {yesterdayWinner.winners.map((w) => w.displayName || w.username).join(" & ")}
                    </span>
                    <span className="text-yellow-500/50 text-xs">·</span>
                    <span className="text-sm text-yellow-400/70">
                      {yesterdayWinner.winners[0].correct}/{yesterdayWinner.winners[0].total} correct
                    </span>
                    {yesterdayWinner.winners[0].prizeWon != null && (
                      <>
                        <span className="text-yellow-500/50 text-xs">·</span>
                        <span className="text-sm font-semibold text-yellow-300">${yesterdayWinner.winners[0].prizeWon}</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setResultsModalDate(yesterdayDate)}
                    className="text-xs font-medium text-yellow-400/70 hover:text-yellow-300 transition-colors shrink-0 whitespace-nowrap"
                  >
                    View Results →
                  </button>
                </div>
              )}

              {/* Date header with navigation */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedDate((d) => offsetDate(d, -1))}
                    className="p-1.5 rounded-lg border border-border/40 bg-muted/20 hover:bg-muted/40 transition-colors text-muted-foreground hover:text-foreground shrink-0"
                    aria-label="Previous day"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div>
                    <h3 className="font-bebas text-2xl text-foreground tracking-wide leading-none">
                      {slate.label}
                      {isToday && <span className="ml-2 text-sm font-sans font-normal text-primary/50 tracking-normal normal-case">Today</span>}
                    </h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {slate.games.length} game{slate.games.length !== 1 ? "s" : ""}
                      {isToday && <> · {localPicks.size} pick{localPicks.size !== 1 ? "s" : ""} selected</>}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedDate((d) => offsetDate(d, 1))}
                    disabled={isToday}
                    className={cn(
                      "p-1.5 rounded-lg border transition-colors shrink-0",
                      isToday
                        ? "border-border/15 text-muted-foreground/20 cursor-not-allowed bg-transparent"
                        : "border-border/40 bg-muted/20 hover:bg-muted/40 text-muted-foreground hover:text-foreground",
                    )}
                    aria-label="Next day"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {slate.games.some((g) => g.status === "in_progress") ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-red-500/10 text-red-400 border-red-500/30">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse inline-block" />
                      Live · updates every 30s
                    </span>
                  ) : !slate.games.every((g) => g.status === "final") && slate.deadlinePassed ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-primary/10 text-primary/70 border-primary/20">
                      {gamesFetching ? (
                        <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                      ) : (
                        <Wifi className="w-2.5 h-2.5" />
                      )}
                      Auto-updates every min
                    </span>
                  ) : null}
                  {slate.deadlinePassed && (
                    <span className="text-xs font-bold uppercase tracking-widest px-2 py-1 rounded-full border bg-muted/20 text-muted-foreground/70 border-border/30">
                      Slate Locked
                    </span>
                  )}
                </div>
              </div>

              {/* Pool ended — full takeover replaces slate for non-recurring pools */}
              {slate.poolClosed ? (
                <div className="space-y-5">
                  {/* Header banner */}
                  <div className="flex flex-col items-center justify-center py-10 text-center border border-dashed border-border/50 rounded-lg bg-card/30">
                    <Trophy className="w-16 h-16 text-yellow-500/60 mb-4" />
                    <h3 className="font-bebas text-3xl tracking-widest mb-2 text-muted-foreground/70">POOL ENDED</h3>
                    <p className="text-muted-foreground">Results are final.</p>
                  </div>
                  {/* Final results — shown once leaderboard data loads */}
                  {leaderboard && leaderboard.entries.length > 0 && (
                    <div className="space-y-4">
                      {/* Winner(s) banner */}
                      <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-5">
                        <p className="text-yellow-400/80 font-bebas text-lg tracking-wider mb-2 uppercase">
                          {leaderboard.entries.filter(e => e.correct === leaderboard.entries[0].correct).length > 1
                            ? "Co-Winners"
                            : "Winner"}
                        </p>
                        {leaderboard.entries
                          .filter(e => e.correct === leaderboard.entries[0].correct)
                          .map(w => (
                            <div key={w.userId} className="flex items-center gap-2 flex-wrap">
                              <span className="text-xl">🏆</span>
                              <span className="font-semibold text-foreground text-lg">
                                {w.displayName || w.username}
                              </span>
                              {w.userId === user?.id && (
                                <span className="text-xs text-primary/60 font-medium">(you)</span>
                              )}
                              <span className="text-muted-foreground text-sm">
                                — {w.correct}/{w.picked} correct
                              </span>
                            </div>
                          ))}
                        {(entryFee == null || entryFee === 0) && (
                          <span className="inline-block mt-2 px-3 py-1 text-xs font-bold uppercase tracking-widest rounded-full border border-yellow-500/40 text-yellow-400 bg-yellow-500/10">
                            Free Pool
                          </span>
                        )}
                      </div>
                      {/* Full ranked results list */}
                      <div className="rounded-xl border border-border/40 overflow-hidden">
                        {leaderboard.entries.map((entry, idx) => {
                          const isMe = entry.userId === user?.id;
                          return (
                            <div
                              key={entry.userId}
                              className={cn(
                                "flex items-center gap-3 px-4 py-3 border-b border-border/20 last:border-0",
                                isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
                              )}
                            >
                              <span className={cn(
                                "font-bebas text-xl w-7 shrink-0 text-center",
                                idx === 0 ? "text-yellow-400" : idx === 1 ? "text-zinc-300" : idx === 2 ? "text-amber-600" : "text-muted-foreground/40",
                              )}>
                                {idx + 1}
                              </span>
                              <span className={cn("flex-1 font-medium truncate", isMe ? "text-primary" : "text-foreground")}>
                                {entry.displayName || entry.username}
                                {isMe && (
                                  <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>
                                )}
                              </span>
                              <span className="shrink-0 text-right">
                                <span className="font-bebas text-2xl text-green-400">{entry.correct}</span>
                                <span className="font-bebas text-xl text-muted-foreground/40">/{entry.picked}</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* All games in original scheduled-time order — never reorganised */
                <div className="space-y-3">
                  {slate.games.map((game, idx) => {
                    const showTiebreakerBadge = (game.isTiebreakerGame ?? false) && needsTiebreaker;
                    const slug = game.leagueSlug;
                    return (
                      <div key={game.id}>
                        {is3way ? (
                          <WcGameCard
                            game={game}
                            pickedOption={(localPicks.get(game.id) ?? game.userPickOption ?? null) as WcPickOption | null}
                            onPick={(opt) => togglePick(game.id, opt)}
                            showHomeAwayLabels={showSoccerHomeAwayLabels}
                            soccerFormSport={sport === "championsleague" ? "championsleague" : undefined}
                          />
                        ) : (
                          <GameCard
                            game={game}
                            pickedTeamId={localPicks.get(game.id) ?? game.userPickTeamId ?? null}
                            onPick={(teamId) => togglePick(game.id, teamId)}
                            isTiebreakerGame={showTiebreakerBadge}
                            nhlMobileTriCode={sport === "nhl"}
                            showNflMatchupStats={isNflPickEm}
                            nflSeason={nflStatsSeason}
                            showNbaMatchupStats={isNbaPickEm}
                            nbaSeason={nbaStatsSeason}
                            showNhlMatchupStats={isNhlPickEm}
                            nhlSeason={nhlStatsSeason}
                          />
                        )}
                        {sport === "superleague" && slug && (
                          <div className="flex justify-center mt-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setLineupGame({
                                  gameId: game.id,
                                  leagueSlug: slug,
                                  awayAbbr: game.awayTeam.abbreviation,
                                  homeAbbr: game.homeTeam.abbreviation,
                                })
                              }
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground/60 hover:text-primary/80 transition-colors px-3 py-1 rounded-full border border-border/30 bg-muted/20 hover:bg-muted/40"
                            >
                              <Users className="w-3 h-3" />
                              Lineups
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {(isToday || isSandbox) && openGames.length > 0 && !slate.poolClosed && (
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
                    onClick={handleSubmit}
                    disabled={submitPicks.isPending || localPicks.size === 0}
                    className="font-bebas text-xl tracking-widest px-8 h-12"
                  >
                    {submitPicks.isPending ? (
                      <>
                        <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…
                      </>
                    ) : (
                      "Submit Picks"
                    )}
                  </Button>
                </div>
              )}
            </div>
          )}
          </div>
        </TabsContent>

        {/* ── Leaderboard (simple standings) ── */}
        <TabsContent value="leaderboard" className="m-0 focus-visible:outline-none">
          {showWeeklyPickEmHistory && (
            <WeeklyPickEmResultsHistory
              poolId={poolId}
              sport={sport}
              showPrizes={showWeeklyPickEmPrizes}
              onSelectPeriod={(key) => {
                setSoccerLbScope("period");
                setSelectedPeriodStart(key);
              }}
            />
          )}
          {isNbaAts && isRecurring && nbaAtsPeriodResults.length > 0 && (
            <div className="mb-4">
              <CrazyEightsPeriodResults results={nbaAtsPeriodResults} />
            </div>
          )}
          {poolEndedSoccerWeekly && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70 mr-1">
                Standings
              </span>
              <Button
                type="button"
                size="sm"
                variant={soccerLbScope === "season" ? "default" : "outline"}
                className="font-bebas text-sm tracking-wider h-8"
                onClick={() => setSoccerLbScope("season")}
              >
                Whole season
              </Button>
              <Button
                type="button"
                size="sm"
                variant={soccerLbScope === "period" ? "default" : "outline"}
                className="font-bebas text-sm tracking-wider h-8"
                onClick={() => setSoccerLbScope("period")}
              >
                {sport === "superleague" ? "This weekend" : "This week"}
              </Button>
            </div>
          )}
          {lbLoading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : !leaderboard || leaderboardEntriesForDisplay.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Trophy className="w-12 h-12 mx-auto mb-4 opacity-30" />
              <p className="font-bebas text-2xl tracking-wide">
                {sport === "championsleague" && championsLbScope === "tournament"
                  ? "No tournament picks yet"
                  : isWeekly
                    ? "No picks yet this week"
                    : is3way
                      ? "No picks yet"
                      : "No picks yet today"}
              </p>
              <p className="text-sm mt-1">Make picks to appear on the leaderboard.</p>
            </div>
          ) : poolEndedSoccerWeekly
            && soccerLbScope === "season"
            && (leaderboard as PickEmLeaderboard & { standingsScope?: string }).standingsScope
              === "pool_cumulative"
            && leaderboard.entries.length > 0 ? (
            <PickEmCompactStandings
              title="Season standings"
              subtitle="Total correct picks across every weekend this pool played."
              entries={leaderboard.entries}
              currentUserId={user?.id ?? null}
            />
          ) : (isWeekly || isMlsWeekly) && leaderboard.weekStart && leaderboard.weekEnd ? (
            <div className="space-y-4">
              {sport === "championsleague" && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70 mr-1">
                    Leaderboard
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={championsLbScope === "matchday" ? "default" : "outline"}
                    className="font-bebas text-sm tracking-wider h-8"
                    onClick={() => setChampionsLbScope("matchday")}
                  >
                    This matchday
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={championsLbScope === "tournament" ? "default" : "outline"}
                    className="font-bebas text-sm tracking-wider h-8"
                    onClick={() => setChampionsLbScope("tournament")}
                  >
                    Tournament
                  </Button>
                </div>
              )}
              {sport === "championsleague" && championsLbScope === "tournament" ? (
                <PickEmCompactStandings
                  title="Tournament standings"
                  subtitle="Total correct picks across the whole Champions League season — this order decides the season prize after the Final."
                  entries={leaderboardEntriesForDisplay}
                  currentUserId={user?.id ?? null}
                />
              ) : (
              <WeeklyLeaderboard
                poolId={poolId}
                entries={leaderboard.entries}
                currentUserId={user?.id ?? null}
                weekStart={leaderboard.weekStart}
                weekEnd={leaderboard.weekEnd}
                weekNumber={poolDetail?.currentWeek ?? 1}
                enableWeekPickModal={enableWeeklyWinnerPickDetail}
                isNbaAts={isNbaAts}
                isSuperLeague={sport === "superleague"}
                showTiebreakerColumn={(isNhl && isWeekly) || isNbaAts}
                tiebreakerSport={isNbaAts ? "nba" : "nhl"}
                tiebreakerColumnHeader={(leaderboard as { tiebreakerColumnHeader?: string }).tiebreakerColumnHeader ?? null}
                tiebreakerActualShotsOnGoal={leaderboard.tiebreakerActualShotsOnGoal ?? null}
                tiebreakerActualPoints={(leaderboard as { tiebreakerActualPoints?: number }).tiebreakerActualPoints ?? null}
                tiebreakerMatchup={(leaderboard as { tiebreakerMatchup?: TiebreakerMatchupGame }).tiebreakerMatchup ?? null}
              />
              )}
              {isMlb && leaderboard.entries.some((e) => e.tiebreakerRunsGuess != null) && (
                <PickEmTiebreakerCard
                  sport="mlb"
                  actualRuns={leaderboard.tiebreakerActualRuns ?? null}
                  tiedPlayers={leaderboard.entries
                    .filter((e) => e.tiebreakerRunsGuess != null)
                    .map((e) => ({
                      userId: e.userId,
                      username: e.username,
                      displayName: e.displayName ?? null,
                      tiebreakerRunsGuess: e.tiebreakerRunsGuess ?? null,
                      tiebreakerRunsDiff: e.tiebreakerRunsDiff ?? null,
                    }))}
                />
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bebas text-2xl tracking-wide text-foreground">
                  {isWc
                    ? leaderboard?.phase === "group_stage" ? "Group Stage Standings"
                      : leaderboard?.phase === "knockout_stage" ? "Knockout Stage Standings"
                      : "Overall Standings"
                    : sport === "intl" ? "Overall Standings"
                    : "Today's Standings"}
                </h3>
                <span className="text-xs text-muted-foreground">
                  {leaderboard.entries.length} player{leaderboard.entries.length !== 1 ? "s" : ""}
                </span>
              </div>
              <div className="rounded-xl border border-border/40 overflow-hidden">
                {leaderboard.entries.map((entry, idx) => {
                  const isMe = entry.userId === user?.id;
                  const denominator = entry.picked;
                  const pct =
                    denominator > 0
                      ? Math.round((entry.correct / denominator) * 100)
                      : null;
                  return (
                    <div
                      key={entry.userId}
                      className={cn(
                        "flex items-center gap-3 px-4 py-3.5 border-b border-border/20 last:border-0",
                        isMe ? "bg-primary/5" : idx % 2 === 0 ? "bg-transparent" : "bg-muted/[0.03]",
                      )}
                    >
                      <span
                        className={cn(
                          "font-bebas text-xl w-7 shrink-0 text-center",
                          entry.rank === 1
                            ? "text-yellow-400"
                            : entry.rank === 2
                              ? "text-zinc-300"
                              : entry.rank === 3
                                ? "text-amber-600"
                                : "text-muted-foreground/40",
                        )}
                      >
                        {entry.rank}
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
                            style={{ width: `${pct ?? 0}%` }}
                          />
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-bebas text-2xl text-green-400">{entry.correct}</span>
                        <span className="font-bebas text-xl text-muted-foreground/40">
                          /{denominator}
                        </span>
                        {pct !== null && (
                          <span className="ml-2 text-xs font-mono text-muted-foreground/60">
                            {pct}%
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* MLB daily tiebreaker card */}
              {isMlb && !isWeekly && leaderboard.entries.some((e) => e.tiebreakerRunsGuess != null) && (
                <PickEmTiebreakerCard
                  actualRuns={leaderboard.tiebreakerActualRuns ?? null}
                  tiedPlayers={leaderboard.entries
                    .filter((e) => e.tiebreakerRunsGuess != null)
                    .map((e) => ({
                      userId: e.userId,
                      username: e.username,
                      displayName: e.displayName ?? null,
                      tiebreakerRunsGuess: e.tiebreakerRunsGuess ?? null,
                      tiebreakerRunsDiff: e.tiebreakerRunsDiff ?? null,
                    }))}
                />
              )}
            </div>
          )}
        </TabsContent>

        {/* ── Weekly Grid ── */}
        <TabsContent value="grid" className="m-0 focus-visible:outline-none">
          {lbLoading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-lg" />
              ))}
            </div>
          ) : !leaderboard || leaderboard.entries.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <LayoutGrid className="w-12 h-12 mx-auto mb-4 opacity-30" />
              <p className="font-bebas text-2xl tracking-wide">{is3way ? "No picks yet" : "No picks yet today"}</p>
              <p className="text-sm mt-1">Submit picks to see the grid.</p>
            </div>
          ) : (
            <PicksGrid
              games={leaderboard.games}
              entries={leaderboard.entries}
              currentUserId={user?.id ?? null}
              week={leaderboard.week}
              isWc={is3way}
              phase={leaderboard.phase}
              showHomeAwayLabels={showSoccerHomeAwayLabels}
              pickRevealPool={pickRevealPool}
            />
          )}
        </TabsContent>

        {!isWc && (
          <TabsContent value="live" className="m-0 focus-visible:outline-none">
            {isNhlWeekly ? (
              <PickEmLiveBoard
                periodLabel={isNhlWeeklyRecurring ? "Weekend" : `Week ${leaderboard?.week ?? ""}`}
                games={nhlLiveBoardGames}
                entries={leaderboard?.entries ?? []}
                currentUserId={user?.id ?? null}
                accent="nhl"
                isLoading={lbLoading}
                dataUpdatedAt={lbDataUpdatedAt}
                isFetching={lbFetching}
                pickRevealPool={pickRevealPool}
              />
            ) : isNbaAts ? (
              <PickEmLiveBoard
                periodLabel={nbaAtsRangeLabel || "Weekend"}
                games={nbaAtsLiveBoardGames}
                entries={leaderboard?.entries ?? []}
                currentUserId={user?.id ?? null}
                scoringMode="ats"
                gamesScopeLabel="Submitted picks"
                isLoading={lbLoading || gamesLoading}
                dataUpdatedAt={lbDataUpdatedAt}
                isFetching={lbFetching || gamesFetching}
                pickRevealPool={pickRevealPool}
              />
            ) : isMlsWeekly ? (
              <PickEmLiveBoard
                periodLabel={soccerLivePeriodLabel}
                games={soccerWeeklyLiveBoardGames}
                entries={leaderboard?.entries ?? []}
                currentUserId={user?.id ?? null}
                scoringMode="three_way"
                gamesScopeLabel="Full slate"
                isLoading={lbLoading || mlsWeeklyLoading}
                dataUpdatedAt={lbDataUpdatedAt}
                isFetching={lbFetching}
              />
            ) : (
              <PoolLivePlaceholder gridTabLabel={pickEmGridTabLabel} />
            )}
          </TabsContent>
        )}

        {isCommissioner && (
          <TabsContent value="commissioner" className="m-0 focus-visible:outline-none">
            <div className="max-w-lg space-y-6">
              <PoolSetupSummary poolId={poolId} />

              {isRecurringWeeklyPickEm && commissionerPayoutResults && (
                <CommissionerWeeklyPickEmPayouts
                  groups={commissionerPayoutWinnerGroups}
                  weekStart={commissionerPayoutResults.weekStart}
                  weekEnd={commissionerPayoutResults.weekEnd}
                  periodLabel={commissionerPayoutPeriodLabel}
                  hasResults={commissionerPayoutResults.hasResults}
                  viewingSelectedPeriod={viewingPastPeriod}
                  onViewResults={() => {
                    setWeekResultsInitialWeek(commissionerPayoutWeekNumber ?? undefined);
                    setWeekResultsOpen(true);
                  }}
                />
              )}

              {isRecurringWeeklyPickEm &&
                poolDetail?.entryFee != null &&
                poolDetail.entryFee > 0 &&
                poolDetail.poolType === "pickem" && (
                  <CommissionerWeeklyPickEmBalances poolId={poolId} />
                )}

              {!isRecurring &&
                isMlsWeekly &&
                poolDetail?.entryFee != null &&
                poolDetail.entryFee > 0 &&
                poolDetail.poolType === "pickem" && (
                  <CommissionerWeeklyPickEmBalances
                    poolId={poolId}
                    title={
                      sport === "championsleague"
                        ? "Tournament balance sheet"
                        : "Final balance sheet"
                    }
                  />
                )}

              {sport === "championsleague" &&
                pickFrequency === "weekly" &&
                isRecurring &&
                poolDetail?.entryFee != null &&
                poolDetail.entryFee > 0 &&
                poolDetail.poolType === "pickem" && (
                  <CommissionerWeeklyPickEmBalances
                    poolId={poolId}
                    title="Tournament balance sheet"
                  />
                )}

              {isWeekly &&
                !isRecurring &&
                !isWc &&
                sport !== "championsleague" &&
                !isMlsWeekly &&
                poolDetail?.entryFee != null &&
                poolDetail.entryFee > 0 &&
                poolDetail.poolType === "pickem" && (
                  <CommissionerWeeklyPickEmBalances
                    poolId={poolId}
                    title="Contest balance sheet"
                  />
                )}

              {isNbaAts &&
                poolDetail?.entryFee != null &&
                poolDetail.entryFee > 0 && (
                  <CommissionerWeeklyPickEmBalances
                    poolId={poolId}
                    apiSegment="nba-ats"
                    title="Weekend balance sheet"
                  />
                )}

              <div>
                <h3 className="font-bebas text-2xl tracking-wide mb-1">Commissioner Tools</h3>
                <p className="text-sm text-muted-foreground">
                  Manage your pool and grade completed games.
                </p>
              </div>

              <BroadcastEmailDialog poolId={poolId} sport={sport} poolType={poolDetail?.poolType} />

              {/* Invite Code */}
              <div className="rounded-xl border border-primary/30 bg-card/60 overflow-hidden relative">
                <div className="absolute right-0 top-0 bottom-0 w-24 bg-[radial-gradient(ellipse_at_right,rgba(30,144,255,0.08),transparent)] pointer-events-none" />
                <div className="p-6 space-y-4">
                  <div>
                    <h4 className="font-bebas text-2xl tracking-wide text-primary mb-0.5">
                      Invite Code
                    </h4>
                    <p className="text-sm text-muted-foreground">
                      Share this code to let players join the pool.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                    <div className="bg-background border border-primary/20 px-8 py-4 rounded-md font-mono text-3xl tracking-widest text-foreground font-bold">
                      {inviteCode}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="lg" onClick={copyInvite} className="font-bebas text-xl tracking-wider">
                        <Copy className="w-5 h-5 mr-2" /> Copy Code
                      </Button>
                      <Button
                        size="lg"
                        variant="outline"
                        className="font-bebas text-xl tracking-wider border-primary/30 hover:bg-primary/10 hover:border-primary/50"
                        onClick={() => {
                          navigator.clipboard.writeText(`${window.location.origin}/join/${inviteCode}`);
                          toast({ title: "Invite link copied!", description: "Share it with anyone to let them join." });
                        }}
                      >
                        <Copy className="w-5 h-5 mr-2" /> Copy Invite Link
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
                  onClick={() => updatePool.mutate({ poolId, data: { name: settingsName, description: settingsDesc } } as any)}
                  disabled={updatePool.isPending}
                  className="font-bebas text-lg tracking-wider"
                >
                  {updatePool.isPending ? "Saving…" : "Save Settings"}
                </Button>
              </div>

              {(isMlb || isNhl || isNbaAts) && user?.role === "admin" && (
                <PickEmSandboxPanel poolId={poolId} />
              )}

              {/* ATS: commissioner spread-line entry */}
              {isNbaAts && user?.role === "admin" && (
                <AtsCommissionerSpreads poolId={poolId} games={slate?.games ?? []} />
              )}

              {/* Stop Recurring — MLB Daily and MLB/NHL Weekly pick-em pools */}
              {(pickFrequency === "daily" || pickFrequency === "weekly") && (
                isRecurring ? (
                  <Card className="border-destructive/30 bg-[linear-gradient(145deg,rgba(220,38,38,0.05)_0%,rgba(10,14,26,1)_100%)]">
                    <CardHeader>
                      <CardTitle className="font-bebas text-2xl tracking-wide text-destructive flex items-center gap-2">
                        <OctagonX className="w-5 h-5" /> End Recurring Pool
                      </CardTitle>
                      <CardDescription className="text-muted-foreground/80">
                        {pickFrequency === "weekly"
                          ? "Stop this pool from auto-generating new weeks. The current week will complete normally, then the pool closes."
                          : "Stop this pool from auto-generating new days. The current day will complete normally, then the pool closes."}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <AlertDialog open={confirmRecurringOpen} onOpenChange={setConfirmRecurringOpen}>
                        <AlertDialogTrigger asChild>
                          <Button variant="destructive" className="w-full font-bebas text-xl tracking-wider h-12">
                            <OctagonX className="w-5 h-5 mr-2" /> End Recurring Pool
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>End Recurring Pool?</AlertDialogTitle>
                            <AlertDialogDescription>
                              {pickFrequency === "weekly"
                                ? "This pool will finish this week's results normally, then stop generating new weeks. This cannot be undone."
                                : "This pool will finish today's results normally, then stop generating new days. This cannot be undone."}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 font-bebas text-xl tracking-wider"
                              disabled={updatePool.isPending}
                              onClick={() => {
                                updatePool.mutate({ poolId, data: { isRecurring: false } }, {
                                  onSuccess: () => {
                                    toast({
                                      title: pickFrequency === "weekly" ? "Pool will end after this week" : "Pool will end after today",
                                      description: pickFrequency === "weekly"
                                        ? "No new weeks will be generated after the current cycle closes."
                                        : "No new days will be generated after the current cycle closes.",
                                    });
                                    queryClient.invalidateQueries({ queryKey: getGetPoolQueryKey(poolId) });
                                    setConfirmRecurringOpen(false);
                                  },
                                  onError: (err: any) => {
                                    toast({ variant: "destructive", title: "Failed", description: (err as Error).message });
                                  },
                                });
                              }}
                            >
                              End Recurring Pool
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="border-border/30 bg-card">
                    <CardContent className="pt-6">
                      <div className="flex items-start gap-3 text-muted-foreground">
                        <OctagonX className="w-5 h-5 text-destructive/60 shrink-0 mt-0.5" />
                        <p className="text-sm">
                          {pickFrequency === "weekly"
                            ? "This pool will end after the current cycle completes. No new weeks will be generated."
                            : "This pool will end after the current cycle completes. No new days will be generated."}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                )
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
