import {
  db,
  entriesTable,
  pickRemindersTable,
  pickemPicksTable,
  poolsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { nbaAtsRequiredPickCount } from "./nba-ats-picks";
import { loadNbaAtsSpreads } from "./nba-ats-spreads";
import { isNbaAtsPool } from "./nba-ats-period";
import {
  nbaAtsSundayIncompletePeriodKey,
  shouldRunNbaAtsSundayIncompleteReminders,
} from "./nba-ats-sunday-incomplete-remind-policy";
import { fetchNbaWeekendSlateGames, nbaWeekendPickRemindersUnblocked } from "./nba-weekend-pick-reminders";
import { sendNbaAtsSundayIncompleteEmail } from "./mailer";
import {
  incompleteEligibleUserIds,
  isReminderEligiblePool,
  reminderDeliveryState,
} from "./pick-reminder-windows";
import { logger } from "./logger";

function todayEtFromNow(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export async function runNbaAtsSundayIncompleteReminders(options: {
  now?: Date;
  appUrl?: string;
  poolIds?: number[];
  includeSandbox?: boolean;
  sender?: typeof sendNbaAtsSundayIncompleteEmail;
  todayEt?: string;
} = {}): Promise<{ claimed: number; sent: number; failed: number; poolsNotified: number }> {
  const now = options.now ?? new Date();
  const todayEt = options.todayEt ?? todayEtFromNow(now);
  const appUrl = (options.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const sender = options.sender ?? sendNbaAtsSundayIncompleteEmail;
  let claimed = 0;
  let sent = 0;
  let failed = 0;
  let poolsNotified = 0;

  if (options.poolIds && options.poolIds.length === 0) {
    return { claimed, sent, failed, poolsNotified };
  }

  const pools = await db
    .select()
    .from(poolsTable)
    .where(and(
      eq(poolsTable.isActive, true),
      eq(poolsTable.poolType, "nba_ats"),
      options.poolIds ? inArray(poolsTable.id, options.poolIds) : undefined,
    ));

  for (const pool of pools) {
    if (!isReminderEligiblePool(pool, options.includeSandbox ?? false)) continue;
    if (!isNbaAtsPool(pool)) continue;
    try {
      if (!(await nbaWeekendPickRemindersUnblocked(pool, now))) continue;

      const { games, satDate, weekEnd } = await fetchNbaWeekendSlateGames(pool);
      if (games.length === 0) continue;

      const spreads = await loadNbaAtsSpreads({
        poolId: pool.id,
        week: pool.currentWeek,
        games: games.map((g) => ({
          id: g.id,
          homeTeamId: g.homeTeam.id,
          awayTeamId: g.awayTeam.id,
        })),
      });
      const spreadsByGameId = new Set(games.filter((g) => spreads.has(g.id)).map((g) => g.id));
      const slateGameStartIsos = games.map((g) => g.date);

      if (!shouldRunNbaAtsSundayIncompleteReminders({
        todayEt,
        weekEndEt: weekEnd,
        games,
        sundayEt: weekEnd,
        now,
        slateGameStartIsos,
        saturdayEt: satDate,
        spreadsByGameId,
      })) {
        continue;
      }

      const requiredPicks = nbaAtsRequiredPickCount(games.length);

      const members = await db
        .select({
          id: usersTable.id,
          email: usersTable.email,
          emailVerifiedAt: usersTable.emailVerifiedAt,
          remindersEnabled: usersTable.remindersEnabled,
          status: entriesTable.status,
        })
        .from(entriesTable)
        .innerJoin(usersTable, eq(usersTable.id, entriesTable.userId))
        .where(eq(entriesTable.poolId, pool.id));

      const pickRows = await db
        .select({ userId: pickemPicksTable.userId, gameId: pickemPicksTable.gameId })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, pool.id),
          eq(pickemPicksTable.week, pool.currentWeek),
        ));

      const pickCountByUser = new Map<number, number>();
      for (const row of pickRows) {
        pickCountByUser.set(row.userId, (pickCountByUser.get(row.userId) ?? 0) + 1);
      }

      const completed = new Set(
        members
          .filter((m) => (pickCountByUser.get(m.id) ?? 0) >= requiredPicks)
          .map((m) => m.id),
      );
      const recipientIds = incompleteEligibleUserIds(
        members.map((m) => ({
          id: m.id,
          emailVerified: m.emailVerifiedAt !== null,
          remindersEnabled: m.remindersEnabled,
          status: m.status,
        })),
        completed,
        false,
      );
      if (recipientIds.length === 0) continue;

      const memberById = new Map(members.map((m) => [m.id, m]));
      const periodKey = nbaAtsSundayIncompletePeriodKey(pool.currentWeek, weekEnd);
      const picksUrl = `${appUrl}/pools/${pool.id}`;
      let poolSentAny = false;

      for (const userId of recipientIds) {
        const member = memberById.get(userId);
        if (!member) continue;
        const pickedCount = pickCountByUser.get(userId) ?? 0;
        try {
          const [claim] = await db
            .insert(pickRemindersTable)
            .values({
              userId,
              poolId: pool.id,
              periodKey,
              reminderStage: "24h",
            })
            .onConflictDoNothing()
            .returning({ id: pickRemindersTable.id });
          if (!claim) continue;
          claimed++;
          try {
            const providerMessageId = await sender(member.email, pool.name, picksUrl, {
              pickedCount,
              pickCap: requiredPicks,
              spreadsReadyCount: spreadsByGameId.size,
              slateGameCount: games.length,
            });
            await db
              .update(pickRemindersTable)
              .set({ status: "sent", sentAt: now, providerMessageId })
              .where(eq(pickRemindersTable.id, claim.id));
            sent++;
            poolSentAny = true;
          } catch (error) {
            await db
              .update(pickRemindersTable)
              .set(reminderDeliveryState(error))
              .where(eq(pickRemindersTable.id, claim.id));
            failed++;
          }
        } catch (error) {
          logger.error({ err: error, poolId: pool.id, userId }, "NBA ATS Sunday incomplete reminder failed");
        }
      }

      if (poolSentAny) poolsNotified++;
    } catch (error) {
      logger.error({ err: error, poolId: pool.id }, "NBA ATS Sunday incomplete reminder pool failed");
    }
  }

  return { claimed, sent, failed, poolsNotified };
}