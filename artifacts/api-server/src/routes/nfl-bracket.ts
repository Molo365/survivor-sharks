import { Router } from "express";
import {
  db,
  entriesTable,
  nflBracketPicksTable,
  nflBracketResultsTable,
  nflBracketSlotsTable,
  poolsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, isNull, sql, inArray } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/auth";
import { processNflBracketResults } from "../lib/auto-eliminator";
import {
  fetchNflPostseasonGames,
  fieldFromSlots,
  fieldTeamNames,
  getNflBracketPickPoints,
  getNflTeamAbbreviation,
  getNflTeamLogoUrl,
  matchLiveGameToSlot,
  nflBracketEligiblePickTeams,
  NFL_BRACKET_SLOTS,
  NFL_ROUND_POINTS,
  resolveNflBracketSlotTeams,
  SANDBOX_NFL_FIELD,
  type NflBracketGame,
} from "../lib/nfl-bracket";
import { logger } from "../lib/logger";
import { isNflBracketLocked } from "../lib/nfl-bracket-lock";
import {
  buildLabeledPickConfirmationItems,
  deliverPickConfirmation,
  insertPickConfirmation,
  makePickConfirmation,
} from "../lib/pick-confirmation";
import { applyWeeklyPickEmCommissionerLedgerPatch } from "../lib/weekly-pickem-commissioner-ledger";
import {
  buildNflBracketCommissionerBalanceSheet,
  isNflBracketCommissionerBalancesPool,
} from "../lib/nfl-bracket-commissioner-balances";
const router = Router({ mergeParams: true });
const ROUND_LABELS: Record<string, string> = {
  wild_card: "Wild Card",
  divisional: "Divisional",
  conference_championship: "Conference Championship",
  super_bowl: "Super Bowl",
};
type Context = { poolId: number; pool: typeof poolsTable.$inferSelect };

function getEliminatedTeams(results: Array<typeof nflBracketResultsTable.$inferSelect>): Set<string> {
  return new Set(results.flatMap((result) => [result.team1, result.team2].filter((team) => team !== result.winner)));
}

async function getContext(req: any, res: any): Promise<Context | null> {
  const poolId = Number(req.params.poolId);
  const pool = (await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1))[0];
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return null; }
  if (pool.poolType !== "nfl_bracket") { res.status(400).json({ error: "Not an NFL bracket pool" }); return null; }
  const entry = (await db.select({ id: entriesTable.id }).from(entriesTable).where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, req.user!.id))).limit(1))[0];
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return null; }
  return { poolId, pool };
}

async function pickLocked(ctx: Context, games: NflBracketGame[] | undefined, userId: number): Promise<boolean> {
  return isNflBracketLocked(ctx.poolId, ctx.pool.season, ctx.pool.sandboxMode, games, userId);
}

function cards(
  slots: Array<typeof nflBracketSlotsTable.$inferSelect>,
  picks: Array<typeof nflBracketPicksTable.$inferSelect>,
  games: NflBracketGame[],
  results: Array<typeof nflBracketResultsTable.$inferSelect>,
) {
  const field = fieldFromSlots(slots);
  const saved = new Map(results.map((r) => [r.gameSlot, r]));
  const pickMap = new Map(picks.map((p) => [p.gameSlot, p.predictedWinner]));
  const resultWinners = new Map(results.map((r) => [r.gameSlot, r.winner]));
  return slots.map((slot) => {
    const { round, gameSlot } = slot;
    const result = saved.get(gameSlot);
    const [slotTeam1, slotTeam2] = resolveNflBracketSlotTeams(slot, resultWinners, field);
    const current = !result && slotTeam1 && slotTeam2
      ? games.find((game) =>
          game.round === round
          && new Set([game.team1, game.team2]).size === 2
          && [game.team1, game.team2].includes(slotTeam1)
          && [game.team1, game.team2].includes(slotTeam2))
      : undefined;
    const matchupResolved = Boolean(result || current || (slotTeam1 && slotTeam2));
    const team1 = matchupResolved ? current?.team1 ?? result?.team1 ?? slotTeam1 : null;
    const team2 = matchupResolved ? current?.team2 ?? result?.team2 ?? slotTeam2 : null;
    const logoFor = (team: string | null) => {
      if (!team) return null;
      if (current?.team1 === team) return current.team1LogoUrl;
      if (current?.team2 === team) return current.team2LogoUrl;
      return getNflTeamLogoUrl(team);
    };
    const eligibleTeams = nflBracketEligiblePickTeams(slot, pickMap, field);
    return {
      gameId: gameSlot,
      gameSlot,
      round,
      roundLabel: ROUND_LABELS[round],
      team1,
      team2,
      team1LogoUrl: logoFor(team1),
      team2LogoUrl: logoFor(team2),
      eligibleTeams,
      points: NFL_ROUND_POINTS[round],
      completed: Boolean(result),
      winner: result?.winner ?? null,
      liveGame: current?.liveGame ?? null,
      visuallyLocked: !current && round !== "wild_card",
    };
  });
}

router.get("/", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const [postseason, picks, results, slots] = await Promise.all([
    ctx.pool.sandboxMode ? Promise.resolve([]) : fetchNflPostseasonGames(ctx.pool.season),
    db.select().from(nflBracketPicksTable).where(and(eq(nflBracketPicksTable.poolId, ctx.poolId), eq(nflBracketPicksTable.userId, req.user!.id))),
    db.select().from(nflBracketResultsTable).where(eq(nflBracketResultsTable.poolId, ctx.poolId)),
    db.select().from(nflBracketSlotsTable).where(eq(nflBracketSlotsTable.poolId, ctx.poolId)),
  ]);
  const field = fieldTeamNames(fieldFromSlots(slots));
  const liveLogos = new Map(postseason.flatMap((game) => [
    [game.team1, game.team1LogoUrl] as const,
    [game.team2, game.team2LogoUrl] as const,
  ]));
  const teamLogos = Object.fromEntries(field.map((team) => [team, liveLogos.get(team) ?? getNflTeamLogoUrl(team)]));
  const eliminatedTeams = [...getEliminatedTeams(results)];
  const picksByGame = new Map(picks.map((p) => [p.gameId, p]));
  res.json({
    field,
    teamLogos,
    eliminatedTeams,
    isLocked: await pickLocked(ctx, postseason, req.user!.id),
    rounds: cards(slots, picks, postseason, results).map((card) => ({
      ...card,
      pick: picksByGame.get(card.gameId) ?? null,
    })),
  });
});

async function submitPicks(req: any, res: any) {
  try {
  const ctx = await getContext(req, res); if (!ctx) return;
  const picks = (req.body as { picks?: unknown }).picks;
  if (!Array.isArray(picks) || !picks.length) { res.status(400).json({ error: "picks must be a non-empty array" }); return; }
  let postseason: NflBracketGame[] = [];
  if (!ctx.pool.sandboxMode) {
    try {
      postseason = await fetchNflPostseasonGames(ctx.pool.season);
    } catch (err) {
      logger.error({ poolId: ctx.poolId, season: ctx.pool.season, err }, "NFL bracket submit: postseason fetch failed");
      res.status(503).json({ error: "Playoff schedule is unavailable; try again shortly." });
      return;
    }
  }
  if (await pickLocked(ctx, postseason, req.user!.id)) {
    res.status(400).json({
      error: ctx.pool.sandboxMode
        ? "This sandbox bracket is locked after simulation started and you have already saved picks."
        : "The NFL bracket is locked; all picks were due before the first Wild Card kickoff",
    });
    return;
  }
  const slots = await db.select().from(nflBracketSlotsTable).where(eq(nflBracketSlotsTable.poolId, ctx.poolId));
  const field = fieldFromSlots(slots);
  if (picks.length !== 13 || new Set(picks.map((pick: any) => pick.gameId)).size !== 13) {
    res.status(400).json({ error: "Submit exactly one pick for each of the 13 canonical playoff games" });
    return;
  }
  const saved = await db.select().from(nflBracketPicksTable).where(and(eq(nflBracketPicksTable.poolId, ctx.poolId), eq(nflBracketPicksTable.userId, req.user!.id)));
  const predicted = new Map(saved.map((p) => [p.gameSlot, p.predictedWinner]));
  for (const pick of picks as Array<any>) predicted.set(pick.gameId, pick.predictedWinner);
  for (const pick of picks as Array<any>) {
    if (typeof pick.predictedWinner !== "string" || !pick.predictedWinner.trim()) {
      res.status(400).json({ error: "Each pick must include a predicted winner" });
      return;
    }
    const slot = slots.find((row) => row.gameSlot === pick.gameId);
    if (!slot) { res.status(400).json({ error: "Each pick must target a canonical bracket game slot" }); return; }
    const eligible = nflBracketEligiblePickTeams(slot, predicted, field);
    if (!eligible.length) {
      res.status(400).json({ error: "Complete earlier rounds so this matchup can be resolved before picking it" });
      return;
    }
    if (!eligible.includes(pick.predictedWinner)) {
      res.status(400).json({
        error: `Pick for ${pick.gameId} must be one of: ${eligible.join(" or ")}`,
      });
      return;
    }
  }
  let pickConfirmation: ReturnType<typeof makePickConfirmation> | null = null;
  await db.transaction(async (tx) => {
    await tx.insert(nflBracketPicksTable).values((picks as Array<any>).map((pick) => {
      const slot = slots.find((row) => row.gameSlot === pick.gameId)!;
      return {
        poolId: ctx.poolId,
        userId: req.user!.id,
        gameId: slot.gameSlot,
        round: slot.round,
        gameSlot: slot.gameSlot,
        predictedWinner: pick.predictedWinner,
      };
    })).onConflictDoUpdate({
      target: [nflBracketPicksTable.poolId, nflBracketPicksTable.userId, nflBracketPicksTable.gameId],
      set: { predictedWinner: sql`excluded.predicted_winner`, winnerCorrect: null, updatedAt: new Date() },
    });

    if (!ctx.pool.sandboxMode) {
      const savedRows = await tx
        .select()
        .from(nflBracketPicksTable)
        .where(and(eq(nflBracketPicksTable.poolId, ctx.poolId), eq(nflBracketPicksTable.userId, req.user!.id)));
      savedRows.sort((a, b) => a.gameSlot.localeCompare(b.gameSlot));
      pickConfirmation = makePickConfirmation({
        toEmail: req.user!.email,
        username: req.user!.username,
        poolName: ctx.pool.name,
        picks: buildLabeledPickConfirmationItems(savedRows.map((row) => ({
          selection: row.predictedWinner,
          matchup: `${ROUND_LABELS[row.round] ?? row.round} (${row.gameSlot})`,
        }))),
      });
      await insertPickConfirmation(tx, pickConfirmation, {
        userId: req.user!.id,
        poolId: ctx.poolId,
        poolType: String(ctx.pool.poolType),
        sport: String(ctx.pool.sport),
        periodKey: `nfl-bracket-${ctx.pool.season}`,
      });
    }
  });
  if (pickConfirmation) {
    deliverPickConfirmation(pickConfirmation, { poolId: ctx.poolId, userId: req.user!.id, sport: ctx.pool.sport });
  }
  res.json({ saved: picks.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ poolId: req.params.poolId, userId: req.user?.id, err }, "NFL bracket pick save failed");
    if (/nfl_bracket_picks|relation .* does not exist/i.test(message)) {
      res.status(503).json({ error: "NFL bracket picks are not available on this server yet. Contact support." });
      return;
    }
    res.status(500).json({ error: "Could not save bracket. Please try again or contact support." });
  }
}

router.post("/", requireAuth, submitPicks);
router.post("/picks", requireAuth, submitPicks);

router.get("/leaderboard", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const members = await db.select({ userId: entriesTable.userId, username: usersTable.username, displayName: usersTable.displayName }).from(entriesTable).innerJoin(usersTable, eq(entriesTable.userId, usersTable.id)).where(eq(entriesTable.poolId, ctx.poolId));
  const picks = await db.select().from(nflBracketPicksTable).where(eq(nflBracketPicksTable.poolId, ctx.poolId));
  const rows = members.map((member) => ({
    ...member,
    points: picks.filter((pick) => pick.userId === member.userId).reduce((sum, pick) => sum + getNflBracketPickPoints(pick.round, pick.winnerCorrect), 0),
  })).sort((a, b) => b.points - a.points);
  let rank = 0;
  res.json(rows.map((row, index) => {
    if (!index || row.points !== rows[index - 1].points) rank = index + 1;
    return { ...row, rank };
  }));
});

router.get("/grid", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const postseason = ctx.pool.sandboxMode ? [] : await fetchNflPostseasonGames(ctx.pool.season);
  if (!await isNflBracketLocked(ctx.poolId, ctx.pool.season, ctx.pool.sandboxMode, postseason)) {
    res.status(403).json({ error: "The pick grid becomes available once the bracket locks." });
    return;
  }
  const [members, picks, results, slots] = await Promise.all([
    db.select({ userId: entriesTable.userId, username: usersTable.username, displayName: usersTable.displayName }).from(entriesTable).innerJoin(usersTable, eq(entriesTable.userId, usersTable.id)).where(eq(entriesTable.poolId, ctx.poolId)),
    db.select().from(nflBracketPicksTable).where(eq(nflBracketPicksTable.poolId, ctx.poolId)),
    db.select().from(nflBracketResultsTable).where(eq(nflBracketResultsTable.poolId, ctx.poolId)),
    db.select().from(nflBracketSlotsTable).where(eq(nflBracketSlotsTable.poolId, ctx.poolId)),
  ]);
  const eliminatedTeams = getEliminatedTeams(results);
  const field = fieldFromSlots(slots);
  const resultWinners = new Map(results.map((result) => [result.gameSlot, result.winner]));
  const currentCards = new Map(cards(slots, [], postseason, results).map((card) => [card.gameId, card]));
  const picksByUser = new Map<number, Map<string, typeof nflBracketPicksTable.$inferSelect>>();
  for (const pick of picks) {
    const userPicks = picksByUser.get(pick.userId) ?? new Map();
    userPicks.set(pick.gameSlot, pick);
    picksByUser.set(pick.userId, userPicks);
  }
  const fieldTeams = fieldTeamNames(field);
  const liveLogos = new Map(postseason.flatMap((game) => [
    [game.team1, game.team1LogoUrl] as const,
    [game.team2, game.team2LogoUrl] as const,
  ]));
  const teamLogos = Object.fromEntries(
    fieldTeams.map((team) => [team, liveLogos.get(team) ?? getNflTeamLogoUrl(team)]),
  );
  res.json({
    teamLogos,
    games: NFL_BRACKET_SLOTS.map(([, gameSlot]) => {
      const current = currentCards.get(gameSlot);
      const [resolved1, resolved2] = resolveNflBracketSlotTeams(
        slots.find((slot) => slot.gameSlot === gameSlot)!,
        resultWinners,
        field,
      );
      return {
        gameId: gameSlot,
        round: NFL_BRACKET_SLOTS.find(([, id]) => id === gameSlot)![0],
        roundLabel: ROUND_LABELS[NFL_BRACKET_SLOTS.find(([, id]) => id === gameSlot)![0]],
        team1: current?.team1 ?? resolved1,
        team2: current?.team2 ?? resolved2,
        completed: results.some((result) => result.gameSlot === gameSlot),
      };
    }),
    members: members.map((member) => ({
      ...member,
      points: picks.filter((pick) => pick.userId === member.userId).reduce((sum, pick) => sum + getNflBracketPickPoints(pick.round, pick.winnerCorrect), 0),
      picks: NFL_BRACKET_SLOTS.map(([, gameSlot]) => {
        const pick = picksByUser.get(member.userId)?.get(gameSlot);
        return pick ? {
          gameId: gameSlot,
          predictedWinner: pick.predictedWinner,
          teamAbbreviation: getNflTeamAbbreviation(pick.predictedWinner) ?? pick.predictedWinner.slice(0, 3).toUpperCase(),
          winnerCorrect: pick.winnerCorrect,
          predictedTeamEliminated: eliminatedTeams.has(pick.predictedWinner),
        } : null;
      }),
    })),
  });
});

router.get("/members/:userId/picks", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const userId = Number(req.params.userId);
  const exists = await db.select({ id: entriesTable.id }).from(entriesTable).where(and(eq(entriesTable.poolId, ctx.poolId), eq(entriesTable.userId, userId))).limit(1);
  if (!exists.length) { res.status(404).json({ error: "Member not found" }); return; }
  if (userId !== req.user!.id && !await isNflBracketLocked(ctx.poolId, ctx.pool.season, ctx.pool.sandboxMode)) {
    res.status(403).json({ error: "Other players' brackets become available once the bracket locks." });
    return;
  }
  const [picks, results] = await Promise.all([
    db.select().from(nflBracketPicksTable).where(and(eq(nflBracketPicksTable.poolId, ctx.poolId), eq(nflBracketPicksTable.userId, userId))),
    db.select().from(nflBracketResultsTable).where(eq(nflBracketResultsTable.poolId, ctx.poolId)),
  ]);
  const picksBySlot = new Map(picks.map((pick) => [pick.gameSlot, pick]));
  const resultsBySlot = new Map(results.map((result) => [result.gameSlot, result]));
  const eliminatedTeams = getEliminatedTeams(results);
  res.json(NFL_BRACKET_SLOTS.map(([round, gameSlot]) => {
    const pick = picksBySlot.get(gameSlot);
    const result = resultsBySlot.get(gameSlot);
    return {
      gameId: gameSlot,
      gameSlot,
      round,
      roundLabel: ROUND_LABELS[round],
      predictedWinner: pick?.predictedWinner ?? null,
      actualWinner: result?.winner ?? null,
      winnerCorrect: pick?.winnerCorrect ?? null,
      predictedTeamEliminated: pick ? eliminatedTeams.has(pick.predictedWinner) : false,
      pointsEarned: getNflBracketPickPoints(round, pick?.winnerCorrect ?? null),
      possiblePoints: NFL_ROUND_POINTS[round],
    };
  }));
});

async function simulate(ctx: Context, full: boolean) {
  const results = await db.select().from(nflBracketResultsTable).where(eq(nflBracketResultsTable.poolId, ctx.poolId));
  const slots = await db.select().from(nflBracketSlotsTable).where(eq(nflBracketSlotsTable.poolId, ctx.poolId));
  const field = fieldFromSlots(slots);
  const winners = new Map(results.map((result) => [result.gameSlot, result.winner]));
  const completedSlots = new Set(results.map((result) => result.gameSlot));
  const rounds = ["wild_card", "divisional", "conference_championship", "super_bowl"];
  let simulated = 0;

  for (const round of rounds) {
    const unresolved = slots.filter((slot) => slot.round === round && !completedSlots.has(slot.gameSlot));
    if (unresolved.length === 0) continue;
    for (const slot of unresolved) {
      const [team1, team2] = resolveNflBracketSlotTeams(slot, winners, field);
      if (!team1 || !team2) continue;
      await db.insert(nflBracketResultsTable).values({
        poolId: ctx.poolId,
        gameId: slot.gameSlot,
        round: slot.round,
        gameSlot: slot.gameSlot,
        team1,
        team2,
        winner: team1,
        completedAt: new Date(),
        source: "sandbox",
      }).onConflictDoNothing();
      winners.set(slot.gameSlot, team1);
      completedSlots.add(slot.gameSlot);
      simulated++;
    }
    if (!full) break;
  }
  return simulated;
}

function sandboxOnly(ctx: Context, res: any) {
  if (ctx.pool.sandboxMode) return true;
  res.status(403).json({ error: "Sandbox mode is not enabled for this pool" });
  return false;
}
function activeOnly(ctx: Context, res: any) {
  if (ctx.pool.isActive && !ctx.pool.endedAt) return true;
  res.status(409).json({ error: "Cannot simulate an inactive or ended pool" });
  return false;
}

router.post("/sandbox/simulate-next-round", requireAuth, requireAdmin, async (req, res) => {
  const ctx = await getContext(req, res);
  if (!ctx || !sandboxOnly(ctx, res) || !activeOnly(ctx, res)) return;
  const simulated = await simulate(ctx, false);
  const graded = await processNflBracketResults(ctx.poolId);
  res.json({ simulated, picksGraded: graded.picksGraded });
});

router.post("/sandbox/simulate-full", requireAuth, requireAdmin, async (req, res) => {
  const ctx = await getContext(req, res);
  if (!ctx || !sandboxOnly(ctx, res) || !activeOnly(ctx, res)) return;
  const simulated = await simulate(ctx, true);
  const graded = await processNflBracketResults(ctx.poolId);
  res.json({ simulated, picksGraded: graded.picksGraded });
});

async function authorizeCommissionerBalances(
  poolId: number,
  userId: number,
): Promise<
  | { ok: false; status: number; error: string }
  | { ok: true; pool: typeof poolsTable.$inferSelect }
> {
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) return { ok: false, status: 404, error: "Pool not found" };
  if (!isNflBracketCommissionerBalancesPool(pool)) {
    return { ok: false, status: 400, error: "Not a paid NFL bracket pool" };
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

// GET /api/pools/:poolId/nfl-bracket/commissioner-balances
router.get("/commissioner-balances", requireAuth, async (req, res) => {
  const poolId = Number(req.params.poolId);
  const auth = await authorizeCommissionerBalances(poolId, req.user!.id);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const sheet = await buildNflBracketCommissionerBalanceSheet(auth.pool, poolId);
  res.json(sheet);
});

// PATCH /api/pools/:poolId/nfl-bracket/commissioner-balances
router.patch("/commissioner-balances", requireAuth, async (req, res) => {
  const poolId = Number(req.params.poolId);
  const auth = await authorizeCommissionerBalances(poolId, req.user!.id);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const body = req.body as {
    entryPaid?: { userId: number; paid: boolean };
    periodPaid?: { periodKey: string; paid: boolean };
    mergeDeviceState?: { entryUserIds?: number[]; periodKeys?: string[] };
  };

  const hasPatch =
    body?.entryPaid != null ||
    body?.periodPaid != null ||
    (body?.mergeDeviceState != null &&
      ((body.mergeDeviceState.entryUserIds?.length ?? 0) > 0 ||
        (body.mergeDeviceState.periodKeys?.length ?? 0) > 0));

  if (!hasPatch) {
    res.status(400).json({ error: "No ledger update provided" });
    return;
  }

  try {
    await applyWeeklyPickEmCommissionerLedgerPatch(poolId, body, { maxEntryWeeks: 1 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid ledger update";
    res.status(400).json({ error: message });
    return;
  }

  const sheet = await buildNflBracketCommissionerBalanceSheet(auth.pool, poolId);
  res.json(sheet);
});

export default router;