import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crazyEightsGridPickRevealed } from "./crazy-eights-grid-reveal";
import type { EspnGame } from "./espn";

const FUTURE_GAME: EspnGame = {
  id: "g1",
  date: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
  status: "pre",
  awayTeam: { id: "a", abbreviation: "AWY", displayName: "Away", logo: null },
  homeTeam: { id: "h", abbreviation: "HME", displayName: "Home", logo: null },
  awayScore: null,
  homeScore: null,
  isCompleted: false,
} as EspnGame;

const STARTED_GAME: EspnGame = {
  ...FUTURE_GAME,
  id: "g2",
  date: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  status: "in_progress",
};

describe("crazyEightsGridPickRevealed — NBA fast break multiplier", () => {
  const slate = [FUTURE_GAME.date, STARTED_GAME.date];
  const satEt = "2025-12-13";

  it("hides opponent picks on games that have not tipped", () => {
    const revealed = crazyEightsGridPickRevealed({
      isOwnPick: false,
      sandboxMode: false,
      result: "pending",
      game: FUTURE_GAME,
      poolType: "fast_break_multiplier",
      nbaWeekendSlateIsos: slate,
      nbaSaturdayEt: satEt,
    });
    assert.equal(revealed, false);
  });

  it("shows opponent picks once that game has started", () => {
    const revealed = crazyEightsGridPickRevealed({
      isOwnPick: false,
      sandboxMode: false,
      result: "pending",
      game: STARTED_GAME,
      poolType: "fast_break_multiplier",
      nbaWeekendSlateIsos: slate,
      nbaSaturdayEt: satEt,
    });
    assert.equal(revealed, true);
  });

  it("does not bulk-reveal Sunday picks after Saturday 6 PM lock", () => {
    const sunFuture: EspnGame = {
      ...FUTURE_GAME,
      id: "g-sun",
      date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };
    const revealed = crazyEightsGridPickRevealed({
      isOwnPick: false,
      sandboxMode: false,
      result: "pending",
      game: sunFuture,
      poolType: "fast_break_multiplier",
      nbaWeekendSlateIsos: [FUTURE_GAME.date, sunFuture.date],
      nbaSaturdayEt: "2025-12-13",
    });
    assert.equal(revealed, false);
  });

  it("always shows your own picks", () => {
    assert.equal(
      crazyEightsGridPickRevealed({
        isOwnPick: true,
        sandboxMode: false,
        result: "pending",
        game: FUTURE_GAME,
        poolType: "fast_break_multiplier",
        nbaWeekendSlateIsos: slate,
        nbaSaturdayEt: satEt,
      }),
      true,
    );
  });
});