import { ESPN_TEAMS, getTeamLogoUrl } from "./teams-data";
import { fetchNflGamesByWeek, type EspnGame } from "./espn";
import { fetchNflDivisionStandings } from "./espn";

export type NflConference = "AFC" | "NFC";
export type NflField = { AFC: string[]; NFC: string[] };

export const NFL_BRACKET_SLOTS = [
  ["wild_card", "AFC_WC_27"], ["wild_card", "AFC_WC_36"], ["wild_card", "AFC_WC_45"],
  ["wild_card", "NFC_WC_27"], ["wild_card", "NFC_WC_36"], ["wild_card", "NFC_WC_45"],
  ["divisional", "AFC_DIV_1SEED"], ["divisional", "AFC_DIV_OTHER"],
  ["divisional", "NFC_DIV_1SEED"], ["divisional", "NFC_DIV_OTHER"],
  ["conference_championship", "AFC_CC"], ["conference_championship", "NFC_CC"],
  ["super_bowl", "SUPER_BOWL"],
] as const;

export const NFL_ROUND_POINTS: Record<string, number> = {
  wild_card: 1,
  divisional: 2,
  conference_championship: 3,
  super_bowl: 4,
};

export const NFL_MAX_SCORE = NFL_BRACKET_SLOTS.reduce(
  (sum, [round]) => sum + (NFL_ROUND_POINTS[round] ?? 0),
  0,
);

const WC_BY_CONF: Record<NflConference, string[]> = {
  AFC: ["AFC_WC_27", "AFC_WC_36", "AFC_WC_45"],
  NFC: ["NFC_WC_27", "NFC_WC_36", "NFC_WC_45"],
};

export const SANDBOX_NFL_FIELD: NflField = {
  AFC: [
    "Kansas City Chiefs",
    "Buffalo Bills",
    "Baltimore Ravens",
    "Houston Texans",
    "Los Angeles Chargers",
    "Pittsburgh Steelers",
    "Denver Broncos",
  ],
  NFC: [
    "Detroit Lions",
    "Philadelphia Eagles",
    "Tampa Bay Buccaneers",
    "Los Angeles Rams",
    "Minnesota Vikings",
    "Washington Commanders",
    "Green Bay Packers",
  ],
};

export type NflBracketSlotSource = {
  gameSlot: string;
  fixedTeam1: string | null;
  fixedTeam2: string | null;
  feederSlot1: string | null;
  feederSlot2: string | null;
};

export type NflBracketGame = {
  espnGameId: string;
  round: string;
  team1: string;
  team2: string;
  team1LogoUrl: string | null;
  team2LogoUrl: string | null;
  startsAt: Date;
  winner: string | null;
  completed: boolean;
  completedAt: Date | null;
  liveGame: EspnGame | null;
};

export function getNflBracketPickPoints(round: string, winnerCorrect: boolean | null): number {
  return winnerCorrect ? NFL_ROUND_POINTS[round] ?? 0 : 0;
}

export function getNflTeamLogoUrl(teamName: string | null | undefined): string | null {
  if (!teamName) return null;
  const team = ESPN_TEAMS.nfl.find((candidate) => candidate.name === teamName);
  return team ? getTeamLogoUrl("nfl", team) : null;
}

export function getNflTeamAbbreviation(teamName: string | null | undefined): string | null {
  if (!teamName) return null;
  return ESPN_TEAMS.nfl.find((candidate) => candidate.name === teamName)?.abbreviation ?? null;
}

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

function wildCardWinners(
  conference: NflConference,
  winners: Map<string, string>,
  seeds: Map<string, number>,
): WcWinner[] {
  return WC_BY_CONF[conference]
    .map((slot) => {
      const team = winners.get(slot);
      if (!team) return null;
      const seed = seeds.get(team);
      return seed != null ? { team, seed } : null;
    })
    .filter((row): row is WcWinner => row !== null);
}

/** Resolves matchup teams for a canonical slot using feeder winners and NFL reseeding rules. */
/** Teams a member may pick for a slot given their bracket (Wild Card fixed matchups; later rounds from reseeding). */
export function nflBracketEligiblePickTeams(
  slot: NflBracketSlotSource & { round: string },
  predictedWinners: Map<string, string>,
  field: NflField,
): string[] {
  if (slot.round === "wild_card") {
    return [slot.fixedTeam1, slot.fixedTeam2].filter((team): team is string => Boolean(team));
  }
  const [team1, team2] = resolveNflBracketSlotTeams(slot, predictedWinners, field);
  return [team1, team2].filter((team): team is string => Boolean(team));
}

export function resolveNflBracketSlotTeams(
  slot: NflBracketSlotSource,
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

export function bracketBlueprint(field: NflField) {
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

const ROUND_BY_PLAYOFF_WEEK: Record<number, string> = {
  1: "wild_card",
  2: "divisional",
  3: "conference_championship",
  4: "super_bowl",
};

function parseWinner(game: EspnGame): string | null {
  if (!game.isCompleted) return null;
  const home = game.homeTeam.displayName;
  const away = game.awayTeam.displayName;
  if (game.homeScore != null && game.awayScore != null && game.homeScore > game.awayScore) return home;
  if (game.homeScore != null && game.awayScore != null && game.awayScore > game.homeScore) return away;
  return null;
}

export async function fetchNflPostseasonGames(season: number): Promise<NflBracketGame[]> {
  const out: NflBracketGame[] = [];
  for (const week of [1, 2, 3, 4]) {
    const games = await fetchNflGamesByWeek(week, season, 3);
    const round = ROUND_BY_PLAYOFF_WEEK[week];
    for (const game of games) {
      const away = game.awayTeam.displayName;
      const home = game.homeTeam.displayName;
      const winner = parseWinner(game);
      out.push({
        espnGameId: game.id,
        round,
        team1: away,
        team2: home,
        team1LogoUrl: game.awayTeam.logo ?? getNflTeamLogoUrl(away),
        team2LogoUrl: game.homeTeam.logo ?? getNflTeamLogoUrl(home),
        startsAt: new Date(game.date),
        winner,
        completed: game.isCompleted,
        completedAt: game.isCompleted ? new Date(game.date) : null,
        liveGame: game.isCompleted ? null : game,
      });
    }
  }
  return out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Seven playoff teams per conference from live ESPN division standings (seeds 1–7). */
export async function getNflPostseasonField(): Promise<NflField | null> {
  const groups = await fetchNflDivisionStandings();
  const field: NflField = { AFC: [], NFC: [] };
  for (const group of groups) {
    const conference: NflConference | null = group.divisionName.startsWith("AFC")
      ? "AFC"
      : group.divisionName.startsWith("NFC")
        ? "NFC"
        : null;
    if (!conference) continue;
    for (const team of group.teams) {
      if (team.playoffSeed < 1 || team.playoffSeed > 7) continue;
      if (team.clincher === "e") continue;
      field[conference][team.playoffSeed - 1] = team.displayName;
    }
  }
  const afcReady = field.AFC.filter(Boolean).length === 7;
  const nfcReady = field.NFC.filter(Boolean).length === 7;
  return afcReady && nfcReady ? field : null;
}

export function fieldTeamNames(field: NflField): string[] {
  return [...field.AFC, ...field.NFC].filter(Boolean);
}

export function fieldFromSlots(
  slots: Array<{ gameSlot: string; fixedTeam1: string | null; fixedTeam2: string | null }>,
): NflField {
  const field: NflField = { AFC: [], NFC: [] };
  for (const slot of slots) {
    const conference = conferenceFromGameSlot(slot.gameSlot);
    if (!conference) continue;
    const bucket = field[conference];
    if (slot.gameSlot.endsWith("_WC_27") && slot.fixedTeam1 && slot.fixedTeam2) {
      bucket[1] = slot.fixedTeam1;
      bucket[6] = slot.fixedTeam2;
    }
    if (slot.gameSlot.endsWith("_WC_36") && slot.fixedTeam1 && slot.fixedTeam2) {
      bucket[2] = slot.fixedTeam1;
      bucket[5] = slot.fixedTeam2;
    }
    if (slot.gameSlot.endsWith("_WC_45") && slot.fixedTeam1 && slot.fixedTeam2) {
      bucket[3] = slot.fixedTeam1;
      bucket[4] = slot.fixedTeam2;
    }
    if (slot.gameSlot.endsWith("_DIV_1SEED") && slot.fixedTeam1) {
      bucket[0] = slot.fixedTeam1;
    }
  }
  return field;
}

export function matchLiveGameToSlot(
  slots: NflBracketSlotSource[],
  winners: Map<string, string>,
  field: NflField,
  live: { round: string; team1: string; team2: string },
): string | null {
  const teams = new Set([live.team1, live.team2]);
  for (const slot of slots) {
    if (!slot.gameSlot.startsWith("AFC_") && !slot.gameSlot.startsWith("NFC_") && slot.gameSlot !== "SUPER_BOWL") continue;
    const slotRound = NFL_BRACKET_SLOTS.find(([, id]) => id === slot.gameSlot)?.[0];
    if (slotRound !== live.round) continue;
    const [a, b] = resolveNflBracketSlotTeams(slot, winners, field);
    if (a && b && teams.has(a) && teams.has(b)) return slot.gameSlot;
  }
  if (live.round === "super_bowl") return "SUPER_BOWL";
  return null;
}