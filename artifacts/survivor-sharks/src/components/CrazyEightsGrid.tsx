import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  crazyEightsGridCellPointsLabel,
  crazyEightsWeekendPointsSummary,
  formatCrazyEightsPointsValue,
  formatCrazyEightsWeekendPointsLabel,
  isFastBreakMultiplierPoolType,
} from "@/lib/crazyEightsScoring";
import { ChevronLeft, ChevronRight, AlertCircle, Users } from "lucide-react";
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

// ── Types ─────────────────────────────────────────────────────────────────────

interface TeamInfo {
  id: string;
  abbreviation: string;
  name: string;
  logoUrl: string | null;
}

interface GameSummary {
  id: string;
  awayTeam: TeamInfo;
  homeTeam: TeamInfo;
  startTime: string;
  status: string;
  awayScore: number | null;
  homeScore: number | null;
}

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
  tiebreakerPointsGuess?: number | null;
}

interface GridResponse {
  date: string;
  dateLabel: string;
  simulatedDate?: string;
  poolType?: string;
  tiebreakerColumnHeader?: string;
  tiebreakerActualShotsOnGoal?: number | null;
  tiebreakerActualPoints?: number | null;
  tiebreakerMatchup?: TiebreakerMatchupGame | null;
  games: GameSummary[];
  players: PlayerRow[];
}

const STICKY_PLAYER_MIN_W = 120;
const STICKY_PTS_W = 58;

// ── Helpers ───────────────────────────────────────────────────────────────────

function getTodayEt(): string {
  const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
  return new Date(Date.now() - FIVE_HOURS_MS).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function offsetDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Returns the Saturday of the current (most recently started) NHL week. */
function getCurrentNhlSat(): string {
  const today = getTodayEt();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon … 6=Sat
  const daysBack = (dow + 1) % 7; // Sat→0, Sun→1, Mon→2 …
  const satDt = new Date(dt.getTime() - daysBack * 24 * 60 * 60 * 1000);
  return satDt.toISOString().slice(0, 10);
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

function formatTime(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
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

// ── Game column header ────────────────────────────────────────────────────────

function GameHeader({ game }: { game: GameSummary }) {
  const isFinal = game.status === "final";
  const isLive = game.status === "in_progress";

  return (
    <div className="flex flex-col items-center gap-0.5 px-1 min-w-[64px]">
      <div className="text-[10px] font-bold text-muted-foreground/80 leading-tight text-center whitespace-nowrap">
        {game.awayTeam.abbreviation}
        <span className="text-muted-foreground/40 font-normal mx-0.5">@</span>
        {game.homeTeam.abbreviation}
      </div>
      {isFinal ? (
        <span className="text-[9px] text-muted-foreground/50 font-semibold">
          Final {game.awayScore}–{game.homeScore}
        </span>
      ) : isLive ? (
        <span className="flex items-center gap-1 text-[9px] font-bold text-red-400">
          <span className="w-1 h-1 rounded-full bg-red-400 animate-pulse" />
          LIVE
        </span>
      ) : (
        <span className="text-[9px] text-muted-foreground/50">
          {game.startTime ? formatTime(game.startTime) : "—"}
        </span>
      )}
    </div>
  );
}

// ── Pick cell ─────────────────────────────────────────────────────────────────

function PickCell({
  pick,
  game,
  poolType = "crazy_8s",
}: {
  pick: PlayerPick | undefined;
  game: GameSummary;
  poolType?: string;
}) {
  if (!pick || pick.pickedTeamId == null) {
    return (
      <div className="flex items-center justify-center min-w-[76px] h-full">
        <span className="text-muted-foreground/20 text-xs">—</span>
      </div>
    );
  }

  const isWin = pick.result === "correct";
  const isLoss = pick.result === "incorrect";
  const pickedIsHome = pick.pickedTeamId === game.homeTeam.id;
  const team = pickedIsHome ? game.homeTeam : game.awayTeam;

  return (
    <div className={cn(
      "flex flex-col items-center justify-center gap-0.5 min-w-[64px] px-1 py-1.5 rounded-md",
      isWin ? "bg-green-500/10" : isLoss ? "bg-red-500/10" : "bg-purple-500/5",
    )}>
      <span className={cn(
        "text-[10px] font-bold tracking-wide leading-none",
        isWin ? "text-green-400" : isLoss ? "text-red-400" : "text-muted-foreground",
      )}>
        {team.abbreviation}
      </span>
      {pick.confidencePoints != null && (
        <span className={cn(
          "text-[9px] font-extrabold px-1 rounded leading-none font-mono",
          isWin ? "text-green-300" : isLoss ? "text-red-300" : "text-purple-300",
          poolType === "fast_break_multiplier" && !isWin && !isLoss && "text-amber-300",
        )}>
          {crazyEightsGridCellPointsLabel(poolType, pick) ?? `${pick.confidencePoints}pt`}
        </span>
      )}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export function CrazyEightsGrid({
  poolId,
  sport = "mlb",
  sandboxMode = false,
  initialDate,
  periodStart,
  usePeriodSelector = false,
}: {
  poolId: number;
  sport?: string;
  sandboxMode?: boolean;
  initialDate?: string;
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

  const [date, setDate] = useState(() => {
    if (initialDate) return initialDate;
    if (!isWeekend) return getTodayEt();
    if (sandboxMode) return ""; // backend resolves anchor date
    return isNba ? getCurrentNbaFri() : getCurrentNhlSat();
  });

  const gridUrl = usePeriodSelector
    ? `/api/pools/${poolId}/crazy-eights/grid${periodStart ? `?periodStart=${encodeURIComponent(periodStart)}` : ""}`
    : `/api/pools/${poolId}/crazy-eights/grid?date=${date}`;

  const { data, isLoading } = useQuery<GridResponse>({
    queryKey: usePeriodSelector
      ? ["crazy-eights-grid", poolId, periodStart ?? "current"]
      : ["crazy-eights-grid", poolId, date],
    queryFn: () => authedFetch<GridResponse>(gridUrl),
    enabled: !!user && (!usePeriodSelector || isWeekend ? true : !!date),
    staleTime: 30_000,
    refetchInterval: (query) =>
      query.state.data?.games.some((game) => game.status === "in_progress")
        ? 15_000
        : 60_000,
  });

  // Lock in the anchor date the first time the backend resolves it
  useEffect(() => {
    if (usePeriodSelector) return;
    if (date === "" && data?.date) setDate(data.date);
  }, [usePeriodSelector, date, data?.date]);

  // Sandbox NHL caps at the anchor Saturday (not the real current weekend)
  const maxDate = !isWeekend ? getTodayEt() : sandboxMode ? (data?.date ?? "") : isNba ? getCurrentNbaFri() : getCurrentNhlSat();
  const isAtMax = date === "" || date >= maxDate;
  const showWeekNav = !usePeriodSelector;

  // Only show columns for games at least one player picked
  const pickedGameIds = new Set(
    (data?.players ?? []).flatMap((p) => Object.keys(p.picks)),
  );
  const displayGames = (data?.games ?? []).filter((g) => pickedGameIds.has(g.id));
  const poolType = data?.poolType ?? "crazy_8s";
  const isMultiplier = isFastBreakMultiplierPoolType(poolType);
  const showTbCol =
    (isNhl || isNba) && !isMultiplier && !!data?.tiebreakerColumnHeader;
  const tbSport = isNba ? "nba" : "nhl";
  const tbActual = isNba
    ? data?.tiebreakerActualPoints
    : data?.tiebreakerActualShotsOnGoal;

  if (isLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Date / week nav */}
      <div className="flex items-center justify-between gap-3">
        {showWeekNav ? (
          <button
            onClick={() => setDate((d) => offsetDate(d, isWeekend ? -7 : -1))}
            className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        ) : (
          <div className="w-8" />
        )}

        <div className="text-center">
          <p className="font-bebas text-lg tracking-wide leading-none">
            {data?.dateLabel ?? date}
          </p>
          {showWeekNav && isAtMax && (
            <span className="text-[10px] text-purple-400 font-semibold uppercase tracking-wider">
              {isWeekend ? "This Weekend" : "Today"}
            </span>
          )}
          {data?.simulatedDate && data.simulatedDate !== date && (
            <span className="text-[10px] text-yellow-400/80 font-semibold uppercase tracking-wider mt-0.5 block">
              Sandbox day
            </span>
          )}
        </div>

        {showWeekNav ? (
          <button
            onClick={() => setDate((d) => offsetDate(d, isWeekend ? 7 : 1))}
            disabled={isAtMax}
            className="p-1.5 rounded-md hover:bg-muted/50 text-muted-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <div className="w-8" />
        )}
      </div>

      {/* No picks yet */}
      {displayGames.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <Users className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="font-bebas text-2xl tracking-wide mb-1">No Picks Yet</p>
          <p className="text-sm">
            {isNhl
              ? "No players have submitted picks for this weekend."
              : "No players have submitted picks for this date."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto [scrollbar-width:thin] rounded-lg border border-border/40">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border/40 bg-muted/30">
                <th
                  className="sticky left-0 z-10 bg-muted/60 backdrop-blur-sm text-left px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap border-r border-border/40"
                  style={{ minWidth: STICKY_PLAYER_MIN_W, width: STICKY_PLAYER_MIN_W }}
                >
                  Player
                </th>
                {displayGames.map((game) => (
                  <th key={game.id} className="px-1 py-2 border-r border-border/20">
                    <GameHeader game={game} />
                  </th>
                ))}
                {showTbCol && data?.tiebreakerColumnHeader && (
                  <th className="px-1 py-2 border-r border-border/20 min-w-[5.5rem]">
                    <TiebreakerStandingsColumnHeader
                      sport={tbSport}
                      matchup={data.tiebreakerMatchup ?? null}
                      headerFallback={data.tiebreakerColumnHeader}
                      actual={tbActual}
                    />
                  </th>
                )}
                <th
                  className="sticky right-0 z-10 bg-muted/60 backdrop-blur-sm text-right px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground border-l border-border/40"
                  style={{ minWidth: STICKY_PTS_W, width: STICKY_PTS_W }}
                >
                  Pts
                </th>
              </tr>
            </thead>
            <tbody>
              {(data?.players ?? []).map((player, rowIdx) => {
                const summary = crazyEightsWeekendPointsSummary(player.picks, poolType);
                const totalLabel = formatCrazyEightsWeekendPointsLabel(summary, poolType);
                return (
                  <tr
                    key={player.userId}
                    className={cn(
                      "border-b border-border/20 last:border-b-0 transition-colors hover:bg-muted/10",
                      rowIdx % 2 === 0 ? "bg-card/30" : "bg-card/10",
                    )}
                  >
                    <td
                      className="sticky left-0 z-10 bg-card/80 backdrop-blur-sm border-r border-border/40 px-3 py-2 whitespace-nowrap"
                      style={{ minWidth: STICKY_PLAYER_MIN_W, width: STICKY_PLAYER_MIN_W }}
                    >
                      <span className="font-semibold text-sm truncate flex items-center gap-1.5 min-w-0">
                        <PickStatusIndicator
                          status={pickStatusByUserId.get(player.userId)}
                          className="shrink-0"
                        />
                        {player.displayName ?? player.username}
                      </span>
                    </td>
                    {displayGames.map((game) => (
                      <td key={game.id} className="px-1 py-1 border-r border-border/20 last:border-r-0">
                        <PickCell pick={player.picks[game.id]} game={game} poolType={poolType} />
                      </td>
                    ))}
                    {showTbCol && (
                      <td className="px-1 py-1 border-r border-border/20 align-middle">
                        <TiebreakerStandingsColumnGuess
                          guess={isNba ? player.tiebreakerPointsGuess : player.tiebreakerShotsOnGoalGuess}
                        />
                      </td>
                    )}
                    <td
                      className="sticky right-0 z-10 bg-card/80 backdrop-blur-sm border-l border-border/40 px-2 py-2 text-right align-middle"
                      style={{ minWidth: STICKY_PTS_W, width: STICKY_PTS_W }}
                    >
                      {isMultiplier && !summary.allSettled ? (
                        <div className="flex flex-col items-end leading-tight tabular-nums">
                          <span className="font-mono text-xs font-bold text-purple-300">
                            {formatCrazyEightsPointsValue(summary.earned, poolType, { hasMultiplierOdds: true })}
                          </span>
                          <span className="text-[9px] text-muted-foreground/55 font-mono">
                            /{formatCrazyEightsPointsValue(summary.ceiling, poolType, { hasMultiplierOdds: true })}
                          </span>
                        </div>
                      ) : (
                        <span className="font-mono text-xs font-bold text-purple-300 tabular-nums">
                          {totalLabel}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Legend */}
      {displayGames.length > 0 && (
        <div className="flex items-center gap-4 text-[10px] text-muted-foreground px-1">
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-green-500/20 border border-green-500/30" /> Win
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-red-500/20 border border-red-500/30" /> Loss
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-3 rounded bg-purple-500/10 border border-purple-500/20" /> Pending
          </span>
          <span className="ml-auto text-muted-foreground/50">
            {isMultiplier
              ? "Numbers = points earned (or confidence × odds before grade)"
              : "Numbers = confidence points earned"}
          </span>
        </div>
      )}
    </div>
  );
}
