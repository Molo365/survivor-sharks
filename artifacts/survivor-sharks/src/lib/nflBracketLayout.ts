import type { NflBracketStateRoundsItem } from "@workspace/api-client-react";
import { parseNflFieldFromNames } from "@/lib/nflBracketEligibility";

const WC_GAME_ORDER = ["WC_27", "WC_36", "WC_45"] as const;

function wcSortKey(gameId: string): number {
  const idx = WC_GAME_ORDER.findIndex((key) => gameId.includes(key));
  return idx === -1 ? 99 : idx;
}

export function nflBracketGamesForConference(
  games: NflBracketStateRoundsItem[],
  conference: "AFC" | "NFC",
): NflBracketStateRoundsItem[] {
  return games.filter((g) => g.gameId.startsWith(`${conference}_`));
}

export function sortNflBracketWildCardGames(games: NflBracketStateRoundsItem[]): NflBracketStateRoundsItem[] {
  return [...games].sort((a, b) => wcSortKey(a.gameId) - wcSortKey(b.gameId));
}

export function sortNflBracketDivisionalGames(games: NflBracketStateRoundsItem[]): NflBracketStateRoundsItem[] {
  return [...games].sort((a, b) => {
    const aOne = a.gameId.endsWith("_DIV_1SEED") ? 0 : 1;
    const bOne = b.gameId.endsWith("_DIV_1SEED") ? 0 : 1;
    return aOne - bOne;
  });
}

export function nflBracketOneSeedTeam(
  fieldNames: string[],
  conference: "AFC" | "NFC",
): string | null {
  const field = parseNflFieldFromNames(fieldNames);
  if (!field) return null;
  return field[conference][0] ?? null;
}

const WC_SLOTS: Record<"AFC" | "NFC", string[]> = {
  AFC: ["AFC_WC_27", "AFC_WC_36", "AFC_WC_45"],
  NFC: ["NFC_WC_27", "NFC_WC_36", "NFC_WC_45"],
};

export function nflBracketWildCardPickedInConference(
  conference: "AFC" | "NFC",
  picks: Record<string, string>,
): number {
  return WC_SLOTS[conference].filter((id) => Boolean(picks[id]?.trim())).length;
}