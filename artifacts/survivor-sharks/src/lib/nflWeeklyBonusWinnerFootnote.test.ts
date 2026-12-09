import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { weeklyBonusWinnerFootnote } from "./nflWeeklyBonusWinnerFootnote";
import type { NflPickEmSeasonWeekResults } from "@workspace/api-client-react";
import { weeklyBonusTiebreakerCompact } from "./weeklyBonusTiebreakerCompact";

function results(
  partial: Partial<NflPickEmSeasonWeekResults> & Pick<NflPickEmSeasonWeekResults, "players" | "winners">,
): NflPickEmSeasonWeekResults {
  return {
    week: 13,
    games: [],
    hasResults: true,
    tiebreakerStatus: "resolved",
    tiebreakerActual: 328,
    weeklyBonus: { enabled: true, thresholdMet: true, amount: 50, perWinnerAmount: 25, minPlayers: 5, confirmedPlayerCount: null },
    ...partial,
  };
}

describe("weeklyBonusTiebreakerCompact", () => {
  it("formats winner guess first with actual", () => {
    const c = weeklyBonusTiebreakerCompact({
      tiedPlayers: [
        { userId: 1, weeklyTiebreakerGuess: 310 },
        { userId: 2, weeklyTiebreakerGuess: 280 },
      ],
      winnerUserIds: [1],
      actual: 328,
    });
    assert.equal(c.headline, "Tiebreaker winner");
    assert.equal(c.detail, "310 to 280 · actual 328");
    assert.equal(c.line, "Tiebreaker winner · 310 to 280 · actual 328");
  });
});

describe("weeklyBonusWinnerFootnote", () => {
  it("returns compact copy for a sole bonus winner after a points tie", () => {
    const note = weeklyBonusWinnerFootnote(
      13,
      results({
        players: [
          { userId: 1, username: "agnello", displayName: "Agnello", correct: 8, total: 14, rank: 1, picks: [], weeklyTiebreakerGuess: 310 },
          { userId: 2, username: "puerco", displayName: "El Puerco", correct: 8, total: 14, rank: 2, picks: [], weeklyTiebreakerGuess: 280 },
        ],
        winners: [{ userId: 1, username: "agnello", displayName: "Agnello", correct: 8, total: 14 }],
        tiebreakerActual: 328,
      }),
    );
    assert.equal(note?.chipLabel, "WEEK_BONUS_WINNER");
    assert.equal(note?.headline, "Tiebreaker winner");
    assert.match(note!.line, /310 to 280/);
    assert.match(note!.line, /actual 328/);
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