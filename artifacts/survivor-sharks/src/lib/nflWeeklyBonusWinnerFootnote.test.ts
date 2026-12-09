import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { weeklyBonusWinnerFootnote } from "./nflWeeklyBonusWinnerFootnote";
import type { NflPickEmSeasonWeekResults } from "@workspace/api-client-react";

function results(
  partial: Partial<NflPickEmSeasonWeekResults> & Pick<NflPickEmSeasonWeekResults, "players" | "winners">,
): NflPickEmSeasonWeekResults {
  return {
    week: 13,
    games: [],
    hasResults: true,
    tiebreakerStatus: "resolved",
    tiebreakerActual: 294,
    weeklyBonus: { enabled: true, thresholdMet: true, amount: 50, perWinnerAmount: 25, minPlayers: 5, confirmedPlayerCount: null },
    ...partial,
  };
}

describe("weeklyBonusWinnerFootnote", () => {
  it("explains a sole bonus winner after a points tie", () => {
    const note = weeklyBonusWinnerFootnote(
      13,
      results({
        players: [
          { userId: 1, username: "agnello", displayName: "Agnello", correct: 8, total: 14, rank: 1, picks: [] },
          { userId: 2, username: "puerco", displayName: "El Puerco", correct: 8, total: 14, rank: 2, picks: [] },
        ],
        winners: [{ userId: 1, username: "agnello", displayName: "Agnello", correct: 8, total: 14 }],
        tiebreakerStatus: "resolved",
        tiebreakerActual: 294,
      }),
    );
    assert.equal(note?.chipLabel, "WEEK_BONUS_WINNER");
    assert.match(note!.line, /tied at 8\/14/);
    assert.match(note!.line, /Agnello/);
    assert.match(note!.line, /El Puerco/);
    assert.match(note!.line, /294 combined pass yds/);
  });

  it("returns null when only one player had the top score", () => {
    const note = weeklyBonusWinnerFootnote(
      13,
      results({
        players: [
          { userId: 1, username: "a", correct: 10, total: 14, rank: 1, picks: [] },
          { userId: 2, username: "b", correct: 7, total: 14, rank: 2, picks: [] },
        ],
        winners: [{ userId: 1, username: "a", correct: 10, total: 14 }],
      }),
    );
    assert.equal(note, null);
  });
});