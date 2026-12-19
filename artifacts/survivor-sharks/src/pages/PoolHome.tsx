import { useEffect, useState } from "react";
import { useParams, Link, useLocation, Redirect } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useGetPool, useGetPickEmLeaderboard, getGetPoolQueryKey, getGetPickEmLeaderboardQueryKey, useGetWcBracket, getGetWcBracketQueryKey, useGetPoolPickStatus, getGetPoolPickStatusQueryKey, useGetPoolSchedule, getGetPoolScheduleQueryKey } from "@workspace/api-client-react";
import { useAuth } from "@/contexts/AuthContext";
import { NavBar } from "@/components/NavBar";
import { AdSlot } from "@/components/AdSlot";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Ban, Target, Activity, Users, Skull, ShieldAlert, Trophy, RefreshCw, Zap, Bandage, Crosshair, ListOrdered, Dice5, Globe, XCircle, Circle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

import { MatchupPickGrid } from "@/components/MatchupPickGrid";
import { DailyPickGrid } from "@/components/DailyPickGrid";
import { SurvivorGrid } from "@/components/SurvivorGrid";
import { Leaderboard } from "@/components/Leaderboard";
import { KillHistory } from "@/components/KillHistory";
import { PoolStats } from "@/components/PoolStats";
import { CommissionerPanel } from "@/components/CommissionerPanel";
import { InjuriesTab } from "@/components/InjuriesTab";
import { PickEmView } from "@/components/PickEmView";
import { GroupStagePredictorView } from "@/components/GroupStagePredictorView";
import { NflDivisionPredictorView } from "@/components/NflDivisionPredictorView";
import { NhlDivisionPredictorView } from "@/components/NhlDivisionPredictorView";
import { CrazyEightsPoolTabs } from "@/components/CrazyEightsPoolTabs";
import { NflConfidencePoolTabBar } from "@/components/NflConfidencePoolTabBar";
import { NflConfidenceView, NflConfidenceCommissionerPanel } from "@/components/NflConfidenceView";
import { NflConfidenceGrid } from "@/components/NflConfidenceGrid";
import { NflConfidenceLeaderboard } from "@/components/NflConfidenceLeaderboard";
import { NflConfidenceStats } from "@/components/NflConfidenceStats";
import { NflConfidenceWeeklyView, NflConfidenceWeeklyCommissionerPanel, NflConfidenceWeeklyWinnerBanner } from "@/components/NflConfidenceWeeklyView";
import { NflConfidenceWeeklyGrid } from "@/components/NflConfidenceWeeklyGrid";
import { NflConfidenceWeeklyLeaderboard } from "@/components/NflConfidenceWeeklyLeaderboard";
import { PoolLivePlaceholder } from "@/components/PoolLivePlaceholder";
import { NflConfidenceLiveBoard } from "@/components/NflConfidenceLiveBoard";
import { NflConfidenceStandings } from "@/components/NflConfidenceStandings";
import { SurvivorStandings } from "@/components/SurvivorStandings";
import { NflConfidenceWeeklyStats } from "@/components/NflConfidenceWeeklyStats";
import { PickEmSeasonView } from "@/components/PickEmSeasonView";
import { WcBracketView } from "@/components/WcBracketView";
import { MlbPostseasonBracketView } from "@/components/MlbPostseasonBracketView";
import { NflPostseasonBracketView } from "@/components/NflPostseasonBracketView";
import { effectivePoolIsRecurring, isRecurringBadgeApplicable } from "@/lib/poolRecurring";
import { PrizeDisplay } from "@/components/PrizeDisplay";
import { PoolEndedResult } from "@/components/PoolEndedResult";
import { SportLogo } from "@/components/SportLogo";
import { PickVisibilityNotice } from "@/components/PickVisibilityNotice";
import { PoolRulesSheet } from "@/components/PoolRulesSheet";
import { PoolMemberIdentityProvider, PoolParticipantsTrigger } from "@/components/PoolMemberIdentity";
import { SPORT_LABELS } from "@/lib/sport-branding";
import { getPoolRules } from "@/lib/poolRules";
import { useAndroidPoolBackToDashboard } from "@/hooks/useAndroidPoolBackToDashboard";
import { POOL_TABS_LIST_CLASS, POOL_TAB_TRIGGER_BASE } from "@/lib/poolTabStyles";
import { cn } from "@/lib/utils";
import { PoolNonMemberNotice } from "@/components/PoolNonMemberNotice";
import { poolTypeBadgeLabel } from "@/lib/poolTypeBadgeLabel";

export default function PoolHome() {
  const { poolId: poolIdStr } = useParams();
  const poolId = parseInt(poolIdStr || "0");
  const { user } = useAuth();
  const [location] = useLocation();
  const requestedTab = new URLSearchParams(location.split("?")[1] ?? "").get("tab");
  const normalizePoolTab = (tab: string) => (tab === "snapshot" ? "live" : tab);
  const [activeTab, setActiveTab] = useState(() => {
    const tab = requestedTab ?? "picks";
    if (tab === "leaderboard") return "leaderboard";
    return normalizePoolTab(tab);
  });
  const handlePoolTabChange = (tab: string) => setActiveTab(normalizePoolTab(tab));
  const [pickemSeasonDetailedView, setPickemSeasonDetailedView] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useAndroidPoolBackToDashboard(Boolean(user && poolId));

  const { data: pool, isLoading, error } = useGetPool(poolId, {
    query: {
      enabled: !!poolId,
      queryKey: getGetPoolQueryKey(poolId),
      staleTime: 0,
      refetchOnMount: "always",
      refetchInterval: (query) => {
        const current = query.state.data;
        const nhlRecurringWeeklyBonus =
          current?.poolType === "pickem" &&
          current?.sport === "nhl" &&
          current?.pickFrequency === "weekly" &&
          current?.isRecurring === true;
        return current?.weeklyBonusEnabled &&
          current.weeklyBonusMinPlayers != null &&
          current.weeklyBonusLockedActive !== true &&
          current.isActive &&
          (["pickem_season", "nfl_confidence"].includes(current.poolType) || nhlRecurringWeeklyBonus)
          ? 15_000
          : false;
      },
    },
  });

  const isPickEm = (pool?.poolType as string) === "pickem";
  const isGsp = (pool?.poolType as string) === "group_stage_predictor";
  const isNdp = (pool?.poolType as string) === "nfl_division_predictor";
  const isNhlNdp = (pool?.poolType as string) === "nhl_division_predictor";
  const isCrazyEights =
    (pool?.poolType as string) === "crazy_8s"
    || (pool?.poolType as string) === "fast_break_multiplier";
  const isMlbHighHeatWeekly = Boolean(
    pool?.sport === "mlb"
    && (pool?.poolType as string) === "crazy_8s"
    && (pool as { pickFrequency?: string }).pickFrequency === "weekly",
  );
  const isNflConfidence = (pool?.poolType as string) === "nfl_confidence";
  const isNflConfidenceWeekly = (pool?.poolType as string) === "nfl_confidence_weekly";
  const isPickEmSeason = (pool?.poolType as string) === "pickem_season";
  const isClassicSeason = (pool?.poolType as string) === "season";
  const isSurvivorSeasonPool = Boolean(
    isClassicSeason && (pool?.sport === "nhl" || pool?.sport === "nba"),
  );
  const isNflOfficeSchedulePool = Boolean(
    pool?.sport === "nfl"
    && !(pool as { sandboxMode?: boolean }).sandboxMode
    && pool.poolType !== "nfl_division_predictor"
    && pool.poolType !== "wc_bracket",
  );
  const { data: survivorSchedule } = useGetPoolSchedule(poolId, {
    query: {
      enabled: Boolean(poolId && (isSurvivorSeasonPool || isNflOfficeSchedulePool || isMlbHighHeatWeekly)),
      queryKey: getGetPoolScheduleQueryKey(poolId),
      staleTime: 60_000,
    },
  });
  const survivorNextPeriodOpensAt =
    isNflOfficeSchedulePool || isSurvivorSeasonPool
      ? (survivorSchedule as { nextPeriodOpensAt?: string | null } | undefined)?.nextPeriodOpensAt
      : null;
  const isNhlRecurringWeeklyPickEm = Boolean(
    isPickEm &&
    pool?.sport === "nhl" &&
    pool?.pickFrequency === "weekly" &&
    pool?.isRecurring === true,
  );
  const showsSeasonWeeklyBonus = Boolean(
    pool?.weeklyBonusEnabled && (isPickEmSeason || isNflConfidence || isNhlRecurringWeeklyPickEm),
  );
  const weeklyThresholdMet = Boolean(
    pool?.weeklyBonusEnabled &&
      (pool.weeklyBonusLockedActive === true ||
        (pool.weeklyBonusMinPlayers != null &&
          (pool.totalMembers ?? 0) >= pool.weeklyBonusMinPlayers)),
  );
  const isWcBracket = (pool?.poolType as string) === "wc_bracket";
  const isMlbBracket = (pool?.poolType as string) === "mlb_bracket";
  const isNflBracket = (pool?.poolType as string) === "nfl_bracket";
  const isNbaAts = (pool?.poolType as string) === "nba_ats";
  const isNflSurvivor =
    pool?.sport === "nfl" &&
    ["season", "weekly", "mid_season"].includes(pool.poolType);

  const hasPoolLeaderboardTab = Boolean(
    pool &&
      (isPickEm ||
        isNbaAts ||
        isPickEmSeason ||
        isCrazyEights ||
        isNflConfidence ||
        isNflConfidenceWeekly ||
        (!isGsp &&
          !isNdp &&
          !isNhlNdp &&
          !isWcBracket &&
          !isMlbBracket &&
          !isNflBracket &&
          !isPickEm &&
          !isNbaAts &&
          !isPickEmSeason &&
          !isCrazyEights &&
          !isNflConfidence &&
          !isNflConfidenceWeekly)),
  );

  useEffect(() => {
    if (!pool || requestedTab === "leaderboard") return;
    setActiveTab(isCrazyEights && !pool.isActive ? "leaderboard" : "picks");
  }, [isCrazyEights, pool?.id, pool?.isActive, requestedTab]);

  const poolRules = getPoolRules(pool);
  const { data: pickemLeaderboard } = useGetPickEmLeaderboard(poolId, undefined, {
    query: {
      enabled: isPickEm && !!poolId,
      queryKey: getGetPickEmLeaderboardQueryKey(poolId),
    },
  });

  const isWeeklySoccerPickem =
    isPickEm
    && pool?.pickFrequency === "weekly"
    && (pool.sport === "mls" || pool.sport === "superleague" || pool.sport === "championsleague");

  const { data: weeklySoccerPickStatuses } = useGetPoolPickStatus(poolId, {
    query: {
      enabled: Boolean(isWeeklySoccerPickem && poolId),
      queryKey: getGetPoolPickStatusQueryKey(poolId),
      refetchInterval: 30_000,
    },
  });

  const pickemPlayersPickedCount = isWeeklySoccerPickem
    ? (weeklySoccerPickStatuses?.filter((s) => s.pickStatus === "submitted").length ?? 0)
    : (pickemLeaderboard?.entries.filter((e) => e.picked > 0).length ?? 0);

  // Reuse the same query key as WcBracketView — TanStack Query deduplicates the
  // request so no extra network call is made when both components are mounted.
  const { data: bracketRoundData } = useGetWcBracket(poolId, {
    query: {
      enabled: isWcBracket && !!poolId,
      queryKey: getGetWcBracketQueryKey(poolId),
    },
  });

  // Replay Mode status — polled for nfl_confidence pools in sandbox mode
  const { data: replayStatusData } = useQuery({
    queryKey: ["replay-status", poolId],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const r = await fetch(`/api/pools/${poolId}/replay/status`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!r.ok) return null;
      return r.json() as Promise<{ active: boolean; summary: { live: number; final: number; pending: number } }>;
    },
    enabled: (isNflConfidence || isNflConfidenceWeekly) && !!((pool as any)?.sandboxMode),
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  const isPoolMember = Boolean(
    pool && user && pool.members.some((m) => m.userId === user.id),
  );
  const signedInLabel =
    user?.displayName?.trim() || user?.username?.trim() || "your current account";

  if (pool && user && !isPoolMember) {
    return (
      <PoolNonMemberNotice
        poolId={pool.id}
        poolName={pool.name}
        inviteCode={pool.inviteCode}
        signedInLabel={signedInLabel}
      />
    );
  }

  // Redirect pickem pools from /pools/:poolId → /pools/:poolId/pickem
  if (pool && ((pool.poolType as string) === "pickem" || isNbaAts) && !location.endsWith("/pickem")) {
    return <Redirect to={`/pools/${poolId}/pickem`} replace />;
  }

  if (error) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <NavBar />
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center p-12 bg-destructive/5 border border-destructive/20 rounded-lg max-w-md">
            <h2 className="font-bebas text-4xl text-destructive mb-4 tracking-wider">Pool Not Found</h2>
            <p className="text-muted-foreground mb-8">The pool you're looking for doesn't exist or you don't have access to it.</p>
            <Link href="/dashboard" className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-8 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90">
              Return to Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isCommissioner = pool?.commissionerId === user?.id || user?.role === 'admin';

  return (
    <div className="min-h-[100dvh] flex flex-col bg-background">
      <NavBar />
      
      <main className="flex-1 container px-4 py-4 md:py-8 max-w-7xl mx-auto">
        
        {isLoading || !pool ? (
          <div className="space-y-8">
            <div className="flex justify-between">
              <div>
                <Skeleton className="h-12 w-[300px] mb-3" />
                <Skeleton className="h-5 w-[200px]" />
              </div>
              <div className="flex gap-4">
                <Skeleton className="h-20 w-24 rounded-md" />
                <Skeleton className="h-20 w-24 rounded-md" />
              </div>
            </div>
            <Skeleton className="h-14 w-full rounded-md" />
            <Skeleton className="h-[400px] w-full rounded-md" />
          </div>
        ) : (
          <PoolMemberIdentityProvider poolId={pool.id} currentUserId={user?.id}>
          <div className="space-y-2 md:space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 md:gap-6 pb-2 md:pb-6 border-b border-border/50">
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2 w-full">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <h1 className="font-bebas text-3xl md:text-6xl tracking-wide text-primary drop-shadow-sm mb-1 md:mb-2 min-w-0 break-words">
                      {pool.name}
                    </h1>
                    {poolRules && <PoolRulesSheet rules={poolRules} />}
                    <PoolParticipantsTrigger />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setActiveTab("leaderboard");
                        if (pool.poolType === "pickem_season") {
                          setPickemSeasonDetailedView(true);
                        }
                      }}
                      className={cn(
                        "h-8 shrink-0 gap-1.5 border-green-500/40 bg-green-500/5 px-2.5 text-xs text-green-400 hover:bg-green-500/10 hover:text-green-300",
                        hasPoolLeaderboardTab && "hidden md:inline-flex",
                      )}
                    >
                      <Trophy className="h-3.5 w-3.5" />
                      Standings
                    </Button>
                  </div>
                  <div className="md:hidden shrink-0 pt-0.5">
                    <PrizeDisplay
                      variant="pool-home-compact"
                      prizeStructure={(pool as any).prizeStructure}
                      prizePot={pool.prizePot}
                      prizeMode={(pool as any).prizeMode ?? "fixed"}
                      entryFee={pool.entryFee}
                      maxEntries={pool.maxEntries}
                      actualEntries={pool.totalMembers}
                      weeklyBonusEnabled={pool.weeklyBonusEnabled === true}
                      weeklyBonusAmount={pool.weeklyBonusAmount ?? null}
                      weeklyThresholdMet={weeklyThresholdMet}
                    />
                  </div>
                </div>
                <div className="flex w-full max-w-full flex-row flex-wrap items-center gap-1.5 md:gap-2 text-[10px] md:text-sm font-medium text-muted-foreground uppercase tracking-wider">
                  <span
                    className={cn(
                      "inline-flex w-fit max-w-full items-center gap-1 bg-muted/50 px-2 py-1 rounded text-foreground",
                      pool.sport === "superleague" && "hidden md:inline-flex",
                    )}
                  >
                    <SportLogo sport={pool.sport} className="h-4 w-4 rounded-sm" />
                    {SPORT_LABELS[pool.sport] ?? pool.sport}
                  </span>
                  {pool.poolType === "season" && (
                    <span className="flex items-center gap-1 bg-primary/10 text-primary border border-primary/20 px-2 py-1 rounded">
                      <Trophy className="w-3 h-3" /> Survivor
                    </span>
                  )}
                  {pool.poolType === "weekly" && (
                    <span className="flex items-center gap-1 bg-accent/10 text-accent border border-accent/20 px-2 py-1 rounded">
                      <RefreshCw className="w-3 h-3" /> Weekly
                    </span>
                  )}
                  {pool.poolType === "mid_season" && (
                    <span className="flex items-center gap-1 bg-destructive/10 text-destructive border border-destructive/20 px-2 py-1 rounded">
                      <Zap className="w-3 h-3" /> Mid Season {pool.startWeek ? `(Wk ${pool.startWeek}+)` : ""}
                    </span>
                  )}
                  {((pool.poolType as string) === "pickem" || (pool.poolType as string) === "pickem_season" || isNbaAts) && (
                    <span className="flex items-center gap-1 bg-green-500/10 text-green-400 border border-green-500/20 px-2 py-1 rounded">
                      <Crosshair className="w-3 h-3 shrink-0" />
                      <span className="md:hidden">{isNbaAts ? "ATS" : "Pick'ems"}</span>
                      <span className="hidden md:inline">
                        {isNbaAts
                          ? "ATS · Weekly"
                          : `Pick-Ems${
                            (pool.poolType as string) === "pickem_season" || pool.sport === "championsleague"
                              ? " · Season"
                              : (pool as any).pickFrequency
                                ? ` · ${(pool as any).pickFrequency === "daily" ? "Daily" : "Weekly"}`
                                : ""
                          }`}
                      </span>
                    </span>
                  )}
                  {(pool.poolType as string) === "group_stage_predictor" && (
                    <span className="flex items-center gap-1 bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 px-2 py-1 rounded">
                      <ListOrdered className="w-3 h-3" /> Group Predictor
                    </span>
                  )}
                  {isWcBracket && (
                    <span className="flex items-center gap-1 bg-green-500/10 text-green-400 border border-green-500/20 px-2 py-1 rounded">
                      <Globe className="w-3 h-3" /> {!pool.isActive ? "Complete" : bracketRoundData?.roundLabel ?? "Bracket"}
                    </span>
                  )}
                  {isMlbBracket && (
                    <span className="flex items-center gap-1 bg-red-500/10 text-red-300 border border-red-500/20 px-2 py-1 rounded">
                      <Trophy className="w-3 h-3" /> MLB Postseason Bracket
                    </span>
                  )}
                  {isNdp && (
                    <span className="flex items-center gap-1 bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 px-2 py-1 rounded">
                      <ListOrdered className="w-3 h-3" /> Division Predictor
                    </span>
                  )}
                  {isNhlNdp && (
                    <span className="flex items-center gap-1 bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 px-2 py-1 rounded">
                      <ListOrdered className="w-3 h-3" /> NHL Division Predictor
                    </span>
                  )}
                  {isCrazyEights && poolTypeBadgeLabel(pool) && (
                    <span className="flex items-center gap-1 bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2 py-1 rounded">
                      <Dice5 className="w-3 h-3" /> {poolTypeBadgeLabel(pool)}
                      {(pool as any).pickFrequency
                        ? ` · ${(pool as any).pickFrequency === "daily" ? "Daily" : "Weekly"}`
                        : ""}
                    </span>
                  )}
                  {isNflConfidence && (
                    <span className="flex items-center gap-1 bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2 py-1 rounded">
                      <Zap className="w-3 h-3" /> Confidence — Season
                    </span>
                  )}
                  {isNflConfidenceWeekly && (
                    <span className="flex items-center gap-1 bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-2 py-1 rounded">
                      <Zap className="w-3 h-3" /> Confidence — Weekly
                    </span>
                  )}
                  {isNflConfidenceWeekly && (pool as any).sandboxMode && (
                    <span className="flex items-center gap-1 bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 px-2 py-1 rounded font-bold tracking-widest text-[9px] uppercase">
                      <Zap className="w-2.5 h-2.5" /> Sandbox
                    </span>
                  )}
                  {isNflConfidence && (pool as any).sandboxMode && (
                    <span className="flex items-center gap-1 bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 px-2 py-1 rounded font-bold tracking-widest text-[9px] uppercase">
                      <Zap className="w-2.5 h-2.5" /> Sandbox
                    </span>
                  )}
                  {pool.sport === "nfl" && ["season", "weekly", "mid_season"].includes(pool.poolType) && (pool as any).sandboxMode && (
                    <span className="flex items-center gap-1 bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 px-2 py-1 rounded font-bold tracking-widest text-[9px] uppercase">
                      <Zap className="w-2.5 h-2.5" /> Sandbox
                    </span>
                  )}
                  {isNdp && (pool as any).sandboxMode && (
                    <span className="flex items-center gap-1 bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 px-2 py-1 rounded font-bold tracking-widest text-[9px] uppercase">
                      <Zap className="w-2.5 h-2.5" /> Sandbox
                    </span>
                  )}
                  {isNhlNdp && (pool as any).sandboxMode && (
                    <span className="flex items-center gap-1 bg-yellow-500/20 text-yellow-400 border border-yellow-500/30 px-2 py-1 rounded font-bold tracking-widest text-[9px] uppercase">
                      <Zap className="w-2.5 h-2.5" /> Sandbox
                    </span>
                  )}
                  {(isNflConfidence || isNflConfidenceWeekly) && (pool as any).sandboxMode && replayStatusData?.active && (
                    <span className="flex items-center gap-1 bg-amber-500/20 text-amber-400 border border-amber-500/30 px-2 py-1 rounded font-bold tracking-widest text-[9px] uppercase">
                      🎬 Replay
                    </span>
                  )}
                  <span className="hidden md:inline-flex w-fit max-w-full items-center gap-1 text-muted-foreground">
                    Season {pool.season}
                  </span>
                  {isRecurringBadgeApplicable(pool) && (
                    <span className="inline-flex w-fit max-w-full items-center gap-1 bg-muted/50 text-muted-foreground border border-border/50 px-2 py-1 rounded">
                      {effectivePoolIsRecurring(pool) ? (
                        <RefreshCw className="w-3 h-3" />
                      ) : (
                        <Circle className="w-3 h-3" />
                      )}
                      {effectivePoolIsRecurring(pool) ? "Recurring" : "One-time"}
                    </span>
                  )}
                  {pool.sport !== "intl" && pool.sport !== "worldcup" && (
                    <span className="flex flex-col gap-0.5 text-accent">
                      <span className="flex items-center gap-1">
                        <Activity className="w-4 h-4" />
                        {isSurvivorSeasonPool && survivorSchedule?.weekLabel
                          ? survivorSchedule.weekLabel
                          : isMlbHighHeatWeekly && survivorSchedule?.weekLabel
                            ? survivorSchedule.weekLabel
                            : `Wk ${pool.currentWeek}`}
                      </span>
                      {survivorNextPeriodOpensAt && (
                        <span className="text-[10px] font-normal text-muted-foreground leading-tight">
                          Week {pool.currentWeek + 1} picks open{" "}
                          {new Intl.DateTimeFormat("en-US", {
                            timeZone: "America/New_York",
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          }).format(new Date(survivorNextPeriodOpensAt))}{" "}
                          ET
                        </span>
                      )}
                    </span>
                  )}
                  {/* Compact inline stat — mobile only */}
                  <span className="md:hidden bg-card border border-border/50 px-2 py-1 rounded-lg text-center shadow-sm">
                    {isPickEm ? (
                      <span className="font-bebas text-sm text-green-400 leading-none">
                        {pickemPlayersPickedCount}<span className="text-[10px] text-muted-foreground/60">/{pool.totalMembers}</span>
                      </span>
                    ) : (
                      <span className="font-bebas text-sm text-accent leading-none">
                        {isNhlNdp ? pool.totalMembers : pool.activeCount}<span className="text-[10px] text-muted-foreground/60">/{pool.totalMembers}</span>
                      </span>
                    )}
                  </span>
                </div>
              </div>
              {/* Full stat boxes — desktop only */}
              <div className="hidden md:flex gap-4 shrink-0">
                {isPickEm ? (
                  <div className="bg-card border border-border/50 px-5 py-3 rounded-lg text-center shadow-sm">
                    <div className="text-xs text-muted-foreground uppercase font-bold tracking-wider mb-1 flex items-center justify-center gap-1">
                      <Target className="w-3 h-3" /> Players Picked
                    </div>
                    <div className="font-bebas text-3xl text-green-400">
                      {pickemPlayersPickedCount}
                      <span className="text-xl text-muted-foreground/60"> / {pool.totalMembers} players</span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-card border border-border/50 px-5 py-3 rounded-lg text-center shadow-sm">
                    <div className="text-xs text-muted-foreground uppercase font-bold tracking-wider mb-1 flex items-center justify-center gap-1">
                      <Users className="w-3 h-3" /> {isNhlNdp ? "Entries" : "Alive"}
                    </div>
                    <div className="font-bebas text-3xl text-accent">
                      {isNhlNdp ? pool.totalMembers : pool.activeCount} <span className="text-xl text-muted-foreground/60">/ {pool.totalMembers}</span>
                    </div>
                  </div>
                )}
                <PrizeDisplay
                  variant="pool-home"
                  prizeStructure={(pool as any).prizeStructure}
                  prizePot={pool.prizePot}
                  prizeMode={(pool as any).prizeMode ?? "fixed"}
                  entryFee={pool.entryFee}
                  maxEntries={pool.maxEntries}
                  actualEntries={pool.totalMembers}
                  weeklyBonusEnabled={pool.weeklyBonusEnabled === true}
                  weeklyBonusAmount={pool.weeklyBonusAmount ?? null}
                  weeklyThresholdMet={weeklyThresholdMet}
                />
              </div>
            </div>
            {showsSeasonWeeklyBonus && pool.weeklyBonusLockedActive === false && (
              <div className="flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-300">
                <XCircle className="h-5 w-5 shrink-0 text-amber-400" />
                <div className="text-sm font-bold">
                  {pool.weeklyBonusMinPlayers != null
                    ? `Weekly Bonus: OFF — fewer than ${pool.weeklyBonusMinPlayers} players are currently enrolled (${pool.totalMembers}/${pool.weeklyBonusMinPlayers})`
                    : "Weekly Bonus: OFF — the minimum enrollment is not configured"}
                </div>
              </div>
            )}

            {!pool.isActive && (pool as any).closureReason === "min_entries_not_met" && (
              <div className="mb-6 flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-5 py-4">
                <Ban className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="font-bebas text-xl tracking-wide text-destructive">Pool Cancelled</p>
                  <p className="text-sm text-muted-foreground">Minimum entries were not reached before the season started. No games were played.</p>
                </div>
              </div>
            )}

            {!pool.isActive && (pool as any).closureReason !== "min_entries_not_met" && (
              <PoolEndedResult poolId={pool.id} isRecurring={pool.isRecurring} />
            )}

            {isMlbBracket ? (
              <MlbPostseasonBracketView poolId={pool.id} isCommissioner={isCommissioner} inviteCode={pool.inviteCode} sandboxMode={(pool as any).sandboxMode ?? false} isActive={pool.isActive} poolName={pool.name} />
            ) : isNflBracket ? (
              <NflPostseasonBracketView poolId={pool.id} isCommissioner={isCommissioner} inviteCode={pool.inviteCode} sandboxMode={(pool as any).sandboxMode ?? false} isActive={pool.isActive} poolName={pool.name} />
            ) : isPickEmSeason ? (
              <PickEmSeasonView
                poolId={pool.id}
                poolName={pool.name}
                poolDescription={pool.description ?? ""}
                commissionerId={pool.commissionerId}
                currentWeek={pool.currentWeek}
                inviteCode={pool.inviteCode ?? ""}
                sandboxMode={(pool as any).sandboxMode ?? false}
                sandboxWeek={(pool as any).sandboxWeek ?? 1}
                isSuperAdmin={user?.role === "admin"}
                isActive={pool.isActive}
                weeklyBonusEnabled={pool.weeklyBonusEnabled === true}
                activeTab={activeTab}
                onActiveTabChange={handlePoolTabChange}
                detailedView={pickemSeasonDetailedView}
                onDetailedViewChange={setPickemSeasonDetailedView}
              />
            ) : ((pool.poolType as string) === "pickem" || isNbaAts) ? (
              <PickEmView poolId={pool.id} poolName={pool.name} poolDescription={pool.description ?? ""} commissionerId={pool.commissionerId} inviteCode={pool.inviteCode} sport={pool.sport} pickFrequency={(pool as any).pickFrequency} isRecurring={pool.isRecurring} entryFee={pool.entryFee} />
            ) : isGsp ? (
              <GroupStagePredictorView poolId={pool.id} isCommissioner={isCommissioner} inviteCode={pool.inviteCode} />
            ) : isNdp ? (
              <NflDivisionPredictorView poolId={pool.id} isCommissioner={isCommissioner} inviteCode={pool.inviteCode} sandboxMode={(pool as any).sandboxMode ?? false} isSuperAdmin={user?.role === "admin"} />
            ) : isNhlNdp ? (
              <NhlDivisionPredictorView poolId={pool.id} isCommissioner={isCommissioner} inviteCode={pool.inviteCode} sandboxMode={(pool as any).sandboxMode ?? false} isSuperAdmin={user?.role === "admin"} />
            ) : isCrazyEights ? (
              <CrazyEightsPoolTabs
                pool={{
                  id: pool.id,
                  sport: pool.sport,
                  poolType: pool.poolType as string,
                  name: pool.name,
                  isActive: pool.isActive,
                  isRecurring: pool.isRecurring,
                  sandboxMode: (pool as any).sandboxMode ?? false,
                  pickFrequency: (pool as any).pickFrequency,
                  currentWeek: pool.currentWeek,
                }}
                userId={user?.id}
                isCommissioner={isCommissioner}
                isSuperAdmin={user?.role === "admin"}
                activeTab={activeTab}
                onActiveTabChange={handlePoolTabChange}
              />
            ) : isNflConfidenceWeekly ? (
              <div className="space-y-4">
              <NflConfidenceWeeklyWinnerBanner poolId={pool.id} currentWeek={pool.currentWeek} />
               <Tabs value={activeTab} onValueChange={handlePoolTabChange} className="w-full">
                <div className="relative">
                  <div>
                    <NflConfidencePoolTabBar isCommissioner={isCommissioner} variant="weekly" />
                  </div>
                </div>
                <div className="mt-3 md:mt-8">
                  <TabsContent value="picks" className="m-0 focus-visible:outline-none">
                    <NflConfidenceWeeklyView poolId={pool.id} currentWeek={pool.currentWeek} />
                  </TabsContent>
                  <TabsContent value="leaderboard" className="m-0 focus-visible:outline-none">
                    <PickVisibilityNotice kind="nfl-office-grid" />
                    <NflConfidenceWeeklyLeaderboard poolId={pool.id} initialWeek={pool.currentWeek} />
                  </TabsContent>
                  <TabsContent value="grid" className="m-0 focus-visible:outline-none">
                    <PickVisibilityNotice kind="nfl-office-grid" />
                    <NflConfidenceWeeklyGrid poolId={pool.id} initialWeek={pool.currentWeek} />
                  </TabsContent>
                  <TabsContent value="live" className="m-0 focus-visible:outline-none">
                    <PickVisibilityNotice kind="nfl-office-grid" />
                    <NflConfidenceLiveBoard
                      poolId={pool.id}
                      week={pool.currentWeek}
                      variant="weekly"
                      currentUserId={user?.id ?? null}
                    />
                  </TabsContent>
                  {isCommissioner && (
                    <TabsContent value="commissioner" className="m-0 focus-visible:outline-none">
                      <NflConfidenceWeeklyCommissionerPanel
                        poolId={pool.id}
                        inviteCode={pool.inviteCode ?? null}
                        poolName={pool.name}
                        poolDescription={(pool as any).description ?? null}
                        currentWeek={pool.currentWeek}
                        sandboxMode={(pool as any).sandboxMode ?? false}
                        sandboxWeek={(pool as any).sandboxWeek ?? 1}
                        isSuperAdmin={user?.role === "admin"}
                        isActive={pool.isActive}
                      />
                    </TabsContent>
                  )}
                </div>
              </Tabs>
              </div>
            ) : isNflConfidence ? (
               <Tabs value={activeTab} onValueChange={handlePoolTabChange} className="w-full">
                <div className="relative">
                  <div>
                    <NflConfidencePoolTabBar isCommissioner={isCommissioner} variant="season" />
                  </div>
                </div>
                <div className="mt-3 md:mt-8">
                  <TabsContent value="picks" className="m-0 focus-visible:outline-none">
              <NflConfidenceView
                poolId={pool.id}
                currentWeek={pool.currentWeek}
                weeklyBonusEnabled={pool.weeklyBonusEnabled === true}
              />
                  </TabsContent>
                  <TabsContent value="leaderboard" className="m-0 focus-visible:outline-none">
                    <PickVisibilityNotice kind="nfl-office-grid" />
                    <NflConfidenceLeaderboard poolId={pool.id} initialWeek={pool.currentWeek} />
                  </TabsContent>
                  <TabsContent value="grid" className="m-0 focus-visible:outline-none">
                    <PickVisibilityNotice kind="nfl-office-grid" />
                    <NflConfidenceGrid poolId={pool.id} initialWeek={pool.currentWeek} />
                  </TabsContent>
                  <TabsContent value="live" className="m-0 focus-visible:outline-none">
                    <PickVisibilityNotice kind="nfl-office-grid" />
                    <NflConfidenceLiveBoard
                      poolId={pool.id}
                      week={pool.currentWeek}
                      variant="season"
                      currentUserId={user?.id ?? null}
                    />
                  </TabsContent>
                  {isCommissioner && (
                    <TabsContent value="commissioner" className="m-0 focus-visible:outline-none">
                      <NflConfidenceCommissionerPanel
                        poolId={pool.id}
                        inviteCode={pool.inviteCode ?? null}
                        poolName={pool.name}
                        poolDescription={(pool as any).description ?? null}
                        currentWeek={pool.currentWeek}
                        sandboxMode={(pool as any).sandboxMode ?? false}
                        sandboxWeek={(pool as any).sandboxWeek ?? 1}
                        isSuperAdmin={user?.role === "admin"}
                      />
                    </TabsContent>
                  )}
                </div>
              </Tabs>
            ) : isWcBracket ? (
              <WcBracketView
                poolId={pool.id}
                isCommissioner={isCommissioner}
                inviteCode={pool.inviteCode ?? undefined}
                poolName={pool.name}
                poolDescription={pool.description ?? undefined}
              />
            ) : (
             <Tabs value={activeTab} onValueChange={handlePoolTabChange} className="w-full">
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
                  <span className="sm:hidden">Pick</span>
                  <span className="hidden sm:inline">Make Pick</span>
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
                    "border border-purple-500/20 bg-purple-500/5 text-purple-400/70 hover:border-purple-500/40 hover:bg-purple-500/10 hover:text-purple-400",
                  )}
                >
                  Grid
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

              <div className="mt-8">
                <TabsContent value="picks" className="m-0 focus-visible:outline-none">
                  {(pool as any).pickFrequency === "daily" ? (
                    <DailyPickGrid poolId={pool.id} />
                  ) : (
                    <MatchupPickGrid
                      poolId={pool.id}
                      sport={pool.sport as "nfl" | "mlb" | "nba" | "nhl" | "fifa"}
                      poolType={pool.poolType}
                      currentWeek={pool.currentWeek}
                      isActive={pool.isActive}
                      isEliminated={pool.members.find(m => m.userId === user?.id)?.status === "eliminated"}
                      eliminatedWeek={pool.members.find(m => m.userId === user?.id)?.eliminatedWeek ?? null}
                    />
                  )}
                </TabsContent>
                <TabsContent value="leaderboard" className="m-0 focus-visible:outline-none">
                  {isNflSurvivor && <PickVisibilityNotice kind="survivor" />}
                  <Leaderboard poolId={pool.id} sport={pool.sport} poolType={pool.poolType} pickFrequency={(pool as any).pickFrequency} maxEntries={pool.maxEntries ?? undefined} totalMembers={pool.totalMembers} prizeMode={(pool as any).prizeMode ?? "fixed"} entryFee={pool.entryFee} />
                </TabsContent>
                <TabsContent value="grid" className="m-0 focus-visible:outline-none">
                  {isNflSurvivor && <PickVisibilityNotice kind="survivor" />}
                  <SurvivorGrid poolId={pool.id} poolName={pool.name} sport={pool.sport} />
                </TabsContent>
                {isCommissioner && (
                  <TabsContent value="commissioner" className="m-0 focus-visible:outline-none">
                    <CommissionerPanel poolId={pool.id} isSuperAdmin={user?.role === "admin"} />
                  </TabsContent>
                )}
              </div>
            </Tabs>
            )}
          </div>
          </PoolMemberIdentityProvider>
        )}

        <div className="mt-12">
          <AdSlot />
        </div>
      </main>
    </div>
  );
}
