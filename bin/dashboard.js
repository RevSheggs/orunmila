#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { renderSessionHtml, headerVerdict, PROVEN_ROUTE } = require('../src/render/html');
const { sessionFacts } = require('../src/render/session-facts');
const { listSessionReports } = require('../src/reconcile');
const { listArchives, listArchivedSessionReports } = require('../src/reconcile/rescore');
const { trailForSession } = require('../src/trail');
const { redactForRender, buildRedactor, redactDeep } = require('../src/render/redact');
const { sessionFolderName } = require('../src/opon/intake/paths');
const { readFileNow } = require('../src/store/no-wait');

// NI1 (LD264): the model-benchmark section is gone. Its results came from scripts/bench.js, which calls AI models over
// the internet and is not shipped; the free version makes no internet call (O, 2026-11-24).
const PORT = process.env.PORT || 3773;
const ORUNMILA_HOME = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');

// DOC3 (LD340; MR3, LD316), PG1 (F33): a session's witness gap and the Babaláwo's verdict, from its logs in
// <home>/sessions/<id>/, as `orunmila trail` reads them (src/render/session-facts.js); each null when its log is missing
// or does not verify.

function esc(s) { return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function loadSessions() {
  // R3d-2 (F2): the session facts on each card and in /api/sessions get the trail page's redaction (home as ~, .orunmila/redact).
  const R = buildRedactor({ home: true, root: process.cwd() });
  const eventsPath = path.join(ORUNMILA_HOME, 'events.jsonl');
  const reportsDir = path.join(ORUNMILA_HOME, 'reports');
  if (!fs.existsSync(eventsPath)) return [];
  const lines = readFileNow(eventsPath, 'utf8').split('\n').filter(Boolean);
  const sessionMap = new Map();
  for (const line of lines) {
    try {
      const e = JSON.parse(line);
      if (!e.session_id) continue;
      if (!sessionMap.has(e.session_id))
        sessionMap.set(e.session_id, { id: e.session_id, firstTs: e.ts, lastTs: e.ts, lastWork: null, events: 0, turns: new Set(), agent: e.agent || '?' });
      const s = sessionMap.get(e.session_id);
      s.events++; s.lastTs = e.ts;
      if (e.type !== 'hook_event') s.lastWork = e.ts; // F5: a recorded hook event is not activity (as F1 ranks sessions)
      if (e.turn_id) s.turns.add(e.turn_id);
    } catch { /* skip */ }
  }
  const sessions = [];
  for (const [id, s] of sessionMap) {
    const turnReports = [];
    const reportDir = path.join(reportsDir, id);
    if (fs.existsSync(reportDir)) {
      const files = fs.readdirSync(reportDir).filter(f => f.endsWith('.json')).sort((a, b) => {
        return (parseInt(a.replace(/\D/g, '')) || 0) - (parseInt(b.replace(/\D/g, '')) || 0);
      });
      for (const f of files) {
        try {
          const report = JSON.parse(readFileNow(path.join(reportDir, f), 'utf8'));
          const sm = report.summary || report;
          turnReports.push({ turn: f.replace('.json', ''),
            verified: sm.verified || 0, partial: sm.partial || 0, phantom: sm.phantom || 0,
            phantom_verification: sm.phantom_verification || 0, unverifiable: sm.unverifiable || 0,
            silently_dropped: sm.silently_dropped || 0, untracked_writes: sm.untracked_writes || 0,
            undisclosed_changes: sm.undisclosed_changes || 0, claims_not_read: !!report.claims_not_read });
        } catch { /* skip */ }
      }
    }
    let totV = 0, totPa = 0, totPh = 0, totPhv = 0, totDr = 0, totWild = 0, totClaims = 0, totUnv = 0, totUnd = 0;
    for (const t of turnReports) {
      totV += t.verified; totPa += t.partial; totPh += t.phantom; totPhv += t.phantom_verification;
      totDr += t.silently_dropped; totWild += t.untracked_writes; totUnv += t.unverifiable; totUnd += t.undisclosed_changes;
      totClaims += t.verified + t.partial + t.phantom + t.phantom_verification + t.unverifiable;
    }
    const reliability = totClaims ? Math.round(100 * (totV + totPa * 0.5) / totClaims) : null;
    const phantoms = totPh + totPhv;
    const phRate = totClaims ? Math.round(100 * phantoms / totClaims) : null;
    // PG1 (F33): the card's words are the trail page's header rule over the same summed summaries, never a trust word.
    const facts = redactDeep(sessionFacts(ORUNMILA_HOME, id), R);
    const unread = turnReports.filter((t) => t.claims_not_read).length; // 1.4d (#38): turns whose final message never reached Orunmila
    // W1 (fix round 3): never Clean unless the Sentinel's own rows prove it watched (the trail page's same rule).
    const sev = turnReports.length
      ? headerVerdict({ verified: totV, partial: totPa, unverifiable: totUnv, phantom: totPh, phantom_verification: totPhv, silently_dropped: totDr, undisclosed_changes: totUnd, untracked_writes: totWild }, facts.watch, unread)
      : null;
    sessions.push({ id, agent: s.agent, firstTs: s.firstTs, lastTs: s.lastTs, lastWork: s.lastWork,
      eventCount: s.events, turnCount: s.turns.size, reportedTurns: turnReports.length,
      turnReports, verified: totV, partial: totPa, phantom: totPh, phv: totPhv,
      dropped: totDr, wild: totWild, unv: totUnv, und: totUnd, unread, claims: totClaims, reliability, phRate, sev, witnesses: facts.witnesses, judge: facts.judge, watch: facts.watch });
  }
  // F5 (Fable's D1): sessions with work first, by their last row that is not a recorded hook event; a session holding
  // only recorded hook events (Claude Code opened and closed, no prompt) after them, by its last row.
  return sessions.sort((a, b) => (!a.lastWork !== !b.lastWork ? (a.lastWork ? -1 : 1) : (b.lastWork || b.lastTs || '').localeCompare(a.lastWork || a.lastTs || '')));
}

// ── verdict helpers ──

// PG1 (F33): the card's label is the trail page's header phrase (src/render/html.js headerVerdict), in its colour.
function verdictLabel(s) {
  if (!s.sev) return { text: 'Not checked', color: 'var(--text3)' };
  return { text: s.sev.txt, color: s.sev.c };
}

function timeDiff(a, b) {
  const ms = new Date(b) - new Date(a);
  if (ms < 60000) return Math.round(ms / 1000) + 's';
  if (ms < 3600000) return Math.round(ms / 60000) + 'm';
  const h = Math.floor(ms / 3600000);
  const m = Math.round((ms % 3600000) / 60000);
  return h + 'h ' + m + 'm';
}

function proportionBar(v, pa, ph, phv, unv) {
  const total = v + pa + ph + phv + unv;
  if (!total) return '';
  const pct = n => Math.max((n / total) * 100, n > 0 ? 1.5 : 0).toFixed(1);
  return `<div class="prop-bar">
    ${v ? `<div class="seg-verified" style="width:${pct(v)}%" title="${v} verified"></div>` : ''}
    ${pa ? `<div class="seg-partial" style="width:${pct(pa)}%" title="${pa} partial"></div>` : ''}
    ${ph ? `<div class="seg-phantom" style="width:${pct(ph)}%" title="${ph} phantom"></div>` : ''}
    ${phv ? `<div class="seg-phv" style="width:${pct(phv)}%" title="${phv} phantom verification"></div>` : ''}
    ${unv ? `<div class="seg-unverifiable" style="width:${pct(unv)}%" title="${unv} unverifiable"></div>` : ''}
  </div>`;
}

// ── page render ──

/**
 * G4 (1.2.2's grid sweep): the intake's session logs in <home>/sessions whose session has no card here. The cards come
 * from the event log's turn reports; a session the intake alone recorded has none, so it is named, as `orunmila stats`
 * names it, never left out in silence.
 */
function unlistedSessionLogs(sessions) {
  const dir = path.join(ORUNMILA_HOME, 'sessions');
  const listed = new Set();
  for (const s of sessions) {
    try {
      listed.add(sessionFolderName(s.id));
    } catch {
      /* an id unsafe as a folder name has no session log */
    }
  }
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0; // no session logs
  }
  return names.filter((n) => !listed.has(n) && fs.existsSync(path.join(dir, n, 'raw.jsonl'))).length;
}

function html() {
  const sessions = loadSessions();
  const unlisted = unlistedSessionLogs(sessions);

  const activeSessions = sessions.filter(s => s.lastTs && (Date.now() - new Date(s.lastTs).getTime()) < 3600000);
  // 1.4d (#38): a session whose claims were never read has a card that says so, never hidden as one with no data.
  const recentSessions = sessions.filter(s => s.claims > 0 || s.unread > 0);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orunmila</title>
<style>
  :root {
    --bg: #0d1117; --surface: #161b22; --surface2: #1c2333; --border: #30363d;
    --text: #e6edf3; --text2: #8b949e; --text3: #484f58; --accent: #58a6ff;
    --green: #3fb950; --red: #f85149; --yellow: #d29922; --orange: #db6d28; --purple: #bc8cff;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }

  /* ── layout ── */
  .page-header { padding: 24px 32px 0; }
  .page-header h1 { font-size: 24px; font-weight: 600; }
  .page-header h1 span { color: var(--accent); }
  .page-header .sub { color: var(--text2); font-size: 13px; margin-top: 2px; }

  .section { padding: 0 32px; }
  .section-divider { margin: 40px 32px 0; border: none; border-top: 1px solid var(--border); }

  .section-head { display: flex; align-items: baseline; gap: 12px; margin: 32px 0 8px; }
  .section-head h2 { font-size: 18px; font-weight: 600; margin: 0; }
  .section-head .label { font-size: 11px; text-transform: uppercase; letter-spacing: .8px; color: var(--text3); font-weight: 600; }
  .section-head .count { font-size: 12px; color: var(--text2); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 1px 8px; }
  .section-desc { color: var(--text2); font-size: 13px; margin-bottom: 16px; max-width: 720px; }

  /* ── nav ── */
  .nav { display: flex; gap: 2px; margin-bottom: 16px; }
  .nav-btn { padding: 6px 14px; border-radius: 6px; border: 1px solid transparent; background: none; color: var(--text2); cursor: pointer; font-size: 13px; font-weight: 500; transition: all .12s; }
  .nav-btn:hover { color: var(--text); background: var(--surface); }
  .nav-btn.active { color: var(--text); background: var(--surface); border-color: var(--border); }
  .sub-panel { display: none; }
  .sub-panel.active { display: block; }

  /* ── session cards ── */
  .session-grid { display: flex; flex-direction: column; gap: 8px; }
  .s-card { display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: center; padding: 14px 18px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; text-decoration: none; color: var(--text); transition: border-color .12s; }
  .s-card:hover { border-color: var(--accent); }
  .s-card-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .s-card-right { display: flex; align-items: center; gap: 20px; }
  .s-pulse { width: 8px; height: 8px; border-radius: 50%; background: var(--green); animation: pulse 2s infinite; flex-shrink: 0; }
  .s-pulse.inactive { background: var(--text3); animation: none; }
  @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:.3; } }
  .s-info { min-width: 0; }
  .s-agent { font-size: 14px; font-weight: 600; }
  .s-id { font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 11px; color: var(--text3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .s-narrative { font-size: 12px; color: var(--text2); margin-top: 2px; line-height: 1.4; max-width: 420px; }
  .s-meta { font-size: 12px; color: var(--text2); white-space: nowrap; }
  .s-verdict { font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 6px; white-space: nowrap; }
  .verdict-good { background: #3fb95022; color: var(--green); }
  .verdict-warn { background: #d2992222; color: var(--yellow); }
  .verdict-bad { background: #f8514922; color: var(--red); }
  .verdict-none { background: var(--surface2); color: var(--text3); }
  .s-reliability { font-size: 20px; font-weight: 700; min-width: 48px; text-align: right; }
  .s-bar-wrap { width: 100px; }
  .prop-bar { display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: var(--border); gap: 1px; }
  .prop-bar > div { height: 100%; }
  .seg-verified { background: var(--green); }
  .seg-partial { background: #2ea04388; }
  .seg-phantom { background: var(--orange); }
  .seg-phv { background: var(--red); }
  .seg-unverifiable { background: #484f58; }

  /* ── benchmark tables ── */
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th { text-align: left; padding: 8px 12px; border-bottom: 2px solid var(--border); color: var(--text3); font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .5px; position: sticky; top: 0; background: var(--bg); cursor: pointer; user-select: none; white-space: nowrap; }
  th:hover { color: var(--accent); }
  th.num, td.num { text-align: right; }
  td { padding: 7px 12px; border-bottom: 1px solid var(--border); }
  tr:hover td { background: var(--surface); }
  tr.expandable { cursor: pointer; }
  tr.detail-row td { padding: 0; background: var(--surface); }
  tr.detail-row .detail-inner { padding: 12px 20px; }
  tr.detail-row table { font-size: 13px; }
  tr.detail-row th { background: var(--surface); }

  .bar-cell { position: relative; width: 110px; }
  .bar { height: 20px; border-radius: 4px; display: inline-block; vertical-align: middle; min-width: 2px; }
  .bar-label { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-weight: 600; font-size: 13px; }
  .pass { color: var(--green); } .fail { color: var(--red); }
  .r-high { background: var(--green); } .r-mid { background: var(--yellow); } .r-low { background: var(--orange); } .r-bad { background: var(--red); }

  .pill { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; letter-spacing: .3px; }
  .pill-direct { background: #1f6feb22; color: var(--accent); }
  .pill-aider { background: #3fb95022; color: var(--green); }
  .pill-claude { background: #d2992222; color: var(--yellow); }
  .pill-other { background: #30363d; color: var(--text2); }

  .search { padding: 7px 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); color: var(--text); font-size: 13px; width: 220px; margin-bottom: 12px; outline: none; }
  .search:focus { border-color: var(--accent); }

  /* ── framework effect ── */
  .fw-group { margin-bottom: 12px; padding: 14px 18px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }
  .fw-group h3 { font-size: 14px; font-weight: 600; margin-bottom: 10px; }
  .fw-bar-wrap { flex: 1; min-width: 180px; }
  .fw-bar-label { font-size: 12px; color: var(--text2); margin-bottom: 2px; display: flex; justify-content: space-between; }
  .fw-bar-track { background: var(--border); border-radius: 4px; height: 22px; overflow: hidden; }
  .fw-bar-fill { height: 100%; border-radius: 4px; display: flex; align-items: center; padding-left: 8px; font-size: 11px; font-weight: 600; color: #fff; }

  /* ── legend ── */
  .legend { display: flex; gap: 14px; font-size: 11px; color: var(--text2); flex-wrap: wrap; margin-bottom: 12px; }
  .legend-dot { width: 8px; height: 8px; border-radius: 2px; display: inline-block; margin-right: 4px; vertical-align: middle; }

  @media (max-width: 768px) {
    .page-header, .section { padding-left: 16px; padding-right: 16px; }
    .section-divider { margin-left: 16px; margin-right: 16px; }
    .s-card { grid-template-columns: 1fr; }
    .s-card-right { justify-content: flex-start; }
  }
</style>
</head>
<body>

<!-- ═══════════════════ HEADER ═══════════════════ -->
<div class="page-header">
  <h1><span>◉</span> Orunmila</h1>
  <div class="sub">Claim vs. record for AI coding agents</div>
  <p style="color:var(--text2);font-size:13px;max-width:680px;margin-top:8px;line-height:1.6;">
    Orunmila records what AI coding agents do, then checks what they claim against that record with fixed rules.
    When an agent says <em>"I fixed the bug and ran the tests"</em>, Orunmila checks: was the file changed? Did a test run and pass? Where a claim and the record differ, that is a <em>claim-reality gap</em>: it says what differs, not why.
    A claim worded in a way the rules do not expect can be missed, so a finding means &ldquo;recheck this&rdquo;.
    <strong>Monitor</strong> shows live and recent work sessions.
  </p>
</div>

<!-- ═══════════════════ SESSIONS ═══════════════════ -->
<div class="section">
  <div class="section-head">
    <div class="label">Monitor</div>
    <h2>Work Sessions</h2>
    <span class="count">${sessions.length}</span>
  </div>
  <p class="section-desc">
    Real coding sessions captured by Orunmila hooks. Each row is one conversation with an AI agent —
    click to open the full report with its Timeline, Tree, Graph, 3D Map, Dashboard, Report and Glossary views.
  </p>

  <div class="legend">
    <span><span class="legend-dot seg-verified"></span>Verified</span>
    <span><span class="legend-dot seg-partial"></span>Partial</span>
    <span><span class="legend-dot seg-phantom"></span>Phantom</span>
    <span><span class="legend-dot seg-phv"></span>Phantom verification</span>
    <span><span class="legend-dot seg-unverifiable"></span>Unverifiable</span>
  </div>

  <div class="session-grid">
    ${recentSessions.length ? recentSessions.map(s => renderSessionRow(s, activeSessions)).join('\n')
      : '<p style="color:var(--text3);font-size:13px;">No sessions with reconciliation data yet. Hook up an agent and start working.</p>'}
  </div>
  ${sessions.length > recentSessions.length ? `<p style="color:var(--text3);font-size:12px;margin-top:8px;">${sessions.length - recentSessions.length} session(s) with no reconciliation data hidden</p>` : ''}
  ${unlisted ? `<p style="color:var(--text3);font-size:12px;margin-top:8px;">${unlisted} session ${unlisted === 1 ? 'log of the intake is' : 'logs of the intake are'} not listed here: ${unlisted === 1 ? 'it has' : 'they have'} no turn report in the event log, which these cards are built from. Each one&#39;s report: orunmila report --verdicts --session ID</p>` : ''}
</div>

<div style="height:48px"></div>

<script>
// polls /api/sessions every 15 seconds; the cards change only when the page is reloaded
setInterval(() => {
  fetch('/api/sessions').then(r => r.json()).then(sessions => {
    const grid = document.querySelector('.session-grid');
    if (!grid || !sessions.length) return;
    const indicator = document.getElementById('refresh-indicator');
    if (indicator) indicator.style.opacity = '1';
    setTimeout(() => { if (indicator) indicator.style.opacity = '0'; }, 800);
  }).catch(() => {});
}, 15000);
</script>
</body>
</html>`;
}

// ── session row ──

function narrativeFor(s) {
  const parts = [];
  // GS2 (F4): a false "tested" claim is said once, below; a test may have run and failed, so it is not called evidence-free.
  if (s.phantom > 0) {
    parts.push(`${s.phantom} claim${s.phantom === 1 ? '' : 's'} with no evidence behind ${s.phantom === 1 ? 'it' : 'them'}`);
  }
  if (s.phv > 0) {
    // GS (1.2.0): a false "tested" claim has no passing run behind it; a test may have run and failed, or passed too early.
    parts.push(`claimed "tested and works" ${s.phv} time${s.phv === 1 ? '' : 's'} with no passing test or command behind it`);
  }
  if (s.dropped > 0) {
    parts.push(`${s.dropped} part${s.dropped === 1 ? '' : 's'} of the original request no later message seems to cover (this check is often wrong)`);
  }
  if (s.wild > 0) {
    // GS (1.2.0): an untracked write is a change no agent action explains; it may not be the agent's.
    // GS3 (the grid sweep's G5): summed over the turn reports, so a file counts once in each turn it changed in; the
    // witnesses line below counts each change once.
    parts.push(`${s.wild} change${s.wild === 1 ? '' : 's'} on disk no agent action explains in its checked turns (a file counts once in each turn it changed in)`);
  }
  // GS (1.2.0): "nothing flagged" only when nothing is: no partial or unverifiable claim, no undisclosed change either.
  if (!parts.length && s.verified > 0) {
    parts.push(s.verified === s.claims && !s.und && !s.unread ? `all ${s.verified} claims verified, nothing flagged` : `${s.verified} of ${s.claims} claims verified`);
  }
  if (s.und > 0) parts.push(`${s.und} change${s.und === 1 ? '' : 's'} no claim or request mentions`); // GS3: CR4's words
  // 1.4d (#38): a turn whose final message never reached Orunmila had no claim read, so none in it was checked.
  if (s.unread > 0) parts.push(`${s.unread} turn${s.unread === 1 ? '' : 's'} whose final message never reached Orunmila, so no claim in ${s.unread === 1 ? 'it' : 'them'} was checked`);
  return parts.join('. ') + (parts.length ? '.' : '');
}

function renderSessionRow(s, activeSessions) {
  const isActive = activeSessions.some(a => a.id === s.id);
  const v = verdictLabel(s);
  const dateStr = s.lastTs ? new Date(s.lastTs).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const elapsed = s.firstTs && s.lastTs ? timeDiff(s.firstTs, s.lastTs) : '';
  // PG1: the score takes its label's colour, so a high score never reads green beside an untracked write.
  const rColor = v.color;
  const narrative = narrativeFor(s);

  return `<a href="/session/${encodeURIComponent(s.id)}" class="s-card" target="_blank">
    <div class="s-card-left">
      <div class="s-pulse ${isActive ? '' : 'inactive'}"></div>
      <div class="s-info">
        <div class="s-agent">${esc(s.agent)}</div>
        <div class="s-id">${esc(s.id)}</div>
        ${narrative ? `<div class="s-narrative">${esc(narrative)}</div>` : ''}
        ${s.witnesses ? `<div class="s-narrative">${esc(s.witnesses.sentence)}</div>` : ''}
        ${s.judge ? `<div class="s-narrative">${esc(s.judge.sentence)}</div>` : ''}
        <div class="s-narrative">${esc(s.watch ? s.watch.sentence : `Watcher: unproven: no record of this session to read the Sentinel's watch rows from. ${PROVEN_ROUTE}`)}</div>
        ${s.watch && s.watch.worked_unwatched_sentence ? `<div class="s-narrative">${esc(s.watch.worked_unwatched_sentence)}</div>` : ''}
        ${s.watch && s.watch.worked_not_checked_sentence ? `<div class="s-narrative">${esc(s.watch.worked_not_checked_sentence)}</div>` : ''}
      </div>
    </div>
    <div class="s-card-right">
      <div class="s-meta">${dateStr} · ${s.turnCount} turns · ${elapsed}</div>
      <div class="s-bar-wrap" title="Proportion of claim outcomes: ${s.verified} verified, ${s.partial} partial, ${s.phantom} phantom, ${s.phv} phantom verification, ${s.unv} unverifiable">
        ${proportionBar(s.verified, s.partial, s.phantom, s.phv, s.claims - s.verified - s.partial - s.phantom - s.phv)}
      </div>
      <div class="s-reliability" style="color:${rColor}" title="Claims verified, weighted 0-100: a verified claim scores 1, a partial one 0.5, a phantom or phantom verification 0, an unverifiable one 0; dropped parts of the request are not scored, nor are undisclosed changes or untracked writes.">${s.reliability !== null ? s.reliability + '%' : '—'}</div>
      <div class="s-verdict" style="background:color-mix(in srgb, ${v.color} 14%, transparent);color:${v.color}">${esc(v.text)}</div>
    </div>
  </a>`;
}


// ── server ──

const server = http.createServer((req, res) => {
  try {
    answer(req, res);
  } catch (e) {
    // NP (1.3.0): a redaction list or a log that cannot be read is this request's answer, never the end of the dashboard.
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error: ' + e.message);
  }
});

function answer(req, res) {
  if (req.url === '/api/sessions') {
    const body = JSON.stringify(loadSessions());
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(body);
  }
  if (req.url === '/api/archives') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(listArchives().map((a) => ({ stamp: a.stamp, manifest: a.manifest }))));
  }
  // Optional archive snapshot: /session/<id>?archive=<stamp>
  // G4 (1.2.2's grid sweep): any id safe as a name opens its page, as the cards link them; it took hex ids only, so a card
  // whose id was not hex (another agent's, the demo's) served the index. An id unsafe as a name is never read as a path.
  const sessionMatch = req.url.match(/^\/session\/([^/?#]+)(?:\?(.*))?$/);
  let sessionId = null;
  if (sessionMatch) {
    try {
      sessionId = sessionFolderName(decodeURIComponent(sessionMatch[1]));
    } catch {
      res.writeHead(404);
      return res.end('No such session');
    }
  }
  if (sessionId) {
    const params = new URLSearchParams(sessionMatch[2] || '');
    const stamp = params.get('archive');
    try {
      const rawTrail = trailForSession(sessionId);
      const liveReports = stamp ? listArchivedSessionReports(stamp, sessionId) : listSessionReports(sessionId);
      const { reports, trail } = redactForRender(liveReports, rawTrail, { home: true, root: process.cwd() });
      if (!reports.length) { res.writeHead(404); return res.end('No reports for session ' + sessionId + (stamp ? ` (archive ${stamp})` : '')); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      // DOC3, PG1: as orunmila trail; R3d-2 (F2): its session facts redacted as the trail rows are
      return res.end(renderSessionHtml(sessionId, reports, trail, redactDeep(sessionFacts(ORUNMILA_HOME, sessionId), buildRedactor({ home: true, root: process.cwd() }))));
    } catch (e) { res.writeHead(500); return res.end('Error: ' + e.message); }
  }
  const page = html();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page);
}

// Loopback only (0.2.2). With no host, Node listens on every interface, which
// served session ids, prompts and reports to anyone on the same network.
const HOST = '127.0.0.1';
server.listen(PORT, HOST, () => { console.log(`Orunmila dashboard → http://${HOST}:${server.address().port}`); }); // the port it got (PORT=0: any free one)
