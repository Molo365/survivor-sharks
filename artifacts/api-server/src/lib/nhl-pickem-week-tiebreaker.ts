import { db } from "@workspace/db";
import {
  nhlPickemWeekTiebreakerActualsTable,
  type NhlPickemWeekTiebreakerActual,
} from "@workspace/db";
import { eq, and } from "drizzle-orm";
import type { EspnGame } from "./espn";

export {
  deriveNhlPickemWeekendDaysFromPicks,
  lastSundayEtFromWeekendDays,
} from "./nhl-tiebreaker-standings";

export async function loadNhlPickemWeekTiebreakerActual(
  poolId: number,
  week: number,
): Promise<NhlPickemWeekTiebreakerActual | null> {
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
}

export async function upsertNhlPickemWeekTiebreakerActual(
  poolId: number,
  week: number,
  game: Pick<EspnGame, "id" | "awayTeam" | "homeTeam">,
  actualShotsOnGoal: number | null,
): Promise<void> {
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
}