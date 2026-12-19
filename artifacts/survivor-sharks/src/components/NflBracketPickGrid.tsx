import { getGetNflBracketGridQueryKey, useGetNflBracketGrid } from "@workspace/api-client-react";
import type { NflBracketGridMembersItem } from "@workspace/api-client-react";
import { Check, Clock3, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { getNflBracketPickVisualState } from "@/lib/nflBracketPickState";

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

  const sortedMembers = [...data.members].sort(
    (a, b) => b.points - a.points || a.username.localeCompare(b.username),
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-border/50">
      <table className="w-full min-w-[960px] text-sm">
        <thead>
          <tr className="border-b border-border/40 bg-muted/30 text-left">
            <th className="p-3 font-bebas tracking-wide">Player</th>
            {data.games.map((game) => (
              <th key={game.gameId} className="p-2 text-center font-bebas tracking-wide text-xs">
                {SLOT_LABELS[game.gameId] ?? game.gameId}
              </th>
            ))}
            <th className="p-3 text-right font-bebas tracking-wide">Pts</th>
          </tr>
        </thead>
        <tbody>
          {sortedMembers.map((member) => (
            <tr
              key={member.userId}
              className="border-b border-border/30 hover:bg-primary/5 cursor-pointer"
              onClick={() => onSelectMember(member)}
            >
              <td className="p-3 font-semibold">{member.displayName ?? member.username}</td>
              {member.picks.map((pick, index) => {
                if (!pick) return <td key={index} className="p-2 text-center text-muted-foreground">—</td>;
                const visual = getNflBracketPickVisualState({
                  winnerCorrect: pick.winnerCorrect,
                  gameCompleted: pick.winnerCorrect != null,
                  predictedTeamEliminated: pick.predictedTeamEliminated,
                });
                return (
                  <td key={index} className="p-2 text-center">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-bold",
                        visual === "correct" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
                        visual === "incorrect" && "border-red-500/40 bg-red-500/10 text-red-400",
                        visual === "processing" && "border-amber-500/40 bg-amber-500/10 text-amber-300",
                        visual === "eliminated" && "border-border/40 bg-muted/20 text-muted-foreground",
                        visual === "alive" && "border-border/40 bg-card",
                      )}
                    >
                      {pick.teamAbbreviation}
                      {visual === "correct" && <Check className="h-3 w-3" />}
                      {visual === "incorrect" && <X className="h-3 w-3" />}
                      {visual === "processing" && <Clock3 className="h-3 w-3" />}
                    </span>
                  </td>
                );
              })}
              <td className="p-3 text-right font-bebas text-lg text-accent">{member.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}