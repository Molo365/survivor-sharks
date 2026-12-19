import { pool } from "@workspace/db";

/**
 * Idempotent SQL on API boot — production Railway has no drizzle migrate step,
 * so schema can lag behind code (e.g. Fast Break Multiplier column).
 */
const STARTUP_SQL_PATCHES: string[] = [
  `ALTER TYPE "pool_type" ADD VALUE IF NOT EXISTS 'fast_break_multiplier'`,
  `CREATE TABLE IF NOT EXISTS "pickem_game_moneylines" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL REFERENCES "pools"("id") ON DELETE cascade,
  "game_id" text NOT NULL,
  "week" integer NOT NULL,
  "home_team_id" text NOT NULL,
  "away_team_id" text NOT NULL,
  "home_decimal_odds" real NOT NULL,
  "away_decimal_odds" real NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pickem_game_moneylines_uniq" UNIQUE("pool_id","game_id","week")
)`,
  `ALTER TABLE "pickem_picks" ADD COLUMN IF NOT EXISTS "locked_decimal_odds" real`,
  `ALTER TABLE "weekly_pick_em_entry_paid" ADD COLUMN IF NOT EXISTS "weeks_collected" integer`,
  `CREATE TABLE IF NOT EXISTS "nhl_pickem_week_tiebreaker_actuals" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL REFERENCES "pools"("id") ON DELETE cascade,
  "week" integer NOT NULL,
  "game_id" text NOT NULL,
  "away_abbreviation" text NOT NULL,
  "home_abbreviation" text NOT NULL,
  "actual_shots_on_goal" integer,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nhl_pickem_week_tiebreaker_actuals_pool_week_uniq" UNIQUE("pool_id","week")
)`,
  `ALTER TYPE "pool_type" ADD VALUE IF NOT EXISTS 'nfl_bracket'`,
  `CREATE TABLE IF NOT EXISTS "nfl_bracket_picks" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL REFERENCES "pools"("id") ON DELETE cascade,
  "user_id" integer NOT NULL REFERENCES "users"("id"),
  "game_id" text NOT NULL,
  "round" text NOT NULL,
  "game_slot" text NOT NULL,
  "predicted_winner" text NOT NULL,
  "winner_correct" boolean,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nfl_bracket_picks_uniq" UNIQUE("pool_id","user_id","game_id")
)`,
  `CREATE TABLE IF NOT EXISTS "nfl_bracket_results" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL REFERENCES "pools"("id") ON DELETE cascade,
  "game_id" text NOT NULL,
  "round" text NOT NULL,
  "game_slot" text NOT NULL,
  "team1" text NOT NULL,
  "team2" text NOT NULL,
  "winner" text NOT NULL,
  "completed_at" timestamp with time zone NOT NULL,
  "source" text DEFAULT 'espn' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nfl_bracket_results_uniq" UNIQUE("pool_id","game_id")
)`,
  `CREATE TABLE IF NOT EXISTS "nfl_bracket_slots" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL REFERENCES "pools"("id") ON DELETE cascade,
  "game_slot" text NOT NULL,
  "round" text NOT NULL,
  "fixed_team1" text,
  "fixed_team2" text,
  "feeder_slot_1" text,
  "feeder_slot_2" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nfl_bracket_slots_uniq" UNIQUE("pool_id","game_slot")
)`,
];

let patchesApplied = false;

export async function ensureDbPatches(): Promise<void> {
  if (patchesApplied) return;
  for (const sql of STARTUP_SQL_PATCHES) {
    await pool.query(sql);
  }
  patchesApplied = true;
}
