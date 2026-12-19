ALTER TYPE "pool_type" ADD VALUE IF NOT EXISTS 'nfl_bracket';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "nfl_bracket_picks" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL,
  "user_id" integer NOT NULL,
  "game_id" text NOT NULL,
  "round" text NOT NULL,
  "game_slot" text NOT NULL,
  "predicted_winner" text NOT NULL,
  "winner_correct" boolean,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nfl_bracket_picks_uniq" UNIQUE("pool_id","user_id","game_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "nfl_bracket_results" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL,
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
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "nfl_bracket_slots" (
  "id" serial PRIMARY KEY NOT NULL,
  "pool_id" integer NOT NULL,
  "game_slot" text NOT NULL,
  "round" text NOT NULL,
  "fixed_team1" text,
  "fixed_team2" text,
  "feeder_slot_1" text,
  "feeder_slot_2" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "nfl_bracket_slots_uniq" UNIQUE("pool_id","game_slot")
);
--> statement-breakpoint
ALTER TABLE "nfl_bracket_picks" ADD CONSTRAINT "nfl_bracket_picks_pool_id_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "nfl_bracket_picks" ADD CONSTRAINT "nfl_bracket_picks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id");
--> statement-breakpoint
ALTER TABLE "nfl_bracket_results" ADD CONSTRAINT "nfl_bracket_results_pool_id_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "nfl_bracket_slots" ADD CONSTRAINT "nfl_bracket_slots_pool_id_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "pools"("id") ON DELETE cascade;