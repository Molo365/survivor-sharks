import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getGetNflBracketLeaderboardQueryKey,
  getGetNflBracketGridQueryKey,
  getGetNflBracketQueryKey,
  getGetNflBracketMemberPicksQueryKey,
  useGetNflBracket,
  useGetNflBracketLeaderboard,
  useGetNflBracketMemberPicks,
  useGetPool,
  getGetPoolQueryKey,
  useGetPoolPickStatus,
  getGetPoolPickStatusQueryKey,
  useSimulateNflBracketFull,
  useSimulateNflBracketNextRound,
  useSubmitNflBracketPicks,
} from "@workspace/api-client-react";
import type { NflBracketPickInput, NflBracketPickInputGameId, NflBracketStateRoundsItem } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Loader2, Save, Trophy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { InviteCodeCard } from "@/components/InviteCodeCard";
import { CommissionerPoolBalances } from "@/components/CommissionerPoolBalances";
import { NflBracketPickGrid } from "@/components/NflBracketPickGrid";
import { getNflBracketPickVisualState } from "@/lib/nflBracketPickState";
import {
  bracketBlueprint,
  nflBracketEligiblePickTeams,
  parseNflFieldFromNames,
} from "@/lib/nflBracketEligibility";
import {
  nflBracketGameGuidance,
  nflBracketGuideStorageKey,
  nflBracketNextUnpickedGameId,
  nflBracketRoundProgress,
  NFL_BRACKET_ROUND_LABELS,
  NFL_BRACKET_ROUND_ORDER,
} from "@/lib/nflBracketGuidance";
import {
  nflBracketGamesForConference,
  nflBracketOneSeedTeam,
  sortNflBracketDivisionalGames,
  sortNflBracketWildCardGames,
  nflBracketWildCardPickedInConference,
} from "@/lib/nflBracketLayout";
import { PoolSetupSummary } from "@/components/PoolSetupSummary";
import { PickStatusIndicator } from "@/components/PickStatusIndicator";
import { useAuth } from "@/contexts/AuthContext";
import { POOL_TABS_LIST_CLASS, POOL_TAB_TRIGGER_BASE } from "@/lib/poolTabStyles";

const ROUND_LABELS = NFL_BRACKET_ROUND_LABELS;
const ROUND_ORDER = NFL_BRACKET_ROUND_ORDER;

const ROUND_CHIP_SHORT: Record<string, string> = {
  wild_card: "WC",
  divisional: "Div",
  conference_championship: "CC",
  super_bowl: "SB",
};

type Leader = { userId: number; username?: string; displayName?: string; rank?: number; points?: number };

function GameCard({
  game,
  pick,
  eligibleTeams,
  eliminatedTeams,
  teamLogos,
  editable,
  onPick,
  displayTitle,
  matchupLine,
  waitingMessage,
  isNextPick,
}: {
  game: NflBracketStateRoundsItem;
  pick?: string;
  eligibleTeams: string[];
  eliminatedTeams: Set<string>;
  teamLogos: Record<string, string | null>;
  editable: boolean;
  onPick: (winner: string) => void;
  displayTitle: string;
  matchupLine: string | null;
  waitingMessage: string | null;
  isNextPick: boolean;
}) {
  const unresolved = !game.team1 || !game.team2;
  const matchupTeams = unresolved ? [] : [game.team1!, game.team2!];
  const choiceTeams = unresolved
    ? [...new Set([...eligibleTeams, ...(pick ? [pick] : [])])]
    : matchupTeams;

  return (
    <Card
      className={cn(
        "shark-card border overflow-hidden scroll-mt-24",
        unresolved && !waitingMessage && "border-muted/30 bg-muted/10",
        isNextPick && editable && "ring-2 ring-primary/45 border-primary/40",
      )}
      id={`nfl-bracket-game-${game.gameId}`}
    >
      <CardContent className="p-3 sm:p-4 space-y-2 sm:space-y-3">
        <div className="flex justify-between gap-2 items-start">
          <div className="min-w-0 flex-1">
            <p className="font-bebas text-base sm:text-lg tracking-wide leading-tight text-foreground">{displayTitle}</p>
            {(matchupLine ?? (game.team1 && game.team2)) && (
              <p
                className={cn(
                  "text-[11px] text-muted-foreground mt-0.5 leading-snug",
                  game.round === "wild_card" && "hidden sm:block",
                )}
              >
                {matchupLine ?? `${game.team1} vs ${game.team2}`}
              </p>
            )}
          </div>
          <span className="text-primary font-semibold text-xs shrink-0">
            {game.points} pt{game.points === 1 ? "" : "s"}
          </span>
        </div>
        {isNextPick && editable && (
          <p className="hidden sm:block text-[10px] font-bold uppercase tracking-widest text-primary">Next pick</p>
        )}
        {waitingMessage && (
          <div className="rounded-md border border-dashed border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100/90 leading-snug">
            {waitingMessage}
          </div>
        )}
        <div
          className={cn(
            "gap-1.5 sm:gap-2",
            choiceTeams.length === 2 ? "grid grid-cols-2" : "grid grid-cols-1",
          )}
        >
          {choiceTeams.map((team) => {
            const selected = pick === team;
            const visualState = selected
              ? getNflBracketPickVisualState({
                  winnerCorrect: game.pick?.winnerCorrect ?? null,
                  gameCompleted: game.completed,
                  predictedTeamEliminated: eliminatedTeams.has(team),
                })
              : null;
            const twoTeamPick = choiceTeams.length === 2;
            return (
              <button
                key={team}
                type="button"
                disabled={!editable}
                data-testid={`button-nfl-winner-${game.gameId}-${team}`}
                onClick={() => onPick(team)}
                className={cn(
                  "flex items-center rounded-lg border font-bebas tracking-wide transition-colors min-w-0",
                  twoTeamPick
                    ? "flex-row gap-2 px-2 py-2 sm:flex-col sm:gap-1.5 sm:px-3 sm:py-2.5 sm:text-center sm:justify-center sm:min-h-[4.25rem]"
                    : "gap-2.5 px-3 py-2 text-left",
                  selected && visualState === "alive" && "border-primary bg-primary/15 ring-1 ring-primary/40",
                  !selected && "border-border/50 bg-card hover:border-primary/50",
                  visualState === "eliminated" && "border-border/30 bg-muted/20 text-muted-foreground/45 grayscale",
                  visualState === "correct" && "border-emerald-500/35 bg-emerald-500/10 text-emerald-400",
                  visualState === "incorrect" && "border-red-500/30 bg-red-500/10 text-red-400",
                  !editable && "cursor-default",
                )}
              >
                {teamLogos[team] && (
                  <img
                    src={teamLogos[team]!}
                    alt=""
                    className={cn(
                      "shrink-0 object-contain",
                      twoTeamPick ? "h-7 w-7 sm:h-8 sm:w-8" : "h-8 w-8",
                    )}
                  />
                )}
                <span
                  className={cn(
                    "min-w-0 leading-tight",
                    twoTeamPick ? "flex-1 text-[11px] sm:flex-none sm:text-base line-clamp-3 sm:line-clamp-none" : "flex-1",
                  )}
                >
                  {team}
                </span>
                {game.completed && game.winner === team && (
                  <Check className={cn("shrink-0 text-green-400", twoTeamPick ? "w-3.5 h-3.5 sm:w-4 sm:h-4" : "w-4 h-4")} />
                )}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function ConferenceColumn({
  label,
  children,
}: {
  label: "AFC" | "NFC";
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2 sm:space-y-3">
      <h3 className="font-bebas text-lg sm:text-xl tracking-widest text-primary border-b border-primary/20 pb-1">{label}</h3>
      <div className="space-y-2 sm:space-y-3">{children}</div>
    </div>
  );
}

function OneSeedByeStrip({
  conference,
  teamName,
  teamLogo,
  wildCardPicked,
  wildCardTotal,
}: {
  conference: "AFC" | "NFC";
  teamName: string | null;
  teamLogo: string | null;
  wildCardPicked: number;
  wildCardTotal: number;
}) {
  if (!teamName) return null;
  const wildCardReady = wildCardPicked >= wildCardTotal;
  return (
    <div className="rounded-lg border border-dashed border-border/50 bg-muted/10 px-3 py-2.5 flex items-center gap-3">
      {teamLogo && (
        <img src={teamLogo} alt="" className="h-9 w-9 shrink-0 object-contain" />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">{conference} #1 seed</p>
        <p className="font-bebas text-base leading-tight truncate">{teamName}</p>
        <p className="text-[10px] text-muted-foreground leading-snug mt-0.5">
          {wildCardReady
            ? "Divisional: plays your lowest remaining Wild Card winner."
            : `Waiting — pick all ${conference} Wild Card games (${wildCardPicked}/${wildCardTotal}).`}
        </p>
      </div>
    </div>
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
  const { data: poolDetail } = useGetPool(poolId, {
    query: { queryKey: getGetPoolQueryKey(poolId), staleTime: 60_000 },
  });
  const { data: pickStatuses } = useGetPoolPickStatus(poolId, {
    query: { queryKey: getGetPoolPickStatusQueryKey(poolId), staleTime: 30_000 },
  });
  const pickStatusByUserId = useMemo(
    () => new Map((pickStatuses ?? []).map((s) => [s.userId, s.pickStatus])),
    [pickStatuses],
  );
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [member, setMember] = useState<Leader | null>(null);
  const [guideDismissed, setGuideDismissed] = useState(false);
  const guideInitRef = useRef(false);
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
  const pickedCount = rounds.filter((g) => picks[g.gameId]?.trim()).length;
  const fieldNames = data?.field ?? [];

  const orderedGameIds = useMemo(
    () =>
      ROUND_ORDER.flatMap((round) =>
        rounds.filter((g) => g.round === round).map((g) => g.gameId),
      ),
    [rounds],
  );

  const gameIdsByRound = useMemo(
    () =>
      Object.fromEntries(
        ROUND_ORDER.map((round) => [
          round,
          rounds.filter((g) => g.round === round).map((g) => g.gameId),
        ]),
      ),
    [rounds],
  );

  const roundProgress = useMemo(
    () => nflBracketRoundProgress(gameIdsByRound, picks),
    [gameIdsByRound, picks],
  );

  const nextUnpickedGameId = useMemo(
    () => nflBracketNextUnpickedGameId(orderedGameIds, picks),
    [orderedGameIds, picks],
  );

  const guidanceByGameId = useMemo(
    () =>
      Object.fromEntries(
        rounds.map((g) => [g.gameId, nflBracketGameGuidance(g.gameId, fieldNames, picks)]),
      ),
    [fieldNames, picks, rounds],
  );

  const scrollToGame = useCallback((gameId: string) => {
    document.getElementById(`nfl-bracket-game-${gameId}`)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, []);

  const handleSubmitBracket = useCallback(() => {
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
  }, [rounds, picks, poolId, submit]);

  useEffect(() => {
    if (guideInitRef.current || !poolId) return;
    guideInitRef.current = true;
    try {
      const key = nflBracketGuideStorageKey(poolId, user?.id);
      setGuideDismissed(localStorage.getItem(key) === "1");
    } catch {
      setGuideDismissed(false);
    }
  }, [poolId, user?.id]);

  const dismissGuide = useCallback(() => {
    setGuideDismissed(true);
    try {
      localStorage.setItem(nflBracketGuideStorageKey(poolId, user?.id), "1");
    } catch {
      /* ignore */
    }
  }, [poolId, user?.id]);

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

  const renderBracketGame = (game: NflBracketStateRoundsItem) => {
    const ui = guidanceByGameId[game.gameId];
    return (
      <GameCard
        key={game.gameId}
        game={game}
        pick={picks[game.gameId]}
        eligibleTeams={eligibleTeamsBySlot[game.gameId] ?? []}
        eliminatedTeams={eliminatedTeams}
        teamLogos={data.teamLogos}
        editable={editable}
        onPick={(winner) => setPicks((prev) => ({ ...prev, [game.gameId]: winner }))}
        displayTitle={ui?.title ?? game.gameId}
        matchupLine={ui?.matchupLine ?? null}
        waitingMessage={ui?.waitingMessage ?? null}
        isNextPick={game.gameId === nextUnpickedGameId}
      />
    );
  };

  const conferences = ["AFC", "NFC"] as const;

  return (
    <Tabs defaultValue="picks" className="w-full">
      <TabsList className={POOL_TABS_LIST_CLASS}>
        <TabsTrigger
          value="picks"
          className={cn(
            POOL_TAB_TRIGGER_BASE,
            "border border-primary/20 bg-primary/5 text-primary/70 hover:border-primary/40 hover:bg-primary/10 hover:text-primary data-[state=active]:border-primary/60 data-[state=active]:bg-primary/20 data-[state=active]:text-primary",
          )}
        >
          Bracket
        </TabsTrigger>
        <TabsTrigger
          value="grid"
          className={cn(
            POOL_TAB_TRIGGER_BASE,
            "border border-purple-500/20 bg-purple-500/5 text-purple-400/70 hover:border-purple-500/40 hover:bg-purple-500/10 hover:text-purple-400 data-[state=active]:border-purple-500/60 data-[state=active]:bg-purple-500/20 data-[state=active]:text-purple-400",
          )}
        >
          Grid
        </TabsTrigger>
        <TabsTrigger
          value="leaderboard"
          className={cn(
            POOL_TAB_TRIGGER_BASE,
            "border border-accent/20 bg-accent/5 text-accent/70 hover:border-accent/40 hover:bg-accent/10 hover:text-accent data-[state=active]:border-accent/60 data-[state=active]:bg-accent/20 data-[state=active]:text-accent",
          )}
        >
          <span className="md:hidden">Leaders</span>
          <span className="hidden md:inline">Leaderboard</span>
        </TabsTrigger>
        {isCommissioner && (
          <TabsTrigger
            value="commissioner"
            className={cn(
              POOL_TAB_TRIGGER_BASE,
              "border border-amber-500/20 bg-amber-500/5 text-amber-400/70 hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-300 data-[state=active]:border-amber-500/60 data-[state=active]:bg-amber-500/20 data-[state=active]:text-amber-400 md:ml-auto",
            )}
          >
            <span className="md:hidden">Comm.</span>
            <span className="hidden md:inline">Commissioner</span>
          </TabsTrigger>
        )}
      </TabsList>

      <TabsContent value="picks" className="mt-3 md:mt-6 space-y-4 md:space-y-6 pb-8">
        {!guideDismissed && (
          <Card className="border-primary/30 bg-primary/5">
            <CardContent className="p-3 sm:p-5 relative">
              <button
                type="button"
                className="absolute right-3 top-3 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/40"
                aria-label="Dismiss guide"
                onClick={dismissGuide}
              >
                <X className="h-4 w-4" />
              </button>
              <p className="font-bebas text-lg sm:text-xl tracking-wide text-primary pr-8">How this bracket pool works</p>
              <p className="mt-1.5 text-xs sm:hidden text-muted-foreground leading-snug pr-6">
                Pick all <strong className="text-foreground font-medium">13</strong> winners once. Start Wild Card — your picks set later matchups (NFL reseeding).
              </p>
              <ul className="mt-2 hidden sm:block space-y-1.5 text-sm text-muted-foreground list-disc pl-5">
                <li>Pick the winner of all <strong className="text-foreground font-medium">13</strong> playoff games before lock — one submission.</li>
                <li>Start with <strong className="text-foreground font-medium">Wild Card</strong>; later rounds use <strong className="text-foreground font-medium">your</strong> winners (NFL reseeding).</li>
                <li>Points per game: <strong className="text-foreground font-medium">1 → 2 → 3 → 4</strong> by round (max 24 on winners).</li>
                <li>This is not weekly confidence — just who advances.</li>
              </ul>
            </CardContent>
          </Card>
        )}

        <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 sm:p-4 space-y-3">
          <div className="space-y-2 sm:space-y-3 min-w-0">
            <p className="font-bebas text-lg sm:text-xl tracking-wide">Complete your full bracket</p>
            <p className="text-xs sm:text-sm text-muted-foreground">
              {pickedCount}/{rounds.length} games picked
              <span className="hidden sm:inline">
                {pickedCount < rounds.length && editable && nextUnpickedGameId
                  ? " — use Next pick or finish Wild Card first."
                  : "."}
              </span>
            </p>
            <div className="flex flex-nowrap sm:flex-wrap gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:pb-0 -mx-0.5 px-0.5">
              {ROUND_ORDER.map((round) => {
                const prog = roundProgress[round];
                if (!prog?.total) return null;
                const done = prog.picked >= prog.total;
                return (
                  <span
                    key={round}
                    className={cn(
                      "inline-flex shrink-0 items-center rounded-full border px-2 sm:px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                      done
                        ? "border-green-500/40 bg-green-500/10 text-green-300"
                        : "border-border/50 bg-card/40 text-muted-foreground",
                    )}
                  >
                    <span className="sm:hidden">{ROUND_CHIP_SHORT[round] ?? round}</span>
                    <span className="hidden sm:inline">{ROUND_LABELS[round]}</span>
                    {" "}
                    {prog.picked}/{prog.total}
                  </span>
                );
              })}
            </div>
            <p className="hidden md:block text-sm text-muted-foreground">
              Points by round: 1 (Wild Card) → 2 (Divisional) → 3 (Conference) → 4 (Super Bowl). Max 24 points on winners.
            </p>
          </div>
          {editable && nextUnpickedGameId && pickedCount < rounds.length && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto border-primary/40"
              onClick={() => scrollToGame(nextUnpickedGameId)}
            >
              Next pick
              <ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          )}
        </div>
        {data.isLocked && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            This bracket is locked. Picks can no longer be changed.
          </p>
        )}
        {ROUND_ORDER.map((round) => {
          const roundGames = rounds.filter((g) => g.round === round);
          if (!roundGames.length) return null;

          const roundHeader = (
            <div className="flex flex-wrap items-baseline gap-2 mb-4">
              <h2 className="font-bebas text-2xl tracking-wider">{ROUND_LABELS[round]}</h2>
              {roundProgress[round] && (
                <span className="text-sm text-muted-foreground font-medium">
                  {roundProgress[round].picked}/{roundProgress[round].total} picked
                </span>
              )}
            </div>
          );

          if (round === "wild_card") {
            return (
              <section key={round}>
                {roundHeader}
                <div className="grid md:grid-cols-2 gap-6 lg:gap-10">
                  {conferences.map((conf) => (
                    <ConferenceColumn key={conf} label={conf}>
                      {sortNflBracketWildCardGames(nflBracketGamesForConference(roundGames, conf)).map(
                        renderBracketGame,
                      )}
                    </ConferenceColumn>
                  ))}
                </div>
              </section>
            );
          }

          if (round === "divisional") {
            return (
              <section key={round}>
                {roundHeader}
                <div className="grid md:grid-cols-2 gap-6 lg:gap-10">
                  {conferences.map((conf) => {
                    const oneSeed = nflBracketOneSeedTeam(fieldNames, conf);
                    return (
                      <ConferenceColumn key={conf} label={conf}>
                        <OneSeedByeStrip
                          conference={conf}
                          teamName={oneSeed}
                          teamLogo={oneSeed ? data.teamLogos[oneSeed] ?? null : null}
                          wildCardPicked={nflBracketWildCardPickedInConference(conf, picks)}
                          wildCardTotal={3}
                        />
                        {sortNflBracketDivisionalGames(nflBracketGamesForConference(roundGames, conf)).map(
                          renderBracketGame,
                        )}
                      </ConferenceColumn>
                    );
                  })}
                </div>
              </section>
            );
          }

          if (round === "conference_championship") {
            return (
              <section key={round}>
                {roundHeader}
                <div className="grid md:grid-cols-2 gap-6 lg:gap-10">
                  {conferences.map((conf) => (
                    <ConferenceColumn key={conf} label={conf}>
                      {nflBracketGamesForConference(roundGames, conf).map(renderBracketGame)}
                    </ConferenceColumn>
                  ))}
                </div>
              </section>
            );
          }

          return (
            <section key={round}>
              {roundHeader}
              <div className="max-w-md mx-auto">{roundGames.map(renderBracketGame)}</div>
            </section>
          );
        })}

        {editable && (
          <div className="rounded-xl border border-primary/40 bg-primary/10 p-4 sm:p-5 space-y-3">
            <div>
              <p className="font-bebas text-xl sm:text-2xl tracking-wide text-center sm:text-left">
                {pickedCount === rounds.length ? "Ready to submit your bracket" : "Submit when all games are picked"}
              </p>
              <p className="text-sm text-muted-foreground text-center sm:text-left mt-1">
                {pickedCount}/{rounds.length} games selected
                {pickedCount === rounds.length ? " — one tap saves all 13 winners." : "."}
              </p>
            </div>
            <Button
              size="lg"
              className="w-full min-h-12 font-bebas text-lg tracking-wider"
              data-testid="button-submit-nfl-bracket"
              disabled={pickedCount !== rounds.length || saving}
              onClick={handleSubmitBracket}
            >
              {saving ? <Loader2 className="w-5 h-5 animate-spin mr-2" /> : <Save className="w-5 h-5 mr-2" />}
              Submit bracket
            </Button>
          </div>
        )}
      </TabsContent>

      <TabsContent value="grid" className="mt-3 md:mt-6">
        <NflBracketPickGrid poolId={poolId} onSelectMember={(m) => setMember(m)} />
      </TabsContent>

      <TabsContent value="leaderboard" className="mt-3 md:mt-6 space-y-2">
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
              <span className="flex-1 font-semibold inline-flex items-center gap-2 min-w-0">
                <PickStatusIndicator status={pickStatusByUserId.get(entry.userId)} />
                <span className="truncate">{entry.displayName ?? entry.username}</span>
              </span>
              <span className="text-accent font-bebas text-xl">{entry.points ?? 0}</span>
            </button>
          ))
        )}
      </TabsContent>

      {isCommissioner && (
        <TabsContent value="commissioner" className="mt-3 md:mt-6 space-y-6">
          <PoolSetupSummary poolId={poolId} />
          {poolDetail?.entryFee != null && poolDetail.entryFee > 0 && (
            <CommissionerPoolBalances poolId={poolId} ledgerApi="nfl-bracket" />
          )}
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