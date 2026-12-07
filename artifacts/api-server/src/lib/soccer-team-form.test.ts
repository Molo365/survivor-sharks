import assert from "node:assert/strict";
import test from "node:test";

import {
  espnCompetitorScore,
  fetchSoccerMatchupForm,
  parseFormFromEvent,
} from "./soccer-team-form";

test("espnCompetitorScore reads displayValue objects", () => {
  assert.equal(espnCompetitorScore({ displayValue: "2", value: 2 }), 2);
  assert.equal(espnCompetitorScore("3"), 3);
});

test("parseFormFromEvent builds score line from ESPN score objects", () => {
  const row = parseFormFromEvent(
    {
      id: "401",
      date: "2026-12-01T20:00Z",
      shortName: "INT @ DOR",
      competitions: [{
        status: { type: { completed: true } },
        competitors: [
          { id: "110", homeAway: "away", winner: true, team: { id: "110" }, score: { displayValue: "2", value: 2 } },
          { id: "124", homeAway: "home", winner: false, team: { id: "124" }, score: { displayValue: "1", value: 1 } },
        ],
      }],
    },
    "110",
  );
  assert.equal(row?.result, "W");
  assert.equal(row?.scoreLine, "1–2");
});

test("fetchSoccerMatchupForm returns recent form for Champions League sides", async () => {
  const form = await fetchSoccerMatchupForm({
    awayTeamId: "110",
    homeTeamId: "124",
    sport: "championsleague",
  });
  assert.ok(form.away.length > 0, "Inter (110) should have form rows");
  assert.ok(form.home.length > 0, "Dortmund (124) should have form rows");
  assert.ok(form.away.every((m) => m.scoreLine == null || !m.scoreLine.includes("object")));
});