import { Card, CardHeader, CardTitle, CardContent, CardFooter } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Users, Calendar } from "lucide-react";
import { Pool, PoolPickEmStat } from "@workspace/api-client-react";
import { Link } from "wouter";
import { PrizeDisplay } from "@/components/PrizeDisplay";
import { cn } from "@/lib/utils";
import { SportLogo } from "@/components/SportLogo";
import { SPORT_LABELS } from "@/lib/sport-branding";
import { formatCrazyEightsPointsValue } from "@/lib/crazyEightsScoring";

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function rankLabel(rank: number, isTied: boolean, ended: boolean): string {
  if (ended) {
    if (rank === 1) return isTied ? "Tied for 1st" : "You won!";
    if (rank === 2) return isTied ? "Tied for 2nd place" : "2nd place";
    if (rank === 3) return isTied ? "Tied for 3rd place" : "3rd place";
    return `Pool ended · ${isTied ? "tied for " : ""}${ordinal(rank)} place`;
  }
  return isTied ? `tied for ${ordinal(rank)}` : ordinal(rank);
}

interface PoolCardProps {
  pool: Pool;
  pickEmStat?: PoolPickEmStat;
}

const SURVIVOR_TYPES = new Set(["season", "weekly", "mid_season"]);

const POOL_TYPE_LABELS: Record<string, string> = {
  season: "Survivor",
  weekly: "Survivor",
  mid_season: "Survivor",
  pickem: "Pick-Ems",
  pickem_season: "Pick-Em Season",
  nfl_confidence: "Confidence — Season",
  nfl_confidence_weekly: "Confidence — Weekly",
  nfl_division_predictor: "Division Predictor",
  nhl_division_predictor: "Division Predictor",
  group_stage_predictor: "Group Stage",
  wc_bracket: "Bracket",
  mlb_bracket: "MLB Postseason Bracket",
  dirty_dozen: "Dirty Dozen",
  crazy_8s: "High Heat",
  fast_break_multiplier: "Fast Break Multiplier",
  nba_ats: "Weekend Pick-Ems",
};

function poolTypeBadgeLabel(pool: Pool): string | null {
  const pt = pool.poolType as string;
  if (pt === "pickem") {
    if (pool.sport === "championsleague" && pool.pickFrequency === "weekly") {
      return "Season Pick-Ems";
    }
    return pool.pickFrequency === "weekly" ? "Weekly Pick-Ems" : "Daily Pick-Ems";
  }
  if (pt === "crazy_8s" && pool.sport === "nhl") return "Hit the Ice";
  if (pt === "crazy_8s" && pool.sport === "nba") return "Fast Break";
  return POOL_TYPE_LABELS[pt] ?? null;
}

export function PoolCard({ pool, pickEmStat }: PoolCardProps) {
  const isWeekly = pool.pickFrequency === "weekly";
  const isChampionsLeaguePickEm = pool.sport === "championsleague" && (pool.poolType as string) === "pickem";
  const periodLabel = isWeekly ? "this week" : "today";
  const pt = pool.poolType as string;
  const typeBadgeLabel = poolTypeBadgeLabel(pool);
  const myIsTied = pickEmStat ? !!(pickEmStat.myStanding as any).isTied : false;
  const hasPartialPickStatus =
    pt === "pickem_season"
    || pt === "nfl_confidence"
    || pt === "nfl_confidence_weekly"
    || pt === "nba_ats"
    || (pt === "pickem" && isWeekly && (pool.sport === "superleague" || pool.sport === "nhl"));

  return (
    <Link href={`/pools/${pool.id}`} className="block h-full group" data-testid={`card-pool-${pool.id}`}>
      <Card className={cn(
        "shark-card h-full flex flex-col transition-all duration-300",
        (pool as any).hasLiveGames
          ? "border-green-500/30 border-l-2 border-l-green-500 hover:border-green-500/60"
          : pool.isActive
          ? "border-amber-500/20 border-l-2 border-l-amber-500/60 hover:border-amber-500/50"
          : "hover:border-border/80"
      )}>
        <CardHeader className="pb-1.5">
          <div className="flex justify-between items-start gap-2">
            <CardTitle className="font-bebas text-2xl leading-none truncate">{pool.name}</CardTitle>
            <div className="flex items-center gap-1.5 shrink-0">
              <Badge
                variant={pool.isActive ? "outline" : "secondary"}
                className={
                  (pool as any).hasLiveGames
                    ? "bg-green-500/15 text-green-400 border-green-500/30 hover:bg-green-500/20 text-[10px] px-1.5 py-0"
                    : pool.isActive
                    ? "bg-amber-500/15 text-amber-400 border-amber-500/30 hover:bg-amber-500/20 text-[10px] px-1.5 py-0"
                    : "text-[10px] px-1.5 py-0 opacity-60"
                }
              >
                {pool.isActive
                  ? (pool as any).hasLiveGames ? "Live" : "Active"
                  : (pool as any).closureReason === "min_entries_not_met" ? "Cancelled" : "Ended"}
              </Badge>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70 font-medium uppercase tracking-widest mt-0.5">
            <SportLogo sport={pool.sport} className="h-5 w-5 rounded-sm" />
            <span>{SPORT_LABELS[pool.sport] ?? pool.sport} • Season {pool.season}</span>
          </div>
          {typeBadgeLabel && (
            <span className="inline-flex items-center text-[10px] font-bold tracking-widest uppercase bg-green-500/10 text-green-400 border border-green-500/20 px-2 py-0.5 rounded w-fit mt-0.5">
              {typeBadgeLabel}
            </span>
          )}
        </CardHeader>
        <CardContent className="pb-1 flex-grow">
          {pool.description && (
            <p className="text-sm text-muted-foreground line-clamp-2 mb-2">{pool.description}</p>
          )}
          
          <div className="flex gap-3 mt-auto">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Users className="w-3.5 h-3.5 text-primary/70" />
              <span>{pool.isActive ? `${pool.activeCount ?? 0} / ${pool.memberCount} Alive` : (pool as any).closureReason === "min_entries_not_met" ? "Cancelled" : "Final"}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Calendar className="w-3.5 h-3.5 text-primary/70" />
              <span>{pt === "wc_bracket" ? "WC 2026 Bracket" : pt === "mlb_bracket" ? "11-Series Bracket" : `Week ${pool.currentWeek}`}</span>
            </div>
          </div>

          {pickEmStat && (
            <div className="mt-2 space-y-1 border-t border-border/20 pt-2">
              {/* Last week's winners — clickable: navigates to pool page and auto-opens Final Results modal */}
              {pickEmStat.lastWinners && pickEmStat.lastWinners.length > 0 && (
                <Link
                  href={`/pools/${pool.id}?results=true`}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground/70 transition-colors cursor-pointer group/winner"
                >
                  <span aria-hidden>🏆</span>
                  <span className="group-hover/winner:underline underline-offset-2">
                    <span className="shrink-0 whitespace-nowrap">
                      {isChampionsLeaguePickEm ? "Last matchday leader:" : "Last week\u2019s winners:"}
                    </span>{" "}
                    <span className="text-foreground/70 font-medium">
                      {pickEmStat.lastWinners.map(w => w.displayName || w.username).join(" & ")}
                    </span>
                  </span>
                  {(pickEmStat.lastWinners[0].score != null ||
                    (pickEmStat.lastWinners[0].correct != null && pickEmStat.lastWinners[0].picked != null)) && (
                    <>
                      <span className="text-muted-foreground/40">·</span>
                      {pickEmStat.lastWinners[0].score != null
                        ? (
                          <span>
                            {formatCrazyEightsPointsValue(
                              Number(pickEmStat.lastWinners[0].score),
                              pt,
                            )}{" "}
                            pts
                          </span>
                        )
                        : <span>{pickEmStat.lastWinners[0].correct}/{pickEmStat.lastWinners[0].picked} correct</span>
                      }
                    </>
                  )}
                  {pickEmStat.lastWinners[0].prizeWon != null
                    ? <span className="text-yellow-400 font-semibold">· ${pickEmStat.lastWinners[0].prizeWon}</span>
                    : (pool.entryFee == null || pool.entryFee === 0)
                    ? <span className="text-muted-foreground/60">· Free pool</span>
                    : null
                  }
                </Link>
              )}

              {/* My standing — pool-type-specific */}
              {SURVIVOR_TYPES.has(pt) ? (
                pickEmStat.myStanding.status === "alive" ? (
                  // Ended season pool: show winner outcome; otherwise "You're alive"
                  !pool.isActive && pt === "season" ? (
                    pickEmStat.myStanding.closureReason === "co_winners" ? (
                      <div className="flex items-center gap-1.5 text-xs text-amber-400">
                        <span aria-hidden>🏆</span>
                        <span className="font-medium">Co-Champion — Prize Split</span>
                        {pickEmStat.myStanding.coWinnerPrize != null && (
                          <>
                            <span className="text-muted-foreground/40">·</span>
                            <span>${pickEmStat.myStanding.coWinnerPrize} each</span>
                          </>
                        )}
                      </div>
                    ) : pickEmStat.myStanding.closureReason === "sov_tiebreaker" ? (
                      pickEmStat.myStanding.sovRank === 1 ? (
                        <div className="flex items-center gap-1.5 text-xs text-amber-400">
                          <span aria-hidden>🏆</span>
                          <span className="font-medium">You won!</span>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="opacity-70">Tiebreaker: SOV</span>
                          {pickEmStat.myStanding.sovPrizeWon != null && (
                            <>
                              <span className="text-muted-foreground/40">·</span>
                              <span className="text-yellow-400 font-semibold">${pickEmStat.myStanding.sovPrizeWon}</span>
                            </>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span aria-hidden>📊</span>
                          <span>Tiebreaker: {ordinal(pickEmStat.myStanding.sovRank ?? 0)} place</span>
                          {pickEmStat.myStanding.sovPrizeWon != null && (
                            <>
                              <span className="text-muted-foreground/40">·</span>
                              <span className="text-yellow-400 font-semibold">${pickEmStat.myStanding.sovPrizeWon}</span>
                            </>
                          )}
                        </div>
                      )
                    ) : (
                      // null closureReason = last survivor standing
                      <div className="flex items-center gap-1.5 text-xs text-amber-400">
                        <span aria-hidden>🏆</span>
                        <span className="font-medium">You won!</span>
                      </div>
                    )
                  ) : (
                    pool.isActive && !pickEmStat.myStanding.hasPicks ? (
                      <div className="flex items-center gap-1.5 text-xs text-amber-400">
                        <span aria-hidden>⚠️</span>
                        <span>Picks needed</span>
                      </div>
                    ) : (
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span aria-hidden>💪</span>
                      <span className="text-foreground/70 font-medium">You&apos;re alive</span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>{pool.activeCount ?? 0} alive</span>
                    </div>
                    )
                  )
                ) : pickEmStat.myStanding.status === "eliminated" ? (
                  <div className="flex items-center gap-1.5 text-xs text-amber-500/70">
                    <span aria-hidden>💀</span>
                    <span>
                      Eliminated{pickEmStat.myStanding.eliminatedWeek
                        ? ` · week ${pickEmStat.myStanding.eliminatedWeek}`
                        : ""}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              ) : pt === "nfl_confidence" ? (
                pickEmStat.pickStatus === "not_required" ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground/70">
                    <span aria-hidden>📅</span>
                    <span>Nothing due yet this week</span>
                  </div>
                ) : pickEmStat.myStanding.hasPicks && pickEmStat.myStanding.rank >= 1 ? (
                  !pool.isActive ? (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank <= 3 ? "text-amber-400" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🏆" : pickEmStat.myStanding.rank === 2 ? "🥈" : pickEmStat.myStanding.rank === 3 ? "🥉" : "🏁"}</span>
                      <span className="font-medium">
                        {rankLabel(pickEmStat.myStanding.rank, myIsTied, true)}
                      </span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="text-yellow-400 font-semibold">${(pickEmStat.myStanding as any).prizeWon}</span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank === 1 ? "text-amber-400 font-semibold" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🥇" : "📊"}</span>
                      <span>
                        You&apos;re{" "}
                        <span className={pickEmStat.myStanding.rank === 1 ? "font-bold" : "text-foreground/70 font-medium"}>
                          {rankLabel(pickEmStat.myStanding.rank, myIsTied, false)}
                        </span>
                      </span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>{pickEmStat.myStanding.score ?? 0} pts</span>
                    </div>
                  )
                ) : !pool.isActive ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🏁</span>
                    <span>Pool ended</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              ) : pt === "nfl_confidence_weekly" || pt === "crazy_8s" || pt === "fast_break_multiplier" ? (
                pickEmStat.myStanding.hasPicks && pickEmStat.myStanding.rank >= 1 ? (
                  !pool.isActive ? (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank <= 3 ? "text-amber-400" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🏆" : pickEmStat.myStanding.rank === 2 ? "🥈" : pickEmStat.myStanding.rank === 3 ? "🥉" : "🏁"}</span>
                      <span className="font-medium">
                        {rankLabel(pickEmStat.myStanding.rank, myIsTied, true)}
                      </span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="text-yellow-400 font-semibold">${(pickEmStat.myStanding as any).prizeWon}</span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank === 1 ? "text-amber-400 font-semibold" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🥇" : "📊"}</span>
                      <span>
                        You&apos;re{" "}
                        <span className={pickEmStat.myStanding.rank === 1 ? "font-bold" : "text-foreground/70 font-medium"}>
                          {rankLabel(pickEmStat.myStanding.rank, myIsTied, false)}
                        </span>
                      </span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>
                        {formatCrazyEightsPointsValue(
                          Number(pickEmStat.myStanding.score ?? 0),
                          pt,
                        )}{" "}
                        pts this week
                      </span>
                    </div>
                  )
                ) : !pool.isActive ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🏁</span>
                    <span>Pool ended</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              ) : pt === "nfl_division_predictor" ? (
                pickEmStat.myStanding.status === "closed" ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground/70">
                    <span aria-hidden>🔒</span>
                    <span>Picks closed</span>
                  </div>
                ) : pickEmStat.myStanding.hasPicks && pickEmStat.myStanding.rank >= 1 ? (
                  !pool.isActive ? (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank <= 3 ? "text-amber-400" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🏆" : pickEmStat.myStanding.rank === 2 ? "🥈" : pickEmStat.myStanding.rank === 3 ? "🥉" : "🏁"}</span>
                      <span className="font-medium">
                        {rankLabel(pickEmStat.myStanding.rank, myIsTied, true)}
                      </span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="text-yellow-400 font-semibold">${((pickEmStat.myStanding as any).prizeWon as number).toLocaleString()}</span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank === 1 ? "text-amber-400 font-semibold" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🥇" : "📊"}</span>
                      <span>
                        You&apos;re{" "}
                        <span className={pickEmStat.myStanding.rank === 1 ? "font-bold" : "text-foreground/70 font-medium"}>
                          {rankLabel(pickEmStat.myStanding.rank, myIsTied, false)}
                        </span>
                      </span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>{pickEmStat.myStanding.score ?? 0}/{pickEmStat.myStanding.maxScore ?? 96} pts</span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <span className="text-yellow-400 font-semibold">
                          · ${((pickEmStat.myStanding as any).prizeWon as number).toLocaleString()}
                        </span>
                      )}
                    </div>
                  )
                ) : pickEmStat.myStanding.hasPicks ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>📋</span>
                    <span>In Progress</span>
                  </div>
                ) : !pool.isActive ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🏁</span>
                    <span>Pool ended</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              ) : pt === "nhl_division_predictor" ? (
                pickEmStat.myStanding.status === "closed" ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground/70">
                    <span aria-hidden>🔒</span>
                    <span>Picks locked for the season</span>
                  </div>
                ) : pickEmStat.myStanding.hasPicks && pickEmStat.myStanding.rank >= 1 ? (
                  !pool.isActive ? (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank <= 3 ? "text-amber-400" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🏆" : pickEmStat.myStanding.rank === 2 ? "🥈" : pickEmStat.myStanding.rank === 3 ? "🥉" : "🏁"}</span>
                      <span className="font-medium">
                        {rankLabel(pickEmStat.myStanding.rank, myIsTied, true)}
                      </span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="text-yellow-400 font-semibold">${((pickEmStat.myStanding as any).prizeWon as number).toLocaleString()}</span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank === 1 ? "text-amber-400 font-semibold" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🥇" : "📊"}</span>
                      <span>
                        You&apos;re{" "}
                        <span className={pickEmStat.myStanding.rank === 1 ? "font-bold" : "text-foreground/70 font-medium"}>
                          {rankLabel(pickEmStat.myStanding.rank, myIsTied, false)}
                        </span>
                      </span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>{pickEmStat.myStanding.score ?? 0}/{pickEmStat.myStanding.maxScore ?? 96} pts</span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <span className="text-yellow-400 font-semibold">
                          · ${((pickEmStat.myStanding as any).prizeWon as number).toLocaleString()}
                        </span>
                      )}
                    </div>
                  )
                ) : pickEmStat.myStanding.hasPicks ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🔒</span>
                    <span>Picks locked for the season</span>
                  </div>
                ) : !pool.isActive ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🏁</span>
                    <span>Pool ended</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              ) : pt === "wc_bracket" ? (
                pickEmStat.myStanding.hasPicks && pickEmStat.myStanding.rank >= 1 ? (
                  !pool.isActive ? (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank <= 3 ? "text-amber-400" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🏆" : pickEmStat.myStanding.rank === 2 ? "🥈" : pickEmStat.myStanding.rank === 3 ? "🥉" : "🏁"}</span>
                      <span className="font-medium">
                        {rankLabel(pickEmStat.myStanding.rank, myIsTied, true)}
                      </span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="text-yellow-400 font-semibold">${(pickEmStat.myStanding as any).prizeWon}</span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank === 1 ? "text-amber-400 font-semibold" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🥇" : "📊"}</span>
                      <span>
                        You&apos;re{" "}
                        <span className={pickEmStat.myStanding.rank === 1 ? "font-bold" : "text-foreground/70 font-medium"}>
                          {rankLabel(pickEmStat.myStanding.rank, myIsTied, false)}
                        </span>
                      </span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>{pickEmStat.myStanding.correct}/{pickEmStat.myStanding.picked} correct</span>
                    </div>
                  )
                ) : !pool.isActive ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🏁</span>
                    <span>Pool ended</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              ) : hasPartialPickStatus && pickEmStat.pickStatus === "not_required" ? (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground/70">
                  <span aria-hidden>📅</span>
                  <span>Nothing due yet {isWeekly ? "this week" : periodLabel}</span>
                </div>
              ) : hasPartialPickStatus && pickEmStat.pickStatus === "incomplete" ? (
                <div className="flex items-center gap-1.5 text-xs text-blue-400">
                  <span aria-hidden>●</span>
                  <span>Picks incomplete</span>
                </div>
              ) : hasPartialPickStatus && pickEmStat.pickStatus === "pending" ? (
                <div className="flex items-center gap-1.5 text-xs text-amber-400">
                  <span aria-hidden>⚠️</span>
                  <span>Picks needed</span>
                </div>
              ) : (pt === "mlb_bracket" || pt === "group_stage_predictor") && pickEmStat.myStanding.status === "closed" ? (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground/70">
                  <span aria-hidden>🔒</span>
                  <span>Picks closed</span>
                </div>
              ) : (
                /* pickem (MLB/WC pickem) and pickem_season — "X/Y correct" style */
                pickEmStat.myStanding.hasPicks && pickEmStat.myStanding.rank >= 1 ? (
                  !pool.isActive ? (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank <= 3 ? "text-amber-400" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🏆" : pickEmStat.myStanding.rank === 2 ? "🥈" : pickEmStat.myStanding.rank === 3 ? "🥉" : "🏁"}</span>
                      <span className="font-medium">
                        {rankLabel(pickEmStat.myStanding.rank, myIsTied, true)}
                      </span>
                      {(pickEmStat.myStanding as any).prizeWon != null && (pickEmStat.myStanding as any).prizeWon > 0 && (
                        <>
                          <span className="text-muted-foreground/40">·</span>
                          <span className="text-yellow-400 font-semibold">${(pickEmStat.myStanding as any).prizeWon}</span>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className={cn("flex items-center gap-1.5 text-xs", pickEmStat.myStanding.rank === 1 ? "text-amber-400 font-semibold" : "text-muted-foreground")}>
                      <span aria-hidden>{pickEmStat.myStanding.rank === 1 ? "🥇" : "📊"}</span>
                      <span>
                        You&apos;re{" "}
                        <span className={pickEmStat.myStanding.rank === 1 ? "font-bold" : "text-foreground/70 font-medium"}>
                          {rankLabel(pickEmStat.myStanding.rank, myIsTied, false)}
                        </span>
                      </span>
                      <span className="text-muted-foreground/40">·</span>
                      <span>{pickEmStat.myStanding.correct}/{pickEmStat.myStanding.picked} correct</span>
                    </div>
                  )
                ) : !pool.isActive ? (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden>🏁</span>
                    <span>Pool ended</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-amber-400">
                    <span aria-hidden>⚠️</span>
                    <span>Picks needed</span>
                  </div>
                )
              )}
            </div>
          )}
        </CardContent>
        {(pool.prizePot && pool.prizePot > 0 || !!((pool as any).prizeStructure as any)?.length) &&
         !(!pool.isActive && SURVIVOR_TYPES.has(pt) && pickEmStat?.myStanding?.sovPrizeWon != null) && (
          <CardFooter className="pt-0 pb-3">
            <PrizeDisplay
              variant="pool-card"
              prizeStructure={(pool as any).prizeStructure}
              prizePot={pool.prizePot}
              prizeMode={(pool as any).prizeMode ?? "fixed"}
              entryFee={pool.entryFee}
              maxEntries={pool.maxEntries}
              actualEntries={pool.memberCount}
            />
          </CardFooter>
        )}
        {pt === "pickem" && !isWeekly && !pool.isActive && (pool.entryFee == null || pool.entryFee === 0) && (
          <CardFooter className="pt-0 pb-3">
            <div className="w-full py-1.5 bg-primary/10 rounded border border-primary/20 text-center">
              <span className="font-bebas text-base tracking-widest text-primary/80">Free Pool</span>
            </div>
          </CardFooter>
        )}
      </Card>
    </Link>
  );
}
