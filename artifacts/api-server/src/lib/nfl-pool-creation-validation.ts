import { getNflPostseasonField, type NflField } from "./nfl-bracket";
import { getNflBracketPlayoffStartState } from "./nfl-bracket-lock";

export interface NflBracketPoolCreationValidationInput {
  sport: string;
  poolType: string;
  sandboxMode: boolean;
  season: number;
}

export type NflBracketPoolCreationValidationResult =
  | { ok: true; nflPostseasonField: NflField | null }
  | { ok: false; status: 400 | 503; error: string };

export async function validateNflBracketPoolCreation({
  sport,
  poolType,
  sandboxMode,
  season,
}: NflBracketPoolCreationValidationInput): Promise<NflBracketPoolCreationValidationResult> {
  if (poolType !== "nfl_bracket") return { ok: true, nflPostseasonField: null };
  if (sport !== "nfl") {
    return { ok: false, status: 400, error: "NFL Postseason Bracket pools require NFL" };
  }
  if (sandboxMode) return { ok: true, nflPostseasonField: null };

  const nflPostseasonField = await getNflPostseasonField();
  if (!nflPostseasonField) {
    return { ok: false, status: 400, error: "Bracket opens once the playoff field is set" };
  }
  const playoffStart = await getNflBracketPlayoffStartState(season);
  if (playoffStart === "unavailable") {
    return {
      ok: false,
      status: 503,
      error: "Unable to verify the NFL playoff schedule right now. Please try again.",
    };
  }
  if (playoffStart === "started") {
    return {
      ok: false,
      status: 400,
      error: "The NFL postseason bracket has already begun. New pools must be created before the first Wild Card game.",
    };
  }
  return { ok: true, nflPostseasonField };
}