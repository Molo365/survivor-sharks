import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  NBA_ATS_PREGAME_LOCK_MS,
  nbaSaturdaySixPmLockActive,
  nbaWeekendPoolGameSubmissionLocked,
  nbaWeekendPoolOpponentPickRevealed,
  nbaWeekendPoolTiebreakerGuessRevealed,
} from "./nba-slate-reveal";

describe("nba-slate-reveal", () => {
  const pool = { sport: "nba", poolType: "nba_ats", sandboxMode: false };

  it("NBA ATS picks lock five minutes before tip only (not Saturday 6 PM)", () => {
    const sun = "2026-01-11T22:00:00.000Z";
    const slate = ["2026-01-09T00:30:00.000Z", "2026-01-10T22:00:00.000Z", sun];
    const afterSatOfficeLock = new Date("2026-01-10T23:30:00.000Z").getTime();
    const sundayMorning = new Date("2026-01-11T15:00:00.000Z").getTime();

    assert.equal(nbaSaturdaySixPmLockActive(slate, afterSatOfficeLock), true);
    assert.equal(
      nbaWeekendPoolGameSubmissionLocked({
        pool,
        gameStartIso: sun,
        slateGameStartIsos: slate,
        nowMs: afterSatOfficeLock,
      }),
      false,
    );
    assert.equal(
      nbaWeekendPoolGameSubmissionLocked({
        pool,
        gameStartIso: sun,
        slateGameStartIsos: slate,
        nowMs: sundayMorning,
      }),
      false,
    );
    assert.equal(
      nbaWeekendPoolGameSubmissionLocked({
        pool,
        gameStartIso: sun,
        slateGameStartIsos: slate,
        nowMs: new Date(sun).getTime() - NBA_ATS_PREGAME_LOCK_MS + 60_000,
      }),
      true,
    );
  });

  it("NBA ATS reveals opponent picks and tiebreakers at tip (not Saturday 6 PM)", () => {
    const slate = ["2026-01-09T00:30:00.000Z", "2026-01-10T22:00:00.000Z", "2026-01-11T22:00:00.000Z"];
    const afterSatLock = new Date("2026-01-10T23:30:00.000Z").getTime();
  const lastGameTip = new Date("2026-01-11T22:00:00.000Z").getTime();

    assert.equal(
      nbaWeekendPoolOpponentPickRevealed({
        pool,
        isOwnPick: false,
        result: "pending",
        gameStartIso: slate[2],
        slateGameStartIsos: slate,
        nowMs: afterSatLock,
      }),
      false,
    );
    assert.equal(
      nbaWeekendPoolOpponentPickRevealed({
        pool,
        isOwnPick: false,
        result: "pending",
        gameStartIso: slate[2],
        slateGameStartIsos: slate,
        nowMs: lastGameTip,
      }),
      true,
    );
    assert.equal(
      nbaWeekendPoolTiebreakerGuessRevealed({
        pool,
        requesterUserId: 1,
        rowUserId: 2,
        slateGameStartIsos: slate,
        nowMs: afterSatLock,
      }),
      false,
    );
    assert.equal(
      nbaWeekendPoolTiebreakerGuessRevealed({
        pool,
        requesterUserId: 1,
        rowUserId: 2,
        slateGameStartIsos: slate,
        nowMs: lastGameTip,
      }),
      true,
    );
  });
});