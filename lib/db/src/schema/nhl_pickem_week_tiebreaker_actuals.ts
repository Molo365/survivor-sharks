import { pgTable, serial, timestamp, integer, text, unique } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { poolsTable } from "./pools";

/** Frozen NHL pick-em weekly tiebreaker game + combined SOG (per pool week). */
export const nhlPickemWeekTiebreakerActualsTable = pgTable(
  "nhl_pickem_week_tiebreaker_actuals",
  {
    id: serial("id").primaryKey(),
    poolId: integer("pool_id").notNull().references(() => poolsTable.id, { onDelete: "cascade" }),
    week: integer("week").notNull(),
    gameId: text("game_id").notNull(),
    awayAbbreviation: text("away_abbreviation").notNull(),
    homeAbbreviation: text("home_abbreviation").notNull(),
    actualShotsOnGoal: integer("actual_shots_on_goal"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("nhl_pickem_week_tiebreaker_actuals_pool_week_uniq").on(t.poolId, t.week)],
);

export const insertNhlPickemWeekTiebreakerActualSchema = createInsertSchema(
  nhlPickemWeekTiebreakerActualsTable,
).omit({ id: true, recordedAt: true });
export type InsertNhlPickemWeekTiebreakerActual = z.infer<typeof insertNhlPickemWeekTiebreakerActualSchema>;
export type NhlPickemWeekTiebreakerActual = typeof nhlPickemWeekTiebreakerActualsTable.$inferSelect;