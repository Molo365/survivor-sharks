/**
 * Auto-eliminator: polls ESPN every 5 minutes, grades pending picks when
 * games go Final, and eliminates players — no commissioner action required.
 *
 * processedBy = null in weekResultsTable marks auto-processed entries.
 *
 * Two passes per run (non-MLB sports):
 *  Pass 1 — Grade new pending picks against live ESPN scores.
 *  Pass 2 — Idempotency: fix any "loss" picks whose entry is still "alive"
 *            (handles pool-type changes, restarts, or any prior missed run).
 *
 * MLB weekly processing (separate pass):
 *  - Runs once per pool per week, triggered Monday 10 PM ET.
 *  - Fetches full week's game results (Mon–Sun ET).
 *  - Applies double-elimination and revival rules.
 *  - Updates streak and strike counts.
 *  - Advances pool.currentWeek.
 */

import { db } from "@workspace/db";
import { picksTable, pickemPicksTable, entriesTable, poolsTable, weekResultsTable, wcBracketPicksTable, wcBracketResultsTable, mlbBracketPicksTable, mlbBracketResultsTable, mlbBracketSlotsTable, nflBracketPicksTable, nflBracketResultsTable, nflBracketSlotsTable, sandboxGameScoresTable, usersTable, nflConfidenceResultsTable, crazyEightsPeriodResultsTable, pickemGameSpreadsTable } from "@workspace/db";
import { eq, and, ne, inArray, count, or, isNull, max, gte, lte, lt, sql, desc } from "drizzle-orm";
import { calcPrize } from "./prizeCalc";
import {
  isCrazyEightsPeriodAlreadyResolved,
  isRecurringNhlOrNbaCrazyEights,
  shouldRecordEmptyCrazyEightsPeriod,
} from "./crazy-eights-recurring-policy";
import {
  closeCrazyEightsPool,
  recordCrazyEightsPeriodAndAdvance,
} from "./crazy-eights-recurring-settlement";
import { crazyEightsCorrectPickPoints } from "./crazy-eights-scoring";
import { isFastBreakMultiplierPool } from "./fast-break-pool";
import { applyChampionsLeagueClosure } from "./champions-league-closure";
import {
  fetchGames,
  fetchGamesForDate,
  fetchGamesForDateChecked,
  fetchSuperLeagueGamesForDate,
  fetchSuperLeagueGamesForDateWithStatus,
  fetchIntlGamesForDate,
  getTodayEtDate,
  formatDateEt,
  formatDateEtDash,
  formatCalendarDateEt,
  getNhlWeekBounds,
  NHL_SANDBOX_ANCHOR,
  getNbaWeekendBounds,
  getNbaWeekBounds,
  NBA_SANDBOX_ANCHOR,
  type EspnGame,
  getMlbWeekBounds,
  getMlbProcessingTrigger,
  fetchMlbWeekGames,
  fetchMlbWeekGamesChecked,
  fetchNhlGamesByWeek,
  fetchNhlGamesByWeekWithStatus,
  fetchNbaGamesByWeek,
  fetchLastSeasonTypeGameDate,
  fetchLastRegularSeasonGameDate,
  fetchNflGamesByWeek,
  fetchNflWeek18TiebreakerStats,
  getTeamsWithWin,
  getWeekBoundsEt,
  getSuperLeagueWeekBoundsEt,
} from "./espn";
import { isMlbWeeklyPreStart } from "./mlb-weekly-period";
import { isMlsWeeklyPreStart } from "./mls-weekly-period";
import { getNbaAtsSlateBoundsForPool } from "./nba-ats-period";
import { isSuperLeaguePreStart } from "./superleague-period";
import { applyPickEmSeasonClosure, applyNflConfidenceSeasonClosure, NFL_TOTAL_WEEKS } from "./pickem-season-closure";
import { recordNflConfidenceWeekTiebreakerActualsIfReady } from "./nfl-confidence-week-actuals";
import {
  fetchTodayWcGames,
  fetchWcGamesForDate,
  wcOutcome as wcOutcomeFromWc,
  WC_PHASES,
  type WcGame,
  fetchWcBracketMatches,
  invalidateBracketCache,
  WIN_TYPE_MAP,
} from "./wc";
import { fetchNhlTiebreakerStats } from "./nhl-stats";
import { fetchNbaTiebreakerStats } from "./nba-stats";
import { fetchSingleGameStrikeouts, fetchDailyStrikeouts } from "./mlb-stats";
import { resolveSequentialTiebreaker } from "./tiebreaker";
import { resolveNflWeeklyTiebreakerActuals } from "./nfl-weekly-tiebreaker-resolution";
import { advanceRecurringNbaAtsPools } from "./nba-ats-rollover";
import { isPlatformPromotionAllowedAfterPeriodEnd, periodLastDayEtFromGameStartIsos } from "./platform-period";
import {
  advanceReadyCalendarSurvivorPeriods,
  reconcilePrematureCalendarSurvivorWeeks,
  shouldDeferCalendarSurvivorSoloWinnerClose,
} from "./calendar-survivor-platform-promotion";
import { nflPlatformPromotionDeferred } from "./nfl-platform-promotion";
import { gradeLiveNbaAtsPickEmPools } from "./nba-ats-auto-grade";
import { computeNbaAtsWeeklyLeaderGroups } from "./nba-ats-weekly-groups";
import { recordNbaAtsPeriodAndAdvance } from "./nba-ats-recurring-settlement";
import {
  gradePickemSeasonPendingPicksForFinalGame,
  isNflPickemSeasonAts,
  type PickemScoringMode,
} from "./nfl-pickem-ats-grade";
import { loadNflPickemAtsSpreads } from "./nfl-pickem-ats-spreads";
import { logger } from "./logger";
import { processReplayTick } from "./replayMode";
import { fetchMlbPostseasonSeries, getMlbBracketPickPoints, resolveMlbBracketSlotTeams } from "./mlb-bracket";
import {
  fetchNflPostseasonGames,
  fieldFromSlots,
  getNflBracketPickPoints,
  matchLiveGameToSlot,
  resolveNflBracketSlotTeams,
} from "./nfl-bracket";
import { detectMlbRegularSeasonEnd } from "./mlb-season-boundary";
import { NFL_TEAM_INFO, NFL_TEAM_INFO_BY_ID, getSandboxGamesForWeek } from "./nfl2025Schedule";
import {
  evaluateNflAutoAdvanceSlate,
  isCompleteNflSurvivorSlate,
  isNflGameFromRequestedSlate,
  isUnambiguousFinalNflGame,
} from "./nfl-auto-advance";
import {
  aggregateSurvivorOutcomes,
  buildTerminalSurvivorClosurePlan,
  classifyFollowingRegularSeasonSlate,
  decideSurvivorWipeout,
  isCompleteRegularSeasonSlate,
  isSuperLeagueTerminalPeriod,
  resolveSuperLeagueSettlementBounds,
  isFinalCalendarSurvivorPeriod,
  survivorStateEffect,
  orderedUnsettledSurvivorWeeksFromPicks,
  shouldDeferSurvivorWinnerCloseForVoidDisplayWeek,
} from "./survivor-week-settlement";
import { calculateSeasonSurvivorCoWinnerPrize } from "./season-survivor-closure";
import { nhlSurvivorSlateForSettlement } from "./nhl-survivor-slate";
import {
  fetchNbaSurvivorGamesByWeek,
  nbaSurvivorSlateForSettlement,
} from "./nba-survivor-slate";
import {
  isThreeWayPickEmSport,
  threeWayPickEmOutcome,
} from "./pickem-grading";

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const NFL_PRESEASON_TOTAL_WEEKS = 4;
const LIVE_SURVIVOR_SPORTS = new Set(["nfl", "nhl", "nba", "superleague"]);

function isDeferredLiveSurvivor(row: {
  sport: string; poolType: string; sandboxMode: boolean;
}): boolean {
  return !row.sandboxMode && row.poolType === "season" && LIVE_SURVIVOR_SPORTS.has(row.sport);
}

type SurvivorClosureEntry = {
  id: number;
  userId: number;
  status: "alive" | "eliminated";
  eliminatedWeek: number | null;
};

async function hasSingleSurvivorClosureEvidence(
  pool: typeof poolsTable.$inferSelect,
  allEntries: SurvivorClosureEntry[],
): Promise<boolean> {
  if (allEntries.length < 2) return false;
  if (!allEntries.some((entry) => entry.status === "eliminated" && entry.eliminatedWeek != null)) {
    return false;
  }

  const startWeek = pool.startWeek ?? 1;
  if (pool.currentWeek > startWeek) return true;

  const [[gradedPick], [finalizedPeriod]] = await Promise.all([
    db
      .select({ id: picksTable.id })
      .from(picksTable)
      .where(and(eq(picksTable.poolId, pool.id), ne(picksTable.result, "pending")))
      .limit(1),
    db
      .select({ id: weekResultsTable.id })
      .from(weekResultsTable)
      .where(eq(weekResultsTable.poolId, pool.id))
      .limit(1),
  ]);

  return gradedPick != null || finalizedPeriod != null;
}

async function shouldSkipSurvivorAutoCloseForVoidWeek(
  pool: typeof poolsTable.$inferSelect,
): Promise<boolean> {
  const unsettledReady = await findUnsettledSurvivorWeeksReadyToSettle(pool);
  const [currentWeekResult, aliveCount] = await Promise.all([
    db
      .select({ isVoided: weekResultsTable.isVoided })
      .from(weekResultsTable)
      .where(and(
        eq(weekResultsTable.poolId, pool.id),
        eq(weekResultsTable.week, pool.currentWeek),
      ))
      .limit(1),
    db
      .select({ n: count() })
      .from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive"))),
  ]);
  return shouldDeferSurvivorWinnerCloseForVoidDisplayWeek({
    currentWeekVoided: currentWeekResult?.isVoided === true,
    hasUnsettledCompleteWeek: unsettledReady.length > 0,
    aliveCount: Number(aliveCount?.n ?? 0),
  });
}

/**
 * When a pick is already graded loss, the player's game is final — do not wait
 * for every other game on the weekend slate before applying strike elimination.
 */
async function reconcileSurvivorEliminationsFromGradedLossPicks(): Promise<number> {
  let playersEliminated = 0;
  const rows = await db
    .select({
      poolId: entriesTable.poolId,
      entryId: entriesTable.id,
      userId: entriesTable.userId,
      strikeCount: entriesTable.strikeCount,
      week: picksTable.week,
      sport: poolsTable.sport,
      poolType: poolsTable.poolType,
    })
    .from(entriesTable)
    .innerJoin(poolsTable, eq(entriesTable.poolId, poolsTable.id))
    .innerJoin(
      picksTable,
      and(eq(picksTable.entryId, entriesTable.id), eq(picksTable.poolId, entriesTable.poolId)),
    )
    .where(and(
      eq(entriesTable.status, "alive"),
      eq(poolsTable.poolType, "season"),
      eq(poolsTable.isActive, true),
      eq(poolsTable.sandboxMode, false),
      inArray(poolsTable.sport, ["nfl", "nhl", "nba", "superleague"]),
      eq(picksTable.result, "loss"),
    ));

  for (const row of rows) {
    const maxStrikes = row.sport === "nfl" ? 0 : 2;
    const effect = survivorStateEffect({
      result: "loss",
      strikeCount: row.strikeCount,
      maxStrikes,
    });
    const [weekResult] = await db
      .select({ isVoided: weekResultsTable.isVoided, id: weekResultsTable.id })
      .from(weekResultsTable)
      .where(and(
        eq(weekResultsTable.poolId, row.poolId),
        eq(weekResultsTable.week, row.week),
      ))
      .limit(1);
    if (weekResult?.isVoided === true) continue;
    if (effect === "strike" && weekResult == null && row.strikeCount < maxStrikes) {
      await db.update(entriesTable)
        .set({ strikeCount: row.strikeCount + 1, streak: 0 })
        .where(and(eq(entriesTable.id, row.entryId), eq(entriesTable.status, "alive")));
      continue;
    }
    if (effect !== "eliminate") continue;

    const updated = await db
      .update(entriesTable)
      .set({ status: "eliminated", eliminatedWeek: row.week, streak: 0 })
      .where(and(eq(entriesTable.id, row.entryId), eq(entriesTable.status, "alive")))
      .returning({ id: entriesTable.id });
    if (updated.length > 0) {
      playersEliminated++;
      logger.info(
        {
          poolId: row.poolId,
          userId: row.userId,
          week: row.week,
          strikeCount: row.strikeCount,
        },
        "Eliminated survivor from graded loss using entry strikeCount",
      );
    }
  }
  return playersEliminated;
}

async function correctEntryStateOnUnsettledCompleteSurvivorWeeks(
  pools: typeof poolsTable.$inferSelect[],
): Promise<{ playersEliminated: number; weeksFinalized: number }> {
  let playersEliminated = 0;
  let weeksFinalized = 0;
  for (const pool of pools) {
    if (pool.sport === "nfl" && pool.isPreseason) continue;
    const weeks = await findUnsettledSurvivorWeeksReadyToSettle(pool);
    for (const week of weeks) {
      const maxStrikes = pool.sport === "nfl" ? 0 : 2;
      const [weekPicks, alive] = await Promise.all([
        db.select({
          entryId: picksTable.entryId,
          result: picksTable.result,
        })
          .from(picksTable)
          .where(and(eq(picksTable.poolId, pool.id), eq(picksTable.week, week))),
        db.select({ id: entriesTable.id, strikeCount: entriesTable.strikeCount })
          .from(entriesTable)
          .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive"))),
      ]);
      const outcome = aggregateSurvivorOutcomes(
        alive.map(entry => entry.id),
        weekPicks.map(pick => ({
          entryId: pick.entryId,
          result: pick.result as "win" | "loss" | "push" | "pending",
        })),
      );
      if (!outcome.allAliveAtStartLost) {
        for (const entry of alive) {
          const pick = weekPicks.find(p => p.entryId === entry.id);
          const result = !pick
            ? "forfeit" as const
            : pick.result as "win" | "loss" | "push" | "pending";
          if (result === "pending") continue;
          const effect = survivorStateEffect({
            result: result === "push" ? "push" : result === "win" ? "win" : result === "loss" ? "loss" : "forfeit",
            strikeCount: entry.strikeCount,
            maxStrikes,
          });
          if (effect === "strike") {
            await db.update(entriesTable)
              .set({ strikeCount: entry.strikeCount + 1, streak: 0 })
              .where(eq(entriesTable.id, entry.id));
          } else if (effect === "eliminate") {
            const updated = await db.update(entriesTable)
              .set({ status: "eliminated", eliminatedWeek: week, streak: 0 })
              .where(and(eq(entriesTable.id, entry.id), eq(entriesTable.status, "alive")))
              .returning({ id: entriesTable.id });
            if (updated.length > 0) playersEliminated++;
          }
        }
      }
      const settled = await settleLiveSurvivorWeek(pool, week);
      if (settled.finalized) weeksFinalized++;
      playersEliminated += settled.playersEliminated;
    }
  }
  return { playersEliminated, weeksFinalized };
}

async function isLiveSurvivorSlateComplete(
  pool: typeof poolsTable.$inferSelect,
  week: number = pool.currentWeek,
): Promise<boolean> {
  const anchor = pool.sport === "nhl"
    ? pool.createdAt
    : pool.sport === "nba" ? pool.createdAt : null;
  if (pool.sport === "nfl") {
    const expectedSeason = pool.season ?? new Date().getFullYear();
    const games = await fetchNflGamesByWeek(week, expectedSeason, 2);
    return isCompleteNflSurvivorSlate(games, {
      expectedSeason,
      expectedSeasonType: 2,
      expectedWeek: week,
    });
  }
  if (pool.sport === "nhl" || pool.sport === "nba") {
    const expectedSeasonType = pool.sport === "nhl" && pool.isPreseason ? 1 : 2;
    if (pool.sport === "nhl" && pool.isPreseason) {
      const slate = await fetchNhlGamesByWeekWithStatus(
        anchor!,
        week,
        expectedSeasonType,
        pool.initialPeriodStart,
      );
      const settlementGames = nhlSurvivorSlateForSettlement(slate.games);
      return slate.available && isCompleteRegularSeasonSlate(settlementGames, expectedSeasonType);
    }
    const games = pool.sport === "nhl"
      ? nhlSurvivorSlateForSettlement(await fetchNhlGamesByWeek(
          anchor!,
          week,
          expectedSeasonType,
          pool.initialPeriodStart,
        ))
      : nbaSurvivorSlateForSettlement(
          await fetchNbaSurvivorGamesByWeek(anchor!, week),
        );
    return isCompleteRegularSeasonSlate(games, expectedSeasonType);
  }
  if (pool.sport !== "superleague") return false;

  // A Super League week is defined by the actual submitted pick dates, rather
  // than a calendar anchor. Do not settle until Tuesday after its Fri–Mon slate.
  const picks = await db.select({ pickDate: picksTable.pickDate }).from(picksTable).where(and(
    eq(picksTable.poolId, pool.id), eq(picksTable.week, week),
  ));
  const todayEt = getTodayEtDate();
  const bounds = resolveSuperLeagueSettlementBounds(picks.map(p => p.pickDate));
  if (!bounds || todayEt <= bounds.weekEnd) return false;
  const dates = [0, 1, 2, 3].map(offset => {
    const base = new Date(`${bounds.weekStart}T12:00:00Z`);
    base.setUTCDate(base.getUTCDate() + offset);
    return formatDateEt(base);
  });
  const daily = await Promise.all(dates.map(fetchSuperLeagueGamesForDateWithStatus));
  const games = daily.flatMap(day => day.games);
  return daily.every(day => day.available) &&
    games.length > 0 &&
    games.every(game => game.isCompleted || game.isPostponed);
}

async function findUnsettledSurvivorWeeksReadyToSettle(
  pool: typeof poolsTable.$inferSelect,
): Promise<number[]> {
  const [pickWeeks, finalizedRows, pendingRows] = await Promise.all([
    db.select({ week: picksTable.week }).from(picksTable).where(eq(picksTable.poolId, pool.id)),
    db.select({ week: weekResultsTable.week }).from(weekResultsTable).where(eq(weekResultsTable.poolId, pool.id)),
    db.select({ week: picksTable.week }).from(picksTable).where(and(
      eq(picksTable.poolId, pool.id),
      eq(picksTable.result, "pending"),
    )),
  ]);
  const pendingWeeks = new Set(pendingRows.map(row => row.week));
  const candidateWeeks = orderedUnsettledSurvivorWeeksFromPicks(
    pickWeeks.map(row => row.week),
    finalizedRows.map(row => row.week),
  );
  const ready: number[] = [];
  for (const week of candidateWeeks) {
    if (pendingWeeks.has(week)) continue;
    if (await isLiveSurvivorSlateComplete(pool, week)) ready.push(week);
  }
  return ready;
}

async function settleAllReadyLiveSurvivorWeeks(pool: typeof poolsTable.$inferSelect): Promise<{
  finalizedCount: number; playersEliminated: number;
}> {
  const weeks = await findUnsettledSurvivorWeeksReadyToSettle(pool);
  let finalizedCount = 0;
  let playersEliminated = 0;
  for (const week of weeks) {
    const settled = await settleLiveSurvivorWeek(pool, week);
    if (settled.finalized) finalizedCount++;
    playersEliminated += settled.playersEliminated;
  }
  return { finalizedCount, playersEliminated };
}

async function settleLiveSurvivorWeek(
  pool: typeof poolsTable.$inferSelect,
  settlementWeek: number = pool.currentWeek,
): Promise<{
  finalized: boolean; playersEliminated: number;
}> {
  const week = settlementWeek;
  const [alreadyFinalized] = await db.select({ id: weekResultsTable.id }).from(weekResultsTable)
    .where(and(eq(weekResultsTable.poolId, pool.id), eq(weekResultsTable.week, week))).limit(1);
  if (alreadyFinalized || !(await isLiveSurvivorSlateComplete(pool, week))) {
    return { finalized: false, playersEliminated: 0 };
  }

  return db.transaction(async (tx) => {
    // The unique row is the commit marker: no entry mutation occurs until this
    // transaction has rechecked both the marker and every pending pick.
    const [existing] = await tx.select({ id: weekResultsTable.id }).from(weekResultsTable)
      .where(and(eq(weekResultsTable.poolId, pool.id), eq(weekResultsTable.week, week))).limit(1);
    if (existing) return { finalized: false, playersEliminated: 0 };
    const [pending] = await tx.select({ id: picksTable.id }).from(picksTable).where(and(
      eq(picksTable.poolId, pool.id), eq(picksTable.week, week), eq(picksTable.result, "pending"),
    )).limit(1);
    if (pending) return { finalized: false, playersEliminated: 0 };

    const [weekPicks, alive] = await Promise.all([
      tx.select({
        entryId: picksTable.entryId,
        teamId: picksTable.teamId,
        result: picksTable.result,
        pickDate: picksTable.pickDate,
      })
        .from(picksTable).where(and(eq(picksTable.poolId, pool.id), eq(picksTable.week, week))),
      tx.select({ id: entriesTable.id, strikeCount: entriesTable.strikeCount })
        .from(entriesTable).where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive"))),
    ]);
    const outcome = aggregateSurvivorOutcomes(
      alive.map(entry => entry.id),
      weekPicks,
    );
    const allAliveAtSettlementLost = outcome.allAliveAtStartLost;
    const superLeaguePeriod = pool.sport === "superleague"
      ? resolveSuperLeagueSettlementBounds(weekPicks.map(pick => pick.pickDate))
      : undefined;

    let followingRegularSeasonSlate: "confirmed" | "unknown" | "contaminated" | undefined;
    let terminalPeriodConfirmed: boolean | undefined;
    if (allAliveAtSettlementLost && (pool.sport === "nhl" || pool.sport === "nba")) {
      const expectedSeasonType = pool.sport === "nhl" && pool.isPreseason ? 1 : 2;
      let followingSlateAvailable = true;
      let currentGames: EspnGame[];
      let followingGames: EspnGame[];
      if (pool.sport === "nhl" && pool.isPreseason) {
        const [currentSlate, followingSlate] = await Promise.all([
          fetchNhlGamesByWeekWithStatus(pool.createdAt, week, expectedSeasonType, pool.initialPeriodStart),
          fetchNhlGamesByWeekWithStatus(pool.createdAt, week + 1, expectedSeasonType, pool.initialPeriodStart),
        ]);
        currentGames = currentSlate.games;
        followingGames = followingSlate.games;
        followingSlateAvailable = currentSlate.available && followingSlate.available;
      } else {
        [currentGames, followingGames] = await Promise.all([
          pool.sport === "nhl"
            ? fetchNhlGamesByWeek(pool.createdAt, week, expectedSeasonType, pool.initialPeriodStart)
            : nbaSurvivorSlateForSettlement(
                await fetchNbaSurvivorGamesByWeek(pool.createdAt, week),
              ),
          pool.sport === "nhl"
            ? fetchNhlGamesByWeek(pool.createdAt, week + 1, expectedSeasonType, pool.initialPeriodStart)
            : nbaSurvivorSlateForSettlement(
                await fetchNbaSurvivorGamesByWeek(pool.createdAt, week + 1),
              ),
        ]);
      }
      followingRegularSeasonSlate = classifyFollowingRegularSeasonSlate(
        followingGames,
        expectedSeasonType,
      );
      if (followingSlateAvailable && followingRegularSeasonSlate !== "confirmed") {
        const seasonYears = [...new Set(
          currentGames
            .filter(game => game.seasonType === expectedSeasonType && game.seasonYear != null)
            .map(game => game.seasonYear!),
        )];
        if (seasonYears.length === 1) {
          const lastRegularSeasonGameDate = expectedSeasonType === 2
            ? await fetchLastRegularSeasonGameDate(pool.sport, seasonYears[0])
            : await fetchLastSeasonTypeGameDate(pool.sport, seasonYears[0], expectedSeasonType);
          const currentBounds = pool.sport === "nhl"
            ? getNhlWeekBounds(pool.createdAt, week, pool.initialPeriodStart)
            : getNbaWeekendBounds(pool.createdAt, week);
          const followingBounds = pool.sport === "nhl"
            ? getNhlWeekBounds(pool.createdAt, week + 1, pool.initialPeriodStart)
            : getNbaWeekendBounds(pool.createdAt, week + 1);
          terminalPeriodConfirmed = isFinalCalendarSurvivorPeriod({
            sport: pool.sport,
            followingRegularSeasonSlate,
            followingSlateAvailable,
            followingSlateHasRegularSeasonGame: followingGames.some(
              game => game.seasonType === expectedSeasonType,
            ),
            lastRegularSeasonGameDate,
            currentPeriodEnd: currentBounds.weekEnd,
            followingPeriodEnd: followingBounds.weekEnd,
          });
        }
      }
    }
    const wipeoutDecision = decideSurvivorWipeout({
      sport: pool.sport as "nfl" | "nhl" | "nba" | "superleague",
      week, allAliveAtStartLost: allAliveAtSettlementLost,
      followingRegularSeasonSlate,
      terminalPeriodConfirmed,
      superLeaguePeriod,
    });
    if (wipeoutDecision === "manual-review") {
      logger.warn(
        {
          poolId: pool.id,
          sport: pool.sport,
          week,
          followingRegularSeasonSlate,
          terminalPeriodConfirmed,
        },
        "Live Survivor wipeout requires manual review; leaving picks and entries unsettled",
      );
      return { finalized: false, playersEliminated: 0 };
    }
    const isVoided = wipeoutDecision === "void";
    const losingTeamIds = [...new Set(weekPicks.filter(p => p.result === "loss").map(p => p.teamId))];
    const inserted = await tx.insert(weekResultsTable).values({
      poolId: pool.id, week, losingTeamIds, isVoided, processedBy: null,
    }).onConflictDoNothing().returning({ id: weekResultsTable.id });
    if (inserted.length === 0) return { finalized: false, playersEliminated: 0 };
    if (isVoided) return { finalized: true, playersEliminated: 0 };
    if (wipeoutDecision === "co-winners") {
      const [entryCount] = await tx.select({ totalEntries: count() })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, pool.id));
      const prizeAmount = calculateSeasonSurvivorCoWinnerPrize(
        pool,
        Number(entryCount?.totalEntries ?? 0),
        alive.length,
      );
      const closurePlan = buildTerminalSurvivorClosurePlan(
        alive.map(entry => entry.id),
        prizeAmount,
      );
      await tx.update(entriesTable)
        .set(closurePlan.entryValues)
        .where(and(
          eq(entriesTable.poolId, pool.id),
          inArray(entriesTable.id, closurePlan.entryIds),
        ));
      await tx.update(poolsTable)
        .set({ ...closurePlan.poolValues, endedAt: new Date() })
        .where(and(eq(poolsTable.id, pool.id), eq(poolsTable.isActive, true)));
      logger.info(
        {
          poolId: pool.id,
          sport: pool.sport,
          week,
          winnerCount: alive.length,
          prizeAmount,
        },
        "Terminal Survivor wipeout closed with tied co-winners",
      );
      return { finalized: true, playersEliminated: 0 };
    }

    const maxStrikes = pool.sport === "nfl" ? 0 : 2;
    let playersEliminated = 0;
    for (const entry of alive) {
      const pick = weekPicks.find(p => p.entryId === entry.id);
      const effect = survivorStateEffect({
        result: !pick ? "forfeit" : pick.result as "win" | "loss" | "push",
        strikeCount: entry.strikeCount, maxStrikes,
      });
      if (effect === "strike") {
        await tx.update(entriesTable).set({ strikeCount: entry.strikeCount + 1, streak: 0 })
          .where(eq(entriesTable.id, entry.id));
      } else if (effect === "eliminate") {
        await tx.update(entriesTable).set({ status: "eliminated", eliminatedWeek: week, streak: 0 })
          .where(eq(entriesTable.id, entry.id));
        playersEliminated++;
      }
    }
    return { finalized: true, playersEliminated };
  });
}

// ---------------------------------------------------------------------------
// Non-MLB: grade pending picks against live ESPN scores
// ---------------------------------------------------------------------------

export async function processCompletedGames(): Promise<{
  picksGraded: number;
  playersEliminated: number;
  weeksFinalized: number;
}> {
  let picksGraded = 0;
  let playersEliminated = 0;
  let weeksFinalized = 0;

  // ── PASS 1: Grade pending picks (non-MLB only) ────────────────────────────

  const pendingRows = await db
    .select({
      pickId: picksTable.id,
      poolId: picksTable.poolId,
      userId: picksTable.userId,
      teamId: picksTable.teamId,
      teamName: picksTable.teamName,
      week: picksTable.week,
      pickDate: picksTable.pickDate,
      sport: poolsTable.sport,
      poolType: poolsTable.poolType,
      poolCreatedAt: poolsTable.createdAt,
      initialPeriodStart: poolsTable.initialPeriodStart,
      sandboxMode: poolsTable.sandboxMode,
      season: poolsTable.season,
      isPreseason: poolsTable.isPreseason,
    })
    .from(picksTable)
    .innerJoin(poolsTable, eq(picksTable.poolId, poolsTable.id))
    .where(and(
      eq(picksTable.result, "pending"),
      ne(poolsTable.sport, "mlb"),
      inArray(poolsTable.poolType, ["season", "weekly", "mid_season"]),
      eq(poolsTable.isActive, true),
    ));

  if (pendingRows.length > 0) {
    // ── Non-NHL, non-NBA: batch-fetch today's scoreboard once per sport ──────
    // NBA is excluded here and handled below with week-specific batching,
    // for the same reason NHL is: the bare scoreboard only returns today's
    // live games, so a game that finished yesterday disappears and any pending
    // pick attached to it would never be graded.
    const nonNhlRows = pendingRows.filter(r => r.sport !== "nhl" && r.sport !== "nba");
    const distinctSports = [...new Set(nonNhlRows.map(r => r.sport))];
    const gamesBySport = new Map<string, EspnGame[]>();

    await Promise.all(
      distinctSports.map(async (sport) => {
        const games = await fetchGames(sport);
        gamesBySport.set(sport, games);
      }),
    );

    // ── NHL: fetch full Mon-Sun week per pool+week combo ─────────────────────
    // The bare scoreboard only has today's games; NHL picks can reference any
    // game within the week, so we need the full 7-day range.
    const nhlRows = pendingRows.filter(r => r.sport === "nhl");
    const nhlPoolWeekKeys = [...new Set(nhlRows.map(r => `${r.poolId}:${r.week}`))];
    const nhlGamesByPoolWeek = new Map<string, EspnGame[]>();
    if (nhlPoolWeekKeys.length > 0) {
      await Promise.all(nhlPoolWeekKeys.map(async key => {
        const ref = nhlRows.find(r => `${r.poolId}:${r.week}` === key)!;
        const anchor = ref.sandboxMode ? NHL_SANDBOX_ANCHOR : ref.poolCreatedAt;
        const games = await fetchNhlGamesByWeek(
          anchor,
          ref.week,
          ref.isPreseason ? 1 : 2,
          ref.initialPeriodStart,
        );
        nhlGamesByPoolWeek.set(key, games);
        const completed = games.filter(g => g.isCompleted);
        logger.info(
          {
            sport: "nhl",
            poolId: ref.poolId,
            week: ref.week,
            completedGames: completed.map(g =>
              `${g.awayTeam.abbreviation}(${g.awayTeam.id}) ${g.awayScore}-${g.homeScore} ${g.homeTeam.abbreviation}(${g.homeTeam.id})`,
            ),
          },
          "ESPN completed games for sport",
        );
      }));
    }

    // ── NBA: fetch full Fri-Sun weekend per pool+week combo ──────────────────
    // Same day-boundary problem as NHL: a game finishing Friday night is gone
    // from Saturday's bare scoreboard. fetchNbaGamesByWeek batches the full
    // Fri+Sat+Sun window so no pick falls through the gap.
    const nbaRows = pendingRows.filter(r => r.sport === "nba");
    const nbaPoolWeekKeys = [...new Set(nbaRows.map(r => `${r.poolId}:${r.week}`))];
    const nbaGamesByPoolWeek = new Map<string, EspnGame[]>();
    if (nbaPoolWeekKeys.length > 0) {
      await Promise.all(nbaPoolWeekKeys.map(async key => {
        const ref = nbaRows.find(r => `${r.poolId}:${r.week}` === key)!;
        const anchor = ref.sandboxMode ? NBA_SANDBOX_ANCHOR : ref.poolCreatedAt;
        const games = await fetchNbaSurvivorGamesByWeek(anchor, ref.week);
        nbaGamesByPoolWeek.set(key, games);
        const completed = games.filter(g => g.isCompleted);
        logger.info(
          {
            sport: "nba",
            poolId: ref.poolId,
            week: ref.week,
            completedGames: completed.map(g =>
              `${g.awayTeam.abbreviation}(${g.awayTeam.id}) ${g.awayScore}-${g.homeScore} ${g.homeTeam.abbreviation}(${g.homeTeam.id})`,
            ),
          },
          "ESPN completed games for sport",
        );
      }));
    }

    // ── Super League: retain the whole Fri–Mon slate for delayed grading ────
    // Like NHL/NBA, Sunday's (or Monday's) final is absent from a later bare
    // scoreboard response. The pick date defines this sport's weekly slate.
    const superRows = pendingRows.filter(r => r.sport === "superleague");
    const superPoolWeekKeys = [...new Set(superRows.map(r => `${r.poolId}:${r.week}`))];
    const superGamesByPoolWeek = new Map<string, EspnGame[]>();
    await Promise.all(superPoolWeekKeys.map(async key => {
      const ref = superRows.find(r => `${r.poolId}:${r.week}` === key)!;
      if (!ref.pickDate) return;
      const bounds = getSuperLeagueWeekBoundsEt(ref.pickDate);
      const games = (await Promise.all([0, 1, 2, 3].map(offset => {
        const date = new Date(`${bounds.weekStart}T12:00:00Z`);
        date.setUTCDate(date.getUTCDate() + offset);
        return fetchSuperLeagueGamesForDate(formatDateEt(date));
      }))).flat();
      superGamesByPoolWeek.set(key, games);
    }));

    // ── NFL (non-sandbox): fetch week-specific games per pool+week combo ────────
    // The bare scoreboard is week-agnostic. During the preseason, a completed
    // game from week 1 (e.g. the Hall of Fame Game) stays on the live board
    // while week 2's games haven't been played yet — causing picks for week 2
    // teams to be wrongly graded against week 1 results. Using
    // fetchNflGamesByWeek pins grading to the exact week the pick belongs to,
    // matching the week-aware approach already used for NHL and NBA.
    const nflLiveRows = pendingRows.filter(r => r.sport === "nfl" && !r.sandboxMode);
    const nflPoolWeekKeys = [...new Set(nflLiveRows.map(r => `${r.poolId}:${r.week}`))];
    const nflGamesByPoolWeek = new Map<string, EspnGame[]>();
    if (nflPoolWeekKeys.length > 0) {
      await Promise.all(nflPoolWeekKeys.map(async key => {
        const ref = nflLiveRows.find(r => `${r.poolId}:${r.week}` === key)!;
        const seasonType = ref.isPreseason ? 1 : 2;
        const expectedSeason = ref.season ?? new Date().getFullYear();
        const games = await fetchNflGamesByWeek(ref.week, expectedSeason, seasonType);
        const hasExpectedSlate = games.length > 0 && games.every((game) =>
          isNflGameFromRequestedSlate(game, {
            expectedSeason,
            expectedSeasonType: seasonType,
            expectedWeek: ref.week,
          }),
        );
        const safeGames = hasExpectedSlate ? games : [];
        nflGamesByPoolWeek.set(key, safeGames);
        const completed = safeGames.filter(isUnambiguousFinalNflGame);
        if (!hasExpectedSlate) {
          logger.warn(
            { poolId: ref.poolId, week: ref.week, season: expectedSeason, seasonType },
            "NFL grading: ESPN response did not match the requested season and week",
          );
        }
        logger.info(
          {
            sport: "nfl",
            poolId: ref.poolId,
            week: ref.week,
            seasonType,
            completedGames: completed.map(g =>
              `${g.awayTeam.abbreviation}(${g.awayTeam.id}) ${g.awayScore}-${g.homeScore} ${g.homeTeam.abbreviation}(${g.homeTeam.id})`,
            ),
          },
          "ESPN completed games for sport",
        );
      }));
    }

    // Build teamId → completed game lookup for non-NHL, non-NFL sports
    const completedByTeam = new Map<string, EspnGame>();
    for (const [sport, games] of gamesBySport) {
      const completed = games.filter(g => g.isCompleted);
      logger.info(
        {
          sport,
          completedGames: completed.map(g =>
            `${g.awayTeam.abbreviation}(${g.awayTeam.id}) ${g.awayScore}-${g.homeScore} ${g.homeTeam.abbreviation}(${g.homeTeam.id})`,
          ),
        },
        "ESPN completed games for sport",
      );
      for (const g of completed) {
        completedByTeam.set(g.homeTeam.id, g);
        completedByTeam.set(g.awayTeam.id, g);
      }
    }

    const affectedPoolWeeks = new Set<string>();

    for (const row of pendingRows) {
      // NHL: look up the game from the week-specific batch, not today's scoreboard
      let game;
      if (row.sandboxMode && row.sport === "nfl") {
        // Replay mode — look up from sandbox_game_scores instead of ESPN
        const replayRows = await db
          .select()
          .from(sandboxGameScoresTable)
          .where(and(
            eq(sandboxGameScoresTable.poolId, row.poolId),
            eq(sandboxGameScoresTable.week, row.week),
            eq(sandboxGameScoresTable.gameStatus, "final"),
            or(
              eq(sandboxGameScoresTable.homeTeam, NFL_TEAM_INFO_BY_ID[row.teamId] ?? ""),
              eq(sandboxGameScoresTable.awayTeam, NFL_TEAM_INFO_BY_ID[row.teamId] ?? ""),
            ),
          ));
        if (replayRows.length > 0) {
          const r = replayRows[0];
          const homeScore = r.homeScore ?? 0;
          const awayScore = r.awayScore ?? 0;
          game = {
            homeTeam: { id: NFL_TEAM_INFO[r.homeTeam ?? ""]?.id ?? "", abbreviation: r.homeTeam ?? "", displayName: r.homeTeam ?? "" },
            awayTeam: { id: NFL_TEAM_INFO[r.awayTeam ?? ""]?.id ?? "", abbreviation: r.awayTeam ?? "", displayName: r.awayTeam ?? "" },
            homeScore,
            awayScore,
            isCompleted: true,
          };
        }
      } else if (row.sport === "nhl") {
        game = (nhlGamesByPoolWeek.get(`${row.poolId}:${row.week}`) ?? []).find(
          g => (g.homeTeam.id === row.teamId || g.awayTeam.id === row.teamId) &&
            (g.isCompleted || g.isPostponed),
        );
      } else if (row.sport === "nba") {
        game = (nbaGamesByPoolWeek.get(`${row.poolId}:${row.week}`) ?? []).find(
          g => (g.homeTeam.id === row.teamId || g.awayTeam.id === row.teamId) &&
            (g.isCompleted || g.isPostponed),
        );
      } else if (row.sport === "superleague") {
        game = (superGamesByPoolWeek.get(`${row.poolId}:${row.week}`) ?? []).find(
          g => (g.homeTeam.id === row.teamId || g.awayTeam.id === row.teamId) &&
            (g.isCompleted || g.isPostponed),
        );
      } else if (row.sport === "nfl") {
        // Non-sandbox NFL: use week-specific fetch so a prior week's completed
        // result cannot bleed into grading for a later week's pending pick.
        game = (nflGamesByPoolWeek.get(`${row.poolId}:${row.week}`) ?? []).find(
          g => (g.homeTeam.id === row.teamId || g.awayTeam.id === row.teamId) &&
            (isUnambiguousFinalNflGame(g) || g.isPostponed),
        );
      } else {
        game = completedByTeam.get(row.teamId);
      }

      // ── Comparison log (always emitted for pending picks) ──
      logger.info(
        {
          poolId: row.poolId,
          userId: row.userId,
          storedTeamId: row.teamId,
          storedTeamName: row.teamName,
          espnMatch: game
            ? `${game.awayTeam.abbreviation}(${game.awayTeam.id}) vs ${game.homeTeam.abbreviation}(${game.homeTeam.id})`
            : "no completed game found for this teamId",
          gameIsFinal: game?.isCompleted ?? false,
        },
        "Auto-eliminator: pick vs ESPN comparison",
      );

      if (!game) continue; // game not final yet
      if (game.isPostponed && isDeferredLiveSurvivor(row)) {
        await db.update(picksTable).set({ result: "push" }).where(eq(picksTable.id, row.pickId));
        picksGraded++;
        affectedPoolWeeks.add(`${row.poolId}:${row.week}`);
        logger.info(
          {
            poolId: row.poolId,
            userId: row.userId,
            teamId: row.teamId,
            teamName: row.teamName,
            week: row.week,
            sport: row.sport,
          },
          "Auto-graded postponed Survivor selection as push",
        );
        continue;
      }
      if (game.homeScore == null || game.awayScore == null) continue;
      if (game.homeScore === game.awayScore) {
        if (row.sport !== "superleague") continue; // tie — leave for commissioner
        // Soccer draw: push — safe, no strike, not counted as a win
        await db.update(picksTable).set({ result: "push" }).where(eq(picksTable.id, row.pickId));
        picksGraded++;
        affectedPoolWeeks.add(`${row.poolId}:${row.week}`);
        logger.info(
          {
            poolId: row.poolId,
            userId: row.userId,
            teamId: row.teamId,
            teamName: row.teamName,
            week: row.week,
            score: `${game.awayTeam.abbreviation} ${game.awayScore} @ ${game.homeTeam.abbreviation} ${game.homeScore}`,
          },
          "Auto-graded pick (soccer draw = push)",
        );
        continue;
      }

      const pickedTeamIsHome = game.homeTeam.id === row.teamId;
      const pickedScore = pickedTeamIsHome ? game.homeScore : game.awayScore;
      const opponentScore = pickedTeamIsHome ? game.awayScore : game.homeScore;
      const result: "win" | "loss" = pickedScore > opponentScore ? "win" : "loss";

      await db
        .update(picksTable)
        .set({ result })
        .where(eq(picksTable.id, row.pickId));

      picksGraded++;
      affectedPoolWeeks.add(`${row.poolId}:${row.week}`);

      logger.info(
        {
          poolId: row.poolId,
          userId: row.userId,
          teamId: row.teamId,
          teamName: row.teamName,
          week: row.week,
          poolType: row.poolType,
          result,
          score: `${game.awayTeam.abbreviation} ${game.awayScore} @ ${game.homeTeam.abbreviation} ${game.homeScore}`,
        },
        "Auto-graded pick",
      );

      if (result === "loss" && row.poolType !== "weekly" && !isDeferredLiveSurvivor(row)) {
        // NHL and NBA Survivor Season use 3 lives (2 warning strikes before elimination).
        const maxStrikes = ((row.sport === "nhl" || row.sport === "nba" || row.sport === "superleague") && row.poolType === "season") ? 2 : 0;

        if (maxStrikes > 0) {
          // Point-read the entry to get current strikeCount
          const [entry] = await db
            .select({ strikeCount: entriesTable.strikeCount })
            .from(entriesTable)
            .where(and(
              eq(entriesTable.poolId, row.poolId),
              eq(entriesTable.userId, row.userId),
              eq(entriesTable.status, "alive"),
            ))
            .limit(1);

          if (entry && entry.strikeCount < maxStrikes) {
            // Warning strike — player stays alive
            await db
              .update(entriesTable)
              .set({ strikeCount: entry.strikeCount + 1, streak: 0 })
              .where(and(
                eq(entriesTable.poolId, row.poolId),
                eq(entriesTable.userId, row.userId),
                eq(entriesTable.status, "alive"),
              ));
            logger.info(
              { poolId: row.poolId, userId: row.userId, week: row.week, teamName: row.teamName, strikeCount: entry.strikeCount + 1, maxStrikes },
              "Auto-eliminator pass 1: warning strike (multi-life pool)",
            );
          } else if (entry) {
            // Strikes exhausted — permanent elimination
            await db
              .update(entriesTable)
              .set({ status: "eliminated", eliminatedWeek: row.week, streak: 0 })
              .where(and(
                eq(entriesTable.poolId, row.poolId),
                eq(entriesTable.userId, row.userId),
                eq(entriesTable.status, "alive"),
              ));
            playersEliminated++;
            logger.info(
              { poolId: row.poolId, userId: row.userId, week: row.week, teamName: row.teamName, strikeCount: entry.strikeCount },
              "Auto-eliminated player (pass 1, strikes exhausted)",
            );
          }
        } else {
          // Single-life pool: eliminate immediately
          const updated = await db
            .update(entriesTable)
            .set({ status: "eliminated", eliminatedWeek: row.week, streak: 0 })
            .where(
              and(
                eq(entriesTable.poolId, row.poolId),
                eq(entriesTable.userId, row.userId),
                eq(entriesTable.status, "alive"),
              ),
            )
            .returning({ id: entriesTable.id });

          if (updated.length > 0) {
            playersEliminated++;
            logger.info(
              { poolId: row.poolId, userId: row.userId, week: row.week, teamName: row.teamName },
              "Auto-eliminated player (pass 1)",
            );
          } else {
            logger.warn(
              { poolId: row.poolId, userId: row.userId, week: row.week },
              "Auto-eliminator pass 1: loss pick found but entry update matched 0 rows (already eliminated or entry missing)",
            );
          }
        }
      }

    }

    // Finalize weeks where all picks are now resolved
    for (const key of affectedPoolWeeks) {
      const [poolIdStr, weekStr] = key.split(":");
      const pId = parseInt(poolIdStr, 10);
      const wk = parseInt(weekStr, 10);

      const [existing] = await db
        .select({ id: weekResultsTable.id })
        .from(weekResultsTable)
        .where(and(eq(weekResultsTable.poolId, pId), eq(weekResultsTable.week, wk)))
        .limit(1);

      if (existing) continue;

      // Live season Survivor entry state is deliberately deferred to the
      // pool-week settlement below. Grading may happen game-by-game, but a
      // wipeout decision cannot be made safely until the complete slate is in.
      const [deferredPool] = await db
        .select({ sport: poolsTable.sport, poolType: poolsTable.poolType, sandboxMode: poolsTable.sandboxMode })
        .from(poolsTable).where(eq(poolsTable.id, pId)).limit(1);
      if (deferredPool && isDeferredLiveSurvivor(deferredPool)) continue;

      const [stillPending] = await db
        .select({ id: picksTable.id })
        .from(picksTable)
        .where(
          and(
            eq(picksTable.poolId, pId),
            eq(picksTable.week, wk),
            eq(picksTable.result, "pending"),
          ),
        )
        .limit(1);

      if (stillPending) continue;

      const weekPicks = await db
        .select({ teamId: picksTable.teamId, result: picksTable.result })
        .from(picksTable)
        .where(and(eq(picksTable.poolId, pId), eq(picksTable.week, wk)));

      const losingTeamIds = [
        ...new Set(weekPicks.filter(p => p.result === "loss").map(p => p.teamId)),
      ];

      await db.insert(weekResultsTable).values({
        poolId: pId,
        week: wk,
        losingTeamIds,
        processedBy: null,
      });

      weeksFinalized++;
      logger.info({ poolId: pId, week: wk, losingTeamIds }, "Auto-finalized week results");
    }
  }

  // ── Live Survivor pool-week settlement ───────────────────────────────────
  // This is intentionally after pick grading and before pass 2.  In particular,
  // pass 2 must never see a graded but unfinalized Survivor week and apply a
  // loss before its all-player wipeout decision is known.
  const settlementPools = await db.select().from(poolsTable).where(and(
    eq(poolsTable.poolType, "season"),
    eq(poolsTable.isActive, true),
    eq(poolsTable.sandboxMode, false),
    inArray(poolsTable.sport, ["nfl", "nhl", "nba", "superleague"]),
  ));
  for (const pool of settlementPools) {
    if (pool.sport === "nfl" && pool.isPreseason) continue;
    const settled = await settleAllReadyLiveSurvivorWeeks(pool);
    playersEliminated += settled.playersEliminated;
    weeksFinalized += settled.finalizedCount;
  }

  // ── PASS 2: Idempotency — fix alive entries that have exceeded their loss cap ──
  // Catches: Pass 1 failures (grade succeeded but entry UPDATE missed), server
  // restarts, any prior missed elimination. Safe to run every cycle — entry
  // UPDATE has WHERE status = "alive", so re-runs against already-eliminated
  // entries are no-ops.
  // Excludes MLB pools — they use weekly batch processing instead.
  // Excludes picks from voided weeks — void intentionally keeps entries alive.
  //
  // Algorithm: two flat queries + in-memory walk.
  //   Query 1 — fetch all alive entries in eligible (non-mlb, non-weekly,
  //             isActive) pools.
  //   Query 2 — fetch picks from finalized, non-void weeks only, ordered
  //             (poolId, userId, week ASC).
  //   Walk    — for each player, accumulate a running loss count in week order.
  //             The FIRST week where lossCount > maxStrikes is violatingWeek.
  //   Outcome — violatingWeek found → eliminate with eliminatedWeek = violatingWeek.
  //             not found → player correctly alive, skip.
  //
  // This correctly handles two previously broken cases:
  //   • Player exceeded cap early then won later weeks: latest pick is a win,
  //     which the old "most recent pick" approach never saw.
  //   • Player exceeded cap at week N then kept playing: eliminatedWeek must be
  //     N (the first violating week), not the last loss week.

  const pass2Candidates = await db
    .select({
      poolId: entriesTable.poolId,
      userId: entriesTable.userId,
      entryId: entriesTable.id,
      sport: poolsTable.sport,
      poolType: poolsTable.poolType,
    })
    .from(entriesTable)
    .innerJoin(poolsTable, eq(entriesTable.poolId, poolsTable.id))
    .where(
      and(
        eq(entriesTable.status, "alive"),
        ne(poolsTable.poolType, "weekly"),
        ne(poolsTable.sport, "mlb"),
        eq(poolsTable.isActive, true),
      ),
    );

  if (pass2Candidates.length > 0) {
    const candidatePoolIds = [...new Set(pass2Candidates.map(c => c.poolId))];

    const gradedPicks = await db
      .select({
        poolId: picksTable.poolId,
        userId: picksTable.userId,
        week: picksTable.week,
        result: picksTable.result,
        teamId: picksTable.teamId,
        teamName: picksTable.teamName,
      })
      .from(picksTable)
      .innerJoin(
        weekResultsTable,
        and(
          eq(weekResultsTable.poolId, picksTable.poolId),
          eq(weekResultsTable.week, picksTable.week),
        ),
      )
      .where(
        and(
          inArray(picksTable.poolId, candidatePoolIds),
          ne(picksTable.result, "pending"),
            eq(weekResultsTable.isVoided, false),
        ),
      )
      .orderBy(picksTable.poolId, picksTable.userId, picksTable.week);

    const picksByPlayer = new Map<string, typeof gradedPicks>();
    for (const pick of gradedPicks) {
      const key = `${pick.poolId}:${pick.userId}`;
      if (!picksByPlayer.has(key)) picksByPlayer.set(key, []);
      picksByPlayer.get(key)!.push(pick);
    }

    for (const candidate of pass2Candidates) {
      const maxStrikes =
        (candidate.sport === "nhl" ||
          candidate.sport === "nba" ||
          candidate.sport === "superleague") &&
        candidate.poolType === "season"
          ? 2
          : 0;
      const picks =
        picksByPlayer.get(`${candidate.poolId}:${candidate.userId}`) ?? [];

      let lossCount = 0;
      let violatingWeek: number | null = null;
      let violatingTeamId: string | null = null;
      let violatingTeamName: string | null = null;

      for (const pick of picks) {
        if (pick.result === "loss") {
          lossCount++;
          if (lossCount > maxStrikes && violatingWeek === null) {
            violatingWeek = pick.week;
            violatingTeamId = pick.teamId;
            violatingTeamName = pick.teamName;
          }
        }
      }

      if (violatingWeek === null) continue;

      logger.warn(
        {
          poolId: candidate.poolId,
          userId: candidate.userId,
          violatingWeek,
          lossCount,
          maxStrikes,
          teamId: violatingTeamId,
          teamName: violatingTeamName,
          sport: candidate.sport,
          poolType: candidate.poolType,
        },
        "Auto-eliminator pass 2: cumulative losses exceed cap — correcting",
      );

      const updated = await db
        .update(entriesTable)
        .set({ status: "eliminated", eliminatedWeek: violatingWeek, streak: 0 })
        .where(
          and(
            eq(entriesTable.poolId, candidate.poolId),
            eq(entriesTable.userId, candidate.userId),
            eq(entriesTable.status, "alive"),
          ),
        )
        .returning({ id: entriesTable.id });

      if (updated.length > 0) {
        playersEliminated++;
        logger.info(
          {
            poolId: candidate.poolId,
            userId: candidate.userId,
            eliminatedWeek: violatingWeek,
            teamName: violatingTeamName,
          },
          "Auto-eliminated player (pass 2 correction)",
        );
      }
    }
  }

  const survivorSettlementPools = await db.select().from(poolsTable).where(and(
    eq(poolsTable.poolType, "season"),
    eq(poolsTable.isActive, true),
    eq(poolsTable.sandboxMode, false),
    inArray(poolsTable.sport, ["nfl", "nhl", "nba", "superleague"]),
  ));
  const unsettledCorrection = await correctEntryStateOnUnsettledCompleteSurvivorWeeks(
    survivorSettlementPools,
  );
  playersEliminated += unsettledCorrection.playersEliminated;
  weeksFinalized += unsettledCorrection.weeksFinalized;
  playersEliminated += await reconcileSurvivorEliminationsFromGradedLossPicks();

  // ── NFL Survivor auto-close: declare winner when exactly 1 alive entry remains ──
  // Preseason pools are excluded: they span multiple weeks and must be closed
  // manually by a commissioner. Auto-close on alive count alone is unsafe for
  // preseason because the pool may have just started and picks haven't been
  // submitted yet, making the condition trivially true for small test pools.
  const nflSurvivorPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "nfl"),
      eq(poolsTable.poolType, "season"),
      eq(poolsTable.isActive, true),
      eq(poolsTable.isPreseason, false),
    ));

  for (const pool of nflSurvivorPools) {
    if (await shouldSkipSurvivorAutoCloseForVoidWeek(pool)) {
      logger.info(
        { poolId: pool.id, week: pool.currentWeek },
        "NFL Survivor auto-close skipped: void display week or unsettled complete slate",
      );
      continue;
    }
    const aliveEntries = await db
      .select({ id: entriesTable.id, userId: entriesTable.userId })
      .from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

    // 0 = void edge case (leave for commissioner); >1 = still playing
    if (aliveEntries.length !== 1) continue;

    const winner = aliveEntries[0];

    // Fetch all entries to rank the full field
    const allEntries = await db
      .select({
        id: entriesTable.id,
        userId: entriesTable.userId,
        status: entriesTable.status,
        eliminatedWeek: entriesTable.eliminatedWeek,
      })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, pool.id));

    const totalEntries = allEntries.length;
    if (!(await hasSingleSurvivorClosureEvidence(pool, allEntries))) {
      logger.warn(
        { poolId: pool.id, totalEntries },
        "NFL Survivor auto-close skipped: one alive entry without sufficient gameplay evidence",
      );
      continue;
    }
    const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;

    // ── 1. Write winner (finish position 1) ────────────────────────────────
    const winnerPrize = calcPrize({
      prizeStructure: ps,
      prizeMode: pool.prizeMode,
      entryFee: pool.entryFee,
      prizePot: pool.prizePot,
      totalEntries,
      maxEntries: pool.maxEntries,
      placeIndex: 0,
      coWinners: 1,
    });

    await db
      .update(entriesTable)
      .set({ finishPosition: 1, prizeAmount: winnerPrize, finalWinner: true })
      .where(eq(entriesTable.id, winner.id));

    // ── 2. Rank eliminated entries by eliminatedWeek desc ──────────────────
    // Later elimination = better finish position (survived longer).
    const eliminated = allEntries
      .filter(e => e.status === "eliminated" && e.eliminatedWeek != null)
      .sort((a, b) => (b.eliminatedWeek ?? 0) - (a.eliminatedWeek ?? 0));

    let positionOffset = 1; // slot 0 taken by the winner
    let ei = 0;
    while (ei < eliminated.length) {
      let ej = ei + 1;
      while (ej < eliminated.length && eliminated[ej].eliminatedWeek === eliminated[ei].eliminatedWeek) ej++;
      const group = eliminated.slice(ei, ej);
      const finishPosition = positionOffset + 1;
      const prize = calcPrize({
        prizeStructure: ps,
        prizeMode: pool.prizeMode,
        entryFee: pool.entryFee,
        prizePot: pool.prizePot,
        totalEntries,
        maxEntries: pool.maxEntries,
        placeIndex: positionOffset,
        coWinners: group.length,
      });
      await db
        .update(entriesTable)
        .set({ finishPosition, prizeAmount: prize })
        .where(inArray(entriesTable.id, group.map(e => e.id)));
      positionOffset += group.length;
      ei = ej;
    }

    // ── 3. Close pool with winner's display name in closureReason ─────────
    const [winnerUser] = await db
      .select({ username: usersTable.username, displayName: usersTable.displayName })
      .from(usersTable)
      .where(eq(usersTable.id, winner.userId))
      .limit(1);
    const winnerUsername = winnerUser ? (winnerUser.displayName ?? winnerUser.username) : null;

    await db
      .update(poolsTable)
      .set({ isActive: false, endedAt: new Date(), closureReason: winnerUsername })
      .where(eq(poolsTable.id, pool.id));

    logger.info(
      { poolId: pool.id, winnerUserId: winner.userId, winnerUsername, totalEntries },
      "NFL Survivor auto-close: 1 survivor remains — pool closed, standings written",
    );
  }

  // ── NHL Survivor auto-close: declare winner when exactly 1 alive entry remains ──
  const nhlSurvivorPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "nhl"),
      eq(poolsTable.poolType, "season"),
      eq(poolsTable.isActive, true),
    ));

  for (const pool of nhlSurvivorPools) {
    if (await shouldSkipSurvivorAutoCloseForVoidWeek(pool)) {
      logger.info(
        { poolId: pool.id, week: pool.currentWeek },
        "NHL Survivor auto-close skipped: void display week or unsettled complete slate",
      );
      continue;
    }
    const aliveEntries = await db
      .select({ id: entriesTable.id, userId: entriesTable.userId })
      .from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

    // 0 = void edge case (leave for commissioner); >1 = still playing
    if (aliveEntries.length !== 1) continue;

    if (await shouldDeferCalendarSurvivorSoloWinnerClose({
      id: pool.id,
      sport: pool.sport,
      poolType: pool.poolType,
      currentWeek: pool.currentWeek,
      createdAt: pool.createdAt,
      initialPeriodStart: pool.initialPeriodStart,
      sandboxMode: pool.sandboxMode,
    })) {
      logger.info(
        { poolId: pool.id, week: pool.currentWeek },
        "NHL Survivor auto-close deferred until day after clinching slate (calendar ET)",
      );
      continue;
    }

    const winner = aliveEntries[0];

    const allEntries = await db
      .select({
        id: entriesTable.id,
        userId: entriesTable.userId,
        status: entriesTable.status,
        eliminatedWeek: entriesTable.eliminatedWeek,
      })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, pool.id));

    const totalEntries = allEntries.length;
    if (!(await hasSingleSurvivorClosureEvidence(pool, allEntries))) {
      logger.warn(
        { poolId: pool.id, totalEntries },
        "NHL Survivor auto-close skipped: one alive entry without sufficient gameplay evidence",
      );
      continue;
    }
    const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;

    const winnerPrize = calcPrize({
      prizeStructure: ps,
      prizeMode: pool.prizeMode,
      entryFee: pool.entryFee,
      prizePot: pool.prizePot,
      totalEntries,
      maxEntries: pool.maxEntries,
      placeIndex: 0,
      coWinners: 1,
    });

    await db
      .update(entriesTable)
      .set({ finishPosition: 1, prizeAmount: winnerPrize, finalWinner: true })
      .where(eq(entriesTable.id, winner.id));

    const eliminated = allEntries
      .filter(e => e.status === "eliminated" && e.eliminatedWeek != null)
      .sort((a, b) => (b.eliminatedWeek ?? 0) - (a.eliminatedWeek ?? 0));

    let positionOffset = 1;
    let ei = 0;
    while (ei < eliminated.length) {
      let ej = ei + 1;
      while (ej < eliminated.length && eliminated[ej].eliminatedWeek === eliminated[ei].eliminatedWeek) ej++;
      const group = eliminated.slice(ei, ej);
      const finishPosition = positionOffset + 1;
      const prize = calcPrize({
        prizeStructure: ps,
        prizeMode: pool.prizeMode,
        entryFee: pool.entryFee,
        prizePot: pool.prizePot,
        totalEntries,
        maxEntries: pool.maxEntries,
        placeIndex: positionOffset,
        coWinners: group.length,
      });
      await db
        .update(entriesTable)
        .set({ finishPosition, prizeAmount: prize })
        .where(inArray(entriesTable.id, group.map(e => e.id)));
      positionOffset += group.length;
      ei = ej;
    }

    const [winnerUser] = await db
      .select({ username: usersTable.username, displayName: usersTable.displayName })
      .from(usersTable)
      .where(eq(usersTable.id, winner.userId))
      .limit(1);
    const winnerUsername = winnerUser ? (winnerUser.displayName ?? winnerUser.username) : null;

    await db
      .update(poolsTable)
      .set({ isActive: false, endedAt: new Date(), closureReason: winnerUsername })
      .where(eq(poolsTable.id, pool.id));

    logger.info(
      { poolId: pool.id, winnerUserId: winner.userId, winnerUsername, totalEntries },
      "NHL Survivor auto-close: 1 survivor remains — pool closed, standings written",
    );
  }

  // ── NBA Survivor auto-close: declare winner when exactly 1 alive entry remains ──
  const nbaSurvivorPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "nba"),
      eq(poolsTable.poolType, "season"),
      eq(poolsTable.isActive, true),
    ));

  for (const pool of nbaSurvivorPools) {
    if (await shouldSkipSurvivorAutoCloseForVoidWeek(pool)) {
      logger.info(
        { poolId: pool.id, week: pool.currentWeek },
        "NBA Survivor auto-close skipped: void display week or unsettled complete slate",
      );
      continue;
    }
    const aliveEntries = await db
      .select({ id: entriesTable.id, userId: entriesTable.userId })
      .from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

    // 0 = void edge case (leave for commissioner); >1 = still playing
    if (aliveEntries.length !== 1) continue;

    if (await shouldDeferCalendarSurvivorSoloWinnerClose({
      id: pool.id,
      sport: pool.sport,
      poolType: pool.poolType,
      currentWeek: pool.currentWeek,
      createdAt: pool.createdAt,
      initialPeriodStart: pool.initialPeriodStart,
      sandboxMode: pool.sandboxMode,
    })) {
      logger.info(
        { poolId: pool.id, week: pool.currentWeek },
        "NBA Survivor auto-close deferred until day after clinching slate (calendar ET)",
      );
      continue;
    }

    const winner = aliveEntries[0];

    const allEntries = await db
      .select({
        id: entriesTable.id,
        userId: entriesTable.userId,
        status: entriesTable.status,
        eliminatedWeek: entriesTable.eliminatedWeek,
      })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, pool.id));

    const totalEntries = allEntries.length;
    if (!(await hasSingleSurvivorClosureEvidence(pool, allEntries))) {
      logger.warn(
        { poolId: pool.id, totalEntries },
        "NBA Survivor auto-close skipped: one alive entry without sufficient gameplay evidence",
      );
      continue;
    }
    const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;

    const winnerPrize = calcPrize({
      prizeStructure: ps,
      prizeMode: pool.prizeMode,
      entryFee: pool.entryFee,
      prizePot: pool.prizePot,
      totalEntries,
      maxEntries: pool.maxEntries,
      placeIndex: 0,
      coWinners: 1,
    });

    await db
      .update(entriesTable)
      .set({ finishPosition: 1, prizeAmount: winnerPrize, finalWinner: true })
      .where(eq(entriesTable.id, winner.id));

    const eliminated = allEntries
      .filter(e => e.status === "eliminated" && e.eliminatedWeek != null)
      .sort((a, b) => (b.eliminatedWeek ?? 0) - (a.eliminatedWeek ?? 0));

    let positionOffset = 1;
    let ei = 0;
    while (ei < eliminated.length) {
      let ej = ei + 1;
      while (ej < eliminated.length && eliminated[ej].eliminatedWeek === eliminated[ei].eliminatedWeek) ej++;
      const group = eliminated.slice(ei, ej);
      const finishPosition = positionOffset + 1;
      const prize = calcPrize({
        prizeStructure: ps,
        prizeMode: pool.prizeMode,
        entryFee: pool.entryFee,
        prizePot: pool.prizePot,
        totalEntries,
        maxEntries: pool.maxEntries,
        placeIndex: positionOffset,
        coWinners: group.length,
      });
      await db
        .update(entriesTable)
        .set({ finishPosition, prizeAmount: prize })
        .where(inArray(entriesTable.id, group.map(e => e.id)));
      positionOffset += group.length;
      ei = ej;
    }

    const [winnerUser] = await db
      .select({ username: usersTable.username, displayName: usersTable.displayName })
      .from(usersTable)
      .where(eq(usersTable.id, winner.userId))
      .limit(1);
    const winnerUsername = winnerUser ? (winnerUser.displayName ?? winnerUser.username) : null;

    await db
      .update(poolsTable)
      .set({ isActive: false, endedAt: new Date(), closureReason: winnerUsername })
      .where(eq(poolsTable.id, pool.id));

    logger.info(
      { poolId: pool.id, winnerUserId: winner.userId, winnerUsername, totalEntries },
      "NBA Survivor auto-close: 1 survivor remains — pool closed, standings written",
    );
  }

  // ── ESL Survivor auto-close ────────────────────────────────────────────────
  // Case A: exactly 1 alive → close immediately (matches NFL/NHL/NBA pattern).
  // Case B: multiple alive after the 2026-27 terminal period, fully graded → rank surviving
  //         players by total-season wins (descending). Fall back to even-split
  //         co-winner only when two or more players share the highest win count.
  const eslSurvivorPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "superleague"),
      eq(poolsTable.poolType, "season"),
      eq(poolsTable.isActive, true),
    ));

  for (const pool of eslSurvivorPools) {
    if (await shouldSkipSurvivorAutoCloseForVoidWeek(pool)) {
      logger.info(
        { poolId: pool.id, week: pool.currentWeek },
        "ESL Survivor auto-close skipped: void display week or unsettled complete slate",
      );
      continue;
    }
    const aliveEntries = await db
      .select({ id: entriesTable.id, userId: entriesTable.userId })
      .from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

    if (aliveEntries.length === 0) continue; // void edge case — leave for commissioner

    const allEntries = await db
      .select({
        id: entriesTable.id,
        userId: entriesTable.userId,
        status: entriesTable.status,
        eliminatedWeek: entriesTable.eliminatedWeek,
      })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, pool.id));

    const totalEntries = allEntries.length;
    const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;

    const eliminated = allEntries
      .filter(e => e.status === "eliminated" && e.eliminatedWeek != null)
      .sort((a, b) => (b.eliminatedWeek ?? 0) - (a.eliminatedWeek ?? 0));

    // ── Case A: exactly one survivor ─────────────────────────────────────────
    if (aliveEntries.length === 1) {
      if (!(await hasSingleSurvivorClosureEvidence(pool, allEntries))) {
        logger.warn(
          { poolId: pool.id, totalEntries },
          "ESL Survivor auto-close skipped: one alive entry without sufficient gameplay evidence",
        );
        continue;
      }

      const winner = aliveEntries[0]!;
      const winnerPrize = calcPrize({
        prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
        prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
        placeIndex: 0, coWinners: 1,
      });
      await db.update(entriesTable)
        .set({ finishPosition: 1, prizeAmount: winnerPrize, finalWinner: true })
        .where(eq(entriesTable.id, winner.id));

      let positionOffset = 1;
      let ei = 0;
      while (ei < eliminated.length) {
        let ej = ei + 1;
        while (ej < eliminated.length && eliminated[ej].eliminatedWeek === eliminated[ei].eliminatedWeek) ej++;
        const group = eliminated.slice(ei, ej);
        const prize = calcPrize({
          prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
          prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
          placeIndex: positionOffset, coWinners: group.length,
        });
        await db.update(entriesTable)
          .set({ finishPosition: positionOffset + 1, prizeAmount: prize })
          .where(inArray(entriesTable.id, group.map(e => e.id)));
        positionOffset += group.length;
        ei = ej;
      }

      const [winnerUser] = await db
        .select({ username: usersTable.username, displayName: usersTable.displayName })
        .from(usersTable)
        .where(eq(usersTable.id, winner.userId))
        .limit(1);
      const winnerUsername = winnerUser ? (winnerUser.displayName ?? winnerUser.username) : null;
      await db.update(poolsTable)
        .set({ isActive: false, endedAt: new Date(), closureReason: winnerUsername })
        .where(eq(poolsTable.id, pool.id));
      logger.info(
        { poolId: pool.id, winnerUserId: winner.userId, winnerUsername, totalEntries },
        "ESL Survivor auto-close: 1 survivor remains — pool closed, standings written",
      );
      continue;
    }

    // ── Case B: multiple alive — only fire after the 2026-27 terminal period ─
    const terminalPeriodRows = await db
      .select({ pickDate: picksTable.pickDate })
      .from(picksTable)
      .where(and(eq(picksTable.poolId, pool.id), eq(picksTable.week, pool.currentWeek)));
    const terminalPeriod = resolveSuperLeagueSettlementBounds(
      terminalPeriodRows.map(row => row.pickDate),
    );
    if (!isSuperLeagueTerminalPeriod(terminalPeriod)) continue;

    const [pendingRow] = await db
      .select({ cnt: sql<number>`cast(count(*) as int)` })
      .from(picksTable)
      .where(and(
        eq(picksTable.poolId, pool.id),
        eq(picksTable.week, pool.currentWeek),
        eq(picksTable.result, "pending"),
      ));
    if ((pendingRow?.cnt ?? 0) > 0) continue; // terminal period not fully graded yet

    // Count total-season wins per alive player
    const winRows = await db
      .select({ userId: picksTable.userId, wins: sql<number>`cast(count(*) as int)` })
      .from(picksTable)
      .where(and(eq(picksTable.poolId, pool.id), eq(picksTable.result, "win")))
      .groupBy(picksTable.userId);

    const winsByUserId = new Map(winRows.map(r => [r.userId, Number(r.wins)]));
    const ranked = [...aliveEntries]
      .map(e => ({ ...e, wins: winsByUserId.get(e.userId) ?? 0 }))
      .sort((a, b) => b.wins - a.wins);

    const topWins = ranked[0]!.wins;
    const champions = ranked.filter(e => e.wins === topWins);
    const runnersUp = ranked.filter(e => e.wins < topWins);

    // Assign position 1 to champion(s)
    const championPrize = calcPrize({
      prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
      prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
      placeIndex: 0, coWinners: champions.length,
    });
    await db.update(entriesTable)
      .set({ finishPosition: 1, prizeAmount: championPrize, finalWinner: true })
      .where(inArray(entriesTable.id, champions.map(e => e.id)));

    // Assign positions to runner-up alive entries, grouped by win count
    let positionOffset = champions.length;
    let ri = 0;
    while (ri < runnersUp.length) {
      let rj = ri + 1;
      while (rj < runnersUp.length && runnersUp[rj]!.wins === runnersUp[ri]!.wins) rj++;
      const group = runnersUp.slice(ri, rj);
      const prize = calcPrize({
        prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
        prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
        placeIndex: positionOffset, coWinners: group.length,
      });
      await db.update(entriesTable)
        .set({ finishPosition: positionOffset + 1, prizeAmount: prize })
        .where(inArray(entriesTable.id, group.map(e => e.id)));
      positionOffset += group.length;
      ri = rj;
    }

    // Rank eliminated entries by eliminatedWeek descending
    let ei = 0;
    while (ei < eliminated.length) {
      let ej = ei + 1;
      while (ej < eliminated.length && eliminated[ej].eliminatedWeek === eliminated[ei].eliminatedWeek) ej++;
      const group = eliminated.slice(ei, ej);
      const prize = calcPrize({
        prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
        prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
        placeIndex: positionOffset, coWinners: group.length,
      });
      await db.update(entriesTable)
        .set({ finishPosition: positionOffset + 1, prizeAmount: prize })
        .where(inArray(entriesTable.id, group.map(e => e.id)));
      positionOffset += group.length;
      ei = ej;
    }

    // Close pool — name the winner if uncontested, otherwise "co_winners"
    let closureReason: string | null = null;
    if (champions.length === 1) {
      const [winnerUser] = await db
        .select({ username: usersTable.username, displayName: usersTable.displayName })
        .from(usersTable)
        .where(eq(usersTable.id, champions[0]!.userId))
        .limit(1);
      closureReason = winnerUser ? (winnerUser.displayName ?? winnerUser.username) : null;
    } else {
      closureReason = "co_winners";
    }
    await db.update(poolsTable)
      .set({ isActive: false, endedAt: new Date(), closureReason })
      .where(eq(poolsTable.id, pool.id));

    logger.info(
      { poolId: pool.id, champions: champions.length, topWins, totalEntries },
      "ESL Survivor auto-close: terminal period complete — ranked surviving players by total wins",
    );
  }

  // Calendar survivor week promotion (Tue 6 AM ET); reconcile legacy early advances first.
  await reconcilePrematureCalendarSurvivorWeeks();
  await advanceReadyCalendarSurvivorPeriods();

  return { picksGraded, playersEliminated, weeksFinalized };
}

// ---------------------------------------------------------------------------
// MLB weekly batch processing
// ---------------------------------------------------------------------------

export async function processMlbWeeklyResults(): Promise<{
  weeksProcessed: number;
  playersEliminated: number;
  playersRevived: number;
}> {
  let weeksProcessed = 0;
  let playersEliminated = 0;
  let playersRevived = 0;

  // Find all active MLB weekly pools (daily pools handled separately)
  const mlbPools = await db.select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "mlb"),
      eq(poolsTable.isActive, true),
      eq(poolsTable.pickFrequency, "weekly"),
      ne(poolsTable.poolType, "crazy_8s"),
    ));

  for (const pool of mlbPools) {
    // Check if processing is due: now >= trigger time for this week
    const trigger = getMlbProcessingTrigger(pool.createdAt, pool.currentWeek);
    if (Date.now() < trigger.getTime()) continue;

    // Check if already processed this week
    const [existing] = await db.select({ id: weekResultsTable.id })
      .from(weekResultsTable)
      .where(and(eq(weekResultsTable.poolId, pool.id), eq(weekResultsTable.week, pool.currentWeek)))
      .limit(1);
    if (existing) continue;

    logger.info(
      { poolId: pool.id, currentWeek: pool.currentWeek, trigger: trigger.toISOString() },
      "MLB: starting weekly results processing",
    );

    // Fetch all games for this week (Mon–Sun ET)
    const weekBounds = getMlbWeekBounds(pool.createdAt, pool.currentWeek);
    const games = await fetchMlbWeekGames(weekBounds.espnDates);
    const teamsWithWin = getTeamsWithWin(games);

    logger.info(
      {
        poolId: pool.id,
        week: pool.currentWeek,
        totalGames: games.length,
        completedGames: games.filter(g => g.isCompleted).length,
        teamsWithWin: [...teamsWithWin],
      },
      "MLB: weekly game results fetched",
    );

    // Get all alive entries for this pool
    const aliveEntries = await db.select({
      id: entriesTable.id,
      userId: entriesTable.userId,
      strikeCount: entriesTable.strikeCount,
      streak: entriesTable.streak,
    }).from(entriesTable)
      .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

    // Get all picks submitted for this week
    const weekPicks = await db.select().from(picksTable)
      .where(and(eq(picksTable.poolId, pool.id), eq(picksTable.week, pool.currentWeek)));

    const pickByUserId = new Map(weekPicks.map(p => [p.userId, p]));
    const eliminatedThisWeek: number[] = [];

    for (const entry of aliveEntries) {
      const pick = pickByUserId.get(entry.userId);
      const teamWon = pick ? teamsWithWin.has(pick.teamId) : false;

      // Update pick result in DB
      if (pick) {
        await db.update(picksTable)
          .set({ result: teamWon ? "win" : "loss" })
          .where(eq(picksTable.id, pick.id));
      }

      if (teamWon) {
        // Survived: increment streak
        await db.update(entriesTable)
          .set({ streak: entry.streak + 1 })
          .where(eq(entriesTable.id, entry.id));

        logger.info(
          { poolId: pool.id, userId: entry.userId, week: pool.currentWeek, teamId: pick?.teamId, streak: entry.streak + 1 },
          "MLB: player survived",
        );
      } else {
        // Lost or no pick
        if (pool.doubleElimination && entry.strikeCount === 0) {
          // First loss in a double-elimination pool: warning strike, stay alive
          await db.update(entriesTable)
            .set({ strikeCount: 1, streak: 0 })
            .where(eq(entriesTable.id, entry.id));

          logger.info(
            { poolId: pool.id, userId: entry.userId, week: pool.currentWeek, teamId: pick?.teamId },
            "MLB: double-elim warning strike (1 of 2)",
          );
        } else {
          // Permanent elimination
          await db.update(entriesTable)
            .set({ status: "eliminated", eliminatedWeek: pool.currentWeek, streak: 0 })
            .where(eq(entriesTable.id, entry.id));

          eliminatedThisWeek.push(entry.userId);
          playersEliminated++;

          logger.info(
            {
              poolId: pool.id,
              userId: entry.userId,
              week: pool.currentWeek,
              teamId: pick?.teamId,
              doubleElim: pool.doubleElimination,
              hadStrike: entry.strikeCount > 0,
            },
            "MLB: player eliminated",
          );
        }
      }
    }

    // Revival rule: if ALL survivors were eliminated this week, revive them all
    if (eliminatedThisWeek.length > 0) {
      const [{ remaining }] = await db
        .select({ remaining: count() })
        .from(entriesTable)
        .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

      if (Number(remaining) === 0) {
        await db.update(entriesTable)
          .set({ status: "alive", eliminatedWeek: null, streak: 0, strikeCount: 0 })
          .where(and(
            eq(entriesTable.poolId, pool.id),
            inArray(entriesTable.userId, eliminatedThisWeek),
          ));

        playersRevived += eliminatedThisWeek.length;
        playersEliminated -= eliminatedThisWeek.length;

        logger.info(
          { poolId: pool.id, week: pool.currentWeek, revived: eliminatedThisWeek.length },
          "MLB: revival rule triggered — all survivors eliminated, everyone revived",
        );
      }
    }

    // Record week results
    const losingTeamIds = [
      ...new Set(
        weekPicks
          .filter(p => !teamsWithWin.has(p.teamId))
          .map(p => p.teamId)
      ),
    ];

    await db.insert(weekResultsTable).values({
      poolId: pool.id,
      week: pool.currentWeek,
      losingTeamIds,
      processedBy: null,
    });

    // Advance or close depending on isRecurring
    if (pool.isRecurring) {
      await db.update(poolsTable)
        .set({ currentWeek: pool.currentWeek + 1 })
        .where(eq(poolsTable.id, pool.id));

      weeksProcessed++;
      logger.info(
        { poolId: pool.id, week: pool.currentWeek, playersEliminated, playersRevived },
        "MLB: weekly results processed, advancing to next week",
      );
    } else {
      await db.update(poolsTable)
        .set({ isActive: false, endedAt: new Date() })
        .where(eq(poolsTable.id, pool.id));

      weeksProcessed++;
      logger.info(
        { poolId: pool.id, week: pool.currentWeek, playersEliminated, playersRevived },
        "MLB: weekly results processed, pool closed (isRecurring=false)",
      );
    }
  }

  return { weeksProcessed, playersEliminated, playersRevived };
}

// ---------------------------------------------------------------------------
// MLB daily pick processing (one run per pool per day when all games final)
// ---------------------------------------------------------------------------

export async function processMlbDailyResults(): Promise<{
  daysProcessed: number;
  picksGraded: number;
  playersEliminated: number;
  playersRevived: number;
}> {
  let daysProcessed = 0;
  let picksGraded = 0;
  let playersEliminated = 0;
  let playersRevived = 0;

  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  // Check yesterday first so a missed day is caught up before processing today.
  // Mirrors the pattern used by processPickEmResults.
  const datesToCheck = [
    { dateEt: formatDateEtDash(yesterday), dateEspn: formatDateEt(yesterday) },
    { dateEt: getTodayEtDate(),             dateEspn: formatDateEt(now) },
  ];

  const dailyPools = await db.select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "mlb"),
      eq(poolsTable.isActive, true),
      eq(poolsTable.pickFrequency, "daily"),
      ne(poolsTable.poolType, "pickem"),
    ));

  for (const pool of dailyPools) {
    for (const { dateEt, dateEspn } of datesToCheck) {
      // Skip if this day is already processed (week_results row exists for the current slot)
      const [existing] = await db.select({ id: weekResultsTable.id })
        .from(weekResultsTable)
        .where(and(eq(weekResultsTable.poolId, pool.id), eq(weekResultsTable.week, pool.currentWeek)))
        .limit(1);
      if (existing) continue;

      // Fetch games for this specific date
      const games = await fetchGamesForDate("mlb", dateEspn);
      if (games.length === 0) continue;

      // Build completed game lookup by teamId
      const completedByTeam = new Map<string, EspnGame>();
      for (const g of games) {
        if (g.isCompleted && g.homeScore != null && g.awayScore != null) {
          completedByTeam.set(g.homeTeam.id, g);
          completedByTeam.set(g.awayTeam.id, g);
        }
      }

      // Get pending picks for this date — must match pool.currentWeek so a
      // previously-closed day (week already advanced) is never re-processed.
      const pendingPicks = await db.select({
        id: picksTable.id,
        userId: picksTable.userId,
        teamId: picksTable.teamId,
        teamName: picksTable.teamName,
      }).from(picksTable)
        .where(and(
          eq(picksTable.poolId, pool.id),
          eq(picksTable.week, pool.currentWeek),
          eq(picksTable.pickDate, dateEt),
          eq(picksTable.result, "pending"),
        ));

      // Get alive entries for streak tracking
      const aliveEntries = await db.select({
        id: entriesTable.id,
        userId: entriesTable.userId,
        streak: entriesTable.streak,
      }).from(entriesTable)
        .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));
      const entryByUserId = new Map(aliveEntries.map(e => [e.userId, e]));

      // Grade each pending pick whose game is complete
      for (const pick of pendingPicks) {
        const game = completedByTeam.get(pick.teamId);
        if (!game || game.homeScore == null || game.awayScore == null) continue;
        if (game.homeScore === game.awayScore) continue; // tie — skip

        const isHome = game.homeTeam.id === pick.teamId;
        const myScore = isHome ? game.homeScore : game.awayScore;
        const oppScore = isHome ? game.awayScore : game.homeScore;
        const result: "win" | "loss" = myScore > oppScore ? "win" : "loss";

        await db.update(picksTable).set({ result }).where(eq(picksTable.id, pick.id));
        picksGraded++;

        if (result === "loss") {
          const updated = await db.update(entriesTable)
            .set({ status: "eliminated", eliminatedWeek: pool.currentWeek, streak: 0 })
            .where(and(
              eq(entriesTable.poolId, pool.id),
              eq(entriesTable.userId, pick.userId),
              eq(entriesTable.status, "alive"),
            ))
            .returning({ id: entriesTable.id });
          if (updated.length > 0) playersEliminated++;
          logger.info({ poolId: pool.id, userId: pick.userId, day: pool.currentWeek, teamId: pick.teamId }, "MLB Daily: player eliminated");
        } else {
          const entry = entryByUserId.get(pick.userId);
          if (entry) {
            await db.update(entriesTable)
              .set({ streak: entry.streak + 1 })
              .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, pick.userId)));
          }
          logger.info({ poolId: pool.id, userId: pick.userId, day: pool.currentWeek, teamId: pick.teamId }, "MLB Daily: player survived");
        }
      }

      // Only close the day when ALL games for this date are final and no picks remain pending
      const allGamesFinal = games.every(g => g.isCompleted);
      if (!allGamesFinal) continue;

      const [stillPending] = await db.select({ id: picksTable.id })
        .from(picksTable)
        .where(and(
          eq(picksTable.poolId, pool.id),
          eq(picksTable.week, pool.currentWeek),
          eq(picksTable.pickDate, dateEt),
          eq(picksTable.result, "pending"),
        ))
        .limit(1);
      if (stillPending) continue;

      // Guard: don't close a date where this pool had zero picks for the current
      // week slot — the pool may not have been active on that date (e.g. yesterday
      // check on a brand-new pool), or the day has already been advanced.
      const [{ totalForDate }] = await db.select({ totalForDate: count() })
        .from(picksTable)
        .where(and(
          eq(picksTable.poolId, pool.id),
          eq(picksTable.week, pool.currentWeek),
          eq(picksTable.pickDate, dateEt),
        ));
      if (Number(totalForDate) === 0) continue;

      // Revival rule: if ALL survivors were eliminated today, revive them all
      const eliminatedToday = await db.select({ userId: entriesTable.userId })
        .from(entriesTable)
        .where(and(
          eq(entriesTable.poolId, pool.id),
          eq(entriesTable.status, "eliminated"),
          eq(entriesTable.eliminatedWeek, pool.currentWeek),
        ));

      if (eliminatedToday.length > 0) {
        const [{ remaining }] = await db.select({ remaining: count() })
          .from(entriesTable)
          .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.status, "alive")));

        if (Number(remaining) === 0) {
          await db.update(entriesTable)
            .set({ status: "alive", eliminatedWeek: null, streak: 0 })
            .where(and(
              eq(entriesTable.poolId, pool.id),
              inArray(entriesTable.userId, eliminatedToday.map(e => e.userId)),
            ));
          playersRevived += eliminatedToday.length;
          playersEliminated -= eliminatedToday.length;
          logger.info(
            { poolId: pool.id, day: pool.currentWeek, revived: eliminatedToday.length },
            "MLB Daily: revival rule triggered — all survivors eliminated, everyone revived",
          );
        }
      }

      // Record day results
      const datePicksAll = await db.select({ teamId: picksTable.teamId, result: picksTable.result })
        .from(picksTable)
        .where(and(eq(picksTable.poolId, pool.id), eq(picksTable.pickDate, dateEt)));

      const losingTeamIds = [
        ...new Set(datePicksAll.filter(p => p.result === "loss").map(p => p.teamId)),
      ];

      await db.insert(weekResultsTable).values({
        poolId: pool.id,
        week: pool.currentWeek,
        losingTeamIds,
        processedBy: null,
      });

      if (pool.isRecurring) {
        await db.update(poolsTable)
          .set({ currentWeek: pool.currentWeek + 1 })
          .where(eq(poolsTable.id, pool.id));
        logger.info({ poolId: pool.id, day: pool.currentWeek, date: dateEt }, "MLB Daily: day closed, advancing day counter");
      } else {
        await db.update(poolsTable)
          .set({ isActive: false, endedAt: new Date() })
          .where(eq(poolsTable.id, pool.id));
        logger.info({ poolId: pool.id, day: pool.currentWeek, date: dateEt }, "MLB Daily: non-recurring pool closed after single day");
      }

      daysProcessed++;
      // Day closed — stop iterating dates for this pool. Either currentWeek advanced
      // (recurring) or the pool is now inactive (non-recurring). Either way, processing
      // the next date with the stale in-memory pool state would be incorrect.
      break;
    }
  }

  return { daysProcessed, picksGraded, playersEliminated, playersRevived };
}

// ---------------------------------------------------------------------------
// Shared settlement helper for NFL Confidence Weekly pools
// Called by both the simulate-grading route (sandbox) and the live auto-grader.
// ---------------------------------------------------------------------------

export async function settleNflConfidenceWeeklyPool(
  pool: {
    id: number;
    prizeStructure: unknown;
    prizeMode: string | null;
    entryFee: number | null;
    prizePot: number | null;
    maxEntries: number | null;
  },
  week: number,
): Promise<{ winnerUsername: string | null }> {
  // Tiebreaker actuals — may not exist for live pools (simulate-grading inserts
  // them before calling this; live auto-grader falls back to 0).
  const [resultsRow] = await db
    .select({
      actualPassingYards: nflConfidenceResultsTable.actualPassingYards,
      actualRushingYards: nflConfidenceResultsTable.actualRushingYards,
    })
    .from(nflConfidenceResultsTable)
    .where(and(eq(nflConfidenceResultsTable.poolId, pool.id), eq(nflConfidenceResultsTable.week, week)))
    .limit(1);

  const actualPassingYards = resultsRow?.actualPassingYards ?? null;
  const actualRushingYards = resultsRow?.actualRushingYards ?? null;

  const scoreRows = await db
    .select({
      userId: pickemPicksTable.userId,
      points: sql<number>`COALESCE(SUM(CASE WHEN ${pickemPicksTable.result} = 'correct' THEN COALESCE(${pickemPicksTable.confidencePoints}::integer, 0) ELSE 0 END), 0)`,
    })
    .from(pickemPicksTable)
    .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, week)))
    .groupBy(pickemPicksTable.userId);

  const entryRows = await db
    .select({
      id: entriesTable.id,
      userId: entriesTable.userId,
      tiebreakerPassingYards: entriesTable.tiebreakerPassingYards,
      tiebreakerRushingYards: entriesTable.tiebreakerRushingYards,
    })
    .from(entriesTable)
    .where(eq(entriesTable.poolId, pool.id));

  const allUserIds = entryRows.map((e) => e.userId);
  const userRows =
    allUserIds.length > 0
      ? await db
          .select({ id: usersTable.id, username: usersTable.username, displayName: usersTable.displayName })
          .from(usersTable)
          .where(inArray(usersTable.id, allUserIds))
      : [];
  const usernameMap = new Map(userRows.map((u) => [u.id, u.displayName ?? u.username]));

  const scoreMap = new Map(scoreRows.map((r) => [r.userId, Number(r.points)]));
  // Sort by confidence points only — tiebreaker resolves ties within each group.
  const players = entryRows.map((e) => ({
    userId: e.userId,
    entryId: e.id,
    points: scoreMap.get(e.userId) ?? 0,
    passingGuess: e.tiebreakerPassingYards ?? null,
    rushingGuess: e.tiebreakerRushingYards ?? null,
  }));
  players.sort((a, b) => b.points - a.points);

  const totalEntries = players.length;
  const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
  let positionOffset = 0;
  let i = 0;

  while (i < players.length) {
    // Find end of this points-tied group.
    let j = i + 1;
    while (j < players.length && players[j].points === players[i].points) j++;
    const group = players.slice(i, j);

    if (group.length === 1) {
      // No tie — assign directly.
      const finishPosition = positionOffset + 1;
      const prize = calcPrize({
        prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
        prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
        placeIndex: positionOffset, coWinners: 1,
      });
      await db.update(entriesTable)
        .set({ finishPosition, prizeAmount: prize, finalWinner: finishPosition === 1 })
        .where(inArray(entriesTable.id, group.map((p) => p.entryId)));
      positionOffset += 1;
    } else {
      // Tied on points — apply sequential tiebreaker (passing primary, rushing secondary).
      const primaryGuesses = new Map(group.map((p) => [p.userId, p.passingGuess]));
      const secondaryGuesses = new Map(group.map((p) => [p.userId, p.rushingGuess]));
      const winnerIds = resolveSequentialTiebreaker(
        group.map((p) => p.userId),
        primaryGuesses,
        secondaryGuesses,
        actualPassingYards,
        actualRushingYards,
      );

      if (winnerIds !== null) {
        // Tiebreaker resolved: write winners, then the rest at the next rank.
        const winners = group.filter((p) => winnerIds.has(p.userId));
        const losers  = group.filter((p) => !winnerIds.has(p.userId));

        const winnerPos = positionOffset + 1;
        const winnerPrize = calcPrize({
          prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
          prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
          placeIndex: positionOffset, coWinners: winners.length,
        });
        await db.update(entriesTable)
          .set({ finishPosition: winnerPos, prizeAmount: winnerPrize, finalWinner: winnerPos === 1 })
          .where(inArray(entriesTable.id, winners.map((p) => p.entryId)));
        positionOffset += winners.length;

        if (losers.length > 0) {
          const loserPos = positionOffset + 1;
          const loserPrize = calcPrize({
            prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
            prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
            placeIndex: positionOffset, coWinners: losers.length,
          });
          await db.update(entriesTable)
            .set({ finishPosition: loserPos, prizeAmount: loserPrize, finalWinner: false })
            .where(inArray(entriesTable.id, losers.map((p) => p.entryId)));
          positionOffset += losers.length;
        }
      } else {
        // No resolution — even prize split, all share the same rank.
        const finishPosition = positionOffset + 1;
        const prize = calcPrize({
          prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee,
          prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries,
          placeIndex: positionOffset, coWinners: group.length,
        });
        await db.update(entriesTable)
          .set({ finishPosition, prizeAmount: prize, finalWinner: finishPosition === 1 })
          .where(inArray(entriesTable.id, group.map((p) => p.entryId)));
        positionOffset += group.length;
      }
    }

    i = j;
  }

  const winnerUsername = players[0] ? (usernameMap.get(players[0].userId) ?? null) : null;
  await db
    .update(poolsTable)
    .set({ isActive: false, endedAt: new Date(), closureReason: winnerUsername })
    .where(eq(poolsTable.id, pool.id));

  logger.info(
    { poolId: pool.id, week, totalEntries, winnerUsername },
    "NFL Confidence Weekly: pool settled and closed",
  );

  return { winnerUsername };
}

// ---------------------------------------------------------------------------
// Pick-Em auto-grading (all active pickem pools, runs every poll cycle)
// ---------------------------------------------------------------------------


export async function processPickEmResults(): Promise<{
  picksGraded: number;
}> {
  let picksGraded = 0;

  // Find all active pick-em pools — sandbox pools are excluded here because their picks
  // are stored against historical anchor dates (e.g. Oct 2025) that are permanently
  // older than yesterdayEt, which would cause the catch-up pass to fire on them every
  // poll cycle and grade against real ESPN historical scores instead of the
  // commissioner-controlled sandbox_game_scores. Sandbox pools must only be graded via
  // POST /simulate-grading, never by this auto-grader.
  const pickemPools = await db
    .select()
    .from(poolsTable)
    .where(and(eq(poolsTable.poolType, "pickem"), eq(poolsTable.isActive, true), eq(poolsTable.sandboxMode, false)));

  const nflReplayPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      inArray(poolsTable.poolType, ["nfl_confidence", "nfl_confidence_weekly", "pickem_season"]),
      eq(poolsTable.isActive, true),
      eq(poolsTable.sandboxMode, true),
    ));

  const nflConfidenceLivePools = await db
    .select()
    .from(poolsTable)
    .where(and(
      inArray(poolsTable.poolType, ["nfl_confidence", "nfl_confidence_weekly"]),
      eq(poolsTable.isActive, true),
      eq(poolsTable.sandboxMode, false),
    ));

  const nbaAtsLivePools = await db
    .select({ id: poolsTable.id })
    .from(poolsTable)
    .where(and(
      eq(poolsTable.poolType, "nba_ats"),
      eq(poolsTable.isActive, true),
      eq(poolsTable.sandboxMode, false),
    ));

  if (
    pickemPools.length === 0
    && nflReplayPools.length === 0
    && nflConfidenceLivePools.length === 0
    && nbaAtsLivePools.length === 0
  ) {
    return { picksGraded };
  }

  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const todayEspn = formatDateEt(now);
  const todayEt = getTodayEtDate();
  const yesterdayEspn = formatDateEt(yesterday);
  const yesterdayEt = formatDateEtDash(yesterday);

  // Both dates checked so West Coast games finishing after midnight ET are graded
  const datesToCheck = [todayEt, yesterdayEt];
  const championsLeagueClosureGames: EspnGame[] = [];

  // ── Catch-up grading pass ─────────────────────────────────────────────────
  // Grade any pending picks whose gameDate is older than yesterday (i.e., outside
  // the normal 48-hour rolling window). These are picks that fell through the
  // grading sweep — e.g. the server restarted after games finished, or an
  // exception in an earlier block aborted the run on the day the game completed.
  // We query for all distinct (sport, gameDate) pairs that still have pending
  // picks, fetch ESPN results for those dates, and grade them before the
  // per-sport closure checks run so pendingCount can reach 0.
  // This is a no-op on every normal run (no picks older than yesterday exist).
  if (pickemPools.length > 0) {
    const stuckRows = await db
      .selectDistinct({ sport: poolsTable.sport, gameDate: pickemPicksTable.gameDate })
      .from(pickemPicksTable)
      .innerJoin(poolsTable, eq(pickemPicksTable.poolId, poolsTable.id))
      .where(
        and(
          eq(pickemPicksTable.result, "pending"),
          eq(poolsTable.isActive, true),
          eq(poolsTable.poolType, "pickem"),
          eq(poolsTable.sandboxMode, false), // sandbox pools are graded only via simulate-grading
          lt(pickemPicksTable.gameDate, yesterdayEt),
        ),
      );

    for (const { sport, gameDate } of stuckRows) {
      try {
        const espnDate = gameDate.replace(/-/g, ""); // YYYYMMDD for most ESPN calls
        // WC uses a separate WcGame type and has its own dedicated grading block
        // with datesToCheck — skip it here to avoid type complexity.
        if (sport === "worldcup") continue;

        let games: EspnGame[];
        if (sport === "intl") {
          games = await fetchIntlGamesForDate(espnDate);
        } else if (sport === "superleague") {
          games = await fetchSuperLeagueGamesForDate(espnDate);
        } else {
          // mlb, mls, nhl, nba — all routed through fetchGamesForDate
          games = await fetchGamesForDate(sport, espnDate);
        }
        if (sport === "championsleague") {
          championsLeagueClosureGames.push(...games);
        }

        // worldcup is skipped above, so only the remaining 3-way sports need this check
        const is3way = isThreeWayPickEmSport(sport);

        const completedGames = games.filter(
          (g) => g.isCompleted && g.homeScore != null && g.awayScore != null,
        );
        if (completedGames.length === 0) continue;

        // Find every active pickem pool for this sport that has stuck pending picks.
        const affectedPools = await db
          .selectDistinct({ poolId: pickemPicksTable.poolId })
          .from(pickemPicksTable)
          .innerJoin(poolsTable, eq(pickemPicksTable.poolId, poolsTable.id))
          .where(
            and(
              eq(pickemPicksTable.result, "pending"),
              eq(pickemPicksTable.gameDate, gameDate),
              eq(poolsTable.isActive, true),
              eq(poolsTable.poolType, "pickem"),
              eq(poolsTable.sandboxMode, false), // sandbox pools are graded only via simulate-grading
              eq(poolsTable.sport, sport as "nfl"), // cast to satisfy enum type; runtime value is correct
            ),
          );

        if (is3way) {
          type Outcome3 = "home_win" | "draw" | "away_win";
          const outcomeMap = new Map<string, Outcome3>();
          for (const g of completedGames) {
            const outcome = threeWayPickEmOutcome(sport, g);
            if (outcome) outcomeMap.set(g.id, outcome);
          }
          for (const { poolId } of affectedPools) {
            for (const [gameId, outcome] of outcomeMap) {
              const picks = await db
                .select()
                .from(pickemPicksTable)
                .where(
                  and(
                    eq(pickemPicksTable.poolId, poolId),
                    eq(pickemPicksTable.gameId, gameId),
                    eq(pickemPicksTable.gameDate, gameDate),
                    eq(pickemPicksTable.result, "pending"),
                  ),
                );
              for (const pick of picks) {
                const result: "correct" | "incorrect" =
                  pick.pickedTeamId === outcome ? "correct" : "incorrect";
                await db
                  .update(pickemPicksTable)
                  .set({ result, updatedAt: new Date() })
                  .where(eq(pickemPicksTable.id, pick.id));
                picksGraded++;
                logger.info(
                  { poolId, gameId, gameDate, sport, result },
                  "Pick-Em catch-up: graded stuck pending pick",
                );
              }
            }
          }
        } else {
          // 2-way: mlb, nhl, nba
          const winnerMap = new Map<string, string>();
          for (const g of completedGames) {
            // Ties in NHL (shouldn't happen after OT) and NBA are skipped —
            // they're handled by the sport's own grading logic or postponed.
            if (g.homeScore === g.awayScore) continue;
            winnerMap.set(
              g.id,
              g.homeScore! > g.awayScore! ? g.homeTeam.id : g.awayTeam.id,
            );
          }
          if (winnerMap.size === 0) continue;
          for (const { poolId } of affectedPools) {
            for (const [gameId, winnerTeamId] of winnerMap) {
              const picks = await db
                .select()
                .from(pickemPicksTable)
                .where(
                  and(
                    eq(pickemPicksTable.poolId, poolId),
                    eq(pickemPicksTable.gameId, gameId),
                    eq(pickemPicksTable.gameDate, gameDate),
                    eq(pickemPicksTable.result, "pending"),
                  ),
                );
              for (const pick of picks) {
                const result: "correct" | "incorrect" =
                  pick.pickedTeamId === winnerTeamId ? "correct" : "incorrect";
                await db
                  .update(pickemPicksTable)
                  .set({ result, updatedAt: new Date() })
                  .where(eq(pickemPicksTable.id, pick.id));
                picksGraded++;
                logger.info(
                  { poolId, gameId, gameDate, sport, result },
                  "Pick-Em catch-up: graded stuck pending pick",
                );
              }
            }
          }
        }
      } catch (err) {
        logger.error({ sport, gameDate, err }, "Pick-Em catch-up grading error");
      }
    }
  }

  // Separate pools by sport
  const mlbPools = pickemPools.filter((p) => p.sport === "mlb");
  const wcPools = pickemPools.filter((p) => p.sport === "worldcup");
  const intlPools = pickemPools.filter((p) => p.sport === "intl");
  const mlsPools = pickemPools.filter((p) => p.sport === "mls");
  const nhlPools = pickemPools.filter((p) => p.sport === "nhl" && p.pickFrequency === "weekly");
  const superleaguePools = pickemPools.filter((p) => p.sport === "superleague");
  const championsLeaguePools = pickemPools.filter((p) => p.sport === "championsleague");

  // ── MLB grading ───────────────────────────────────────────────────────────

  if (mlbPools.length > 0) {
    const [todayGames, yesterdayGames] = await Promise.all([
      fetchGamesForDate("mlb", todayEspn),
      fetchGamesForDate("mlb", yesterdayEspn),
    ]);
    const allGames = [...todayGames, ...yesterdayGames];

    const finalGames = allGames.filter(
      (g) =>
        g.isCompleted &&
        g.homeScore != null &&
        g.awayScore != null &&
        g.homeScore !== g.awayScore,
    );

    // Build gameId → winning teamId map
    const winnerByGameId = new Map<string, string>();
    for (const game of finalGames) {
      const winningTeamId =
        game.homeScore! > game.awayScore! ? game.homeTeam.id : game.awayTeam.id;
      winnerByGameId.set(game.id, winningTeamId);
      logger.info(
        {
          gameId: game.id,
          winner: winningTeamId,
          score: `${game.awayTeam.abbreviation} ${game.awayScore} @ ${game.homeTeam.abbreviation} ${game.homeScore}`,
        },
        "Pick-Em: completed game found",
      );
    }

    const mlbPostponedIds = allGames.filter((g) => g.isPostponed).map((g) => g.id);

    for (const pool of mlbPools) {
      for (const [gameId, winningTeamId] of winnerByGameId) {
        const gamePicks = await db
          .select()
          .from(pickemPicksTable)
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              inArray(pickemPicksTable.gameDate, datesToCheck),
              eq(pickemPicksTable.result, "pending"),
            ),
          );

        for (const pick of gamePicks) {
          const result: "correct" | "incorrect" =
            pick.pickedTeamId === winningTeamId ? "correct" : "incorrect";

          await db
            .update(pickemPicksTable)
            .set({ result, updatedAt: new Date() })
            .where(eq(pickemPicksTable.id, pick.id));

          picksGraded++;
          logger.info(
            { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, winningTeamId, result },
            "Auto-graded pickem pick",
          );
        }
      }

      for (const gameId of mlbPostponedIds) {
        const updated = await db
          .update(pickemPicksTable)
          .set({ result: "postponed", updatedAt: new Date() })
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              eq(pickemPicksTable.result, "pending"),
            ),
          )
          .returning({ id: pickemPicksTable.id });
        if (updated.length > 0) {
          logger.info({ poolId: pool.id, gameId, count: updated.length }, "Pick-Em: marked picks as postponed");
        }
      }
    }

    // ── MLB Daily pickem: advance day counter / close non-recurring pools ────
    // processMlbDailyResults only handles survivor-style pools (picks table).
    // Daily pickem pools write to pickem_picks, so their lifecycle is managed here.
    const mlbDailyPools = mlbPools.filter((p) => p.pickFrequency === "daily");
    if (mlbDailyPools.length > 0) {
      // Map ET date strings to the game arrays already fetched above.
      const gamesByDate = new Map<string, EspnGame[]>([
        [todayEt, todayGames],
        [yesterdayEt, yesterdayGames],
      ]);

      for (const pool of mlbDailyPools) {
        // Check yesterday first so a missed day is caught up before today.
        for (const dateEt of [yesterdayEt, todayEt]) {
          const gamesForDate = gamesByDate.get(dateEt) ?? [];
          if (gamesForDate.length === 0) continue;

          // All games must be final before closing the day.
          const allGamesFinal = gamesForDate.every((g) => g.isCompleted);
          if (!allGamesFinal) continue;

          // Guard: don't close a date with zero picks — pool may not have been
          // active on that date (e.g. yesterday check on a brand-new pool).
          const [{ totalForDate }] = await db
            .select({ totalForDate: count() })
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameDate, dateEt),
              ),
            );
          if (Number(totalForDate) === 0) continue;

          // Idempotency guard: picks are stored with week = pool.currentWeek at
          // submission time. After a day closes and currentWeek advances, no picks
          // for that dateEt will match pool.currentWeek — skip to avoid double-advancing.
          const [currentDayPick] = await db
            .select({ id: pickemPicksTable.id })
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameDate, dateEt),
                eq(pickemPicksTable.week, pool.currentWeek),
              ),
            )
            .limit(1);
          if (!currentDayPick) continue;

          // No pending picks may remain before closing.
          const [stillPending] = await db
            .select({ id: pickemPicksTable.id })
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameDate, dateEt),
                eq(pickemPicksTable.result, "pending"),
              ),
            )
            .limit(1);
          if (stillPending) continue;

          if (pool.isRecurring) {
            await db
              .update(poolsTable)
              .set({ currentWeek: pool.currentWeek + 1 })
              .where(eq(poolsTable.id, pool.id));
            logger.info(
              { poolId: pool.id, day: pool.currentWeek, date: dateEt },
              "Pick-Em MLB Daily: day closed, advancing day counter",
            );
          } else {
            await db
              .update(poolsTable)
              .set({ isActive: false, endedAt: new Date() })
              .where(eq(poolsTable.id, pool.id));
            logger.info(
              { poolId: pool.id, day: pool.currentWeek, date: dateEt },
              "Pick-Em MLB Daily: non-recurring pool closed after single day",
            );
          }

          // Day closed — stop iterating dates for this pool.
          break;
        }
      }
    }
  }

  // ── International Soccer grading (3-way: home_win / draw / away_win) ────────

  if (intlPools.length > 0) {
    const [todayIntlGames, yesterdayIntlGames] = await Promise.all([
      fetchIntlGamesForDate(todayEspn),
      fetchIntlGamesForDate(yesterdayEspn),
    ]);
    const allIntlGames = [...todayIntlGames, ...yesterdayIntlGames];
    const completedIntlGames = allIntlGames.filter((g) => g.isCompleted && g.homeScore != null && g.awayScore != null);

    const outcomeByIntlGameId = new Map<string, "home_win" | "draw" | "away_win">();
    for (const game of completedIntlGames) {
      const h = game.homeScore!, a = game.awayScore!;
      const outcome: "home_win" | "draw" | "away_win" = h > a ? "home_win" : a > h ? "away_win" : "draw";
      outcomeByIntlGameId.set(game.id, outcome);
      logger.info(
        {
          gameId: game.id,
          outcome,
          score: `${game.awayTeam.abbreviation} ${game.awayScore} - ${game.homeScore} ${game.homeTeam.abbreviation}`,
        },
        "Pick-Em intl: completed game found",
      );
    }

    const intlPostponedIds = allIntlGames.filter((g) => g.isPostponed).map((g) => g.id);

    for (const pool of intlPools) {
      for (const [gameId, outcome] of outcomeByIntlGameId) {
        const gamePicks = await db
          .select()
          .from(pickemPicksTable)
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              inArray(pickemPicksTable.gameDate, datesToCheck),
              eq(pickemPicksTable.result, "pending"),
            ),
          );

        for (const pick of gamePicks) {
          const result: "correct" | "incorrect" =
            pick.pickedTeamId === outcome ? "correct" : "incorrect";

          await db
            .update(pickemPicksTable)
            .set({ result, updatedAt: new Date() })
            .where(eq(pickemPicksTable.id, pick.id));

          picksGraded++;
          logger.info(
            { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, outcome, result },
            "Auto-graded intl pickem pick",
          );
        }
      }

      for (const gameId of intlPostponedIds) {
        const updated = await db
          .update(pickemPicksTable)
          .set({ result: "postponed", updatedAt: new Date() })
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              eq(pickemPicksTable.result, "pending"),
            ),
          )
          .returning({ id: pickemPicksTable.id });
        if (updated.length > 0) {
          logger.info({ poolId: pool.id, gameId, count: updated.length }, "Pick-Em intl: marked picks as postponed");
        }
      }
    }
  }

  // ── MLS grading (3-way: home_win / draw / away_win) ──────────────────────

  if (mlsPools.length > 0) {
    const [todayMlsGames, yesterdayMlsGames] = await Promise.all([
      fetchGamesForDate("mls", todayEspn),
      fetchGamesForDate("mls", yesterdayEspn),
    ]);
    const allMlsGames = [...todayMlsGames, ...yesterdayMlsGames];
    const completedMlsGames = allMlsGames.filter((g) => g.isCompleted && g.homeScore != null && g.awayScore != null);

    const outcomeByMlsGameId = new Map<string, "home_win" | "draw" | "away_win">();
    for (const game of completedMlsGames) {
      const h = game.homeScore!, a = game.awayScore!;
      const outcome: "home_win" | "draw" | "away_win" = h > a ? "home_win" : a > h ? "away_win" : "draw";
      outcomeByMlsGameId.set(game.id, outcome);
      logger.info(
        {
          gameId: game.id,
          outcome,
          score: `${game.awayTeam.abbreviation} ${game.awayScore} - ${game.homeScore} ${game.homeTeam.abbreviation}`,
        },
        "Pick-Em mls: completed game found",
      );
    }

    const mlsPostponedIds = allMlsGames.filter((g) => g.isPostponed).map((g) => g.id);

    for (const pool of mlsPools) {
      if (isMlsWeeklyPreStart(pool)) continue;
      for (const [gameId, outcome] of outcomeByMlsGameId) {
        const gamePicks = await db
          .select()
          .from(pickemPicksTable)
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              inArray(pickemPicksTable.gameDate, datesToCheck),
              eq(pickemPicksTable.result, "pending"),
            ),
          );

        for (const pick of gamePicks) {
          const result: "correct" | "incorrect" =
            pick.pickedTeamId === outcome ? "correct" : "incorrect";

          await db
            .update(pickemPicksTable)
            .set({ result, updatedAt: new Date() })
            .where(eq(pickemPicksTable.id, pick.id));

          picksGraded++;
          logger.info(
            { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, outcome, result },
            "Auto-graded mls pickem pick",
          );
        }
      }

      for (const gameId of mlsPostponedIds) {
        const updated = await db
          .update(pickemPicksTable)
          .set({ result: "postponed", updatedAt: new Date() })
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              eq(pickemPicksTable.result, "pending"),
            ),
          )
          .returning({ id: pickemPicksTable.id });
        if (updated.length > 0) {
          logger.info({ poolId: pool.id, gameId, count: updated.length }, "Pick-Em mls: marked picks as postponed");
        }
      }
    }
  }

  // ── NHL grading (2-way: higher final score wins) ──────────────────────────

  if (nhlPools.length > 0) {
    for (const pool of nhlPools) {
      try {
        const seasonType = pool.isPreseason ? 1 : 2;
        const nhlWeekGames = await fetchNhlGamesByWeek(
          pool.createdAt,
          pool.currentWeek,
          seasonType,
          pool.initialPeriodStart,
        );
        const completedNhlGames = nhlWeekGames.filter(
          (g) => g.isCompleted && g.homeScore != null && g.awayScore != null && g.homeScore !== g.awayScore,
        );

        const winnerByNhlGameId = new Map<string, string>();
        for (const game of completedNhlGames) {
          const winningTeamId =
            game.homeScore! > game.awayScore! ? game.homeTeam.id : game.awayTeam.id;
          winnerByNhlGameId.set(game.id, winningTeamId);
        }

        const nhlPostponedIds = nhlWeekGames.filter((g) => g.isPostponed).map((g) => g.id);

        for (const [gameId, winningTeamId] of winnerByNhlGameId) {
          const gamePicks = await db
            .select()
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, gameId),
                eq(pickemPicksTable.week, pool.currentWeek),
                eq(pickemPicksTable.result, "pending"),
              ),
            );

          for (const pick of gamePicks) {
            const result: "correct" | "incorrect" =
              pick.pickedTeamId === winningTeamId ? "correct" : "incorrect";

            await db
              .update(pickemPicksTable)
              .set({ result, updatedAt: new Date() })
              .where(eq(pickemPicksTable.id, pick.id));

            picksGraded++;
            logger.info(
              { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, winningTeamId, result },
              "Auto-graded nhl pickem pick",
            );
          }
        }

        for (const gameId of nhlPostponedIds) {
          const updated = await db
            .update(pickemPicksTable)
            .set({ result: "postponed", updatedAt: new Date() })
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, gameId),
                eq(pickemPicksTable.week, pool.currentWeek),
                eq(pickemPicksTable.result, "pending"),
              ),
            )
            .returning({ id: pickemPicksTable.id });

          if (updated.length > 0) {
            logger.info({ poolId: pool.id, gameId, count: updated.length }, "Pick-Em NHL: marked picks as postponed");
          }
        }
      } catch (err) {
        logger.error({ poolId: pool.id, week: pool.currentWeek, err }, "Pick-Em NHL grading error");
      }
    }
  }

  // ── Super League grading (3-way: home_win / draw / away_win) ────────────────

  if (superleaguePools.length > 0) {
    const [todaySlGames, yesterdaySlGames] = await Promise.all([
      fetchSuperLeagueGamesForDate(todayEspn),
      fetchSuperLeagueGamesForDate(yesterdayEspn),
    ]);
    const allSlGames = [...todaySlGames, ...yesterdaySlGames];
    const completedSlGames = allSlGames.filter((g) => g.isCompleted && g.homeScore != null && g.awayScore != null);

    const outcomeBySlGameId = new Map<string, "home_win" | "draw" | "away_win">();
    for (const game of completedSlGames) {
      const h = game.homeScore!, a = game.awayScore!;
      const outcome: "home_win" | "draw" | "away_win" = h > a ? "home_win" : a > h ? "away_win" : "draw";
      outcomeBySlGameId.set(game.id, outcome);
      logger.info(
        {
          gameId: game.id,
          outcome,
          score: `${game.awayTeam.abbreviation} ${game.awayScore} - ${game.homeScore} ${game.homeTeam.abbreviation}`,
        },
        "Pick-Em superleague: completed game found",
      );
    }

    const slPostponedIds = allSlGames.filter((g) => g.isPostponed).map((g) => g.id);

    for (const pool of superleaguePools) {
      if (isSuperLeaguePreStart(pool)) continue;
      for (const [gameId, outcome] of outcomeBySlGameId) {
        const gamePicks = await db
          .select()
          .from(pickemPicksTable)
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              inArray(pickemPicksTable.gameDate, datesToCheck),
              eq(pickemPicksTable.result, "pending"),
            ),
          );

        for (const pick of gamePicks) {
          const result: "correct" | "incorrect" =
            pick.pickedTeamId === outcome ? "correct" : "incorrect";

          await db
            .update(pickemPicksTable)
            .set({ result, updatedAt: new Date() })
            .where(eq(pickemPicksTable.id, pick.id));

          picksGraded++;
          logger.info(
            { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, outcome, result },
            "Auto-graded superleague pickem pick",
          );
        }
      }

      for (const gameId of slPostponedIds) {
        const updated = await db
          .update(pickemPicksTable)
          .set({ result: "postponed", updatedAt: new Date() })
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              eq(pickemPicksTable.result, "pending"),
            ),
          )
          .returning({ id: pickemPicksTable.id });
        if (updated.length > 0) {
          logger.info({ poolId: pool.id, gameId, count: updated.length }, "Pick-Em superleague: marked picks as postponed");
        }
      }
    }
  }

  // ── Champions League grading (regulation-time three-way outcome) ─────────

  if (championsLeaguePools.length > 0) {
    const [todayGames, yesterdayGames] = await Promise.all([
      fetchGamesForDate("championsleague", todayEspn),
      fetchGamesForDate("championsleague", yesterdayEspn),
    ]);
    const allGames = [...todayGames, ...yesterdayGames];
    championsLeagueClosureGames.push(...allGames);
    const outcomeByGameId = new Map<string, "home_win" | "draw" | "away_win">();

    for (const game of allGames) {
      const outcome = threeWayPickEmOutcome("championsleague", game);
      if (!outcome) continue;
      outcomeByGameId.set(game.id, outcome);
      logger.info(
        {
          gameId: game.id,
          outcome,
          regulationScore: `${game.awayTeam.abbreviation} ${game.regulationAwayScore} - ${game.regulationHomeScore} ${game.homeTeam.abbreviation}`,
        },
        "Pick-Em championsleague: completed game found",
      );
    }

    for (const pool of championsLeaguePools) {
      for (const [gameId, outcome] of outcomeByGameId) {
        const gamePicks = await db
          .select()
          .from(pickemPicksTable)
          .where(
            and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, gameId),
              inArray(pickemPicksTable.gameDate, datesToCheck),
              eq(pickemPicksTable.result, "pending"),
            ),
          );

        for (const pick of gamePicks) {
          const result: "correct" | "incorrect" =
            pick.pickedTeamId === outcome ? "correct" : "incorrect";
          await db
            .update(pickemPicksTable)
            .set({ result, updatedAt: new Date() })
            .where(eq(pickemPicksTable.id, pick.id));
          picksGraded++;
          logger.info(
            { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, outcome, result },
            "Auto-graded championsleague pickem pick",
          );
        }
      }
      await applyChampionsLeagueClosure({
        poolId: pool.id,
        pool,
        games: championsLeagueClosureGames,
        log: logger,
      });
    }
  }

  // ── World Cup grading (3-way: home_win / draw / away_win) ─────────────────

  if (wcPools.length > 0) {
    // Fetch today + yesterday regardless of phase — the gap between group stage
    // (ends Jun 27) and knockout stage (starts Jul 3) is 6 days where the phase
    // is null but picks from the last group-stage day still need grading.
    // Downstream code handles "no games found" gracefully.
    {
      const [wcTodayGames, wcYesterdayGames] = await Promise.all([
        fetchTodayWcGames(),
        fetchWcGamesForDate(yesterdayEt),
      ]);
      const allWcGames = [...wcTodayGames, ...wcYesterdayGames];
      const completedWcGames = allWcGames.filter((g) => g.isCompleted && g.homeScore != null && g.awayScore != null);

      // Build gameId → 3-way outcome map
      const outcomeByGameId = new Map<string, "home_win" | "draw" | "away_win">();
      for (const game of completedWcGames) {
        const outcome = wcOutcomeFromWc(game);
        if (outcome) {
          outcomeByGameId.set(game.id, outcome);
          logger.info(
            {
              gameId: game.id,
              outcome,
              score: `${game.awayTeam.abbreviation} ${game.awayScore} - ${game.homeScore} ${game.homeTeam.abbreviation}`,
            },
            "Pick-Em WC: completed game found",
          );
        }
      }

      for (const pool of wcPools) {
        for (const [gameId, outcome] of outcomeByGameId) {
          const gamePicks = await db
            .select()
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, gameId),
                inArray(pickemPicksTable.gameDate, datesToCheck),
                eq(pickemPicksTable.result, "pending"),
              ),
            );

          for (const pick of gamePicks) {
            const result: "correct" | "incorrect" =
              pick.pickedTeamId === outcome ? "correct" : "incorrect";

            await db
              .update(pickemPicksTable)
              .set({ result, updatedAt: new Date() })
              .where(eq(pickemPicksTable.id, pick.id));

            picksGraded++;
            logger.info(
              { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, outcome, result },
              "Auto-graded WC pickem pick",
            );
          }
        }

        // ── WC group stage auto-closure ────────────────────────────────────
        // After grading, if the group stage has ended and no pending picks
        // remain in the group stage range, declare winner(s) and close pool.
        if (pool.isActive && todayEt > WC_PHASES.group_stage.end) {
          const [{ pendingCount }] = await db
            .select({ pendingCount: count() })
            .from(pickemPicksTable)
            .where(and(
              eq(pickemPicksTable.poolId, pool.id),
              gte(pickemPicksTable.gameDate, WC_PHASES.group_stage.start),
              lte(pickemPicksTable.gameDate, WC_PHASES.group_stage.end),
              eq(pickemPicksTable.result, "pending"),
            ));

          if (Number(pendingCount) === 0) {
            const totals = await db
              .select({
                userId: pickemPicksTable.userId,
                correct: count(),
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                gte(pickemPicksTable.gameDate, WC_PHASES.group_stage.start),
                lte(pickemPicksTable.gameDate, WC_PHASES.group_stage.end),
                eq(pickemPicksTable.result, "correct"),
              ))
              .groupBy(pickemPicksTable.userId);

            if (totals.length > 0) {
              const maxCorrect = Math.max(...totals.map((r) => Number(r.correct)));
              const winnerIds = totals
                .filter((r) => Number(r.correct) === maxCorrect)
                .map((r) => r.userId);

              if (winnerIds.length > 0) {
                const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
                const totalEntries = totals.length;
                const firstPrize = calcPrize({ placeIndex: 0, coWinners: winnerIds.length, prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee, prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries });

                await db
                  .update(entriesTable)
                  .set({ finalWinner: true, finishPosition: 1, prizeAmount: firstPrize })
                  .where(and(
                    eq(entriesTable.poolId, pool.id),
                    inArray(entriesTable.userId, winnerIds),
                  ));

                const winnerSet = new Set(winnerIds);
                const nonWinners = totals.filter((r) => !winnerSet.has(r.userId)).sort((a, b) => Number(b.correct) - Number(a.correct));
                if (nonWinners.length > 0) {
                  const p2Score = Number(nonWinners[0].correct);
                  const secondGroup = nonWinners.filter((r) => Number(r.correct) === p2Score);
                  const secondPrize = calcPrize({ placeIndex: winnerIds.length, coWinners: secondGroup.length, prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee, prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries });
                  await db.update(entriesTable).set({ finishPosition: 2, prizeAmount: secondPrize }).where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, secondGroup.map((r) => r.userId))));
                  const rest2 = nonWinners.filter((r) => Number(r.correct) !== p2Score);
                  if (rest2.length > 0) {
                    const p3Score = Number(rest2[0].correct);
                    const thirdGroup = rest2.filter((r) => Number(r.correct) === p3Score);
                    const thirdPrize = calcPrize({ placeIndex: winnerIds.length + secondGroup.length, coWinners: thirdGroup.length, prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee, prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries });
                    await db.update(entriesTable).set({ finishPosition: 3, prizeAmount: thirdPrize }).where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, thirdGroup.map((r) => r.userId))));
                  }
                }

                await db
                  .update(poolsTable)
                  .set({ isActive: false, endedAt: new Date() })
                  .where(eq(poolsTable.id, pool.id));

                logger.info(
                  { poolId: pool.id, maxCorrect, winnerCount: winnerIds.length, winnerIds },
                  "WC Pick-Ems auto-closure: group stage ended — pool closed and winner(s) declared",
                );
              }
            }
          }
        }
      }
    }
  }

  // ── NFL Confidence live grading ────────────────────────────────────────────
  // Grades picks for active non-sandbox nfl_confidence / nfl_confidence_weekly
  // pools from the exact ESPN season/week slate for each pool.

  if (nflConfidenceLivePools.length > 0) {
    for (const pool of nflConfidenceLivePools) {
      try {
        const seasonType = pool.isPreseason ? 1 : 2;
        const expectedSeason = pool.season ?? new Date().getFullYear();
        const games = await fetchNflGamesByWeek(pool.currentWeek, expectedSeason, seasonType);
        const hasExpectedSlate = games.length > 0 && games.every((game) =>
          isNflGameFromRequestedSlate(game, {
            expectedSeason,
            expectedSeasonType: seasonType,
            expectedWeek: pool.currentWeek,
          }),
        );
        if (!hasExpectedSlate) {
          logger.warn(
            { poolId: pool.id, week: pool.currentWeek, season: expectedSeason, seasonType },
            "NFL Confidence live: skipping grading — ESPN response did not match the requested season and week",
          );
          continue;
        }

        const winnerByNflGameId = new Map<string, string>();
        for (const game of games.filter(
          (g) =>
            isUnambiguousFinalNflGame(g) &&
            g.homeScore != null &&
            g.awayScore != null &&
            g.homeScore !== g.awayScore,
        )) {
          const winningTeamId = game.homeScore! > game.awayScore! ? game.homeTeam.id : game.awayTeam.id;
          winnerByNflGameId.set(game.id, winningTeamId);
          logger.info(
            {
              poolId: pool.id,
              gameId: game.id,
              winner: winningTeamId,
              score: `${game.awayTeam.abbreviation} ${game.awayScore} - ${game.homeScore} ${game.homeTeam.abbreviation}`,
            },
            "NFL Confidence live: completed game found",
          );
        }

        for (const [gameId, winningTeamId] of winnerByNflGameId) {
          const gamePicks = await db
            .select()
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, gameId),
                eq(pickemPicksTable.week, pool.currentWeek),
                eq(pickemPicksTable.result, "pending"),
              ),
            );

          for (const pick of gamePicks) {
            const result: "correct" | "incorrect" =
              pick.pickedTeamId === winningTeamId ? "correct" : "incorrect";

            await db
              .update(pickemPicksTable)
              .set({ result, updatedAt: new Date() })
              .where(eq(pickemPicksTable.id, pick.id));

            picksGraded++;
            logger.info(
              {
                poolId: pool.id,
                userId: pick.userId,
                gameId,
                pickedTeamId: pick.pickedTeamId,
                winningTeamId,
                result,
              },
              "Auto-graded NFL confidence pick",
            );
          }
        }

        for (const game of games.filter(
          (g) =>
            isUnambiguousFinalNflGame(g) &&
            g.homeScore != null &&
            g.awayScore != null &&
            g.homeScore === g.awayScore,
        )) {
          // Tied game: push — no confidence points; mirrors pickem_season straight grading.
          const tiedPicks = await db
            .select({ id: pickemPicksTable.id })
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, game.id),
                eq(pickemPicksTable.week, pool.currentWeek),
                eq(pickemPicksTable.result, "pending"),
              ),
            );
          if (tiedPicks.length === 0) continue;
          await db
            .update(pickemPicksTable)
            .set({ result: "push", updatedAt: new Date() })
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, game.id),
                eq(pickemPicksTable.week, pool.currentWeek),
                eq(pickemPicksTable.result, "pending"),
              ),
            );
          picksGraded += tiedPicks.length;
          logger.info(
            { poolId: pool.id, gameId: game.id, week: pool.currentWeek, pushCount: tiedPicks.length },
            "Auto-graded NFL confidence pick (tie = push)",
          );
        }

        try {
          await recordNflConfidenceWeekTiebreakerActualsIfReady(
            pool.id,
            pool.currentWeek,
            games,
            logger,
          );
        } catch (err) {
          logger.error({ poolId: pool.id, week: pool.currentWeek, err }, "NFL Confidence: failed to record week tiebreaker actuals");
        }

        // Week closure applies only to nfl_confidence_weekly pools.
        // nfl_confidence (season) pools stay open — picks for the next week
        // come in naturally and no week advancement is needed.
        if (pool.poolType === "nfl_confidence_weekly") {
          const [stillPending] = await db
            .select({ id: pickemPicksTable.id })
            .from(pickemPicksTable)
            .where(
              and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.week, pool.currentWeek),
                eq(pickemPicksTable.result, "pending"),
              ),
            )
            .limit(1);

          if (!stillPending) {
            // Guard: must have at least one pick this week before closing.
            const [{ totalPicks }] = await db
              .select({ totalPicks: count() })
              .from(pickemPicksTable)
              .where(
                and(
                  eq(pickemPicksTable.poolId, pool.id),
                  eq(pickemPicksTable.week, pool.currentWeek),
                ),
              );

            if (Number(totalPicks) > 0) {
              if (!pool.isRecurring) {
                await settleNflConfidenceWeeklyPool(pool, pool.currentWeek);
                logger.info(
                  { poolId: pool.id, week: pool.currentWeek },
                  "NFL Confidence Weekly live: week fully graded — pool settled and closed",
                );
              } else if (nflPlatformPromotionDeferred(pool, games)) {
                const periodLastDay = periodLastDayEtFromGameStartIsos(games.map((g) => g.date));
                logger.info(
                  { poolId: pool.id, week: pool.currentWeek, periodLastDay },
                  "NFL Confidence Weekly live: next week opens Tuesday 6:00 AM ET, skipping advancement",
                );
              } else {
                await db
                  .update(poolsTable)
                  .set({ currentWeek: pool.currentWeek + 1 })
                  .where(eq(poolsTable.id, pool.id));
                logger.info(
                  { poolId: pool.id, nextWeek: pool.currentWeek + 1 },
                  "NFL Confidence Weekly live: week fully graded — advanced to next week",
                );
              }
            }
          }
        }

        // ── nfl_confidence season auto-closure (live) ────────────────────────
        // Season-long confidence pools close once all Week 18 picks are
        // resolved, ranked by total confidence points on correct picks.
        // Mirrors the live pickem_season closure block below.
        if (pool.poolType === "nfl_confidence" && pool.currentWeek === NFL_TOTAL_WEEKS && pool.isActive) {
          try {
            const [{ pendingCount }] = await db
              .select({ pendingCount: count() })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.week, NFL_TOTAL_WEEKS),
                eq(pickemPicksTable.result, "pending"),
              ));
            if (Number(pendingCount) === 0) {
              logger.info({ poolId: pool.id }, "nfl_confidence auto-closure: live Week 18 fully graded — applying season closure");
              await applyNflConfidenceSeasonClosure({
                poolId: pool.id,
                week: NFL_TOTAL_WEEKS,
                pool: { isActive: pool.isActive },
                actualPassingYards: null,
                actualRushingYards: null,
                log: logger,
              });
            } else {
              logger.info({ poolId: pool.id, pendingCount: Number(pendingCount) }, "nfl_confidence auto-closure: live Week 18 still has pending picks — deferring");
            }
          } catch (err) {
            logger.error({ poolId: pool.id, err }, "nfl_confidence auto-closure: live closure check error");
          }
        }
      } catch (err) {
        logger.error({ poolId: pool.id, err }, "NFL Confidence live grading error");
      }
    }
  }

  logger.info({ nflReplayPoolCount: nflReplayPools.length }, "NFL replay grading loop starting");
  for (const pool of nflReplayPools) {
    logger.info({ poolId: pool.id, poolType: pool.poolType }, "Processing NFL replay pool for grading");
    try {
      const finalGames = await db
        .select()
        .from(sandboxGameScoresTable)
        .where(and(
          eq(sandboxGameScoresTable.poolId, pool.id),
          eq(sandboxGameScoresTable.gameStatus, "final"),
        ));

      for (const game of finalGames) {
        if (game.homeScore == null || game.awayScore == null || !game.homeTeam || !game.awayTeam) continue;

        if (game.homeScore === game.awayScore) {
          if (pool.poolType === "pickem_season" && isNflPickemSeasonAts(pool)) {
            const homeAbbr = game.homeTeam;
            const awayAbbr = game.awayTeam;
            const homeTeamId = NFL_TEAM_INFO[homeAbbr]?.id ?? homeAbbr;
            const awayTeamId = NFL_TEAM_INFO[awayAbbr]?.id ?? awayAbbr;
            const [spreadRow] = await db
              .select()
              .from(pickemGameSpreadsTable)
              .where(and(
                eq(pickemGameSpreadsTable.poolId, pool.id),
                eq(pickemGameSpreadsTable.gameId, game.gameId),
                eq(pickemGameSpreadsTable.week, game.week),
              ))
              .limit(1);
            if (spreadRow) {
              await gradePickemSeasonPendingPicksForFinalGame({
                poolId: pool.id,
                gameId: game.gameId,
                homeTeamId,
                awayTeamId,
                homeScore: game.homeScore,
                awayScore: game.awayScore,
                scoringMode: (pool.pickemScoringMode ?? "straight") as PickemScoringMode,
                spreadLine: { spread: spreadRow.spread, favoriteTeamId: spreadRow.favoriteTeamId },
              });
            }
          } else {
            await db
              .update(pickemPicksTable)
              .set({ result: "push" })
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, game.gameId),
                eq(pickemPicksTable.result, "pending"),
              ));
          }
          continue;
        }

        const winnerAbbr = game.homeScore > game.awayScore ? game.homeTeam : game.awayTeam;
        const winnerTeamId = NFL_TEAM_INFO[winnerAbbr]?.id ?? winnerAbbr;

        if (pool.poolType === "pickem_season") {
          const homeAbbr = game.homeTeam;
          const awayAbbr = game.awayTeam;
          const homeTeamId = NFL_TEAM_INFO[homeAbbr]?.id ?? homeAbbr;
          const awayTeamId = NFL_TEAM_INFO[awayAbbr]?.id ?? awayAbbr;
          if (isNflPickemSeasonAts(pool)) {
            const [spreadRow] = await db
              .select()
              .from(pickemGameSpreadsTable)
              .where(and(
                eq(pickemGameSpreadsTable.poolId, pool.id),
                eq(pickemGameSpreadsTable.gameId, game.gameId),
                eq(pickemGameSpreadsTable.week, game.week),
              ))
              .limit(1);
            if (!spreadRow || game.homeScore == null || game.awayScore == null) continue;
            await gradePickemSeasonPendingPicksForFinalGame({
              poolId: pool.id,
              gameId: game.gameId,
              homeTeamId,
              awayTeamId,
              homeScore: game.homeScore,
              awayScore: game.awayScore,
              scoringMode: (pool.pickemScoringMode ?? "straight") as PickemScoringMode,
              spreadLine: { spread: spreadRow.spread, favoriteTeamId: spreadRow.favoriteTeamId },
            });
          } else {
            // pickem_season replay picks are stored with ESPN game IDs directly
            const winnerAbbr = game.homeScore > game.awayScore ? game.homeTeam : game.awayTeam;
            const winnerTeamId = NFL_TEAM_INFO[winnerAbbr]?.id ?? winnerAbbr;
            await db
              .update(pickemPicksTable)
              .set({ result: sql`CASE WHEN picked_team_id = ${winnerTeamId} THEN 'correct'::pickem_result ELSE 'incorrect'::pickem_result END` })
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, game.gameId),
                eq(pickemPicksTable.result, "pending"),
              ));
          }
        } else {
          // nfl_confidence / nfl_confidence_weekly — match by ESPN game ID directly
          await db
            .update(pickemPicksTable)
            .set({ result: sql`CASE WHEN picked_team_id = ${winnerTeamId} THEN 'correct'::pickem_result ELSE 'incorrect'::pickem_result END` })
            .where(and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.gameId, game.gameId),
              eq(pickemPicksTable.result, "pending"),
            ));
        }
      }
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "NFL replay grading loop error");
    }

    // ── pickem_season auto-closure (sandbox) ─────────────────────────────────
    // After grading, check whether this sandbox pool has reached the final week
    // with all picks resolved. applyPickEmSeasonClosure is idempotent: it
    // no-ops when pool.isActive is already false.
    if (pool.poolType === "pickem_season" && pool.currentWeek === NFL_TOTAL_WEEKS && pool.isActive) {
      try {
        const [{ pendingCount }] = await db
          .select({ pendingCount: count() })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, NFL_TOTAL_WEEKS),
            eq(pickemPicksTable.result, "pending"),
          ));
        if (Number(pendingCount) === 0) {
          logger.info({ poolId: pool.id }, "pickem_season auto-closure: sandbox Week 18 fully graded — applying season closure");
          await applyPickEmSeasonClosure({
            poolId: pool.id,
            week: NFL_TOTAL_WEEKS,
            pool: { isActive: pool.isActive },
            actualPassingYards: null,
            actualRushingYards: null,
            log: logger,
          });
        } else {
          logger.info({ poolId: pool.id, pendingCount: Number(pendingCount) }, "pickem_season auto-closure: sandbox Week 18 still has pending picks — deferring");
        }
      } catch (err) {
        logger.error({ poolId: pool.id, err }, "pickem_season auto-closure: sandbox closure check error");
      }
    }

    // ── nfl_confidence season auto-closure (sandbox) ─────────────────────────
    // Same pattern as pickem_season above, but ranked by total confidence
    // points on correct picks. applyNflConfidenceSeasonClosure is idempotent.
    if (pool.poolType === "nfl_confidence" && pool.currentWeek === NFL_TOTAL_WEEKS && pool.isActive) {
      try {
        const [{ pendingCount }] = await db
          .select({ pendingCount: count() })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, NFL_TOTAL_WEEKS),
            eq(pickemPicksTable.result, "pending"),
          ));
        if (Number(pendingCount) === 0) {
          logger.info({ poolId: pool.id }, "nfl_confidence auto-closure: sandbox Week 18 fully graded — applying season closure");
          await applyNflConfidenceSeasonClosure({
            poolId: pool.id,
            week: NFL_TOTAL_WEEKS,
            pool: { isActive: pool.isActive },
            actualPassingYards: null,
            actualRushingYards: null,
            log: logger,
          });
        } else {
          logger.info({ poolId: pool.id, pendingCount: Number(pendingCount) }, "nfl_confidence auto-closure: sandbox Week 18 still has pending picks — deferring");
        }
      } catch (err) {
        logger.error({ poolId: pool.id, err }, "nfl_confidence auto-closure: sandbox closure check error");
      }
    }

    // ── nfl_confidence_weekly auto-closure (sandbox/replay) ──────────────────
    // Mirrors the live closure block. Picks are graded from sandboxGameScoresTable
    // above; the pending check queries the same pickemPicksTable used by the live
    // path — no adaptation needed for sandbox data sources.
    if (pool.poolType === "nfl_confidence_weekly" && pool.isActive) {
      try {
        const [stillPending] = await db
          .select({ id: pickemPicksTable.id })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ))
          .limit(1);

        if (!stillPending) {
          const [{ totalPicks }] = await db
            .select({ totalPicks: count() })
            .from(pickemPicksTable)
            .where(and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.week, pool.currentWeek),
            ));

          if (Number(totalPicks) > 0) {
            if (!pool.isRecurring) {
              await settleNflConfidenceWeeklyPool(pool, pool.currentWeek);
              logger.info(
                { poolId: pool.id, week: pool.currentWeek },
                "NFL Confidence Weekly sandbox: week fully graded — pool settled and closed",
              );
            } else {
              await db
                .update(poolsTable)
                .set({ currentWeek: pool.currentWeek + 1 })
                .where(eq(poolsTable.id, pool.id));
              logger.info(
                { poolId: pool.id, nextWeek: pool.currentWeek + 1 },
                "NFL Confidence Weekly sandbox: week fully graded — advanced to next week",
              );
            }
          }
        }
      } catch (err) {
        logger.error({ poolId: pool.id, err }, "nfl_confidence_weekly sandbox auto-closure: error");
      }
    }
  }

  // ── pickem_season live pool auto-grading and closure ─────────────────────
  // Grade picks for live (non-sandbox) pickem_season pools against real ESPN
  // data, then apply season closure once all Week 18 picks are resolved.
  // The manual POST /process-results endpoint is not modified and continues
  // to work as the commissioner's override/fallback path.

  const livePickemSeasonPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.poolType, "pickem_season"),
      eq(poolsTable.isActive, true),
      eq(poolsTable.sandboxMode, false),
    ));

  for (const pool of livePickemSeasonPools) {
    let validatedWeekGames: EspnGame[] | null = null;
    try {
      const seasonType = pool.isPreseason ? 1 : 2;
      const expectedSeason = pool.season ?? new Date().getFullYear();
      const games = await fetchNflGamesByWeek(pool.currentWeek, expectedSeason, seasonType);
      const hasExpectedSlate = games.length > 0 && games.every((game) =>
        isNflGameFromRequestedSlate(game, {
          expectedSeason,
          expectedSeasonType: seasonType,
          expectedWeek: pool.currentWeek,
        }),
      );
      if (!hasExpectedSlate) {
        logger.warn(
          { poolId: pool.id, week: pool.currentWeek, season: expectedSeason, seasonType },
          "pickem_season auto-closure: skipping grading — ESPN response did not match the requested season and week",
        );
        continue;
      }
      validatedWeekGames = games;
      const completedGames = games.filter(
        (g) => isUnambiguousFinalNflGame(g) && g.homeScore != null && g.awayScore != null,
      );
      const scoringMode = (pool.pickemScoringMode ?? "straight") as PickemScoringMode;
      const spreadByGame = isNflPickemSeasonAts(pool)
        ? await loadNflPickemAtsSpreads({
            poolId: pool.id,
            week: pool.currentWeek,
            games: games.map((g) => ({
              id: g.id,
              homeTeamId: g.homeTeam.id,
              awayTeamId: g.awayTeam.id,
            })),
          })
        : new Map<string, { spread: number; favoriteTeamId: string }>();
      if (completedGames.length > 0) {
        for (const game of completedGames) {
          if (game.homeScore == null || game.awayScore == null) continue;
          if (isNflPickemSeasonAts(pool) && !spreadByGame.has(game.id)) continue;
          if (isNflPickemSeasonAts(pool)) {
            await gradePickemSeasonPendingPicksForFinalGame({
              poolId: pool.id,
              gameId: game.id,
              homeTeamId: game.homeTeam.id,
              awayTeamId: game.awayTeam.id,
              homeScore: game.homeScore,
              awayScore: game.awayScore,
              scoringMode,
              spreadLine: spreadByGame.get(game.id) ?? null,
            });
            continue;
          }
          const home = game.homeScore;
          const away = game.awayScore;
          if (home === away) {
            // Tied game: push — no winner declared, no loss charged to either side.
            // Does not count toward or against leaderboard scoring.
            await db
              .update(pickemPicksTable)
              .set({ result: "push" })
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, game.id),
                eq(pickemPicksTable.result, "pending"),
              ));
          } else {
            const winnerTeamId = home > away ? game.homeTeam.id : game.awayTeam.id;
            await db
              .update(pickemPicksTable)
              .set({ result: sql`CASE WHEN picked_team_id = ${winnerTeamId} THEN 'correct'::pickem_result ELSE 'incorrect'::pickem_result END` })
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.gameId, game.id),
                eq(pickemPicksTable.result, "pending"),
              ));
          }
        }
      }
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "pickem_season auto-closure: live ESPN fetch/grade error");
    }

    // ── pickem_season auto-closure (live) ──────────────────────────────────
    if (pool.currentWeek === NFL_TOTAL_WEEKS && pool.isActive) {
      try {
        if (
          !validatedWeekGames ||
          !validatedWeekGames.every(isUnambiguousFinalNflGame)
        ) {
          logger.info(
            { poolId: pool.id, week: pool.currentWeek },
            "pickem_season auto-closure: live Week 18 slate is not fully final — deferring",
          );
          continue;
        }

        const [{ pendingCount }] = await db
          .select({ pendingCount: count() })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, NFL_TOTAL_WEEKS),
            eq(pickemPicksTable.result, "pending"),
          ));
        if (Number(pendingCount) === 0) {
          logger.info({ poolId: pool.id }, "pickem_season auto-closure: live Week 18 fully graded — applying season closure");

          // Fetch tiebreaker actuals from ESPN and persist them so the leaderboard
          // Tiebreaker Actuals card has data to display. Mirrors process-results:
          // sort Week 18 games by start time, use the last game's box-score stats.
          let actualPassingYards: number | null = null;
          let actualRushingYards: number | null = null;
          try {
            const sortedGames = [...validatedWeekGames].sort(
              (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
            );
            const lastGame = sortedGames.at(-1);
            if (lastGame) {
              const stats = await fetchNflWeek18TiebreakerStats([lastGame.id]);
              if (stats) {
                actualPassingYards = stats.actualPassingYards;
                actualRushingYards = stats.actualRushingYards;
                await db
                  .insert(nflConfidenceResultsTable)
                  .values({ poolId: pool.id, week: NFL_TOTAL_WEEKS, actualPassingYards, actualRushingYards })
                  .onConflictDoUpdate({
                    target: [nflConfidenceResultsTable.poolId, nflConfidenceResultsTable.week],
                    set: { actualPassingYards, actualRushingYards, recordedAt: new Date() },
                  });
                logger.info(
                  { poolId: pool.id, lastGameId: lastGame.id, actualPassingYards, actualRushingYards },
                  "pickem_season auto-closure: Week 18 tiebreaker actuals persisted",
                );
              } else {
                logger.warn(
                  { poolId: pool.id, lastGameId: lastGame.id },
                  "pickem_season auto-closure: ESPN stats unavailable — tiebreaker actuals not persisted",
                );
              }
            }
          } catch (err) {
            // Non-fatal: closure proceeds with null actuals (even-split fallback)
            logger.warn(
              { poolId: pool.id, err },
              "pickem_season auto-closure: failed to fetch/persist Week 18 tiebreaker actuals — continuing without them",
            );
          }

          await applyPickEmSeasonClosure({
            poolId: pool.id,
            week: NFL_TOTAL_WEEKS,
            pool: { isActive: pool.isActive },
            actualPassingYards,
            actualRushingYards,
            log: logger,
          });
        } else {
          logger.info({ poolId: pool.id, pendingCount: Number(pendingCount) }, "pickem_season auto-closure: live Week 18 still has pending picks — deferring");
        }
      } catch (err) {
        logger.error({ poolId: pool.id, err }, "pickem_season auto-closure: live closure check error");
      }
    }
  }

  // ── NFL Pick-Ems Weekly: auto-closure for non-recurring pools ──────────────
  // Once every pick for the current week is graded, rank players by correct
  // picks, apply the passing+rushing yards tiebreaker (from entries +
  // nfl_confidence_results), assign finishPosition / prizeAmount, and close.
  // Recurring pools are intentionally left open — they advance week-by-week.

  const nflPickemWeeklyPools = pickemPools.filter(
    (p) => p.sport === "nfl" && p.pickFrequency === "weekly" && !p.isRecurring,
  );

  for (const pool of nflPickemWeeklyPools) {
    try {
      // 1. Skip if any picks for this week are still pending.
      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ),
        );
      if (Number(pendingCount) > 0) continue;

      // Guard: must have at least one pick this week (pool may not yet be live).
      const [{ totalPicks }] = await db
        .select({ totalPicks: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      if (Number(totalPicks) === 0) continue;

      // Calendar guard: don't close until the Sunday of this Mon–Sun week has passed.
      // Prevents premature closure when early-week games all finish before Sunday
      // (same bug that struck pool 349 on Tuesday of an MLB week).
      // Closure is still allowed ON Sunday itself (todayEt === weekEnd) so that
      // the normal "all picks graded Sunday night" path is unchanged.
      {
        const [nflMaxDateRow] = await db
          .select({ maxDate: max(pickemPicksTable.gameDate) })
          .from(pickemPicksTable)
          .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, pool.currentWeek)));
        if (nflMaxDateRow?.maxDate) {
          const { weekEnd: nflWeekEnd } = getWeekBoundsEt(nflMaxDateRow.maxDate);
          if (todayEt < nflWeekEnd) {
            logger.info(
              { poolId: pool.id, week: pool.currentWeek, nflWeekEnd, todayEt },
              "NFL Pick-Ems Weekly auto-closure: skipping — calendar week not yet ended",
            );
            continue;
          }
        }
      }

      // 2. Sum correct picks per user for this week.
      const scoreRows = await db
        .select({ userId: pickemPicksTable.userId, correct: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "correct"),
          ),
        )
        .groupBy(pickemPicksTable.userId);

      // All participating user IDs (include players with 0 correct).
      const allPickUsers = await db
        .selectDistinct({ userId: pickemPicksTable.userId })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      const scoreByUser = new Map<number, number>();
      for (const row of scoreRows) {
        scoreByUser.set(row.userId, Number(row.correct));
      }
      for (const { userId } of allPickUsers) {
        if (!scoreByUser.has(userId)) scoreByUser.set(userId, 0);
      }

      // 3. Fetch tiebreaker actuals (actualPassingYards + actualRushingYards).
      const actualsRow = await db
        .select({
          actualPassingYards: nflConfidenceResultsTable.actualPassingYards,
          actualRushingYards: nflConfidenceResultsTable.actualRushingYards,
        })
        .from(nflConfidenceResultsTable)
        .where(
          and(
            eq(nflConfidenceResultsTable.poolId, pool.id),
            eq(nflConfidenceResultsTable.week, pool.currentWeek),
          ),
        )
        .limit(1);

      const actualPrimary =
        actualsRow.length > 0 ? actualsRow[0].actualPassingYards : null;
      const actualSecondary =
        actualsRow.length > 0 ? actualsRow[0].actualRushingYards : null;

      // Fetch each user's tiebreaker guess from their entry row.
      const entryTbRows = await db
        .select({
          userId: entriesTable.userId,
          tbPassing: entriesTable.tiebreakerPassingYards,
          tbRushing: entriesTable.tiebreakerRushingYards,
        })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, pool.id));

      const primaryGuessByUser = new Map<number, number | null>();
      const secondaryGuessByUser = new Map<number, number | null>();
      for (const e of entryTbRows) {
        primaryGuessByUser.set(e.userId, e.tbPassing ?? null);
        secondaryGuessByUser.set(e.userId, e.tbRushing ?? null);
      }

      // 4. Group players by correct count.
      const byScore = new Map<number, number[]>();
      for (const [userId, correct] of scoreByUser) {
        if (!byScore.has(correct)) byScore.set(correct, []);
        byScore.get(correct)!.push(userId);
      }
      const sortedScores = [...byScore.keys()].sort((a, b) => b - a);

      // 5. Build finish-position groups using sequential tiebreaker resolution.
      //    Primary stat (passing yards) decides alone; secondary (rushing yards)
      //    breaks a primary-stat tie. Tied on both → co-winner even split.
      const groups: number[][] = [];
      for (const score of sortedScores) {
        const tiedIds = byScore.get(score)!;
        if (tiedIds.length <= 1) {
          groups.push(tiedIds);
        } else {
          const resolved = resolveSequentialTiebreaker(
            tiedIds, primaryGuessByUser, secondaryGuessByUser, actualPrimary, actualSecondary,
          );
          if (resolved) {
            groups.push([...resolved]);
            const losers = tiedIds.filter((uid) => !resolved.has(uid));
            if (losers.length > 0) groups.push(losers);
          } else {
            groups.push(tiedIds);
          }
        }
      }

      // 6. Write finishPosition and prizeAmount to entries.
      const totalEntries = scoreByUser.size;
      const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
      let placeIndex = 0;

      for (const group of groups) {
        const finishPosition = placeIndex + 1;
        const prize = calcPrize({
          prizeStructure: ps,
          prizeMode: pool.prizeMode,
          entryFee: pool.entryFee,
          prizePot: pool.prizePot,
          totalEntries,
          maxEntries: pool.maxEntries,
          placeIndex,
          coWinners: group.length,
        });

        await db
          .update(entriesTable)
          .set({
            finishPosition,
            prizeAmount: prize,
            ...(finishPosition === 1 ? { finalWinner: true } : {}),
          })
          .where(
            and(
              eq(entriesTable.poolId, pool.id),
              inArray(entriesTable.userId, group),
            ),
          );

        placeIndex += group.length;
      }

      // 7. Determine closureReason: winner's displayName (or username), or
      //    "co_winners" when multiple players share 1st place.
      const firstGroup = groups[0] ?? [];
      let closureReason = "co_winners";
      if (firstGroup.length === 1) {
        const [winnerUser] = await db
          .select({ displayName: usersTable.displayName, username: usersTable.username })
          .from(usersTable)
          .where(eq(usersTable.id, firstGroup[0]))
          .limit(1);
        if (winnerUser) {
          closureReason = winnerUser.displayName ?? winnerUser.username;
        }
      }

      // 8. Close the pool.
      await db
        .update(poolsTable)
        .set({ isActive: false, endedAt: new Date(), closureReason })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        {
          poolId: pool.id,
          week: pool.currentWeek,
          closureReason,
          winnerCount: firstGroup.length,
          totalEntries,
          actualPrimary,
          actualSecondary,
        },
        "NFL Pick-Ems Weekly auto-closure: all picks graded — pool closed and winner(s) declared",
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "NFL Pick-Ems Weekly auto-closure error");
    }
  }

  // ── MLB Pick-Ems Weekly: auto-closure for non-recurring pools ──────────────
  // Mirrors the NFL weekly close block above. Once every pick for the current
  // week is graded (no result = 'pending'), rank players by correct picks,
  // apply the passing+rushing yards tiebreaker from entries if available,
  // assign finishPosition / prizeAmount, and close the pool.
  // Recurring MLB weekly pools are intentionally left open.

  const mlbPickemWeeklyPools = pickemPools.filter(
    (p) => p.sport === "mlb" && p.pickFrequency === "weekly" && !p.isRecurring,
  );

  for (const pool of mlbPickemWeeklyPools) {
    try {
      logger.info({ poolId: pool.id, week: pool.currentWeek }, "MLB Pick-Ems Weekly auto-closure: checking pool");

      // 1. Skip if any picks for this week are still pending.
      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ),
        );
      if (Number(pendingCount) > 0) continue;

      // Guard: must have at least one pick this week (pool may not yet be live).
      const [{ totalPicks }] = await db
        .select({ totalPicks: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      if (Number(totalPicks) === 0) continue;

      // Calendar guard: don't close until the Sunday of this Mon–Sun week has passed.
      // Root cause of pool-349 bug: picks for Mon/Tue games all graded by Tuesday →
      // pendingCount=0 → pool closed mid-week. Guard allows closure ON Sunday
      // (todayEt === weekEnd) so the normal "Sunday night" path is unchanged.
      const [mlbMaxDateRow] = await db
        .select({ maxDate: max(pickemPicksTable.gameDate) })
        .from(pickemPicksTable)
        .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, pool.currentWeek)));
      const mlbCalendarWeekEnd = mlbMaxDateRow?.maxDate
        ? getWeekBoundsEt(mlbMaxDateRow.maxDate).weekEnd
        : null;
      if (mlbCalendarWeekEnd && todayEt < mlbCalendarWeekEnd) {
        logger.info(
          { poolId: pool.id, week: pool.currentWeek, mlbCalendarWeekEnd, todayEt },
          "MLB Pick-Ems Weekly auto-closure: skipping — calendar week not yet ended",
        );
        continue;
      }

      // 2. Sum correct picks per user for this week.
      const scoreRows = await db
        .select({ userId: pickemPicksTable.userId, correct: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "correct"),
          ),
        )
        .groupBy(pickemPicksTable.userId);

      // All participating user IDs (include players with 0 correct).
      const allPickUsers = await db
        .selectDistinct({ userId: pickemPicksTable.userId })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      const scoreByUser = new Map<number, number>();
      for (const row of scoreRows) {
        scoreByUser.set(row.userId, Number(row.correct));
      }
      for (const { userId } of allPickUsers) {
        if (!scoreByUser.has(userId)) scoreByUser.set(userId, 0);
      }

      // 3. Fetch tiebreaker actuals: runs scored (primary) + strikeouts (secondary)
      //    for the last completed game of the CALENDAR week's Sunday — not merely the
      //    latest submitted pick date (which could be Monday or Tuesday in a short week).
      const mlbPickGameRows = await db
        .selectDistinct({ gameDate: pickemPicksTable.gameDate })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      // Use the actual calendar-week Sunday as the tiebreaker reference date.
      // Previously used MAX(gameDate) from submitted picks, which would resolve
      // to Tuesday when all picks were for early-week games (secondary bug fix).
      const mlbSundayDate = mlbCalendarWeekEnd ?? mlbPickGameRows.map((r) => r.gameDate).sort().pop() ?? null;

      let actualPrimary: number | null = null;
      let actualSecondary: number | null = null;
      if (mlbSundayDate) {
        try {
          const sundayGames = await fetchGamesForDate("mlb", mlbSundayDate.replace(/-/g, ""));
          const completedGames = sundayGames.filter((g) => g.isCompleted);
          const tiebreakerGame = completedGames[completedGames.length - 1] ?? null;
          if (tiebreakerGame) {
            actualPrimary = (tiebreakerGame.homeScore ?? 0) + (tiebreakerGame.awayScore ?? 0);
            actualSecondary = await fetchDailyStrikeouts([tiebreakerGame], mlbSundayDate);
          }
        } catch {
          // ESPN / MLB Stats unavailable — fall back to even split
        }
      }

      // Fetch each user's tiebreaker guess from their entry row.
      const entryTbRows = await db
        .select({
          userId: entriesTable.userId,
          tbRuns: entriesTable.tiebreakerRuns,
          tbSO: entriesTable.tiebreakerStrikeouts,
        })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, pool.id));

      const primaryGuessByUser = new Map<number, number | null>();
      const secondaryGuessByUser = new Map<number, number | null>();
      for (const e of entryTbRows) {
        primaryGuessByUser.set(e.userId, e.tbRuns ?? null);
        secondaryGuessByUser.set(e.userId, e.tbSO ?? null);
      }

      // 4. Group players by correct count.
      const byScore = new Map<number, number[]>();
      for (const [userId, correct] of scoreByUser) {
        if (!byScore.has(correct)) byScore.set(correct, []);
        byScore.get(correct)!.push(userId);
      }
      const sortedScores = [...byScore.keys()].sort((a, b) => b - a);

      // 5. Build finish-position groups using sequential tiebreaker resolution.
      //    Primary stat (runs) decides alone; secondary (strikeouts) breaks a
      //    primary-stat tie. Tied on both → co-winner even split.
      const groups: number[][] = [];
      for (const score of sortedScores) {
        const tiedIds = byScore.get(score)!;
        if (tiedIds.length <= 1) {
          groups.push(tiedIds);
        } else {
          const resolved = resolveSequentialTiebreaker(
            tiedIds, primaryGuessByUser, secondaryGuessByUser, actualPrimary, actualSecondary,
          );
          if (resolved) {
            groups.push([...resolved]);
            const losers = tiedIds.filter((uid) => !resolved.has(uid));
            if (losers.length > 0) groups.push(losers);
          } else {
            groups.push(tiedIds);
          }
        }
      }

      // 6. Write finishPosition and prizeAmount to entries.
      const totalEntries = scoreByUser.size;
      const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
      let placeIndex = 0;

      for (const group of groups) {
        const finishPosition = placeIndex + 1;
        const prize = calcPrize({
          prizeStructure: ps,
          prizeMode: pool.prizeMode,
          entryFee: pool.entryFee,
          prizePot: pool.prizePot,
          totalEntries,
          maxEntries: pool.maxEntries,
          placeIndex,
          coWinners: group.length,
        });

        await db
          .update(entriesTable)
          .set({
            finishPosition,
            prizeAmount: prize,
            ...(finishPosition === 1 ? { finalWinner: true } : {}),
          })
          .where(
            and(
              eq(entriesTable.poolId, pool.id),
              inArray(entriesTable.userId, group),
            ),
          );

        placeIndex += group.length;
      }

      // 7. Determine closureReason: winner's displayName (or username), or
      //    "co_winners" when multiple players share 1st place.
      const firstGroup = groups[0] ?? [];
      let closureReason = "co_winners";
      if (firstGroup.length === 1) {
        const [winnerUser] = await db
          .select({ displayName: usersTable.displayName, username: usersTable.username })
          .from(usersTable)
          .where(eq(usersTable.id, firstGroup[0]))
          .limit(1);
        if (winnerUser) {
          closureReason = winnerUser.displayName ?? winnerUser.username;
        }
      }

      // 8. Close the pool.
      await db
        .update(poolsTable)
        .set({ isActive: false, endedAt: new Date(), closureReason })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        {
          poolId: pool.id,
          week: pool.currentWeek,
          closureReason,
          winnerCount: firstGroup.length,
          totalEntries,
          actualPrimary,
          actualSecondary,
        },
        "MLB Pick-Ems Weekly auto-closure: all picks graded — pool closed and winner(s) declared",
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "MLB Pick-Ems Weekly auto-closure error");
    }
  }

  // ── NHL Pick-Ems Weekly: auto-closure for non-recurring pools ──────────────
  // Mirrors the MLB weekly close block above. Once every pick for the current
  // week is graded (no result = 'pending'), rank players by correct picks,
  // apply the shots-on-goal + penalty-minutes tiebreaker from entries if available,
  // assign finishPosition / prizeAmount, and close the pool.
  // Recurring NHL weekly pools advance separately below without closing.

  const nhlPickemWeeklyPools = pickemPools.filter(
    (p) => p.sport === "nhl" && p.pickFrequency === "weekly" && !p.isRecurring,
  );

  for (const pool of nhlPickemWeeklyPools) {
    try {
      logger.info({ poolId: pool.id, week: pool.currentWeek }, "NHL Pick-Ems Weekly auto-closure: checking pool");

      // 1. Skip if any picks for this week are still pending.
      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ),
        );
      if (Number(pendingCount) > 0) continue;

      // Guard: must have at least one pick this week (pool may not yet be live).
      const [{ totalPicks }] = await db
        .select({ totalPicks: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      if (Number(totalPicks) === 0) continue;

      // Use the pool's complete Saturday + Sunday slate, not submitted pick IDs.
      // Keep the calendar guard, with DST-aware ET dates for this NHL period.
      const nhlBounds = getNhlWeekBounds(pool.createdAt, pool.currentWeek, pool.initialPeriodStart);
      {
        const nhlWeekEnd = formatCalendarDateEt(nhlBounds.weekEnd);
        if (todayEt < nhlWeekEnd) {
          logger.info(
            { poolId: pool.id, week: pool.currentWeek, nhlWeekEnd, todayEt },
            "NHL Pick-Ems Weekly auto-closure: skipping — calendar week not yet ended",
          );
          continue;
        }
      }

      // A failed/malformed schedule response must not look like an empty, settled day.
      const nhlSeasonType = pool.isPreseason ? 1 : 2;
      const nhlDaySlates = await Promise.all(nhlBounds.espnDates.map(
        (date) => fetchGamesForDateChecked("nhl", date, nhlSeasonType, true),
      ));
      if (nhlDaySlates.some((games) => games === null)) {
        logger.warn({ poolId: pool.id, week: pool.currentWeek }, "NHL Pick-Ems Weekly auto-closure: schedule unavailable");
        continue;
      }
      const nhlWeekendGames = [...new Map(
        nhlDaySlates.flatMap((games) => games ?? [])
          .filter((g) => g.seasonType === nhlSeasonType && nhlBounds.days.includes(formatCalendarDateEt(new Date(g.date))))
          .map((g) => [g.id, g] as const),
      ).values()].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
      if (nhlWeekendGames.length === 0) continue;
      const nhlHasUnfinished = nhlWeekendGames.some((g) => !g.isCompleted && !g.isPostponed);

      if (nhlHasUnfinished) {
        logger.info(
          { poolId: pool.id, week: pool.currentWeek },
          "NHL Pick-Ems Weekly auto-closure: skipping — unfinished games remain in weekend schedule",
        );
        continue;
      }

      // 2. Sum correct picks per user for this week.
      const scoreRows = await db
        .select({ userId: pickemPicksTable.userId, correct: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "correct"),
          ),
        )
        .groupBy(pickemPicksTable.userId);

      // All participating user IDs (include players with 0 correct).
      const allPickUsers = await db
        .selectDistinct({ userId: pickemPicksTable.userId })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      const scoreByUser = new Map<number, number>();
      for (const row of scoreRows) {
        scoreByUser.set(row.userId, Number(row.correct));
      }
      for (const { userId } of allPickUsers) {
        if (!scoreByUser.has(userId)) scoreByUser.set(userId, 0);
      }

      // 3. Fetch tiebreaker actuals: shots on goal (primary) + penalty minutes
      //    (secondary) for the latest-starting game of the complete weekend. Sequential
      //    resolution: shots alone decides; PIM breaks a shots-tied tie only.
      //    Falls back to even split if ESPN stats are unavailable.
      const nhlTiebreakerGame = nhlWeekendGames[nhlWeekendGames.length - 1] ?? null;
      let actualPrimary: number | null = null;
      let actualSecondary: number | null = null;
      if (nhlTiebreakerGame?.isCompleted) {
        const tbStats = await fetchNhlTiebreakerStats(nhlTiebreakerGame.id);
        actualPrimary = tbStats.shotsOnGoal ?? null;
        actualSecondary = tbStats.penaltyMinutes ?? null;
      }

      // Fetch each user's tiebreaker guess (shots on goal + penalty minutes)
      // stored on their entry row at pick-submission time.
      const entryTbRows = await db
        .select({
          userId: entriesTable.userId,
          tbShots: entriesTable.tiebreakerShotsOnGoal,
          tbPim: entriesTable.tiebreakerPenaltyMinutes,
        })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, pool.id));

      const primaryGuessByUser = new Map<number, number | null>();
      const secondaryGuessByUser = new Map<number, number | null>();
      for (const e of entryTbRows) {
        primaryGuessByUser.set(e.userId, e.tbShots ?? null);
        secondaryGuessByUser.set(e.userId, e.tbPim ?? null);
      }

      // 4. Group players by correct count.
      const byScore = new Map<number, number[]>();
      for (const [userId, correct] of scoreByUser) {
        if (!byScore.has(correct)) byScore.set(correct, []);
        byScore.get(correct)!.push(userId);
      }
      const sortedScores = [...byScore.keys()].sort((a, b) => b - a);

      // 5. Build finish-position groups using sequential tiebreaker resolution.
      //    Primary stat (shots on goal) decides alone; secondary (penalty minutes)
      //    breaks a primary-stat tie. Tied on both → co-winner even split.
      const groups: number[][] = [];
      for (const score of sortedScores) {
        let remainingIds = [...byScore.get(score)!];
        while (remainingIds.length > 1) {
          const resolved = resolveSequentialTiebreaker(
            remainingIds, primaryGuessByUser, secondaryGuessByUser, actualPrimary, actualSecondary,
          );
          if (resolved) {
            groups.push([...resolved]);
            remainingIds = remainingIds.filter((uid) => !resolved.has(uid));
          } else {
            groups.push(remainingIds);
            remainingIds = [];
          }
        }
        if (remainingIds.length === 1) groups.push(remainingIds);
      }

      // 6. Write finishPosition and prizeAmount to entries.
      const totalEntries = scoreByUser.size;
      const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
      let placeIndex = 0;

      for (const group of groups) {
        const finishPosition = placeIndex + 1;
        const prize = calcPrize({
          prizeStructure: ps,
          prizeMode: pool.prizeMode,
          entryFee: pool.entryFee,
          prizePot: pool.prizePot,
          totalEntries,
          maxEntries: pool.maxEntries,
          placeIndex,
          coWinners: group.length,
        });

        await db
          .update(entriesTable)
          .set({
            finishPosition,
            prizeAmount: prize,
            ...(finishPosition === 1 ? { finalWinner: true } : {}),
          })
          .where(
            and(
              eq(entriesTable.poolId, pool.id),
              inArray(entriesTable.userId, group),
            ),
          );

        placeIndex += group.length;
      }

      // 7. Determine closureReason: winner's displayName (or username), or
      //    "co_winners" when multiple players share 1st place.
      const firstGroup = groups[0] ?? [];
      let closureReason = "co_winners";
      if (firstGroup.length === 1) {
        const [winnerUser] = await db
          .select({ displayName: usersTable.displayName, username: usersTable.username })
          .from(usersTable)
          .where(eq(usersTable.id, firstGroup[0]))
          .limit(1);
        if (winnerUser) {
          closureReason = winnerUser.displayName ?? winnerUser.username;
        }
      }

      // 8. Close the pool.
      await db
        .update(poolsTable)
        .set({ isActive: false, endedAt: new Date(), closureReason })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        {
          poolId: pool.id,
          week: pool.currentWeek,
          closureReason,
          winnerCount: firstGroup.length,
          totalEntries,
          actualPrimary,
          actualSecondary,
        },
        "NHL Pick-Ems Weekly auto-closure: all picks graded — pool closed and winner(s) declared",
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "NHL Pick-Ems Weekly auto-closure error");
    }
  }

  // ── NHL Pick-Ems Weekly: currentWeek advancement for recurring pools ──────
  // Use the anchored Sat–Sun slate even when nobody submitted picks. Advance
  // one period per pass; never award prizes or close a recurring pool here.
  const nhlRecurringWeeklyPools = pickemPools.filter(
    (p) => p.sport === "nhl" && p.poolType === "pickem"
      && p.pickFrequency === "weekly" && p.isRecurring && p.isActive && !p.sandboxMode,
  );
  const nhlTodayEt = formatCalendarDateEt(new Date());

  for (const pool of nhlRecurringWeeklyPools) {
    try {
      const nhlBounds = getNhlWeekBounds(pool.createdAt, pool.currentWeek, pool.initialPeriodStart);
      const nhlWeekEnd = formatCalendarDateEt(nhlBounds.weekEnd);
      if (nhlTodayEt <= nhlWeekEnd) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, nhlWeekEnd, todayEt: nhlTodayEt },
          "NHL recurring weekly: calendar week not yet ended, skipping advancement",
        );
        continue;
      }

      const nhlPeriodLastDay = nhlBounds.days[nhlBounds.days.length - 1]!;
      if (!isPlatformPromotionAllowedAfterPeriodEnd(nhlPeriodLastDay, new Date())) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, nhlPeriodLastDay, todayEt: nhlTodayEt },
          "NHL recurring weekly: next period opens Tuesday 6:00 AM ET, skipping advancement",
        );
        continue;
      }

      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, pool.id),
          eq(pickemPicksTable.week, pool.currentWeek),
          eq(pickemPicksTable.result, "pending"),
        ));
      if (Number(pendingCount) > 0) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, pendingCount: Number(pendingCount) },
          "NHL recurring weekly: picks still pending, skipping advancement",
        );
        continue;
      }

      const nhlSeasonType = pool.isPreseason ? 1 : 2;
      const nhlDaySlates = await Promise.all(nhlBounds.espnDates.map(
        (date) => fetchGamesForDateChecked("nhl", date, nhlSeasonType, true),
      ));
      if (nhlDaySlates.some((games) => games === null)) {
        logger.warn(
          { poolId: pool.id, currentWeek: pool.currentWeek, days: nhlBounds.days },
          "NHL recurring weekly: schedule unavailable, skipping advancement",
        );
        continue;
      }
      const nhlWeekendGames = nhlDaySlates.flatMap((games) => games ?? [])
        .filter((game) => game.seasonType === nhlSeasonType
          && nhlBounds.days.includes(formatCalendarDateEt(new Date(game.date))));
      if (nhlWeekendGames.some((game) => !game.isCompleted && !game.isPostponed)) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, days: nhlBounds.days },
          "NHL recurring weekly: unfinished weekend games remain, skipping advancement",
        );
        continue;
      }

      const closingWeekPicks = await db
        .select({
          gameId: pickemPicksTable.gameId,
          gameDate: pickemPicksTable.gameDate,
        })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      const closingPickRows = closingWeekPicks.map((p) => ({
        gameId: p.gameId,
        gameDate: p.gameDate,
      }));
      const {
        deriveNhlPickemWeekendDaysFromPicks,
        lastSundayEtFromWeekendDays,
        upsertNhlPickemWeekTiebreakerActual,
      } = await import("./nhl-pickem-week-tiebreaker");
      const {
        pickNhlWeeklyTiebreakerGame,
        resolveNhlPickemTiebreakerSlate,
      } = await import("./nhl-tiebreaker-standings");
      const pickWeekendDays = deriveNhlPickemWeekendDaysFromPicks(
        closingPickRows,
        nhlBounds.days,
      );
      const closingPickOnlyDays = [...new Set(closingPickRows.map((p) => p.gameDate))].sort();
      const closingSundayEt = lastSundayEtFromWeekendDays(
        closingPickOnlyDays.length > 0 ? closingPickOnlyDays : pickWeekendDays,
      );
      const closingSlate = await resolveNhlPickemTiebreakerSlate(
        [],
        closingPickRows,
        nhlSeasonType,
        pickWeekendDays,
        (d) => fetchGamesForDate("nhl", d, nhlSeasonType),
      );
      const closingTbGame = pickNhlWeeklyTiebreakerGame(closingSlate, closingSundayEt);
      if (closingTbGame?.isCompleted) {
        const closingStats = await fetchNhlTiebreakerStats(closingTbGame.id);
        if (closingStats.shotsOnGoal != null) {
          await upsertNhlPickemWeekTiebreakerActual(
            pool.id,
            pool.currentWeek,
            closingTbGame,
            closingStats.shotsOnGoal,
          );
        }
      }

      const advanced = await db
        .update(poolsTable)
        .set({ currentWeek: pool.currentWeek + 1 })
        .where(and(
          eq(poolsTable.id, pool.id),
          eq(poolsTable.currentWeek, pool.currentWeek),
          eq(poolsTable.sport, "nhl"),
          eq(poolsTable.poolType, "pickem"),
          eq(poolsTable.pickFrequency, "weekly"),
          eq(poolsTable.isRecurring, true),
          eq(poolsTable.isActive, true),
          eq(poolsTable.sandboxMode, false),
        ))
        .returning({ currentWeek: poolsTable.currentWeek });
      if (advanced.length === 0) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek },
          "NHL recurring weekly: pool changed during settlement, skipping advancement",
        );
        continue;
      }
      logger.info(
        {
          poolId: pool.id, previousWeek: pool.currentWeek,
          nextWeek: advanced[0].currentWeek, days: nhlBounds.days,
        },
        "NHL recurring weekly: advanced currentWeek after completed Saturday–Sunday slate",
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "NHL recurring weekly advancement error");
    }
  }

  // Once every pick for the current week is graded (no result = 'pending'),
  // rank players by correct picks, apply the tiebreaker logic from entries if
  // available, assign finishPosition / prizeAmount, and close the pool.
  // This applies to non-recurring MLS and Super League weekly Pick-Ems; their
  // 3-way outcome data uses the same correct/incorrect/postponed result values.
  // Recurring weekly pools are intentionally left open.

  const soccerPickemWeeklyPools = pickemPools.filter(
    (p) => (p.sport === "mls" || p.sport === "superleague") && p.pickFrequency === "weekly" && !p.isRecurring,
  );

  for (const pool of soccerPickemWeeklyPools) {
    try {
      if (isMlsWeeklyPreStart(pool)) continue;
      if (isSuperLeaguePreStart(pool)) continue;
      const sportLabel = pool.sport === "superleague" ? "Super League" : "MLS";
      logger.info({ poolId: pool.id, week: pool.currentWeek }, `${sportLabel} Pick-Ems Weekly auto-closure: checking pool`);

      // 1. Skip if any picks for this week are still pending.
      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ),
        );
      if (Number(pendingCount) > 0) continue;

      // Guard: must have at least one pick this week (pool may not yet be live).
      const [{ totalPicks }] = await db
        .select({ totalPicks: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      if (Number(totalPicks) === 0) continue;

      // Multi-day guard: wait until every game that was part of THIS pool's
      // pick list is final. We query the pool's own pickem_picks records to
      // get the exact game IDs users were offered, then fetch ESPN status for
      // those specific games only. This avoids two failure modes of the old
      // date-range sweep: (a) week-window drift when pool.createdAt is not a
      // Monday, and (b) picking up unrelated league games / exhibitions that
      // share the same calendar week but were never part of this pool.
      const soccerPoolGameRows = await db
        .selectDistinct({ gameId: pickemPicksTable.gameId, gameDate: pickemPicksTable.gameDate })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      // A non-recurring pool represents exactly one calendar week. If it was
      // accidentally left open, later-calendar-week picks can share its
      // currentWeek number. Never merge those picks into the original payout:
      // stop for manual review rather than automatically finalizing an
      // ambiguous result.
      const soccerEarliestPickDate = soccerPoolGameRows.map((r) => r.gameDate).sort()[0] ?? null;
      if (!soccerEarliestPickDate) continue;
      const soccerClosingBounds = pool.sport === "superleague"
        ? getSuperLeagueWeekBoundsEt(soccerEarliestPickDate)
        : getWeekBoundsEt(soccerEarliestPickDate);
      const hasPicksOutsideClosingWeek = soccerPoolGameRows.some(
        ({ gameDate }) => gameDate < soccerClosingBounds.weekStart || gameDate > soccerClosingBounds.weekEnd,
      );
      if (hasPicksOutsideClosingWeek) {
        logger.warn(
          {
            poolId: pool.id,
            week: pool.currentWeek,
            weekStart: soccerClosingBounds.weekStart,
            weekEnd: soccerClosingBounds.weekEnd,
          },
          `${sportLabel} Pick-Ems Weekly auto-closure: skipping — picks span multiple calendar weeks and require manual review`,
        );
        continue;
      }

      // Group game IDs by date so we make one ESPN call per unique date.
      const soccerGameIdsByDate = new Map<string, Set<string>>();
      for (const { gameId, gameDate } of soccerPoolGameRows) {
        const espnDate = gameDate.replace(/-/g, "");
        if (!soccerGameIdsByDate.has(espnDate)) soccerGameIdsByDate.set(espnDate, new Set());
        soccerGameIdsByDate.get(espnDate)!.add(gameId);
      }

      // Calendar guard: MLS closes after Sunday. Super League keeps all Monday
      // fixtures in the current week and does not settle or pay out until Tuesday.
      {
        const mustWaitForNextDay = pool.sport === "superleague"
          ? todayEt <= soccerClosingBounds.weekEnd
          : todayEt < soccerClosingBounds.weekEnd;
        if (mustWaitForNextDay) {
          logger.info(
            { poolId: pool.id, week: pool.currentWeek, soccerWeekEnd: soccerClosingBounds.weekEnd, todayEt },
            `${sportLabel} Pick-Ems Weekly auto-closure: skipping — calendar week not yet ended`,
          );
          continue;
        }
      }

      let soccerHasUnfinished = false;
      if (pool.sport === "superleague") {
        const [sy, sm, sd] = soccerClosingBounds.weekStart.split("-").map(Number);
        const friday = new Date(Date.UTC(sy!, sm! - 1, sd!));
        const superLeagueSlate = await Promise.all(
          Array.from({ length: 4 }, (_, i) =>
            fetchSuperLeagueGamesForDateWithStatus(
              new Date(friday.getTime() + i * 86_400_000).toISOString().slice(0, 10).replace(/-/g, ""),
            ),
          ),
        );
        soccerHasUnfinished = superLeagueSlate.some(({ available }) => !available)
          || superLeagueSlate
            .flatMap(({ games }) => games)
            .some((game) => !game.isCompleted && !game.isPostponed);
      }
      for (const [espnDate, gameIds] of soccerGameIdsByDate) {
        if (soccerHasUnfinished) break;
        const gamesOnDate = pool.sport === "superleague"
          ? await fetchSuperLeagueGamesForDate(espnDate)
          : await fetchGamesForDate("mls", espnDate);
        for (const g of gamesOnDate) {
          if (gameIds.has(g.id) && !g.isCompleted && !g.isPostponed) {
            soccerHasUnfinished = true;
            break;
          }
        }
      }

      if (soccerHasUnfinished) {
        logger.info(
          { poolId: pool.id, week: pool.currentWeek },
          `${sportLabel} Pick-Ems Weekly auto-closure: skipping — unfinished games remain in week schedule`,
        );
        continue;
      }

      // 2. Sum correct picks per user for this week.
      const scoreRows = await db
        .select({ userId: pickemPicksTable.userId, correct: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "correct"),
          ),
        )
        .groupBy(pickemPicksTable.userId);

      // All participating user IDs (include players with 0 correct).
      const allPickUsers = await db
        .selectDistinct({ userId: pickemPicksTable.userId })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      const scoreByUser = new Map<number, number>();
      for (const row of scoreRows) {
        scoreByUser.set(row.userId, Number(row.correct));
      }
      for (const { userId } of allPickUsers) {
        if (!scoreByUser.has(userId)) scoreByUser.set(userId, 0);
      }

      // 3. Fetch tiebreaker actuals (actualPassingYards + actualRushingYards).
      //    MLS pools typically have no nfl_confidence_results row; actualCombined
      //    will be null and tied players become co-winners.
      const actualsRow = await db
        .select({
          actualPassingYards: nflConfidenceResultsTable.actualPassingYards,
          actualRushingYards: nflConfidenceResultsTable.actualRushingYards,
        })
        .from(nflConfidenceResultsTable)
        .where(
          and(
            eq(nflConfidenceResultsTable.poolId, pool.id),
            eq(nflConfidenceResultsTable.week, pool.currentWeek),
          ),
        )
        .limit(1);

      const actualPrimary =
        actualsRow.length > 0 ? actualsRow[0].actualPassingYards : null;
      const actualSecondary =
        actualsRow.length > 0 ? actualsRow[0].actualRushingYards : null;

      // Fetch each user's tiebreaker guess from their entry row.
      const entryTbRows = await db
        .select({
          userId: entriesTable.userId,
          tbPassing: entriesTable.tiebreakerPassingYards,
          tbRushing: entriesTable.tiebreakerRushingYards,
        })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, pool.id));

      const primaryGuessByUser = new Map<number, number | null>();
      const secondaryGuessByUser = new Map<number, number | null>();
      for (const e of entryTbRows) {
        primaryGuessByUser.set(e.userId, e.tbPassing ?? null);
        secondaryGuessByUser.set(e.userId, e.tbRushing ?? null);
      }

      // 4. Group players by correct count.
      const byScore = new Map<number, number[]>();
      for (const [userId, correct] of scoreByUser) {
        if (!byScore.has(correct)) byScore.set(correct, []);
        byScore.get(correct)!.push(userId);
      }
      const sortedScores = [...byScore.keys()].sort((a, b) => b - a);

      // 5. Build finish-position groups using sequential tiebreaker resolution.
      //    MLS pools have no tiebreaker stats; actuals are always null → even split.
      const groups: number[][] = [];
      for (const score of sortedScores) {
        const tiedIds = byScore.get(score)!;
        if (tiedIds.length <= 1) {
          groups.push(tiedIds);
        } else {
          const resolved = resolveSequentialTiebreaker(
            tiedIds, primaryGuessByUser, secondaryGuessByUser, actualPrimary, actualSecondary,
          );
          if (resolved) {
            groups.push([...resolved]);
            const losers = tiedIds.filter((uid) => !resolved.has(uid));
            if (losers.length > 0) groups.push(losers);
          } else {
            groups.push(tiedIds);
          }
        }
      }

      // 6. Write finishPosition and prizeAmount to entries.
      const totalEntries = scoreByUser.size;
      const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
      let placeIndex = 0;

      for (const group of groups) {
        const finishPosition = placeIndex + 1;
        const prize = calcPrize({
          prizeStructure: ps,
          prizeMode: pool.prizeMode,
          entryFee: pool.entryFee,
          prizePot: pool.prizePot,
          totalEntries,
          maxEntries: pool.maxEntries,
          placeIndex,
          coWinners: group.length,
        });

        await db
          .update(entriesTable)
          .set({
            finishPosition,
            prizeAmount: prize,
            ...(finishPosition === 1 ? { finalWinner: true } : {}),
          })
          .where(
            and(
              eq(entriesTable.poolId, pool.id),
              inArray(entriesTable.userId, group),
            ),
          );

        placeIndex += group.length;
      }

      // 7. Determine closureReason: winner's displayName (or username), or
      //    "co_winners" when multiple players share 1st place.
      const firstGroup = groups[0] ?? [];
      let closureReason = "co_winners";
      if (firstGroup.length === 1) {
        const [winnerUser] = await db
          .select({ displayName: usersTable.displayName, username: usersTable.username })
          .from(usersTable)
          .where(eq(usersTable.id, firstGroup[0]))
          .limit(1);
        if (winnerUser) {
          closureReason = winnerUser.displayName ?? winnerUser.username;
        }
      }

      // 8. Close the pool.
      await db
        .update(poolsTable)
        .set({ isActive: false, endedAt: new Date(), closureReason })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        {
          poolId: pool.id,
          week: pool.currentWeek,
          closureReason,
          winnerCount: firstGroup.length,
          totalEntries,
          actualPrimary,
          actualSecondary,
        },
        `${sportLabel} Pick-Ems Weekly auto-closure: all picks graded — pool closed and winner(s) declared`,
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, `${pool.sport === "superleague" ? "Super League" : "MLS"} Pick-Ems Weekly auto-closure error`);
    }
  }

  // ── Super League Pick-Ems Weekly: currentWeek advancement for recurring pools ──
  // Non-recurring SL pools are closed by the shared MLS/Super League weekly closure block above.
  // Recurring pools stay open forever; we advance currentWeek on Tuesday only
  // after the Friday–Monday slate has been fully graded. That keeps Monday's
  // closing fixtures in the same pool week.

  const slRecurringWeeklyPools = pickemPools.filter(
    (p) => p.sport === "superleague" && p.pickFrequency === "weekly" && p.isRecurring,
  );

  for (const pool of slRecurringWeeklyPools) {
    try {
      if (isSuperLeaguePreStart(pool)) continue;
      // Find the latest gameDate stored under the current week number.
      const [latestRow] = await db
        .select({ maxDate: max(pickemPicksTable.gameDate) })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      const latestPickDate = latestRow?.maxDate ?? null;
      if (!latestPickDate) {
        // No picks recorded for the current week number yet — nothing to advance from.
        continue;
      }

      const { weekStart: slWeekStart, weekEnd: slWeekEnd } = getSuperLeagueWeekBoundsEt(latestPickDate);
      if (todayEt <= slWeekEnd) {
        // Monday remains part of the active slate; rollover begins Tuesday.
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, slWeekEnd, todayEt },
          "Super League recurring weekly: calendar week not yet ended, skipping advancement",
        );
        continue;
      }

      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ),
        );
      if (Number(pendingCount) > 0) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, pendingCount: Number(pendingCount) },
          "Super League recurring weekly: picks still pending, skipping advancement",
        );
        continue;
      }

      const currentWeekDates = await db
        .selectDistinct({ gameDate: pickemPicksTable.gameDate })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      if (currentWeekDates.some(({ gameDate }) => gameDate < slWeekStart || gameDate > slWeekEnd)) {
        logger.warn(
          { poolId: pool.id, currentWeek: pool.currentWeek, slWeekStart, slWeekEnd, currentWeekDates },
          "Super League recurring weekly: current week spans multiple Friday–Monday slates; manual review required",
        );
        continue;
      }

      const [sy, sm, sd] = slWeekStart.split("-").map(Number);
      const friday = new Date(Date.UTC(sy!, sm! - 1, sd!));
      const superLeagueSlate = await Promise.all(
        Array.from({ length: 4 }, (_, i) =>
          fetchSuperLeagueGamesForDateWithStatus(
            new Date(friday.getTime() + i * 86_400_000).toISOString().slice(0, 10).replace(/-/g, ""),
          ),
        ),
      );
      const hasUnfinishedGames = superLeagueSlate.some(({ available }) => !available)
        || superLeagueSlate
          .flatMap(({ games }) => games)
          .some((game) => !game.isCompleted && !game.isPostponed);
      if (hasUnfinishedGames) {
        logger.info(
          { poolId: pool.id, currentWeek: pool.currentWeek, slWeekStart, slWeekEnd },
          "Super League recurring weekly: Friday–Monday slate still has unfinished games, skipping advancement",
        );
        continue;
      }

      // The full Friday–Monday slate has passed and grading is complete —
      // advance currentWeek so the next round of submissions gets a fresh bucket.
      await db
        .update(poolsTable)
        .set({ currentWeek: pool.currentWeek + 1 })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        {
          poolId: pool.id,
          previousWeek: pool.currentWeek,
          nextWeek: pool.currentWeek + 1,
          latestPickDate,
          slWeekStart,
          slWeekEnd,
        },
        "Super League recurring weekly: advanced currentWeek after completed Friday–Monday slate",
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "Super League recurring weekly advancement error");
    }
  }

  // ── NBA ATS: auto-grade pending picks (poolType nba_ats is excluded from pickemPools above) ──
  picksGraded += await gradeLiveNbaAtsPickEmPools();

  // ── NBA ATS Weekly: auto-closure for non-recurring pools ──────────────────
  // Mirrors the MLS weekly close block. No tiebreaker for v1 — tied players
  // become co-winners with an even prize split.
  // Recurring nba_ats pools stay open; weekly payouts are recorded in crazy_eights_period_results.
  // NOTE: nba_ats pools are NOT in the main pickemPools list (which only fetches
  // poolType = 'pickem'). We query them separately here.

  // ── NBA ATS recurring weekly settlement ─────────────────────────────────
  // Record weekly payout rows (Fast Break parity) and advance currentWeek.
  await advanceRecurringNbaAtsPools({
    store: {
      listPools: async () => db
        .select()
        .from(poolsTable)
        .where(and(
          eq(poolsTable.sport, "nba"),
          eq(poolsTable.poolType, "nba_ats"),
          eq(poolsTable.isRecurring, true),
          eq(poolsTable.isActive, true),
          eq(poolsTable.sandboxMode, false),
        )),
      countPendingPicks: async (poolId, week) => {
        const [row] = await db
          .select({ pendingCount: count() })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, poolId),
            eq(pickemPicksTable.week, week),
            eq(pickemPicksTable.result, "pending"),
          ));
        return Number(row?.pendingCount ?? 0);
      },
      recordPeriodAndAdvance: async (pool, groups, reason) => {
        if (pool.pickFrequency != null && pool.pickFrequency !== "weekly") return false;
        const [fullPool] = await db.select().from(poolsTable).where(eq(poolsTable.id, pool.id)).limit(1);
        if (!fullPool) return false;
        return recordNbaAtsPeriodAndAdvance(fullPool, groups, reason);
      },
    },
    fetchChecked: fetchGamesForDateChecked,
    now: new Date(),
    log: (level, context, message) => {
      if (level === "warn") logger.warn(context, message);
      else if (level === "error") logger.error(context, message);
      else logger.info(context, message);
    },
  });

  const nbaAtsWeeklyPools = await db
    .select()
    .from(poolsTable)
    .where(
      and(
        eq(poolsTable.poolType, "nba_ats"),
        eq(poolsTable.isActive, true),
        eq(poolsTable.isRecurring, false),
      ),
    );

  for (const pool of nbaAtsWeeklyPools) {
    try {
      logger.info({ poolId: pool.id, week: pool.currentWeek }, "NBA ATS Weekly auto-closure: checking pool");

      // 1. Skip if any picks for this week are still pending.
      const [{ pendingCount }] = await db
        .select({ pendingCount: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
            eq(pickemPicksTable.result, "pending"),
          ),
        );
      if (Number(pendingCount) > 0) continue;

      // Guard: must have at least one pick this week (pool may not yet be live).
      const [{ totalPicks }] = await db
        .select({ totalPicks: count() })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );
      if (Number(totalPicks) === 0) continue;

      // Multi-day guard: every game that was offered this week must be final.
      // Queries the pool's own pick records for game IDs (Fri/Sat/Sun slate).
      const nbaPoolGameRows = await db
        .selectDistinct({ gameId: pickemPicksTable.gameId, gameDate: pickemPicksTable.gameDate })
        .from(pickemPicksTable)
        .where(
          and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.week, pool.currentWeek),
          ),
        );

      const nbaGameIdsByDate = new Map<string, Set<string>>();
      for (const { gameId, gameDate } of nbaPoolGameRows) {
        const espnDate = gameDate.replace(/-/g, "");
        if (!nbaGameIdsByDate.has(espnDate)) nbaGameIdsByDate.set(espnDate, new Set());
        nbaGameIdsByDate.get(espnDate)!.add(gameId);
      }

      // Calendar guard: don't close until the Sunday of this Fri–Sun weekend has passed.
      // IMPORTANT: derive weekEnd from the pool's own schedule (getNbaAtsSlateBounds → Fri–Sun
      // to pool.createdAt / currentWeek) rather than from stored pick gameDates.
      // Sandbox NBA ATS picks are stored with anchor-period dates (e.g. Jan/Feb 2026) set
      // via pick.gameDate from the client — the pick-date approach computes weekEnd from
      // that stale anchor date, sees today (Aug 2026) is not before it, and skips the guard,
      // allowing premature closure within one auto-eliminator cycle.
      {
        const { weekEnd: nbaWeekEndDate } = getNbaAtsSlateBoundsForPool(pool, pool.currentWeek);
        const nbaWeekEnd = formatDateEtDash(nbaWeekEndDate);
        if (todayEt < nbaWeekEnd) {
          logger.info(
            { poolId: pool.id, week: pool.currentWeek, nbaWeekEnd, todayEt },
            "NBA ATS Weekly auto-closure: skipping — calendar week not yet ended",
          );
          continue;
        }
      }

      // Check for unfinished games and resolve combined points on the last weekend game.
      let nbaHasUnfinished = false;
      let nbaTiebreakerLastGame: Awaited<ReturnType<typeof fetchGamesForDate>>[number] | null = null;
      for (const [espnDate, gameIds] of nbaGameIdsByDate) {
        if (nbaHasUnfinished) break;
        const gamesOnDate = await fetchGamesForDate("nba", espnDate);
        for (const g of gamesOnDate) {
          if (!gameIds.has(g.id)) continue;
          if (!g.isCompleted && !g.isPostponed) {
            nbaHasUnfinished = true;
            break;
          }
          if (g.isCompleted && g.homeScore != null && g.awayScore != null) {
            if (
              !nbaTiebreakerLastGame
              || new Date(g.date).getTime() > new Date(nbaTiebreakerLastGame.date).getTime()
            ) {
              nbaTiebreakerLastGame = g;
            }
          }
        }
      }

      if (nbaHasUnfinished) {
        logger.info(
          { poolId: pool.id, week: pool.currentWeek },
          "NBA ATS Weekly auto-closure: skipping — unfinished games remain in weekend schedule",
        );
        continue;
      }

      let actualCombinedPoints: number | null = null;
      if (nbaTiebreakerLastGame) {
        const stats = await fetchNbaTiebreakerStats(nbaTiebreakerLastGame.id);
        actualCombinedPoints =
          stats.totalPoints ??
          ((nbaTiebreakerLastGame.homeScore ?? 0) + (nbaTiebreakerLastGame.awayScore ?? 0));
      }

      // 2. Rank players for the week (correct ATS count + closest combined-points guess).
      const { groups, totalParticipants } = await computeNbaAtsWeeklyLeaderGroups(
        pool.id,
        pool.currentWeek,
        actualCombinedPoints,
      );
      const totalEntries = totalParticipants;
      if (totalEntries === 0) continue;

      // 4. Write finishPosition and prizeAmount to entries.
      const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
      let placeIndex = 0;

      for (const group of groups) {
        const finishPosition = placeIndex + 1;
        const prize = calcPrize({
          prizeStructure: ps,
          prizeMode: pool.prizeMode,
          entryFee: pool.entryFee,
          prizePot: pool.prizePot,
          totalEntries,
          maxEntries: pool.maxEntries,
          placeIndex,
          coWinners: group.length,
        });

        await db
          .update(entriesTable)
          .set({
            finishPosition,
            prizeAmount: prize,
            ...(finishPosition === 1 ? { finalWinner: true } : {}),
          })
          .where(
            and(
              eq(entriesTable.poolId, pool.id),
              inArray(entriesTable.userId, group),
            ),
          );

        placeIndex += group.length;
      }

      // 5. Determine closureReason: winner's displayName (or "co_winners").
      const firstGroup = groups[0] ?? [];
      let closureReason = "co_winners";
      if (firstGroup.length === 1) {
        const [winnerUser] = await db
          .select({ displayName: usersTable.displayName, username: usersTable.username })
          .from(usersTable)
          .where(eq(usersTable.id, firstGroup[0]))
          .limit(1);
        if (winnerUser) closureReason = winnerUser.displayName ?? winnerUser.username;
      }

      // 6. Close the pool.
      await db
        .update(poolsTable)
        .set({ isActive: false, endedAt: new Date(), closureReason })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        {
          poolId: pool.id,
          week: pool.currentWeek,
          closureReason,
          winnerCount: firstGroup.length,
          totalEntries,
        },
        "NBA ATS Weekly auto-closure: all picks graded — pool closed and winner(s) declared",
      );
    } catch (err) {
      logger.error({ poolId: pool.id, err }, "NBA ATS Weekly auto-closure error");
    }
  }

  return { picksGraded };
}

// ---------------------------------------------------------------------------
// Crazy 8's — period resolution helpers
// ---------------------------------------------------------------------------
//
// After all picks in a period are graded, resolveCrazyEightsPeriod() declares
// the winner by writing finalWinner = true on the winning entry.
//
// Tie-break order:
//   1. Outright top scorer              → finalWinner = true
//   2. Tie → primary tiebreaker diff    → closest guess wins
//   3. Still tied → secondary diff      → closest guess wins
//   4. All equal / stats unavailable    → split pot (all tied get finalWinner)
// ---------------------------------------------------------------------------

/**
 * Narrows a tied set of players to the winner(s) using closest-guess logic.
 * `primary` is checked first; `secondary` breaks any remaining tie.
 * Returns the full input set (split pot) when both actuals are null.
 */
function resolveTiebreakerByProximity(
  players: Array<{ userId: number; primary: number | null; secondary: number | null }>,
  actual: { primary: number | null; secondary: number | null },
): number[] {
  if (actual.primary !== null) {
    const withPrimary = players.map((p) => ({
      ...p,
      diff: p.primary != null ? Math.abs(p.primary - actual.primary!) : Infinity,
    }));
    const minDiff = Math.min(...withPrimary.map((p) => p.diff));
    const primaryWinners = withPrimary.filter((p) => p.diff === minDiff);
    if (primaryWinners.length === 1) return [primaryWinners[0].userId];

    if (actual.secondary !== null) {
      const withSecondary = primaryWinners.map((p) => ({
        ...p,
        diff2: p.secondary != null ? Math.abs(p.secondary - actual.secondary!) : Infinity,
      }));
      const minDiff2 = Math.min(...withSecondary.map((p) => p.diff2));
      return withSecondary.filter((p) => p.diff2 === minDiff2).map((p) => p.userId);
    }
    return primaryWinners.map((p) => p.userId);
  }

  if (actual.secondary !== null) {
    const withSecondary = players.map((p) => ({
      ...p,
      diff: p.secondary != null ? Math.abs(p.secondary - actual.secondary!) : Infinity,
    }));
    const minDiff = Math.min(...withSecondary.map((p) => p.diff));
    return withSecondary.filter((p) => p.diff === minDiff).map((p) => p.userId);
  }

  return players.map((p) => p.userId); // both null → split pot
}

/**
 * Iteratively applies a tiebreaker resolver to a tied group, splitting it into
 * ordered sub-groups until no further differentiation is possible.
 *
 * Example: [A, B, C] where resolver picks [B] from the full set, then [A] from
 * the remaining [A, C] → returns [[B], [A], [C]].
 *
 * When the resolver cannot distinguish any players in a remaining sub-group it
 * returns all of them (the split-pot fallback), and iteration stops there.
 */
async function resolveGroupIteratively(
  group: number[],
  resolver: (ids: number[]) => Promise<number[]>,
): Promise<number[][]> {
  const result: number[][] = [];
  let remaining = [...group];
  while (remaining.length > 0) {
    if (remaining.length === 1) {
      result.push(remaining);
      break;
    }
    const frontrunners = await resolver(remaining);
    result.push(frontrunners);
    if (frontrunners.length === remaining.length) break; // tiebreaker exhausted → keep as co-group
    const frontSet = new Set(frontrunners);
    remaining = remaining.filter((id) => !frontSet.has(id));
  }
  return result;
}

/**
 * Writes finishPosition / prizeAmount / finalWinner for every player and then
 * closes the pool.
 *
 * @param groups  Pre-resolved ordered groups. groups[0] = 1st-place players
 *                (may be co-winners). Each subsequent group holds players at
 *                the next finishPosition, with coWinners > 1 only when the
 *                tiebreaker could not differentiate them.
 */
export async function declareCrazyEightsWinners(
  pool: typeof poolsTable.$inferSelect,
  groups: number[][],
  reason: string,
): Promise<void> {
  if (isRecurringNhlOrNbaCrazyEights(pool)) {
    const recorded = await recordCrazyEightsPeriodAndAdvance(pool, groups, reason);
    logger.info(
      { poolId: pool.id, week: pool.currentWeek, reason, recorded, groups: groups.length },
      recorded
        ? "Crazy 8's: recurring period recorded and pool advanced"
        : "Crazy 8's: recurring period was already recorded",
    );
    return;
  }

  const closed = await closeCrazyEightsPool(pool, groups);
  const winnerIds = groups[0] ?? [];

  logger.info(
    { poolId: pool.id, winnerIds, isTie: winnerIds.length > 1, reason, closed, groups: groups.length },
    closed
      ? "Crazy 8's: period winner(s) declared and pool closed"
      : "Crazy 8's: final settlement was already completed or pool remains recurring",
  );
}

/**
 * MLB tiebreaker: total runs (ESPN scores) + total strikeouts (MLB Stats API)
 * for the last completed game of the day.
 */
async function resolveMlbTiebreakerForPeriod(
  poolId: number,
  tiedUserIds: number[],
  lastGame: EspnGame,
  periodDate: string, // YYYY-MM-DD
): Promise<number[]> {
  const actualRuns =
    lastGame.homeScore != null && lastGame.awayScore != null
      ? lastGame.homeScore + lastGame.awayScore
      : null;
  const actualStrikeouts = await fetchSingleGameStrikeouts(lastGame, periodDate);

  if (actualRuns === null && actualStrikeouts === null) {
    logger.warn({ poolId, gameId: lastGame.id }, "Crazy 8's MLB: tiebreaker stats unavailable → split pot");
    return tiedUserIds;
  }

  const entries = await db
    .select({ userId: entriesTable.userId, runs: entriesTable.tiebreakerRuns, so: entriesTable.tiebreakerStrikeouts })
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), inArray(entriesTable.userId, tiedUserIds)));

  return resolveTiebreakerByProximity(
    entries.map((e) => ({ userId: e.userId, primary: e.runs, secondary: e.so })),
    { primary: actualRuns, secondary: actualStrikeouts },
  );
}

/**
 * NHL tiebreaker: combined shots on goal + combined penalty minutes for the
 * last completed game of the weekend (fetched from ESPN boxscore).
 */
async function resolveNhlTiebreakerForPeriod(
  poolId: number,
  tiedUserIds: number[],
  lastGame: EspnGame,
): Promise<number[]> {
  const stats = await fetchNhlTiebreakerStats(lastGame.id);
  if (stats.shotsOnGoal === null && stats.penaltyMinutes === null) {
    logger.warn({ poolId, gameId: lastGame.id }, "Crazy 8's NHL: tiebreaker stats unavailable → split pot");
    return tiedUserIds;
  }

  const entries = await db
    .select({ userId: entriesTable.userId, sog: entriesTable.tiebreakerShotsOnGoal, pim: entriesTable.tiebreakerPenaltyMinutes })
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), inArray(entriesTable.userId, tiedUserIds)));

  return resolveTiebreakerByProximity(
    entries.map((e) => ({ userId: e.userId, primary: e.sog, secondary: e.pim })),
    { primary: stats.shotsOnGoal, secondary: stats.penaltyMinutes },
  );
}

/**
 * NBA tiebreaker: combined total points + combined three-pointers made for the
 * last completed game of the weekend (fetched from ESPN boxscore).
 */
async function resolveNbaTiebreakerForPeriod(
  poolId: number,
  tiedUserIds: number[],
  lastGame: EspnGame,
): Promise<number[]> {
  const stats = await fetchNbaTiebreakerStats(lastGame.id);
  // Fall back to the already-fetched scoreboard scores for total points if the
  // summary endpoint didn't return them.
  const actualPoints =
    stats.totalPoints ??
    (lastGame.homeScore != null && lastGame.awayScore != null
      ? lastGame.homeScore + lastGame.awayScore
      : null);

  if (actualPoints === null && stats.threePointersMade === null) {
    logger.warn({ poolId, gameId: lastGame.id }, "Crazy 8's NBA: tiebreaker stats unavailable → split pot");
    return tiedUserIds;
  }

  const entries = await db
    .select({ userId: entriesTable.userId, pts: entriesTable.tiebreakerPoints, threes: entriesTable.tiebreakerThrees })
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), inArray(entriesTable.userId, tiedUserIds)));

  return resolveTiebreakerByProximity(
    entries.map((e) => ({ userId: e.userId, primary: e.pts, secondary: e.threes })),
    { primary: actualPoints, secondary: stats.threePointersMade },
  );
}

/**
 * After grading completes for a period, declares winner(s) and writes
 * finalWinner = true. Safe to call every poll cycle — idempotent.
 *
 * @param pool         Active crazy_8s pool.
 * @param periodDates  YYYY-MM-DD date(s) for this period.
 *                     MLB: single day [dateEt]
 *                     NHL: weekend pair [satDate, sunDate]
 * @param periodGames  Pre-fetched EspnGames for these dates.
 */
function recurringCrazyEightsPromotionDeferred(
  pool: typeof poolsTable.$inferSelect,
  periodDates: string[],
  now = new Date(),
): boolean {
  if (!isRecurringNhlOrNbaCrazyEights(pool) || periodDates.length === 0) return false;
  const periodLastDay = periodDates.reduce((a, b) => (a > b ? a : b));
  return !isPlatformPromotionAllowedAfterPeriodEnd(periodLastDay, now);
}

export async function resolveCrazyEightsPeriod(
  pool: typeof poolsTable.$inferSelect,
  periodDates: string[],
  periodGames: EspnGame[],
): Promise<void> {
  if (isMlbWeeklyPreStart(pool)) return;
  // Recurring periods remain active. The manual End Recurring action and the
  // automatic MLB season boundary both flip isRecurring to false; this same
  // resolver then settles and closes that final in-progress period.
  if (pool.sport === "mlb" && pool.isRecurring) return;
  const inRecurringScope = isRecurringNhlOrNbaCrazyEights(pool);

  let hasPeriodResult = false;
  if (inRecurringScope) {
    const existingPeriod = await db
      .select({ id: crazyEightsPeriodResultsTable.id })
      .from(crazyEightsPeriodResultsTable)
      .where(and(
        eq(crazyEightsPeriodResultsTable.poolId, pool.id),
        eq(crazyEightsPeriodResultsTable.week, pool.currentWeek),
      ))
      .limit(1);
    hasPeriodResult = existingPeriod.length > 0;
  }
  if (isCrazyEightsPeriodAlreadyResolved({
    inRecurringScope,
    hasPeriodResult,
    hasLegacyWinner: false,
  })) return;

  // A weekly MLB High Heat pool must be resolved against the entire Mon–Sun
  // period. This guard prevents any caller from accidentally closing it from
  // a single day's grading pass.
  if (pool.sport === "mlb" && pool.pickFrequency === "weekly" && periodDates.length < 7) {
    logger.info(
      { poolId: pool.id, periodDates },
      "Crazy 8's: skipping weekly MLB resolution for an incomplete period",
    );
    return;
  }

  // 1. Any picks submitted for this period?
  const [{ total }] = await db
    .select({ total: count() })
    .from(pickemPicksTable)
    .where(and(eq(pickemPicksTable.poolId, pool.id), inArray(pickemPicksTable.gameDate, periodDates)));
  if (
    total === 0
    && !inRecurringScope
    && !pool.isRecurring
    && !pool.sandboxMode
    && (pool.sport === "nhl" || pool.sport === "nba")
  ) {
    const [previousPeriod] = await db
      .select({ week: crazyEightsPeriodResultsTable.week, groups: crazyEightsPeriodResultsTable.groups })
      .from(crazyEightsPeriodResultsTable)
      .where(and(
        eq(crazyEightsPeriodResultsTable.poolId, pool.id),
        eq(crazyEightsPeriodResultsTable.week, pool.currentWeek - 1),
      ))
      .limit(1);
    if (previousPeriod) {
      await declareCrazyEightsWinners(
        pool,
        previousPeriod.groups.map((group) => group.userIds),
        `manual end after completed week ${previousPeriod.week}`,
      );
      return;
    }
  }
  if (periodGames.length === 0) {
    logger.warn(
      { poolId: pool.id, sport: pool.sport, periodDates },
      "Crazy 8's: skipping resolution — period schedule is unavailable",
    );
    return;
  }
  const hasUnfinished = periodGames.some((g) => !g.isCompleted && !g.isPostponed);
  if (total === 0) {
    if (shouldRecordEmptyCrazyEightsPeriod({
      inRecurringScope,
      totalPicks: total,
      scheduleAvailable: true,
      hasUnfinishedGames: hasUnfinished,
    })) {
      if (recurringCrazyEightsPromotionDeferred(pool, periodDates)) return;
      await recordCrazyEightsPeriodAndAdvance(pool, [], "no picks");
    }
    return;
  }

  // 2. All picks graded? (no pending = grading cycle finished)
  const [{ pending }] = await db
    .select({ pending: count() })
    .from(pickemPicksTable)
    .where(and(
      eq(pickemPicksTable.poolId, pool.id),
      inArray(pickemPicksTable.gameDate, periodDates),
      eq(pickemPicksTable.result, "pending"),
    ));
  if (pending > 0) return;

  // 2a. Full-period guard: all scheduled games for this period must be complete
  //     or postponed before we resolve — even if all submitted picks are already
  //     graded. This prevents premature closure when a live game has no picks yet.
  //     MLB: single-day check. NHL: Sat+Sun weekend check (all games in both days).
  if (hasUnfinished) {
    logger.info(
      { poolId: pool.id, sport: pool.sport, periodDates },
      "Crazy 8's: skipping resolution — unfinished games remain in period schedule",
    );
    return;
  }

  // 3. Idempotency: already resolved for this period?
  if (!inRecurringScope) {
    const alreadyResolved = await db
      .selectDistinct({ userId: pickemPicksTable.userId })
      .from(pickemPicksTable)
      .innerJoin(
        entriesTable,
        and(
          eq(entriesTable.userId, pickemPicksTable.userId),
          eq(entriesTable.poolId, pool.id),
          eq(entriesTable.finalWinner, true),
        ),
      )
      .where(and(eq(pickemPicksTable.poolId, pool.id), inArray(pickemPicksTable.gameDate, periodDates)))
      .limit(1);
    if (isCrazyEightsPeriodAlreadyResolved({
      inRecurringScope,
      hasPeriodResult: false,
      hasLegacyWinner: alreadyResolved.length > 0,
    })) return;
  }

  // 4. Compute per-user confidence-point totals in JS (avoids sql`` dependency)
  const allPicks = await db
    .select({
      userId: pickemPicksTable.userId,
      cp: pickemPicksTable.confidencePoints,
      lockedDecimalOdds: pickemPicksTable.lockedDecimalOdds,
      result: pickemPicksTable.result,
    })
    .from(pickemPicksTable)
    .where(and(eq(pickemPicksTable.poolId, pool.id), inArray(pickemPicksTable.gameDate, periodDates)));

  const scoreByUser = new Map<number, number>();
  const poolType = pool.poolType as string;
  for (const pick of allPicks) {
    if (!scoreByUser.has(pick.userId)) scoreByUser.set(pick.userId, 0);
    const pts = crazyEightsCorrectPickPoints(poolType, {
      confidencePoints: pick.cp,
      lockedDecimalOdds: pick.lockedDecimalOdds,
      result: pick.result,
    });
    if (pts > 0) {
      scoreByUser.set(pick.userId, scoreByUser.get(pick.userId)! + pts);
    }
  }
  if (scoreByUser.size === 0) return;

  // 5. Build all score groups, sorted desc by score. Each group is players who
  //    share the same raw confidence-point total.
  const uniqueScores = [...new Set(scoreByUser.values())].sort((a, b) => b - a);
  const scoreGroups: number[][] = uniqueScores.map((score) =>
    [...scoreByUser.entries()].filter(([, s]) => s === score).map(([uid]) => uid),
  );

  // 6. If no group has more than one player, no tiebreaking needed at any position.
  const anyTied = scoreGroups.some((g) => g.length > 1);
  if (!anyTied) {
    if (recurringCrazyEightsPromotionDeferred(pool, periodDates)) return;
    await declareCrazyEightsWinners(pool, scoreGroups, "outright winner");
    return;
  }

  if (isFastBreakMultiplierPool(pool)) {
    if (recurringCrazyEightsPromotionDeferred(pool, periodDates)) return;
    const topGroup = scoreGroups[0] ?? [];
    const reason = topGroup.length > 1 ? "split-pot: exact multiplier total tie" : "outright winner";
    await declareCrazyEightsWinners(pool, scoreGroups, reason);
    return;
  }

  // 7. At least one tied group exists. We need the reference game for tiebreaking.
  const completedGames = periodGames
    .filter((g) => g.isCompleted && g.homeScore != null && g.awayScore != null)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  let lastGame: EspnGame | undefined = completedGames.at(-1);
  if (pool.sport === "nhl") {
    const {
      deriveNhlPickemWeekendDaysFromPicks,
      lastSundayEtFromWeekendDays,
      resolveNhlWeeklyTiebreakerActuals,
    } = await import("./nhl-pickem-week-tiebreaker");
    const periodPickRows = await db
      .select({
        gameId: pickemPicksTable.gameId,
        gameDate: pickemPicksTable.gameDate,
      })
      .from(pickemPicksTable)
      .where(and(eq(pickemPicksTable.poolId, pool.id), inArray(pickemPicksTable.gameDate, periodDates)));
    const sortedPeriodDates = [...periodDates].sort();
    const anchorDays = deriveNhlPickemWeekendDaysFromPicks(
      periodPickRows,
      getNhlWeekBounds(pool.createdAt, pool.currentWeek, pool.initialPeriodStart).days,
    );
    const sundayEt = lastSundayEtFromWeekendDays(sortedPeriodDates);
    const tbResolved = await resolveNhlWeeklyTiebreakerActuals({
      poolId: pool.id,
      weekNumber: pool.currentWeek,
      sandboxMode: !!pool.sandboxMode,
      isPreseason: !!pool.isPreseason,
      currentWeek: pool.currentWeek,
      viewingPastWeek: false,
      anchorDays,
      pickRows: periodPickRows,
      slateGames: periodGames,
      sundayEtFallback: sundayEt ?? sortedPeriodDates.at(-1) ?? null,
    });
    if (tbResolved.tiebreakerGame) {
      lastGame = tbResolved.tiebreakerGame;
    }
  }

  if (!lastGame) {
    // No completed game to use as a reference — split all tied groups.
    if (recurringCrazyEightsPromotionDeferred(pool, periodDates)) return;
    await declareCrazyEightsWinners(pool, scoreGroups, "split-pot: no completed tiebreaker game");
    return;
  }

  // 8. Build a sport-specific resolver closure used for EVERY tied group.
  const resolver = (ids: number[]): Promise<number[]> => {
    if (pool.sport === "nhl") return resolveNhlTiebreakerForPeriod(pool.id, ids, lastGame);
    if (pool.sport === "nba") return resolveNbaTiebreakerForPeriod(pool.id, ids, lastGame);
    return resolveMlbTiebreakerForPeriod(pool.id, ids, lastGame, periodDates[0]);
  };

  // 9. Apply the tiebreaker to every tied group at every position, not just the
  //    top scorers. resolveGroupIteratively repeatedly calls the resolver on the
  //    remaining players until only solo survivors or an irresolvable co-group
  //    remain — turning one split group into ordered sub-groups where possible.
  const resolvedGroups: number[][] = [];
  for (const group of scoreGroups) {
    if (group.length === 1) {
      resolvedGroups.push(group);
    } else {
      logger.info(
        { poolId: pool.id, tiedUserIds: group, score: scoreByUser.get(group[0]) },
        "Crazy 8's: tied group detected — resolving tiebreaker",
      );
      const subGroups = await resolveGroupIteratively(group, resolver);
      resolvedGroups.push(...subGroups);
    }
  }

  // 10. Determine the overall resolution reason from the top group's outcome.
  const topGroup = resolvedGroups[0];
  const reason = topGroup.length > 1 ? "split-pot: tiebreaker exhausted" : "tiebreaker resolved";

  if (recurringCrazyEightsPromotionDeferred(pool, periodDates)) return;
  await declareCrazyEightsWinners(pool, resolvedGroups, reason);
}

// ---------------------------------------------------------------------------
// Crazy 8's auto-grading (MLB daily + NHL weekend confidence-pick pools)
// ---------------------------------------------------------------------------
//
// Grades pickemPicksTable rows for poolType = "crazy_8s":
//  - Compare pickedTeamId against the ESPN winning teamId
//  - Mark "correct" / "incorrect" / "postponed"
//  - After grading, call resolveCrazyEightsPeriod() to auto-declare winner
//  - No elimination — Crazy 8's is a scoring game, not a survival game
// ---------------------------------------------------------------------------

function offsetEtDate(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function dateRangeInclusive(start: string, end: string): string[] {
  const dates: string[] = [];
  const [year, month, day] = start.split("-").map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, day));
  const endMs = Date.parse(`${end}T00:00:00Z`);

  while (cursor.getTime() <= endMs) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/**
 * Grade MLB Crazy 8s picks for the supplied ET date range.
 *
 * Weekly High Heat pools use this for the full Monday–Sunday period before
 * resolution. Daily pools use it for the rolling yesterday/today pass.
 */
async function gradeMlbCrazyEightsPicks(
  pool: typeof poolsTable.$inferSelect,
  games: EspnGame[],
  periodDates: string[],
): Promise<number> {
  if (periodDates.length === 0) return 0;

  const periodDateSet = new Set(periodDates);
  const winnerByGameId = new Map<string, string>();
  const postponedIds: string[] = [];

  for (const game of games) {
    const gameDate = formatDateEtDash(new Date(game.date));
    if (!periodDateSet.has(gameDate)) continue;
    if (game.isPostponed) {
      postponedIds.push(game.id);
      continue;
    }
    if (game.isCompleted && game.homeScore != null && game.awayScore != null && game.homeScore !== game.awayScore) {
      winnerByGameId.set(game.id, game.homeScore > game.awayScore ? game.homeTeam.id : game.awayTeam.id);
    }
  }

  let picksGraded = 0;
  for (const [gameId, winningTeamId] of winnerByGameId) {
    const gamePicks = await db
      .select()
      .from(pickemPicksTable)
      .where(and(
        eq(pickemPicksTable.poolId, pool.id),
        eq(pickemPicksTable.gameId, gameId),
        inArray(pickemPicksTable.gameDate, periodDates),
        eq(pickemPicksTable.result, "pending"),
      ));

    for (const pick of gamePicks) {
      const result: "correct" | "incorrect" = pick.pickedTeamId === winningTeamId ? "correct" : "incorrect";
      await db.update(pickemPicksTable)
        .set({ result, updatedAt: new Date() })
        .where(eq(pickemPicksTable.id, pick.id));
      picksGraded++;
      logger.info(
        { poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, winningTeamId, result },
        "Crazy 8's: auto-graded pick",
      );
    }
  }

  for (const gameId of postponedIds) {
    const updated = await db
      .update(pickemPicksTable)
      .set({ result: "postponed", updatedAt: new Date() })
      .where(and(
        eq(pickemPicksTable.poolId, pool.id),
        eq(pickemPicksTable.gameId, gameId),
        inArray(pickemPicksTable.gameDate, periodDates),
        eq(pickemPicksTable.result, "pending"),
      ))
      .returning({ id: pickemPicksTable.id });
    if (updated.length > 0) {
      logger.info({ poolId: pool.id, gameId, count: updated.length }, "Crazy 8's: marked picks as postponed");
    }
  }

  return picksGraded;
}

export async function processCrazyEightsResults(): Promise<{
  picksGraded: number;
}> {
  let picksGraded = 0;

  const crazyPools = await db
    .select()
    .from(poolsTable)
    .where(and(
      inArray(poolsTable.poolType, ["crazy_8s", "fast_break_multiplier"]),
      eq(poolsTable.isActive, true),
    ));

  if (crazyPools.length === 0) return { picksGraded };

  const mlbPools = crazyPools.filter((p) => p.sport !== "nhl" && p.sport !== "nba");
  const nhlPools = crazyPools.filter((p) => p.sport === "nhl");
  const nbaPools = crazyPools.filter((p) => p.sport === "nba");

  // ── MLB ────────────────────────────────────────────────────────────────────
  if (mlbPools.length > 0) {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const todayEspn = formatDateEt(now);
    const todayEt = getTodayEtDate();
    const yesterdayEspn = formatDateEt(yesterday);
    const yesterdayEt = formatDateEtDash(yesterday);

    const [todayGames, yesterdayGames] = await Promise.all([
      fetchGamesForDate("mlb", todayEspn),
      fetchGamesForDate("mlb", yesterdayEspn),
    ]);

    const weeklyMlbPools = mlbPools.filter((pool) => pool.pickFrequency === "weekly");
    const currentWeek = weeklyMlbPools.length > 0 ? getWeekBoundsEt(todayEt) : null;
    const isCurrentWeekComplete = currentWeek != null && todayEt === currentWeek.weekEnd;
    const weeklyStart = currentWeek == null
      ? null
      : isCurrentWeekComplete
        ? currentWeek.weekStart
        : offsetEtDate(currentWeek.weekStart, -7);
    const weeklyEnd = currentWeek == null
      ? null
      : isCurrentWeekComplete
        ? currentWeek.weekEnd
        : offsetEtDate(currentWeek.weekEnd, -7);
    const weeklyDates = weeklyStart != null && weeklyEnd != null
      ? dateRangeInclusive(weeklyStart, weeklyEnd)
      : [];
    const weeklyGames = weeklyDates.length === 7
      ? await fetchMlbWeekGames(weeklyDates.map((date) => date.replace(/-/g, "")))
      : [];

    for (const pool of mlbPools) {
      if (isMlbWeeklyPreStart(pool)) continue;

      const dailyDates = [yesterdayEt, todayEt];
      picksGraded += await gradeMlbCrazyEightsPicks(pool, [...yesterdayGames, ...todayGames], dailyDates);

      if (pool.isRecurring && pool.pickFrequency === "weekly") {
        // Re-grade the complete period as a catch-up pass, then resolve only
        // after all seven calendar days have been included.
        picksGraded += await gradeMlbCrazyEightsPicks(pool, weeklyGames, weeklyDates);
        await resolveCrazyEightsPeriod(pool, weeklyDates, weeklyGames);
        continue;
      }

      if (pool.isRecurring) continue;

      // End Recurring and the automatic season boundary both settle the pool's
      // actual latest picked period. This remains correct after scheduler/API
      // downtime instead of guessing from today's calendar.
      const [{ latestPickDate }] = await db
        .select({ latestPickDate: max(pickemPicksTable.gameDate) })
        .from(pickemPicksTable)
        .where(eq(pickemPicksTable.poolId, pool.id));
      if (!latestPickDate) continue;

      if (pool.pickFrequency === "weekly") {
        const period = getWeekBoundsEt(latestPickDate);
        const periodDates = dateRangeInclusive(period.weekStart, period.weekEnd);
        const periodGames = await fetchMlbWeekGamesChecked(periodDates.map((date) => date.replace(/-/g, "")));
        if (periodGames === null) continue;
        picksGraded += await gradeMlbCrazyEightsPicks(pool, periodGames, periodDates);
        await resolveCrazyEightsPeriod(pool, periodDates, periodGames);
      } else {
        const periodGames = await fetchGamesForDateChecked("mlb", latestPickDate.replace(/-/g, ""), 2, true);
        if (periodGames === null) continue;
        picksGraded += await gradeMlbCrazyEightsPicks(pool, periodGames, [latestPickDate]);
        await resolveCrazyEightsPeriod(pool, [latestPickDate], periodGames);
      }
    }
  }

  // ── NHL ────────────────────────────────────────────────────────────────────
  for (const pool of nhlPools) {
    const anchor = pool.sandboxMode ? NHL_SANDBOX_ANCHOR : pool.createdAt;
    const { days, espnDates } = getNhlWeekBounds(
      anchor,
      pool.currentWeek,
      pool.sandboxMode ? null : pool.initialPeriodStart,
    );
    const satDate = days[0];
    const sunDate = days[1];
    const satEspn = espnDates[0];
    const sunEspn = espnDates[1];
    const periodDates = [satDate, sunDate];

    const [satGames, sunGames] = await Promise.all([
      fetchGamesForDate("nhl", satEspn, pool.isPreseason ? 1 : 2),
      fetchGamesForDate("nhl", sunEspn, pool.isPreseason ? 1 : 2),
    ]);
    const allNhlGames = [...satGames, ...sunGames];

    const winnerByGameId = new Map<string, string>();
    const postponedIds: string[] = [];
    for (const game of allNhlGames) {
      if (game.isPostponed) {
        postponedIds.push(game.id);
        continue;
      }
      if (game.isCompleted && game.homeScore != null && game.awayScore != null && game.homeScore !== game.awayScore) {
        const winningTeamId = game.homeScore > game.awayScore ? game.homeTeam.id : game.awayTeam.id;
        winnerByGameId.set(game.id, winningTeamId);
        logger.info(
          { gameId: game.id, winner: winningTeamId, score: `${game.awayTeam.abbreviation} ${game.awayScore} @ ${game.homeTeam.abbreviation} ${game.homeScore}` },
          "Crazy 8's NHL: completed game found",
        );
      }
    }

    // Grade picks
    for (const [gameId, winningTeamId] of winnerByGameId) {
      const gamePicks = await db
        .select()
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, pool.id),
          eq(pickemPicksTable.gameId, gameId),
          inArray(pickemPicksTable.gameDate, periodDates),
          eq(pickemPicksTable.result, "pending"),
        ));
      for (const pick of gamePicks) {
        const result: "correct" | "incorrect" = pick.pickedTeamId === winningTeamId ? "correct" : "incorrect";
        await db.update(pickemPicksTable).set({ result, updatedAt: new Date() }).where(eq(pickemPicksTable.id, pick.id));
        picksGraded++;
        logger.info({ poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, winningTeamId, result }, "Crazy 8's NHL: auto-graded pick");
      }
    }
    for (const gameId of postponedIds) {
      const updated = await db
        .update(pickemPicksTable)
        .set({ result: "postponed", updatedAt: new Date() })
        .where(and(
          eq(pickemPicksTable.poolId, pool.id),
          eq(pickemPicksTable.gameId, gameId),
          eq(pickemPicksTable.result, "pending"),
        ))
        .returning({ id: pickemPicksTable.id });
      if (updated.length > 0) logger.info({ poolId: pool.id, gameId, count: updated.length }, "Crazy 8's NHL: marked picks as postponed");
    }

    // Resolve the full Sat+Sun weekend as one period
    await resolveCrazyEightsPeriod(pool, periodDates, allNhlGames);
  }

  // ── NBA ────────────────────────────────────────────────────────────────────
  // Fri+Sat+Sun weekend window (3 days vs NHL's 2). Same grade → postpone →
  // resolve flow; resolveCrazyEightsPeriod's full-period guard ensures all
  // three days' games are complete/postponed before the period resolves.
  for (const pool of nbaPools) {
    const anchor = pool.sandboxMode ? NBA_SANDBOX_ANCHOR : pool.createdAt;
    const { days, espnDates } = getNbaWeekendBounds(anchor, pool.currentWeek);
    const periodDates = days; // [friDate, satDate, sunDate]

    const gameArrays = await Promise.all(espnDates.map((d) => fetchGamesForDate("nba", d)));
    const allNbaGames = gameArrays.flat();

    const winnerByGameId = new Map<string, string>();
    const postponedIds: string[] = [];
    for (const game of allNbaGames) {
      if (game.isPostponed) {
        postponedIds.push(game.id);
        continue;
      }
      if (game.isCompleted && game.homeScore != null && game.awayScore != null && game.homeScore !== game.awayScore) {
        const winningTeamId = game.homeScore > game.awayScore ? game.homeTeam.id : game.awayTeam.id;
        winnerByGameId.set(game.id, winningTeamId);
        logger.info(
          { gameId: game.id, winner: winningTeamId, score: `${game.awayTeam.abbreviation} ${game.awayScore} @ ${game.homeTeam.abbreviation} ${game.homeScore}` },
          "Crazy 8's NBA: completed game found",
        );
      }
    }

    // Grade picks
    for (const [gameId, winningTeamId] of winnerByGameId) {
      const gamePicks = await db
        .select()
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, pool.id),
          eq(pickemPicksTable.gameId, gameId),
          inArray(pickemPicksTable.gameDate, periodDates),
          eq(pickemPicksTable.result, "pending"),
        ));
      for (const pick of gamePicks) {
        const result: "correct" | "incorrect" = pick.pickedTeamId === winningTeamId ? "correct" : "incorrect";
        await db.update(pickemPicksTable).set({ result, updatedAt: new Date() }).where(eq(pickemPicksTable.id, pick.id));
        picksGraded++;
        logger.info({ poolId: pool.id, userId: pick.userId, gameId, pickedTeamId: pick.pickedTeamId, winningTeamId, result }, "Crazy 8's NBA: auto-graded pick");
      }
    }
    for (const gameId of postponedIds) {
      const updated = await db
        .update(pickemPicksTable)
        .set({ result: "postponed", updatedAt: new Date() })
        .where(and(
          eq(pickemPicksTable.poolId, pool.id),
          eq(pickemPicksTable.gameId, gameId),
          eq(pickemPicksTable.result, "pending"),
        ))
        .returning({ id: pickemPicksTable.id });
      if (updated.length > 0) logger.info({ poolId: pool.id, gameId, count: updated.length }, "Crazy 8's NBA: marked picks as postponed");
    }

    // Resolve the full Fri+Sat+Sun weekend as one period
    await resolveCrazyEightsPeriod(pool, periodDates, allNbaGames);
  }

  return { picksGraded };
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

/**
 * Advances live NFL pools after ESPN reports every game in the active week as
 * final and the preceding grading passes have resolved every submitted pick.
 *
 * Preseason and regular-season pools use separate terminal week limits.
 * Sandbox/replay pools retain their existing commissioner-controlled behavior.
 */
export async function advanceCompletedNflPools(): Promise<number> {
  const nflPools = await db
    .select({
      id: poolsTable.id,
      currentWeek: poolsTable.currentWeek,
      season: poolsTable.season,
      poolType: poolsTable.poolType,
      isPreseason: poolsTable.isPreseason,
    })
    .from(poolsTable)
    .where(
      and(
        eq(poolsTable.sport, "nfl"),
        inArray(poolsTable.poolType, ["season", "nfl_confidence", "pickem_season"]),
        eq(poolsTable.isActive, true),
        eq(poolsTable.sandboxMode, false),
      ),
    );

  let advanced = 0;

  for (const pool of nflPools) {
    const seasonType = pool.isPreseason ? 1 : 2;
    const terminalWeek = pool.isPreseason ? NFL_PRESEASON_TOTAL_WEEKS : NFL_TOTAL_WEEKS;
    const expectedSeason = pool.season ?? new Date().getFullYear();

    try {
      const games = await fetchNflGamesByWeek(
        pool.currentWeek,
        expectedSeason,
        seasonType,
      );
      const survivorCanAdvance =
        pool.poolType === "season" &&
        pool.currentWeek < terminalWeek &&
        isCompleteNflSurvivorSlate(games, {
          expectedSeason,
          expectedSeasonType: seasonType,
          expectedWeek: pool.currentWeek,
        });
      const standardDecision = pool.poolType === "season"
        ? null
        : evaluateNflAutoAdvanceSlate({
            games,
            currentWeek: pool.currentWeek,
            expectedSeason,
            expectedSeasonType: seasonType,
            terminalWeek,
          });
      if (!survivorCanAdvance && standardDecision?.canAdvance !== true) {
        const isTerminal = pool.currentWeek >= terminalWeek;
        if (!isTerminal) {
          logger.info(
            {
              poolId: pool.id,
              week: pool.currentWeek,
              season: expectedSeason,
              seasonType,
              reason: standardDecision && !standardDecision.canAdvance
                ? standardDecision.reason
                : "incomplete-survivor-slate",
            },
            "NFL auto-advance: skipping — ESPN slate is not safely complete",
          );
        }
        continue;
      }

      const pendingPickTable = pool.poolType === "season" ? picksTable : pickemPicksTable;
      const [stillPending] = await db
        .select({ id: pendingPickTable.id })
        .from(pendingPickTable)
        .where(
          and(
            eq(pendingPickTable.poolId, pool.id),
            eq(pendingPickTable.week, pool.currentWeek),
            eq(pendingPickTable.result, "pending"),
          ),
        )
        .limit(1);
      if (stillPending) {
        logger.info(
          { poolId: pool.id, week: pool.currentWeek, poolType: pool.poolType },
          "NFL auto-advance: skipping — grading still has pending picks",
        );
        continue;
      }

      if (pool.poolType === "season") {
        const [finalizedWeek] = await db
          .select({ id: weekResultsTable.id })
          .from(weekResultsTable)
          .where(and(
            eq(weekResultsTable.poolId, pool.id),
            eq(weekResultsTable.week, pool.currentWeek),
          ))
          .limit(1);
        if (!finalizedWeek) {
          logger.info(
            { poolId: pool.id, week: pool.currentWeek },
            "NFL Survivor auto-advance: skipping — week settlement is not finalized",
          );
          continue;
        }
      }

      if (nflPlatformPromotionDeferred(pool, games)) {
        const periodLastDay = periodLastDayEtFromGameStartIsos(games.map((g) => g.date));
        logger.info(
          { poolId: pool.id, week: pool.currentWeek, periodLastDay },
          "NFL auto-advance: next week opens Tuesday 6:00 AM ET, skipping advancement",
        );
        continue;
      }

      // Compare-and-set keeps this idempotent if a slow scheduler poll overlaps
      // another process or a commissioner uses the manual week-control endpoint.
      const updated = await db
        .update(poolsTable)
        .set({ currentWeek: pool.currentWeek + 1 })
        .where(
          and(
            eq(poolsTable.id, pool.id),
            eq(poolsTable.currentWeek, pool.currentWeek),
            eq(poolsTable.sport, "nfl"),
            eq(poolsTable.poolType, pool.poolType),
            pool.season == null
              ? isNull(poolsTable.season)
              : eq(poolsTable.season, pool.season),
            eq(poolsTable.isPreseason, pool.isPreseason),
            eq(poolsTable.isActive, true),
            eq(poolsTable.sandboxMode, false),
          ),
        )
        .returning({ currentWeek: poolsTable.currentWeek });

      if (updated.length > 0) {
        advanced++;
        logger.info(
          {
            poolId: pool.id,
            previousWeek: pool.currentWeek,
            nextWeek: updated[0].currentWeek,
            season: expectedSeason,
            seasonType,
          },
          "NFL auto-advance: active week fully graded and final — advanced to next week",
        );
      }
    } catch (err) {
      logger.error(
        { poolId: pool.id, week: pool.currentWeek, seasonType, err },
        "NFL auto-advance: ESPN check or pool update failed",
      );
    }
  }

  return advanced;
}

/** @deprecated Use advanceCompletedNflPools. Kept for compatibility with callers/tests. */
export const advanceCompletedNflPreseasonPools = advanceCompletedNflPools;

// ---------------------------------------------------------------------------
// WC Bracket grader — handles STATUS_FINAL, STATUS_FINAL_AET, STATUS_FINAL_PEN
// ---------------------------------------------------------------------------

export async function processWcBracketResults(): Promise<{ picksGraded: number }> {
  let picksGraded = 0;

  const wcBracketPools = await db
    .select({
      id: poolsTable.id,
      prizeStructure: poolsTable.prizeStructure,
      prizeMode: poolsTable.prizeMode,
      entryFee: poolsTable.entryFee,
      prizePot: poolsTable.prizePot,
      maxEntries: poolsTable.maxEntries,
    })
    .from(poolsTable)
    .where(and(eq(poolsTable.poolType, "wc_bracket"), eq(poolsTable.isActive, true)));

  if (wcBracketPools.length === 0) return { picksGraded };

  const matches = await fetchWcBracketMatches();
  const completedMatches = matches.filter(
    (m) => m.isCompleted && m.winner !== null && WIN_TYPE_MAP[m.statusName] !== undefined,
  );

  if (completedMatches.length === 0) return { picksGraded };

  for (const pool of wcBracketPools) {
    for (const match of completedMatches) {
      const winner = match.winner!;
      const winType = WIN_TYPE_MAP[match.statusName] ?? "normal";

      // Upsert result row (idempotent)
      await db
        .insert(wcBracketResultsTable)
        .values({
          poolId: pool.id,
          espnEventId: match.espnEventId,
          round: match.round,
          matchSlot: match.matchSlot,
          team1: match.team1,
          team2: match.team2,
          winner,
          winType,
          matchDate: new Date(match.matchDate),
          gradedAt: new Date(),
        })
        .onConflictDoNothing();

      // Grade all pending (is_correct IS NULL) picks for this match
      const pendingPicks = await db
        .select()
        .from(wcBracketPicksTable)
        .where(
          and(
            eq(wcBracketPicksTable.poolId, pool.id),
            eq(wcBracketPicksTable.espnEventId, match.espnEventId),
            isNull(wcBracketPicksTable.isCorrect),
          ),
        );

      for (const pick of pendingPicks) {
        const isCorrect = pick.pickedTeam === winner;
        await db
          .update(wcBracketPicksTable)
          .set({ isCorrect, updatedAt: new Date() })
          .where(eq(wcBracketPicksTable.id, pick.id));

        picksGraded++;
        logger.info(
          {
            poolId: pool.id,
            userId: pick.userId,
            espnEventId: match.espnEventId,
            pickedTeam: pick.pickedTeam,
            winner,
            winType,
            isCorrect,
          },
          "WC bracket: graded pick",
        );
      }
    }
  }

  // ── WC Bracket auto-close: close pool once the Final match is graded ─────
  const finalComplete = completedMatches.some((m) => m.round === "final");
  if (finalComplete) {
    for (const pool of wcBracketPools) {
      // Idempotency: skip if winner already declared for this pool
      const [existing] = await db
        .select({ id: entriesTable.id })
        .from(entriesTable)
        .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)))
        .limit(1);
      if (existing) continue;

      // Sum correct picks per user across all rounds
      const totals = await db
        .select({
          userId: wcBracketPicksTable.userId,
          correct: sql<string>`count(*) filter (where ${wcBracketPicksTable.isCorrect} = true)`,
        })
        .from(wcBracketPicksTable)
        .where(eq(wcBracketPicksTable.poolId, pool.id))
        .groupBy(wcBracketPicksTable.userId);

      if (totals.length === 0) continue;

      const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
      const totalEntries = totals.length;
      const sorted = [...totals].sort((a, b) => Number(b.correct) - Number(a.correct));
      const maxCorrect = Number(sorted[0].correct);
      const winnerIds = sorted.filter((r) => Number(r.correct) === maxCorrect).map((r) => r.userId);

      const firstPrize = calcPrize({ placeIndex: 0, coWinners: winnerIds.length, prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee, prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries });
      await db
        .update(entriesTable)
        .set({ finalWinner: true, finishPosition: 1, prizeAmount: firstPrize })
        .where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, winnerIds)));

      const winnerSet = new Set(winnerIds);
      const nonWinners = sorted.filter((r) => !winnerSet.has(r.userId));
      if (nonWinners.length > 0) {
        const p2Score = Number(nonWinners[0].correct);
        const secondGroup = nonWinners.filter((r) => Number(r.correct) === p2Score);
        const secondPrize = calcPrize({ placeIndex: winnerIds.length, coWinners: secondGroup.length, prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee, prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries });
        await db
          .update(entriesTable)
          .set({ finishPosition: 2, prizeAmount: secondPrize })
          .where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, secondGroup.map((r) => r.userId))));
        const rest2 = nonWinners.filter((r) => Number(r.correct) !== p2Score);
        if (rest2.length > 0) {
          const p3Score = Number(rest2[0].correct);
          const thirdGroup = rest2.filter((r) => Number(r.correct) === p3Score);
          const thirdPrize = calcPrize({ placeIndex: winnerIds.length + secondGroup.length, coWinners: thirdGroup.length, prizeStructure: ps, prizeMode: pool.prizeMode, entryFee: pool.entryFee, prizePot: pool.prizePot, totalEntries, maxEntries: pool.maxEntries });
          await db
            .update(entriesTable)
            .set({ finishPosition: 3, prizeAmount: thirdPrize })
            .where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, thirdGroup.map((r) => r.userId))));
        }
      }

      await db
        .update(poolsTable)
        .set({ isActive: false, endedAt: new Date() })
        .where(eq(poolsTable.id, pool.id));

      logger.info(
        { poolId: pool.id, maxCorrect, winnerCount: winnerIds.length, winnerIds },
        "WC Bracket auto-closure: final complete — pool closed and winner(s) declared",
      );
    }
  }

  // Invalidate bracket cache so next fetch reflects updated status.
  // Invalidate any time completed matches exist (not just when picks are graded)
  // so R16/QF/SF/Final advancements appear in the bracket tree immediately.
  if (completedMatches.length > 0) invalidateBracketCache();

  return { picksGraded };
}

/** Idempotently persists completed MLB series and grades both winner and length. */
export async function processMlbBracketResults(poolId?: number): Promise<{ picksGraded: number }> {
  let picksGraded = 0;
  const poolFilter = poolId === undefined
    ? and(eq(poolsTable.poolType, "mlb_bracket"), eq(poolsTable.isActive, true))
    : and(eq(poolsTable.id, poolId), eq(poolsTable.poolType, "mlb_bracket"), eq(poolsTable.isActive, true));
  const pools = await db.select({ id: poolsTable.id, season: poolsTable.season, sandboxMode: poolsTable.sandboxMode, prizeStructure: poolsTable.prizeStructure, prizeMode: poolsTable.prizeMode, entryFee: poolsTable.entryFee, prizePot: poolsTable.prizePot, maxEntries: poolsTable.maxEntries })
    .from(poolsTable).where(poolFilter);
  if (!pools.length) return { picksGraded };
  for (const pool of pools) {
    const [liveFeed, slots, priorResults] = await Promise.all([
      pool.sandboxMode ? Promise.resolve({ series: [], failedMonths: [] }) : fetchMlbPostseasonSeries(pool.season),
      db.select().from(mlbBracketSlotsTable).where(eq(mlbBracketSlotsTable.poolId, pool.id)),
      db.select().from(mlbBracketResultsTable).where(eq(mlbBracketResultsTable.poolId, pool.id)),
    ]);
    const live = liveFeed.series;
    const resultWinners = new Map(priorResults.map(result => [result.seriesSlot, result.winner]));
    const completed = pool.sandboxMode
      ? priorResults
      : live.filter(s => s.completed && s.winner).sort((a, b) =>
          ["wild_card", "division_series", "league_championship", "world_series"].indexOf(a.round)
          - ["wild_card", "division_series", "league_championship", "world_series"].indexOf(b.round));
    for (const result of completed) {
      let canonicalSlot = result.seriesSlot;
      if (!pool.sandboxMode) {
        const liveTeams = new Set([result.team1, result.team2]);
        const match = slots.find(slot => {
          if (slot.round !== result.round) return false;
          const [team1, team2] = resolveMlbBracketSlotTeams(slot, resultWinners);
          return Boolean(team1 && team2 && liveTeams.has(team1) && liveTeams.has(team2));
        });
        if (!match) continue;
        canonicalSlot = match.seriesSlot;
      }
      // Sandbox rows are already persisted by the simulation endpoint. Do not
      // reinsert them as ESPN rows or overwrite their deterministic source.
      if (!pool.sandboxMode) {
        const liveResult = result as (typeof live)[number];
        await db.insert(mlbBracketResultsTable).values({
          poolId: pool.id, seriesId: canonicalSlot, round: liveResult.round, seriesSlot: canonicalSlot,
          team1: liveResult.team1, team2: liveResult.team2, winner: liveResult.winner!, actualLength: liveResult.games,
          completedAt: liveResult.completedAt ?? new Date(), source: "espn",
        }).onConflictDoNothing();
        resultWinners.set(canonicalSlot, liveResult.winner!);
      }
      const actualLength = "actualLength" in result ? result.actualLength : result.games;
      const pending = await db.select().from(mlbBracketPicksTable).where(and(
        eq(mlbBracketPicksTable.poolId, pool.id), eq(mlbBracketPicksTable.seriesId, canonicalSlot),
        isNull(mlbBracketPicksTable.winnerCorrect),
      ));
      for (const pick of pending) {
        await db.update(mlbBracketPicksTable).set({
          winnerCorrect: pick.predictedWinner === result.winner,
          lengthCorrect: pick.predictedLength === actualLength,
          updatedAt: new Date(),
        }).where(eq(mlbBracketPicksTable.id, pick.id));
        picksGraded++;
      }
    }
    const ws = await db.select({ id: mlbBracketResultsTable.id }).from(mlbBracketResultsTable).where(and(eq(mlbBracketResultsTable.poolId, pool.id), eq(mlbBracketResultsTable.seriesSlot, "WORLD_SERIES"))).limit(1);
    if (ws.length) {
      const already = await db.select({ id: entriesTable.id }).from(entriesTable).where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true))).limit(1);
      if (!already.length) {
        const all = await db.select().from(mlbBracketPicksTable).where(eq(mlbBracketPicksTable.poolId, pool.id));
        const entries = await db.select({ userId: entriesTable.userId }).from(entriesTable).where(eq(entriesTable.poolId, pool.id));
        const scored = entries.map(entry => {
          const picks = all.filter(pick => pick.userId === entry.userId);
          return { userId: entry.userId, points: picks.reduce((sum, pick) => sum + getMlbBracketPickPoints(pick.round, pick.winnerCorrect, pick.lengthCorrect), 0) };
        }).sort((a, b) => b.points - a.points);
        if (scored.length) {
          let offset = 0;
          const remaining = [...scored];
          while (remaining.length > 0 && offset < 3) {
            const score = remaining[0];
            const group = remaining.filter(row => row.points === score.points);
            const finishPosition = offset + 1;
            const prize = calcPrize({
              placeIndex: offset,
              coWinners: group.length,
              prizeStructure: pool.prizeStructure as Array<{ place: number; amount: number }> | null,
              prizeMode: pool.prizeMode,
              entryFee: pool.entryFee,
              prizePot: pool.prizePot,
              totalEntries: entries.length,
              maxEntries: pool.maxEntries,
            });
            await db.update(entriesTable)
              .set({ finalWinner: finishPosition === 1, finishPosition, prizeAmount: prize })
              .where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, group.map(row => row.userId))));
            offset += group.length;
            remaining.splice(0, group.length);
          }
          await db.update(poolsTable).set({ isActive: false, endedAt: new Date() }).where(eq(poolsTable.id, pool.id));
        }
      }
    }
  }
  return { picksGraded };
}

/** Idempotently persists completed NFL playoff games and grades winner picks. */
export async function processNflBracketResults(poolId?: number): Promise<{ picksGraded: number }> {
  let picksGraded = 0;
  const poolFilter = poolId === undefined
    ? and(eq(poolsTable.poolType, "nfl_bracket"), eq(poolsTable.isActive, true))
    : and(eq(poolsTable.id, poolId), eq(poolsTable.poolType, "nfl_bracket"), eq(poolsTable.isActive, true));
  const pools = await db.select({
    id: poolsTable.id,
    season: poolsTable.season,
    sandboxMode: poolsTable.sandboxMode,
    prizeStructure: poolsTable.prizeStructure,
    prizeMode: poolsTable.prizeMode,
    entryFee: poolsTable.entryFee,
    prizePot: poolsTable.prizePot,
    maxEntries: poolsTable.maxEntries,
  }).from(poolsTable).where(poolFilter);
  if (!pools.length) return { picksGraded };

  const roundOrder = ["wild_card", "divisional", "conference_championship", "super_bowl"];
  for (const pool of pools) {
    const [liveFeed, slots, priorResults] = await Promise.all([
      pool.sandboxMode ? Promise.resolve([]) : fetchNflPostseasonGames(pool.season),
      db.select().from(nflBracketSlotsTable).where(eq(nflBracketSlotsTable.poolId, pool.id)),
      db.select().from(nflBracketResultsTable).where(eq(nflBracketResultsTable.poolId, pool.id)),
    ]);
    const field = fieldFromSlots(slots);
    const resultWinners = new Map(priorResults.map((result) => [result.gameSlot, result.winner]));
    const completed = pool.sandboxMode
      ? priorResults
      : liveFeed.filter((game) => game.completed && game.winner).sort((a, b) =>
          roundOrder.indexOf(a.round) - roundOrder.indexOf(b.round));

    for (const result of completed) {
      let canonicalSlot = "gameSlot" in result ? result.gameSlot : matchLiveGameToSlot(slots, resultWinners, field, result);
      if (!canonicalSlot) continue;
      if (!pool.sandboxMode) {
        const liveResult = result as (typeof liveFeed)[number];
        await db.insert(nflBracketResultsTable).values({
          poolId: pool.id,
          gameId: canonicalSlot,
          round: liveResult.round,
          gameSlot: canonicalSlot,
          team1: liveResult.team1,
          team2: liveResult.team2,
          winner: liveResult.winner!,
          completedAt: liveResult.completedAt ?? new Date(),
          source: "espn",
        }).onConflictDoNothing();
        resultWinners.set(canonicalSlot, liveResult.winner!);
      }
      const winner = "winner" in result ? result.winner : (result as (typeof liveFeed)[number]).winner!;
      const pending = await db.select().from(nflBracketPicksTable).where(and(
        eq(nflBracketPicksTable.poolId, pool.id),
        eq(nflBracketPicksTable.gameId, canonicalSlot),
        isNull(nflBracketPicksTable.winnerCorrect),
      ));
      for (const pick of pending) {
        await db.update(nflBracketPicksTable).set({
          winnerCorrect: pick.predictedWinner === winner,
          updatedAt: new Date(),
        }).where(eq(nflBracketPicksTable.id, pick.id));
        picksGraded++;
      }
    }

    const sb = await db.select({ id: nflBracketResultsTable.id }).from(nflBracketResultsTable).where(and(eq(nflBracketResultsTable.poolId, pool.id), eq(nflBracketResultsTable.gameSlot, "SUPER_BOWL"))).limit(1);
    if (sb.length) {
      const already = await db.select({ id: entriesTable.id }).from(entriesTable).where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true))).limit(1);
      if (!already.length) {
        const all = await db.select().from(nflBracketPicksTable).where(eq(nflBracketPicksTable.poolId, pool.id));
        const entries = await db.select({ userId: entriesTable.userId }).from(entriesTable).where(eq(entriesTable.poolId, pool.id));
        const scored = entries.map((entry) => {
          const own = all.filter((pick) => pick.userId === entry.userId);
          return { userId: entry.userId, points: own.reduce((sum, pick) => sum + getNflBracketPickPoints(pick.round, pick.winnerCorrect), 0) };
        }).sort((a, b) => b.points - a.points);
        if (scored.length) {
          let offset = 0;
          const remaining = [...scored];
          while (remaining.length > 0 && offset < 3) {
            const score = remaining[0];
            const group = remaining.filter((row) => row.points === score.points);
            const finishPosition = offset + 1;
            const prize = calcPrize({
              placeIndex: offset,
              coWinners: group.length,
              prizeStructure: pool.prizeStructure as Array<{ place: number; amount: number }> | null,
              prizeMode: pool.prizeMode,
              entryFee: pool.entryFee,
              prizePot: pool.prizePot,
              totalEntries: entries.length,
              maxEntries: pool.maxEntries,
            });
            await db.update(entriesTable)
              .set({ finalWinner: finishPosition === 1, finishPosition, prizeAmount: prize })
              .where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, group.map((row) => row.userId))));
            offset += group.length;
            remaining.splice(0, group.length);
          }
          await db.update(poolsTable).set({ isActive: false, endedAt: new Date() }).where(eq(poolsTable.id, pool.id));
        }
      }
    }
  }
  return { picksGraded };
}

let _timer: ReturnType<typeof setInterval> | null = null;

export async function markRecurringMlbPoolsForSeasonEnd(
): Promise<{ poolsMarked: number }> {
  const recurringPools = await db
    .select({ id: poolsTable.id, season: poolsTable.season })
    .from(poolsTable)
    .where(and(
      eq(poolsTable.sport, "mlb"),
      inArray(poolsTable.poolType, ["pickem", "crazy_8s"]),
      eq(poolsTable.isActive, true),
      eq(poolsTable.isRecurring, true),
      eq(poolsTable.sandboxMode, false),
    ));

  if (recurringPools.length === 0) return { poolsMarked: 0 };

  const endedSeasons = new Set<number>();
  for (const season of new Set(recurringPools.map((pool) => pool.season))) {
    if (await detectMlbRegularSeasonEnd(season)) endedSeasons.add(season);
  }

  const poolIds = recurringPools
    .filter((pool) => endedSeasons.has(pool.season))
    .map((pool) => pool.id);
  if (poolIds.length === 0) return { poolsMarked: 0 };

  const updated = await db
    .update(poolsTable)
    .set({ isRecurring: false })
    .where(and(inArray(poolsTable.id, poolIds), eq(poolsTable.isRecurring, true)))
    .returning({ id: poolsTable.id });

  if (updated.length > 0) {
    logger.info(
      { poolIds: updated.map((pool) => pool.id), seasons: [...endedSeasons] },
      "MLB regular season ended: recurring Pick-Em and High Heat pools marked to close after their final period",
    );
  }
  return { poolsMarked: updated.length };
}

export function startAutoEliminator(): void {
  if (_timer) return;

  logger.info({ intervalMs: POLL_INTERVAL_MS }, "Auto-eliminator starting");

  async function runAll() {
    // This must finish before MLB grading reads pool.isRecurring so the final
    // regular-season day/week uses the established non-recurring closure path.
    const mlbSeasonEnd = await markRecurringMlbPoolsForSeasonEnd();
    const [nonMlb, mlbWeekly, mlbDaily, pickEm, crazyEights, wcBracket, mlbBracket, nflBracket] = await Promise.all([
      processCompletedGames(),
      processMlbWeeklyResults(),
      processMlbDailyResults(),
      processPickEmResults(),
      processCrazyEightsResults(),
      processWcBracketResults(),
      processMlbBracketResults(),
      processNflBracketResults(),
      processReplayTick(),
    ]);
    const weeklyTiebreakers = await resolveNflWeeklyTiebreakerActuals();
    // Run only after survivor, confidence, and Pick-Ems Season grading finish.
    // The advance changes which slate the UI shows; it must not race grading of
    // the just-finished NFL week.
    const nflWeeksAdvanced = await advanceCompletedNflPools();
    return {
      ...nonMlb,
      mlbRecurringPoolsMarkedForWindDown: mlbSeasonEnd.poolsMarked,
      mlbWeeksProcessed: mlbWeekly.weeksProcessed,
      mlbPlayersEliminated: mlbWeekly.playersEliminated + mlbDaily.playersEliminated,
      mlbPlayersRevived: mlbWeekly.playersRevived + mlbDaily.playersRevived,
      mlbDaysProcessed: mlbDaily.daysProcessed,
      pickEmPicksGraded: pickEm.picksGraded,
      crazyEightsPicksGraded: crazyEights.picksGraded,
      wcBracketPicksGraded: wcBracket.picksGraded,
      mlbBracketPicksGraded: mlbBracket.picksGraded,
      nflBracketPicksGraded: nflBracket.picksGraded,
      weeklyTiebreakerRowsUpdated: weeklyTiebreakers.rowsUpdated,
      weeklyTiebreakerGroupsFailed: weeklyTiebreakers.groupsFailed,
      nflWeeksAdvanced,
    };
  }

  runAll()
    .then(stats => logger.info(stats, "Auto-eliminator initial run complete"))
    .catch(err => logger.error({ err }, "Auto-eliminator initial run failed"));

  _timer = setInterval(() => {
    runAll()
      .then(stats => {
        if (
          stats.picksGraded > 0 ||
          stats.playersEliminated > 0 ||
          stats.mlbWeeksProcessed > 0 ||
          stats.mlbDaysProcessed > 0 ||
          stats.pickEmPicksGraded > 0 ||
          stats.weeklyTiebreakerRowsUpdated > 0 ||
          stats.weeklyTiebreakerGroupsFailed > 0 ||
          stats.nflWeeksAdvanced > 0
        ) {
          logger.info(stats, "Auto-eliminator poll complete");
        }
      })
      .catch(err => logger.error({ err }, "Auto-eliminator poll failed"));
  }, POLL_INTERVAL_MS);
}

export function stopAutoEliminator(): void {
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
}
