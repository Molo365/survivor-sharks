import { useState, useEffect, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, Trophy, Users, CheckCircle2, XCircle } from "lucide-react";
import { TiebreakerActualsCard } from "@/components/TiebreakerActualsCard";
import {
  getGetPoolPickStatusQueryKey,
  useGetPoolPickStatus,
} from "@workspace/api-client-react";
import { PickStatusIndicator } from "@/components/PickStatusIndicator";
import {
  TiebreakerStandingsColumnGuess,
  TiebreakerStandingsColumnHeader,
} from "@/components/TiebreakerStandingsColumn";
import type { TiebreakerMatchupGame } from "@/components/TiebreakerGuessDialogUi";
import {
  crazyEightsCorrectPickPoints,
  crazyEightsWeekendPointsSummary,
  formatCrazyEightsPointsValue,
  isFastBreakMultiplierPoolType,
  roundFastBreakMultiplierPoints,
} from "@/lib/crazyEightsScoring";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PlayerPick {
  pickedTeamId: string;
  pickedTeamName: string;
  pickedTeamLogoUrl: string | null;
  confidencePoints: number | null;
  lockedDecimalOdds?: number | null;
  result: string | null;
}

interface PlayerRow {
  userId: number;
  username: string;
  displayName: string | null;
  picks: Record<string, PlayerPick>;
  tiebreakerShotsOnGoalGuess?: number | null;
  tiebreakerPenaltyMinutesGuess?: number | null;
  tiebreakerPointsGuess?: number | null;
}

interface GridResponse {
  date: string;
  dateLabel: string;
  poolType?: string;
  games: unknown[];
  players: PlayerRow[];
  tiebreakerColumnHeader?: string;
  tiebreakerActualShotsOnGoal?: number | null;
  tiebreakerActualPoints?: number | null;
  tiebreakerMatchup?: TiebreakerMatchupGame | null;
}

interface WeekDayBreakdown {
  date: string;
  dateLabel: string;
  pointsEarned: number;
  pointsPossible: number;
  pending: number;
}

interface WeeklyPlayer {
  rank: number;
  userId: number;
  username: string;
  displayName: string | null;
  weeklyPoints: number;
  days: WeekDayBreakdown[];
}

interface WeeklyLeaderboardResponse {
  weekStart: string;
  weekEnd: string;
  weekLabel: string;
  isCurrentWeek: boolean;
  players: WeeklyPlayer[];
  poolNotStarted?: boolean;
  startsAt?: string;
  sandboxMode?: boolean;
  weekNumber?: number;
  maxWeek?: number;
}

interface TiebreakerPlayer {
  userId: number;
  username: string;
  displayName: string | null;
  stat1Guess: number | null;
  stat2Guess: number | null;
  diff1: number | null;
  diff2: number | null;
}

interface TiebreakerSummary {
  hadTiebreaker: boolean;
  actualStat1?: number | null;
  actualStat2?: number | null;
  tiedPlayers?: TiebreakerPlayer[];
  poolNotStarted?: boolean;
  startsAt?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dayAbbrev(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return SHORT_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function getTodayEt(): string {
  return new Date(Date.now() - 5 * 60 * 60 * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function offsetDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function getMondayEt(): string {
  const today = getTodayEt();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const daysToMon = dow === 0 ? -6 : 1 - dow;
  return new Date(Date.UTC(y, m - 1, d + daysToMon)).toISOString().slice(0, 10);
}

function getCurrentNbaFri(): string {
  const today = getTodayEt();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon … 5=Fri, 6=Sat
  const daysBack = (dow - 5 + 7) % 7; // Fri→0, Sat→1, Sun→2, Mon→3 …
  const friDt = new Date(dt.getTime() - daysBack * 24 * 60 * 60 * 1000);
  return friDt.toISOString().slice(0, 10);
}

function getCurrentNhlSat(): string {
  const today = getTodayEt();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const daysBack = (dow + 1) % 7;
  return new Date(dt.getTime() - daysBack * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Any Fri–Sun ET calendar day → Friday anchor for NBA weekend grid API. */
function nbaWeekendFridayAnchor(anyEtDate: string): string {
  const [y, m, d] = anyEtDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const daysBack = (dow + 2) % 7;
  return new Date(dt.getTime() - daysBack * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function gameEtDateFromIso(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function shortMonthDay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function buildGameDateById(games: unknown[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of games) {
    const g = raw as { id?: string; startTime?: string };
    if (g.id && g.startTime) {
      map.set(g.id, gameEtDateFromIso(g.startTime));
    }
  }
  return map;
}

function picksOnEtDate(
  picks: Record<string, PlayerPick>,
  gameDateById: Map<string, string>,
  dayEt: string,
): Record<string, PlayerPick> {
  const out: Record<string, PlayerPick> = {};
  for (const [gameId, pick] of Object.entries(picks)) {
    if (gameDateById.get(gameId) === dayEt) out[gameId] = pick;
  }
  return out;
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

// ── Rank badge ────────────────────────────────────────────────────────────────

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) return <span className="text-yellow-400 font-bebas text-base sm:text-xl leading-none">🥇</span>;
  if (rank === 2) return <span className="text-slate-300 font-bebas text-base sm:text-xl leading-none">🥈</span>;
  if (rank === 3) return <span className="text-amber-600 font-bebas text-base sm:text-xl leading-none">🥉</span>;
  return <span className="font-bebas text-sm sm:text-lg text-muted-foreground/60 w-6 text-center">{rank}</span>;
}

function formatWeekendPickRecord(won: number, lost: number, pending: number, total: number): string {
  const parts = [
    `${won} win${won === 1 ? "" : "s"}`,
    `${lost} loss${lost === 1 ? "" : "es"}`,
  ];
  if (pending > 0) {
    parts.push(`${pending} still pending`);
  }
  return `${parts.join(", ")} · ${total} pick${total === 1 ? "" : "s"}`;
}

/** Mobile: compact green W, red L, muted pending (no horizontal scroll). Desktop: full sentence. */
function WeekendPickRecord({
  won,
  lost,
  pending,
  total,
}: {
  won: number;
  lost: number;
  pending: number;
  total: number;
}) {
  const aria = formatWeekendPickRecord(won, lost, pending, total);
  return (
    <>
      <div
        className="sm:hidden text-right tabular-nums font-bebas text-[1.05rem] leading-none tracking-tight"
        aria-label={aria}
        title={aria}
      >
        <span className="text-green-400/95">{won}</span>
        <span className="text-muted-foreground/35 mx-px" aria-hidden>
          -
        </span>
        <span className="text-red-400/95">{lost}</span>
        {pending > 0 && (
          <>
            <span className="text-muted-foreground/35 mx-px" aria-hidden>
              -
            </span>
            <span className="text-muted-foreground/70">{pending}</span>
          </>
        )}
      </div>
      <p className="hidden sm:block text-xs text-right text-muted-foreground leading-snug" aria-label={aria}>
        <span className="text-green-400/90">
          {won} win{won === 1 ? "" : "s"}
        </span>
        {", "}
        <span className="text-red-400/90">
          {lost} loss{lost === 1 ? "" : "es"}
        </span>
        {pending > 0 && (
          <>
            {", "}
            <span className="text-muted-foreground/80">{pending} pending</span>
          </>
        )}
        <span className="text-muted-foreground/45">
          {" "}
          · {total} picks
        </span>
      </p>
    </>
  );
}

/** Compact W–L–P for a single day cell (more breathing room than one squished weekend column). */
function WeekendDayRecordMini({
  won,
  lost,
  pending,
}: {
  won: number;
  lost: number;
  pending: number;
}) {
  return (
    <div className="tabular-nums font-bebas text-[11px] leading-none mt-0.5 text-muted-foreground/80">
      <span className="text-green-400/95">{won}</span>
      <span className="text-muted-foreground/35 mx-px">-</span>
      <span className="text-red-400/95">{lost}</span>
      {pending > 0 && (
        <>
          <span className="text-muted-foreground/35 mx-px">-</span>
          <span className="text-muted-foreground/70">{pending}</span>
        </>
      )}
    </div>
  );
}

function formatWeekendPointsLabel(
  pointsEarned: number,
  pointsPossible: number,
  allDone: boolean,
  poolType?: string,
): string {
  const isMultiplier = isFastBreakMultiplierPoolType(poolType);
  if (isMultiplier) {
    const fmt = (n: number) => formatCrazyEightsPointsValue(n, poolType!, { hasMultiplierOdds: true });
    if (allDone) return `${fmt(pointsEarned)} points`;
    return `${fmt(pointsEarned)} of ${fmt(pointsPossible)} pts`;
  }
  if (allDone) {
    return `${pointsEarned} point${pointsEarned === 1 ? "" : "s"}`;
  }
  return `${pointsEarned} of ${pointsPossible} pts`;
}

function formatWeekendPointsDisplay(
  pointsEarned: number,
  pointsPossible: number,
  allDone: boolean,
  poolType?: string,
): { main: string; suffix: string | null } {
  const isMultiplier = isFastBreakMultiplierPoolType(poolType);
  const fmt = (n: number) =>
    formatCrazyEightsPointsValue(n, poolType ?? "crazy_8s", { hasMultiplierOdds: isMultiplier });
  return {
    main: fmt(pointsEarned),
    suffix: allDone ? null : `/${fmt(pointsPossible)}`,
  };
}

// ── Sport-specific tiebreaker label config ────────────────────────────────────

function tbLabels(sport: string): { tb1Label: string; tb2Label: string; abbrLabel1: string; abbrLabel2: string } {
  if (sport === "nhl") return { tb1Label: "Combined shots on goal", tb2Label: "Combined penalty minutes", abbrLabel1: "SOG", abbrLabel2: "PIM" };
  if (sport === "nba") return { tb1Label: "Combined total points", tb2Label: "Combined 3-pointers made", abbrLabel1: "PTS", abbrLabel2: "3PM" };
  return { tb1Label: "Combined runs scored", tb2Label: "Combined strikeouts", abbrLabel1: "R", abbrLabel2: "K" };
}

// ── Day pick detail panel ─────────────────────────────────────────────────────
// Fetches the grid for a specific date and shows one player's 8 picks.

function CrazyEightsDayPanel({
  poolId,
  userId,
  date,
  sport = "mlb",
  poolType = "crazy_8s",
}: {
  poolId: number;
  userId: number;
  date: string;
  sport?: string;
  poolType?: string;
}) {
  const gridDate = sport === "nba" ? nbaWeekendFridayAnchor(date) : date;
  const { data, isLoading } = useQuery<GridResponse>({
    queryKey: ["crazy-eights-grid", poolId, gridDate, sport, date],
    queryFn: () =>
      authedFetch<GridResponse>(`/api/pools/${poolId}/crazy-eights/grid?date=${gridDate}`),
    staleTime: 30_000,
  });

  if (isLoading) {
    return (
      <div className="px-3 py-3 space-y-2 border-t border-border/10 bg-muted/5">
        {[1, 2, 3].map((i) => <Skeleton key={i} className="h-9 w-full rounded-lg" />)}
      </div>
    );
  }

  const playerRow = data?.players.find((p) => p.userId === userId);
  const gameDateById = buildGameDateById(data?.games ?? []);
  const dayPicks = playerRow
    ? Object.entries(playerRow.picks).filter(([gameId]) =>
        sport === "nba" ? gameDateById.get(gameId) === date : true,
      )
    : [];
  const picks = dayPicks.map(([, pick]) => pick);
  const effectivePoolType = data?.poolType ?? poolType;
  const isMultiplier = isFastBreakMultiplierPoolType(effectivePoolType);

  if (picks.length === 0) {
    return (
      <div className="px-3 py-3 text-sm text-center text-muted-foreground border-t border-border/10 bg-muted/5">
        No picks recorded for this day.
      </div>
    );
  }

  const sorted = [...picks].sort((a, b) => (b.confidencePoints ?? 0) - (a.confidencePoints ?? 0));

  return (
    <div className="px-3 py-3 space-y-1.5 border-t border-border/10 bg-muted/5">
      {sorted.map((pick, i) => (
        <div
          key={i}
          className={cn(
            "flex items-center gap-3 rounded-lg px-3 py-2.5 border",
            pick.result === "correct"
              ? "bg-green-500/[0.08] border-green-500/20"
              : pick.result === "incorrect"
              ? "bg-red-500/[0.08] border-red-500/20"
              : "bg-card/40 border-border/20",
          )}
        >
          {/* Result icon */}
          <div className="shrink-0 w-4">
            {pick.result === "correct" ? (
              <CheckCircle2 className="w-4 h-4 text-green-400" />
            ) : pick.result === "incorrect" ? (
              <XCircle className="w-4 h-4 text-red-400" />
            ) : (
              <div className="w-4 h-4 rounded-full border-2 border-primary/30" />
            )}
          </div>

          {/* Team logo + name */}
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            {pick.pickedTeamLogoUrl && (
              <img src={pick.pickedTeamLogoUrl} alt="" className="w-5 h-5 object-contain shrink-0" />
            )}
            <span className={cn(
              "font-medium text-sm truncate",
              pick.result === "correct" ? "text-green-300"
                : pick.result === "incorrect" ? "text-red-300"
                : "text-foreground",
            )}>
              {pick.pickedTeamName}
            </span>
          </div>

          {/* Confidence points (× odds for multiplier) */}
          <div className="text-right shrink-0 tabular-nums">
            <span
              className={cn(
                "font-bebas text-lg leading-none",
                pick.result === "correct"
                  ? "text-green-400"
                  : pick.result === "incorrect"
                  ? "text-red-400/60"
                  : "text-muted-foreground/50",
              )}
            >
              {formatCrazyEightsPointsValue(
                isMultiplier && pick.result === "correct"
                  ? crazyEightsCorrectPickPoints(effectivePoolType, pick)
                  : (pick.confidencePoints ?? 0),
                effectivePoolType,
                { hasMultiplierOdds: isMultiplier },
              )}
            </span>
            {isMultiplier && (
              <div className="text-[9px] text-muted-foreground/45 leading-none mt-0.5">
                conf {pick.confidencePoints ?? "—"}
                {pick.lockedDecimalOdds != null && ` × ${pick.lockedDecimalOdds.toFixed(2)}`}
              </div>
            )}
            {!isMultiplier && <span className="text-[9px] text-muted-foreground/40">pts</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function CrazyEightsLeaderboard({
  poolId,
  sport = "mlb",
  poolType = "crazy_8s",
  sandboxMode = false,
  poolCurrentWeek = 1,
  defaultToPreviousWeek = false,
  poolIsActive = true,
  periodStart,
  usePeriodSelector = false,
}: {
  poolId: number;
  sport?: string;
  poolType?: string;
  sandboxMode?: boolean;
  poolCurrentWeek?: number;
  defaultToPreviousWeek?: boolean;
  poolIsActive?: boolean;
  periodStart?: string;
  usePeriodSelector?: boolean;
}) {
  const { user } = useAuth();
  const isNhl = sport === "nhl";
  const isNba = sport === "nba";
  const isWeekend = isNhl || isNba;

  const { data: pickStatuses } = useGetPoolPickStatus(poolId, {
    query: {
      enabled: !!poolId && !!user,
      queryKey: getGetPoolPickStatusQueryKey(poolId),
      refetchInterval: 30_000,
    },
  });
  const pickStatusByUserId = new Map(
    (pickStatuses ?? []).map((status) => [status.userId, status.pickStatus]),
  );

  // ── State (all hooks before any conditional return) ────────────────────────

  const [nhlDate, setNhlDate] = useState(() => {
    if (!isWeekend) return "";
    if (sandboxMode) return "";
    return isNba ? getCurrentNbaFri() : getCurrentNhlSat();
  });

  const isMlbSandboxBoard = !isWeekend && sandboxMode;

  const [mlbWeekOf, setMlbWeekOf] = useState(() => {
    const monday = getMondayEt();
    if (defaultToPreviousWeek) {
      const [y, m, d] = monday.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d - 7)).toISOString().slice(0, 10);
    }
    return monday;
  });

  const [mlbSandboxWeekNumber, setMlbSandboxWeekNumber] = useState(() => {
    if (defaultToPreviousWeek) return Math.max(1, poolCurrentWeek - 1);
    return poolCurrentWeek;
  });

  useEffect(() => {
    if (!isMlbSandboxBoard) return;
    setMlbSandboxWeekNumber((prev) => (prev > poolCurrentWeek ? poolCurrentWeek : prev));
  }, [isMlbSandboxBoard, poolCurrentWeek]);

  // Expand state: which (userId, date) cell is open — shared across both paths
  const [openCell, setOpenCell] = useState<{ userId: number; date: string } | null>(null);

  // ── Queries ────────────────────────────────────────────────────────────────

  const gridQueryKey = usePeriodSelector
    ? ["crazy-eights-grid", poolId, periodStart ?? "current"]
    : ["crazy-eights-grid", poolId, nhlDate];

  const gridUrl = usePeriodSelector
    ? `/api/pools/${poolId}/crazy-eights/grid${periodStart ? `?periodStart=${encodeURIComponent(periodStart)}` : ""}`
    : `/api/pools/${poolId}/crazy-eights/grid?date=${nhlDate}`;

  const { data: nhlData, isLoading: nhlLoading } = useQuery<GridResponse>({
    queryKey: gridQueryKey,
    queryFn: () => authedFetch<GridResponse>(gridUrl),
    enabled: !!user && isWeekend,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const mlbLeaderboardUrl = isMlbSandboxBoard
    ? `/api/pools/${poolId}/crazy-eights/weekly-leaderboard?weekNumber=${mlbSandboxWeekNumber}`
    : `/api/pools/${poolId}/crazy-eights/weekly-leaderboard?weekOf=${mlbWeekOf}`;

  const { data: mlbData, isLoading: mlbLoading } = useQuery<WeeklyLeaderboardResponse>({
    queryKey: isMlbSandboxBoard
      ? ["crazy-eights-weekly-leaderboard", poolId, "sandbox", mlbSandboxWeekNumber]
      : ["crazy-eights-weekly-leaderboard", poolId, mlbWeekOf],
    queryFn: () => authedFetch<WeeklyLeaderboardResponse>(mlbLeaderboardUrl),
    enabled: !!user && !isWeekend,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  // Tiebreaker summary — only fetched once the pool is closed
  const { data: tiebreakerData } = useQuery<TiebreakerSummary>({
    queryKey: ["crazy-eights-tiebreaker-summary", poolId],
    queryFn: () => authedFetch<TiebreakerSummary>(`/api/pools/${poolId}/crazy-eights/tiebreaker-summary`),
    enabled: !!user && !poolIsActive,
    staleTime: 10 * 60 * 1000, // 10 min — closed pool stats are stable
  });

  // Lock in NHL anchor date on first load (sandbox NHL resolves date from server)
  useEffect(() => {
    if (usePeriodSelector) return;
    if (isWeekend && nhlDate === "" && nhlData?.date) setNhlDate(nhlData.date);
  }, [usePeriodSelector, isWeekend, nhlDate, nhlData?.date]);

  const currentMonday = getMondayEt();
  const isCurrentMlbWeek = isMlbSandboxBoard
    ? mlbSandboxWeekNumber >= (mlbData?.maxWeek ?? poolCurrentWeek)
    : mlbWeekOf >= currentMonday;

  function toggleCell(userId: number, date: string) {
    setOpenCell((prev) =>
      prev?.userId === userId && prev.date === date ? null : { userId, date },
    );
  }

  // ── Tiebreaker card helper ─────────────────────────────────────────────────

  function TiebreakerCard() {
    if (!tiebreakerData?.hadTiebreaker || !tiebreakerData.tiedPlayers) return null;
    const labels = tbLabels(sport);
    // Map crazy_8s generic field names to TiebreakerActualsCard's NFL-named props
    const mappedPlayers = tiebreakerData.tiedPlayers.map(p => ({
      userId: p.userId,
      username: p.username,
      displayName: p.displayName,
      tiebreakerPassingYardsGuess: p.stat1Guess,
      tiebreakerRushingYardsGuess: p.stat2Guess,
      tiebreakerDiff1: p.diff1,
      tiebreakerDiff2: p.diff2,
    }));
    const showSecondary = sport !== "nhl";
    return (
      <TiebreakerActualsCard
        actualPassingYards={tiebreakerData.actualStat1 ?? null}
        actualRushingYards={showSecondary ? (tiebreakerData.actualStat2 ?? null) : null}
        tiedPlayers={mappedPlayers}
        tb1Label={labels.tb1Label}
        tb2Label={labels.tb2Label}
        abbrLabel1={labels.abbrLabel1}
        abbrLabel2={labels.abbrLabel2}
        showSecondaryStat={showSecondary}
      />
    );
  }

  // ── NHL render — unchanged date-based leaderboard ─────────────────────────

  if (isWeekend) {
    const boardPoolType = nhlData?.poolType ?? poolType;
    const isMultiplierBoard = isFastBreakMultiplierPoolType(boardPoolType);
    const maxDate = sandboxMode ? (nhlData?.date ?? "") : isNba ? getCurrentNbaFri() : getCurrentNhlSat();
    const isAtMax = nhlDate === "" || nhlDate >= maxDate;
    const showWeekNav = !usePeriodSelector;

    const ranked = (nhlData?.players ?? [])
      .map((p) => {
        const picks = Object.values(p.picks);
        const won = picks.filter((pk) => pk.result === "correct");
        const pending = picks.filter((pk) => pk.result == null || pk.result === "pending");
        const lost = picks.filter((pk) => pk.result === "incorrect");
        const pointsEarned = picks.reduce(
          (s, pk) => s + crazyEightsCorrectPickPoints(boardPoolType, pk),
          0,
        );
        const pointsPossible = picks.reduce((s, pk) => {
          const cp = pk.confidencePoints ?? 0;
          if (isMultiplierBoard) {
            const dec = pk.lockedDecimalOdds;
            if (dec != null && Number.isFinite(dec) && dec >= 1) {
              return s + roundFastBreakMultiplierPoints(cp * dec);
            }
            return s + cp;
          }
          return s + cp;
        }, 0);
        const totals = isMultiplierBoard
          ? {
              pointsEarned: roundFastBreakMultiplierPoints(pointsEarned),
              pointsPossible: roundFastBreakMultiplierPoints(pointsPossible),
            }
          : { pointsEarned, pointsPossible };
        return {
          ...p,
          won: won.length,
          lost: lost.length,
          pending: pending.length,
          total: picks.length,
          ...totals,
        };
      })
      .sort((a, b) => b.pointsEarned - a.pointsEarned || b.pointsPossible - a.pointsPossible);

    if (nhlLoading) {
      return (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          {showWeekNav ? (
            <button
              onClick={() => setNhlDate((d) => offsetDate(d, -7))}
              className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          ) : (
            <div className="w-8" />
          )}
          <div className="text-center">
            <p className="font-bebas text-lg tracking-wide leading-none">{nhlData?.dateLabel ?? nhlDate}</p>
            {showWeekNav && isAtMax && (
              <span className="text-[10px] text-purple-400 font-semibold uppercase tracking-wider">This Weekend</span>
            )}
          </div>
          {showWeekNav ? (
            <button
              onClick={() => setNhlDate((d) => offsetDate(d, 7))}
              disabled={isAtMax}
              className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <div className="w-8" />
          )}
        </div>

        {ranked.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <Users className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="font-bebas text-2xl tracking-wide mb-1">No Picks Yet</p>
            <p className="text-sm">Nobody has submitted picks for this weekend.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-border/40 overflow-hidden">
            {(() => {
              if (isMultiplierBoard && isNba && nhlData) {
                const todayEt = getTodayEt();
                const fridayAnchor = nhlData.date;
                const weekendDays = [
                  fridayAnchor,
                  offsetDate(fridayAnchor, 1),
                  offsetDate(fridayAnchor, 2),
                ];
                const gameDateById = buildGameDateById(nhlData.games);

                return (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[340px] border-collapse text-sm">
                      <thead>
                        <tr className="bg-muted/[0.06] border-b border-border/30 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-muted-foreground/55">
                          <th className="sticky left-0 z-10 bg-card/95 backdrop-blur-sm text-left px-3 py-2.5 min-w-[7.5rem] sm:min-w-[9rem] font-bold">
                            Player
                          </th>
                          {weekendDays.map((date) => (
                            <th key={date} className="px-1 py-2 text-center font-bold normal-case">
                              <div>{dayAbbrev(date)}</div>
                              <div className="text-[8px] font-semibold text-muted-foreground/45 tracking-normal">
                                {shortMonthDay(date)}
                              </div>
                            </th>
                          ))}
                          <th className="px-3 py-2.5 text-right pr-3 font-bold">Pts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ranked.map((player, idx) => {
                          const rank = idx + 1;
                          const isMe = player.userId === user?.id;
                          const isPanelOpen = openCell?.userId === player.userId;
                          const allDone = player.pending === 0;
                          const pointsDisplay = formatWeekendPointsDisplay(
                            player.pointsEarned,
                            player.pointsPossible,
                            allDone,
                            boardPoolType,
                          );
                          const rowBg = isMe
                            ? "bg-purple-500/[0.06]"
                            : idx % 2 === 1
                            ? "bg-muted/[0.02]"
                            : "bg-transparent";

                          return (
                            <Fragment key={player.userId}>
                              <tr className={cn("border-b border-border/15", rowBg, isPanelOpen && "border-b-0")}>
                                <td
                                  className={cn(
                                    "sticky left-0 z-10 px-3 py-2.5 border-r border-border/20 min-w-[7.5rem] sm:min-w-[9rem]",
                                    isMe ? "bg-[hsl(215,50%,7%)]" : "bg-card",
                                  )}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <RankBadge rank={rank} />
                                    <PickStatusIndicator
                                      status={pickStatusByUserId.get(player.userId)}
                                      className="shrink-0"
                                    />
                                    <span
                                      className={cn(
                                        "font-semibold text-sm truncate",
                                        isMe ? "text-purple-300" : "text-foreground",
                                      )}
                                    >
                                      {player.displayName ?? player.username}
                                    </span>
                                    {isMe && (
                                      <span className="text-[9px] bg-purple-500/20 text-purple-300 px-1 py-0.5 rounded font-bold uppercase shrink-0">
                                        You
                                      </span>
                                    )}
                                  </div>
                                </td>
                                {weekendDays.map((date) => {
                                  const dayPickMap = picksOnEtDate(player.picks, gameDateById, date);
                                  const dayKeys = Object.keys(dayPickMap);
                                  const daySummary = crazyEightsWeekendPointsSummary(dayPickMap, boardPoolType);
                                  const won = Object.values(dayPickMap).filter((p) => p.result === "correct").length;
                                  const lost = Object.values(dayPickMap).filter((p) => p.result === "incorrect").length;
                                  const pending = Object.values(dayPickMap).filter(
                                    (p) => p.result == null || p.result === "pending",
                                  ).length;
                                  const isPast = date < todayEt;
                                  const isToday = date === todayEt;
                                  const isCellOpen = isPanelOpen && openCell?.date === date;
                                  const hasPicks = dayKeys.length > 0;

                                  return (
                                    <td key={date} className={cn("px-1 py-2 text-center", rowBg)}>
                                      {hasPicks ? (
                                        <button
                                          type="button"
                                          title={`View ${dayAbbrev(date)} picks`}
                                          onClick={() => toggleCell(player.userId, date)}
                                          className={cn(
                                            "w-[3.25rem] sm:w-14 min-h-[2.75rem] flex flex-col items-center justify-center rounded-md border mx-auto transition-all cursor-pointer px-0.5",
                                            isCellOpen
                                              ? "ring-2 ring-primary/50 border-primary/50 bg-primary/10"
                                              : daySummary.earned > 0
                                              ? "bg-green-500/10 border-green-500/30 hover:bg-green-500/20"
                                              : pending > 0
                                              ? "bg-amber-500/10 border-amber-500/30 hover:bg-amber-500/20"
                                              : "bg-muted/20 border-border/30 hover:bg-muted/30",
                                          )}
                                        >
                                          <span
                                            className={cn(
                                              "font-bebas text-sm leading-none tabular-nums",
                                              daySummary.earned > 0
                                                ? "text-green-400"
                                                : pending > 0
                                                ? "text-amber-400/90"
                                                : "text-muted-foreground/50",
                                            )}
                                          >
                                            {formatCrazyEightsPointsValue(daySummary.earned, boardPoolType, {
                                              hasMultiplierOdds: true,
                                            })}
                                          </span>
                                          <WeekendDayRecordMini won={won} lost={lost} pending={pending} />
                                        </button>
                                      ) : isPast || isToday ? (
                                        <div
                                          className={cn(
                                            "w-[3.25rem] sm:w-14 h-11 flex items-center justify-center rounded-md border mx-auto",
                                            isToday
                                              ? "border-primary/20 bg-primary/5"
                                              : "border-border/15 bg-transparent",
                                          )}
                                        >
                                          <span
                                            className={cn(
                                              "text-xs",
                                              isToday ? "text-primary/30" : "text-muted-foreground/25",
                                            )}
                                          >
                                            —
                                          </span>
                                        </div>
                                      ) : (
                                        <div className="w-[3.25rem] sm:w-14 h-11 flex items-center justify-center rounded-md border border-border/10 bg-transparent mx-auto">
                                          <span className="text-[10px] text-muted-foreground/15">·</span>
                                        </div>
                                      )}
                                    </td>
                                  );
                                })}
                                <td className={cn("px-3 py-2 text-right tabular-nums", rowBg)}>
                                  <div
                                    className={cn(
                                      "font-bebas text-lg sm:text-xl leading-none",
                                      player.pointsEarned > 0 ? "text-green-400" : "text-muted-foreground/45",
                                    )}
                                  >
                                    {pointsDisplay.main}
                                  </div>
                                  {pointsDisplay.suffix != null && (
                                    <div className="font-bebas text-[11px] leading-none mt-0.5 text-muted-foreground/45">
                                      {`of ${pointsDisplay.suffix.replace(/^\//, "")}`}
                                    </div>
                                  )}
                                </td>
                              </tr>
                              {isPanelOpen && openCell && (
                                <tr className="border-b border-border/15">
                                  <td colSpan={weekendDays.length + 2} className="p-0">
                                    <CrazyEightsDayPanel
                                      poolId={poolId}
                                      userId={player.userId}
                                      date={openCell.date}
                                      sport="nba"
                                      poolType={boardPoolType}
                                    />
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              }

              const showTb = !isMultiplierBoard && !!nhlData?.tiebreakerColumnHeader;
              const tbSport = isNba ? "nba" : "nhl";
              const tbActual = isNba
                ? nhlData?.tiebreakerActualPoints
                : nhlData?.tiebreakerActualShotsOnGoal;
              const rowGrid = showTb
                ? "grid-cols-[2.25rem_minmax(0,1fr)_2.5rem_3rem_minmax(5.75rem,6.75rem)] sm:grid-cols-[2.5rem_minmax(0,1.15fr)_minmax(8rem,1fr)_4rem_minmax(5rem,5.75rem)]"
                : isMultiplierBoard
                  ? "grid-cols-[2.25rem_minmax(0,1fr)_3.25rem_minmax(4.75rem,5.5rem)] sm:grid-cols-[2.5rem_minmax(0,1.2fr)_3.75rem_minmax(5rem,5.75rem)]"
                  : "grid-cols-[2.25rem_minmax(0,1fr)_2.75rem_minmax(3.5rem,4.25rem)] sm:grid-cols-[2.5rem_minmax(0,1.2fr)_minmax(9rem,1fr)_4.5rem]";
              return (
                <>
                  <div
                    className={cn(
                      "grid gap-x-3 sm:gap-x-4 items-end px-3 sm:px-4 py-2.5 bg-muted/[0.06] border-b border-border/30 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-muted-foreground/55",
                      rowGrid,
                    )}
                  >
                    <span aria-hidden />
                    <span className="text-left">Player</span>
                    <span className="text-right leading-snug normal-case font-medium text-muted-foreground/65">
                      <span className="sm:hidden">W-L</span>
                      <span className="hidden sm:inline">Wins & losses</span>
                    </span>
                    <span className="text-right pr-1">{isMultiplierBoard ? "Pts" : "Points"}</span>
                    {showTb && nhlData.tiebreakerColumnHeader && (
                      <TiebreakerStandingsColumnHeader
                        sport={tbSport}
                        layout="stacked"
                        matchup={nhlData.tiebreakerMatchup ?? null}
                        headerFallback={nhlData.tiebreakerColumnHeader}
                        actual={tbActual}
                      />
                    )}
                  </div>
                  <div className="divide-y divide-border/20">
                    {ranked.map((player, idx) => {
                      const rank = idx + 1;
                      const isMe = player.userId === user?.id;
                      const allDone = player.pending === 0;
                      const pointsLine = formatWeekendPointsLabel(
                        player.pointsEarned,
                        player.pointsPossible,
                        allDone,
                        boardPoolType,
                      );
                      const pointsDisplay = formatWeekendPointsDisplay(
                        player.pointsEarned,
                        player.pointsPossible,
                        allDone,
                        boardPoolType,
                      );
                      return (
                        <div
                          key={player.userId}
                          className={cn(
                            "grid gap-x-3 sm:gap-x-4 gap-y-1 items-center px-3 sm:px-4 py-3 sm:py-3.5",
                            rowGrid,
                            isMe ? "bg-purple-500/[0.06]" : idx % 2 === 1 ? "bg-muted/[0.02]" : "bg-transparent",
                            rank === 1 && "bg-yellow-500/[0.04]",
                          )}
                        >
                          <div className="flex items-center justify-center">
                            <RankBadge rank={rank} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <PickStatusIndicator
                                status={pickStatusByUserId.get(player.userId)}
                                className="shrink-0"
                              />
                              <span className={cn("font-semibold text-sm sm:text-base truncate", isMe ? "text-purple-300" : "text-foreground")}>
                                {player.displayName ?? player.username}
                              </span>
                              {isMe && (
                                <span className="text-[9px] bg-purple-500/20 text-purple-300 px-1.5 py-0.5 rounded font-bold uppercase tracking-wider shrink-0">You</span>
                              )}
                            </div>
                          </div>
                          <WeekendPickRecord
                            won={player.won}
                            lost={player.lost}
                            pending={player.pending}
                            total={player.total}
                          />
                          <div className="text-right pr-1 tabular-nums">
                            {isMultiplierBoard && pointsDisplay.suffix != null ? (
                              <>
                                <div
                                  className={cn(
                                    "font-bebas text-lg sm:text-xl leading-none",
                                    player.pointsEarned > 0 ? "text-green-400" : "text-muted-foreground/45",
                                  )}
                                >
                                  {pointsDisplay.main}
                                </div>
                                <div className="font-bebas text-xs sm:text-sm leading-none mt-0.5 text-muted-foreground/45">
                                  {`of ${pointsDisplay.suffix.replace(/^\//, "")}`}
                                </div>
                              </>
                            ) : (
                              <span
                                className={cn(
                                  "font-bebas text-xl sm:text-2xl leading-none",
                                  player.pointsEarned > 0 ? "text-green-400" : "text-muted-foreground/45",
                                )}
                              >
                                {pointsDisplay.main}
                                {pointsDisplay.suffix != null && (
                                  <span className="font-bebas text-sm text-muted-foreground/40">{pointsDisplay.suffix}</span>
                                )}
                              </span>
                            )}
                            <p className="text-[9px] text-muted-foreground/50 leading-tight mt-0.5 hidden sm:block">{pointsLine}</p>
                          </div>
                          {showTb && (
                            <TiebreakerStandingsColumnGuess
                              guess={isNba ? player.tiebreakerPointsGuess : player.tiebreakerShotsOnGoalGuess}
                              className="min-w-[5.75rem] sm:min-w-[2.25rem]"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {ranked.length > 0 && (
          <p className="text-[11px] text-muted-foreground/50 text-center flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-green-400" aria-hidden />
              Submitted
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-sky-400" aria-hidden />
              Incomplete
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-red-400" aria-hidden />
              No picks
            </span>
          </p>
        )}
        {ranked.length > 0 && (
          <p className="text-[11px] text-muted-foreground/40 text-center">
            {isMultiplierBoard && isNba
              ? "Tap Fri, Sat, or Sun to see picks · Points = confidence × locked decimal odds on correct picks only"
              : poolType === "fast_break_multiplier"
              ? "Points = confidence × locked decimal odds on correct picks only"
              : "Points earned = confidence points from correct picks only"}
          </p>
        )}

        {/* Tiebreaker actuals card — only when pool is closed and a tiebreaker was used */}
        <TiebreakerCard />
      </div>
    );
  }

  // ── MLB weekly render ──────────────────────────────────────────────────────

  if (mlbLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  const players = mlbData?.players ?? [];
  const weekLabel = mlbData?.weekLabel ?? "";
  const weekStart = mlbData?.weekStart ?? "";

  // Mon–Sun date strings for column headers
  const weekDays = weekStart
    ? Array.from({ length: 7 }, (_, i) => offsetDate(weekStart, i))
    : [];

  const todayEt = getTodayEt();
  const weekWinner = !isCurrentMlbWeek && players.length > 0 ? players[0] : null;

  // Table min-width: sticky player col (100 mobile / 150 desktop) + 7 day cols (52px each) + total col (80)
  const minWidth = Math.max(380, 100 + weekDays.length * 52 + 80);

  return (
    <div className="space-y-4">
      {/* Week nav */}
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={() => {
            if (isMlbSandboxBoard) {
              setMlbSandboxWeekNumber((w) => Math.max(1, w - 1));
            } else {
              setMlbWeekOf((w) => offsetDate(w, -7));
            }
            setOpenCell(null);
          }}
          disabled={isMlbSandboxBoard && mlbSandboxWeekNumber <= 1}
          className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="text-center">
          <p className="font-bebas text-lg tracking-wide leading-none">{weekLabel}</p>
          {isCurrentMlbWeek && (
            <span className="text-[10px] text-purple-400 font-semibold uppercase tracking-wider">This Week</span>
          )}
        </div>
        <button
          onClick={() => {
            if (isMlbSandboxBoard) {
              setMlbSandboxWeekNumber((w) => w + 1);
            } else {
              setMlbWeekOf((w) => offsetDate(w, 7));
            }
            setOpenCell(null);
          }}
          disabled={isCurrentMlbWeek}
          className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Winner banner — shown when viewing a completed past week */}
      {weekWinner && (
        <div className="rounded-lg border border-yellow-500/40 bg-gradient-to-r from-yellow-500/10 to-amber-600/5 px-4 py-3.5 flex items-center gap-3">
          <Trophy className="w-5 h-5 text-yellow-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-yellow-400 mb-0.5">Week Winner</p>
            <p className="font-bebas text-lg tracking-wide leading-none text-foreground truncate">
              {weekWinner.displayName ?? weekWinner.username}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="font-bebas text-2xl text-yellow-400 leading-none">{weekWinner.weeklyPoints}</p>
            <p className="text-[10px] text-muted-foreground/60 uppercase tracking-wider">pts</p>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-border/40 overflow-hidden">
        <div className="overflow-x-auto">
          <table
            className="w-full text-sm border-separate border-spacing-0"
            style={{ minWidth: `${minWidth}px` }}
          >
            <thead>
              <tr className="bg-muted/[0.05]">
                {/* Sticky player header */}
                <th className="sticky left-0 z-20 bg-card px-3 py-2 border-b border-border/30 border-r border-border/20 text-left font-bebas text-xs tracking-wider text-muted-foreground/40 min-w-[100px] sm:min-w-[150px]">
                  Player
                </th>
                {/* Day headers */}
                {weekDays.map((date) => (
                  <th
                    key={date}
                    className={cn(
                      "px-1 py-2 text-center border-b border-border/30 font-bold text-[9px] uppercase tracking-wider whitespace-nowrap",
                      date === todayEt ? "text-primary" : "text-muted-foreground/40",
                    )}
                    style={{ width: 52 }}
                  >
                    {dayAbbrev(date)}
                  </th>
                ))}
                {/* Total header */}
                <th
                  className="px-3 py-2 text-right border-b border-border/30 font-bold text-[9px] uppercase tracking-wider text-muted-foreground/40 whitespace-nowrap"
                  style={{ width: 80 }}
                >
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {players.length === 0 ? (
                <tr>
                  <td
                    colSpan={weekDays.length + 2}
                    className="py-12 text-center text-sm text-muted-foreground"
                  >
                    <Users className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    No picks yet this week.
                  </td>
                </tr>
              ) : (
                players.map((player, idx) => {
                  const isMe = player.userId === user?.id;
                  const dayMap = new Map(player.days.map((d) => [d.date, d]));
                  const isPanelOpen = openCell?.userId === player.userId;
                  const rowBg = isMe
                    ? "bg-primary/5"
                    : idx % 2 === 0
                    ? "bg-transparent"
                    : "bg-muted/[0.03]";

                  return (
                    <Fragment key={player.userId}>
                      <tr className={cn("border-b border-border/10", isPanelOpen && "border-b-0")}>
                        {/* Sticky player cell */}
                        <td
                          className={cn(
                            "sticky left-0 z-20 px-3 py-1.5 sm:py-2.5 border-r border-border/20 min-w-[100px] sm:min-w-[150px]",
                            isMe ? "bg-[hsl(215,50%,7%)]" : "bg-card",
                          )}
                        >
                          <div className="flex items-center gap-2">
                            <PickStatusIndicator
                              status={pickStatusByUserId.get(player.userId)}
                            />
                            <span
                              className={cn(
                                "font-bebas text-base w-5 shrink-0 text-center",
                                player.rank === 1
                                  ? "text-yellow-400"
                                  : player.rank === 2
                                  ? "text-zinc-300"
                                  : player.rank === 3
                                  ? "text-amber-600"
                                  : "text-muted-foreground/40",
                              )}
                            >
                              {player.rank}
                            </span>
                            <span className={cn("font-medium text-sm truncate", isMe ? "text-primary" : "text-foreground")}>
                              {player.displayName || player.username}
                              {isMe && (
                                <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-primary/50">you</span>
                              )}
                            </span>
                          </div>
                        </td>

                        {/* Per-day cells */}
                        {weekDays.map((date) => {
                          const day = dayMap.get(date);
                          const isPast = date < todayEt;
                          const isToday = date === todayEt;
                          const isCellOpen = isPanelOpen && openCell?.date === date;

                          return (
                            <td key={date} className={cn("px-0.5 py-1.5 text-center", rowBg)}>
                              {day ? (
                                <button
                                  type="button"
                                  title={`View ${dayAbbrev(date)} picks`}
                                  onClick={() => toggleCell(player.userId, date)}
                                  className={cn(
                                    "w-10 h-9 flex flex-col items-center justify-center rounded-md border mx-auto transition-all cursor-pointer",
                                    isCellOpen
                                      ? "ring-2 ring-primary/50 border-primary/50 bg-primary/10"
                                      : day.pointsEarned > 0
                                      ? "bg-green-500/10 border-green-500/30 hover:bg-green-500/20"
                                      : day.pending > 0
                                      ? "bg-amber-500/10 border-amber-500/30 hover:bg-amber-500/20"
                                      : "bg-muted/20 border-border/30 hover:bg-muted/30",
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "font-bebas text-sm leading-none",
                                      isCellOpen
                                        ? "text-primary"
                                        : day.pointsEarned > 0
                                        ? "text-green-400"
                                        : day.pending > 0
                                        ? "text-amber-400"
                                        : "text-muted-foreground/50",
                                    )}
                                  >
                                    {day.pointsEarned}
                                  </span>
                                  {day.pending > 0 && (
                                    <span className="text-[8px] text-amber-400/50 leading-none">pend</span>
                                  )}
                                </button>
                              ) : (isPast || isToday) ? (
                                <div
                                  className={cn(
                                    "w-10 h-9 flex items-center justify-center rounded-md border mx-auto",
                                    isToday
                                      ? "border-primary/20 bg-primary/5"
                                      : "border-border/15 bg-transparent",
                                  )}
                                >
                                  <span className={cn("text-xs", isToday ? "text-primary/30" : "text-muted-foreground/20")}>—</span>
                                </div>
                              ) : (
                                <div className="w-10 h-9 flex items-center justify-center rounded-md border border-border/10 bg-transparent mx-auto">
                                  <span className="text-[10px] text-muted-foreground/15">·</span>
                                </div>
                              )}
                            </td>
                          );
                        })}

                        {/* Weekly total */}
                        <td className={cn("px-3 py-1.5 sm:py-2.5 text-right", rowBg)}>
                          <span className="font-bebas text-xl text-foreground">{player.weeklyPoints}</span>
                          <div className="text-[10px] text-muted-foreground/50 leading-none">pts</div>
                        </td>
                      </tr>

                      {/* Expandable pick detail panel */}
                      {isPanelOpen && openCell && (
                        <tr className="border-b border-border/10">
                          <td colSpan={weekDays.length + 2} className="p-0">
                            <CrazyEightsDayPanel
                              poolId={poolId}
                              userId={player.userId}
                              date={openCell.date}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground/40 text-center">
        Points accumulate Mon–Sun · Winner declared Sunday night
      </p>

      {/* Tiebreaker actuals card — only when pool is closed and a tiebreaker was used */}
      <TiebreakerCard />
    </div>
  );
}
