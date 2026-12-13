import { db, entriesTable, pickemPicksTable, pickRemindersTable, picksTable, pool as pgPool, poolsTable, usersTable, nflDivisionPredictorPicksTable, nhlDivisionPredictorPicksTable, groupStagePredictorPicksTable, wcBracketPicksTable, mlbBracketPicksTable } from "@workspace/db";
import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import { getDailyPickDeadline, getMlbWeekBounds, getTodayEtDate, fetchGamesForDate, fetchNbaGamesByWeek, fetchNflGamesByWeek, fetchNhlGamesByWeek, getNhlWeekBounds, NBA_SANDBOX_ANCHOR, NHL_SANDBOX_ANCHOR, type EspnGame } from "./espn";
import { isNhlWeekendOfficePool, nhlSaturdaySevenPmLockInstant } from "./nhl-slate-reveal";
import { sendPickReminderEmail } from "./mailer";
import { countSubmittedPickemGames, resolveNflGameIds, resolveNflSelectableGames, resolvePickemPeriod, type PickemPeriod } from "../routes/pick-status";
import { logger } from "./logger";
export { canStartReminderPass, incompleteEligibleUserIds, isReminderEligiblePool, reminderDeliveryState, reminderPeriodKey, reminderStageForDeadline, reminderTimingFromGames, shouldClaimReminder } from "./pick-reminder-windows";
import { canStartReminderPass, incompleteEligibleUserIds, isReminderEligiblePool, nextUnpickedGameReminderTiming, reminderDeliveryState, reminderPeriodKey, reminderStageForDeadline, reminderStageForNbaWeekendSaturdayLock, reminderTimingFromGames } from "./pick-reminder-windows";
import { fetchNbaSurvivorGamesByWeek } from "./nba-survivor-slate";
import { nbaAtsRequiredPickCount } from "./nba-ats-picks";
import {
  crazyEightsConfidenceRequired,
  crazyEightsRequiredPickCount,
  resolveCrazyEightsPickemPeriod,
  resolveCrazyEightsReminderDeadline,
  type CrazyEightsPickemPeriod,
} from "./crazy-eights-reminder";
import { isCrazyEightsFamilyPoolType, isFastBreakMultiplierPool } from "./fast-break-pool";
import { MULTIPLIER_MAX_PICKS } from "./crazy-eights-multiplier-submit";
import { runMultiplierLinesReadyNotifications } from "./nba-multiplier-lines-notify";
import { runNbaMultiplierSundayIncompleteReminders } from "./nba-multiplier-sunday-incomplete-remind";
import { isNbaAtsPool } from "./nba-ats-period";
import {
  fetchNbaWeekendSlateGames,
  nbaWeekendPickRemindersUnblocked,
  resolveNbaWeekendFirstKickoffReminderResolution,
} from "./nba-weekend-pick-reminders";
import { calendarSurvivorPickRemindersUnblocked } from "./calendar-survivor-platform-promotion";
import { isNbaWeekendOfficePool, usesNbaWeekendSaturdayOfficeLockReminders } from "./nba-slate-reveal";
import { reminderStageBeforeFirstTip } from "./pick-reminder-windows";
import {
  isDivisionPredictorPool,
  requiredDivisionPickCount,
  resolveDivisionPredictorReminderDeadline,
} from "./division-predictor-reminder";
import {
  isOneShotPoolReminderType,
  requiredOneShotPickCount,
  resolveOneShotPoolReminderDeadline,
} from "./one-shot-pool-reminders";
import {
  isNflOfficeWeeklyReminderPool,
  isNflOfficeConfidencePool,
  nflOfficeConfidenceReminderRequiredGameIds,
  reminderStageBeforeNflSundayOfficeLock,
  resolveNflOfficeWeekOpenReminder,
  resolveNflSundayOfficeLockReminder,
  fetchNflOfficeWeekGames,
} from "./nfl-office-pick-reminders";

const SURVIVOR_TYPES = new Set(["season", "weekly", "mid_season", "dirty_dozen"]);
const MINUTE = 60_000;
type ReminderLockClient = {
  query: (query: string, values?: unknown[]) => Promise<{ rows: Array<{ locked?: boolean }> }>;
  release: () => void;
};

function selectable(games: EspnGame[]) {
  return games.filter((game) => !game.isPostponed && game.status !== "suspended" && game.status !== "postponed");
}

async function gamesForPool(pool: typeof poolsTable.$inferSelect): Promise<EspnGame[]> {
  const today = getTodayEtDate();
  if (pool.poolType === "nfl_confidence" || pool.poolType === "nfl_confidence_weekly") {
    return fetchNflGamesByWeek(pool.currentWeek, pool.season, pool.isPreseason ? 1 : 2);
  }
  if (pool.pickFrequency === "daily") return fetchGamesForDate("mlb", today.replace(/-/g, ""));
  if (pool.sport === "nhl") {
    return fetchNhlGamesByWeek(
      pool.sandboxMode ? NHL_SANDBOX_ANCHOR : pool.createdAt,
      pool.currentWeek,
      pool.isPreseason ? 1 : 2,
      pool.initialPeriodStart,
    );
  }
  if (pool.sport === "nba") {
    const anchor = pool.sandboxMode ? NBA_SANDBOX_ANCHOR : pool.createdAt;
    if (pool.poolType === "season") return fetchNbaSurvivorGamesByWeek(anchor, pool.currentWeek);
    return fetchNbaGamesByWeek(anchor, pool.currentWeek);
  }
  if (pool.sport === "nfl") return fetchNflGamesByWeek(pool.currentWeek, pool.season, pool.isPreseason ? 1 : 2);
  const period = await resolvePickemPeriod(pool);
  if (!period) return [];
  const dates = period.kind === "date" ? [period.date] : period.kind === "range" ? dateRange(period.start, period.end) : [];
  return (await Promise.all(dates.map((date) => fetchGamesForDate(pool.sport, date.replace(/-/g, ""))))).flat();
}

function dateRange(start: string, end: string): string[] {
  const output: string[] = [];
  for (let current = new Date(`${start}T12:00:00Z`), finish = new Date(`${end}T12:00:00Z`); current <= finish; current = new Date(current.getTime() + 86_400_000)) output.push(current.toISOString().slice(0, 10));
  return output;
}

type ReminderGame = { id: string; date: string };
type PerGameReminderContext = { games: ReminderGame[]; lockOffsetMs: number };
export type ReminderEligibilityContext = {
  period?: PickemPeriod;
  nflGameIds?: Set<string>;
  perGame?: PerGameReminderContext;
  weekendFirstKickoff?: Date;
  wcRoundEventIds?: string[];
  nflWeekOpenReminder?: boolean;
  nflFirstGameId?: string;
  nflSundayOfficeLock?: boolean;
  /** Live NHL weekly pick'em: reminders anchor to Saturday 7 PM ET lock, not later puck drops. */
  nhlWeekendSaturdayLock?: Date;
};

function usesWeekendFirstKickoffReminderStage(pool: typeof poolsTable.$inferSelect): boolean {
  if (isNbaWeekendOfficePool(pool)) {
    return pool.poolType === "crazy_8s"
      || pool.poolType === "fast_break_multiplier"
      || pool.poolType === "nba_ats";
  }
  return isNhlWeekendOfficePool(pool) && pool.poolType === "crazy_8s";
}

export type ReminderResolution = { deadline: Date; periodKey: string; context: ReminderEligibilityContext };

type IncompleteReminderUser = { id: number; email: string; submittedGameIds: Set<string> };

function pickemPeriodCondition(pool: typeof poolsTable.$inferSelect, context: ReminderEligibilityContext) {
  const period = pool.poolType === "nfl_confidence" || pool.poolType === "nfl_confidence_weekly"
    ? null
    : context.period;
  return !period || period.kind === "week" ? eq(pickemPicksTable.week, pool.currentWeek)
    : period.kind === "date" ? eq(pickemPicksTable.gameDate, period.date)
    : and(gte(pickemPicksTable.gameDate, period.start), lte(pickemPicksTable.gameDate, period.end));
}

async function incompleteUsers(pool: typeof poolsTable.$inferSelect, context: ReminderEligibilityContext = {}, onlyUserId?: number): Promise<IncompleteReminderUser[]> {
  const members = await db.select({ id: usersTable.id, email: usersTable.email, status: entriesTable.status, emailVerifiedAt: usersTable.emailVerifiedAt, remindersEnabled: usersTable.remindersEnabled })
    .from(entriesTable).innerJoin(usersTable, eq(usersTable.id, entriesTable.userId))
    .where(and(eq(entriesTable.poolId, pool.id), onlyUserId === undefined ? undefined : eq(usersTable.id, onlyUserId)));
  const memberById = new Map(members.map((member) => [member.id, member]));
  if (members.length === 0) return [];
  if (isOneShotPoolReminderType(pool.poolType)) {
    const required = requiredOneShotPickCount(pool.poolType, context.wcRoundEventIds?.length ?? 0);
    if (pool.poolType === "wc_bracket" && required === 0) return [];

    let pickCountByUser = new Map<number, number>();
    if (pool.poolType === "group_stage_predictor") {
      const rows = await db
        .select({ userId: groupStagePredictorPicksTable.userId })
        .from(groupStagePredictorPicksTable)
        .where(eq(groupStagePredictorPicksTable.poolId, pool.id));
      for (const row of rows) {
        pickCountByUser.set(row.userId, (pickCountByUser.get(row.userId) ?? 0) + 1);
      }
    } else if (pool.poolType === "mlb_bracket") {
      const rows = await db
        .select({ userId: mlbBracketPicksTable.userId })
        .from(mlbBracketPicksTable)
        .where(eq(mlbBracketPicksTable.poolId, pool.id));
      for (const row of rows) {
        pickCountByUser.set(row.userId, (pickCountByUser.get(row.userId) ?? 0) + 1);
      }
    } else {
      const eventIds = context.wcRoundEventIds ?? [];
      const rows = await db
        .select({ userId: wcBracketPicksTable.userId })
        .from(wcBracketPicksTable)
        .where(and(
          eq(wcBracketPicksTable.poolId, pool.id),
          inArray(wcBracketPicksTable.espnEventId, eventIds),
        ));
      for (const row of rows) {
        pickCountByUser.set(row.userId, (pickCountByUser.get(row.userId) ?? 0) + 1);
      }
    }

    const completed = new Set(
      members.filter((member) => (pickCountByUser.get(member.id) ?? 0) >= required).map((member) => member.id),
    );
    const ids = incompleteEligibleUserIds(
      members.map((member) => ({ ...member, emailVerified: member.emailVerifiedAt !== null })),
      completed,
      false,
    );
    return ids
      .filter((id) => onlyUserId === undefined || id === onlyUserId)
      .map((id) => ({ id, email: memberById.get(id)!.email, submittedGameIds: new Set<string>() }));
  }
  if (isDivisionPredictorPool(pool.poolType)) {
    const required = requiredDivisionPickCount(pool.poolType);
    const pickTable = pool.poolType === "nfl_division_predictor"
      ? nflDivisionPredictorPicksTable
      : nhlDivisionPredictorPicksTable;
    const rows = await db
      .select({ userId: pickTable.userId, divisionName: pickTable.divisionName })
      .from(pickTable)
      .where(eq(pickTable.poolId, pool.id));
    const divisionsByUser = new Map<number, Set<string>>();
    for (const row of rows) {
      if (!divisionsByUser.has(row.userId)) divisionsByUser.set(row.userId, new Set());
      divisionsByUser.get(row.userId)!.add(row.divisionName);
    }
    const completed = new Set(
      members.filter((member) => (divisionsByUser.get(member.id)?.size ?? 0) >= required).map((member) => member.id),
    );
    const ids = incompleteEligibleUserIds(
      members.map((member) => ({ ...member, emailVerified: member.emailVerifiedAt !== null })),
      completed,
      false,
    );
    return ids
      .filter((id) => onlyUserId === undefined || id === onlyUserId)
      .map((id) => ({ id, email: memberById.get(id)!.email, submittedGameIds: new Set<string>() }));
  }
  if (SURVIVOR_TYPES.has(pool.poolType)) {
    const rows = await db.select({ userId: picksTable.userId }).from(picksTable).where(and(eq(picksTable.poolId, pool.id), eq(picksTable.week, pool.currentWeek), pool.pickFrequency === "daily" ? eq(picksTable.pickDate, getTodayEtDate()) : undefined));
    const ids = incompleteEligibleUserIds(members.map((member) => ({ ...member, emailVerified: member.emailVerifiedAt !== null })), new Set(rows.map((row) => row.userId)), true);
    return ids.map((id) => ({ id, email: memberById.get(id)!.email, submittedGameIds: new Set<string>() }));
  }
  if (context.nflWeekOpenReminder && context.nflFirstGameId) {
    const firstId = context.nflFirstGameId;
    const confidenceRequired = pool.poolType === "nfl_confidence" || pool.poolType === "nfl_confidence_weekly";
    const rows = await db
      .select({
        userId: pickemPicksTable.userId,
        gameId: pickemPicksTable.gameId,
        confidencePoints: pickemPicksTable.confidencePoints,
      })
      .from(pickemPicksTable)
      .where(and(eq(pickemPicksTable.poolId, pool.id), eq(pickemPicksTable.week, pool.currentWeek)));
    const completed = new Set(
      members.filter((member) => {
        const pick = rows.find((row) => row.userId === member.id && row.gameId === firstId);
        if (!pick) return false;
        return !(confidenceRequired && pick.confidencePoints == null);
      }).map((member) => member.id),
    );
    const ids = incompleteEligibleUserIds(
      members.map((member) => ({ ...member, emailVerified: member.emailVerifiedAt !== null })),
      completed,
      false,
    );
    const submittedByUser = new Map<number, Set<string>>();
    for (const row of rows) {
      if (row.gameId !== firstId || (confidenceRequired && row.confidencePoints == null)) continue;
      if (!submittedByUser.has(row.userId)) submittedByUser.set(row.userId, new Set());
      submittedByUser.get(row.userId)!.add(row.gameId);
    }
    return ids
      .filter((id) => onlyUserId === undefined || id === onlyUserId)
      .map((id) => ({
        id,
        email: memberById.get(id)!.email,
        submittedGameIds: submittedByUser.get(id) ?? new Set<string>(),
      }));
  }
  const period = pool.poolType === "nfl_confidence" || pool.poolType === "nfl_confidence_weekly"
    ? null
    : context.period ?? (isCrazyEightsFamilyPoolType(pool.poolType)
      ? await resolveCrazyEightsPickemPeriod(pool)
      : await resolvePickemPeriod(pool));
  let gameIds = period?.gameIds ?? context.nflGameIds ?? await resolveNflGameIds(pool);
  if (isNflOfficeConfidencePool(pool.poolType as string)) {
    const games = await fetchNflOfficeWeekGames(pool);
    gameIds = nflOfficeConfidenceReminderRequiredGameIds(pool, games, Date.now());
  }
  const resolvedContext = period === context.period ? context : { ...context, period: period ?? undefined };
  const condition = pickemPeriodCondition(pool, resolvedContext);
  const rows = await db.select({ userId: pickemPicksTable.userId, gameId: pickemPicksTable.gameId, confidencePoints: pickemPicksTable.confidencePoints })
    .from(pickemPicksTable).where(and(eq(pickemPicksTable.poolId, pool.id), condition));
  const submitted = countSubmittedPickemGames(
    rows,
    gameIds,
    pool.poolType === "nfl_confidence" || pool.poolType === "nfl_confidence_weekly" || crazyEightsConfidenceRequired(pool),
  );
  const requiredPickCount = pool.poolType === "nba_ats"
    ? nbaAtsRequiredPickCount(gameIds.size)
    : isCrazyEightsFamilyPoolType(pool.poolType)
      ? crazyEightsRequiredPickCount(pool, resolvedContext.period, gameIds)
      : gameIds.size;
  const completed = new Set(
    members.filter((member) => (submitted.get(member.id) ?? 0) >= requiredPickCount).map((member) => member.id),
  );
  const ids = incompleteEligibleUserIds(members.map((member) => ({ ...member, emailVerified: member.emailVerifiedAt !== null })), completed, false);
  const confidenceRequired = pool.poolType === "nfl_confidence"
    || pool.poolType === "nfl_confidence_weekly"
    || crazyEightsConfidenceRequired(pool);
  const submittedByUser = new Map<number, Set<string>>();
  for (const row of rows) {
    if (!gameIds.has(row.gameId) || (confidenceRequired && row.confidencePoints == null)) continue;
    if (!submittedByUser.has(row.userId)) submittedByUser.set(row.userId, new Set());
    submittedByUser.get(row.userId)!.add(row.gameId);
  }
  return ids.map((id) => ({
    id,
    email: memberById.get(id)!.email,
    submittedGameIds: submittedByUser.get(id) ?? new Set<string>(),
  }));
}

function effectiveReminderTiming(
  resolved: ReminderResolution,
  user: IncompleteReminderUser,
  now: Date,
): { deadline: Date; periodKey: string } | null {
  if (resolved.context.nhlWeekendSaturdayLock) {
    const lockAt = resolved.context.nhlWeekendSaturdayLock;
    if (now.getTime() >= lockAt.getTime()) return null;
    return { deadline: lockAt, periodKey: resolved.periodKey };
  }
  if (resolved.context.nflSundayOfficeLock || resolved.context.nflWeekOpenReminder) {
    return { deadline: resolved.deadline, periodKey: resolved.periodKey };
  }
  if (!resolved.context.perGame) {
    return { deadline: resolved.deadline, periodKey: resolved.periodKey };
  }
  return nextUnpickedGameReminderTiming({
    ...resolved.context.perGame,
    submittedGameIds: user.submittedGameIds,
    now,
    basePeriodKey: resolved.periodKey,
  });
}

async function currentReminderTiming(
  pool: typeof poolsTable.$inferSelect,
  userId: number,
  resolved: ReminderResolution,
  now: Date,
): Promise<{ deadline: Date; periodKey: string } | null> {
  const [user] = await incompleteUsers(pool, resolved.context, userId);
  return user ? effectiveReminderTiming(resolved, user, now) : null;
}

function reminderStageForResolvedPool(
  pool: typeof poolsTable.$inferSelect,
  now: Date,
  deadline: Date,
  weekendFirstKickoff?: Date,
  nflSundayOfficeLock?: boolean,
): "24h" | "final" | null {
  if (nflSundayOfficeLock) {
    return reminderStageBeforeNflSundayOfficeLock(now, deadline);
  }
  if (weekendFirstKickoff && usesWeekendFirstKickoffReminderStage(pool)) {
    return reminderStageBeforeFirstTip(now, weekendFirstKickoff);
  }
  if (usesNbaWeekendSaturdayOfficeLockReminders(pool)) {
    return reminderStageForNbaWeekendSaturdayLock(now, deadline);
  }
  return reminderStageForDeadline(now, deadline);
}

export async function resolveReminderDeadline(pool: typeof poolsTable.$inferSelect): Promise<ReminderResolution | null> {
  if (isDivisionPredictorPool(pool.poolType)) {
    const timing = await resolveDivisionPredictorReminderDeadline(pool);
    return timing && { ...timing, context: {} };
  }
  if (isOneShotPoolReminderType(pool.poolType)) {
    const timing = await resolveOneShotPoolReminderDeadline(pool);
    return timing && {
      deadline: timing.deadline,
      periodKey: timing.periodKey,
      context: {
        ...(timing.wcRoundEventIds ? { wcRoundEventIds: timing.wcRoundEventIds } : {}),
      },
    };
  }
  if (isNflOfficeWeeklyReminderPool(pool)) {
    return resolveNflOfficeWeekOpenReminder(pool);
  }
  if (pool.poolType === "pickem_season") {
    const games = await resolveNflSelectableGames(pool);
    const timing = reminderTimingFromGames({ kind: "pickem", season: pool.season, week: pool.currentWeek, games });
    return timing && {
      ...timing,
      context: {
        nflGameIds: new Set(games.map((game) => game.id)),
        perGame: { games, lockOffsetMs: 0 },
      },
    };
  }
  if (pool.poolType === "nfl_confidence" || pool.poolType === "nfl_confidence_weekly") {
    const games = await resolveNflSelectableGames(pool);
    const timing = reminderTimingFromGames({ kind: "confidence", season: pool.season, week: pool.currentWeek, games });
    return timing && { ...timing, context: { nflGameIds: new Set(games.map((game) => game.id)) } };
  }
  if (SURVIVOR_TYPES.has(pool.poolType)) {
    if (pool.pickFrequency === "daily") {
      const deadline = getDailyPickDeadline(await gamesForPool(pool));
      const timing = reminderTimingFromGames({ kind: "survivor", daily: true, week: pool.currentWeek, date: getTodayEtDate(), games: [], dailyDeadline: deadline });
      return timing && { ...timing, context: {} };
    }
    if (pool.sport === "mlb") {
      const bounds = getMlbWeekBounds(pool.createdAt, pool.currentWeek);
      return { deadline: bounds.deadline, periodKey: reminderPeriodKey({ start: bounds.days[0], end: bounds.days.at(-1), season: pool.season, week: pool.currentWeek }), context: {} };
    }
    const games = selectable(await gamesForPool(pool));
    const first = Math.min(...games.map((game) => new Date(game.date).getTime()));
    const timing = reminderTimingFromGames({ kind: "survivor", season: pool.season, week: pool.currentWeek, games });
    return timing && { ...timing, context: {} };
  }
  if (isCrazyEightsFamilyPoolType(pool.poolType)) {
    const resolved = await resolveCrazyEightsReminderDeadline(pool);
    if (!resolved) return null;
    return {
      deadline: resolved.deadline,
      periodKey: resolved.periodKey,
      context: {
        period: resolved.period,
        ...(resolved.weekendFirstKickoff ? { weekendFirstKickoff: resolved.weekendFirstKickoff } : {}),
      },
    };
  }
  if (isNbaAtsPool(pool)) {
    const { games, weekStart, weekEnd } = await fetchNbaWeekendSlateGames(pool);
    if (games.length === 0) return null;
    const gameIds = new Set(games.map((g) => g.id));
    const period: CrazyEightsPickemPeriod = {
      kind: "week",
      games,
      gameIds,
      confidenceRequired: false,
    };
    const timing = reminderTimingFromGames({
      kind: "pickem",
      start: weekStart,
      end: weekEnd,
      week: pool.currentWeek,
      games,
    });
    if (!timing) return null;
    return {
      ...timing,
      context: {
        period,
        perGame: {
          games: games.map((g) => ({ id: g.id, date: g.date })),
          lockOffsetMs: 5 * MINUTE,
        },
      },
    };
  }
  const period = await resolvePickemPeriod(pool);
  if (!period) return null;
  const weeklyDates = period.kind === "week"
    ? period.games.map((game) => game.date.slice(0, 10)).sort()
    : [];
  const timing = reminderTimingFromGames({
    kind: "pickem",
    daily: period.kind === "date",
    date: period.kind === "date" ? period.date : undefined,
    start: period.kind === "range" ? period.start : weeklyDates[0],
    end: period.kind === "range" ? period.end : weeklyDates.at(-1),
    season: pool.season,
    week: pool.currentWeek,
    games: period.games,
    dailyDeadline: period.kind === "date" ? getDailyPickDeadline(period.games) : undefined,
  });
  if (!timing) return null;

  const liveNhlWeeklyPickem =
    !pool.sandboxMode
    && pool.sport === "nhl"
    && pool.poolType === "pickem"
    && pool.pickFrequency === "weekly"
    && isNhlWeekendOfficePool(pool);
  if (liveNhlWeeklyPickem) {
    const bounds = getNhlWeekBounds(
      pool.createdAt instanceof Date ? pool.createdAt : new Date(pool.createdAt),
      pool.currentWeek,
      pool.initialPeriodStart,
    );
    const saturdayEt = bounds.days[0] ?? null;
    const lockAt = nhlSaturdaySevenPmLockInstant(
      period.games.map((game) => game.date),
      saturdayEt,
    );
    if (lockAt) {
      return {
        deadline: lockAt,
        periodKey: timing.periodKey,
        context: {
          period,
          nhlWeekendSaturdayLock: lockAt,
        },
      };
    }
  }

  return {
    ...timing,
    context: {
      period,
      perGame: pool.poolType === "pickem" || pool.poolType === "nba_ats"
        ? { games: period.games.map((game) => ({ id: game.id, date: game.date })), lockOffsetMs: 5 * MINUTE }
        : undefined,
    },
  };
}

let passRunning = false;
const REMINDER_ADVISORY_LOCK = 710_824_003;

export async function runPickReminders(options: { now?: Date; sender?: typeof sendPickReminderEmail; appUrl?: string; poolIds?: number[]; includeSandbox?: boolean; resolver?: (pool: typeof poolsTable.$inferSelect) => Promise<ReminderResolution | null> } = {}): Promise<{ claimed: number; sent: number; failed: number }> {
  if (!canStartReminderPass(passRunning, true)) {
    logger.info("Pick reminder pass skipped: already running in this process");
    return { claimed: 0, sent: 0, failed: 0 };
  }
  passRunning = true;
  let client: ReminderLockClient | null = null;
  try {
    client = await pgPool.connect() as unknown as ReminderLockClient;
    const lock = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [REMINDER_ADVISORY_LOCK]);
    if (!canStartReminderPass(false, lock.rows[0]?.locked === true)) {
      logger.info("Pick reminder pass skipped: another replica holds advisory lock");
      return { claimed: 0, sent: 0, failed: 0 };
    }
    return await runPickRemindersLocked(options);
  } finally {
    if (client) {
      await client.query("SELECT pg_advisory_unlock($1)", [REMINDER_ADVISORY_LOCK]).catch((err: unknown) => logger.error({ err }, "Pick reminder advisory unlock failed"));
      client.release();
    }
    passRunning = false;
  }
}

async function poolReminderResolutions(
  pool: typeof poolsTable.$inferSelect,
  now: Date,
  resolver?: (pool: typeof poolsTable.$inferSelect) => Promise<ReminderResolution | null>,
): Promise<ReminderResolution[]> {
  const primary = await (resolver ?? resolveReminderDeadline)(pool);
  const resolutions = primary ? [primary] : [];
  if (usesNbaWeekendSaturdayOfficeLockReminders(pool) || isNbaAtsPool(pool)) {
    const firstTip = await resolveNbaWeekendFirstKickoffReminderResolution(pool);
    if (firstTip) {
      resolutions.push({
        deadline: firstTip.deadline,
        periodKey: firstTip.periodKey,
        context: {
          period: firstTip.period,
          weekendFirstKickoff: firstTip.weekendFirstKickoff,
        },
      });
    }
  }
  if (isNflOfficeWeeklyReminderPool(pool)) {
    const sunday = await resolveNflSundayOfficeLockReminder(pool, now);
    if (sunday) resolutions.push(sunday);
  }
  return resolutions;
}

async function runPickRemindersLocked(options: { now?: Date; sender?: typeof sendPickReminderEmail; appUrl?: string; poolIds?: number[]; includeSandbox?: boolean; resolver?: (pool: typeof poolsTable.$inferSelect) => Promise<ReminderResolution | null> }): Promise<{ claimed: number; sent: number; failed: number }> {
  const now = options.now ?? new Date();
  const sender = options.sender ?? sendPickReminderEmail;
  const appUrl = (options.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  let claimed = 0, sent = 0, failed = 0;
  if (options.poolIds && options.poolIds.length === 0) return { claimed, sent, failed };
  const pools = await db.select().from(poolsTable).where(and(
    eq(poolsTable.isActive, true),
    or(
      eq(poolsTable.isRecurring, true),
      and(eq(poolsTable.isRecurring, false), inArray(poolsTable.poolType, ["pickem", "pickem_season", "nfl_confidence", "nfl_confidence_weekly", "nba_ats", "nfl_division_predictor", "nhl_division_predictor", "group_stage_predictor", "wc_bracket", "mlb_bracket"])),
    ),
    options.poolIds ? inArray(poolsTable.id, options.poolIds) : undefined,
  ));
  for (const pool of pools) {
    // Sandbox schedules are historical and their UIs may bypass timing locks. Never
    // email them by default; only explicit development/test callers may opt in.
    if (!isReminderEligiblePool(pool, options.includeSandbox ?? false)) continue;
    try {
      const resolutions = await poolReminderResolutions(pool, now, options.resolver);
      if (resolutions.length === 0) continue;
      if (!(await nbaWeekendPickRemindersUnblocked(pool, now))) continue;
      if (!(await calendarSurvivorPickRemindersUnblocked(pool, now))) continue;
      for (const resolved of resolutions) {
        for (const user of await incompleteUsers(pool, resolved.context)) {
          try {
            const initialTiming = effectiveReminderTiming(resolved, user, now);
            if (!initialTiming || !reminderStageForResolvedPool(
              pool,
              now,
              initialTiming.deadline,
              resolved.context.weekendFirstKickoff,
              resolved.context.nflSundayOfficeLock,
            )) continue;
            const currentTiming = await currentReminderTiming(pool, user.id, resolved, now);
            if (!currentTiming) continue;
            const stage = reminderStageForResolvedPool(
              pool,
              now,
              currentTiming.deadline,
              resolved.context.weekendFirstKickoff,
              resolved.context.nflSundayOfficeLock,
            );
            if (!stage) continue;
            const [claim] = await db.insert(pickRemindersTable).values({ userId: user.id, poolId: pool.id, periodKey: currentTiming.periodKey, reminderStage: stage }).onConflictDoNothing().returning({ id: pickRemindersTable.id });
            if (!claim) continue;
            claimed++;
            try {
              const lockedCount = user.submittedGameIds.size;
              const weekendAnchor = resolved.context.weekendFirstKickoff
                ? "first_tip" as const
                : usesNbaWeekendSaturdayOfficeLockReminders(pool)
                  ? "saturday_lock" as const
                  : undefined;
              const multiplierContext =
                isFastBreakMultiplierPool(pool)
                && lockedCount > 0
                && lockedCount < MULTIPLIER_MAX_PICKS
                  ? {
                    kind: "nba_multiplier_partial" as const,
                    lockedCount,
                    cardCap: MULTIPLIER_MAX_PICKS,
                    weekendAnchor,
                  }
                  : undefined;
              const providerMessageId = await sender(
                user.email,
                pool.name,
                `${appUrl}/pools/${pool.id}`,
                stage,
                multiplierContext,
                weekendAnchor && !multiplierContext ? weekendAnchor : undefined,
              );
              await db.update(pickRemindersTable).set({ status: "sent", sentAt: now, providerMessageId }).where(eq(pickRemindersTable.id, claim.id));
              sent++;
            } catch (error) {
              const state = reminderDeliveryState(error);
              await db.update(pickRemindersTable).set(state).where(eq(pickRemindersTable.id, claim.id));
              failed++;
            }
          } catch (error) { logger.error({ err: error, poolId: pool.id }, "Pick reminder member processing failed"); }
        }
      }
    } catch (error) { logger.error({ err: error, poolId: pool.id }, "Pick reminder pool processing failed"); }
  }
  const lines = await runMultiplierLinesReadyNotifications({
    now,
    appUrl,
    poolIds: options.poolIds,
    includeSandbox: options.includeSandbox,
  });
  if (lines.poolsBumped > 0 || lines.sent > 0) {
    logger.info(lines, "Multiplier lines notify pass complete");
  }
  const sundayIncomplete = await runNbaMultiplierSundayIncompleteReminders({
    now,
    appUrl,
    poolIds: options.poolIds,
    includeSandbox: options.includeSandbox,
  });
  if (sundayIncomplete.poolsNotified > 0 || sundayIncomplete.sent > 0) {
    logger.info(sundayIncomplete, "Multiplier Sunday incomplete reminder pass complete");
  }
  return {
    claimed: claimed + lines.claimed + sundayIncomplete.claimed,
    sent: sent + lines.sent + sundayIncomplete.sent,
    failed: failed + lines.failed + sundayIncomplete.failed,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startPickReminderScheduler(): void {
  if (timer) return;
  const run = () => runPickReminders()
    .then((result) => logger.info(result, "Pick reminder pass complete"))
    .catch((err) => logger.error({ err }, "Pick reminder pass failed"));
  run();
  timer = setInterval(run, 5 * MINUTE);
}