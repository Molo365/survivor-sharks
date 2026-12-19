import { z } from "zod";
import { useEffect, useMemo, useState, useRef } from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useCreatePool, PoolInputSport, getListPoolsQueryKey } from "@workspace/api-client-react";
import { useAuth } from "@/contexts/AuthContext";
import { useQuery } from "@tanstack/react-query";
import { useLocation, Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { NavBar } from "@/components/NavBar";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Trophy, RefreshCw, Target, ShieldCheck, Calendar, Clock, X, ListOrdered, Dice5, Zap, Repeat, Globe, Brackets } from "lucide-react";
import { cn } from "@/lib/utils";
import { poolSupportsDoubleElimination } from "@/lib/poolSurvivor";
import {
  WEEKLY_BONUS_RESERVE_WEEKS,
  deriveWeeklyBonusMinPlayers,
  resolveSeasonPrizePot,
  weeklyPayoutFromPercent,
} from "@/lib/weeklyBonusWizard";
import {
  WEEKLY_PICK_EM_PAYOUT_MODEL_OPTIONS,
  isNhlSeasonBudgetWeeklyBonusEligible,
  isWeeklyPickEmPayoutModelChoiceEligible,
  periodPotDollars,
  prizeExamplePot,
  type WeeklyPickEmPayoutModel,
} from "@/lib/weeklyPickEmPayoutModel";
import { NflWeeklyBonusPercentPreview } from "@/components/NflWeeklyBonusPercentPreview";
import { getNbaWeekendCreateOption, todayEtYmd } from "@/lib/nbaWeekendCreatePool";

// ── Sport cards ────────────────────────────────────────────────────────────────

type SportEntry = {
  id: PoolInputSport | "superleague";
  label: string;
  sublabel: string;
  logoImg: string;
  hidden?: boolean;
};

const SPORTS: ReadonlyArray<SportEntry> = [
  {
    id: PoolInputSport.mlb,
    label: "MLB",
    sublabel: "Baseball",
    logoImg: '/MLB-Logo.png',
  },
  {
    id: PoolInputSport.nfl,
    label: "NFL",
    sublabel: "Football",
    logoImg: '/NFL-Logo.png',
  },
  {
    id: PoolInputSport.nba,
    label: "NBA",
    sublabel: "Basketball",
    logoImg: '/NBA-Logo.png',
  },
  {
    id: PoolInputSport.nhl,
    label: "NHL",
    sublabel: "Hockey",
    logoImg: '/NHL-Logo.png',
  },
  {
    id: PoolInputSport.worldcup,
    label: "WC",
    sublabel: "World Cup",
    logoImg: '/WorldCup2026.png',
    hidden: true,
  },
  {
    id: PoolInputSport.mls,
    label: "MLS",
    sublabel: "Soccer",
    logoImg: '/MLS_Logo.png',
  },
  {
    id: PoolInputSport.superleague,
    label: "ESL",
    sublabel: "Super League",
    logoImg: '/European-SuperLeague.jpg',
  },
  {
    id: PoolInputSport.championsleague,
    label: "UCL",
    sublabel: "Champions League",
    logoImg: '/UEFA-Champions-League-Logo.png',
  },
];

type SportPoolStatus = "open" | "coming_soon" | "paused" | "season_over";

const SPORT_POOL_TYPES: Record<string, string[]> = {
  [PoolInputSport.mlb]: ["crazy_8s", "mlb_bracket"],
  [PoolInputSport.nfl]: ["season", "nfl_division_predictor", "nfl_confidence", "nfl_confidence_weekly", "pickem_season", "nfl_bracket"],
  [PoolInputSport.nba]: ["season", "nba_ats", "crazy_8s", "fast_break_multiplier"],
  [PoolInputSport.nhl]: ["season", "pickem", "crazy_8s", "nhl_division_predictor"],
  [PoolInputSport.worldcup]: ["pickem"],
  mls: ["pickem"],
  superleague: ["season", "pickem"],
  [PoolInputSport.championsleague]: ["pickem"],
};

const POOL_TYPES = [
  {
    id: "mlb_bracket" as const,
    label: "Postseason Bracket Challenge",
    icon: Brackets,
    tagline: "Pick All 11 Series Up Front",
    description: "Predict every MLB postseason series winner and length, from Wild Card through the World Series.\nPick the winner: 1 pt (Wild Card) → 2 pts (Division Series) → 3 pts (League Championship) → 4 pts (World Series) (max 22 winner points)\nPick the series length too: +1 bonus point per series (max 11 bonus points)\nMax possible score: 33 points",
    badge: "MLB",
    badgeClass: "bg-red-500/20 text-red-300 border-red-500/30",
    cardClass: "border-red-500/60 bg-[linear-gradient(145deg,rgba(239,68,68,0.08)_0%,transparent_100%)]",
  },
  {
    id: "nfl_bracket" as const,
    label: "NFL Playoff Bracket Challenge",
    icon: Brackets,
    tagline: "Pick All 13 Playoff Games Up Front",
    description: "Predict every NFL playoff winner from Wild Card through the Super Bowl.\nPoints by round: 1 pt (Wild Card) → 2 pts (Divisional) → 3 pts (Conference) → 4 pts (Super Bowl).\nDivisional matchups follow NFL reseeding from your Wild Card picks. Max score: 24 points.",
    badge: "NFL",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
    cardClass: "border-emerald-500/60 bg-[linear-gradient(145deg,rgba(16,185,129,0.08)_0%,transparent_100%)]",
  },
  {
    id: "season" as const,
    label: "Survivor Season",
    icon: Trophy,
    tagline: "Last One Standing Wins",
    description:
      "Pick one NHL team from Saturday's slate each week. You can't reuse a team all season. You get 3 strikes before you're eliminated — last survivor standing wins the pot.",
    badge: "",
    badgeClass: "bg-amber-500/20 text-amber-300 border-amber-500/30",
    cardClass: "border-amber-500/60 bg-[linear-gradient(145deg,rgba(245,158,11,0.10)_0%,transparent_100%)]",
  },
  {
    id: "weekly" as const,
    label: "Weekly",
    icon: RefreshCw,
    tagline: "Fresh Start Every Week",
    description:
      "Each week is its own mini-survivor contest. Eliminated players reset and rejoin next week.",
    badge: "Casual",
    badgeClass: "bg-accent/20 text-accent border-accent/30",
    cardClass: "border-accent/60 bg-[linear-gradient(145deg,rgba(0,200,150,0.05)_0%,transparent_100%)]",
  },
  {
    id: "nba_ats" as const,
    label: "Weekend Pick-Ems",
    icon: Zap,
    tagline: "Dirty Dozen. Against The Spread.",
    description:
      "Pick up to 12 Friday–Sunday NBA games to cover the spread when ESPN posts lines. Most covers wins the week.",
    badge: "ATS",
    badgeClass: "bg-orange-500/20 text-orange-400 border-orange-500/30",
    cardClass: "border-orange-500/60 bg-[linear-gradient(145deg,rgba(234,88,12,0.08)_0%,transparent_100%)]",
  },
  {
    id: "fast_break_multiplier" as const,
    label: "Fast Break Multiplier",
    icon: Dice5,
    tagline: "Confidence × Odds",
    description:
      "Same as Fast Break: pick 8 NBA weekend games, rank confidence 1–8. Correct picks score confidence × locked decimal moneyline (ESPN). Highest total wins; exact ties split the prize.",
    badge: "× Odds",
    badgeClass: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/35",
    cardClass: "border-fuchsia-500/60 bg-[linear-gradient(145deg,rgba(217,70,239,0.08)_0%,transparent_100%)]",
  },
  {
    id: "pickem" as const,
    label: "Pick-Ems",
    icon: Target,
    tagline: "Pick Every Game, Every Day",
    description:
      "Pick the winner of every soccer match. Whoever has the most correct picks wins.",
    badge: "",
    badgeClass: "bg-green-500/20 text-green-400 border-green-500/30",
    cardClass:
      "border-green-500/30 bg-[linear-gradient(145deg,rgba(34,197,94,0.05)_0%,transparent_100%)]",
  },
  {
    id: "group_stage_predictor" as const,
    label: "Group Stage Predictor",
    icon: ListOrdered,
    tagline: "Predict Every Group, Every Position",
    description:
      "Rank all 4 teams in each World Cup group from 1st to 4th. Compete to nail the final group standings.",
    badge: "WC 2026",
    badgeClass: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30",
    cardClass:
      "border-yellow-500/30 bg-[linear-gradient(145deg,rgba(234,179,8,0.06)_0%,transparent_100%)]",
  },
  {
    id: "wc_bracket" as const,
    label: "Round of 32 Bracket",
    icon: Globe,
    tagline: "Pick the Winner of Every R32 Match",
    description:
      "Pick the winner of all 16 Round of 32 matches. Each game locks individually at kickoff — most correct picks wins.",
    badge: "WC 2026",
    badgeClass: "bg-green-500/20 text-green-400 border-green-500/30",
    cardClass:
      "border-green-500/30 bg-[linear-gradient(145deg,rgba(34,197,94,0.06)_0%,transparent_100%)]",
  },
  {
    id: "nhl_division_predictor" as const,
    label: "NHL Division Predictor",
    icon: ListOrdered,
    tagline: "Rank Every Team in Every Division",
    description:
      "Rank all 8 teams in the Atlantic, Metropolitan, Central, and Pacific divisions. Exact position earns 3 points; one position away earns 1 point. Max score: 96.",
    badge: "NHL",
    badgeClass: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30",
    cardClass:
      "border-yellow-500/30 bg-[linear-gradient(145deg,rgba(234,179,8,0.06)_0%,transparent_100%)]",
  },
  {
    id: "nfl_division_predictor" as const,
    label: "Division Predictor",
    icon: ListOrdered,
    tagline: "Rank Every Team in Every Division",
    description:
      "Predict the final standings of all 8 NFL divisions. 3 pts for exact position, 1 pt for getting a team's top-2 finish right. Max 96 pts — highest score wins.",
    badge: "NFL",
    badgeClass: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30",
    cardClass:
      "border-yellow-500/30 bg-[linear-gradient(145deg,rgba(234,179,8,0.06)_0%,transparent_100%)]",
  },
  {
    id: "nfl_confidence" as const,
    label: "Confidence Picks — Season",
    icon: Zap,
    tagline: "18 Weeks. Points Stack. Season Champion.",
    description:
      "Pick every game every week. Assign confidence points 1 through N (where N equals the number of games that week). Points accumulate all 18 weeks. Season champion wins the pot. Straight-up winners only.",
    badge: "NFL",
    badgeClass: "bg-purple-500/20 text-purple-400 border-purple-500/30",
    cardClass:
      "border-purple-500/60 bg-[linear-gradient(145deg,rgba(168,85,247,0.08)_0%,transparent_100%)]",
  },
  {
    id: "nfl_confidence_weekly" as const,
    label: "Confidence Picks — Weekly",
    icon: Zap,
    tagline: "Pick Every Game. Win The Week.",
    description:
      "Pick every game on the weekly NFL slate. Assign confidence points 1 through N (where N equals the number of games that week). Highest weekly total wins. Fresh start every week. Straight-up winners only.",
    badge: "NFL",
    badgeClass: "bg-purple-500/20 text-purple-400 border-purple-500/30",
    cardClass:
      "border-purple-500/60 bg-[linear-gradient(145deg,rgba(168,85,247,0.08)_0%,transparent_100%)]",
  },
  {
    id: "pickem_season" as const,
    label: "NFL Pick-Ems Season",
    icon: Target,
    tagline: "Straight-Up or Spread · Season Champion.",
    description:
      "Pick every NFL game each week — most correct at season’s end wins. At setup you choose straight-up winners (ties push) or against the spread (ESPN lines, cover = correct). Week 18 tiebreaker.",
    badge: "NFL",
    badgeClass: "bg-green-500/20 text-green-400 border-green-500/30",
    cardClass:
      "border-green-500/60 bg-[linear-gradient(145deg,rgba(34,197,94,0.08)_0%,transparent_100%)]",
  },
  {
    id: "crazy_8s" as const,
    label: "High Heat",
    icon: Dice5,
    tagline: "Pick & Rank · Up to 8 Games",
    description:
      "Pick up to 8 games from the slate, choose a winner for each, and assign confidence points. Highest total wins. Minimum 4 games required to play. NHL version uses the weekend (Sat+Sun) slate.",
    badge: "MLB/NHL",
    badgeClass: "bg-purple-500/20 text-purple-400 border-purple-500/30",
    cardClass:
      "border-purple-500/60 bg-[linear-gradient(145deg,rgba(168,85,247,0.08)_0%,transparent_100%)]",
  },
] as const;

// ── Prize helpers ──────────────────────────────────────────────────────────────

const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];

// ── Step header (progressive-unlock wizard) ──────────────────────────────────────

function StepHeader({
  n,
  title,
  complete,
  onEdit,
}: {
  n: number;
  title: string;
  complete?: boolean;
  onEdit?: () => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 font-bebas text-lg leading-none",
          complete ? "border-primary bg-primary text-primary-foreground" : "border-primary/60 text-primary",
        )}
      >
        {complete ? "✓" : n}
      </div>
      <h2 className="flex-1 font-bebas text-xl tracking-wide text-foreground">{title}</h2>
      {complete && onEdit && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onEdit}
          className="h-8 text-sm text-primary/70 hover:text-primary"
          data-testid={`button-edit-step-${n}`}
        >
          Edit
        </Button>
      )}
    </div>
  );
}

// ── Form schema ────────────────────────────────────────────────────────────────

const formSchema = z.object({
  name: z.string().min(3, "Pool name must be at least 3 characters").max(50),
  sport: z.nativeEnum(PoolInputSport),
  poolType: z.enum(["season", "weekly", "pickem", "group_stage_predictor", "nfl_division_predictor", "nhl_division_predictor", "dirty_dozen", "crazy_8s", "fast_break_multiplier", "nfl_confidence", "nfl_confidence_weekly", "pickem_season", "wc_bracket", "mlb_bracket", "nfl_bracket", "nba_ats"]).default("season"),
  pickFrequency: z.enum(["weekly", "daily"]).default("weekly"),
  doubleElimination: z.boolean().default(false),
  isRecurring: z.boolean().optional(),
  sandboxMode: z.boolean().default(false),
  isPreseason: z.boolean().default(false),
  pickemScoringMode: z.enum(["straight", "ats"]).default("straight"),
  description: z.string().max(500).optional(),
  maxEntries: z.coerce.number().min(1).optional().or(z.literal("").transform(() => undefined)),
  entryFee: z.coerce.number().min(0).optional().or(z.literal("").transform(() => undefined)),
  weeklyBonusEnabled: z.boolean().default(false),
  weeklyBonusPercent: z.coerce.number().min(0).max(100).optional().or(z.literal("").transform(() => undefined)),
  weeklyBonusAmount: z.coerce.number().positive().optional().or(z.literal("").transform(() => undefined)),
  weeklyBonusMinPlayers: z.coerce.number().int().min(1).optional().or(z.literal("").transform(() => undefined)),
  weeklyPickEmPayoutModel: z.enum(["period_pot", "season_budget"]).default("period_pot"),
  season: z.coerce.number().min(2000).max(2100).default(new Date().getFullYear()),
  startWeek: z.coerce.number().int().min(1).max(18).optional(),
  initialPeriodStart: z.string().optional(),
});

function formNumber(value: unknown): number | null {
  if (value === "" || value === undefined || value === null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

type CreatePoolFormValues = z.infer<typeof formSchema>;

function NhlWeeklyBonusPreview({
  control,
  examplePlayerCount,
  unlimitedMaxEntries,
}: {
  control: Control<CreatePoolFormValues>;
  examplePlayerCount: number;
  unlimitedMaxEntries: boolean;
}) {
  const entryFeeRaw = useWatch({ control, name: "entryFee" });
  const amountRaw = useWatch({ control, name: "weeklyBonusAmount" });
  const minPlayersRaw = useWatch({ control, name: "weeklyBonusMinPlayers" });
  const entryFee = formNumber(entryFeeRaw) ?? 0;
  const amount = formNumber(amountRaw);
  const minPlayers = formNumber(minPlayersRaw);
  const fee = Math.round(entryFee);
  const reserved = amount != null && amount > 0 ? amount * WEEKLY_BONUS_RESERVE_WEEKS : null;
  const minCount = minPlayers != null && minPlayers > 0 ? minPlayers : 0;
  const exampleCount = Math.max(minCount, examplePlayerCount);

  const seasonAtMin =
    fee > 0 && amount != null && amount > 0 && minCount > 0
      ? resolveSeasonPrizePot({
          entryFee: fee,
          memberCount: minCount,
          weeklyBonusEnabled: true,
          weeklyBonusAmount: amount,
          weeklyThresholdMet: true,
        })
      : null;
  const seasonAtExample =
    fee > 0 && amount != null && amount > 0 && exampleCount > minCount
      ? resolveSeasonPrizePot({
          entryFee: fee,
          memberCount: exampleCount,
          weeklyBonusEnabled: true,
          weeklyBonusAmount: amount,
          weeklyThresholdMet: true,
        })
      : null;

  return (
    <div className="rounded-lg border border-border/40 bg-background/40 p-4 space-y-2" data-testid="weekly-bonus-preview">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Weekly bonus preview</p>
      {fee > 0 && amount != null && amount > 0 && minCount > 0 && reserved != null && seasonAtMin ? (
        <>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Each week pays up to{" "}
            <span className="font-semibold text-foreground">${amount.toFixed(2)}</span> to winners once at least{" "}
            <span className="font-semibold text-foreground">{minCount}</span> players have joined. That weekly amount
            stays the same even if more people join later.
          </p>
          <div className="space-y-1.5 text-sm border-t border-border/30 pt-2">
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Set aside for {WEEKLY_BONUS_RESERVE_WEEKS} weekly prizes</span>
              <span className="font-semibold text-foreground">${reserved.toFixed(2)}</span>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-border/30 pt-1.5">
              <span className="text-muted-foreground">
                End-of-season pile at minimum ({minCount} × ${fee})
              </span>
              <span
                className={cn(
                  "font-semibold",
                  seasonAtMin.seasonPot < 0 ? "text-destructive" : "text-green-400",
                )}
              >
                ${seasonAtMin.seasonPot.toFixed(2)}
              </span>
            </div>
            {(unlimitedMaxEntries || seasonAtExample) && exampleCount > minCount && seasonAtExample && (
              <div className="flex items-center justify-between gap-4 rounded-md bg-muted/20 px-2 py-1.5 -mx-2">
                <span className="text-muted-foreground">
                  {unlimitedMaxEntries ? `Example if ${exampleCount} join` : `If ${exampleCount} join`} ({exampleCount}{" "}
                  × ${fee})
                </span>
                <span
                  className={cn(
                    "font-semibold",
                    seasonAtExample.seasonPot < 0 ? "text-destructive" : "text-green-400",
                  )}
                >
                  ${seasonAtExample.seasonPot.toFixed(2)}
                </span>
              </div>
            )}
          </div>
          {unlimitedMaxEntries && exampleCount > minCount && (
            <p className="text-[11px] leading-relaxed text-muted-foreground/80">
              Max entries is unlimited—every extra player adds ${fee} to the end-of-season pile (weekly prizes stay $
              {amount.toFixed(2)} per week).
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-muted-foreground/80">
            Minimum players = ceil(({WEEKLY_BONUS_RESERVE_WEEKS} × weekly prize) ÷ entry fee). Bigger weekly prizes
            need more people before weekly payouts turn on.
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Enter entry fee and weekly prize amount to calculate how many players must join before weekly payouts activate.
        </p>
      )}
    </div>
  );
}

function PeriodPotPreview({
  entryFee,
  examplePlayerCount,
}: {
  entryFee: number;
  examplePlayerCount: number;
}) {
  const fee = Math.round(entryFee);
  const pot = fee > 0 ? periodPotDollars(fee, examplePlayerCount) : null;
  const demoFee = 10;
  const demoPlayers = 5;
  const demoPot = periodPotDollars(demoFee, demoPlayers);
  return (
    <div
      className="rounded-lg border border-border/40 bg-background/40 p-4 space-y-3"
      data-testid="period-pot-preview"
    >
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Example: this week&apos;s money
      </p>
      <div className="rounded-md bg-muted/20 border border-border/30 px-3 py-2.5 space-y-1">
        <p className="text-sm text-foreground leading-relaxed">
          <span className="font-semibold">Quick example:</span>{" "}
          {demoPlayers} friends each pay{" "}
          <span className="font-semibold text-primary">${demoFee}</span>. That week there is{" "}
          <span className="font-semibold text-green-400">${demoPot}</span> to split with winners.
        </p>
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          When the week ends, pay the winners from that ${demoPot}. Next week everyone pays again and you get a
          new pile—yesterday&apos;s money is already handled.
        </p>
      </div>
      {fee > 0 && pot != null ? (
        <>
          <p className="text-sm text-muted-foreground leading-relaxed">
            <span className="font-semibold text-foreground">Your pool:</span>{" "}
            <span className="font-semibold text-foreground">{examplePlayerCount}</span> players ×{" "}
            <span className="font-semibold text-foreground">${fee}</span> each ={" "}
            <span className="font-semibold text-green-400">${pot}</span> for this week (before your organizer
            share on the next steps).
          </p>
          <p className="text-[11px] leading-relaxed text-muted-foreground/80">
            The prize % you pick next only applies to this week&apos;s pile—not money from other weeks.
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Enter an entry fee above and we&apos;ll show the same math with your numbers.
        </p>
      )}
    </div>
  );
}

function getMlbWeekOption(offsetWeeks: number) {
  const todayEt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const today = new Date(`${todayEt}T12:00:00Z`);
  const mondayOffset = (today.getUTCDay() + 6) % 7;
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - mondayOffset + offsetWeeks * 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const label = (date: Date) => new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(date);
  return {
    start: start.toISOString().slice(0, 10),
    label: `${label(start)}–${label(end)}`,
  };
}

function nbaAtsPicksOpenTuesday(fridayYmd: string): string {
  const friday = new Date(`${fridayYmd}T12:00:00Z`);
  const dow = friday.getUTCDay();
  const daysToMonday = dow === 1 ? 0 : dow === 0 ? 6 : dow - 1;
  const monday = new Date(friday);
  monday.setUTCDate(monday.getUTCDate() - daysToMonday);
  const tuesday = new Date(monday);
  tuesday.setUTCDate(tuesday.getUTCDate() + 1);
  return tuesday.toISOString().slice(0, 10);
}

function getSuperLeaguePeriodOption(offsetPeriods: number) {
  const todayEt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const today = new Date(`${todayEt}T12:00:00Z`);
  const daysSinceFriday = (today.getUTCDay() + 2) % 7;
  const daysToFriday = daysSinceFriday <= 3 ? -daysSinceFriday : 7 - daysSinceFriday;
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() + daysToFriday + offsetPeriods * 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 3);
  const label = (date: Date) => new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
  }).format(date);
  return { start: start.toISOString().slice(0, 10), label: `${label(start)}–${label(end)}` };
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function CreatePool() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const createPool = useCreatePool();
  const { user, isLoading: authLoading } = useAuth();
  const { data: config, isLoading: configLoading } = useQuery({
    queryKey: ["config"],
    queryFn: async () => {
      const res = await fetch("/api/config");
      return res.json() as Promise<{ poolCreationOpen: boolean }>;
    },
    staleTime: 5 * 60 * 1000,
  });

  const {
    data: sportPoolStatuses,
    isError: sportPoolStatusesError,
    isFetching: sportPoolStatusesFetching,
  } = useQuery({
    queryKey: ["sport-pool-status"],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const res = await fetch("/api/sport-pool-status", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Failed to load sport pool statuses");
      return res.json() as Promise<Record<string, SportPoolStatus>>;
    },
    enabled: !authLoading,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  // Prize structure managed outside react-hook-form (dynamic list)
  const [prizes, setPrizes] = useState<Array<{ amount: string }>>([{ amount: "100" }]);
  const [commissionerCut, setCommissionerCut] = useState(0);
  const [showCommissionerCut, setShowCommissionerCut] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<"winner" | "top2" | "top3" | "custom">("winner");
  const [prizeStep, setPrizeStep] = useState<1 | 2 | 3>(1);

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      sport: undefined,
      poolType: undefined,
      pickFrequency: "weekly",
      description: "",
      weeklyBonusEnabled: false,
      weeklyPickEmPayoutModel: "period_pot",
      pickemScoringMode: "straight",
      season: new Date().getFullYear(),
    },
  });

  const selectedSport = form.watch("sport");
  const selectedType = form.watch("poolType");
  const showDoubleEliminationOption = Boolean(
    selectedSport && selectedType && poolSupportsDoubleElimination(selectedSport, selectedType),
  );
  const watchedName = form.watch("name");
  const watchedEntryFee = form.watch("entryFee");
  const watchedWeeklyBonusEnabled = form.watch("weeklyBonusEnabled");
  const watchedWeeklyBonusPercent = useWatch({ control: form.control, name: "weeklyBonusPercent" });
  const watchedWeeklyBonusAmount = useWatch({ control: form.control, name: "weeklyBonusAmount" });
  const watchedWeeklyBonusMinPlayers = useWatch({ control: form.control, name: "weeklyBonusMinPlayers" });
  const watchedMaxEntries = form.watch("maxEntries");
  const watchedFreq = form.watch("pickFrequency");
  const watchedStartWeek = form.watch("startWeek");
  const watchedSeason = form.watch("season");
  const watchedPreseason = form.watch("isPreseason");
  const watchedIsRecurring = form.watch("isRecurring");
  const watchedWeeklyPickEmPayoutModel = form.watch("weeklyPickEmPayoutModel");
  const isPayoutModelChoiceEligible = isWeeklyPickEmPayoutModelChoiceEligible({
    sport: selectedSport,
    poolType: selectedType,
    pickFrequency: watchedFreq,
    isRecurring: watchedIsRecurring,
  });
  const effectiveWeeklyPickEmPayoutModel: WeeklyPickEmPayoutModel = isPayoutModelChoiceEligible
    ? (watchedWeeklyPickEmPayoutModel ?? "period_pot")
    : "period_pot";
  const isNhlSeasonBudgetWeeklyBonus = isNhlSeasonBudgetWeeklyBonusEligible({
    sport: selectedSport,
    poolType: selectedType,
    pickFrequency: watchedFreq,
    isRecurring: watchedIsRecurring,
    payoutModel: effectiveWeeklyPickEmPayoutModel,
  });
  const isNflSeasonWeeklyBonus =
    selectedSport === PoolInputSport.nfl &&
    (selectedType === "pickem_season" || selectedType === "nfl_confidence");
  const isWeeklyBonusEligible = isNflSeasonWeeklyBonus || isNhlSeasonBudgetWeeklyBonus;
  const weeklyBonusAmount = formNumber(watchedWeeklyBonusAmount) ?? 0;
  const weeklyBonusMinPlayers = formNumber(watchedWeeklyBonusMinPlayers) ?? 0;
  const weeklyBonusWeeks = WEEKLY_BONUS_RESERVE_WEEKS;
  const weeklyBonusReserved = weeklyBonusAmount * weeklyBonusWeeks;
  const weeklyBonusThresholdPot = (Number(watchedEntryFee) || 0) * weeklyBonusMinPlayers;
  const weeklyBonusSeasonEndRemaining = weeklyBonusThresholdPot - weeklyBonusReserved;
  const mlbThisWeek = useMemo(() => getMlbWeekOption(0), []);
  const mlbNextWeek = useMemo(() => getMlbWeekOption(1), []);
  const superLeagueThisPeriod = useMemo(() => getSuperLeaguePeriodOption(0), []);
  const superLeagueNextPeriod = useMemo(() => getSuperLeaguePeriodOption(1), []);
  const isMlbWeeklyPickem = selectedSport === PoolInputSport.mlb && selectedType === "pickem" && watchedFreq === "weekly";
  const isMlbWeeklyHighHeat = selectedSport === PoolInputSport.mlb && selectedType === "crazy_8s" && watchedFreq === "weekly";
  const isMlbWeeklyStartable = isMlbWeeklyPickem || isMlbWeeklyHighHeat;
  const isMlsWeeklyPickem = selectedSport === PoolInputSport.mls && selectedType === "pickem" && watchedFreq === "weekly";
  const isSuperLeagueWeeklyPickem = selectedSport === PoolInputSport.superleague && selectedType === "pickem" && watchedFreq === "weekly";
  const isNbaAtsPool = selectedSport === PoolInputSport.nba && selectedType === "nba_ats";
  const isNbaWeekendOfficePool = selectedSport === PoolInputSport.nba && (
    selectedType === "nba_ats"
    || selectedType === "crazy_8s"
    || selectedType === "fast_break_multiplier"
  );
  const nbaWeekendTodayEt = todayEtYmd();
  const nbaUpcomingWeekend = useMemo(
    () => getNbaWeekendCreateOption(nbaWeekendTodayEt, 0),
    [nbaWeekendTodayEt],
  );
  const isStartPeriodPool = isMlbWeeklyStartable || isMlsWeeklyPickem || isSuperLeagueWeeklyPickem || isNbaWeekendOfficePool;
  const thisPeriod = isNbaWeekendOfficePool
    ? nbaUpcomingWeekend
    : isSuperLeagueWeeklyPickem
      ? superLeagueThisPeriod
      : mlbThisWeek;
  const nextPeriod = isSuperLeagueWeeklyPickem
    ? superLeagueNextPeriod
    : mlbNextWeek;

  useEffect(() => {
    if (isNbaWeekendOfficePool) {
      form.setValue("initialPeriodStart", thisPeriod.start);
    } else if (isStartPeriodPool && !form.getValues("initialPeriodStart")) {
      form.setValue("initialPeriodStart", thisPeriod.start);
    }
    if (!isStartPeriodPool) form.setValue("initialPeriodStart", undefined);
  }, [isStartPeriodPool, isNbaWeekendOfficePool, thisPeriod.start]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isPayoutModelChoiceEligible && form.getValues("weeklyPickEmPayoutModel") !== "period_pot") {
      form.setValue("weeklyPickEmPayoutModel", "period_pot");
    }
  }, [form, isPayoutModelChoiceEligible]);

  useEffect(() => {
    if (effectiveWeeklyPickEmPayoutModel === "period_pot" && form.getValues("weeklyBonusEnabled")) {
      form.setValue("weeklyBonusEnabled", false);
      form.setValue("weeklyBonusAmount", undefined);
      form.setValue("weeklyBonusMinPlayers", undefined);
    }
  }, [form, effectiveWeeklyPickEmPayoutModel]);

  useEffect(() => {
    if (!isWeeklyBonusEligible && form.getValues("weeklyBonusEnabled")) {
      form.setValue("weeklyBonusEnabled", false);
      form.setValue("weeklyBonusAmount", undefined);
      form.setValue("weeklyBonusMinPlayers", undefined);
    }
  }, [form, isWeeklyBonusEligible]);

  useEffect(() => {
    if (!isNhlSeasonBudgetWeeklyBonus || watchedWeeklyBonusEnabled !== true) return;
    const fee = formNumber(watchedEntryFee) ?? 0;
    const weekly = formNumber(watchedWeeklyBonusAmount) ?? 0;
    if (fee <= 0 || weekly <= 0) return;
    const derived = deriveWeeklyBonusMinPlayers(fee, weekly, weeklyBonusWeeks);
    if (formNumber(form.getValues("weeklyBonusMinPlayers")) !== derived) {
      form.setValue("weeklyBonusMinPlayers", derived, { shouldValidate: true });
    }
  }, [
    form,
    isNhlSeasonBudgetWeeklyBonus,
    watchedWeeklyBonusEnabled,
    watchedEntryFee,
    watchedWeeklyBonusAmount,
    weeklyBonusWeeks,
  ]);

  useEffect(() => {
    if (!isNflSeasonWeeklyBonus || watchedWeeklyBonusEnabled !== true) return;
    const fee = formNumber(watchedEntryFee) ?? 0;
    const pct = formNumber(watchedWeeklyBonusPercent) ?? 0;
    if (fee <= 0 || pct <= 0) return;
    const weekly = weeklyPayoutFromPercent(fee, pct);
    const derived = deriveWeeklyBonusMinPlayers(fee, weekly, weeklyBonusWeeks);
    if (formNumber(form.getValues("weeklyBonusAmount")) !== weekly) {
      form.setValue("weeklyBonusAmount", weekly, { shouldValidate: true });
    }
    if (formNumber(form.getValues("weeklyBonusMinPlayers")) !== derived) {
      form.setValue("weeklyBonusMinPlayers", derived, { shouldValidate: true });
    }
  }, [
    form,
    isNflSeasonWeeklyBonus,
    watchedWeeklyBonusEnabled,
    watchedEntryFee,
    watchedWeeklyBonusPercent,
    weeklyBonusWeeks,
  ]);

  useEffect(() => {
    if (selectedSport === PoolInputSport.nhl && watchedPreseason) {
      form.setValue("isPreseason", false);
    }
  }, [form, selectedSport, watchedPreseason]);

  const availableTypes = SPORT_POOL_TYPES[selectedSport] ?? ["season", "weekly", "pickem"];
  const watchedSandboxMode = form.watch("sandboxMode");
  const isAdminUser = user?.role === "admin";

  const { data: nflNdpLockState } = useQuery({
    queryKey: ["nfl-ndp-lock", watchedSeason ?? new Date().getFullYear()],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const season = watchedSeason ?? new Date().getFullYear();
      const res = await fetch(`/api/nfl/ndp-lock?season=${season}`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { locked: false } as { locked: boolean };
      return res.json() as Promise<{ locked: boolean }>;
    },
    enabled: selectedSport === PoolInputSport.nfl,
    staleTime: 5 * 60 * 1000,
  });

  const { data: nhlNdpLockState } = useQuery({
    queryKey: ["nhl-ndp-lock", watchedSeason ?? new Date().getFullYear()],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const season = watchedSeason ?? new Date().getFullYear();
      const res = await fetch(`/api/nhl/ndp-lock?season=${season}`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { locked: false } as { locked: boolean };
      return res.json() as Promise<{ locked: boolean }>;
    },
    enabled: selectedSport === PoolInputSport.nhl,
    staleTime: 5 * 60 * 1000,
  });

  const isDivisionPredictorLockedForCreate = (typeId: string) => {
    if (isAdminUser && watchedSandboxMode) return false;
    if (selectedSport === PoolInputSport.nfl && typeId === "nfl_division_predictor") {
      return nflNdpLockState?.locked === true;
    }
    if (selectedSport === PoolInputSport.nhl && typeId === "nhl_division_predictor") {
      return nhlNdpLockState?.locked === true;
    }
    return false;
  };

  const creatablePoolTypes = useMemo(() => {
    let types = [...availableTypes];
    if (
      selectedSport === PoolInputSport.nfl &&
      nflNdpLockState?.locked &&
      !(isAdminUser && watchedSandboxMode)
    ) {
      types = types.filter((t) => t !== "nfl_division_predictor");
    }
    if (
      selectedSport === PoolInputSport.nhl &&
      nhlNdpLockState?.locked &&
      !(isAdminUser && watchedSandboxMode)
    ) {
      types = types.filter((t) => t !== "nhl_division_predictor");
    }
    return types;
  }, [
    availableTypes,
    selectedSport,
    nflNdpLockState?.locked,
    nhlNdpLockState?.locked,
    isAdminUser,
    watchedSandboxMode,
  ]);

  // ── Progressive-unlock wizard state ──────────────────────────────────────────
  const [step3Confirmed, setStep3Confirmed] = useState(false);
  const [step4Confirmed, setStep4Confirmed] = useState(false);
  // When the user clicks "Edit" on a completed step we jump back to it, overriding
  // the naturally-derived active step until they finish editing.
  const [editStep, setEditStep] = useState<number | null>(1);
  const step1Ref = useRef<HTMLDivElement>(null);
  const step2Ref = useRef<HTMLDivElement>(null);
  const step3Ref = useRef<HTMLDivElement>(null);
  const step4Ref = useRef<HTMLDivElement>(null);
  const step5Ref = useRef<HTMLDivElement>(null);
  const step6Ref = useRef<HTMLDivElement>(null);
  const isFirstRender = useRef(true);
  const isMounted = useRef(false);

  // NFL starting-week types — four live season types that honour a startWeek (sandbox excluded)
  const NFL_START_WEEK_TYPES = new Set(["season", "nfl_confidence", "nfl_confidence_weekly", "pickem_season"]);
  const isNflStartWeekPool = selectedSport === PoolInputSport.nfl &&
    NFL_START_WEEK_TYPES.has(selectedType ?? "") &&
    !form.watch("sandboxMode");

  // Fetch real current NFL week from ESPN when the user picks a relevant NFL pool type
  const { data: nflWeekData } = useQuery({
    queryKey: ["nfl-current-week"],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const res = await fetch("/api/nfl/current-week", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { week: 1 } as { week: number };
      return res.json() as Promise<{ week: number }>;
    },
    enabled: isNflStartWeekPool,
    staleTime: 5 * 60 * 1000,
  });

  // Pre-fill startWeek when the ESPN result arrives and the field is still unset
  useEffect(() => {
    if (isNflStartWeekPool && nflWeekData?.week && !form.getValues("startWeek")) {
      form.setValue("startWeek", nflWeekData.week);
    }
  }, [isNflStartWeekPool, nflWeekData]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset startWeek whenever the pool type or sport changes to a non-NFL type
  useEffect(() => {
    if (!isNflStartWeekPool) {
      form.setValue("startWeek", undefined);
    }
  }, [isNflStartWeekPool]); // eslint-disable-line react-hooks/exhaustive-deps

  // MLB Crazy 8's availability check — fetches today's game count before showing Create button
  const isMlbCrazyEights = selectedType === "crazy_8s" && selectedSport === PoolInputSport.mlb;
  const { data: mlbCheck, isLoading: mlbCheckLoading } = useQuery({
    queryKey: ["crazy-eights-mlb-check"],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const res = await fetch("/api/pools/crazy-eights-mlb-check", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { count: 0, sufficient: true } as { count: number; sufficient: boolean };
      return res.json() as Promise<{ count: number; sufficient: boolean }>;
    },
    enabled: isMlbCrazyEights && !(isAdminUser && watchedSandboxMode),
    staleTime: 2 * 60 * 1000,
  });

  const mlbHighHeatBlockedByLiveSlate =
    isMlbCrazyEights
    && !(isAdminUser && watchedSandboxMode)
    && !mlbCheckLoading
    && mlbCheck
    && !mlbCheck.sufficient;

  // Weekly slate game-count check for non-MLB pool types that pick from a weekly/weekend slate.
  // MLB crazy_8s is handled separately via mlbCheck above.
  const isWeeklySlatePool = !isMlbCrazyEights && (() => {
    if (!selectedSport || !selectedType) return false;
    if (selectedSport === PoolInputSport.nfl && (
      selectedType === "nfl_confidence" || selectedType === "nfl_confidence_weekly" || selectedType === "pickem_season"
    )) return true;
    if (selectedSport === PoolInputSport.nhl && (selectedType === "pickem" || selectedType === "crazy_8s")) return true;
    if (
      selectedSport === PoolInputSport.nba
      && (selectedType === "nba_ats" || selectedType === "crazy_8s" || selectedType === "fast_break_multiplier")
    ) return true;
    if (selectedSport === PoolInputSport.mls && selectedType === "pickem") return true;
    if (selectedSport === PoolInputSport.superleague && selectedType === "pickem") return true;
    if (selectedSport === PoolInputSport.championsleague && selectedType === "pickem") return true;
    return false;
  })();

  const slateCountQueryParams = (() => {
    if (!isWeeklySlatePool) return null;
    if (selectedSport === PoolInputSport.nfl) {
      // Use the explicit startWeek if set, otherwise fall back to the current NFL week
      const week = watchedStartWeek ?? nflWeekData?.week ?? 1;
      const season = watchedSeason ?? new Date().getFullYear();
      return `sport=nfl&week=${week}&season=${season}`;
    }
    if (selectedSport === PoolInputSport.nhl) return `sport=nhl&preseason=${watchedPreseason}`;
    if (selectedSport === PoolInputSport.nba) return "sport=nba";
    if (selectedSport === PoolInputSport.mls) return "sport=mls";
    if (selectedSport === PoolInputSport.superleague) return "sport=superleague";
    if (selectedSport === PoolInputSport.championsleague) return "sport=championsleague";
    return null;
  })();

  const { data: slateCountData, isLoading: slateCountLoading } = useQuery({
    queryKey: ["weekly-slate-count", slateCountQueryParams],
    queryFn: async () => {
      const token = localStorage.getItem("auth_token");
      const res = await fetch(`/api/pools/weekly-slate-count?${slateCountQueryParams}`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) return { count: -1 } as { count: number };
      return res.json() as Promise<{ count: number }>;
    },
    enabled: isWeeklySlatePool && slateCountQueryParams !== null,
    staleTime: 5 * 60 * 1000,
  });

  // When sport changes: enforce valid pool type and set sensible defaults
  useEffect(() => {
    if (!selectedSport) return;
    if (creatablePoolTypes.length === 0) return;
    if (!creatablePoolTypes.includes(selectedType as any)) {
      form.setValue("poolType", creatablePoolTypes[0] as "season" | "pickem" | "weekly" | "group_stage_predictor" | "nfl_division_predictor" | "dirty_dozen" | "crazy_8s" | "nfl_confidence" | "nfl_confidence_weekly" | "pickem_season" | "wc_bracket" | "mlb_bracket", { shouldValidate: true });
    }
    if (selectedSport === PoolInputSport.worldcup) {
      form.setValue("pickFrequency", "daily");
    }
  }, [selectedSport, creatablePoolTypes, selectedType, form]);

  // Division predictors lock at regular-season kickoff — drop stale selection when lock loads.
  useEffect(() => {
    if (creatablePoolTypes.length === 0) return;
    if (!selectedType || creatablePoolTypes.includes(selectedType)) return;
    form.setValue(
      "poolType",
      creatablePoolTypes[0] as "season" | "pickem" | "weekly" | "group_stage_predictor" | "nfl_division_predictor" | "dirty_dozen" | "crazy_8s" | "nfl_confidence" | "nfl_confidence_weekly" | "pickem_season" | "wc_bracket" | "mlb_bracket",
      { shouldValidate: true },
    );
  }, [creatablePoolTypes, selectedType, form]);

  useEffect(() => {
    if (!showDoubleEliminationOption && form.getValues("doubleElimination")) {
      form.setValue("doubleElimination", false);
    }
  }, [showDoubleEliminationOption, form]);

  // Ensure prize slots match the pool type's fixed structure
  useEffect(() => {
    if (selectedType === "pickem_season") {
      setPrizes(p => [p[0] ?? { amount: "" }]);
    } else {
      setPrizes(p => (p.length === 2 && p[1].amount === "" ? [p[0] ?? { amount: "" }] : p));
    }
  }, [selectedType]);

  // Sync prizes state whenever a non-custom preset or commissionerCut changes.
  // Each slot except the last is independently rounded; the last slot absorbs
  // any rounding remainder so the prizes always sum to exactly (100 - commissionerCut).
  useEffect(() => {
    const pot = 100 - commissionerCut;
    if (selectedPreset === "winner") {
      setPrizes([{ amount: String(pot) }]);
    } else if (selectedPreset === "top2") {
      const first = Math.round(pot * 0.8);
      const second = pot - first;
      setPrizes([{ amount: String(first) }, { amount: String(second) }]);
    } else if (selectedPreset === "top3") {
      const first = Math.round(pot * 0.7);
      const second = Math.round(pot * 0.2);
      const third = pot - first - second;
      setPrizes([{ amount: String(first) }, { amount: String(second) }, { amount: String(third) }]);
    }
    // custom: don't auto-update prizes
  }, [commissionerCut, selectedPreset]);

  // Prize structure helpers
  function addPrize() {
    if (prizes.length < 10) setPrizes(p => [...p, { amount: "" }]);
  }
  function removePrize(idx: number) {
    setPrizes(p => p.filter((_, i) => i !== idx));
  }
  function updatePrize(idx: number, amount: string) {
    setPrizes(p => p.map((entry, i) => (i === idx ? { amount } : entry)));
  }

  // ── Step tracking (derived — no useState) ────────────────────────────────────

  // Whether the recurring toggle is shown — weekly-frequency pool types only.
  // Must stay in sync with the submit payload condition below (both use this boolean).
  const showsRecurringToggle = (
    (selectedSport === PoolInputSport.mlb && selectedType === "pickem") ||
    (selectedSport === PoolInputSport.nhl && selectedType === "pickem") ||
    (selectedSport === PoolInputSport.mls && selectedType === "pickem") ||
    (selectedSport === PoolInputSport.superleague && selectedType === "pickem") ||
    selectedType === "crazy_8s" ||
    (selectedSport === PoolInputSport.nba && selectedType === "nba_ats") ||
    selectedType === "nfl_confidence_weekly"
  );

  // Whether the selected sport/type exposes any Step 3 options (double elim, recurring, sandbox)
  const hasOptions = (
    selectedType === "pickem_season" ||
    ((selectedSport === PoolInputSport.mlb || selectedSport === PoolInputSport.nfl) &&
      selectedType !== "weekly" && selectedType !== "pickem") ||
    ((selectedSport === PoolInputSport.mlb && selectedType === "pickem") ||
      selectedType === "nfl_confidence_weekly") ||
    (user?.role === "admin" && (selectedType === "nfl_confidence" ||
      selectedType === "nba_ats" ||
      (selectedSport === PoolInputSport.nhl && selectedType === "season") ||
      (selectedSport === PoolInputSport.nba && (selectedType === "season" || selectedType === "fast_break_multiplier")))) ||
    showsRecurringToggle
  );

  // Furthest step the user has legitimately progressed to (derived from field values).
  // Entry fee and max entries are optional, so they are NOT gates here — only prizes
  // must total 100% before the pool can be created.
  const currentStep = (() => {
    if (!selectedSport) return 1;
    if (!selectedType || creatablePoolTypes.length === 0) return 2;
    if (hasOptions && !step3Confirmed) return 3;
    if (!step4Confirmed) return 4;
    if (prizeStep < 3) return 5;
    const prizeTotal = prizes.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0) + commissionerCut;
    if (Math.abs(prizeTotal - 100) > 0.5) return 5;
    return 6;
  })();

  // The step that is expanded for editing: an explicit "Edit" jump wins, otherwise
  // it's the natural frontier. editStep is clamped so it can never point past progress.
  const activeStep = editStep !== null && editStep <= currentStep ? editStep : currentStep;

  const isStepActive   = (step: number) => step === activeStep;
  const isStepLocked   = (step: number) => step > currentStep;
  const isStepComplete = (step: number) => step <= currentStep && step !== activeStep;

  // Reset Step 3 confirmation and any active edit whenever the sport or pool type changes.
  // Skip the initial mount so the editStep=1 initializer is not immediately overwritten.
  // For pool types that have no step-3 options, set editStep=4 instead of null so the
  // name field doesn't auto-advance the wizard the moment the name becomes valid.
  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true;
      return;
    }
    setStep3Confirmed(false);
    setStep4Confirmed(false);
    setEditStep(4);
    setPrizeStep(1);
  }, [selectedSport, selectedType, hasOptions]);

  // Auto-scroll to the active step when it changes (skip the initial mount)
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const refs = [null, step1Ref, step2Ref, step3Ref, step4Ref, step5Ref, step6Ref];
    refs[activeStep]?.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [activeStep]);

  // ── Derived summaries for completed steps ────────────────────────────────────
  const sportMeta = SPORTS.find((s) => s.id === selectedSport);

  const poolTypeLabel = (() => {
    if (selectedSport === PoolInputSport.mlb && selectedType === "pickem") {
      return watchedFreq === "daily" ? "Daily Pick-Ems" : "Weekly Pick-Ems";
    }
    if (selectedType === "pickem" && selectedSport === PoolInputSport.nhl) return "NHL Pick-Ems";
    if (selectedType === "crazy_8s" && selectedSport === PoolInputSport.nhl) return "Hit the Ice!";
    if (selectedType === "fast_break_multiplier" && selectedSport === PoolInputSport.nba) return "Fast Break Multiplier";
    if (selectedType === "crazy_8s" && selectedSport === PoolInputSport.nba) return "Fast Break";
    return POOL_TYPES.find((t) => t.id === selectedType)?.label ?? String(selectedType);
  })();

  const optionsSummary =
    [
      showDoubleEliminationOption && form.getValues("doubleElimination") && "Double Elimination",
      showsRecurringToggle
        ? (form.getValues("isRecurring") === true ? "Recurring" : form.getValues("isRecurring") === false ? "One-time" : false)
        : false,
      form.getValues("sandboxMode") && "Sandbox Mode",
       (form.getValues("isPreseason") && (
         (form.getValues("sport") === PoolInputSport.nfl && ["season", "nfl_confidence", "pickem_season"].includes(form.getValues("poolType"))) ||
         (form.getValues("sport") === PoolInputSport.nhl && ["season", "pickem", "crazy_8s"].includes(form.getValues("poolType")))
       )) && "Preseason",
      (() => { const sw = form.getValues("startWeek"); return isNflStartWeekPool && sw && sw > 1 ? `Starting Week ${sw}` : false; })(),
    ]
      .filter(Boolean)
      .join(" · ") || "No extra options";

  const prizeSummary = (() => {
    const firstPct = parseFloat(prizes[0]?.amount ?? "0") || 0;
    const players = watchedMaxEntries && watchedMaxEntries > 0 ? `${watchedMaxEntries} max players` : "Unlimited players";
    const fee = watchedEntryFee && watchedEntryFee > 0 ? `$${Math.round(watchedEntryFee)} entry` : "Free entry";
    return `${players} · ${fee} · ${firstPct}% to 1st`;
  })();

  // ── Prize sub-step derived values (used in Step 5B / 5C) ─────────────────────
  const prizeAssignedPct = prizes.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
  const prizeRemainingPct = 100 - commissionerCut - prizeAssignedPct;
  const prizePctExceeds = prizeAssignedPct + commissionerCut > 100.5;
  const prizeExampleCount = watchedMaxEntries && watchedMaxEntries > 0 ? watchedMaxEntries : 10;
  const prizeExampleFee = Math.round(Number(watchedEntryFee) || 0);
  const prizeExampleWeeklyAmount =
    isNflSeasonWeeklyBonus && watchedWeeklyBonusEnabled === true
      ? weeklyPayoutFromPercent(prizeExampleFee, formNumber(watchedWeeklyBonusPercent) ?? 0)
      : weeklyBonusAmount;
  const prizeExamplePotInfo = prizeExamplePot({
    entryFee: prizeExampleFee,
    playerCount: prizeExampleCount,
    payoutModel: effectiveWeeklyPickEmPayoutModel,
    weeklyBonusEnabled: watchedWeeklyBonusEnabled === true && isWeeklyBonusEligible,
    weeklyBonusAmount: prizeExampleWeeklyAmount,
    weeklyBonusMinPlayers: weeklyBonusMinPlayers > 0 ? weeklyBonusMinPlayers : 1,
    nflSeasonWeeklyBonus: isNflSeasonWeeklyBonus,
  });
  const prizePot = 100 - commissionerCut;
  const PRIZE_PRESETS = [
    { id: "winner" as const, icon: "🏆", label: "Winner Takes All", preview: `1st: ${prizePot}%` },
    { id: "top2" as const, icon: "🥇🥈", label: "Top 2", preview: `1st: ${Math.round(prizePot * 0.8)}% · 2nd: ${Math.round(prizePot * 0.2)}%` },
    { id: "top3" as const, icon: "🥇🥈🥉", label: "Top 3", preview: `1st: ${Math.round(prizePot * 0.7)}% · 2nd: ${Math.round(prizePot * 0.2)}% · 3rd: ${Math.round(prizePot * 0.1)}%` },
    { id: "custom" as const, icon: "✏️", label: "Custom", preview: "Set your own splits" },
  ];

  const pageTitle =
    selectedSport === PoolInputSport.worldcup
      ? "WORLD CUP 2026 PICK-EMS"
      : selectedSport === PoolInputSport.mlb && selectedType === "dirty_dozen"
      ? "MLB DIRTY DOZEN"
      : selectedSport === PoolInputSport.mlb && selectedType === "crazy_8s"
      ? "MLB HIGH HEAT"
      : selectedSport === PoolInputSport.nhl && selectedType === "crazy_8s"
      ? "HIT THE ICE!"
      : selectedSport === PoolInputSport.nba && (selectedType === "crazy_8s" || selectedType === "fast_break_multiplier")
      ? "NBA FAST BREAK"
      : selectedSport === PoolInputSport.mlb && selectedType === "mlb_bracket"
      ? "MLB POSTSEASON BRACKET"
      : selectedSport === PoolInputSport.mlb
      ? "MLB PICK-EMS"
      : "CREATE A NEW POOL";

  const pageSubtitle =
    selectedType === "dirty_dozen"
      ? "12 curated games per week. Assign confidence points 1–12."
      : selectedType === "crazy_8s" && selectedSport === PoolInputSport.nhl
      ? "Pick up to 8 games from the weekend NHL slate. Assign confidence points by confidence level."
      : selectedType === "fast_break_multiplier" && selectedSport === PoolInputSport.nba
      ? "Pick 8 games with posted ESPN moneylines. Rank confidence 1–8. Score = confidence × decimal odds on each correct pick. Exact ties split the prize."
      : selectedType === "crazy_8s" && selectedSport === PoolInputSport.nba
      ? "Pick up to 8 games from the weekend NBA slate (Fri–Sun). Assign confidence points by confidence level."
      : selectedType === "crazy_8s"
      ? "Pick up to 8 games from today's slate. Assign confidence points by confidence level."
      : selectedType === "pickem"
      ? "Pick every game, every day."
      : "Set the rules. Invite the sharks.";

  const handleStep4Continue = async () => {
    const valid = await form.trigger("name");
    if (valid) { setStep4Confirmed(true); setEditStep(5); }
  };

  function onSubmit(values: z.infer<typeof formSchema>) {
    const prizeStructure = prizes
      .map((p, i) => ({ place: i + 1, amount: parseFloat(p.amount) || 0 }))
      .filter(p => p.amount > 0);

    // Client-side validation: all prize %s + commissionerCut must sum to 100 ±0.5
    const pctSum = prizeStructure.reduce((sum, p) => sum + p.amount, 0);
    const total = pctSum + commissionerCut;
    if (Math.abs(total - 100) > 0.5) {
      toast({
        variant: "destructive",
        title: "Prize percentages don't add up",
        description: `Prize places + commissioner cut must total 100% (currently ${total.toFixed(1)}%).`,
      });
      return;
    }

    // Round entry fee to nearest whole dollar — prevents spinner float drift
    const cleanEntryFee =
      values.entryFee != null ? Math.round(values.entryFee) : undefined;
    const weeklyBonusIsEnabled = isWeeklyBonusEligible && values.weeklyBonusEnabled === true;
    const cleanWeeklyBonusAmount = Number(values.weeklyBonusAmount ?? NaN);
    const cleanWeeklyBonusMinPlayers = Number(values.weeklyBonusMinPlayers ?? NaN);
    const cleanWeeklyBonusPercent = Number(values.weeklyBonusPercent ?? NaN);
    if (
      weeklyBonusIsEnabled &&
      isNflSeasonWeeklyBonus &&
      (!Number.isFinite(cleanWeeklyBonusPercent) || cleanWeeklyBonusPercent <= 0)
    ) {
      toast({
        variant: "destructive",
        title: "Weekly payout percent required",
        description: "Choose what percent of each entry goes to the weekly winner (e.g. 100% = entry back).",
      });
      return;
    }
    if (
      weeklyBonusIsEnabled &&
      !isNflSeasonWeeklyBonus &&
      (!Number.isFinite(cleanWeeklyBonusAmount) || cleanWeeklyBonusAmount <= 0)
    ) {
      toast({
        variant: "destructive",
        title: "Weekly prize amount required",
        description: "Enter a weekly prize amount greater than $0.",
      });
      return;
    }
    if (weeklyBonusIsEnabled && (!Number.isInteger(cleanWeeklyBonusMinPlayers) || cleanWeeklyBonusMinPlayers < 1)) {
      toast({
        variant: "destructive",
        title: "Minimum player count required",
        description: "Enter a whole-number threshold of at least 1 player.",
      });
      return;
    }

    createPool.mutate(
      {
        data: {
          ...values,
          doubleElimination:
            poolSupportsDoubleElimination(values.sport, values.poolType) && values.doubleElimination === true,
          prizeMode: "pct",
          commissionerCut,
          showCommissionerCut,
          ...(cleanEntryFee !== undefined && { entryFee: cleanEntryFee }),
          ...(isPayoutModelChoiceEligible && {
            weeklyPickEmPayoutModel: effectiveWeeklyPickEmPayoutModel,
          }),
          ...(isWeeklyBonusEligible && {
            weeklyBonusEnabled: weeklyBonusIsEnabled,
            weeklyBonusAmount: weeklyBonusIsEnabled ? cleanWeeklyBonusAmount : null,
            weeklyBonusMinPlayers: weeklyBonusIsEnabled ? cleanWeeklyBonusMinPlayers : null,
          }),
          ...(prizeStructure.length > 0 && { prizeStructure }),
          ...((values.poolType === "nfl_confidence" || values.poolType === "nfl_confidence_weekly" || values.poolType === "pickem_season" || values.poolType === "nba_ats" ||
            values.poolType === "mlb_bracket" || values.poolType === "nfl_bracket" ||
            (values.sport === PoolInputSport.mlb && (values.poolType === "pickem" || values.poolType === "crazy_8s")) ||
            (values.sport === PoolInputSport.nhl && values.poolType === "season") ||
            (values.sport === PoolInputSport.nba && values.poolType === "season") ||
            (values.sport === PoolInputSport.nba && (values.poolType === "crazy_8s" || values.poolType === "fast_break_multiplier"))) && { sandboxMode: values.sandboxMode }),
          ...(showsRecurringToggle && values.isRecurring !== undefined && { isRecurring: values.isRecurring }),
          ...(isNflStartWeekPool && values.startWeek != null && { startWeek: values.startWeek }),
          ...(isStartPeriodPool && { initialPeriodStart: values.initialPeriodStart ?? thisPeriod.start }),
           ...(((values.sport === PoolInputSport.nfl && (values.poolType === "season" || values.poolType === "nfl_confidence" || values.poolType === "pickem_season")) ||
             (values.sport === PoolInputSport.nhl && (values.poolType === "season" || values.poolType === "pickem" || values.poolType === "crazy_8s"))) && { isPreseason: values.isPreseason }),
          ...(values.poolType === "pickem_season" && { pickemScoringMode: values.pickemScoringMode }),
        } as any,
      },
      {
        onSuccess: (pool) => {
          queryClient.invalidateQueries({ queryKey: getListPoolsQueryKey() });
          toast({ title: "Pool Created!", description: "Your pool is ready. Invite members to join." });
          setLocation(`/pools/${pool.id}`);
        },
        onError: (error: any) => {
          toast({
            variant: "destructive",
            title: "Failed to create pool",
            description: error?.message || "Please try again.",
          });
        },
      },
    );
  }

  const isAdmin = user?.role === "admin";
  const poolCreationOpen = config?.poolCreationOpen ?? false;

  if (!isAdmin && (authLoading || configLoading)) {
    return (
      <div className="min-h-[100dvh] flex flex-col">
        <div
          style={{ backgroundImage: `url('/ocean_shark_bg.jpg')`, backgroundSize: "cover", backgroundPosition: "center", backgroundAttachment: "fixed" }}
          className="fixed inset-0 -z-10"
        />
        <div className="fixed inset-0 -z-10 bg-black/65" />
        <NavBar />
        <main className="flex-1 flex items-center justify-center p-8">
          <div role="status" className="flex flex-col items-center gap-4 text-center">
            <div
              aria-hidden="true"
              className="h-10 w-10 animate-spin rounded-full border-4 border-primary/30 border-t-primary"
            />
            <p className="text-muted-foreground">Loading pool creation...</p>
          </div>
        </main>
      </div>
    );
  }

  if (!isAdmin && !poolCreationOpen) {
    return (
      <div className="min-h-[100dvh] flex flex-col">
        <div
          style={{ backgroundImage: `url('/ocean_shark_bg.jpg')`, backgroundSize: "cover", backgroundPosition: "center", backgroundAttachment: "fixed" }}
          className="fixed inset-0 -z-10"
        />
        <div className="fixed inset-0 -z-10 bg-black/65" />
        <NavBar />
        <main className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-md text-center space-y-4">
            <div className="text-6xl mb-6">🦈</div>
            <h1 className="font-bebas text-5xl tracking-wide text-foreground">COMING SOON</h1>
            <p className="text-muted-foreground text-lg leading-relaxed">
              Pool creation is launching soon! Sign up now and we&apos;ll let you know the moment it&apos;s live.
            </p>
            <Link href="/">
              <Button variant="outline" className="mt-4 border-primary/30 hover:bg-primary/10 hover:text-primary">
                Back to Home
              </Button>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] flex flex-col">
      {/* Fixed background: shark image + dark overlay */}
      <div
        style={{
          backgroundImage: `url('/ocean_shark_bg.jpg')`,
          backgroundSize: "cover",
          backgroundPosition: "center",
          backgroundAttachment: "fixed",
        }}
        className="fixed inset-0 -z-10"
      />
      <div className="fixed inset-0 -z-10 bg-black/65" />
      <NavBar />

      <main className="flex-1 container px-4 py-8 max-w-3xl mx-auto">
        <div className="mb-8">
          <h1 className="font-bebas text-4xl tracking-wide text-primary">{pageTitle}</h1>
          <p className="text-muted-foreground text-sm uppercase tracking-wider">{pageSubtitle}</p>
        </div>

        <div className="shark-card rounded-lg p-6 md:p-8 border-border/50">
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">

              {/* ═══════════ STEP 1 — Choose Your Sport ═══════════ */}
              <section ref={step1Ref} className={cn("space-y-3 scroll-mt-24", isStepComplete(1) && "opacity-50")}>
                <StepHeader
                  n={1}
                  title="Choose Your Sport"
                  complete={isStepComplete(1)}
                  onEdit={() => setEditStep(1)}
                />
                {isStepActive(1) ? (
                  <>
                  <FormField
                    control={form.control}
                    name="sport"
                    render={({ field }) => (
                      <FormItem>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 mt-2">
                          {SPORTS.filter((s) => !s.hidden).map((sport) => {
                            const isSelected = field.value === sport.id;
                            const status = sportPoolStatusesFetching || sportPoolStatusesError
                              ? undefined
                              : sportPoolStatuses?.[sport.id];
                            const isUnavailable = status !== undefined && status !== "open";
                            const isRestricted = !isAdmin && isUnavailable;
                            const statusLabel = status === "coming_soon"
                              ? "Coming Soon"
                              : status === "paused"
                                ? "Offline for maintenance"
                                : status === "season_over"
                                  ? "See you next season!"
                                : undefined;
                            return (
                              <button
                                key={sport.id}
                                type="button"
                                data-testid={`sport-card-${sport.id}`}
                                disabled={isRestricted}
                                aria-disabled={isRestricted}
                                onClick={() => {
                                  if (isRestricted) return;
                                  field.onChange(sport.id);
                                  setTimeout(() => setEditStep(2), 50);
                                }}
                                className={cn(
                                  "flex flex-col items-center gap-2 rounded-xl border-2 p-3 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  isUnavailable
                                    ? cn(
                                        "border-slate-600 bg-slate-700 text-slate-300",
                                        isSelected && "ring-2 ring-primary/40 ring-offset-1 ring-offset-background",
                                      )
                                    : isSelected
                                      ? "border-primary-foreground/80 bg-primary text-primary-foreground ring-2 ring-primary/40 ring-offset-1 ring-offset-background"
                                      : "border-primary/40 bg-primary text-primary-foreground hover:border-primary-foreground/70 hover:bg-primary/90",
                                  isRestricted && "cursor-not-allowed",
                                )}
                              >
                                <div className="w-12 h-12 rounded-lg bg-primary/80 p-1 flex items-center justify-center">
                                  <img
                                    src={sport.logoImg}
                                    alt={sport.label}
                                    className={cn(
                                      "w-12 h-12 object-contain",
                                      sport.id === PoolInputSport.championsleague && "brightness-0 invert",
                                    )}
                                    onError={(e) => {
                                      const fallback = (sport as { logoFallback?: string }).logoFallback;
                                      if (fallback && e.currentTarget.src !== fallback) {
                                        e.currentTarget.src = fallback;
                                      }
                                    }}
                                  />
                                </div>
                                <div className="text-center leading-tight">
                                  <div className={cn(
                                    "font-bebas text-base tracking-wide leading-none",
                                    isUnavailable ? "text-slate-100" : "text-primary-foreground",
                                  )}>
                                    {sport.label}
                                  </div>
                                  <div className={cn(
                                    "text-[10px] mt-0.5",
                                    isUnavailable ? "text-slate-300" : "text-primary-foreground/75",
                                  )}>
                                    {sport.sublabel}
                                  </div>
                                </div>
                                {statusLabel && (
                                  <span className={cn(
                                    "rounded-full border border-primary-foreground/25 px-1.5 py-1 text-center text-[9px] leading-tight",
                                    status === "coming_soon" && "bg-slate-800/90 text-slate-100",
                                    status === "paused" && "bg-amber-500/90 text-amber-950",
                                    status === "season_over" && "bg-purple-600/90 text-white",
                                  )}>
                                    {statusLabel}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {editStep === 1 && (
                    <div className="flex justify-end pt-1">
                      <Button type="button" onClick={() => setEditStep(null)} className="font-bebas text-lg tracking-widest px-6" data-testid="button-done-step-1">Done →</Button>
                    </div>
                  )}
                  </>
                ) : (
                  <div className="flex items-center gap-3 pl-11">
                    {sportMeta && (
                      <img
                        src={sportMeta.logoImg}
                        alt={sportMeta.label}
                        className={cn(
                          "w-8 h-8 object-contain",
                          sportMeta.id === PoolInputSport.championsleague && "brightness-0 invert",
                        )}
                      />
                    )}
                    <span className="text-foreground font-semibold">
                      {sportMeta?.label}{sportMeta ? ` — ${sportMeta.sublabel}` : ""}
                    </span>
                  </div>
                )}
              </section>

              {/* ═══════════ STEP 2 — Choose Your Pool Type ═══════════ */}
              {!isStepLocked(2) && (
                <section ref={step2Ref} className={cn("space-y-3 scroll-mt-24", isStepComplete(2) && "opacity-50")}>
                  <StepHeader
                    n={2}
                    title="Choose Your Pool Type"
                    complete={isStepComplete(2)}
                    onEdit={() => setEditStep(2)}
                  />
                  {isStepActive(2) ? (
                    <>
                    {availableTypes.length === 0 ? (
                      <div className="rounded-lg border-2 border-dashed border-border/50 bg-card/40 p-8 text-center">
                        <div className="text-4xl mb-3">🚧</div>
                        <p className="font-bebas text-2xl tracking-wide text-foreground">Coming Soon</p>
                        <p className="text-sm text-muted-foreground mt-1">
                          {sportMeta?.label} pools aren&apos;t available yet — check back soon!
                        </p>
                      </div>
                    ) : selectedSport === PoolInputSport.mlb ? (
                      <FormField
                        control={form.control}
                        name="pickFrequency"
                        render={({ field }) => (
                          <FormItem>
                            <div className="grid grid-cols-1 gap-3 mt-2">
                              {/* Weekly pick-em */}
                              <button
                                type="button"
                                onClick={() => { form.setValue("poolType", "pickem", { shouldValidate: true }); field.onChange("weekly"); setEditStep(3); }}
                                data-testid="pickem-freq-weekly"
                                className={cn(
                                  "relative text-left rounded-lg border-2 p-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  selectedType === "pickem" && field.value === "weekly"
                                    ? "border-primary/60 bg-primary/5 ring-2 ring-offset-1 ring-offset-background"
                                    : "border-border/40 hover:border-border bg-card/50",
                                )}
                              >
                                <div className="flex items-start gap-3">
                                  <Clock className={cn("w-5 h-5 mt-0.5 shrink-0", selectedType === "pickem" && field.value === "weekly" ? "text-primary" : "text-muted-foreground")} />
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className={cn("font-bebas text-lg tracking-wide", selectedType === "pickem" && field.value === "weekly" ? "text-foreground" : "text-muted-foreground")}>Weekly Pick-Ems</span>
                                    </div>
                                    <p className="text-xs text-muted-foreground leading-snug">Pick the winner of every MLB game each week. Picks accumulate Mon–Sun — most correct picks by Sunday wins.</p>
                                  </div>
                                  <div className={cn("mt-1 w-4 h-4 rounded-full border-2 shrink-0 transition-all", selectedType === "pickem" && field.value === "weekly" ? "border-primary bg-primary" : "border-muted-foreground/30")} />
                                </div>
                              </button>
                              {/* MLB Postseason Bracket */}
                              <button
                                type="button"
                                onClick={() => { form.setValue("poolType", "mlb_bracket", { shouldValidate: true }); field.onChange("weekly"); setEditStep(3); }}
                                data-testid="pickem-freq-mlb_bracket"
                                className={cn(
                                  "relative text-left rounded-lg border-2 p-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  selectedType === "mlb_bracket"
                                    ? "border-red-500/60 bg-red-500/5 ring-2 ring-offset-1 ring-offset-background"
                                    : "border-border/40 hover:border-border bg-card/50",
                                )}
                              >
                                <div className="flex items-start gap-3">
                                  <Brackets className={cn("w-5 h-5 mt-0.5 shrink-0", selectedType === "mlb_bracket" ? "text-red-300" : "text-muted-foreground")} />
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className={cn("font-bebas text-lg tracking-wide", selectedType === "mlb_bracket" ? "text-foreground" : "text-muted-foreground")}>Postseason Bracket Challenge</span>
                                    </div>
                                    <p className="text-xs text-muted-foreground leading-snug">Pick all 11 postseason series and their lengths before the Wild Card round. Live pools open once the playoff field is set and close when the postseason begins; use Sandbox to test anytime.</p>
                                  </div>
                                  <div className={cn("mt-1 w-4 h-4 rounded-full border-2 shrink-0 transition-all", selectedType === "mlb_bracket" ? "border-red-500 bg-red-500" : "border-muted-foreground/30")} />
                                </div>
                              </button>
                              {/* Crazy 8's */}
                              <button
                                type="button"
                                onClick={() => { form.setValue("poolType", "crazy_8s", { shouldValidate: true }); form.setValue("pickFrequency", "weekly"); setEditStep(3); }}
                                data-testid="pickem-freq-crazy_8s"
                                className={cn(
                                  "relative text-left rounded-lg border-2 p-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  selectedType === "crazy_8s"
                                    ? "border-purple-500/60 bg-purple-500/5 ring-2 ring-offset-1 ring-offset-background"
                                    : "border-border/40 hover:border-border bg-card/50",
                                )}
                              >
                                <div className="flex items-start gap-3">
                                  <Dice5 className={cn("w-5 h-5 mt-0.5 shrink-0", selectedType === "crazy_8s" ? "text-purple-400" : "text-muted-foreground")} />
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className={cn("font-bebas text-lg tracking-wide", selectedType === "crazy_8s" ? "text-foreground" : "text-muted-foreground")}>
                                        High Heat
                                      </span>
                                    </div>
                                    <p className="text-xs text-muted-foreground leading-snug">Pick up to 8 MLB games daily and rank them by confidence. Points accumulate all week — highest total by Sunday wins.</p>
                                  </div>
                                  <div className={cn("mt-1 w-4 h-4 rounded-full border-2 shrink-0 transition-all", selectedType === "crazy_8s" ? "border-purple-500 bg-purple-500" : "border-muted-foreground/30")} />
                                </div>
                              </button>
                            </div>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    ) : (
                      <FormField
                        control={form.control}
                        name="poolType"
                        render={({ field }) => (
                          <FormItem>
                            <div className="grid grid-cols-1 gap-3 mt-2">
                              {POOL_TYPES.filter((t) => availableTypes.includes(t.id)).map((type) => {
                                const Icon = type.icon;
                                const isSelected = field.value === type.id;
                                const isTypeLocked = isDivisionPredictorLockedForCreate(type.id);
                                return (
                                  <button
                                    key={type.id}
                                    type="button"
                                    disabled={isTypeLocked}
                                    aria-disabled={isTypeLocked}
                                    onClick={() => {
                                      if (isTypeLocked) return;
                                      field.onChange(type.id);
                                      // Compute hasOptions against the incoming type.id, not the
                                      // stale selectedType — field.onChange hasn't re-rendered yet.
                                      // selectedSport is narrowed to non-mlb here; drop dead mlb branches.
                                      const nextHasOptions = (
                                        (selectedSport === PoolInputSport.nfl && type.id !== "weekly" && type.id !== "pickem") ||
                                        type.id === "nfl_confidence_weekly" ||
                                        (user?.role === "admin" && (type.id === "nfl_confidence" ||
                                          type.id === "pickem_season" || type.id === "nba_ats" ||
                                          (selectedSport === PoolInputSport.nhl && type.id === "season")))
                                      );
                                      setEditStep(nextHasOptions ? 3 : 4);
                                    }}
                                    data-testid={`pool-type-${type.id}`}
                                    className={cn(
                                      "relative text-left rounded-lg border-2 p-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                      isTypeLocked && "cursor-not-allowed border-slate-600/80 bg-slate-800/40 opacity-80",
                                      !isTypeLocked && isSelected
                                        ? `${type.cardClass} ring-2 ring-offset-1 ring-offset-background`
                                        : !isTypeLocked && type.id === "season"
                                          ? "border-amber-500/30 hover:border-amber-500/50 bg-amber-500/[0.02]"
                                          : !isTypeLocked && "border-border/40 hover:border-border bg-card/50",
                                    )}
                                  >
                                    <div className="flex items-start gap-4">
                                      <div className={cn(
                                        "mt-0.5 p-2 rounded-md",
                                        isSelected
                                          ? type.id === "season" ? "bg-amber-500/10" : "bg-primary/10"
                                          : "bg-muted/50",
                                      )}>
                                        <Icon className={cn(
                                          "w-5 h-5",
                                          isSelected
                                            ? type.id === "season" ? "text-amber-400" : "text-primary"
                                            : type.id === "season" ? "text-amber-500/60" : "text-muted-foreground",
                                        )} />
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                                          <span className={cn("font-bebas text-xl tracking-wide", isSelected ? "text-foreground" : "text-muted-foreground")}>
                                            {type.id === "pickem" && selectedSport === PoolInputSport.nhl ? "NHL Pick-Ems"
                                              : type.id === "crazy_8s" && selectedSport === PoolInputSport.nhl ? "Hit the Ice!"
                                              : type.id === "crazy_8s" && selectedSport === PoolInputSport.nba ? "Fast Break"
                                              : type.label}
                                          </span>
                                          {((type.id === "pickem" && selectedSport === PoolInputSport.nhl) || (type.id === "crazy_8s" && (selectedSport === PoolInputSport.nhl || selectedSport === PoolInputSport.nba)) || type.badge) && (
                                          <span className={cn("text-[10px] font-bold uppercase tracking-widest border rounded-full px-2 py-0.5",
                                            type.id === "pickem" && selectedSport === PoolInputSport.nhl ? "bg-sky-500/20 text-sky-300 border-sky-500/30"
                                              : type.id === "crazy_8s" && (selectedSport === PoolInputSport.nhl || selectedSport === PoolInputSport.nba) ? "bg-purple-500/20 text-purple-400 border-purple-500/30"
                                              : type.badgeClass)}>
                                            {type.id === "pickem" && selectedSport === PoolInputSport.nhl ? "NHL"
                                              : type.id === "crazy_8s" && selectedSport === PoolInputSport.nhl ? "NHL"
                                              : type.id === "crazy_8s" && selectedSport === PoolInputSport.nba ? "NBA"
                                              : type.badge}
                                          </span>
                                          )}
                                          {type.id === "pickem_season" && (
                                            <span className="text-[10px] font-bold uppercase tracking-widest border rounded-full px-2 py-0.5 bg-yellow-500/15 text-yellow-400 border-yellow-500/35">
                                              Straight-up or spread
                                            </span>
                                          )}
                                          {(type.id === "nfl_confidence" || type.id === "nfl_confidence_weekly") && (
                                            <span className="text-[10px] font-bold uppercase tracking-widest border rounded-full px-2 py-0.5 bg-muted/30 text-muted-foreground/80 border-border/40">
                                              Straight-up
                                            </span>
                                          )}
                                          {type.id === "crazy_8s" && selectedSport === PoolInputSport.nba && (
                                            <span className="text-[10px] font-bold uppercase tracking-widest border rounded-full px-2 py-0.5 bg-muted/30 text-muted-foreground/80 border-border/40">
                                              Straight-up
                                            </span>
                                          )}
                                          {type.id === "nba_ats" && (
                                            <span className="text-[10px] font-bold uppercase tracking-widest border rounded-full px-2 py-0.5 bg-yellow-500/15 text-yellow-400 border-yellow-500/35">
                                              Spread only
                                            </span>
                                          )}
                                          {isTypeLocked && (
                                            <span className="text-[10px] font-bold uppercase tracking-widest border rounded-full px-2 py-0.5 bg-purple-600/90 text-white border-purple-500/40">
                                              See you next season!
                                            </span>
                                          )}
                                        </div>
                                        <p className={cn(
                                          "text-xs font-semibold uppercase tracking-wider mb-1",
                                          isSelected
                                            ? type.id === "season" ? "text-amber-400/80" : "text-primary/70"
                                            : "text-muted-foreground/50",
                                        )}>{type.id === "pickem" && selectedSport === PoolInputSport.nhl ? "Most Correct Picks Wins the Week"
                                          : type.id === "crazy_8s" && (selectedSport === PoolInputSport.nhl || selectedSport === PoolInputSport.nba) ? "8 Games. 8 Confidence Points."
                                          : type.tagline}</p>
                                         {isTypeLocked && (
                                          <p className="text-xs text-slate-300/90 mt-1 leading-snug">
                                            Opens before the regular season — create your pool in the preseason window next year.
                                          </p>
                                         )}
                                         <p className="text-sm text-muted-foreground leading-snug whitespace-pre-line">{type.id === "pickem" && selectedSport === PoolInputSport.nhl ? "Pick the winner of every NHL game on Saturday and Sunday. The pool locks Saturday at 7:00 PM ET; then everyone's picks and tiebreaker guesses become visible. Good luck! 🏒✏️"
                                          : type.id === "pickem" && (selectedSport as string) === "superleague" ? "Pick the winner of every Super League match — Home Win, Draw, or Away Win. Friday through Monday games only. Most correct picks across the period wins the prize pot. Each match locks at kickoff. Good luck! ⚽"
                                          : type.id === "crazy_8s" && selectedSport === PoolInputSport.nhl ? "Pick any 8 games from the weekend (Sat+Sun) NHL slate. Assign confidence points 1–8. Highest total wins."
                                          : type.id === "crazy_8s" && selectedSport === PoolInputSport.nba ? "Pick any 8 games from the weekend (Fri+Sat+Sun) NBA slate. Assign confidence points 1–8. Highest total wins. Straight-up winners only."
                                          : type.id === "season"
                                            ? selectedSport === PoolInputSport.nfl
                                              ? "Pick one NFL team each week. You can't reuse a team all season. One wrong pick and you're eliminated — last survivor standing wins the pot."
                                              : selectedSport === PoolInputSport.nhl
                                                ? "Pick one NHL team from Saturday's slate each week. You can't reuse a team all season. You get 3 strikes before you're eliminated — last survivor standing wins the pot."
                                                : selectedSport === PoolInputSport.nba
                                                  ? "Pick one NBA team from Friday–Sunday games each week. You can't reuse a team all season. You get 3 strikes before you're eliminated — last survivor standing wins the pot."
                                                  : (selectedSport as string) === "superleague"
                                                    ? "Pick one Super League club each matchweek. A loss costs you a life — a draw is safe. You get 3 lives before you're eliminated — last survivor standing wins the pot."
                                                    : "Pick one team each week. You can't reuse a team all season. Last survivor standing wins the pot."
                                          : type.description}</p>
                                      </div>
                                      <div className={cn(
                                        "mt-1 w-4 h-4 rounded-full border-2 shrink-0 transition-all",
                                        isSelected
                                          ? type.id === "season" ? "border-amber-400 bg-amber-400" : "border-primary bg-primary"
                                          : "border-muted-foreground/30",
                                      )} />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}
                    {editStep === 2 && (
                      <div className="flex justify-end pt-1">
                        <Button type="button" onClick={() => setEditStep(null)} className="font-bebas text-lg tracking-widest px-6" data-testid="button-done-step-2">Done →</Button>
                      </div>
                    )}
                    </>
                  ) : (
                    <div className="pl-11">
                      <span className="text-foreground font-semibold">{poolTypeLabel}</span>
                    </div>
                  )}
                </section>
              )}

              {/* ═══════════ STEP 3 — Pool Options ═══════════ */}
              {hasOptions && !isStepLocked(3) && (
                <section ref={step3Ref} className={cn("space-y-3 scroll-mt-24", isStepComplete(3) && "opacity-50")}>
                  <StepHeader
                    n={3}
                    title="Pool Options"
                    complete={isStepComplete(3)}
                    onEdit={() => setEditStep(3)}
                  />
                  {isStepActive(3) ? (
                    <div className="space-y-4">
                      {/* ── Double Elimination — NFL/MLB survivor pool types only ── */}
                      {showDoubleEliminationOption && (
                        <FormField
                          control={form.control}
                          name="doubleElimination"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                              <div className="flex items-center justify-between gap-4">
                                <div className="flex items-start gap-3">
                                  <ShieldCheck className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                                  <div>
                                    <FormLabel className="font-bebas text-lg tracking-wide cursor-pointer">
                                      Double Elimination
                                    </FormLabel>
                                    <FormDescription className="text-xs mt-0.5">
                                      Players get one warning strike on their first loss. The second loss eliminates them permanently.
                                    </FormDescription>
                                  </div>
                                </div>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                    data-testid="toggle-double-elimination"
                                  />
                                </FormControl>
                              </div>
                            </FormItem>
                          )}
                        />
                      )}

                      {/* ── Starting Week — live NFL season types only (not sandbox) ── */}
                      {isNflStartWeekPool && (
                        <FormField
                          control={form.control}
                          name="startWeek"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                              <div className="flex items-start gap-3">
                                <Calendar className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                                <div className="flex-1">
                                  <FormLabel className="font-bebas text-lg tracking-wide">
                                    Starting Week
                                  </FormLabel>
                                  <FormDescription className="text-xs mt-0.5">
                                    The first NFL week players will pick. Defaults to the current real week — change this if you're creating the pool ahead of schedule.
                                  </FormDescription>
                                  <div className="flex items-center gap-3 mt-3">
                                    <button
                                      type="button"
                                      onClick={() => field.onChange(Math.max(1, (field.value ?? 1) - 1))}
                                      className="w-8 h-8 rounded-md border border-border/40 bg-card/60 flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors text-base font-bold"
                                    >
                                      −
                                    </button>
                                    <span className="font-bebas text-2xl text-foreground w-16 text-center tabular-nums">
                                      Week {field.value ?? "—"}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => field.onChange(Math.min(18, (field.value ?? 1) + 1))}
                                      className="w-8 h-8 rounded-md border border-border/40 bg-card/60 flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors text-base font-bold"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      )}

                      {isStartPeriodPool && (
                        <FormField
                          control={form.control}
                          name="initialPeriodStart"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                              <div className="flex items-start gap-3">
                                <Calendar className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                                <div className="flex-1">
                                  <FormLabel className="font-bebas text-lg tracking-wide">Starting Period</FormLabel>
                                  <FormDescription className="text-xs mt-0.5">
                                    {isNbaWeekendOfficePool
                                      ? isNbaAtsPool
                                        ? "Your pool starts on the upcoming Fri–Sun scoring weekend. The pick sheet opens that Tuesday at 6:00 AM ET (when spread lines typically post)."
                                        : "Your pool starts on the upcoming Fri–Sun NBA weekend. Picks open Tuesday 6:00 AM ET for that slate."
                                      : isSuperLeagueWeeklyPickem
                                        ? "Choose the first Friday–Monday period players can pick."
                                        : "Choose the first Monday–Sunday scoring period players can pick."}
                                  </FormDescription>
                                  <FormControl>
                                    {isNbaWeekendOfficePool ? (
                                      <div className="mt-3 rounded-lg border-2 border-primary/60 bg-primary/10 ring-2 ring-primary/30 p-3 text-left">
                                        <span className="block font-bebas text-base tracking-wide">Upcoming weekend</span>
                                        <span className="text-xs text-muted-foreground">{thisPeriod.label}</span>
                                      </div>
                                    ) : (
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                                        {[
                                          {
                                            value: thisPeriod.start,
                                            title: isSuperLeagueWeeklyPickem
                                              ? "Start this period"
                                              : "Start this week",
                                            range: thisPeriod.label,
                                          },
                                          {
                                            value: nextPeriod.start,
                                            title: isSuperLeagueWeeklyPickem
                                              ? "Start next period"
                                              : "Start next week",
                                            range: nextPeriod.label,
                                          },
                                        ].map((option) => (
                                          <button
                                            key={option.value}
                                            type="button"
                                            onClick={() => field.onChange(option.value)}
                                            className={cn(
                                              "rounded-lg border-2 p-3 text-left transition-all",
                                              field.value === option.value
                                                ? "border-primary/60 bg-primary/10 ring-2 ring-primary/30"
                                                : "border-border/40 bg-card/50 hover:border-primary/30",
                                            )}
                                          >
                                            <span className="block font-bebas text-base tracking-wide">{option.title}</span>
                                            <span className="text-xs text-muted-foreground">{option.range}</span>
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </FormControl>
                                  {isNbaWeekendOfficePool && field.value && nbaAtsPicksOpenTuesday(field.value) > new Intl.DateTimeFormat("en-CA", {
                                    timeZone: "America/New_York",
                                    year: "numeric",
                                    month: "2-digit",
                                    day: "2-digit",
                                  }).format(new Date()) && (
                                    <p className="text-xs text-amber-300/90 mt-3 leading-relaxed">
                                      Picks won&apos;t open until{" "}
                                      {new Intl.DateTimeFormat("en-US", {
                                        timeZone: "UTC",
                                        weekday: "long",
                                        month: "short",
                                        day: "numeric",
                                      }).format(new Date(`${nbaAtsPicksOpenTuesday(field.value)}T12:00:00Z`))}
                                      . Members can join now; spread lines and the pick sheet usually arrive Mon–Tue for that weekend.
                                    </p>
                                  )}
                                  <FormMessage />
                                </div>
                              </div>
                            </FormItem>
                          )}
                        />
                      )}

                      {/* ── Recurring — weekly-frequency pool types (MLB/NHL/MLS/Super League pickem, crazy_8s, nfl_confidence_weekly) ── */}
                      {showsRecurringToggle && (
                        <FormField
                          control={form.control}
                          name="isRecurring"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border-2 border-primary/40 bg-primary/5 p-4">
                              <div className="flex items-start gap-3 mb-3">
                                <Repeat className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                                <div className="flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <FormLabel className="font-bebas text-lg tracking-wide">
                                      Recurring Pool
                                    </FormLabel>
                                    <span className="text-[10px] font-bold uppercase tracking-widest text-primary border border-primary/40 bg-primary/10 px-1.5 py-0.5 rounded leading-none">
                                      Required
                                    </span>
                                  </div>
                                  <FormDescription className="text-xs mt-0.5">
                                    Choose how this pool behaves at the end of each period. This can't be changed after the pool is created.
                                  </FormDescription>
                                </div>
                              </div>
                              <FormControl>
                                <div className="grid grid-cols-2 gap-3">
                                  <button
                                    type="button"
                                    data-testid="recurring-yes"
                                    onClick={() => field.onChange(true)}
                                    className={cn(
                                      "flex flex-col gap-1 rounded-lg border-2 p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                      field.value === true
                                        ? "border-primary/60 bg-primary/10 ring-2 ring-primary/30 ring-offset-1 ring-offset-background"
                                        : "border-border/40 bg-card/50 hover:border-primary/30 hover:bg-primary/5",
                                    )}
                                  >
                                    <span className="font-bebas text-base tracking-wide">Yes — Recurring</span>
                                    <span className="text-[11px] text-muted-foreground leading-snug">
                                      Resets and repeats automatically each period. Best for ongoing weekly leagues.
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="recurring-no"
                                    onClick={() => field.onChange(false)}
                                    className={cn(
                                      "flex flex-col gap-1 rounded-lg border-2 p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                      field.value === false
                                        ? "border-primary/60 bg-primary/10 ring-2 ring-primary/30 ring-offset-1 ring-offset-background"
                                        : "border-border/40 bg-card/50 hover:border-primary/30 hover:bg-primary/5",
                                    )}
                                  >
                                    <span className="font-bebas text-base tracking-wide">No — One-time only</span>
                                    <span className="text-[11px] text-muted-foreground leading-snug">
                                      Runs once, then closes permanently when the period ends.
                                    </span>
                                  </button>
                                </div>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                      )}

                      {selectedType === "pickem_season" && (
                        <FormField
                          control={form.control}
                          name="pickemScoringMode"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border border-green-500/30 bg-green-500/5 p-4 space-y-3">
                              <FormLabel className="font-bebas text-lg tracking-wide text-green-300">
                                Scoring mode
                              </FormLabel>
                              <FormDescription className="text-xs">
                                Straight-up counts outright winners (ties push). Against the spread grades covers using frozen ESPN lines each week.
                              </FormDescription>
                              <FormControl>
                                <div className="grid gap-2 sm:grid-cols-2">
                                  <button
                                    type="button"
                                    data-testid="pickem-scoring-straight"
                                    onClick={() => field.onChange("straight")}
                                    className={cn(
                                      "flex flex-col gap-1 rounded-lg border-2 p-3 text-left transition-all",
                                      field.value === "straight"
                                        ? "border-primary/60 bg-primary/10 ring-2 ring-primary/30"
                                        : "border-border/40 bg-card/50 hover:border-primary/30",
                                    )}
                                  >
                                    <span className="font-bebas text-base tracking-wide">Straight-up winners</span>
                                    <span className="text-[11px] text-muted-foreground">Pick the team that wins outright.</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="pickem-scoring-ats"
                                    onClick={() => field.onChange("ats")}
                                    className={cn(
                                      "flex flex-col gap-1 rounded-lg border-2 p-3 text-left transition-all",
                                      field.value === "ats"
                                        ? "border-primary/60 bg-primary/10 ring-2 ring-primary/30"
                                        : "border-border/40 bg-card/50 hover:border-primary/30",
                                    )}
                                  >
                                    <span className="font-bebas text-base tracking-wide">Against the spread</span>
                                    <span className="text-[11px] text-muted-foreground">Pick who covers the frozen line — no pick until the line is posted.</span>
                                  </button>
                                </div>
                              </FormControl>
                            </FormItem>
                          )}
                        />
                      )}

                      {/* ── Preseason Mode — supported NFL pool types ── */}
                      {isAdmin && selectedSport === PoolInputSport.nfl &&
                        (selectedType === "season" || selectedType === "nfl_confidence" || selectedType === "pickem_season") && (
                        <FormField
                          control={form.control}
                          name="isPreseason"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border border-orange-500/30 bg-orange-500/5 p-4">
                              <div className="flex items-center justify-between gap-4">
                                <div className="flex items-start gap-3">
                                  <Zap className="w-5 h-5 text-orange-400 mt-0.5 shrink-0" />
                                  <div>
                                    <FormLabel className="font-bebas text-lg tracking-wide cursor-pointer text-orange-300">
                                      Preseason Mode
                                    </FormLabel>
                                    <FormDescription className="text-xs mt-0.5">
                                      {selectedType === "season"
                                        ? "Fetches NFL preseason games (Hall of Fame Week + Weeks 1–3) instead of regular season. Close manually after Week 3. Week stepper still shows 1–18."
                                        : "Fetches NFL preseason games instead of regular season. Pool must be closed manually via admin tools after preseason ends — the normal end-of-season closure flow will not fire."}
                                    </FormDescription>
                                  </div>
                                </div>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                    data-testid="toggle-preseason-mode"
                                  />
                                </FormControl>
                              </div>
                            </FormItem>
                          )}
                        />
                      )}

                      {/* ── Sandbox Mode — supported testable pool types ── */}
                      {isAdmin && ((selectedType === "nfl_confidence" || selectedType === "nfl_confidence_weekly" || selectedType === "pickem_season" || selectedType === "nba_ats" || selectedType === "mlb_bracket" || selectedType === "nfl_bracket") ||
                        (selectedSport === PoolInputSport.mlb && (selectedType === "pickem" || selectedType === "crazy_8s")) ||
                        (selectedSport === PoolInputSport.nhl && selectedType === "season") ||
                        (selectedSport === PoolInputSport.nba && selectedType === "season") ||
                        (selectedSport === PoolInputSport.nba && (selectedType === "crazy_8s" || selectedType === "fast_break_multiplier"))) && (
                        <FormField
                          control={form.control}
                          name="sandboxMode"
                          render={({ field }) => (
                            <FormItem className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-4">
                              <div className="flex items-center justify-between gap-4">
                                <div className="flex items-start gap-3">
                                  <Zap className="w-5 h-5 text-yellow-400 mt-0.5 shrink-0" />
                                  <div>
                                    <FormLabel className="font-bebas text-lg tracking-wide cursor-pointer text-yellow-300">
                                      Sandbox Mode
                                    </FormLabel>
                                    <FormDescription className="text-xs mt-0.5">
                                      {selectedType === "mlb_bracket"
                                        ? "Use a complete synthetic 12-team playoff field and simulate the postseason immediately."
                                        : selectedSport === PoolInputSport.mlb
                                          ? selectedType === "pickem"
                                            ? "Use the real 2025 MLB schedule (opening week anchor) for testing — load weeks and simulate grading from commissioner tools."
                                            : "Use the real 2025 MLB schedule for High Heat testing — load weeks and simulate grading from commissioner tools."
                                        : selectedSport === PoolInputSport.nhl
                                        ? "Use the real 2025-26 NHL schedule for testing — weeks load via Live Week, scores simulated."
                                        : selectedSport === PoolInputSport.nba
                                          ? "Use the real 2025-26 NBA schedule anchored to a fixed weekend for testing — scores simulated."
                                          : "Use the hardcoded 2025 NFL schedule with pre-set scores. Great for testing or running a demo season."}
                                    </FormDescription>
                                  </div>
                                </div>
                                <FormControl>
                                  <Switch
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                    data-testid="toggle-sandbox-mode"
                                  />
                                </FormControl>
                              </div>
                            </FormItem>
                          )}
                        />
                      )}

                      <div className="flex justify-end pt-1">
                        <Button
                          type="button"
                          onClick={() => { setStep3Confirmed(true); setEditStep(4); }}
                          disabled={showsRecurringToggle && form.watch("isRecurring") === undefined}
                          className="font-bebas text-lg tracking-widest px-6"
                          data-testid="button-confirm-options"
                        >
                          Continue →
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="pl-11 text-sm text-muted-foreground">{optionsSummary}</div>
                  )}
                </section>
              )}

              {/* ═══════════ STEP 4 — Name Your Pool ═══════════ */}
              {!isStepLocked(4) && (
                <section ref={step4Ref} className={cn("space-y-3 scroll-mt-24", isStepComplete(4) && "opacity-50")}>
                  <StepHeader
                    n={4}
                    title="Name Your Pool"
                    complete={isStepComplete(4)}
                    onEdit={() => setEditStep(4)}
                  />
                  {isStepActive(4) ? (
                    <div className="space-y-6">
                      {/* ── Pool name ── */}
                      <FormField
                        control={form.control}
                        name="name"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="font-bebas text-lg tracking-wide">Pool Name</FormLabel>
                            <FormControl>
                              <Input
                                placeholder="e.g. Shark Week 2026"
                                {...field}
                                data-testid="input-pool-name"
                                className="bg-background/50 border-primary/20"
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void handleStep4Continue();
                                  }
                                }}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* ── Description ── */}
                      <FormField
                        control={form.control}
                        name="description"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="font-bebas text-lg tracking-wide">Description (Optional)</FormLabel>
                            <FormControl>
                              <Textarea
                                placeholder="Rules, trash talk, or context for the pool..."
                                {...field}
                                data-testid="input-pool-desc"
                                className="resize-none bg-background/50 border-primary/20 min-h-[100px]"
                              />
                            </FormControl>
                            <FormMessage />
                            <FormDescription className="text-muted-foreground/70 text-xs leading-relaxed">
                              Optional message shown to players on your invite page — introduce your pool, share rules, or add any details you want newcomers to see before joining.
                            </FormDescription>
                          </FormItem>
                        )}
                      />
                      {isStepActive(4) && (
                        <div className="flex justify-end pt-1">
                          <Button type="button" onClick={() => void handleStep4Continue()} className="font-bebas text-lg tracking-widest px-6" data-testid="button-continue-step-4">Continue →</Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="pl-11">
                      <span className="text-foreground font-semibold">{watchedName}</span>
                    </div>
                  )}
                </section>
              )}

              {/* ═══════════ STEP 5 — Entry & Prize Setup ═══════════ */}
              {!isStepLocked(5) && (
                <section ref={step5Ref} className={cn("space-y-3 scroll-mt-24", isStepComplete(5) && "opacity-50")}>
                  <StepHeader
                    n={5}
                    title="Entry & Prize Setup"
                    complete={isStepComplete(5)}
                    onEdit={() => { setPrizeStep(1); setEditStep(5); }}
                  />
                  {isStepActive(5) ? (
                    <div className="space-y-6">

                      {/* ─── Progress indicator (paid pools only) ─── */}
                      {watchedEntryFee && watchedEntryFee > 0 && (
                        <div className="flex items-center gap-2 text-xs">
                          <span className={prizeStep === 1 ? "text-primary font-bold" : "text-muted-foreground"}>
                            ① Entry &amp; Fee
                          </span>
                          <span className="text-muted-foreground">→</span>
                          <span className={prizeStep === 2 ? "text-primary font-bold" : "text-muted-foreground"}>
                            ② Commissioner Cut
                          </span>
                          <span className="text-muted-foreground">→</span>
                          <span className={prizeStep === 3 ? "text-primary font-bold" : "text-muted-foreground"}>
                            ③ Prize Split
                          </span>
                        </div>
                      )}

                      {/* ─── SUB-STEP 5A — Max Entries & Entry Fee ─── */}
                      {prizeStep === 1 && (
                        <div className="space-y-6">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <FormField
                              control={form.control}
                              name="maxEntries"
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className="font-bebas text-lg tracking-wide">Max Entries</FormLabel>
                                  <FormControl>
                                    <Input
                                      type="number"
                                      min="1"
                                      placeholder="Unlimited"
                                      {...field}
                                      value={field.value ?? ""}
                                      data-testid="input-max-entries"
                                      className="bg-background/50 border-primary/20"
                                    />
                                  </FormControl>
                                  <FormDescription className="text-xs">Limit total members</FormDescription>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                            <FormField
                              control={form.control}
                              name="entryFee"
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className="font-bebas text-lg tracking-wide">Entry Fee ($)</FormLabel>
                                  <FormControl>
                                    <Input
                                      type="number"
                                      min="0"
                                      step="1"
                                      placeholder="Free"
                                      {...field}
                                      value={field.value ?? ""}
                                      data-testid="input-entry-fee"
                                      className="bg-background/50 border-primary/20"
                                    />
                                  </FormControl>
                                  <FormDescription className="text-xs">Cost to join (display only)</FormDescription>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          </div>
                          <p className="text-sm text-muted-foreground">
                            Set to 0 or leave blank for a free pool
                          </p>
                          {isPayoutModelChoiceEligible && (
                            <div
                              className="rounded-xl border border-border/40 bg-card/40 p-4 space-y-4"
                              data-testid="weekly-pickem-payout-model"
                            >
                              <div className="space-y-1">
                                <div className="font-bebas text-lg tracking-wide">How do winners get paid?</div>
                                <p className="text-xs leading-relaxed text-muted-foreground">
                                  Pick what fits your league. Most weekly pools use a fresh pot every week—we explain
                                  both ways below.
                                </p>
                              </div>
                              <FormField
                                control={form.control}
                                name="weeklyPickEmPayoutModel"
                                render={({ field }) => (
                                  <FormItem>
                                    <FormControl>
                                      <RadioGroup
                                        value={field.value}
                                        onValueChange={(v) => field.onChange(v as WeeklyPickEmPayoutModel)}
                                        className="space-y-3"
                                      >
                                        {WEEKLY_PICK_EM_PAYOUT_MODEL_OPTIONS.map((opt) => (
                                          <div
                                            key={opt.value}
                                            className={cn(
                                              "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors",
                                              field.value === opt.value
                                                ? "border-primary/50 bg-primary/5"
                                                : "border-border/40 hover:border-border/60",
                                            )}
                                          >
                                            <RadioGroupItem value={opt.value} id={`payout-model-${opt.value}`} className="mt-0.5" />
                                            <Label htmlFor={`payout-model-${opt.value}`} className="cursor-pointer space-y-1 font-normal">
                                              <span className="block text-sm font-semibold text-foreground">{opt.title}</span>
                                              <span className="block text-xs text-muted-foreground leading-relaxed">
                                                {opt.description}
                                              </span>
                                            </Label>
                                          </div>
                                        ))}
                                      </RadioGroup>
                                    </FormControl>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                              {effectiveWeeklyPickEmPayoutModel === "season_budget" && (
                                <p className="text-[11px] text-muted-foreground/90 border-t border-border/30 pt-3 leading-relaxed">
                                  Weekly prizes and end-of-season prizes both come from the same season payments. On
                                  step 3, the % you set is for what&apos;s left at the end—not for every dollar
                                  people paid in.
                                </p>
                              )}
                            </div>
                          )}
                          {isPayoutModelChoiceEligible && effectiveWeeklyPickEmPayoutModel === "period_pot" && (
                            <PeriodPotPreview
                              entryFee={formNumber(watchedEntryFee) ?? 0}
                              examplePlayerCount={prizeExampleCount}
                            />
                          )}
                          {isNflSeasonWeeklyBonus && (
                            <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-4" data-testid="weekly-bonus-settings">
                              <div className="flex items-start justify-between gap-4">
                                <div className="space-y-1">
                                  <div className="font-bebas text-lg tracking-wide">
                                    Add a Weekly Bonus Prize?
                                  </div>
                                  <p className="text-xs leading-relaxed text-muted-foreground">
                                    Weekly winner gets a percent of each entry (office-pool style). Below the player threshold, weekly stays off and entries fund season prizes only.
                                  </p>
                                </div>
                                <Switch
                                  checked={watchedWeeklyBonusEnabled === true}
                                  onCheckedChange={(checked) => {
                                    form.setValue("weeklyBonusEnabled", checked);
                                    if (checked && isNflSeasonWeeklyBonus && !formNumber(form.getValues("weeklyBonusPercent"))) {
                                      form.setValue("weeklyBonusPercent", 10);
                                    }
                                  }}
                                  data-testid="toggle-weekly-bonus"
                                />
                              </div>

                              {watchedWeeklyBonusEnabled === true && (
                                <div className="space-y-4 border-t border-primary/20 pt-4">
                                  <FormField
                                    control={form.control}
                                    name="weeklyBonusPercent"
                                    render={({ field }) => (
                                      <FormItem>
                                        <FormLabel className="font-bebas text-base tracking-wide">
                                          Weekly payout (% of entry)
                                        </FormLabel>
                                        <FormControl>
                                          <div className="relative">
                                            <Input
                                              type="number"
                                              min="1"
                                              max="100"
                                              step="1"
                                              placeholder="10"
                                              name={field.name}
                                              ref={field.ref}
                                              onBlur={field.onBlur}
                                              autoComplete="off"
                                              onChange={(e) => {
                                                const raw = e.target.value;
                                                if (raw === "") {
                                                  field.onChange(undefined);
                                                  return;
                                                }
                                                const n = e.target.valueAsNumber;
                                                field.onChange(Number.isFinite(n) ? n : raw);
                                              }}
                                              value={field.value ?? ""}
                                              className="bg-background/50 border-primary/20 pr-8 placeholder:text-muted-foreground/50"
                                              data-testid="input-weekly-bonus-percent"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">%</span>
                                          </div>
                                        </FormControl>
                                        <FormDescription className="text-xs">
                                          {formNumber(watchedEntryFee) && formNumber(watchedWeeklyBonusPercent)
                                            ? `≈ $${weeklyPayoutFromPercent(formNumber(watchedEntryFee)!, formNumber(watchedWeeklyBonusPercent)!).toFixed(0)} per week winner (nearest $5)`
                                            : "100% = full entry back, like a $50 office pool on a $50 buy-in"}
                                        </FormDescription>
                                        <div className="flex flex-wrap gap-2 pt-1">
                                          {[5, 10, 25, 50, 100].map((pct) => (
                                            <Button
                                              key={pct}
                                              type="button"
                                              size="sm"
                                              variant={
                                                formNumber(field.value) === pct ? "default" : "outline"
                                              }
                                              className="h-7 text-xs"
                                              onClick={() => field.onChange(pct)}
                                            >
                                              {pct}%{pct === 100 ? " · entry back" : ""}
                                            </Button>
                                          ))}
                                        </div>
                                        <FormMessage />
                                      </FormItem>
                                    )}
                                  />
                                  <FormField
                                    control={form.control}
                                    name="weeklyBonusMinPlayers"
                                    render={({ field }) => (
                                      <FormItem>
                                        <FormLabel className="font-bebas text-base tracking-wide">
                                          Minimum players (auto)
                                        </FormLabel>
                                        <FormControl>
                                          <Input
                                            type="number"
                                            readOnly
                                            disabled
                                            value={field.value ?? ""}
                                            className="bg-muted/30 border-primary/20 opacity-100"
                                            data-testid="input-weekly-bonus-min-players"
                                          />
                                        </FormControl>
                                        <FormDescription className="text-xs">
                                          Calculated so {weeklyBonusWeeks} weeks of weekly prizes can be covered from entry fees.
                                        </FormDescription>
                                      </FormItem>
                                    )}
                                  />
                                  <NflWeeklyBonusPercentPreview
                                    entryFee={formNumber(watchedEntryFee) ?? 0}
                                    weeklyPercent={formNumber(watchedWeeklyBonusPercent) ?? 0}
                                  />
                                </div>
                              )}
                            </div>
                          )}
                          {isNhlSeasonBudgetWeeklyBonus && (
                            <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-4" data-testid="weekly-bonus-settings">
                              <div className="flex items-start justify-between gap-4">
                                <div className="space-y-1">
                                  <div className="font-bebas text-lg tracking-wide">
                                    Weekly prizes from the season pot
                                  </div>
                                  <p className="text-xs leading-relaxed text-muted-foreground">
                                    Optional fixed weekly payout when enough players are in the pool. Below the threshold, there is no weekly payout that week — entries stay in the season pot for end-of-season prizes.
                                  </p>
                                </div>
                                <Switch
                                  checked={watchedWeeklyBonusEnabled === true}
                                  onCheckedChange={(checked) => {
                                    form.setValue("weeklyBonusEnabled", checked);
                                  }}
                                  data-testid="toggle-weekly-bonus"
                                />
                              </div>

                              {watchedWeeklyBonusEnabled === true && (
                                <div className="space-y-4 border-t border-primary/20 pt-4">
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <FormField
                                      control={form.control}
                                      name="weeklyBonusAmount"
                                      render={({ field }) => (
                                        <FormItem>
                                          <FormLabel className="font-bebas text-base tracking-wide">Weekly prize amount</FormLabel>
                                          <FormControl>
                                            <div className="relative">
                                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                                              <Input
                                                type="number"
                                                min="0.01"
                                                step="0.01"
                                                placeholder="25.00"
                                                name={field.name}
                                                ref={field.ref}
                                                onBlur={field.onBlur}
                                                autoComplete="off"
                                                onChange={(e) => {
                                                  const raw = e.target.value;
                                                  if (raw === "") {
                                                    field.onChange(undefined);
                                                    return;
                                                  }
                                                  const n = e.target.valueAsNumber;
                                                  field.onChange(Number.isFinite(n) ? n : raw);
                                                }}
                                                value={field.value ?? ""}
                                                className="bg-background/50 border-primary/20 pl-7 placeholder:text-muted-foreground/50"
                                                data-testid="input-weekly-bonus-amount"
                                              />
                                            </div>
                                          </FormControl>
                                          <FormDescription className="text-xs">
                                            Fixed weekly payout when the player threshold is met
                                          </FormDescription>
                                          <FormMessage />
                                        </FormItem>
                                      )}
                                    />
                                    <FormField
                                      control={form.control}
                                      name="weeklyBonusMinPlayers"
                                      render={({ field }) => (
                                        <FormItem>
                                          <FormLabel className="font-bebas text-base tracking-wide">Minimum players required</FormLabel>
                                          <FormControl>
                                            <Input
                                              type="number"
                                              readOnly
                                              disabled
                                              value={field.value ?? ""}
                                              className="bg-muted/30 border-primary/20 opacity-100"
                                              data-testid="input-weekly-bonus-min-players"
                                            />
                                          </FormControl>
                                          <FormDescription className="text-xs">
                                            Auto-calculated from entry fee and weekly prize
                                          </FormDescription>
                                          <FormMessage />
                                        </FormItem>
                                      )}
                                    />
                                  </div>
                                  <NhlWeeklyBonusPreview
                                    control={form.control}
                                    examplePlayerCount={
                                      watchedMaxEntries && watchedMaxEntries > 0 ? watchedMaxEntries : 10
                                    }
                                    unlimitedMaxEntries={!watchedMaxEntries || watchedMaxEntries <= 0}
                                  />
                                </div>
                              )}
                            </div>
                          )}
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              onClick={() => {
                                const fee = watchedEntryFee;
                                if (!fee || fee <= 0) {
                                  setPrizes([{ amount: "100" }]);
                                  setCommissionerCut(0);
                                  setSelectedPreset("winner");
                                  setPrizeStep(3);
                                } else {
                                  setPrizeStep(2);
                                }
                              }}
                              className="font-bebas text-lg tracking-widest px-6"
                              data-testid="button-continue-step-5a"
                            >
                              Continue →
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* ─── SUB-STEP 5B — Commissioner Cut ─── */}
                      {prizeStep === 2 && (
                        <div className="space-y-6">
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setPrizeStep(1)}
                            className="text-sm text-muted-foreground -ml-2"
                          >
                            ← Back
                          </Button>

                          <div>
                            <h3 className="font-bebas text-lg tracking-wide">YOUR COMMISSIONER CUT</h3>
                            <p className="text-sm text-muted-foreground mt-1">
                              This is your share for organizing the pool. 0% is the default — your players will appreciate it.
                            </p>
                          </div>

                          <div className="rounded-xl border border-border/40 bg-card/60 p-6 space-y-3">
                            <div className="flex items-center gap-4">
                              <button
                                type="button"
                                onClick={() => setCommissionerCut(c => Math.max(0, c - 1))}
                                disabled={commissionerCut <= 0}
                                className="w-9 h-9 rounded-lg border border-border/60 bg-muted/30 flex items-center justify-center text-lg font-bold text-muted-foreground hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                aria-label="Decrease commissioner cut"
                              >
                                −
                              </button>
                              <span className="font-bebas text-3xl tracking-wide text-foreground w-16 text-center tabular-nums">
                                {commissionerCut}%
                              </span>
                              <button
                                type="button"
                                onClick={() => setCommissionerCut(c => Math.min(15, c + 1))}
                                disabled={commissionerCut >= 15}
                                className="w-9 h-9 rounded-lg border border-border/60 bg-muted/30 flex items-center justify-center text-lg font-bold text-muted-foreground hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                aria-label="Increase commissioner cut"
                              >
                                +
                              </button>
                              {commissionerCut > 0 && (
                                <span className="text-xs text-muted-foreground">
                                  {100 - commissionerCut}% goes to players
                                </span>
                              )}
                            </div>
                          </div>

                          {commissionerCut > 0 && (
                            <div className="flex items-center justify-between rounded-xl border border-border/40 bg-card/60 px-5 py-4">
                              <div>
                                <p className="font-bebas text-lg tracking-wide">Show your cut to players?</p>
                                <p className="text-xs text-muted-foreground">If off, players only see the prize breakdown — not your share.</p>
                              </div>
                              <Switch
                                checked={showCommissionerCut}
                                onCheckedChange={setShowCommissionerCut}
                              />
                            </div>
                          )}

                          <div className="flex justify-end">
                            <Button
                              type="button"
                              onClick={() => setPrizeStep(3)}
                              className="font-bebas text-lg tracking-widest px-6"
                              data-testid="button-continue-step-5b"
                            >
                              Continue →
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* ─── SUB-STEP 5C — Prize Split ─── */}
                      {prizeStep === 3 && (
                        <div className="space-y-6">
                          {watchedEntryFee && watchedEntryFee > 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => setPrizeStep(2)}
                              className="text-sm text-muted-foreground -ml-2"
                            >
                              ← Back
                            </Button>
                          )}

                          {(!watchedEntryFee || watchedEntryFee <= 0) && (
                            <div className="space-y-1 text-sm text-muted-foreground">
                              <p>This is a free pool — no prize setup needed.</p>
                              <p>Players compete for bragging rights! 🏆</p>
                            </div>
                          )}

                          {watchedEntryFee && watchedEntryFee > 0 && (
                            <div className="space-y-5">
                              <h3 className="font-bebas text-lg tracking-wide">HOW DO YOU WANT TO SPLIT THE POT?</h3>

                              {/* Prize split presets */}
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {PRIZE_PRESETS.map((preset) => {
                                  const isSelected = selectedPreset === preset.id;
                                  return (
                                    <button
                                      key={preset.id}
                                      type="button"
                                      onClick={() => setSelectedPreset(preset.id)}
                                      className={cn(
                                        "text-left rounded-xl border-2 p-3 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        isSelected
                                          ? "border-primary bg-primary/10 ring-2 ring-primary/20 ring-offset-1 ring-offset-background"
                                          : "border-border/40 bg-card/50 hover:border-primary/30 hover:bg-primary/5",
                                      )}
                                    >
                                      <div className="text-xl mb-1">{preset.icon}</div>
                                      <div className={cn("font-bebas text-sm tracking-wide leading-tight", isSelected ? "text-foreground" : "text-muted-foreground")}>
                                        {preset.label}
                                      </div>
                                      <div className="text-[10px] text-muted-foreground/70 mt-1 leading-snug">
                                        {preset.preview}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Custom prize inputs */}
                              {selectedPreset === "custom" && (
                                <div className="space-y-2">
                                  {prizes.map((prize, i) => (
                                    <div key={i} className="flex items-center gap-2">
                                      <span className="font-bebas text-sm text-muted-foreground w-10 shrink-0 text-right">
                                        {ORDINALS[i]}
                                      </span>
                                      <div className="relative flex-1">
                                        <Input
                                          type="number"
                                          min="0"
                                          max="100"
                                          step="1"
                                          placeholder={i === 0 ? "e.g. 80" : "0"}
                                          value={prize.amount}
                                          onChange={(e) => updatePrize(i, e.target.value)}
                                          data-testid={`input-prize-place-${i + 1}`}
                                          className={cn("pr-8 bg-background/50 border-primary/20", prizePctExceeds && "border-destructive/60 focus-visible:ring-destructive/40")}
                                        />
                                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/70 text-sm pointer-events-none">%</span>
                                      </div>
                                      {i > 0 ? (
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon"
                                          onClick={() => removePrize(i)}
                                          className="shrink-0 h-9 w-9 text-muted-foreground hover:text-destructive"
                                        >
                                          <X className="w-4 h-4" />
                                        </Button>
                                      ) : (
                                        <div className="w-9 shrink-0" />
                                      )}
                                    </div>
                                  ))}

                                  {prizes.length < 10 && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={addPrize}
                                      className="text-primary/70 hover:text-primary pl-0 h-8 text-sm"
                                      data-testid="button-add-prize-place"
                                    >
                                      + Add {ORDINALS[prizes.length]} Place Prize
                                    </Button>
                                  )}

                                  <p className={cn("text-xs", prizePctExceeds ? "text-destructive" : "text-muted-foreground")}>
                                    {prizePctExceeds
                                      ? `Total cannot exceed ${100 - commissionerCut}% — currently ${prizeAssignedPct.toFixed(1)}%`
                                      : <>
                                          <span className="text-foreground font-semibold">{prizeAssignedPct.toFixed(1)}%</span> assigned
                                          {" · "}
                                          <span className={cn("font-semibold", prizeRemainingPct < 0 ? "text-destructive" : "text-foreground")}>
                                            {prizeRemainingPct.toFixed(1)}%
                                          </span> remaining
                                        </>
                                    }
                                  </p>
                                </div>
                              )}

                              {/* Live payout example */}
                              <div className="rounded-lg bg-muted/20 border border-border/30 p-4 space-y-2">
                                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                  Example with {prizeExampleCount} players at ${prizeExampleFee} entry
                                  {" · "}
                                  {prizeExamplePotInfo.label} ={" "}
                                  <span className="text-foreground">${prizeExamplePotInfo.dollars}</span>
                                </p>
                                {prizeExamplePotInfo.sublabel && (
                                  <p className="text-[11px] text-muted-foreground">{prizeExamplePotInfo.sublabel}</p>
                                )}
                                <div className="space-y-1">
                                  {prizes.filter(p => parseFloat(p.amount) > 0).map((prize, i) => {
                                    const pct = parseFloat(prize.amount) || 0;
                                    const dollars = (pct / 100) * prizeExamplePotInfo.dollars;
                                    return (
                                      <div key={i} className="flex items-center justify-between text-xs">
                                        <span className="text-muted-foreground font-bebas tracking-wide">{ORDINALS[i]} place</span>
                                        <span className="text-foreground font-semibold">{pct}% → <span className="text-primary">${dollars.toFixed(0)}</span></span>
                                      </div>
                                    );
                                  })}
                                  {commissionerCut > 0 && (
                                    <div className="flex items-center justify-between text-xs border-t border-border/30 pt-1 mt-1">
                                      <span className="text-muted-foreground font-bebas tracking-wide">Commissioner</span>
                                      <span className="text-foreground font-semibold">{commissionerCut}% → <span className="text-amber-400">${((commissionerCut / 100) * prizeExamplePotInfo.dollars).toFixed(0)}</span></span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}

                          <div className="flex justify-end">
                            <Button
                              type="button"
                              onClick={() => setEditStep(null)}
                              className="font-bebas text-lg tracking-widest px-6"
                              data-testid="button-done-step-5"
                            >
                              Done →
                            </Button>
                          </div>
                        </div>
                      )}

                      {(prizeStep as number) === 999 && (() => {
                        const assignedPct = prizes.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
                        const remainingPct = 100 - commissionerCut - assignedPct;
                        const pctExceeds = assignedPct + commissionerCut > 100.5;
                        const exampleCount = watchedMaxEntries && watchedMaxEntries > 0 ? watchedMaxEntries : 10;
                        const pot = 100 - commissionerCut;

                        const PRESETS = [
                          {
                            id: "winner" as const,
                            icon: "🏆",
                            label: "Winner Takes All",
                            preview: `1st: ${pot}%`,
                          },
                          {
                            id: "top2" as const,
                            icon: "🥇🥈",
                            label: "Top 2",
                            preview: `1st: ${Math.round(pot * 0.8)}% · 2nd: ${Math.round(pot * 0.2)}%`,
                          },
                          {
                            id: "top3" as const,
                            icon: "🥇🥈🥉",
                            label: "Top 3",
                            preview: `1st: ${Math.round(pot * 0.7)}% · 2nd: ${Math.round(pot * 0.2)}% · 3rd: ${Math.round(pot * 0.1)}%`,
                          },
                          {
                            id: "custom" as const,
                            icon: "✏️",
                            label: "Custom",
                            preview: "Set your own splits",
                          },
                        ];

                        return (
                          <div className="space-y-5">

                            {/* A) Commissioner cut stepper */}
                            <div className="rounded-xl border border-border/40 bg-card/60 p-6 space-y-3">
                              <div>
                                <p className="font-bebas text-lg tracking-wide text-foreground">Your Commissioner Cut</p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                  This is your share for organizing the pool. 0% is the default — your players will appreciate it.
                                </p>
                              </div>
                              <div className="flex items-center gap-4">
                                <button
                                  type="button"
                                  onClick={() => setCommissionerCut(c => Math.max(0, c - 1))}
                                  disabled={commissionerCut <= 0}
                                  className="w-9 h-9 rounded-lg border border-border/60 bg-muted/30 flex items-center justify-center text-lg font-bold text-muted-foreground hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                  aria-label="Decrease commissioner cut"
                                >
                                  −
                                </button>
                                <span className="font-bebas text-3xl tracking-wide text-foreground w-16 text-center tabular-nums">
                                  {commissionerCut}%
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setCommissionerCut(c => Math.min(15, c + 1))}
                                  disabled={commissionerCut >= 15}
                                  className="w-9 h-9 rounded-lg border border-border/60 bg-muted/30 flex items-center justify-center text-lg font-bold text-muted-foreground hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                  aria-label="Increase commissioner cut"
                                >
                                  +
                                </button>
                                {commissionerCut > 0 && (
                                  <span className="text-xs text-muted-foreground">
                                    {100 - commissionerCut}% goes to players
                                  </span>
                                )}
                              </div>
                            </div>

                            {commissionerCut > 0 && (
                              <div className="flex items-center justify-between rounded-xl border border-border/40 bg-card/60 px-5 py-4">
                                <div>
                                  <p className="font-bebas text-lg tracking-wide">Show your cut to players?</p>
                                  <p className="text-xs text-muted-foreground">If off, players only see the prize breakdown — not your share.</p>
                                </div>
                                <Switch
                                  checked={showCommissionerCut}
                                  onCheckedChange={setShowCommissionerCut}
                                />
                              </div>
                            )}

                            {/* B) Prize split presets */}
                            <div className="space-y-2">
                              <p className="font-bebas text-lg tracking-wide text-foreground">How do you want to split the pot?</p>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {PRESETS.map((preset) => {
                                  const isSelected = selectedPreset === preset.id;
                                  return (
                                    <button
                                      key={preset.id}
                                      type="button"
                                      onClick={() => setSelectedPreset(preset.id)}
                                      className={cn(
                                        "text-left rounded-xl border-2 p-3 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        isSelected
                                          ? "border-primary bg-primary/10 ring-2 ring-primary/20 ring-offset-1 ring-offset-background"
                                          : "border-border/40 bg-card/50 hover:border-primary/30 hover:bg-primary/5",
                                      )}
                                    >
                                      <div className="text-xl mb-1">{preset.icon}</div>
                                      <div className={cn("font-bebas text-sm tracking-wide leading-tight", isSelected ? "text-foreground" : "text-muted-foreground")}>
                                        {preset.label}
                                      </div>
                                      <div className="text-[10px] text-muted-foreground/70 mt-1 leading-snug">
                                        {preset.preview}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* C) Manual prize inputs — only when custom */}
                            {selectedPreset === "custom" && (
                              <div className="space-y-2">
                                {prizes.map((prize, i) => (
                                  <div key={i} className="flex items-center gap-2">
                                    <span className="font-bebas text-sm text-muted-foreground w-10 shrink-0 text-right">
                                      {ORDINALS[i]}
                                    </span>
                                    <div className="relative flex-1">
                                      <Input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="1"
                                        placeholder={i === 0 ? "e.g. 80" : "0"}
                                        value={prize.amount}
                                        onChange={(e) => updatePrize(i, e.target.value)}
                                        data-testid={`input-prize-place-${i + 1}`}
                                        className={cn("pr-8 bg-background/50 border-primary/20", pctExceeds && "border-destructive/60 focus-visible:ring-destructive/40")}
                                      />
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/70 text-sm pointer-events-none">%</span>
                                    </div>
                                    {i > 0 ? (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => removePrize(i)}
                                        className="shrink-0 h-9 w-9 text-muted-foreground hover:text-destructive"
                                      >
                                        <X className="w-4 h-4" />
                                      </Button>
                                    ) : (
                                      <div className="w-9 shrink-0" />
                                    )}
                                  </div>
                                ))}

                                {prizes.length < 10 && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={addPrize}
                                    className="text-primary/70 hover:text-primary pl-0 h-8 text-sm"
                                    data-testid="button-add-prize-place"
                                  >
                                    + Add {ORDINALS[prizes.length]} Place Prize
                                  </Button>
                                )}

                                <p className={cn("text-xs", pctExceeds ? "text-destructive" : "text-muted-foreground")}>
                                  {pctExceeds
                                    ? `Total cannot exceed ${100 - commissionerCut}% — currently ${assignedPct.toFixed(1)}%`
                                    : <>
                                        <span className="text-foreground font-semibold">{assignedPct.toFixed(1)}%</span> assigned
                                        {" · "}
                                        <span className={cn("font-semibold", remainingPct < 0 ? "text-destructive" : "text-foreground")}>
                                          {remainingPct.toFixed(1)}%
                                        </span> remaining
                                      </>
                                  }
                                </p>
                              </div>
                            )}

                            {/* D) Live example payout summary */}
                            {watchedEntryFee != null && watchedEntryFee > 0 && (
                              <div className="rounded-lg bg-muted/20 border border-border/30 p-4 space-y-2">
                                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                  Example with {exampleCount} players at ${Math.round(watchedEntryFee)} entry
                                  {" · "}
                                  Pot = <span className="text-foreground">${Math.round(watchedEntryFee) * exampleCount}</span>
                                </p>
                                <div className="space-y-1">
                                  {prizes.filter(p => parseFloat(p.amount) > 0).map((prize, i) => {
                                    const pct = parseFloat(prize.amount) || 0;
                                    const dollars = (pct / 100) * Math.round(watchedEntryFee) * exampleCount;
                                    return (
                                      <div key={i} className="flex items-center justify-between text-xs">
                                        <span className="text-muted-foreground font-bebas tracking-wide">{ORDINALS[i]} place</span>
                                        <span className="text-foreground font-semibold">{pct}% → <span className="text-primary">${dollars.toFixed(0)}</span></span>
                                      </div>
                                    );
                                  })}
                                  {commissionerCut > 0 && (
                                    <div className="flex items-center justify-between text-xs border-t border-border/30 pt-1 mt-1">
                                      <span className="text-muted-foreground font-bebas tracking-wide">Commissioner</span>
                                      <span className="text-foreground font-semibold">{commissionerCut}% → <span className="text-amber-400">${((commissionerCut / 100) * Math.round(watchedEntryFee) * exampleCount).toFixed(0)}</span></span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  ) : (
                    <div className="pl-11 text-sm text-muted-foreground">{prizeSummary}</div>
                  )}
                </section>
              )}

              {/* ═══════════ STEP 6 — Review & Create ═══════════ */}
              {!isStepLocked(6) && (
                <section ref={step6Ref} className="space-y-3 scroll-mt-24">
                  <StepHeader n={6} title="Review & Create" />
                  <div className="rounded-xl border border-primary/30 bg-card/60 p-5 space-y-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground uppercase tracking-wider text-xs">Sport</span>
                      <span className="text-foreground font-semibold">{sportMeta?.label}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground uppercase tracking-wider text-xs">Pool Type</span>
                      <span className="text-foreground font-semibold">{poolTypeLabel}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground uppercase tracking-wider text-xs">Name</span>
                      <span className="text-foreground font-semibold">{watchedName}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground uppercase tracking-wider text-xs">Entry Fee</span>
                      <span className="text-foreground font-semibold">{watchedEntryFee && watchedEntryFee > 0 ? `$${Math.round(watchedEntryFee)}` : "Free"}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground uppercase tracking-wider text-xs">Max Entries</span>
                      <span className="text-foreground font-semibold">{watchedMaxEntries && watchedMaxEntries > 0 ? String(watchedMaxEntries) : "Unlimited"}</span>
                    </div>
                    {isPayoutModelChoiceEligible && (
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Payout model</span>
                        <span className="text-foreground font-semibold">
                          {
                            WEEKLY_PICK_EM_PAYOUT_MODEL_OPTIONS.find(
                              (o) => o.value === effectiveWeeklyPickEmPayoutModel,
                            )?.title
                          }
                        </span>
                      </div>
                    )}
                    {watchedWeeklyBonusEnabled === true && isWeeklyBonusEligible && weeklyBonusAmount > 0 && weeklyBonusMinPlayers > 0 && (
                      <div className="border-t border-border/30 pt-3 space-y-1">
                        <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">Weekly bonus</p>
                        {isNflSeasonWeeklyBonus && formNumber(watchedWeeklyBonusPercent) != null && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">Weekly payout percent</span>
                            <span className="text-foreground font-semibold">{formNumber(watchedWeeklyBonusPercent)}% of entry</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Weekly payout (when threshold met)</span>
                          <span className="text-foreground font-semibold">${weeklyBonusAmount.toFixed(2)}</span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Minimum players required</span>
                          <span className="text-foreground font-semibold">{weeklyBonusMinPlayers}</span>
                        </div>
                      </div>
                    )}
                    <div className="border-t border-border/30 pt-3">
                      <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">Prize Breakdown</p>
                      <div className="space-y-1">
                        {prizes.filter(p => parseFloat(p.amount) > 0).map((p, i) => (
                          <div key={i} className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground font-bebas tracking-wide">{ORDINALS[i]} place</span>
                            <span className="text-foreground font-semibold">{parseFloat(p.amount)}%</span>
                          </div>
                        ))}
                        {commissionerCut > 0 && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground font-bebas tracking-wide">Commissioner</span>
                            <span className="text-amber-400 font-semibold">{commissionerCut}%</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  {/* Soft warning when the starting slate has ≤ 5 games */}
                  {(
                    // MLB crazy_8s: sufficient (≥4) but still ≤ 5 games today
                    (isMlbCrazyEights && !mlbCheckLoading && mlbCheck?.sufficient && (mlbCheck.count ?? 99) <= 5) ||
                    // All other weekly slate pools with a thin schedule
                    (!isMlbCrazyEights && isWeeklySlatePool && !slateCountLoading && slateCountData !== undefined && slateCountData.count >= 0 && slateCountData.count <= 5)
                  ) && (
                    <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 px-4 py-3 flex items-start gap-3">
                      <span className="text-yellow-400 shrink-0 mt-0.5">⚠️</span>
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        Only <span className="font-semibold text-foreground">
                          {isMlbCrazyEights ? mlbCheck?.count : slateCountData?.count}
                        </span> game{(isMlbCrazyEights ? (mlbCheck?.count ?? 0) : (slateCountData?.count ?? 0)) !== 1 ? "s" : ""} scheduled this week — picks will be limited. You can still create the pool.
                      </p>
                    </div>
                  )}

                  {isAdminUser && watchedSandboxMode && isMlbCrazyEights && (
                    <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 px-4 py-3 flex items-start gap-3">
                      <Zap className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        Sandbox mode uses the anchored 2025 MLB schedule for testing — today&apos;s live game count is ignored.
                      </p>
                    </div>
                  )}

                  {mlbHighHeatBlockedByLiveSlate ? (
                    <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 px-5 py-6 text-center space-y-2">
                      <div className="text-4xl">🎱</div>
                      <p className="font-semibold text-sm text-foreground">Not Enough Games Today</p>
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        Not enough games today — High Heat requires at least 4 MLB games. See you tomorrow! 🔥
                      </p>
                    </div>
                  ) : (
                    <Button
                      type="submit"
                      className="w-full font-bebas text-xl tracking-widest h-14"
                      disabled={createPool.isPending || (isMlbCrazyEights && mlbCheckLoading && !(isAdminUser && watchedSandboxMode))}
                      data-testid="button-submit-create-pool"
                    >
                      {createPool.isPending
                        ? "Creating..."
                        : isMlbCrazyEights && mlbCheckLoading
                          ? "Checking availability..."
                          : "Create Pool"}
                    </Button>
                  )}
                </section>
              )}

            </form>
          </Form>
        </div>
      </main>
    </div>
  );
}
