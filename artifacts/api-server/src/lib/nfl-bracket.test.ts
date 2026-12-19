import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bracketBlueprint,
  nflBracketEligiblePickTeams,
  resolveNflBracketSlotTeams,
  type NflField,
} from "./nfl-bracket";

const TEST_FIELD: NflField = {
  AFC: ["A1", "A2", "A3", "A4", "A5", "A6", "A7"],
  NFC: ["N1", "N2", "N3", "N4", "N5", "N6", "N7"],
};

describe("resolveNflBracketSlotTeams reseeding", () => {
  it("sends lowest wild-card winner to the 1 seed", () => {
    const winners = new Map<string, string>([
      ["AFC_WC_27", "A7"],
      ["AFC_WC_36", "A3"],
      ["AFC_WC_45", "A4"],
    ]);
    const div1 = bracketBlueprint(TEST_FIELD).find((slot) => slot.gameSlot === "AFC_DIV_1SEED")!;
    const [home, away] = resolveNflBracketSlotTeams(div1, winners, TEST_FIELD);
    assert.equal(home, "A1");
    assert.equal(away, "A7");
  });

  it("pairs the other two wild-card winners in the other divisional game", () => {
    const winners = new Map<string, string>([
      ["AFC_WC_27", "A7"],
      ["AFC_WC_36", "A3"],
      ["AFC_WC_45", "A4"],
    ]);
    const divOther = bracketBlueprint(TEST_FIELD).find((slot) => slot.gameSlot === "AFC_DIV_OTHER")!;
    const [home, away] = resolveNflBracketSlotTeams(divOther, winners, TEST_FIELD);
    assert.deepEqual([home, away], ["A3", "A4"]);
  });
});

describe("nflBracketEligiblePickTeams", () => {
  it("limits divisional picks to reseeded matchups", () => {
    const predicted = new Map<string, string>([
      ["AFC_WC_27", "A7"],
      ["AFC_WC_36", "A3"],
      ["AFC_WC_45", "A4"],
    ]);
    const divOther = bracketBlueprint(TEST_FIELD).find((slot) => slot.gameSlot === "AFC_DIV_OTHER")!;
    const eligible = nflBracketEligiblePickTeams(divOther, predicted, TEST_FIELD);
    assert.deepEqual(eligible, ["A3", "A4"]);
    assert.equal(eligible.includes("A7"), false);
  });
});