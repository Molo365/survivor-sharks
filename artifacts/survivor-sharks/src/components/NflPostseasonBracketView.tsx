import { useEffect, useMemo, useState } from "react";
import {
  getGetNflBracketLeaderboardQueryKey,
  getGetNflBracketGridQueryKey,
  getGetNflBracketQueryKey,
  getGetNflBracketMemberPicksQueryKey,
  useGetNflBracket,
  useGetNflBracketLeaderboard,
  useGetNflBracketMemberPicks,
  useSimulateNflBracketFull,
  useSimulateNflBracketNextRound,
  useSubmitNflBracketPicks,
} from "@workspace/api-client-react";
import type { NflBracketPickInput, NflBracketPickInputGameId, NflBracketStateRoundsItem } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Check, LayoutGrid, Loader2, Lock, Save, ShieldAlert, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { InviteCodeCard } from "@/components/InviteCodeCard";
import { NflBracketPickGrid } from "@/components/NflBracketPickGrid";
import { getNflBracketPickVisualState } from "@/lib/nflBracketPickState";
import {
  bracketBlueprint,
  nflBracketEligiblePickTeams,
  parseNflFieldFromNames,
} from "@/lib/nflBracketEligibility";
import { PoolSetupSummary } from "@/components/PoolSetupSummary";
import { useAuth } from "@/contexts/AuthContext";

const ROUND_LABELS: Record<string, string> = {
  wild_card: "Wild Card",
  divisional: "Divisional",
  conference_championship: "Conference Championships",
  super_bowl: "Super Bowl",
};
const ROUND_ORDER = ["wild_card", "divisional", "conference_championship", "super_bowl"];

type Leader = { userId: number; username?: string; displayName?: string; rank?: number; points?: number };

function GameCard({
  game,
  pick,
  eligibleTeams,
  eliminatedTeams,
  teamLogos,
  editable,
  onPick,
}: {
  game: NflBracketStateRoundsItem;
  pick?: string;
  eligibleTeams: string[];
  eliminatedTeams: Set<string>;
  teamLogos: Record<string, string | null>;
  editable: boolean;
  onPick: (winner: string) => void;
}) {
  const unresolved = !game.team1 || !game.team2;
  const matchupTeams = unresolved ? [] : [game.team1!, game.team2!];
  const choiceTeams = unresolved
    ? [...new Set([...eligibleTeams, ...(pick ? [pick] : [])])]
    : matchupTeams;

  return (
    <Card className={cn("shark-card border overflow-hidden", unresolved && "border-muted/30 bg-muted/10")}>
      <CardContent className="p-4 space-y-3">
        <div className="flex justify-between gap-2 text-xs">
          <span className="font-bold uppercase tracking-widest text-muted-foreground">{game.gameSlot.replaceAll("_", " ")}</span>
          <span className="text-primary font-semibold">{game.points} pt{game.points === 1 ? "" : "s"}</span>
        </div>
        {unresolved && (
          <div className="flex items-center gap-2 rounded-md border border-dashed border-border/40 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>Matchup forms from your Wild Card picks (NFL reseeding).</span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-1.5">
          {choiceTeams.map((team) => {
            const selected = pick === team;
            const visualState = selected
              ? getNflBracketPickVisualState({
                  winnerCorrect: game.pick?.winnerCorrect ?? null,
                  gameCompleted: game.completed,
                  predictedTeamEliminated: eliminatedTeams.has(team),
                })
              : null;
            return (
              <button
                key={team}
                type="button"
                disabled={!editable}
                data-testid={`button-nfl-winner-${game.gameId}-${team}`}
                onClick={() => onPick(team)}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left font-bebas tracking-wide transition-colors",
                  selected && visualState === "alive" && "border-primary bg-primary/15 ring-1 ring-primary/40",
                  !selected && "border-border/50 bg-card hover:border-primary/50",
                  visualState === "eliminated" && "border-border/30 bg-muted/20 text-muted-foreground/45 grayscale",
                  visualState === "correct" && "border-emerald-500/35 bg-emerald-500/10 text-emerald-400",
                  visualState === "incorrect" && "border-red-500/30 bg-red-500/10 text-red-400",
                  !editable && "cursor-default",
                )}
              >
                {teamLogos[team] && <img src={teamLogos[team]!} alt="" className="h-8 w-8 object-contain" />}
                <span className="flex-1">{team}</span>
                {game.completed && game.winner === team && <Check className="w-4 h-4 text-green-400" />}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export function NflPostseasonBracketView({
  poolId,
  isCommissioner,
  inviteCode,
  sandboxMode,
  isActive,
  poolName,
}: {
  poolId: number;
  isCommissioner: boolean;
  inviteCode?: string | null;
  sandboxMode: boolean;
  isActive: boolean;
  poolName?: string;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const nflBracketQueryKey = useMemo(
    () => [...getGetNflBracketQueryKey(poolId), user?.id ?? "guest"] as const,
    [poolId, user?.id],
  );
  const { data, isLoading, error } = useGetNflBracket(poolId, {
    query: { queryKey: nflBracketQueryKey, staleTime: 0, enabled: !!user?.id },
  });
  const { data: rawLeaderboard, isLoading: leaderboardLoading } = useGetNflBracketLeaderboard(poolId, {
    query: { queryKey: getGetNflBracketLeaderboardQueryKey(poolId) },
  });
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [member, setMember] = useState<Leader | null>(null);
  const memberPicks = useGetNflBracketMemberPicks(poolId, member?.userId ?? 0, {
    query: { enabled: !!member, queryKey: getGetNflBracketMemberPicksQueryKey(poolId, member?.userId ?? 0) },
  });

  useEffect(() => {
    if (!data) return;
    setPicks(Object.fromEntries(
      data.rounds.flatMap((game) =>
        game.pick?.predictedWinner ? [[game.gameId, game.pick.predictedWinner]] : [],
      ),
    ));
  }, [data, user?.id]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: nflBracketQueryKey }),
      queryClient.invalidateQueries({ queryKey: getGetNflBracketLeaderboardQueryKey(poolId) }),
      queryClient.invalidateQueries({ queryKey: getGetNflBracketGridQueryKey(poolId) }),
    ]);

  const submit = useSubmitNflBracketPicks({
    mutation: {
      onSuccess: () => {
        void refresh();
        toast({ title: "Bracket submitted", description: "All 13 playoff games have been saved." });
      },
      onError: (err: unknown) => {
        const message = err instanceof Error ? err.message : "Please review your picks and try again.";
        toast({ title: "Could not save bracket", description: message, variant: "destructive" });
      },
    },
  });
  const simulateNext = useSimulateNflBracketNextRound({
    mutation: { onSuccess: () => { void refresh(); toast({ title: "Round advanced" }); } },
  });
  const simulateFull = useSimulateNflBracketFull({
    mutation: { onSuccess: () => { void refresh(); toast({ title: "Bracket completed and graded" }); } },
  });

  const rounds = useMemo(() => data?.rounds ?? [], [data]);
  const eliminatedTeams = useMemo(() => new Set(data?.eliminatedTeams ?? []), [data?.eliminatedTeams]);
  const eligibleTeamsBySlot = useMemo(() => {
    const field = parseNflFieldFromNames(data?.field ?? []);
    if (!field) {
      return Object.fromEntries(rounds.map((game) => [game.gameId, game.eligibleTeams ?? []]));
    }
    const slots = bracketBlueprint(field);
    const predicted = new Map(Object.entries(picks));
    return Object.fromEntries(
      rounds.map((game) => {
        const slot = slots.find((row) => row.gameSlot === game.gameId);
        if (!slot) return [game.gameId, game.eligibleTeams ?? []];
        return [game.gameId, nflBracketEligiblePickTeams(slot, predicted, field)];
      }),
    );
  }, [data?.field, picks, rounds]);
  const pickedCount = rounds.filter((g) => picks[g.gameId]).length;
  const leaderboard = (Array.isArray(rawLeaderboard) ? rawLeaderboard : []) as Leader[];

  if (isLoading) {
    return (
      <div className="grid md:grid-cols-2 gap-4">
        {Array.from({ length: 13 }, (_, i) => (
          <Skeleton key={i} className="h-40 rounded-xl" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <Card className="border-destructive/30">
        <CardContent className="p-8 text-center text-muted-foreground">Unable to load this postseason bracket.</CardContent>
      </Card>
    );
  }
  if (!data || rounds.length === 0) {
    return (
      <Card>
        <CardContent className="p-10 text-center">
          <Trophy className="w-9 h-9 mx-auto mb-3 text-muted-foreground/50" />
          <p className="font-bebas text-2xl">Bracket unavailable</p>
          <p className="text-sm text-muted-foreground mt-1">Bracket opens once the playoff field is set.</p>
        </CardContent>
      </Card>
    );
  }

  const editable = isActive && !data.isLocked;
  const saving = submit.isPending;

  return (
    <Tabs defaultValue="picks">
      <TabsList className="bg-transparent border-0 grid grid-cols-2 gap-1 h-auto p-1.5 w-full md:flex md:flex-wrap md:gap-1">
        <TabsTrigger value="picks" className="font-bebas tracking-wider"><Trophy className="w-4 h-4 mr-1.5" />Bracket</TabsTrigger>
        <TabsTrigger value="grid" className="font-bebas tracking-wider"><LayoutGrid className="w-4 h-4 mr-1.5" />Grid</TabsTrigger>
        <TabsTrigger value="leaderboard" className="font-bebas tracking-wider"><Activity className="w-4 h-4 mr-1.5" />Leaderboard</TabsTrigger>
        {isCommissioner && (
          <TabsTrigger value="commissioner" className="font-bebas tracking-wider"><ShieldAlert className="w-4 h-4 mr-1.5" />Commissioner</TabsTrigger>
        )}
      </TabsList>

      <TabsContent value="picks" className="mt-6 space-y-6">
        <div className="flex flex-col sm:flex-row justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div>
            <p className="font-bebas text-xl tracking-wide">Complete your full bracket</p>
            <p className="text-sm text-muted-foreground">{pickedCount} of 13 games selected.</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Points by round: 1 (Wild Card) → 2 (Divisional) → 3 (Conference) → 4 (Super Bowl). Max 24 points.
            </p>
          </div>
          <Button
            data-testid="button-submit-nfl-bracket"
            disabled={!editable || pickedCount !== rounds.length || saving}
            onClick={() => {
              const payload = rounds
                .map((game) => {
                  const predictedWinner = picks[game.gameId]?.trim();
                  if (!predictedWinner) return null;
                  return {
                    gameId: game.gameId as NflBracketPickInputGameId,
                    predictedWinner,
                  } satisfies NflBracketPickInput;
                })
                .filter((pick): pick is NflBracketPickInput => pick !== null);
              submit.mutate({ poolId, data: { picks: payload } });
            }}
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
            Submit bracket
          </Button>
        </div>
        {data.isLocked && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            This bracket is locked. Picks can no longer be changed.
          </p>
        )}
        {ROUND_ORDER.map((round) => {
          const roundGames = rounds.filter((g) => g.round === round);
          return roundGames.length ? (
            <section key={round}>
              <h2 className="font-bebas text-2xl tracking-wider mb-3">{ROUND_LABELS[round]}</h2>
              <div className="grid lg:grid-cols-2 gap-4">
                {roundGames.map((game) => (
                  <GameCard
                    key={game.gameId}
                    game={game}
                    pick={picks[game.gameId]}
                    eligibleTeams={eligibleTeamsBySlot[game.gameId] ?? []}
                    eliminatedTeams={eliminatedTeams}
                    teamLogos={data.teamLogos}
                    editable={editable}
                    onPick={(winner) => setPicks((prev) => ({ ...prev, [game.gameId]: winner }))}
                  />
                ))}
              </div>
            </section>
          ) : null;
        })}
      </TabsContent>

      <TabsContent value="grid" className="mt-6">
        <NflBracketPickGrid poolId={poolId} onSelectMember={(m) => setMember(m)} />
      </TabsContent>

      <TabsContent value="leaderboard" className="mt-6 space-y-2">
        {leaderboardLoading ? (
          <Skeleton className="h-44" />
        ) : (
          leaderboard.map((entry, index) => (
            <button
              type="button"
              key={entry.userId}
              onClick={() => setMember(entry)}
              className="w-full flex items-center gap-3 rounded-xl border border-border/50 bg-card p-4 text-left hover:border-primary/40"
            >
              <span className="font-bebas text-xl text-primary w-8">#{entry.rank ?? index + 1}</span>
              <span className="flex-1 font-semibold">{entry.displayName ?? entry.username}</span>
              <span className="text-accent font-bebas text-xl">{entry.points ?? 0}</span>
            </button>
          ))
        )}
      </TabsContent>

      {isCommissioner && (
        <TabsContent value="commissioner" className="mt-6 space-y-6">
          <PoolSetupSummary poolId={poolId} />
          <InviteCodeCard inviteCode={inviteCode} />
          {sandboxMode && (
            <Card>
              <CardContent className="p-5 space-y-3">
                <h3 className="font-bebas text-xl tracking-wide">Sandbox controls</h3>
                <div className="flex flex-wrap gap-3">
                  <Button variant="outline" disabled={simulateNext.isPending} onClick={() => simulateNext.mutate({ poolId })}>
                    Simulate next round
                  </Button>
                  <Button disabled={simulateFull.isPending} onClick={() => simulateFull.mutate({ poolId })}>
                    Simulate full bracket
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      )}

      {member && (
        <Dialog open onOpenChange={(open) => !open && setMember(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>{member.displayName ?? member.username}&apos;s bracket</DialogTitle>
            </DialogHeader>
            {memberPicks.isLoading ? (
              <Skeleton className="h-40" />
            ) : (
              <ul className="max-h-[60vh] overflow-auto space-y-2 text-sm">
                {(memberPicks.data ?? []).map((row) => (
                  <li key={row.gameId} className="flex justify-between gap-2 border-b border-border/30 pb-1">
                    <span className="text-muted-foreground">{row.roundLabel}</span>
                    <span className="font-medium">{row.predictedWinner ?? "—"}</span>
                  </li>
                ))}
              </ul>
            )}
          </DialogContent>
        </Dialog>
      )}
    </Tabs>
  );
}