import { db, nflBracketPicksTable, nflBracketResultsTable } from "@workspace/db";
import { and, count, eq } from "drizzle-orm";
import { fetchNflPostseasonGames } from "./nfl-bracket";
import { logger } from "./logger";

export function firstNflWildCardKickoffMs(games: Awaited<ReturnType<typeof fetchNflPostseasonGames>>): number | undefined {
  return games
    .filter((game) => game.round === "wild_card")
    .map((game) => game.startsAt.getTime())
    .sort((a, b) => a - b)[0];
}

export type NflBracketPlayoffStartState = "not_started" | "started" | "unavailable";

export async function getNflBracketPlayoffStartState(
  season: number,
  games?: Awaited<ReturnType<typeof fetchNflPostseasonGames>>,
): Promise<NflBracketPlayoffStartState> {
  let slate: Awaited<ReturnType<typeof fetchNflPostseasonGames>>;
  try {
    slate = games ?? await fetchNflPostseasonGames(season);
  } catch (err) {
    logger.error({ season, err }, "NFL bracket playoff start check: postseason fetch failed");
    return "unavailable";
  }
  const firstKick = firstNflWildCardKickoffMs(slate);
  if (firstKick === undefined) return "not_started";
  return Date.now() >= firstKick ? "started" : "not_started";
}

export async function isNflBracketLocked(
  poolId: number,
  season: number,
  sandboxMode: boolean | null,
  games?: Awaited<ReturnType<typeof fetchNflPostseasonGames>>,
  userId?: number,
): Promise<boolean> {
  if (sandboxMode) {
    const result = await db
      .select({ id: nflBracketResultsTable.id })
      .from(nflBracketResultsTable)
      .where(eq(nflBracketResultsTable.poolId, poolId))
      .limit(1);
    if (result.length === 0) return false;
    // Sandbox sim starts grading — but let new members submit their first bracket after join.
    if (userId != null) {
      const [saved] = await db
        .select({ n: count() })
        .from(nflBracketPicksTable)
        .where(and(eq(nflBracketPicksTable.poolId, poolId), eq(nflBracketPicksTable.userId, userId)));
      if (Number(saved?.n ?? 0) === 0) return false;
    }
    return true;
  }

  const state = await getNflBracketPlayoffStartState(season, games);
  if (state === "unavailable") {
    logger.error({ poolId, season }, "NFL bracket locked: postseason schedule unavailable");
    return true;
  }
  return state === "started";
}