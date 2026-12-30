import { Router } from "express";
import { db, entriesTable, mlbBracketPicksTable, mlbBracketResultsTable, mlbBracketSlotsTable, poolsTable, usersTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/auth";
import { processMlbBracketResults } from "../lib/auto-eliminator";
import { fetchMlbPostseasonSeries, getMlbBracketPickPoints, getMlbTeamAbbreviation, getMlbTeamLogoUrl, MLB_BRACKET_SLOTS, MLB_LENGTH_BONUS_POINTS, MLB_ROUND_LENGTHS, MLB_ROUND_POINTS, resolveMlbBracketSlotTeams, SANDBOX_MLB_FIELD, type MlbSeries } from "../lib/mlb-bracket";
import { isMlbBracketLocked } from "../lib/mlb-bracket-lock";
import {
  buildLabeledPickConfirmationItems,
  deliverPickConfirmation,
  insertPickConfirmation,
  makePickConfirmation,
} from "../lib/pick-confirmation";
import { mountOneShotCommissionerBalances } from "../lib/mount-one-shot-commissioner-balances";

const router = Router({ mergeParams: true });
const ROUND_LABELS: Record<string, string> = { wild_card: "Wild Card", division_series: "Division Series", league_championship: "League Championship", world_series: "World Series" };
type Context = { poolId: number; pool: typeof poolsTable.$inferSelect };

function getEliminatedTeams(results: Array<typeof mlbBracketResultsTable.$inferSelect>): Set<string> {
  return new Set(results.flatMap(result => [result.team1, result.team2].filter(team => team !== result.winner)));
}

async function getContext(req: any, res: any): Promise<Context | null> {
  const poolId = Number(req.params.poolId);
  const pool = (await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1))[0];
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return null; }
  if (pool.poolType !== "mlb_bracket") { res.status(400).json({ error: "Not an MLB bracket pool" }); return null; }
  const entry = (await db.select({ id: entriesTable.id }).from(entriesTable).where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, req.user.id))).limit(1))[0];
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return null; }
  return { poolId, pool };
}
async function pickLocked(ctx: Context, series?: Awaited<ReturnType<typeof fetchMlbPostseasonSeries>>): Promise<boolean> {
  return isMlbBracketLocked(ctx.poolId, ctx.pool.season, ctx.pool.sandboxMode, series);
}
function cards(slots: Array<typeof mlbBracketSlotsTable.$inferSelect>, picks: Array<typeof mlbBracketPicksTable.$inferSelect>, series: MlbSeries[], results: Array<typeof mlbBracketResultsTable.$inferSelect>) {
  const saved = new Map(results.map(r => [r.seriesSlot, r]));
  const pickMap = new Map(picks.map(p => [p.seriesSlot, p.predictedWinner]));
  const resultMap = new Map(results.map(r => [r.seriesSlot, r.winner]));
  return slots.map(slot => {
    const { round, seriesSlot } = slot;
    const result = saved.get(seriesSlot);
    const [slotTeam1, slotTeam2] = resolveMlbBracketSlotTeams(slot, resultMap);
    const resolvedTeam1 = result?.team1 ?? slotTeam1;
    const resolvedTeam2 = result?.team2 ?? slotTeam2;
    const current = resolvedTeam1 && resolvedTeam2
      ? series.find(candidate =>
          candidate.round === round &&
          new Set([candidate.team1, candidate.team2]).size === 2 &&
          [candidate.team1, candidate.team2].includes(resolvedTeam1) &&
          [candidate.team1, candidate.team2].includes(resolvedTeam2))
      : undefined;
    const matchupResolved = Boolean(result || current || (resolvedTeam1 && resolvedTeam2));
    const team1 = matchupResolved ? current?.team1 ?? result?.team1 ?? resolvedTeam1 : null;
    const team2 = matchupResolved ? current?.team2 ?? result?.team2 ?? resolvedTeam2 : null;
    const logoFor = (team: string | null) => {
      if (!team) return null;
      if (current?.team1 === team) return current.team1LogoUrl;
      if (current?.team2 === team) return current.team2LogoUrl;
      return getMlbTeamLogoUrl(team);
    };
    const eligibleTeams = [slot.fixedTeam1, slot.fixedTeam2, slot.feederSlot1 ? pickMap.get(slot.feederSlot1) : null, slot.feederSlot2 ? pickMap.get(slot.feederSlot2) : null].filter((team): team is string => Boolean(team));
    return {
      seriesId: seriesSlot, seriesSlot, round, roundLabel: ROUND_LABELS[round],
      team1, team2, team1LogoUrl: logoFor(team1), team2LogoUrl: logoFor(team2),
      team1Wins: current && !current.completed ? current.team1Wins : null,
      team2Wins: current && !current.completed ? current.team2Wins : null,
      eligibleTeams, allowedLengths: MLB_ROUND_LENGTHS[round], points: MLB_ROUND_POINTS[round],
      completed: Boolean(result), winner: result?.winner ?? null, actualLength: result?.actualLength ?? null,
      visuallyLocked: !current && round !== "wild_card",
    };
  });
}
router.get("/", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const [postseason, picks, results, slots] = await Promise.all([
    ctx.pool.sandboxMode ? Promise.resolve({ series: [], failedMonths: [] }) : fetchMlbPostseasonSeries(ctx.pool.season),
    db.select().from(mlbBracketPicksTable).where(and(eq(mlbBracketPicksTable.poolId, ctx.poolId), eq(mlbBracketPicksTable.userId, req.user!.id))),
    db.select().from(mlbBracketResultsTable).where(eq(mlbBracketResultsTable.poolId, ctx.poolId)),
    db.select().from(mlbBracketSlotsTable).where(eq(mlbBracketSlotsTable.poolId, ctx.poolId)),
  ]);
  const series = postseason.series;
  const field = slots.flatMap(slot => [slot.fixedTeam1, slot.fixedTeam2]).filter((team): team is string => Boolean(team));
  const liveLogos = new Map(series.flatMap(item => [
    [item.team1, item.team1LogoUrl] as const,
    [item.team2, item.team2LogoUrl] as const,
  ]));
  const teamLogos = Object.fromEntries(field.map(team => [
    team,
    liveLogos.get(team) ?? getMlbTeamLogoUrl(team),
  ]));
  const eliminatedTeams = [...getEliminatedTeams(results)];
  const picksBySeries = new Map(picks.map(p => [p.seriesId, p]));
  const bracketCards = cards(slots, picks, series, results);
  const myResultLiveGames = bracketCards.map(card => {
    const team1 = card.team1;
    const team2 = card.team2;
    const current = !team1 || !team2 ? undefined : series.find(candidate =>
      candidate.round === card.round &&
      new Set([candidate.team1, candidate.team2]).size === 2 &&
      [candidate.team1, candidate.team2].includes(team1) &&
      [candidate.team1, candidate.team2].includes(team2));
    return { seriesId: card.seriesId, liveGame: current?.liveGame ?? null };
  });
  res.json({
    field,
    teamLogos,
    eliminatedTeams,
    isLocked: await pickLocked(ctx, postseason),
    myResultLiveGames,
    rounds: bracketCards.map(card => ({ ...card, pick: picksBySeries.get(card.seriesId) ?? null })),
  });
});
async function submitPicks(req: any, res: any) {
  const ctx = await getContext(req, res); if (!ctx) return;
  const picks = (req.body as { picks?: unknown }).picks;
  if (!Array.isArray(picks) || !picks.length) { res.status(400).json({ error: "picks must be a non-empty array" }); return; }
  const postseason = await fetchMlbPostseasonSeries(ctx.pool.season);
  if (await pickLocked(ctx, postseason)) { res.status(400).json({ error: "The MLB bracket is locked; all picks were due before the first Wild Card pitch" }); return; }
  const slots = await db.select().from(mlbBracketSlotsTable).where(eq(mlbBracketSlotsTable.poolId, ctx.poolId));
  if (picks.length !== 11 || new Set(picks.map((pick: any) => pick.seriesId)).size !== 11) { res.status(400).json({ error: "Submit exactly one pick for each of the 11 canonical series" }); return; }
  const saved = await db.select().from(mlbBracketPicksTable).where(and(eq(mlbBracketPicksTable.poolId, ctx.poolId), eq(mlbBracketPicksTable.userId, req.user.id)));
  const predicted = new Map(saved.map(p => [p.seriesSlot, p.predictedWinner]));
  for (const pick of picks as Array<any>) predicted.set(pick.seriesId, pick.predictedWinner);
  for (const pick of picks as Array<any>) {
    const slot = slots.find(slot => slot.seriesSlot === pick.seriesId);
    const teams = [slot?.fixedTeam1, slot?.fixedTeam2, slot?.feederSlot1 ? predicted.get(slot.feederSlot1) : null, slot?.feederSlot2 ? predicted.get(slot.feederSlot2) : null].filter(Boolean);
    if (!slot || !teams.includes(pick.predictedWinner) || !MLB_ROUND_LENGTHS[slot.round].includes(Number(pick.predictedLength))) {
      res.status(400).json({ error: "Each pick must use an eligible team and valid series length for a canonical slot" }); return;
    }
  }
  let pickConfirmation: ReturnType<typeof makePickConfirmation> | null = null;
  await db.transaction(async (tx) => {
    await tx.insert(mlbBracketPicksTable).values((picks as Array<any>).map(pick => {
      const slot = slots.find(slot => slot.seriesSlot === pick.seriesId)!;
      return { poolId: ctx.poolId, userId: req.user!.id, seriesId: slot.seriesSlot, round: slot.round, seriesSlot: slot.seriesSlot, predictedWinner: pick.predictedWinner, predictedLength: Number(pick.predictedLength) };
    })).onConflictDoUpdate({ target: [mlbBracketPicksTable.poolId, mlbBracketPicksTable.userId, mlbBracketPicksTable.seriesId], set: { predictedWinner: sql`excluded.predicted_winner`, predictedLength: sql`excluded.predicted_length`, winnerCorrect: null, lengthCorrect: null, updatedAt: new Date() } });

    if (!ctx.pool.sandboxMode) {
      const savedRows = await tx
        .select()
        .from(mlbBracketPicksTable)
        .where(and(eq(mlbBracketPicksTable.poolId, ctx.poolId), eq(mlbBracketPicksTable.userId, req.user!.id)));
      savedRows.sort((a, b) => a.seriesSlot.localeCompare(b.seriesSlot));
      pickConfirmation = makePickConfirmation({
        toEmail: req.user!.email,
        username: req.user!.username,
        poolName: ctx.pool.name,
        picks: buildLabeledPickConfirmationItems(savedRows.map((row) => ({
          selection: `${row.predictedWinner} in ${row.predictedLength}`,
          matchup: `${ROUND_LABELS[row.round] ?? row.round} (${row.seriesSlot})`,
        }))),
      });
      await insertPickConfirmation(tx, pickConfirmation, {
        userId: req.user!.id,
        poolId: ctx.poolId,
        poolType: String(ctx.pool.poolType),
        sport: String(ctx.pool.sport),
        periodKey: `mlb-bracket-${ctx.pool.season}`,
      });
    }
  });
  if (pickConfirmation) {
    deliverPickConfirmation(pickConfirmation, { poolId: ctx.poolId, userId: req.user!.id, sport: ctx.pool.sport });
  }
  res.json({ saved: picks.length });
}
router.post("/", requireAuth, submitPicks);
router.post("/picks", requireAuth, submitPicks);
router.get("/leaderboard", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const members = await db.select({ userId: entriesTable.userId, username: usersTable.username, displayName: usersTable.displayName }).from(entriesTable).innerJoin(usersTable, eq(entriesTable.userId, usersTable.id)).where(eq(entriesTable.poolId, ctx.poolId));
  const picks = await db.select().from(mlbBracketPicksTable).where(eq(mlbBracketPicksTable.poolId, ctx.poolId));
  const rows = members.map(member => {
    const own = picks.filter(pick => pick.userId === member.userId);
    return { ...member, points: own.reduce((sum, pick) => sum + getMlbBracketPickPoints(pick.round, pick.winnerCorrect, pick.lengthCorrect), 0) };
  }).sort((a, b) => b.points - a.points);
  let rank = 0; res.json(rows.map((row, index) => { if (!index || row.points !== rows[index - 1].points) rank = index + 1; return { ...row, rank }; }));
});
router.get("/grid", requireAuth, async (req, res) => {
  const ctx = await getContext(req, res); if (!ctx) return;
  const postseason = ctx.pool.sandboxMode
    ? { series: [], failedMonths: [] }
    : await fetchMlbPostseasonSeries(ctx.pool.season);
  if (!await pickLocked(ctx, postseason)) {
    res.status(403).json({ error: "The pick grid becomes available once the bracket locks." });
    return;
  }
  const [members, picks, results, slots] = await Promise.all([
    db.select({ userId: entriesTable.userId, username: usersTable.username, displayName: usersTable.displayName }).from(entriesTable).innerJoin(usersTable, eq(entriesTable.userId, usersTable.id)).where(eq(entriesTable.poolId, ctx.poolId)),
    db.select().from(mlbBracketPicksTable).where(eq(mlbBracketPicksTable.poolId, ctx.poolId)),
    db.select().from(mlbBracketResultsTable).where(eq(mlbBracketResultsTable.poolId, ctx.poolId)),
    db.select().from(mlbBracketSlotsTable).where(eq(mlbBracketSlotsTable.poolId, ctx.poolId)),
  ]);
  const eliminatedTeams = getEliminatedTeams(results);
  const completedSlots = new Set(results.map(result => result.seriesSlot));
  const resultsBySlot = new Map(results.map(result => [result.seriesSlot, result]));
  const currentCards = new Map(cards(slots, [], postseason.series, results).map(card => [card.seriesId, card]));
  const picksByUser = new Map<number, Map<string, typeof mlbBracketPicksTable.$inferSelect>>();
  for (const pick of picks) {
    const userPicks = picksByUser.get(pick.userId) ?? new Map();
    userPicks.set(pick.seriesSlot, pick);
    picksByUser.set(pick.userId, userPicks);
  }
  res.json({
    series: MLB_BRACKET_SLOTS.map(([round, seriesId]) => {
      const current = currentCards.get(seriesId);
      const team1 = current?.team1 ?? null;
      const team2 = current?.team2 ?? null;
      const completed = completedSlots.has(seriesId);
      let team1Wins = current?.team1Wins ?? null;
      let team2Wins = current?.team2Wins ?? null;
      const result = resultsBySlot.get(seriesId);
      // Derive completed-series wins from the saved result because cards() nulls them.
      if (completed && result) {
        const winsNeeded = round === "wild_card" ? 2 : round === "division_series" ? 3
          : round === "league_championship" || round === "world_series" ? 4 : null;
        if (winsNeeded !== null) {
          const winnerWins = winsNeeded;
          const loserWins = result.actualLength - winsNeeded;
          if (Number.isInteger(loserWins) && loserWins >= 0 && loserWins < winsNeeded &&
              (result.winner === team1 || result.winner === team2)) {
            team1Wins = result.winner === team1 ? winnerWins : loserWins;
            team2Wins = result.winner === team2 ? winnerWins : loserWins;
          }
        }
      }
      return {
        seriesId,
        round,
        roundLabel: ROUND_LABELS[round],
        team1,
        team2,
        team1Wins,
        team2Wins,
        completed,
      };
    }),
    members: members.map(member => ({
      ...member,
      points: picks.filter(pick => pick.userId === member.userId).reduce((sum, pick) => sum + getMlbBracketPickPoints(pick.round, pick.winnerCorrect, pick.lengthCorrect), 0),
      picks: MLB_BRACKET_SLOTS.map(([, seriesId]) => {
        const pick = picksByUser.get(member.userId)?.get(seriesId);
        return pick ? {
          seriesId,
          predictedWinner: pick.predictedWinner,
          teamAbbreviation: getMlbTeamAbbreviation(pick.predictedWinner) ?? pick.predictedWinner.slice(0, 3).toUpperCase(),
          predictedLength: pick.predictedLength,
          winnerCorrect: pick.winnerCorrect,
          lengthCorrect: pick.lengthCorrect,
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
  if (userId !== req.user!.id && !await pickLocked(ctx)) {
    res.status(403).json({ error: "Other players' brackets become available once the bracket locks." });
    return;
  }
  const [picks, results] = await Promise.all([
    db.select().from(mlbBracketPicksTable).where(and(eq(mlbBracketPicksTable.poolId, ctx.poolId), eq(mlbBracketPicksTable.userId, userId))),
    db.select().from(mlbBracketResultsTable).where(eq(mlbBracketResultsTable.poolId, ctx.poolId)),
  ]);
  const picksBySlot = new Map(picks.map(pick => [pick.seriesSlot, pick]));
  const resultsBySlot = new Map(results.map(result => [result.seriesSlot, result]));
  const eliminatedTeams = getEliminatedTeams(results);
  res.json(MLB_BRACKET_SLOTS.map(([round, seriesSlot]) => {
    const pick = picksBySlot.get(seriesSlot);
    const result = resultsBySlot.get(seriesSlot);
    return {
      seriesId: seriesSlot,
      seriesSlot,
      round,
      roundLabel: ROUND_LABELS[round],
      predictedWinner: pick?.predictedWinner ?? null,
      predictedLength: pick?.predictedLength ?? null,
      actualWinner: result?.winner ?? null,
      actualLength: result?.actualLength ?? null,
      winnerCorrect: pick?.winnerCorrect ?? null,
      lengthCorrect: pick?.lengthCorrect ?? null,
      predictedTeamEliminated: pick ? eliminatedTeams.has(pick.predictedWinner) : false,
      pointsEarned: getMlbBracketPickPoints(round, pick?.winnerCorrect ?? null, pick?.lengthCorrect ?? null),
      possiblePoints: MLB_ROUND_POINTS[round] + MLB_LENGTH_BONUS_POINTS,
    };
  }));
});
async function simulate(ctx: Context, full: boolean) {
  const results = await db.select().from(mlbBracketResultsTable).where(eq(mlbBracketResultsTable.poolId, ctx.poolId));
  const slots = await db.select().from(mlbBracketSlotsTable).where(eq(mlbBracketSlotsTable.poolId, ctx.poolId));
  const winners = new Map(results.map(result => [result.seriesSlot, result.winner]));
  const completedSlots = new Set(results.map(result => result.seriesSlot));
  const rounds = ["wild_card", "division_series", "league_championship", "world_series"];
  let simulated = 0;

  for (const round of rounds) {
    const unresolved = slots.filter(slot => slot.round === round && !completedSlots.has(slot.seriesSlot));
    if (unresolved.length === 0) continue;
    for (const slot of unresolved) {
      const [team1, team2] = resolveMlbBracketSlotTeams(slot, winners);
      if (!team1 || !team2) continue;
      await db.insert(mlbBracketResultsTable).values({
        poolId: ctx.poolId,
        seriesId: slot.seriesSlot,
        round: slot.round,
        seriesSlot: slot.seriesSlot,
        team1,
        team2,
        winner: team1,
        actualLength: MLB_ROUND_LENGTHS[slot.round][0],
        completedAt: new Date(),
        source: "sandbox",
      }).onConflictDoNothing();
      winners.set(slot.seriesSlot, team1);
      completedSlots.add(slot.seriesSlot);
      simulated++;
    }
    if (!full) break;
  }
  return simulated;
}
function sandboxOnly(ctx: Context, res: any) { if (ctx.pool.sandboxMode) return true; res.status(403).json({ error: "Sandbox mode is not enabled for this pool" }); return false; }
function activeOnly(ctx: Context, res: any) {
  if (ctx.pool.isActive && !ctx.pool.endedAt) return true;
  res.status(409).json({ error: "Cannot simulate an inactive or ended pool" });
  return false;
}
router.post("/sandbox/simulate-next-round", requireAuth, requireAdmin, async (req, res) => {
  const ctx = await getContext(req, res);
  if (!ctx || !sandboxOnly(ctx, res) || !activeOnly(ctx, res)) return;
  const simulated = await simulate(ctx, false);
  const graded = await processMlbBracketResults(ctx.poolId);
  res.json({ simulated, picksGraded: graded.picksGraded });
});
router.post("/sandbox/simulate-full", requireAuth, requireAdmin, async (req, res) => {
  const ctx = await getContext(req, res);
  if (!ctx || !sandboxOnly(ctx, res) || !activeOnly(ctx, res)) return;
  const simulated = await simulate(ctx, true);
  const graded = await processMlbBracketResults(ctx.poolId);
  res.json({ simulated, picksGraded: graded.picksGraded });
});

mountOneShotCommissionerBalances(router, "mlb_bracket");

export default router;