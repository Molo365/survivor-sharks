import type { PickEmLeaderboardEntry } from "@workspace/api-client-react";

export type PrevWeekWinnerGroup = {
  entries: PickEmLeaderboardEntry[];
  correct: number;
  picked: number;
  prizeWon: number | null;
};

export function groupPrevWeekWinners(entries: PickEmLeaderboardEntry[]): PrevWeekWinnerGroup[] {
  const paidEntries = entries.filter((entry) => entry.prizeWon != null);
  const selectedEntries = paidEntries.length > 0
    ? paidEntries
    : entries.length > 0
      ? entries.filter((entry) => entry.correct === entries[0].correct)
      : [];

  const groups = new Map<string, PrevWeekWinnerGroup>();
  for (const entry of selectedEntries) {
    const rankKey = entry.prizeWon != null ? entry.rank : entry.correct;
    const key = `${rankKey}:${entry.correct}:${entry.picked}:${entry.prizeWon ?? "none"}`;
    const existing = groups.get(key);
    if (existing) {
      existing.entries.push(entry);
    } else {
      groups.set(key, {
        entries: [entry],
        correct: entry.correct,
        picked: entry.picked,
        prizeWon: entry.prizeWon ?? null,
      });
    }
  }

  return Array.from(groups.values());
}

export function buildPrevWeekWinnerGroups(
  prevWeekResults: { hasResults?: boolean; entries?: PickEmLeaderboardEntry[] } | undefined,
): PrevWeekWinnerGroup[] {
  if (!prevWeekResults?.entries?.length) return [];
  const entries = prevWeekResults.hasResults
    ? prevWeekResults.entries
    : prevWeekResults.entries.filter((entry) => entry.picked > 0);
  if (entries.length === 0) return [];
  return groupPrevWeekWinners(entries);
}

export function formatPickEmPeriodRange(weekStart: string, weekEnd: string): string {
  const fmt = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  return `${fmt(weekStart)} – ${fmt(weekEnd)}`;
}