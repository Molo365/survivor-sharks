import { db, nflBracketResultsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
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
): Promise<boolean> {
  if (sandboxMode) {
    const result = await db
      .select({ id: nflBracketResultsTable.id })
      .from(nflBracketResultsTable)
      .where(eq(nflBracketResultsTable.poolId, poolId))
      .limit(1);
    return result.length > 0;
  }

  const state = await getNflBracketPlayoffStartState(season, games);
  if (state === "unavailable") {
    logger.error({ poolId, season }, "NFL bracket locked: postseason schedule unavailable");
    return true;
  }
  return state === "started";
}