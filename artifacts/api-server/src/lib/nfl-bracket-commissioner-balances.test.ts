import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isNflBracketCommissionerBalancesPool,
  nflBracketSeasonPrizePeriodKey,
} from "./nfl-bracket-commissioner-balances";

// nfl-bracket wrappers delegate to one-shot-pool-commissioner-balances

describe("NFL bracket commissioner balance helpers", () => {
  it("uses stable bracket prize period keys per winner", () => {
    assert.equal(nflBracketSeasonPrizePeriodKey(12), "nfl-bracket-prize-u12");
  });

  it("gates paid nfl_bracket pools only", () => {
    assert.equal(
      isNflBracketCommissionerBalancesPool({ poolType: "nfl_bracket", entryFee: 100 }),
      true,
    );
    assert.equal(
      isNflBracketCommissionerBalancesPool({ poolType: "nfl_bracket", entryFee: 0 }),
      false,
    );
    assert.equal(
      isNflBracketCommissionerBalancesPool({ poolType: "mlb_bracket", entryFee: 50 }),
      false,
    );
  });
});