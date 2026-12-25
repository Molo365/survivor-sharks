import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import {
  getGetMeQueryKey,
  useGetUserBalance,
  useUpdateDisplayName,
  useUpdateRealName,
  useUpdateReminderPreferences,
} from "@workspace/api-client-react";
import type { AuthUser, UserBalanceActivePool, UserBalancePastPool } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { NavBar } from "@/components/NavBar";
import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { KeyRound, MessageSquare, Pencil, Trophy, Wallet, User, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { SportLogo } from "@/components/SportLogo";
import { SPORT_LABELS } from "@/lib/sport-branding";
import { invalidateAllPoolDetailQueries } from "@/lib/queryUtils";

const POOL_TYPE_LABELS: Record<string, string> = {
  season: "Survivor",
  weekly: "Weekly",
  mid_season: "Mid-Season",
  pickem: "Pick-Em",
  group_stage_predictor: "Group Stage",
  pickem_season: "Season Pick-Em",
  nfl_division_predictor: "Division Predictor",
  dirty_dozen: "Dirty Dozen",
  crazy_8s: "Crazy 8s",
  nfl_confidence: "Confidence",
  nfl_confidence_weekly: "Weekly Confidence",
  wc_bracket: "WC Bracket",
  mlb_bracket: "MLB Postseason Bracket",
  nfl_bracket: "NFL Playoff Bracket",
};

function formatMemberSince(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

function SportBadge({ sport }: { sport: string }) {
  return (
    <Badge
      variant="outline"
      className="inline-flex items-center gap-1 text-[10px] font-bebas tracking-wide px-1.5 py-0 border-primary/30 text-primary/70"
    >
      <SportLogo sport={sport} className="h-3.5 w-3.5 rounded-sm" />
      {SPORT_LABELS[sport] ?? sport.toUpperCase()}
    </Badge>
  );
}

function CardSkeleton() {
  return (
    <div className="rounded-xl border border-border/40 bg-card/60 p-4 space-y-2">
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-3 w-1/3" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-bebas text-2xl tracking-widest text-foreground/80">{children}</h2>
  );
}

function formatUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}

function weeklyLedgerSummary(
  ledger: NonNullable<UserBalanceActivePool["weeklyLedger"]>,
  meta: Pick<UserBalanceActivePool, "poolType" | "isRecurring" | "sport">,
): string {
  const isNflOneWeekConfidence =
    meta.poolType === "nfl_confidence_weekly" && meta.isRecurring === false;
  const isNbaAtsOneWeekend =
    meta.poolType === "nba_ats" && meta.isRecurring === false;
  const isPickemOneWeekContest =
    meta.poolType === "pickem" && meta.isRecurring === false;
  const isChampionsLeagueTournament =
    meta.sport === "championsleague" && meta.poolType === "pickem" && meta.isRecurring === true;
  const isOneShotContest =
    isNflOneWeekConfidence || isNbaAtsOneWeekend || isPickemOneWeekContest;
  const usesContestEntryCopy = isOneShotContest || isChampionsLeagueTournament;

  const parts: string[] = [];
  if (ledger.entryFeeRemaining > 0) {
    parts.push(
      usesContestEntryCopy
        ? `${formatUsd(ledger.entryFeeRemaining)} contest entry due`
        : `${formatUsd(ledger.entryFeeRemaining)} entry due`,
    );
  } else if (ledger.completedWeekCount > 0) {
    parts.push(usesContestEntryCopy ? "Contest entry paid" : "Entry caught up");
  }
  if (ledger.weeklyWon > 0) {
    parts.push(
      usesContestEntryCopy
        ? `${formatUsd(ledger.weeklyWon)} contest prize won`
        : `${formatUsd(ledger.weeklyWon)} won`,
    );
  }
  if (ledger.outstandingNet > 0) {
    parts.push(`You owe ${formatUsd(ledger.outstandingNet)}`);
  } else if (ledger.outstandingNet < 0) {
    parts.push(`You're owed ${formatUsd(Math.abs(ledger.outstandingNet))}`);
  } else if (ledger.entryFeeRemaining === 0 && ledger.weeklyWon > 0) {
    parts.push("Even");
  }
  return parts.join(" · ");
}

// ── Active pool card ─────────────────────────────────────────────────────────

function ActivePoolCard({ pool }: { pool: UserBalanceActivePool }) {
  return (
    <Link href={`/pools/${pool.poolId}`}>
      <Card className="shark-card hover:border-primary/50 transition-all duration-200 cursor-pointer">
        <CardContent className="p-4 flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <span className="font-bebas text-xl tracking-wide text-foreground leading-tight line-clamp-1">
              {pool.poolName}
            </span>
            <Badge className="shrink-0 text-[10px] bg-green-500/15 text-green-400 border border-green-500/30 hover:bg-green-500/20">
              In Progress
            </Badge>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <SportBadge sport={pool.sport} />
            <span className="text-xs text-muted-foreground">
              {POOL_TYPE_LABELS[pool.poolType] ?? pool.poolType}
            </span>
          </div>
          <div className="flex items-center justify-between mt-1 gap-2">
            <span className="text-xs text-muted-foreground">by {pool.commissionerName}</span>
            {!pool.weeklyLedger && (
              <span className="text-xs font-semibold text-foreground shrink-0">
                {pool.entryFee && pool.entryFee > 0 ? `$${pool.entryFee}` : "Free"}
              </span>
            )}
          </div>
          {pool.weeklyLedger && (
            <p className="text-[11px] leading-snug text-muted-foreground mt-0.5">
              {weeklyLedgerSummary(pool.weeklyLedger, pool)}
            </p>
          )}
          {pool.weeklyLedger && pool.weeklyLedger.completedWeekCount > 0 && (
            <p className="text-[10px] text-muted-foreground/70">
              {pool.sport === "championsleague" && pool.poolType === "pickem" && pool.weeklyLedger ? (
                <>
                  {pool.weeklyLedger.entryWeeksCollected}/{pool.weeklyLedger.completedWeekCount}{" "}
                  tournament {pool.weeklyLedger.completedWeekCount === 1 ? "entry" : "entries"} marked
                  collected
                </>
              ) : (pool.poolType === "nfl_confidence_weekly"
                || pool.poolType === "nba_ats"
                || pool.poolType === "pickem")
                && pool.isRecurring === false
                && pool.weeklyLedger ? (
                <>
                  {pool.weeklyLedger.entryWeeksCollected}/{pool.weeklyLedger.completedWeekCount}{" "}
                  contest {pool.weeklyLedger.completedWeekCount === 1 ? "entry" : "entries"} marked
                  collected
                </>
              ) : pool.poolType === "pickem_season" || pool.poolType === "nfl_confidence" ? (
                <>
                  {pool.weeklyLedger.entryWeeksCollected}/{pool.weeklyLedger.completedWeekCount}{" "}
                  season {pool.weeklyLedger.completedWeekCount === 1 ? "entry" : "entries"} marked
                  collected
                </>
              ) : pool.poolType === "season" || pool.poolType === "mid_season" ? (
                <>
                  {pool.weeklyLedger.entryWeeksCollected}/{pool.weeklyLedger.completedWeekCount}{" "}
                  survivor {pool.weeklyLedger.completedWeekCount === 1 ? "entry" : "entries"} marked
                  collected
                </>
              ) : (
                <>
                  {pool.weeklyLedger.entryWeeksCollected}/{pool.weeklyLedger.completedWeekCount}{" "}
                  weekly entries marked collected
                </>
              )}
            </p>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}

// ── Past pool card (balance view) ────────────────────────────────────────────

function BalancePastPoolCard({ pool }: { pool: UserBalancePastPool }) {
  const isFree = !pool.entryFee || pool.entryFee <= 0;
  const hasPrize = pool.prizeAmount != null && pool.prizeAmount > 0;

  const prizeLabel = isFree
    ? "Free pool"
    : hasPrize
      ? `Prize won: $${Math.round(pool.prizeAmount!)}`
      : "Prize won: $0";

  const prizeColor = hasPrize ? "text-green-400" : "text-muted-foreground/60";

  return (
    <Link href={`/pools/${pool.poolId}`}>
      <Card className="shark-card opacity-80 hover:opacity-100 hover:border-primary/40 transition-all duration-200 cursor-pointer">
        <CardContent className="p-4 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <span className="font-bebas text-xl tracking-wide text-foreground/90 leading-tight line-clamp-1">
              {pool.poolName}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <SportBadge sport={pool.sport} />
            <span className="text-xs text-muted-foreground">
              {POOL_TYPE_LABELS[pool.poolType] ?? pool.poolType}
            </span>
            {pool.finishPosition != null && (
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] px-1.5 py-0 font-semibold",
                  pool.finishPosition === 1
                    ? "border-amber-500/40 text-amber-400"
                    : pool.finishPosition === 2
                      ? "border-slate-400/40 text-slate-300"
                      : "border-orange-600/40 text-orange-400",
                )}
              >
                {pool.result === "won" && pool.finishPosition === 1 && (
                  <Trophy className="w-2.5 h-2.5 mr-0.5 inline" />
                )}
                {ordinal(pool.finishPosition)}
              </Badge>
            )}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {pool.winnerName ? (
                <span className="text-amber-400/80">
                  <Trophy className="w-2.5 h-2.5 inline mr-0.5" />
                  {pool.winnerName}
                </span>
              ) : (
                <span>by {pool.commissionerName}</span>
              )}
            </span>
            <span className={cn("text-xs font-medium shrink-0", prizeColor)}>
              {prizeLabel}
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

// ── Winnings header ──────────────────────────────────────────────────────────

function WinningsHeader({ pastPools }: { pastPools: UserBalancePastPool[] }) {
  const totalWon = pastPools.reduce((sum, p) => sum + (p.prizeAmount ?? 0), 0);
  const count = pastPools.length;
  return (
    <div>
      <h3 className="font-bebas text-2xl tracking-widest text-foreground">YOUR WINNINGS</h3>
      <p className="text-sm text-muted-foreground">
        {count} pool{count !== 1 ? "s" : ""} played · Total won: ${Math.round(totalWon).toLocaleString()}
      </p>
    </div>
  );
}

// ── History tab ──────────────────────────────────────────────────────────────

function HistoryTab({ pastPools }: { pastPools: UserBalancePastPool[] }) {
  const totalFees = pastPools.reduce((s, p) => s + (p.entryFee ?? 0), 0);
  const totalWon = pastPools.reduce((s, p) => s + (p.prizeAmount ?? 0), 0);

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-bebas text-2xl tracking-widest text-foreground">POOL HISTORY</h3>
        <p className="text-sm text-muted-foreground">
          {pastPools.length} pool{pastPools.length !== 1 ? "s" : ""} played
        </p>
      </div>

      <div className="divide-y divide-border/30">
        {pastPools.map((pool) => {
          const isFree = !pool.entryFee || pool.entryFee <= 0;
          const posLabel = pool.finishPosition != null ? ordinal(pool.finishPosition) : "Eliminated";

          return (
            <Link href={`/pools/${pool.poolId}`} key={pool.poolId}>
              <div className="py-3 px-2 flex flex-col gap-1.5 hover:bg-card/40 rounded transition-colors cursor-pointer">
                <span className="font-medium text-sm text-foreground leading-tight">
                  {pool.poolName}
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  <SportBadge sport={pool.sport} />
                  <span className="text-xs text-muted-foreground">
                    {POOL_TYPE_LABELS[pool.poolType] ?? pool.poolType}
                  </span>
                  <span className="text-xs text-muted-foreground">{posLabel}</span>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span>Entry fee: {isFree ? "Free" : `$${pool.entryFee}`}</span>
                  <span>Prize won: ${Math.round(pool.prizeAmount ?? 0)}</span>
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {pastPools.length > 0 && (
        <div className="border-t border-border/40 pt-4 space-y-1.5">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>Total entry fees</span>
            <span>${Math.round(totalFees).toLocaleString()}</span>
          </div>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>Total prizes won</span>
            <span>${Math.round(totalWon).toLocaleString()}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function Profile() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: balance, isLoading } = useGetUserBalance();
  const updateDisplayName = useUpdateDisplayName();
  const updateRealName = useUpdateRealName();
  const updateReminderPreferences = useUpdateReminderPreferences();
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [editingDisplayName, setEditingDisplayName] = useState(false);
  const [displayNameDraft, setDisplayNameDraft] = useState("");
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [realNameDraft, setRealNameDraft] = useState("");
  const [realNameError, setRealNameError] = useState<string | null>(null);
  const remindersEnabled = user?.remindersEnabled ?? false;

  useEffect(() => {
    setRealNameDraft(user?.realName ?? "");
  }, [user?.realName, user?.id]);

  const initials = (user?.displayName ?? user?.username ?? "?")
    .charAt(0)
    .toUpperCase();

  const setRemindersEnabled = (enabled: boolean) => {
    queryClient.setQueryData<AuthUser>(getGetMeQueryKey(), (cachedUser) =>
      cachedUser ? { ...cachedUser, remindersEnabled: enabled } : cachedUser,
    );
  };

  const handleReminderChange = (enabled: boolean) => {
    if (!user || updateReminderPreferences.isPending) return;

    const previousValue = remindersEnabled;
    setRemindersEnabled(enabled);

    updateReminderPreferences.mutate(
      { data: { enabled } },
      {
        onSuccess: ({ remindersEnabled: savedValue }) => {
          setRemindersEnabled(savedValue);
          toast({
            title: "Reminder preferences updated",
            description: savedValue
              ? "You'll receive email pick reminders."
              : "Email pick reminders are turned off.",
          });
        },
        onError: (error) => {
          setRemindersEnabled(previousValue);
          toast({
            variant: "destructive",
            title: "Couldn't update reminders",
            description: error.message || "Please try again.",
          });
        },
      },
    );
  };

  const startEditingDisplayName = () => {
    if (!user || updateDisplayName.isPending) return;
    setDisplayNameDraft(user.displayName ?? "");
    setDisplayNameError(null);
    setEditingDisplayName(true);
  };

  const cancelEditingDisplayName = () => {
    if (updateDisplayName.isPending) return;
    setDisplayNameError(null);
    setEditingDisplayName(false);
  };

  const handleDisplayNameSave = () => {
    if (!user || updateDisplayName.isPending) return;

    setDisplayNameError(null);
    updateDisplayName.mutate(
      { data: { displayName: displayNameDraft } },
      {
        onSuccess: ({ displayName }) => {
          queryClient.setQueryData<AuthUser>(getGetMeQueryKey(), (cachedUser) =>
            cachedUser ? { ...cachedUser, displayName } : cachedUser,
          );
          setEditingDisplayName(false);
          toast({ title: "Display name updated" });
        },
        onError: (error) => {
          setDisplayNameError(error.message || "Please try again.");
        },
      },
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <NavBar />
      <main className="container max-w-2xl mx-auto px-4 py-8 space-y-8">

        {/* ── Profile header ── */}
        <div className="flex flex-col items-center gap-3 text-center">
          <div
            className={cn(
              "w-20 h-20 rounded-full flex items-center justify-center",
              "bg-primary/20 border-2 border-primary/40 text-primary",
              "font-bebas text-4xl tracking-wide",
            )}
          >
            {initials}
          </div>
          <div>
            {editingDisplayName ? (
              <>
                <div className="flex items-center justify-center gap-2">
                  <Input
                    value={displayNameDraft}
                    onChange={(event) => setDisplayNameDraft(event.target.value)}
                    className="h-9 w-52 bg-background/50 text-center"
                    aria-label="Display name"
                    autoFocus
                    disabled={updateDisplayName.isPending}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") handleDisplayNameSave();
                      if (event.key === "Escape") cancelEditingDisplayName();
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleDisplayNameSave}
                    disabled={updateDisplayName.isPending}
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEditingDisplayName}
                    disabled={updateDisplayName.isPending}
                  >
                    Cancel
                  </Button>
                </div>
                {displayNameError && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {displayNameError}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <p className="font-bebas text-3xl tracking-wide text-foreground">
                    {user?.displayName ?? user?.username}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={startEditingDisplayName}
                    disabled={!user}
                    data-testid="button-edit-display-name"
                  >
                    <Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Edit display name
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Pool / board name — what shows on standings (e.g. El Puerco).
                </p>
              </>
            )}
            <p className="text-sm text-muted-foreground mt-1">@{user?.username}</p>
            {user?.createdAt && (
              <p className="text-xs text-muted-foreground/60 mt-0.5">
                Member since {formatMemberSince(user.createdAt)}
              </p>
            )}
          </div>

          <Card className="w-full max-w-md shark-card border-primary/25">
            <CardContent className="p-4 space-y-3 text-left">
              <div>
                <p className="font-medium text-sm">Name (People list)</p>
                <p className="text-xs text-muted-foreground">
                  Optional override for the{" "}
                  <span className="text-foreground/80">People</span> list (separate from your pool
                  name). If you leave this blank, others see your account username (
                  <span className="text-foreground/80">@{user?.username}</span>).
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  value={realNameDraft}
                  onChange={(e) => setRealNameDraft(e.target.value)}
                  placeholder="e.g. Smith, Andy"
                  className="bg-background/50"
                  disabled={updateRealName.isPending}
                  aria-label="Name"
                />
                <Button
                  type="button"
                  size="sm"
                  className="shrink-0"
                  disabled={updateRealName.isPending || !user}
                  onClick={() => {
                    if (!user) return;
                    setRealNameError(null);
                    updateRealName.mutate(
                      { data: { realName: realNameDraft.trim() || null } },
                      {
                        onSuccess: ({ realName }) => {
                          queryClient.setQueryData<AuthUser>(getGetMeQueryKey(), (cached) =>
                            cached ? { ...cached, realName } : cached,
                          );
                          void invalidateAllPoolDetailQueries(queryClient);
                          setRealNameDraft(realName ?? "");
                          toast({
                            title: "Name saved",
                            description: realName
                              ? "Reopen People in your pool to see it."
                              : "Cleared — People list will show your username again.",
                          });
                        },
                        onError: (error) => {
                          setRealNameError(error.message || "Please try again.");
                        },
                      },
                    );
                  }}
                >
                  Save real name
                </Button>
              </div>
              {user?.realName?.trim() ? (
                <p className="text-xs text-green-400/90">
                  Saved as: <span className="font-medium">{user.realName}</span>
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  People list shows:{" "}
                  <span className="font-medium text-foreground/90">{user?.username}</span>
                </p>
              )}
              {realNameError && (
                <p role="alert" className="text-xs text-destructive">{realNameError}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <Link
          href="/feedback"
          className="flex items-center justify-between gap-4 rounded-xl border border-border/40 bg-card/60 p-4 transition-colors hover:border-primary/50"
          data-testid="profile-feedback-link"
        >
          <div className="flex items-center gap-3">
            <MessageSquare className="h-5 w-5 text-primary" aria-hidden="true" />
            <div>
              <p className="font-medium text-sm">Contact &amp; Feedback</p>
              <p className="text-xs text-muted-foreground">Send a question, bug report, or idea</p>
            </div>
          </div>
          <span className="text-xs font-medium text-primary">Open</span>
        </Link>

        {/* ── Tabs ── */}
        <Tabs defaultValue="balance" className="space-y-6">
          <TabsList className="w-full">
            <TabsTrigger value="balance" className="flex-1 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5" />
              Balance
            </TabsTrigger>
            <TabsTrigger value="history" className="flex-1 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              History
            </TabsTrigger>
            <TabsTrigger value="account" className="flex-1 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" />
              Account
            </TabsTrigger>
          </TabsList>

          {/* ── BALANCE tab ── */}
          <TabsContent value="balance" className="space-y-8 mt-0">

            {/* Active Pools */}
            <section className="space-y-4">
              <SectionHeading>Active Pools</SectionHeading>
              {isLoading ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <CardSkeleton />
                  <CardSkeleton />
                </div>
              ) : !balance?.activePools.length ? (
                <p className="text-sm text-muted-foreground">No active pools right now.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {balance.activePools.map((pool) => (
                    <ActivePoolCard key={pool.poolId} pool={pool} />
                  ))}
                </div>
              )}
            </section>

            {/* Past Pools */}
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <SectionHeading>Past Pools</SectionHeading>
                <Link href="/past-pools">
                  <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground text-xs">
                    <History className="w-3.5 h-3.5" />
                    View all
                  </Button>
                </Link>
              </div>
              {isLoading ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <CardSkeleton />
                  <CardSkeleton />
                </div>
              ) : !balance?.pastPools.length ? (
                <p className="text-sm text-muted-foreground">No past pools yet.</p>
              ) : (
                <div className="space-y-4">
                  <WinningsHeader pastPools={balance.pastPools} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    {balance.pastPools.map((pool) => (
                      <BalancePastPoolCard key={pool.poolId} pool={pool} />
                    ))}
                  </div>
                </div>
              )}
            </section>
          </TabsContent>

          {/* ── HISTORY tab ── */}
          <TabsContent value="history" className="mt-0">
            {isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-8 w-40" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : !balance?.pastPools.length ? (
              <p className="text-sm text-muted-foreground">No past pools yet.</p>
            ) : (
              <HistoryTab pastPools={balance.pastPools} />
            )}
          </TabsContent>

          {/* ── ACCOUNT tab ── */}
          <TabsContent value="account" className="space-y-4 mt-0">
            <Card className="shark-card">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="font-medium text-sm">Password</p>
                  <p className="text-xs text-muted-foreground">Change your login password</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setChangePasswordOpen(true)}
                  className="flex items-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Change
                </Button>
              </CardContent>
            </Card>
            <Card className="shark-card">
              <CardContent className="p-4 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <Label htmlFor="email-pick-reminders" className="font-medium text-sm">
                    Email me pick reminders
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Get an email before your pool picks are due.
                  </p>
                </div>
                <Switch
                  id="email-pick-reminders"
                  data-testid="switch-email-pick-reminders"
                  checked={remindersEnabled}
                  disabled={!user || updateReminderPreferences.isPending}
                  onCheckedChange={handleReminderChange}
                />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

      </main>

      {changePasswordOpen && (
        <ChangePasswordDialog onClose={() => setChangePasswordOpen(false)} />
      )}
    </div>
  );
}
