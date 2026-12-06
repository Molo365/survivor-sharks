import { describe, expect, it, vi } from "vitest";
import { etWallClockToUtc } from "./nflSlateReveal";
import { formatPickEmPickExport, getVisiblePickEmPick, isOpponentPickVisible } from "./pickReveal";

describe("isOpponentPickVisible", () => {
  it("always shows own picks", () => {
    expect(isOpponentPickVisible({ isOwnPick: true, result: "pending" })).toBe(true);
  });

  it("hides pending opponent picks before kickoff", () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(isOpponentPickVisible({ isOwnPick: false, result: "pending", gameStartTime: future })).toBe(false);
  });

  it("shows opponent picks after kickoff", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(isOpponentPickVisible({ isOwnPick: false, result: "pending", gameStartTime: past })).toBe(true);
  });

  it("shows graded opponent picks even without start time", () => {
    expect(isOpponentPickVisible({ isOwnPick: false, result: "correct" })).toBe(true);
  });

  it("shows NHL weekly opponent picks after Saturday 7 PM ET pool lock", () => {
    const sundayGame = "2025-12-07T18:00:00.000Z";
    const saturdayGame = "2025-12-06T22:00:00.000Z";
    const slate = [saturdayGame, sundayGame];
    vi.useFakeTimers();
    vi.setSystemTime(etWallClockToUtc("2025-12-06", 19, 30));
    expect(
      isOpponentPickVisible({
        isOwnPick: false,
        result: "pending",
        gameStartTime: sundayGame,
        pool: { sport: "nhl", poolType: "pickem", pickFrequency: "weekly" },
        slateGameStartTimes: slate,
        saturdayEtFallback: "2025-12-06",
      }),
    ).toBe(true);
    vi.useRealTimers();
  });

  it("shows NFL opponent picks after 1 PM ET Sunday slate reveal", () => {
    const mnf = "2025-09-09T00:15:00Z";
    const slate = ["2025-09-07T17:00:00Z", mnf];
    vi.useFakeTimers();
    vi.setSystemTime(etWallClockToUtc("2025-09-07", 14, 0));
    expect(
      isOpponentPickVisible({
        isOwnPick: false,
        result: "pending",
        gameStartTime: mnf,
        pool: { sport: "nfl", poolType: "nfl_confidence" },
        slateGameStartTimes: slate,
      }),
    ).toBe(true);
    vi.useRealTimers();
  });
});

describe("getVisiblePickEmPick", () => {
  const pick = { pickedTeamId: "team-a", result: "pending" as const };
  const future = new Date(Date.now() + 60_000).toISOString();

  it("returns undefined when API redacted pickedTeamId", () => {
    expect(getVisiblePickEmPick(
      { pickedTeamId: null, result: "pending" },
      { entryUserId: 2, currentUserId: 1, gameStartTime: future },
    )).toBeUndefined();
  });

  it("hides opponent pick before kickoff", () => {
    expect(getVisiblePickEmPick(pick, {
      entryUserId: 2,
      currentUserId: 1,
      gameStartTime: future,
    })).toBeUndefined();
  });

  it("shows NHL opponent pick after Saturday lock even before Sunday tip", () => {
    const sundayGame = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const saturdayGame = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
    vi.useFakeTimers();
    const satEt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    vi.setSystemTime(etWallClockToUtc(satEt, 20, 0));
    expect(getVisiblePickEmPick(pick, {
      entryUserId: 2,
      currentUserId: 1,
      gameStartTime: sundayGame,
      pool: { sport: "nhl", poolType: "pickem", pickFrequency: "weekly", saturdayEtFallback: satEt },
      slateGameStartTimes: [saturdayGame, sundayGame],
    })).toEqual(pick);
    vi.useRealTimers();
  });

  it("shows opponent pick after kickoff when API revealed team id but game startTime is missing on grid", () => {
    expect(getVisiblePickEmPick(pick, {
      entryUserId: 2,
      currentUserId: 1,
      gameStartTime: undefined,
    })).toEqual(pick);
  });
});

describe("formatPickEmPickExport", () => {
  const game = {
    awayTeam: { id: "a", abbreviation: "ARS" },
    homeTeam: { id: "h", abbreviation: "CHE" },
  };

  it("formats 3-way draw", () => {
    expect(formatPickEmPickExport({ pickedTeamId: "draw", result: "correct" }, game, { includeResultSuffix: true }))
      .toBe("DRAW W");
  });
});
