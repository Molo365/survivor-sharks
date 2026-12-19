import { pgTable, text, serial, timestamp, integer, boolean, real, numeric, jsonb, pgEnum, date } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const sportEnum = pgEnum("sport_type", ["nfl", "mlb", "nba", "nhl", "fifa", "worldcup", "intl", "mls", "superleague", "championsleague"]);
export const poolTypeEnum = pgEnum("pool_type", ["season", "weekly", "mid_season", "pickem", "group_stage_predictor", "pickem_season", "nfl_division_predictor", "nhl_division_predictor", "dirty_dozen", "crazy_8s", "fast_break_multiplier", "nfl_confidence", "nfl_confidence_weekly", "wc_bracket", "mlb_bracket", "nfl_bracket", "nba_ats"]);
export const pickFrequencyEnum = pgEnum("pick_frequency", ["weekly", "daily"]);
export const pickemScoringModeEnum = pgEnum("pickem_scoring_mode", ["straight", "ats"]);

export const poolsTable = pgTable("pools", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  sport: sportEnum("sport").notNull().default("nfl"),
  poolType: poolTypeEnum("pool_type_col").notNull().default("season"),
  startWeek: integer("start_week"),
  initialPeriodStart: date("initial_period_start", { mode: "string" }),
  description: text("description"),
  inviteCode: text("invite_code").notNull().unique(),
  currentWeek: integer("current_week").notNull().default(1),
  season: integer("season").notNull().default(2025),
  isActive: boolean("is_active").notNull().default(true),
  commissionerId: integer("commissioner_id").notNull().references(() => usersTable.id),
  maxEntries: integer("max_entries"),
  minEntries: integer("min_entries"),
  entryFee: real("entry_fee"),
  prizePot: real("prize_pot"),
  prizeStructure: jsonb("prize_structure").$type<Array<{ place: number; amount: number }>>(),
  prizeMode: text("prize_mode", { enum: ["fixed", "pct"] }).default("fixed"),
  commissionerCut: integer("commissioner_cut").default(0),
  showCommissionerCut: boolean("show_commissioner_cut").notNull().default(false),
  doubleElimination: boolean("double_elimination").notNull().default(false),
  pickFrequency: pickFrequencyEnum("pick_frequency").notNull().default("weekly"),
  isRecurring: boolean("is_recurring").notNull().default(true),
  sandboxMode: boolean("sandbox_mode").notNull().default(false),
  sandboxWeek: integer("sandbox_week").notNull().default(1),
  isPreseason: boolean("is_preseason").notNull().default(false),
  weeklyBonusEnabled: boolean("weekly_bonus_enabled").notNull().default(false),
  weeklyBonusAmount: numeric("weekly_bonus_amount", { precision: 10, scale: 2 }),
  weeklyBonusMinPlayers: integer("weekly_bonus_min_players"),
  weeklyBonusLockedActive: boolean("weekly_bonus_locked_active"),
  /** Recurring weekly pick-em: period_pot (default) or season_budget. */
  weeklyPickEmPayoutModel: text("weekly_pick_em_payout_model").$type<"period_pot" | "season_budget" | null>(),
  /** NFL Pick-Ems Season: straight-up winners vs against-the-spread. */
  pickemScoringMode: pickemScoringModeEnum("pickem_scoring_mode").notNull().default("straight"),
  ndpTb1GameId: text("ndp_tb1_game_id"),
  ndpTb2GameId: text("ndp_tb2_game_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  closureReason: text("closure_reason"),
});

export const insertPoolSchema = createInsertSchema(poolsTable).omit({ id: true, createdAt: true, updatedAt: true, inviteCode: true });
export type InsertPool = z.infer<typeof insertPoolSchema>;
export type Pool = typeof poolsTable.$inferSelect;
