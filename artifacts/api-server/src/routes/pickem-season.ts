import { Router } from "express";
import { db } from "@workspace/db";
import { pickemPicksTable, poolsTable, usersTable, entriesTable, nflConfidenceResultsTable, pickemSeasonWeekGameCountsTable, sandboxGameScoresTable, nflWeeklyTiebreakersTable, pickemGameSpreadsTable } from "@workspace/db";
import { eq, and, sql, inArray, isNotNull, count } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/auth";
import { fetchNflGamesByWeek, fetchNflGamesByEventIds, fetchNflWeek18TiebreakerStats } from "../lib/espn";
import { fetchNflGamesForPoolWeek } from "../lib/nfl-espn-slate";
import { computeLiveCorrect, getLiveGamesCached } from "../lib/nfl-live-picks";
import { getSandboxGamesForWeek, sandboxGameToPickEmShape, NFL_TEAM_INFO } from "../lib/nfl2025Schedule";
import { applyPickEmSeasonClosure, NFL_TOTAL_WEEKS } from "../lib/pickem-season-closure";
import {
  buildTeamPickConfirmationItems,
  deliverPickConfirmation,
  insertPickConfirmation,
  makePickConfirmation,
  teamPickConfirmationEmailLayout,
  type PickConfirmationTransaction,
  type ConfirmationGame,
} from "../lib/pick-confirmation";
import {
  findLastNflGameByKickoff,
  resolveWeeklyTiebreaker,
  type NflScheduledGame,
} from "../lib/nfl-weekly-tiebreaker";
import { getCanonicalWeeklyTiebreakerTarget } from "../lib/nfl-weekly-tiebreaker-resolution";
import { resolveWeeklyBonusThreshold } from "../lib/pool-start";
import { toTiebreakerMatchupPayload } from "../lib/tiebreaker-matchup";
import { loadNflPickemAtsSpreads } from "../lib/nfl-pickem-ats-spreads";
import {
  formatNflWeeklyPassingTiebreakerColumnHeader,
  isNflOfficeSlateLive,
  nflOfficePoolGameSubmissionLocked,
  nflOfficePoolOpponentPickRevealed,
  nflOfficePoolTiebreakerGuessRevealed,
  visibleNflTiebreakerGuess,
} from "../lib/nfl-slate-reveal";
import {
  computeLiveCorrectAts,
  gradePickemSeasonPendingPicksForFinalGame,
  isNflPickemSeasonAts,
  type PickemScoringMode,
} from "../lib/nfl-pickem-ats-grade";
import {
  buildPickemSeasonCommissionerBalanceSheet,
} from "../lib/pickem-season-commissioner-balances";
import { applyWeeklyPickEmCommissionerLedgerPatch } from "../lib/weekly-pickem-commissioner-ledger";

const router = Router({ mergeParams: true });

type SpreadLine = { spread: number; favoriteTeamId: string };

function pickemScoringModeForPool(pool: typeof poolsTable.$inferSelect): PickemScoringMode {
  return (pool.pickemScoringMode ?? "straight") as PickemScoringMode;
}

function withSpreadFields<T extends { id: string }>(
  game: T,
  spreadByGame: Map<string, SpreadLine>,
): T & { spread: number | null; favoriteTeamId: string | null } {
  const line = spreadByGame.get(game.id);
  return {
    ...game,
    spread: line?.spread ?? null,
    favoriteTeamId: line?.favoriteTeamId ?? null,
  };
}

async function loadSpreadsForPickemSeasonWeek(
  pool: typeof poolsTable.$inferSelect,
  poolId: number,
  week: number,
  games: Array<{ id: string; homeTeamId: string; awayTeamId: string }>,
): Promise<Map<string, SpreadLine>> {
  if (!isNflPickemSeasonAts(pool)) return new Map();
  return loadNflPickemAtsSpreads({ poolId, week, games });
}

async function assertAtsLinesForPicks(
  pool: typeof poolsTable.$inferSelect,
  poolId: number,
  week: number,
  picks: Array<{ gameId: string }>,
  games: Array<{ id: string; homeTeamId: string; awayTeamId: string }>,
): Promise<string[] | null> {
  if (!isNflPickemSeasonAts(pool)) return null;
  const spreadByGame = await loadNflPickemAtsSpreads({ poolId, week, games });
  const missing = picks.filter((p) => !spreadByGame.has(p.gameId)).map((p) => p.gameId);
  return missing.length > 0 ? missing : null;
}

function isGameLocked(
  startIso: string,
  pool?: typeof poolsTable.$inferSelect,
  slateGameStartIsos?: string[],
): boolean {
  if (pool && slateGameStartIsos) {
    return nflOfficePoolGameSubmissionLocked({
      pool,
      gameStartIso: startIso,
      slateGameStartIsos,
      lockStyle: "kickoff",
    });
  }
  return new Date(startIso).getTime() <= Date.now();
}

function isPayingRank(
  rank: number,
  prizeStructure: Array<{ place: number; amount: number }> | null | undefined,
): boolean {
  return prizeStructure?.some(
    (prize) =>
      prize.place === rank &&
      Number.isFinite(prize.amount) &&
      prize.amount > 0,
  ) ?? false;
}

async function resolveWeeklyTiebreakerGame(
  pool: typeof poolsTable.$inferSelect,
  week: number,
): Promise<NflScheduledGame | null> {
  if (!pool.weeklyBonusEnabled) return null;

  let scheduledGames: NflScheduledGame[];
  if (pool.sandboxMode) {
    const replayRows = await db
      .select({ gameId: sandboxGameScoresTable.gameId, replayKickoff: sandboxGameScoresTable.replayKickoff })
      .from(sandboxGameScoresTable)
      .where(and(
        eq(sandboxGameScoresTable.poolId, pool.id),
        eq(sandboxGameScoresTable.week, week),
        isNotNull(sandboxGameScoresTable.gameStatus),
      ));
    if (replayRows.length > 0) {
      scheduledGames = replayRows.map((row) => ({ id: row.gameId, startTime: row.replayKickoff }));
    } else {
      scheduledGames = getSandboxGamesForWeek(week).map((game) => ({
        id: game.id,
        startTime: game.gameTime,
      }));
    }
  } else {
    const { games } = await fetchNflGamesForPoolWeek(pool, week);
    scheduledGames = games.map((game) => ({ id: game.id, startTime: game.date }));
  }

  return getCanonicalWeeklyTiebreakerTarget(pool.id, week, scheduledGames);
}

async function saveWeeklyTiebreaker(
  tx: PickConfirmationTransaction,
  poolId: number,
  userId: number,
  week: number,
  guess: number,
  targetGameId: string,
): Promise<void> {
  await tx
    .insert(nflWeeklyTiebreakersTable)
    .values({ poolId, userId, week, guess, targetGameId })
    .onConflictDoUpdate({
      target: [
        nflWeeklyTiebreakersTable.poolId,
        nflWeeklyTiebreakersTable.userId,
        nflWeeklyTiebreakersTable.week,
      ],
      set: { guess, targetGameId, updatedAt: new Date() },
    });
}

function parseWeeklyTiebreakerGuessInput(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) return null;
  return raw;
}

/** Weekly bonus yards are optional on partial saves; required when picking the tiebreaker game without a prior guess. */
async function validateWeeklyTiebreakerOnPickSave(opts: {
  poolId: number;
  userId: number;
  numWeek: number;
  picks: Array<{ gameId: string }>;
  weeklyTiebreakerGuess: unknown;
  weeklyTiebreakerGame: NflScheduledGame;
  pool: typeof poolsTable.$inferSelect;
  slateGameStartIsos: string[];
}): Promise<
  { ok: true; guessToPersist: number | null }
  | { ok: false; status: number; error: string }
> {
  const {
    poolId,
    userId,
    numWeek,
    picks,
    weeklyTiebreakerGuess,
    weeklyTiebreakerGame,
    pool,
    slateGameStartIsos,
  } = opts;

  const guessInBody = parseWeeklyTiebreakerGuessInput(weeklyTiebreakerGuess);
  const pickingTbGame = picks.some((p) => p.gameId === weeklyTiebreakerGame.id);

  if (pickingTbGame && guessInBody === null) {
    const [existingTb] = await db
      .select({ guess: nflWeeklyTiebreakersTable.guess })
      .from(nflWeeklyTiebreakersTable)
      .where(and(
        eq(nflWeeklyTiebreakersTable.poolId, poolId),
        eq(nflWeeklyTiebreakersTable.userId, userId),
        eq(nflWeeklyTiebreakersTable.week, numWeek),
      ))
      .limit(1);
    if (existingTb?.guess == null) {
      return {
        ok: false,
        status: 400,
        error: "weeklyTiebreakerGuess is required when saving a pick on the weekly tiebreaker game",
      };
    }
  }

  if (guessInBody !== null) {
    if (
      isGameLocked(
        new Date(weeklyTiebreakerGame.startTime!).toISOString(),
        pool,
        slateGameStartIsos,
      )
    ) {
      return { ok: false, status: 400, error: "The weekly tiebreaker is locked because its target game has started" };
    }
    if (!pickingTbGame) {
      const [existingPick] = await db
        .select({ id: pickemPicksTable.id })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.userId, userId),
          eq(pickemPicksTable.gameId, weeklyTiebreakerGame.id),
        ))
        .limit(1);
      if (!existingPick) {
        return {
          ok: false,
          status: 400,
          error: "Choose a winner for the weekly tiebreaker game before saving a passing-yards guess",
        };
      }
    }
  }

  return { ok: true, guessToPersist: guessInBody };
}

async function persistNflPickEmSeasonConfirmation(
  tx: PickConfirmationTransaction,
  pool: typeof poolsTable.$inferSelect,
  user: NonNullable<Express.Request["user"]>,
  week: number,
  games: ConfirmationGame[],
): Promise<ReturnType<typeof makePickConfirmation>> {
  // Query through the active transaction after upserts. This retains the
  // complete period on partial resubmissions without a post-commit race.
  const currentPicks = await tx.select({
    gameId: pickemPicksTable.gameId,
    pickedTeamId: pickemPicksTable.pickedTeamId,
    pickedTeamName: pickemPicksTable.pickedTeamName,
  }).from(pickemPicksTable).where(and(
    eq(pickemPicksTable.poolId, pool.id),
    eq(pickemPicksTable.userId, user.id),
    eq(pickemPicksTable.week, week),
  ));
  const confirmation = makePickConfirmation({
    toEmail: user.email,
    username: user.username,
    poolName: pool.name,
    picks: buildTeamPickConfirmationItems(
      currentPicks.map((pick) => ({ ...pick, pickedTeamId: NFL_TEAM_INFO[pick.pickedTeamId]?.id ?? pick.pickedTeamId })),
      games,
    ),
    pickLayout: teamPickConfirmationEmailLayout(pool.sport),
  });
  await insertPickConfirmation(tx, confirmation, {
    userId: user.id, poolId: pool.id, poolType: String(pool.poolType), sport: String(pool.sport), periodKey: `week:${week}`,
  });
  return confirmation;
}

// GET /api/pools/:poolId/pickem-season/games?week=N
router.get("/games", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const rawWeek = parseInt(String(req.query.week ?? pool.currentWeek));
  const week = Math.max(1, Math.min(NFL_TOTAL_WEEKS, isNaN(rawWeek) ? pool.currentWeek : rawWeek));

  const existingPicks = await db.select().from(pickemPicksTable).where(
    and(eq(pickemPicksTable.poolId, poolId), eq(pickemPicksTable.userId, userId), eq(pickemPicksTable.week, week))
  );
  const pickMap = new Map(existingPicks.map(p => [p.gameId, p]));
  const [weeklyTiebreaker] = pool.weeklyBonusEnabled
    ? await db
        .select({
          guess: nflWeeklyTiebreakersTable.guess,
          actual: nflWeeklyTiebreakersTable.actual,
        })
        .from(nflWeeklyTiebreakersTable)
        .where(and(
          eq(nflWeeklyTiebreakersTable.poolId, poolId),
          eq(nflWeeklyTiebreakersTable.userId, userId),
          eq(nflWeeklyTiebreakersTable.week, week),
        ))
        .limit(1)
    : [];

  // ── Sandbox path ────────────────────────────────────────────────────────────
  if (pool.sandboxMode) {
    // Check for replay rows first
    const replayRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(
        eq(sandboxGameScoresTable.poolId, poolId),
        eq(sandboxGameScoresTable.week, week),
        isNotNull(sandboxGameScoresTable.gameStatus),
      ));

    if (replayRows.length > 0) {
      // Replay Mode — build game list ENTIRELY from sandbox_game_scores (real ESPN data)
      // Do NOT use the static schedule — it has different matchups than ESPN
      const LOGO_BASE = "https://a.espncdn.com/i/teamlogos/nfl/500";
      const formattedGames = replayRows.map(r => {
        const awayAbbr = r.awayTeam ?? "";
        const homeAbbr = r.homeTeam ?? "";
        const awayInfo = NFL_TEAM_INFO[awayAbbr];
        const homeInfo = NFL_TEAM_INFO[homeAbbr];
        const gameStatus = r.gameStatus ?? "scheduled";
        const status = gameStatus === "final" ? "final"
          : gameStatus !== "scheduled" ? "in_progress"
          : r.replayKickoff && new Date(r.replayKickoff) <= new Date() ? "in_progress"
          : "scheduled";
        // Look up existing pick by ESPN game ID
        const existing = pickMap.get(r.gameId);
        return {
          id: r.gameId,
          startTime: r.replayKickoff ? r.replayKickoff.toISOString() : "",
          status,
          deadlinePassed: status === "final" || status === "in_progress",
          awayTeam: {
            id: awayInfo?.id ?? awayAbbr,
            name: awayInfo?.displayName ?? awayAbbr,
            abbreviation: awayAbbr,
            logoUrl: `${LOGO_BASE}/${awayAbbr.toLowerCase()}.png`,
          },
          homeTeam: {
            id: homeInfo?.id ?? homeAbbr,
            name: homeInfo?.displayName ?? homeAbbr,
            abbreviation: homeAbbr,
            logoUrl: `${LOGO_BASE}/${homeAbbr.toLowerCase()}.png`,
          },
          awayScore: r.awayScore ?? null,
          homeScore: r.homeScore ?? null,
          userPickTeamId: existing?.pickedTeamId ?? null,
          userPickResult: existing?.result ?? null,
          liveDetail: (() => {
            const s = r.gameStatus;
            if (s === "q1") return "Q1";
            if (s === "q2") return "Q2";
            if (s === "halftime") return "HALF";
            if (s === "q3") return "Q3";
            if (s === "q4") return "Q4";
            return null;
          })(),
          homeRecord: null,
          awayRecord: null,
        };
      });
      const replayTiebreakerGameId = week === NFL_TOTAL_WEEKS
        ? ([...formattedGames].sort((a, b) => a.startTime.localeCompare(b.startTime)).at(-1)?.id ?? null)
        : null;
      const weeklyTiebreakerGame = pool.weeklyBonusEnabled
        ? await getCanonicalWeeklyTiebreakerTarget(
            poolId,
            week,
            formattedGames.map((game) => ({ id: game.id, startTime: game.startTime })),
          )
        : null;
      const spreadByGame = await loadSpreadsForPickemSeasonWeek(
        pool,
        poolId,
        week,
        formattedGames.map((g) => ({
          id: g.id,
          homeTeamId: g.homeTeam.id,
          awayTeamId: g.awayTeam.id,
        })),
      );
      const gamesWithSpreads = formattedGames.map((g) => withSpreadFields(g, spreadByGame));
      res.json({
        week,
        totalWeeks: NFL_TOTAL_WEEKS,
        currentWeek: pool.currentWeek,
        pickemScoringMode: pickemScoringModeForPool(pool),
        games: gamesWithSpreads,
        sandboxMode: true,
        replayMode: true,
        ...(replayTiebreakerGameId !== null && { tiebreakerGameId: replayTiebreakerGameId }),
        ...(pool.weeklyBonusEnabled && {
          weeklyTiebreaker: {
            targetGameId: weeklyTiebreakerGame?.id ?? null,
            guess: weeklyTiebreaker?.guess ?? null,
            actual: weeklyTiebreaker?.actual ?? null,
          },
        }),
      });
      return;
    }

    // Static sandbox (no replay rows)
    const sandboxGames = getSandboxGamesForWeek(week);
    const formattedGames = sandboxGames.map(g => {
      const shaped = sandboxGameToPickEmShape(g);
      const existing = pickMap.get(g.id);
      const awayScore = existing?.awayScore ?? null;
      const homeScore = existing?.homeScore ?? null;
      const isGraded  = existing?.result != null && existing.result !== "pending";
      return {
        ...shaped,
        status:       isGraded && awayScore != null ? "final" : shaped.status,
        deadlinePassed: isGraded,
        awayScore,
        homeScore,
        userPickTeamId: existing?.pickedTeamId ?? null,
        userPickResult: existing?.result ?? null,
        homeRecord: null,
        awayRecord: null,
      };
    });
    const staticTiebreakerGameId = week === NFL_TOTAL_WEEKS
      ? ([...formattedGames].sort((a, b) => a.startTime.localeCompare(b.startTime)).at(-1)?.id ?? null)
      : null;
    const weeklyTiebreakerGame = pool.weeklyBonusEnabled
      ? await getCanonicalWeeklyTiebreakerTarget(
          poolId,
          week,
          formattedGames.map((game) => ({ id: game.id, startTime: game.startTime })),
        )
      : null;
    const spreadByGame = await loadSpreadsForPickemSeasonWeek(
      pool,
      poolId,
      week,
      sandboxGames.map((g) => ({ id: g.id, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId })),
    );
    const gamesWithSpreads = formattedGames.map((g) => withSpreadFields(g, spreadByGame));
    res.json({
      week,
      totalWeeks: NFL_TOTAL_WEEKS,
      currentWeek: pool.currentWeek,
      pickemScoringMode: pickemScoringModeForPool(pool),
      games: gamesWithSpreads,
      ...(staticTiebreakerGameId !== null && { tiebreakerGameId: staticTiebreakerGameId }),
      ...(pool.weeklyBonusEnabled && {
        weeklyTiebreaker: {
          targetGameId: weeklyTiebreakerGame?.id ?? null,
          guess: weeklyTiebreaker?.guess ?? null,
          actual: weeklyTiebreaker?.actual ?? null,
        },
      }),
    });
    return;
  }

  let { games, scheduleUnavailable } = await fetchNflGamesForPoolWeek(pool, week);
  if (games.length === 0) {
    const pickRows = await db
      .selectDistinct({ gameId: pickemPicksTable.gameId })
      .from(pickemPicksTable)
      .where(and(eq(pickemPicksTable.poolId, poolId), eq(pickemPicksTable.week, week)));
    if (pickRows.length > 0) {
      const recovered = await fetchNflGamesByEventIds(pickRows.map((row) => row.gameId));
      if (recovered.length > 0) {
        games = recovered;
        scheduleUnavailable = false;
      }
    }
  }
  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const slateGameStartIsos = games.map((g) => g.date);

  // Auto-designate: last game of the week by start time is the tiebreaker reference game (Week 18 only)
  const tiebreakerGameId = week === NFL_TOTAL_WEEKS ? (games.at(-1)?.id ?? null) : null;
  const weeklyTiebreakerGame = pool.weeklyBonusEnabled
    ? await getCanonicalWeeklyTiebreakerTarget(
        poolId,
        week,
        games.map((game) => ({ id: game.id, startTime: game.date })),
      )
    : null;

  const formattedGames = games.map(g => {
    const existing = pickMap.get(g.id);
    // Use stored scores as fallback ONLY when ESPN itself returned null scores (e.g.
    // season-ID mismatch causes ESPN to return scheduled games with no score data).
    // ESPN returns score:"0" (not null) for unstarted NFL games, so we must distinguish
    // "ESPN gave us a real 0" from "ESPN gave us nothing and we're falling back to stored data."
    const espnAwayScore = g.awayScore;
    const espnHomeScore = g.homeScore;
    const awayScore = espnAwayScore ?? existing?.awayScore ?? null;
    const homeScore = espnHomeScore ?? existing?.homeScore ?? null;
    // Only override to "final" when ESPN returned no score at all (null) but stored
    // graded scores exist — never fire on ESPN's own pre-kickoff "0" placeholder.
    const status = (g.status !== "final"
      && espnAwayScore == null && espnHomeScore == null
      && existing?.awayScore != null && existing?.homeScore != null)
      ? "final"
      : g.status;
    return {
      id: g.id,
      startTime: g.date,
      status,
      deadlinePassed: isGameLocked(g.date, pool, slateGameStartIsos),
      awayTeam: {
        id: g.awayTeam.id,
        name: g.awayTeam.displayName,
        abbreviation: g.awayTeam.abbreviation,
        logoUrl: g.awayTeam.logo ?? null,
      },
      homeTeam: {
        id: g.homeTeam.id,
        name: g.homeTeam.displayName,
        abbreviation: g.homeTeam.abbreviation,
        logoUrl: g.homeTeam.logo ?? null,
      },
      awayScore,
      homeScore,
      userPickTeamId: existing?.pickedTeamId ?? null,
      userPickResult: existing?.result ?? null,
      liveDetail: g.liveState?.shortDetail ?? null,
      homeRecord: g.homeRecord ?? null,
      awayRecord: g.awayRecord ?? null,
    };
  });

  const spreadByGame = await loadSpreadsForPickemSeasonWeek(
    pool,
    poolId,
    week,
    games.map((g) => ({
      id: g.id,
      homeTeamId: g.homeTeam.id,
      awayTeamId: g.awayTeam.id,
    })),
  );
  const gamesWithSpreads = formattedGames.map((g) => withSpreadFields(g, spreadByGame));

  res.json({
    week,
    totalWeeks: NFL_TOTAL_WEEKS,
    currentWeek: pool.currentWeek,
    pickemScoringMode: pickemScoringModeForPool(pool),
    games: gamesWithSpreads,
    ...(scheduleUnavailable && { scheduleUnavailable: true }),
    ...(tiebreakerGameId !== null && { tiebreakerGameId }),
    ...(pool.weeklyBonusEnabled && {
      weeklyTiebreaker: {
        targetGameId: weeklyTiebreakerGame?.id ?? null,
        guess: weeklyTiebreaker?.guess ?? null,
        actual: weeklyTiebreaker?.actual ?? null,
      },
    }),
  });
});

// POST /api/pools/:poolId/pickem-season/picks
router.post("/picks", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;
  const { week, picks, tiebreakerPassingYards, tiebreakerRushingYards, weeklyTiebreakerGuess } = req.body as {
    week: number;
    picks: Array<{ gameId: string; pickedTeamId: string; pickedTeamName: string }>;
    tiebreakerPassingYards?: number;
    tiebreakerRushingYards?: number;
    weeklyTiebreakerGuess?: number;
  };

  if (!week || isNaN(Number(week)) || Number(week) < 1 || Number(week) > NFL_TOTAL_WEEKS) {
    res.status(400).json({ error: `week must be 1–${NFL_TOTAL_WEEKS}` }); return;
  }
  if (!Array.isArray(picks) || picks.length === 0) {
    res.status(400).json({ error: "picks must be a non-empty array" }); return;
  }

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }
  if (!pool.isActive) { res.status(400).json({ error: "This pool has ended — picks are no longer accepted." }); return; }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const numWeek = Number(week);
  const weeklyTiebreakerGame = pool.weeklyBonusEnabled
    ? await resolveWeeklyTiebreakerGame(pool, numWeek)
    : null;

  let weeklyGuessToPersist: number | null = null;
  if (pool.weeklyBonusEnabled) {
    if (!weeklyTiebreakerGame) {
      res.status(400).json({ error: "The weekly tiebreaker game is not available yet" });
      return;
    }
    const precheckGames = await fetchNflGamesByWeek(numWeek, pool.season, pool.isPreseason ? 1 : 2);
    const precheckSlate = precheckGames.map((g) => g.date);
    const weeklyTbValidation = await validateWeeklyTiebreakerOnPickSave({
      poolId,
      userId,
      numWeek,
      picks,
      weeklyTiebreakerGuess,
      weeklyTiebreakerGame,
      pool,
      slateGameStartIsos: precheckSlate,
    });
    if (!weeklyTbValidation.ok) {
      res.status(weeklyTbValidation.status).json({ error: weeklyTbValidation.error });
      return;
    }
    weeklyGuessToPersist = weeklyTbValidation.guessToPersist;
  }

  // ── Sandbox path — skip lock validation ────────────────────────────────────
  if (pool.sandboxMode) {
    // Check for replay rows first
    const replayRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(
        eq(sandboxGameScoresTable.poolId, poolId),
        eq(sandboxGameScoresTable.week, numWeek),
        isNotNull(sandboxGameScoresTable.gameStatus),
      ));

    if (replayRows.length > 0) {
      // Replay mode — validate against sandbox_game_scores (ESPN game IDs)
      const replayGameMap = new Map(replayRows.map(r => [r.gameId, r]));
      const unknownIds = picks.filter(p => !replayGameMap.has(p.gameId)).map(p => p.gameId);
      if (unknownIds.length > 0) {
        res.status(400).json({ error: `Unknown replay game IDs: ${unknownIds.join(", ")}` }); return;
      }
      // Check lock — don't allow picks on games that have already started
      const lockedIds = picks.filter(p => {
        const r = replayGameMap.get(p.gameId);
        return r?.replayKickoff && new Date(r.replayKickoff) <= new Date();
      }).map(p => p.gameId);
      if (lockedIds.length > 0) {
        res.status(400).json({ error: "Some games have already locked." }); return;
      }
      const atsGames = replayRows.map((r) => {
        const awayInfo = NFL_TEAM_INFO[r.awayTeam ?? ""];
        const homeInfo = NFL_TEAM_INFO[r.homeTeam ?? ""];
        return {
          id: r.gameId,
          homeTeamId: homeInfo?.id ?? r.homeTeam ?? "",
          awayTeamId: awayInfo?.id ?? r.awayTeam ?? "",
        };
      });
      const missingSpreads = await assertAtsLinesForPicks(pool, poolId, numWeek, picks, atsGames);
      if (missingSpreads) {
        res.status(400).json({ error: `Spread line not available yet for game(s): ${missingSpreads.join(", ")}` });
        return;
      }
      const confirmationGames: ConfirmationGame[] = replayRows.map((row) => {
        const awayInfo = NFL_TEAM_INFO[row.awayTeam ?? ""];
        const homeInfo = NFL_TEAM_INFO[row.homeTeam ?? ""];
        return { id: row.gameId, date: row.replayKickoff?.toISOString() ?? "",
          awayTeam: { id: awayInfo?.id ?? row.awayTeam ?? "", displayName: awayInfo?.displayName ?? row.awayTeam ?? "Away team" },
          homeTeam: { id: homeInfo?.id ?? row.homeTeam ?? "", displayName: homeInfo?.displayName ?? row.homeTeam ?? "Home team" } };
      });
      const confirmation = await db.transaction(async (tx) => {
      // Save picks using ESPN game IDs
      for (const pick of picks) {
        const resolvedTeamId = NFL_TEAM_INFO[pick.pickedTeamId]?.id ?? pick.pickedTeamId;
        const r = replayGameMap.get(pick.gameId)!;
        const awayInfo = NFL_TEAM_INFO[r.awayTeam ?? ""];
        const homeInfo = NFL_TEAM_INFO[r.homeTeam ?? ""];
        const pickedIsHome = resolvedTeamId === (homeInfo?.id ?? r.homeTeam);
        const pickedTeamName = pickedIsHome
          ? (homeInfo?.displayName ?? r.homeTeam ?? "")
          : (awayInfo?.displayName ?? r.awayTeam ?? "");
        await tx.insert(pickemPicksTable).values({
          poolId,
          userId,
          week: numWeek,
          gameId: pick.gameId,
          pickedTeamId: resolvedTeamId,
          pickedTeamName,
          gameDate: r.replayKickoff ? r.replayKickoff.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
          result: "pending",
        }).onConflictDoUpdate({
          target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
          set: { pickedTeamId: resolvedTeamId, pickedTeamName, result: "pending" },
        });
      }
      if (pool.weeklyBonusEnabled && weeklyGuessToPersist != null) {
        await saveWeeklyTiebreaker(
          tx,
          poolId,
          userId,
          numWeek,
          weeklyGuessToPersist,
          weeklyTiebreakerGame!.id,
        );
      }
      return persistNflPickEmSeasonConfirmation(tx, pool, req.user!, numWeek, confirmationGames);
      });
      deliverPickConfirmation(confirmation, { poolId, userId, sport: pool.sport });
      res.json({ saved: picks.length, skipped: 0 });
      return;
    }

    // Static sandbox fallback
    const sandboxGames = getSandboxGamesForWeek(numWeek);
    const validGameIds = new Set(sandboxGames.map(g => g.id));
    const unknownSandboxIds = picks.filter(p => !validGameIds.has(p.gameId)).map(p => p.gameId);
    if (unknownSandboxIds.length > 0) {
      res.status(400).json({ error: `Unknown sandbox game IDs: ${unknownSandboxIds.join(", ")}` }); return;
    }
    const sandboxGameMap = new Map(sandboxGames.map(g => [g.id, g]));
    const missingSpreadsStatic = await assertAtsLinesForPicks(
      pool,
      poolId,
      numWeek,
      picks,
      sandboxGames.map((g) => ({ id: g.id, homeTeamId: g.homeTeamId, awayTeamId: g.awayTeamId })),
    );
    if (missingSpreadsStatic) {
      res.status(400).json({ error: `Spread line not available yet for game(s): ${missingSpreadsStatic.join(", ")}` });
      return;
    }
    let saved = 0;
    const confirmation = await db.transaction(async (tx) => {
    for (const pick of picks) {
      const resolvedTeamId = NFL_TEAM_INFO[pick.pickedTeamId]?.id ?? pick.pickedTeamId;
      const g = sandboxGameMap.get(pick.gameId)!;
      await tx.insert(pickemPicksTable).values({
        poolId, userId, gameId: pick.gameId,
        gameDate: g.gameTime.slice(0, 10),
        week: numWeek, pickedTeamId: resolvedTeamId,
        pickedTeamName: pick.pickedTeamName, result: "pending",
      }).onConflictDoUpdate({
        target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
        set: { pickedTeamId: resolvedTeamId, pickedTeamName: pick.pickedTeamName, result: "pending", updatedAt: new Date() },
      });
      saved++;
    }
    // Week 18 sandbox: optionally save tiebreaker guesses (not required in sandbox)
    if (numWeek === NFL_TOTAL_WEEKS &&
        typeof tiebreakerPassingYards === "number" && isFinite(tiebreakerPassingYards) &&
        typeof tiebreakerRushingYards === "number" && isFinite(tiebreakerRushingYards)) {
      await tx.update(entriesTable)
        .set({ tiebreakerPassingYards: Math.round(tiebreakerPassingYards), tiebreakerRushingYards: Math.round(tiebreakerRushingYards) } as any)
        .where(eq(entriesTable.id, entry.id));
    }
    if (pool.weeklyBonusEnabled && weeklyGuessToPersist != null) {
      await saveWeeklyTiebreaker(
        tx,
        poolId,
        userId,
        numWeek,
        weeklyGuessToPersist,
        weeklyTiebreakerGame!.id,
      );
    }
    const persisted = await persistNflPickEmSeasonConfirmation(tx, pool, req.user!, numWeek,
      sandboxGames.map((game) => ({
        id: game.id,
        date: game.gameTime,
        awayTeam: {
          id: game.awayTeamId,
          displayName: NFL_TEAM_INFO[game.awayAbbr]?.displayName ?? game.awayAbbr,
        },
        homeTeam: {
          id: game.homeTeamId,
          displayName: NFL_TEAM_INFO[game.homeAbbr]?.displayName ?? game.homeAbbr,
        },
      })));
    return persisted;
    });
    deliverPickConfirmation(confirmation, { poolId, userId, sport: pool.sport });
    res.status(201).json({ saved, skipped: 0 });
    return;
  }

  // ── Week 18 tiebreaker — required on final week, forbidden/ignored on all others ──
  if (numWeek === NFL_TOTAL_WEEKS) {
    if (typeof tiebreakerPassingYards !== "number" || !isFinite(tiebreakerPassingYards)) {
      res.status(400).json({ error: "tiebreakerPassingYards is required for Week 18" });
      return;
    }
  }

  const games = await fetchNflGamesByWeek(numWeek, pool.season, pool.isPreseason ? 1 : 2);
  const slateGameStartIsos = games.map((g) => g.date);
  const gameMap = new Map(games.map(g => [g.id, g]));

  const lockedIds: string[] = [];
  const unknownIds: string[] = [];

  for (const pick of picks) {
    const game = gameMap.get(pick.gameId);
    if (!game) { unknownIds.push(pick.gameId); }
    else if (isGameLocked(game.date, pool, slateGameStartIsos)) { lockedIds.push(pick.gameId); }
  }

  if (unknownIds.length > 0) {
    res.status(400).json({ error: `Unknown game IDs: ${unknownIds.join(", ")}` }); return;
  }
  if (lockedIds.length > 0) {
    res.status(400).json({ error: `Games already locked (kickoff passed): ${lockedIds.join(", ")}` }); return;
  }

  // Reject picks for games that already have a graded result (correct / incorrect).
  // This is a defence-in-depth check: even if the time-lock above is bypassed (e.g.
  // clock skew, future-season game IDs) we must never overwrite a graded result.
  const submittedGameIds = picks.map((p) => p.gameId);
  const existingGradedPicks = await db
    .select({ gameId: pickemPicksTable.gameId })
    .from(pickemPicksTable)
    .where(
      and(
        eq(pickemPicksTable.poolId, poolId),
        eq(pickemPicksTable.userId, userId),
        inArray(pickemPicksTable.gameId, submittedGameIds),
        sql`${pickemPicksTable.result} != 'pending'`,
      ),
    );
  if (existingGradedPicks.length > 0) {
    const gradedIds = existingGradedPicks.map((p) => p.gameId);
    res.status(400).json({
      error: `Cannot change picks for already-graded games: ${gradedIds.join(", ")}`,
    });
    return;
  }

  const missingSpreads = await assertAtsLinesForPicks(
    pool,
    poolId,
    numWeek,
    picks,
    games.map((g) => ({ id: g.id, homeTeamId: g.homeTeam.id, awayTeamId: g.awayTeam.id })),
  );
  if (missingSpreads) {
    res.status(400).json({ error: `Spread line not available yet for game(s): ${missingSpreads.join(", ")}` });
    return;
  }

  let saved = 0;
  const confirmation = await db.transaction(async (tx) => {
  for (const pick of picks) {
    const game = gameMap.get(pick.gameId)!;
    const gameDate = game.date.slice(0, 10);
    await tx
      .insert(pickemPicksTable)
      .values({
        poolId,
        userId,
        gameId: pick.gameId,
        gameDate,
        week: numWeek,
        pickedTeamId: pick.pickedTeamId,
        pickedTeamName: pick.pickedTeamName,
        result: "pending",
      })
      .onConflictDoUpdate({
        target: [pickemPicksTable.poolId, pickemPicksTable.userId, pickemPicksTable.gameId],
        set: {
          // Intentionally omit result — never overwrite a graded (correct/incorrect) result.
          // New inserts start as "pending" via .values() above; updates preserve whatever
          // result the grading process already wrote.
          pickedTeamId: pick.pickedTeamId,
          pickedTeamName: pick.pickedTeamName,
          updatedAt: new Date(),
        },
      });
    saved++;
  }

  // Persist tiebreaker guesses for Week 18 (season champion resolution)
  if (numWeek === NFL_TOTAL_WEEKS) {
    await tx.update(entriesTable)
      .set({
        tiebreakerPassingYards: Math.round(tiebreakerPassingYards as number),
        ...(typeof tiebreakerRushingYards === "number" && isFinite(tiebreakerRushingYards)
          ? { tiebreakerRushingYards: Math.round(tiebreakerRushingYards) }
          : {}),
      } as any)
      .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)));
  }

  if (pool.weeklyBonusEnabled && weeklyGuessToPersist != null) {
    await saveWeeklyTiebreaker(
      tx,
      poolId,
      userId,
      numWeek,
      weeklyGuessToPersist,
      weeklyTiebreakerGame!.id,
    );
  }
  const persisted = await persistNflPickEmSeasonConfirmation(tx, pool, req.user!, numWeek, games);
  return persisted;
  });
  deliverPickConfirmation(confirmation, { poolId, userId, sport: pool.sport });

  res.status(201).json({ saved, skipped: 0 });
});

// GET /api/pools/:poolId/pickem-season/leaderboard
router.get("/leaderboard", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const [seasonAggregates, weeklyAggregates, tiebreakers, actualsRow, storedGameCounts, fallbackDistinctCounts] = await Promise.all([
    db
      .select({
        userId: pickemPicksTable.userId,
        username: usersTable.username,
        displayName: usersTable.displayName,
        seasonCorrect: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
        seasonTotal: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} IN ('correct', 'incorrect'))`,
      })
      .from(pickemPicksTable)
      .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
      .where(eq(pickemPicksTable.poolId, poolId))
      .groupBy(pickemPicksTable.userId, usersTable.username, usersTable.displayName)
      .orderBy(
        sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct') DESC`,
        sql`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} IN ('correct', 'incorrect')) DESC`,
      ),
    db
      .select({
        userId: pickemPicksTable.userId,
        week: pickemPicksTable.week,
        correct: sql<string>`COUNT(*) FILTER (WHERE ${pickemPicksTable.result} = 'correct')`,
        total: sql<string>`COUNT(*)`,
      })
      .from(pickemPicksTable)
      .where(eq(pickemPicksTable.poolId, poolId))
      .groupBy(pickemPicksTable.userId, pickemPicksTable.week),
    db
      .select({
        userId: entriesTable.userId,
        tiebreakerPrediction: entriesTable.tiebreakerPrediction,
        tiebreakerPassingYards: entriesTable.tiebreakerPassingYards,
        tiebreakerRushingYards: entriesTable.tiebreakerRushingYards,
      })
      .from(entriesTable)
      .where(eq(entriesTable.poolId, poolId)),
    db
      .select({
        actualPassingYards: nflConfidenceResultsTable.actualPassingYards,
        actualRushingYards: nflConfidenceResultsTable.actualRushingYards,
      })
      .from(nflConfidenceResultsTable)
      .where(and(eq(nflConfidenceResultsTable.poolId, poolId), eq(nflConfidenceResultsTable.week, NFL_TOTAL_WEEKS)))
      .limit(1),
    // Stored game counts written by process-results / simulate-grading
    db
      .select({
        week: pickemSeasonWeekGameCountsTable.week,
        gameCount: pickemSeasonWeekGameCountsTable.gameCount,
      })
      .from(pickemSeasonWeekGameCountsTable)
      .where(eq(pickemSeasonWeekGameCountsTable.poolId, poolId)),
    // Fallback for historical weeks (before this fix): count distinct game IDs
    // from graded picks — accurate as long as at least one player picked each game
    db
      .select({
        week: pickemPicksTable.week,
        gameCount: sql<string>`COUNT(DISTINCT ${pickemPicksTable.gameId})`,
      })
      .from(pickemPicksTable)
      .where(and(
        eq(pickemPicksTable.poolId, poolId),
        sql`${pickemPicksTable.result} IN ('correct', 'incorrect')`,
      ))
      .groupBy(pickemPicksTable.week),
  ]);

  const actualPassingYards: number | null = actualsRow[0]?.actualPassingYards ?? null;
  const actualRushingYards: number | null = actualsRow[0]?.actualRushingYards ?? null;

  const tiebreakerMap = new Map(tiebreakers.map(t => [t.userId, {
    tiebreakerPrediction: t.tiebreakerPrediction,
    tiebreakerPassingYards: t.tiebreakerPassingYards,
    tiebreakerRushingYards: t.tiebreakerRushingYards,
  }]));

  // When Week 18 actuals exist, re-sort to break ties by closest tiebreaker guess
  if (actualPassingYards !== null) {
    const tbDelta = (uid: number) => {
      const g = tiebreakerMap.get(uid);
      if (g?.tiebreakerPassingYards == null) return Infinity;
      return Math.abs(g.tiebreakerPassingYards - actualPassingYards);
    };
    seasonAggregates.sort((a, b) => {
      const diff = Number(b.seasonCorrect) - Number(a.seasonCorrect);
      if (diff !== 0) return diff;
      return tbDelta(a.userId) - tbDelta(b.userId);
    });
  }

  // Build a week → gameCount map: prefer stored counts, fall back to distinct-gameId count
  // from graded picks (covers historical weeks graded before this fix was deployed).
  const weekGameCountMap = new Map<number, number>();
  for (const row of storedGameCounts) {
    weekGameCountMap.set(row.week, row.gameCount);
  }
  for (const row of fallbackDistinctCounts) {
    if (!weekGameCountMap.has(row.week)) {
      weekGameCountMap.set(row.week, Number(row.gameCount));
    }
  }

  // weeklyMap: per-user per-week scores.  The denominator (total) is always the
  // full game count for that week — not just the picks the player submitted.
  // For ungraded/pending weeks the total falls back to submitted pick count.
  const weeklyMap = new Map<number, Record<number, { correct: number; total: number }>>();
  const userSeasonTotals = new Map<number, number>();

  for (const row of weeklyAggregates) {
    if (!weeklyMap.has(row.userId)) weeklyMap.set(row.userId, {});
    const correct = Number(row.correct);
    const storedTotal = weekGameCountMap.get(row.week);
    // Use the full game count for graded weeks; fall back to submitted count for pending weeks
    const weekTotal = storedTotal ?? Number(row.total);

    // For currentWeek: only include once the week has been graded (storedTotal exists),
    // or always for the requesting user's own row.
    if (row.week !== pool.currentWeek || storedTotal !== undefined || row.userId === userId) {
      weeklyMap.get(row.userId)![row.week] = { correct, total: weekTotal };
    }

    // Season total: accumulate only for graded weeks (those with a known game count)
    if (storedTotal !== undefined) {
      userSeasonTotals.set(row.userId, (userSeasonTotals.get(row.userId) ?? 0) + storedTotal);
    }
  }

  // Per-field TB delta helpers (Infinity when guess or actuals are missing)
  const tbPassingDelta = (uid: number): number => {
    if (actualPassingYards === null) return Infinity;
    const g = tiebreakerMap.get(uid);
    if (g?.tiebreakerPassingYards == null) return Infinity;
    return Math.abs(g.tiebreakerPassingYards - actualPassingYards);
  };
  const tbRushingDelta = (uid: number): number => {
    if (actualRushingYards === null) return Infinity;
    const g = tiebreakerMap.get(uid);
    if (g?.tiebreakerRushingYards == null) return Infinity;
    return Math.abs(g.tiebreakerRushingYards - actualRushingYards);
  };

  // Group players by seasonCorrect, sorted descending
  const groupMap = new Map<number, typeof seasonAggregates>();
  for (const u of seasonAggregates) {
    const k = Number(u.seasonCorrect);
    if (!groupMap.has(k)) groupMap.set(k, []);
    groupMap.get(k)!.push(u);
  }
  const sortedKeys = [...groupMap.keys()].sort((a, b) => b - a);

  type LeaderboardEntry = {
    rank: number;
    userId: number;
    username: string;
    displayName: string | null;
    seasonCorrect: number;
    seasonTotal: number;
    tiebreakerPassingYards: number | null;
    tiebreakerRushingYards: number | null;
    tiebreakerDiff1: number | null;
    tiebreakerDiff2: number | null;
    potSplit: boolean;
    weeklyScores: Record<string, { correct: number; total: number }>;
    liveCorrect: number;
  };
  const entries: LeaderboardEntry[] = [];
  let currentRank = 1;

  for (const key of sortedKeys) {
    const group = groupMap.get(key)!;

    if (group.length === 1 || actualPassingYards === null) {
      // Single player, or actuals not yet available — no tiebreaker to apply
      for (const u of group) {
        const tb = tiebreakerMap.get(u.userId);
        entries.push({
          rank: currentRank,
          userId: u.userId,
          username: u.username,
          displayName: u.displayName ?? null,
          seasonCorrect: Number(u.seasonCorrect),
          seasonTotal: userSeasonTotals.get(u.userId) ?? Number(u.seasonTotal),
          tiebreakerPassingYards: tb?.tiebreakerPassingYards ?? null,
          tiebreakerRushingYards: tb?.tiebreakerRushingYards ?? null,
          tiebreakerDiff1: null,
          tiebreakerDiff2: null,
          potSplit: group.length > 1 && isPayingRank(currentRank, pool.prizeStructure),
          weeklyScores: weeklyMap.get(u.userId) ?? {},
           liveCorrect: 0,
        });
      }
      currentRank += group.length;
      continue;
    }

    // Sort within tied group: TB1 (passing delta) first, TB2 (rushing delta) second
    group.sort((a, b) => {
      const d1 = tbPassingDelta(a.userId) - tbPassingDelta(b.userId);
      if (d1 !== 0) return d1;
      return tbRushingDelta(a.userId) - tbRushingDelta(b.userId);
    });

    // All players in the same score group share the same rank — do not sub-rank
    // by tiebreaker closeness. Tiebreaker diffs are included so the frontend can
    // display who was closest, but rank stays flat so all tied players appear
    // together in the leaderboard and tiebreaker card.
    let i = 0;
    while (i < group.length) {
      const d1 = tbPassingDelta(group[i].userId);
      const d2 = tbRushingDelta(group[i].userId);
      let j = i + 1;
      while (j < group.length &&
             tbPassingDelta(group[j].userId) === d1 &&
             tbRushingDelta(group[j].userId) === d2) {
        j++;
      }
      const subGroup = group.slice(i, j);
      const potSplit = subGroup.length > 1 && isPayingRank(currentRank, pool.prizeStructure);
      for (const u of subGroup) {
        const tb = tiebreakerMap.get(u.userId);
        entries.push({
          rank: currentRank,
          userId: u.userId,
          username: u.username,
          displayName: u.displayName ?? null,
          seasonCorrect: Number(u.seasonCorrect),
          seasonTotal: userSeasonTotals.get(u.userId) ?? Number(u.seasonTotal),
          tiebreakerPassingYards: tb?.tiebreakerPassingYards ?? null,
          tiebreakerRushingYards: tb?.tiebreakerRushingYards ?? null,
          tiebreakerDiff1: isFinite(d1) ? d1 : null,
          tiebreakerDiff2: isFinite(d2) ? d2 : null,
          potSplit,
          weeklyScores: weeklyMap.get(u.userId) ?? {},
           liveCorrect: 0,
        });
      }
      i = j;
    }
    currentRank += group.length;
  }

  let liveGamesInProgress = 0;
  if (!pool.sandboxMode) {
    try {
      const pendingPicks = await db
        .select({
          userId: pickemPicksTable.userId,
          gameId: pickemPicksTable.gameId,
          pickedTeamId: pickemPicksTable.pickedTeamId,
        })
        .from(pickemPicksTable)
        .where(and(
          eq(pickemPicksTable.poolId, poolId),
          eq(pickemPicksTable.week, pool.currentWeek),
          eq(pickemPicksTable.result, "pending"),
        ));

      if (pendingPicks.length > 0) {
        const liveGames = await getLiveGamesCached(
          pool.currentWeek,
          pool.season ?? undefined,
          pool.isPreseason ? 1 : 2,
        );
        const spreadByGame = isNflPickemSeasonAts(pool)
          ? await loadNflPickemAtsSpreads({
              poolId,
              week: pool.currentWeek,
              games: liveGames.map((g) => ({
                id: g.id,
                homeTeamId: g.homeTeam.id,
                awayTeamId: g.awayTeam.id,
              })),
            })
          : new Map<string, SpreadLine>();
        const live = isNflPickemSeasonAts(pool)
          ? computeLiveCorrectAts(liveGames, pendingPicks, spreadByGame)
          : computeLiveCorrect(liveGames, pendingPicks);
        liveGamesInProgress = live.liveGamesInProgress;
        for (const leaderboardEntry of entries) {
          leaderboardEntry.liveCorrect =
            live.liveByUser.get(leaderboardEntry.userId) ?? 0;
        }
      }
    } catch {
      liveGamesInProgress = 0;
      for (const leaderboardEntry of entries) {
        leaderboardEntry.liveCorrect = 0;
      }
    }
  }

  let week18SlateIsos: string[] = [];
  let week18TiebreakerGameIso: string | null = null;
  if (pool.currentWeek >= NFL_TOTAL_WEEKS || actualPassingYards != null) {
    try {
      const w18Games = await fetchNflGamesByWeek(
        NFL_TOTAL_WEEKS,
        pool.season,
        pool.isPreseason ? 1 : 2,
      );
      week18SlateIsos = w18Games.map((g) => g.date);
      week18TiebreakerGameIso = w18Games.at(-1)?.date ?? null;
    } catch {
      /* ESPN unavailable — leave guesses hidden for opponents */
    }
  }

  const visibleEntries = entries.map((entry) => {
    const tbRevealed = nflOfficePoolTiebreakerGuessRevealed({
      pool,
      requesterUserId: userId,
      rowUserId: entry.userId,
      slateGameStartIsos: week18SlateIsos,
      tiebreakerGameStartIso: week18TiebreakerGameIso,
      actualsKnown: actualPassingYards != null,
    });
    return {
      ...entry,
      tiebreakerPassingYards: visibleNflTiebreakerGuess(entry.tiebreakerPassingYards, tbRevealed),
      tiebreakerRushingYards: visibleNflTiebreakerGuess(entry.tiebreakerRushingYards, tbRevealed),
    };
  });

  res.json({
    currentWeek: pool.currentWeek,
    totalWeeks: NFL_TOTAL_WEEKS,
    actualPassingYards,
    actualRushingYards,
    liveGamesInProgress,
    entries: visibleEntries,
  });
});

// POST /api/pools/:poolId/pickem-season/process-results
router.post("/process-results", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }

  const isCommissioner = pool.commissionerId === userId;
  const [userRow] = await db
    .select({ role: usersTable.role })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!isCommissioner && userRow?.role !== "admin") {
    res.status(403).json({ error: "Commissioner or admin only" }); return;
  }

  const rawWeek = req.body.week != null
    ? parseInt(String(req.body.week))
    : parseInt(String(req.query.week ?? pool.currentWeek));
  const week = Math.max(1, Math.min(NFL_TOTAL_WEEKS, isNaN(rawWeek) ? pool.currentWeek : rawWeek));

  const games = await fetchNflGamesByWeek(week, pool.season, pool.isPreseason ? 1 : 2);
  const completedGames = games.filter(
    g => g.status === "final" && g.homeScore != null && g.awayScore != null
  );

  if (completedGames.length === 0) {
    res.json({ graded: 0, week, message: "No completed games found for that week" }); return;
  }

  const completedGameIds = completedGames.map((g) => g.id);

  const winnerMap = new Map<string, string | null>();
  for (const game of completedGames) {
    if (game.homeScore != null && game.awayScore != null) {
      if (game.homeScore > game.awayScore) winnerMap.set(game.id, game.homeTeam.id);
      else if (game.awayScore > game.homeScore) winnerMap.set(game.id, game.awayTeam.id);
      else winnerMap.set(game.id, null);
    }
  }

  const scoringMode = pickemScoringModeForPool(pool);
  const spreadByGame = isNflPickemSeasonAts(pool)
    ? await loadNflPickemAtsSpreads({
        poolId,
        week,
        games: completedGames.map((g) => ({
          id: g.id,
          homeTeamId: g.homeTeam.id,
          awayTeamId: g.awayTeam.id,
        })),
      })
    : new Map<string, SpreadLine>();

  let graded = 0;
  for (const game of completedGames) {
    if (game.homeScore == null || game.awayScore == null) continue;
    if (isNflPickemSeasonAts(pool) && !spreadByGame.has(game.id)) continue;
    graded += await gradePickemSeasonPendingPicksForFinalGame({
      poolId,
      gameId: game.id,
      homeTeamId: game.homeTeam.id,
      awayTeamId: game.awayTeam.id,
      homeScore: game.homeScore,
      awayScore: game.awayScore,
      scoringMode,
      spreadLine: spreadByGame.get(game.id) ?? null,
      scoreFields: {
        awayScore: game.awayScore,
        homeScore: game.homeScore,
        winnerTeamId: winnerMap.get(game.id) ?? null,
      },
    });
  }

  // Week 18: fetch tiebreaker actuals for the auto-designated last game only.
  // Auto-designate: last game of Week 18 by start time (same pattern as NFL Confidence Season).
  // Only write actuals once that specific game is complete — commissioner can re-run after it finishes.
  let actualPassingYards: number | null = null;
  let actualRushingYards: number | null = null;
  if (week === NFL_TOTAL_WEEKS) {
    const sortedAllGames = [...games].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const lastGame = sortedAllGames.at(-1);
    const isLastGameComplete = lastGame ? completedGames.some(g => g.id === lastGame.id) : false;
    if (lastGame && isLastGameComplete) {
      try {
        const stats = await fetchNflWeek18TiebreakerStats([lastGame.id]);
        if (stats) {
          actualPassingYards = stats.actualPassingYards;
          actualRushingYards = stats.actualRushingYards;
          await db
            .insert(nflConfidenceResultsTable)
            .values({ poolId, week: NFL_TOTAL_WEEKS, actualPassingYards, actualRushingYards })
            .onConflictDoUpdate({
              target: [nflConfidenceResultsTable.poolId, nflConfidenceResultsTable.week],
              set: { actualPassingYards, actualRushingYards, recordedAt: new Date() },
            });
          req.log.info({ poolId, week, lastGameId: lastGame.id, actualPassingYards, actualRushingYards }, "pickem-season Week 18 tiebreaker actuals recorded for last game");
        } else {
          req.log.warn({ poolId, week, lastGameId: lastGame.id }, "pickem-season Week 18: ESPN stats unavailable, tiebreaker actuals not recorded");
        }
      } catch (err) {
        req.log.error({ err, poolId, week }, "pickem-season Week 18: failed to fetch ESPN tiebreaker stats");
      }
    } else if (lastGame) {
      req.log.info({ poolId, week, lastGameId: lastGame.id }, "pickem-season Week 18: last game not yet complete, tiebreaker actuals deferred");
    }
  }

  // Record the full game count for this week so the leaderboard can use the
  // correct denominator even when players submitted incomplete picks.
  await db
    .insert(pickemSeasonWeekGameCountsTable)
    .values({ poolId, week, gameCount: games.length })
    .onConflictDoUpdate({
      target: [pickemSeasonWeekGameCountsTable.poolId, pickemSeasonWeekGameCountsTable.week],
      set: { gameCount: games.length, recordedAt: new Date() },
    });

  // ── Season-end closure (Week 18 only) ─────────────────────────────────────
  // Fires when every Week 18 game is complete. Idempotent: skips if the pool
  // is already closed (commissioner re-runs process-results after closure).
  let closureApplied = false;
  let closureWinnerCount = 0;
  if (week === NFL_TOTAL_WEEKS && pool.isActive) {
    const allGamesComplete =
      games.length > 0 &&
      games.every((g) => completedGames.some((c) => c.id === g.id));

    if (!allGamesComplete) {
      req.log.info(
        { poolId, week, total: games.length, completed: completedGames.length },
        "pickem-season Week 18: not all games complete — season closure deferred",
      );
    } else {
      const result = await applyPickEmSeasonClosure({
        poolId, week, pool,
        actualPassingYards,
        actualRushingYards,
        log: req.log,
      });
      closureApplied = result.closureApplied;
      closureWinnerCount = result.winnerCount;
    }
  }

  res.json({
    graded,
    week,
    completedGames: completedGameIds.length,
    ...(actualPassingYards != null ? { actualPassingYards, actualRushingYards } : {}),
    ...(closureApplied ? { seasonClosed: true, winnerCount: closureWinnerCount } : {}),
  });
});

// GET /api/pools/:poolId/pickem-season/week-results?week=N
router.get("/week-results", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }

  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }

  const rawWeek = parseInt(String(req.query.week ?? pool.currentWeek));
  const week = Math.max(1, Math.min(NFL_TOTAL_WEEKS, isNaN(rawWeek) ? pool.currentWeek : rawWeek));

  const [rawGames, allPicks] = await Promise.all([
    pool.sandboxMode
      ? (async () => {
          const replayRows = await db
            .select()
            .from(sandboxGameScoresTable)
            .where(and(
              eq(sandboxGameScoresTable.poolId, poolId),
              eq(sandboxGameScoresTable.week, week),
              isNotNull(sandboxGameScoresTable.gameStatus),
            ));
          if (replayRows.length > 0) {
            const LOGO_BASE = "https://a.espncdn.com/i/teamlogos/nfl/500";
            return replayRows.map(r => ({
              id: r.gameId,
              startTime: r.replayKickoff ? r.replayKickoff.toISOString() : "",
              status: r.gameStatus === "final" ? "final"
                : r.gameStatus !== "scheduled" ? "in_progress"
                : "scheduled",
              awayTeam: {
                id: NFL_TEAM_INFO[r.awayTeam ?? ""]?.id ?? r.awayTeam ?? "",
                name: NFL_TEAM_INFO[r.awayTeam ?? ""]?.displayName ?? r.awayTeam ?? "",
                abbreviation: r.awayTeam ?? "",
                logoUrl: `${LOGO_BASE}/${(r.awayTeam ?? "").toLowerCase()}.png`,
              },
              homeTeam: {
                id: NFL_TEAM_INFO[r.homeTeam ?? ""]?.id ?? r.homeTeam ?? "",
                name: NFL_TEAM_INFO[r.homeTeam ?? ""]?.displayName ?? r.homeTeam ?? "",
                abbreviation: r.homeTeam ?? "",
                logoUrl: `${LOGO_BASE}/${(r.homeTeam ?? "").toLowerCase()}.png`,
              },
              awayScore: r.awayScore ?? null,
              homeScore: r.homeScore ?? null,
            }));
          }
          return getSandboxGamesForWeek(pool.sandboxWeek ?? week).map(sandboxGameToPickEmShape);
        })()
      : fetchNflGamesForPoolWeek(pool, week).then(({ games: gs }) =>
          gs.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
        ),
    db
      .select({
        userId: pickemPicksTable.userId,
        username: usersTable.username,
        displayName: usersTable.displayName,
        gameId: pickemPicksTable.gameId,
        pickedTeamId: pickemPicksTable.pickedTeamId,
        pickedTeamName: pickemPicksTable.pickedTeamName,
        result: pickemPicksTable.result,
      })
      .from(pickemPicksTable)
      .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
      .where(and(eq(pickemPicksTable.poolId, poolId), eq(pickemPicksTable.week, week))),
  ]);

  // normalise to a common shape: { id, date, status, awayTeam, homeTeam, awayScore, homeScore }
  type GameRow = { id: string; date: string; status: string; awayTeam: { id: string; displayName: string; abbreviation: string; logo?: string | null }; homeTeam: { id: string; displayName: string; abbreviation: string; logo?: string | null }; awayScore?: number | null; homeScore?: number | null; homeRecord?: string | null; awayRecord?: string | null; liveState?: { shortDetail: string | null } | null };
  const games: GameRow[] = pool.sandboxMode
    ? (rawGames as ReturnType<typeof sandboxGameToPickEmShape>[]).map(g => ({
        id: g.id,
        date: g.startTime,
        status: g.status,
        awayTeam: { id: g.awayTeam.id, displayName: g.awayTeam.name, abbreviation: g.awayTeam.abbreviation, logo: g.awayTeam.logoUrl },
        homeTeam: { id: g.homeTeam.id, displayName: g.homeTeam.name, abbreviation: g.homeTeam.abbreviation, logo: g.homeTeam.logoUrl },
        awayScore: null,
        homeScore: null,
        homeRecord: null,
        awayRecord: null,
      }))
    : (rawGames as Awaited<ReturnType<typeof fetchNflGamesByWeek>>);

  const picksByUser = new Map<number, { username: string; displayName: string | null; picks: typeof allPicks }>();
  for (const pick of allPicks) {
    if (!picksByUser.has(pick.userId)) {
      picksByUser.set(pick.userId, { username: pick.username, displayName: pick.displayName ?? null, picks: [] });
    }
    picksByUser.get(pick.userId)!.picks.push(pick);
  }

  const hasResults = allPicks.some(p => p.result === "correct" || p.result === "incorrect");

  // total is always the full game count for the week, regardless of how many
  // picks the player submitted — unpicked games count as incorrect (0 correct).
  const distinctPickGameCount = new Set(allPicks.map((p) => p.gameId)).size;
  const totalGamesInSlate = Math.max(games.length, distinctPickGameCount);

  // Build start-time map for pick redaction: game.date holds the kickoff ISO string
  const gameStartMap = new Map<string, string>(
    games.map(g => [g.id, g.date]),
  );
  const slateGameStartIsos = games.map((g) => g.date);

  const players = Array.from(picksByUser.entries()).map(([uid, data]) => {
    const correct = data.picks.filter(p => p.result === "correct").length;
    const total = totalGamesInSlate;
    return {
      userId: uid,
      username: data.username,
      displayName: data.displayName,
      correct,
      total,
      picks: data.picks.map(p => {
        const startTime = gameStartMap.get(p.gameId);
        const reveal = nflOfficePoolOpponentPickRevealed({
          pool,
          isOwnPick: uid === userId,
          result: p.result,
          gameStartIso: startTime,
          slateGameStartIsos,
        });
        if (!reveal) {
          return {
            gameId: p.gameId,
            pickedTeamId: null as string | null,
            pickedTeamName: null as string | null,
            result: p.result ?? null,
          };
        }
        return {
          gameId: p.gameId,
          pickedTeamId: p.pickedTeamId,
          pickedTeamName: p.pickedTeamName,
          result: p.result ?? null,
        };
      }),
    };
  });

  players.sort((a, b) => b.correct - a.correct || b.total - a.total);

  let rank = 1;
  const rankedPlayers = players.map((p, i) => {
    if (i > 0 && p.correct < players[i - 1].correct) rank = i + 1;
    return { ...p, rank };
  });

  const maxCorrect = rankedPlayers[0]?.correct ?? 0;
  const scoreWinners =
    hasResults && maxCorrect > 0
      ? rankedPlayers
          .filter(p => p.correct === maxCorrect)
          .map(p => ({
            userId: p.userId,
            username: p.username,
            displayName: p.displayName,
            correct: p.correct,
            total: p.total,
          }))
      : [];
  const weeklyTiebreakerRows =
    pool.weeklyBonusEnabled && scoreWinners.length > 1
      ? await db
          .select({
            userId: nflWeeklyTiebreakersTable.userId,
            guess: nflWeeklyTiebreakersTable.guess,
            actual: nflWeeklyTiebreakersTable.actual,
          })
          .from(nflWeeklyTiebreakersTable)
          .where(and(
            eq(nflWeeklyTiebreakersTable.poolId, poolId),
            eq(nflWeeklyTiebreakersTable.week, week),
            inArray(
              nflWeeklyTiebreakersTable.userId,
              scoreWinners.map((winner) => winner.userId),
            ),
          ))
      : [];
  const weeklyTiebreakerResolution = pool.weeklyBonusEnabled
    ? resolveWeeklyTiebreaker(scoreWinners, weeklyTiebreakerRows)
    : { status: "not_needed" as const, actual: null, winners: scoreWinners };
  const winners = weeklyTiebreakerResolution.winners;

  const spreadByGame = isNflPickemSeasonAts(pool)
    ? await loadNflPickemAtsSpreads({
        poolId,
        week,
        games: games.map((g) => ({
          id: g.id,
          homeTeamId: g.homeTeam.id,
          awayTeamId: g.awayTeam.id,
        })),
      })
    : new Map<string, SpreadLine>();

  const formattedGames = games.map(g => {
    const line = spreadByGame.get(g.id);
    return {
      id: g.id,
      startTime: g.date,
      status: g.status,
      deadlinePassed: isGameLocked(g.date, pool, slateGameStartIsos),
      awayTeam: {
        id: g.awayTeam.id,
        name: g.awayTeam.displayName,
        abbreviation: g.awayTeam.abbreviation,
        logoUrl: g.awayTeam.logo ?? null,
      },
      homeTeam: {
        id: g.homeTeam.id,
        name: g.homeTeam.displayName,
        abbreviation: g.homeTeam.abbreviation,
        logoUrl: g.homeTeam.logo ?? null,
      },
      awayScore: g.awayScore ?? null,
      homeScore: g.homeScore ?? null,
      userPickTeamId: null,
      userPickResult: null,
      liveDetail: g.liveState?.shortDetail ?? null,
      homeRecord: g.homeRecord ?? null,
      awayRecord: g.awayRecord ?? null,
      spread: line?.spread ?? null,
      favoriteTeamId: line?.favoriteTeamId ?? null,
    };
  });

  const weeklyBonusAmount =
    pool.weeklyBonusEnabled && pool.weeklyBonusAmount != null
      ? Number(pool.weeklyBonusAmount)
      : null;
  const weeklyBonusMinPlayers =
    pool.weeklyBonusEnabled && pool.weeklyBonusMinPlayers != null
      ? pool.weeklyBonusMinPlayers
      : null;
  const weekIsResolved =
    !pool.isActive ||
    week < pool.currentWeek ||
    (games.length > 0 && games.every((game) => game.status === "final"));
  const shouldCountWeeklyBonusEnrollment =
    pool.weeklyBonusEnabled && pool.weeklyBonusMinPlayers != null;
  const [{ playerCount: enrolledPlayerCount }] = shouldCountWeeklyBonusEnrollment
    ? await db
        .select({ playerCount: count() })
        .from(entriesTable)
        .where(eq(entriesTable.poolId, poolId))
    : [{ playerCount: 0 }];
  const weeklyBonusThresholdMet = resolveWeeklyBonusThreshold({
    poolType: pool.poolType,
    weeklyBonusEnabled: pool.weeklyBonusEnabled,
    weeklyBonusMinPlayers: pool.weeklyBonusMinPlayers,
    playerCount: Number(enrolledPlayerCount),
    isResolved: weekIsResolved,
    persistedThreshold: pool.weeklyBonusLockedActive,
  });
  const weeklyBonusPerWinner =
    weeklyBonusThresholdMet &&
    weeklyBonusAmount != null &&
    weeklyTiebreakerResolution.status !== "pending" &&
    winners.length > 0
      ? Math.round((weeklyBonusAmount / winners.length) * 100) / 100
      : null;

  // Slate-level visibility gate: if no game in the week has kicked off yet,
  // hide picks for players who haven't locked a full slate (same rule as nfl-confidence).
  const slateIsLive = isNflOfficeSlateLive({
    pool,
    games: games.map((g) => ({ startTime: g.date, status: g.status })),
  });
  if (!slateIsLive) {
    for (const player of rankedPlayers) {
      if (player.userId === userId) continue;
      if (player.picks.length >= games.length) continue;
      player.picks = [];
    }
  }

  const weeklyTbTargetGame = pool.weeklyBonusEnabled
    ? await resolveWeeklyTiebreakerGame(pool, week)
    : null;
  const weeklyTbRows = pool.weeklyBonusEnabled
    ? await db
        .select({
          userId: nflWeeklyTiebreakersTable.userId,
          guess: nflWeeklyTiebreakersTable.guess,
          actual: nflWeeklyTiebreakersTable.actual,
        })
        .from(nflWeeklyTiebreakersTable)
        .where(and(
          eq(nflWeeklyTiebreakersTable.poolId, poolId),
          eq(nflWeeklyTiebreakersTable.week, week),
        ))
    : [];
  const weeklyTbByUser = new Map(weeklyTbRows.map((row) => [row.userId, row]));

  const tiebreakerGameForMatchup =
    weeklyTbTargetGame?.id != null
      ? games.find((g) => g.id === weeklyTbTargetGame.id) ?? games.at(-1)
      : games.at(-1);
  const weeklyTiebreakerActual = weeklyTiebreakerResolution.actual;
  const weeklyTiebreakerMatchup = tiebreakerGameForMatchup
    ? toTiebreakerMatchupPayload(tiebreakerGameForMatchup)
    : undefined;
  const weeklyTiebreakerColumnHeader = tiebreakerGameForMatchup
    ? formatNflWeeklyPassingTiebreakerColumnHeader(
        tiebreakerGameForMatchup.awayTeam.abbreviation,
        tiebreakerGameForMatchup.homeTeam.abbreviation,
        weeklyTiebreakerActual,
      )
    : undefined;

  const playersWithWeeklyTb = rankedPlayers.map((player) => {
    if (!pool.weeklyBonusEnabled) return player;
    return {
      ...player,
      // Office-pool standings column: show submitted guesses like NHL weekly SOG.
      weeklyTiebreakerGuess: weeklyTbByUser.get(player.userId)?.guess ?? null,
    };
  });

  res.json({
    week,
    games: formattedGames,
    players: playersWithWeeklyTb,
    winners,
    hasResults,
    tiebreakerStatus: weeklyTiebreakerResolution.status,
    tiebreakerActual: weeklyTiebreakerResolution.actual,
    weeklyBonus: {
      enabled: pool.weeklyBonusEnabled,
      thresholdMet: weeklyBonusThresholdMet,
      amount: weeklyBonusAmount,
      perWinnerAmount: weeklyBonusPerWinner,
      minPlayers: weeklyBonusMinPlayers,
      confirmedPlayerCount: shouldCountWeeklyBonusEnrollment
        ? Number(enrolledPlayerCount)
        : null,
    },
    ...(pool.weeklyBonusEnabled && {
      weeklyTiebreaker: {
        columnHeader: weeklyTiebreakerColumnHeader ?? null,
        targetGameId: weeklyTbTargetGame?.id ?? null,
        actual: weeklyTiebreakerActual,
        tiebreakerMatchup: weeklyTiebreakerMatchup,
      },
    }),
  });
});

// PATCH /api/pools/:poolId/pickem-season/sandbox-week
router.patch("/sandbox-week", requireAuth, requireAdmin, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if (!pool.sandboxMode) {
    res.status(400).json({ error: "Sandbox mode is not enabled for this pool" }); return;
  }

  const week = Math.max(1, Math.min(NFL_TOTAL_WEEKS, parseInt(String(req.body.week)) || 1));
  await db.update(poolsTable).set({ sandboxWeek: week }).where(eq(poolsTable.id, poolId));
  res.json({ week });
});

// POST /api/pools/:poolId/pickem-season/simulate-grading
router.post("/simulate-grading", requireAuth, requireAdmin, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }

  if (!pool.sandboxMode) {
    res.status(400).json({ error: "Sandbox mode is not enabled for this pool" }); return;
  }

  const week = pool.sandboxWeek ?? pool.currentWeek;
  const games = getSandboxGamesForWeek(week);

  // Random NFL-realistic scores (10–45, no ties), stored per game for display
  const gameScores = new Map<string, { awayScore: number; homeScore: number; winnerTeamId: string }>();
  for (const game of games) {
    let homeScore = 10 + Math.floor(Math.random() * 36);
    let awayScore = 10 + Math.floor(Math.random() * 36);
    if (homeScore === awayScore) homeScore += 3;
    const winner = homeScore > awayScore ? game.homeTeamId : game.awayTeamId;
    gameScores.set(game.id, { awayScore, homeScore, winnerTeamId: winner });
  }

  const scoringMode = pickemScoringModeForPool(pool);
  const spreadByGame = isNflPickemSeasonAts(pool)
    ? await db
        .select()
        .from(pickemGameSpreadsTable)
        .where(and(eq(pickemGameSpreadsTable.poolId, poolId), eq(pickemGameSpreadsTable.week, week)))
        .then((rows) => {
          const map = new Map<string, SpreadLine>();
          for (const row of rows) {
            map.set(row.gameId, { spread: row.spread, favoriteTeamId: row.favoriteTeamId });
          }
          return map;
        })
    : new Map<string, SpreadLine>();

  let graded = 0;
  for (const game of games) {
    const scores = gameScores.get(game.id);
    if (!scores) continue;
    if (isNflPickemSeasonAts(pool) && !spreadByGame.has(game.id)) continue;
    graded += await gradePickemSeasonPendingPicksForFinalGame({
      poolId,
      gameId: game.id,
      homeTeamId: game.homeTeamId,
      awayTeamId: game.awayTeamId,
      homeScore: scores.homeScore,
      awayScore: scores.awayScore,
      scoringMode,
      spreadLine: spreadByGame.get(game.id) ?? null,
      scoreFields: scores,
    });
  }

  // Record the full game count for this week (same as process-results does for real games)
  await db
    .insert(pickemSeasonWeekGameCountsTable)
    .values({ poolId, week, gameCount: games.length })
    .onConflictDoUpdate({
      target: [pickemSeasonWeekGameCountsTable.poolId, pickemSeasonWeekGameCountsTable.week],
      set: { gameCount: games.length, recordedAt: new Date() },
    });

  // Bug 2 fix: advance currentWeek so the WeekStrip unlocks the next week
  const nextWeek = Math.min(week + 1, NFL_TOTAL_WEEKS);
  if (nextWeek > pool.currentWeek) {
    await db.update(poolsTable).set({ currentWeek: nextWeek }).where(eq(poolsTable.id, poolId));
  }

  // Week 18 sandbox: generate random tiebreaker actuals, then run season-end closure
  // so simulate-grading is a complete end-to-end test (no separate process-results call needed).
  let tiebreakerActuals: { actualPassingYards: number; actualRushingYards: number } | null = null;
  let sandboxClosure: { closureApplied: boolean; winnerCount: number } | null = null;
  if (week === NFL_TOTAL_WEEKS) {
    const actualPassingYards = 200 + Math.floor(Math.random() * 201); // 200–400
    const actualRushingYards = 50 + Math.floor(Math.random() * 151);  // 50–200
    await db
      .insert(nflConfidenceResultsTable)
      .values({ poolId, week: NFL_TOTAL_WEEKS, actualPassingYards, actualRushingYards })
      .onConflictDoUpdate({
        target: [nflConfidenceResultsTable.poolId, nflConfidenceResultsTable.week],
        set: { actualPassingYards, actualRushingYards, recordedAt: new Date() },
      });
    tiebreakerActuals = { actualPassingYards, actualRushingYards };

    // Re-read pool so isActive reflects current DB state (handles re-runs on already-closed pools)
    const [freshPool] = await db.select({ isActive: poolsTable.isActive }).from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
    if (freshPool) {
      sandboxClosure = await applyPickEmSeasonClosure({
        poolId, week, pool: freshPool,
        actualPassingYards,
        actualRushingYards,
        log: req.log,
      });
    }
  }

  res.json({
    graded,
    week,
    ...(tiebreakerActuals ? { tiebreakerActuals } : {}),
    ...(sandboxClosure?.closureApplied ? { seasonClosed: true, winnerCount: sandboxClosure.winnerCount } : {}),
  });
});

// GET /api/pools/:poolId/pickem-season/grid?week=W
router.get("/grid", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  const [entry] = await db
    .select()
    .from(entriesTable)
    .where(and(eq(entriesTable.poolId, poolId), eq(entriesTable.userId, userId)))
    .limit(1);
  if (!entry) { res.status(403).json({ error: "Not a member of this pool" }); return; }
  const weekParam = req.query.week ? parseInt(String(req.query.week)) : pool.currentWeek;
  const week = isNaN(weekParam) ? pool.currentWeek : weekParam;
  const allPicks = await db
    .select({
      userId: pickemPicksTable.userId,
      username: usersTable.username,
      displayName: usersTable.displayName,
      gameId: pickemPicksTable.gameId,
      pickedTeamId: pickemPicksTable.pickedTeamId,
      pickedTeamName: pickemPicksTable.pickedTeamName,
      result: pickemPicksTable.result,
    })
    .from(pickemPicksTable)
    .innerJoin(usersTable, eq(pickemPicksTable.userId, usersTable.id))
    .where(and(eq(pickemPicksTable.poolId, poolId), eq(pickemPicksTable.week, week)));
  const isSandbox = pool.sandboxMode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gameMap = new Map<string, any>();
  if (isSandbox) {
    const replayRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(
        eq(sandboxGameScoresTable.poolId, poolId),
        eq(sandboxGameScoresTable.week, week),
        isNotNull(sandboxGameScoresTable.gameStatus),
      ));
    const sandboxGames = getSandboxGamesForWeek(week);
    if (replayRows.length > 0) {
      // Replay mode — key by ESPN game ID directly (matches how picks are stored)
      const LOGO_BASE = "https://a.espncdn.com/i/teamlogos/nfl/500";
      for (const r of replayRows) {
        const awayAbbr = r.awayTeam ?? "";
        const homeAbbr = r.homeTeam ?? "";
        const awayInfo = NFL_TEAM_INFO[awayAbbr];
        const homeInfo = NFL_TEAM_INFO[homeAbbr];
        const gameStatus = r.gameStatus ?? "scheduled";
        const status = gameStatus === "final" ? "final"
          : gameStatus !== "scheduled" ? "in_progress"
          : r.replayKickoff && new Date(r.replayKickoff) <= new Date() ? "in_progress"
          : "scheduled";
        gameMap.set(r.gameId, {
          id: r.gameId,
          awayTeam: {
            id: awayInfo?.id ?? awayAbbr,
            name: awayInfo?.displayName ?? awayAbbr,
            abbreviation: awayAbbr,
            logoUrl: `${LOGO_BASE}/${awayAbbr.toLowerCase()}.png`,
          },
          homeTeam: {
            id: homeInfo?.id ?? homeAbbr,
            name: homeInfo?.displayName ?? homeAbbr,
            abbreviation: homeAbbr,
            logoUrl: `${LOGO_BASE}/${homeAbbr.toLowerCase()}.png`,
          },
          startTime: r.replayKickoff ? r.replayKickoff.toISOString() : "",
          status,
          awayScore: r.awayScore ?? null,
          homeScore: r.homeScore ?? null,
        });
      }
    } else {
      for (const g of sandboxGames) {
        gameMap.set(g.id, sandboxGameToPickEmShape(g));
      }
    }
  } else {
    // Live ESPN path — use fetchNflGamesByWeek so pool.isPreseason is respected
    // (previously hardcoded seasontype=2, which returned no games in August)
    try {
      const espnGames = await fetchNflGamesByWeek(week, pool.season, pool.isPreseason ? 1 : 2);
      for (const g of espnGames) {
        gameMap.set(g.id, {
          id: g.id,
          homeTeam: { id: g.homeTeam.id, abbreviation: g.homeTeam.abbreviation, name: g.homeTeam.displayName, logoUrl: g.homeTeam.logo ?? null },
          awayTeam: { id: g.awayTeam.id, abbreviation: g.awayTeam.abbreviation, name: g.awayTeam.displayName, logoUrl: g.awayTeam.logo ?? null },
          homeScore: g.homeScore,
          awayScore: g.awayScore,
          startTime: g.date,
          status: g.status,
        });
      }
    } catch { /* ESPN unavailable */ }
  }

  const spreadByGame = isNflPickemSeasonAts(pool)
    ? await loadNflPickemAtsSpreads({
        poolId,
        week,
        games: [...gameMap.values()].map((g: { id: string; homeTeam: { id: string }; awayTeam: { id: string } }) => ({
          id: g.id,
          homeTeamId: g.homeTeam.id,
          awayTeamId: g.awayTeam.id,
        })),
      })
    : new Map<string, SpreadLine>();

  const gridSlateStartIsos = [...gameMap.values()].map((g: { startTime: string }) => g.startTime);

  const userMap = new Map<number, {
    userId: number;
    username: string;
    displayName: string | null;
    picks: Map<string, {
      pickedTeamId: string | null;
      pickedTeamName: string | null;
      pickedTeamLogoUrl: string | null;
      result: string | null;
    }>;
  }>();
  for (const pick of allPicks) {
    if (!userMap.has(pick.userId)) {
      userMap.set(pick.userId, {
        userId: pick.userId,
        username: pick.username,
        displayName: pick.displayName ?? null,
        picks: new Map(),
      });
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const game = gameMap.get(pick.gameId) as any;
    const pickedIsHome = game ? pick.pickedTeamId === game.homeTeam.id : false;
    const revealed = nflOfficePoolOpponentPickRevealed({
      pool,
      isOwnPick: pick.userId === userId,
      result: pick.result,
      gameStartIso: game?.startTime,
      slateGameStartIsos: gridSlateStartIsos,
    });
    userMap.get(pick.userId)!.picks.set(pick.gameId, revealed ? {
      pickedTeamId: pick.pickedTeamId,
      pickedTeamName: pick.pickedTeamName,
      pickedTeamLogoUrl: game ? (pickedIsHome ? game.homeTeam.logoUrl : game.awayTeam.logoUrl) ?? null : null,
      result: pick.result ?? null,
    } : {
      pickedTeamId: null,
      pickedTeamName: null,
      pickedTeamLogoUrl: null,
      result: pick.result ?? null,
    });
  }
  // Visibility rule
  {
    const totalGamesInWeek = gameMap.size;
    const slateIsLive = isNflOfficeSlateLive({
      pool,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      games: [...gameMap.values()].map((g: any) => ({
        startTime: g.startTime,
        status: g.status,
      })),
    });
    if (!slateIsLive) {
      for (const [uid, player] of userMap) {
        if (uid === userId) continue;
        if (player.picks.size >= totalGamesInWeek) continue;
        player.picks.clear();
      }
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const games = [...gameMap.values()].map((g: any) => {
    const line = spreadByGame.get(g.id);
    return {
      id: g.id,
      awayTeam: g.awayTeam,
      homeTeam: g.homeTeam,
      startTime: g.startTime,
      status: g.status,
      awayScore: g.awayScore ?? null,
      homeScore: g.homeScore ?? null,
      spread: line?.spread ?? null,
      favoriteTeamId: line?.favoriteTeamId ?? null,
    };
  });
  const players = Array.from(userMap.values()).map(u => ({
    userId: u.userId,
    username: u.username,
    displayName: u.displayName,
    picks: Object.fromEntries(u.picks.entries()),
  }));
  res.json({ week, games, players });
});

// GET /api/pools/:poolId/pickem-season/ats-spreads?week=N
router.get("/ats-spreads", requireAuth, requireAdmin, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }
  if (!isNflPickemSeasonAts(pool)) {
    res.status(400).json({ error: "Pool is not in against-the-spread mode" }); return;
  }

  const rawWeek = parseInt(String(req.query.week ?? pool.currentWeek));
  const week = Math.max(1, Math.min(NFL_TOTAL_WEEKS, isNaN(rawWeek) ? pool.currentWeek : rawWeek));

  let games: Array<{ id: string; homeTeamId: string; awayTeamId: string }> = [];
  if (pool.sandboxMode) {
    const replayRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(
        eq(sandboxGameScoresTable.poolId, poolId),
        eq(sandboxGameScoresTable.week, week),
        isNotNull(sandboxGameScoresTable.gameStatus),
      ));
    if (replayRows.length > 0) {
      games = replayRows.map((r) => {
        const awayInfo = NFL_TEAM_INFO[r.awayTeam ?? ""];
        const homeInfo = NFL_TEAM_INFO[r.homeTeam ?? ""];
        return {
          id: r.gameId,
          homeTeamId: homeInfo?.id ?? r.homeTeam ?? "",
          awayTeamId: awayInfo?.id ?? r.awayTeam ?? "",
        };
      });
    } else {
      games = getSandboxGamesForWeek(week).map((g) => ({
        id: g.id,
        homeTeamId: g.homeTeamId,
        awayTeamId: g.awayTeamId,
      }));
    }
  } else {
    const espnGames = await fetchNflGamesByWeek(week, pool.season, pool.isPreseason ? 1 : 2);
    games = espnGames.map((g) => ({
      id: g.id,
      homeTeamId: g.homeTeam.id,
      awayTeamId: g.awayTeam.id,
    }));
  }

  const byGame = await loadNflPickemAtsSpreads({ poolId, week, games });
  const spreads = games.map((g) => ({
    gameId: g.id,
    spread: byGame.get(g.id)?.spread ?? null,
    favoriteTeamId: byGame.get(g.id)?.favoriteTeamId ?? null,
  }));

  res.json({ week, pickemScoringMode: pickemScoringModeForPool(pool), spreads });
});

// POST /api/pools/:poolId/pickem-season/ats-spreads — admin fills missing lines only
router.post("/ats-spreads", requireAuth, requireAdmin, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }
  if (!isNflPickemSeasonAts(pool)) {
    res.status(400).json({ error: "Pool is not in against-the-spread mode" }); return;
  }

  const { week: bodyWeek, spreads } = req.body as {
    week?: number;
    spreads: Array<{ gameId: string; spread: number; favoriteTeamId: string }>;
  };
  const week = Math.max(
    1,
    Math.min(NFL_TOTAL_WEEKS, Number(bodyWeek ?? pool.currentWeek) || pool.currentWeek),
  );

  if (!Array.isArray(spreads) || spreads.length === 0) {
    res.status(400).json({ error: "spreads must be a non-empty array" }); return;
  }

  let saved = 0;
  let skipped = 0;
  for (const s of spreads) {
    if (!s.gameId || typeof s.spread !== "number" || s.spread <= 0 || !s.favoriteTeamId) continue;
    const inserted = await db
      .insert(pickemGameSpreadsTable)
      .values({
        poolId,
        gameId: s.gameId,
        week,
        spread: s.spread,
        favoriteTeamId: s.favoriteTeamId,
      })
      .onConflictDoNothing()
      .returning({ id: pickemGameSpreadsTable.id });
    if (inserted.length > 0) saved++;
    else skipped++;
  }

  res.json({ saved, skipped });
});

// GET /api/pools/:poolId/pickem-season/commissioner-balances
router.get("/commissioner-balances", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" }); return;
  }

  const isCommissioner = pool.commissionerId === userId;
  const [userRow] = await db
    .select({ role: usersTable.role })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!isCommissioner && userRow?.role !== "admin") {
    res.status(403).json({ error: "Commissioner or admin only" }); return;
  }

  const sheet = await buildPickemSeasonCommissionerBalanceSheet(pool, poolId);
  res.json(sheet);
});

// PATCH /api/pools/:poolId/pickem-season/commissioner-balances
router.patch("/commissioner-balances", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));
  const userId = req.user!.id;

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }
  if ((pool.poolType as string) !== "pickem_season") {
    res.status(400).json({ error: "Not an NFL Pick-Ems Season pool" });
    return;
  }

  const isCommissioner = pool.commissionerId === userId;
  const [userRow] = await db
    .select({ role: usersTable.role })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!isCommissioner && userRow?.role !== "admin") {
    res.status(403).json({ error: "Commissioner or admin only" });
    return;
  }

  const body = req.body as {
    entryPaid?: { userId: number; paid: boolean };
    entryWeeksCollected?: { userId: number; weeksCollected: number };
    periodPaid?: { periodKey: string; paid: boolean };
    mergeDeviceState?: { entryUserIds?: number[]; periodKeys?: string[] };
  };

  const hasPatch =
    body?.entryPaid != null ||
    body?.entryWeeksCollected != null ||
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

  const sheet = await buildPickemSeasonCommissionerBalanceSheet(pool, poolId);
  res.json(sheet);
});

export default router;
