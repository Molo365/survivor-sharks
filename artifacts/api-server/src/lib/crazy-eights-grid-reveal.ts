import type { EspnGame } from "./espn";
import {
  nbaSaturdaySixPmLockActive,
  nbaWeekendPoolOpponentPickRevealed,
} from "./nba-slate-reveal";
import { nhlWeekendPoolOpponentPickRevealed } from "./nhl-slate-reveal";

export function crazyEightsGridPickRevealed(opts: {
  isOwnPick: boolean;
  sandboxMode: boolean;
  result: string | null;
  game: EspnGame | undefined;
  poolType?: string;
  nhlWeekendSlateIsos?: string[];
  nhlSaturdayEt?: string | null;
  nbaWeekendSlateIsos?: string[];
  nbaSaturdayEt?: string | null;
}): boolean {
  if (opts.isOwnPick) return true;
  if (opts.result != null && opts.result !== "pending") return true;
  if (opts.sandboxMode || !opts.game) return false;
  if (opts.nhlWeekendSlateIsos?.length) {
    return nhlWeekendPoolOpponentPickRevealed({
      pool: {
        sport: "nhl",
        poolType: opts.poolType ?? "crazy_8s",
        pickFrequency: "weekly",
        sandboxMode: opts.sandboxMode,
      },
      isOwnPick: false,
      result: opts.result,
      gameStartIso: opts.game.date,
      slateGameStartIsos: opts.nhlWeekendSlateIsos,
      saturdayEtFallback: opts.nhlSaturdayEt ?? null,
    });
  }
  if (opts.nbaWeekendSlateIsos?.length) {
    const isFastBreakMultiplier = opts.poolType === "fast_break_multiplier";
    // Multiplier: opponent picks reveal at tip-off only (late NBA lines; no Sat 6 PM bulk reveal).
    if (isFastBreakMultiplier) {
      return new Date(opts.game.date).getTime() <= Date.now();
    }
    if (nbaSaturdaySixPmLockActive(opts.nbaWeekendSlateIsos, undefined, opts.nbaSaturdayEt ?? null)) {
      return true;
    }
    return nbaWeekendPoolOpponentPickRevealed({
      pool: {
        sport: "nba",
        poolType: opts.poolType ?? "crazy_8s",
        sandboxMode: opts.sandboxMode,
      },
      isOwnPick: false,
      result: opts.result,
      gameStartIso: opts.game.date,
      slateGameStartIsos: opts.nbaWeekendSlateIsos,
      saturdayEtFallback: opts.nbaSaturdayEt ?? null,
    });
  }
  return new Date(opts.game.date).getTime() <= Date.now();
}