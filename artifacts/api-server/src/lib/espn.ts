import { ESPN_TEAMS } from "./teams-data";
import { parseNflWeeklyTiebreakerActual } from "./nfl-weekly-tiebreaker";
import { ESPN_SITE_API_ORIGIN, espnHttpFetch } from "./espn-http";

const ESPN_SITE_SPORTS = `${ESPN_SITE_API_ORIGIN}/apis/site/v2/sports`;

const ESPN_ENDPOINTS: Record<string, string> = {
  nfl: `${ESPN_SITE_SPORTS}/football/nfl`,
  mlb: `${ESPN_SITE_SPORTS}/baseball/mlb`,
  nba: `${ESPN_SITE_SPORTS}/basketball/nba`,
  nhl: `${ESPN_SITE_SPORTS}/hockey/nhl`,
  fifa: `${ESPN_SITE_SPORTS}/soccer/fifa.world`,
  worldcup: `${ESPN_SITE_SPORTS}/soccer/fifa.world`,
  mls: `${ESPN_SITE_SPORTS}/soccer/usa.1`,
  championsleague: `${ESPN_SITE_SPORTS}/soccer/uefa.champions`,
  // intl intentionally omitted — use fetchIntlGamesForDate() which merges multiple leagues
  // Super League domestic leagues (used by fetchSuperLeagueGamesForDate)
  "eng.1": `${ESPN_SITE_SPORTS}/soccer/eng.1`,
  "esp.1": `${ESPN_SITE_SPORTS}/soccer/esp.1`,
  "ita.1": `${ESPN_SITE_SPORTS}/soccer/ita.1`,
  "ger.1": `${ESPN_SITE_SPORTS}/soccer/ger.1`,
  "fra.1": `${ESPN_SITE_SPORTS}/soccer/fra.1`,
  "tur.1": `${ESPN_SITE_SPORTS}/soccer/tur.1`,
  "por.1": `${ESPN_SITE_SPORTS}/soccer/por.1`,
  "sco.1": `${ESPN_SITE_SPORTS}/soccer/sco.1`,
  "ksa.1": `${ESPN_SITE_SPORTS}/soccer/ksa.1`,
};

// Soccer league slugs for international matches:
// fifa.friendly = International friendlies / warm-up matches (ESPN public endpoint)
// fifa.world    = FIFA World Cup (active Jun 11 – Jul 19 2026)
const INTL_SOCCER_SLUGS = [
  "fifa.friendly",
  "fifa.world",
];

export const SUPER_LEAGUE_SLUGS = [
  "eng.1", "esp.1", "ita.1", "ger.1", "fra.1",
  "tur.1", "por.1", "sco.1", "ksa.1",
];

// ESPN numeric team IDs for all 30 Super League clubs
export const SUPER_LEAGUE_TEAM_IDS = new Set([
  // England
  359, 363, 364, 382, 360, 367,
  // Spain
  83, 86, 1068, 243,
  // Italy
  103, 110, 111, 114, 104,
  // Germany
  132, 124, 131, 11420,
  // France
  160, 176, 167,
  // Turkey
  432, 436,
  // Portugal
  1929, 437, 2250,
  // Scotland
  256, 257,
  // Saudi Arabia
  817, 929,
]);

export interface EspnTeam {
  id: string;
  abbreviation: string;
  displayName: string;
  logo?: string;
}

export interface EspnLiveState {
  inning: number;
  isTopInning: boolean;
  outs: number;
  onFirst: boolean;
  onSecond: boolean;
  onThird: boolean;
  currentBatter: string | null;
  currentPitcher: string | null;
  shortDetail: string | null;
}

export interface EspnStartingPitcher {
  name: string;
  era: string | null;
  wins: number | null;
  losses: number | null;
}

export interface EspnGame {
  id: string;
  date: string;          // ISO timestamp — game start time
  status: "scheduled" | "in_progress" | "final" | "postponed" | "suspended";
  homeTeam: EspnTeam;
  awayTeam: EspnTeam;
  homeScore: number | null;
  awayScore: number | null;
  homeRecord: string | null;
  awayRecord: string | null;
  isCompleted: boolean;
  isPostponed: boolean;  // true when ESPN reports Postponed or Canceled
  hasStarted: boolean;
  liveState: EspnLiveState | null;
  homeStartingPitcher: EspnStartingPitcher | null;
  awayStartingPitcher: EspnStartingPitcher | null;
  groupLabel: string | null; // WC group (e.g. "Group A"), null for other sports
  /** ESPN season type: 1 = preseason, 2 = regular season, 3 = postseason. Defaults to 2 when ESPN omits the field. */
  seasonType: number;
  /** ESPN's season year for this event, when the feed provides it. */
  seasonYear?: number;
  /** ESPN's week number within the event's season type, when the feed provides it. */
  weekNumber?: number;
  homeLinescores: { value: number; period: number }[];
  awayLinescores: { value: number; period: number }[];
  /** Which ESPN league slug this game belongs to (e.g. "eng.1", "esp.1"). Only set for Super League games. */
  leagueSlug?: string;
  /** Normalized UEFA Champions League phase metadata. */
  phaseSlug?: ChampionsLeaguePhase;
  phaseLabel?: string;
  /** Structured phase provenance from ESPN's exact season slug. */
  championsLeaguePhaseSource?: "season_slug";
  /** Knockout leg only. The final intentionally has neither value. */
  legNumber?: number;
  legLabel?: string;
  /** ESPN's league-phase matchday, when present (not derived from week.number). */
  matchday?: number;
  /** The score at the end of regulation. Null when ESPN cannot provide it safely. */
  regulationHomeScore?: number | null;
  regulationAwayScore?: number | null;
}

export const CHAMPIONS_LEAGUE_PHASES = [
  "league-phase",
  "knockout-round-playoffs",
  "round-of-16",
  "quarterfinals",
  "semifinals",
  "final",
] as const;
export type ChampionsLeaguePhase = (typeof CHAMPIONS_LEAGUE_PHASES)[number];

const CHAMPIONS_LEAGUE_PHASE_LABELS: Record<ChampionsLeaguePhase, string> = {
  "league-phase": "League Phase",
  "knockout-round-playoffs": "Knockout Round Playoffs",
  "round-of-16": "Round of 16",
  quarterfinals: "Quarterfinals",
  semifinals: "Semifinals",
  final: "Final",
};

export function normalizeChampionsLeagueMetadata(
  headline: string | null | undefined,
): Pick<EspnGame, "phaseSlug" | "phaseLabel" | "legNumber" | "legLabel" | "matchday"> {
  const text = headline ?? "";
  const lower = text.toLowerCase().replace(/[–—]/g, "-");
  const phaseSlug: ChampionsLeaguePhase | undefined =
    /league[\s-]*phase/.test(lower) ? "league-phase"
      : /knockout[\s-]*(round[\s-]*)?playoffs?/.test(lower) ? "knockout-round-playoffs"
      : /round[\s-]*of[\s-]*16/.test(lower) ? "round-of-16"
      : /quarter[\s-]*final/.test(lower) ? "quarterfinals"
      : /semi[\s-]*final/.test(lower) ? "semifinals"
      : /\bfinal\b/.test(lower) ? "final"
      : undefined;
  if (!phaseSlug) return {};
  // The final is a one-off event. Never surface an ESPN "Leg 1" artifact there.
  if (phaseSlug === "final") {
    return { phaseSlug, phaseLabel: CHAMPIONS_LEAGUE_PHASE_LABELS[phaseSlug] };
  }
  const legMatch = lower.match(/\b(?:leg\s*)?([12])(?:st|nd)?\s*leg\b|\bleg\s*([12])\b/);
  const legNumber = legMatch ? Number(legMatch[1] ?? legMatch[2]) : undefined;
  return {
    phaseSlug,
    phaseLabel: CHAMPIONS_LEAGUE_PHASE_LABELS[phaseSlug],
    ...(legNumber ? { legNumber, legLabel: legNumber === 1 ? "1st Leg" : "2nd Leg" } : {}),
    ...(phaseSlug === "league-phase" && text.match(/matchday\s*(\d+)/i)
      ? { matchday: Number(text.match(/matchday\s*(\d+)/i)![1]) }
      : {}),
  };
}

type EspnProbable = {
  athlete?: {
    fullName?: string;
    shortName?: string;
  };
  statistics?: { name: string; displayValue: string }[];
};

type EspnSituation = {
  balls?: number;
  strikes?: number;
  outs?: number;
  onFirst?: boolean;
  onSecond?: boolean;
  onThird?: boolean;
  batter?: { athlete?: { fullName?: string; shortName?: string } };
  pitcher?: { athlete?: { fullName?: string; shortName?: string } };
};

type EspnCompetitor = {
  homeAway: string;
  score?: string;
  team: { id: string; abbreviation: string; displayName: string; logo?: string };
  probables?: EspnProbable[];
  records?: { name: string; type: string; summary: string }[];
  linescores?: { value: number; period: number }[];
};

type EspnEvent = {
  id: string;
  date: string;
  /** ESPN response shape: { year: 2026, type: 1, slug: "preseason" }
   *  type is a plain number: 1 = preseason, 2 = regular season, 3 = postseason.
   *  slug is a sibling of type, not a child. */
  season?: { year?: number; type?: number; slug?: string };
  week?: { number?: number };
  competitions?: {
    competitors?: EspnCompetitor[];
    status?: {
      period?: number;
      type?: { completed?: boolean; name?: string; state?: string; shortDetail?: string };
    };
    situation?: EspnSituation;
    notes?: { type?: string; headline?: string }[];
    leg?: { value?: number; displayValue?: string };
    series?: { title?: string; totalCompetitions?: number };
  }[];
};

/**
 * ESPN's soccer scoreboard score is the final match score and can include extra
 * time. Linescores are the only scoreboard-level regulation breakdown. Never
 * substitute the final score when an extra-time match lacks two regulation rows.
 */
export function regulationScoreFromEspn(
  home: Pick<EspnCompetitor, "score" | "linescores"> | undefined,
  away: Pick<EspnCompetitor, "score" | "linescores"> | undefined,
  statusDetail?: string,
): { homeScore: number | null; awayScore: number | null } {
  const finalHome = home?.score == null ? null : Number.parseInt(home.score, 10);
  const finalAway = away?.score == null ? null : Number.parseInt(away.score, 10);
  const isExtraTime = /\b(extra time|aet|after extra|penalt)/i.test(statusDetail ?? "");
  const regulation = (linescores: EspnCompetitor["linescores"] | undefined): number | null => {
    const periods = (linescores ?? []).filter((line) => line.period === 1 || line.period === 2);
    if (periods.length < 2 || periods.some((line) => !Number.isFinite(line.value))) return null;
    return periods.reduce((total, line) => total + line.value, 0);
  };
  const homeRegulation = regulation(home?.linescores);
  const awayRegulation = regulation(away?.linescores);
  if (homeRegulation != null && awayRegulation != null) {
    return { homeScore: homeRegulation, awayScore: awayRegulation };
  }
  // When regulation matches the final we can safely use it only for ordinary
  // 90-minute finals. Extra-time/penalty finals deliberately remain ungradeable.
  if (!isExtraTime) return { homeScore: finalHome ?? null, awayScore: finalAway ?? null };
  return { homeScore: null, awayScore: null };
}

function extractStartingPitcher(probable: EspnProbable | undefined): EspnStartingPitcher | null {
  if (!probable?.athlete?.fullName) return null;
  const stats = probable.statistics ?? [];
  const era = stats.find(s => s.name === "ERA" || s.name === "era")?.displayValue ?? null;
  const record = stats.find(s => s.name === "record" || s.name === "Record")?.displayValue ?? null;
  let wins: number | null = null;
  let losses: number | null = null;
  if (record) {
    const parts = record.split("-").map(Number);
    wins = isNaN(parts[0]) ? null : parts[0];
    losses = isNaN(parts[1]) ? null : parts[1];
  }
  const wStat = stats.find(s => s.name === "wins")?.displayValue;
  const lStat = stats.find(s => s.name === "losses")?.displayValue;
  if (wStat !== undefined) { const n = parseInt(wStat, 10); if (!isNaN(n)) wins = n; }
  if (lStat !== undefined) { const n = parseInt(lStat, 10); if (!isNaN(n)) losses = n; }
  return {
    name: probable.athlete.fullName,
    era,
    wins,
    losses,
  };
}

export function parseGame(event: EspnEvent): EspnGame {
  const comp = event.competitions?.[0];
  const home = comp?.competitors?.find(c => c.homeAway === "home");
  const away = comp?.competitors?.find(c => c.homeAway === "away");
  const state = comp?.status?.type?.state ?? "pre";
  const isCompleted = comp?.status?.type?.completed ?? false;
  const hasStarted = state === "in" || state === "post" || isCompleted;
  const statusName = comp?.status?.type?.name ?? "";
  const isPostponed = /postponed|cancel/i.test(statusName);
  const isSuspended = /suspend/i.test(statusName);

  // Live game state (only present when game is in progress)
  let liveState: EspnLiveState | null = null;
  if (state === "in" && !isCompleted) {
    const sit = comp?.situation;
    const period = comp?.status?.period ?? 1;
    const shortDetail = comp?.status?.type?.shortDetail ?? null;
    const isTopInning = shortDetail != null ? shortDetail.startsWith("Top") : true;
    liveState = {
      inning: period,
      isTopInning,
      outs: sit?.outs ?? 0,
      onFirst: sit?.onFirst ?? false,
      onSecond: sit?.onSecond ?? false,
      onThird: sit?.onThird ?? false,
      currentBatter: sit?.batter?.athlete?.shortName ?? sit?.batter?.athlete?.fullName ?? null,
      currentPitcher: sit?.pitcher?.athlete?.shortName ?? sit?.pitcher?.athlete?.fullName ?? null,
      shortDetail,
    };
  }

  // Extract WC group label from competition notes (e.g. "Group A - Matchday 1" → "Group A")
  const noteHeadline = comp?.notes?.[0]?.headline ?? null;
  const groupMatch = noteHeadline?.match(/Group\s+[A-L]/i);
  const groupLabel = groupMatch ? groupMatch[0].replace(/\s+/g, " ") : null;
  const championsLeague = normalizeChampionsLeagueMetadata(
    [event.season?.slug, noteHeadline, comp?.series?.title, comp?.leg?.displayValue]
      .filter(Boolean)
      .join(" - "),
  );
  const seasonPhase = CHAMPIONS_LEAGUE_PHASES.includes(event.season?.slug as ChampionsLeaguePhase)
    ? event.season?.slug as ChampionsLeaguePhase
    : undefined;
  const directLegNumber = event.season?.slug === "final" ? undefined : comp?.leg?.value;
  const championsLeagueWithDirectLeg = {
    ...championsLeague,
    ...(directLegNumber === 1 || directLegNumber === 2
      ? {
          legNumber: directLegNumber,
          legLabel: directLegNumber === 1 ? "1st Leg" : "2nd Leg",
        }
      : {}),
  };
  const regulation = regulationScoreFromEspn(home, away, `${statusName} ${comp?.status?.type?.shortDetail ?? ""}`);

  return {
    id: event.id,
    date: event.date,
    status: isSuspended ? "suspended" : isPostponed ? "postponed" : isCompleted ? "final" : hasStarted ? "in_progress" : "scheduled",
    homeTeam: {
      id: home?.team.id ?? "",
      abbreviation: home?.team.abbreviation ?? "",
      displayName: home?.team.displayName ?? "",
      logo: home?.team.logo,
    },
    awayTeam: {
      id: away?.team.id ?? "",
      abbreviation: away?.team.abbreviation ?? "",
      displayName: away?.team.displayName ?? "",
      logo: away?.team.logo,
    },
    homeScore: home?.score != null ? parseInt(home.score) : null,
    awayScore: away?.score != null ? parseInt(away.score) : null,
    isCompleted,
    isPostponed: isPostponed || isSuspended,
    hasStarted,
    liveState,
    homeRecord: home?.records?.find(r => r.name === "overall" || r.type === "total")?.summary ?? null,
    awayRecord: away?.records?.find(r => r.name === "overall" || r.type === "total")?.summary ?? null,
    homeStartingPitcher: extractStartingPitcher(home?.probables?.[0]),
    awayStartingPitcher: extractStartingPitcher(away?.probables?.[0]),
    groupLabel,
    seasonType: event.season?.type ?? 2,
    seasonYear: event.season?.year,
    weekNumber: event.week?.number,
    homeLinescores: home?.linescores ?? [],
    awayLinescores: away?.linescores ?? [],
    ...championsLeagueWithDirectLeg,
    ...(seasonPhase === championsLeagueWithDirectLeg.phaseSlug
      ? { championsLeaguePhaseSource: "season_slug" as const }
      : {}),
    regulationHomeScore: regulation.homeScore,
    regulationAwayScore: regulation.awayScore,
  };
}

/** ESPN preseason is weeks 1–4. After that, seasontype=1 returns an empty slate. */
export const NFL_PRESEASON_MAX_WEEK = 4;

export function resolveNflEspnSeasonType(seasonType: number, week: number): number {
  if (seasonType === 1 && week > NFL_PRESEASON_MAX_WEEK) return 2;
  return seasonType;
}

async function fetchNflScoreboardWeek(
  week: number,
  seasonType: number,
  season?: number,
): Promise<EspnGame[]> {
  const base = ESPN_ENDPOINTS.nfl;
  if (!base) return [];
  const type = resolveNflEspnSeasonType(seasonType, week);
  const seasonQuery =
    season != null && Number.isFinite(season) ? `&season=${season}` : "";
  const url = `${base}/scoreboard?week=${week}&seasontype=${type}${seasonQuery}&limit=100`;
  try {
    const res = await espnHttpFetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      console.warn(`[espn] nfl scoreboard HTTP ${res.status}: ${url}`);
      return [];
    }
    const data = await res.json() as { events?: EspnEvent[] };
    return (data.events ?? []).map(parseGame);
  } catch (err) {
    console.warn(`[espn] nfl scoreboard fetch failed: ${url}`, err);
    return [];
  }
}

async function fetchGames(sport: string, week?: number, season?: number, seasonType = 2): Promise<EspnGame[]> {
  const base = ESPN_ENDPOINTS[sport];
  if (!base) return [];

  if (sport === "nfl" && week) {
    const resolvedSeason = season ?? new Date().getFullYear();
    return fetchNflScoreboardWeek(week, seasonType, resolvedSeason);
  }

  const url = `${base}/scoreboard`;

  try {
    const res = await espnHttpFetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      console.warn(`[espn] ${sport} scoreboard HTTP ${res.status}: ${url}`);
      return [];
    }
    const data = await res.json() as { events?: EspnEvent[] };
    return (data.events ?? []).map(parseGame);
  } catch (err) {
    console.warn(`[espn] ${sport} scoreboard fetch failed: ${url}`, err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// MLB week utilities
// ---------------------------------------------------------------------------

// EDT offset (UTC-4). MLB season runs Apr–Oct — EDT is correct for this period.
const EDT_OFFSET_MS = 4 * 60 * 60 * 1000;

/**
 * Convert a UTC Date into an object representing ET local time (using EDT = UTC-4).
 * All getUTC* methods on the returned Date give ET local values.
 */
function asEtDate(utc: Date): Date {
  return new Date(utc.getTime() - EDT_OFFSET_MS);
}

/**
 * Convert an ET "local midnight" back to UTC.
 */
function fromEtDate(etDate: Date): Date {
  return new Date(etDate.getTime() + EDT_OFFSET_MS);
}

/**
 * Format a UTC date as YYYYMMDD using ET local date (for ESPN API calls).
 */
export function formatDateEt(utcDate: Date): string {
  const et = asEtDate(utcDate);
  const year = et.getUTCFullYear();
  const month = String(et.getUTCMonth() + 1).padStart(2, "0");
  const day = String(et.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

/**
 * Format a UTC date as YYYY-MM-DD using ET local date.
 */
export function formatDateEtDash(utcDate: Date): string {
  const et = asEtDate(utcDate);
  const year = et.getUTCFullYear();
  const month = String(et.getUTCMonth() + 1).padStart(2, "0");
  const day = String(et.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns the UTC timestamp of the Monday at midnight ET that is on or after
 * the given UTC date. If the date IS a Monday in ET, returns that same Monday.
 * Used to find a pool's "first MLB week Monday" based on its createdAt date.
 */
export function getFirstMlbWeekMonday(poolCreatedAt: Date): Date {
  const etDate = asEtDate(poolCreatedAt);
  const dow = etDate.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  // Days until next Monday (0 if already Monday)
  const daysToMonday = dow === 1 ? 0 : (8 - dow) % 7;

  const mondayEt = new Date(etDate);
  mondayEt.setUTCHours(0, 0, 0, 0);
  mondayEt.setUTCDate(mondayEt.getUTCDate() + daysToMonday);

  return fromEtDate(mondayEt); // UTC: Monday 04:00 UTC (EDT)
}

export interface MlbWeekBounds {
  /** UTC timestamp of Monday 00:00 ET for the week */
  weekStart: Date;
  /** UTC timestamp of Sunday 23:59:59 ET for the week */
  weekEnd: Date;
  /** UTC timestamp of Monday 22:00 ET (pick deadline / results processing trigger) */
  deadline: Date;
  /** Whether the current time is past the pick deadline */
  deadlinePassed: boolean;
  /** Human-readable label e.g. "May 26 – Jun 1" */
  weekLabel: string;
  /** Array of ET date strings (YYYY-MM-DD) for each day Mon–Sun */
  days: string[];
  /** Array of YYYYMMDD formatted date strings for ESPN API calls */
  espnDates: string[];
}

/**
 * Compute bounds for the Nth MLB week of a pool.
 *
 * @param poolCreatedAt  pool.createdAt (UTC)
 * @param weekNumber     pool.currentWeek (1-indexed)
 */
export function getMlbWeekBounds(poolCreatedAt: Date, weekNumber: number): MlbWeekBounds {
  const firstMonday = getFirstMlbWeekMonday(poolCreatedAt);

  // Monday of week N (UTC)
  const weekStartUtc = new Date(firstMonday.getTime() + (weekNumber - 1) * 7 * 24 * 60 * 60 * 1000);

  // Pick deadline = Monday 22:00 ET = weekStartUtc + 22h (since weekStartUtc is Monday 04:00 UTC in EDT)
  const deadlineUtc = new Date(weekStartUtc.getTime() + 22 * 60 * 60 * 1000);

  // Sunday 23:59:59 ET = weekStart + 7 days - 1ms
  const weekEndUtc = new Date(weekStartUtc.getTime() + 7 * 24 * 60 * 60 * 1000 - 1);

  // Build list of ET date strings for each day (Mon–Sun)
  const days: string[] = [];
  const espnDates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const dayUtc = new Date(weekStartUtc.getTime() + i * 24 * 60 * 60 * 1000);
    days.push(formatDateEtDash(dayUtc));
    espnDates.push(formatDateEt(dayUtc));
  }

  // Week label: e.g. "May 26 – Jun 1"
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
  });
  const weekLabel = `${fmt.format(weekStartUtc)} – ${fmt.format(weekEndUtc)}`;

  return {
    weekStart: weekStartUtc,
    weekEnd: weekEndUtc,
    deadline: deadlineUtc,
    deadlinePassed: Date.now() >= deadlineUtc.getTime(),
    weekLabel,
    days,
    espnDates,
  };
}

/**
 * Returns the processing trigger time for week N of an MLB pool.
 * This is the deadline of week N+1 (Monday 10 PM ET after the week ends).
 */
export function getMlbProcessingTrigger(poolCreatedAt: Date, weekNumber: number): Date {
  // Processing week N triggers on the deadline of week N+1
  return getMlbWeekBounds(poolCreatedAt, weekNumber + 1).deadline;
}

// Sandbox anchor: Week 1 = opening week of the 2025 MLB regular season (Mar 24–30).
// MLB sandbox pools use this instead of pool.createdAt so "Week 1" always maps to real opening-week games.
export const MLB_SANDBOX_ANCHOR = new Date("2025-03-24T16:00:00Z");

/** Maps a calendar ET day in the pool UI to the same weekday in an anchored MLB sandbox week. */
export function mapCalendarEtToMlbSandboxDay(calendarEt: string, sandboxWeek: number): string {
  const [ry2, rm2, rd2] = calendarEt.split("-").map(Number);
  const dow = new Date(Date.UTC(ry2, rm2 - 1, rd2)).getUTCDay();
  const mondayOffset = dow === 0 ? 6 : dow - 1;
  const anchorBounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, sandboxWeek);
  const sandboxDayDate = new Date(anchorBounds.weekStart.getTime() + mondayOffset * 24 * 60 * 60 * 1000);
  return sandboxDayDate.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// NHL week utilities (mirrors MLB — Mon-Sun calendar anchored to pool.createdAt)
// ---------------------------------------------------------------------------

/**
 * Returns the UTC timestamp of the Monday at midnight ET that is on or after
 * the given UTC date, unless an explicit initialPeriodStart is provided.
 */
// Sandbox anchor: createdAt that places NHL Week 1 at the 2025-26 season opener (Oct 6–12, 2025).
// All NHL sandbox pools use this constant instead of pool.createdAt so that
// "Week 1" always means the first week of actual regular-season games.
export const NHL_SANDBOX_ANCHOR = new Date("2025-10-01T12:00:00Z");

export function getFirstNhlWeekMonday(
  poolCreatedAt: Date,
  initialPeriodStart?: string | null,
): Date {
  if (initialPeriodStart != null) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(initialPeriodStart);
    if (!match) throw new Error(`Invalid NHL initialPeriodStart: ${initialPeriodStart}`);
    const calendarDay = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (
      calendarDay.getUTCFullYear() !== Number(match[1])
      || calendarDay.getUTCMonth() !== Number(match[2]) - 1
      || calendarDay.getUTCDate() !== Number(match[3])
      || calendarDay.getUTCDay() !== 1
    ) {
      throw new Error(`NHL initialPeriodStart must be a valid Monday: ${initialPeriodStart}`);
    }
    return nhlCalendarMidnightUtc(calendarDay);
  }

  const etDate = asEtDate(poolCreatedAt);
  const dow = etDate.getUTCDay(); // 0=Sun … 6=Sat
  const daysToMonday = dow === 1 ? 0 : (8 - dow) % 7;
  const mondayEt = new Date(etDate);
  mondayEt.setUTCHours(0, 0, 0, 0);
  mondayEt.setUTCDate(mondayEt.getUTCDate() + daysToMonday);
  return fromEtDate(mondayEt); // UTC: Monday 04:00 UTC (EDT)
}

/** An instant's Eastern calendar date, without a fixed offset or slate rollover. */
export function formatCalendarDateEt(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(instant);
}

/** Convert a date-only UTC representation of an ET calendar day to ET midnight. */
function nhlCalendarMidnightUtc(calendarDay: Date): Date {
  const targetMs = calendarDay.getTime();
  let instantMs = targetMs;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = formatter.formatToParts(new Date(instantMs));
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find(value => value.type === type)!.value);
    const localMs = Date.UTC(
      part("year"), part("month") - 1, part("day"),
      part("hour"), part("minute"), part("second"),
    );
    const correction = targetMs - localMs;
    instantMs += correction;
    if (correction === 0) break;
  }
  return new Date(instantMs);
}

export const etCalendarMidnightUtc = nhlCalendarMidnightUtc;

/** Return an ET calendar date as a UTC date-only value for DST-safe arithmetic. */
function etCalendarDay(instant: Date): Date {
  const [year, month, day] = formatCalendarDateEt(instant).split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!));
}

export interface NhlWeekBounds {
  /** UTC timestamp of Monday 00:00 ET for the week */
  weekStart: Date;
  /** UTC timestamp of Sunday 23:59:59 ET for the week */
  weekEnd: Date;
  /** Human-readable label e.g. "Oct 6 – Oct 12" */
  weekLabel: string;
  /** Array of ET date strings (YYYY-MM-DD) for each day Mon–Sun */
  days: string[];
  /** Array of YYYYMMDD formatted date strings for ESPN API calls */
  espnDates: string[];
}

/**
 * Compute bounds for the Nth NHL week of a pool.
 * Weeks run Monday–Sunday ET, anchored to initialPeriodStart when provided;
 * otherwise they retain the legacy pool.createdAt anchor.
 *
 * @param poolCreatedAt  pool.createdAt (UTC)
 * @param weekNumber     pool.currentWeek (1-indexed)
 */
export function getNhlWeekBounds(
  poolCreatedAt: Date,
  weekNumber: number,
  initialPeriodStart?: string | null,
): NhlWeekBounds {
  // Preserve the legacy anchor's Monday identity, then advance ET calendar days.
  // Its 04:00 UTC representation is not an actual ET midnight during EST.
  const firstMonday = initialPeriodStart == null
    ? asEtDate(getFirstNhlWeekMonday(poolCreatedAt))
    : etCalendarDay(getFirstNhlWeekMonday(poolCreatedAt, initialPeriodStart));
  const calendarDay = (offset: number): Date => {
    const day = new Date(firstMonday);
    day.setUTCDate(day.getUTCDate() + (weekNumber - 1) * 7 + offset);
    return day;
  };
  const weekStartUtc = nhlCalendarMidnightUtc(calendarDay(0));
  const weekEndUtc = new Date(nhlCalendarMidnightUtc(calendarDay(7)).getTime() - 1);
  // Return Saturday and Sunday only; bounds still span the full Mon–Sun week.
  const days = [5, 6].map(offset => formatCalendarDateEt(nhlCalendarMidnightUtc(calendarDay(offset))));
  const espnDates = days.map(day => day.replace(/-/g, ""));

  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
  });
  const weekLabel = `${fmt.format(weekStartUtc)} – ${fmt.format(weekEndUtc)}`;

  return { weekStart: weekStartUtc, weekEnd: weekEndUtc, weekLabel, days, espnDates };
}

/**
 * Fetch all NHL games for a full week (7 days, Mon–Sun ET).
 * Calls ESPN once per day in parallel and deduplicates by game ID.
 * Season is implicitly encoded in poolCreatedAt — never hardcoded.
 *
 * @param seasonType ESPN season type (1=preseason, 2=regular, 3=postseason). Defaults to 2.
 *   Pass 3 for a future playoff-bracket pool type without modifying this function.
 */
export async function fetchNhlGamesByWeek(
  poolCreatedAt: Date,
  weekNumber: number,
  seasonType = 2,
  initialPeriodStart?: string | null,
): Promise<EspnGame[]> {
  const { espnDates: rawEspnDates } = getNhlWeekBounds(poolCreatedAt, weekNumber, initialPeriodStart);
  // getNhlWeekBounds already filters to Sat/Sun; filter again here defensively.
  const espnDates = rawEspnDates.filter(d => {
    const dow = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay();
    return dow === 0 || dow === 6;
  });
  const results = await Promise.all(espnDates.map(d => fetchGamesForDate("nhl", d, seasonType)));
  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const dayGames of results) {
    for (const g of dayGames) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        games.push(g);
      }
    }
  }
  // Post-fetch filter: ESPN ignores &seasontype= on date-based endpoints, so we
  // enforce the season type here by inspecting the per-event e.season.type field
  // that parseGame now reads correctly (a plain number: 1=pre, 2=regular, 3=post).
  return games.filter(g => g.seasonType === seasonType);
}

export async function fetchNhlGamesByWeekWithStatus(
  poolCreatedAt: Date,
  weekNumber: number,
  seasonType = 2,
  initialPeriodStart?: string | null,
): Promise<{ games: EspnGame[]; available: boolean }> {
  const { espnDates } = getNhlWeekBounds(poolCreatedAt, weekNumber, initialPeriodStart);
  const results = await Promise.all(
    espnDates.map(date => fetchGamesForDateChecked("nhl", date, seasonType, true)),
  );
  if (results.some(dayGames => dayGames === null)) {
    return { games: [], available: false };
  }

  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const dayGames of results as EspnGame[][]) {
    for (const game of dayGames) {
      if (game.seasonType === seasonType && !seen.has(game.id)) {
        seen.add(game.id);
        games.push(game);
      }
    }
  }
  return { games, available: true };
}

// ---------------------------------------------------------------------------
// NBA week utilities (mirrors NHL — Mon-Sun calendar anchored to pool.createdAt)
// ---------------------------------------------------------------------------

// Sandbox anchor: createdAt that places NBA Week 1 at the 2025-26 opening night week (Oct 22–28, 2025).
// All NBA sandbox pools use this constant instead of pool.createdAt so that
// "Week 1" always means the first week of actual regular-season games.
export const NBA_SANDBOX_ANCHOR = new Date("2025-11-01T12:00:00Z");

export function getFirstNbaWeekMonday(poolCreatedAt: Date): Date {
  const mondayEt = etCalendarDay(poolCreatedAt);
  const dow = mondayEt.getUTCDay(); // 0=Sun … 6=Sat
  const daysToMonday = dow === 1 ? 0 : (8 - dow) % 7;
  mondayEt.setUTCDate(mondayEt.getUTCDate() + daysToMonday);
  return etCalendarMidnightUtc(mondayEt);
}

export interface NbaWeekBounds {
  /** UTC timestamp of Monday 00:00 ET for the week */
  weekStart: Date;
  /** UTC timestamp of Sunday 23:59:59 ET for the week */
  weekEnd: Date;
  /** Human-readable label e.g. "Oct 22 – Oct 28" */
  weekLabel: string;
  /** Array of ET date strings (YYYY-MM-DD) for each day Mon–Sun */
  days: string[];
  /** Array of YYYYMMDD formatted date strings for ESPN API calls */
  espnDates: string[];
}

/**
 * Compute bounds for the Nth NBA week of a pool.
 * Weeks run Monday–Sunday ET, anchored to pool.createdAt (same pattern as NHL/MLB).
 * No day-of-week filtering — NBA plays most nights.
 *
 * @param poolCreatedAt  pool.createdAt (UTC)
 * @param weekNumber     pool.currentWeek (1-indexed)
 */
export function getNbaWeekBounds(poolCreatedAt: Date, weekNumber: number): NbaWeekBounds {
  const firstMonday = etCalendarDay(getFirstNbaWeekMonday(poolCreatedAt));
  const calendarDay = (offset: number): Date => {
    const day = new Date(firstMonday);
    day.setUTCDate(day.getUTCDate() + (weekNumber - 1) * 7 + offset);
    return day;
  };
  const weekStartUtc = etCalendarMidnightUtc(calendarDay(0));
  const weekEndUtc = new Date(etCalendarMidnightUtc(calendarDay(7)).getTime() - 1);
  const days = Array.from({ length: 7 }, (_, i) =>
    formatCalendarDateEt(etCalendarMidnightUtc(calendarDay(i))),
  );
  const espnDates = days.map((day) => day.replace(/-/g, ""));

  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
  });
  const weekLabel = `${fmt.format(weekStartUtc)} – ${fmt.format(weekEndUtc)}`;

  return { weekStart: weekStartUtc, weekEnd: weekEndUtc, weekLabel, days, espnDates };
}

/**
 * Compute Fri+Sat+Sun "weekend" bounds for the Nth NBA week of a pool.
 * Thin wrapper around getNbaWeekBounds — the full week runs Mon–Sun, so the
 * weekend slate is indices 4 (Fri), 5 (Sat), 6 (Sun). Mirrors the NHL pattern
 * where getNhlWeekBounds pre-filters to Sat+Sun, but NBA crazy_8s uses a
 * 3-day Fri–Sun window instead.
 */
export function getNbaWeekendBounds(poolCreatedAt: Date, weekNumber: number): NbaWeekBounds {
  const full = getNbaWeekBounds(poolCreatedAt, weekNumber);
  const days = full.days.slice(4, 7);
  const espnDates = full.espnDates.slice(4, 7);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
  });
  const weekendLabel = days.length >= 2
    ? `${fmt.format(new Date(`${days[0]}T12:00:00Z`))} – ${fmt.format(new Date(`${days.at(-1)!}T12:00:00Z`))}`
    : full.weekLabel;
  return {
    ...full,
    days,
    espnDates,
    weekLabel: weekendLabel,
  };
}

/** Fri–Sun pick-em slate for `nba_ats` (same window as weekend Crazy 8s NBA). */
export function getNbaAtsSlateBounds(poolCreatedAt: Date, weekNumber: number): NbaWeekBounds {
  return getNbaWeekendBounds(poolCreatedAt, weekNumber);
}

/**
 * Fetch all NBA games for a full week (7 days, Mon–Sun ET).
 * Calls ESPN once per day in parallel and deduplicates by game ID.
 * Season is implicitly encoded in poolCreatedAt — never hardcoded.
 *
 * @param seasonType ESPN season type (1=preseason, 2=regular, 3=postseason). Defaults to 2.
 */
export async function fetchNbaGamesByWeek(poolCreatedAt: Date, weekNumber: number, seasonType = 2): Promise<EspnGame[]> {
  const { espnDates } = getNbaWeekBounds(poolCreatedAt, weekNumber);
  const results = await Promise.all(espnDates.map(d => fetchGamesForDate("nba", d, seasonType)));
  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const dayGames of results) {
    for (const g of dayGames) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        games.push(g);
      }
    }
  }
  // NBA's ESPN API does not reliably tag games with the correct seasonType on
  // date-based endpoints, so we skip the filter and return all games for the week.
  return games;
}

type TeamScheduleEvent = {
  date?: string;
  season?: { year?: number };
  seasonType?: { type?: number };
};

const seasonTypeEndCache = new Map<string, {
  expiresAt: number;
  lastGameDate: string;
}>();
const seasonTypeStartCache = new Map<string, {
  expiresAt: number;
  firstGameDate: string;
}>();

/**
 * Return the latest scheduled game of the requested season type for an NHL or
 * NBA season.
 *
 * ESPN's league scoreboard does not return a complete season schedule, so this
 * intentionally fetches every team's season schedule and accepts the result
 * only when every request succeeds. The successful result is cached because
 * the live settlement poll runs frequently while the schedule changes rarely.
 */
export async function fetchLastSeasonTypeGameDate(
  sport: "nhl" | "nba",
  seasonYear: number,
  seasonType: number,
): Promise<string | null> {
  const cacheKey = `${sport}:${seasonYear}:${seasonType}`;
  const cached = seasonTypeEndCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.lastGameDate;

  const base = ESPN_ENDPOINTS[sport];
  const teams = ESPN_TEAMS[sport];
  if (!base || teams.length === 0) return null;

  try {
    const schedules = await Promise.all(teams.map(async team => {
      const response = await espnHttpFetch(
        `${base}/teams/${team.id}/schedule?season=${seasonYear}`,
        { signal: AbortSignal.timeout(15000) },
      );
      if (!response.ok) throw new Error(`ESPN ${sport} schedule ${response.status}`);
      return response.json() as Promise<{ events?: TeamScheduleEvent[] }>;
    }));

    // The preseason terminal-week proof must fail closed when ESPN returns a
    // successful but incomplete payload for any team. Keep the established
    // regular-season behavior unchanged.
    if (seasonType !== 2 && schedules.some(schedule => !Array.isArray(schedule.events))) {
      return null;
    }

    const dates = schedules.flatMap(schedule =>
      (schedule.events ?? [])
        .filter(event =>
          event.seasonType?.type === seasonType &&
          (event.season?.year == null || event.season.year === seasonYear) &&
          event.date != null &&
          Number.isFinite(new Date(event.date).getTime())
        )
        .map(event => event.date!),
    );
    if (dates.length === 0) return null;

    const lastGameDate = dates.reduce((latest, date) =>
      new Date(date).getTime() > new Date(latest).getTime() ? date : latest
    );
    seasonTypeEndCache.set(cacheKey, {
      expiresAt: Date.now() + 6 * 60 * 60 * 1000,
      lastGameDate,
    });
    return lastGameDate;
  } catch {
    return null;
  }
}

/**
 * Return the earliest authoritative NHL game for a season type.
 * All team schedules must be available so an incomplete ESPN response cannot
 * move the predictor lock later than the actual opener.
 */
export async function fetchFirstNhlSeasonTypeGameDate(
  poolSeasonYear: number,
  seasonType: number,
): Promise<string | null> {
  // NHL pools use the season's start year, while ESPN keys NHL seasons by
  // their ending year (the 2026-27 season is ESPN season=2027).
  const espnSeasonYear = getNhlEspnSeasonYear(poolSeasonYear);
  const cacheKey = `nhl:${espnSeasonYear}:${seasonType}`;
  const cached = seasonTypeStartCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.firstGameDate;

  try {
    const schedules = await Promise.all(ESPN_TEAMS.nhl.map(async (team) => {
      const response = await espnHttpFetch(
        `${ESPN_ENDPOINTS.nhl}/teams/${team.id}/schedule?season=${espnSeasonYear}`,
        { signal: AbortSignal.timeout(15000) },
      );
      if (!response.ok) throw new Error(`ESPN nhl schedule ${response.status}`);
      return response.json() as Promise<{ events?: TeamScheduleEvent[] }>;
    }));
    if (schedules.some((schedule) => !Array.isArray(schedule.events))) return null;

    const dates = schedules.flatMap((schedule) =>
      schedule.events!
        .filter((event) =>
          event.seasonType?.type === seasonType
          && (event.season?.year == null || event.season.year === espnSeasonYear)
          && event.date != null
          && Number.isFinite(new Date(event.date).getTime()),
        )
        .map((event) => event.date!),
    );
    if (dates.length === 0) return null;

    const firstGameDate = dates.reduce((earliest, date) =>
      new Date(date).getTime() < new Date(earliest).getTime() ? date : earliest,
    );
    seasonTypeStartCache.set(cacheKey, {
      expiresAt: Date.now() + 6 * 60 * 60 * 1000,
      firstGameDate,
    });
    return firstGameDate;
  } catch {
    return null;
  }
}

export function getNhlEspnSeasonYear(poolSeasonYear: number): number {
  return poolSeasonYear + 1;
}

export async function fetchLastRegularSeasonGameDate(
  sport: "nhl" | "nba",
  seasonYear: number,
): Promise<string | null> {
  return fetchLastSeasonTypeGameDate(sport, seasonYear, 2);
}

/**
 * Given an ET date string (YYYY-MM-DD), return the Monday and Sunday
 * of the Mon–Sun calendar week that contains it.
 * Sunday is the LAST day of its week (e.g. 2026-08-11 Tue → weekEnd 2026-08-16 Sun).
 * Shared by pickem.ts (local copy) and auto-eliminator.ts closure guards.
 */
export function getWeekBoundsEt(todayEt: string): { weekStart: string; weekEnd: string } {
  const [y, m, d] = todayEt.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay(); // 0=Sun, 1=Mon … 6=Sat
  // In a Mon–Sun week, Sunday is the LAST day.
  // Sunday (dow=0) → go back 6 days to this week's Monday.
  // Mon–Sat        → go back to this week's Monday.
  const daysToMonday = dow === 0 ? -6 : -(dow - 1);
  const monday = new Date(date.getTime() + daysToMonday * 86_400_000);
  const sunday = new Date(monday.getTime() + 6 * 86_400_000);
  return {
    weekStart: monday.toISOString().slice(0, 10),
    weekEnd: sunday.toISOString().slice(0, 10),
  };
}

/**
 * Return the Friday–Monday Super League slate that contains an ET date.
 *
 * Friday through Monday belong to the active slate. Tuesday through Thursday
 * belong to the upcoming Friday–Monday slate, so the pool rolls over Tuesday
 * without splitting Monday's closing fixtures into a new week.
 */
export function getSuperLeagueWeekBoundsEt(dateEt: string): { weekStart: string; weekEnd: string } {
  const [y, m, d] = dateEt.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay(); // 0=Sun, 1=Mon … 5=Fri
  const daysSinceFriday = (dow + 2) % 7; // Fri=0, Sat=1, Sun=2 … Thu=6
  const daysToFriday = daysSinceFriday <= 3 ? -daysSinceFriday : 7 - daysSinceFriday;
  const friday = new Date(date.getTime() + daysToFriday * 86_400_000);
  const monday = new Date(friday.getTime() + 3 * 86_400_000);

  return {
    weekStart: friday.toISOString().slice(0, 10),
    weekEnd: monday.toISOString().slice(0, 10),
  };
}

/**
 * Return the "current slate date" as YYYY-MM-DD in ET (America/New_York).
 * The slate rolls over at 5 AM ET, not midnight, so that games finishing
 * after midnight still belong to the previous day's slate.
 */
export function getTodayEtDate(): string {
  const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
  const shifted = new Date(Date.now() - FIVE_HOURS_MS);
  return shifted.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/**
 * Given today's game list, return the deadline timestamp (5 min before first game).
 * Returns null if there are no games.
 */
export function getDailyPickDeadline(games: EspnGame[]): Date | null {
  if (games.length === 0) return null;
  const firstMs = Math.min(...games.map(g => new Date(g.date).getTime()));
  return new Date(firstMs - 5 * 60 * 1000);
}

/**
 * Returns true if the daily pick deadline has passed for a given game list.
 */
export function isDailyPickDeadlinePassed(games: EspnGame[]): boolean {
  const deadline = getDailyPickDeadline(games);
  if (!deadline) return false;
  return Date.now() >= deadline.getTime();
}

/**
 * Fetch international soccer games for a specific ET date (YYYYMMDD).
 * Merges ESPN fifa.friendly (pre-WC warm-ups / ongoing friendlies) with
 * fifa.world (active during the FIFA World Cup), then deduplicates.
 */
export async function fetchIntlGamesForDate(dateStr: string): Promise<EspnGame[]> {
  const allResults = await Promise.all(
    INTL_SOCCER_SLUGS.map((slug) => {
      const url = `${ESPN_SITE_API_ORIGIN}/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${dateStr}&limit=50`;
      return espnHttpFetch(url, { signal: AbortSignal.timeout(8000) })
        .then((r) => (r.ok ? r.json() : { events: [] }))
        .then((d: any) => ((d.events ?? []) as any[]).map(parseGame))
        .catch((): EspnGame[] => []);
    }),
  );
  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const dayGames of allResults) {
    for (const g of dayGames) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        games.push(g);
      }
    }
  }
  return games;
}

/**
 * Fetch games for a specific sport and ET date string (YYYYMMDD).
 *
 * @param seasonType ESPN season type filter (1=preseason, 2=regular, 3=postseason). Defaults to 2.
 *   Pass 3 for a future playoff-bracket pool without modifying callers.
 *   Note: some ESPN sport endpoints ignore this parameter (e.g. MLB returns the same games regardless).
 */
export async function fetchGamesForDateChecked(
  sport: string,
  dateStr: string,
  seasonType = 2,
  requireEventsArray = false,
  limit = 100,
): Promise<EspnGame[] | null> {
  const base = ESPN_ENDPOINTS[sport];
  if (!base) return null;

  const url = `${base}/scoreboard?dates=${dateStr}&seasontype=${seasonType}&limit=${limit}`;
  try {
    const res = await espnHttpFetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json() as { events?: EspnEvent[] };
    if (requireEventsArray && !Array.isArray(data.events)) return null;
    const games = (data.events ?? []).map(parseGame);
    // ESPN's MLB scoreboard ignores the seasontype query parameter. Enforce it
    // locally so regular-season products never receive postseason events.
    return sport === "mlb"
      ? games.filter((game) => game.seasonType === seasonType)
      : games;
  } catch {
    return null;
  }
}

export async function fetchGamesForDate(sport: string, dateStr: string, seasonType = 2): Promise<EspnGame[]> {
  return (await fetchGamesForDateChecked(sport, dateStr, seasonType)) ?? [];
}

function getEspnMonthsInRange(startDate: string, endDate: string): string[] | null {
  if (!/^\d{8}$/.test(startDate) || !/^\d{8}$/.test(endDate) || startDate > endDate) {
    return null;
  }

  const startYear = Number(startDate.slice(0, 4));
  const startMonth = Number(startDate.slice(4, 6));
  const endYear = Number(endDate.slice(0, 4));
  const endMonth = Number(endDate.slice(4, 6));
  if (
    !Number.isInteger(startYear)
    || !Number.isInteger(endYear)
    || startMonth < 1
    || startMonth > 12
    || endMonth < 1
    || endMonth > 12
  ) {
    return null;
  }

  const months: string[] = [];
  let year = startYear;
  let month = startMonth;
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}${String(month).padStart(2, "0")}`);
    month++;
    if (month === 13) {
      year++;
      month = 1;
    }
  }
  return months;
}

/**
 * Fetches an MLB scoreboard date range as ESPN-supported calendar-month
 * requests without applying a season-type filter. ESPN rejects hyphenated
 * date ranges on this endpoint but accepts YYYYMM selectors.
 *
 * Returns null when any month fails or omits its events array so
 * season-boundary callers fail open instead of closing pools from incomplete
 * data.
 */
export async function fetchMlbGamesForDateRangeChecked(
  startDate: string,
  endDate: string,
): Promise<EspnGame[] | null> {
  const months = getEspnMonthsInRange(startDate, endDate);
  if (!months) return null;

  const results = await Promise.all(
    months.map(async (month): Promise<EspnEvent[] | null> => {
      const url = `${ESPN_ENDPOINTS.mlb}/scoreboard?dates=${month}&limit=1000`;
      try {
        const res = await espnHttpFetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return null;
        const data = await res.json() as { events?: EspnEvent[] };
        return Array.isArray(data.events) ? data.events : null;
      } catch {
        return null;
      }
    }),
  );
  if (results.some((events) => events === null)) return null;

  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const events of results as EspnEvent[][]) {
    for (const event of events) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      games.push(parseGame(event));
    }
  }
  return games;
}

export interface ChampionsLeagueSlate {
  phaseSlug: ChampionsLeaguePhase;
  phaseLabel: string;
  matchday?: number;
  legNumber?: number;
  legLabel?: string;
  /** Inclusive ET dates represented by this competition period. */
  dates: string[];
  games: EspnGame[];
}

const CHAMPIONS_LEAGUE_LOOKAHEAD_DAYS = 60;
/** Include recently finished matchdays (post-matchday grace + gaps between UEFA slates). */
export const CHAMPIONS_LEAGUE_LOOKBACK_DAYS = 14;
const CHAMPIONS_LEAGUE_PERIOD_MAX_GAP_DAYS = 3;
const CHAMPIONS_LEAGUE_SEASON_FEED_LIMIT = 1000;
/** Pick-Em pools expose a matchday/leg only within this window before first kickoff. */
export const CHAMPIONS_LEAGUE_PICKEM_VISIBILITY_MS = 7 * 86_400_000;

export function isChampionsLeaguePeriodWithinPickemVisibilityWindow(
  period: EspnGame[],
  now: Date,
  leadMs = CHAMPIONS_LEAGUE_PICKEM_VISIBILITY_MS,
): boolean {
  if (period.length === 0) return false;
  const earliestKickoff = Math.min(...period.map((game) => new Date(game.date).getTime()));
  return earliestKickoff <= now.getTime() + leadMs;
}

function eventEtDate(date: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(date));
}

function championsLeaguePeriodDayGap(previous: EspnGame, next: EspnGame): number {
  const [previousYear, previousMonth, previousDay] = eventEtDate(previous.date).split("-").map(Number);
  const [nextYear, nextMonth, nextDay] = eventEtDate(next.date).split("-").map(Number);
  const previousTime = Date.UTC(previousYear!, previousMonth! - 1, previousDay!);
  const nextTime = Date.UTC(nextYear!, nextMonth! - 1, nextDay!);
  return Math.round((nextTime - previousTime) / 86_400_000);
}

function hasConflictingChampionsLeaguePeriodMetadata(period: EspnGame[], next: EspnGame): boolean {
  const phaseSlug = period[0]!.phaseSlug;
  const matchdays = new Set(period.flatMap((game) => game.matchday == null ? [] : [game.matchday]));
  const legNumbers = new Set(period.flatMap((game) => game.legNumber == null ? [] : [game.legNumber]));
  return phaseSlug !== next.phaseSlug
    || (next.matchday != null && matchdays.size > 0 && !matchdays.has(next.matchday))
    || (next.legNumber != null && legNumbers.size > 0 && !legNumbers.has(next.legNumber));
}

/**
 * ESPN currently omits matchday, week, notes, series, and leg metadata from
 * league-phase events. Build UEFA periods from compact date clusters instead:
 * a matchday can span several consecutive dates, while distinct matchdays are
 * separated by more than three calendar days in the competition schedule.
 */
function groupChampionsLeaguePeriods(games: EspnGame[]): EspnGame[][] {
  const periods: EspnGame[][] = [];

  for (const game of games) {
    const currentPeriod = periods.at(-1);
    const previousGame = currentPeriod?.at(-1);
    if (
      !currentPeriod
      || !previousGame
      || hasConflictingChampionsLeaguePeriodMetadata(currentPeriod, game)
      || championsLeaguePeriodDayGap(previousGame, game) > CHAMPIONS_LEAGUE_PERIOD_MAX_GAP_DAYS
    ) {
      periods.push([game]);
    } else {
      currentPeriod.push(game);
    }
  }

  return periods;
}

function championsLeagueSlateFromPeriodGames(gamesInPeriod: EspnGame[]): ChampionsLeagueSlate {
  const seed = gamesInPeriod.find((game) => game.matchday != null || game.legNumber != null)
    ?? gamesInPeriod[0]!;
  const periodDates = [...new Set(gamesInPeriod.map((game) => eventEtDate(game.date)))];
  if (seed.phaseSlug === "league-phase" && periodDates.length === 1 && gamesInPeriod.length <= 2) {
    console.warn(
      `[Champions League] Suspiciously small league-phase period: ` +
      `${gamesInPeriod.length} game(s) on ${periodDates[0]}. ` +
      "The ESPN response may be truncated.",
    );
  }
  return {
    phaseSlug: seed.phaseSlug!,
    phaseLabel: seed.phaseLabel ?? CHAMPIONS_LEAGUE_PHASE_LABELS[seed.phaseSlug!],
    ...(seed.matchday != null ? { matchday: seed.matchday } : {}),
    ...(seed.legNumber != null ? { legNumber: seed.legNumber, legLabel: seed.legLabel } : {}),
    dates: periodDates,
    games: gamesInPeriod,
  };
}

function isChampionsLeaguePeriodCompleted(period: EspnGame[], now: Date): boolean {
  return period.every((game) => new Date(game.date).getTime() <= now.getTime());
}

/** Latest UEFA date cluster whose fixtures have all kicked off (for post-matchday grace UI). */
export function resolveLastCompletedChampionsLeagueSlate(
  games: EspnGame[],
  now = new Date(),
): ChampionsLeagueSlate | null {
  const eligible = games
    .filter((game) => game.phaseSlug)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (eligible.length === 0) return null;

  const periods = groupChampionsLeaguePeriods(eligible);
  let lastCompleted: EspnGame[] | null = null;
  for (const period of periods) {
    if (isChampionsLeaguePeriodCompleted(period, now)) {
      lastCompleted = period;
    }
  }
  return lastCompleted ? championsLeagueSlateFromPeriodGames(lastCompleted) : null;
}

export function resolveCurrentChampionsLeagueSlate(
  games: EspnGame[],
  now = new Date(),
  options?: { enforcePickemVisibilityWindow?: boolean },
): ChampionsLeagueSlate | null {
  const enforcePickemVisibilityWindow = options?.enforcePickemVisibilityWindow ?? true;
  const eligible = games
    .filter((game) => game.phaseSlug)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (eligible.length === 0) return null;

  const periods = groupChampionsLeaguePeriods(eligible);
  const currentOrUpcoming = periods.find((period) =>
    period.some((game) =>
      game.status !== "final"
      && game.status !== "postponed"
      && game.status !== "suspended"
      && new Date(game.date).getTime() >= now.getTime() - 86_400_000
    )
  );
  const gamesInPeriod = currentOrUpcoming ?? periods[periods.length - 1]!;

  if (
    enforcePickemVisibilityWindow
    && !isChampionsLeaguePeriodWithinPickemVisibilityWindow(gamesInPeriod, now)
  ) {
    return null;
  }

  return championsLeagueSlateFromPeriodGames(gamesInPeriod);
}

export type ChampionsLeaguePickemSlates = {
  /** Open for picks — inside the 1-week pre-kickoff window. */
  visible: ChampionsLeagueSlate | null;
  /** Next competition period on the calendar (may be too far out to pick yet). */
  upcoming: ChampionsLeagueSlate | null;
  /** Most recent matchday that has fully kicked off. */
  lastCompleted: ChampionsLeagueSlate | null;
};

export async function fetchChampionsLeagueGamesInPickemWindow(now = new Date()): Promise<EspnGame[]> {
  const dateAtOffset = (days: number) => {
    const d = new Date(now.getTime() + days * 86_400_000);
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(d).replace(/-/g, "");
  };
  const rangeStart = dateAtOffset(-CHAMPIONS_LEAGUE_LOOKBACK_DAYS);
  const rangeEnd = dateAtOffset(CHAMPIONS_LEAGUE_LOOKAHEAD_DAYS);
  let games = await fetchGamesForDate("championsleague", `${rangeStart}-${rangeEnd}`, 2);

  if (games.length === 0) {
    const seasonGames = await fetchGamesForDateChecked(
      "championsleague",
      String(now.getUTCFullYear()),
      2,
      false,
      CHAMPIONS_LEAGUE_SEASON_FEED_LIMIT,
    ) ?? [];
    games = seasonGames.filter((game) => {
      const eventDate = eventEtDate(game.date).replace(/-/g, "");
      return eventDate >= rangeStart && eventDate <= rangeEnd;
    });
  }
  return games;
}

export async function fetchChampionsLeaguePickemSlates(now = new Date()): Promise<ChampionsLeaguePickemSlates> {
  const games = await fetchChampionsLeagueGamesInPickemWindow(now);
  return {
    visible: resolveCurrentChampionsLeagueSlate(games, now, { enforcePickemVisibilityWindow: true }),
    upcoming: resolveCurrentChampionsLeagueSlate(games, now, { enforcePickemVisibilityWindow: false }),
    lastCompleted: resolveLastCompletedChampionsLeagueSlate(games, now),
  };
}

/**
 * Resolve one Champions League competition period rather than using an
 * arbitrary calendar week. The window is wide enough to cross UEFA's long
 * gaps, while the resolver returns only the next compact date cluster.
 */
export async function fetchCurrentChampionsLeagueSlate(now = new Date()): Promise<ChampionsLeagueSlate | null> {
  const games = await fetchChampionsLeagueGamesInPickemWindow(now);
  return resolveCurrentChampionsLeagueSlate(games, now);
}

/**
 * Fetch NFL games for a given week.
 * @param week      Week number (1-18 for regular season; 1-4 for preseason).
 * @param season    Season year (e.g. 2026). Defaults to current year.
 * @param seasonType ESPN season type: 1=preseason, 2=regular (default), 3=postseason.
 */
export async function fetchNflGamesByWeek(week: number, season?: number, seasonType = 2): Promise<EspnGame[]> {
  const type = resolveNflEspnSeasonType(seasonType, week);
  if (type !== seasonType) {
    console.warn(
      `[espn] NFL week ${week} requested seasontype=${seasonType}; using ${type} (preseason only covers weeks 1–${NFL_PRESEASON_MAX_WEEK})`,
    );
  }
  return fetchNflScoreboardWeek(week, seasonType, season);
}

/** Last-resort slate load when an explicit season year returns an empty week. */
export async function fetchNflGamesByWeekDefaultSeason(
  week: number,
  seasonType = 2,
): Promise<EspnGame[]> {
  return fetchNflScoreboardWeek(week, seasonType, undefined);
}

/** Rebuild games from ESPN summary when the week scoreboard is empty (e.g. stale pool.season). */
export async function fetchNflGamesByEventIds(gameIds: string[]): Promise<EspnGame[]> {
  const base = ESPN_ENDPOINTS.nfl;
  if (!base || gameIds.length === 0) return [];

  const uniqueIds = [...new Set(gameIds.map((id) => String(id).trim()).filter(Boolean))];
  const games: EspnGame[] = [];

  await Promise.all(
    uniqueIds.map(async (gameId) => {
      const url = `${base}/summary?event=${gameId}`;
      try {
        const res = await espnHttpFetch(url, { signal: AbortSignal.timeout(12_000) });
        if (!res.ok) return;
        const data = await res.json() as {
          header?: {
            id?: string;
            date?: string;
            season?: EspnEvent["season"];
            week?: EspnEvent["week"];
            competitions?: EspnEvent["competitions"];
          };
        };
        const header = data.header;
        const comp = header?.competitions?.[0];
        if (!comp) return;
        const pseudoEvent: EspnEvent = {
          id: header?.id ?? gameId,
          date: header?.date ?? "",
          season: header?.season,
          week: header?.week,
          competitions: [comp],
        };
        games.push(parseGame(pseudoEvent));
      } catch (err) {
        console.warn(`[espn] nfl summary fetch failed: ${url}`, err);
      }
    }),
  );

  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return games;
}

/**
 * Fetch all MLB games for a full week (7 days, Mon–Sun ET).
 * Calls ESPN once per day in parallel.
 *
 * @param seasonType ESPN season type (1=preseason, 2=regular, 3=postseason). Defaults to 2.
 *   ESPN ignores the query parameter, so fetchGamesForDate filters parsed
 *   event metadata locally.
 */
export async function fetchMlbWeekGames(espnDates: string[], seasonType = 2): Promise<EspnGame[]> {
  const results = await Promise.all(espnDates.map(d => fetchGamesForDate("mlb", d, seasonType)));
  // Deduplicate by game ID (same game can appear on multiple date endpoints near midnight)
  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const dayGames of results) {
    for (const g of dayGames) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        games.push(g);
      }
    }
  }
  return games;
}

/**
 * Checked MLB week fetch for lifecycle settlement. Any failed or malformed
 * daily response aborts the full week so callers cannot mistake missing
 * schedule data for a completed period.
 */
export async function fetchMlbWeekGamesChecked(
  espnDates: string[],
  seasonType = 2,
): Promise<EspnGame[] | null> {
  const results = await Promise.all(
    espnDates.map((date) => fetchGamesForDateChecked("mlb", date, seasonType, true)),
  );
  if (results.some((games) => games === null)) return null;

  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const dayGames of results as EspnGame[][]) {
    for (const game of dayGames) {
      if (seen.has(game.id)) continue;
      seen.add(game.id);
      games.push(game);
    }
  }
  return games;
}

/**
 * Fetch Super League games for a given date (YYYYMMDD ET).
 * Queries all 9 domestic league feeds in parallel, deduplicates by game ID,
 * then keeps only games involving a Super League club (home or away)
 * that fall on a Friday, Saturday, Sunday, or Monday (ET).
 */
export async function fetchSuperLeagueGamesForDateWithStatus(
  dateStr: string,
): Promise<{ games: EspnGame[]; available: boolean }> {
  // Day-of-week guard (dateStr is YYYYMMDD in ET)
  const y = parseInt(dateStr.slice(0, 4), 10);
  const m = parseInt(dateStr.slice(4, 6), 10) - 1;
  const d = parseInt(dateStr.slice(6, 8), 10);
  const dow = new Date(Date.UTC(y, m, d)).getUTCDay(); // 0=Sun, 1=Mon, 5=Fri, 6=Sat
  if (dow !== 5 && dow !== 6 && dow !== 0 && dow !== 1) return { games: [], available: true };

  const results = await Promise.all(
    SUPER_LEAGUE_SLUGS.map((slug) => fetchGamesForDateChecked(slug, dateStr)),
  );
  if (results.some((games) => games === null)) {
    return { games: [], available: false };
  }

  const seen = new Set<string>();
  const games: EspnGame[] = [];
  for (const [i, dayGames] of results.entries()) {
    if (!dayGames) continue;
    const slug = SUPER_LEAGUE_SLUGS[i]!;
    for (const g of dayGames) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      if (
        SUPER_LEAGUE_TEAM_IDS.has(Number(g.homeTeam.id)) ||
        SUPER_LEAGUE_TEAM_IDS.has(Number(g.awayTeam.id))
      ) {
        g.leagueSlug = slug;
        games.push(g);
      }
    }
  }
  return { games, available: true };
}

export async function fetchSuperLeagueGamesForDate(dateStr: string): Promise<EspnGame[]> {
  return (await fetchSuperLeagueGamesForDateWithStatus(dateStr)).games;
}

/**
 * Determine which teams won at least one game during the week.
 * Returns a Set of team IDs that won ≥1 game.
 */
export function getTeamsWithWin(games: EspnGame[]): Set<string> {
  const winners = new Set<string>();
  for (const g of games) {
    if (!g.isCompleted || g.homeScore == null || g.awayScore == null) continue;
    if (g.homeScore > g.awayScore) winners.add(g.homeTeam.id);
    else if (g.awayScore > g.homeScore) winners.add(g.awayTeam.id);
  }
  return winners;
}

// ---------------------------------------------------------------------------
// Pick lock helpers
// ---------------------------------------------------------------------------

/**
 * Check whether a specific team's game has already started.
 * Returns true = picks are locked for this team this week.
 *
 * For NHL pools, pass poolCreatedAt so the check covers the full
 * Mon-Sun week rather than just today's live scoreboard.
 */
export async function isPickLocked(
  sport: string,
  teamId: string,
  week?: number,
  poolCreatedAt?: Date,
  initialPeriodStart?: string | null,
): Promise<boolean> {
  let games: EspnGame[];
  if (sport === "nhl" && poolCreatedAt != null && week != null) {
    games = await fetchNhlGamesByWeek(poolCreatedAt, week, 2, initialPeriodStart);
  } else {
    games = await fetchGames(sport, week);
  }
  const game = games.find(g => g.homeTeam.id === teamId || g.awayTeam.id === teamId);
  if (!game) return false;
  return game.hasStarted;
}

/**
 * Check whether the MLB pick deadline has passed for the given pool week.
 */
export function isMlbPickDeadlinePassed(poolCreatedAt: Date, weekNumber: number): boolean {
  return getMlbWeekBounds(poolCreatedAt, weekNumber).deadlinePassed;
}

/**
 * Return map of teamId → true for every team whose game is final this week.
 *
 * For NHL pools, pass poolCreatedAt so the check covers the full
 * Mon-Sun week rather than just today's live scoreboard.
 */
export async function getCompletedGameResults(
  sport: string,
  week?: number,
  poolCreatedAt?: Date,
  initialPeriodStart?: string | null,
): Promise<{ winners: string[]; losers: string[] }> {
  let games: EspnGame[];
  if (sport === "nhl" && poolCreatedAt != null && week != null) {
    games = await fetchNhlGamesByWeek(poolCreatedAt, week, 2, initialPeriodStart);
  } else {
    games = await fetchGames(sport, week);
  }
  const completed = games.filter(g => g.isCompleted);

  const winners: string[] = [];
  const losers: string[] = [];

  for (const g of completed) {
    if (g.homeScore == null || g.awayScore == null) continue;
    if (g.homeScore > g.awayScore) {
      winners.push(g.homeTeam.id);
      losers.push(g.awayTeam.id);
    } else if (g.awayScore > g.homeScore) {
      winners.push(g.awayTeam.id);
      losers.push(g.homeTeam.id);
    }
  }

  return { winners, losers };
}

/**
 * Returns a map of teamId → signed margin for every completed game this week.
 * Positive  = the team won by that many points (e.g. +7 means won by 7).
 * Negative  = the team lost by that many points (e.g. -7 means lost by 7).
 * Teams in games that are not yet final are omitted.
 *
 * For NHL pools, pass poolCreatedAt so the check covers the full
 * Mon-Sun week rather than just today's live scoreboard.
 */
export async function getGameMarginsByTeam(
  sport: string,
  week?: number,
  poolCreatedAt?: Date,
  initialPeriodStart?: string | null,
): Promise<Map<string, number>> {
  let games: EspnGame[];
  if (sport === "nhl" && poolCreatedAt != null && week != null) {
    games = await fetchNhlGamesByWeek(poolCreatedAt, week, 2, initialPeriodStart);
  } else {
    games = await fetchGames(sport, week);
  }
  const marginByTeamId = new Map<string, number>();
  for (const g of games) {
    if (!g.isCompleted || g.homeScore == null || g.awayScore == null) continue;
    const diff = g.homeScore - g.awayScore; // positive → home won
    marginByTeamId.set(g.homeTeam.id, diff);
    marginByTeamId.set(g.awayTeam.id, -diff);
  }
  return marginByTeamId;
}

/**
 * Fetch this week's schedule — used by commissioner panel and pick grid.
 */
export { fetchGames };

// ---------------------------------------------------------------------------
// NFL Division Standings — live division records from ESPN
// https://site.api.espn.com/apis/v2/sports/football/nfl/standings?level=3
// Returns 2 conferences → 4 divisions each → 4 teams each.
// 5-minute in-memory cache with stale-on-error fallback (mirrors wc.ts pattern).
// ---------------------------------------------------------------------------

export interface NflDivisionStandingsTeam {
  id: string;
  displayName: string;
  abbreviation: string;
  logo: string | null;
  wins: number;
  losses: number;
  ties: number;
  winPercent: string;      // e.g. ".824" or "—"
  gamesBehind: string;     // e.g. "-" (leader) or "2"
  pointsFor: number;
  pointsAgainst: number;
  pointDifferential: number;
  playoffSeed: number;
  divisionRecord: string;  // e.g. "4-2-0"
  streak: string;          // e.g. "W3" or "L1"
  clincher: string | null; // "z" division | "x" playoff | "y" conf | "e" eliminated | null
}

export interface NflDivisionStandingsGroup {
  divisionName: string;    // e.g. "AFC East"
  teams: NflDivisionStandingsTeam[];
}

const NFL_STANDINGS_URL = `${ESPN_SITE_API_ORIGIN}/apis/v2/sports/football/nfl/standings?level=3`;
const NFL_STANDINGS_TTL_MS = 5 * 60 * 1000; // 5 min

let _nflStandingsCache: { data: NflDivisionStandingsGroup[]; fetchedAt: number } | null = null;

/**
 * Fetch and cache NFL division standings from ESPN.
 * Teams are sorted by playoff seed (1 = leader).
 * Falls back to stale cache if ESPN is unreachable.
 */
export async function fetchNflDivisionStandings(): Promise<NflDivisionStandingsGroup[]> {
  const now = Date.now();
  if (_nflStandingsCache && now - _nflStandingsCache.fetchedAt < NFL_STANDINGS_TTL_MS) {
    return _nflStandingsCache.data;
  }

  try {
    const res = await espnHttpFetch(NFL_STANDINGS_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`ESPN NFL standings HTTP ${res.status}`);

    const raw = await res.json() as {
      children?: Array<{
        name: string;
        children?: Array<{
          name: string;
          standings?: {
            entries?: Array<{
              team: { id: string; displayName: string; abbreviation: string; logos?: { href: string }[] };
              stats?: Array<{ name: string; displayValue: string; value?: number }>;
            }>;
          };
        }>;
      }>;
    };

    const getStat = (
      stats: Array<{ name: string; displayValue: string; value?: number }> | undefined,
      name: string,
    ) => stats?.find(s => s.name === name);

    const groups: NflDivisionStandingsGroup[] = [];

    for (const conf of raw.children ?? []) {
      for (const div of conf.children ?? []) {
        const entries = div.standings?.entries ?? [];
        const teams: NflDivisionStandingsTeam[] = entries.map(e => {
          const st = e.stats ?? [];
          const clinchRaw = getStat(st, "clincher")?.displayValue ?? "";
          return {
            id: e.team.id,
            displayName: e.team.displayName,
            abbreviation: e.team.abbreviation,
            logo: e.team.logos?.[0]?.href ?? null,
            wins: getStat(st, "wins")?.value ?? 0,
            losses: getStat(st, "losses")?.value ?? 0,
            ties: getStat(st, "ties")?.value ?? 0,
            winPercent: getStat(st, "winPercent")?.displayValue ?? ".000",
            gamesBehind: getStat(st, "gamesBehind")?.displayValue ?? "-",
            pointsFor: getStat(st, "pointsFor")?.value ?? 0,
            pointsAgainst: getStat(st, "pointsAgainst")?.value ?? 0,
            pointDifferential: getStat(st, "pointDifferential")?.value ?? 0,
            playoffSeed: getStat(st, "playoffSeed")?.value ?? 99,
            divisionRecord: getStat(st, "divisionRecord")?.displayValue ?? "0-0-0",
            streak: getStat(st, "streak")?.displayValue ?? "-",
            clincher: clinchRaw.trim() !== "" ? clinchRaw.trim() : null,
          };
        });

        // Sort by playoff seed ascending (ESPN usually returns them pre-sorted, but be safe)
        teams.sort((a, b) => a.playoffSeed - b.playoffSeed);

        groups.push({ divisionName: div.name, teams });
      }
    }

    _nflStandingsCache = { data: groups, fetchedAt: now };
    return groups;
  } catch {
    // Stale-on-error fallback
    if (_nflStandingsCache) return _nflStandingsCache.data;
    return [];
  }
}

export interface NhlDivisionStandingsTeam {
  id: string; displayName: string; abbreviation: string; logo: string | null;
  wins: number; losses: number; otLosses: number; points: number;
}
export interface NhlDivisionStandingsGroup { divisionName: string; teams: NhlDivisionStandingsTeam[]; }
const NHL_STANDINGS_URL = `${ESPN_SITE_API_ORIGIN}/apis/v2/sports/hockey/nhl/standings?level=3`;
const NHL_STANDINGS_TTL_MS = 5 * 60 * 1000;
let _nhlStandingsCache: { data: NhlDivisionStandingsGroup[]; fetchedAt: number } | null = null;

/** Strict NHL standings parser. Invalid feeds fail rather than creating zero-valued results. */
export async function fetchNhlDivisionStandings(): Promise<NhlDivisionStandingsGroup[]> {
  const now = Date.now();
  if (_nhlStandingsCache && now - _nhlStandingsCache.fetchedAt < NHL_STANDINGS_TTL_MS) return _nhlStandingsCache.data;
  const res = await espnHttpFetch(NHL_STANDINGS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`ESPN NHL standings HTTP ${res.status}`);
  const raw = await res.json() as { children?: Array<{ name?: string; children?: Array<{ name?: string; standings?: { entries?: Array<{ team?: { id?: string; displayName?: string; abbreviation?: string; logos?: { href?: string }[] }; stats?: Array<{ name?: string; value?: number }> }> } }> }> };
  if (!Array.isArray(raw.children)) throw new Error("Malformed ESPN NHL standings: missing conferences");
  const expectedDivisions = ["Atlantic", "Metropolitan", "Central", "Pacific"] as const;
  const groups: NhlDivisionStandingsGroup[] = [];
  for (const conf of raw.children) for (const div of conf.children ?? []) {
    if (!div.name || !Array.isArray(div.standings?.entries)) throw new Error("Malformed ESPN NHL standings: missing division entries");
    const divisionName = div.name.replace(/\s+Division$/, "");
    if (!(expectedDivisions as readonly string[]).includes(divisionName)) {
      throw new Error(`Malformed ESPN NHL standings: unexpected division ${div.name}`);
    }
    const teams = div.standings.entries.map((entry) => {
      const team = entry.team; const stats = entry.stats;
      const stat = (name: string) => stats?.find((s) => s.name === name)?.value;
      if (!team?.id || !team.displayName || !team.abbreviation || !stats) throw new Error("Malformed ESPN NHL standings: missing team");
      const wins = stat("wins"), losses = stat("losses"), otLosses = stat("otLosses"), points = stat("points");
      if (![wins, losses, otLosses, points].every((v) => typeof v === "number" && Number.isFinite(v))) throw new Error(`Malformed ESPN NHL standings values for ${team.displayName}`);
      return { id: team.id, displayName: team.displayName, abbreviation: team.abbreviation, logo: team.logos?.[0]?.href ?? null, wins: wins!, losses: losses!, otLosses: otLosses!, points: points! };
    }).sort((a, b) => b.points - a.points);
    groups.push({ divisionName, teams });
  }
  if (
    groups.length !== 4
    || new Set(groups.map((group) => group.divisionName)).size !== 4
    || groups.some((group) => group.teams.length !== 8)
  ) {
    throw new Error("Malformed ESPN NHL standings: expected four divisions of eight");
  }
  const ordered = expectedDivisions.map((name) => groups.find((group) => group.divisionName === name)!);
  _nhlStandingsCache = { data: ordered, fetchedAt: now };
  return ordered;
}

// ---------------------------------------------------------------------------
// NFL Week 18 tiebreaker stats
// ---------------------------------------------------------------------------

const NFL_SUMMARY_BASE = `${ESPN_SITE_API_ORIGIN}/apis/site/v2/sports/football/nfl/summary`;

/**
 * Fetch combined passing + rushing yards across multiple completed NFL games.
 * Calls the ESPN summary (boxscore) endpoint for each game ID in parallel and
 * sums both teams' stats. Returns null if ESPN data is unavailable for all
 * games (soft failure — caller should skip writing actuals).
 */
export async function fetchNflWeek18TiebreakerStats(
  gameIds: string[]
): Promise<{ actualPassingYards: number; actualRushingYards: number } | null> {
  if (gameIds.length === 0) return null;

  const results = await Promise.allSettled(
    gameIds.map(async (id) => {
      const res = await espnHttpFetch(`${NFL_SUMMARY_BASE}?event=${id}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      return (await res.json()) as {
        boxscore?: {
          teams?: Array<{
            statistics?: Array<{ name: string; displayValue: string }>;
          }>;
        };
      };
    })
  );

  let totalPassing = 0;
  let totalRushing = 0;
  let passingFound = false;
  let rushingFound = false;

  for (const result of results) {
    if (result.status !== "fulfilled" || !result.value) continue;
    const teams = result.value.boxscore?.teams ?? [];
    for (const team of teams) {
      // Accumulate one passing value per team to avoid double-counting when ESPN
      // returns both "passingYards" and "netPassingYards" in the same team object.
      // Prefer "netPassingYards" (passing yards minus sack yards, the standard NFL
      // tiebreaker figure); fall back to "passingYards" only when net is absent.
      let teamPassing: number | null = null;
      let teamRushing: number | null = null;
      for (const stat of team.statistics ?? []) {
        if (stat.name === "netPassingYards") {
          const v = parseInt(stat.displayValue, 10);
          if (!isNaN(v)) teamPassing = v;
        } else if (stat.name === "passingYards" && teamPassing === null) {
          const v = parseInt(stat.displayValue, 10);
          if (!isNaN(v)) teamPassing = v;
        }
        if (stat.name === "rushingYards") {
          const v = parseInt(stat.displayValue, 10);
          if (!isNaN(v)) teamRushing = v;
        }
      }
      if (teamPassing !== null) { totalPassing += teamPassing; passingFound = true; }
      if (teamRushing !== null) { totalRushing += teamRushing; rushingFound = true; }
    }
  }

  if (!passingFound && !rushingFound) return null;
  return {
    actualPassingYards: passingFound ? totalPassing : 0,
    actualRushingYards: rushingFound ? totalRushing : 0,
  };
}

/**
 * Weekly bonus tiebreakers require a complete two-team box score before
 * storing an irreversible combined-yardage actual.
 */
export async function fetchNflWeeklyTiebreakerActual(
  gameId: string,
): Promise<number | null> {
  const response = await espnHttpFetch(`${NFL_SUMMARY_BASE}?event=${gameId}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    boxscore?: {
      teams?: Array<{
        statistics?: Array<{ name: string; displayValue: string }>;
      }>;
    };
  };
  return parseNflWeeklyTiebreakerActual(payload.boxscore?.teams ?? []);
}
