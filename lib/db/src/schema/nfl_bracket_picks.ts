import { pgTable, text, serial, timestamp, integer, boolean, unique } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { poolsTable } from "./pools";

export const nflBracketPicksTable = pgTable("nfl_bracket_picks", {
  id: serial("id").primaryKey(),
  poolId: integer("pool_id").notNull().references(() => poolsTable.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  gameId: text("game_id").notNull(),
  round: text("round").notNull(),
  gameSlot: text("game_slot").notNull(),
  predictedWinner: text("predicted_winner").notNull(),
  winnerCorrect: boolean("winner_correct"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [unique("nfl_bracket_picks_uniq").on(t.poolId, t.userId, t.gameId)]);

export const insertNflBracketPickSchema = createInsertSchema(nflBracketPicksTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertNflBracketPick = z.infer<typeof insertNflBracketPickSchema>;
export type NflBracketPick = typeof nflBracketPicksTable.$inferSelect;