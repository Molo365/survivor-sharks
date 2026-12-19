import { Router, type IRouter } from "express";
import { requireAuth } from "../middlewares/auth";
import healthRouter from "./health";
import authRouter from "./auth";
import poolsRouter from "./pools";
import picksRouter from "./picks";
import scheduleRouter from "./schedule";
import gridRouter from "./grid";
import resultsRouter from "./results";
import eliminationsRouter from "./eliminations";
import leaderboardRouter from "./leaderboard";
import teamsRouter from "./teams";
import adminRouter from "./admin";
import adminAuthRouter from "./adminAuth";
import adminPanelRouter from "./adminPanel";
import agentRouter from "./agent";
import pickemRouter from "./pickem";
import gspRouter from "./gsp";
import ndpRouter from "./ndp";
import nhlNdpRouter from "./nhl-ndp";
import dashboardRouter from "./dashboard";
import crazyEightsRouter from "./crazy-eights";
import nflConfidenceRouter from "./nfl-confidence";
import nflConfidenceWeeklyRouter from "./nfl-confidence-weekly";
import pickemSeasonRouter from "./pickem-season";
import survivorSeasonRouter from "./survivor-season";
import nbaAtsRouter from "./nba-ats";
import bracketRouter from "./bracket";
import mlbBracketRouter from "./mlb-bracket";
import nflBracketRouter from "./nfl-bracket";
import scoresRouter from "./scores";
import picksSummaryRouter from "./picks-summary";
import usersRouter from "./users";
import replayRouter from "./replay";
import finalResultsRouter from "./final-results";
import pickStatusRouter from "./pick-status";
import { getMaintenanceState } from "../lib/maintenance";
import { espnHttpFetch } from "../lib/espn-http";
import feedbackRouter from "./feedback";
import broadcastRouter from "./broadcast";
import sportPoolStatusRouter from "./sport-pool-status";
import nflMatchupRouter from "./nfl-matchup";
import nbaMatchupRouter from "./nba-matchup";
import nhlMatchupRouter from "./nhl-matchup";
import soccerFormRouter from "./soccer-form";
import { getNdpLockState } from "../lib/ndp-lock";
import { getNhlNdpLockState } from "../lib/nhl-ndp-lock";

const router: IRouter = Router();

router.get("/maintenance-status", async (req, res) => {
  const state = await getMaintenanceState();
  res.setHeader("Cache-Control", "no-store");
  res.json({
    enabled: state.enabled,
    message: state.message,
    canBypass: req.user?.role === "admin",
  });
});

// GET /api/config — public feature flags (no auth required)
router.get("/config", (_req, res) => {
  const betaMessage = process.env.BETA_BANNER_MESSAGE?.trim();
  res.json({
    poolCreationOpen: process.env.POOL_CREATION_OPEN === "true",
    betaBannerEnabled: process.env.BETA_BANNER_ENABLED === "true",
    betaBannerMessage: betaMessage && betaMessage.length > 0 ? betaMessage : null,
  });
});

// GET /api/nfl/ndp-lock?season=2026 — division predictor create eligibility (live pools)
router.get("/nfl/ndp-lock", requireAuth, async (req, res) => {
  const seasonRaw = req.query.season;
  const season = seasonRaw === undefined ? new Date().getFullYear() : Number(seasonRaw);
  if (!Number.isInteger(season)) {
    res.status(400).json({ error: "season must be an integer" });
    return;
  }
  try {
    const state = await getNdpLockState(season, false);
    res.json({
      season,
      locked: state.locked,
      lockAt: state.lockAt?.toISOString() ?? null,
      source: state.source,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Invalid season" });
  }
});

// GET /api/nhl/ndp-lock?season=2026 — NHL division predictor create eligibility (live pools)
router.get("/nhl/ndp-lock", requireAuth, async (req, res) => {
  const seasonRaw = req.query.season;
  const season = seasonRaw === undefined ? new Date().getFullYear() : Number(seasonRaw);
  if (!Number.isInteger(season)) {
    res.status(400).json({ error: "season must be an integer" });
    return;
  }
  try {
    const state = await getNhlNdpLockState(season, false);
    res.json({
      season,
      locked: state.locked,
      lockAt: state.lockAt?.toISOString() ?? null,
      source: state.source,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Invalid season" });
  }
});

// GET /api/nfl/current-week — returns the current real NFL week from ESPN
router.use("/nfl/matchup", nflMatchupRouter);
router.use("/nba/matchup", nbaMatchupRouter);
router.use("/nhl/matchup", nhlMatchupRouter);
router.use("/soccer", soccerFormRouter);

router.get("/nfl/current-week", requireAuth, async (_req, res) => {
  try {
    const espnRes = await espnHttpFetch(
      "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard",
      { signal: AbortSignal.timeout(8000) },
    );
    if (!espnRes.ok) {
      res.status(502).json({ error: "ESPN unavailable" });
      return;
    }
    const data = await espnRes.json() as { week?: { number?: number } };
    const week = data?.week?.number ?? 1;
    res.json({ week });
  } catch {
    res.status(502).json({ error: "Failed to fetch current NFL week" });
  }
});

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/pools", poolsRouter);
router.use("/sport-pool-status", sportPoolStatusRouter);
router.use("/pools/:poolId/picks", picksRouter);
router.use("/pools/:poolId/schedule", scheduleRouter);
router.use("/pools/:poolId/grid", gridRouter);
router.use("/pools/:poolId/results", resultsRouter);
router.use("/pools/:poolId/eliminations", eliminationsRouter);
router.use("/pools/:poolId/leaderboard", leaderboardRouter);
router.use("/pools/:poolId/pickem", pickemRouter);
router.use("/pools/:poolId/gsp", gspRouter);
router.use("/pools/:poolId/ndp", ndpRouter);
router.use("/pools/:poolId/nhl-ndp", nhlNdpRouter);
router.use("/pools/:poolId/crazy-eights", crazyEightsRouter);
router.use("/pools/:poolId/nfl-confidence", nflConfidenceRouter);
router.use("/pools/:poolId/nfl-confidence-weekly", nflConfidenceWeeklyRouter);
router.use("/pools/:poolId/pickem-season", pickemSeasonRouter);
router.use("/pools/:poolId/survivor-season", survivorSeasonRouter);
router.use("/pools/:poolId/nba-ats", nbaAtsRouter);
router.use("/pools/:poolId/bracket", bracketRouter);
router.use("/pools/:poolId/mlb-bracket", mlbBracketRouter);
router.use("/pools/:poolId/nfl-bracket", nflBracketRouter);
router.use("/pools/:poolId/replay", replayRouter);
router.use("/pools/:poolId/final-results", finalResultsRouter);
router.use("/pools/:poolId/pick-status", pickStatusRouter);
router.use("/pools/:poolId/broadcast-email", broadcastRouter);
router.use("/scores", scoresRouter);
router.use("/picks", picksSummaryRouter);
router.use("/dashboard", dashboardRouter);
router.use("/sports", teamsRouter);
router.use("/admin", adminRouter);
router.use("/admin-auth", adminAuthRouter);
router.use("/admin-panel", adminPanelRouter);
router.use("/agent", agentRouter);
router.use("/users", usersRouter);
router.use("/feedback", feedbackRouter);

export default router;
