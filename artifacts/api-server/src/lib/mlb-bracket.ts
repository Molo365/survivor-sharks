import { ESPN_TEAMS, getTeamLogoUrl } from "./teams-data";
import { logger } from "./logger";
import { parseGame, type EspnGame } from "./espn";
import { espnHttpFetch } from "./espn-http";

/** ESPN publishes MLB postseason as games; this module aggregates them into series. */
export const MLB_BRACKET_SLOTS = [
  ["wild_card", "AL_WC_1"], ["wild_card", "AL_WC_2"], ["wild_card", "NL_WC_1"], ["wild_card", "NL_WC_2"],
  ["division_series", "AL_DS_1"], ["division_series", "AL_DS_2"], ["division_series", "NL_DS_1"], ["division_series", "NL_DS_2"],
  ["league_championship", "ALCS"], ["league_championship", "NLCS"], ["world_series", "WORLD_SERIES"],
] as const;
export const MLB_ROUND_POINTS: Record<string, number> = { wild_card: 1, division_series: 2, league_championship: 3, world_series: 4 };
export const MLB_LENGTH_BONUS_POINTS = 1;
export const MLB_MAX_SCORE = MLB_BRACKET_SLOTS.reduce((sum, [round]) => sum + MLB_ROUND_POINTS[round] + MLB_LENGTH_BONUS_POINTS, 0);
export const MLB_ROUND_LENGTHS: Record<string, number[]> = { wild_card: [2, 3], division_series: [3, 4, 5], league_championship: [4, 5, 6, 7], world_series: [4, 5, 6, 7] };
export const SANDBOX_MLB_FIELD = ["Baltimore Orioles", "Boston Red Sox", "Cleveland Guardians", "Detroit Tigers", "Houston Astros", "New York Yankees", "Atlanta Braves", "Chicago Cubs", "Los Angeles Dodgers", "Milwaukee Brewers", "New York Mets", "Philadelphia Phillies"];
export type MlbField = { AL: string[]; NL: string[] };

type StandingsStat = {
  name?: string;
  value?: number | string;
  displayValue?: string;
};

type StandingsEntry = {
  team?: {
    displayName?: string;
    league?: { name?: string };
    groups?: { parent?: { name?: string } };
  };
  stats?: StandingsStat[];
};

type StandingsNode = {
  name?: string;
  abbreviation?: string;
  standings?: { entries?: StandingsEntry[] };
  children?: StandingsNode[];
};

export function getMlbBracketPickPoints(round: string, winnerCorrect: boolean | null, lengthCorrect: boolean | null): number {
  return (winnerCorrect ? MLB_ROUND_POINTS[round] ?? 0 : 0) + (lengthCorrect ? MLB_LENGTH_BONUS_POINTS : 0);
}

export function getMlbTeamLogoUrl(teamName: string | null | undefined): string | null {
  if (!teamName) return null;
  const team = ESPN_TEAMS.mlb.find(candidate => candidate.name === teamName);
  return team ? getTeamLogoUrl("mlb", team) : null;
}

export function getMlbTeamAbbreviation(teamName: string | null | undefined): string | null {
  if (!teamName) return null;
  return ESPN_TEAMS.mlb.find(candidate => candidate.name === teamName)?.abbreviation ?? null;
}

export function bracketBlueprint(field: MlbField) {
  const rows = (league: "AL" | "NL", teams: string[]) => [
    { seriesSlot: `${league}_WC_1`, round: "wild_card", fixedTeam1: teams[2], fixedTeam2: teams[5] },
    { seriesSlot: `${league}_WC_2`, round: "wild_card", fixedTeam1: teams[3], fixedTeam2: teams[4] },
    { seriesSlot: `${league}_DS_1`, round: "division_series", fixedTeam1: teams[0], feederSlot2: `${league}_WC_2` },
    { seriesSlot: `${league}_DS_2`, round: "division_series", fixedTeam1: teams[1], feederSlot2: `${league}_WC_1` },
    { seriesSlot: `${league}CS`, round: "league_championship", feederSlot1: `${league}_DS_1`, feederSlot2: `${league}_DS_2` },
  ];
  return [...rows("AL", field.AL), ...rows("NL", field.NL), { seriesSlot: "WORLD_SERIES", round: "world_series", feederSlot1: "ALCS", feederSlot2: "NLCS" }];
}

type MlbBracketSlotSource = {
  fixedTeam1: string | null;
  fixedTeam2: string | null;
  feederSlot1: string | null;
  feederSlot2: string | null;
};

/**
 * Resolves a canonical slot from completed feeder winners.
 * Older pools persisted Division Series feeders in feederSlot1 even though
 * fixedTeam1 already occupied that side, so retain compatibility with them.
 */
export function resolveMlbBracketSlotTeams(slot: MlbBracketSlotSource, winners: Map<string, string>): [string | null, string | null] {
  const feederTeam1 = slot.feederSlot1 ? winners.get(slot.feederSlot1) ?? null : null;
  const feederTeam2 = slot.feederSlot2 ? winners.get(slot.feederSlot2) ?? null : null;
  const legacyFixedTeamOpponent = slot.fixedTeam1 && !slot.fixedTeam2 && feederTeam1 && !slot.feederSlot2
    ? feederTeam1
    : null;
  return [
    slot.fixedTeam1 ?? feederTeam1,
    slot.fixedTeam2 ?? feederTeam2 ?? legacyFixedTeamOpponent,
  ];
}

export type MlbSeries = {
  seriesId: string;
  round: string;
  seriesSlot: string;
  team1: string;
  team2: string;
  team1Wins: number;
  team2Wins: number;
  liveGame: EspnGame | null;
  team1LogoUrl: string | null;
  team2LogoUrl: string | null;
  games: number;
  startsAt: Date;
  winner: string | null;
  completed: boolean;
  completedAt: Date | null;
};
export type MlbPostseasonFetchResult = {
  series: MlbSeries[];
  failedMonths: string[];
};
type ParsedEvent = Parameters<typeof parseGame>[0];
type ParsedCompetition = NonNullable<ParsedEvent["competitions"]>[number];
type Event = ParsedEvent & {
  competitions?: Array<ParsedCompetition & {
    date?: string;
    altGameNote?: string;
    competitors?: Array<NonNullable<ParsedCompetition["competitors"]>[number] & { winner?: boolean }>;
  }>;
};

function roundFor(note: string): string | null {
  const n = note.toUpperCase();
  if (n.includes("ALWC") || n.includes("NLWC") || n.includes("WILD CARD")) return "wild_card";
  if (n.includes("ALDS") || n.includes("NLDS") || n.includes("DIVISION SERIES")) return "division_series";
  if (n.includes("ALCS") || n.includes("NLCS") || n.includes("LEAGUE CHAMPIONSHIP")) return "league_championship";
  if (n.includes("WORLD SERIES")) return "world_series";
  return null;
}
function leagueFor(note: string): "AL" | "NL" | null {
  const n = note.toUpperCase();
  if (n.includes("ALWC") || n.includes("ALDS") || n.includes("ALCS") || n.includes("AMERICAN")) return "AL";
  if (n.includes("NLWC") || n.includes("NLDS") || n.includes("NLCS") || n.includes("NATIONAL")) return "NL";
  return null;
}

export async function fetchMlbPostseasonSeries(season = new Date().getFullYear()): Promise<MlbPostseasonFetchResult> {
  const events: Event[] = [];
  const failedMonths: string[] = [];
  for (const month of ["09", "10", "11"]) {
    const dates = `${season}${month}`;
    try {
      const response = await espnHttpFetch(`https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard?dates=${dates}&limit=1000&seasontype=3`, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) {
        failedMonths.push(dates);
        logger.warn({ season, dates, status: response.status }, "MLB postseason scoreboard month fetch failed");
        continue;
      }
      const data = await response.json() as { events?: Event[] };
      if (!Array.isArray(data.events)) {
        failedMonths.push(dates);
        logger.warn({ season, dates }, "MLB postseason scoreboard month response has no events array");
        continue;
      }
      events.push(...data.events);
    } catch (err) {
      failedMonths.push(dates);
      logger.warn({ season, dates, err }, "MLB postseason scoreboard month fetch failed");
    }
  }
    const groups = new Map<string, {
      round: string;
      league: "AL" | "NL" | null;
      teams: [string, string];
      logos: Map<string, string>;
      wins: Map<string, number>;
      liveGame: EspnGame | null;
      completedGames: number;
      startsAt: Date;
      completedAt: Date | null;
    }>();
    for (const event of events) {
      const competition = event.competitions?.[0];
      const note = competition?.notes?.[0]?.headline ?? competition?.altGameNote ?? "";
      const round = roundFor(note);
      const competitors = competition?.competitors ?? [];
      const homeTeam = competitors.find(c => c.homeAway === "home")?.team;
      const awayTeam = competitors.find(c => c.homeAway === "away")?.team;
      const home = homeTeam?.displayName;
      const away = awayTeam?.displayName;
      if (!round || !home || !away) continue;
      const key = `${round}:${[home, away].sort().join("|")}`;
      const startsAt = new Date(competition?.date ?? event.date ?? Date.now());
      const group = groups.get(key) ?? {
        round,
        league: leagueFor(note),
        teams: [away, home],
        logos: new Map(),
        wins: new Map(),
        liveGame: null,
        completedGames: 0,
        startsAt,
        completedAt: null,
      };
      if (awayTeam.logo) group.logos.set(away, awayTeam.logo);
      if (homeTeam.logo) group.logos.set(home, homeTeam.logo);
      if (startsAt < group.startsAt) group.startsAt = startsAt;
      if (competition?.status?.type?.state === "in") group.liveGame = parseGame(event);
      if (competition?.status?.type?.completed) {
        group.completedGames++;
        const winner = competitors.find(c => (c as typeof c & { winner?: boolean }).winner)?.team?.displayName;
        if (winner) group.wins.set(winner, (group.wins.get(winner) ?? 0) + 1);
        group.completedAt = new Date(competition.date ?? event.date ?? Date.now());
      }
      groups.set(key, group);
    }
    const ordered = [...groups.values()].sort((a, b) => a.round.localeCompare(b.round) || (a.league ?? "ZZ").localeCompare(b.league ?? "ZZ") || a.teams.join("|").localeCompare(b.teams.join("|")));
    const counts = new Map<string, number>();
    const series = ordered.map(group => {
      const need = group.round === "wild_card" ? 2 : group.round === "division_series" ? 3 : 4;
      const winner = [...group.wins].find(([, wins]) => wins >= need)?.[0] ?? null;
      const league = group.league;
      const groupKey = `${group.round}:${league ?? ""}`;
      const index = (counts.get(groupKey) ?? 0) + 1;
      counts.set(groupKey, index);
      const seriesSlot = group.round === "world_series" ? "WORLD_SERIES" : group.round === "league_championship" ? `${league ?? "AL"}CS` : `${league ?? "AL"}_${group.round === "wild_card" ? "WC" : "DS"}_${index}`;
      return {
        seriesId: seriesSlot,
        round: group.round,
        seriesSlot,
        team1: group.teams[0],
        team2: group.teams[1],
        team1Wins: group.wins.get(group.teams[0]) ?? 0,
        team2Wins: group.wins.get(group.teams[1]) ?? 0,
        liveGame: group.liveGame,
        team1LogoUrl: group.logos.get(group.teams[0]) ?? getMlbTeamLogoUrl(group.teams[0]),
        team2LogoUrl: group.logos.get(group.teams[1]) ?? getMlbTeamLogoUrl(group.teams[1]),
        games: group.completedGames,
        startsAt: group.startsAt,
        winner,
        completed: winner !== null,
        completedAt: winner ? group.completedAt : null,
      };
    });
    return { series, failedMonths };
}

function leagueFromLabel(label: string | null | undefined): "AL" | "NL" | null {
  if (!label) return null;
  if (/american|^al$/i.test(label)) return "AL";
  if (/national|^nl$/i.test(label)) return "NL";
  return null;
}

/**
 * Extracts the final twelve-team field from ESPN's grouped standings response.
 * ESPN places league identity on the parent standings group and publishes its
 * clincher code as a stat displayValue. "e" means eliminated; every other
 * non-empty clincher marker denotes a secured postseason position or seed.
 */
export function parseMlbPostseasonField(data: StandingsNode): MlbField | null {
  const entries: Array<{ entry: StandingsEntry; league: "AL" | "NL" }> = [];
  const collect = (node: StandingsNode, inheritedLeague: "AL" | "NL" | null = null) => {
    const nodeLeague =
      leagueFromLabel(node.name) ??
      leagueFromLabel(node.abbreviation) ??
      inheritedLeague;
    if (nodeLeague) {
      for (const entry of node.standings?.entries ?? []) {
        entries.push({ entry, league: nodeLeague });
      }
    }
    for (const child of node.children ?? []) collect(child, nodeLeague);
  };
  collect(data);

  const seeded: MlbField = { AL: [], NL: [] };
  for (const { entry, league: parentLeague } of entries) {
    const stats = new Map((entry.stats ?? []).map(stat => [stat.name, stat]));
    const seed = Number(stats.get("playoffSeed")?.value);
    const clincher = stats.get("clincher")?.displayValue?.trim().toLowerCase();
    const teamName = entry.team?.displayName;
    if (!teamName || !Number.isInteger(seed) || seed < 1 || seed > 6 || !clincher || clincher === "e") continue;

    const teamLeague =
      leagueFromLabel(entry.team?.league?.name) ??
      leagueFromLabel(entry.team?.groups?.parent?.name) ??
      parentLeague;
    seeded[teamLeague][seed - 1] = teamName;
  }

  return seeded.AL.filter(Boolean).length === 6 && seeded.NL.filter(Boolean).length === 6
    ? seeded
    : null;
}

export async function getMlbPostseasonField(season = new Date().getFullYear()): Promise<MlbField | null> {
  try {
    const response = await espnHttpFetch(`https://site.api.espn.com/apis/v2/sports/baseball/mlb/standings?season=${season}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    return parseMlbPostseasonField(await response.json() as StandingsNode);
  } catch { return null; }
}