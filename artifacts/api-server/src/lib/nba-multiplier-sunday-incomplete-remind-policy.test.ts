import assert from "node:assert/strict";
import test from "node:test";

import {
  gameKickoffEtYmd,
  hasPickableSundayGameWithLine,
  isNbaWeekendSlateSundayEt,
  shouldRunNbaMultiplierSundayIncompleteReminders,
} from "./nba-multiplier-sunday-incomplete-remind-policy";
import type { EspnGame } from "./espn";

function game(id: string, dateIso: string): EspnGame {
  return {
    id,
    date: dateIso,
    isPostponed: false,
    status: "scheduled",
    homeTeam: { id: "h", name: "Home", abbreviation: "HOM" },
    awayTeam: { id: "a", name: "Away", abbreviation: "AWY" },
  } as EspnGame;
}

test("Sunday incomplete reminders run only on slate closing Sunday with lined open games", () => {
  const sunday = "2026-12-13";
  const games = [
    game("fri", "2026-12-12T00:30:00.000Z"),
    game("sun", "2026-12-13T22:00:00.000Z"),
  ];
  const now = new Date("2026-12-13T15:40:00.000Z");
  const lined = new Set(["sun"]);

  assert.equal(isNbaWeekendSlateSundayEt(sunday, sunday), true);
  assert.equal(isNbaWeekendSlateSundayEt("2026-12-12", sunday), false);
  assert.equal(gameKickoffEtYmd("2026-12-13T22:00:00.000Z"), sunday);
  assert.equal(
    hasPickableSundayGameWithLine({ games, sundayEt: sunday, linedGameIds: lined, now }),
    true,
  );
  assert.equal(
    shouldRunNbaMultiplierSundayIncompleteReminders({
      todayEt: sunday,
      weekEndEt: sunday,
      games,
      sundayEt: sunday,
      linedGameIds: lined,
      now,
    }),
    true,
  );
  assert.equal(
    shouldRunNbaMultiplierSundayIncompleteReminders({
      todayEt: "2026-12-12",
      weekEndEt: sunday,
      games,
      sundayEt: sunday,
      linedGameIds: lined,
      now,
    }),
    false,
  );
});

test("Sunday incomplete reminders skip when Sunday games lack lines or already tipped", () => {
  const sunday = "2026-12-13";
  const games = [game("sun", "2026-12-13T22:00:00.000Z")];
  const afterTip = new Date("2026-12-13T23:30:00.000Z");

  assert.equal(
    hasPickableSundayGameWithLine({
      games,
      sundayEt: sunday,
      linedGameIds: new Set(),
      now: new Date("2026-12-13T15:00:00.000Z"),
    }),
    false,
  );
  assert.equal(
    hasPickableSundayGameWithLine({
      games,
      sundayEt: sunday,
      linedGameIds: new Set(["sun"]),
      now: afterTip,
    }),
    false,
  );
});