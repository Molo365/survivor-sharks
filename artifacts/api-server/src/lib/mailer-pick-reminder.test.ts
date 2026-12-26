import assert from "node:assert/strict";
import test from "node:test";

import { buildPickReminderEmail } from "./mailer";

test("NBA multiplier partial reminder does not say the pool pick window closes Saturday 6 PM", () => {
  const { html } = buildPickReminderEmail(
    "NBA MULTIPLIER",
    "https://example.com/pools/1",
    "final",
    {
      kind: "nba_multiplier_partial",
      lockedCount: 5,
      cardCap: 8,
      weekendAnchor: "saturday_lock",
    },
  );
  assert.match(html, /not<\/strong> when your card must be full/);
  assert.match(html, /including Sunday/);
  assert.doesNotMatch(html, /pool locks Saturday/i);
  assert.doesNotMatch(html, /pool still locks/i);
});

test("NBA Fast Break (non-multiplier) Saturday lock reminder still references pool lock", () => {
  const { html } = buildPickReminderEmail(
    "NBA Fast Break",
    "https://example.com/pools/2",
    "final",
    undefined,
    "saturday_lock",
  );
  assert.match(html, /pool locks <strong>Saturday at 6 PM ET<\/strong>/);
});