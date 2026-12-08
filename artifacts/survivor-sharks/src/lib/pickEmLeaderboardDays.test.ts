import assert from "node:assert/strict";
import { test } from "node:test";
import { generateWeeklyLeaderboardDays } from "./pickEmLeaderboardDays";

test("Champions League Tue–Wed matchday shows only those two columns", () => {
  const days = generateWeeklyLeaderboardDays("2026-12-08", "2026-12-09", {});
  assert.deepEqual(days, ["2026-12-08", "2026-12-09"]);
});

test("MLS Mon–Sun week still shows seven columns when bounds are a full week", () => {
  const days = generateWeeklyLeaderboardDays("2026-12-07", "2026-12-13", {});
  assert.equal(days.length, 7);
  assert.equal(days[0], "2026-12-07");
  assert.equal(days[6], "2026-12-13");
});

test("Super League Fri–Mon uses inclusive period bounds", () => {
  const days = generateWeeklyLeaderboardDays("2026-12-05", "2026-12-08", { isSuperLeague: true });
  assert.deepEqual(days, ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
});