import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isPaidOneShotCommissionerBalancesPool,
  oneShotPrizePeriodKey,
} from "./one-shot-pool-commissioner-balances";

describe("one-shot commissioner balance helpers", () => {
  it("assigns stable prize period keys per pool type", () => {
    assert.equal(oneShotPrizePeriodKey("nfl_bracket", 3), "nfl-bracket-prize-u3");
    assert.equal(oneShotPrizePeriodKey("nfl_division_predictor", 5), "ndp-prize-u5");
    assert.equal(oneShotPrizePeriodKey("nhl_division_predictor", 1), "nhl-ndp-prize-u1");
  });

  it("gates paid one-shot pool types", () => {
    assert.equal(
      isPaidOneShotCommissionerBalancesPool({ poolType: "nfl_division_predictor", entryFee: 20 }),
      true,
    );
    assert.equal(
      isPaidOneShotCommissionerBalancesPool({ poolType: "nhl_division_predictor", entryFee: 0 }),
      false,
    );
    assert.equal(
      isPaidOneShotCommissionerBalancesPool({ poolType: "pickem_season", entryFee: 50 }),
      false,
    );
    assert.equal(oneShotPrizePeriodKey("group_stage_predictor", 2), "gsp-prize-u2");
  });
});