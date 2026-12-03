import { describe, expect, it } from "vitest";
import { pickEmPartialSaveOpenGameLockPhrase } from "./pickEmPartialSaveCopy";

describe("pickEmPartialSaveOpenGameLockPhrase", () => {
  it("uses puck drop for NHL weekly pick'em", () => {
    expect(
      pickEmPartialSaveOpenGameLockPhrase({ sport: "nhl", pickFrequency: "weekly", poolType: "pickem" }),
    ).toMatch(/puck drop/);
    expect(
      pickEmPartialSaveOpenGameLockPhrase({ sport: "nhl", pickFrequency: "weekly", poolType: "pickem" }),
    ).not.toMatch(/kickoff/i);
  });

  it("uses kickoff for NFL weekly pick'em", () => {
    expect(
      pickEmPartialSaveOpenGameLockPhrase({ sport: "nfl", pickFrequency: "weekly", poolType: "pickem" }),
    ).toBe("each locks 5 minutes before kickoff");
  });
});