// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/header.js — builds a session's header record (brief v3 line
 * 282; Phase 1 slice A10): everything needed to reproduce the session's
 * results, as it was at session start. Replay reads these values from the
 * header, never from current settings (configFromHeader).
 *
 *   buildHeader({ sessionId, root, agent, orunmilaVersion, codeRoot, lawPacks,
 *                 hookSettings, config?, observedAt?, monoNs?, envValues?,
 *                 byproducts?, tripwire? })
 *     -> the header without seq / prev_hash / hash (intake seals it); with a
 *        boolean `caseInsensitive` (the intake's probe of the root, Q25,
 *        LD233), config.case_insensitive, so replay matches a claim's path
 *        as intake names files; its
 *        test_command is the project's test command, frozen (slice B8, LD70);
 *        with `byproducts: true` (the live path, slice A1a, LD175), the
 *        entries of `.orunmila/byproducts` as config.byproducts, from the
 *        bytes its frozen fingerprint covers, so replay has the list itself
 *        (station 5, step 4) and never reads current settings; with
 *        `rules: true` (the judge's flag, BB6), the text of `.orunmila/rules`
 *        as config.rules, from the bytes frozen.rules fingerprints
 *   codeFingerprint(dir)       one fingerprint over every file under dir
 *                              (path and content), for Orunmila's own code
 *                              (ledger A3, NF41); a change mid-session is a
 *                              tampering mark (slice B3)
 *   hooksReportFrom(settings)  which tools the agent's hooks report before and
 *                              after they run (line 337), from its settings
 *   configFromHeader(header)   the configuration replay must use
 *
 * Frozen files are fingerprinted with plain SHA-256; an absent file, or one
 * that is not a regular file (a FIFO, a folder; NF83), is null.
 * Accounts: the agent's and Orunmila's are the same (output 1 has no separate
 * user: LD257, LD261, LD366).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { monoString, nowMono } = require('./mono');
const { testCommandFrom } = require('./test-command');
const { regularBytes } = require('./regular-file');
const { readFileNow } = require('../../store/no-wait');
const { partsFingerprint } = require('./hook-parts');
const { refusedBy } = require('../../capture/fs-sentinel/unread');

// Brief v3: quiet window 1,500 ms (line 356), ceiling 30 s (357), lag grace
// 3,000 ms (362). The diff size limit (line 266) is the agent's choice (LD38).
const DEFAULT_CONFIG = { quiet_window_ms: 1500, ceiling_ms: 30000, lag_grace_ms: 3000, exclusions: [], diff_size_limit_bytes: 10 * 1024 * 1024 };

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Only a regular file is read (NF83): a FIFO would stall the session start.
const fingerprintOf = (buf) => (buf === null ? null : 'sha256:' + sha256(buf));

/**
 * UR (1.3.0): a read the system refuses (a virus scanner or an editor holding the file on Windows, no permission) is tried
 * again for up to `totalMs` in all, whatever it is asked to read: this runs on the intake's thread.
 */
const NAP = new Int32Array(new SharedArrayBuffer(4));
function patient(totalMs = 150, napMs = 15) {
  let left = totalMs;
  return (fn) => {
    for (;;) {
      try {
        return fn();
      } catch (e) {
        if (!refusedBy(e) || left <= 0) throw e;
        Atomics.wait(NAP, 0, 0, napMs);
        left -= napMs;
      }
    }
  };
}

/**
 * Orunmila's own code, as one fingerprint. A file of it the system refuses is an error (UR: the caller waits, or says so);
 * with `refusals` it is a line of the fingerprint instead (whatever the refusal's code), so the fingerprint stands for the
 * code as it can be read; `onUnread(path, code)` is given each. `unread`: paths (`/` separators, from dir) taken as
 * refused, though they may be readable now: the fingerprint of a start that could not read them.
 */
function codeFingerprint(dir, { refusals = false, read = (fn) => fn(), onUnread = null, unread = null } = {}) {
  const lines = [];
  const relOf = (p) => path.relative(dir, p).split(path.sep).join('/');
  const take = (p, fn) => {
    try {
      if (!unread || !unread.has(relOf(p))) return read(fn);
    } catch (e) {
      if (!refusals || !refusedBy(e)) throw e;
      if (onUnread) onUnread(p, e.code);
    }
    lines.push(`${relOf(p)}\0unreadable\n`);
    return null;
  };
  const walk = (d) => {
    for (const e of take(d, () => fs.readdirSync(d, { withFileTypes: true })) || []) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        const sum = take(p, () => sha256(readFileNow(p)));
        if (sum !== null) lines.push(`${relOf(p)}\0${sum}\n`);
      }
    }
  };
  walk(dir);
  return 'sha256:' + sha256(lines.sort().join(''));
}

/** The byproducts list (station 5, step 4): one entry per line, trimmed; blank lines and `#` comments left out; none is []. */
function byproductsFrom(buf) {
  if (buf === null) return [];
  return buf
    .toString('utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

function hooksReportFrom(settingsList) {
  const out = { before: [], after: [] };
  const add = (list, matcher) => {
    for (const m of String(matcher || '*').split('|').map((s) => s.trim() || '*')) if (!list.includes(m)) list.push(m);
  };
  for (const s of settingsList) {
    const hooks = (s && s.hooks) || {};
    for (const [event, list] of [['PreToolUse', out.before], ['PostToolUse', out.after]]) {
      for (const entry of hooks[event] || []) {
        const ours = ((entry && entry.hooks) || []).some((h) => /(pre|post)-tool-use\.js/.test(String(h && h.command)));
        if (ours) add(list, entry.matcher);
      }
    }
  }
  return out;
}

/**
 * UR: a frozen file the system refuses is null here, as one that is not there, since the header has no word between the
 * two (a file of Orunmila's own code is a line of its fingerprint); `onUnread(path, code)` gives it to the caller, which
 * names it in a gap and never takes its first reading for a change.
 */
function buildHeader(o) {
  const read = patient();
  const readFrozen = (p) => {
    try {
      return read(() => regularBytes(p));
    } catch (e) {
      if (refusedBy(e) && o.onUnread) o.onUnread(p, e.code);
      return null;
    }
  };
  const user = os.userInfo().username;
  const orunmilaDir = path.join(o.root, '.orunmila');
  const settings = [];
  const hookSettings = {};
  const hookParts = {}; // what in each can change the hooks (hook-parts.js)
  for (const p of o.hookSettings || []) {
    const buf = readFrozen(p); // read once: the fingerprint and the hooks report are of the same bytes
    hookSettings[p] = fingerprintOf(buf);
    hookParts[p] = partsFingerprint(buf); // of a file refused now: an empty one's; its first reading is never a change (UR)
    try {
      if (buf !== null) settings.push(JSON.parse(buf.toString('utf8')));
    } catch {}
  }
  const lawPacks = {};
  for (const [name, p] of Object.entries(o.lawPacks || {})) lawPacks[name] = fingerprintOf(readFrozen(p));
  const config = { ...DEFAULT_CONFIG, exclusions: [...DEFAULT_CONFIG.exclusions], ...(o.config || {}) };
  if (typeof o.caseInsensitive === 'boolean') config.case_insensitive = o.caseInsensitive; // Q25 (LD233): replay folds a claim's path as intake folds marks
  const byproducts = readFrozen(path.join(orunmilaDir, 'byproducts')); // read once: the fingerprint and the list are of the same bytes
  if (o.byproducts) config.byproducts = byproductsFrom(byproducts);
  // BB6 (Q34, LD262): with the judge on, the rules file's text as config.rules, from the bytes frozen.rules fingerprints,
  // so replay and re-judging read the rules from the header (line 283). Copied, never parsed: only the judge reads it.
  const rules = readFrozen(path.join(orunmilaDir, 'rules'));
  if (o.rules && rules !== null) config.rules = rules.toString('utf8');
  return {
    schema_version: 1,
    record: 'session_header',
    session_id: o.sessionId,
    observed_at: o.observedAt || new Date().toISOString(),
    mono_ns: monoString(o.monoNs) || nowMono(), // a decimal string (brief v4 line 238)
    orunmila: { version: o.orunmilaVersion, code_fingerprint: codeFingerprint(o.codeRoot, { refusals: true, read, onUnread: o.onUnread }) },
    agent: { name: o.agent.name, version: o.agent.version === undefined ? null : o.agent.version },
    os: { platform: process.platform, release: os.release() },
    accounts: { agent_user: user, orunmila_user: user },
    project_root: fs.realpathSync(o.root),
    config,
    frozen: {
      rules: fingerprintOf(rules),
      byproducts: fingerprintOf(byproducts),
      ignore: fingerprintOf(readFrozen(path.join(orunmilaDir, 'ignore'))),
      law_packs: lawPacks,
      hook_settings: hookSettings,
      hook_parts: hookParts,
    },
    hooks_report: hooksReportFrom(settings),
    test_command: testCommandFrom(o.root, o.envValues, { read }),
    // CF4 (LD385): the outside tripwire's start fingerprints, given by the intake unless ORUNMILA_COMMAND_FACTS=0
    ...(o.tripwire ? { tripwire: o.tripwire } : {}),
  };
}

function configFromHeader(header) {
  if (!header || !header.config || typeof header.config !== 'object') throw new Error('the session header has no config to replay with');
  return JSON.parse(JSON.stringify(header.config));
}

module.exports = { buildHeader, codeFingerprint, patient, hooksReportFrom, configFromHeader, DEFAULT_CONFIG };
