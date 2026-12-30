/** Keep in sync with artifacts/api-server/src/lib/nfl-bracket.ts (reseeding + slot layout). */

export type NflField = { AFC: string[]; NFC: string[] };

export function parseNflFieldFromNames(names: string[]): NflField | null {
  if (names.length < 14) return null;
  return { AFC: names.slice(0, 7), NFC: names.slice(7, 14) };
}

type NflConference = "AFC" | "NFC";

const WC_BY_CONF: Record<NflConference, string[]> = {
  AFC: ["AFC_WC_27", "AFC_WC_36", "AFC_WC_45"],
  NFC: ["NFC_WC_27", "NFC_WC_36", "NFC_WC_45"],
};

export type NflBracketSlot = {
  gameSlot: string;
  round: string;
  fixedTeam1: string | null;
  fixedTeam2: string | null;
  feederSlot1: string | null;
  feederSlot2: string | null;
};

type Slot = NflBracketSlot;

function conferenceFromGameSlot(gameSlot: string): NflConference | null {
  if (gameSlot.startsWith("AFC_")) return "AFC";
  if (gameSlot.startsWith("NFC_")) return "NFC";
  return null;
}

function seedByTeam(field: NflField): Map<string, number> {
  const map = new Map<string, number>();
  for (const conf of ["AFC", "NFC"] as const) {
    field[conf].forEach((team, index) => {
      if (team) map.set(team, index + 1);
    });
  }
  return map;
}

type WcWinner = { team: string; seed: number };

function wildCardWinners(conference: NflConference, winners: Map<string, string>, seeds: Map<string, number>): WcWinner[] {
  return WC_BY_CONF[conference]
    .map((slot) => {
      const team = winners.get(slot);
      if (!team) return null;
      const seed = seeds.get(team);
      return seed != null ? { team, seed } : null;
    })
    .filter((row): row is WcWinner => row !== null);
}

export function resolveNflBracketSlotTeams(
  slot: NflBracketSlot,
  winners: Map<string, string>,
  field: NflField,
): [string | null, string | null] {
  const seeds = seedByTeam(field);
  if (slot.feederSlot1 && slot.feederSlot2 && !slot.fixedTeam1 && !slot.fixedTeam2) {
    const team1 = winners.get(slot.feederSlot1) ?? null;
    const team2 = winners.get(slot.feederSlot2) ?? null;
    if (team1 && team2) {
      const seed1 = seeds.get(team1) ?? 99;
      const seed2 = seeds.get(team2) ?? 99;
      return seed1 <= seed2 ? [team1, team2] : [team2, team1];
    }
    return [team1, team2];
  }
  const conference = conferenceFromGameSlot(slot.gameSlot);
  if (slot.gameSlot.endsWith("_DIV_1SEED") && conference && slot.fixedTeam1) {
    const remaining = wildCardWinners(conference, winners, seeds);
    if (remaining.length === 0) return [slot.fixedTeam1, null];
    const lowest = remaining.reduce((min, row) => (row.seed > min.seed ? row : min));
    return [slot.fixedTeam1, lowest.team];
  }
  if (slot.gameSlot.endsWith("_DIV_OTHER") && conference) {
    const remaining = wildCardWinners(conference, winners, seeds);
    if (remaining.length < 2) return [null, null];
    const lowest = remaining.reduce((min, row) => (row.seed > min.seed ? row : min));
    const otherTwo = remaining.filter((row) => row.team !== lowest.team);
    if (otherTwo.length < 2) return [otherTwo[0]?.team ?? null, null];
    const teamA = otherTwo[0].team;
    const teamB = otherTwo[1].team;
    const seedA = seeds.get(teamA) ?? 99;
    const seedB = seeds.get(teamB) ?? 99;
    return seedA <= seedB ? [teamA, teamB] : [teamB, teamA];
  }
  const feeder1 = slot.feederSlot1 ? winners.get(slot.feederSlot1) ?? null : null;
  const feeder2 = slot.feederSlot2 ? winners.get(slot.feederSlot2) ?? null : null;
  return [slot.fixedTeam1 ?? feeder1, slot.fixedTeam2 ?? feeder2];
}

export function bracketBlueprint(field: NflField): Slot[] {
  const confRows = (conference: NflConference, teams: string[]) => [
    { gameSlot: `${conference}_WC_27`, round: "wild_card", fixedTeam1: teams[1], fixedTeam2: teams[6] },
    { gameSlot: `${conference}_WC_36`, round: "wild_card", fixedTeam1: teams[2], fixedTeam2: teams[5] },
    { gameSlot: `${conference}_WC_45`, round: "wild_card", fixedTeam1: teams[3], fixedTeam2: teams[4] },
    { gameSlot: `${conference}_DIV_1SEED`, round: "divisional", fixedTeam1: teams[0], feederSlot1: null, feederSlot2: null },
    { gameSlot: `${conference}_DIV_OTHER`, round: "divisional", fixedTeam1: null, feederSlot2: null, feederSlot1: null },
    { gameSlot: `${conference}_CC`, round: "conference_championship", feederSlot1: `${conference}_DIV_1SEED`, feederSlot2: `${conference}_DIV_OTHER` },
  ];
  return [
    ...confRows("AFC", field.AFC),
    ...confRows("NFC", field.NFC),
    { gameSlot: "SUPER_BOWL", round: "super_bowl", feederSlot1: "AFC_CC", feederSlot2: "NFC_CC" },
  ];
}

export function nflBracketEligiblePickTeams(slot: Slot, predictedWinners: Map<string, string>, field: NflField): string[] {
  if (slot.round === "wild_card") {
    return [slot.fixedTeam1, slot.fixedTeam2].filter((team): team is string => Boolean(team));
  }
  const [team1, team2] = resolveNflBracketSlotTeams(slot, predictedWinners, field);
  return [team1, team2].filter((team): team is string => Boolean(team));
}