import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ChevronDown, Trophy } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import type { PickEmLeaderboardEntry } from "@workspace/api-client-react";
import { formatPickEmPeriodRange } from "@/lib/pickEmPrevWeekWinners";
import { cn } from "@/lib/utils";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type PickEmPeriodListItem = {
  key: string;
  label: string;
  weekStart: string;
  weekEnd: string;
  status: "current" | "completed";
};

type PickEmPeriodListResponse = {
  periods: PickEmPeriodListItem[];
};

type LeaderboardPayload = {
  entries?: PickEmLeaderboardEntry[];
};

function authedFetch<T>(url: string): Promise<T> {
  const token = localStorage.getItem("auth_token");
  return fetch(`${API_BASE}${url}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    credentials: "include",
  }).then((r) => {
    if (!r.ok) throw new Error("Request failed");
    return r.json() as Promise<T>;
  });
}

function topWinners(entries: PickEmLeaderboardEntry[]): PickEmLeaderboardEntry[] {
  const ranked = entries.filter((e) => e.picked > 0);
  if (ranked.length === 0) return [];
  const topCorrect = ranked[0]!.correct;
  return ranked.filter((e) => e.correct === topCorrect);
}

type PeriodRow = {
  key: string;
  weekStart: string;
  weekEnd: string;
  winners: PickEmLeaderboardEntry[];
  youWon: boolean;
  noActivity: boolean;
};

const CHART_PREVIEW_WEEKENDS = 4;

function WeeklyWinnersTable({
  rows,
  sport,
  showPrizes,
  onSelectPeriod,
}: {
  rows: PeriodRow[];
  sport: string;
  showPrizes: boolean;
  onSelectPeriod?: (periodKey: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border/40">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent border-border/40">
            <TableHead className="text-[10px] uppercase tracking-widest w-[40%]">
              {sport === "superleague" ? "Weekend" : "Week"}
            </TableHead>
            <TableHead className="text-[10px] uppercase tracking-widest">Winner</TableHead>
            <TableHead className="text-[10px] uppercase tracking-widest text-right">Score</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const w = row.winners[0];
            const names = row.winners
              .map((e) => e.displayName || e.username)
              .join(row.winners.length > 1 ? " & " : "");
            const score = w ? `${w.correct}/${w.picked}` : "—";
            return (
              <TableRow
                key={row.key}
                className={cn(
                  "border-border/30",
                  row.youWon && "bg-primary/5",
                  onSelectPeriod && !row.noActivity && "cursor-pointer hover:bg-muted/30",
                )}
                onClick={() => {
                  if (onSelectPeriod && !row.noActivity) onSelectPeriod(row.key);
                }}
              >
                <TableCell className="text-xs font-medium text-muted-foreground py-2.5">
                  {formatPickEmPeriodRange(row.weekStart, row.weekEnd)}
                </TableCell>
                <TableCell className="py-2.5">
                  {row.noActivity ? (
                    <span className="text-xs text-muted-foreground/60">No slate / no picks</span>
                  ) : (
                    <span className="text-sm font-medium text-foreground">
                      {names}
                      {row.youWon && (
                        <span className="ml-2 text-[10px] font-bold uppercase tracking-widest text-primary">
                          You
                        </span>
                      )}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right font-bebas text-lg text-green-400/90 py-2.5">
                  {score}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function WinCountSummary({
  rows,
  currentUserId,
}: {
  rows: PeriodRow[];
  currentUserId?: number;
}) {
  const counts = useMemo(() => {
    const map = new Map<string, { name: string; count: number; userId: number }>();
    for (const row of rows) {
      if (row.noActivity || row.winners.length === 0) continue;
      for (const w of row.winners) {
        const name = w.displayName || w.username;
        const prev = map.get(String(w.userId));
        if (prev) prev.count += 1;
        else map.set(String(w.userId), { name, count: 1, userId: w.userId });
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }, [rows]);

  if (counts.length === 0) return null;

  const you = currentUserId ? counts.find((c) => c.userId === currentUserId) : undefined;

  return (
    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground mb-3">
      {counts.slice(0, 5).map((c) => (
        <span
          key={c.userId}
          className={cn(
            "rounded-full border px-2.5 py-1",
            c.userId === currentUserId
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border/40 bg-muted/20",
          )}
        >
          {c.name}: {c.count} win{c.count === 1 ? "" : "s"}
        </span>
      ))}
      {you && counts.indexOf(you) > 4 && (
        <span className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-primary">
          You: {you.count} win{you.count === 1 ? "" : "s"}
        </span>
      )}
    </div>
  );
}

function WeeklyWinnersChartCard({
  rows,
  sport,
  showPrizes,
  onSelectPeriod,
  periodNoun,
  gradedWeeks,
  weeksYouWon,
  currentUserId,
}: {
  rows: PeriodRow[];
  sport: string;
  showPrizes: boolean;
  onSelectPeriod?: (periodKey: string) => void;
  periodNoun: string;
  gradedWeeks: number;
  weeksYouWon: number;
  currentUserId?: number;
}) {
  const [showAllWeekends, setShowAllWeekends] = useState(false);
  const canExpand = rows.length > CHART_PREVIEW_WEEKENDS;
  const visibleRows =
    showAllWeekends || !canExpand ? rows : rows.slice(-CHART_PREVIEW_WEEKENDS);

  return (
    <div className="space-y-3 rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Trophy className="h-5 w-5 shrink-0 text-yellow-400" />
        <h3 className="font-bebas text-2xl tracking-wide text-foreground">Weekly winners</h3>
        <span className="text-xs text-muted-foreground">
          {gradedWeeks} of {rows.length} {periodNoun}
          {rows.length === 1 ? "" : "s"} played
        </span>
        {weeksYouWon > 0 && (
          <span className="ml-auto text-sm font-medium text-primary">You won {weeksYouWon}</span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Who led each {periodNoun}.
        {onSelectPeriod ? " Tap a row for that slate’s full results." : ""}
      </p>
      <WinCountSummary rows={rows} currentUserId={currentUserId} />
      <div
        className={cn(
          showAllWeekends && rows.length > 10 && "max-h-[min(22rem,55vh)] overflow-y-auto pr-1",
        )}
      >
        <WeeklyWinnersTable
          rows={visibleRows}
          sport={sport}
          showPrizes={showPrizes}
          onSelectPeriod={onSelectPeriod}
        />
      </div>
      {canExpand && (
        <button
          type="button"
          onClick={() => setShowAllWeekends((v) => !v)}
          className={cn(
            "flex w-full items-center justify-center gap-1.5 rounded-lg border border-border/40",
            "bg-muted/15 px-3 py-2.5 text-sm font-medium text-muted-foreground",
            "transition-colors hover:bg-muted/25 hover:text-foreground",
          )}
        >
          {showAllWeekends ? "Show fewer weekends" : `View all ${rows.length} ${periodNoun}s`}
          <ChevronDown
            className={cn("h-4 w-4 transition-transform", showAllWeekends && "rotate-180")}
          />
        </button>
      )}
      {showPrizes && (
        <p className="text-[11px] text-muted-foreground/70">
          Weekly prize amounts are in the commissioner balance sheet. Season money stays in the banner above.
        </p>
      )}
    </div>
  );
}

export function WeeklyPickEmResultsHistory({
  poolId,
  sport,
  showPrizes,
  onSelectPeriod,
  variant = "collapsible",
}: {
  poolId: number;
  sport: string;
  showPrizes: boolean;
  onSelectPeriod?: (periodKey: string) => void;
  /** chart = full table on picks/winner page; collapsible = leaderboard helper */
  variant?: "chart" | "collapsible";
}) {
  const { user } = useAuth();
  const enabled = !!user && (sport === "mls" || sport === "superleague") && poolId > 0;

  const { data: periodList, isLoading: periodsLoading } = useQuery({
    queryKey: ["pickem-periods", poolId],
    queryFn: () => authedFetch<PickEmPeriodListResponse>(`/api/pools/${poolId}/pickem/periods`),
    enabled,
    staleTime: 5 * 60 * 1000,
  });

  const completedPeriods = useMemo(
    () =>
      (periodList?.periods ?? [])
        .filter((p) => p.status === "completed")
        .sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
    [periodList],
  );

  const lbQueries = useQueries({
    queries: completedPeriods.map((period) => ({
      queryKey: ["pickem-lb-period-history", poolId, period.key] as const,
      queryFn: () =>
        authedFetch<LeaderboardPayload>(
          `/api/pools/${poolId}/pickem/leaderboard?periodStart=${encodeURIComponent(period.key)}`,
        ),
      enabled: enabled && completedPeriods.length > 0,
      staleTime: 10 * 60 * 1000,
    })),
  });

  const rows: PeriodRow[] = useMemo(() => {
    return completedPeriods.map((period, idx) => {
      const entries = lbQueries[idx]?.data?.entries ?? [];
      const winners = topWinners(entries);
      return {
        key: period.key,
        weekStart: period.weekStart,
        weekEnd: period.weekEnd,
        winners,
        youWon: winners.some((w) => w.userId === user?.id),
        noActivity: winners.length === 0,
      };
    });
  }, [completedPeriods, lbQueries, user?.id]);

  const weeksYouWon = rows.filter((r) => r.youWon).length;
  const anyLoading = periodsLoading || lbQueries.some((q) => q.isLoading);
  const periodNoun = sport === "superleague" ? "weekend" : "week";
  const gradedWeeks = rows.filter((r) => !r.noActivity).length;

  if (!enabled) return null;

  if (anyLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-48 w-full rounded-lg" />
      </div>
    );
  }

  if (rows.length === 0) return null;

  const table = (
    <>
      <WinCountSummary rows={rows} currentUserId={user?.id} />
      <WeeklyWinnersTable
        rows={rows}
        sport={sport}
        showPrizes={showPrizes}
        onSelectPeriod={onSelectPeriod}
      />
      {showPrizes && (
        <p className="mt-2 text-[11px] text-muted-foreground/70">
          Weekly prize amounts are in the commissioner balance sheet. Season money stays in the banner above.
        </p>
      )}
    </>
  );

  if (variant === "chart") {
    return (
      <WeeklyWinnersChartCard
        rows={rows}
        sport={sport}
        showPrizes={showPrizes}
        onSelectPeriod={onSelectPeriod}
        periodNoun={periodNoun}
        gradedWeeks={gradedWeeks}
        weeksYouWon={weeksYouWon}
        currentUserId={user?.id}
      />
    );
  }

  return (
    <div className="mb-4">
      <Collapsible defaultOpen>
        <CollapsibleTrigger
          className={cn(
            "flex w-full items-center justify-between gap-3 rounded-xl border border-primary/25",
            "bg-primary/5 px-4 py-3 text-left transition-colors hover:bg-primary/10",
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Trophy className="h-4 w-4 shrink-0 text-yellow-400" />
            <span className="font-bebas text-lg tracking-wide text-foreground">
              Weekly results
            </span>
            <span className="text-xs text-muted-foreground">
              ({gradedWeeks}/{rows.length} {periodNoun}s)
            </span>
          </div>
          {weeksYouWon > 0 && (
            <span className="shrink-0 text-xs font-medium text-primary">
              You won {weeksYouWon}
            </span>
          )}
          <span aria-hidden className="text-muted-foreground text-sm">▾</span>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">{table}</CollapsibleContent>
      </Collapsible>
    </div>
  );
}