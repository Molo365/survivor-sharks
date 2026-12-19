import { db } from "@workspace/db";
import {
  nhlPickemWeekTiebreakerActualsTable,
  type NhlPickemWeekTiebreakerActual,
} from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { fetchGamesForDate, getTodayEtDate, type EspnGame } from "./espn";
import { fetchNhlTiebreakerStats } from "./nhl-stats";
import {
  deriveNhlPickemWeekendDaysFromPicks,
  expandNhlSatSunWeekendFromPickDates,
  lastSundayEtFromWeekendDays,
  pickNhlWeeklyTiebreakerGame,
  resolveNhlPickemTiebreakerSlate,
} from "./nhl-tiebreaker-standings";

export {
  deriveNhlPickemWeekendDaysFromPicks,
  lastSundayEtFromWeekendDays,
} from "./nhl-tiebreaker-standings";

export type NhlWeeklyTiebreakerActualsResolved = {
  tiebreakerGame: EspnGame | null;
  tiebreakerActualShotsOnGoal: number | null;
  tiebreakerActualPenaltyMinutes: number | null;
};

/** Resolve NHL weekend tiebreaker game + combined SOG/PIM (pick'em + Hit the Ice). */
export async function resolveNhlWeeklyTiebreakerActuals(opts: {
  poolId: number;
  weekNumber: number;
  sandboxMode: boolean;
  isPreseason: boolean;
  currentWeek: number;
  viewingPastWeek: boolean;
  anchorDays: string[];
  pickRows: { gameId: string; gameDate: string }[];
  slateGames: EspnGame[];
  sundayEtFallback?: string | null;
  sandboxTiebreakerGameComplete?: boolean;
}): Promise<NhlWeeklyTiebreakerActualsResolved> {
  const {
    poolId,
    weekNumber,
    sandboxMode,
    isPreseason,
    currentWeek,
    viewingPastWeek,
    anchorDays,
    pickRows,
    slateGames,
    sundayEtFallback,
    sandboxTiebreakerGameComplete,
  } = opts;

  const seasonType = isPreseason ? 1 : 2;
  const pickDrivenWeekendDays = deriveNhlPickemWeekendDaysFromPicks(pickRows, anchorDays);
  const pickOnlyDays = [...new Set(pickRows.map((p) => p.gameDate))].sort();
  const tiebreakerWeekendDays =
    pickOnlyDays.length > 0
      ? expandNhlSatSunWeekendFromPickDates(pickOnlyDays)
      : pickDrivenWeekendDays;
  const sundayEt = (() => {
    const fromWeekend = lastSundayEtFromWeekendDays(tiebreakerWeekendDays);
    const candidates = [fromWeekend, sundayEtFallback].filter(Boolean).sort();
    if (candidates.length > 0) return candidates.at(-1);
    return pickOnlyDays.length === 0 ? sundayEtFallback ?? undefined : undefined;
  })();

  const storedTiebreaker = !sandboxMode
    ? await loadNhlPickemWeekTiebreakerActual(poolId, weekNumber)
    : null;

  // Match pick'em leaderboard: when picks exist, do not seed from a partial Sat/Sun
  // fetch — late Sunday ET games often sit on the next ESPN scoreboard day.
  const nhlTbSlate = await resolveNhlPickemTiebreakerSlate(
    pickRows.length > 0 ? [] : slateGames,
    pickRows,
    seasonType,
    tiebreakerWeekendDays,
    (d) => fetchGamesForDate("nhl", d, seasonType),
  );

  const sundayEtArg = sundayEt ?? undefined;
  let tiebreakerGame = pickNhlWeeklyTiebreakerGame(nhlTbSlate, sundayEtArg);
  if (!tiebreakerGame && pickRows.length > 0 && nhlTbSlate.length > 0) {
    const pickGameIds = new Set(pickRows.map((p) => p.gameId));
    const pickGamesOnSlate = nhlTbSlate.filter((g) => pickGameIds.has(g.id));
    tiebreakerGame = pickNhlWeeklyTiebreakerGame(pickGamesOnSlate, sundayEtArg)
      ?? pickNhlWeeklyTiebreakerGame(nhlTbSlate);
  }

  if (!tiebreakerGame) {
    return {
      tiebreakerGame: null,
      tiebreakerActualShotsOnGoal: null,
      tiebreakerActualPenaltyMinutes: null,
    };
  }

  const todayEt = getTodayEtDate();
  const weekendEnded = sundayEt != null && sundayEt < todayEt;
  const historicalWeek = weekNumber < currentWeek;
  const shouldLoadTiebreakerActuals = sandboxMode
    ? sandboxTiebreakerGameComplete === true
      || tiebreakerGame.isCompleted
      || tiebreakerGame.status === "final"
      || (tiebreakerGame.homeScore != null && tiebreakerGame.awayScore != null)
    : historicalWeek
      || viewingPastWeek
      || weekendEnded
      || tiebreakerGame.isCompleted
      || tiebreakerGame.status === "final"
      || (tiebreakerGame.homeScore != null && tiebreakerGame.awayScore != null);

  let tiebreakerActualShotsOnGoal: number | null = null;
  let tiebreakerActualPenaltyMinutes: number | null = null;

  if (
    storedTiebreaker?.actualShotsOnGoal != null
    && storedTiebreaker.gameId === tiebreakerGame.id
  ) {
    tiebreakerActualShotsOnGoal = storedTiebreaker.actualShotsOnGoal;
  } else if (shouldLoadTiebreakerActuals) {
    const stats = await fetchNhlTiebreakerStats(tiebreakerGame.id);
    tiebreakerActualShotsOnGoal = stats.shotsOnGoal;
    tiebreakerActualPenaltyMinutes = stats.penaltyMinutes;
    if (
      tiebreakerActualShotsOnGoal == null
      && storedTiebreaker?.actualShotsOnGoal != null
    ) {
      tiebreakerActualShotsOnGoal = storedTiebreaker.actualShotsOnGoal;
    } else if (
      tiebreakerActualShotsOnGoal == null
      && storedTiebreaker?.gameId
      && storedTiebreaker.gameId !== tiebreakerGame.id
    ) {
      const storedStats = await fetchNhlTiebreakerStats(storedTiebreaker.gameId);
      tiebreakerActualShotsOnGoal = storedStats.shotsOnGoal;
      tiebreakerActualPenaltyMinutes = storedStats.penaltyMinutes;
    }
    if (!sandboxMode && stats.shotsOnGoal != null) {
      await upsertNhlPickemWeekTiebreakerActual(
        poolId,
        weekNumber,
        tiebreakerGame,
        stats.shotsOnGoal,
      );
    }
  } else if (storedTiebreaker?.actualShotsOnGoal != null) {
    tiebreakerActualShotsOnGoal = storedTiebreaker.actualShotsOnGoal;
  }

  if (
    tiebreakerActualShotsOnGoal != null
    && storedTiebreaker?.gameId
    && storedTiebreaker.gameId !== tiebreakerGame.id
    && tiebreakerActualPenaltyMinutes == null
  ) {
    const storedStats = await fetchNhlTiebreakerStats(storedTiebreaker.gameId);
    tiebreakerActualPenaltyMinutes = storedStats.penaltyMinutes;
  }

  return {
    tiebreakerGame,
    tiebreakerActualShotsOnGoal,
    tiebreakerActualPenaltyMinutes,
  };
}

export async function loadNhlPickemWeekTiebreakerActual(
  poolId: number,
  week: number,
): Promise<NhlPickemWeekTiebreakerActual | null> {
  try {
    const [row] = await db
      .select()
      .from(nhlPickemWeekTiebreakerActualsTable)
      .where(
        and(
          eq(nhlPickemWeekTiebreakerActualsTable.poolId, poolId),
          eq(nhlPickemWeekTiebreakerActualsTable.week, week),
        ),
      )
      .limit(1);
    return row ?? null;
  } catch {
    // Table may be missing until startup patch / manual migration runs.
    return null;
  }
}

export async function upsertNhlPickemWeekTiebreakerActual(
  poolId: number,
  week: number,
  game: Pick<EspnGame, "id" | "awayTeam" | "homeTeam">,
  actualShotsOnGoal: number | null,
): Promise<void> {
  try {
    await db
      .insert(nhlPickemWeekTiebreakerActualsTable)
      .values({
        poolId,
        week,
        gameId: game.id,
        awayAbbreviation: game.awayTeam.abbreviation,
        homeAbbreviation: game.homeTeam.abbreviation,
        actualShotsOnGoal,
      })
      .onConflictDoUpdate({
        target: [nhlPickemWeekTiebreakerActualsTable.poolId, nhlPickemWeekTiebreakerActualsTable.week],
        set: {
          gameId: game.id,
          awayAbbreviation: game.awayTeam.abbreviation,
          homeAbbreviation: game.homeTeam.abbreviation,
          actualShotsOnGoal,
          recordedAt: new Date(),
        },
      });
  } catch {
    // Table may be missing until startup patch / manual migration runs.
  }
}