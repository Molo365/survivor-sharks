import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deriveNhlPickemWeekendDaysFromPicks,
  expandNhlSatSunWeekendFromPickDates,
  formatNbaPointsTiebreakerColumnHeader,
  formatNhlSogTiebreakerColumnHeader,
  lastSundayEtFromWeekendDays,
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

  it("derives weekend days from picks when pool anchor weekend mismatches", () => {
    const anchor = ["2025-12-20", "2025-12-21"];
    const picks = [{ gameDate: "2025-11-23" }, { gameDate: "2025-11-24" }];
    const days = deriveNhlPickemWeekendDaysFromPicks(picks, anchor);
    assert.ok(days.includes("2025-11-23"));
    assert.ok(days.includes("2025-11-24"));
    assert.ok(!days.includes("2025-12-20"));
    const pickDays = ["2025-11-23", "2025-11-24"];
    assert.equal(lastSundayEtFromWeekendDays(pickDays), "2025-11-23");
  });

  it("expands Saturday picks to include Sunday for tiebreaker slate", () => {
    const days = expandNhlSatSunWeekendFromPickDates(["2025-11-29"]);
    assert.deepEqual(days, ["2025-11-29", "2025-11-30"]);
    assert.equal(lastSundayEtFromWeekendDays(days), "2025-11-30");
  });

  it("uses pick-only weekend when picks are not wholly on the anchor Sat/Sun", () => {
    const anchor = ["2025-12-20", "2025-12-21"];
    const picks = [{ gameDate: "2025-11-28" }, { gameDate: "2025-11-29" }];
    const days = deriveNhlPickemWeekendDaysFromPicks(picks, anchor);
    assert.deepEqual(days, ["2025-11-28", "2025-11-29"]);
  });

  it("resolveNhlPickemTiebreakerSlate unions pick dates when pool anchor weekend mismatches", async () => {
    const weekendDays = ["2025-11-22", "2025-11-23"];
    const picks = [{ gameId: "pick-a", gameDate: "2025-11-23" }];
    const slate = await resolveNhlPickemTiebreakerSlate(
      [],
      picks,
      2,
      weekendDays,
      async (d) => (d === "20251123"
        ? [{
          id: "pick-a",
          date: "2025-11-23T22:00Z",
          seasonType: 2,
        } as never, {
          id: "tb-game",
          date: "2025-11-24T02:00Z",
          seasonType: 2,
        } as never]
        : []),
    );
    assert.ok(slate.some((g) => g.id === "tb-game"));
  });

  it("resolveNhlPickemTiebreakerSlate ignores stale anchor games when picks are on another weekend", async () => {
    const wrongWeek = [
      { id: "future", date: "2025-12-14T00:00Z", seasonType: 2 },
    ] as const;
    const weekPick = { gameId: "week8-pick", gameDate: "2025-11-23" };
    const weekendDays = ["2025-12-20", "2025-12-21"];
    const slate = await resolveNhlPickemTiebreakerSlate(
      [...wrongWeek],
      [weekPick],
      2,
      weekendDays,
      async () => [
        {
          id: "week8-pick",
          date: "2025-11-23T18:00Z",
          seasonType: 2,
          awayTeam: { abbreviation: "BUF" },
          homeTeam: { abbreviation: "TOR" },
        } as never,
        {
          id: "week8-tb",
          date: "2025-11-24T02:00Z",
          seasonType: 2,
          awayTeam: { abbreviation: "CGY" },
          homeTeam: { abbreviation: "VAN" },
        } as never,
      ],
    );
    assert.equal(slate.length, 2);
    assert.ok(slate.some((g) => g.id === "week8-tb"));
    const tb = pickNhlWeeklyTiebreakerGame(slate);
    assert.equal(tb?.id, "week8-tb");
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
