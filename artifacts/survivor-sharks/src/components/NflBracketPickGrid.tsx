import {
  getGetNflBracketGridQueryKey,
  useGetNflBracketGrid,
  useGetPoolPickStatus,
  getGetPoolPickStatusQueryKey,
} from "@workspace/api-client-react";
import type { NflBracketGridMembersItem } from "@workspace/api-client-react";
import { Check, Clock3, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { getNflBracketPickVisualState } from "@/lib/nflBracketPickState";
import { PickStatusIndicator } from "@/components/PickStatusIndicator";

const SLOT_LABELS: Record<string, string> = {
  AFC_WC_27: "AFC 2v7",
  AFC_WC_36: "AFC 3v6",
  AFC_WC_45: "AFC 4v5",
  NFC_WC_27: "NFC 2v7",
  NFC_WC_36: "NFC 3v6",
  NFC_WC_45: "NFC 4v5",
  AFC_DIV_1SEED: "AFC 1vL",
  AFC_DIV_OTHER: "AFC O",
  NFC_DIV_1SEED: "NFC 1vL",
  NFC_DIV_OTHER: "NFC O",
  AFC_CC: "AFC",
  NFC_CC: "NFC",
  SUPER_BOWL: "SB",
};

export function NflBracketPickGrid({
  poolId,
  onSelectMember,
}: {
  poolId: number;
  onSelectMember: (member: NflBracketGridMembersItem) => void;
}) {
  const { data, isLoading, isError } = useGetNflBracketGrid(poolId, {
    query: { queryKey: getGetNflBracketGridQueryKey(poolId), staleTime: 0 },
  });
  const { data: pickStatuses } = useGetPoolPickStatus(poolId, {
    query: { queryKey: getGetPoolPickStatusQueryKey(poolId), staleTime: 30_000 },
  });
  const pickStatusByUserId = new Map((pickStatuses ?? []).map((s) => [s.userId, s.pickStatus]));

  if (isLoading) return <Skeleton className="h-80 w-full rounded-xl" />;
  if (isError || !data) {
    return (
      <Card>
        <CardContent className="p-10 text-center text-sm text-muted-foreground">
          The pick grid becomes available once the bracket locks.
        </CardContent>
      </Card>
    );
  }
  if (!data.members.length) {
    return (
      <Card>
        <CardContent className="p-10 text-center text-sm text-muted-foreground">No pool members are available.</CardContent>
      </Card>
    );
  }

  const teamLogos = data.teamLogos ?? {};
  const sortedMembers = [...data.members].sort(
    (a, b) => b.points - a.points || a.username.localeCompare(b.username),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="inline-flex items-center gap-1 text-emerald-400"><Check className="h-3 w-3" />Correct</span>
        <span className="inline-flex items-center gap-1 text-red-400"><X className="h-3 w-3" />Incorrect</span>
        <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" />Pending</span>
        <span className="text-muted-foreground/70">Grey = eliminated path</span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border/50 bg-card">
        <table className="w-full min-w-[960px] text-sm border-collapse">
          <thead>
            <tr className="border-b border-border/40 bg-muted/30 text-left">
              <th className="sticky left-0 z-20 min-w-[9rem] bg-muted/30 p-3 font-bebas tracking-wide">Player</th>
              {data.games.map((game) => (
                <th key={game.gameId} className="min-w-[4.5rem] p-2 text-center font-bebas tracking-wide text-xs">
                  <span className="block">{SLOT_LABELS[game.gameId] ?? game.gameId}</span>
                  {game.team1 && game.team2 && (
                    <span className="mt-1 flex items-center justify-center gap-0.5">
                      {teamLogos[game.team1] && (
                        <img src={teamLogos[game.team1]!} alt="" className="h-4 w-4 object-contain" />
                      )}
                      {teamLogos[game.team2] && (
                        <img src={teamLogos[game.team2]!} alt="" className="h-4 w-4 object-contain opacity-80" />
                      )}
                    </span>
                  )}
                </th>
              ))}
              <th className="sticky right-0 z-20 min-w-[3.25rem] border-l border-border/40 bg-muted/30 p-3 text-right font-bebas tracking-wide">
                Pts
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedMembers.map((member) => (
              <tr
                key={member.userId}
                className="border-b border-border/30 hover:bg-primary/5 cursor-pointer group"
                onClick={() => onSelectMember(member)}
              >
                <td className="sticky left-0 z-10 bg-card p-3 font-semibold group-hover:bg-primary/5">
                  <span className="inline-flex items-center gap-2">
                    <PickStatusIndicator status={pickStatusByUserId.get(member.userId)} />
                    <span className="truncate max-w-[7.5rem] sm:max-w-none">{member.displayName ?? member.username}</span>
                  </span>
                </td>
                {member.picks.map((pick, index) => {
                  if (!pick) return <td key={index} className="p-2 text-center text-muted-foreground">—</td>;
                  const game = data.games[index];
                  const visual = getNflBracketPickVisualState({
                    winnerCorrect: pick.winnerCorrect,
                    gameCompleted: pick.winnerCorrect != null || Boolean(game?.completed),
                    predictedTeamEliminated: pick.predictedTeamEliminated,
                  });
                  const logo = teamLogos[pick.predictedWinner] ?? null;
                  return (
                    <td key={index} className="p-2 text-center">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-bold",
                          visual === "correct" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
                          visual === "incorrect" && "border-red-500/40 bg-red-500/10 text-red-400",
                          visual === "processing" && "border-amber-500/40 bg-amber-500/10 text-amber-300",
                          visual === "eliminated" && "border-border/40 bg-muted/20 text-muted-foreground",
                          visual === "alive" && "border-border/40 bg-card",
                        )}
                      >
                        {logo && <img src={logo} alt="" className="h-4 w-4 object-contain shrink-0" />}
                        <span>{pick.teamAbbreviation}</span>
                        {visual === "correct" && <Check className="h-3 w-3 shrink-0" />}
                        {visual === "incorrect" && <X className="h-3 w-3 shrink-0" />}
                        {visual === "processing" && <Clock3 className="h-3 w-3 shrink-0" />}
                      </span>
                    </td>
                  );
                })}
                <td className="sticky right-0 z-10 border-l border-border/40 bg-card p-3 text-right font-bebas text-lg text-accent group-hover:bg-primary/5">
                  {member.points}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}