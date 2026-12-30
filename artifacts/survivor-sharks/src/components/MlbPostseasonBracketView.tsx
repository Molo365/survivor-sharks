import { useEffect, useMemo, useState } from "react";
import {
  getGetMlbBracketLeaderboardQueryKey,
  getGetMlbBracketGridQueryKey,
  getGetMlbBracketQueryKey,
  getGetMlbBracketMemberPicksQueryKey,
  useGetMlbBracket,
  useGetMlbBracketLeaderboard,
  useGetMlbBracketMemberPicks,
  useSimulateMlbBracketFull,
  useSimulateMlbBracketNextRound,
  useSubmitMlbBracketPicks,
  useGetPool,
  getGetPoolQueryKey,
} from "@workspace/api-client-react";
import type { MlbBracketPickInput, MlbBracketPickInputSeriesId, MlbBracketStateRoundsItem } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, ChartNoAxesColumn, Check, LayoutGrid, Loader2, Lock, Save, ShieldAlert, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { InviteCodeCard } from "@/components/InviteCodeCard";
import { CommissionerPoolBalances } from "@/components/CommissionerPoolBalances";
import { MlbBracketResultsBreakdown } from "@/components/MlbBracketResultsBreakdown";
import type { MlbBracketLiveGame, MlbBracketResultBreakdownItem } from "@/components/MlbBracketResultsBreakdown";
import { MlbBracketPickGrid } from "@/components/MlbBracketPickGrid";
import { getMlbBracketPickVisualState } from "@/lib/mlbBracketPickState";
import { PoolSetupSummary } from "@/components/PoolSetupSummary";

const ROUND_LABELS: Record<string, string> = {
  wild_card: "Wild Card",
  division_series: "Division Series",
  league_championship: "League Championship",
  world_series: "World Series",
};
const ROUND_ORDER = ["wild_card", "division_series", "league_championship", "world_series"];
const SLOT_FEEDERS: Record<string, string[]> = {
  AL_DS_1: ["AL_WC_2"],
  AL_DS_2: ["AL_WC_1"],
  NL_DS_1: ["NL_WC_2"],
  NL_DS_2: ["NL_WC_1"],
  ALCS: ["AL_DS_1", "AL_DS_2"],
  NLCS: ["NL_DS_1", "NL_DS_2"],
  WORLD_SERIES: ["ALCS", "NLCS"],
};

type Pick = { predictedWinner: string; predictedLength: number };
type Leader = { userId: number; username?: string; displayName?: string; rank?: number; points?: number };
type MlbResultLiveGame = { seriesId: string; liveGame: MlbBracketLiveGame | null };
type MlbBracketWithResultLiveGames = { myResultLiveGames?: MlbResultLiveGame[] };

function SeriesCard({ series, pick, eligibleTeams, eliminatedTeams, teamLogos, editable, onPick }: { series: MlbBracketStateRoundsItem; pick?: Pick; eligibleTeams: string[]; eliminatedTeams: Set<string>; teamLogos: Record<string, string | null>; editable: boolean; onPick: (pick: Pick) => void }) {
  const unresolved = !series.team1 || !series.team2;
  const matchupTeams = unresolved ? [] : [series.team1!, series.team2!];
  const hasLiveScore = !series.completed &&
    series.team1Wins != null &&
    series.team2Wins != null &&
    series.team1Wins + series.team2Wins > 0;
  const choiceTeams = unresolved
    ? [...new Set([...eligibleTeams, ...(pick?.predictedWinner ? [pick.predictedWinner] : [])])]
    : matchupTeams;
  const predictedOutsideMatchup = !unresolved && Boolean(pick?.predictedWinner) && !matchupTeams.includes(pick!.predictedWinner);
  const winnerOptions = choiceTeams.length ? choiceTeams.map((team) => {
    const selected = pick?.predictedWinner === team;
    const visualState = selected ? getMlbBracketPickVisualState({
      winnerCorrect: series.pick?.winnerCorrect ?? null,
      seriesCompleted: series.completed,
      predictedTeamEliminated: eliminatedTeams.has(team),
    }) : null;
    return (
    <button key={team} type="button" disabled={!editable} data-testid={`button-mlb-winner-${series.seriesId}-${team}`}
      onClick={() => onPick({ predictedWinner: team, predictedLength: pick?.predictedLength ?? series.allowedLengths[0] })}
      className={cn(
        "flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left font-bebas tracking-wide transition-colors",
        selected && visualState === "alive" && "border-primary bg-primary/15 text-foreground ring-1 ring-primary/40",
        !selected && "border-border/50 bg-card hover:border-primary/50",
        visualState === "eliminated" && "border-border/30 bg-muted/20 text-muted-foreground/45 grayscale",
        visualState === "correct" && "border-emerald-500/35 bg-emerald-500/10 text-emerald-400",
        visualState === "incorrect" && "border-red-500/30 bg-red-500/10 text-red-400",
        visualState === "processing" && "border-amber-500/30 bg-amber-500/10 text-amber-300",
        !editable && "cursor-default",
      )}>
      {(team === series.team1 ? series.team1LogoUrl : team === series.team2 ? series.team2LogoUrl : teamLogos[team]) && (
        <img
          src={(team === series.team1 ? series.team1LogoUrl : team === series.team2 ? series.team2LogoUrl : teamLogos[team])!}
          alt=""
          className="h-8 w-8 shrink-0 object-contain"
          onError={(event) => { event.currentTarget.style.display = "none"; }}
        />
      )}
      <span className="flex-1">{team}</span>
      {visualState === "eliminated" && <span className="text-[9px] uppercase tracking-wider">Eliminated</span>}
      {visualState === "processing" && <span className="text-[9px] uppercase tracking-wider">Processing</span>}
      {series.completed && series.winner === team && <Check className="w-4 h-4 shrink-0 text-green-400" />}
    </button>
  ); }) : null;
  const lengthPicker = (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1.5">Series length</p>
      <div className="flex gap-1.5">
        {series.allowedLengths.map((length) => <button key={length} type="button" disabled={!editable} data-testid={`button-mlb-length-${series.seriesId}-${length}`}
          onClick={() => onPick({ predictedWinner: pick?.predictedWinner ?? "", predictedLength: length })}
          className={cn("flex-1 rounded-md border py-1.5 text-sm font-bold", pick?.predictedLength === length ? "border-primary bg-primary/15 text-primary" : "border-border/40 text-muted-foreground", !editable && "cursor-default")}>{length}</button>)}
      </div>
    </div>
  );
  return (
    <Card className={cn("shark-card border overflow-hidden", unresolved && "border-muted/30 bg-muted/10")}>
      <CardContent className="p-4 space-y-3">
        <div className="flex justify-between gap-2 text-xs">
          <span className="font-bold uppercase tracking-widest text-muted-foreground">{series.seriesSlot.replaceAll("_", " ")}</span>
          <span className="text-primary font-semibold">{series.points} pt{series.points === 1 ? "" : "s"}</span>
        </div>
        {hasLiveScore && series.team1 && series.team2 && (
          <div
            className="flex items-center justify-center gap-1.5 rounded-md border border-primary/15 bg-primary/5 px-2 py-1 text-sm text-muted-foreground"
            aria-label={`${series.team1} ${series.team1Wins} wins, ${series.team2} ${series.team2Wins} wins`}
          >
            {series.team1Wins! === series.team2Wins! ? (
              <span className="text-sm text-muted-foreground">
                Series tied{" "}
                <span className="font-mono text-base font-bold tabular-nums text-foreground">{series.team1Wins}-{series.team2Wins}</span>
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">
                <span className="font-semibold text-primary">{series.team1Wins! > series.team2Wins! ? series.team1 : series.team2}</span>{" "}
                lead series{" "}
                <span className="font-mono text-base font-bold tabular-nums text-primary">
                  {series.team1Wins! > series.team2Wins! ? series.team1Wins : series.team2Wins}-{series.team1Wins! > series.team2Wins! ? series.team2Wins : series.team1Wins}
                </span>
              </span>
            )}
          </div>
        )}
        {unresolved ? (
          <>
            <div className="flex items-center gap-2 rounded-md border border-dashed border-border/40 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span><span className="font-semibold text-muted-foreground">Actual matchup: TBD</span><span className="text-muted-foreground/70"> · not yet determined</span></span>
            </div>
            <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-primary">Your prediction</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">Choose the team you project to advance.</p>
              </div>
              <div className="grid grid-cols-1 gap-1.5">{winnerOptions}</div>
              {lengthPicker}
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-1.5">{winnerOptions}</div>
             {predictedOutsideMatchup && pick?.predictedWinner && (
               <div className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-300">
                 Your prediction (eliminated): <span className="font-semibold">{pick.predictedWinner}</span>
               </div>
             )}
            {lengthPicker}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function MlbPostseasonBracketView({ poolId, isCommissioner, inviteCode, sandboxMode, isActive, poolName }: { poolId: number; isCommissioner: boolean; inviteCode?: string | null; sandboxMode: boolean; isActive: boolean; poolName?: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: poolDetail } = useGetPool(poolId, {
    query: { queryKey: getGetPoolQueryKey(poolId), staleTime: 60_000 },
  });
  const { data, isLoading, error } = useGetMlbBracket(poolId, { query: { queryKey: getGetMlbBracketQueryKey(poolId), staleTime: 0 } });
  const { data: rawLeaderboard, isLoading: leaderboardLoading } = useGetMlbBracketLeaderboard(poolId, { query: { queryKey: getGetMlbBracketLeaderboardQueryKey(poolId) } });
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [member, setMember] = useState<Leader | null>(null);
  const memberPicks = useGetMlbBracketMemberPicks(poolId, member?.userId ?? 0, { query: { enabled: !!member, queryKey: getGetMlbBracketMemberPicksQueryKey(poolId, member?.userId ?? 0) } });
  useEffect(() => {
    if (!data) return;
    setPicks(Object.fromEntries(data.rounds.flatMap((series) => {
      const pick = series.pick;
      return pick?.predictedWinner && typeof pick.predictedLength === "number"
        ? [[series.seriesId, { predictedWinner: pick.predictedWinner, predictedLength: pick.predictedLength }]]
        : [];
    })));
  }, [data]);
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: getGetMlbBracketQueryKey(poolId) }),
    queryClient.invalidateQueries({ queryKey: getGetMlbBracketLeaderboardQueryKey(poolId) }),
    queryClient.invalidateQueries({ queryKey: getGetMlbBracketGridQueryKey(poolId) }),
  ]);
  const submit = useSubmitMlbBracketPicks({ mutation: { onSuccess: () => { void refresh(); toast({ title: "Bracket submitted", description: "All 11 postseason predictions have been saved." }); }, onError: () => toast({ title: "Could not save bracket", description: "Please review your picks and try again.", variant: "destructive" }) } });
  const simulateNext = useSimulateMlbBracketNextRound({ mutation: { onSuccess: () => { void refresh(); toast({ title: "Round advanced" }); }, onError: () => toast({ title: "Simulation failed", variant: "destructive" }) } });
  const simulateFull = useSimulateMlbBracketFull({ mutation: { onSuccess: () => { void refresh(); toast({ title: "Bracket completed and graded" }); }, onError: () => toast({ title: "Simulation failed", variant: "destructive" }) } });
  const rounds = useMemo(() => data?.rounds ?? [], [data]);
  const eliminatedTeams = useMemo(() => new Set(data?.eliminatedTeams ?? []), [data?.eliminatedTeams]);
  const eligibleTeamsBySlot = useMemo(() => Object.fromEntries(rounds.map((series) => {
    const projectedFeeders = (SLOT_FEEDERS[series.seriesId] ?? [])
      .map((feeder) => picks[feeder]?.predictedWinner)
      .filter((team): team is string => Boolean(team));
    return [series.seriesId, [...new Set([...(series.eligibleTeams ?? []), ...projectedFeeders])]];
  })), [picks, rounds]);
  const pickedCount = rounds.filter(s => picks[s.seriesId]?.predictedWinner && picks[s.seriesId]?.predictedLength).length;
  const leaderboard = (Array.isArray(rawLeaderboard) ? rawLeaderboard : []) as Leader[];
  const memberRows = memberPicks.data ?? [];
  const myResultRows = useMemo<MlbBracketResultBreakdownItem[]>(() => {
    const myResultLiveGames = (data as MlbBracketWithResultLiveGames | undefined)?.myResultLiveGames ?? [];
    return rounds.map(series => ({
      seriesId: series.seriesId,
      seriesSlot: series.seriesSlot,
      round: series.round,
      roundLabel: series.roundLabel ?? ROUND_LABELS[series.round],
      team1: series.team1,
      team2: series.team2,
      team1Wins: series.team1Wins,
      team2Wins: series.team2Wins,
      liveGame: myResultLiveGames.find(game => game.seriesId === series.seriesId)?.liveGame ?? null,
      predictedWinner: series.pick?.predictedWinner ?? null,
      predictedLength: series.pick?.predictedLength ?? null,
      actualWinner: series.winner ?? null,
      actualLength: series.actualLength ?? null,
      winnerCorrect: series.pick?.winnerCorrect ?? null,
      lengthCorrect: series.pick?.lengthCorrect ?? null,
      predictedTeamEliminated: series.pick?.predictedWinner ? data?.eliminatedTeams.includes(series.pick.predictedWinner) ?? false : false,
      pointsEarned: (series.pick?.winnerCorrect ? series.points : 0) + (series.pick?.lengthCorrect ? 1 : 0),
      possiblePoints: series.points + 1,
    }));
  }, [rounds, data]);
  if (isLoading) return <div className="grid md:grid-cols-2 gap-4">{Array.from({ length: 11 }, (_, i) => <Skeleton key={i} className="h-56 rounded-xl" />)}</div>;
  if (error) return <Card className="border-destructive/30"><CardContent className="p-8 text-center text-muted-foreground">Unable to load this postseason bracket. Please try again.</CardContent></Card>;
  if (!data || rounds.length === 0) return <Card><CardContent className="p-10 text-center"><Trophy className="w-9 h-9 mx-auto mb-3 text-muted-foreground/50" /><p className="font-bebas text-2xl">Bracket unavailable</p><p className="text-sm text-muted-foreground mt-1">Bracket opens once the playoff field is set.</p></CardContent></Card>;
  const saving = submit.isPending;
  const editable = isActive && !data.isLocked;
  const handleSubmitBracket = () => {
    submit.mutate({
      poolId,
      data: {
        picks: rounds.map((series) => ({
          seriesId: series.seriesId as MlbBracketPickInputSeriesId,
          predictedWinner: picks[series.seriesId].predictedWinner,
          predictedLength: picks[series.seriesId].predictedLength,
        } satisfies MlbBracketPickInput)),
      },
    });
  };
  return <Tabs defaultValue="picks">
    <TabsList className="bg-transparent border-0 grid grid-cols-2 gap-1 h-auto p-1.5 w-full md:flex md:flex-wrap md:gap-1">
      <TabsTrigger value="picks" data-testid="tab-mlb-bracket-picks" className="w-full md:flex-1 md:min-w-0 rounded-full truncate border border-primary/20 bg-primary/5 text-primary/70 hover:border-primary/40 hover:bg-primary/10 hover:text-primary font-bebas text-sm md:text-lg tracking-wider px-4 md:px-5 py-2.5 gap-2 data-[state=active]:border-primary/60 data-[state=active]:bg-primary/20 data-[state=active]:text-primary"><Trophy className="w-4 h-4 mr-1.5" />Postseason Bracket</TabsTrigger>
      <TabsTrigger value="results" data-testid="tab-mlb-bracket-results" className="w-full md:flex-1 md:min-w-0 rounded-full truncate border border-sky-500/20 bg-sky-500/5 text-sky-400/70 hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-400 font-bebas text-sm md:text-lg tracking-wider px-4 md:px-5 py-2.5 gap-2 data-[state=active]:border-sky-500/60 data-[state=active]:bg-sky-500/20 data-[state=active]:text-sky-400"><ChartNoAxesColumn className="w-4 h-4 mr-1.5" />My Results</TabsTrigger>
      <TabsTrigger value="grid" data-testid="tab-mlb-bracket-grid" className="w-full md:flex-1 md:min-w-0 rounded-full truncate border border-purple-500/20 bg-purple-500/5 text-purple-400/70 hover:border-purple-500/40 hover:bg-purple-500/10 hover:text-purple-400 font-bebas text-sm md:text-lg tracking-wider px-4 md:px-5 py-2.5 gap-2 data-[state=active]:border-purple-500/60 data-[state=active]:bg-purple-500/20 data-[state=active]:text-purple-400"><LayoutGrid className="w-4 h-4 mr-1.5" />Grid</TabsTrigger>
      <TabsTrigger value="leaderboard" data-testid="tab-mlb-bracket-leaderboard" className="w-full md:flex-1 md:min-w-0 rounded-full truncate border border-accent/20 bg-accent/5 text-accent/70 hover:border-accent/40 hover:bg-accent/10 hover:text-accent font-bebas text-sm md:text-lg tracking-wider px-4 md:px-5 py-2.5 gap-2 data-[state=active]:border-accent/60 data-[state=active]:bg-accent/20 data-[state=active]:text-accent"><Activity className="w-4 h-4 mr-1.5" />Leaderboard</TabsTrigger>
      {isCommissioner && <TabsTrigger value="commissioner" data-testid="tab-mlb-bracket-commissioner" className="w-full md:flex-1 md:min-w-0 rounded-full truncate border border-amber-500/20 bg-amber-500/5 text-amber-400/70 hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-400 font-bebas text-sm md:text-lg tracking-wider px-4 md:px-5 py-2.5 gap-2 data-[state=active]:border-amber-500/60 data-[state=active]:bg-amber-500/20 data-[state=active]:text-amber-400 md:ml-auto"><ShieldAlert className="w-4 h-4 mr-1.5" />Commissioner</TabsTrigger>}
    </TabsList>
    <TabsContent value="picks" className="mt-6 space-y-6 pb-8">
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
        <p className="font-bebas text-xl tracking-wide">Complete your full bracket</p>
        <p className="text-sm text-muted-foreground">{pickedCount} of 11 series selected.</p>
        <div className="mt-2 space-y-0.5 text-sm text-muted-foreground">
          <p>Pick the winner: 1 pt (Wild Card) → 2 pts (Division Series) → 3 pts (League Championship) → 4 pts (World Series) <span className="text-muted-foreground/70">(max 22 winner points)</span></p>
          <p>Pick the series length too: +1 bonus point per series <span className="text-muted-foreground/70">(max 11 bonus points)</span></p>
          <p className="font-semibold text-foreground">Max possible score: 33 points</p>
        </div>
      </div>
      {data.isLocked ? <p data-testid="status-mlb-bracket-locked" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">This bracket is locked. Picks can no longer be changed.</p> : !isActive && <p data-testid="status-mlb-bracket-closed" className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">This bracket is closed. Picks and results are shown below.</p>}
      {ROUND_ORDER.map(round => { const cards = rounds.filter(s => s.round === round); return cards.length ? <section key={round}><h2 className="font-bebas text-2xl tracking-wider mb-3">{ROUND_LABELS[round]}</h2><div className="grid lg:grid-cols-2 gap-4">{cards.map(s => <SeriesCard key={s.seriesId} series={s} pick={picks[s.seriesId]} eligibleTeams={eligibleTeamsBySlot[s.seriesId] ?? []} eliminatedTeams={eliminatedTeams} teamLogos={data.teamLogos} editable={editable} onPick={pick => setPicks(prev => ({ ...prev, [s.seriesId]: pick }))} />)}</div></section> : null; })}
      {editable && (
        <div className="rounded-xl border border-primary/40 bg-primary/10 p-4 sm:p-5 space-y-3">
          <div>
            <p className="font-bebas text-xl sm:text-2xl tracking-wide text-center sm:text-left">
              {pickedCount === rounds.length ? "Ready to submit your bracket" : "Submit when every series is complete"}
            </p>
            <p className="text-sm text-muted-foreground text-center sm:text-left mt-1">
              {pickedCount} of {rounds.length} series selected
              {pickedCount === rounds.length ? " — saves all winners and lengths." : "."}
            </p>
          </div>
          <Button
            size="lg"
            className="w-full min-h-12 font-bebas text-lg tracking-wider"
            data-testid="button-submit-mlb-bracket"
            disabled={pickedCount !== rounds.length || saving}
            onClick={handleSubmitBracket}
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin mr-2" /> : <Save className="w-5 h-5 mr-2" />}
            Submit bracket
          </Button>
        </div>
      )}
    </TabsContent>
    <TabsContent value="results" className="mt-6"><MlbBracketResultsBreakdown rows={myResultRows} /></TabsContent>
    <TabsContent value="grid" className="mt-6"><MlbBracketPickGrid poolId={poolId} poolName={poolName} onSelectMember={gridMember => setMember({ userId: gridMember.userId, username: gridMember.username, displayName: gridMember.displayName ?? undefined })} /></TabsContent>
    <TabsContent value="leaderboard" className="mt-6 space-y-2">{leaderboardLoading ? <Skeleton className="h-44" /> : leaderboard.length === 0 ? <Card><CardContent className="p-10 text-center text-muted-foreground">No brackets submitted yet.</CardContent></Card> : leaderboard.map((entry, index) => <button type="button" key={entry.userId} data-testid={`button-mlb-member-${entry.userId}`} onClick={() => setMember(entry)} className="w-full flex items-center gap-3 rounded-xl border border-border/50 bg-card p-4 text-left hover:border-primary/40"><span className="font-bebas text-xl text-primary w-8">#{entry.rank ?? index + 1}</span><span className="flex-1 font-semibold">{entry.displayName ?? entry.username ?? "Member"}</span><span className="text-right"><b className="text-accent">{entry.points ?? 0}</b><span className="text-xs text-muted-foreground"> pts</span></span></button>)}</TabsContent>
    {isCommissioner && <TabsContent value="commissioner" className="mt-6"><div className="space-y-6"><PoolSetupSummary poolId={poolId} />{poolDetail?.entryFee != null && poolDetail.entryFee > 0 && <CommissionerPoolBalances poolId={poolId} ledgerApi="mlb-bracket" />}<InviteCodeCard inviteCode={inviteCode} />{sandboxMode && <Card><CardContent className="p-5"><h3 className="font-bebas text-xl tracking-wide mb-1">Sandbox controls</h3><p className="text-sm text-muted-foreground mb-4">Advance the next full round or grade the entire postseason.</p><div className="flex flex-wrap gap-3"><Button data-testid="button-simulate-mlb-next" variant="outline" disabled={simulateNext.isPending || simulateFull.isPending} onClick={() => simulateNext.mutate({ poolId })}>Simulate next round</Button><Button data-testid="button-simulate-mlb-full" disabled={simulateNext.isPending || simulateFull.isPending} onClick={() => simulateFull.mutate({ poolId })}>Simulate full bracket</Button></div></CardContent></Card>}</div></TabsContent>}
    {member && <Dialog open onOpenChange={open => !open && setMember(null)}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>{member.displayName ?? member.username}'s bracket results</DialogTitle></DialogHeader>{memberPicks.isLoading ? <Skeleton className="h-40" /> : <div className="max-h-[70vh] overflow-auto pr-1"><MlbBracketResultsBreakdown rows={memberRows} /></div>}</DialogContent></Dialog>}
  </Tabs>;
}