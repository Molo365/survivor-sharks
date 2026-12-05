import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatNbaPointsTiebreakerColumnHeader,
  formatNhlSogTiebreakerColumnHeader,
  pickNhlWeeklyTiebreakerGame,
  resolveNhlPickemTiebreakerSlate,
  revealTiebreakerGuessForStandings,
} from "./nhl-tiebreaker-standings";

describe("NHL weekly tiebreaker standings visibility", () => {
  const nhlWeekly = { sport: "nhl", poolType: "pickem", pickFrequency: "weekly" };

  it("hides NHL weekly guesses until pool lock (kickoffReveal gate)", () => {
    assert.equal(revealTiebreakerGuessForStandings(nhlWeekly, 48, false), false);
    assert.equal(revealTiebreakerGuessForStandings(nhlWeekly, 48, true), true);
    assert.equal(revealTiebreakerGuessForStandings(nhlWeekly, null, true), false);
  });

  it("keeps kickoff gate for non-NHL weekly pools", () => {
    const mlbWeekly = { sport: "mlb", poolType: "pickem", pickFrequency: "weekly" };
    assert.equal(revealTiebreakerGuessForStandings(mlbWeekly, 10, false), false);
    assert.equal(revealTiebreakerGuessForStandings(mlbWeekly, 10, true), true);
  });

  it("hides NBA ATS guesses until pool lock (kickoffReveal gate)", () => {
    const nbaAts = { sport: "nba", poolType: "nba_ats", pickFrequency: "weekly" };
    assert.equal(revealTiebreakerGuessForStandings(nbaAts, 218, false), false);
    assert.equal(revealTiebreakerGuessForStandings(nbaAts, 218, true), true);
  });

  it("resolveNhlPickemTiebreakerSlate prefers games referenced by picks", async () => {
    const wrongWeek = [
      { id: "future", date: "2025-12-14T00:00Z", seasonType: 2 },
    ] as const;
    const weekPick = { gameId: "week8-tb", gameDate: "2025-11-29" };
    const slate = await resolveNhlPickemTiebreakerSlate(
      [...wrongWeek],
      [weekPick],
      2,
      async () => [
        {
          id: "week8-tb",
          date: "2025-11-30T23:00Z",
          seasonType: 2,
          awayTeam: { abbreviation: "OTT" },
          homeTeam: { abbreviation: "DAL" },
        } as never,
      ],
    );
    assert.equal(slate.length, 1);
    assert.equal(slate[0]!.id, "week8-tb");
  });

  it("picks the latest Sunday game for NHL weekly tiebreaker", () => {
    const games = [
      { date: "2025-11-29T19:00Z", id: "early-sun" },
      { date: "2025-11-29T22:00Z", id: "late-sun" },
      { date: "2025-11-28T22:00Z", id: "sat" },
    ];
    const tb = pickNhlWeeklyTiebreakerGame(games, "2025-11-29");
    assert.equal(tb?.id, "late-sun");
    const tbSlate = pickNhlWeeklyTiebreakerGame(games);
    assert.equal(tbSlate?.id, "late-sun");
  });

  it("formats the standings column header with actual or TBD", () => {
    assert.equal(formatNhlSogTiebreakerColumnHeader("BUF", "TOR", 52), "BUF/TOR SOG (52)");
    assert.equal(formatNhlSogTiebreakerColumnHeader("BUF", "TOR", null), "BUF/TOR SOG (TBD)");
  });

  it("formats NBA Fast Break PTS column header", () => {
    assert.equal(formatNbaPointsTiebreakerColumnHeader("LAL", "BOS", 224), "LAL/BOS PTS (224)");
    assert.equal(formatNbaPointsTiebreakerColumnHeader("LAL", "BOS", null), "LAL/BOS PTS (TBD)");
  });
});
