import { Router } from "express";
import { db } from "@workspace/db";
import { poolsTable, entriesTable, usersTable, picksTable, pickemPicksTable, wcBracketPicksTable, mlbBracketPicksTable, mlbBracketSlotsTable, nflBracketPicksTable, nflBracketSlotsTable, nflDivisionPredictorPicksTable, nhlDivisionPredictorPicksTable, groupStagePredictorPicksTable, sandboxGameScoresTable, weekResultsTable, mlbBracketResultsTable, wcBracketResultsTable, groupStageResultsTable, nflConfidenceResultsTable, nflDivisionResultsTable, nhlDivisionResultsTable } from "@workspace/db";
import { eq, and, count, ne, inArray, or, lte, isNotNull, gt, sql } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import { nanoid } from "../lib/nanoid";
import {
  fetchGamesForDate,
  fetchGamesForDateChecked,
  getTodayEtDate,
  fetchNflGamesByWeek,
  fetchNhlGamesByWeek,
  fetchNbaGamesByWeek,
  fetchSuperLeagueGamesForDate,
  getSuperLeagueWeekBoundsEt,
  getMlbWeekBounds,
  fetchCurrentChampionsLeagueSlate,
} from "../lib/espn";
import { validateNbaPoolCreation } from "../lib/nba-pool-creation-validation";
import { fetchNbaSurvivorGamesByWeek } from "../lib/nba-survivor-slate";
import { bracketBlueprint, type MlbField, SANDBOX_MLB_FIELD } from "../lib/mlb-bracket";
import { bracketBlueprint as nflBracketBlueprint, type NflField, SANDBOX_NFL_FIELD } from "../lib/nfl-bracket";
import { validateMlbPoolCreation } from "../lib/mlb-pool-creation-validation";
import { validateNflBracketPoolCreation } from "../lib/nfl-pool-creation-validation";
import { getNdpLockState } from "../lib/ndp-lock";
import { getNhlNdpLockState } from "../lib/nhl-ndp-lock";
import { isWeeklyBonusPoolType, resolvePoolStart, resolveWeeklyBonusThreshold, type PoolStartPool } from "../lib/pool-start";
import { effectivePoolIsRecurring, resolveIsRecurringOnCreate } from "../lib/pool-recurring";
import { resolveMlbWeeklyStartDate } from "../lib/mlb-weekly-period";
import { resolveMlsWeeklyStartDate } from "../lib/mls-weekly-period";
import { resolveNbaAtsStartDate } from "../lib/nba-ats-period";
import { resolveSuperLeagueStartDate } from "../lib/superleague-period";
import { resolveNhlPoolInitialPeriodStart, shouldResolveNhlPoolInitialPeriod } from "../lib/nhl-pool-period";
import { sportPoolStatusTable } from "@workspace/db";
import { loadSandboxLivePoolIds, poolSlateHasLiveGames } from "../lib/pool-slate-live";
import { resolveStoredDoubleElimination } from "../lib/pool-double-elimination";
import { normalizeWeeklyPickEmPayoutModelForCreate, resolveWeeklyPickEmPayoutModel } from "../lib/weekly-pickem-payout-model";

const router = Router();
const SEASON_LONG_POOL_TYPES = new Set(["season", "pickem_season", "nfl_confidence"]);
const SEASON_LONG_CANCEL_ERROR = "Season-long pools cannot be cancelled early. They must run to the natural end of the season.";

function generateInviteCode() {
  return nanoid(8).toUpperCase();
}

type PoolRow = typeof poolsTable.$inferSelect;

function datesInRange(start: string, end: string): string[] {
  const cursor = new Date(`${start}T00:00:00Z`);
  const finish = new Date(`${end}T00:00:00Z`);
  const dates: string[] = [];
  while (cursor <= finish) {
    dates.push(cursor.toISOString().slice(0, 10).replace(/-/g, ""));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/** One policy adapter shared by public previews and the write-time join guard. */
async function getPoolStartState(pool: PoolRow) {
  const policyPool: PoolStartPool = {
    id: pool.id, sport: pool.sport, poolType: pool.poolType, currentWeek: pool.currentWeek,
    startWeek: pool.startWeek, season: pool.season, isPreseason: pool.isPreseason,
    pickFrequency: pool.pickFrequency, sandboxMode: pool.sandboxMode, createdAt: pool.createdAt,
    initialPeriodStart: pool.initialPeriodStart,
  };
  const startState = await resolvePoolStart(policyPool, {
    now: () => new Date(),
    persistedStarted: async (candidate) => {
      // Pending picks/predictions are deliberately excluded: they can be made
      // before kickoff. Only grading/progression records survive an outage.
      const [[survivorPick], [weekResult], [mlbBracketResult], [wcBracketResult], [groupResult], [confidenceResult], [divisionResult], [nhlDivisionResult], [entryEvidence]] = await Promise.all([
        db.select({ n: count() }).from(picksTable).where(and(eq(picksTable.poolId, candidate.id), ne(picksTable.result, "pending"))),
        db.select({ n: count() }).from(weekResultsTable).where(eq(weekResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(mlbBracketResultsTable).where(eq(mlbBracketResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(wcBracketResultsTable).where(eq(wcBracketResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(groupStageResultsTable).where(eq(groupStageResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(nflConfidenceResultsTable).where(eq(nflConfidenceResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(nflDivisionResultsTable).where(eq(nflDivisionResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(nhlDivisionResultsTable).where(eq(nhlDivisionResultsTable.poolId, candidate.id)),
        db.select({ n: count() }).from(entriesTable).where(and(eq(entriesTable.poolId, candidate.id), or(isNotNull(entriesTable.eliminatedWeek), eq(entriesTable.finalWinner, true), isNotNull(entriesTable.finishPosition)))),
      ]);
      return Number(survivorPick.n) > 0 || Number(weekResult.n) > 0 ||
        Number(mlbBracketResult.n) > 0 || Number(wcBracketResult.n) > 0 ||
        Number(groupResult.n) > 0 || Number(confidenceResult.n) > 0 ||
        Number(divisionResult.n) > 0 || Number(nhlDivisionResult.n) > 0 ||
        Number(entryEvidence.n) > 0 ||
        (candidate.poolType !== "nfl_confidence_weekly"
          && candidate.currentWeek > (candidate.startWeek ?? 1));
    },
    nflConfidenceWeeklyEvidence: async (candidate) => {
      const [[gradedPickem], [confidenceResults]] = await Promise.all([
        db
          .select({ n: count() })
          .from(pickemPicksTable)
          .where(and(eq(pickemPicksTable.poolId, candidate.id), ne(pickemPicksTable.result, "pending"))),
        db
          .select({ n: count() })
          .from(nflConfidenceResultsTable)
          .where(eq(nflConfidenceResultsTable.poolId, candidate.id)),
      ]);
      return {
        hasGradedPickemPicks: Number(gradedPickem.n) > 0,
        hasConfidenceWeekResults: Number(confidenceResults.n) > 0,
      };
    },
    sandboxStarted: async (candidate) => {
      const [row] = await db.select({ n: count() }).from(sandboxGameScoresTable).where(and(
        eq(sandboxGameScoresTable.poolId, candidate.id),
        inArray(sandboxGameScoresTable.gameStatus, ["q1", "q2", "half", "q3", "q4", "in_progress", "final"]),
      ));
      return Number(row.n) > 0;
    },
    ndpStarted: async (candidate) => (
      candidate.poolType === "nhl_division_predictor"
        ? getNhlNdpLockState(candidate.season, candidate.sandboxMode)
        : getNdpLockState(candidate.season, candidate.sandboxMode)
    ).then((state) => state.locked),
    mlbWeeklyDeadline: (candidate) => getMlbWeekBounds(candidate.createdAt, candidate.currentWeek).deadline,
    gamesFor: async (candidate, kind) => {
      if (kind === "nfl") {
        // A mid-season/season NFL pool opens at its configured first week.
        const week = candidate.startWeek ?? candidate.currentWeek;
        return fetchNflGamesByWeek(week, candidate.season, candidate.isPreseason ? 1 : 2);
      }
      if (kind === "superleague") {
        const bounds = getSuperLeagueWeekBoundsEt(getTodayEtDate());
        return (await Promise.all(datesInRange(bounds.weekStart, bounds.weekEnd).map(fetchSuperLeagueGamesForDate))).flat();
      }
      if (candidate.sport === "nhl") {
        return fetchNhlGamesByWeek(
          candidate.createdAt,
          candidate.currentWeek,
          candidate.isPreseason ? 1 : 2,
          candidate.initialPeriodStart,
        );
      }
      if (candidate.sport === "nba") {
        if (candidate.poolType === "season") {
          return fetchNbaSurvivorGamesByWeek(candidate.createdAt, candidate.currentWeek);
        }
        return fetchNbaGamesByWeek(candidate.createdAt, candidate.currentWeek);
      }
      if (candidate.sport === "mlb" && candidate.pickFrequency === "weekly") {
        const bounds = getMlbWeekBounds(candidate.createdAt, candidate.currentWeek);
        return (await Promise.all(bounds.espnDates.map((date) => fetchGamesForDate("mlb", date)))).flat();
      }
      return fetchGamesForDate(candidate.sport, getTodayEtDate().replace(/-/g, ""));
    },
  });

  return startState;
}

function formatPool(pool: PoolRow, memberCount: number, activeCount: number, commissionerName: string) {
  return {
    id: pool.id,
    name: pool.name,
    sport: pool.sport,
    poolType: pool.poolType,
    startWeek: pool.startWeek ?? null,
    initialPeriodStart: pool.initialPeriodStart ?? null,
    description: pool.description,
    inviteCode: pool.inviteCode,
    currentWeek: pool.currentWeek,
    season: pool.season,
    isActive: pool.isActive,
    memberCount,
    activeCount,
    commissionerId: pool.commissionerId,
    commissionerName,
    maxEntries: pool.maxEntries,
    entryFee: pool.entryFee,
    prizePot: pool.prizePot,
    prizeStructure: pool.prizeStructure ?? null,
    prizeMode: pool.prizeMode ?? "fixed",
    doubleElimination: pool.doubleElimination,
    pickFrequency: pool.pickFrequency,
    isRecurring: effectivePoolIsRecurring(pool),
    minEntries: pool.minEntries ?? null,
    closureReason: pool.closureReason ?? null,
    createdAt: pool.createdAt.toISOString(),
    endedAt: pool.endedAt?.toISOString() ?? null,
    sandboxMode: pool.sandboxMode ?? false,
    sandboxWeek: pool.sandboxWeek ?? 1,
    isPreseason: pool.isPreseason ?? false,
    pickemScoringMode: pool.pickemScoringMode ?? "straight",
  };
}

// GET /api/pools — active lobby: pools that are active OR ended within the last 2 days
router.get("/", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  const memberships = await db.select({ poolId: entriesTable.poolId })
    .from(entriesTable)
    .where(eq(entriesTable.userId, userId));

  const poolIds = memberships.map(m => m.poolId);
  if (poolIds.length === 0) {
    res.json([]);
    return;
  }

  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

  const pools = await db.select().from(poolsTable)
    .where(and(
      inArray(poolsTable.id, poolIds),
      or(
        eq(poolsTable.isActive, true),
        and(isNotNull(poolsTable.endedAt), gt(poolsTable.endedAt, twoDaysAgo))
      )
    ));

  // ── Compute hasLiveGames per pool (slate-scoped, not whole sport) ───────
  const sandboxPoolIds = pools.filter((p) => p.sandboxMode).map((p) => p.id);
  const sandboxLiveSet = await loadSandboxLivePoolIds(sandboxPoolIds);

  const result = await Promise.all(pools.map(async (pool) => {
    const [{ total }] = await db.select({ total: count() }).from(entriesTable).where(eq(entriesTable.poolId, pool.id));
    const [{ active }] = await db.select({ active: count() }).from(entriesTable).where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));
    const [commissioner] = await db.select({ username: usersTable.username }).from(usersTable).where(eq(usersTable.id, pool.commissionerId));
    const hasLiveGames = await poolSlateHasLiveGames(
      {
        id: pool.id,
        sport: pool.sport as string,
        poolType: pool.poolType as string,
        pickFrequency: pool.pickFrequency as string,
        currentWeek: pool.currentWeek,
        season: pool.season,
        isPreseason: pool.isPreseason,
        sandboxMode: pool.sandboxMode,
        isActive: pool.isActive,
        createdAt: pool.createdAt instanceof Date ? pool.createdAt : new Date(pool.createdAt),
        initialPeriodStart: pool.initialPeriodStart,
      },
      sandboxLiveSet,
    );
    return { ...formatPool(pool, Number(total), Number(active), commissioner?.username ?? ""), hasLiveGames };
  }));

  res.json(result);
});

// GET /api/pools/past — pools ended >2 days ago; cleanup retains them for 6 calendar months
router.get("/past", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  const memberships = await db.select({ poolId: entriesTable.poolId })
    .from(entriesTable)
    .where(eq(entriesTable.userId, userId));

  const poolIds = memberships.map(m => m.poolId);
  if (poolIds.length === 0) {
    res.json([]);
    return;
  }

  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

  const SURVIVOR_POOL_TYPES = ["season", "weekly", "mid_season"] as const;

  const pools = await db.select().from(poolsTable)
    .where(and(
      inArray(poolsTable.id, poolIds),
      eq(poolsTable.isActive, false),
      isNotNull(poolsTable.endedAt),
      lte(poolsTable.endedAt, twoDaysAgo),
    ));

  const result = await Promise.all(pools.map(async (pool) => {
    const [{ total }] = await db.select({ total: count() }).from(entriesTable).where(eq(entriesTable.poolId, pool.id));
    const [commissioner] = await db.select({ username: usersTable.username }).from(usersTable).where(eq(usersTable.id, pool.commissionerId));

    let winnerName: string | null = null;
    if ((SURVIVOR_POOL_TYPES as readonly string[]).includes(pool.poolType)) {
      const alive = await db
        .select({ username: usersTable.username, displayName: usersTable.displayName })
        .from(entriesTable)
        .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
        .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")))
        .limit(1);
      if (alive.length === 1) {
        winnerName = alive[0].displayName ?? alive[0].username;
      }
    }

    return {
      id: pool.id,
      name: pool.name,
      sport: pool.sport,
      poolType: pool.poolType,
      currentWeek: pool.currentWeek,
      season: pool.season,
      memberCount: Number(total),
      commissionerId: pool.commissionerId,
      commissionerName: commissioner?.username ?? null,
      endedAt: pool.endedAt!.toISOString(),
      winnerName,
    };
  }));

  res.json(result);
});

// POST /api/pools
router.post("/", requireAuth, async (req, res) => {
  if (process.env.POOL_CREATION_OPEN !== "true" && req.user!.role !== "admin") {
    res.status(403).json({ error: "Pool creation is not yet available." });
    return;
  }

  const {
    name, sport, description, maxEntries, minEntries, entryFee, prizeStructure,
    currentWeek, season, poolType, startWeek, initialPeriodStart, doubleElimination,
    pickFrequency, isRecurring, sandboxMode, isPreseason,
    weeklyBonusEnabled: requestedWeeklyBonusEnabled,
    weeklyBonusAmount: requestedWeeklyBonusAmount,
    weeklyBonusMinPlayers: requestedWeeklyBonusMinPlayers,
  } = req.body;
  const prizeMode = "pct" as const;

  if (!name || !sport) {
    res.status(400).json({ error: "name and sport are required" });
    return;
  }

  const resolvedPoolType = (poolType as typeof poolsTable.$inferInsert["poolType"]) ?? "season";
  const earlyPickFrequency =
    pickFrequency === "daily" && ["mlb", "intl"].includes(sport) ? "daily" : "weekly";
  const earlyIsRecurring = resolveIsRecurringOnCreate(resolvedPoolType, isRecurring);
  const weeklyPickEmPayoutModel = normalizeWeeklyPickEmPayoutModelForCreate({
    sport,
    poolType: resolvedPoolType,
    pickFrequency: earlyPickFrequency,
    isRecurring: earlyIsRecurring,
    requested: req.body.weeklyPickEmPayoutModel,
  });
  const effectiveWeeklyBonusRequested =
    weeklyPickEmPayoutModel === "period_pot" ? false : requestedWeeklyBonusEnabled === true;
  const [sportPoolStatus] = await db.select({ status: sportPoolStatusTable.status })
    .from(sportPoolStatusTable)
    .where(eq(sportPoolStatusTable.sport, sport))
    .limit(1);
  if (sportPoolStatus) {
    const seasonOverBlocked = sportPoolStatus.status === "season_over" && sandboxMode !== true;
    const nonAdminBlocked = req.user!.role !== "admin" && sportPoolStatus.status !== "open";
    if (seasonOverBlocked || nonAdminBlocked) {
      res.status(403).json({
        error: sportPoolStatus.status === "coming_soon"
          ? "This sport isn't open for new pools yet — coming soon!"
          : sportPoolStatus.status === "season_over"
            ? "See you next season!"
            : "This sport is temporarily offline for maintenance — check back soon!",
      });
      return;
    }
  }
  const nbaCreatedAt = sport === "nba" ? new Date() : undefined;
  let mlbPostseasonField: MlbField | null = null;
  let nflPostseasonField: NflField | null = null;
  if (sandboxMode === true && req.user!.role !== "admin") {
    res.status(403).json({ error: "Only admins can create sandbox pools." });
    return;
  }
  const nbaCreationError = await validateNbaPoolCreation({
    sport,
    poolType: resolvedPoolType,
    sandboxMode: sandboxMode === true,
    createdAt: nbaCreatedAt ?? new Date(),
  });
  if (nbaCreationError) {
    res.status(nbaCreationError.status).json({ error: nbaCreationError.error });
    return;
  }
  const weeklyBonusEligible = isWeeklyBonusPoolType({
    poolType: resolvedPoolType,
    sport,
    pickFrequency: pickFrequency ?? "weekly",
    isRecurring: isRecurring === true,
  });
  const hasWeeklyBonusSettings =
    effectiveWeeklyBonusRequested ||
    requestedWeeklyBonusAmount !== undefined && requestedWeeklyBonusAmount !== null && requestedWeeklyBonusAmount !== "" ||
    requestedWeeklyBonusMinPlayers !== undefined && requestedWeeklyBonusMinPlayers !== null && requestedWeeklyBonusMinPlayers !== "";
  if (!weeklyBonusEligible && hasWeeklyBonusSettings) {
    res.status(400).json({ error: "Weekly bonus prizes are only available for NFL Pick-Em Season, NFL Confidence Season, and NHL recurring weekly Pick-Em pools" });
    return;
  }

  const weeklyBonusEnabled = weeklyBonusEligible && effectiveWeeklyBonusRequested;
  const weeklyBonusAmount = Number(requestedWeeklyBonusAmount);
  const weeklyBonusMinPlayers = Number(requestedWeeklyBonusMinPlayers);
  if (weeklyBonusEnabled && (!Number.isFinite(weeklyBonusAmount) || weeklyBonusAmount <= 0)) {
    res.status(400).json({ error: "Weekly prize amount must be greater than $0" });
    return;
  }
  if (weeklyBonusEnabled && (!Number.isInteger(weeklyBonusMinPlayers) || weeklyBonusMinPlayers < 1)) {
    res.status(400).json({ error: "Minimum players required must be a whole number of at least 1" });
    return;
  }
  if (resolvedPoolType === "mlb_bracket" && sport !== "mlb") {
    res.status(400).json({ error: "MLB Postseason Bracket pools require MLB" });
    return;
  }
  const nflCreation = await validateNflBracketPoolCreation({
    sport,
    poolType: resolvedPoolType,
    sandboxMode: sandboxMode === true,
    season: season ?? new Date().getFullYear(),
  });
  if (!nflCreation.ok) {
    res.status(nflCreation.status).json({ error: nflCreation.error });
    return;
  }
  nflPostseasonField = nflCreation.nflPostseasonField;
  const mlbCreation = await validateMlbPoolCreation({
    sport,
    poolType: resolvedPoolType,
    sandboxMode: sandboxMode === true,
    season: season ?? new Date().getFullYear(),
  });
  if (!mlbCreation.ok) {
    res.status(mlbCreation.status).json({ error: mlbCreation.error });
    return;
  }
  mlbPostseasonField = mlbCreation.mlbPostseasonField;
  if (resolvedPoolType === "mid_season" && !startWeek) {
    res.status(400).json({ error: "startWeek is required for mid_season pools" });
    return;
  }

  const dailySports = ["mlb", "intl"];
  const resolvedPickFrequency = (pickFrequency === "daily" && dailySports.includes(sport)) ? "daily" : "weekly";
  let resolvedInitialPeriodStart =
    sport === "mlb" && (resolvedPoolType === "pickem" || resolvedPoolType === "crazy_8s") && resolvedPickFrequency === "weekly"
      ? resolveMlbWeeklyStartDate(initialPeriodStart)
      : sport === "mls" && resolvedPoolType === "pickem" && resolvedPickFrequency === "weekly"
        ? resolveMlsWeeklyStartDate(initialPeriodStart)
      : sport === "superleague" && resolvedPoolType === "pickem" && resolvedPickFrequency === "weekly"
        ? resolveSuperLeagueStartDate(initialPeriodStart)
      : sport === "nba" && (
        resolvedPoolType === "nba_ats"
        || resolvedPoolType === "fast_break_multiplier"
        || resolvedPoolType === "crazy_8s"
      )
        ? resolveNbaAtsStartDate(initialPeriodStart)
      : null;

  if (shouldResolveNhlPoolInitialPeriod({
    sport,
    poolType: resolvedPoolType,
    pickFrequency: resolvedPickFrequency,
    sandboxMode: sandboxMode === true,
  })) {
    const nhlCreationPeriod = await resolveNhlPoolInitialPeriodStart(
      new Date(),
      (date) => fetchGamesForDateChecked("nhl", date, 2, true),
    );
    if (!nhlCreationPeriod.ok) {
      res.status(nhlCreationPeriod.status).json({
        error: nhlCreationPeriod.error,
        retryable: nhlCreationPeriod.retryable,
      });
      return;
    }
    resolvedInitialPeriodStart = nhlCreationPeriod.initialPeriodStart;
  }

  // commissionerCut: integer 0–15, default 0.
  const rawCut = req.body.commissionerCut ?? 0;
  const commissionerCut = Number(rawCut);
  const showCommissionerCut: boolean = req.body.showCommissionerCut === true;
  if (!Number.isInteger(commissionerCut) || commissionerCut < 0 || commissionerCut > 15) {
    res.status(400).json({ error: "commissionerCut must be an integer between 0 and 15" });
    return;
  }

  // prizeStructure amounts are percentages (0–100). prizePot is always null
  // (computed at payout time as entryFee × actualEntries).
  const resolvedPrizeStructure = Array.isArray(prizeStructure) && prizeStructure.length > 0
    ? prizeStructure as Array<{ place: number; amount: number }>
    : null;
  const resolvedPrizePot: number | null = null;

  // Validate that prizeStructure % + commissionerCut sums to exactly 100 (±0.5 tolerance).
  if (resolvedPrizeStructure) {
    const pctSum = resolvedPrizeStructure.reduce((sum, p) => sum + (p.amount ?? 0), 0);
    const total = pctSum + commissionerCut;
    if (Math.abs(total - 100) > 0.5) {
      res.status(400).json({
        error: `Prize percentages + commissioner cut must sum to 100 (got ${total.toFixed(2)})`,
      });
      return;
    }
  }

  // Crazy 8's MLB pools require enough games on today's live slate (sandbox uses anchor schedule).
  if (resolvedPoolType === "crazy_8s" && sport === "mlb" && sandboxMode !== true) {
    const todayEt = getTodayEtDate();
    const todayEspn = todayEt.replace(/-/g, "");
    const todayGames = await fetchGamesForDate("mlb", todayEspn);
    if (todayGames.length < 4) {
      res.status(400).json({ error: "Not enough games today — High Heat requires at least 4 MLB games. See you tomorrow!" });
      return;
    }
  }

  const resolvedSeason = season ?? new Date().getFullYear();

  if (sport === "nhl" && resolvedPoolType === "nhl_division_predictor") {
    const lockState = await getNhlNdpLockState(resolvedSeason, sandboxMode === true);
    if (lockState.locked) {
      res.status(423).json({
        error: `NHL Division Predictor picks for the ${resolvedSeason} season are locked because the regular season has started.`,
      });
      return;
    }
  }

  if (sport === "nfl" && resolvedPoolType === "nfl_division_predictor") {
    const lockState = await getNdpLockState(resolvedSeason, sandboxMode === true);
    if (lockState.locked) {
      res.status(423).json({
        error: `NFL Division Predictor pools for the ${resolvedSeason} season cannot be created because the regular season has started.`,
      });
      return;
    }
  }

  const inviteCode = generateInviteCode();
  let pool: typeof poolsTable.$inferSelect;
  try {
  [pool] = await db.insert(poolsTable).values({
    name,
    sport: sport as "nfl" | "mlb" | "nba" | "nhl" | "fifa" | "worldcup" | "intl" | "mls" | "superleague" | "championsleague",
    poolType: resolvedPoolType,
    startWeek: startWeek ?? null,
    initialPeriodStart: resolvedInitialPeriodStart,
    description: description ?? null,
    inviteCode,
    currentWeek: currentWeek ?? (
      // mid_season and the four live NFL season types all honour an explicit startWeek.
      // Everything else always starts at week 1.
      (resolvedPoolType === "mid_season" ||
        (sport === "nfl" && (resolvedPoolType === "season" || resolvedPoolType === "nfl_confidence" ||
          resolvedPoolType === "nfl_confidence_weekly" || resolvedPoolType === "pickem_season")))
        ? (startWeek ?? 1)
        : 1
    ),
    season: resolvedSeason,
    isActive: true,
    ...(nbaCreatedAt ? { createdAt: nbaCreatedAt } : {}),
    commissionerId: req.user!.id,
    maxEntries: maxEntries ?? null,
    minEntries: minEntries ?? null,
    entryFee: entryFee ?? null,
    prizePot: resolvedPrizePot,
    prizeStructure: resolvedPrizeStructure,
    prizeMode,
    commissionerCut,
    showCommissionerCut,
    doubleElimination: resolveStoredDoubleElimination(sport, resolvedPoolType, doubleElimination),
    pickFrequency: resolvedPickFrequency,
    isRecurring: resolveIsRecurringOnCreate(resolvedPoolType, isRecurring),
    sandboxMode: sandboxMode === true,
    // isPreseason is meaningful for the supported NFL pool types and all
    // currently available NHL pool types (Survivor, Weekend Pick-Ems, and
    // Hit The Ice). Each sport's fetch path maps true to ESPN seasonType 1
    // and false to seasonType 2.
    isPreseason: (
      (sport === "nfl" && (resolvedPoolType === "season" || resolvedPoolType === "nfl_confidence" || resolvedPoolType === "pickem_season")) ||
      (sport === "nhl" && (resolvedPoolType === "season" || resolvedPoolType === "pickem" || resolvedPoolType === "crazy_8s"))
    ) ? isPreseason === true : false,
    weeklyBonusEnabled,
    weeklyBonusAmount: weeklyBonusEnabled ? weeklyBonusAmount.toFixed(2) : null,
    weeklyBonusMinPlayers: weeklyBonusEnabled ? weeklyBonusMinPlayers : null,
    weeklyPickEmPayoutModel,
    pickemScoringMode:
      resolvedPoolType === "pickem_season"
        ? ((req.body.pickemScoringMode === "ats" ? "ats" : "straight") as "straight" | "ats")
        : "straight",
  }).returning();

  await db.insert(entriesTable).values({ poolId: pool.id, userId: req.user!.id, status: "alive" });
  if (resolvedPoolType === "mlb_bracket") {
    const field = sandboxMode === true
      ? { AL: SANDBOX_MLB_FIELD.slice(0, 6), NL: SANDBOX_MLB_FIELD.slice(6, 12) }
      : mlbPostseasonField;
    if (!field) throw new Error("MLB playoff field was not resolved before pool creation");
    await db.insert(mlbBracketSlotsTable).values(bracketBlueprint(field).map(slot => ({ poolId: pool.id, ...slot })));
  }
  if (resolvedPoolType === "nfl_bracket") {
    const field = sandboxMode === true ? SANDBOX_NFL_FIELD : nflPostseasonField;
    if (!field) throw new Error("NFL playoff field was not resolved before pool creation");
    await db.insert(nflBracketSlotsTable).values(nflBracketBlueprint(field).map((slot) => ({ poolId: pool.id, ...slot })));
  }

  res.status(201).json(formatPool(pool, 1, 1, req.user!.username));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/nfl_bracket|invalid input value for enum|nfl_bracket_slots|nfl_bracket_picks/i.test(message)) {
      res.status(503).json({
        error: "NFL bracket pools are not available on this server yet. Deploy the latest API and restart so database patches can run.",
      });
      return;
    }
    throw err;
  }
});

// POST /api/pools/join
router.post("/join", requireAuth, async (req, res) => {
  const { inviteCode } = req.body;

  if (!inviteCode) {
    res.status(400).json({ error: "inviteCode is required" });
    return;
  }

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.inviteCode, inviteCode.toUpperCase())).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  if (!pool.isActive) {
    res.status(409).json({ error: "This pool has ended and cannot accept new members." });
    return;
  }

  const [existing] = await db.select().from(entriesTable)
    .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, req.user!.id)))
    .limit(1);

  if (existing) {
    res.status(409).json({ error: "Already a member of this pool" });
    return;
  }

  if (pool.maxEntries !== null) {
    const [{ currentCount }] = await db
      .select({ currentCount: count() })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, pool.id));
    if (Number(currentCount) >= pool.maxEntries) {
      res.status(409).json({ error: "This pool is full and cannot accept new members." });
      return;
    }
  }

  // This is intentionally re-evaluated at write time rather than trusting a
  // potentially stale public preview.
  const startState = await getPoolStartState(pool);
  if (startState.joinBlockedReason === "survivor_started") {
    res.status(409).json({ error: "This Survivor pool has already started and cannot accept new members." });
    return;
  }

  const joined = await db.transaction(async (tx) => {
    const [lockedPool] = await tx
      .select({ isActive: poolsTable.isActive })
      .from(poolsTable)
      .where(eq(poolsTable.id, pool.id))
      .for("update")
      .limit(1);
    if (!lockedPool?.isActive) return false;

    await tx.insert(entriesTable).values({
      poolId: pool.id,
      userId: req.user!.id,
      status: "alive",
    });
    return true;
  });
  if (!joined) {
    res.status(409).json({ error: "This pool has ended and cannot accept new members." });
    return;
  }

  const [{ total }] = await db.select({ total: count() }).from(entriesTable).where(eq(entriesTable.poolId, pool.id));
  const [{ active }] = await db.select({ active: count() }).from(entriesTable).where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));
  const [commissioner] = await db.select({ username: usersTable.username }).from(usersTable).where(eq(usersTable.id, pool.commissionerId));

  res.json(formatPool(pool, Number(total), Number(active), commissioner?.username ?? ""));
});

// GET /api/pools/invite/:inviteCode/preview  — public, no auth required
router.get("/invite/:inviteCode/preview", async (req, res) => {
  const inviteCode = String(req.params.inviteCode).toUpperCase();
  const [pool] = await db
    .select()
    .from(poolsTable)
    .where(eq(poolsTable.inviteCode, inviteCode))
    .limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  const [{ playerCount }] = await db
    .select({ playerCount: count() })
    .from(entriesTable)
    .where(eq(entriesTable.poolId, pool.id));
  let isMember = false;
  if (req.user) {
    const [existing] = await db
      .select({ id: entriesTable.id })
      .from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, req.user.id)))
      .limit(1);
    isMember = !!existing;
  }
  const startState = await getPoolStartState(pool);
  res.json({
    id: pool.id,
    name: pool.name,
    sport: pool.sport,
    poolType: pool.poolType,
    pickFrequency: pool.pickFrequency,
    prizePot: pool.prizePot ?? null,
    prizeStructure: pool.prizeStructure ?? null,
    prizeMode: pool.prizeMode ?? "fixed",
    entryFee: pool.entryFee ?? null,
    minEntries: pool.minEntries ?? null,
    maxEntries: pool.maxEntries ?? null,
    playerCount: Number(playerCount),
    isMember,
    description: pool.description ?? null,
    season: pool.season ?? null,
    commissionerCut: pool.commissionerCut ?? 0,
    showCommissionerCut: pool.showCommissionerCut ?? false,
    hasStarted: startState.hasStarted,
    joinBlockedReason: startState.joinBlockedReason,
  });
});

// GET /api/pools/crazy-eights-mlb-check
// Returns today's MLB game count — used by CreatePool wizard before showing the create button.
// Must be registered before /:poolId so the literal path is not swallowed as a poolId.
router.get("/crazy-eights-mlb-check", requireAuth, async (_req, res) => {
  const todayEt = getTodayEtDate();
  const todayEspn = todayEt.replace(/-/g, "");
  const games = await fetchGamesForDate("mlb", todayEspn);
  const count = games.length;
  res.json({ count, sufficient: count >= 8 });
});

// GET /api/pools/weekly-slate-count?sport=nfl&week=3&season=2025
// Returns the number of games on the upcoming slate for a given weekly-pool sport.
// Used by CreatePool wizard to show a soft low-game-count warning.
// Must be registered before /:poolId so the literal path is not swallowed as a poolId.
router.get("/weekly-slate-count", requireAuth, async (req, res) => {
  const sport = String(req.query.sport ?? "");
  const now = new Date();

  try {
    if (sport === "nfl") {
      const week = Math.max(1, parseInt(String(req.query.week ?? "1"), 10));
      const season = parseInt(String(req.query.season ?? new Date().getFullYear()), 10);
      const preseason = req.query.preseason === "true";
      const games = await fetchNflGamesByWeek(week, isNaN(season) ? undefined : season, preseason ? 1 : 2);
      res.json({ count: games.length });
      return;
    }

    if (sport === "nhl") {
      const preseason = req.query.preseason === "true";
      const nhlPeriod = await resolveNhlPoolInitialPeriodStart(
        now,
        (date) => fetchGamesForDateChecked("nhl", date, 2, true),
      );
      if (!nhlPeriod.ok) {
        res.status(nhlPeriod.status).json({
          error: nhlPeriod.error,
          retryable: nhlPeriod.retryable,
        });
        return;
      }
      const games = await fetchNhlGamesByWeek(
        now,
        1,
        preseason ? 1 : 2,
        nhlPeriod.initialPeriodStart,
      );
      res.json({ count: games.length });
      return;
    }

    if (sport === "nba") {
      const games = await fetchNbaGamesByWeek(now, 1);
      res.json({ count: games.length });
      return;
    }

    if (sport === "championsleague") {
      const slate = await fetchCurrentChampionsLeagueSlate(now);
      res.json({ count: slate?.games.length ?? 0 });
      return;
    }

    if (sport === "mls" || sport === "superleague") {
      // MLS uses Mon–Sun; Super League uses its own Friday–Monday window.
      const todayEt = getTodayEtDate(); // YYYY-MM-DD
      const bounds = sport === "superleague"
        ? getSuperLeagueWeekBoundsEt(todayEt)
        : (() => {
            const [y, m, d] = todayEt.split("-").map(Number);
            const dt = new Date(Date.UTC(y!, m! - 1, d!));
            const dow = dt.getUTCDay(); // 0=Sun, 1=Mon … 6=Sat
            const daysToMon = dow === 0 ? -6 : 1 - dow;
            const monday = new Date(Date.UTC(y!, m! - 1, d! + daysToMon));
            return {
              weekStart: monday.toISOString().slice(0, 10),
              weekEnd: new Date(monday.getTime() + 6 * 86_400_000).toISOString().slice(0, 10),
            };
          })();
      const [startY, startM, startD] = bounds.weekStart.split("-").map(Number);
      const dayCount = sport === "superleague" ? 4 : 7;
      const weekDates: string[] = [];
      for (let i = 0; i < dayCount; i++) {
        const day = new Date(Date.UTC(startY!, startM! - 1, startD! + i));
        const ds = day.toISOString().slice(0, 10).replace(/-/g, ""); // YYYYMMDD
        weekDates.push(ds);
      }

      let count = 0;
      if (sport === "mls") {
        const dayResults = await Promise.all(weekDates.map(ds => fetchGamesForDate("mls", ds)));
        count = dayResults.flat().length;
      } else {
        // Super League fetches are already limited to the Friday–Monday window and team allow-list.
        const dayResults = await Promise.all(weekDates.map(ds => fetchSuperLeagueGamesForDate(ds)));
        count = dayResults.flat().length;
      }
      res.json({ count });
      return;
    }

    // Unknown sport
    res.json({ count: -1 });
  } catch {
    // ESPN unreachable — return -1 so the UI suppresses the warning rather than showing a wrong count
    res.json({ count: -1 });
  }
});

// GET /api/pools/:poolId
router.get("/:poolId", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  const members = await db.select({
    userId: entriesTable.userId,
    username: usersTable.username,
    displayName: usersTable.displayName,
    realName: usersTable.realName,
    status: entriesTable.status,
    eliminatedWeek: entriesTable.eliminatedWeek,
    joinedAt: entriesTable.joinedAt,
  }).from(entriesTable)
    .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
    .where(eq(entriesTable.poolId, poolId));

  const [commissioner] = await db.select({ username: usersTable.username }).from(usersTable).where(eq(usersTable.id, pool.commissionerId));
  const weeklyBonusLockedActive =
    pool.weeklyBonusEnabled && isWeeklyBonusPoolType(pool)
      ? resolveWeeklyBonusThreshold({
          poolType: pool.poolType,
          sport: pool.sport,
          pickFrequency: pool.pickFrequency,
          isRecurring: pool.isRecurring,
          weeklyBonusEnabled: pool.weeklyBonusEnabled,
          weeklyBonusMinPlayers: pool.weeklyBonusMinPlayers,
          playerCount: members.length,
          isResolved: false,
          persistedThreshold: pool.weeklyBonusLockedActive,
        })
      : pool.weeklyBonusLockedActive;

  if (
    pool.weeklyBonusEnabled &&
    isWeeklyBonusPoolType(pool) &&
    weeklyBonusLockedActive === true &&
    pool.weeklyBonusLockedActive !== true
  ) {
    await db
      .update(poolsTable)
      .set({ weeklyBonusLockedActive: true })
      .where(eq(poolsTable.id, poolId));
  }

  res.json({
    id: pool.id,
    name: pool.name,
    sport: pool.sport,
    poolType: pool.poolType,
    startWeek: pool.startWeek ?? null,
    initialPeriodStart: pool.initialPeriodStart ?? null,
    description: pool.description,
    inviteCode: pool.inviteCode,
    currentWeek: pool.currentWeek,
    season: pool.season,
    isActive: pool.isActive,
    commissionerId: pool.commissionerId,
    commissionerName: commissioner?.username ?? "",
    maxEntries: pool.maxEntries,
    minEntries: pool.minEntries ?? null,
    closureReason: pool.closureReason ?? null,
    endedAt: pool.endedAt?.toISOString() ?? null,
    entryFee: pool.entryFee,
    prizePot: pool.prizePot,
    prizeStructure: pool.prizeStructure ?? null,
    prizeMode: pool.prizeMode ?? "fixed",
    commissionerCut: pool.commissionerCut ?? 0,
    showCommissionerCut: pool.showCommissionerCut ?? false,
    doubleElimination: pool.doubleElimination,
    pickFrequency: pool.pickFrequency,
    isRecurring: effectivePoolIsRecurring(pool),
    sandboxMode: (pool as any).sandboxMode ?? false,
    sandboxWeek: (pool as any).sandboxWeek ?? 1,
    isPreseason: pool.isPreseason ?? false,
    pickemScoringMode: pool.pickemScoringMode ?? "straight",
    weeklyBonusEnabled: pool.weeklyBonusEnabled,
    weeklyBonusAmount: pool.weeklyBonusAmount != null ? Number(pool.weeklyBonusAmount) : null,
    weeklyBonusMinPlayers: pool.weeklyBonusMinPlayers ?? null,
    weeklyBonusLockedActive,
    weeklyPickEmPayoutModel: resolveWeeklyPickEmPayoutModel({
      sport: pool.sport,
      poolType: pool.poolType,
      pickFrequency: pool.pickFrequency,
      isRecurring: pool.isRecurring,
      weeklyPickEmPayoutModel: pool.weeklyPickEmPayoutModel,
      weeklyBonusEnabled: pool.weeklyBonusEnabled,
    }),
    totalMembers: members.length,
    activeCount: members.filter(m => m.status === "alive").length,
    members: members.map(m => ({ ...m, joinedAt: m.joinedAt.toISOString() })),
    createdAt: pool.createdAt.toISOString(),
  });
});

// PATCH /api/pools/:poolId
router.patch("/:poolId", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  if (pool.commissionerId !== req.user!.id && req.user!.role !== "admin") {
    res.status(403).json({ error: "Not authorized" });
    return;
  }

  const adminOnlyFields = ["currentWeek", "season", "poolType", "isActive"] as const;
  const updateBody = { ...req.body };
  if (req.user!.role !== "admin") {
    const changesAdminOnlyField = adminOnlyFields.some((field) =>
      Object.prototype.hasOwnProperty.call(updateBody, field) &&
      updateBody[field] !== pool[field],
    );
    if (changesAdminOnlyField) {
      res.status(403).json({ error: "Only admins can change the pool's week, season, type, or active status." });
      return;
    }
    for (const field of adminOnlyFields) {
      if (Object.prototype.hasOwnProperty.call(updateBody, field)) delete updateBody[field];
    }
  }

  const {
    name, description, maxEntries, minEntries, currentWeek, season, isActive, poolType, startWeek,
    doubleElimination, pickFrequency, isRecurring, sandboxMode,
    weeklyBonusEnabled: patchWeeklyBonusEnabled,
    weeklyBonusAmount: patchWeeklyBonusAmount,
    weeklyBonusMinPlayers: patchWeeklyBonusMinPlayers,
  } = updateBody;

  if (Object.prototype.hasOwnProperty.call(updateBody, "sandboxMode") && req.user!.role !== "admin") {
    res.status(403).json({ error: "Only admins can change sandbox mode." });
    return;
  }

  const patchHasWeeklyBonusSettings =
    patchWeeklyBonusEnabled === true ||
    patchWeeklyBonusAmount !== undefined && patchWeeklyBonusAmount !== null && patchWeeklyBonusAmount !== "" ||
    patchWeeklyBonusMinPlayers !== undefined && patchWeeklyBonusMinPlayers !== null && patchWeeklyBonusMinPlayers !== "";
  if (patchHasWeeklyBonusSettings && !isWeeklyBonusPoolType(pool)) {
    res.status(400).json({ error: "Weekly bonus prizes are only available for NFL Pick-Em Season, NFL Confidence Season, and NHL recurring weekly Pick-Em pools" });
    return;
  }
  const nextWeeklyBonusEnabled = patchWeeklyBonusEnabled === true;
  const nextWeeklyBonusAmount = patchWeeklyBonusAmount !== undefined ? Number(patchWeeklyBonusAmount) : null;
  const nextWeeklyBonusMinPlayers = patchWeeklyBonusMinPlayers !== undefined ? Number(patchWeeklyBonusMinPlayers) : null;
  if (patchWeeklyBonusEnabled === true) {
    if (
      nextWeeklyBonusAmount == null
      || !Number.isFinite(nextWeeklyBonusAmount)
      || nextWeeklyBonusAmount <= 0
    ) {
      res.status(400).json({ error: "Weekly prize amount must be greater than $0" });
      return;
    }
    if (
      nextWeeklyBonusMinPlayers == null
      || !Number.isInteger(nextWeeklyBonusMinPlayers)
      || nextWeeklyBonusMinPlayers < 1
    ) {
      res.status(400).json({ error: "Minimum players required must be a whole number of at least 1" });
      return;
    }
  }

  const setEndedAt = isActive === false && pool.isActive ? { endedAt: new Date() } : {};

  const [updated] = await db.update(poolsTable).set({
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description }),
    ...(maxEntries !== undefined && { maxEntries }),
    ...(minEntries !== undefined && { minEntries }),
    ...(currentWeek !== undefined && { currentWeek }),
    ...(season !== undefined && { season }),
    ...(isActive !== undefined && { isActive }),
    ...(poolType !== undefined && { poolType: poolType as "season" | "weekly" | "mid_season" | "pickem" | "group_stage_predictor" | "wc_bracket" | "mlb_bracket" }),
    ...(startWeek !== undefined && { startWeek }),
    ...(doubleElimination !== undefined && {
      doubleElimination: resolveStoredDoubleElimination(
        pool.sport as string,
        (poolType ?? pool.poolType) as string,
        doubleElimination,
      ),
    }),
    ...(pickFrequency !== undefined && { pickFrequency: pickFrequency as "weekly" | "daily" }),
    ...(typeof isRecurring === "boolean" && { isRecurring }),
    ...(typeof sandboxMode === "boolean" && { sandboxMode }),
    ...(patchWeeklyBonusEnabled === true && {
      weeklyBonusEnabled: true,
      weeklyBonusAmount: nextWeeklyBonusAmount!.toFixed(2),
      weeklyBonusMinPlayers: nextWeeklyBonusMinPlayers!,
    }),
    ...(patchWeeklyBonusEnabled === false && {
      weeklyBonusEnabled: false,
      weeklyBonusAmount: null,
      weeklyBonusMinPlayers: null,
    }),
    ...setEndedAt,
  }).where(eq(poolsTable.id, poolId)).returning();

  const [{ total }] = await db.select({ total: count() }).from(entriesTable).where(eq(entriesTable.poolId, poolId));
  const [{ active }] = await db.select({ active: count() }).from(entriesTable).where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.status, "alive")));
  const [commissioner] = await db.select({ username: usersTable.username }).from(usersTable).where(eq(usersTable.id, updated.commissionerId));

  res.json(formatPool(updated, Number(total), Number(active), commissioner?.username ?? ""));
});

// PATCH /api/pools/:poolId/cancel — soft-cancel by commissioner if no other member has picked yet
router.patch("/:poolId/cancel", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }

  if (pool.commissionerId !== req.user!.id && req.user!.role !== "admin") {
    res.status(403).json({ error: "Not authorized" });
    return;
  }

  if (!pool.isActive) {
    res.status(409).json({ error: "Pool is already inactive." });
    return;
  }

  if (SEASON_LONG_POOL_TYPES.has(pool.poolType)) {
    res.status(409).json({ error: SEASON_LONG_CANCEL_ERROR });
    return;
  }

  if (effectivePoolIsRecurring(pool)) {
    res.status(409).json({ error: "Recurring pools cannot be cancelled. Use 'End After This Cycle' from the commissioner panel instead." });
    return;
  }

  // Determine the correct picks table for this pool type and count non-commissioner picks
  const PICKEM_TYPES = new Set(["pickem", "crazy_8s", "fast_break_multiplier", "nfl_confidence", "nfl_confidence_weekly", "pickem_season", "nba_ats"]);
  const pt = pool.poolType as string;
  let hasOtherPicks = false;

  if (PICKEM_TYPES.has(pt)) {
    const [row] = await db
      .select({ n: count() })
      .from(pickemPicksTable)
      .where(and(eq(pickemPicksTable.poolId, poolId), ne(pickemPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else if (pt === "wc_bracket") {
    const [row] = await db
      .select({ n: count() })
      .from(wcBracketPicksTable)
      .where(and(eq(wcBracketPicksTable.poolId, poolId), ne(wcBracketPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else if (pt === "mlb_bracket") {
    const [row] = await db.select({ n: count() }).from(mlbBracketPicksTable)
      .where(and(eq(mlbBracketPicksTable.poolId, poolId), ne(mlbBracketPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else if (pt === "nfl_bracket") {
    const [row] = await db.select({ n: count() }).from(nflBracketPicksTable)
      .where(and(eq(nflBracketPicksTable.poolId, poolId), ne(nflBracketPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else if (pt === "nfl_division_predictor") {
    const [row] = await db
      .select({ n: count() })
      .from(nflDivisionPredictorPicksTable)
      .where(and(eq(nflDivisionPredictorPicksTable.poolId, poolId), ne(nflDivisionPredictorPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else if (pt === "nhl_division_predictor") {
    const [row] = await db
      .select({ n: count() })
      .from(nhlDivisionPredictorPicksTable)
      .where(and(eq(nhlDivisionPredictorPicksTable.poolId, poolId), ne(nhlDivisionPredictorPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else if (pt === "group_stage_predictor") {
    const [row] = await db
      .select({ n: count() })
      .from(groupStagePredictorPicksTable)
      .where(and(eq(groupStagePredictorPicksTable.poolId, poolId), ne(groupStagePredictorPicksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  } else {
    // season, weekly, mid_season, dirty_dozen — survivor picks table
    const [row] = await db
      .select({ n: count() })
      .from(picksTable)
      .where(and(eq(picksTable.poolId, poolId), ne(picksTable.userId, pool.commissionerId)));
    hasOtherPicks = Number(row.n) > 0;
  }

  if (hasOtherPicks) {
    res.status(409).json({ error: "Cannot cancel: other members have already submitted picks." });
    return;
  }

  const [updated] = await db
    .update(poolsTable)
    .set({ isActive: false, endedAt: new Date(), closureReason: "cancelled_by_commissioner" })
    .where(eq(poolsTable.id, poolId))
    .returning();

  res.json({ success: true, pool: updated });
});

// DELETE /api/pools/:poolId
router.delete("/:poolId", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  if (pool.commissionerId !== req.user!.id && req.user!.role !== "admin") {
    res.status(403).json({ error: "Not authorized" });
    return;
  }
  await db.delete(poolsTable).where(eq(poolsTable.id, poolId));
  res.json({ success: true, message: "Pool deleted" });
});

// GET /api/pools/:poolId/stats
router.get("/:poolId/stats", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }

  const [{ total }] = await db.select({ total: count() }).from(entriesTable).where(eq(entriesTable.poolId, poolId));
  const [{ active }] = await db.select({ active: count() }).from(entriesTable).where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.status, "alive")));
  const totalNum = Number(total);
  const activeNum = Number(active);

  const thisWeekPicks = await db.select({ teamName: picksTable.teamName }).from(picksTable)
    .where(and(eq(picksTable.poolId, poolId), eq(picksTable.week, pool.currentWeek)));

  const teamCounts: Record<string, number> = {};
  for (const p of thisWeekPicks) {
    teamCounts[p.teamName] = (teamCounts[p.teamName] ?? 0) + 1;
  }
  const sortedTeams = Object.entries(teamCounts).sort((a, b) => b[1] - a[1]);

  res.json({
    poolId,
    totalMembers: totalNum,
    activeMembers: activeNum,
    eliminatedMembers: totalNum - activeNum,
    currentWeek: pool.currentWeek,
    weeklyPickRate: totalNum > 0 ? thisWeekPicks.length / totalNum : 0,
    mostPickedTeam: sortedTeams[0]?.[0] ?? null,
    mostPickedTeamCount: sortedTeams[0]?.[1] ?? null,
    survivorPercentage: totalNum > 0 ? (activeNum / totalNum) * 100 : 0,
  });
});

export default router;
