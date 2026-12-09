// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * vcs-evidence.js — turn gh/git command OUTPUT into typed VCS/CI evidence.
 *
 * The dogfood lesson (see test/cases/precision/ (each case names its source report) and the two-session write-up):
 * a claim like "PR #25 merged, that fixed the failover" was reading as
 * `not_sent` because merge state lived only in lossy transcript prose, never
 * in the eventlog. So a review run after main had moved on saw the claim as
 * unbacked. The fix is to capture merge/check/HEAD state as first-class events
 * at the moment a gh/git command runs — the same PostToolUse hook that already
 * keeps the full command output verbatim in a sidecar.
 *
 * Contract, identical to the rest of capture: OBSERVE-ONLY, NEVER THROW. Every
 * parser is wrapped; on anything unrecognized we return [] rather than guess.
 * Each returned object is a partial event body (type + type-specific fields);
 * core.js wraps it with the shared base (session/turn/agent/source).
 *
 * We only emit on recognizable output. A failed `gh pr view` produces no
 * PR_STATE. `gh pr checks` also reports real check states with exits 1 and 8.
 */

const { createHash } = require('node:crypto');
const { TYPES } = require('../store/eventlog');

// Normalize gh's SCREAMING state strings to the lowercase enum we store.
function normPrState(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'merged' || s === 'open' || s === 'closed') return s;
  return null;
}

// gh writes check conclusions as pass/fail/pending/skipping or, with --json,
// success/failure/neutral/etc. Fold to a small stable vocabulary.
function normConclusion(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (['pass', 'success', 'completed', 'neutral', 'skipped', 'skipping'].includes(s)) return 'pass';
  if (['fail', 'failure', 'failing', 'error', 'cancelled', 'timed_out', 'action_required'].includes(s)) return 'fail';
  if (['pending', 'in_progress', 'queued', 'waiting'].includes(s)) return 'pending';
  return s || null;
}

// Best-effort JSON parse of a whole output blob or its first {...}/[...] span.
function tryJson(output) {
  const text = String(output || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    /* fall through to span extraction */
  }
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const open = text[start];
  const close = open === '[' ? ']' : '}';
  const end = text.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

// --- gh pr view / gh pr list -> PR_STATE ------------------------------------

function parsePr(command, output) {
  const events = [];
  const json = tryJson(output);

  // gh pr view --json ... -> a single object; gh pr list --json ... -> array.
  const rows = Array.isArray(json) ? json : json ? [json] : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const state = normPrState(row.state);
    const number = Number(row.number);
    if (!state || !Number.isFinite(number)) continue;
    const mergedSha = (row.mergeCommit && row.mergeCommit.oid) || row.mergedSha || null;
    events.push({ type: TYPES.PR_STATE, pr_number: number, pr_state: state, merged_sha: mergedSha, ...(typeof row.url === 'string' ? { pr_url: row.url } : {}) });
  }
  if (events.length) return events;

  // Human `gh pr view` output is a TSV header block with `state:` and `number:`.
  const kv = {};
  for (const line of String(output || '').split('\n')) {
    const m = /^([a-zA-Z]+):\t(.*)$/.exec(line);
    if (m) kv[m[1].toLowerCase()] = m[2].trim();
  }
  const state = normPrState(kv.state);
  const number = Number(kv.number);
  if (state && Number.isFinite(number)) {
    events.push({ type: TYPES.PR_STATE, pr_number: number, pr_state: state, merged_sha: null, ...(kv.url ? { pr_url: kv.url } : {}) });
  }
  return events;
}

// --- gh pr checks / gh run -> CI_STATE --------------------------------------

function workflowSnapshot(row) {
  if (!row || typeof row !== 'object') return null;
  let url;
  try { url = new URL(row.url); } catch { return null; }
  const run = /^\/([^/]+\/[^/]+)\/actions\/runs\/([1-9]\d*)\/?$/.exec(url.pathname);
  if (url.protocol !== 'https:' || url.username || url.password || !run || !/^[0-9a-f]{40}$/i.test(row.headSha) ||
      !Number.isSafeInteger(row.workflowDatabaseId) || row.workflowDatabaseId < 1) return null;
  return {
    type: TYPES.CI_STATE,
    ref: row.headSha.toLowerCase(),
    ci_scope: 'run:' + JSON.stringify([url.host, run[1].toLowerCase(), run[2], row.headSha.toLowerCase(),
      row.workflowDatabaseId, row.event || null, row.headBranch || null]),
    ci_attempt: Number.isSafeInteger(row.attempt) && row.attempt > 0 ? row.attempt : null,
    ci_updated_at: typeof row.updatedAt === 'string' && Number.isFinite(Date.parse(row.updatedAt)) ? row.updatedAt : null,
    checks: [{ name: row.name || row.workflowName || String(row.workflowDatabaseId),
      conclusion: normConclusion(row.conclusion || (row.status === 'completed' ? null : row.status)) }],
  };
}

// Exclude compound shell commands: their exit status may come from another tool.
const isPrChecks = (command) => /^\s*gh\s+pr\s+checks(?=\s|$)[^;&|`\n<>]*$/.test(command);

function checkRun(link) {
  try {
    const url = new URL(link);
    const match = /^\/([^/]+\/[^/]+)\/actions\/runs\/([1-9]\d*)(?:\/job\/[1-9]\d*)?\/?$/.exec(url.pathname);
    if (url.protocol === 'https:' && !url.username && !url.password && match) {
      return [url.host, match[1].toLowerCase(), match[2]];
    }
  } catch { /* missing or unrecognized check link */ }
  return null;
}

function prCheckScope(command, cwd) {
  if (!isPrChecks(command)) return null;
  const args = command.trim().split(/\s+/).slice(3);
  let number = null;
  let repository = null;
  let required = false;
  for (let i = 0; i < args.length; i++) {
    const [arg, value, extra] = args[i].split('=');
    if (extra !== undefined) return null;
    if (/^[1-9]\d*$/.test(args[i]) && number === null) {
      number = arg;
    } else if (arg === '--json') {
      if (!/^[\w]+(?:,[\w]+)*$/.test(value ?? args[++i] ?? '')) return null;
    } else if (arg === '--repo' || arg === '-R') {
      const repo = value ?? args[++i] ?? '';
      if (repository !== null || !/^(?:[\w.-]+\/)?[\w.-]+\/[\w.-]+$/.test(repo)) return null;
      repository = repo.toLowerCase();
    } else if (arg === '--required' && (value === undefined || value === 'true' || value === 'false')) {
      required = value !== 'false';
    } else return null;
  }
  if (number === null) return null;
  const context = repository !== null ? ['repo', repository] : ['cwd',
    typeof cwd === 'string' && cwd ? createHash('sha256').update(cwd).digest('hex') : null];
  return 'pr-checks:' + JSON.stringify(['pr', ...context, number, required]);
}

function checkSnapshot(command, rows, cwd) {
  if (!rows.length) return [];
  const snapshot = { type: TYPES.CI_STATE, ref: null, checks: rows.map(({ name, conclusion }) => ({ name, conclusion })) };
  const scope = prCheckScope(command, cwd);
  if (scope) snapshot.ci_scope = scope;
  else if (isPrChecks(command)) {
    // Branch-selected and older command forms still have exact run evidence.
    const identities = rows.map(({ name, link }) => {
      const run = checkRun(link);
      return run && JSON.stringify([name, ...run]);
    });
    if (identities.every(Boolean) && new Set(identities).size === rows.length) {
      snapshot.ci_scope = 'pr-checks:' + JSON.stringify(identities.sort());
    }
  }
  return [snapshot];
}

function parseChecks(command, output, cwd) {
  const json = tryJson(output);
  if (Array.isArray(json)) {
    // A one-row workflow query is an observation of one workflow on one head.
    // A run list with several rows has no single head/workflow identity.
    if (/\bgh\s+run\s+list\b/.test(command) && json.length === 1) {
      const snapshot = workflowSnapshot(json[0]);
      if (snapshot) return [snapshot];
    }
    const checks = json
      .map((c) => c && { name: c.name || c.workflowName || null, conclusion: normConclusion(c.bucket || c.conclusion || c.state), link: c.link })
      .filter((c) => c && c.name);
    if (checks.length) return checkSnapshot(command, checks, cwd);
  }
  // Human `gh pr checks`: tab-separated `name<TAB>pass|fail|pending<TAB>elapsed<TAB>url`.
  const checks = [];
  for (const line of String(output || '').split('\n')) {
    if (!line.includes('\t')) continue;
    const cols = line.split('\t');
    const conclusion = normConclusion(cols[1]);
    if (cols[0]?.trim() && conclusion) checks.push({ name: cols[0].trim(), conclusion, link: cols[3]?.trim() });
  }
  return checkSnapshot(command, checks, cwd);
}

// --- git rev-parse / log / status / branch -> GIT_STATE ---------------------

function parseGit(command, output) {
  const text = String(output || '').trim();
  if (!text) return [];
  const shaLine = /\b([0-9a-f]{40})\b/.exec(text);
  let branch = null;
  const statusBranch = /^##\s+([^.\s]+)/m.exec(text);       // git status -b: "## main...origin/main"
  const showCurrent = /^([^\s]+)$/.exec(text);              // git branch --show-current / rev-parse --abbrev-ref
  if (statusBranch) branch = statusBranch[1];
  else if (/--abbrev-ref|--show-current|branch\b/.test(command) && showCurrent && !/^[0-9a-f]{40}$/.test(showCurrent[1])) {
    branch = showCurrent[1];
  }
  if (!shaLine && !branch) return [];
  return [{ type: TYPES.GIT_STATE, head_sha: shaLine ? shaLine[1] : null, branch }];
}

/**
 * deriveVcsEvents(command, output) -> partial event bodies (possibly empty).
 * Dispatch on the command shape. Wrapped so a parser bug can never break the
 * capture path.
 */
function deriveVcsEvents(command, output, { failed = false, exitCode = null, cwd = null } = {}) {
  const cmd = String(command || '');
  try {
    if (failed) {
      if (!isPrChecks(cmd) || (exitCode !== 1 && exitCode !== 8)) return [];
      const [snapshot] = parseChecks(cmd, output, cwd);
      const conclusion = exitCode === 1 ? 'fail' : 'pending';
      return snapshot?.checks.some((check) => check.conclusion === conclusion) ? [snapshot] : [];
    }
    if (/\bgh\s+pr\s+(view|list)\b/.test(cmd)) return parsePr(cmd, output);
    if (/\bgh\s+pr\s+checks\b/.test(cmd) || /\bgh\s+run\s+(list|view)\b/.test(cmd)) return parseChecks(cmd, output, cwd);
    if (/\bgit\s+(rev-parse|log|status|branch)\b/.test(cmd)) return parseGit(cmd, output);
  } catch {
    return [];
  }
  return [];
}

module.exports = { deriveVcsEvents, isPrChecks, normPrState, normConclusion };
