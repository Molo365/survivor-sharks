import { Router } from "express";
import { db } from "@workspace/db";
import {
  pickemPicksTable,
  picksTable,
  poolsTable,
  usersTable,
  entriesTable,
  nflDivisionPredictorPicksTable,
  nflDivisionResultsTable,
  nhlDivisionPredictorPicksTable,
  nhlDivisionResultsTable,
  groupStagePredictorPicksTable,
  groupStageResultsTable,
  wcBracketPicksTable,
  mlbBracketPicksTable,
  nflBracketPicksTable,
} from "@workspace/db";
import { eq, and, sql, gte, lte, inArray, or, isNotNull, gt } from "drizzle-orm";
import { requireAuth } from "../middlewares/auth";
import {
  getTodayEtDate,
  getNhlWeekBounds,
  NHL_SANDBOX_ANCHOR,
  fetchGamesForDate,
  fetchNflGamesByWeek,
  fetchNhlGamesByWeek,
  fetchSuperLeagueGamesForDate,
  getNbaWeekendBounds,
  getSuperLeagueWeekBoundsEt,
} from "../lib/espn";
import { fetchDailyStrikeouts } from "../lib/mlb-stats";
import { fetchNhlTiebreakerStats } from "../lib/nhl-stats";
import { WC_PHASES, getWcPhase } from "../lib/wc";
import { getCurrentBracketRoundEventIds } from "../lib/bracketRound";
import { calcPrize } from "../lib/prizeCalc";
import { fetchPoolSlateGames, loadSandboxLivePoolIds, openSlateGames, poolSlateHasLiveGames } from "../lib/pool-slate-live";
import { resolveSequentialTiebreaker } from "../lib/tiebreaker";
import { getSuperLeagueConfiguredPeriod, getSuperLeaguePreviousConfiguredPeriod, isSuperLeaguePreStart } from "../lib/superleague-period";
import { getMlsConfiguredPeriod, isMlsWeeklyPreStart } from "../lib/mls-weekly-period";
import { resolveChampionsLeaguePeriodContext } from "../lib/champions-league-pool-period";
import { getMlbBracketPickPoints, MLB_BRACKET_SLOTS, MLB_MAX_SCORE } from "../lib/mlb-bracket";
import { isMlbBracketLocked } from "../lib/mlb-bracket-lock";
import { getNflBracketPickPoints, NFL_BRACKET_SLOTS, NFL_MAX_SCORE } from "../lib/nfl-bracket";
import { isNflBracketLocked } from "../lib/nfl-bracket-lock";
import { getMlbHighHeatDailyStatus } from "../lib/mlb-high-heat-status";
import { nbaAtsPeriodPickStatus } from "../lib/nba-ats-picks";
import { scoreNhlDivisionPositions } from "../lib/nhl-scoring";
import { getNdpLockState } from "../lib/ndp-lock";
import { getNhlNdpLockState } from "../lib/nhl-ndp-lock";
import { GSP_GROUP_COUNT } from "../lib/closePredictorPool";
import { getGspLockState } from "../lib/gsp-lock";

const router = Router();

function getWeekBoundsEt(dateStr: string): { weekStart: string; weekEnd: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dow = date.getUTCDay();
  const diffToMonday = dow === 0 ? -6 : -(dow - 1);
  const monday = new Date(Date.UTC(y, m - 1, d + diffToMonday));
  const sunday = new Date(
    Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 6),
  );
  return {
    weekStart: monday.toISOString().slice(0, 10),
    weekEnd: sunday.toISOString().slice(0, 10),
  };
}

function offsetDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type DashboardPickStatus = "pending" | "incomplete" | "submitted" | "not_required";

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

function isDashboardGameLocked(game: { date: string; hasStarted: boolean }): boolean {
  return game.hasStarted || new Date(game.date).getTime() <= Date.now();
}

async function getDashboardPickStatus(
  pool: {
    poolType: string;
    sport: string;
    currentWeek: number;
    season: number | null;
    isPreseason: boolean | null;
    createdAt: Date;
    pickFrequency: string;
    initialPeriodStart: string | null;
    id: number;
    sandboxMode: boolean | null;
    isActive: boolean;
  },
  pickedGameIds: string[],
): Promise<DashboardPickStatus> {
  const games = await fetchPoolSlateGames({
    id: pool.id,
    sport: pool.sport,
    poolType: pool.poolType,
    pickFrequency: pool.pickFrequency,
    currentWeek: pool.currentWeek,
    season: pool.season ?? new Date().getFullYear(),
    isPreseason: pool.isPreseason,
    sandboxMode: pool.sandboxMode,
    isActive: pool.isActive,
    createdAt: pool.createdAt,
    initialPeriodStart: pool.initialPeriodStart,
  });
  const openGames = openSlateGames(games);
  if (pickedGameIds.length === 0) {
    return openGames.length === 0 ? "not_required" : "pending";
  }

  const pickedSet = new Set(pickedGameIds);
  return openGames.some((game) => !pickedSet.has(game.id)) ? "incomplete" : "submitted";
}

// Returns the prize per winner, scaled for actual entries vs max capacity.
// Mirrors the scaledPrizePot() logic already used on the client for "Prize Pot (Est.)".
function computeSplitPrize(
  pool: {
    prizeStructure?: Array<{ place: number; amount: number }> | null;
    prizePot?: number | null;
    maxEntries?: number | null;
    prizeMode?: string | null;
    entryFee?: number | null;
  },
  winnerCount: number,
  memberCount: number,
): number | null {
  return calcPrize({
    prizeStructure: pool.prizeStructure,
    prizeMode: pool.prizeMode,
    entryFee: pool.entryFee,
    prizePot: pool.prizePot,
    totalEntries: memberCount,
    maxEntries: pool.maxEntries,
    placeIndex: 0,
    coWinners: winnerCount,
  });
}

function scoreNdpDivision(
  actual: [string, string, string, string],
  predicted: [string, string, string, string],
): number {
  let pts = 0;
  for (let i = 0; i < 4; i++) {
    const team = actual[i];
    const predictedPos = predicted.indexOf(team);
    if (predictedPos === i) {
      pts += 3;
    } else if (i < 2 && predictedPos >= 0 && predictedPos < 2) {
      pts += 1;
    }
  }
  return pts;
}

const SURVIVOR_TYPES = new Set(["season", "weekly", "mid_season"]);
const SUPPORTED_TYPES = ["pickem", "season", "weekly", "mid_season", "pickem_season", "nfl_confidence", "nfl_confidence_weekly", "nfl_division_predictor", "nhl_division_predictor", "group_stage_predictor", "wc_bracket", "mlb_bracket", "nfl_bracket", "crazy_8s", "fast_break_multiplier", "nba_ats"];

function computeRank<T extends { score: number }>(rows: T[], userId: number): number {
  if (rows.length === 0) return 0;
  const myRow = rows.find((r) => (r as any).userId === userId);
  if (!myRow) return 0;
  return rows.filter((r) => r.score > myRow.score).length + 1;
}

function computeIsTied<T extends { score: number }>(rows: T[], userId: number): boolean {
  if (rows.length === 0) return false;
  const myRow = rows.find((r) => (r as any).userId === userId);
  if (!myRow) return false;
  return rows.filter((r) => r.score === myRow.score).length > 1;
}

// GET /api/dashboard/pickem-stats
router.get("/pickem-stats", requireAuth, async (req, res) => {
  const userId = req.user!.id;
  const todayEt = getTodayEtDate();

  const memberships = await db
    .select({ poolId: entriesTable.poolId })
    .from(entriesTable)
    .where(eq(entriesTable.userId, userId));

  const allPoolIds = memberships.map((m) => m.poolId);
  if (allPoolIds.length === 0) {
    res.json([]);
    return;
  }

  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

  const pools = await db
    .select({
      id: poolsTable.id,
      name: poolsTable.name,
      sport: poolsTable.sport,
      poolType: poolsTable.poolType,
      currentWeek: poolsTable.currentWeek,
      season: poolsTable.season,
      isActive: poolsTable.isActive,
      closureReason: poolsTable.closureReason,
      prizeStructure: poolsTable.prizeStructure,
      prizePot: poolsTable.prizePot,
      maxEntries: poolsTable.maxEntries,
      prizeMode: poolsTable.prizeMode,
      entryFee: poolsTable.entryFee,
      pickFrequency: poolsTable.pickFrequency,
      sandboxMode: poolsTable.sandboxMode,
      createdAt: poolsTable.createdAt,
      initialPeriodStart: poolsTable.initialPeriodStart,
      isPreseason: poolsTable.isPreseason,
    })
    .from(poolsTable)
    .where(and(
      inArray(poolsTable.id, allPoolIds),
      inArray(poolsTable.poolType as any, SUPPORTED_TYPES),
      or(
        eq(poolsTable.isActive, true),
        and(eq(poolsTable.isActive, false), isNotNull(poolsTable.endedAt), gt(poolsTable.endedAt, twoDaysAgo)),
      ),
    ));

  if (pools.length === 0) {
    res.json([]);
    return;
  }

  // Batch-fetch actual member counts for all pools in one query so every
  // computeSplitPrize call can scale the prize for real vs max entries.
  const poolIds = pools.map((p) => p.id);
  const memberCountRows = await db
    .select({ poolId: entriesTable.poolId, cnt: sql<string>`COUNT(*)` })
    .from(entriesTable)
    .where(inArray(entriesTable.poolId, poolIds))
    .groupBy(entriesTable.poolId);
  const memberCountMap = new Map(memberCountRows.map((r) => [r.poolId, Number(r.cnt)]));

  const currentWeekBounds = getWeekBoundsEt(todayEt);
  const prevWeekSunday = offsetDateStr(currentWeekBounds.weekStart, -1);
  const prevWeekBounds = getWeekBoundsEt(prevWeekSunday);
  const yesterdayEt = offsetDateStr(todayEt, -1);
  const currentWcPhase = getWcPhase(todayEt) ?? "group_stage";

  const results = await Promise.all(
    pools.map(async (pool) => {
      const poolType = pool.poolType as string;

      // ── Survivor pools ──────────────────────────────────────────────────────
      if (SURVIVOR_TYPES.has(poolType)) {
        const [entry] = await db
          .select({ status: entriesTable.status, eliminatedWeek: entriesTable.eliminatedWeek, sovTotal: entriesTable.sovTotal, finalWinner: entriesTable.finalWinner })
          .from(entriesTable)
          .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, userId)))
          .limit(1);
        const [currentWeekPick] = await db
          .select({ id: picksTable.id })
          .from(picksTable)
          .where(and(
            eq(picksTable.poolId, pool.id),
            eq(picksTable.userId, userId),
            eq(picksTable.week, pool.currentWeek),
          ))
          .limit(1);
        // For ended pools, a finalWinner entry is treated as "alive" regardless of
        // the live status field (which the auto-eliminator may have flipped to "eliminated").
        const isFinalWinner = entry?.finalWinner ?? false;
        const status: string | null = isFinalWinner ? "alive" : (entry?.status ?? null);
        const eliminatedWeek = isFinalWinner ? null : (entry?.eliminatedWeek ?? null);

        let closureReason: string | null = null;
        let sovRank: number | null = null;
        let sovPrizeWon: number | null = null;
        let coWinnerCount: number | null = null;
        let coWinnerPrize: number | null = null;

        if (!pool.isActive && poolType === "season" && status === "alive") {
          closureReason = pool.closureReason ?? null;

          if (pool.closureReason === "sov_tiebreaker") {
            // Use finalWinner flag — live status may have been flipped by auto-eliminator
            const winnerEntries = await db
              .select({ userId: entriesTable.userId, sovTotal: entriesTable.sovTotal })
              .from(entriesTable)
              .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
            winnerEntries.sort((a, b) => (b.sovTotal ?? 0) - (a.sovTotal ?? 0));
            const idx = winnerEntries.findIndex((e) => e.userId === userId);
            sovRank = idx >= 0 ? idx + 1 : null;

            // Compute this player's actual payout from their rank in the prize structure.
            // Scale by (actualMembers / maxEntries) so partially-filled pools pay correctly.
            if (sovRank != null) {
              const ps = pool.prizeStructure as Array<{ place: number; amount: number }> | null;
              const memberCount = memberCountMap.get(pool.id) ?? 0;
              const scale = pool.maxEntries && pool.maxEntries > 0 ? memberCount / pool.maxEntries : 1;
              if (ps && ps.length > 0) {
                const placeEntry = ps.find(p => p.place === sovRank) ?? null;
                if (placeEntry) {
                  sovPrizeWon = Math.round(placeEntry.amount * scale * 100) / 100;
                }
              } else if (sovRank === 1 && pool.prizePot && pool.prizePot > 0) {
                sovPrizeWon = Math.round(pool.prizePot * scale * 100) / 100;
              }
            }
          } else if (pool.closureReason === "co_winners") {
            // Use finalWinner flag — live status may have been flipped by auto-eliminator
            const winnerEntries = await db
              .select({ id: entriesTable.id })
              .from(entriesTable)
              .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
            coWinnerCount = winnerEntries.length;
            if (coWinnerCount > 0 && pool.prizePot && pool.prizePot > 0) {
              coWinnerPrize = Math.floor(pool.prizePot / coWinnerCount);
            }
          }
        }

        const allEntries = await db
          .select({ userId: entriesTable.userId, status: entriesTable.status, eliminatedWeek: entriesTable.eliminatedWeek, finalWinner: entriesTable.finalWinner })
          .from(entriesTable)
          .where(eq(entriesTable.poolId, pool.id));
        const survivorScored = allEntries.map((e) => ({
          userId: e.userId,
          score: (e.finalWinner || e.status === "alive") ? pool.currentWeek : (e.eliminatedWeek ?? 0),
        }));
        const survivorRank = computeRank(survivorScored, userId);

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolName: pool.name,
          poolType,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
          lastWinners: null,
          myStanding: {
            rank: survivorRank, isTied: computeIsTied(survivorScored, userId), correct: 0, picked: 0,
            // Preserve the existing entry-based value for eliminated users; for
            // alive entries, this reflects whether they picked the current week.
            hasPicks: entry?.status === "alive" ? !!currentWeekPick : !!entry,
            status,
            eliminatedWeek,
            score: null,
            maxScore: null,
            closureReason,
            sovRank,
            sovPrizeWon,
            coWinnerCount,
            coWinnerPrize,
          },
        };
      }

      // ── NFL Confidence Picks ────────────────────────────────────────────────
      if (poolType === "nfl_confidence") {
        const rows = await db
          .select({
            userId: pickemPicksTable.userId,
            score: sql<string>`COALESCE(SUM(CASE WHEN ${pickemPicksTable.result} = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0)`,
          })
          .from(pickemPicksTable)
          .where(eq(pickemPicksTable.poolId, pool.id))
          .groupBy(pickemPicksTable.userId)
          .orderBy(sql`COALESCE(SUM(CASE WHEN ${pickemPicksTable.result} = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0) DESC`);
        const myRow = rows.find((r) => r.userId === userId) ?? null;
        const currentPeriodPickRows = pool.isActive
          ? await db
              .select({ gameId: pickemPicksTable.gameId })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.userId, userId),
                eq(pickemPicksTable.week, pool.currentWeek),
              ))
          : [];
        const pickStatus = pool.isActive
          ? await getDashboardPickStatus(pool, currentPeriodPickRows.map((row) => row.gameId))
          : undefined;
        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          ...(pickStatus ? { pickStatus } : {}),
          lastWinners: null,
          myStanding: {
            rank: computeRank(rows.map((r) => ({ ...r, score: Number(r.score) })), userId),
            isTied: computeIsTied(rows.map((r) => ({ ...r, score: Number(r.score) })), userId),
            correct: 0, picked: 0,
            hasPicks: !!myRow,
            status: null, eliminatedWeek: null,
            score: myRow ? Number(myRow.score) : null,
            maxScore: null,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── NFL Confidence Picks — Weekly ──────────────────────────────────────
      if (poolType === "nfl_confidence_weekly") {
        const week = pool.currentWeek;
        const prevWeek = week - 1;

        let lastWinners = null;
        let endedIsTied = false;
        if (!pool.isActive) {
          // Pool ended — read the settled finalWinner flag and prizeAmount from
          // the entries table. Fetch the winner's confidence score from
          // pickemPicksTable for the final graded week (pool.currentWeek - 1).
          const winnerRows = await db
            .select({
              userId: entriesTable.userId,
              username: usersTable.username,
              displayName: usersTable.displayName,
              prizeAmount: entriesTable.prizeAmount,
            })
            .from(entriesTable)
            .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
          if (winnerRows.length > 0) {
            endedIsTied = winnerRows.length > 1;
            const winnerUserIds = winnerRows.map(w => w.userId);
            const scoreRows = await db
              .select({
                userId: pickemPicksTable.userId,
                weekPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0)`,
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.week, prevWeek),
                inArray(pickemPicksTable.userId, winnerUserIds),
              ))
              .groupBy(pickemPicksTable.userId);
            const scoreMap = new Map(scoreRows.map(s => [s.userId, Number(s.weekPoints)]));
            lastWinners = winnerRows.map(w => ({
              userId: w.userId,
              username: w.username,
              displayName: w.displayName ?? null,
              correct: 0,
              picked: 0,
              score: scoreMap.get(w.userId) ?? null,
              prizeWon: w.prizeAmount != null ? Number(w.prizeAmount) : null,
            }));
          }
        } else if (prevWeek >= 1) {
          const prevRows = await db
            .select({
              userId: pickemPicksTable.userId,
              username: usersTable.username,
              displayName: usersTable.displayName,
              weekPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0)`,
              gradedPicks: sql<string>`COUNT(*) FILTER (WHERE pickem_picks.result != 'pending')`,
            })
            .from(pickemPicksTable)
            .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
            .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, prevWeek)))
            .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
            .orderBy(
              sql`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0) DESC`,
            );
          const hasGraded = prevRows.some((r) => Number(r.gradedPicks) > 0);
          if (hasGraded && prevRows.length > 0) {
            const topScore = Number(prevRows[0].weekPoints);
            const tiedRows = prevRows.filter(r => Number(r.weekPoints) === topScore);
            lastWinners = tiedRows.map(r => ({
              userId: r.userId,
              username: r.username,
              displayName: r.displayName ?? null,
              correct: 0,
              picked: 0,
              score: Number(r.weekPoints),
              prizeWon: computeSplitPrize(pool, tiedRows.length, memberCountMap.get(pool.id) ?? 0),
            }));
          }
        }

        const currentRows = await db
          .select({
            userId: pickemPicksTable.userId,
            weekPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0)`,
          })
          .from(pickemPicksTable)
          .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, week)))
          .groupBy(pickemPicksTable.userId)
          .orderBy(
            sql`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE((pickem_picks.confidence_points)::integer, 0) ELSE 0 END), 0) DESC`,
          );

        const myRow = currentRows.find((r) => r.userId === userId) ?? null;

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          lastWinners,
          myStanding: {
            rank: computeRank(currentRows.map((r) => ({ ...r, score: Number(r.weekPoints) })), userId),
            isTied: pool.isActive
              ? computeIsTied(currentRows.map((r) => ({ ...r, score: Number(r.weekPoints) })), userId)
              : endedIsTied,
            correct: 0,
            picked: 0,
            hasPicks: !!myRow,
            status: null,
            eliminatedWeek: null,
            score: myRow ? Number(myRow.weekPoints) : null,
            maxScore: null,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── NFL Pick-Em Season ──────────────────────────────────────────────────
      if (poolType === "pickem_season") {
        const week = pool.currentWeek;
        const prevWeek = week - 1;

        let lastWinners = null;
        if (!pool.isActive) {
          // Pool is closed — read the settled finalWinner flag and prizeAmount
          // from the entries table, exactly like nfl_division_predictor and the
          // ended-weekly-pickem branch do.  Do NOT recompute from prevWeek scores;
          // the tiebreaker may have resolved a sole winner among players who were
          // score-tied across the whole season.
          const winnerRows = await db
            .select({
              userId: entriesTable.userId,
              username: usersTable.username,
              displayName: usersTable.displayName,
              prizeAmount: entriesTable.prizeAmount,
            })
            .from(entriesTable)
            .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
          if (winnerRows.length > 0) {
            // Fetch the full-season correct/picked totals for each winner so the
            // dashboard card can show "X/Y correct" instead of a blank stat line.
            const winnerUserIds = winnerRows.map((w) => w.userId);
            const seasonScoreRows = await db
              .select({
                userId: pickemPicksTable.userId,
                correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
                picked: sql<string>`COUNT(*)`,
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                inArray(pickemPicksTable.userId, winnerUserIds),
              ))
              .groupBy(pickemPicksTable.userId);
            const seasonScoreMap = new Map(
              seasonScoreRows.map((s) => [s.userId, { correct: Number(s.correct), picked: Number(s.picked) }]),
            );
            lastWinners = winnerRows.map((w) => ({
              userId: w.userId,
              username: w.username,
              displayName: w.displayName ?? null,
              correct: seasonScoreMap.get(w.userId)?.correct ?? null,
              picked: seasonScoreMap.get(w.userId)?.picked ?? null,
              score: null,
              prizeWon: w.prizeAmount != null ? Number(w.prizeAmount) : null,
            }));
          }
        } else if (prevWeek >= 1) {
          // Pool is still active — show last week's top scorer(s) as a preview.
          const prevRows = await db
            .select({
              userId: pickemPicksTable.userId,
              username: usersTable.username,
              displayName: usersTable.displayName,
              correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
              picked: sql<string>`COUNT(*)`,
              graded: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} IN ('correct','incorrect','postponed'))`,
            })
            .from(pickemPicksTable)
            .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
            .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, prevWeek)))
            .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
            .orderBy(
              sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
              sql`COUNT(*) DESC`,
            );
          const hasGraded = prevRows.some((r) => Number(r.graded) > 0);
          if (hasGraded && prevRows.length > 0) {
            const topCorrect = Number(prevRows[0].correct);
            const tiedRows = prevRows.filter(r => Number(r.correct) === topCorrect);
            lastWinners = tiedRows.map(r => ({
              userId: r.userId,
              username: r.username,
              displayName: r.displayName ?? null,
              correct: Number(r.correct),
              picked: Number(r.picked),
              score: null,
              prizeWon: null,
            }));
          }
        }

        const currentRows = await db
          .select({
            userId: pickemPicksTable.userId,
            correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
            picked: sql<string>`COUNT(*)`,
          })
          .from(pickemPicksTable)
          .where(eq(pickemPicksTable.poolId, pool.id))
          .groupBy(pickemPicksTable.userId)
          .orderBy(
            sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
            sql`COUNT(*) DESC`,
          );

        const myRow = currentRows.find((r) => r.userId === userId) ?? null;
        const currentPeriodPickRows = pool.isActive
          ? await db
              .select({ gameId: pickemPicksTable.gameId })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.userId, userId),
                eq(pickemPicksTable.week, pool.currentWeek),
              ))
          : [];
        const pickStatus = pool.isActive
          ? await getDashboardPickStatus(pool, currentPeriodPickRows.map((row) => row.gameId))
          : undefined;

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          ...(pickStatus ? { pickStatus } : {}),
          lastWinners,
          myStanding: {
            rank: computeRank(currentRows.map((r) => ({ ...r, score: Number(r.correct) })), userId),
            isTied: computeIsTied(currentRows.map((r) => ({ ...r, score: Number(r.correct) })), userId),
            correct: myRow ? Number(myRow.correct) : 0,
            picked: myRow ? Number(myRow.picked) : 0,
            hasPicks: !!myRow,
            status: null,
            eliminatedWeek: null,
            score: null,
            maxScore: null,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── NHL Division Predictor ──────────────────────────────────────────────
      if (poolType === "nhl_division_predictor") {
        const [allPicks, allResults, lockState] = await Promise.all([
          db.select().from(nhlDivisionPredictorPicksTable).where(eq(nhlDivisionPredictorPicksTable.poolId, pool.id)),
          db.select().from(nhlDivisionResultsTable).where(eq(nhlDivisionResultsTable.poolId, pool.id)),
          getNhlNdpLockState(pool.season, pool.sandboxMode),
        ]);
        const resultMap = new Map(allResults.map((result) => [result.divisionName, result]));
        const picksByUser = new Map<number, typeof allPicks>();
        for (const pick of allPicks) {
          if (!picksByUser.has(pick.userId)) picksByUser.set(pick.userId, []);
          picksByUser.get(pick.userId)!.push(pick);
        }
        const positions = (value: typeof allPicks[number] | typeof allResults[number]) => [
          value.pos1Team, value.pos2Team, value.pos3Team, value.pos4Team,
          value.pos5Team, value.pos6Team, value.pos7Team, value.pos8Team,
        ];
        const scored = Array.from(picksByUser.entries()).map(([uid, picks]) => ({
          userId: uid,
          total: picks.reduce((total, pick) => {
            const result = resultMap.get(pick.divisionName);
            return total + (result ? scoreNhlDivisionPositions(positions(result), positions(pick)) : 0);
          }, 0),
        })).sort((a, b) => b.total - a.total);
        const myRow = scored.find((entry) => entry.userId === userId) ?? null;
        const scoringStarted = allResults.length > 0;
        const scoreRows = scored.map((entry) => ({ ...entry, score: entry.total }));
        const myRank = scoringStarted && myRow ? computeRank(scoreRows, userId) : 0;
        const [winnerRows, myPersistedEntry] = !pool.isActive
          ? await Promise.all([
              db
              .select({
                userId: entriesTable.userId,
                username: usersTable.username,
                displayName: usersTable.displayName,
                prizeAmount: entriesTable.prizeAmount,
              })
              .from(entriesTable)
              .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
              .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true))),
              db.select({
                finishPosition: entriesTable.finishPosition,
                prizeAmount: entriesTable.prizeAmount,
              }).from(entriesTable).where(and(
                eq(entriesTable.poolId, pool.id),
                eq(entriesTable.userId, userId),
              )).limit(1).then((rows) => rows[0] ?? null),
            ])
          : [[], null];
        const scoreMap = new Map(scored.map((entry) => [entry.userId, entry.total]));
        const lastWinners = winnerRows.length > 0
          ? winnerRows.map((winner) => ({
              userId: winner.userId,
              username: winner.username,
              displayName: winner.displayName ?? null,
              score: scoreMap.get(winner.userId) ?? null,
              correct: null,
              picked: null,
              prizeWon: winner.prizeAmount ?? null,
            }))
          : null;

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          lastWinners,
          myStanding: {
            rank: myPersistedEntry?.finishPosition ?? myRank,
            isTied: pool.isActive && scoringStarted && myRow ? computeIsTied(scoreRows, userId) : false,
            correct: 0,
            picked: 0,
            hasPicks: picksByUser.has(userId),
            status: pool.isActive && lockState.locked && !picksByUser.has(userId) ? "closed" : null,
            eliminatedWeek: null,
            score: myRow?.total ?? null,
            maxScore: 96,
            prizeWon: myPersistedEntry?.prizeAmount ?? null,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── NFL Division Predictor ──────────────────────────────────────────────
      if (poolType === "nfl_division_predictor") {
        const [allPicks, allResults, lockState] = await Promise.all([
          db.select().from(nflDivisionPredictorPicksTable).where(eq(nflDivisionPredictorPicksTable.poolId, pool.id)),
          db.select().from(nflDivisionResultsTable).where(eq(nflDivisionResultsTable.poolId, pool.id)),
          getNdpLockState(pool.season, pool.sandboxMode),
        ]);
        const resultMap = new Map(allResults.map((r) => [r.divisionName, r]));
        const picksByUser = new Map<number, typeof allPicks>();
        for (const pick of allPicks) {
          if (!picksByUser.has(pick.userId)) picksByUser.set(pick.userId, []);
          picksByUser.get(pick.userId)!.push(pick);
        }
        const scored = Array.from(picksByUser.entries()).map(([uid, picks]) => {
          let total = 0;
          for (const pick of picks) {
            const result = resultMap.get(pick.divisionName);
            if (result) {
              total += scoreNdpDivision(
                [result.pos1Team, result.pos2Team, result.pos3Team, result.pos4Team],
                [pick.pos1Team, pick.pos2Team, pick.pos3Team, pick.pos4Team],
              );
            }
          }
          return { userId: uid, total };
        });
        scored.sort((a, b) => b.total - a.total);
        const myIdx = scored.findIndex((r) => r.userId === userId);
        const myRow = myIdx >= 0 ? scored[myIdx] : null;
        const hasPicks = picksByUser.has(userId);
        const scoringStarted = allResults.length > 0;

        let lastWinners = null;
        if (!pool.isActive) {
          const winnerRows = await db
            .select({ userId: entriesTable.userId, username: usersTable.username, displayName: usersTable.displayName })
            .from(entriesTable)
            .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
          if (winnerRows.length > 0) {
            const scoreMap = new Map(scored.map((s) => [s.userId, s.total]));
            lastWinners = winnerRows.map((w) => ({
              userId: w.userId,
              username: w.username,
              displayName: w.displayName ?? null,
              score: scoreMap.get(w.userId) ?? null,
              correct: null,
              picked: null,
              prizeWon: computeSplitPrize(pool, winnerRows.length, memberCountMap.get(pool.id) ?? 0),
            }));
          }
        }

        const myRank = (scoringStarted && myRow) ? computeRank(scored.map((s) => ({ ...s, score: s.total })), userId) : 0;
        let myPrizeWon: number | null = null;
        if (!pool.isActive && myRank > 0) {
          const ndpMemberCount = memberCountMap.get(pool.id) ?? 0;
          if (ndpMemberCount > 0) {
            myPrizeWon = calcPrize({
              prizeStructure: pool.prizeStructure as Array<{ place: number; amount: number }> | null,
              prizeMode: pool.prizeMode,
              entryFee: pool.entryFee,
              prizePot: pool.prizePot,
              totalEntries: ndpMemberCount,
              maxEntries: pool.maxEntries,
              placeIndex: myRank - 1,
              coWinners: 1,
            });
            if (myPrizeWon != null && myPrizeWon <= 0) myPrizeWon = null;
          }
        }

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          lastWinners,
          myStanding: {
            rank: myRank,
            isTied: scoringStarted && myRow ? computeIsTied(scored.map((s) => ({ ...s, score: s.total })), userId) : false,
            correct: 0, picked: 0,
            hasPicks,
            status: pool.isActive && !hasPicks && lockState.locked ? "closed" : null,
            eliminatedWeek: null,
            score: myRow ? myRow.total : null,
            maxScore: 96,
            prizeWon: myPrizeWon,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── World Cup Group Stage Predictor ──────────────────────────────────
      if (poolType === "group_stage_predictor") {
        const [allPicks, allResults, lockState] = await Promise.all([
          db.select().from(groupStagePredictorPicksTable).where(eq(groupStagePredictorPicksTable.poolId, pool.id)),
          db.select().from(groupStageResultsTable).where(eq(groupStageResultsTable.poolId, pool.id)),
          Promise.resolve(getGspLockState(pool.season, pool.sandboxMode)),
        ]);
        const resultMap = new Map(allResults.map((r) => [r.groupName, r]));
        const picksByUser = new Map<number, typeof allPicks>();
        for (const pick of allPicks) {
          if (!picksByUser.has(pick.userId)) picksByUser.set(pick.userId, []);
          picksByUser.get(pick.userId)!.push(pick);
        }
        const scored = Array.from(picksByUser.entries()).map(([uid, picks]) => {
          let total = 0;
          for (const pick of picks) {
            const result = resultMap.get(pick.groupName);
            if (result) {
              total += scoreNdpDivision(
                [result.pos1Team, result.pos2Team, result.pos3Team, result.pos4Team],
                [pick.pos1Team, pick.pos2Team, pick.pos3Team, pick.pos4Team],
              );
            }
          }
          return { userId: uid, total };
        });
        scored.sort((a, b) => b.total - a.total);
        const myRow = scored.find((r) => r.userId === userId) ?? null;
        const hasPicks = picksByUser.has(userId);
        const hasAllPicks = (picksByUser.get(userId)?.length ?? 0) >= GSP_GROUP_COUNT;

        let lastWinners = null;
        if (!pool.isActive) {
          const winnerRows = await db
            .select({ userId: entriesTable.userId, username: usersTable.username, displayName: usersTable.displayName })
            .from(entriesTable)
            .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
          if (winnerRows.length > 0) {
            const scoreMap = new Map(scored.map((s) => [s.userId, s.total]));
            lastWinners = winnerRows.map((w) => ({
              userId: w.userId,
              username: w.username,
              displayName: w.displayName ?? null,
              score: scoreMap.get(w.userId) ?? null,
              correct: null,
              picked: null,
              prizeWon: computeSplitPrize(pool, winnerRows.length, memberCountMap.get(pool.id) ?? 0),
            }));
          }
        }

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          lastWinners,
          myStanding: {
            rank: computeRank(scored.map((s) => ({ ...s, score: s.total })), userId),
            isTied: computeIsTied(scored.map((s) => ({ ...s, score: s.total })), userId),
            correct: 0, picked: 0,
            hasPicks,
            status: !hasAllPicks && lockState.locked ? "closed" : null,
            eliminatedWeek: null,
            score: myRow ? myRow.total : null,
            maxScore: 144,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── WC Bracket ──────────────────────────────────────────────────────────
      if (poolType === "wc_bracket") {
        // Resolve current-round event IDs to determine hasPicks correctly.
        // The all-time score/correct query below remains unfiltered — that
        // drives the leaderboard and must include all historical rounds.
        const currentRoundEventIds = await getCurrentBracketRoundEventIds(pool.id);

        const [allPickRows, currentRoundPickRows] = await Promise.all([
          // All-time picks: used for leaderboard score + correct count
          db
            .select({
              userId: wcBracketPicksTable.userId,
              score: sql<string>`COALESCE(SUM(CASE WHEN ${wcBracketPicksTable.isCorrect} IS TRUE THEN CASE ${wcBracketPicksTable.round} WHEN 'round_of_32' THEN 10 WHEN 'round_of_16' THEN 20 WHEN 'quarterfinals' THEN 40 WHEN 'semifinals' THEN 80 WHEN 'final' THEN 160 ELSE 0 END ELSE 0 END), 0)`,
              correct: sql<string>`COUNT(*) FILTER (WHERE ${wcBracketPicksTable.isCorrect} IS TRUE)`,
              picked: sql<string>`COUNT(*)`,
            })
            .from(wcBracketPicksTable)
            .where(eq(wcBracketPicksTable.poolId, pool.id))
            .groupBy(wcBracketPicksTable.userId),
          // Current-round picks only: used for hasPicks so stale prior-round
          // picks don't falsely mark the player as having submitted this round.
          currentRoundEventIds && currentRoundEventIds.length > 0
            ? db
                .select({
                  userId: wcBracketPicksTable.userId,
                  cnt: sql<string>`COUNT(*)`,
                })
                .from(wcBracketPicksTable)
                .where(
                  and(
                    eq(wcBracketPicksTable.poolId, pool.id),
                    inArray(wcBracketPicksTable.espnEventId, currentRoundEventIds),
                  ),
                )
                .groupBy(wcBracketPicksTable.userId)
            : Promise.resolve([] as { userId: number; cnt: string }[]),
        ]);

        const myRow = allPickRows.find((r) => r.userId === userId) ?? null;
        const currentRoundPickMap = new Map(currentRoundPickRows.map((r) => [r.userId, Number(r.cnt)]));
        const hasPicks =
          (currentRoundEventIds?.length ?? 0) > 0 &&
          (currentRoundPickMap.get(userId) ?? 0) > 0;

        let myEntryPrizeAmount: number | null = null;
        if (!pool.isActive) {
          const [myEntry] = await db
            .select({ prizeAmount: entriesTable.prizeAmount })
            .from(entriesTable)
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, userId)))
            .limit(1);
          myEntryPrizeAmount = myEntry?.prizeAmount != null ? Number(myEntry.prizeAmount) : null;
        }

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolType,
          lastWinners: null,
          myStanding: {
            rank: computeRank(allPickRows.map((r) => ({ ...r, score: Number(r.score) })), userId),
            isTied: computeIsTied(allPickRows.map((r) => ({ ...r, score: Number(r.score) })), userId),
            correct: myRow ? Number(myRow.correct) : 0,
            picked: myRow ? Number(myRow.picked) : 0,
            hasPicks,
            status: null,
            eliminatedWeek: null,
            score: myRow ? Number(myRow.score) : null,
            maxScore: null,
            prizeWon: myEntryPrizeAmount,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      if (poolType === "mlb_bracket") {
        const [picks, locked] = await Promise.all([
          db.select({
            userId: mlbBracketPicksTable.userId,
            round: mlbBracketPicksTable.round,
            winnerCorrect: mlbBracketPicksTable.winnerCorrect,
            lengthCorrect: mlbBracketPicksTable.lengthCorrect,
          }).from(mlbBracketPicksTable).where(eq(mlbBracketPicksTable.poolId, pool.id)),
          isMlbBracketLocked(pool.id, pool.season, pool.sandboxMode),
        ]);
        const picksByUser = new Map<number, typeof picks>();
        for (const pick of picks) {
          const userPicks = picksByUser.get(pick.userId) ?? [];
          userPicks.push(pick);
          picksByUser.set(pick.userId, userPicks);
        }
        const rows = [...picksByUser.entries()].map(([userId, userPicks]) => ({
          userId,
          score: userPicks.reduce((sum, pick) => sum + getMlbBracketPickPoints(pick.round, pick.winnerCorrect, pick.lengthCorrect), 0),
          correct: userPicks.filter(pick => pick.winnerCorrect === true).length,
          picked: userPicks.length,
        }));
        const mine = rows.find(r => r.userId === userId);
        const hasAllPicks = (mine?.picked ?? 0) >= MLB_BRACKET_SLOTS.length;
        return { poolId: pool.id, poolType, lastWinners: null, myStanding: { rank: computeRank(rows, userId), isTied: computeIsTied(rows, userId), correct: mine?.correct ?? 0, picked: mine?.picked ?? 0, hasPicks: Boolean(mine?.picked), status: !hasAllPicks && locked ? "closed" : null, eliminatedWeek: null, score: mine?.score ?? null, maxScore: MLB_MAX_SCORE }, poolName: pool.name, sport: pool.sport as string, totalPlayers: memberCountMap.get(pool.id) ?? 0 };
      }

      if (poolType === "nfl_bracket") {
        const [picks, locked] = await Promise.all([
          db.select({
            userId: nflBracketPicksTable.userId,
            round: nflBracketPicksTable.round,
            winnerCorrect: nflBracketPicksTable.winnerCorrect,
          }).from(nflBracketPicksTable).where(eq(nflBracketPicksTable.poolId, pool.id)),
          isNflBracketLocked(pool.id, pool.season, pool.sandboxMode),
        ]);
        const picksByUser = new Map<number, typeof picks>();
        for (const pick of picks) {
          const userPicks = picksByUser.get(pick.userId) ?? [];
          userPicks.push(pick);
          picksByUser.set(pick.userId, userPicks);
        }
        const rows = [...picksByUser.entries()].map(([uid, userPicks]) => ({
          userId: uid,
          score: userPicks.reduce((sum, pick) => sum + getNflBracketPickPoints(pick.round, pick.winnerCorrect), 0),
          correct: userPicks.filter((pick) => pick.winnerCorrect === true).length,
          picked: userPicks.length,
        }));
        const mine = rows.find((r) => r.userId === userId);
        const hasAllPicks = (mine?.picked ?? 0) >= NFL_BRACKET_SLOTS.length;
        return {
          poolId: pool.id,
          poolType,
          lastWinners: null,
          myStanding: {
            rank: computeRank(rows, userId),
            isTied: computeIsTied(rows, userId),
            correct: mine?.correct ?? 0,
            picked: mine?.picked ?? 0,
            hasPicks: Boolean(mine?.picked),
            status: !hasAllPicks && locked ? "closed" : null,
            eliminatedWeek: null,
            score: mine?.score ?? null,
            maxScore: NFL_MAX_SCORE,
          },
          poolName: pool.name,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
        };
      }

      // ── Crazy 8's / Fast Break Multiplier (weekly scoring) ───────────────────
      if (poolType === "crazy_8s" || poolType === "fast_break_multiplier") {
        const c8WeeklyPointsSql = poolType === "fast_break_multiplier"
          ? sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) * COALESCE(pickem_picks.locked_decimal_odds::real, 0) ELSE 0 END), 0)`
          : sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0)`;
        const c8WeeklyPointsOrderSql = poolType === "fast_break_multiplier"
          ? sql`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) * COALESCE(pickem_picks.locked_decimal_odds::real, 0) ELSE 0 END), 0) DESC`
          : sql`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0) DESC`;

        // ── NHL Hit The Ice: mirror the grid endpoint's exact date filter ──────
        // Picks store `gameDate = game.date.slice(0, 10)` (raw UTC timestamp).
        // Late Sunday games that start past midnight UTC get gameDate = Monday.
        // The leaderboard grid uses `inArray(gameDate, [satDate, sunDate])` where
        // satDate/sunDate come from getNhlWeekBounds — so we must use the same
        // filter here to stay consistent. Using `week = currentWeek` would
        // include that Monday-UTC pick, giving 1 pt too many.
        if (pool.sport === "nhl") {
          const anchor = pool.sandboxMode ? NHL_SANDBOX_ANCHOR : pool.createdAt;
          const initialPeriodStart = pool.sandboxMode ? null : pool.initialPeriodStart;
          const { days: curDays } = getNhlWeekBounds(anchor, pool.currentWeek, initialPeriodStart);
          // curDays = [satDate, sunDate] as ET YYYY-MM-DD strings
          const [satDate, sunDate] = curDays;

          let prevSatDate: string | null = null;
          let prevSunDate: string | null = null;
          if (pool.currentWeek > 1) {
            const { days: prevDays } = getNhlWeekBounds(anchor, pool.currentWeek - 1, initialPeriodStart);
            [prevSatDate, prevSunDate] = prevDays;
          }

          const nhlDateFilter = inArray(pickemPicksTable.gameDate, [satDate, sunDate]);
          const nhlPrevDateFilter = prevSatDate && prevSunDate
            ? inArray(pickemPicksTable.gameDate, [prevSatDate, prevSunDate])
            : null;

          const [initialCurrentRows, prevRows] = await Promise.all([
            db
              .select({
                userId: pickemPicksTable.userId,
                weeklyPoints: c8WeeklyPointsSql,
                picked: sql<string>`COUNT(*)`,
                correctCount: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
              })
              .from(pickemPicksTable)
              .where(and(eq(pickemPicksTable.poolId, pool.id), nhlDateFilter))
              .groupBy(pickemPicksTable.userId)
              .orderBy(c8WeeklyPointsOrderSql),
            nhlPrevDateFilter
              ? db
                  .select({
                    userId: pickemPicksTable.userId,
                    username: usersTable.username,
                    displayName: usersTable.displayName,
                    weeklyPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0)`,
                    picked: sql<string>`COUNT(*)`,
                  })
                  .from(pickemPicksTable)
                  .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
                  .where(and(eq(pickemPicksTable.poolId, pool.id), nhlPrevDateFilter))
                  .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
                  .orderBy(c8WeeklyPointsOrderSql)
              : Promise.resolve([] as { userId: number; username: string; displayName: string | null; weeklyPoints: string; picked: string }[]),
          ]);

          // Fallback: no picks yet for current NHL weekend → show most recent
          // weekend that has picks for this user (off-season / pool not started).
          let currentRows = initialCurrentRows;
          if (currentRows.length === 0) {
            const [latestPickRow] = await db
              .select({ gameDate: pickemPicksTable.gameDate })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.userId, userId),
              ))
              .orderBy(sql`${pickemPicksTable.gameDate} DESC NULLS LAST`)
              .limit(1);
            if (latestPickRow?.gameDate) {
              // Find which pool week this date belongs to by searching backwards
              // from currentWeek. Most of the time this is currentWeek - 1.
              let fallbackWeekNum = pool.currentWeek;
              for (let w = pool.currentWeek; w >= 1; w--) {
                const { days } = getNhlWeekBounds(anchor, w, initialPeriodStart);
                if (days.includes(latestPickRow.gameDate)) {
                  fallbackWeekNum = w;
                  break;
                }
              }
              const { days: fbDays } = getNhlWeekBounds(anchor, fallbackWeekNum, initialPeriodStart);
              const [fbSat, fbSun] = fbDays;
              currentRows = await db
                .select({
                  userId: pickemPicksTable.userId,
                  weeklyPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0)`,
                  picked: sql<string>`COUNT(*)`,
                  correctCount: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
                })
                .from(pickemPicksTable)
                .where(and(
                  eq(pickemPicksTable.poolId, pool.id),
                  inArray(pickemPicksTable.gameDate, [fbSat, fbSun]),
                ))
                .groupBy(pickemPicksTable.userId)
                .orderBy(c8WeeklyPointsOrderSql);
            }
          }

          const myIdx = currentRows.findIndex((r) => r.userId === userId);
          const myRow = myIdx >= 0 ? currentRows[myIdx] : null;

          const topPrevPts = prevRows.length > 0 ? Number(prevRows[0].weeklyPoints) : 0;
          const tiedPrevRows = topPrevPts > 0
            ? prevRows.filter((r) => Number(r.weeklyPoints) === topPrevPts)
            : [];
          const lastWinners =
            tiedPrevRows.length > 0
              ? tiedPrevRows.map((r) => ({
                  userId: r.userId,
                  username: r.username,
                  displayName: r.displayName ?? null,
                  score: Number(r.weeklyPoints),
                  correct: null,
                  picked: null,
                  prizeWon: computeSplitPrize(pool, tiedPrevRows.length, memberCountMap.get(pool.id) ?? 0),
                }))
              : null;

          return {
            poolId: pool.id,
            isActive: pool.isActive,
            poolName: pool.name,
            poolType,
            sport: pool.sport as string,
            totalPlayers: memberCountMap.get(pool.id) ?? 0,
            lastWinners,
            myStanding: {
              rank: myRow ? myIdx + 1 : 0,
              isTied: myRow ? currentRows.filter(r => Number(r.weeklyPoints) === Number(myRow!.weeklyPoints)).length > 1 : false,
              correct: myRow ? Number(myRow.correctCount) : 0,
              picked: myRow ? Number(myRow.picked) : 0,
              hasPicks: myRow ? Number(myRow.picked) > 0 : false,
              status: null,
              eliminatedWeek: null,
              score: myRow ? Number(myRow.weeklyPoints) : null,
              maxScore: null,
            },
          };
        }

        // ── MLB High Heat: filter by week number ──────────────────────────────
        // MLB games are afternoon/evening ET so UTC date shifting is rare; but
        // using the stored `week` column is more robust than a calendar range
        // and avoids the Mon–Sun boundary issues that broke the NHL path.
        const prevWeekNum = pool.currentWeek - 1;

        const [initialCurrentRows, prevRows] = await Promise.all([
          db
            .select({
              userId: pickemPicksTable.userId,
              weeklyPoints: c8WeeklyPointsSql,
              picked: sql<string>`COUNT(*)`,
              correctCount: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
            })
            .from(pickemPicksTable)
            .where(and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.week, pool.currentWeek),
            ))
            .groupBy(pickemPicksTable.userId)
            .orderBy(c8WeeklyPointsOrderSql),
          prevWeekNum >= 1
            ? db
                .select({
                  userId: pickemPicksTable.userId,
                  username: usersTable.username,
                  displayName: usersTable.displayName,
                  weeklyPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0)`,
                  picked: sql<string>`COUNT(*)`,
                })
                .from(pickemPicksTable)
                .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
                .where(and(
                  eq(pickemPicksTable.poolId, pool.id),
                  eq(pickemPicksTable.week, prevWeekNum),
                ))
                .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
                .orderBy(c8WeeklyPointsOrderSql)
            : Promise.resolve([] as { userId: number; username: string; displayName: string | null; weeklyPoints: string; picked: string }[]),
        ]);

        // Fallback: if pool.currentWeek has no picks yet (off-season / new pool)
        // show the most recent week that has picks. This is intentionally not
        // used for MLB High Heat status: its submission requirement is daily.
        let currentRows = initialCurrentRows;
        if (currentRows.length === 0 && pool.sport !== "mlb") {
          const [latestWeekRow] = await db
            .select({ week: pickemPicksTable.week })
            .from(pickemPicksTable)
            .where(and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.userId, userId),
            ))
            .orderBy(sql`${pickemPicksTable.week} DESC NULLS LAST`)
            .limit(1);
          if (latestWeekRow?.week != null) {
            currentRows = await db
              .select({
                userId: pickemPicksTable.userId,
                weeklyPoints: sql<string>`COALESCE(SUM(CASE WHEN pickem_picks.result = 'correct' THEN COALESCE(pickem_picks.confidence_points::integer, 0) ELSE 0 END), 0)`,
                picked: sql<string>`COUNT(*)`,
                correctCount: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.week, latestWeekRow.week),
              ))
              .groupBy(pickemPicksTable.userId)
              .orderBy(c8WeeklyPointsOrderSql);
          }
        }

        const myIdx = currentRows.findIndex((r) => r.userId === userId);
        const myRow = myIdx >= 0 ? currentRows[myIdx] : null;
        const highHeatStatus = pool.sport === "mlb"
          ? await getMlbHighHeatDailyStatus(pool.id, userId)
          : null;

        const topPrevPts = prevRows.length > 0 ? Number(prevRows[0].weeklyPoints) : 0;
        const tiedPrevRows = topPrevPts > 0
          ? prevRows.filter((r) => Number(r.weeklyPoints) === topPrevPts)
          : [];
        const lastWinners =
          tiedPrevRows.length > 0
            ? tiedPrevRows.map((r) => ({
                userId: r.userId,
                username: r.username,
                displayName: r.displayName ?? null,
                score: Number(r.weeklyPoints),
                correct: null,
                picked: null,
                prizeWon: computeSplitPrize(pool, tiedPrevRows.length, memberCountMap.get(pool.id) ?? 0),
              }))
            : null;

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolName: pool.name,
          poolType,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
          lastWinners,
          myStanding: {
            rank: myRow ? myIdx + 1 : 0,
            isTied: myRow ? currentRows.filter(r => Number(r.weeklyPoints) === Number(myRow!.weeklyPoints)).length > 1 : false,
            correct: myRow ? Number(myRow.correctCount) : 0,
            picked: highHeatStatus ? highHeatStatus.pickedCount : (myRow ? Number(myRow.picked) : 0),
            hasPicks: highHeatStatus
              ? highHeatStatus.isComplete
              : (myRow ? Number(myRow.picked) > 0 : false),
            status: null,
            eliminatedWeek: null,
            score: myRow ? Number(myRow.weeklyPoints) : null,
            maxScore: null,
          },
        };
      }

      // ── NBA ATS (weekly, scored by correct ATS covers) ─────────────────────────
      if (poolType === "nba_ats") {
        const week = pool.currentWeek;
        const prevWeek = week - 1;

        const [currentRows, prevRows] = await Promise.all([
          db
            .select({
              userId: pickemPicksTable.userId,
              correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
              picked: sql<string>`COUNT(*)`,
            })
            .from(pickemPicksTable)
            .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, week)))
            .groupBy(pickemPicksTable.userId)
            .orderBy(
              sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
              sql`COUNT(*) DESC`,
            ),
          prevWeek >= 1
            ? db
                .select({
                  userId: pickemPicksTable.userId,
                  username: usersTable.username,
                  displayName: usersTable.displayName,
                  correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
                  picked: sql<string>`COUNT(*)`,
                  graded: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} IN ('correct', 'incorrect'))`,
                })
                .from(pickemPicksTable)
                .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
                .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, prevWeek)))
                .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
                .orderBy(
                  sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
                  sql`COUNT(*) DESC`,
                )
            : Promise.resolve([] as { userId: number; username: string; displayName: string | null; correct: string; picked: string; graded: string }[]),
        ]);

        const scoredCurrent = currentRows.map((r) => ({ ...r, score: Number(r.correct) }));
        const myRow = scoredCurrent.find((r) => r.userId === userId) ?? null;
        const currentPeriodPickRows = pool.isActive
          ? await db
              .select({ gameId: pickemPicksTable.gameId })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.userId, userId),
                eq(pickemPicksTable.week, week),
              ))
          : [];
        const pickStatus = pool.isActive
          ? await (async () => {
              const games = await fetchPoolSlateGames({
                id: pool.id,
                sport: pool.sport as string,
                poolType: pool.poolType as string,
                pickFrequency: pool.pickFrequency as string,
                currentWeek: pool.currentWeek,
                season: pool.season ?? new Date().getFullYear(),
                isPreseason: pool.isPreseason,
                sandboxMode: pool.sandboxMode,
                isActive: pool.isActive,
                createdAt: pool.createdAt,
                initialPeriodStart: pool.initialPeriodStart,
              });
              return nbaAtsPeriodPickStatus(
                openSlateGames(games).map((game) => game.id),
                currentPeriodPickRows.map((row) => row.gameId),
              );
            })()
          : undefined;

        // lastWinners: finalWinner flag when pool ended; previous-week top scorer(s) while active
        let lastWinners = null;
        if (!pool.isActive) {
          const winnerRows = await db
            .select({
              userId: entriesTable.userId,
              username: usersTable.username,
              displayName: usersTable.displayName,
              prizeAmount: entriesTable.prizeAmount,
            })
            .from(entriesTable)
            .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true)));
          if (winnerRows.length > 0) {
            const winnerUserIds = winnerRows.map((w) => w.userId);
            const finalScoreRows = await db
              .select({
                userId: pickemPicksTable.userId,
                correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
                picked: sql<string>`COUNT(*)`,
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                eq(pickemPicksTable.week, week),
                inArray(pickemPicksTable.userId, winnerUserIds),
              ))
              .groupBy(pickemPicksTable.userId);
            const finalScoreMap = new Map(finalScoreRows.map((s) => [s.userId, { correct: Number(s.correct), picked: Number(s.picked) }]));
            lastWinners = winnerRows.map((w) => ({
              userId: w.userId,
              username: w.username,
              displayName: w.displayName ?? null,
              correct: finalScoreMap.get(w.userId)?.correct ?? null,
              picked: finalScoreMap.get(w.userId)?.picked ?? null,
              score: null,
              prizeWon: w.prizeAmount != null ? Number(w.prizeAmount) : null,
            }));
          }
        } else if (prevWeek >= 1) {
          const hasGraded = prevRows.some((r) => Number(r.graded) > 0);
          if (hasGraded && prevRows.length > 0) {
            const topCorrect = Number(prevRows[0].correct);
            const tiedRows = prevRows.filter((r) => Number(r.correct) === topCorrect);
            lastWinners = tiedRows.map((r) => ({
              userId: r.userId,
              username: r.username,
              displayName: r.displayName ?? null,
              correct: Number(r.correct),
              picked: Number(r.picked),
              score: null,
              prizeWon: computeSplitPrize(pool, tiedRows.length, memberCountMap.get(pool.id) ?? 0),
            }));
          }
        }

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolName: pool.name,
          poolType,
          ...(pickStatus ? { pickStatus } : {}),
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
          lastWinners,
          myStanding: {
            rank: computeRank(scoredCurrent, userId),
            isTied: computeIsTied(scoredCurrent, userId),
            correct: myRow ? Number(myRow.correct) : 0,
            picked: myRow ? Number(myRow.picked) : 0,
            hasPicks: !!myRow && Number(myRow.picked) > 0,
            status: null,
            eliminatedWeek: null,
            score: null,
            maxScore: null,
          },
        };
      }

      // ── MLB / World Cup pickem (original logic) ─────────────────────────────
      const sport = pool.sport as string;
      const isWc = sport === "worldcup";
      const isIntl = sport === "intl";
      const isWeekly = pool.pickFrequency === "weekly" && !isWc && !isIntl;

      // ── Ended daily pickem: use actual game date and entries.finalWinner ─────
      // The standard path below uses todayEt / yesterdayEt which are wrong once
      // the pool's game day has passed. For ended non-recurring daily pools we
      // look up the most recent game_date in the picks table and read lastWinners
      // directly from the entries.final_winner flag set by process-results.
      if (!isWeekly && !isWc && !isIntl && !pool.isActive) {
        const [latestDateRow] = await db
          .select({ gameDate: pickemPicksTable.gameDate })
          .from(pickemPicksTable)
          .where(eq(pickemPicksTable.poolId, pool.id))
          .orderBy(sql`${pickemPicksTable.gameDate} DESC`)
          .limit(1);

        const actualGameDate = latestDateRow?.gameDate ?? null;

        const [currentRows, winnerRows, myEntryRows] = await Promise.all([
          actualGameDate
            ? db
                .select({
                  userId: pickemPicksTable.userId,
                  correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
                  picked: sql<string>`COUNT(*)`,
                })
                .from(pickemPicksTable)
                .where(and(
                  eq(pickemPicksTable.poolId, pool.id),
                  eq(pickemPicksTable.gameDate, actualGameDate),
                ))
                .groupBy(pickemPicksTable.userId)
                .orderBy(
                  sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
                  sql`COUNT(*) DESC`,
                )
            : Promise.resolve([] as { userId: number; correct: string; picked: string }[]),
          db
            .select({
              userId: entriesTable.userId,
              username: usersTable.username,
              displayName: usersTable.displayName,
            })
            .from(entriesTable)
            .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true))),
          db
            .select({ prizeAmount: entriesTable.prizeAmount })
            .from(entriesTable)
            .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, userId)))
            .limit(1),
        ]);

        const myIdx = currentRows.findIndex((r) => r.userId === userId);
        const myRow = myIdx >= 0 ? currentRows[myIdx] : null;
        const myPrizeWon = myEntryRows[0]?.prizeAmount != null ? Number(myEntryRows[0].prizeAmount) : null;

        const lastWinners =
          winnerRows.length > 0
            ? winnerRows.map((w) => {
                const scoreRow = currentRows.find((r) => r.userId === w.userId);
                return {
                  userId: w.userId,
                  username: w.username,
                  displayName: w.displayName ?? null,
                  correct: scoreRow ? Number(scoreRow.correct) : null,
                  picked: scoreRow ? Number(scoreRow.picked) : null,
                  score: null,
                  prizeWon: computeSplitPrize(pool, winnerRows.length, memberCountMap.get(pool.id) ?? 0),
                };
              })
            : null;

        const myStanding =
          myRow != null
            ? {
                rank: myIdx + 1,
                isTied: currentRows.filter(r => Number(r.correct) === Number(myRow!.correct)).length > 1,
                correct: Number(myRow.correct),
                picked: Number(myRow.picked),
                hasPicks: Number(myRow.picked) > 0,
                status: null, eliminatedWeek: null, score: null, maxScore: null,
                prizeWon: myPrizeWon,
              }
            : { rank: 0, isTied: false, correct: 0, picked: 0, hasPicks: false, status: null, eliminatedWeek: null, score: null, maxScore: null, prizeWon: null };

        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolName: pool.name,
          poolType,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
          lastWinners,
          myStanding,
        };
      }

      // ── Ended weekly pickem: use the actual game week, not the current week ──
      // The active path below uses currentWeekBounds which is wrong once the
      // pool's game week has passed. Detect this case and look up the actual
      // game week from the picks table, mirroring the ended-daily guard above.
      if (isWeekly && !pool.isActive) {
        const [latestWeeklyRow] = await db
          .select({ gameDate: pickemPicksTable.gameDate })
          .from(pickemPicksTable)
          .where(and(
            eq(pickemPicksTable.poolId, pool.id),
            sql`${pickemPicksTable.gameDate} IS NOT NULL`,
          ))
          .orderBy(sql`${pickemPicksTable.gameDate} DESC NULLS LAST`)
          .limit(1);

        if (latestWeeklyRow?.gameDate) {
          const actualWeekBounds = pool.sport === "superleague"
            ? getSuperLeagueWeekBoundsEt(latestWeeklyRow.gameDate)
            : getWeekBoundsEt(latestWeeklyRow.gameDate);
          const [currentRows, winnerRows, myEntryRows] = await Promise.all([
            db
              .select({
                userId: pickemPicksTable.userId,
                correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
                picked: sql<string>`COUNT(*)`,
              })
              .from(pickemPicksTable)
              .where(and(
                eq(pickemPicksTable.poolId, pool.id),
                gte(pickemPicksTable.gameDate, actualWeekBounds.weekStart),
                lte(pickemPicksTable.gameDate, actualWeekBounds.weekEnd),
              ))
              .groupBy(pickemPicksTable.userId)
              .orderBy(
                sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
                sql`COUNT(*) DESC`,
              ),
            db
              .select({
                userId: entriesTable.userId,
                username: usersTable.username,
                displayName: usersTable.displayName,
              })
              .from(entriesTable)
              .innerJoin(usersTable, eq(entriesTable.userId, usersTable.id))
              .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.finalWinner, true))),
            db
              .select({ prizeAmount: entriesTable.prizeAmount })
              .from(entriesTable)
              .where(and(eq(entriesTable.poolId, pool.id), eq(entriesTable.userId, userId)))
              .limit(1),
          ]);

          const myIdx = currentRows.findIndex((r) => r.userId === userId);
          const myRow = myIdx >= 0 ? currentRows[myIdx] : null;
          const myPrizeWon = myEntryRows[0]?.prizeAmount != null ? Number(myEntryRows[0].prizeAmount) : null;

          const lastWinners =
            winnerRows.length > 0
              ? winnerRows.map((w) => {
                  const scoreRow = currentRows.find((r) => r.userId === w.userId);
                  return {
                    userId: w.userId,
                    username: w.username,
                    displayName: w.displayName ?? null,
                    correct: scoreRow ? Number(scoreRow.correct) : null,
                    picked: scoreRow ? Number(scoreRow.picked) : null,
                    score: null,
                    prizeWon: computeSplitPrize(pool, winnerRows.length, memberCountMap.get(pool.id) ?? 0),
                  };
                })
              : null;

          const myStanding =
            myRow != null
              ? {
                  rank: myIdx + 1,
                  isTied: currentRows.filter(r => Number(r.correct) === Number(myRow!.correct)).length > 1,
                  correct: Number(myRow.correct),
                  picked: Number(myRow.picked),
                  hasPicks: Number(myRow.picked) > 0,
                  status: null, eliminatedWeek: null, score: null, maxScore: null,
                  prizeWon: myPrizeWon,
                }
              : { rank: 0, isTied: false, correct: 0, picked: 0, hasPicks: false, status: null, eliminatedWeek: null, score: null, maxScore: null, prizeWon: null };

          return {
            poolId: pool.id,
            isActive: pool.isActive,
            poolName: pool.name,
            poolType,
            sport: pool.sport as string,
            totalPlayers: memberCountMap.get(pool.id) ?? 0,
            lastWinners,
            myStanding,
          };
        }
      }

      const isSuperLeagueWeekly = isWeekly && pool.sport === "superleague";
      const isMlsWeekly = isWeekly && pool.sport === "mls";
      const isChampionsLeagueWeekly = isWeekly && pool.sport === "championsleague";
      const championsLeaguePeriods = isChampionsLeagueWeekly
        ? await resolveChampionsLeaguePeriodContext(pool.id)
        : null;
      const superLeagueCurrentBounds = getSuperLeagueConfiguredPeriod(pool);
      const superLeaguePrevBounds = getSuperLeaguePreviousConfiguredPeriod(pool);
      const mlsCurrentBounds = getMlsConfiguredPeriod(pool);
      const weeklyCurrentBounds = isChampionsLeagueWeekly && championsLeaguePeriods?.current
        ? {
          weekStart: championsLeaguePeriods.current.weekStart,
          weekEnd: championsLeaguePeriods.current.weekEnd,
        }
        : isSuperLeagueWeekly
          ? superLeagueCurrentBounds
          : isMlsWeekly
            ? mlsCurrentBounds
            : currentWeekBounds;
      const weeklyPrevBounds = isChampionsLeagueWeekly && championsLeaguePeriods?.previous
        ? {
          weekStart: championsLeaguePeriods.previous.weekStart,
          weekEnd: championsLeaguePeriods.previous.weekEnd,
        }
        : isSuperLeagueWeekly
          ? superLeaguePrevBounds
          : prevWeekBounds;
      const currentStart = isWc
        ? WC_PHASES[currentWcPhase].start
        : isWeekly
        ? weeklyCurrentBounds.weekStart
        : todayEt;
      const currentEnd = isWc
        ? WC_PHASES[currentWcPhase].end
        : isWeekly
        ? weeklyCurrentBounds.weekEnd
        : todayEt;
      const prevStart = isWeekly ? weeklyPrevBounds.weekStart : yesterdayEt;
      const prevEnd = isWeekly ? weeklyPrevBounds.weekEnd : yesterdayEt;
      if (isMlsWeeklyPreStart(pool) || isSuperLeaguePreStart(pool)) {
        return {
          poolId: pool.id,
          isActive: pool.isActive,
          poolName: pool.name,
          poolType,
          sport: pool.sport as string,
          totalPlayers: memberCountMap.get(pool.id) ?? 0,
          lastWinners: [],
          myStanding: { rank: 0, isTied: false, correct: 0, picked: 0, hasPicks: false, status: null, eliminatedWeek: null, score: null, maxScore: null, prizeWon: null },
          poolNotStarted: true,
          startsAt: weeklyCurrentBounds.weekStart,
        };
      }

      const currentWhere = isChampionsLeagueWeekly && championsLeaguePeriods?.current
        ? and(
          eq(pickemPicksTable.poolId, pool.id),
          inArray(pickemPicksTable.gameDate, championsLeaguePeriods.current.dates),
        )
        : isChampionsLeagueWeekly
          ? and(
            eq(pickemPicksTable.poolId, pool.id),
            eq(pickemPicksTable.gameDate, "__no_active_cl_period__"),
          )
          : and(
            eq(pickemPicksTable.poolId, pool.id),
            gte(pickemPicksTable.gameDate, currentStart),
            lte(pickemPicksTable.gameDate, currentEnd),
          );
      const prevWhere = isChampionsLeagueWeekly && championsLeaguePeriods?.previous
        ? and(
          eq(pickemPicksTable.poolId, pool.id),
          inArray(pickemPicksTable.gameDate, championsLeaguePeriods.previous.dates),
        )
        : and(
          eq(pickemPicksTable.poolId, pool.id),
          gte(pickemPicksTable.gameDate, prevStart),
          lte(pickemPicksTable.gameDate, prevEnd),
        );

      const [prevRows, currentRows] = await Promise.all([
        db
          .select({
            userId: pickemPicksTable.userId,
            username: usersTable.username,
            displayName: usersTable.displayName,
            correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
            picked: sql<string>`COUNT(*)`,
            graded: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} IN ('correct','incorrect','postponed'))`,
          })
          .from(pickemPicksTable)
          .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
          .where(prevWhere)
          .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
          .orderBy(
            sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
            sql`COUNT(*) DESC`,
          ),
        db
          .select({
            userId: pickemPicksTable.userId,
            correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
            picked: sql<string>`COUNT(*)`,
          })
          .from(pickemPicksTable)
          .where(currentWhere)
          .groupBy(pickemPicksTable.userId)
          .orderBy(
            sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
            sql`COUNT(*) DESC`,
          ),
      ]);

      const dashboardPartialPool = pool.isActive && (
        isSuperLeagueWeekly
        || (pool.sport === "nhl" && isWeekly)
      );
      const currentPeriodPickRows = dashboardPartialPool
        ? await db
            .select({ gameId: pickemPicksTable.gameId })
            .from(pickemPicksTable)
            .where(and(
              eq(pickemPicksTable.poolId, pool.id),
              eq(pickemPicksTable.userId, userId),
              pool.sport === "nhl" ? eq(pickemPicksTable.week, pool.currentWeek) : currentWhere,
            ))
        : [];
      const pickStatus = dashboardPartialPool
        ? await getDashboardPickStatus(pool, currentPeriodPickRows.map((row) => row.gameId))
        : undefined;

      const allGradedPrev = prevRows.length > 0 && prevRows.every((r) => Number(r.graded) === Number(r.picked));
      const topCorrect = prevRows.length > 0 ? Number(prevRows[0].correct) : 0;
      let tiedPrevRows = allGradedPrev ? prevRows.filter(r => Number(r.correct) === topCorrect) : [];

      // Resolve tied top scorers via tiebreaker proximity (mirrors auto-eliminator + prev-week-results logic).
      // Only runs for MLB/NHL when there are 2+ tied leaders and all picks are graded.
      if (tiedPrevRows.length > 1) {
        const tbSport = pool.sport as string;
        const isMlbDash = tbSport === "mlb";
        const isNhlDash = tbSport === "nhl";
        if (isMlbDash || isNhlDash) {
          const prevWeekEndDate = prevWeekBounds.weekEnd; // YYYY-MM-DD
          const tiedUserIds = tiedPrevRows.map(r => r.userId);
          try {
            const sundayGames = await fetchGamesForDate(tbSport, prevWeekEndDate.replace(/-/g, ""));
            if (sundayGames && sundayGames.length > 0) {
              const sortedGames = [...sundayGames].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
              const lastGame = sortedGames[sortedGames.length - 1]!;
              if (lastGame.isCompleted) {
                // Fetch tiebreaker guesses for tied users
                const tbRows = await db
                  .select(isMlbDash
                    ? { userId: entriesTable.userId, tiebreakerRuns: entriesTable.tiebreakerRuns, tiebreakerStrikeouts: entriesTable.tiebreakerStrikeouts }
                    : { userId: entriesTable.userId, tiebreakerShotsOnGoal: entriesTable.tiebreakerShotsOnGoal, tiebreakerPenaltyMinutes: entriesTable.tiebreakerPenaltyMinutes })
                  .from(entriesTable)
                  .where(and(eq(entriesTable.poolId, pool.id), inArray(entriesTable.userId, tiedUserIds)));

                let resolvedIds: Set<number> | null = null;
                if (isMlbDash) {
                  const actualRuns = (lastGame.homeScore ?? 0) + (lastGame.awayScore ?? 0);
                  const actualSO = await fetchDailyStrikeouts([lastGame], prevWeekEndDate);
                  const primaryGuesses = new Map<number, number | null>(
                    tbRows.map((e) => [e.userId as number, (e as any).tiebreakerRuns ?? null]),
                  );
                  const secondaryGuesses = new Map<number, number | null>(
                    tbRows.map((e) => [e.userId as number, (e as any).tiebreakerStrikeouts ?? null]),
                  );
                  resolvedIds = resolveSequentialTiebreaker(
                    tiedUserIds, primaryGuesses, secondaryGuesses, actualRuns, actualSO,
                  );
                } else {
                  // NHL — skip sandbox pools (game IDs don't match real schedule)
                  if (!pool.sandboxMode) {
                    const stats = await fetchNhlTiebreakerStats(lastGame.id);
                    const primaryGuesses = new Map<number, number | null>(
                      tbRows.map((e) => [e.userId as number, (e as any).tiebreakerShotsOnGoal ?? null]),
                    );
                    const secondaryGuesses = new Map<number, number | null>(
                      tbRows.map((e) => [e.userId as number, (e as any).tiebreakerPenaltyMinutes ?? null]),
                    );
                    resolvedIds = resolveSequentialTiebreaker(
                      tiedUserIds, primaryGuesses, secondaryGuesses,
                      stats.shotsOnGoal ?? null, stats.penaltyMinutes ?? null,
                    );
                  }
                }
                if (resolvedIds) {
                  tiedPrevRows = tiedPrevRows.filter(r => resolvedIds!.has(r.userId));
                }
              }
            }
          } catch {
            // Tiebreaker resolution failed (e.g. ESPN or stats API unavailable) — fall back to even split
          }
        }
      }

      const lastWinners =
        tiedPrevRows.length > 0
          ? tiedPrevRows.map(r => ({
              userId: r.userId,
              username: r.username,
              displayName: r.displayName ?? null,
              correct: Number(r.correct),
              picked: Number(r.picked),
              prizeWon: isChampionsLeagueWeekly
                ? null
                : computeSplitPrize(pool, tiedPrevRows.length, memberCountMap.get(pool.id) ?? 0),
            }))
          : null;

      const myIdx = currentRows.findIndex((r) => r.userId === userId);
      const hasPicks = myIdx >= 0 && Number(currentRows[myIdx].picked) > 0;
      const myStanding =
        myIdx >= 0
          ? {
              rank: myIdx + 1,
              isTied: currentRows.filter(r => Number(r.correct) === Number(currentRows[myIdx].correct)).length > 1,
              correct: Number(currentRows[myIdx].correct),
              picked: Number(currentRows[myIdx].picked),
              hasPicks,
              status: null, eliminatedWeek: null, score: null, maxScore: null,
            }
          : { rank: 0, isTied: false, correct: 0, picked: 0, hasPicks, status: null, eliminatedWeek: null, score: null, maxScore: null };

      return {
        poolId: pool.id,
        isActive: pool.isActive,
        poolName: pool.name,
        poolType,
        ...(pickStatus ? { pickStatus } : {}),
        sport: pool.sport as string,
        totalPlayers: memberCountMap.get(pool.id) ?? 0,
        lastWinners,
        myStanding,
      };
    }),
  );

  res.json(results);
});

export default router;
