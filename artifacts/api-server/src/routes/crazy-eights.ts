import { Router } from "express";
import { db } from "@workspace/db";
import { pickemPicksTable, poolsTable, entriesTable, usersTable, sandboxGameScoresTable, crazyEightsPeriodResultsTable } from "@workspace/db";
import { eq, and, or, sql, inArray, gte, lte, desc } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import {
  fetchGamesForDate,
  getTodayEtDate,
  getNhlWeekBounds,
  fetchNhlGamesByWeek,
  NHL_SANDBOX_ANCHOR,
  getNbaWeekendBounds,
  NBA_SANDBOX_ANCHOR,
  mapCalendarEtToMlbSandboxDay,
  getMlbWeekBounds,
  MLB_SANDBOX_ANCHOR,
  fetchMlbWeekGames,
  formatCalendarDateEt,
  EspnGame,
} from "../lib/espn";
import { getNbaAtsSlateBoundsForPool } from "../lib/nba-ats-period";
import { fetchNhlTiebreakerStats } from "../lib/nhl-stats";
import { resolveNhlWeeklyTiebreakerActuals } from "../lib/nhl-pickem-week-tiebreaker";
import { fetchNbaTiebreakerStats } from "../lib/nba-stats";
import { fetchSingleGameStrikeouts } from "../lib/mlb-stats";
import { resolveSequentialTiebreaker } from "../lib/tiebreaker";
import { toTiebreakerMatchupPayload } from "../lib/tiebreaker-matchup";
import {
  formatNbaPointsTiebreakerColumnHeader,
  formatNhlSogTiebreakerColumnHeader,
} from "../lib/nhl-tiebreaker-standings";
import { getMlbWeeklyInitialPeriodStart, isMlbWeeklyPreStart } from "../lib/mlb-weekly-period";
import { decideCrazyEightsSubmission } from "../lib/crazy-eights-submission";
import {
  MULTIPLIER_MAX_PICKS,
  validateMultiplierChunkSubmit,
} from "../lib/crazy-eights-multiplier-submit";
import { isRecurringNhlOrNbaCrazyEights } from "../lib/crazy-eights-recurring-policy";
import {
  crazyEightsPeriodDisplayLabel,
  listCrazyEightsPeriods,
  resolveCrazyEightsPeriod,
  type CrazyEightsPeriodPool,
} from "../lib/crazy-eights-periods";
import {
  nhlSaturdaySevenPmLockActive,
  nhlSaturdaySevenPmLockInstant,
  nhlWeekendPoolOpponentPickRevealed,
  nhlWeekendPoolTiebreakerGuessRevealed,
} from "../lib/nhl-slate-reveal";
import {
  nbaSaturdaySixPmLockActive,
  nbaSaturdaySixPmLockInstant,
  nbaWeekendPoolTiebreakerGuessRevealed,
} from "../lib/nba-slate-reveal";
import {
  buildConfidenceTeamPickConfirmationItems,
  deliverPickConfirmation,
  insertPickConfirmation,
  makePickConfirmation,
} from "../lib/pick-confirmation";
import { isCrazyEightsFamilyPoolType, isFastBreakMultiplierPool } from "../lib/fast-break-pool";
import { decimalOddsForTeam, loadNbaMoneylines } from "../lib/nba-ml-odds";
import { crazyEightsCorrectPickPoints } from "../lib/crazy-eights-scoring";
import { crazyEightsGridPickRevealed } from "../lib/crazy-eights-grid-reveal";
import {
  buildCrazyEightsCommissionerBalanceSheet,
  isCrazyEightsCommissionerBalancesPool,
  patchCrazyEightsCommissionerLedger,
} from "../lib/crazy-eights-commissioner-balances";

const router = Router({ mergeParams: true });

/** UI calendar day + anchor calendar day (sandbox stores picks on anchor day). */
function mlbHighHeatPickGameDates(uiDateEt: string, weekNumber: number, sandbox: boolean): string[] {
  if (!sandbox) return [uiDateEt];
  const anchor = mapCalendarEtToMlbSandboxDay(uiDateEt, weekNumber);
  return anchor === uiDateEt ? [uiDateEt] : [uiDateEt, anchor];
}

router.get("/period-results", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable)
    .where(eq(poolsTable.id, poolId))
    .limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  const [entry] = await db.select({ id: entriesTable.id }).from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const results = await db.select().from(crazyEightsPeriodResultsTable)
    .where(eq(crazyEightsPeriodResultsTable.poolId, poolId))
    .orderBy(desc(crazyEightsPeriodResultsTable.resolvedAt));

  const userIds = [...new Set(results.flatMap((result) =>
    result.groups.flatMap((group) => group.userIds),
  ))];
  const users = userIds.length > 0
    ? await db.select({
      id: usersTable.id,
      username: usersTable.username,
      displayName: usersTable.displayName,
    }).from(usersTable).where(inArray(usersTable.id, userIds))
    : [];
  const nameByUserId = new Map(users.map((user) => [
    user.id,
    user.displayName ?? user.username,
  ]));

  const periodPool = toCrazyEightsPeriodPool(pool);
  res.json(results.map((result) => ({
    week: result.week,
    periodLabel: crazyEightsPeriodDisplayLabel(periodPool, result.week),
    resolvedAt: result.resolvedAt,
    reason: result.reason,
    groups: result.groups.map((group) => ({
      position: group.position,
      prize: group.prize,
      players: group.userIds.map((playerUserId) => ({
        userId: playerUserId,
        username: nameByUserId.get(playerUserId) ?? "Unknown player",
      })),
    })),
  })));
});

function toCrazyEightsPeriodPool(pool: typeof poolsTable.$inferSelect): CrazyEightsPeriodPool {
  return {
    sport: pool.sport as string,
    poolType: pool.poolType as string,
    isRecurring: pool.isRecurring,
    sandboxMode: pool.sandboxMode,
    createdAt: pool.createdAt instanceof Date ? pool.createdAt : new Date(pool.createdAt),
    currentWeek: pool.currentWeek,
    initialPeriodStart: pool.initialPeriodStart,
  };
}

function parseCrazyEightsPeriodStart(
  pool: typeof poolsTable.$inferSelect,
  raw: unknown,
): ReturnType<typeof resolveCrazyEightsPeriod> | null | undefined {
  if (raw == null || raw === "") return undefined;
  const periodStart = String(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)) return null;
  return resolveCrazyEightsPeriod(toCrazyEightsPeriodPool(pool), periodStart);
}

// GET /api/pools/:poolId/crazy-eights/periods — recurring NHL / NBA weekend history
router.get("/periods", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if (!isRecurringNhlOrNbaCrazyEights(pool)) {
    res.status(400).json({ error: "Period history is only available for recurring NHL and NBA Crazy 8s pools" });
    return;
  }

  const [entry] = await db.select({ id: entriesTable.id }).from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const payload = await listCrazyEightsPeriods(poolId, toCrazyEightsPeriodPool(pool));
  res.json(payload);
});

// ── NHL helper ────────────────────────────────────────────────────────────────

async function getNhlWeekendSlate(
  pool: typeof poolsTable.$inferSelect,
  weekNumber = pool.currentWeek,
): Promise<{
  games: EspnGame[];
  satDate: string;
  sunDate: string;
  gameDates: Map<string, string>;
}> {
  // Sandbox mode: use the fixed NHL_SANDBOX_ANCHOR so Week N always maps to the
  // 2025-26 season opener regardless of when the pool was actually created.
  const isSandbox = (pool as any).sandboxMode as boolean;
  const anchor = isSandbox ? NHL_SANDBOX_ANCHOR : pool.createdAt;
  const { days } = getNhlWeekBounds(
    anchor,
    weekNumber,
    isSandbox ? null : pool.initialPeriodStart,
  );
  const satDate = days.find(day => new Date(`${day}T00:00:00Z`).getUTCDay() === 6);
  const sunDate = days.find(day => new Date(`${day}T00:00:00Z`).getUTCDay() === 0);
  if (!satDate || !sunDate) throw new Error("NHL weekend bounds must contain Saturday and Sunday");
  const satEspn = satDate.replace(/-/g, "");
  const sunEspn = sunDate.replace(/-/g, "");
  const [satGames, sunGames] = await Promise.all([
    fetchGamesForDate("nhl", satEspn, pool.isPreseason ? 1 : 2),
    fetchGamesForDate("nhl", sunEspn, pool.isPreseason ? 1 : 2),
  ]);
  const seen = new Set<string>();
  const games: EspnGame[] = [];
  // Map each game to the ET slate day it was fetched under. ESPN's date-scoped
  // scoreboard buckets games by ET day, so this — NOT a UTC slice of game.date —
  // is the day the rest of the weekend pipeline (grid/picks/grading/resolution)
  // queries by. Sunday-evening ET games are Monday in UTC and would silently
  // fall out of every weekend-window query if we sliced game.date directly.
  const gameDates = new Map<string, string>();
  for (const g of satGames) {
    if (!seen.has(g.id)) { seen.add(g.id); games.push(g); gameDates.set(g.id, satDate); }
  }
  for (const g of sunGames) {
    if (!seen.has(g.id)) { seen.add(g.id); games.push(g); gameDates.set(g.id, sunDate); }
  }
  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return { games, satDate, sunDate, gameDates };
}

// ── NBA helper ────────────────────────────────────────────────────────────────

async function getNbaWeekendSlate(
  pool: typeof poolsTable.$inferSelect,
  weekNumber = pool.currentWeek,
): Promise<{
  games: EspnGame[];
  friDate: string;
  satDate: string;
  sunDate: string;
  gameDates: Map<string, string>;
}> {
  const isSandbox = (pool as any).sandboxMode as boolean;
  const { espnDates, days } = getNbaAtsSlateBoundsForPool(
    {
      sport: pool.sport as string,
      poolType: pool.poolType as string,
      initialPeriodStart: pool.initialPeriodStart,
      createdAt: pool.createdAt instanceof Date ? pool.createdAt : new Date(pool.createdAt),
      sandboxMode: isSandbox,
      currentWeek: pool.currentWeek,
    },
    weekNumber,
  );
  const [friDate, satDate, sunDate] = days;
  const results = await Promise.all(espnDates.map((d) => fetchGamesForDate("nba", d)));
  const seen = new Set<string>();
  const games: EspnGame[] = [];
  // Map each game to the ET slate day it was fetched under. ESPN's date-scoped
  // scoreboard buckets games by ET day, so this — NOT a UTC slice of game.date —
  // is the day the rest of the weekend pipeline (grid/picks/grading) queries by.
  const gameDates = new Map<string, string>();
  results.forEach((dayGames, i) => {
    for (const g of dayGames) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        games.push(g);
        gameDates.set(g.id, days[i]);
      }
    }
  });
  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return { games, friDate, satDate, sunDate, gameDates };
}

function toSlateShape(g: EspnGame) {
  return {
    id: g.id,
    startTime: g.date,
    status: g.status,
    awayTeam: { id: g.awayTeam.id, abbreviation: g.awayTeam.abbreviation, name: g.awayTeam.displayName, logoUrl: g.awayTeam.logo ?? null },
    homeTeam: { id: g.homeTeam.id, abbreviation: g.homeTeam.abbreviation, name: g.homeTeam.displayName, logoUrl: g.homeTeam.logo ?? null },
    awayScore: g.awayScore ?? null,
    homeScore: g.homeScore ?? null,
  };
}

function isCrazyEightsGameStarted(game: EspnGame, nowMs = Date.now()): boolean {
  const startMs = new Date(game.date).getTime();
  return game.status === "in_progress" || game.status === "final"
    || (Number.isFinite(startMs) && startMs <= nowMs);
}

// ── GET /api/pools/:poolId/crazy-eights/slate ─────────────────────────────────
// Returns the correct slate for the pool's current period:
//   NHL → combined Saturday + Sunday games for pool.currentWeek
//   MLB → today's MLB games

router.get("/slate", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  const periodResolved = isRecurringNhlOrNbaCrazyEights(pool)
    ? parseCrazyEightsPeriodStart(pool, req.query.periodStart)
    : undefined;
  if (req.query.periodStart != null && req.query.periodStart !== "" && isRecurringNhlOrNbaCrazyEights(pool)) {
    if (periodResolved === null) {
      res.status(400).json({ error: "periodStart must be YYYY-MM-DD" });
      return;
    }
    if (!periodResolved) {
      res.status(404).json({ error: "Period not found" });
      return;
    }
  }

  const slateWeek = periodResolved?.weekNumber ?? pool.currentWeek;
  const viewingPastPeriod = periodResolved?.viewingPastPeriod ?? false;

  const [entry] = await db.select().from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, req.user!.id)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  if (pool.sport === "mlb" && !pool.isActive) {
    res.status(410).json({ error: "This High Heat pool has ended", poolEnded: true });
    return;
  }
  if (isMlbWeeklyPreStart(pool)) {
    const startsAt = getMlbWeeklyInitialPeriodStart(pool);
    res.json({ sport: "mlb", gameDate: startsAt, poolNotStarted: true, startsAt, games: [], tiebreakerGame: null });
    return;
  }

  if (pool.sport === "nhl") {
    const isSandbox = (pool as any).sandboxMode as boolean;
    const { games, satDate, sunDate } = await getNhlWeekendSlate(pool, slateWeek);

    // Load sandbox scores so graded cards display final results
    const sandboxScores = new Map<string, { homeScore: number; awayScore: number }>();
    if (isSandbox) {
      const rows = await db.select().from(sandboxGameScoresTable)
        .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, slateWeek)));
      for (const r of rows) sandboxScores.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
    }

    const [sy, sm, sd] = satDate.split("-").map(Number);
    const [ny, nm, nd] = sunDate.split("-").map(Number);
    const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
    const weekLabel = `${fmt.format(new Date(Date.UTC(sy, sm - 1, sd)))} – ${fmt.format(new Date(Date.UTC(ny, nm - 1, nd)))}`;
    const poolLockAt = isSandbox
      ? null
      : nhlSaturdaySevenPmLockInstant(games.map((g) => g.date), satDate);
    res.json({
      sport: "nhl",
      week: slateWeek,
      weekLabel,
      satDate,
      sunDate,
      sandboxMode: isSandbox,
      viewingPastPeriod,
      deadline: poolLockAt?.toISOString() ?? null,
      deadlinePassed: poolLockAt ? Date.now() >= poolLockAt.getTime() : false,
      games: games.map(g => {
        const sbScore = isSandbox ? sandboxScores.get(g.id) : undefined;
        return {
          ...toSlateShape(g),
          homeScore: isSandbox ? (sbScore?.homeScore ?? null) : (g.homeScore ?? null),
          awayScore: isSandbox ? (sbScore?.awayScore ?? null) : (g.awayScore ?? null),
          status: isSandbox ? (sbScore ? "final" : "scheduled") : g.status,
        };
      }),
    });
    return;
  }

  if (pool.sport === "nba") {
    const isSandbox = (pool as any).sandboxMode as boolean;
    const isMultiplier = isFastBreakMultiplierPool(pool);
    const { games, friDate, satDate, sunDate } = await getNbaWeekendSlate(pool, slateWeek);

    // Load sandbox scores so graded cards display final results
    const sandboxScores = new Map<string, { homeScore: number; awayScore: number }>();
    if (isSandbox) {
      const rows = await db.select().from(sandboxGameScoresTable)
        .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, slateWeek)));
      for (const r of rows) sandboxScores.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
    }

    const moneylines = isMultiplier
      ? await loadNbaMoneylines({
          poolId,
          week: slateWeek,
          sandboxMode: isSandbox,
          games: games.map((g) => ({
            id: g.id,
            homeTeamId: g.homeTeam.id,
            awayTeamId: g.awayTeam.id,
          })),
        })
      : null;
    const linesReadyCount = isMultiplier
      ? games.filter((g) => moneylines?.has(g.id)).length
      : undefined;

    const [fy, fm, fd] = friDate.split("-").map(Number);
    const [ny, nm, nd] = sunDate.split("-").map(Number);
    const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
    const weekLabel = `${fmt.format(new Date(Date.UTC(fy, fm - 1, fd)))} – ${fmt.format(new Date(Date.UTC(ny, nm - 1, nd)))}`;
    const poolLockAt = isSandbox || isMultiplier
      ? null
      : nbaSaturdaySixPmLockInstant(games.map((g) => g.date), satDate);
    // Multiplier: each game locks at tip-off; "no lined games open right now" is not a weekend lock.
    const deadlinePassed = isMultiplier
      ? false
      : poolLockAt ? Date.now() >= poolLockAt.getTime() : false;
    res.json({
      sport: "nba",
      week: slateWeek,
      weekLabel,
      friDate,
      satDate,
      sunDate,
      sandboxMode: isSandbox,
      viewingPastPeriod,
      deadline: poolLockAt?.toISOString() ?? null,
      deadlinePassed,
      ...(isMultiplier ? { linesReadyCount, maxPicks: MULTIPLIER_MAX_PICKS } : {}),
      games: games.map(g => {
        const sbScore = isSandbox ? sandboxScores.get(g.id) : undefined;
        const ml = moneylines?.get(g.id);
        return {
          ...toSlateShape(g),
          homeScore: isSandbox ? (sbScore?.homeScore ?? null) : (g.homeScore ?? null),
          awayScore: isSandbox ? (sbScore?.awayScore ?? null) : (g.awayScore ?? null),
          status: isSandbox ? (sbScore ? "final" : "scheduled") : g.status,
          ...(ml
            ? {
                homeDecimalOdds: ml.homeDecimalOdds,
                awayDecimalOdds: ml.awayDecimalOdds,
                hasMoneyline: true,
              }
            : isMultiplier
              ? { hasMoneyline: false }
              : {}),
        };
      }),
    });
    return;
  }

  // MLB: today's slate (sandbox maps today → anchor week day)
  const isSandboxMlb = (pool as any).sandboxMode as boolean;
  const todayEt = getTodayEtDate();
  const slateDayEt = isSandboxMlb
    ? mapCalendarEtToMlbSandboxDay(todayEt, slateWeek)
    : todayEt;
  const games = await fetchGamesForDate("mlb", slateDayEt.replace(/-/g, ""));
  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const sandboxScores = new Map<string, { homeScore: number; awayScore: number }>();
  if (isSandboxMlb) {
    const rows = await db.select().from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, slateWeek)));
    for (const r of rows) sandboxScores.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
  }

  const lastGame = games.at(-1);
  res.json({
    sport: "mlb",
    gameDate: todayEt,
    simulatedGameDate: isSandboxMlb ? slateDayEt : undefined,
    sandboxMode: isSandboxMlb,
    games: games.map(g => {
      const sbScore = isSandboxMlb ? sandboxScores.get(g.id) : undefined;
      return {
        ...toSlateShape(g),
        homeScore: isSandboxMlb ? (sbScore?.homeScore ?? null) : (g.homeScore ?? null),
        awayScore: isSandboxMlb ? (sbScore?.awayScore ?? null) : (g.awayScore ?? null),
        status: isSandboxMlb ? (sbScore ? "final" : "scheduled") : g.status,
        awayPitcher: g.awayStartingPitcher ?? null,
        homePitcher: g.homeStartingPitcher ?? null,
      };
    }),
    tiebreakerGame: lastGame ? {
      awayTeam: { abbreviation: lastGame.awayTeam.abbreviation, name: lastGame.awayTeam.displayName },
      homeTeam: { abbreviation: lastGame.homeTeam.abbreviation, name: lastGame.homeTeam.displayName },
      startTime: lastGame.date,
    } : null,
  });
});

// ── GET /api/pools/:poolId/crazy-eights/grid?date=YYYY-MM-DD ─────────────────
// MLB:  date = the day to display
// NHL:  date = Saturday of the weekend to display (Sunday auto-derived)
// Omit date for NHL sandbox pools — backend resolves the anchor Saturday automatically.

router.get("/grid", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const rawDate = String(req.query.date ?? "");

  // If a date was provided, validate it eagerly before hitting the DB
  if (rawDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    res.status(400).json({ error: "date must be YYYY-MM-DD" });
    return;
  }

  let date = rawDate;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  let gridWeek: number | null = null;
  let viewingPastPeriod = false;
  if (isRecurringNhlOrNbaCrazyEights(pool)) {
    const periodResolved = req.query.periodStart != null && req.query.periodStart !== ""
      ? parseCrazyEightsPeriodStart(pool, req.query.periodStart)
      : resolveCrazyEightsPeriod(toCrazyEightsPeriodPool(pool), undefined);
    if (req.query.periodStart != null && req.query.periodStart !== "") {
      if (periodResolved === null) {
        res.status(400).json({ error: "periodStart must be YYYY-MM-DD" });
        return;
      }
      if (!periodResolved) {
        res.status(404).json({ error: "Period not found" });
        return;
      }
    }
    if (periodResolved) {
      date = periodResolved.anchorDate;
      gridWeek = periodResolved.weekNumber;
      viewingPastPeriod = periodResolved.viewingPastPeriod;
    }
  }

  // Resolve missing date: NHL sandbox → anchor Saturday for pool.currentWeek; else today
  if (!date) {
    if (pool.sport === "nhl" && (pool as any).sandboxMode) {
      const { days } = getNhlWeekBounds(NHL_SANDBOX_ANCHOR, pool.currentWeek);
      date = days[0]; // index 0 = Saturday (filtered array: Sat=0, Sun=1)
    } else if (pool.sport === "nba" && (pool as any).sandboxMode) {
      const { days } = getNbaWeekendBounds(NBA_SANDBOX_ANCHOR, pool.currentWeek);
      date = days[0]; // index 0 = Friday (filtered array: Fri=0, Sat=1, Sun=2)
    } else if (pool.sport === "mlb" && (pool as any).sandboxMode) {
      date = getTodayEtDate();
    } else {
      date = getTodayEtDate();
    }
  }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }
  if (isMlbWeeklyPreStart(pool)) {
    const startsAt = getMlbWeeklyInitialPeriodStart(pool);
    res.json({ date: startsAt, dateLabel: startsAt, poolNotStarted: true, startsAt, games: [], players: [] });
    return;
  }

  if (pool.sport === "nhl") {
    // date = Saturday anchor; derive Sunday = Saturday + 1
    const [sy, sm, sd] = date.split("-").map(Number);
    const satDt = new Date(Date.UTC(sy, sm - 1, sd));
    const sunDt = new Date(satDt.getTime() + 24 * 60 * 60 * 1000);
    const sunDate = sunDt.toISOString().slice(0, 10);
    const satEspn = date.replace(/-/g, "");
    const sunEspn = sunDate.replace(/-/g, "");

    const [satGames, sunGames, allPicks] = await Promise.all([
      fetchGamesForDate("nhl", satEspn, pool.isPreseason ? 1 : 2),
      fetchGamesForDate("nhl", sunEspn, pool.isPreseason ? 1 : 2),
      db.select({
        userId: pickemPicksTable.userId,
        username: usersTable.username,
        displayName: usersTable.displayName,
        gameId: pickemPicksTable.gameId,
        gameDate: pickemPicksTable.gameDate,
        pickedTeamId: pickemPicksTable.pickedTeamId,
        pickedTeamName: pickemPicksTable.pickedTeamName,
        confidencePoints: (pickemPicksTable as any).confidencePoints,
        result: pickemPicksTable.result,
      })
        .from(pickemPicksTable)
        .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          inArray(pickemPicksTable.gameDate, [date, sunDate]),
          ...(gridWeek != null ? [eq(pickemPicksTable.week, gridWeek)] : []),
        )),
    ]);

    const seen = new Set<string>();
    const games: EspnGame[] = [];
    for (const g of [...satGames, ...sunGames]) {
      if (!seen.has(g.id)) { seen.add(g.id); games.push(g); }
    }
    games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const gameMap = new Map(games.map(g => [g.id, g]));
    const nhlWeekendSlateIsos = games.map((g) => g.date);

    const userMap = new Map<number, {
      userId: number; username: string; displayName: string | null;
      picks: Map<string, { pickedTeamId: string | null; pickedTeamName: string | null; pickedTeamLogoUrl: string | null; confidencePoints: number | null; result: string | null }>;
    }>();

    for (const pick of allPicks) {
      if (!userMap.has(pick.userId)) {
        userMap.set(pick.userId, { userId: pick.userId, username: pick.username, displayName: pick.displayName ?? null, picks: new Map() });
      }
      const game = gameMap.get(pick.gameId);
      const revealed = crazyEightsGridPickRevealed({
        isOwnPick: pick.userId === userId,
        sandboxMode: pool.sandboxMode ?? false,
        result: pick.result ?? null,
        game,
        poolType: pool.poolType as string,
        nhlWeekendSlateIsos,
        nhlSaturdayEt: date,
      });
      const pickedIsHome = game ? pick.pickedTeamId === game.homeTeam.id : false;
      userMap.get(pick.userId)!.picks.set(pick.gameId, {
        pickedTeamId: revealed ? pick.pickedTeamId : null,
        pickedTeamName: revealed ? pick.pickedTeamName : null,
        pickedTeamLogoUrl: revealed && game ? (pickedIsHome ? game.homeTeam.logo : game.awayTeam.logo) ?? null : null,
        confidencePoints: revealed ? ((pick as any).confidencePoints ?? null) : null,
        result: pick.result ?? null,
      });
    }

    const fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const dateLabel = `${fmt.format(satDt)} – ${fmt.format(sunDt)}`;

    const memberTiebreakers = await db
      .select({
        userId: entriesTable.userId,
        tiebreakerShotsOnGoal: entriesTable.tiebreakerShotsOnGoal,
        tiebreakerPenaltyMinutes: entriesTable.tiebreakerPenaltyMinutes,
      })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, poolId));
    const tbByUser = new Map(memberTiebreakers.map((row) => [row.userId, row]));

    const nhlPeriodAnchor = pool.sandboxMode ? NHL_SANDBOX_ANCHOR : pool.createdAt;
    let nhlTbWeekNumber = gridWeek;
    if (nhlTbWeekNumber == null) {
      for (let w = 1; w <= pool.currentWeek; w++) {
        const bounds = getNhlWeekBounds(
          nhlPeriodAnchor,
          w,
          pool.sandboxMode ? null : pool.initialPeriodStart,
        );
        if (bounds.days[0] === date) {
          nhlTbWeekNumber = w;
          break;
        }
      }
      nhlTbWeekNumber ??= pool.currentWeek;
    }
    const anchorDays = getNhlWeekBounds(
      nhlPeriodAnchor,
      nhlTbWeekNumber,
      pool.sandboxMode ? null : pool.initialPeriodStart,
    ).days;
    const pickRows = allPicks.map((p) => ({ gameId: p.gameId, gameDate: p.gameDate }));
    const tbResolved = await resolveNhlWeeklyTiebreakerActuals({
      poolId,
      weekNumber: nhlTbWeekNumber,
      sandboxMode: !!(pool as any).sandboxMode,
      isPreseason: !!pool.isPreseason,
      currentWeek: pool.currentWeek,
      viewingPastWeek: viewingPastPeriod || nhlTbWeekNumber < pool.currentWeek,
      anchorDays,
      pickRows,
      slateGames: games,
      sundayEtFallback: sunDate,
    });
    const lastGame = tbResolved.tiebreakerGame;
    const tiebreakerActualShotsOnGoal = tbResolved.tiebreakerActualShotsOnGoal;
    let tiebreakerColumnHeader: string | undefined;
    if (lastGame) {
      tiebreakerColumnHeader = formatNhlSogTiebreakerColumnHeader(
        lastGame.awayTeam.abbreviation,
        lastGame.homeTeam.abbreviation,
        tiebreakerActualShotsOnGoal,
      );
    }

    res.json({
      date,
      dateLabel,
      viewingPastPeriod,
      tiebreakerColumnHeader,
      tiebreakerActualShotsOnGoal,
      tiebreakerMatchup: lastGame ? toTiebreakerMatchupPayload(lastGame) : undefined,
      games: games.map(g => ({
        id: g.id,
        awayTeam: { id: g.awayTeam.id, abbreviation: g.awayTeam.abbreviation, name: g.awayTeam.displayName, logoUrl: g.awayTeam.logo ?? null },
        homeTeam: { id: g.homeTeam.id, abbreviation: g.homeTeam.abbreviation, name: g.homeTeam.displayName, logoUrl: g.homeTeam.logo ?? null },
        startTime: g.date,
        status: g.status,
        awayScore: g.awayScore ?? null,
        homeScore: g.homeScore ?? null,
      })),
      players: Array.from(userMap.values()).map(u => {
        const sogGuess = tbByUser.get(u.userId)?.tiebreakerShotsOnGoal ?? null;
        const pimGuess = tbByUser.get(u.userId)?.tiebreakerPenaltyMinutes ?? null;
        const tbRevealed = nhlWeekendPoolTiebreakerGuessRevealed({
          pool: { sport: "nhl", poolType: pool.poolType as string, pickFrequency: pool.pickFrequency ?? "weekly", sandboxMode: pool.sandboxMode, isActive: pool.isActive },
          requesterUserId: userId,
          rowUserId: u.userId,
          slateGameStartIsos: nhlWeekendSlateIsos,
          saturdayEtFallback: date,
          actualsKnown: tiebreakerActualShotsOnGoal != null,
        });
        return {
          userId: u.userId,
          username: u.username,
          displayName: u.displayName,
          picks: Object.fromEntries(u.picks.entries()),
          tiebreakerShotsOnGoalGuess: tbRevealed ? sogGuess : null,
          tiebreakerPenaltyMinutesGuess: tbRevealed ? pimGuess : null,
        };
      }),
    });
    return;
  }

  if (pool.sport === "nba") {
    const isMultiplier = isFastBreakMultiplierPool(pool);
    // date = Friday anchor; derive Saturday = +1, Sunday = +2
    const [fy, fm, fd] = date.split("-").map(Number);
    const friDt = new Date(Date.UTC(fy, fm - 1, fd));
    const satDt = new Date(friDt.getTime() + 24 * 60 * 60 * 1000);
    const sunDt = new Date(friDt.getTime() + 2 * 24 * 60 * 60 * 1000);
    const satDate = satDt.toISOString().slice(0, 10);
    const sunDate = sunDt.toISOString().slice(0, 10);
    const weekendDates = [date, satDate, sunDate];
    const espnDatesNba = weekendDates.map(d => d.replace(/-/g, ""));

    const [gameArrays, allPicks] = await Promise.all([
      Promise.all(espnDatesNba.map(d => fetchGamesForDate("nba", d))),
      db.select({
        userId: pickemPicksTable.userId,
        username: usersTable.username,
        displayName: usersTable.displayName,
        gameId: pickemPicksTable.gameId,
        pickedTeamId: pickemPicksTable.pickedTeamId,
        pickedTeamName: pickemPicksTable.pickedTeamName,
        confidencePoints: (pickemPicksTable as any).confidencePoints,
        lockedDecimalOdds: pickemPicksTable.lockedDecimalOdds,
        result: pickemPicksTable.result,
      })
        .from(pickemPicksTable)
        .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          inArray(pickemPicksTable.gameDate, weekendDates),
          ...(gridWeek != null ? [eq(pickemPicksTable.week, gridWeek)] : []),
        )),
    ]);

    const seen = new Set<string>();
    const games: EspnGame[] = [];
    for (const g of gameArrays.flat()) {
      if (!seen.has(g.id)) { seen.add(g.id); games.push(g); }
    }
    games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const gameMap = new Map(games.map(g => [g.id, g]));
    const nbaWeekendSlateIsos = games.map((g) => g.date);

    const userMap = new Map<number, {
      userId: number; username: string; displayName: string | null;
      picks: Map<string, { pickedTeamId: string | null; pickedTeamName: string | null; pickedTeamLogoUrl: string | null; confidencePoints: number | null; lockedDecimalOdds: number | null; result: string | null }>;
    }>();

    for (const pick of allPicks) {
      if (!userMap.has(pick.userId)) {
        userMap.set(pick.userId, { userId: pick.userId, username: pick.username, displayName: pick.displayName ?? null, picks: new Map() });
      }
      const game = gameMap.get(pick.gameId);
      const revealed = crazyEightsGridPickRevealed({
        isOwnPick: pick.userId === userId,
        sandboxMode: pool.sandboxMode ?? false,
        result: pick.result ?? null,
        game,
        poolType: pool.poolType ?? undefined,
        nbaWeekendSlateIsos,
        nbaSaturdayEt: satDate,
      });
      const pickedIsHome = game ? pick.pickedTeamId === game.homeTeam.id : false;
      userMap.get(pick.userId)!.picks.set(pick.gameId, {
        pickedTeamId: revealed ? pick.pickedTeamId : null,
        pickedTeamName: revealed ? pick.pickedTeamName : null,
        pickedTeamLogoUrl: revealed && game ? (pickedIsHome ? game.homeTeam.logo : game.awayTeam.logo) ?? null : null,
        confidencePoints: revealed ? ((pick as any).confidencePoints ?? null) : null,
        lockedDecimalOdds:
          revealed && isMultiplier
            ? (pick as { lockedDecimalOdds?: number | null }).lockedDecimalOdds ?? null
            : null,
        result: pick.result ?? null,
      });
    }

    const fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const dateLabel = `${fmt.format(friDt)} – ${fmt.format(sunDt)}`;

    const lastGame = games.at(-1) ?? null;
    let tiebreakerActualPoints: number | null = null;
    let tiebreakerColumnHeader: string | undefined;
    const tbByUser = new Map<number, { tiebreakerPoints: number | null }>();
    if (!isMultiplier) {
      const memberTiebreakers = await db
        .select({
          userId: entriesTable.userId,
          tiebreakerPoints: entriesTable.tiebreakerPoints,
        })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, poolId));
      for (const row of memberTiebreakers) {
        tbByUser.set(row.userId, row);
      }
      if (lastGame) {
        if (lastGame.isCompleted) {
          const stats = await fetchNbaTiebreakerStats(lastGame.id);
          tiebreakerActualPoints = stats.totalPoints;
        }
        tiebreakerColumnHeader = formatNbaPointsTiebreakerColumnHeader(
          lastGame.awayTeam.abbreviation,
          lastGame.homeTeam.abbreviation,
          tiebreakerActualPoints,
        );
      }
    }

    res.json({
      date,
      dateLabel,
      viewingPastPeriod,
      poolType: pool.poolType,
      tiebreakerColumnHeader: isMultiplier ? undefined : tiebreakerColumnHeader,
      tiebreakerActualPoints: isMultiplier ? undefined : tiebreakerActualPoints,
      tiebreakerMatchup: !isMultiplier && lastGame ? toTiebreakerMatchupPayload(lastGame) : undefined,
      games: games.map(g => ({
        id: g.id,
        awayTeam: { id: g.awayTeam.id, abbreviation: g.awayTeam.abbreviation, name: g.awayTeam.displayName, logoUrl: g.awayTeam.logo ?? null },
        homeTeam: { id: g.homeTeam.id, abbreviation: g.homeTeam.abbreviation, name: g.homeTeam.displayName, logoUrl: g.homeTeam.logo ?? null },
        startTime: g.date,
        status: g.status,
        awayScore: g.awayScore ?? null,
        homeScore: g.homeScore ?? null,
      })),
      players: Array.from(userMap.values()).map(u => {
        const ptsGuess = isMultiplier ? null : (tbByUser.get(u.userId)?.tiebreakerPoints ?? null);
        const tbRevealed = !isMultiplier && nbaWeekendPoolTiebreakerGuessRevealed({
          pool: { sport: "nba", poolType: pool.poolType as string, sandboxMode: pool.sandboxMode, isActive: pool.isActive },
          requesterUserId: userId,
          rowUserId: u.userId,
          slateGameStartIsos: nbaWeekendSlateIsos,
          saturdayEtFallback: satDate,
          actualsKnown: tiebreakerActualPoints != null,
        });
        return {
          userId: u.userId,
          username: u.username,
          displayName: u.displayName,
          picks: Object.fromEntries(u.picks.entries()),
          tiebreakerPointsGuess: tbRevealed ? ptsGuess : null,
        };
      }),
    });
    return;
  }

  // MLB: single-date grid
  const isSandboxMlbGrid = (pool as any).sandboxMode as boolean;
  const mlbGridWeek = gridWeek ?? pool.currentWeek;
  const mlbEspnDay = isSandboxMlbGrid
    ? mapCalendarEtToMlbSandboxDay(date, mlbGridWeek)
    : date;
  const pickGameDates = mlbHighHeatPickGameDates(date, mlbGridWeek, isSandboxMlbGrid);
  const espnDate = mlbEspnDay.replace(/-/g, "");
  const sandboxScoresMlbGrid = new Map<string, { homeScore: number; awayScore: number }>();
  if (isSandboxMlbGrid) {
    const sbRows = await db.select().from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, mlbGridWeek)));
    for (const r of sbRows) sandboxScoresMlbGrid.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
  }
  const [games, allPicks] = await Promise.all([
    fetchGamesForDate("mlb", espnDate),
    db
      .select({
        userId: pickemPicksTable.userId,
        username: usersTable.username,
        displayName: usersTable.displayName,
        gameId: pickemPicksTable.gameId,
        pickedTeamId: pickemPicksTable.pickedTeamId,
        pickedTeamName: pickemPicksTable.pickedTeamName,
        confidencePoints: (pickemPicksTable as any).confidencePoints,
        result: pickemPicksTable.result,
      })
      .from(pickemPicksTable)
      .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
      .where(and(
        eq(pickemPicksTable.poolId, poolId),
        inArray(pickemPicksTable.gameDate, pickGameDates),
        ...(isSandboxMlbGrid ? [eq(pickemPicksTable.week, mlbGridWeek)] : []),
      )),
  ]);

  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const gameMap = new Map(games.map((g) => [g.id, g]));

  const userMap = new Map<number, {
    userId: number; username: string; displayName: string | null;
    picks: Map<string, { pickedTeamId: string | null; pickedTeamName: string | null; pickedTeamLogoUrl: string | null; confidencePoints: number | null; result: string | null }>;
  }>();

  for (const pick of allPicks) {
    if (!userMap.has(pick.userId)) {
      userMap.set(pick.userId, { userId: pick.userId, username: pick.username, displayName: pick.displayName ?? null, picks: new Map() });
    }
    const game = gameMap.get(pick.gameId);
    const revealed = crazyEightsGridPickRevealed({
      isOwnPick: pick.userId === userId,
      sandboxMode: pool.sandboxMode ?? false,
      result: pick.result ?? null,
      game,
    });
    const pickedIsHome = game
      ? (
        pick.pickedTeamId === game.homeTeam.id
        || pick.pickedTeamId === game.homeTeam.abbreviation
        || pick.pickedTeamName === game.homeTeam.abbreviation
      )
      : false;
    userMap.get(pick.userId)!.picks.set(pick.gameId, {
      pickedTeamId: revealed ? pick.pickedTeamId : null,
      pickedTeamName: revealed ? pick.pickedTeamName : null,
      pickedTeamLogoUrl: revealed && game ? (pickedIsHome ? game.homeTeam.logo : game.awayTeam.logo) ?? null : null,
      confidencePoints: (pick as any).confidencePoints ?? null,
      result: pick.result ?? null,
    });
  }

  const labelDate = isSandboxMlbGrid ? mlbEspnDay : date;
  const [y, mo, d] = labelDate.split("-").map(Number);
  const dateLabel = new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  });

  const gamesSummary = games.map((g) => {
    const sb = isSandboxMlbGrid ? sandboxScoresMlbGrid.get(g.id) : undefined;
    return {
      id: g.id,
      awayTeam: { id: g.awayTeam.id, abbreviation: g.awayTeam.abbreviation, name: g.awayTeam.displayName, logoUrl: g.awayTeam.logo ?? null },
      homeTeam: { id: g.homeTeam.id, abbreviation: g.homeTeam.abbreviation, name: g.homeTeam.displayName, logoUrl: g.homeTeam.logo ?? null },
      startTime: g.date,
      status: isSandboxMlbGrid ? (sb ? "final" : "scheduled") : g.status,
      awayScore: isSandboxMlbGrid ? (sb?.awayScore ?? null) : (g.awayScore ?? null),
      homeScore: isSandboxMlbGrid ? (sb?.homeScore ?? null) : (g.homeScore ?? null),
    };
  });

  const players = Array.from(userMap.values()).map((u) => ({
    userId: u.userId,
    username: u.username,
    displayName: u.displayName,
    picks: Object.fromEntries(u.picks.entries()),
  }));

  res.json({
    date,
    dateLabel,
    simulatedDate: isSandboxMlbGrid ? mlbEspnDay : undefined,
    sandboxMode: isSandboxMlbGrid,
    games: gamesSummary,
    players,
  });
});

// ── GET /api/pools/:poolId/crazy-eights/picks ─────────────────────────────────
// Returns the current user's submitted picks for the active period.
// NHL: week-based query (both Sat+Sun); tiebreaker = shots/PIM
// MLB: today-based query; tiebreaker = runs/strikeouts

router.get("/picks", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  const periodResolved = isRecurringNhlOrNbaCrazyEights(pool)
    ? parseCrazyEightsPeriodStart(pool, req.query.periodStart)
    : undefined;
  if (req.query.periodStart != null && req.query.periodStart !== "" && isRecurringNhlOrNbaCrazyEights(pool)) {
    if (periodResolved === null) {
      res.status(400).json({ error: "periodStart must be YYYY-MM-DD" });
      return;
    }
    if (!periodResolved) {
      res.status(404).json({ error: "Period not found" });
      return;
    }
  }
  const slateWeek = periodResolved?.weekNumber ?? pool.currentWeek;
  const viewingPastPeriod = periodResolved?.viewingPastPeriod ?? false;

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }
  if (isMlbWeeklyPreStart(pool)) {
    const startsAt = getMlbWeeklyInitialPeriodStart(pool);
    res.json({ poolNotStarted: true, startsAt, picks: [], tiebreakerGame: null });
    return;
  }

  if (pool.sport === "nhl") {
    const isSandbox = (pool as any).sandboxMode as boolean;
    const { games, satDate, sunDate } = await getNhlWeekendSlate(pool, slateWeek);
    const gameMap = new Map(games.map(g => [g.id, g]));
    const pickRows = await db
      .select({ gameId: pickemPicksTable.gameId, gameDate: pickemPicksTable.gameDate })
      .from(pickemPicksTable)
      .where(
        and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.userId, userId),
          inArray(pickemPicksTable.gameDate, [satDate, sunDate]),
          ...(isRecurringNhlOrNbaCrazyEights(pool) ? [eq(pickemPicksTable.week, slateWeek)] : []),
        ),
      );
    const tbResolved = await resolveNhlWeeklyTiebreakerActuals({
      poolId,
      weekNumber: slateWeek,
      sandboxMode: isSandbox,
      isPreseason: !!pool.isPreseason,
      currentWeek: pool.currentWeek,
      viewingPastWeek: viewingPastPeriod || slateWeek < pool.currentWeek,
      anchorDays: getNhlWeekBounds(
        isSandbox ? NHL_SANDBOX_ANCHOR : pool.createdAt,
        slateWeek,
        isSandbox ? null : pool.initialPeriodStart,
      ).days,
      pickRows,
      slateGames: games,
      sundayEtFallback: sunDate,
    });
    const lastGame = tbResolved.tiebreakerGame ?? games.at(-1) ?? null;

    const picks = await db.select().from(pickemPicksTable).where(
      and(
        eq(pickemPicksTable.poolId, poolId),
        eq(pickemPicksTable.userId, userId),
        inArray(pickemPicksTable.gameDate, [satDate, sunDate]),
        ...(isRecurringNhlOrNbaCrazyEights(pool) ? [eq(pickemPicksTable.week, slateWeek)] : []),
      ),
    );

    // In sandbox mode, overlay scores from sandboxGameScoresTable so the
    // picks view shows the same simulated results used for grading.
    const sandboxScores = new Map<string, { homeScore: number; awayScore: number }>();
    if (isSandbox) {
      const sbRows = await db.select().from(sandboxGameScoresTable)
        .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, slateWeek)));
      for (const r of sbRows) sandboxScores.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
    }

    const details = picks.map((pick) => {
      const game = gameMap.get(pick.gameId);
      const pickedIsHome = game ? pick.pickedTeamId === game.homeTeam.id : false;
      const sbScore = isSandbox ? sandboxScores.get(pick.gameId) : undefined;
      return {
        gameId: pick.gameId,
        pickedTeamId: pick.pickedTeamId,
        pickedTeamName: pick.pickedTeamName,
        pickedTeamLogoUrl: game
          ? (pickedIsHome ? game.homeTeam.logo : game.awayTeam.logo) ?? null
          : null,
        confidencePoints: (pick as any).confidencePoints ?? null,
        result: pick.result,
        homeTeam: game
          ? { id: game.homeTeam.id, abbreviation: game.homeTeam.abbreviation, name: game.homeTeam.displayName, logoUrl: game.homeTeam.logo ?? null }
          : { id: "", abbreviation: "?", name: "Unknown", logoUrl: null },
        awayTeam: game
          ? { id: game.awayTeam.id, abbreviation: game.awayTeam.abbreviation, name: game.awayTeam.displayName, logoUrl: game.awayTeam.logo ?? null }
          : { id: "", abbreviation: "?", name: "Unknown", logoUrl: null },
        homeScore: isSandbox ? (sbScore?.homeScore ?? null) : (game?.homeScore ?? null),
        awayScore: isSandbox ? (sbScore?.awayScore ?? null) : (game?.awayScore ?? null),
        startTime: game?.date ?? "",
        status: isSandbox ? (sbScore ? "final" : "scheduled") : ((game?.status ?? "unknown") as string),
      };
    });

    res.json({
      picks: details,
      viewingPastPeriod,
      week: slateWeek,
      tiebreakerShotsOnGoal: (entry as any).tiebreakerShotsOnGoal ?? null,
      tiebreakerPenaltyMinutes: (entry as any).tiebreakerPenaltyMinutes ?? null,
      tiebreakerActualShotsOnGoal: tbResolved.tiebreakerActualShotsOnGoal,
      tiebreakerActualPenaltyMinutes: tbResolved.tiebreakerActualPenaltyMinutes,
      tiebreakerGame: lastGame ? {
        awayTeam: { abbreviation: lastGame.awayTeam.abbreviation, name: lastGame.awayTeam.displayName },
        homeTeam: { abbreviation: lastGame.homeTeam.abbreviation, name: lastGame.homeTeam.displayName },
        startTime: lastGame.date,
      } : null,
    });
    return;
  }

  if (pool.sport === "nba") {
    const isSandbox = (pool as any).sandboxMode as boolean;
    const { games, friDate, satDate, sunDate } = await getNbaWeekendSlate(pool, slateWeek);
    const gameMap = new Map(games.map(g => [g.id, g]));
    const lastGame = games.at(-1);

    const picks = await db.select().from(pickemPicksTable).where(
      and(
        eq(pickemPicksTable.poolId, poolId),
        eq(pickemPicksTable.userId, userId),
        inArray(pickemPicksTable.gameDate, [friDate, satDate, sunDate]),
        ...(isRecurringNhlOrNbaCrazyEights(pool) ? [eq(pickemPicksTable.week, slateWeek)] : []),
      ),
    );

    // In sandbox mode, overlay scores from sandboxGameScoresTable so the
    // picks view shows the same simulated results used for grading.
    const sandboxScores = new Map<string, { homeScore: number; awayScore: number }>();
    if (isSandbox) {
      const sbRows = await db.select().from(sandboxGameScoresTable)
        .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, slateWeek)));
      for (const r of sbRows) sandboxScores.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
    }

    const details = picks.map((pick) => {
      const game = gameMap.get(pick.gameId);
      const pickedIsHome = game ? pick.pickedTeamId === game.homeTeam.id : false;
      const sbScore = isSandbox ? sandboxScores.get(pick.gameId) : undefined;
      return {
        gameId: pick.gameId,
        pickedTeamId: pick.pickedTeamId,
        pickedTeamName: pick.pickedTeamName,
        pickedTeamLogoUrl: game
          ? (pickedIsHome ? game.homeTeam.logo : game.awayTeam.logo) ?? null
          : null,
        confidencePoints: (pick as any).confidencePoints ?? null,
        lockedDecimalOdds: (pick as { lockedDecimalOdds?: number | null }).lockedDecimalOdds ?? null,
        result: pick.result,
        homeTeam: game
          ? { id: game.homeTeam.id, abbreviation: game.homeTeam.abbreviation, name: game.homeTeam.displayName, logoUrl: game.homeTeam.logo ?? null }
          : { id: "", abbreviation: "?", name: "Unknown", logoUrl: null },
        awayTeam: game
          ? { id: game.awayTeam.id, abbreviation: game.awayTeam.abbreviation, name: game.awayTeam.displayName, logoUrl: game.awayTeam.logo ?? null }
          : { id: "", abbreviation: "?", name: "Unknown", logoUrl: null },
        homeScore: isSandbox ? (sbScore?.homeScore ?? null) : (game?.homeScore ?? null),
        awayScore: isSandbox ? (sbScore?.awayScore ?? null) : (game?.awayScore ?? null),
        startTime: game?.date ?? "",
        status: isSandbox ? (sbScore ? "final" : "scheduled") : ((game?.status ?? "unknown") as string),
      };
    });

    res.json({
      picks: details,
      tiebreakerPoints: (entry as any).tiebreakerPoints ?? null,
      tiebreakerThrees: (entry as any).tiebreakerThrees ?? null,
      tiebreakerGame: lastGame ? {
        awayTeam: { abbreviation: lastGame.awayTeam.abbreviation, name: lastGame.awayTeam.displayName },
        homeTeam: { abbreviation: lastGame.homeTeam.abbreviation, name: lastGame.homeTeam.displayName },
        startTime: lastGame.date,
      } : null,
    });
    return;
  }

  // MLB (sandbox: hydrate from anchor week — same games as slate/submit, not live today)
  const isSandboxMlbPicks = pool.sandboxMode === true;
  const todayEt = getTodayEtDate();
  const mlbSandboxDayEt = isSandboxMlbPicks
    ? mapCalendarEtToMlbSandboxDay(todayEt, pool.currentWeek)
    : todayEt;

  const picks = await db.select().from(pickemPicksTable).where(
    and(
      eq(pickemPicksTable.poolId, poolId),
      eq(pickemPicksTable.userId, userId),
      isSandboxMlbPicks
        ? or(
          eq(pickemPicksTable.gameDate, mlbSandboxDayEt),
          eq(pickemPicksTable.gameDate, todayEt),
        )
        : eq(pickemPicksTable.gameDate, todayEt),
    ),
  );

  let games: EspnGame[];
  let gameMap: Map<string, EspnGame>;
  if (isSandboxMlbPicks) {
    const bounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, pool.currentWeek);
    const weekGames = await fetchMlbWeekGames(bounds.espnDates);
    gameMap = new Map(weekGames.map((g) => [g.id, g]));
    const mlbFetchDay = mapCalendarEtToMlbSandboxDay(todayEt, pool.currentWeek);
    games = weekGames.filter((g) => formatCalendarDateEt(new Date(g.date)) === mlbFetchDay);
    if (games.length === 0) games = weekGames;
  } else {
    games = await fetchGamesForDate("mlb", todayEt.replace(/-/g, ""));
    gameMap = new Map(games.map((g) => [g.id, g]));
  }

  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const lastGame = games.at(-1);

  const sandboxScores = new Map<string, { homeScore: number; awayScore: number }>();
  if (isSandboxMlbPicks) {
    const sbRows = await db.select().from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, pool.currentWeek)));
    for (const r of sbRows) sandboxScores.set(r.gameId, { homeScore: r.homeScore ?? 0, awayScore: r.awayScore ?? 0 });
  }

  function mlbPickIsHome(
    pick: { pickedTeamId: string; pickedTeamName: string | null },
    game: EspnGame,
  ): boolean {
    return (
      pick.pickedTeamId === game.homeTeam.id
      || pick.pickedTeamId === game.homeTeam.abbreviation
      || pick.pickedTeamName === game.homeTeam.abbreviation
      || pick.pickedTeamName === game.homeTeam.displayName
    );
  }

  const details = picks.map((pick) => {
    const game = gameMap.get(pick.gameId);
    const pickedIsHome = game ? mlbPickIsHome(pick, game) : false;
    const sbScore = isSandboxMlbPicks ? sandboxScores.get(pick.gameId) : undefined;
    return {
      gameId: pick.gameId,
      pickedTeamId: pick.pickedTeamId,
      pickedTeamName: pick.pickedTeamName,
      pickedTeamLogoUrl: game
        ? (pickedIsHome ? game.homeTeam.logo : game.awayTeam.logo) ?? null
        : null,
      confidencePoints: (pick as any).confidencePoints ?? null,
      result: pick.result,
      homeTeam: game
        ? { id: game.homeTeam.id, abbreviation: game.homeTeam.abbreviation, name: game.homeTeam.displayName, logoUrl: game.homeTeam.logo ?? null }
        : { id: "", abbreviation: "?", name: "Unknown", logoUrl: null },
      awayTeam: game
        ? { id: game.awayTeam.id, abbreviation: game.awayTeam.abbreviation, name: game.awayTeam.displayName, logoUrl: game.awayTeam.logo ?? null }
        : { id: "", abbreviation: "?", name: "Unknown", logoUrl: null },
      homeScore: isSandboxMlbPicks ? (sbScore?.homeScore ?? null) : (game?.homeScore ?? null),
      awayScore: isSandboxMlbPicks ? (sbScore?.awayScore ?? null) : (game?.awayScore ?? null),
      startTime: game?.date ?? "",
      status: isSandboxMlbPicks ? (sbScore ? "final" : "scheduled") : ((game?.status ?? "unknown") as string),
    };
  });

  res.json({
    picks: details,
    tiebreakerRuns: (entry as any).tiebreakerRuns ?? null,
    tiebreakerStrikeouts: (entry as any).tiebreakerStrikeouts ?? null,
    tiebreakerGame: lastGame
      ? {
          awayTeam: { abbreviation: lastGame.awayTeam.abbreviation, name: lastGame.awayTeam.displayName },
          homeTeam: { abbreviation: lastGame.homeTeam.abbreviation, name: lastGame.homeTeam.displayName },
          startTime: lastGame.date,
        }
      : null,
  });
});

// ── POST /api/pools/:poolId/crazy-eights/picks ────────────────────────────────
// Validates + stores 8 picks with confidence points 1-8.
// NHL: validates against weekend slate; saves shots/PIM tiebreaker
// MLB: validates against today's slate; saves runs/strikeouts tiebreaker

router.post("/picks", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const { picks, tiebreakerRuns, tiebreakerStrikeouts, tiebreakerShotsOnGoal, tiebreakerPenaltyMinutes, tiebreakerPoints, tiebreakerThrees } = req.body as {
    picks: Array<{ gameId: string; pickedTeam?: string; pickedTeamName?: string; confidencePoints: number }>;
    tiebreakerRuns?: number;
    tiebreakerStrikeouts?: number;
    tiebreakerShotsOnGoal?: number;
    tiebreakerPenaltyMinutes?: number;
    tiebreakerPoints?: number;
    tiebreakerThrees?: number;
  };

  if (!Array.isArray(picks) || picks.length === 0) {
    res.status(400).json({ error: "picks array is required" });
    return;
  }

  for (const p of picks) {
    if (!p.gameId || typeof p.confidencePoints !== "number") {
      res.status(400).json({ error: "Each pick must have gameId and confidencePoints" });
      return;
    }
  }

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  if (!isCrazyEightsFamilyPoolType(pool.poolType as string)) {
    res.status(400).json({ error: "This pool is not a Crazy 8's pool" });
    return;
  }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) {
    res.status(403).json({ error: "You are not a member of this pool" });
    return;
  }
  if (isMlbWeeklyPreStart(pool)) {
    res.status(409).json({
      error: `This High Heat pool starts on ${getMlbWeeklyInitialPeriodStart(pool)}. Picks are not open yet.`,
    });
    return;
  }

  if (!pool.isActive) {
    res.status(410).json({ error: "This pool has ended — picks are no longer accepted.", poolEnded: true });
    return;
  }

  if (pool.sport === "nhl") {
    const isSandbox = (pool as any).sandboxMode as boolean;
    const { games, satDate, sunDate, gameDates } = await getNhlWeekendSlate(pool);
    const gameMap = new Map(games.map(g => [g.id, g]));

    for (const pick of picks) {
      if (!gameMap.has(pick.gameId)) {
        res.status(400).json({ error: `Unknown game: ${pick.gameId}` });
        return;
      }
    }

    const nowMs = Date.now();
    const availableCount = Math.min(
      isSandbox ? games.length : games.filter(g => !isCrazyEightsGameStarted(g, nowMs)).length,
      8,
    );
    if (availableCount === 0) {
      res.status(400).json({ error: "No games available to pick — all games have started" });
      return;
    }
    if (picks.length !== availableCount) {
      res.status(400).json({ error: `Expected ${availableCount} picks, got ${picks.length}` });
      return;
    }
    const cpSortedNhl = picks.map(p => p.confidencePoints).sort((a, b) => a - b);
    if (!cpSortedNhl.every((v, i) => v === i + 1)) {
      res.status(400).json({ error: `Confidence points 1-${availableCount} must each be used exactly once` });
      return;
    }

    const selectedGames = picks.map(p => gameMap.get(p.gameId)!);
    const slateIsos = games.map((g) => g.date);
    if (!isSandbox && nhlSaturdaySevenPmLockActive(slateIsos, nowMs, satDate)) {
      res.status(400).json({ error: "Picks are locked — the pool locked Saturday at 7:00 PM ET." });
      return;
    }
    // In sandbox mode the anchor games are historical; skip the real-time lock.
    if (!isSandbox && selectedGames.some(game => isCrazyEightsGameStarted(game, nowMs))) {
      res.status(400).json({ error: "Picks are locked — the earliest selected game has already started" });
      return;
    }

    let nhlPickConfirmation: ReturnType<typeof makePickConfirmation> | null = null;
    const submission = await db.transaction(async (tx) => {
      await tx
        .select({ id: entriesTable.id })
        .from(entriesTable)
        .where(eq(entriesTable.id, entry.id))
        .for("update");

      const existingPicks = await tx
        .select({ id: pickemPicksTable.id })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.userId, userId),
          eq(pickemPicksTable.week, pool.currentWeek),
        ))
        .limit(1);
      if (decideCrazyEightsSubmission({ sandbox: isSandbox, existingPickCount: existingPicks.length }) === "refuse") {
        return { alreadySubmitted: true as const };
      }

      let saved = 0;
      for (const pick of picks) {
        // Bucket by the ET slate day (Sat/Sun) — a UTC slice of game.date would
        // push Sunday-evening ET games onto Monday and exclude them from all
        // weekend-window queries (picks/grid/grading/resolution).
        const gameDate = gameDates.get(pick.gameId) ?? satDate;
        const teamLabel = pick.pickedTeam ?? "";
        await tx
          .insert(pickemPicksTable)
          .values({
            poolId,
            userId,
            gameId: pick.gameId,
            gameDate,
            week: pool.currentWeek,
            pickedTeamId: teamLabel,
            pickedTeamName: pick.pickedTeamName || teamLabel,
            confidencePoints: pick.confidencePoints,
            result: "pending",
          } as any)
          .onConflictDoUpdate({
            target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
            set: {
              pickedTeamId: teamLabel,
              pickedTeamName: pick.pickedTeamName || teamLabel,
              confidencePoints: pick.confidencePoints,
              result: "pending",
              updatedAt: new Date(),
            } as any,
          });
        saved++;
      }

      await tx
        .update(entriesTable)
        .set({
          tiebreakerShotsOnGoal: tiebreakerShotsOnGoal ?? null,
          tiebreakerPenaltyMinutes: typeof tiebreakerPenaltyMinutes === "number" ? tiebreakerPenaltyMinutes : null,
        } as any)
        .where(eq(entriesTable.id, entry.id));

      if (!isSandbox) {
        const currentPicks = await tx
          .select({
            gameId: pickemPicksTable.gameId,
            pickedTeamId: pickemPicksTable.pickedTeamId,
            pickedTeamName: pickemPicksTable.pickedTeamName,
            confidencePoints: pickemPicksTable.confidencePoints,
          })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, poolId),
            eq(pickemPicksTable.userId, userId),
            eq(pickemPicksTable.week, pool.currentWeek),
          ));
        const confirmationGames = games.map((game) => ({
          id: game.id,
          date: game.date,
          homeTeam: { id: game.homeTeam.id, displayName: game.homeTeam.displayName },
          awayTeam: { id: game.awayTeam.id, displayName: game.awayTeam.displayName },
        }));
        nhlPickConfirmation = makePickConfirmation({
          toEmail: req.user!.email,
          username: req.user!.username,
          poolName: pool.name,
          picks: buildConfidenceTeamPickConfirmationItems(currentPicks, confirmationGames),
        });
        await insertPickConfirmation(tx, nhlPickConfirmation, {
          userId,
          poolId,
          poolType: String(pool.poolType),
          sport: String(pool.sport),
          periodKey: `nhl-weekend-${pool.currentWeek}`,
        });
      }

      return { alreadySubmitted: false as const, saved };
    });
    if (submission.alreadySubmitted) {
      res.status(409).json({ error: "Your picks are already submitted and locked for this period.", alreadySubmitted: true });
      return;
    }

    if (nhlPickConfirmation) {
      deliverPickConfirmation(nhlPickConfirmation, { poolId, userId, sport: pool.sport });
    }

    res.status(201).json({ ok: true, saved: submission.saved, message: "Hit the Ice! picks submitted successfully" });
    return;
  }

  if (pool.sport === "nba") {
    const isSandbox = (pool as any).sandboxMode as boolean;
    const isMultiplier = isFastBreakMultiplierPool(pool);
    const { games, gameDates, friDate, satDate } = await getNbaWeekendSlate(pool);
    const gameMap = new Map(games.map(g => [g.id, g]));
    const moneylines = isMultiplier
      ? await loadNbaMoneylines({
          poolId,
          week: pool.currentWeek,
          sandboxMode: isSandbox,
          games: games.map((g) => ({
            id: g.id,
            homeTeamId: g.homeTeam.id,
            awayTeamId: g.awayTeam.id,
          })),
        })
      : null;

    for (const pick of picks) {
      if (!gameMap.has(pick.gameId)) {
        res.status(400).json({ error: `Unknown game: ${pick.gameId}` });
        return;
      }
    }

    const nowMs = Date.now();

    if (isMultiplier) {
      const existingRows = await db
        .select({
          gameId: pickemPicksTable.gameId,
          confidencePoints: pickemPicksTable.confidencePoints,
        })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.userId, userId),
          eq(pickemPicksTable.week, pool.currentWeek),
        ));

      const existingGameIds = new Set(existingRows.map((r) => r.gameId));
      const existingConfidence = new Set(
        existingRows
          .map((r) => r.confidencePoints)
          .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
      );

      const chunkErr = validateMultiplierChunkSubmit({
        existingGameIds,
        existingConfidence,
        newPicks: picks.map((p) => ({
          gameId: p.gameId,
          confidencePoints: p.confidencePoints,
        })),
      });
      if (chunkErr) {
        res.status(400).json({ error: chunkErr });
        return;
      }

      for (const pick of picks) {
        const game = gameMap.get(pick.gameId)!;
        if (!isSandbox) {
          const startMs = new Date(game.date).getTime();
          if (game.status === "in_progress" || game.status === "final" || nowMs >= startMs) {
            res.status(400).json({ error: "Picks lock at tip-off — one or more selected games have already started." });
            return;
          }
        }
        if (!moneylines?.has(pick.gameId)) {
          res.status(409).json({ error: `Line not out yet for: ${pick.gameId}` });
          return;
        }
        const ml = moneylines!.get(pick.gameId)!;
        const teamLabel = pick.pickedTeam ?? "";
        if (decimalOddsForTeam(ml, teamLabel) == null) {
          res.status(400).json({ error: `Invalid team for moneyline: ${pick.gameId}` });
          return;
        }
      }

      let pickConfirmation: ReturnType<typeof makePickConfirmation> | null = null;
      let submission: { alreadySubmitted: boolean; saved: number; totalPicks: number; error?: string };
      try {
        submission = await db.transaction(async (tx) => {
          await tx
            .select({ id: entriesTable.id })
            .from(entriesTable)
            .where(eq(entriesTable.id, entry.id))
            .for("update");

          const existingPicks = await tx
            .select({
              id: pickemPicksTable.id,
              gameId: pickemPicksTable.gameId,
              confidencePoints: pickemPicksTable.confidencePoints,
            })
            .from(pickemPicksTable)
            .where(and(
              eq(pickemPicksTable.poolId, poolId),
              eq(pickemPicksTable.userId, userId),
              eq(pickemPicksTable.week, pool.currentWeek),
            ));

          if (decideCrazyEightsSubmission({
            sandbox: isSandbox,
            existingPickCount: existingPicks.length,
            incremental: true,
            maxPicks: MULTIPLIER_MAX_PICKS,
          }) === "refuse") {
            return { alreadySubmitted: true as const, saved: 0, totalPicks: existingPicks.length };
          }

          const txGameIds = new Set(existingPicks.map((r) => r.gameId));
          const txConfidence = new Set(
            existingPicks
              .map((r) => r.confidencePoints)
              .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
          );
          const txChunkErr = validateMultiplierChunkSubmit({
            existingGameIds: txGameIds,
            existingConfidence: txConfidence,
            newPicks: picks.map((p) => ({
              gameId: p.gameId,
              confidencePoints: p.confidencePoints,
            })),
          });
          if (txChunkErr) {
            throw new Error(txChunkErr);
          }

          let saved = 0;
          for (const pick of picks) {
            const game = gameMap.get(pick.gameId)!;
            const gameDate = gameDates.get(pick.gameId) ?? friDate;
            const teamLabel = pick.pickedTeam ?? "";
            const lockedDecimalOdds = decimalOddsForTeam(moneylines!.get(pick.gameId)!, teamLabel);
            const values = {
              poolId,
              userId,
              gameId: pick.gameId,
              gameDate,
              week: pool.currentWeek,
              pickedTeamId: teamLabel,
              pickedTeamName: pick.pickedTeamName || teamLabel,
              confidencePoints: pick.confidencePoints,
              lockedDecimalOdds,
              result: "pending" as const,
            };
            if (isSandbox) {
              await tx
                .insert(pickemPicksTable)
                .values(values)
                .onConflictDoUpdate({
                  target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
                  set: {
                    pickedTeamId: teamLabel,
                    pickedTeamName: pick.pickedTeamName || teamLabel,
                    confidencePoints: pick.confidencePoints,
                    lockedDecimalOdds,
                    result: "pending",
                    updatedAt: new Date(),
                  },
                });
            } else {
              await tx.insert(pickemPicksTable).values(values);
            }
            saved++;
          }

          const totalPicks = existingPicks.length + saved;

          if (!isSandbox) {
            const currentPicks = await tx
              .select({
                gameId: pickemPicksTable.gameId,
                pickedTeamId: pickemPicksTable.pickedTeamId,
                pickedTeamName: pickemPicksTable.pickedTeamName,
                confidencePoints: pickemPicksTable.confidencePoints,
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, poolId),
                eq(pickemPicksTable.userId, userId),
                eq(pickemPicksTable.week, pool.currentWeek),
              ));
            const confirmationGames = games.map((game) => ({
              id: game.id,
              date: game.date,
              homeTeam: { id: game.homeTeam.id, displayName: game.homeTeam.displayName },
              awayTeam: { id: game.awayTeam.id, displayName: game.awayTeam.displayName },
            }));
            pickConfirmation = makePickConfirmation({
              toEmail: req.user!.email,
              username: req.user!.username,
              poolName: pool.name,
              picks: buildConfidenceTeamPickConfirmationItems(currentPicks, confirmationGames),
              ...(totalPicks < MULTIPLIER_MAX_PICKS
                ? { pickSubmissionProgress: { locked: totalPicks, required: MULTIPLIER_MAX_PICKS } }
                : {}),
            });
            await insertPickConfirmation(tx, pickConfirmation, {
              userId,
              poolId,
              poolType: String(pool.poolType),
              sport: String(pool.sport),
              periodKey: `nba-weekend-${pool.currentWeek}`,
            });
          }

          return { alreadySubmitted: false as const, saved, totalPicks };
        });
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : "Submission failed";
        res.status(400).json({ error: message });
        return;
      }

      if (submission.alreadySubmitted) {
        res.status(409).json({
          error: "Your weekend card is full — 8 picks are already locked.",
          alreadySubmitted: true,
        });
        return;
      }

      if (pickConfirmation) {
        deliverPickConfirmation(pickConfirmation, { poolId, userId, sport: pool.sport });
      }

      res.status(201).json({
        ok: true,
        saved: submission.saved,
        totalPicks: submission.totalPicks,
        message: "Multiplier picks locked in.",
      });
      return;
    }

    const openGames = isSandbox
      ? games
      : games.filter(g => {
          const startMs = new Date(g.date).getTime();
          return g.status !== "in_progress" && g.status !== "final" && nowMs < startMs;
        });
    const availableCount = Math.min(openGames.length, 8);
    if (availableCount === 0) {
      res.status(400).json({ error: "No games available to pick — all games have started" });
      return;
    }
    if (picks.length !== availableCount) {
      res.status(400).json({ error: `Expected ${availableCount} picks, got ${picks.length}` });
      return;
    }
    const cpSortedNba = picks.map(p => p.confidencePoints).sort((a, b) => a - b);
    if (!cpSortedNba.every((v, i) => v === i + 1)) {
      res.status(400).json({ error: `Confidence points 1-${availableCount} must each be used exactly once` });
      return;
    }

    const selectedGames = picks.map(p => gameMap.get(p.gameId)!);
    const slateIsos = games.map((g) => g.date);
    if (!isSandbox && nbaSaturdaySixPmLockActive(slateIsos, nowMs, satDate)) {
      res.status(400).json({ error: "Picks are locked — the pool locked Saturday at 6:00 PM ET." });
      return;
    }
    // In sandbox mode the anchor games are historical; skip the real-time lock.
    if (!isSandbox) {
      const earliestStartMs = Math.min(...selectedGames.map(g => new Date(g.date).getTime()));
      if (nowMs >= earliestStartMs) {
        res.status(400).json({ error: "Picks are locked — the earliest selected game has already started" });
        return;
      }
      if (
        (entry as { tiebreakerPoints?: number | null }).tiebreakerPoints == null
        && typeof tiebreakerPoints !== "number"
      ) {
        res.status(400).json({
          error: "Fast Break requires a tiebreaker guess (combined points for the last game of the weekend).",
        });
        return;
      }
    }

    let pickConfirmation: ReturnType<typeof makePickConfirmation> | null = null;
    const submission = await db.transaction(async (tx) => {
      await tx
        .select({ id: entriesTable.id })
        .from(entriesTable)
        .where(eq(entriesTable.id, entry.id))
        .for("update");

      const existingPicks = await tx
        .select({ id: pickemPicksTable.id })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.userId, userId),
          eq(pickemPicksTable.week, pool.currentWeek),
        ))
        .limit(1);
      if (decideCrazyEightsSubmission({ sandbox: isSandbox, existingPickCount: existingPicks.length }) === "refuse") {
        return { alreadySubmitted: true as const };
      }

      let saved = 0;
      for (const pick of picks) {
        const game = gameMap.get(pick.gameId)!;
        const gameDate = gameDates.get(pick.gameId) ?? friDate;
        const teamLabel = pick.pickedTeam ?? "";
        const lockedDecimalOdds = null;
        await tx
          .insert(pickemPicksTable)
          .values({
            poolId,
            userId,
            gameId: pick.gameId,
            gameDate,
            week: pool.currentWeek,
            pickedTeamId: teamLabel,
            pickedTeamName: pick.pickedTeamName || teamLabel,
            confidencePoints: pick.confidencePoints,
            lockedDecimalOdds,
            result: "pending",
          })
          .onConflictDoUpdate({
            target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
            set: {
              pickedTeamId: teamLabel,
              pickedTeamName: pick.pickedTeamName || teamLabel,
              confidencePoints: pick.confidencePoints,
              lockedDecimalOdds,
              result: "pending",
              updatedAt: new Date(),
            },
          });
        saved++;
      }

      await tx
        .update(entriesTable)
        .set({
          tiebreakerPoints: typeof tiebreakerPoints === "number" ? tiebreakerPoints : (entry as any).tiebreakerPoints,
          tiebreakerThrees: null,
        } as any)
        .where(eq(entriesTable.id, entry.id));

      if (!isSandbox) {
        const currentPicks = await tx
          .select({
            gameId: pickemPicksTable.gameId,
            pickedTeamId: pickemPicksTable.pickedTeamId,
            pickedTeamName: pickemPicksTable.pickedTeamName,
            confidencePoints: pickemPicksTable.confidencePoints,
          })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, poolId),
            eq(pickemPicksTable.userId, userId),
            eq(pickemPicksTable.week, pool.currentWeek),
          ));
        const confirmationGames = games.map((game) => ({
          id: game.id,
          date: game.date,
          homeTeam: { id: game.homeTeam.id, displayName: game.homeTeam.displayName },
          awayTeam: { id: game.awayTeam.id, displayName: game.awayTeam.displayName },
        }));
        pickConfirmation = makePickConfirmation({
          toEmail: req.user!.email,
          username: req.user!.username,
          poolName: pool.name,
          picks: buildConfidenceTeamPickConfirmationItems(currentPicks, confirmationGames),
        });
        await insertPickConfirmation(tx, pickConfirmation, {
          userId,
          poolId,
          poolType: String(pool.poolType),
          sport: String(pool.sport),
          periodKey: `nba-weekend-${pool.currentWeek}`,
        });
      }

      return { alreadySubmitted: false as const, saved };
    });
    if (submission.alreadySubmitted) {
      res.status(409).json({ error: "Your picks are already submitted and locked for this period.", alreadySubmitted: true });
      return;
    }

    if (pickConfirmation) {
      deliverPickConfirmation(pickConfirmation, { poolId, userId, sport: pool.sport });
    }

    res.status(201).json({ ok: true, saved: submission.saved, message: "Fast Break picks submitted successfully" });
    return;
  }

  // MLB (continues below)
  const isSandbox = (pool as any).sandboxMode as boolean;
  const todayEt = getTodayEtDate();
  const mlbFetchDay = isSandbox
    ? mapCalendarEtToMlbSandboxDay(todayEt, pool.currentWeek)
    : todayEt;
  const mlbPickGameDate = mlbFetchDay;
  const games = await fetchGamesForDate("mlb", mlbFetchDay.replace(/-/g, ""));
  const gameMap = new Map(games.map((g) => [g.id, g]));

  for (const pick of picks) {
    if (!gameMap.has(pick.gameId)) {
      res.status(400).json({ error: `Unknown game: ${pick.gameId}` });
      return;
    }
  }

  const nowMlb = Date.now();
  const availableCountMlb = Math.min(
    isSandbox
      ? games.length
      : games.filter(g => {
        const startMs = new Date(g.date).getTime();
        return g.status !== "in_progress" && g.status !== "final" && nowMlb < startMs;
      }).length,
    8
  );
  if (availableCountMlb === 0) {
    res.status(400).json({ error: "No games available to pick — all games have started" });
    return;
  }
  if (picks.length !== availableCountMlb) {
    res.status(400).json({ error: `Expected ${availableCountMlb} picks, got ${picks.length}` });
    return;
  }
  const cpSortedMlb = picks.map((p) => p.confidencePoints).sort((a, b) => a - b);
  if (!cpSortedMlb.every((v, i) => v === i + 1)) {
    res.status(400).json({ error: `Confidence points 1-${availableCountMlb} must each be used exactly once` });
    return;
  }

  const selectedGames = picks.map((p) => gameMap.get(p.gameId)!);
  if (!isSandbox) {
    const earliestStartMs = Math.min(...selectedGames.map((g) => new Date(g.date).getTime()));
    if (Date.now() >= earliestStartMs) {
      res.status(400).json({ error: "Picks are locked — the earliest selected game has already started" });
      return;
    }
  }

  let mlbPickConfirmation: ReturnType<typeof makePickConfirmation> | null = null;
  const submission = await db.transaction(async (tx) => {
    await tx
      .select({ id: entriesTable.id })
      .from(entriesTable)
      .where(eq(entriesTable.id, entry.id))
      .for("update");

    const existingPicks = await tx
      .select({ id: pickemPicksTable.id })
      .from(pickemPicksTable)
      .where(and(
        eq(pickemPicksTable.poolId, poolId),
        eq(pickemPicksTable.userId, userId),
        isSandbox
          ? or(
            eq(pickemPicksTable.gameDate, mlbPickGameDate),
            eq(pickemPicksTable.gameDate, todayEt),
          )
          : eq(pickemPicksTable.gameDate, todayEt),
      ))
      .limit(1);
    if (decideCrazyEightsSubmission({ sandbox: isSandbox, existingPickCount: existingPicks.length }) === "refuse") {
      return { alreadySubmitted: true as const };
    }

    let saved = 0;
    for (const pick of picks) {
      const teamLabel = pick.pickedTeam ?? "";
      await tx
        .insert(pickemPicksTable)
        .values({
          poolId,
          userId,
          gameId: pick.gameId,
          gameDate: mlbPickGameDate,
          week: pool.currentWeek,
          pickedTeamId: teamLabel,
          pickedTeamName: pick.pickedTeamName || teamLabel,
          confidencePoints: pick.confidencePoints,
          result: "pending",
        } as any)
        .onConflictDoUpdate({
          target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
          set: {
            pickedTeamId: teamLabel,
            pickedTeamName: pick.pickedTeamName || teamLabel,
            confidencePoints: pick.confidencePoints,
            result: "pending",
            updatedAt: new Date(),
          } as any,
        });
      saved++;
    }

    await tx
      .update(entriesTable)
      .set({
        tiebreakerRuns: tiebreakerRuns ?? null,
        tiebreakerStrikeouts: tiebreakerStrikeouts ?? null,
      } as any)
      .where(eq(entriesTable.id, entry.id));

    if (!isSandbox) {
      const currentPicks = await tx
        .select({
          gameId: pickemPicksTable.gameId,
          pickedTeamId: pickemPicksTable.pickedTeamId,
          pickedTeamName: pickemPicksTable.pickedTeamName,
          confidencePoints: pickemPicksTable.confidencePoints,
        })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.userId, userId),
          eq(pickemPicksTable.gameDate, mlbPickGameDate),
        ));
      const confirmationGames = games.map((game) => ({
        id: game.id,
        date: game.date,
        homeTeam: { id: game.homeTeam.id, displayName: game.homeTeam.displayName },
        awayTeam: { id: game.awayTeam.id, displayName: game.awayTeam.displayName },
      }));
      mlbPickConfirmation = makePickConfirmation({
        toEmail: req.user!.email,
        username: req.user!.username,
        poolName: pool.name,
        picks: buildConfidenceTeamPickConfirmationItems(currentPicks, confirmationGames),
      });
      await insertPickConfirmation(tx, mlbPickConfirmation, {
        userId,
        poolId,
        poolType: String(pool.poolType),
        sport: String(pool.sport),
        periodKey: `mlb-day-${todayEt}`,
      });
    }

    return { alreadySubmitted: false as const, saved };
  });
  if (submission.alreadySubmitted) {
    res.status(409).json({ error: "Your picks are already submitted and locked for this period.", alreadySubmitted: true });
    return;
  }

  if (mlbPickConfirmation) {
    deliverPickConfirmation(mlbPickConfirmation, { poolId, userId, sport: pool.sport });
  }

  res.status(201).json({ ok: true, saved: submission.saved, message: "Crazy 8's picks submitted successfully" });
});

// ── PATCH /api/pools/:poolId/crazy-eights/tiebreaker ─────────────────────────
// NHL Hit the Ice only — lets a member update their tiebreaker guesses after
// picks are already submitted (e.g. submitted on Saturday before dialog existed).

router.patch("/tiebreaker", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const { tiebreakerShotsOnGoal, tiebreakerPenaltyMinutes, tiebreakerPoints, tiebreakerThrees } = req.body as {
    tiebreakerShotsOnGoal?: unknown;
    tiebreakerPenaltyMinutes?: unknown;
    tiebreakerPoints?: unknown;
    tiebreakerThrees?: unknown;
  };

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (
    !pool
    || !isCrazyEightsFamilyPoolType(pool.poolType as string)
    || (pool.sport !== "nhl" && pool.sport !== "nba")
    || isFastBreakMultiplierPool(pool)
  ) {
    res.status(404).json({ error: "Pool not found or not a weekend Crazy 8's pool" });
    return;
  }
  if (!pool.isActive) {
    res.status(423).json({ error: "This Hit the Ice pool has ended; tiebreaker guesses can no longer be changed." });
    return;
  }

  if (pool.sport === "nhl") {
    if (typeof tiebreakerShotsOnGoal !== "number" || tiebreakerShotsOnGoal < 0) {
      res.status(400).json({ error: "tiebreakerShotsOnGoal must be a number ≥ 0" });
      return;
    }
  } else {
    if (typeof tiebreakerPoints !== "number" || tiebreakerPoints < 0) {
      res.status(400).json({ error: "tiebreakerPoints must be a number ≥ 0" });
      return;
    }
  }

  const [entry] = await db
    .select({ id: entriesTable.id })
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) {
    res.status(403).json({ error: "You are not a member of this pool" });
    return;
  }

  const anchor = pool.sandboxMode
    ? pool.sport === "nhl" ? NHL_SANDBOX_ANCHOR : NBA_SANDBOX_ANCHOR
    : pool.createdAt;
  const games = pool.sport === "nhl"
    ? (await getNhlWeekendSlate(pool)).games
    : (await getNbaWeekendSlate(pool)).games;
  const tiebreakerGame = games.at(-1);
  if (!tiebreakerGame || !Number.isFinite(new Date(tiebreakerGame.date).getTime())) {
    res.status(503).json({
      error: "Unable to verify the current period's tiebreaker game. Please retry shortly.",
      retryable: true,
    });
    return;
  }
  if (!pool.sandboxMode) {
    const nowMs = Date.now();
    const nhlLocked = pool.sport === "nhl" && nhlSaturdaySevenPmLockActive(
      games.map((g) => g.date),
      nowMs,
      (await getNhlWeekendSlate(pool)).satDate,
    );
    const periodDeadline = pool.sport === "nhl"
      ? null
      : getNbaAtsSlateBoundsForPool(
          {
            sport: pool.sport as string,
            poolType: pool.poolType as string,
            initialPeriodStart: pool.initialPeriodStart,
            createdAt: pool.createdAt instanceof Date ? pool.createdAt : new Date(pool.createdAt),
            sandboxMode: pool.sandboxMode,
            currentWeek: pool.currentWeek,
          },
          pool.currentWeek,
        ).weekEnd;
    if (
      isCrazyEightsGameStarted(tiebreakerGame, nowMs) ||
      nhlLocked ||
      (periodDeadline != null && nowMs >= periodDeadline.getTime())
    ) {
      res.status(423).json({
        error: pool.sport === "nhl"
          ? "Tiebreaker guesses are locked — the pool locked Saturday at 7:00 PM ET."
          : "Tiebreaker guesses are locked because the current period's tiebreaker game has started or the period deadline has passed.",
      });
      return;
    }
  }

  await db
    .update(entriesTable)
    .set(
      pool.sport === "nhl"
        ? ({
            tiebreakerShotsOnGoal,
            tiebreakerPenaltyMinutes: typeof tiebreakerPenaltyMinutes === "number" ? tiebreakerPenaltyMinutes : null,
          } as any)
        : ({
            tiebreakerPoints,
            tiebreakerThrees: null,
          } as any),
    )
    .where(eq(entriesTable.id, entry.id));

  res.json({ ok: true });
});

// ── GET /api/pools/:poolId/crazy-eights/yesterday-winner ──────────────────────
// MLB:  ?date=YYYY-MM-DD  (the day to resolve)
// NHL:  ?date=YYYY-MM-DD  (Saturday of the weekend to resolve; Sunday auto-derived)

router.get("/yesterday-winner", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;
  const date = String(req.query.date ?? "");

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ error: "date must be YYYY-MM-DD" });
    return;
  }

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  // For NHL: date = Saturday; derive Sunday.
  // For NBA: date = Friday; derive Saturday + Sunday.
  let datesToQuery: string[];
  if (pool.sport === "nhl" || pool.sport === "nba") {
    const [y, m, d] = date.split("-").map(Number);
    const extraDays = pool.sport === "nba" ? 2 : 1;
    datesToQuery = [date];
    for (let i = 1; i <= extraDays; i++) {
      datesToQuery.push(new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
    }
  } else if (pool.sandboxMode && pool.sport === "mlb") {
    datesToQuery = mlbHighHeatPickGameDates(date, pool.currentWeek, true);
  } else {
    datesToQuery = [date];
  }

  const poolType = pool.poolType as string;
  const useMultiplierScoring = isFastBreakMultiplierPool(pool);

  if (useMultiplierScoring) {
    const pickRows = await db
      .select({
        userId: pickemPicksTable.userId,
        username: usersTable.username,
        displayName: usersTable.displayName,
        confidencePoints: pickemPicksTable.confidencePoints,
        lockedDecimalOdds: pickemPicksTable.lockedDecimalOdds,
        result: pickemPicksTable.result,
      })
      .from(pickemPicksTable)
      .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
      .where(and(eq(pickemPicksTable.poolId, poolId), inArray(pickemPicksTable.gameDate, datesToQuery)));

    type Agg = {
      userId: number;
      username: string;
      displayName: string | null;
      score: number;
      total: number;
      graded: number;
    };
    const byUser = new Map<number, Agg>();
    for (const pick of pickRows) {
      if (!byUser.has(pick.userId)) {
        byUser.set(pick.userId, {
          userId: pick.userId,
          username: pick.username,
          displayName: pick.displayName ?? null,
          score: 0,
          total: 0,
          graded: 0,
        });
      }
      const row = byUser.get(pick.userId)!;
      row.total += 1;
      if (pick.result != null && pick.result !== "pending") row.graded += 1;
      row.score += crazyEightsCorrectPickPoints(poolType, {
        confidencePoints: pick.confidencePoints,
        lockedDecimalOdds: pick.lockedDecimalOdds,
        result: pick.result,
      });
    }
    const rows = [...byUser.values()].sort((a, b) => b.score - a.score);
    const hasResults = rows.some((r) => r.graded > 0);
    if (!hasResults) {
      res.json({ date, hasResults: false, winners: [] });
      return;
    }
    const allGraded = rows.every((r) => r.graded === r.total);
    if (!allGraded) {
      res.json({ date, hasResults: false, winners: [] });
      return;
    }
    const maxPts = Math.max(...rows.map((r) => r.score));
    const winners = rows
      .filter((r) => r.score === maxPts)
      .map((r) => ({
        userId: r.userId,
        username: r.username,
        displayName: r.displayName,
        confidencePoints: r.score,
      }));
    res.json({ date, hasResults: true, winners });
    return;
  }

  const rows = await db
    .select({
      userId: pickemPicksTable.userId,
      username: usersTable.username,
      displayName: usersTable.displayName,
      confidencePoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0)`,
      total: sql<string>`COUNT(*)`,
      graded: sql<string>`COUNT(*) FILTER (WHERE pickem_picks.result != 'pending')`,
    })
    .from(pickemPicksTable)
    .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
    .where(and(eq(pickemPicksTable.poolId, poolId), inArray(pickemPicksTable.gameDate, datesToQuery)))
    .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
    .orderBy(sql`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0) DESC`);

  const hasResults = rows.some((r) => Number(r.graded) > 0);
  if (!hasResults) {
    res.json({ date, hasResults: false, winners: [] });
    return;
  }

  const allGraded = rows.every((r) => Number(r.graded) === Number(r.total));
  if (!allGraded) {
    res.json({ date, hasResults: false, winners: [] });
    return;
  }

  const maxPts = Math.max(...rows.map((r) => Number(r.confidencePoints)));
  const winners = rows
    .filter((r) => Number(r.confidencePoints) === maxPts)
    .map((r) => ({
      userId: r.userId,
      username: r.username,
      displayName: r.displayName ?? null,
      confidencePoints: Number(r.confidencePoints),
    }));

  res.json({ date, hasResults: true, winners });
});

// ── Weekly date-range helper ───────────────────────────────────────────────────

function getWeekBoundsFromDate(dateStr: string): { weekStart: string; weekEnd: string; weekLabel: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const daysToMon = dow === 0 ? -6 : 1 - dow;
  const monDt = new Date(Date.UTC(y, m - 1, d + daysToMon));
  const sunDt = new Date(Date.UTC(monDt.getUTCFullYear(), monDt.getUTCMonth(), monDt.getUTCDate() + 6));
  const weekStart = monDt.toISOString().slice(0, 10);
  const weekEnd = sunDt.toISOString().slice(0, 10);
  const fmt = (x: Date) => x.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return { weekStart, weekEnd, weekLabel: `${fmt(monDt)} – ${fmt(sunDt)}` };
}

function fmtDayLabel(ds: string): string {
  const [y, m, d] = ds.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
  });
}

// ── GET /api/pools/:poolId/crazy-eights/weekly-leaderboard ────────────────────
// MLB only — aggregates picks across Mon–Sun for the week containing weekOf.
// ?weekOf=YYYY-MM-DD (defaults to today ET)
router.get("/weekly-leaderboard", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  const [entry] = await db
    .select({ id: entriesTable.id })
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const todayEt = getTodayEtDate();
  const startsAt = getMlbWeeklyInitialPeriodStart(pool);
  const poolNotStarted = isMlbWeeklyPreStart(pool);
  const isSandboxMlbBoard = pool.sandboxMode === true;

  let weekStart: string;
  let weekEnd: string;
  let weekLabel: string;
  let isCurrentWeek: boolean;
  let boardWeekNumber: number;

  if (isSandboxMlbBoard) {
    const maxWeek = Math.max(1, pool.currentWeek);
    const requested = parseInt(String(req.query.weekNumber ?? ""), 10);
    boardWeekNumber = Number.isFinite(requested) && requested >= 1 && requested <= maxWeek
      ? requested
      : pool.currentWeek;
    const bounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, boardWeekNumber);
    weekStart = bounds.days[0]!;
    weekEnd = bounds.days[6]!;
    weekLabel = `${bounds.weekLabel} — Sandbox`;
    isCurrentWeek = boardWeekNumber === pool.currentWeek;
  } else {
    const weekOf = String(req.query.weekOf || (poolNotStarted ? startsAt : todayEt));
    const bounds = getWeekBoundsFromDate(weekOf);
    weekStart = bounds.weekStart;
    weekEnd = bounds.weekEnd;
    weekLabel = bounds.weekLabel;
    isCurrentWeek = todayEt >= weekStart && todayEt <= weekEnd;
    boardWeekNumber = pool.currentWeek;
  }

  if (poolNotStarted) {
    res.json({ poolNotStarted: true, startsAt, weekStart, weekEnd, weekLabel, isCurrentWeek: false, players: [] });
    return;
  }

  let sandboxGameDateById = new Map<string, string>();
  if (isSandboxMlbBoard) {
    const bounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, boardWeekNumber);
    const weekGames = await fetchMlbWeekGames(bounds.espnDates);
    for (const g of weekGames) {
      sandboxGameDateById.set(g.id, formatCalendarDateEt(new Date(g.date)));
    }
  }

  const picks = await db
    .select({
      userId: pickemPicksTable.userId,
      username: usersTable.username,
      displayName: usersTable.displayName,
      gameId: pickemPicksTable.gameId,
      gameDate: pickemPicksTable.gameDate,
      confidencePoints: pickemPicksTable.confidencePoints,
      result: pickemPicksTable.result,
    })
    .from(pickemPicksTable)
    .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
    .where(
      isSandboxMlbBoard
        ? and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.week, boardWeekNumber),
        )
        : and(
          eq(pickemPicksTable.poolId, poolId),
          gte(pickemPicksTable.gameDate, weekStart),
          lte(pickemPicksTable.gameDate, weekEnd),
        ),
    );

  type DayData = { pointsEarned: number; pointsPossible: number; pending: number };
  type UserData = { userId: number; username: string; displayName: string | null; days: Map<string, DayData> };
  const byUser = new Map<number, UserData>();

  for (const pick of picks) {
    const bucketDate = isSandboxMlbBoard
      ? (sandboxGameDateById.get(pick.gameId) ?? pick.gameDate)
      : pick.gameDate;
    if (!byUser.has(pick.userId)) {
      byUser.set(pick.userId, { userId: pick.userId, username: pick.username, displayName: pick.displayName, days: new Map() });
    }
    const u = byUser.get(pick.userId)!;
    if (!u.days.has(bucketDate)) {
      u.days.set(bucketDate, { pointsEarned: 0, pointsPossible: 0, pending: 0 });
    }
    const day = u.days.get(bucketDate)!;
    const pts = Number(pick.confidencePoints ?? 0);
    if (pick.result === "correct") {
      day.pointsEarned += pts;
      day.pointsPossible += pts;
    } else if (pick.result === "incorrect" || pick.result === "postponed") {
      day.pointsPossible += pts;
    } else {
      day.pending += pts;
      day.pointsPossible += pts;
    }
  }

  type BaseEntry = {
    userId: number; username: string; displayName: string | null;
    weeklyPoints: number;
    days: Array<{ date: string; dateLabel: string; pointsEarned: number; pointsPossible: number; pending: number }>;
  };

  const baseEntries: BaseEntry[] = Array.from(byUser.values()).map((u) => {
    const days = Array.from(u.days.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, data]) => ({
        date,
        dateLabel: fmtDayLabel(date),
        pointsEarned: data.pointsEarned,
        pointsPossible: data.pointsPossible,
        pending: data.pending,
      }));
    const weeklyPoints = days.reduce((s, day) => s + day.pointsEarned, 0);
    return { userId: u.userId, username: u.username, displayName: u.displayName, weeklyPoints, days };
  });
  baseEntries.sort((a, b) => b.weeklyPoints - a.weeklyPoints);

  // Group by score to detect ties
  const scoreGroupMap = new Map<number, BaseEntry[]>();
  for (const p of baseEntries) {
    if (!scoreGroupMap.has(p.weeklyPoints)) scoreGroupMap.set(p.weeklyPoints, []);
    scoreGroupMap.get(p.weeklyPoints)!.push(p);
  }
  const anyTied = [...scoreGroupMap.values()].some((g) => g.length > 1);

  // Tiebreaker state — only populated when ties exist
  let actualPrimary: number | null = null;
  let actualSecondary: number | null = null;
  const primaryGuessMap = new Map<number, number | null>();
  const secondaryGuessMap = new Map<number, number | null>();

  if (anyTied) {
    // Derive period dates from already-fetched picks (avoids fetching empty days)
    const periodDates = isSandboxMlbBoard
      ? [...sandboxGameDateById.values()].sort()
      : [...new Set(picks.map((p) => p.gameDate))].sort();
    if (periodDates.length > 0) {
      try {
        const sport = pool.sport as string;
        const espnSport = sport === "nhl" ? "nhl" : sport === "nba" ? "nba" : "mlb";
        let tiebreakerGames: EspnGame[] = [];
        if (isSandboxMlbBoard) {
          const bounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, boardWeekNumber);
          tiebreakerGames = await fetchMlbWeekGames(bounds.espnDates);
        } else {
          const dayGameArrays = await Promise.all(
            periodDates.map((d) => fetchGamesForDate(espnSport, d.replace(/-/g, ""))),
          );
          tiebreakerGames = dayGameArrays.flat();
        }
        const lastGame = tiebreakerGames
          .filter((g) => g.isCompleted && g.homeScore != null && g.awayScore != null)
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
          .at(-1) ?? null;

        if (lastGame) {
          if (sport === "nhl") {
            const stats = await fetchNhlTiebreakerStats(lastGame.id);
            actualPrimary = stats.shotsOnGoal;
            actualSecondary = stats.penaltyMinutes;
          } else if (sport === "nba") {
            const stats = await fetchNbaTiebreakerStats(lastGame.id);
            actualPrimary =
              stats.totalPoints ??
              (lastGame.homeScore != null && lastGame.awayScore != null
                ? lastGame.homeScore + lastGame.awayScore
                : null);
            actualSecondary = stats.threePointersMade;
          } else {
            // MLB: runs = combined score; strikeouts from MLB Stats API
            actualPrimary =
              lastGame.homeScore != null && lastGame.awayScore != null
                ? lastGame.homeScore + lastGame.awayScore
                : null;
            actualSecondary = await fetchSingleGameStrikeouts(lastGame, periodDates[0]!);
          }
        }
      } catch {
        // Actuals unavailable — tied players will share ranks
      }
    }

    // Fetch tiebreaker guesses for tied players only
    const tiedUserIds = [...scoreGroupMap.values()]
      .filter((g) => g.length > 1)
      .flatMap((g) => g.map((p) => p.userId));
    if (tiedUserIds.length > 0) {
      const sport = pool.sport as string;
      const tieEntries = await db
        .select({
          userId: entriesTable.userId,
          tiebreakerRuns: entriesTable.tiebreakerRuns,
          tiebreakerStrikeouts: entriesTable.tiebreakerStrikeouts,
          tiebreakerShotsOnGoal: entriesTable.tiebreakerShotsOnGoal,
          tiebreakerPenaltyMinutes: entriesTable.tiebreakerPenaltyMinutes,
          tiebreakerPoints: entriesTable.tiebreakerPoints,
          tiebreakerThrees: entriesTable.tiebreakerThrees,
        })
        .from(entriesTable)
        .where(and(eq(entriesTable.poolId, poolId), inArray(entriesTable.userId, tiedUserIds)));

      for (const e of tieEntries) {
        if (sport === "nhl") {
          primaryGuessMap.set(e.userId, e.tiebreakerShotsOnGoal ?? null);
          secondaryGuessMap.set(e.userId, e.tiebreakerPenaltyMinutes ?? null);
        } else if (sport === "nba") {
          primaryGuessMap.set(e.userId, e.tiebreakerPoints ?? null);
          secondaryGuessMap.set(e.userId, e.tiebreakerThrees ?? null);
        } else {
          primaryGuessMap.set(e.userId, e.tiebreakerRuns ?? null);
          secondaryGuessMap.set(e.userId, e.tiebreakerStrikeouts ?? null);
        }
      }
    }
  }

  // Iteratively split a tied group using resolveSequentialTiebreaker so we get
  // a fully ordered list of sub-groups (not just the top winner set).
  function splitGroupSequentially(tiedIds: number[]): number[][] {
    const result: number[][] = [];
    let remaining = [...tiedIds];
    while (remaining.length > 0) {
      if (remaining.length === 1) { result.push(remaining); break; }
      const winnerSet = resolveSequentialTiebreaker(
        remaining, primaryGuessMap, secondaryGuessMap, actualPrimary, actualSecondary,
      );
      if (winnerSet === null) { result.push(remaining); break; } // irresolvable co-group
      result.push([...winnerSet]);
      remaining = remaining.filter((id) => !winnerSet.has(id));
    }
    return result;
  }

  // Build final ranked players — sequential tiebreaker applied within each score group
  const players: Array<BaseEntry & { rank: number; potSplit: boolean }> = [];
  let currentRank = 1;
  const sortedGroups = [...scoreGroupMap.entries()].sort(([a], [b]) => b - a);
  for (const [, group] of sortedGroups) {
    if (group.length === 1) {
      players.push({ ...group[0], rank: currentRank, potSplit: false });
      currentRank++;
      continue;
    }
    // Apply sequential tiebreaker: returns ordered sub-groups
    const subGroups = splitGroupSequentially(group.map((p) => p.userId));
    for (const subGroup of subGroups) {
      const subPlayers = subGroup.map((uid) => group.find((p) => p.userId === uid)!);
      for (const p of subPlayers) {
        players.push({ ...p, rank: currentRank, potSplit: subGroup.length > 1 });
      }
      currentRank += subGroup.length;
    }
  }

  res.json({
    weekStart,
    weekEnd,
    weekLabel,
    isCurrentWeek,
    players,
    ...(isSandboxMlbBoard ? { sandboxMode: true, weekNumber: boardWeekNumber, maxWeek: pool.currentWeek } : {}),
  });
});

// ── GET /api/pools/:poolId/crazy-eights/tiebreaker-summary ───────────────────
// Returns tiebreaker actuals + per-player guesses/deltas for closed crazy_8s pools.
// hadTiebreaker = false when no tied score groups existed (no tiebreaker was needed).
router.get("/tiebreaker-summary", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if (!isCrazyEightsFamilyPoolType(pool.poolType as string)) {
    res.status(400).json({ error: "Not a crazy_8s pool" });
    return;
  }

  const [entry] = await db.select({ id: entriesTable.id }).from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId))).limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }
  if (isMlbWeeklyPreStart(pool)) {
    res.json({ poolNotStarted: true, startsAt: getMlbWeeklyInitialPeriodStart(pool), hadTiebreaker: false });
    return;
  }

  // Pool still active → no tiebreaker summary yet
  if (pool.isActive) { res.json({ hadTiebreaker: false }); return; }

  // 1. Get all entries with tiebreaker guesses and user info
  const [allEntries, allPicks] = await Promise.all([
    db.select({
      userId: entriesTable.userId,
      username: usersTable.username,
      displayName: usersTable.displayName,
      tiebreakerRuns: entriesTable.tiebreakerRuns,
      tiebreakerStrikeouts: entriesTable.tiebreakerStrikeouts,
      tiebreakerShotsOnGoal: entriesTable.tiebreakerShotsOnGoal,
      tiebreakerPenaltyMinutes: entriesTable.tiebreakerPenaltyMinutes,
      tiebreakerPoints: entriesTable.tiebreakerPoints,
      tiebreakerThrees: entriesTable.tiebreakerThrees,
    }).from(entriesTable)
      .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
      .where(eq(entriesTable.poolId, poolId)),
    db.select({
      userId: pickemPicksTable.userId,
      confidencePoints: pickemPicksTable.confidencePoints,
      lockedDecimalOdds: pickemPicksTable.lockedDecimalOdds,
      result: pickemPicksTable.result,
      gameDate: pickemPicksTable.gameDate,
    }).from(pickemPicksTable).where(eq(pickemPicksTable.poolId, poolId)),
  ]);

  if (allPicks.length === 0) { res.json({ hadTiebreaker: false }); return; }

  // 2. Compute per-user confidence-point totals and collect period dates
  const scoreByUser = new Map<number, number>();
  const periodDates = new Set<string>();
  const poolType = pool.poolType as string;
  for (const pick of allPicks) {
    periodDates.add(pick.gameDate);
    if (!scoreByUser.has(pick.userId)) scoreByUser.set(pick.userId, 0);
    const pts = crazyEightsCorrectPickPoints(poolType, {
      confidencePoints: pick.confidencePoints,
      lockedDecimalOdds: pick.lockedDecimalOdds,
      result: pick.result,
    });
    if (pts > 0) {
      scoreByUser.set(pick.userId, scoreByUser.get(pick.userId)! + pts);
    }
  }

  // 3. Detect tied groups (players sharing the same score total)
  const scoreGroups = new Map<number, number[]>();
  for (const [uid, score] of scoreByUser.entries()) {
    if (!scoreGroups.has(score)) scoreGroups.set(score, []);
    scoreGroups.get(score)!.push(uid);
  }
  const tiedUserIds: number[] = [];
  for (const group of scoreGroups.values()) {
    if (group.length > 1) tiedUserIds.push(...group);
  }
  if (tiedUserIds.length === 0) { res.json({ hadTiebreaker: false }); return; }

  if (isFastBreakMultiplierPool(pool)) {
    res.json({ hadTiebreaker: false });
    return;
  }

  // 4. Re-fetch period games to identify the last completed tiebreaker game
  //    (same "last completed game" logic as resolveCrazyEightsPeriod)
  const sport = pool.sport as string;
  const sortedDates = [...periodDates].sort();
  const espnSport = sport === "nhl" ? "nhl" : sport === "nba" ? "nba" : "mlb";
  const dayGameArrays = await Promise.all(
    sortedDates.map(d => fetchGamesForDate(espnSport, d.replace(/-/g, "")))
  );
  const allGames = dayGameArrays.flat();
  const completedGames = allGames
    .filter(g => g.isCompleted && g.homeScore != null && g.awayScore != null)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const lastGame = completedGames.at(-1) ?? null;

  // 5. Fetch actual tiebreaker stats from ESPN / MLB Stats API
  let actualStat1: number | null = null;
  let actualStat2: number | null = null;

  if (lastGame) {
    if (sport === "nhl") {
      const stats = await fetchNhlTiebreakerStats(lastGame.id);
      actualStat1 = stats.shotsOnGoal;
      actualStat2 = stats.penaltyMinutes;
    } else if (sport === "nba") {
      const stats = await fetchNbaTiebreakerStats(lastGame.id);
      actualStat1 = stats.totalPoints ??
        (lastGame.homeScore != null && lastGame.awayScore != null
          ? lastGame.homeScore + lastGame.awayScore
          : null);
      actualStat2 = stats.threePointersMade;
    } else {
      // MLB: runs = combined score; strikeouts from MLB Stats API
      actualStat1 = lastGame.homeScore != null && lastGame.awayScore != null
        ? lastGame.homeScore + lastGame.awayScore
        : null;
      actualStat2 = await fetchSingleGameStrikeouts(lastGame, sortedDates[0]!);
    }
  }

  // 6. Build per-player guesses and deltas for all tied players
  const entryMap = new Map(allEntries.map(e => [e.userId, e]));
  const tiedPlayers = tiedUserIds
    .map(uid => {
      const e = entryMap.get(uid);
      if (!e) return null;
      let stat1Guess: number | null = null;
      let stat2Guess: number | null = null;
      if (sport === "nhl") {
        stat1Guess = e.tiebreakerShotsOnGoal ?? null;
        stat2Guess = e.tiebreakerPenaltyMinutes ?? null;
      } else if (sport === "nba") {
        stat1Guess = e.tiebreakerPoints ?? null;
        stat2Guess = e.tiebreakerThrees ?? null;
      } else {
        stat1Guess = e.tiebreakerRuns ?? null;
        stat2Guess = e.tiebreakerStrikeouts ?? null;
      }
      const diff1 = stat1Guess != null && actualStat1 != null ? Math.abs(stat1Guess - actualStat1) : null;
      const diff2 = stat2Guess != null && actualStat2 != null ? Math.abs(stat2Guess - actualStat2) : null;
      return {
        userId: e.userId,
        username: e.username,
        displayName: e.displayName ?? null,
        stat1Guess,
        stat2Guess,
        diff1,
        diff2,
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  res.json({ hadTiebreaker: true, actualStat1, actualStat2, tiedPlayers });
});

async function assertCrazyEightsCommissioner(
  poolId: number,
  userId: number,
): Promise<
  | { ok: true; pool: typeof poolsTable.$inferSelect }
  | { ok: false; status: number; error: string }
> {
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) return { ok: false, status: 404, error: "Pool not found" };
  if (
    !isCrazyEightsCommissionerBalancesPool({
      sport: pool.sport,
      poolType: pool.poolType as string,
      isRecurring: pool.isRecurring,
      entryFee: pool.entryFee,
    })
  ) {
    return {
      ok: false,
      status: 400,
      error: "Commissioner balances are only for paid recurring Hit the Ice, Fast Break, Multiplier, and MLB High Heat pools",
    };
  }

  const isCommissioner = pool.commissionerId === userId;
  const [userRow] = await db
    .select({ role: usersTable.role })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!isCommissioner && userRow?.role !== "admin") {
    return { ok: false, status: 403, error: "Commissioner or admin only" };
  }

  return { ok: true, pool };
}

// GET /api/pools/:poolId/crazy-eights/commissioner-balances
router.get("/commissioner-balances", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const auth = await assertCrazyEightsCommissioner(poolId, req.user!.id);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const sheet = await buildCrazyEightsCommissionerBalanceSheet(auth.pool, poolId);
  res.json(sheet);
});

// PATCH /api/pools/:poolId/crazy-eights/commissioner-balances
router.patch("/commissioner-balances", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const auth = await assertCrazyEightsCommissioner(poolId, req.user!.id);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const body = req.body as {
    entryPaid?: { userId: number; paid: boolean };
    entryWeeksCollected?: { userId: number; weeksCollected: number };
    periodPaid?: { periodKey: string; paid: boolean };
    mergeDeviceState?: { entryUserIds?: number[]; periodKeys?: string[] };
  };
  try {
    const sheet = await patchCrazyEightsCommissionerLedger(poolId, body, auth.pool);
    res.json(sheet);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

export default router;
