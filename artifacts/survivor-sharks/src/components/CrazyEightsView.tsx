import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { CollapsibleHowToHint } from "@/components/CollapsibleHowToHint";
import { Lock, Dice5, AlertCircle, Trophy, Check, X, Clock, Snowflake } from "lucide-react";
import { CrazyEightsGrid } from "@/components/CrazyEightsGrid";
import {
  CrazyEightsPeriodResults,
  useCrazyEightsPeriodResults,
} from "@/components/CrazyEightsPeriodResults";
import { tiebreakerStatLabel } from "@/lib/tiebreakerLabels";
import { NHL_WEEKEND_SATURDAY_LOCK_SENTENCE } from "@/lib/nhlOfficePoolCopy";
import {
  NBA_MULTIPLIER_HOW_TO_BLURB,
  NBA_MULTIPLIER_PICKS_HEADER_BLURB,
  NBA_WEEKEND_SATURDAY_LOCK_SENTENCE,
} from "@/lib/nbaOfficePoolCopy";
import {
  TiebreakerFieldLabel,
  TiebreakerGuessDescription,
  TiebreakerGuessDialogTitle,
  TiebreakerMatchupLogoStrip,
  type TiebreakerMatchupGame,
} from "@/components/TiebreakerGuessDialogUi";
import { crazyEightsCorrectPickPoints, formatDecimalOdds } from "@/lib/crazyEightsScoring";
import { pickEmNhlMobileTeamCode } from "@/lib/pickEmTeamLabel";
import { NbaMatchupStatsTrigger, nbaMatchupGameFromTeams } from "@/components/NbaMatchupStatsTrigger";
import { nbaSeasonYearFromDate } from "@/lib/nbaSeasonYear";
import { NhlMatchupStatsTrigger, nhlMatchupGameFromTeams } from "@/components/NhlMatchupStatsTrigger";
import { nhlSeasonYearFromDate } from "@/lib/nhlSeasonYear";

function NhlMobileTeamName({ team, className }: { team: SlateTeam; className?: string }) {
  return (
    <span className={className}>
      <span className="sm:hidden whitespace-nowrap">{pickEmNhlMobileTeamCode(team)}</span>
      <span className="hidden sm:inline">{team.name}</span>
    </span>
  );
}

function NbaMobileTeamName({ team, className }: { team: SlateTeam; className?: string }) {
  return (
    <span className={className}>
      <span className="sm:hidden whitespace-nowrap">{team.abbreviation}</span>
      <span className="hidden sm:inline">{team.name}</span>
    </span>
  );
}

function isGameStarted(game: { status: string; startTime: string }, sandboxMode: boolean): boolean {
  return (
    game.status === "in_progress" ||
    game.status === "final" ||
    (!sandboxMode && Date.now() >= new Date(game.startTime).getTime())
  );
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface CrazyEightsViewProps {
  poolId: number;
  sport: string;
  poolType?: string;
  pickFrequency?: string;
  poolName?: string;
  isActive?: boolean;
  periodStart?: string;
  viewingPastPeriod?: boolean;
}

interface PitcherInfo {
  name?: string;
  wins?: number | null;
  losses?: number | null;
  era?: number | null;
}

interface SlateTeam {
  id: string;
  abbreviation: string;
  name: string;
  logoUrl: string | null;
}

interface SlateGame {
  id: string;
  startTime: string;
  status: string;
  awayTeam: SlateTeam;
  homeTeam: SlateTeam;
  awayScore: number | null;
  homeScore: number | null;
  awayPitcher?: PitcherInfo | null;
  homePitcher?: PitcherInfo | null;
  liveDetail?: string | null;
  hasMoneyline?: boolean;
  homeDecimalOdds?: number;
  awayDecimalOdds?: number;
}

interface TiebreakerGame {
  awayTeam: { abbreviation: string; name: string };
  homeTeam: { abbreviation: string; name: string };
  startTime: string;
}

interface SlateResponse {
  sport: "mlb" | "nhl" | "nba";
  games: SlateGame[];
  linesReadyCount?: number;
  maxPicks?: number;
  gameDate?: string;
  weekLabel?: string;
  friDate?: string;
  satDate?: string;
  sunDate?: string;
  tiebreakerGame?: TiebreakerGame | null;
  sandboxMode?: boolean;
  poolNotStarted?: boolean;
  startsAt?: string;
  deadline?: string | null;
  deadlinePassed?: boolean;
}

interface SubmittedPick {
  gameId: string;
  pickedTeamId: string;
  pickedTeamName: string;
  pickedTeamLogoUrl: string | null;
  confidencePoints: number | null;
  lockedDecimalOdds?: number | null;
  result: string;
  homeTeam: SlateTeam;
  awayTeam: SlateTeam;
  homeScore: number | null;
  awayScore: number | null;
  startTime: string;
  status: string;
}

interface SubmittedPicksResponse {
  picks: SubmittedPick[];
  tiebreakerRuns?: number | null;
  tiebreakerStrikeouts?: number | null;
  tiebreakerShotsOnGoal?: number | null;
  tiebreakerPenaltyMinutes?: number | null;
  tiebreakerActualShotsOnGoal?: number | null;
  tiebreakerActualPenaltyMinutes?: number | null;
  tiebreakerPoints?: number | null;
  tiebreakerThrees?: number | null;
  tiebreakerGame: TiebreakerGame | null;
  viewingPastPeriod?: boolean;
  poolNotStarted?: boolean;
  startsAt?: string;
}

interface YesterdayWinnerResponse {
  date: string;
  hasResults: boolean;
  winners: { userId: number; username: string; displayName: string | null; confidencePoints: number }[];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

function getTodayEt(): string {
  return new Date(Date.now() - FIVE_HOURS_MS).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function offsetDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function getLastNhlSat(): string {
  const today = getTodayEt();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun,1=Mon...,6=Sat
  const daysBack = (dow + 1) % 7; // Sat→0, Sun→1, Mon→2...
  const satDt = new Date(dt.getTime() - daysBack * 24 * 60 * 60 * 1000);
  return satDt.toISOString().slice(0, 10);
}

function getLastNbaFri(): string {
  const today = getTodayEt();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun,1=Mon...,5=Fri,6=Sat
  const daysBack = (dow - 5 + 7) % 7; // Fri→0, Sat→1, Sun→2, Mon→3...
  const friDt = new Date(dt.getTime() - daysBack * 24 * 60 * 60 * 1000);
  return friDt.toISOString().slice(0, 10);
}

function teamLogoSrc(team: SlateTeam, sport = "mlb") {
  return team.logoUrl ?? `https://a.espncdn.com/i/teamlogos/${sport}/500/${team.abbreviation.toLowerCase()}.png`;
}

function pitcherLine(pitcher: PitcherInfo | null | undefined): string | null {
  if (!pitcher?.name) return null;
  const rec = pitcher.wins != null && pitcher.losses != null ? `(${pitcher.wins}-${pitcher.losses})` : null;
  const era = pitcher.era != null ? `${pitcher.era} ERA` : null;
  return [pitcher.name, rec, era].filter(Boolean).join(" ");
}

function formatTimeEt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(d);
  } catch {
    return "—";
  }
}

function formatDateTimeEt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  try {
    const date = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(d);
    return `${date} · ${formatTimeEt(iso)}`;
  } catch {
    return "—";
  }
}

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

// ── Locked picks view ────────────────────────────────────────────────────────

function LockedPickRow({
  pick,
  sport,
  poolType = "crazy_8s",
}: {
  pick: SubmittedPick;
  sport: string;
  poolType?: string;
}) {
  const isMultiplier = poolType === "fast_break_multiplier";
  const isFinal = pick.status === "final";
  const isLive = pick.status === "in_progress";
  const isPostponed = pick.status === "postponed";
  const lockedOdds = pick.lockedDecimalOdds;
  const earnedPts =
    isMultiplier && pick.result === "correct"
      ? crazyEightsCorrectPickPoints(poolType, {
          confidencePoints: pick.confidencePoints,
          lockedDecimalOdds: pick.lockedDecimalOdds,
          result: pick.result,
        })
      : null;

  function isPickedTeam(team: SlateTeam): boolean {
    return (
      pick.pickedTeamId === team.id
      || pick.pickedTeamId === team.abbreviation
      || pick.pickedTeamName === team.abbreviation
      || pick.pickedTeamName === team.name
    );
  }

  function teamSide(team: SlateTeam, side: "away" | "home", score: number | null) {
    const isPicked = isPickedTeam(team);
    const isCorrect = isPicked && pick.result === "correct";
    const isWrong = isPicked && pick.result === "incorrect";
    const isHome = side === "home";

    const logo = (
      <div className="shrink-0 rounded-full bg-white/90 p-1 shadow-sm">
        <img
          src={teamLogoSrc(team, sport)}
          alt={team.name}
          className="w-8 h-8 sm:w-12 sm:h-12 object-contain"
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
        />
      </div>
    );

    const info = (
      <div className={cn(
        "flex-1 flex flex-col gap-0.5 min-w-0",
        isHome ? "items-end text-right" : "items-start text-left",
      )}>
        <span className={cn(
          "font-bebas tracking-wide text-base sm:text-lg leading-tight",
          isPicked ? "text-foreground" : "text-muted-foreground",
        )}>
          {sport === "nhl" ? (
            <NhlMobileTeamName team={team} />
          ) : sport === "nba" ? (
            <NbaMobileTeamName team={team} />
          ) : (
            team.name
          )}
        </span>
        {isMultiplier && isPicked && lockedOdds != null && Number.isFinite(lockedOdds) && (
          <span className="text-[10px] sm:text-[11px] text-amber-400 font-mono font-bold mt-0.5">
            {formatDecimalOdds(lockedOdds)}
          </span>
        )}
        {(isFinal || isLive) && score != null && (
          <span className={cn(
            "font-bebas text-3xl leading-none mt-0.5",
            isLive
              ? "text-white"
              : isPicked && isCorrect
                ? "text-green-400"
                : isPicked && isWrong
                  ? "text-destructive/70"
                  : "text-foreground/60",
          )}>
            {score}
          </span>
        )}
      </div>
    );

    return (
      <div className={cn(
        "flex-1 flex items-center gap-2 p-2.5 sm:gap-3 sm:p-4 rounded-xl border-2",
        isPicked && !isCorrect && !isWrong
          ? "border-primary bg-primary/10 ring-2 ring-primary/40"
          : isPicked && isCorrect
            ? "border-green-500 bg-green-500/10 ring-2 ring-green-500/40"
            : isPicked && isWrong
              ? "border-destructive bg-destructive/10 ring-2 ring-destructive/30"
              : "border-border/40 bg-card/60",
        isHome ? "flex-row-reverse" : "flex-row",
      )}>
        {logo}
        {info}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn(
        "w-10 h-10 md:w-12 md:h-12 rounded-lg flex items-center justify-center font-bebas text-xl md:text-2xl border-2",
        pick.result === "correct"   ? "bg-green-500/15 border-green-500/40 text-green-300" :
        pick.result === "incorrect" ? "bg-red-500/15   border-red-500/40   text-red-300"   :
                                 "bg-purple-500/15 border-purple-500/40 text-purple-300",
      )}>
        {pick.confidencePoints ?? "—"}
      </div>

      <div className={cn(
        "w-full shark-card rounded-xl border overflow-hidden relative",
        isLive
          ? "border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.28)]"
          : "border-border/40",
      )}>
        {isLive && (
          <span className="absolute inset-0 rounded-xl border-2 border-red-500/50 animate-pulse pointer-events-none z-10" />
        )}
        {isLive && (
          <span className="absolute top-2 left-2 z-20 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full bg-red-500 text-white leading-none shadow-md">
            <span className="w-1 h-1 rounded-full bg-white animate-pulse inline-block" />
            Live
          </span>
        )}
        <div className="flex items-stretch gap-0">
          {teamSide(pick.awayTeam, "away", pick.awayScore)}
          <div className="flex flex-col items-center justify-center gap-1 px-2 min-w-[48px] sm:px-3 sm:min-w-[64px]">
            {isLive ? (
              <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border bg-red-500/20 text-red-400 border-red-500/50 animate-pulse leading-none whitespace-nowrap">
                ● LIVE
              </span>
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
                <span className="font-bebas text-[10px] text-muted-foreground/50 tracking-widest uppercase">vs</span>
                <div className="flex items-center gap-0.5 mt-0.5">
                  <Clock className="w-2.5 h-2.5 text-primary/50 shrink-0" />
                  <span className="text-[9px] text-muted-foreground/60 leading-tight font-medium whitespace-nowrap">
                    {sport === "nhl" || sport === "nba" ? formatDateTimeEt(pick.startTime) : formatTimeEt(pick.startTime)}
                  </span>
                </div>
              </>
            )}
            {sport === "nba" && !isPostponed && (
              <NbaMatchupStatsTrigger
                className="mt-0.5"
                season={nbaSeasonYearFromDate()}
                gameStatus={pick.status}
                game={nbaMatchupGameFromTeams(pick.gameId, pick.awayTeam, pick.homeTeam)}
              />
            )}
            {sport === "nhl" && !isPostponed && (
              <NhlMatchupStatsTrigger
                className="mt-0.5"
                season={nhlSeasonYearFromDate()}
                gameStatus={pick.status}
                game={nhlMatchupGameFromTeams(pick.gameId, pick.awayTeam, pick.homeTeam)}
              />
            )}
          </div>
          {teamSide(pick.homeTeam, "home", pick.homeScore)}
        </div>
        {isMultiplier && pick.confidencePoints != null && (
          <div className="border-t border-border/30 bg-muted/10 px-3 py-2 text-center text-[10px] sm:text-[11px] leading-snug">
            {lockedOdds != null && Number.isFinite(lockedOdds) ? (
              <>
                <span className="text-amber-400 font-mono font-bold">
                  {pick.confidencePoints} × {formatDecimalOdds(lockedOdds)}
                </span>
                {pick.result === "correct" && earnedPts != null && (
                  <span className="text-green-400 font-semibold"> · {earnedPts.toFixed(2)} pts</span>
                )}
                {pick.result === "incorrect" && (
                  <span className="text-muted-foreground"> · 0 pts</span>
                )}
                {pick.result === "pending" && lockedOdds != null && (
                  <span className="text-muted-foreground">
                    {" "}· if correct: {(pick.confidencePoints * lockedOdds).toFixed(2)} pts
                  </span>
                )}
              </>
            ) : (
              <span className="text-muted-foreground/80">Locked moneyline unavailable for this pick</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function LockedPicksView({
  picks,
  sport,
  poolType = "crazy_8s",
  tiebreakerRuns,
  tiebreakerStrikeouts,
  tiebreakerShotsOnGoal,
  tiebreakerPenaltyMinutes,
  tiebreakerActualShotsOnGoal,
  tiebreakerActualPenaltyMinutes,
  tiebreakerPoints,
  tiebreakerThrees,
  readOnlyHistoric = false,
  onUpdateNhlTiebreaker,
  onUpdateNbaTiebreaker,
}: {
  picks: SubmittedPick[];
  sport: string;
  poolType?: string;
  tiebreakerRuns: number | null;
  tiebreakerStrikeouts: number | null;
  tiebreakerShotsOnGoal: number | null;
  tiebreakerPenaltyMinutes: number | null;
  tiebreakerActualShotsOnGoal?: number | null;
  tiebreakerActualPenaltyMinutes?: number | null;
  tiebreakerPoints?: number | null;
  tiebreakerThrees?: number | null;
  readOnlyHistoric?: boolean;
  onUpdateNhlTiebreaker?: (shots: number) => Promise<void>;
  onUpdateNbaTiebreaker?: (points: number) => Promise<void>;
}) {
  const sorted = [...picks].sort((a, b) => (b.confidencePoints ?? 0) - (a.confidencePoints ?? 0));
  const isNhl = sport === "nhl";
  const isNba = sport === "nba";
  const isMultiplier = poolType === "fast_break_multiplier";
  const [editShots, setEditShots] = useState("");
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const nhlNeedsTiebreaker = !readOnlyHistoric && isNhl && tiebreakerShotsOnGoal === null;
  const nbaNeedsTiebreaker = !readOnlyHistoric && isNba && !isMultiplier && (tiebreakerPoints ?? null) === null;
  const showNhlTiebreakerActuals =
    isNhl && (tiebreakerActualShotsOnGoal != null || tiebreakerActualPenaltyMinutes != null);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="font-bebas text-2xl tracking-wide flex items-center gap-2">
            <Lock className="w-5 h-5 text-purple-400" />
            {readOnlyHistoric
              ? (isNhl ? "Your Weekend Picks" : isNba ? "Your Weekend Picks" : "Your Picks")
              : isNhl ? "Your Hit the Ice! Picks" : isMultiplier ? "Your Fast Break Multiplier Picks" : isNba ? "Your Fast Break Picks" : "Your High Heat Picks"}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {readOnlyHistoric
              ? "Read-only snapshot for the week you selected."
              : isMultiplier
                ? "Your multiplier card is full — each pick stays locked at the odds from submit."
                : isNhl || isNba
                  ? "Weekend picks are submitted and locked."
                  : "Today's picks are submitted and locked."}
          </p>
        </div>
        <span className="flex items-center gap-1 text-xs text-purple-400 font-semibold bg-purple-500/10 border border-purple-500/20 px-2 py-1 rounded-full">
          <Lock className="w-3 h-3" /> Locked
        </span>
      </div>

      <div className="flex items-center gap-3 rounded-lg border border-purple-500/30 bg-purple-500/5 p-4">
        <Trophy className="w-5 h-5 text-purple-400 shrink-0" />
        <div>
          <p className="font-semibold text-sm">Picks submitted!</p>
          <p className="text-xs text-muted-foreground">
            {isNhl ? "Your Hit the Ice! picks are locked in. Good luck this weekend!" : isMultiplier ? "Your multiplier picks are locked in. Good luck this weekend!" : isNba ? "Your Fast Break picks are locked in. Good luck this weekend!" : "Your High Heat picks are locked in. Good luck!"}
          </p>
        </div>
      </div>

      <div>
        <p className="text-[10px] md:text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-2">
          {picks.length} Pick{picks.length === 1 ? "" : "s"} · Sorted by confidence
        </p>
        <div className="space-y-2">
          {sorted.map((pick) => (
            <LockedPickRow key={pick.gameId} pick={pick} sport={sport} poolType={poolType} />
          ))}
        </div>
      </div>

      {!isMultiplier && showNhlTiebreakerActuals && (
        <div className="rounded-lg border border-yellow-500/20 bg-yellow-500/5 px-4 py-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-yellow-400 mb-2">Tiebreaker actual</p>
          <div className="flex gap-6">
            <div>
              <p className="text-[10px] text-muted-foreground/60">{tiebreakerStatLabel("nhl")}</p>
              <p className="font-bebas text-xl text-yellow-300">{tiebreakerActualShotsOnGoal ?? "—"}</p>
            </div>
            {tiebreakerActualPenaltyMinutes != null && (
              <div>
                <p className="text-[10px] text-muted-foreground/60">Combined penalty minutes</p>
                <p className="font-bebas text-xl text-yellow-300">{tiebreakerActualPenaltyMinutes}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {!isMultiplier && !readOnlyHistoric && (
      <div className="rounded-lg border border-border/40 bg-card/50 p-4">
        <p className="text-[10px] md:text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-3">
          Tiebreaker Answers
        </p>
        {isNhl ? (
          nhlNeedsTiebreaker ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground/70 leading-snug">
                Enter your tiebreaker guess for the last game on the weekend slate. Used to break ties in the weekly standings.
              </p>
              <div className="space-y-1">
                <Label htmlFor="tb-shots-locked" className="text-[10px] text-muted-foreground/70 uppercase tracking-wider">
                  {tiebreakerStatLabel("nhl")}
                </Label>
                <Input
                  id="tb-shots-locked"
                  type="number"
                  min="0"
                  placeholder="e.g. 58"
                  value={editShots}
                  onChange={(e) => setEditShots(e.target.value)}
                  className="h-9"
                />
              </div>
              <Button
                size="sm"
                disabled={saving || !editShots}
                onClick={async () => {
                  const shots = parseInt(editShots, 10);
                  if (isNaN(shots) || shots < 0) {
                    toast({ variant: "destructive", title: "Invalid value", description: "Enter a valid number ≥ 0." });
                    return;
                  }
                  setSaving(true);
                  try {
                    await onUpdateNhlTiebreaker?.(shots);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="w-full bg-purple-600 hover:bg-purple-500 text-white"
              >
                {saving ? "Saving…" : "Save Tiebreaker Guess"}
              </Button>
            </div>
          ) : (
            <div>
              <p className="text-[10px] text-muted-foreground/70 mb-0.5">{tiebreakerStatLabel("nhl")}</p>
              <p className="font-bebas text-2xl text-purple-300">{tiebreakerShotsOnGoal}</p>
            </div>
          )
        ) : isNba ? (
          nbaNeedsTiebreaker ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground/70 leading-snug">
                Enter your tiebreaker guess for the last game on the weekend slate. Closest wins; equally close splits the prize.
              </p>
              <div className="space-y-1">
                <Label htmlFor="tb-points-locked" className="text-[10px] text-muted-foreground/70 uppercase tracking-wider">
                  {tiebreakerStatLabel("nba")}
                </Label>
                <Input
                  id="tb-points-locked"
                  type="number"
                  min="0"
                  placeholder="e.g. 224"
                  value={editShots}
                  onChange={(e) => setEditShots(e.target.value)}
                  className="h-9"
                />
              </div>
              <Button
                size="sm"
                disabled={saving || !editShots}
                onClick={async () => {
                  const points = parseInt(editShots, 10);
                  if (isNaN(points) || points < 0) {
                    toast({ variant: "destructive", title: "Invalid value", description: "Enter a valid number ≥ 0." });
                    return;
                  }
                  setSaving(true);
                  try {
                    await onUpdateNbaTiebreaker?.(points);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="w-full bg-purple-600 hover:bg-purple-500 text-white"
              >
                {saving ? "Saving…" : "Save Tiebreaker Guess"}
              </Button>
            </div>
          ) : (
            <div>
              <p className="text-[10px] text-muted-foreground/70 mb-0.5">{tiebreakerStatLabel("nba")}</p>
              <p className="font-bebas text-2xl text-purple-300">{tiebreakerPoints}</p>
            </div>
          )
        ) : (
          <div>
            <p className="text-[10px] text-muted-foreground/70 mb-0.5">{tiebreakerStatLabel("mlb")}</p>
            <p className="font-bebas text-2xl text-purple-300">{tiebreakerRuns ?? "—"}</p>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

// ── GameCard (selection UI) ──────────────────────────────────────────────────

function GameCard({
  game,
  sport,
  isSelected,
  isLocked,
  gameHasStarted,
  confidence,
  usedPoints,
  pickedTeam,
  maxPicks,
  showMoneylines = false,
  moneylinePending = false,
  onTeamClick,
  onAssignConfidence,
}: {
  game: SlateGame;
  sport: string;
  isSelected: boolean;
  isLocked: boolean;
  gameHasStarted: boolean;
  confidence: number | undefined;
  usedPoints: Set<number>;
  pickedTeam: string | null;
  maxPicks: number;
  showMoneylines?: boolean;
  moneylinePending?: boolean;
  onTeamClick: (teamId: string) => void;
  onAssignConfidence: (pts: number) => void;
}) {
  const isFinal = game.status === "final";
  const isLive = game.status === "in_progress";
  const isPostponed = game.status === "postponed";
  const isSuspended = game.status === "suspended";
  const isDisabled =
    isSuspended
    || moneylinePending
    || (isLocked && !isSelected)
    || (gameHasStarted && !isSelected);
  const isNhl = sport === "nhl";
  const isNba = sport === "nba";

  const awayPitcher = sport !== "mlb" ? null : pitcherLine(game.awayPitcher);
  const homePitcher = sport !== "mlb" ? null : pitcherLine(game.homePitcher);

  function teamSide(team: SlateTeam, side: "away" | "home") {
    const isHome = side === "home";
    const isPicked = pickedTeam === team.id;
    const score = isHome ? game.homeScore : game.awayScore;
    const pitcher = isHome ? homePitcher : awayPitcher;
    const decimal =
      showMoneylines
        ? (isHome ? game.homeDecimalOdds : game.awayDecimalOdds)
        : undefined;

    return (
      <button
        type="button"
        disabled={isDisabled}
        onClick={() => onTeamClick(team.id)}
        className={cn(
          "flex-1 flex items-center gap-2 p-3 md:p-4 transition-all select-none min-w-0",
          isHome ? "flex-row-reverse" : "",
          isPicked
            ? "bg-purple-500/12"
            : !isDisabled ? "hover:bg-muted/20 active:bg-muted/30" : "",
          isDisabled ? "cursor-default" : "cursor-pointer",
        )}
      >
        <div className={cn(
          "shrink-0 rounded-full p-1 shadow-sm transition-all",
          isPicked ? "bg-white ring-2 ring-purple-400/60" : "bg-white/90",
        )}>
          <img
            src={teamLogoSrc(team, sport)}
            alt={team.name}
            className="w-8 h-8 md:w-10 md:h-10 object-contain"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
          />
        </div>

        <div className={cn("min-w-0 flex-1", isHome ? "text-right" : "text-left")}>
          <div className={cn(
            "font-bebas text-base md:text-xl tracking-wide leading-none transition-colors",
            isPicked ? "text-purple-200" : "text-foreground",
            !isNhl && !isNba && "truncate",
          )}>
            {isNhl ? (
              <NhlMobileTeamName team={team} />
            ) : isNba ? (
              <NbaMobileTeamName team={team} />
            ) : (
              team.name
            )}
          </div>
          {(isFinal || isLive) && score != null ? (
            <div className={cn(
              "font-bebas text-2xl leading-none",
              isPicked ? "text-purple-300" : "text-foreground/70",
            )}>
              {score}
            </div>
          ) : (
            <>
              <div className="text-[10px] md:text-xs text-muted-foreground">
                {isHome ? "Home" : "Away"}
              </div>
              {showMoneylines && decimal != null && (
                <div className="text-[11px] md:text-xs text-amber-400 font-mono font-bold mt-0.5">
                  {formatDecimalOdds(decimal)}
                </div>
              )}
              {pitcher && (
                <div className="text-[10px] md:text-[11px] text-muted-foreground/70 leading-tight mt-0.5 max-w-[160px] md:max-w-none">
                  {pitcher}
                </div>
              )}
            </>
          )}
        </div>
      </button>
    );
  }

  return (
    <div className={cn(
      "rounded-lg border-2 transition-all overflow-hidden",
      isSuspended
        ? "border-border/30 bg-card/30 opacity-50"
        : isLive
          ? "border-red-500/60 shadow-[0_0_12px_rgba(239,68,68,0.2)]"
          : isSelected
            ? "border-purple-500/60 bg-purple-500/5"
            : "border-border/40 bg-card/50",
      !isSuspended && isLocked && !isSelected && !isLive && "opacity-50",
    )}>
      {isLive && (
        <div className="flex items-center gap-1.5 px-3 py-1 bg-red-500/10 border-b border-red-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
          <span className="text-[10px] font-bold uppercase tracking-widest text-red-400">
            LIVE{game.liveDetail ? ` · ${game.liveDetail}` : ""}
          </span>
        </div>
      )}
      {moneylinePending && (
        <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/25 text-[10px] font-semibold text-amber-300/90 uppercase tracking-wide">
          Waiting for ESPN money line
        </div>
      )}

      <div className="flex items-stretch divide-x divide-border/20">
        {teamSide(game.awayTeam, "away")}

        <div className="flex flex-col items-center justify-center gap-1.5 px-2 py-3 shrink-0 min-w-[72px] md:min-w-[88px]">
          {isFinal ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full border bg-muted/30 text-muted-foreground/60 border-border/30 leading-none text-center">
              Final
            </span>
          ) : isSuspended ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full border bg-orange-500/20 text-orange-400 border-orange-500/40 leading-none">
              SUSP
            </span>
          ) : isPostponed ? (
            <span className="text-[10px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-full border bg-yellow-500/20 text-yellow-400 border-yellow-500/40 leading-none">
              PPD
            </span>
          ) : isLive ? (
            <span className="text-[10px] font-bold text-red-400">vs</span>
          ) : (
            <span className="text-[11px] md:text-xs text-muted-foreground font-semibold whitespace-nowrap text-center leading-tight">
              {isNhl || isNba ? formatDateTimeEt(game.startTime) : formatTimeEt(game.startTime)}
            </span>
          )}
          {isSelected ? (
            <div className="w-5 h-5 rounded-full bg-purple-500/20 border-2 border-purple-400 flex items-center justify-center">
              <Check className="w-3 h-3 text-purple-300" />
            </div>
          ) : (
            <div className="w-5 h-5 rounded-full border-2 border-muted-foreground/30" />
          )}
          {isNba && !isPostponed && (
            <NbaMatchupStatsTrigger
              className="mt-0.5"
              season={nbaSeasonYearFromDate()}
              gameStatus={game.status}
              game={nbaMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
            />
          )}
          {isNhl && !isPostponed && (
            <NhlMatchupStatsTrigger
              className="mt-0.5"
              season={nhlSeasonYearFromDate()}
              gameStatus={game.status}
              game={nhlMatchupGameFromTeams(game.id, game.awayTeam, game.homeTeam)}
            />
          )}
        </div>

        {teamSide(game.homeTeam, "home")}
      </div>

      {isSelected && (
        <div className="px-3 pb-3 md:px-5 md:pb-4 border-t border-purple-500/20 pt-2.5">
          <p className="text-[10px] md:text-xs text-muted-foreground mb-1.5 font-semibold uppercase tracking-wider">
            Confidence points
            {showMoneylines && pickedTeam && confidence != null && (() => {
              const dec = pickedTeam === game.homeTeam.id ? game.homeDecimalOdds : game.awayDecimalOdds;
              if (dec == null) return null;
              return (
                <span className="normal-case text-amber-400/90">
                  {" "}· if correct: {confidence} ×{" "}
                  <span className="font-mono font-bold text-amber-300">{formatDecimalOdds(dec)}</span>
                  {" "}= {(confidence * dec).toFixed(2)} pts
                </span>
              );
            })()}
          </p>
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: maxPicks }, (_, i) => i + 1).map((pts) => {
              const taken = usedPoints.has(pts) && confidence !== pts;
              return (
                <button
                  key={pts}
                  type="button"
                  disabled={isLocked || taken}
                  onClick={() => onAssignConfidence(pts)}
                  className={cn(
                    "w-8 h-8 md:w-10 md:h-10 rounded-md text-sm md:text-base font-bold border-2 transition-all",
                    confidence === pts
                      ? "bg-purple-500 border-purple-400 text-white"
                      : taken
                        ? "border-border/30 text-muted-foreground/30 cursor-not-allowed"
                        : "border-border/50 text-muted-foreground hover:border-purple-500/50 hover:text-purple-400",
                  )}
                >
                  {pts}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function CrazyEightsView({
  poolId,
  sport,
  poolType = "crazy_8s",
  pickFrequency = "daily",
  isActive = true,
  periodStart,
  viewingPastPeriod = false,
}: CrazyEightsViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isNhl = sport === "nhl";
  const isNba = sport === "nba";
  const isMultiplier = poolType === "fast_break_multiplier";
  const isWeekendSport = isNhl || isNba;
  const isWeekly = pickFrequency === "weekly";
  const todayEt = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const weekSunday = (() => {
    const d = new Date();
    const day = d.getDay();
    const diff = day === 0 ? 0 : 7 - day;
    const sun = new Date(d);
    sun.setDate(d.getDate() + diff);
    return sun.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  })();
  const isLastDayOfWeek = isWeekly && weekSunday === todayEt;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<Record<string, number>>({});
  const [pickedTeams, setPickedTeams] = useState<Record<string, string>>({});
  const [showTiebreaker, setShowTiebreaker] = useState(false);

  // MLB tiebreaker
  const [tbRuns, setTbRuns] = useState("");
  // NHL tiebreaker
  const [tbShots, setTbShots] = useState("");

  // NBA tiebreaker
  const [tbPoints, setTbPoints] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [resultsDate, setResultsDate] = useState<string | null>(null);

  const crazyEightsHintKey = `crazy-eights-hint-dismissed-${poolId}-${user?.id ?? "guest"}`;

  // For MLB: yesterday; for NHL: Saturday of the most recent past weekend;
  // for NBA: Friday of the most recent past weekend.
  const priorPeriodDate = useMemo(() => {
    if (isNhl) return getLastNhlSat();
    if (isNba) return getLastNbaFri();
    return offsetDate(getTodayEt(), -1);
  }, [isNhl, isNba]);

  const { data: yesterdayWinner } = useQuery<YesterdayWinnerResponse>({
    queryKey: ["crazy-eights-yesterday-winner", poolId, priorPeriodDate],
    queryFn: () => authedFetch<YesterdayWinnerResponse>(`/api/pools/${poolId}/crazy-eights/yesterday-winner?date=${priorPeriodDate}`),
    enabled: !!user && isActive,
    staleTime: 5 * 60 * 1000,
  });

  const { data: periodResults = [] } = useCrazyEightsPeriodResults(poolId, sport);
  const hasRecordedPeriodResults = isWeekendSport && periodResults.length > 0;

  const myPicksKey = ["crazy-eights-picks", poolId, periodStart ?? "current"];
  const picksUrl = `/api/pools/${poolId}/crazy-eights/picks${periodStart ? `?periodStart=${encodeURIComponent(periodStart)}` : ""}`;

  const { data: myPicksData, isLoading: picksLoading } = useQuery<SubmittedPicksResponse>({
    queryKey: myPicksKey,
    queryFn: () => authedFetch<SubmittedPicksResponse>(picksUrl),
    retry: false,
    staleTime: 30_000,
    enabled: !!user && isActive,
  });

  const { data: slateData, isLoading: slateLoading } = useQuery<SlateResponse>({
    queryKey: ["crazy-eights-slate", poolId, periodStart ?? "current"],
    queryFn: () => authedFetch<SlateResponse>(
      `/api/pools/${poolId}/crazy-eights/slate${periodStart ? `?periodStart=${encodeURIComponent(periodStart)}` : ""}`,
    ),
    staleTime: 30_000,
    refetchInterval: viewingPastPeriod ? false : 30_000,
    enabled: !!user && isActive,
  });

  const games: SlateGame[] = slateData?.games ?? [];
  const sandboxMode = slateData?.sandboxMode ?? false;

  const existingPicks = myPicksData?.picks ?? [];
  const hasPicks = existingPicks.length > 0;
  const multiplierCardCap = slateData?.maxPicks ?? 8;

  const lockedGameIds = useMemo(
    () => new Set(existingPicks.map((p) => p.gameId)),
    [existingPicks],
  );

  const MAX_PICKS = useMemo(() => {
    if (isMultiplier) {
      const remaining = multiplierCardCap - existingPicks.length;
      if (remaining <= 0) return 0;
      const open = games.filter((g) => {
        if (lockedGameIds.has(g.id)) return false;
        if (isGameStarted(g, sandboxMode)) return false;
        if (g.hasMoneyline === false) return false;
        return true;
      });
      return Math.min(open.length, remaining);
    }
    const cap = slateData?.maxPicks ?? 8;
    const open = games.filter((g) => {
      if (isGameStarted(g, sandboxMode)) return false;
      return true;
    });
    return Math.min(open.length, cap);
  }, [games, sandboxMode, isMultiplier, slateData?.maxPicks, multiplierCardCap, existingPicks.length, lockedGameIds]);

  const linesReadyCount = useMemo(() => {
    if (!isMultiplier) return 0;
    if (typeof slateData?.linesReadyCount === "number") return slateData.linesReadyCount;
    return games.filter((g) => g.hasMoneyline).length;
  }, [isMultiplier, slateData?.linesReadyCount, games]);

  const hasFullMultiplierCard = isMultiplier && existingPicks.length >= multiplierCardCap;
  /** Non-multiplier: one submit locks the card. Multiplier: partial cards stay on the picker until 8/8. */
  const showLockedOnlyView = viewingPastPeriod
    ? hasPicks
    : hasPicks && (!isMultiplier || hasFullMultiplierCard);

  const earliestSelectedStart = useMemo(() => {
    const selected = games.filter((g) => selectedIds.includes(g.id));
    if (selected.length === 0) return Infinity;
    const times = selected.map((g) => new Date(g.startTime).getTime()).filter((t) => !isNaN(t));
    return times.length > 0 ? Math.min(...times) : Infinity;
  }, [games, selectedIds]);

  const isLocked = !sandboxMode && (
    isMultiplier
      ? false
      : slateData?.deadlinePassed === true || Date.now() >= earliestSelectedStart
  );

  const usedPoints = useMemo(() => {
    const s = new Set<number>();
    for (const p of existingPicks) {
      if (p.confidencePoints != null) s.add(p.confidencePoints);
    }
    for (const v of Object.values(confidence)) {
      if (v != null) s.add(v);
    }
    return s;
  }, [existingPicks, confidence]);

  const confidenceButtonCount = isMultiplier ? multiplierCardCap : MAX_PICKS;
  const minPicksToSubmit = isMultiplier ? 1 : MAX_PICKS;

  const tiebreakerMatchup = useMemo((): TiebreakerMatchupGame | null => {
    const meta =
      myPicksData?.tiebreakerGame ??
      slateData?.tiebreakerGame ??
      null;
    const last = games.at(-1);
    if (!meta && !last) return null;
    const logoSource = last;
    return {
      awayTeam: {
        name: meta?.awayTeam.name ?? last!.awayTeam.name,
        abbreviation: meta?.awayTeam.abbreviation ?? last!.awayTeam.abbreviation,
        logoUrl: logoSource?.awayTeam.logoUrl ?? null,
      },
      homeTeam: {
        name: meta?.homeTeam.name ?? last!.homeTeam.name,
        abbreviation: meta?.homeTeam.abbreviation ?? last!.homeTeam.abbreviation,
        logoUrl: logoSource?.homeTeam.logoUrl ?? null,
      },
      startTime: meta?.startTime ?? last?.startTime ?? null,
    };
  }, [myPicksData?.tiebreakerGame, slateData?.tiebreakerGame, games]);

  const allReady =
    selectedIds.length >= minPicksToSubmit &&
    selectedIds.every((id) => confidence[id] !== undefined) &&
    selectedIds.every((id) => pickedTeams[id] !== undefined);

  const gamesForPicker = useMemo(() => {
    if (!isMultiplier) return games;
    return games.filter((g) => !lockedGameIds.has(g.id));
  }, [games, isMultiplier, lockedGameIds]);

  function handleTeamClick(gameId: string, teamId: string) {
    if (isLocked || lockedGameIds.has(gameId)) return;
    const game = games.find((g) => g.id === gameId);
    if (isMultiplier && game && !game.hasMoneyline) {
      toast({ title: "Line not ready", description: "This game does not have ESPN money lines yet.", variant: "destructive" });
      return;
    }
    if (selectedIds.includes(gameId)) {
      if (pickedTeams[gameId] === teamId) {
        setSelectedIds((prev) => prev.filter((id) => id !== gameId));
        setConfidence((prev) => { const c = { ...prev }; delete c[gameId]; return c; });
        setPickedTeams((prev) => { const p = { ...prev }; delete p[gameId]; return p; });
      } else {
        setPickedTeams((prev) => ({ ...prev, [gameId]: teamId }));
      }
    } else {
      if (selectedIds.length >= MAX_PICKS) {
        toast({ title: `${MAX_PICKS} games max`, description: "Deselect a game before adding another.", variant: "destructive" });
        return;
      }
      setSelectedIds((prev) => [...prev, gameId]);
      setPickedTeams((prev) => ({ ...prev, [gameId]: teamId }));
    }
  }

  function assignConfidence(gameId: string, pts: number) {
    if (isLocked) return;
    setConfidence((prev) => {
      const c = { ...prev };
      const prevHolder = Object.keys(c).find((k) => c[k] === pts && k !== gameId);
      if (prevHolder) delete c[prevHolder];
      c[gameId] = pts;
      return c;
    });
  }

  function buildPicks() {
    return selectedIds.map((id) => {
      const g = games.find(gm => gm.id === id);
      const teamId = pickedTeams[id] ?? "";
      const pickedTeamName = g
        ? (teamId === g.homeTeam.id ? g.homeTeam.name : g.awayTeam.name)
        : teamId;
      return { gameId: id, pickedTeam: teamId, pickedTeamName, confidencePoints: confidence[id] };
    });
  }

  async function postPicks(body: object) {
    setSubmitting(true);
    try {
      const token = localStorage.getItem("auth_token");
      const res = await fetch(`/api/pools/${poolId}/crazy-eights/picks`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((payload as { error?: string }).error || "Submission failed");
      }
      const chunkCount = selectedIds.length;
      setShowTiebreaker(false);
      setSelectedIds([]);
      setConfidence({});
      setPickedTeams({});
      const totalPicks = (payload as { totalPicks?: number }).totalPicks;
      toast({
        title: isMultiplier ? "Picks locked in!" : "Picks submitted!",
        description: isMultiplier
          ? `${totalPicks ?? existingPicks.length + chunkCount} of ${multiplierCardCap} weekend picks locked. Add more when new lines post.`
          : "Good luck. Picks are now locked.",
      });
      await queryClient.invalidateQueries({ queryKey: myPicksKey });
      await queryClient.invalidateQueries({ queryKey: ["crazy-eights-slate", poolId] });
      await queryClient.invalidateQueries({ predicate: (query) =>
        query.queryKey.some(
          (k) => typeof k === "string" && k.startsWith(`/api/pools/${poolId}/`)
        )
      });
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmitClick() {
    if (selectedIds.length < minPicksToSubmit) {
      toast({
        title: isMultiplier ? "Select at least one game" : `Select ${MAX_PICKS} game${MAX_PICKS === 1 ? "" : "s"}`,
        description: isMultiplier
          ? "Choose lined games for this submit — each batch locks permanently."
          : `You must choose exactly ${MAX_PICKS} game${MAX_PICKS === 1 ? "" : "s"}.`,
        variant: "destructive",
      });
      return;
    }
    if (!selectedIds.every((id) => pickedTeams[id])) {
      toast({ title: "Pick a winner", description: "Choose a winning team for each selected game.", variant: "destructive" });
      return;
    }
    if (!allReady) {
      toast({
        title: "Assign confidence points",
        description: isMultiplier
          ? `Each game in this batch needs a unique value from 1–${multiplierCardCap} (skip numbers already locked).`
          : `Each selected game needs a point value 1–${MAX_PICKS}.`,
        variant: "destructive",
      });
      return;
    }
    const needsTiebreaker =
      isMultiplier
        ? false
        : !isWeekly || isLastDayOfWeek || isWeekendSport;
    if (needsTiebreaker) {
      setShowTiebreaker(true);
    } else {
      void postPicks({ picks: buildPicks() });
    }
  }

  async function handleFinalSubmit() {
    if (isNhl) {
      if (!tbShots) {
        toast({ title: "Tiebreaker required", description: "Enter combined shots on goal.", variant: "destructive" });
        return;
      }
    } else if (isNba && !isMultiplier) {
      if (!tbPoints) {
        toast({ title: "Tiebreaker required", description: "Enter combined points.", variant: "destructive" });
        return;
      }
    } else if (!isMultiplier) {
      if (!tbRuns) {
        toast({ title: "Tiebreaker required", description: "Enter combined runs scored.", variant: "destructive" });
        return;
      }
    }
    const picks = buildPicks();
    const body = isNhl
      ? { picks, tiebreakerShotsOnGoal: parseInt(tbShots, 10) }
      : isNba
        ? isMultiplier
          ? { picks }
          : { picks, tiebreakerPoints: parseInt(tbPoints, 10) }
        : { picks, tiebreakerRuns: parseInt(tbRuns, 10) };
    await postPicks(body);
  }

  if (!isActive) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center border border-dashed border-border/50 rounded-lg bg-card/30">
        <Lock className="w-10 h-10 text-muted-foreground/50 mb-3" />
        <p className="font-bebas text-2xl tracking-wide text-muted-foreground">PICKS CLOSED</p>
        <p className="text-sm text-muted-foreground/70 mt-1">This High Heat pool has ended. View the leaderboard for final results.</p>
      </div>
    );
  }

  // ── Loading state ─────────────────────────────────────────────────────────

  if (picksLoading || slateLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-20 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  if (viewingPastPeriod && !hasPicks && !picksLoading && !slateLoading) {
    return (
      <div className="text-center py-16 text-muted-foreground">
        <Lock className="w-10 h-10 mx-auto mb-3 opacity-40" />
        <p className="font-bebas text-2xl tracking-wide mb-1">Past Weekend</p>
        <p className="text-sm">You did not submit picks for this week. Use Board or Grid to review the pool results.</p>
      </div>
    );
  }

  const weekendRecap = viewingPastPeriod ? null : (
    <>
      {isWeekendSport && <CrazyEightsPeriodResults results={periodResults} sport={sport} />}
      {(!isWeekendSport || !hasRecordedPeriodResults) &&
        yesterdayWinner?.hasResults &&
        yesterdayWinner.winners.length > 0 && (
          <div className="flex items-center gap-3 rounded-xl border border-yellow-500/25 bg-yellow-500/8 px-4 py-3">
            <Trophy className="w-4 h-4 text-yellow-400 shrink-0" />
            <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-yellow-200">
                {isWeekendSport ? "Last Weekend's" : "Yesterday's"} Winner{yesterdayWinner.winners.length > 1 ? "s" : ""}:
              </span>
              <span className="text-sm text-yellow-300">
                {yesterdayWinner.winners.map((w) => w.displayName || w.username).join(" & ")}
              </span>
              <span className="text-yellow-500/50 text-xs">·</span>
              <span className="text-sm text-yellow-400/70">
                {isMultiplier
                  ? Number(yesterdayWinner.winners[0].confidencePoints).toFixed(2)
                  : yesterdayWinner.winners[0].confidencePoints}{" "}
                pts
              </span>
            </div>
            <button
              type="button"
              onClick={() => setResultsDate(priorPeriodDate)}
              className="text-xs font-medium text-yellow-400/70 hover:text-yellow-300 transition-colors shrink-0 whitespace-nowrap"
            >
              View Results →
            </button>
          </div>
        )}
    </>
  );

  if (slateData?.poolNotStarted && slateData.startsAt) {
    return (
      <div className="text-center py-16 text-muted-foreground">
        <Clock className="w-10 h-10 mx-auto mb-3 opacity-40" />
        <p className="font-bebas text-2xl tracking-wide text-foreground">
          Starts {new Intl.DateTimeFormat("en-US", {
            timeZone: "UTC",
            weekday: "long",
            month: "short",
            day: "numeric",
          }).format(new Date(`${slateData.startsAt}T12:00:00Z`))}
        </p>
        <p className="text-sm mt-1">This pool is open for invites. Daily High Heat picks will open automatically when the scoring week begins.</p>
      </div>
    );
  }

  // ── No games ──────────────────────────────────────────────────────────────

  if (games.length === 0) {
    return (
      <div className="space-y-6">
        {weekendRecap}
        <div className="text-center py-16 text-muted-foreground">
          <AlertCircle className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-bebas text-2xl tracking-wide mb-1">
            {isWeekendSport ? "No Weekend Games" : "No Games Today"}
          </p>
          <p className="text-sm">
            {isNhl
              ? "Check back when the weekend NHL slate is available."
              : isNba
                ? "Check back when the weekend NBA slate is available."
                : "Check back when today's MLB slate is available."}
          </p>
        </div>
      </div>
    );
  }

  // ── Locked view — picks already submitted ─────────────────────────────────

  async function handleUpdateNhlTiebreaker(shots: number) {
    const token = localStorage.getItem("auth_token");
    const res = await fetch(`/api/pools/${poolId}/crazy-eights/tiebreaker`, {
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
      throw new Error((err as any).error || "Failed to save tiebreaker");
    }
    toast({ title: "Tiebreaker saved!", description: "Your guesses are locked in." });
    await queryClient.invalidateQueries({ queryKey: myPicksKey });
    await queryClient.invalidateQueries({ queryKey: ["crazy-eights-grid", poolId] });
  }

  async function handleUpdateNbaTiebreaker(points: number) {
    const token = localStorage.getItem("auth_token");
    const res = await fetch(`/api/pools/${poolId}/crazy-eights/tiebreaker`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: "include",
      body: JSON.stringify({ tiebreakerPoints: points }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as any).error || "Failed to save tiebreaker");
    }
    toast({ title: "Tiebreaker saved!", description: "Your guesses are locked in." });
    await queryClient.invalidateQueries({ queryKey: myPicksKey });
    await queryClient.invalidateQueries({ queryKey: ["crazy-eights-grid", poolId] });
  }

  if (showLockedOnlyView) {
    return (
      <LockedPicksView
        picks={existingPicks}
        sport={sport}
        poolType={poolType}
        readOnlyHistoric={viewingPastPeriod}
        tiebreakerRuns={myPicksData?.tiebreakerRuns ?? null}
        tiebreakerStrikeouts={myPicksData?.tiebreakerStrikeouts ?? null}
        tiebreakerShotsOnGoal={myPicksData?.tiebreakerShotsOnGoal ?? null}
        tiebreakerPenaltyMinutes={myPicksData?.tiebreakerPenaltyMinutes ?? null}
        tiebreakerActualShotsOnGoal={myPicksData?.tiebreakerActualShotsOnGoal ?? null}
        tiebreakerActualPenaltyMinutes={myPicksData?.tiebreakerActualPenaltyMinutes ?? null}
        tiebreakerPoints={myPicksData?.tiebreakerPoints ?? null}
        tiebreakerThrees={myPicksData?.tiebreakerThrees ?? null}
        onUpdateNhlTiebreaker={handleUpdateNhlTiebreaker}
        onUpdateNbaTiebreaker={handleUpdateNbaTiebreaker}
      />
    );
  }

  // Multiplier: always show the weekend slate (games without lines say "Waiting for ESPN money line").
  if (MAX_PICKS === 0 && !(isMultiplier && games.length > 0)) {
    const sandboxDayClosed =
      sandboxMode &&
      !isWeekendSport &&
      games.length > 0 &&
      games.every((g) => g.status === "final");
    return (
      <div className="space-y-6">
        {weekendRecap}
        <div className="text-center py-16 text-muted-foreground">
          <Lock className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-bebas text-2xl tracking-wide mb-1">No Games Available</p>
          <p className="text-sm">
            {games.length === 0
              ? (sandboxMode && !isWeekendSport
                ? "No MLB games on this sandbox day — try another day on Daily Grid or have the commissioner advance the week."
                : isWeekendSport
                  ? "Check back when the weekend slate is available."
                  : "Check back when today's MLB slate is available.")
              : sandboxDayClosed
                ? "This sandbox day is fully graded. Load the next day's slate from Commissioner tools or step to the next week."
                : "All games for this period have already started."}
          </p>
        </div>
      </div>
    );
  }

  // ── Open selection UI ─────────────────────────────────────────────────────

  const missingWinner = selectedIds.some((id) => !pickedTeams[id]);
  const missingPoints =
    selectedIds.length >= minPicksToSubmit &&
    !selectedIds.every((id) => confidence[id] !== undefined);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="font-bebas text-2xl tracking-wide flex items-center gap-2">
            {isNhl ? <Snowflake className="w-6 h-6 text-cyan-400" /> : <Dice5 className="w-6 h-6 text-purple-400" />}
            {isNhl
              ? `Hit the Ice! — ${slateData?.weekLabel ?? "This Weekend"}`
              : isMultiplier
                ? `Fast Break Multiplier — ${slateData?.weekLabel ?? "This Weekend"}`
                : isNba
                  ? `Fast Break — ${slateData?.weekLabel ?? "This Weekend"}`
                  : "High Heat — Today's Slate"}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {isMultiplier
              ? NBA_MULTIPLIER_PICKS_HEADER_BLURB.replace("8", String(multiplierCardCap))
              : isWeekendSport
                ? "Pick winners and assign confidence for this weekend's slate."
                : `Select ${MAX_PICKS} game${MAX_PICKS === 1 ? "" : "s"}, pick a winner for each, and assign confidence points 1–${MAX_PICKS}.`}
          </p>
          {!isLocked && !hasPicks && (
            <p className="text-xs text-muted-foreground/60 mt-1">
              Tip: tap a selected team again to remove that pick.
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className={cn(
            "text-sm font-bold px-3 py-1 rounded-full border",
            selectedIds.length >= minPicksToSubmit && (isMultiplier || selectedIds.length === MAX_PICKS)
              ? "bg-purple-500/10 text-purple-400 border-purple-500/30"
              : "bg-muted/50 text-muted-foreground border-border/40",
          )}>
            {isMultiplier
              ? `${existingPicks.length} locked · ${selectedIds.length} in this batch (${multiplierCardCap} max)`
              : `${selectedIds.length} / ${MAX_PICKS} selected`}
          </div>
          {isLocked && (
            <span className="flex items-center gap-1 text-xs text-destructive font-semibold bg-destructive/10 border border-destructive/20 px-2 py-1 rounded-full">
              <Lock className="w-3 h-3" /> Picks Locked
            </span>
          )}
        </div>
      </div>

      {weekendRecap}

      <CollapsibleHowToHint
        storageKey={crazyEightsHintKey}
        defaultOpen={false}
        emoji={isNhl ? "🏒" : isNba ? "🏀" : "⚾"}
        title={
          isNhl
            ? "How Hit the Ice works"
            : isMultiplier
              ? "How Fast Break Multiplier works"
              : isNba
                ? "How Fast Break works"
                : "How High Heat works"
        }
      >
        {isNhl ? (
          <p>
            {`Points stack Mon–Sun and the weekly leader wins. Pick up to 8 games, choose a winner for each, and assign confidence 1–8 (each value once). ${NHL_WEEKEND_SATURDAY_LOCK_SENTENCE} Minimum 4 games required when available.`}
          </p>
        ) : isMultiplier ? (
          <p>{NBA_MULTIPLIER_HOW_TO_BLURB}</p>
        ) : isNba ? (
          <p>
            {`Pick up to 8 games from the Fri–Sun slate, choose a winner for each, and assign confidence 1–8 (each value once). ${NBA_WEEKEND_SATURDAY_LOCK_SENTENCE} Minimum 4 games required when available.`}
          </p>
        ) : (
          <p>
            Pick up to 8 games, choose a winner for each, and assign confidence points. Higher numbers on correct picks = more points.
            Each game locks at first pitch. Minimum 4 games required to play.
          </p>
        )}
      </CollapsibleHowToHint>

      {isMultiplier && existingPicks.length > 0 && (
        <div className="rounded-xl border border-purple-500/30 bg-purple-500/5 px-4 py-4 space-y-3">
          <p className="text-sm font-semibold text-purple-200">
            Locked picks ({existingPicks.length}/{multiplierCardCap})
          </p>
          <div className="space-y-2">
            {existingPicks.map((pick) => (
              <LockedPickRow key={pick.gameId} pick={pick} sport={sport} poolType={poolType} />
            ))}
          </div>
        </div>
      )}

      {isMultiplier && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/8 px-4 py-3 text-sm text-amber-200/90">
          <span className="font-semibold text-amber-200">Money lines:</span>{" "}
          {linesReadyCount} of {games.length} games ready
          {MAX_PICKS === 0
            ? linesReadyCount === 0
              ? " — picks unlock when ESPN posts lines."
              : " — no open lined games right now; check back before tip-offs."
            : ` — you can lock up to ${MAX_PICKS} more this batch.`}
        </div>
      )}

      {/* Game list */}
      <div className="space-y-3">
        {gamesForPicker.map((game) => (
          <GameCard
            key={game.id}
            game={game}
            sport={sport}
            isSelected={selectedIds.includes(game.id)}
            isLocked={isLocked}
            gameHasStarted={isGameStarted(game, sandboxMode)}
            confidence={confidence[game.id]}
            usedPoints={usedPoints}
            pickedTeam={pickedTeams[game.id] ?? null}
            maxPicks={confidenceButtonCount}
            showMoneylines={isMultiplier}
            moneylinePending={isMultiplier && !game.hasMoneyline}
            onTeamClick={(teamId) => handleTeamClick(game.id, teamId)}
            onAssignConfidence={(pts) => assignConfidence(game.id, pts)}
          />
        ))}
      </div>

      {/* Submit button */}
      <Button
        onClick={handleSubmitClick}
        disabled={isLocked || MAX_PICKS === 0 || selectedIds.length < minPicksToSubmit || !allReady}
        className="w-full font-bebas text-xl tracking-wider h-12 bg-purple-600 hover:bg-purple-500 text-white"
      >
        {MAX_PICKS === 0
          ? "No open lined games"
          : selectedIds.length < minPicksToSubmit
            ? isMultiplier
              ? "Select games for this batch"
              : `Select ${MAX_PICKS - selectedIds.length} more game${MAX_PICKS - selectedIds.length === 1 ? "" : "s"}`
            : missingWinner
              ? "Pick a winner for each game"
              : missingPoints
                ? "Assign confidence points"
                : isMultiplier
                  ? `Lock ${selectedIds.length} pick${selectedIds.length === 1 ? "" : "s"}`
                  : "Submit Picks"}
      </Button>

      {/* Tiebreaker dialog — not used for Fast Break Multiplier */}
      <Dialog open={!isMultiplier && showTiebreaker} onOpenChange={setShowTiebreaker}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <TiebreakerGuessDialogTitle />
            <TiebreakerGuessDescription game={tiebreakerMatchup}>
              <span className="block">
                In case of a tie, your guess below decides the winner — closest to the actual number wins.
                Equally close splits the prize. It locks in with your picks.
              </span>
            </TiebreakerGuessDescription>
          </DialogHeader>
          <TiebreakerMatchupLogoStrip game={tiebreakerMatchup} tone="yellow" size={isNhl ? "sm" : "md"} />
          <div className="space-y-4 py-2">
            {isNba ? (
              <div className="space-y-1.5">
                <TiebreakerFieldLabel>Combined Points — Tiebreaker Game</TiebreakerFieldLabel>
                <Input
                  id="tb-points"
                  type="number"
                  min="0"
                  placeholder="e.g. 224"
                  value={tbPoints}
                  onChange={(e) => setTbPoints(e.target.value)}
                  className="text-lg font-mono h-12"
                  autoFocus
                />
              </div>
            ) : isNhl ? (
              <div className="space-y-1.5">
                <TiebreakerFieldLabel>Shots on Goal — Tiebreaker Game</TiebreakerFieldLabel>
                <Input
                  id="tb-shots"
                  type="number"
                  min="0"
                  placeholder="e.g. 58"
                  value={tbShots}
                  onChange={(e) => setTbShots(e.target.value)}
                  className="text-lg font-mono h-12"
                  autoFocus
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <TiebreakerFieldLabel>Runs Scored — Tiebreaker Game</TiebreakerFieldLabel>
                <Input
                  id="tb-runs"
                  type="number"
                  min="0"
                  placeholder="e.g. 9"
                  value={tbRuns}
                  onChange={(e) => setTbRuns(e.target.value)}
                  className="text-lg font-mono h-12"
                  autoFocus
                />
              </div>
            )}
          </div>
          <DialogFooter className="flex flex-row gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setShowTiebreaker(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button
              onClick={handleFinalSubmit}
              disabled={submitting || (isNhl ? !tbShots : isNba ? !tbPoints : !tbRuns)}
              className="flex-1 font-bebas text-xl tracking-widest bg-purple-600 hover:bg-purple-500 text-white"
            >
              {submitting ? "Submitting…" : "Submit Picks"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Prior period results modal */}
      <Dialog open={!!resultsDate} onOpenChange={(open) => { if (!open) setResultsDate(null); }}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-bebas text-2xl tracking-wide">
              {isWeekendSport ? "Last Weekend's Grid" : "Yesterday's Grid"}
            </DialogTitle>
            <DialogDescription>
              {isWeekendSport ? `Pick results for the weekend of ${resultsDate ?? ""}` : `Pick results for ${resultsDate ?? ""}`}
            </DialogDescription>
          </DialogHeader>
          {resultsDate && (
            <CrazyEightsGrid
              poolId={poolId}
              sport={sport}
              sandboxMode={sandboxMode}
              initialDate={resultsDate}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
