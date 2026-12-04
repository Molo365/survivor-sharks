import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Trophy } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import type { PickEmLeaderboardEntry } from "@workspace/api-client-react";
import {
  buildPrevWeekWinnerGroups,
  formatPickEmPeriodRange,
  type PrevWeekWinnerGroup,
} from "@/lib/pickEmPrevWeekWinners";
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

type PrevWeekPayload = {
  hasResults?: boolean;
  weekStart?: string;
  weekEnd?: string;
  periodLabel?: string;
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

function fmtPrize(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}

function winnerLabel(groups: PrevWeekWinnerGroup[]): string {
  if (groups.length === 0) return "No picks graded";
  return groups
    .flatMap((g) => g.entries.map((e) => e.displayName || e.username))
  .join(groups.length > 1 ? " · " : " & ");
}

function userWonWeek(groups: PrevWeekWinnerGroup[], userId: number | undefined): boolean {
  if (!userId) return false;
  return groups.some((g) => g.entries.some((e) => e.userId === userId));
}

type PeriodRow = {
  key: string;
  label: string;
  weekStart: string;
  weekEnd: string;
  groups: PrevWeekWinnerGroup[];
  youWon: boolean;
};

export function WeeklyPickEmResultsHistory({
  poolId,
  sport,
  showPrizes,
  onSelectPeriod,
}: {
  poolId: number;
  sport: string;
  /** When true, show weekly prize $ on rows that have payouts. */
  showPrizes: boolean;
  onSelectPeriod?: (periodKey: string) => void;
}) {
  const { user } = useAuth();
  const enabled =
    !!user
    && (sport === "mls" || sport === "superleague")
    && poolId > 0;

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

  const prevWeekQueries = useQueries({
    queries: completedPeriods.map((period) => ({
      queryKey: ["pickem-prev-week-period", poolId, period.key] as const,
      queryFn: () =>
        authedFetch<PrevWeekPayload>(
          `/api/pools/${poolId}/pickem/prev-week-results?periodStart=${encodeURIComponent(period.key)}`,
        ),
      enabled: enabled && completedPeriods.length > 0,
      staleTime: 10 * 60 * 1000,
    })),
  });

  const rows: PeriodRow[] = useMemo(() => {
    return completedPeriods.map((period, idx) => {
      const payload = prevWeekQueries[idx]?.data;
      const groups = buildPrevWeekWinnerGroups(payload);
      return {
        key: period.key,
        label: period.label,
        weekStart: period.weekStart,
        weekEnd: period.weekEnd,
        groups,
        youWon: userWonWeek(groups, user?.id),
      };
    });
  }, [completedPeriods, prevWeekQueries, user?.id]);

  const weeksYouWon = rows.filter((r) => r.youWon).length;
  const anyLoading = periodsLoading || prevWeekQueries.some((q) => q.isLoading);
  const periodNoun = sport === "superleague" ? "weekend" : "week";

  if (!enabled) return null;

  if (anyLoading) {
    return (
      <div className="mb-4 space-y-2">
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
    );
  }

  if (rows.length === 0) return null;

  return (
    <div className="mb-4">
      <Collapsible defaultOpen={false}>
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
              ({rows.length} {periodNoun}
              {rows.length === 1 ? "" : "s"})
            </span>
          </div>
          {weeksYouWon > 0 && (
            <span className="shrink-0 text-xs font-medium text-primary">
              You won {weeksYouWon}
            </span>
          )}
          <span aria-hidden className="text-muted-foreground text-sm">▾</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-border/40 bg-card/40 divide-y divide-border/30">
            {rows.map((row) => {
              const prizeTotal = row.groups.reduce(
                (s, g) => s + (g.prizeWon ?? 0) * g.entries.length,
                0,
              );
              const top = row.groups[0];
              const pts =
                top != null ? `${top.correct}/${top.picked} correct` : null;
              return (
                <button
                  key={row.key}
                  type="button"
                  className={cn(
                    "w-full px-4 py-3 text-left text-sm transition-colors hover:bg-muted/30",
                    row.youWon && "bg-primary/5",
                    onSelectPeriod && "cursor-pointer",
                  )}
                  onClick={() => onSelectPeriod?.(row.key)}
                  disabled={!onSelectPeriod}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {formatPickEmPeriodRange(row.weekStart, row.weekEnd)}
                    </span>
                    {row.youWon && (
                      <span className="text-[10px] font-bold uppercase tracking-widest text-primary">
                        You won
                      </span>
                    )}
                  </div>
                  <p className="mt-1 font-medium text-foreground">
                    {winnerLabel(row.groups)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[pts, showPrizes && prizeTotal > 0 ? fmtPrize(prizeTotal) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </button>
              );
            })}
          </div>
          <p className="mt-2 px-1 text-[11px] text-muted-foreground/70">
            Scroll to see every {periodNoun}. Season money prizes stay in the banner above.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}