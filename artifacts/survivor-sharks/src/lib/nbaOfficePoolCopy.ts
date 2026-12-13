/** User-facing copy for NBA weekend office pools (ATS pick'em + Fast Break). */

import { NBA_WEEKEND_PICKS_OPEN_SENTENCE, PLATFORM_TUESDAY_OPENS_SENTENCE } from "./platformWeekCopy";

export const NBA_WEEKEND_SATURDAY_LOCK_SENTENCE =
  "The pool locks Saturday at 6:00 PM ET. Games that already started cannot be picked or changed.";

export const NBA_WEEKEND_REVEAL_SENTENCE =
  "At that same moment, everyone's picks and tiebreaker guesses for the weekend become visible.";

export const NBA_ATS_PER_GAME_LOCK_SENTENCE =
  "Each game locks five minutes before tip-off. You can add or change spread picks on any open game until that game's lock, whenever ESPN has posted the line (including Sunday).";

export const NBA_ATS_PER_GAME_REVEAL_SENTENCE =
  "Other players' spread picks on a game become visible when that game tips off. Tiebreaker guesses show after the weekend's last game tips off.";

export const NBA_WEEKEND_ATS_VISIBILITY_NOTICE =
  `Pick up to 12 games per weekend once ESPN posts the spread (your dirty dozen). ${NBA_ATS_PER_GAME_LOCK_SENTENCE} ${NBA_ATS_PER_GAME_REVEAL_SENTENCE}`;

export function nbaWeekendAtsLockAndVisibilityRules(): string[] {
  return [
    NBA_ATS_PER_GAME_LOCK_SENTENCE,
    NBA_WEEKEND_PICKS_OPEN_SENTENCE,
    PLATFORM_TUESDAY_OPENS_SENTENCE,
    NBA_ATS_PER_GAME_REVEAL_SENTENCE,
    "You need a posted spread only on the games you pick; the full Fri–Sun schedule stays visible all weekend.",
  ];
}