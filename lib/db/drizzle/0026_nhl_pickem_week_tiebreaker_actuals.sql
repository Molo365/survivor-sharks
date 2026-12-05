CREATE TABLE IF NOT EXISTS "nhl_pickem_week_tiebreaker_actuals" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL REFERENCES "pools"("id") ON DELETE cascade,
  "week" integer NOT NULL,
  "game_id" text NOT NULL,
  "away_abbreviation" text NOT NULL,
  "home_abbreviation" text NOT NULL,
  "actual_shots_on_goal" integer,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nhl_pickem_week_tiebreaker_actuals_pool_week_uniq" UNIQUE("pool_id","week")
);