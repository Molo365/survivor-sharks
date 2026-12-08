function offsetDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function generateWeekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => offsetDate(weekStart, i));
}

function generateAtsDays(weekendFriday: string): string[] {
  return [weekendFriday, offsetDate(weekendFriday, 1), offsetDate(weekendFriday, 2)];
}

/** Leaderboard day columns — Mon–Sun when weekStart is Monday; otherwise API bounds (Fri–Mon, CL matchdays, …). */
export function generateWeeklyLeaderboardDays(
  weekStart: string,
  weekEnd: string,
  options: { isNbaAts?: boolean; isSuperLeague?: boolean },
): string[] {
  if (options.isNbaAts) return generateAtsDays(weekStart);
  const fullCalendarWeekEnd = offsetDate(weekStart, 6);
  const usePeriodBounds = options.isSuperLeague || weekEnd < fullCalendarWeekEnd;
  if (usePeriodBounds) {
    const days: string[] = [];
    for (let cur = weekStart; cur <= weekEnd; cur = offsetDate(cur, 1)) {
      days.push(cur);
    }
    return days;
  }
  return generateWeekDays(weekStart);
}