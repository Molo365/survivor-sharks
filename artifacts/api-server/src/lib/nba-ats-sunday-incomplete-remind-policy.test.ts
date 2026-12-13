import assert from "node:assert/strict";
import test from "node:test";

import { shouldRunNbaAtsSundayIncompleteReminders } from "./nba-ats-sunday-incomplete-remind-policy";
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

test("NBA ATS Sunday incomplete reminders require spread-backed Sunday games still open", () => {
  const sunday = "2026-12-13";
  const slate = [
    game("sun", "2026-12-13T22:00:00.000Z"),
  ];
  const sundayMorning = new Date("2026-12-13T15:40:00.000Z");

  assert.equal(
    shouldRunNbaAtsSundayIncompleteReminders({
      todayEt: sunday,
      weekEndEt: sunday,
      games: slate,
      sundayEt: sunday,
      now: sundayMorning,
      slateGameStartIsos: slate.map((g) => g.date),
      saturdayEt: "2026-12-12",
      spreadsByGameId: new Set(["sun"]),
    }),
    true,
  );
});