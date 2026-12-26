import { Resend } from "resend";
import nodemailer from "nodemailer";
import { randomUUID } from "node:crypto";
import type { BroadcastStandingsSnapshot } from "./broadcast-standings";

function createTransport() {
  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT ?? "587");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host) return null;

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user && pass ? { user, pass } : undefined,
  });
}

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;
const RESEND_FROM = "Survivor Sharks <noreply@survivorsharks.com>";
const SMTP_FROM = process.env.SMTP_FROM ?? RESEND_FROM;
export const BROADCAST_EMAIL_SUBJECT = "Pool update from your commissioner";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

function formatBroadcastTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return `${new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date)} ET`;
}

function compactBroadcastLabel(label: string): string {
  switch (label.trim().toLowerCase()) {
    case "correct picks":
      return "correct";
    case "graded picks":
      return "graded";
    case "confidence points":
      return "points";
    case "strength of victory":
      return "SOV";
    case "week eliminated":
      return "week out";
    case "maximum":
      return "max";
    default:
      return label;
  }
}

export interface BroadcastEmailContent {
  subject: string;
  html: string;
  text: string;
}

export function buildBroadcastEmail(
  poolName: string,
  commissionerMessage: string,
  standingsSnapshot: BroadcastStandingsSnapshot | undefined,
  poolUrl: string,
): BroadcastEmailContent {
  const safePoolName = escapeHtml(poolName);
  const safeMessage = escapeHtml(commissionerMessage).replace(/\r?\n/g, "<br />");
  const safePoolUrl = escapeHtml(poolUrl);

  const standingsRows = standingsSnapshot?.rows.map((row) => {
    const secondary = row.secondaryValue === undefined || row.secondaryLabel === undefined
      ? ""
      : `<div style="margin-top:3px;color:#94a3b8;font-size:12px">${escapeHtml(row.secondaryLabel)}: ${escapeHtml(String(row.secondaryValue))}</div>`;
    const compactResult = row.secondaryValue === undefined || row.secondaryLabel === undefined
      ? `<strong>${escapeHtml(String(row.primaryValue))}</strong> ${escapeHtml(compactBroadcastLabel(row.primaryLabel))}`
      : `<strong>${escapeHtml(String(row.primaryValue))}</strong> ${escapeHtml(compactBroadcastLabel(row.primaryLabel))} <span class="broadcast-result-separator" style="color:#64748b"> • </span><strong>${escapeHtml(String(row.secondaryValue))}</strong> ${escapeHtml(compactBroadcastLabel(row.secondaryLabel))}`;
    return `
      <tr>
        <td class="broadcast-standings-cell" style="padding:10px;border-bottom:1px solid #263244;color:#94a3b8;text-align:center">${row.rank}</td>
        <td class="broadcast-standings-cell broadcast-player-name" style="padding:10px;border-bottom:1px solid #263244;color:#f8fafc">${escapeHtml(row.displayName)}</td>
        <td class="broadcast-standings-cell" style="padding:10px;border-bottom:1px solid #263244;color:#cbd5e1">${escapeHtml(row.status)}</td>
        <td class="broadcast-standings-cell broadcast-result-cell" style="padding:10px;border-bottom:1px solid #263244;color:#f8fafc;text-align:right">
          <div class="broadcast-result-desktop">
            <strong>${escapeHtml(String(row.primaryValue))}</strong>
            <div style="margin-top:3px;color:#94a3b8;font-size:12px">${escapeHtml(row.primaryLabel)}</div>
            ${secondary}
          </div>
          <div class="broadcast-result-mobile" style="display:none;mso-hide:all;font-size:10px;white-space:nowrap">${compactResult}</div>
        </td>
      </tr>`;
  }).join("") ?? "";

  const standingsSectionHtml = standingsSnapshot
    ? `<table role="table" class="broadcast-standings-table" style="width:100%;border-collapse:collapse;background:#111827;border-radius:8px;overflow:hidden;table-layout:auto">
        <thead>
          <tr>
            <th class="broadcast-standings-cell" style="padding:10px;text-align:center;color:#94a3b8;font-size:12px">RANK</th>
            <th class="broadcast-standings-cell" style="padding:10px;text-align:left;color:#94a3b8;font-size:12px">PLAYER</th>
            <th class="broadcast-standings-cell" style="padding:10px;text-align:left;color:#94a3b8;font-size:12px">STATUS</th>
            <th class="broadcast-standings-cell" style="padding:10px;text-align:right;color:#94a3b8;font-size:12px">RESULT</th>
          </tr>
        </thead>
        <tbody>${standingsRows}</tbody>
      </table>`
    : "";

  const html = `
    <style>
      @media only screen and (max-width:600px) {
        .broadcast-email-shell {
          width:100% !important;
          max-width:none !important;
          padding:20px 12px !important;
          border-radius:0 !important;
        }
        .broadcast-standings-cell {
          padding:7px 5px !important;
          font-size:11px !important;
        }
        .broadcast-player-name {
          white-space:nowrap !important;
          word-break:keep-all !important;
          overflow-wrap:normal !important;
        }
        .broadcast-result-cell {
          white-space:nowrap !important;
        }
        .broadcast-result-desktop {
          display:none !important;
        }
        .broadcast-result-mobile {
          display:block !important;
          mso-hide:none !important;
        }
      }
    </style>
    <div class="broadcast-email-shell" style="font-family:sans-serif;max-width:680px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px;border:1px solid rgba(30,144,255,0.2)">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff;margin-bottom:8px">SURVIVOR SHARKS</h1>
      <p style="color:#94a3b8;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-bottom:28px">Commissioner update</p>
      <h2 style="color:#f8fafc;margin-bottom:16px">${safePoolName}</h2>
      <div style="padding:20px;background:#111827;border-radius:8px;line-height:1.6">${safeMessage}</div>
       ${standingsSnapshot
         ? `<h2 style="color:#f8fafc;margin:30px 0 4px">${escapeHtml(standingsSnapshot.summary.title)}</h2>
       <p style="color:#64748b;font-size:12px;margin:0 0 14px">As of ${escapeHtml(formatBroadcastTimestamp(standingsSnapshot.summary.asOf))}</p>
       ${standingsSectionHtml}`
         : ""}
      <a href="${safePoolUrl}" style="display:inline-block;margin-top:28px;padding:14px 32px;background:#1e90ff;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">VIEW POOL</a>
      <p style="margin-top:18px;font-size:11px;color:#64748b;word-break:break-all">${safePoolUrl}</p>
    </div>`;

  const text = standingsSnapshot
    ? [
        poolName,
        "",
        commissionerMessage,
        "",
        standingsSnapshot.summary.title,
        `As of ${standingsSnapshot.summary.asOf}`,
        "",
        standingsSnapshot.rows.length > 0
          ? standingsSnapshot.rows.map((row) => {
              const secondary = row.secondaryValue === undefined || row.secondaryLabel === undefined
                ? ""
                : `; ${row.secondaryLabel}: ${row.secondaryValue}`;
              return `${row.rank}. ${row.displayName} — ${row.status} — ${row.primaryLabel}: ${row.primaryValue}${secondary}`;
            }).join("\n")
          : "No standings are available yet.",
        "",
        `View the pool: ${poolUrl}`,
      ].join("\n")
    : [
        poolName,
        "",
        commissionerMessage,
        "",
        `View the pool: ${poolUrl}`,
      ].join("\n");

  return { subject: BROADCAST_EMAIL_SUBJECT, html, text };
}

export async function sendBroadcastEmail(
  to: string,
  poolName: string,
  commissionerMessage: string,
  standingsSnapshot: BroadcastStandingsSnapshot | undefined,
  poolUrl: string,
): Promise<string | null> {
  const transport = createTransport();
  const { subject, html, text } = buildBroadcastEmail(
    poolName,
    commissionerMessage,
    standingsSnapshot,
    poolUrl,
  );

  if (resend) {
    const { data, error } = await resend.emails.send({
      from: RESEND_FROM,
      to,
      subject,
      html,
      text,
    });
    if (error) throw new Error(`Resend broadcast email failed: ${error.message}`);
    return data?.id ?? null;
  }

  if (transport) {
    const result = await transport.sendMail({
      from: SMTP_FROM,
      to,
      subject,
      html,
      text,
    });
    return result.messageId ?? null;
  }

  throw new Error("No email provider configured for commissioner broadcasts");
}

export interface PickConfirmationItem {
  selection: string;
  matchup?: string | null;
  /** Opponent display name for compact rows (pick vs opponent). */
  opponent?: string | null;
  gameTime?: string | null;
}

export type PickConfirmationEmailLayout = "default" | "compact";

export interface PicksConfirmationEmailInput {
  toEmail: string;
  username: string;
  poolName: string;
  confirmationNumber: string;
  submittedAt: Date;
  picks: PickConfirmationItem[];
  /** Compact list for large straight-winner slates (NFL pick-ems). */
  pickLayout?: PickConfirmationEmailLayout;
  /** Locked vs required picks for the period (NBA multiplier chunk submits). */
  pickSubmissionProgress?: { locked: number; required: number };
}

export function createPickConfirmationNumber(): string {
  return randomUUID();
}

const CONFIRMATION_TIME_ZONE = "America/Toronto";

function formatConfirmationDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CONFIRMATION_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

function formatConfirmationKickoffTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CONFIRMATION_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatConfirmationSlateDay(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CONFIRMATION_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function compactSlateDayLabel(picks: PickConfirmationItem[]): string | null {
  const days = new Set<string>();
  for (const pick of picks) {
    if (!pick.gameTime) continue;
    const date = new Date(pick.gameTime);
    if (Number.isNaN(date.getTime())) continue;
    days.add(formatConfirmationSlateDay(date));
  }
  if (days.size !== 1) return null;
  return [...days][0] ?? null;
}

function renderDefaultPickRow(pick: PickConfirmationItem): string {
  const safeSelection = escapeHtml(pick.selection);
  const safeMatchup = pick.matchup ? escapeHtml(pick.matchup) : null;
  const safeGameTime = pick.gameTime ? escapeHtml(formatConfirmationDate(pick.gameTime)) : null;
  return `
      <div style="padding:16px;background:#111827;border:1px solid rgba(30,144,255,0.18);border-radius:8px">
        <div style="font-weight:bold;color:#f8fafc">${safeSelection}</div>
        ${safeMatchup ? `<div style="margin-top:5px;color:#cbd5e1;font-size:14px">${safeMatchup}</div>` : ""}
        ${safeGameTime ? `<div style="margin-top:5px;color:#64748b;font-size:12px">${safeGameTime}</div>` : ""}
      </div>`;
}

function renderCompactPickRow(pick: PickConfirmationItem): string {
  const safeSelection = escapeHtml(pick.selection);
  const safeOpponent = pick.opponent ? escapeHtml(pick.opponent) : null;
  const safeKickoff = pick.gameTime ? escapeHtml(formatConfirmationKickoffTime(pick.gameTime)) : null;
  const opponentLine = safeOpponent
    ? `<span style="color:#94a3b8;font-size:14px"> · vs ${safeOpponent}</span>`
    : "";
  return `
      <div style="padding:10px 12px;background:#111827;border:1px solid rgba(30,144,255,0.12);border-radius:6px">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse">
          <tr>
            <td style="vertical-align:baseline">
              <span style="font-weight:600;color:#f8fafc">${safeSelection}</span>${opponentLine}
            </td>
            ${safeKickoff ? `<td style="vertical-align:baseline;text-align:right;white-space:nowrap;color:#64748b;font-size:12px;padding-left:12px">${safeKickoff}</td>` : ""}
          </tr>
        </table>
      </div>`;
}

export function buildPicksConfirmationEmail(input: PicksConfirmationEmailInput): {
  subject: string;
  html: string;
} {
  const safeUsername = escapeHtml(input.username);
  const safePoolName = escapeHtml(input.poolName);
  const safeConfirmationNumber = escapeHtml(input.confirmationNumber);
  const safeSubmittedAt = escapeHtml(formatConfirmationDate(input.submittedAt));
  const layout = input.pickLayout ?? "default";
  const pickCount = input.picks.length;
  const slateDay = layout === "compact" ? compactSlateDayLabel(input.picks) : null;
  const pickRows = input.picks.map((pick) => (
    layout === "compact" ? renderCompactPickRow(pick) : renderDefaultPickRow(pick)
  )).join("");
  const pickIntro = layout === "compact" && pickCount > 1
    ? `${pickCount} picks recorded${slateDay ? ` · ${escapeHtml(slateDay)}` : ""} · times ${escapeHtml("ET")}`
    : null;
  const progress = input.pickSubmissionProgress;
  const isPartialSubmission = progress != null && progress.locked < progress.required;
  const safeLocked = progress != null ? escapeHtml(String(progress.locked)) : "";
  const safeRequired = progress != null ? escapeHtml(String(progress.required)) : "";
  const subject = isPartialSubmission
    ? `Your partial picks are saved for ${input.poolName}`
    : `Your picks are confirmed for ${input.poolName}`;
  const statusLabel = isPartialSubmission ? "Partial picks saved" : "Picks confirmed";
  const introVerb = isPartialSubmission ? "were saved" : "were recorded";
  const progressNote = isPartialSubmission
    ? `<p style="color:#cbd5e1;font-size:14px;margin-top:10px;line-height:1.5">You have <strong>${safeLocked} of ${safeRequired}</strong> picks locked for this weekend. Lock the rest before tip-off.</p>`
    : "";
  const html = `
    <div style="font-family:sans-serif;max-width:600px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px;border:1px solid rgba(30,144,255,0.2)">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff;margin-bottom:8px">SURVIVOR SHARKS</h1>
      <p style="color:#94a3b8;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-bottom:28px">${statusLabel}</p>
      <p>Hi ${safeUsername}, your latest picks for <strong>${safePoolName}</strong> ${introVerb}.${pickIntro ? ` <span style="color:#94a3b8;font-size:14px">${pickIntro}.</span>` : ""}</p>
      ${progressNote}
      <div style="margin:22px 0;display:grid;gap:${layout === "compact" ? "6" : "10"}px">${pickRows}</div>
      <div style="padding-top:18px;border-top:1px solid rgba(148,163,184,0.18);font-size:12px;color:#94a3b8;line-height:1.7">
        <div><strong>Submitted:</strong> ${safeSubmittedAt}</div>
        <div><strong>Confirmation:</strong> ${safeConfirmationNumber}</div>
      </div>
      <p style="margin-top:22px;font-size:12px;color:#64748b">A new confirmation is generated whenever your picks are saved or changed.</p>
    </div>`;
  return { subject, html };
}

export async function sendPicksConfirmationEmail(input: PicksConfirmationEmailInput): Promise<string | null> {
  const transport = createTransport();
  const { subject, html } = buildPicksConfirmationEmail(input);
  if (resend) {
    const { data, error } = await resend.emails.send({
      from: RESEND_FROM,
      to: input.toEmail,
      subject,
      html,
    });
    if (error) throw new Error(`Resend picks confirmation email failed: ${error.message}`);
    return data?.id ?? null;
  }
  if (transport) {
    const result = await transport.sendMail({
      from: SMTP_FROM,
      to: input.toEmail,
      subject,
      html,
    });
    return result.messageId ?? null;
  }
  throw new Error("No email provider configured for pick confirmations");
}

export type NbaWeekendReminderAnchor = "first_tip" | "saturday_lock";

export type PickReminderEmailContext =
  | {
      kind: "nba_multiplier_partial";
      lockedCount: number;
      cardCap: number;
      weekendAnchor?: NbaWeekendReminderAnchor;
    };

const NBA_MULTIPLIER_PARTIAL_EMAIL_FOOTNOTE =
  "Each lined game locks at tip-off. You can keep adding batches through the weekend when ESPN posts money lines (including Sunday). "
  + "Saturday at <strong>6 PM ET</strong> is when other players' picks show on the grid — <strong>not</strong> when your card must be full.";

export function buildPickReminderEmail(
  poolName: string,
  picksUrl: string,
  stage: "24h" | "final",
  context?: PickReminderEmailContext,
  nbaWeekendAnchor?: NbaWeekendReminderAnchor,
): { subject: string; html: string } {
  const urgent = stage === "final";
  const safePoolName = escapeHtml(poolName);
  const safeUrl = escapeHtml(picksUrl);
  const multiplierPartial =
    context?.kind === "nba_multiplier_partial" && context.lockedCount > 0 && context.lockedCount < context.cardCap;
  const weekendAnchor = multiplierPartial
    ? context.weekendAnchor
    : nbaWeekendAnchor;

  const subject = multiplierPartial
    ? weekendAnchor === "first_tip"
      ? `Fast Break Multiplier: ${context.lockedCount}/${context.cardCap} locked — weekend games tip soon`
      : urgent
        ? `Final reminder: finish your ${context.lockedCount}/${context.cardCap} Fast Break Multiplier card`
        : `Fast Break Multiplier: ${context.lockedCount} of ${context.cardCap} picks locked — finish your card`
    : weekendAnchor === "first_tip"
      ? `Weekend picks: early games tip soon — ${poolName}`
      : urgent
        ? `Final reminder: make your picks for ${poolName}`
        : `Don't forget your picks for ${poolName}`;

  const bodyLead = multiplierPartial
    ? weekendAnchor === "first_tip"
      ? "<strong>Weekend games lock at tip-off.</strong> You still have open slots on your multiplier card before the slate gets going."
      : urgent
        ? "<strong>Saturday day games are coming up.</strong> Use open slots on lined games before those tips — you can still add picks Sunday when new money lines post."
        : "You have locked picks on your multiplier card, but you are not at the 8-game cap yet."
    : weekendAnchor === "first_tip"
      ? "<strong>Weekend games lock at tip-off.</strong> Don't wait for Saturday evening if you still need picks."
      : urgent
        ? "<strong>Your pick deadline is coming up soon.</strong>"
        : "Your next pick window closes within 24 hours.";

  const bodyDetail = multiplierPartial
    ? `<p>You have <strong>${context.lockedCount} of ${context.cardCap}</strong> weekend picks locked in <strong>${safePoolName}</strong>. Submit another batch on any lined game before tip-off — each submit locks permanently. ESPN may post more money lines as the week goes on.</p>
       <p style="font-size:13px;color:#94a3b8">${NBA_MULTIPLIER_PARTIAL_EMAIL_FOOTNOTE}</p>`
    : weekendAnchor === "first_tip"
      ? `<p>Make your picks for <strong>${safePoolName}</strong> before the earliest games start. You can still add or change picks on open games until <strong>Saturday 6 PM ET</strong> (and each game locks at its tip-off).</p>`
      : weekendAnchor === "saturday_lock" && urgent
        ? `<p>Make your picks for <strong>${safePoolName}</strong> before afternoon tips and before the pool locks <strong>Saturday at 6 PM ET</strong>. Games that already started cannot be picked.</p>`
        : `<p>Make your picks for <strong>${safePoolName}</strong> before the deadline.</p>`;

  const html = `
    <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff">SURVIVOR SHARKS</h1>
      <p>${bodyLead}</p>
      ${bodyDetail}
      <a href="${safeUrl}" style="display:inline-block;padding:14px 32px;background:#1e90ff;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">MAKE PICKS</a>
      <p style="margin-top:24px;font-size:11px;color:#64748b;word-break:break-all">${safeUrl}</p>
    </div>`;
  return { subject, html };
}

export async function sendPickReminderEmail(
  toEmail: string,
  poolName: string,
  picksUrl: string,
  stage: "24h" | "final",
  context?: PickReminderEmailContext,
  nbaWeekendAnchor?: NbaWeekendReminderAnchor,
): Promise<string | null> {
  const transport = createTransport();
  const { subject, html } = buildPickReminderEmail(poolName, picksUrl, stage, context, nbaWeekendAnchor);
  if (resend) {
    const { data, error } = await resend.emails.send({ from: RESEND_FROM, to: toEmail, subject, html });
    if (error) throw new Error(`Resend pick reminder email failed: ${error.message}`);
    return data?.id ?? null;
  }
  if (transport) {
    const result = await transport.sendMail({ from: SMTP_FROM, to: toEmail, subject, html });
    return result.messageId ?? null;
  }
  console.log(`\n====== PICK REMINDER (no email provider configured) ======\nTo: ${toEmail}\nPool: ${poolName}\nURL: ${picksUrl}\n=====================================================\n`);
  return null;
}

export type MultiplierLinesReadyEmailInput = {
  linesReadyCount: number;
  slateGameCount: number;
  lockedCount: number;
  cardCap: number;
};

export async function sendMultiplierLinesReadyEmail(
  toEmail: string,
  poolName: string,
  picksUrl: string,
  input: MultiplierLinesReadyEmailInput,
): Promise<string | null> {
  const transport = createTransport();
  const safePoolName = escapeHtml(poolName);
  const safeUrl = escapeHtml(picksUrl);
  const { linesReadyCount, slateGameCount, lockedCount, cardCap } = input;
  const subject =
    lockedCount > 0
      ? `More money lines posted — ${linesReadyCount} games ready (${poolName})`
      : `Money lines are posting — ${linesReadyCount} NBA games ready (${poolName})`;

  const cardLine = lockedCount > 0
    ? `<p>You have <strong>${lockedCount} of ${cardCap}</strong> picks locked. Add another batch on newly lined games before tip-off (including Sunday when lines post late).</p>`
    : `<p>Fast Break Multiplier picks open when ESPN posts money lines. You can submit in batches (up to ${cardCap} total) — each batch locks at submit.</p>`;

  const html = `
    <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff">SURVIVOR SHARKS</h1>
      <p><strong>${linesReadyCount} of ${slateGameCount}</strong> games on this weekend's slate now have ESPN money lines in <strong>${safePoolName}</strong>.</p>
      ${cardLine}
      <a href="${safeUrl}" style="display:inline-block;padding:14px 32px;background:#1e90ff;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">VIEW SLATE</a>
      <p style="margin-top:24px;font-size:11px;color:#64748b;word-break:break-all">${safeUrl}</p>
    </div>`;

  if (resend) {
    const { data, error } = await resend.emails.send({ from: RESEND_FROM, to: toEmail, subject, html });
    if (error) throw new Error(`Resend multiplier lines email failed: ${error.message}`);
    return data?.id ?? null;
  }
  if (transport) {
    const result = await transport.sendMail({ from: SMTP_FROM, to: toEmail, subject, html });
    return result.messageId ?? null;
  }
  console.log(`\n====== MULTIPLIER LINES (no email provider configured) ======\nTo: ${toEmail}\nPool: ${poolName}\nLines: ${linesReadyCount}\nURL: ${picksUrl}\n===========================================================\n`);
  return null;
}

export type NbaMultiplierSundayIncompleteEmailInput = {
  lockedCount: number;
  cardCap: number;
  linesReadyCount: number;
  slateGameCount: number;
};

export async function sendNbaMultiplierSundayIncompleteEmail(
  toEmail: string,
  poolName: string,
  picksUrl: string,
  input: NbaMultiplierSundayIncompleteEmailInput,
): Promise<string | null> {
  const transport = createTransport();
  const safePoolName = escapeHtml(poolName);
  const safeUrl = escapeHtml(picksUrl);
  const { lockedCount, cardCap, linesReadyCount } = input;
  const remaining = Math.max(0, cardCap - lockedCount);
  const subject = remaining === cardCap
    ? `Sunday slate: finish your Fast Break card (${poolName})`
    : `Sunday reminder: ${remaining} pick${remaining === 1 ? "" : "s"} left on your multiplier card`;

  const progressLine = lockedCount > 0
    ? `<p>You have <strong>${lockedCount} of ${cardCap}</strong> weekend picks locked in <strong>${safePoolName}</strong>. Sunday games lock at tip-off.</p>`
    : `<p>You have not locked a multiplier card yet for <strong>${safePoolName}</strong>. Sunday games lock at tip-off.</p>`;

  const linesLine = linesReadyCount > 0
    ? `<p><strong>${linesReadyCount}</strong> games on this weekend's slate currently have ESPN money lines — submit another batch on any open game before it tips.</p>`
    : "";

  const html = `
    <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff">SURVIVOR SHARKS</h1>
      <p><strong>Last day of the NBA weekend slate.</strong> Finish your Fast Break Multiplier card while Sunday games are still open.</p>
      ${progressLine}
      ${linesLine}
      <a href="${safeUrl}" style="display:inline-block;padding:14px 32px;background:#1e90ff;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">COMPLETE PICKS</a>
      <p style="margin-top:24px;font-size:11px;color:#64748b;word-break:break-all">${safeUrl}</p>
    </div>`;

  if (resend) {
    const { data, error } = await resend.emails.send({ from: RESEND_FROM, to: toEmail, subject, html });
    if (error) throw new Error(`Resend multiplier Sunday incomplete email failed: ${error.message}`);
    return data?.id ?? null;
  }
  if (transport) {
    const result = await transport.sendMail({ from: SMTP_FROM, to: toEmail, subject, html });
    return result.messageId ?? null;
  }
  console.log(`\n====== MULTIPLIER SUNDAY INCOMPLETE (no email provider configured) ======\nTo: ${toEmail}\nPool: ${poolName}\nLocked: ${lockedCount}/${cardCap}\nURL: ${picksUrl}\n============================================================================\n`);
  return null;
}

export async function sendPasswordResetEmail(toEmail: string, resetUrl: string): Promise<void> {
  const transport = createTransport();

  const html = `
    <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px;border:1px solid rgba(30,144,255,0.2)">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff;margin-bottom:8px">SURVIVOR SHARKS</h1>
      <p style="color:#94a3b8;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-bottom:32px">Password Reset</p>
      <p style="margin-bottom:16px">Someone requested a password reset for your account. If this was you, click the button below. This link expires in <strong>1 hour</strong>.</p>
      <a href="${resetUrl}" style="display:inline-block;padding:14px 32px;background:#1e90ff;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;letter-spacing:2px;font-size:14px;text-transform:uppercase">
        Reset My Password
      </a>
      <p style="margin-top:32px;font-size:12px;color:#64748b">If you didn't request this, you can safely ignore this email. Your password won't change.</p>
      <p style="margin-top:8px;font-size:11px;color:#475569;word-break:break-all">${resetUrl}</p>
    </div>
  `;

  if (resend) {
    const { error } = await resend.emails.send({
      from: RESEND_FROM,
      to: toEmail,
      subject: "Reset your Survivor Sharks password",
      html,
    });

    if (error) {
      throw new Error(`Resend password reset email failed: ${error.message}`);
    }

    return;
  }

  if (transport) {
    await transport.sendMail({ from: SMTP_FROM, to: toEmail, subject: "Reset your Survivor Sharks password", html });
    return;
  }

  // Dev fallback — print reset link to server console
  console.log(`\n====== PASSWORD RESET LINK (no email provider configured) ======\nTo: ${toEmail}\nURL: ${resetUrl}\n======================================================\n`);
}

export async function sendEmailVerificationEmail(toEmail: string, verificationUrl: string): Promise<void> {
  const transport = createTransport();

  const html = `
    <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px;border:1px solid rgba(30,144,255,0.2)">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff;margin-bottom:8px">SURVIVOR SHARKS</h1>
      <p style="color:#94a3b8;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-bottom:32px">Verify your email</p>
      <p style="margin-bottom:16px">Confirm your email address to receive Survivor Sharks pick reminders. This link expires in <strong>24 hours</strong>.</p>
      <a href="${verificationUrl}" style="display:inline-block;padding:14px 32px;background:#1e90ff;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;letter-spacing:2px;font-size:14px;text-transform:uppercase">
        Verify My Email
      </a>
      <p style="margin-top:32px;font-size:12px;color:#64748b">If you didn't create this account, you can safely ignore this email.</p>
      <p style="margin-top:8px;font-size:11px;color:#475569;word-break:break-all">${verificationUrl}</p>
    </div>
  `;

  if (resend) {
    const { error } = await resend.emails.send({
      from: RESEND_FROM,
      to: toEmail,
      subject: "Verify your Survivor Sharks email",
      html,
    });

    if (error) {
      throw new Error(`Resend verification email failed: ${error.message}`);
    }

    return;
  }

  if (transport) {
    await transport.sendMail({ from: SMTP_FROM, to: toEmail, subject: "Verify your Survivor Sharks email", html });
    return;
  }

  console.log(`\n====== EMAIL VERIFICATION LINK (no email provider configured) ======\nTo: ${toEmail}\nURL: ${verificationUrl}\n====================================================================\n`);
}

export async function sendPlayerFeedbackEmail(
  toEmail: string,
  username: string,
  senderEmail: string,
  message: string,
): Promise<void> {
  const transport = createTransport();
  const safeUsername = escapeHtml(username);
  const safeSenderEmail = escapeHtml(senderEmail);
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, "<br />");
  const subject = `Survivor Sharks feedback from ${username}`;
  const html = `
    <div style="font-family:sans-serif;max-width:600px;margin:auto;background:#0a0e1a;color:#e2e8f0;padding:40px;border-radius:12px;border:1px solid rgba(30,144,255,0.2)">
      <h1 style="font-size:28px;letter-spacing:4px;color:#1e90ff;margin-bottom:8px">SURVIVOR SHARKS</h1>
      <p style="color:#94a3b8;font-size:12px;text-transform:uppercase;letter-spacing:2px;margin-bottom:28px">Player feedback</p>
      <p><strong>From:</strong> ${safeUsername} &lt;${safeSenderEmail}&gt;</p>
      <div style="margin-top:24px;padding:20px;background:#111827;border-radius:8px;line-height:1.6;white-space:normal">${safeMessage}</div>
    </div>
  `;

  if (resend) {
    const { error } = await resend.emails.send({
      from: RESEND_FROM,
      to: toEmail,
      subject,
      html,
      replyTo: senderEmail,
    });
    if (error) throw new Error(`Resend feedback email failed: ${error.message}`);
    return;
  }

  if (transport) {
    await transport.sendMail({
      from: SMTP_FROM,
      to: toEmail,
      subject,
      html,
      replyTo: senderEmail,
    });
    return;
  }

  console.log(`\n====== PLAYER FEEDBACK (no email provider configured) ======\nTo: ${toEmail}\nFrom: ${username} <${senderEmail}>\nMessage: ${message}\n============================================================\n`);
}
