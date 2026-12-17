import { Router } from "express";
import { db } from "@workspace/db";
import { poolsTable, sandboxGameScoresTable } from "@workspace/db";
import {
  calendarSurvivorNextPeriodOpensAt,
  calendarSurvivorPlatformPromotionDeferred,
  isCalendarSurvivorSeasonPool,
  resolveCalendarSurvivorPeriodLastDayEt,
} from "../lib/calendar-survivor-platform-promotion";
import { eq, and, isNotNull } from "drizzle-orm";
import { requireAdmin, requireAuth } from "../middlewares/auth";
import {
  getMlbWeekBounds,
  MLB_SANDBOX_ANCHOR,
  fetchMlbWeekGames,
  fetchGamesForDate,
  fetchNflGamesByWeek,
  getNhlWeekBounds,
  fetchNhlGamesByWeek,
  NHL_SANDBOX_ANCHOR,
  getNbaWeekBounds,
  getNbaWeekendBounds,
  fetchNbaGamesByWeek,
  NBA_SANDBOX_ANCHOR,
  getTodayEtDate,
  formatDateEt,
  formatCalendarDateEt,
  getDailyPickDeadline,
  isDailyPickDeadlinePassed,
  type EspnGame,
} from "../lib/espn";
import { getSandboxGamesForWeek, NFL_TEAM_INFO } from "../lib/nfl2025Schedule";
import { nbaSurvivorWeekLabel } from "../lib/nba-survivor-labels";
import { fetchNbaSurvivorGamesByWeek } from "../lib/nba-survivor-slate";
import { nhlSurvivorWeekLabel } from "../lib/nhl-survivor-slate";
import { nhlSaturdaySevenPmLockInstant } from "../lib/nhl-slate-reveal";
import { nflOfficePoolWeekSubmissionLocked } from "../lib/nfl-slate-reveal";
import { nflPlatformNextPeriodOpensAt } from "../lib/nfl-platform-promotion";

const router = Router({ mergeParams: true });

async function calendarSurvivorScheduleNextPeriodOpensAt(
  pool: typeof poolsTable.$inferSelect,
  now = new Date(),
): Promise<string | null> {
  if (!isCalendarSurvivorSeasonPool(pool)) return null;
  const platformPool = {
    id: pool.id,
    sport: pool.sport,
    poolType: pool.poolType,
    currentWeek: pool.currentWeek,
    createdAt: pool.createdAt,
    initialPeriodStart: pool.initialPeriodStart,
    sandboxMode: pool.sandboxMode,
  };
  if (!(await calendarSurvivorPlatformPromotionDeferred(platformPool, now))) return null;
  const periodLastDay = await resolveCalendarSurvivorPeriodLastDayEt(platformPool, pool.currentWeek);
  if (!periodLastDay) return null;
  return calendarSurvivorNextPeriodOpensAt(periodLastDay, now);
}

function formatTeam(t: EspnGame["homeTeam"], sport: string) {
  return {
    id: t.id,
    name: t.displayName,
    abbreviation: t.abbreviation,
    sport,
    logoUrl: t.logo ?? null,
    location: null,
    conference: null,
    division: null,
    flagUrl: null,
  };
}

function formatPitcher(sp: EspnGame["homeStartingPitcher"]) {
  if (!sp) return null;
  return { name: sp.name, photoUrl: null, era: sp.era, wins: sp.wins, losses: sp.losses };
}

function formatGame(g: EspnGame, sport: string, week: number, season: number) {
  return {
    id: g.id,
    sport,
    homeTeam: formatTeam(g.homeTeam, sport),
    awayTeam: formatTeam(g.awayTeam, sport),
    startTime: g.date,
    week,
    season,
    status: g.status,
    hasStarted: g.hasStarted,
    homeScore: g.homeScore ?? null,
    awayScore: g.awayScore ?? null,
    homeRecord: g.homeRecord ?? null,
    awayRecord: g.awayRecord ?? null,
    odds: null,
    awayMoneyline: null,
    homeMoneyline: null,
    awayPrimaryColor: null,
    homePrimaryColor: null,
    awayAlternateColor: null,
    homeAlternateColor: null,
    weather: null,
    liveState: g.liveState ?? null,
    awayPitcher: formatPitcher(g.awayStartingPitcher),
    homePitcher: formatPitcher(g.homeStartingPitcher),
    awayInjuries: [],
    homeInjuries: [],
    awayForm: [],
    homeForm: [],
  };
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// GET /api/pools/:poolId/schedule
router.get("/", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }

  // ── NFL Sandbox path ─────────────────────────────────────────────────────
  if (pool.sport === "nfl" && pool.sandboxMode) {
    const week = pool.currentWeek;
    const LOGO_BASE = "https://a.espncdn.com/i/teamlogos/nfl/500";

    const replayRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(
        eq(sandboxGameScoresTable.poolId, poolId),
        eq(sandboxGameScoresTable.week, week),
        isNotNull(sandboxGameScoresTable.gameStatus),
      ));

    if (replayRows.length > 0) {
      // Replay Mode — build game list entirely from sandbox_game_scores
      const days = new Map<string, any[]>();
      for (const r of replayRows) {
        const awayAbbr = r.awayTeam ?? "";
        const homeAbbr = r.homeTeam ?? "";
        const awayInfo = NFL_TEAM_INFO[awayAbbr];
        const homeInfo = NFL_TEAM_INFO[homeAbbr];
        const gameStatus = r.gameStatus ?? "scheduled";
        const status = gameStatus === "final" ? "final"
          : gameStatus !== "scheduled" ? "in_progress"
          : r.replayKickoff && new Date(r.replayKickoff) <= new Date() ? "in_progress"
          : "scheduled";
        const startTime = r.replayKickoff ? r.replayKickoff.toISOString() : "";
        const dateKey = startTime.slice(0, 10);
        if (!days.has(dateKey)) days.set(dateKey, []);
        days.get(dateKey)!.push({
          id: r.gameId,
          sport: "nfl",
          awayTeam: {
            id: awayInfo?.id ?? awayAbbr,
            name: awayInfo?.displayName ?? awayAbbr,
            abbreviation: awayAbbr,
            sport: "nfl",
            logoUrl: `${LOGO_BASE}/${awayAbbr.toLowerCase()}.png`,
            location: null, conference: null, division: null, flagUrl: null,
          },
          homeTeam: {
            id: homeInfo?.id ?? homeAbbr,
            name: homeInfo?.displayName ?? homeAbbr,
            abbreviation: homeAbbr,
            sport: "nfl",
            logoUrl: `${LOGO_BASE}/${homeAbbr.toLowerCase()}.png`,
            location: null, conference: null, division: null, flagUrl: null,
          },
          startTime,
          week,
          season: pool.season,
          status,
          hasStarted: status !== "scheduled",
          homeScore: r.homeScore ?? null,
          awayScore: r.awayScore ?? null,
          homeRecord: null,
          awayRecord: null,
          odds: null,
          awayMoneyline: null,
          homeMoneyline: null,
          awayPrimaryColor: null,
          homePrimaryColor: null,
          liveState: null,
        });
      }
      const sortedDays = Array.from(days.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([dateStr, games]) => {
          const [yr, mo, dy] = dateStr.split("-").map(Number);
          const dtForLabel = new Date(Date.UTC(yr, mo - 1, dy, 17, 0, 0));
          const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric" });
          return { date: dateStr, label: fmt.format(dtForLabel), games };
        });
      res.json({ week, days: sortedDays, sandboxMode: true, replayMode: true });
      return;
    }

    // Static sandbox fallback (no replay rows)
    const sandboxGames = getSandboxGamesForWeek(week);

    // Load any scores stored by simulate-grading so graded cards show final scores.
    const storedScoreRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, week)));
    const storedScores = new Map(storedScoreRows.map(r => [
      `${r.awayTeam}-${r.homeTeam}`,
      { homeScore: r.homeScore, awayScore: r.awayScore, gameStatus: r.gameStatus,
        replayKickoff: r.replayKickoff, homeTeam: r.homeTeam, awayTeam: r.awayTeam }
    ]));

    // Group by date
    const byDate = new Map<string, typeof sandboxGames>();
    for (const g of sandboxGames) {
      const date = g.gameTime.slice(0, 10);
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date)!.push(g);
    }
    const sortedDates = Array.from(byDate.keys()).sort();

    const days = sortedDates.map(dateStr => {
      const [yr, mo, dy] = dateStr.split("-").map(Number);
      const dtForLabel = new Date(Date.UTC(yr, mo - 1, dy, 17, 0, 0));
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric" });
      return {
        date: dateStr,
        label: fmt.format(dtForLabel),
        games: byDate.get(dateStr)!.map(g => {
          const awayInfo = NFL_TEAM_INFO[g.awayAbbr];
          const homeInfo = NFL_TEAM_INFO[g.homeAbbr];
          const scored = storedScores.get(`${g.awayAbbr}-${g.homeAbbr}`);
          return {
            id: g.id,
            sport: "nfl",
            awayTeam: { id: g.awayTeamId, name: awayInfo?.displayName ?? g.awayAbbr, abbreviation: g.awayAbbr, sport: "nfl", logoUrl: `${LOGO_BASE}/${g.awayAbbr.toLowerCase()}.png`, location: null, conference: null, division: null, flagUrl: null },
            homeTeam: { id: g.homeTeamId, name: homeInfo?.displayName ?? g.homeAbbr, abbreviation: g.homeAbbr, sport: "nfl", logoUrl: `${LOGO_BASE}/${g.homeAbbr.toLowerCase()}.png`, location: null, conference: null, division: null, flagUrl: null },
            startTime: scored?.replayKickoff ? scored.replayKickoff.toISOString() : g.gameTime,
            week,
            season: pool.season,
            status: scored?.gameStatus === "final" ? "final"
              : scored?.gameStatus && scored.gameStatus !== "scheduled" ? "in_progress"
              : scored?.replayKickoff && new Date(scored.replayKickoff) <= new Date() ? "in_progress"
              : "scheduled",
            hasStarted: scored?.gameStatus && scored.gameStatus !== "scheduled" ? true
              : scored?.replayKickoff && new Date(scored.replayKickoff) <= new Date() ? true
              : false,
            homeScore: scored?.homeScore ?? null,
            awayScore: scored?.awayScore ?? null,
            homeRecord: null,
            awayRecord: null,
            odds: null,
            awayMoneyline: null,
            homeMoneyline: null,
            awayPrimaryColor: null,
            homePrimaryColor: null,
            awayAlternateColor: null,
            homeAlternateColor: null,
            weather: null,
            liveState: null,
            awayPitcher: null,
            homePitcher: null,
            awayInjuries: [],
            homeInjuries: [],
            awayForm: [],
            homeForm: [],
          };
        }),
      };
    });

    const farFuture = "2099-01-01T00:00:00.000Z";
    res.json({
      weekLabel: `Week ${week} — Sandbox`,
      weekStart: sortedDates[0] ? `${sortedDates[0]}T00:00:00.000Z` : farFuture,
      weekEnd: sortedDates[sortedDates.length - 1] ? `${sortedDates[sortedDates.length - 1]}T23:59:59.000Z` : farFuture,
      deadline: farFuture,
      deadlinePassed: false,
      currentWeek: week,
      days,
    });
    return;
  }

  // ── NFL live path (non-sandbox) ───────────────────────────────────────────
  if (pool.sport === "nfl") {
    const week = pool.currentWeek;
    const nflSeasonType = pool.isPreseason ? 1 : 2;
    const nflGames = await fetchNflGamesByWeek(week, pool.season, nflSeasonType);

    const byDate = new Map<string, EspnGame[]>();
    for (const g of nflGames) {
      const dateStr = g.date.slice(0, 10);
      if (!byDate.has(dateStr)) byDate.set(dateStr, []);
      byDate.get(dateStr)!.push(g);
    }
    const sortedDates = Array.from(byDate.keys()).sort();

    const days = sortedDates.map(dateStr => {
      const [yr, mo, dy] = dateStr.split("-").map(Number);
      const dtForLabel = new Date(Date.UTC(yr!, mo! - 1, dy!, 17, 0, 0));
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric" });
      return {
        date: dateStr,
        label: fmt.format(dtForLabel),
        games: (byDate.get(dateStr) ?? []).map(g => formatGame(g, "nfl", week, pool.season)),
      };
    });

    const slateGameStartIsos = nflGames.map((g) => g.date);
    const officeSlatePickLocked = nflOfficePoolWeekSubmissionLocked(pool, slateGameStartIsos);
    const nextPeriodOpensAt = nflPlatformNextPeriodOpensAt(pool, nflGames);
    const farFuture = "2099-01-01T00:00:00.000Z";
    res.json({
      weekLabel: `Week ${week}`,
      weekStart: sortedDates[0] ? `${sortedDates[0]}T00:00:00.000Z` : farFuture,
      weekEnd: sortedDates[sortedDates.length - 1] ? `${sortedDates[sortedDates.length - 1]}T23:59:59.000Z` : farFuture,
      deadline: farFuture,
      deadlinePassed: officeSlatePickLocked,
      officeSlatePickLocked,
      currentWeek: week,
      nextPeriodOpensAt,
      days,
    });
    return;
  }

  // ── NHL sandbox path ──────────────────────────────────────────────────────
  // Uses the fixed NHL_SANDBOX_ANCHOR so "Week 1" always maps to the 2025-26
  // season opener (Oct 6-12), regardless of when the pool was actually created.
  if (pool.sport === "nhl" && pool.sandboxMode) {
    const week = pool.currentWeek;
    const bounds = getNhlWeekBounds(NHL_SANDBOX_ANCHOR, week);
    const allGames = await fetchNhlGamesByWeek(NHL_SANDBOX_ANCHOR, week, pool.isPreseason ? 1 : 2);

    // Load stored scores from simulate-grading so graded cards show final scores.
    const storedScoreRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, week)));
    const storedScores = new Map(storedScoreRows.map(r => [r.gameId, { homeScore: r.homeScore, awayScore: r.awayScore }]));

    // Group by ET date (same logic as live NHL path)
    const gamesByDate = new Map<string, EspnGame[]>();
    for (const dateStr of bounds.days) {
      gamesByDate.set(dateStr, []);
    }
    for (const g of allGames) {
      const dateStr = formatCalendarDateEt(new Date(g.date));
      if (gamesByDate.has(dateStr)) gamesByDate.get(dateStr)!.push(g);
    }
    for (const [, games] of gamesByDate) {
      games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }

    const farFuture = "2099-01-01T00:00:00.000Z";

    const days = bounds.days.map(dateStr => {
      // UTC noon is on this calendar date in ET in both EDT and EST.
      const utcDate = new Date(`${dateStr}T12:00:00Z`);
      const dow = utcDate.getUTCDay();
      const dayName = DAY_NAMES[dow] ?? "";
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" });
      const label = `${dayName}, ${fmt.format(utcDate)}`;
      const games = (gamesByDate.get(dateStr) ?? []).map(g => {
        const scored = storedScores.get(g.id);
        const base = formatGame(g, "nhl", week, pool.season);
        // Source finality purely from sandboxGameScoresTable — never leak real ESPN
        // status/scores. Before simulate-grading runs, reset to safe sandbox defaults
        // (mirrors the NFL sandbox pattern exactly).
        return scored
          ? { ...base, status: "final",     hasStarted: true,  homeScore: scored.homeScore, awayScore: scored.awayScore }
          : { ...base, status: "scheduled", hasStarted: false, homeScore: null,             awayScore: null };
      });
      return { date: dateStr, label, games };
    });

    const sandboxWeekLabel = pool.poolType === "season"
      ? `${nhlSurvivorWeekLabel(pool.createdAt, week, null, true)} — Sandbox`
      : `${bounds.weekLabel} — Sandbox`;

    res.json({
      weekLabel: sandboxWeekLabel,
      weekStart: bounds.weekStart.toISOString(),
      weekEnd: bounds.weekEnd.toISOString(),
      deadline: farFuture,
      deadlinePassed: false,
      currentWeek: week,
      days,
    });
    return;
  }

  // ── NHL live path ─────────────────────────────────────────────────────────
  if (pool.sport === "nhl") {
    const requestedWeek = req.query.week !== undefined ? parseInt(String(req.query.week), 10) : null;
    let week = requestedWeek ?? pool.currentWeek;
    if (requestedWeek !== null && (Number.isNaN(week) || week < 1 || week > pool.currentWeek)) {
      res.status(400).json({ error: `week must be between 1 and ${pool.currentWeek}` });
      return;
    }
    const bounds = getNhlWeekBounds(pool.createdAt, week, pool.initialPeriodStart);
    const allGames = await fetchNhlGamesByWeek(
      pool.createdAt,
      week,
      pool.isPreseason ? 1 : 2,
      pool.initialPeriodStart,
    );

    // Group games by ET date string (YYYY-MM-DD)
    const gamesByDate = new Map<string, EspnGame[]>();
    for (const dateStr of bounds.days) {
      gamesByDate.set(dateStr, []);
    }
    for (const g of allGames) {
      const dateStr = formatCalendarDateEt(new Date(g.date));
      if (gamesByDate.has(dateStr)) {
        gamesByDate.get(dateStr)!.push(g);
      }
    }
    for (const [, games] of gamesByDate) {
      games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }

    const days = bounds.days.map(dateStr => {
      // UTC noon is on this calendar date in ET in both EDT and EST.
      const utcDate = new Date(`${dateStr}T12:00:00Z`);
      const dow = utcDate.getUTCDay();
      const dayName = DAY_NAMES[dow] ?? "";
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" });
      const label = `${dayName}, ${fmt.format(utcDate)}`;
      const games = (gamesByDate.get(dateStr) ?? []).map(g => formatGame(g, "nhl", week, pool.season));
      return { date: dateStr, label, games };
    });

    const weekLabel = pool.poolType === "season"
      ? nhlSurvivorWeekLabel(pool.createdAt, week, pool.initialPeriodStart, pool.sandboxMode)
      : bounds.weekLabel;

    const saturdayEt = bounds.days[0] ?? null;
    const weekendKickoffs = allGames.map((g) => g.date);
    const poolLockAt = pool.poolType === "season" || pool.sandboxMode
      ? null
      : nhlSaturdaySevenPmLockInstant(weekendKickoffs, saturdayEt);
    const deadlineIso = poolLockAt?.toISOString() ?? bounds.weekEnd.toISOString();
    const deadlinePassed = poolLockAt
      ? Date.now() >= poolLockAt.getTime()
      : Date.now() >= bounds.weekEnd.getTime();

    const nextPeriodOpensAt = pool.poolType === "season"
      ? await calendarSurvivorScheduleNextPeriodOpensAt(pool)
      : null;

    res.json({
      weekLabel,
      weekStart: bounds.weekStart.toISOString(),
      weekEnd: bounds.weekEnd.toISOString(),
      deadline: deadlineIso,
      deadlinePassed,
      currentWeek: week,
      ...(nextPeriodOpensAt ? { nextPeriodOpensAt } : {}),
      days,
    });
    return;
  }

  // ── NBA sandbox path ──────────────────────────────────────────────────────
  // Uses the fixed NBA_SANDBOX_ANCHOR so "Week 1" always maps to the 2025-26
  // opening night week (Oct 22–28), regardless of when the pool was actually created.
  if (pool.sport === "nba" && pool.sandboxMode) {
    const week = pool.currentWeek;
    const isSurvivorSeason = pool.poolType === "season";
    const bounds = isSurvivorSeason
      ? getNbaWeekendBounds(NBA_SANDBOX_ANCHOR, week)
      : getNbaWeekBounds(NBA_SANDBOX_ANCHOR, week);
    const allGames = isSurvivorSeason
      ? await fetchNbaSurvivorGamesByWeek(NBA_SANDBOX_ANCHOR, week)
      : await fetchNbaGamesByWeek(NBA_SANDBOX_ANCHOR, week);

    const storedScoreRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, week)));
    const storedScores = new Map(storedScoreRows.map(r => [r.gameId, { homeScore: r.homeScore, awayScore: r.awayScore }]));

    const gamesByDate = new Map<string, EspnGame[]>();
    for (const dateStr of bounds.days) {
      gamesByDate.set(dateStr, []);
    }
    for (const g of allGames) {
      const dateStr = formatCalendarDateEt(new Date(g.date));
      if (gamesByDate.has(dateStr)) gamesByDate.get(dateStr)!.push(g);
    }
    for (const [, games] of gamesByDate) {
      games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }

    const farFuture = "2099-01-01T00:00:00.000Z";

    const days = bounds.days.map(dateStr => {
      // UTC noon is on this calendar date in ET in both EDT and EST.
      const utcDate = new Date(`${dateStr}T12:00:00Z`);
      const dow = utcDate.getUTCDay();
      const dayName = DAY_NAMES[dow] ?? "";
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" });
      const label = `${dayName}, ${fmt.format(utcDate)}`;
      const games = (gamesByDate.get(dateStr) ?? []).map(g => {
        const scored = storedScores.get(g.id);
        const base = formatGame(g, "nba", week, pool.season);
        // Source finality purely from sandboxGameScoresTable — never leak real ESPN
        // status/scores. Before simulate-grading runs, reset to safe sandbox defaults
        // so games appear as upcoming/pickable (mirrors the NHL sandbox pattern exactly).
        return scored
          ? { ...base, status: "final",     hasStarted: true,  homeScore: scored.homeScore, awayScore: scored.awayScore }
          : { ...base, status: "scheduled", hasStarted: false, homeScore: null,             awayScore: null };
      });
      return { date: dateStr, label, games };
    });

    const sandboxWeekLabel = pool.poolType === "season"
      ? `${nbaSurvivorWeekLabel(pool.createdAt, week, true)} — Sandbox`
      : `${bounds.weekLabel} — Sandbox`;

    res.json({
      weekLabel: sandboxWeekLabel,
      weekStart: bounds.weekStart.toISOString(),
      weekEnd: bounds.weekEnd.toISOString(),
      deadline: farFuture,
      deadlinePassed: false,
      currentWeek: week,
      days,
    });
    return;
  }

  // ── NBA live path ─────────────────────────────────────────────────────────
  if (pool.sport === "nba") {
    const week = pool.currentWeek;
    const isSurvivorSeason = pool.poolType === "season";
    const bounds = isSurvivorSeason
      ? getNbaWeekendBounds(pool.createdAt, week)
      : getNbaWeekBounds(pool.createdAt, week);
    const allGames = isSurvivorSeason
      ? await fetchNbaSurvivorGamesByWeek(pool.createdAt, week)
      : await fetchNbaGamesByWeek(pool.createdAt, week);

    const gamesByDate = new Map<string, EspnGame[]>();
    for (const dateStr of bounds.days) {
      gamesByDate.set(dateStr, []);
    }
    for (const g of allGames) {
      const dateStr = formatCalendarDateEt(new Date(g.date));
      if (gamesByDate.has(dateStr)) {
        gamesByDate.get(dateStr)!.push(g);
      }
    }
    for (const [, games] of gamesByDate) {
      games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }

    const days = bounds.days.map(dateStr => {
      // UTC noon is on this calendar date in ET in both EDT and EST.
      const utcDate = new Date(`${dateStr}T12:00:00Z`);
      const dow = utcDate.getUTCDay();
      const dayName = DAY_NAMES[dow] ?? "";
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" });
      const label = `${dayName}, ${fmt.format(utcDate)}`;
      const games = (gamesByDate.get(dateStr) ?? []).map(g => formatGame(g, "nba", week, pool.season));
      return { date: dateStr, label, games };
    });

    const weekLabel = pool.poolType === "season"
      ? nbaSurvivorWeekLabel(pool.createdAt, week, pool.sandboxMode)
      : bounds.weekLabel;

    const nextPeriodOpensAt = isSurvivorSeason
      ? await calendarSurvivorScheduleNextPeriodOpensAt(pool)
      : null;

    res.json({
      weekLabel,
      weekStart: bounds.weekStart.toISOString(),
      weekEnd: bounds.weekEnd.toISOString(),
      deadline: bounds.weekEnd.toISOString(),
      deadlinePassed: Date.now() >= bounds.weekEnd.getTime(),
      currentWeek: week,
      ...(nextPeriodOpensAt ? { nextPeriodOpensAt } : {}),
      days,
    });
    return;
  }

  // ── MLB sandbox path ─────────────────────────────────────────────────────
  if (pool.sport === "mlb" && pool.sandboxMode) {
    const week = pool.currentWeek;
    const bounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, week);
    const allGames = await fetchMlbWeekGames(bounds.espnDates);

    const storedScoreRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, week)));
    const storedScores = new Map(storedScoreRows.map(r => [r.gameId, { homeScore: r.homeScore, awayScore: r.awayScore }]));

    const gamesByDate = new Map<string, EspnGame[]>();
    for (const dateStr of bounds.days) {
      gamesByDate.set(dateStr, []);
    }
    for (const g of allGames) {
      const dateStr = formatCalendarDateEt(new Date(g.date));
      if (gamesByDate.has(dateStr)) gamesByDate.get(dateStr)!.push(g);
    }
    for (const [, games] of gamesByDate) {
      games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    }

    const farFuture = "2099-01-01T00:00:00.000Z";
    const days = bounds.days.map(dateStr => {
      const utcDate = new Date(`${dateStr}T12:00:00Z`);
      const dow = utcDate.getUTCDay();
      const dayName = DAY_NAMES[dow] ?? "";
      const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" });
      const label = `${dayName}, ${fmt.format(utcDate)}`;
      const games = (gamesByDate.get(dateStr) ?? []).map(g => {
        const scored = storedScores.get(g.id);
        const base = formatGame(g, "mlb", week, pool.season);
        return scored
          ? { ...base, status: "final", hasStarted: true, homeScore: scored.homeScore, awayScore: scored.awayScore }
          : { ...base, status: "scheduled", hasStarted: false, homeScore: null, awayScore: null };
      });
      return { date: dateStr, label, games };
    });

    res.json({
      weekLabel: `${bounds.weekLabel} — Sandbox`,
      weekStart: bounds.weekStart.toISOString(),
      weekEnd: bounds.weekEnd.toISOString(),
      deadline: farFuture,
      deadlinePassed: false,
      currentWeek: week,
      days,
    });
    return;
  }

  const bounds = getMlbWeekBounds(pool.createdAt, pool.currentWeek);

  // Fetch all MLB games for the week (7 parallel ESPN calls)
  const allGames = await fetchMlbWeekGames(bounds.espnDates);

  // Group games by ET date string (YYYY-MM-DD)
  const gamesByDate = new Map<string, EspnGame[]>();
  for (const dateStr of bounds.days) {
    gamesByDate.set(dateStr, []);
  }

  for (const g of allGames) {
    // Determine ET date of game start
    const ET_OFFSET_MS = 4 * 60 * 60 * 1000;
    const etMs = new Date(g.date).getTime() - ET_OFFSET_MS;
    const etDate = new Date(etMs);
    const year = etDate.getUTCFullYear();
    const month = String(etDate.getUTCMonth() + 1).padStart(2, "0");
    const day = String(etDate.getUTCDate()).padStart(2, "0");
    const dateStr = `${year}-${month}-${day}`;

    if (gamesByDate.has(dateStr)) {
      gamesByDate.get(dateStr)!.push(g);
    }
  }

  // Sort games within each day by start time
  for (const [, games] of gamesByDate) {
    games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }

  // Build day schedule entries
  const days = bounds.days.map(dateStr => {
    const [yearStr, monthStr, dayStr] = dateStr.split("-");
    // Build Date object for ET midnight → UTC
    const ET_OFFSET_MS = 4 * 60 * 60 * 1000;
    const etMidnight = new Date(`${yearStr}-${monthStr}-${dayStr}T00:00:00Z`);
    const utcDate = new Date(etMidnight.getTime() + ET_OFFSET_MS);
    const dow = utcDate.getUTCDay();
    const dayName = DAY_NAMES[dow] ?? "";

    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      month: "long",
      day: "numeric",
    });
    const label = `${dayName}, ${fmt.format(utcDate)}`;

    const games = (gamesByDate.get(dateStr) ?? []).map(g =>
      formatGame(g, pool.sport, pool.currentWeek, pool.season)
    );

    return { date: dateStr, label, games };
  });

  res.json({
    weekLabel: bounds.weekLabel,
    weekStart: bounds.weekStart.toISOString(),
    weekEnd: bounds.weekEnd.toISOString(),
    deadline: bounds.deadline.toISOString(),
    deadlinePassed: bounds.deadlinePassed,
    currentWeek: pool.currentWeek,
    days,
  });
});

// GET /api/pools/:poolId/schedule/daily — MLB slate for a given ET date (defaults to today)
router.get("/daily", requireAuth, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) {
    res.status(404).json({ error: "Pool not found" });
    return;
  }

  const todayEt = getTodayEtDate();
  const dateParam = typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
    ? req.query.date
    : todayEt;

  // Convert YYYY-MM-DD → YYYYMMDD for the ESPN API
  const espnDate = dateParam.replace(/-/g, "");

  let games: EspnGame[];
  const storedScores = new Map<string, { homeScore: number | null; awayScore: number | null }>();
  if (pool.sandboxMode && pool.sport === "mlb") {
    const [ry2, rm2, rd2] = dateParam.split("-").map(Number);
    const dow = new Date(Date.UTC(ry2, rm2 - 1, rd2)).getUTCDay();
    const mondayOffset = dow === 0 ? 6 : dow - 1;
    const anchorBounds = getMlbWeekBounds(MLB_SANDBOX_ANCHOR, pool.currentWeek);
    const sandboxDayDate = new Date(anchorBounds.weekStart.getTime() + mondayOffset * 24 * 60 * 60 * 1000);
    const sandboxDay = sandboxDayDate.toISOString().slice(0, 10);
    games = await fetchGamesForDate("mlb", sandboxDay.replace(/-/g, ""));
    const storedScoreRows = await db
      .select()
      .from(sandboxGameScoresTable)
      .where(and(eq(sandboxGameScoresTable.poolId, poolId), eq(sandboxGameScoresTable.week, pool.currentWeek)));
    for (const r of storedScoreRows) {
      storedScores.set(r.gameId, { homeScore: r.homeScore, awayScore: r.awayScore });
    }
  } else {
    games = await fetchGamesForDate("mlb", espnDate);
  }
  games.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const deadline = pool.sandboxMode ? null : getDailyPickDeadline(games);
  const deadlinePassed = pool.sandboxMode ? false : isDailyPickDeadlinePassed(games);
  const firstGameTime = games.length > 0 ? games[0].date : null;

  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  // Build a noon-ET timestamp for the selected date so the label is always correct
  const [yr, mo, dy] = dateParam.split("-").map(Number);
  const dateForLabel = new Date(Date.UTC(yr, mo - 1, dy, 17, 0, 0)); // 17:00 UTC = noon EDT
  const label = fmt.format(dateForLabel);

  res.json({
    date: dateParam,
    label,
    deadline: deadline?.toISOString() ?? null,
    deadlinePassed,
    firstGameTime,
    currentDay: pool.currentWeek,
    games: games.map(g => {
      const base = formatGame(g, pool.sport, pool.currentWeek, pool.season);
      const scored = storedScores.get(g.id);
      if (!scored) return base;
      return {
        ...base,
        status: "final",
        hasStarted: true,
        homeScore: scored.homeScore,
        awayScore: scored.awayScore,
      };
    }),
  });
});

// PATCH /api/pools/:poolId/schedule/sandbox-week — set sandbox week (admin only)
router.patch("/sandbox-week", requireAuth, requireAdmin, async (req, res) => {
  const poolId = parseInt(String(req.params.poolId));

  const [pool] = await db.select().from(poolsTable).where(eq(poolsTable.id, poolId)).limit(1);
  if (!pool) { res.status(404).json({ error: "Pool not found" }); return; }

  // Clamp week to a sport-appropriate maximum:
  // NFL has 18 regular-season weeks; NHL regular season spans ~26 weeks;
  // NBA sandbox uses a Nov 2025 anchor — weeks 1-12 covers through late Jan 2026.
  const maxWeek = pool.sport === "mlb" ? 27 : pool.sport === "nhl" ? 26 : pool.sport === "nba" ? 12 : 18;
  const week = Math.max(1, Math.min(maxWeek, parseInt(String(req.body.week)) || 1));
  // Write both so currentWeek is always the authoritative source of truth.
  // sandboxWeek stays in sync as a mirror; all consumers read currentWeek directly.
  await db.update(poolsTable).set({ sandboxWeek: week, currentWeek: week }).where(eq(poolsTable.id, poolId));
  res.json({ week });
});

export default router;
