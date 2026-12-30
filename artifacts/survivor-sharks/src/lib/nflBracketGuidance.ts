/** Human copy + progress helpers for NFL playoff bracket picks UI (Phase 1 guidance). */

import {
  bracketBlueprint,
  parseNflFieldFromNames,
  resolveNflBracketSlotTeams,
  type NflBracketSlot,
} from "@/lib/nflBracketEligibility";

export const NFL_BRACKET_ROUND_ORDER = [
  "wild_card",
  "divisional",
  "conference_championship",
  "super_bowl",
] as const;

export const NFL_BRACKET_ROUND_LABELS: Record<string, string> = {
  wild_card: "Wild Card",
  divisional: "Divisional",
  conference_championship: "Conference Championships",
  super_bowl: "Super Bowl",
};

const WC_PAIR_LABEL: Record<string, string> = {
  WC_27: "#2 vs #7",
  WC_36: "#3 vs #6",
  WC_45: "#4 vs #5",
};

const WC_SLOTS_BY_CONF = {
  AFC: ["AFC_WC_27", "AFC_WC_36", "AFC_WC_45"],
  NFC: ["NFC_WC_27", "NFC_WC_36", "NFC_WC_45"],
} as const;

function conferenceFromSlot(gameSlot: string): "AFC" | "NFC" | null {
  if (gameSlot.startsWith("AFC_")) return "AFC";
  if (gameSlot.startsWith("NFC_")) return "NFC";
  return null;
}

function wildCardPairLabel(gameSlot: string): string | null {
  for (const [key, label] of Object.entries(WC_PAIR_LABEL)) {
    if (gameSlot.includes(key)) return label;
  }
  return null;
}

/** City or nickname for shorter copy (e.g. "Buffalo Bills" → "Bills"). */
export function nflBracketTeamShort(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? (parts.at(-1) ?? name) : name;
}

function wildCardTitle(gameSlot: string): string {
  const conf = conferenceFromSlot(gameSlot);
  const pair = wildCardPairLabel(gameSlot);
  if (conf && pair) return `${conf} · Wild Card · ${pair}`;
  return gameSlot.replaceAll("_", " ");
}

function divisional1SeedTitle(slot: NflBracketSlot): string {
  const conf = conferenceFromSlot(slot.gameSlot);
  const oneSeed = slot.fixedTeam1 ? nflBracketTeamShort(slot.fixedTeam1) : "#1 seed";
  if (conf) return `${conf} · #1 ${oneSeed} vs lowest Wild Card winner`;
  return "Divisional · #1 seed";
}

function divisionalOtherTitle(gameSlot: string): string {
  const conf = conferenceFromSlot(gameSlot);
  if (conf) return `${conf} · other Wild Card winners`;
  return "Divisional";
}

function conferenceTitle(gameSlot: string): string {
  const conf = conferenceFromSlot(gameSlot);
  if (conf) return `${conf} Championship`;
  return "Conference Championship";
}

export function nflBracketGameTitle(gameSlot: string, slot: NflBracketSlot | undefined): string {
  if (gameSlot.includes("_WC_")) return wildCardTitle(gameSlot);
  if (gameSlot.endsWith("_DIV_1SEED")) return divisional1SeedTitle(slot ?? { gameSlot, round: "divisional", fixedTeam1: null, fixedTeam2: null, feederSlot1: null, feederSlot2: null });
  if (gameSlot.endsWith("_DIV_OTHER")) return divisionalOtherTitle(gameSlot);
  if (gameSlot.endsWith("_CC")) return conferenceTitle(gameSlot);
  if (gameSlot === "SUPER_BOWL") return "Super Bowl";
  return gameSlot.replaceAll("_", " ");
}

function unpickedWildCardLabels(conf: "AFC" | "NFC", fieldNames: string[], picks: Record<string, string>): string[] {
  const field = parseNflFieldFromNames(fieldNames);
  if (!field) return [];
  const slots = bracketBlueprint(field);
  return WC_SLOTS_BY_CONF[conf]
    .filter((id) => !picks[id]?.trim())
    .map((id) => {
      const slot = slots.find((s) => s.gameSlot === id);
      const pair = wildCardPairLabel(id);
      return pair ? `Wild Card ${pair}` : id;
    });
}

function feederPickLabel(
  feederSlot: string,
  fieldNames: string[],
  picks: Record<string, string>,
): string {
  const field = parseNflFieldFromNames(fieldNames);
  if (!field) return feederSlot.replaceAll("_", " ");
  const slots = bracketBlueprint(field);
  const slot = slots.find((s) => s.gameSlot === feederSlot);
  if (!slot) return feederSlot.replaceAll("_", " ");
  const title = nflBracketGameTitle(feederSlot, slot);
  const winner = picks[feederSlot]?.trim();
  if (winner) return `${title} → ${nflBracketTeamShort(winner)}`;
  return title;
}

export type NflBracketGameGuidance = {
  title: string;
  /** Subtitle when matchup is known (both teams). */
  matchupLine: string | null;
  /** Shown when user still needs other picks before this slot is meaningful. */
  waitingMessage: string | null;
};

export function nflBracketGameGuidance(
  gameSlot: string,
  fieldNames: string[],
  picks: Record<string, string>,
): NflBracketGameGuidance {
  const field = parseNflFieldFromNames(fieldNames);
  if (!field) {
    return {
      title: nflBracketGameTitle(gameSlot, undefined),
      matchupLine: null,
      waitingMessage: null,
    };
  }

  const slots = bracketBlueprint(field);
  const slot = slots.find((s) => s.gameSlot === gameSlot);
  const winners = new Map(Object.entries(picks).filter(([, t]) => t?.trim()));
  const title = nflBracketGameTitle(gameSlot, slot);

  if (!slot) {
    return { title, matchupLine: null, waitingMessage: null };
  }

  if (slot.round === "wild_card") {
    const t1 = slot.fixedTeam1;
    const t2 = slot.fixedTeam2;
    const matchupLine =
      t1 && t2 ? `${t1} vs ${t2}` : null;
    return { title, matchupLine, waitingMessage: null };
  }

  const [team1, team2] = resolveNflBracketSlotTeams(slot, winners, field);
  const matchupLine = team1 && team2 ? `${team1} vs ${team2}` : team1 ? `${team1} vs TBD` : null;

  const conf = conferenceFromSlot(gameSlot);
  const missingWc =
    conf != null ? unpickedWildCardLabels(conf, fieldNames, picks) : [];

  if (slot.gameSlot.endsWith("_DIV_1SEED") || slot.gameSlot.endsWith("_DIV_OTHER")) {
    if (missingWc.length > 0) {
      return {
        title,
        matchupLine,
        waitingMessage: `Pick every ${conf} Wild Card winner first (${3 - missingWc.length}/3 done). Still open: ${missingWc.join(", ")}.`,
      };
    }
    if (!team1 || !team2) {
      return {
        title,
        matchupLine,
        waitingMessage:
          slot.gameSlot.endsWith("_DIV_1SEED")
            ? "Choose all three Wild Card winners in this conference — the #1 seed plays the lowest-seeded winner among them."
            : "Choose all three Wild Card winners — the other two winners meet in this Divisional game (NFL reseeding).",
      };
    }
    return { title, matchupLine, waitingMessage: null };
  }

  if (slot.feederSlot1 && slot.feederSlot2) {
    const f1 = picks[slot.feederSlot1]?.trim();
    const f2 = picks[slot.feederSlot2]?.trim();
  const missingFeeders: string[] = [];
    if (!f1) missingFeeders.push(feederPickLabel(slot.feederSlot1, fieldNames, picks));
    if (!f2) missingFeeders.push(feederPickLabel(slot.feederSlot2, fieldNames, picks));
    if (missingFeeders.length > 0) {
      return {
        title,
        matchupLine,
        waitingMessage: `Pick winners first: ${missingFeeders.join("; ")}.`,
      };
    }
  }

  return { title, matchupLine, waitingMessage: team1 && team2 ? null : null };
}

export function nflBracketRoundProgress(
  gameIdsByRound: Record<string, string[]>,
  picks: Record<string, string>,
): Record<string, { picked: number; total: number }> {
  const out: Record<string, { picked: number; total: number }> = {};
  for (const round of NFL_BRACKET_ROUND_ORDER) {
    const ids = gameIdsByRound[round] ?? [];
    const picked = ids.filter((id) => Boolean(picks[id]?.trim())).length;
    out[round] = { picked, total: ids.length };
  }
  return out;
}

export function nflBracketNextUnpickedGameId(
  orderedGameIds: string[],
  picks: Record<string, string>,
): string | null {
  for (const id of orderedGameIds) {
    if (!picks[id]?.trim()) return id;
  }
  return null;
}

export function nflBracketGuideStorageKey(poolId: number, userId: number | undefined): string {
  return `ss-nfl-bracket-guide-dismissed-${poolId}-${userId ?? "guest"}`;
}