#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const eventlog = require('../src/store/eventlog');
const legacy = require('../src/store/legacy');
const { loadReport, listSessionReports } = require('../src/reconcile');
const {
  rescoreAll,
  listArchives,
  loadArchivedReport,
  listArchivedSessionReports,
  KEYS: RESCORE_KEYS,
} = require('../src/reconcile/rescore');
const { renderTurn } = require('../src/render/terminal');
const { renderSessionHtml } = require('../src/render/html');
const { redactForRender } = require('../src/render/redact');
const { renderJson } = require('../src/render/json');
const { renderTrailJson } = require('../src/render/trail-json');
const feedback = require('../src/feedback');
const { trailForSession } = require('../src/trail');
const transcript = require('../src/capture/transcript');
const { startSentinel } = require('../src/capture/fs-sentinel');
const { effectiveIgnore } = require('../src/capture/fs-sentinel/ignore');
const { getAdapter, listAgents, configPath, earlierConfigPaths, renamedAgent } = require('../src/capture/agents');
const { computeStats, formatStats } = require('../src/stats');
const { readFileNow, writeFileNow, appendFileNow, openNow, openForWriteNow } = require('../src/store/no-wait');
const { writeSettings } = require('../src/runtime/settings-write');

const args = process.argv.slice(2);
const cmd = args[0];

function flag(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
}

function readJson(p, fallback) {
  try {
    return JSON.parse(readFileNow(p, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}
/** A file the user names on the command line, read as they gave it: `--expect <(…)` hands over a pipe, and waits for it. */
const readNamed = (p) => fs.readFileSync(p, 'utf8');

// Claude Code's settings.json hook shape: { hooks: { EventName: [{matcher, hooks:[{type,command}]}] } }
function mergeClaudeHook(settings, eventName, matcher, command) {
  settings.hooks = settings.hooks || {};
  settings.hooks[eventName] = settings.hooks[eventName] || [];
  const already = settings.hooks[eventName].some(
    (entry) => entry.matcher === matcher && (entry.hooks || []).some((h) => h.command === command)
  );
  if (already) return;
  settings.hooks[eventName].push({ matcher, hooks: [{ type: 'command', command }] });
}

/**
 * PM3 (LD291): the script a hook command runs, when it is one of Orunmila's (by its basename), read from the command's
 * words with their quotes taken off; and every command hook in a settings object whose script is not there (a package
 * runner's cache cleared, a copy moved), as [{ event, script }]. Such a hook runs nothing, so it records nothing.
 */
const ORUNMILA_SCRIPTS = ['orunmila-start.js', 'user-prompt-submit.js', 'pre-tool-use.js', 'post-tool-use.js', 'stop.js', 'law-gate.js', 'intake-send.js', 'connector.js', 'record-event.js'];
/** The command's words, quotes taken off, and the index of the first that names one of Orunmila's scripts (or -1). */
function scriptOf(command) {
  const words = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(command)))) words.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return { words, at: words.findIndex((w) => ORUNMILA_SCRIPTS.includes(path.basename(w))) };
}
/**
 * F28 (Phase 7, EU2): the script a hook runs, as a `/`-separated path inside this copy (`root`), when the hook names
 * one of this copy's own files directly, as an earlier version's install wrote it (`node "<package>/src/...js"`);
 * otherwise null. Paths are compared after resolving links, so a global folder reached through a link still matches.
 */
function ownScript(command, root) {
  const { words, at } = scriptOf(command);
  if (at < 0 || !path.isAbsolute(words[at])) return null;
  let rel;
  try {
    rel = path.relative(fs.realpathSync(root), fs.realpathSync(words[at]));
  } catch {
    return null;
  }
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? { rel: rel.split(path.sep).join('/'), rest: words.slice(at + 1) } : null;
}
function missingHookScripts(settings) {
  const { starterTarget, STARTER } = require('../src/runtime/install');
  const out = [];
  for (const [event, entries] of Object.entries((settings && settings.hooks) || {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      // F24: Claude Code nests { type: 'command', command } under each entry's hooks; Cursor lists { command } itself.
      const list = entry && Array.isArray(entry.hooks) ? entry.hooks : entry && typeof entry.command === 'string' ? [{ type: 'command', command: entry.command }] : [];
      for (const h of list) {
        if (!h || h.type !== 'command') continue;
        const { words, at } = scriptOf(h.command);
        const s = at >= 0 ? words[at] : null;
        if (!s || !path.isAbsolute(s)) continue;
        if (!fs.existsSync(s)) out.push({ event, script: s });
        else if (path.basename(s) === STARTER) {
          // PM2b (LD331): the starter is there; the script it runs is the current version's.
          const t = starterTarget(s, words[at + 1]);
          if (!t.ok) out.push({ event, script: t.file, ...(t.version && { rel: words[at + 1], version: t.version, current: t.current }) });
        }
      }
    }
  }
  return out;
}

/**
 * #13 (step 1.7 of the 2026-12-16 plan): the Orunmila homes a settings object's hooks record to, each read from a hook
 * that runs the starter (`node "<home>/bin/orunmila-start.js" <script>`, as install writes it). The starter gives every
 * hook the home it sits in, whatever the shell says (R3-9), so a shell whose home is another one reads another record,
 * and an intake started from it never gets these hooks' payloads.
 */
function hookHomes(settings) {
  const { STARTER } = require('../src/runtime/install');
  const homes = [];
  for (const entries of Object.values((settings && settings.hooks) || {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const list = entry && Array.isArray(entry.hooks) ? entry.hooks : entry && typeof entry.command === 'string' ? [{ type: 'command', command: entry.command }] : [];
      for (const h of list) {
        if (!h || h.type !== 'command') continue;
        const { words, at } = scriptOf(h.command);
        if (at < 0 || path.basename(words[at]) !== STARTER || !path.isAbsolute(words[at])) continue;
        const home = path.dirname(path.dirname(words[at]));
        if (!homes.includes(home)) homes.push(home);
      }
    }
  }
  return homes;
}
/** #13: one red line for each home a lens state's hooks record to that is not this shell's; true when any is named. */
function sayHomeMismatch(ls) {
  if (!ls || !ls.exists) return false;
  const { same } = require('../src/runtime/orunmila-start');
  const mine = orunmilaHome();
  const settings = readJson(ls.configPath, {});
  const others = hookHomes(settings).filter((h) => !same(h, mine));
  // F1 (Fable's 1.2.1 check): command hooks reach their own home's socket alone, but Claude Code's HTTP hooks post to the
  // intake's one port whatever the home (server.js intakePort): where this file holds them, an intake started here may
  // take those, and a session's record is split between two homes.
  const http = Object.values((settings && settings.hooks) || {}).some((entries) => (Array.isArray(entries) ? entries : []).some((e) => e && Array.isArray(e.hooks) && e.hooks.some((h) => h && h.type === 'http' && /^http:\/\/127\.0\.0\.1:[0-9]+\/hook$/.test(String(h.url || '')))));
  const gets = http
    ? "an intake started from this shell gets none of what they send by command (a session's start and end, a failed tool call), but may take what Claude Code's HTTP hooks here send (prompts, tool calls, turn ends: they go to one port, whatever the home), so a session's record would be split between two homes"
    : 'an intake started from this shell never gets their payloads';
  for (const theirs of others) {
    console.log(`  \x1b[31mThis shell's Orunmila home is ${mine}, but the hooks in ${ls.configPath} record to ${theirs}\x1b[0m: ${gets}, and the commands run here read another record. Set ORUNMILA_HOME to ${theirs} in this shell.`);
  }
  return others.length > 0;
}

/** Item 6: the first line of a file, read in 64 KiB pieces up to 4 MiB (a session log's header holds fingerprints). */
function firstLine(file) {
  const { fd } = openNow(file);
  try {
    const parts = [];
    const buf = Buffer.alloc(64 * 1024);
    for (let at = 0; at < 4 * 1024 * 1024; ) {
      const n = fs.readSync(fd, buf, 0, buf.length, at);
      if (n === 0) break;
      const i = buf.subarray(0, n).indexOf(10);
      parts.push(Buffer.from(buf.subarray(0, i === -1 ? n : i)));
      if (i !== -1) break;
      at += n;
    }
    return Buffer.concat(parts).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}
/** Item 6: whether a Claude Code settings object holds one of Orunmila's hooks (ourHook: its starter, a capture script, the intake's HTTP hook). */
function holdsOurHook(settings) {
  return Object.values((settings && settings.hooks) || {}).some((entries) => (Array.isArray(entries) ? entries : []).some((e) => (e && Array.isArray(e.hooks) ? e.hooks : []).some((h) => ourHook(h))));
}
/**
 * Item 6 of the 4 Dec issue list (step 1.7 of the 2026-12-16 plan, "never silently absent"): a folder whose Claude Code
 * settings hold Orunmila's hooks, and whose sessions stopped being recorded (there, for about 10 days: the session
 * started in the parent folder, so the project's settings never loaded), said nothing. Two lines now:
 *   - the newest session the intake recorded with this folder, or one under it, as its root (each session log's header,
 *     `project_root`; the raw log's last write), or that none is;
 *   - Claude Code's own sessions in this folder whose id Orunmila has no record of (no session log, not in the event log,
 *     not removed by retention), written since Orunmila's first record here, else since the hooks' settings file was
 *     last written. Claude Code keeps one `<session id>.jsonl` per session in `<CLAUDE_CONFIG_DIR, else ~/.claude>/
 *     projects/<this folder's real path, each character but a letter or digit written ->` (as Claude Code 2.1.341 names
 *     it; read on macOS for `/`, `.`, `_` and `-`). Read by name and time: no session file is opened. Named in yellow,
 *     and true (status exits 1).
 * Not seen: a session started in a parent or a subfolder (another name in Claude Code's folder, as item 6's own session
 * was). A Claude Code that names its folders otherwise reads as "none found", never as "all recorded".
 */
function sayFolderRecord(ls, eventIds) {
  const home = orunmilaHome();
  // W121 (the 1.2.1 CI run on Windows): a root no longer there is read through its nearest folder that is, so one recorded
  // through a link or a short name (macOS's /var, Windows' RUNNER~1) still compares with this folder's real path.
  const real = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      const up = path.dirname(p);
      return up === p ? path.resolve(p) : path.join(real(up), path.basename(p));
    }
  };
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const here = real(process.cwd());
  const under = (root) => fold(real(root)) === fold(here) || fold(real(root)).startsWith(fold(here) + path.sep);
  const sessionsDir = path.join(home, 'sessions');
  const recorded = new Set(eventIds);
  const mine = [];
  let count = 0;
  for (const name of fs.existsSync(sessionsDir) ? fs.readdirSync(sessionsDir) : []) {
    const raw = path.join(sessionsDir, name, 'raw.jsonl');
    let h;
    let m;
    try {
      m = fs.statSync(raw).mtimeMs;
      h = JSON.parse(firstLine(raw));
    } catch {
      continue; // not a session folder, or a header that is not JSON (orunmila verify names it)
    }
    count++;
    if (typeof h.session_id === 'string') recorded.add(h.session_id);
    if (typeof h.project_root === 'string' && under(h.project_root)) mine.push({ id: h.session_id, m, started: Date.parse(h.observed_at) });
  }
  try {
    for (const r of require('../src/opon/ledger/retention').readRetentionLog(path.join(home, 'retention.jsonl')).removed) recorded.add(r.session_id);
  } catch {
    /* a retention log that cannot be read: no removal is known, so a removed session may be named as unrecorded */
  }
  const ago = (ms) => {
    const n = Math.floor((Date.now() - ms) / (24 * 60 * 60 * 1000));
    return `${n} day${n === 1 ? '' : 's'} ago`;
  };
  const last = mine.sort((a, b) => b.m - a.m)[0];
  console.log(last ? `  Last session recorded in this folder: ${last.id}, last written ${new Date(last.m).toISOString()} (${ago(last.m)})` : `  No session recorded in this folder (${sessionsDir} holds ${count})`);
  const starts = mine.map((s) => s.started).filter(Number.isFinite);
  let since = starts.length ? Math.min(...starts) : null;
  const from = since !== null ? 'Orunmila first recorded here' : 'its hooks were written';
  if (since === null) since = fs.statSync(ls.configPath).mtimeMs;
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', here.replace(/[^A-Za-z0-9]/g, '-'));
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl'));
  } catch {
    console.log(`  Claude Code's sessions for this folder: none found in ${dir}`);
    return false;
  }
  const missed = [];
  for (const n of names) {
    const id = n.slice(0, -'.jsonl'.length);
    if (recorded.has(id)) continue;
    let m;
    try {
      m = fs.statSync(path.join(dir, n)).mtimeMs;
    } catch {
      continue; // gone since the folder was listed (Claude Code's own clean-up)
    }
    if (m > since) missed.push({ id, m });
  }
  if (!missed.length) return false;
  const newest = missed.sort((a, b) => b.m - a.m)[0];
  const k = missed.length;
  console.log(`  \x1b[33m${k} Claude Code session${k === 1 ? '' : 's'} in this folder since ${from} ${k === 1 ? 'has' : 'have'} no record in Orunmila\x1b[0m (${k === 1 ? '' : 'the latest '}${newest.id}, last written ${new Date(newest.m).toISOString()}): ${k === 1 ? 'its' : 'their'} hooks never reached this home's intake. Orunmila cannot tell why: the intake was not running, a sandbox or proxy kept the HTTP hooks from it, a setting switched hooks off, or another home's intake took them.`);
  return true;
}

/**
 * Item 2 of the 10 Dec list (step 1.7, LD528): under Claude Code's sandbox an HTTP hook to a host its
 * `sandbox.network.allowedDomains` does not list is dropped, with nothing said; command hooks run outside the sandbox
 * (five real sessions, Claude Code 2.1.341, macOS). What the Claude Code settings files that apply here say of it, read
 * in Claude Code's order (src/capture/claude-code/settings-scopes.js). ORUNMILA_CLAUDE_MANAGED_DIR is for tests: the
 * folder read in place of the OS's managed-settings folder.
 */
function claudeSettingsHere() {
  const sc = require('../src/capture/claude-code/settings-scopes');
  return sc.readScopes(sc.scopesFor({ global: args.includes('--global'), managedRoot: process.env.ORUNMILA_CLAUDE_MANAGED_DIR || null }));
}
function sandboxHere(port) {
  return require('../src/capture/claude-code/settings-scopes').sandboxOf(claudeSettingsHere(), { port });
}
const INTAKE_URL = /^http:\/\/127\.0\.0\.1:([0-9]+)\/hook$/;
/** The ports of the intake's HTTP hooks in a settings file. */
function intakeHttpPorts(file) {
  const ports = new Set();
  for (const entries of Object.values(readJson(file, {}).hooks || {})) {
    for (const e of Array.isArray(entries) ? entries : []) {
      for (const h of e && Array.isArray(e.hooks) ? e.hooks : []) {
        const m = h && h.type === 'http' && INTAKE_URL.exec(String(h.url || ''));
        if (m) ports.add(Number(m[1]));
      }
    }
  }
  return [...ports];
}
/** G4 (1.2.2's grid sweep): whether a lens's Claude Code settings hold the intake's hooks (its HTTP hooks, or its sender). */
function intakeHooksHere(ls) {
  if (!ls.exists || ls.adapter.id !== 'claude-code') return false;
  if (intakeHttpPorts(ls.configPath).length) return true;
  return Object.values(readJson(ls.configPath, {}).hooks || {}).some((entries) =>
    (Array.isArray(entries) ? entries : []).some((e) =>
      (e && Array.isArray(e.hooks) ? e.hooks : []).some((h) => {
        if (!h || typeof h.command !== 'string') return false;
        const { words, at } = scriptOf(h.command);
        return at >= 0 && path.basename(words[at]) === 'intake-send.js';
      })
    )
  );
}
/** Item 2: one red line when this file's intake HTTP hooks go where the sandbox drops them; true when said. */
function saySandboxDrop(ls) {
  const dropped = intakeHttpPorts(ls.configPath).map((port) => ({ port, box: sandboxHere(port) })).find((x) => x.box.on && !x.box.allowsIntake);
  if (!dropped) return false;
  const { port, box } = dropped;
  // F6 (Fable's 1.2.1 check): an entry Orunmila does not read (localhost, a wildcard) may let the hooks through, so with
  // one the drop is said as one that may happen, never as a fact; the exit stays 1, the safe side.
  const unread = box.unread || [];
  const why = unread.length
    ? `, and Orunmila does not read its entries ${unread.map((d) => JSON.stringify(d)).join(', ')} (it reads only 127.0.0.1 ones), so whether they let the hooks through was not checked; if not, no prompt`
    : ', so no prompt';
  console.log(`  \x1b[31mClaude Code's sandbox is on here (sandbox.enabled in ${box.file}), and it ${unread.length ? 'may drop' : 'drops'} the intake's HTTP hooks in ${ls.configPath}\x1b[0m, with nothing said: 127.0.0.1:${port} is not in sandbox.network.allowedDomains${why}, tool call or turn end of a session here reaches the intake. Run orunmila install --intake again (it then sends every event by the command sender), or add "127.0.0.1:${port}" to sandbox.network.allowedDomains.`);
  return true;
}
/**
 * Step 1.7, slice d (LD529): an `allowedHttpHookUrls` list (any settings file; the lists merge) none of whose patterns
 * matches an intake HTTP hook's whole URL: Claude Code drops that hook, with nothing said (real sessions, 2.1.341). One
 * red line; true when said.
 */
function sayHttpUrlDrop(ls) {
  const sc = require('../src/capture/claude-code/settings-scopes');
  const urls = sc.httpHookUrlsOf(claudeSettingsHere());
  const url = urls && intakeHttpPorts(ls.configPath).map((port) => `http://127.0.0.1:${port}/hook`).find((u) => !sc.urlAllowed(u, urls.patterns));
  if (!url) return false;
  console.log(`  \x1b[31mallowedHttpHookUrls (in ${urls.files.join(', ')}) has no pattern that matches ${url}, so Claude Code drops the intake's HTTP hooks in ${ls.configPath}\x1b[0m, with nothing said: no prompt, tool call or turn end of a session here reaches the intake. Run orunmila install --intake again (it then sends every event by the command sender), or add "${url}" to allowedHttpHookUrls.`);
  return true;
}
/**
 * Slice d (LD529): the lines saying Claude Code runs none of Orunmila's hooks in `file`: `disableAllHooks` true (a real
 * session ran no hook), or `allowManagedHooksOnly` true in a managed file (the settings reference: user, project and
 * local hooks "are blocked"). Said by install and by status (which exits 1); with nothing said, Claude Code just runs none.
 */
function claudeHooksOff(file) {
  const read = claudeSettingsHere();
  const off = require('../src/capture/claude-code/settings-scopes').hooksOffOf(read);
  const head = `  \x1b[31mClaude Code runs none of Orunmila's hooks in ${file} here\x1b[0m: `;
  const end = ', so no session here is recorded or checked.';
  const org = ", your organisation's managed settings";
  const out = [];
  if (off.disabledBy) {
    const managed = read.some((r) => r.file === off.disabledBy && r.scope === 'managed');
    out.push(managed
      ? `${head}disableAllHooks is true in ${off.disabledBy}${org}${end} Only an administrator can change it.`
      : `${head}disableAllHooks is true in ${off.disabledBy}, the first settings file in Claude Code's order to set it${end} Take it out of that file, or set it to false in one Claude Code reads before it.`);
  }
  if (off.managedOnlyBy) out.push(`${head}allowManagedHooksOnly is true in ${off.managedOnlyBy}${org}: only managed hooks run${end} Only an administrator can change it.`);
  return out;
}
/**
 * Slice d (LD529): Codex's requirements file setting `allow_managed_hooks_only = true` (src/capture/codex/requirements.js):
 * Codex then runs no hook from a project's or the user's files. Said by install and by status (true: status exits 1);
 * a file there that cannot be read is named as not known.
 */
function sayCodexHooksOff(file) {
  const req = require('../src/capture/codex/requirements').managedHooksOnly();
  if (req.unreadable) console.log(`  Codex's requirements file ${req.file} is there but could not be read, so whether Codex runs Orunmila's hooks is not known.`);
  if (!req.on) return false;
  console.log(`  \x1b[31mCodex runs none of Orunmila's hooks in ${file}\x1b[0m: allow_managed_hooks_only is true in ${req.file}, your organisation's requirements for Codex, so Codex ignores user, project and session hooks, and no session here is recorded. Only an administrator can change it.`);
  return true;
}

// The purpose-named Claude-Code capture scripts (E3a, 1.2.0: the recorder too). We detect an existing
// install by SCRIPT BASENAME (not full command string) so that a second install
// pointing at a DIFFERENT copy of orunmila (e.g. ~/.claude/orunmila/... vs
// tools/orunmila/...) is caught. Two live registrations double every captured
// event and double-bump the turn counter — the dual-install corruption — so the
// basename match is the guard, not the exact path.
const CLAUDE_HOOK_BASENAMES = [
  'user-prompt-submit.js',
  'pre-tool-use.js',
  'post-tool-use.js',
  'stop.js',
  'record-event.js',
];

// Find any already-registered orunmila capture hook in a Claude settings object,
// matched by script basename. Returns [{ event, command }] for each one found so
// the caller can tell the user exactly WHERE the existing install lives.
function findExistingClaudeHooks(settings) {
  const found = [];
  const hooks = (settings && settings.hooks) || {};
  for (const [eventName, entries] of Object.entries(hooks)) {
    for (const entry of entries || []) {
      for (const h of (entry && entry.hooks) || []) {
        const cmd = h && h.command ? String(h.command) : '';
        if (CLAUDE_HOOK_BASENAMES.some((b) => cmd.includes(b))) {
          found.push({ event: eventName, command: cmd });
        }
      }
    }
  }
  return found;
}

// The Closeout Gate's single hook script. Detected separately from capture so
// the CLI can report the two lenses independently — someone can hold either one
// without the other, and "is the gate on?" must be answerable without guessing.
const GATE_HOOK_BASENAME = 'law-gate.js';

// The events the intake's router reads (slice B1d), each sent by intake-send.js (LD133).
const INTAKE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd'];
// H2 (LD140): which of them go over Claude Code's HTTP hooks, and which keep the command sender.
const INTAKE_HTTP_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];
const INTAKE_COMMAND_EVENTS = ['SessionStart', 'PostToolUseFailure', 'SessionEnd'];

// Find the registered Closeout Gate hook, if any. Same basename strategy as
// findExistingClaudeHooks: a gate pointing at a different copy of orunmila is
// still a gate.
function findExistingGateHooks(settings) {
  const found = [];
  const hooks = (settings && settings.hooks) || {};
  for (const [eventName, entries] of Object.entries(hooks)) {
    for (const entry of entries || []) {
      for (const h of (entry && entry.hooks) || []) {
        const c = h && h.command ? String(h.command) : '';
        if (c.includes(GATE_HOOK_BASENAME)) found.push({ event: eventName, command: c });
      }
    }
  }
  return found;
}

// THE TWO LENSES. Orunmila is one tool with two jobs, and which job a team
// wants is genuinely not predictable — some want the record, some want the
// refusal, and the ones who want both want to turn them on separately. So the
// split is structural here, not a line in the README: each lens has its own
// install path, its own uninstall, and its own row in `orunmila lenses`.
const LENSES = {
  'stain-map': {
    name: 'The Stain Map',
    verb: 'observes',
    one_line: "Records what the agent's hooks and the Sentinel saw, then checks its story against that record.",
    refuses: false,
    agents: 'every agent with hooks (orunmila agents)', // GS3: Aider and Continue have none
    install: 'orunmila install',
  },
  'closeout-gate': {
    name: 'The Closeout Gate',
    verb: 'refuses',
    one_line: "Stops a turn ending on a claim the turn's own evidence does not support.",
    refuses: true,
    agents: 'claude-code and cursor',
    install: 'orunmila install --with-gate',
  },
  // BJ1 (LD326): the judge, an install option, off by default (O: "not everyone will appreciate the feature").
  babalawo: {
    name: 'The Babaláwo',
    verb: 'judges',
    one_line: "Judges each session's sealed record at its closeout: Clean, Look at this or Violation, with the reason.",
    refuses: false,
    agents: 'claude-code (through the intake)',
    install: 'orunmila install --with-judge',
  },
};

/**
 * Which lenses are actually registered, and where. Reads the agent's own config
 * file rather than inferring from anything orunmila wrote down, because the
 * user may have edited it by hand — and a lens report that trusts its own notes
 * instead of the config is exactly the kind of claim this project exists to
 * distrust.
 */
function lensState({ agentId = 'claude-code', global = false } = {}) {
  const adapter = getAdapter(agentId);
  if (!adapter) return null;
  const p = configPath(adapter, { global, home: os.homedir(), cwd: process.cwd() });
  const settings = readJson(p, null);
  if (settings === null) {
    return { configPath: p, exists: false, stainMap: [], gate: [], adapter };
  }
  // Non-claude agents register capture through connector.js; detect either shape.
  const captureHooks = adapter.id === 'claude-code'
    ? findExistingClaudeHooks(settings)
    : (JSON.stringify(settings).includes('connector.js') ? [{ event: '(connector)', command: 'connector.js' }] : []);
  return {
    configPath: p,
    exists: true,
    stainMap: captureHooks,
    gate: adapter.id === 'claude-code' ? findExistingGateHooks(settings) : adapter.id === 'cursor' ? findCursorGateHooks(settings) : [],
    adapter,
  };
}

// Claude Code keeps its own purpose-named scripts (its hook system wants one
// command per event and they're the test entry points). Every other agent maps
// each of its own event names to `connector.js <agent> <phase>`.
//
// Returns { installed: boolean }. Refuses (installed:false) rather than adding a
// second registration when an orunmila hook already exists in this settings file
// — silently skipping would hide the dual-install; we print where it was found.
/**
 * PM2b (LD331): Orunmila's home, and the hook command for one of its scripts: through the starter in the home, which
 * runs the version `install` copied there (src/runtime/install.js), never a path inside the copy that ran `install`.
 */
const orunmilaHome = () => process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
const hookFor = (rel) => require('../src/runtime/install').hookCommand(orunmilaHome(), rel);

function installClaudeCode(root, p, { tolerateExisting = false, gated = { wire: [] }, recorded = { known: false, wire: [], lacks: [] } } = {}) {
  const settings = configToWrite(p);
  const existing = findExistingClaudeHooks(settings);
  if (existing.length) {
    // Two live capture registrations double every event and double-bump the
    // turn counter, so a duplicate is always refused. But WHY the caller is
    // here decides how alarming that should sound: someone running
    // `install --with-gate` over an existing Stain Map is about to get exactly
    // what they asked for, and telling them to "remove the existing
    // registration first" is wrong advice for a run that is going to succeed.
    // So the refusal only speaks when the caller has nothing else to offer.
    if (!tolerateExisting) {
      console.error(`Refusing to install: an existing orunmila capture hook is already registered in ${p}.`);
      console.error('Two live registrations double every captured event and double-bump the turn counter (the dual-install corruption).');
      console.error('Found:');
      for (const e of existing) console.error(`  [${e.event}] ${e.command}`);
      console.error('Remove the existing registration first (or point it at this copy) before installing again.');
    }
    return { installed: false, existing };
  }
  // The starter's path is quoted (hookCommand): it can contain spaces (e.g.
  // C:\Users\Jane Doe\...) and, on Windows, backslash separators. Both are safe
  // inside double quotes for the shell that runs the hook command on every platform.
  const s = (name) => hookFor(`src/capture/claude-code/${name}`);
  mergeClaudeHook(settings, 'UserPromptSubmit', '*', s('user-prompt-submit.js'));
  mergeClaudeHook(settings, 'PreToolUse', getAdapter('claude-code').preToolMatcher, s('pre-tool-use.js')); // H5a: + NotebookEdit
  mergeClaudeHook(settings, 'PostToolUse', '*', s('post-tool-use.js'));
  mergeClaudeHook(settings, 'PostToolUseFailure', '*', s('post-tool-use.js'));
  mergeClaudeHook(settings, 'Stop', '*', s('stop.js'));
  // S4b (D-INST): StopFailure and Interrupt, each to stop.js (D-WIRE), only for a Claude Code known to have it.
  for (const ev of gated.wire) mergeClaudeHook(settings, ev, '*', s('stop.js'));
  syncRecordedEvents(settings, recorded); // E3a: the recorder, on each recorded event this version has
  writeSettings(p, settings);
  return { installed: true };
}

/**
 * E3a (1.2.0, all 34 hooks; LD438, LD439): the recorder's entries. Each runs record-event.js through the starter with
 * `async: true`, so it never slows or steers the agent, but PostCompact's (HR7, LD463: in the foreground, as Claude Code
 * can exit right after it; no decision control, so it still cannot steer); FileChanged's has no matcher (one would name files for Claude
 * Code to watch). syncRecordedEvents makes them match a known version: each recorded event it has and the recorder is
 * not on gets one; each it lacks (or the async hooks the recorder needs, before 2.1.64) loses the recorder's own
 * entries only, never another Orunmila hook or the user's; each it has and the recorder is on keeps it, with `async` made
 * what asyncFor gives (HR7b). An unknown version changes nothing. Returns { added, removed, foreground, background }.
 */
const RECORDER = 'record-event.js';
const isRecorder = (h) => ourHook(h) && hookScript(h) === RECORDER;
function recorderEntry(ev) {
  const { matcherFor, asyncFor } = require('../src/capture/claude-events');
  const matcher = matcherFor(ev);
  // HR7 (LD463): async, but for an event written in the foreground (FOREGROUND: PostCompact).
  const hook = { type: 'command', command: hookFor(`src/capture/claude-code/${RECORDER}`), ...(asyncFor(ev) && { async: true }) };
  return matcher === null ? { hooks: [hook] } : { matcher, hooks: [hook] };
}
function syncRecordedEvents(settings, recorded) {
  const added = [];
  const removed = [];
  const foreground = [];
  const background = [];
  if (!recorded.known) return { added, removed, foreground, background };
  const { asyncFor } = require('../src/capture/claude-events');
  settings.hooks = settings.hooks || {};
  for (const ev of recorded.wire) {
    const list = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
    const own = list.flatMap((e) => ((e && e.hooks) || []).filter(isRecorder));
    if (own.length) {
      // HR7b: an entry an earlier build wrote keeps the recorder, but its `async` is made what this version writes
      // (asyncFor), both ways; only the recorder's own entries, never the user's hooks on the same event.
      const want = asyncFor(ev);
      const off = own.filter((h) => (h.async === true) !== want);
      for (const h of off) {
        if (want) h.async = true;
        else delete h.async;
      }
      if (off.length) (want ? background : foreground).push(ev);
      continue;
    }
    settings.hooks[ev] = [...list, recorderEntry(ev)];
    added.push(ev);
  }
  for (const ev of recorded.lacks) {
    if (!Array.isArray(settings.hooks[ev])) continue;
    let out = 0;
    const kept = settings.hooks[ev]
      .map((e) => {
        if (!e || !Array.isArray(e.hooks)) return e;
        const left = e.hooks.filter((h) => !isRecorder(h));
        out += e.hooks.length - left.length;
        return { ...e, hooks: left };
      })
      .filter((e) => !e || !Array.isArray(e.hooks) || e.hooks.length);
    if (!out) continue;
    if (kept.length) settings.hooks[ev] = kept;
    else delete settings.hooks[ev];
    removed.push(ev);
  }
  return { added, removed, foreground, background };
}

/** E3a: what install says about the recorder; `cmd`, the install to run again. */
function sayRecordedEvents(cv, recorded, cmd = 'orunmila install') {
  const ce = require('../src/capture/claude-events');
  const all = ce.RECORDED.length;
  if (!recorded.known) {
    console.log(`The recorder for Claude Code's other ${all} hook events is not written either, for the same reason. To add it: ${cmd} --claude-version X.Y.Z`);
  } else {
    if (recorded.wire.length) {
      // F6 (D5, S-4): all of them said so; FileChanged's limit and where the rows show, said where they are written.
      const share = recorded.wire.length === all ? `all ${all} of Claude Code's other hook events` : `${recorded.wire.length} of Claude Code's other ${all} hook events`;
      console.log(`The recorder takes ${share} (async: it never slows or steers the agent;`);
      console.log('it keeps names, ids, paths and counts, and text that carries content as its length only).');
      for (const ev of Object.keys(ce.FOREGROUND)) if (recorded.wire.includes(ev)) console.log(`${ev} is recorded in the foreground: ${ce.FOREGROUND[ev]}. It has no decision control, so it still cannot steer the agent.`);
      if (recorded.wire.includes('FileChanged')) console.log('FileChanged records only a file something else names for Claude Code to watch (another hook\'s matcher or watchPaths); the recorder names none.');
      console.log('The rows show on the trail page ("Hook events recorded"), in orunmila trail --json (hook_events), and in orunmila status and orunmila stats (their count).');
    }
    if (recorded.lacks.length) {
      const why = ce.atLeast(cv.version, ce.ASYNC_FLOOR) ? 'does not have them' : `runs no hook in the background (from ${ce.ASYNC_FLOOR}), which the recorder needs`;
      console.log(`Not recorded, as Claude Code ${cv.version} ${why}: ${recorded.lacks.join(', ')}. Install again after updating Claude Code to add them.`);
    }
  }
  console.log(`${Object.keys(ce.NOT_WIRED).join(' and ')} are never hooked: ${ce.NOT_WIRED.WorktreeCreate}.\n`);
}

/**
 * S4b (D-SYNC): an install run again makes Orunmila's own StopFailure and Interrupt entries match a known Claude Code
 * version: each event it has and Orunmila does not hook yet gets stop.js through the starter; each it lacks loses every
 * Orunmila entry (ourHook), the user's own kept. An unknown version changes nothing. Returns { added, removed }.
 */
function syncGatedEvents(settings, gated) {
  const added = [];
  const removed = [];
  if (!gated.known) return { added, removed };
  settings.hooks = settings.hooks || {};
  const runsStop = (h) => {
    if (!h || h.type !== 'command') return false;
    const { words, at } = scriptOf(h.command);
    if (at < 0) return false;
    const script = path.basename(words[at]) === 'orunmila-start.js' ? String(words[at + 1] || '') : words[at];
    return path.basename(script) === 'stop.js' && ourCommand(h.command);
  };
  for (const ev of gated.wire) {
    const list = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
    if (list.some((e) => ((e && e.hooks) || []).some(runsStop))) continue;
    mergeClaudeHook(settings, ev, '*', hookFor('src/capture/claude-code/stop.js'));
    added.push(ev);
  }
  for (const ev of gated.lacks) {
    if (!Array.isArray(settings.hooks[ev])) continue;
    let out = 0;
    const kept = settings.hooks[ev]
      .map((e) => {
        if (!e || !Array.isArray(e.hooks)) return e;
        const left = e.hooks.filter((h) => !ourHook(h));
        out += e.hooks.length - left.length;
        return { ...e, hooks: left };
      })
      .filter((e) => !e || !Array.isArray(e.hooks) || e.hooks.length);
    if (!out) continue;
    if (kept.length) settings.hooks[ev] = kept;
    else delete settings.hooks[ev];
    removed.push(ev);
  }
  return { added, removed };
}

/**
 * H5a (1.2.0): an install run again gives Orunmila's own PreToolUse entry the matcher this version writes, when it
 * holds exactly the one 1.1.x wrote (`Write|Edit|MultiEdit`), so a NotebookEdit's before-snapshot is taken. An entry
 * whose matcher the user changed, and every entry that is not Orunmila's pre-tool-use.js, are left as they are.
 * Returns whether anything changed.
 */
const OLD_PRE_TOOL_MATCHER = 'Write|Edit|MultiEdit';
function syncPreToolMatcher(settings) {
  const now = getAdapter('claude-code').preToolMatcher;
  let changed = false;
  for (const e of (settings && settings.hooks && Array.isArray(settings.hooks.PreToolUse) ? settings.hooks.PreToolUse : [])) {
    if (!e || e.matcher !== OLD_PRE_TOOL_MATCHER || !Array.isArray(e.hooks)) continue;
    if (!e.hooks.some((h) => ourHook(h) && hookScript(h) === 'pre-tool-use.js')) continue;
    e.matcher = now;
    changed = true;
  }
  return changed;
}

/** S4b (D-INST): what install says about the Claude Code version and the two events it decides; `cmd`, the install to run again. */
function sayGatedEvents(cv, gated, cmd = 'orunmila install') {
  const { FLOORS } = require('../src/capture/claude-events');
  const named = (evs) => evs.map((e) => `${e} (from ${FLOORS[e]})`).join(' and ');
  if (!gated.known) {
    console.log(`Claude Code's version: ${cv.words}.`);
    console.log('StopFailure and Interrupt, which close a turn that ends on an API error or an interrupt, are not written:');
    console.log('a Claude Code without them warns about each and skips it. To add them, give your Claude Code\'s version');
    console.log(`(claude --version prints it): ${cmd} --claude-version X.Y.Z\n`);
    return;
  }
  if (gated.wire.length) console.log(`Claude Code ${cv.words} has ${named(gated.wire)}: ${gated.wire.length === 1 ? 'it is' : 'both are'} recorded.`);
  if (gated.lacks.length) console.log(`Claude Code ${cv.words} has no ${named(gated.lacks)}, so ${gated.lacks.length === 1 ? 'it is' : 'they are'} not written; install again after updating Claude Code to add ${gated.lacks.length === 1 ? 'it' : 'them'}.`);
  console.log('');
}

/**
 * N3 (agent adapters round, 2026-12-07): an agent's hooks file as install may change it: the parsed object, {} when there
 * is none or it is empty, or null when it is there and is not a JSON object (a comment, a trailing comma) or could not be
 * read, said, with exit 1 and nothing written. Before, readJson's fallback ({}) had install write its hooks over the
 * user's whole file. IR (1.3.0): so it did for Claude Code's settings and Cursor's gate until 1.3.0: every route asks here
 * first (cmdInstallRun), and each reads the file it then writes by configToWrite.
 */
function configAt(p) {
  let text;
  try {
    text = readFileNow(p, 'utf8').replace(/^\uFEFF/, ''); // a byte order mark, as PowerShell writes one
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? { settings: {} } : { settings: null, why: `could not be read (${e.code || e.message})` };
  }
  if (!text.trim()) return { settings: {} };
  try {
    const v = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v)) return { settings: v };
  } catch {
    /* said below */
  }
  return { settings: null, why: 'is not a JSON object Orunmila can read (a comment, or a trailing comma?)' };
}
function readAgentConfig(adapter, p) {
  const { settings, why } = configAt(p);
  if (settings) return settings;
  console.log(`${adapter.label}: ${p} ${why}, so it was left exactly as it is and nothing was written. Fix it, or add Orunmila's hooks by hand, then install again.`);
  process.exitCode = 1;
  return null;
}
/** A settings file about to be written again: a file that has become unreadable since install looked is never written over. */
function configToWrite(p) {
  const { settings, why } = configAt(p);
  if (!settings) throw new Error(`${p} ${why}, so it was left as it is`);
  return settings;
}

// Antigravity: { "<hook name>": { "<Event>": [...] } } (antigravity.google/docs/hooks). AS3: Orunmila's block is
// "orunmila", written whole each time (so an install run twice is the same file, and an earlier install's PreToolUse and
// wrapped events go); PreToolUse and PostToolUse take [{ matcher, hooks: [handler] }], the other events a bare list of
// handlers. The user's own blocks are kept.
function installAntigravity(adapter, root, p) {
  const settings = readAgentConfig(adapter, p);
  if (!settings) return false;
  const grouped = new Set(adapter.groupedEvents || []);
  const block = {};
  for (const [phase, eventName] of Object.entries(adapter.events)) {
    const handler = { type: 'command', command: `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}` };
    block[eventName] = grouped.has(eventName) ? [{ matcher: '*', hooks: [handler] }] : [handler];
  }
  settings.orunmila = block;
  writeSettings(p, settings);
  return true;
}

// CU1: Cursor reads { version: 1, hooks: { <event>: [{ command }] } } (its docs, and measured on its command-line
// agent 2026.11.22). Each of Orunmila's entries, in either the list form or the one string an earlier install wrote, is
// taken out of every event, the user's own entries kept, and one entry per measured event added.
function installCursor(adapter, root, p) {
  const settings = readAgentConfig(adapter, p);
  if (!settings) return false;
  const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  const ours = (c) => scriptOf(c).words.some((w) => path.basename(w) === 'connector.js');
  for (const ev of Object.keys(hooks)) {
    const v = hooks[ev];
    const kept = typeof v === 'string' ? (ours(v) ? [] : [{ command: v }]) : (Array.isArray(v) ? v.filter((h) => !(h && ours(h.command))) : v);
    if (Array.isArray(kept) && !kept.length) delete hooks[ev];
    else hooks[ev] = kept;
  }
  for (const [phase, eventNames] of Object.entries(adapter.events)) {
    for (const ev of [].concat(eventNames)) {
      hooks[ev] = (Array.isArray(hooks[ev]) ? hooks[ev] : []).concat([{ command: `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}` }]);
    }
  }
  settings.version = settings.version || 1;
  settings.hooks = hooks;
  writeSettings(p, settings);
  return true;
}

// CG1 (LD394): the Closeout Gate's two Cursor hooks, by the script they run (src/capture/cursor/law-gate.js).
const isCursorGate = (c) => {
  const { words, at } = scriptOf(c);
  return at >= 0 && path.basename(words[at]) === 'orunmila-start.js' ? /(^|\/)cursor\/law-gate\.js$/.test(String(words[at + 1] || '')) : words.some((w) => /[\\/]cursor[\\/]law-gate\.js$/.test(w));
};
function findCursorGateHooks(settings) {
  const out = [];
  for (const [event, list] of Object.entries((settings && settings.hooks) || {})) {
    for (const h of Array.isArray(list) ? list : []) if (h && typeof h.command === 'string' && isCursorGate(h.command)) out.push({ event, command: h.command });
  }
  return out;
}
/** The gate on afterAgentResponse (its text) and stop (its check, loop_limit 2: the block budget), any earlier ones replaced. */
function installCursorGate(p) {
  const settings = configToWrite(p);
  const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
  for (const ev of Object.keys(hooks)) if (Array.isArray(hooks[ev])) hooks[ev] = hooks[ev].filter((h) => !(h && typeof h.command === 'string' && isCursorGate(h.command)));
  const gate = hookFor('src/capture/cursor/law-gate.js');
  hooks.afterAgentResponse = (hooks.afterAgentResponse || []).concat([{ command: `${gate} text` }]);
  hooks.stop = (hooks.stop || []).concat([{ command: `${gate} stop`, loop_limit: 2 }]);
  settings.version = settings.version || 1;
  settings.hooks = hooks;
  writeSettings(p, settings);
}

/**
 * AS1 (agent adapters round, 2026-12-07): an agent that reads Claude Code's layout, { hooks: { <Event>: [{ matcher,
 * hooks: [{ type: 'command', command, timeout }] }] } } (Codex first). Orunmila's entries, in a group or as the one
 * string an earlier install wrote, are taken out of every event and the user's own kept (removeOurHooks), then one group
 * per phase event is added: a matcher only on the before-tool event (the adapter's preToolMatcher), a timeout in the
 * agent's own unit when the adapter names one. Run twice, it writes the same file.
 */
function installGroups(adapter, root, p) {
  const read = readAgentConfig(adapter, p);
  if (!read) return false;
  const settings = removeOurHooks(read).settings;
  const hooks = settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks) ? settings.hooks : {};
  for (const [phase, eventNames] of Object.entries(adapter.events)) {
    for (const ev of [].concat(eventNames)) {
      const hook = { type: 'command', command: `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}` };
      if (adapter.hookName) hook.name = `orunmila-${phase}`; // AS2: Gemini CLI's /hooks names a hook by this
      if (adapter.timeout) hook.timeout = adapter.timeout;
      const group = phase === 'preTool' && adapter.preToolMatcher ? { matcher: adapter.preToolMatcher, hooks: [hook] } : { hooks: [hook] };
      // N4: a group field an agent reads beside the hooks (Augment's metadata, which asks for the Stop's final text).
      if (adapter.groupExtra && adapter.groupExtra[phase]) Object.assign(group, JSON.parse(JSON.stringify(adapter.groupExtra[phase])));
      // AS1b (the cold verify's item 4): something of the user's under this event that is not a list is kept as it is,
      // never replaced in silence; Orunmila's hook for the event is not written, and install says so.
      if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) {
        console.log(`${adapter.label}: "${ev}" in ${p} holds something that is not a list of hook groups, so it is left as it is and Orunmila's ${phase} hook is not written there. Make it a list and install again.`);
        process.exitCode = 1;
        continue;
      }
      hooks[ev] = (Array.isArray(hooks[ev]) ? hooks[ev] : []).concat([group]);
    }
  }
  settings.hooks = hooks;
  writeSettings(p, settings);
  sayShadowed(adapter, p);
  return true;
}

/**
 * N4 (agent adapters round, 2026-12-07; AD16): a file beside the hooks file whose events replace the same events in it
 * (Factory's hooks.json over its settings.json). Each of Orunmila's events defined there is named, with exit 1: those
 * hooks of Orunmila's do not run. The file itself is never written (it may hold the user's own hooks for those events).
 * FV (Fable's check of N4-N6): an event whose entry there already runs Orunmila's hook (the user followed this advice)
 * is not named, so install can end at exit 0 again; uninstall names what is left there (sayLeftIn).
 */
function shadowFile(adapter, p) {
  if (!adapter.shadowedBy) return null;
  const sib = path.join(path.dirname(p), adapter.shadowedBy);
  try {
    const read = JSON.parse(readFileNow(sib, 'utf8'));
    return read && typeof read === 'object' && !Array.isArray(read) ? { sib, read } : null;
  } catch {
    return null; // none, or not JSON the agent would read either
  }
}
// The events a hooks file beside it gives to the agent, each with its value (its own events at the top, or under `hooks`).
function shadowEvents(read) {
  const events = {};
  for (const [k, v] of Object.entries(read)) if (k !== 'hooks') events[k] = v;
  if (read.hooks && typeof read.hooks === 'object' && !Array.isArray(read.hooks)) Object.assign(events, read.hooks);
  return events;
}
function sayLeftIn(adapter, p) {
  const f = shadowFile(adapter, p);
  if (!f) return 0;
  const left = removeOurHooks({ hooks: shadowEvents(f.read) }).removed;
  if (!left.length) return 0;
  const events = [...new Set(left.map((x) => x.event))];
  console.log(`${adapter.label}: ${f.sib} still holds Orunmila's ${left.length === 1 ? 'hook' : 'hooks'} for ${events.join(', ')}, which the agent runs. Orunmila never writes that file, so remove ${left.length === 1 ? 'it' : 'them'} from it by hand.`);
  process.exitCode = 1;
  return left.length;
}
function sayShadowed(adapter, p) {
  const f = shadowFile(adapter, p);
  if (!f) return;
  const { sib } = f;
  const events = shadowEvents(f.read);
  const holdsOurs = (v) => removeOurHooks({ hooks: { e: v } }).removed.length > 0;
  const ours = [...new Set([].concat(...Object.values(adapter.events)))].filter((ev) => events[ev] !== undefined && !holdsOurs(events[ev]));
  if (!ours.length) return;
  console.log(`${adapter.label}: ${sib} defines ${ours.join(', ')}, which replaces the same ${ours.length === 1 ? 'event' : 'events'} in ${p}, so Orunmila's ${ours.length === 1 ? 'hook' : 'hooks'} there will not run. Add Orunmila's entries to ${sib} as well (the same groups), or move your own into ${p}.`);
  process.exitCode = 1;
}

/**
 * C1 (agent adapters round, 2026-12-07): an agent whose hooks are entries, not groups (GitHub Copilot): { version: 1,
 * hooks: { <event>: [{ type: 'command', bash, powershell, timeoutSec, matcher }] } }. Orunmila's entries are taken out
 * and the user's kept (removeOurHooks reads an entry's bash command too), then one per phase event is added, the same
 * command for bash and PowerShell (it opens with a bare `node`, which both run), a matcher on the before-tool event only.
 */
function installEntries(adapter, root, p) {
  const read = readAgentConfig(adapter, p);
  if (!read) return false;
  // FV2 (Fable's check of C1): Copilot rejects a whole file whose version is not 1, so such a file is left as it is.
  if (read.version !== undefined && read.version !== 1) {
    console.log(`${adapter.label}: ${p} says version ${JSON.stringify(read.version)}; Copilot reads version 1 only and rejects the whole file otherwise, so it was left as it is and Orunmila's hooks were not written. Set "version": 1 and install again.`);
    process.exitCode = 1;
    return false;
  }
  if (read.disableAllHooks === true) {
    console.log(`${adapter.label}: ${p} sets disableAllHooks, so Copilot runs none of its hooks, Orunmila's included, until it is removed.`);
    process.exitCode = 1;
  }
  const settings = removeOurHooks(read).settings;
  const hooks = settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks) ? settings.hooks : {};
  for (const [phase, eventNames] of Object.entries(adapter.events)) {
    for (const ev of [].concat(eventNames)) {
      const command = `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}`;
      const entry = { type: 'command', bash: command, powershell: command };
      if (adapter.timeout) entry.timeoutSec = adapter.timeout;
      if (phase === 'preTool' && adapter.preToolMatcher) entry.matcher = adapter.preToolMatcher;
      if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) {
        console.log(`${adapter.label}: "${ev}" in ${p} holds something that is not a list of hooks, so it is left as it is and Orunmila's ${phase} hook is not written there. Make it a list and install again.`);
        process.exitCode = 1;
        continue;
      }
      hooks[ev] = (Array.isArray(hooks[ev]) ? hooks[ev] : []).concat([entry]);
    }
  }
  settings.version = settings.version || 1;
  settings.hooks = hooks;
  writeSettings(p, settings);
  return true;
}

// Generic agents: a flat { hooks: { <theirEventName>: "node connector.js <agent> <phase>" } }
// JSON. Each adapter's `events` map declares which of its hook names maps to
// which lifecycle phase; we expand array values (e.g. two postTool variants).
function installGeneric(adapter, root, p) {
  const settings = readAgentConfig(adapter, p);
  if (!settings) return false;
  settings.hooks = settings.hooks || {};
  for (const [phase, eventNames] of Object.entries(adapter.events)) {
    for (const eventName of [].concat(eventNames)) {
      settings.hooks[eventName] = `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}`;
    }
  }
  writeSettings(p, settings);
  return true;
}

/**
 * BJ1 (LD326; LD300 (4)): `install --with-judge | --without-judge` sets the Babaláwo's switch in Orunmila's home and
 * touches no hook. The intake reads it at its next start; the judge only reads sealed records and never stops the agent.
 */
function installJudge(on) {
  const { setJudge } = require('../src/opon/intake/switches');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const file = setJudge(home, on);
  if (on) {
    console.log(`${LENSES.babalawo.name} is on (${file}).`);
    console.log('At each session\'s closeout the intake judges the sealed record: every event Clean, Look at this or Violation,');
    console.log('and the session as a whole, into verdict.jsonl beside the other two logs. It only reads the record; it never stops the agent.');
    console.log('The record it reads comes on with it: a baseline at each session\'s start and the session\'s odù log (ORUNMILA_OPON_LIVE=0 turns that off, and the judge then has nothing to judge).');
    console.log('It judges sessions the intake records: orunmila install --intake, then orunmila intake start.');
    console.log('Read a session\'s verdicts with: orunmila report --verdicts --session ID');
  } else {
    console.log(`${LENSES.babalawo.name} is off (${file}). No verdict log is written; the record is kept as before.`);
    console.log('Any session can still be judged by hand: orunmila judge --session ID');
  }
  console.log('It takes effect at the intake\'s next start (orunmila intake stop, then orunmila intake start: a stop you ask for is not started again by itself).');
  if (process.env.ORUNMILA_JUDGE_LIVE === '1' || process.env.ORUNMILA_JUDGE_LIVE === '0') {
    console.log(`Note: ORUNMILA_JUDGE_LIVE=${process.env.ORUNMILA_JUDGE_LIVE} is set in this shell, and an intake started from it follows that instead.`);
  }
}

/** PM2c2 (LD333): `install --with-updates | --without-updates`, the daily update check's switch in Orunmila's home. */
function installUpdates(on) {
  const { setUpdates } = require('../src/opon/intake/switches');
  const file = setUpdates(orunmilaHome(), on);
  if (on) {
    console.log(`Daily updates are on (${file}).`);
    console.log("Once a day the intake, or a hook where no intake runs, asks the npm registry for the latest orunmila, sending only the package's name,");
    console.log('and switches to it once it is checked and no session is being recorded. Each switch is in ~/.orunmila/updates.jsonl.');
  } else console.log(`Daily updates are off (${file}). Update by hand with: orunmila update`);
  if (process.env.ORUNMILA_UPDATES === '1' || process.env.ORUNMILA_UPDATES === '0') console.log(`Note: ORUNMILA_UPDATES=${process.env.ORUNMILA_UPDATES} is set in this shell, and wins over the switch where it is set.`);
}

/**
 * SEC7 (R3-1, 2026-12-02; LD418): `install --registry URL | default`, the registry the daily update check asks, kept in
 * Orunmila's home. `update --auto` reads this switch and never the environment (a repo's `.claude/settings.json` env
 * block reaches every hook); `orunmila update` by hand reads ORUNMILA_REGISTRY first, as before.
 */
function installRegistry(url) {
  const { setRegistry, DEFAULT_REGISTRY } = require('../src/opon/intake/switches');
  if (!url || url.startsWith('--')) {
    console.error('Usage: orunmila install --registry URL | default');
    process.exitCode = 2;
    return;
  }
  if (url === 'default') {
    const file = setRegistry(orunmilaHome(), null);
    console.log(`The daily update check (update --auto) asks npm's public registry, ${DEFAULT_REGISTRY} (${file} names no registry of your own).`);
    return;
  }
  if (!/^https?:\/\/\S+$/.test(url)) {
    console.error(`Refusing: ${JSON.stringify(url)} is not an http(s) address. Usage: orunmila install --registry URL | default`);
    process.exitCode = 1;
    return;
  }
  // R3d-4 (#11): an http address on another host is refused here, as the update itself refuses it (registry.js, SEC6);
  // before, it was kept, and the daily check then failed with nothing printed.
  const refused = require('../src/runtime/registry-rule').httpRefusal(url);
  if (refused) {
    console.error(`Refusing: ${refused}. Usage: orunmila install --registry URL | default`);
    process.exitCode = 1;
    return;
  }
  const file = setRegistry(orunmilaHome(), url);
  console.log(`The daily update check (update --auto) asks ${url} for Orunmila's updates (${file}), and so does orunmila update by hand unless ORUNMILA_REGISTRY is set in your shell.`);
  console.log('The daily check never reads the environment for its registry, so a project settings file cannot point it elsewhere. An http address is accepted only for a mirror on this machine (127.0.0.1, ::1, localhost).');
}

/**
 * R3-3 (R3-D7): `install --with-verify-runtime | --without-verify-runtime`, the starter's check of the runtime copy's
 * bytes before each hook runs it (SEC4), kept in Orunmila's home; a plain install offers it once while it is unset.
 */
function installVerifyRuntime(on) {
  const { setVerifyRuntime } = require('../src/opon/intake/switches');
  const file = setVerifyRuntime(orunmilaHome(), on);
  if (on) console.log(`The runtime check is on (${file}): before each hook runs, the starter fingerprints Orunmila's runtime copy and refuses one whose bytes are not the ones install made. It reads every file of the copy at each hook, a cost of some milliseconds per hook.`);
  else console.log(`The runtime check is off (${file}). The hooks run the runtime copy without fingerprinting it first; the outside tripwire still names a change to it at each closeout.`);
  if (process.env.ORUNMILA_VERIFY_RUNTIME === '1' || process.env.ORUNMILA_VERIFY_RUNTIME === '0') console.log(`Note: ORUNMILA_VERIFY_RUNTIME=${process.env.ORUNMILA_VERIFY_RUNTIME} is set in this shell, and wins over the switch where it is set.`);
}

/**
 * W2 (fix round 3; LD416 item 15: the user decides about folders outside the project): `install --with-follow-outside |
 * --without-follow-outside` and `--with-watch-memory | --without-watch-memory`, each a switch in Orunmila's home, off until
 * chosen; a plain install offers both while unset, the agent's memory folder first.
 */
function installOutside(key, on) {
  const sw = require('../src/opon/intake/switches');
  if (key === 'dye') {
    // Step 2.5 (O, 9 Dec: on by default, with a switch to turn it off).
    const f = sw.setDye(orunmilaHome(), on);
    console.log(on ? `On (${f}): the programs the agent starts are looked at, and each one left running is recorded: its name, process number, folder and the ports it listens on, never its command line or its environment. It takes effect at the intake's next start.` : `Off (${f}): the programs the agent starts are not looked at; each command is still recorded by the Glove. It takes effect at the intake's next start.`);
    if (process.env.ORUNMILA_DYE === '1' || process.env.ORUNMILA_DYE === '0') console.log(`Note: ORUNMILA_DYE=${process.env.ORUNMILA_DYE} is set in this shell, and wins over the switch where it is set.`);
    return;
  }
  if (key === 'refs') {
    // Step 2.4 (O, 9 Dec: on by default, with a switch to turn it off).
    const f = sw.setRefStain(orunmilaHome(), on);
    console.log(on ? `On (${f}): git's own record of how a session's refs moved (its reflogs) is read, and each move is recorded: a commit, a reset, a checkout, a push. It takes effect at the intake's next start.` : `Off (${f}): git's reflogs are not read; a git command is still recorded by the Glove. It takes effect at the intake's next start.`);
    if (process.env.ORUNMILA_REF_STAIN === '1' || process.env.ORUNMILA_REF_STAIN === '0') console.log(`Note: ORUNMILA_REF_STAIN=${process.env.ORUNMILA_REF_STAIN} is set in this shell, and wins over the switch where it is set.`);
    return;
  }
  if (key === 'stain') {
    // Step 2.3 (O, 9 Dec: on by default, with a switch to turn it off).
    const f = sw.setCommandStain(orunmilaHome(), on);
    console.log(on ? `On (${f}): a command a session runs in a folder no watch covers is fingerprinted before and after, and each file it changed is recorded. It takes effect at the intake's next start.` : `Off (${f}): a command's folder no watch covers is not fingerprinted; the command is still recorded by the Glove, and the session report names the folder as worked in, unwatched. It takes effect at the intake's next start.`);
    if (process.env.ORUNMILA_COMMAND_STAIN === '1' || process.env.ORUNMILA_COMMAND_STAIN === '0') console.log(`Note: ORUNMILA_COMMAND_STAIN=${process.env.ORUNMILA_COMMAND_STAIN} is set in this shell, and wins over the switch where it is set.`);
    return;
  }
  if (key === 'worktrees') {
    // Step 2.2 (O, 9 Dec: on by default, with a switch to turn it off).
    const f = sw.setFollowWorktrees(orunmilaHome(), on);
    console.log(on ? `On (${f}): a git worktree a command of a session makes or enters is followed by the Sentinel, watched whole from then on. It takes effect at the intake's next start.` : `Off (${f}): git worktrees the agent makes or enters are not followed; a command or a write there is still recorded by the Glove, and the session report names the folder as worked in, unwatched. It takes effect at the intake's next start.`);
    if (process.env.ORUNMILA_FOLLOW_WORKTREES === '1' || process.env.ORUNMILA_FOLLOW_WORKTREES === '0') console.log(`Note: ORUNMILA_FOLLOW_WORKTREES=${process.env.ORUNMILA_FOLLOW_WORKTREES} is set in this shell, and wins over the switch where it is set.`);
    return;
  }
  const file = key === 'memory' ? sw.setWatchMemory(orunmilaHome(), on) : sw.setFollowOutside(orunmilaHome(), on);
  const what = key === 'memory' ? "the agent's memory folder (memory/ beside its transcript) is watched for every session" : 'a folder outside the project the agent writes in is watched from then on (that folder only; never your home folder, the file system root, or one holding the project)';
  console.log(on ? `On (${file}): ${what}. It takes effect at the intake's next start.` : `Off (${file}): ${key === 'memory' ? "the agent's memory folder is not watched" : 'folders outside the project are not followed'}; each such write is still recorded by the Glove and named in the session report.`);
  const v = key === 'memory' ? 'ORUNMILA_WATCH_MEMORY' : 'ORUNMILA_FOLLOW_OUTSIDE';
  if (process.env[v] === '1' || process.env[v] === '0') console.log(`Note: ${v}=${process.env[v]} is set in this shell, and wins over the switch where it is set.`);
}

// Step 1.8 (1.2.2; T34): every flag install reads, so one it does not know is refused before anything is written (a typo
// such as --with-gates installed the Stain Map without the gate), and --dry-run, which shows what install would write.
const INSTALL_FLAGS = new Set(['--with-watch-memory', '--without-watch-memory', '--with-follow-outside', '--without-follow-outside', '--with-follow-worktrees', '--without-follow-worktrees', '--with-command-stain', '--without-command-stain', '--with-ref-stain', '--without-ref-stain', '--with-dye', '--without-dye', '--with-verify-runtime', '--without-verify-runtime', '--with-judge', '--without-judge', '--with-updates', '--without-updates', '--global', '--gate-only', '--intake', '--with-gate', '--with-laws', '--allow-older', '--dry-run', '--json', '--help', '-h']);
const INSTALL_VALUES = new Set(['--agent', '--registry', '--claude-version']); // each takes the word after it
function cmdInstall() {
  const rest = args.slice(1);
  for (let i = 0; i < rest.length; i++) {
    if (INSTALL_VALUES.has(rest[i])) {
      i++;
      continue;
    }
    if (INSTALL_FLAGS.has(rest[i])) continue;
    console.error(`Refusing: install does not take ${JSON.stringify(rest[i])}, so nothing was written. Every flag it takes: orunmila install --help`);
    process.exitCode = 2;
    return;
  }
  if (args.includes('--json') && !args.includes('--dry-run')) {
    console.error('Refusing: --json goes with --dry-run (orunmila install --dry-run --json); nothing was written.');
    process.exitCode = 2;
    return;
  }
  if (!args.includes('--dry-run')) return cmdInstallRun();
  const dr = require('../src/runtime/dry-run');
  const p = dr.plan(cmdInstallRun);
  const cur = p.files.find((f) => path.basename(f.path) === 'current' && path.basename(path.dirname(f.path)) === 'runtime');
  const folder = cur ? cur.after.trim() : null;
  const dir = folder ? path.join(path.dirname(cur.path), folder) : null;
  const runtime = folder ? { folder, dir, fresh: p.copies.some((c) => c.dir === dir) } : null;
  if (args.includes('--json')) console.log(JSON.stringify({ dry_run: true, exit_code: p.exitCode, refused: p.refused, files: p.files, copies: p.copies, runtime, said: p.said }, null, 2));
  else console.log(dr.words(p));
  process.exitCode = p.exitCode;
}

function cmdInstallRun() {
  if (args.includes('--with-watch-memory') || args.includes('--without-watch-memory')) return installOutside('memory', args.includes('--with-watch-memory'));
  if (args.includes('--with-follow-outside') || args.includes('--without-follow-outside')) return installOutside('outside', args.includes('--with-follow-outside'));
  if (args.includes('--with-follow-worktrees') || args.includes('--without-follow-worktrees')) return installOutside('worktrees', args.includes('--with-follow-worktrees'));
  if (args.includes('--with-command-stain') || args.includes('--without-command-stain')) return installOutside('stain', args.includes('--with-command-stain'));
  if (args.includes('--with-ref-stain') || args.includes('--without-ref-stain')) return installOutside('refs', args.includes('--with-ref-stain'));
  if (args.includes('--with-dye') || args.includes('--without-dye')) return installOutside('dye', args.includes('--with-dye'));
  if (args.includes('--with-verify-runtime') || args.includes('--without-verify-runtime')) return installVerifyRuntime(args.includes('--with-verify-runtime'));
  if (args.includes('--with-judge') || args.includes('--without-judge')) return installJudge(args.includes('--with-judge'));
  if (args.includes('--with-updates') || args.includes('--without-updates')) return installUpdates(args.includes('--with-updates'));
  if (args.includes('--registry')) return installRegistry(flag('registry', null));
  const root = path.resolve(__dirname, '..');
  const agentId = flag('agent', 'claude-code');
  const adapter = getAdapter(agentId);
  if (!adapter) {
    const now = renamedAgent(agentId); // DW
    if (now) {
      console.error(now);
      process.exit(1);
    }
    console.error(`Unknown agent "${agentId}". Known agents:`);
    for (const a of listAgents()) console.error(`  ${a.id}\t${a.label}`);
    process.exit(1);
  }

  const global = args.includes('--global');
  // S4b (D-VER): the Claude Code version decides StopFailure and Interrupt: --claude-version, else
  // ORUNMILA_CLAUDE_VERSION, else `claude --version` from PATH. A --claude-version that is not a version is refused here,
  // before anything is written. S5b (D-S5-INST): --intake looks it up too, for the same two events.
  let cv = null;
  let gated = { known: false, wire: [], lacks: [] };
  let recorded = { known: false, wire: [], lacks: [] }; // E3a: the recorder's events for this version
  const vi = args.indexOf('--claude-version');
  if (vi !== -1 || (adapter.id === 'claude-code' && !args.includes('--gate-only'))) {
    const ce = require('../src/capture/claude-events');
    cv = ce.findClaudeVersion({ given: vi === -1 ? undefined : args[vi + 1] || '' });
    if (cv.error) {
      console.error(`Refusing: ${cv.error}. Nothing was written.`);
      process.exitCode = 2;
      return;
    }
    gated = ce.gatedFor(cv.version);
    recorded = ce.recordedFor(cv.version);
    if (adapter.id !== 'claude-code') console.log(`--claude-version is for claude-code; ${adapter.label}'s hooks do not depend on it.`);
  }
  // F3 (Fable's D3, LD445): every project whose hooks name this home runs the one copy `runtime/current` names, so an
  // install moves all of them. Moving them back to an older version leaves the hooks a newer one wrote naming scripts
  // the older copy lacks (each then fails at every event); refused before anything is written, unless asked for.
  {
    const { compareVersions, SEMVER } = require('../src/runtime/update');
    const own = JSON.parse(readFileNow(path.join(root, 'package.json'), 'utf8')).version;
    let inUse = null;
    try {
      inUse = readFileNow(path.join(orunmilaHome(), 'runtime', 'current'), 'utf8').trim().split('_')[0];
    } catch {
      /* no copy in use yet: inUse stays null */
    }
    if (inUse && SEMVER.test(inUse) && SEMVER.test(own) && compareVersions(inUse, own) > 0 && !args.includes('--allow-older')) {
      console.error(`Refusing: this Orunmila home (${orunmilaHome()}) runs Orunmila ${inUse}, newer than this copy (${own}). Every project whose hooks name this home runs that one copy, so installing ${own} would move each of them back, and a hook ${inUse} wrote that ${own} does not have would fail at every event. Nothing was written.`);
      console.error(`Install with Orunmila ${inUse} or later instead (npm i -g orunmila@latest, then orunmila install), or move every project on this home back to ${own} with: orunmila install --allow-older`);
      process.exitCode = 1;
      return;
    }
  }
  const p = configPath(adapter, { global, home: os.homedir(), cwd: process.cwd() });
  // AS4 (agent adapters round, 2026-12-07): an agent with no hooks gets no hooks file (an earlier install's was read by
  // nothing). What it does is still seen on disk, by the Sentinel; nothing is written here.
  if (adapter.hookless) {
    console.log(`${adapter.hookless}, so there is nothing for Orunmila to install into, and nothing was written.`); // L1: the reason names the agent
    console.log("Its file changes are still recorded by the Sentinel, which watches the project's files on disk. Keep this running in the");
    console.log(`project folder while ${adapter.label} works:`);
    console.log('  orunmila watch-fs');
    console.log(`It records what changed, not what ${adapter.label} asked or said, so there is no claim to check against the changes.`);
    // AS4b (Fable's check): an agent-specific note (Continue's command-line tool), and the uninstall hint only while the
    // file still holds an Orunmila hook (the connector), not after uninstall has emptied it.
    if (adapter.hooklessNote) console.log(adapter.hooklessNote);
    let holdsOurs;
    try {
      holdsOurs = JSON.stringify(JSON.parse(readFileNow(p, 'utf8'))).includes('connector.js');
    } catch {
      holdsOurs = false;
    }
    if (holdsOurs) console.log(`An earlier Orunmila wrote hooks into ${p}, which nothing reads; take them out with: orunmila uninstall --agent ${adapter.id}${global ? ' --global' : ''}`);
    return;
  }
  if (!readAgentConfig(adapter, p)) return; // IR (1.3.0): before anything is written, by every route
  fs.mkdirSync(path.dirname(p), { recursive: true });

  // F19 (LD336): Orunmila's capture hooks already here. Each runs this home's starter: installing again is an upgrade
  // (the copy and `current` below, no hook added). Any names another copy: a plain install refuses, before it touches
  // Orunmila's home, so a refusal changes nothing.
  const capturing = !args.includes('--intake') && !args.includes('--gate-only') && !args.includes('--with-gate') && !args.includes('--with-laws');
  const thisStarter = path.join(orunmilaHome(), 'bin', require('../src/runtime/install').STARTER);
  const existing = adapter.id === 'claude-code' ? findExistingClaudeHooks(readJson(p, {})) : [];
  const upgrade = existing.length > 0 && existing.every((e) => {
    const { words, at } = scriptOf(e.command);
    return (at >= 0 && words[at] === thisStarter) || ownScript(e.command, root) !== null; // F28: or this copy's own file
  });
  if (capturing && existing.length && !upgrade) {
    installClaudeCode(root, p); // prints the refusal and where the other hooks are; writes nothing
    process.exitCode = 1;
    return;
  }

  // PM2b (LD331): this copy kept in Orunmila's home, so every hook below runs it through the starter, whatever
  // happens to the copy that ran `install` (npx's or pnpm's cache cleared, a global folder moved).
  const rt = require('../src/runtime/install').installRuntime({ home: orunmilaHome(), from: root });
  console.log(`Orunmila ${rt.version} is kept in ${rt.dir}${rt.fresh ? '' : ' (already there)'}; every hook runs it through ${rt.starter},`);
  console.log('so the hooks keep working if the copy that ran this install is removed.\n');
  // UD1 (O's word, 2026-11-27; Q33's plan): a user's install turns the daily update check on, unless it is set already.
  // L2 (1.2.0): ORUNMILA_UPDATES=0 where install runs wins over the switch it sets, so install does not say they are on.
  if (require('../src/opon/intake/switches').setUpdatesDefault(orunmilaHome()).written) {
    const now = require('../src/opon/intake/switches').updatesOn(process.env, orunmilaHome());
    if (now.from === 'environment' && !now.on) {
      console.log("Daily updates: the switch in Orunmila's home is now on, but ORUNMILA_UPDATES=0 here keeps the check off wherever it is");
      console.log('set (where the intake starts, and for the hooks). Unset it to let the daily check run, or turn the switch off too with:');
      console.log('orunmila install --without-updates\n');
    } else {
      console.log("Daily updates are on: once a day Orunmila asks the npm registry for its latest version, sending only the package's name,");
      console.log('and switches to it once it is checked and no session is being recorded. Turn them off with: orunmila install --without-updates\n');
    }
  }
  // R3-3 (R3-D7): the runtime check is offered at each plain install while its switch holds neither answer.
  if (require('../src/opon/intake/switches').verifyRuntimeOn({}, orunmilaHome()).from === 'default') {
    console.log("Offer: the runtime check fingerprints Orunmila's runtime copy before each hook runs it, and refuses a copy whose bytes");
    console.log('were changed after install (a few milliseconds per hook). Turn it on with: orunmila install --with-verify-runtime');
    console.log('(or say no, and stop this offer, with: orunmila install --without-verify-runtime)\n');
  }
  // W2 (LD416 item 15): folders outside the project are the user's choice; offered while unset, the memory folder first.
  {
    const sw = require('../src/opon/intake/switches');
    if (sw.watchMemoryOn({}, orunmilaHome()).from === 'default') {
      console.log("Offer (recommended): watch the agent's memory folder too, so a change to what it remembers is seen by the Glove and the Sentinel:");
      console.log('  orunmila install --with-watch-memory      (no, and stop this offer: --without-watch-memory)');
    }
    const follow = sw.followOutsideOn({}, orunmilaHome()).from === 'default';
    if (follow) {
      console.log('Offer: watch each folder outside the project the agent writes in, from its first write there (that folder only):');
      console.log('  orunmila install --with-follow-outside    (no, and stop this offer: --without-follow-outside)');
    }
    // Step 2.2 (O, 9 Dec): on by default, so said once while unset, never offered as a choice to make.
    const worktrees = sw.followWorktreesOn({}, orunmilaHome()).from === 'default';
    if (worktrees) {
      console.log('On by default: a git worktree the agent makes or enters is followed, watched whole from then on:');
      console.log('  orunmila install --without-follow-worktrees    turns it off (--with-follow-worktrees keeps it on; either stops this note)');
    }
    // Step 2.3 (O, 9 Dec): the command stain, on by default, said once while unset, as step 2.2's.
    const refs = sw.refStainOn({}, orunmilaHome()).from === 'default';
    if (refs) {
      console.log("On by default: git's own reflogs are read, each move of a ref recorded (a commit, a reset, a push):");
      console.log('  orunmila install --without-ref-stain    turns it off (--with-ref-stain keeps it on; either stops this note)');
    }
    const stain = sw.commandStainOn({}, orunmilaHome()).from === 'default';
    if (stain) {
      console.log("On by default: a command the agent runs in a folder no watch covers is fingerprinted before and after, each file it changed recorded:");
      console.log('  orunmila install --without-command-stain    turns it off (--with-command-stain keeps it on; either stops this note)');
    }
    // Step 2.5 (O, 9 Dec): the dye, on by default, said once while unset.
    const dye = sw.dyeOn({}, orunmilaHome()).from === 'default';
    if (dye) {
      console.log('On by default: a program the agent starts and leaves running is recorded (name, process number, ports, and its folder except on Windows; never its command line):');
      console.log('  orunmila install --without-dye    turns it off (--with-dye keeps it on; either stops this note)');
    }
    // R3d-4 (#17): the intake runs the Sentinel these watches belong to; a Stain-Map-only install gets nothing from them.
    if (follow || worktrees || stain || refs || dye || sw.watchMemoryOn({}, orunmilaHome()).from === 'default') {
      console.log("  Each works only for sessions the intake records, and it records Claude Code sessions only (orunmila install --intake, then orunmila intake start); the Stain Map's hooks alone do not run the Sentinel's watch.\n");
    }
  }
  // F28: every hook that names this copy's own files, as an earlier version's install wrote it, is rewritten in place to
  // run the starter, keeping its event, matcher and arguments, so it keeps working when this copy goes.
  if (adapter.id === 'claude-code' && fs.existsSync(p)) {
    const settings = configToWrite(p);
    let moved = 0;
    for (const entries of Object.values((settings && settings.hooks) || {})) {
      for (const entry of Array.isArray(entries) ? entries : []) {
        for (const h of (entry && entry.hooks) || []) {
          const own = h && h.type === 'command' ? ownScript(h.command, root) : null;
          if (!own) continue;
          h.command = [hookFor(own.rel), ...own.rest].join(' ');
          moved++;
        }
      }
    }
    if (moved) {
      writeSettings(p, settings);
      console.log(`${moved} hooks named this copy's own files, as an earlier version's install wrote them; each now runs the starter.`);
    }
  }
  if (capturing && upgrade) {
    // S4b (D-SYNC): StopFailure and Interrupt made to match a known Claude Code version; nothing else is added.
    const settings = configToWrite(p);
    const sync = syncGatedEvents(settings, gated);
    const matcherMoved = syncPreToolMatcher(settings); // H5a
    const rec = syncRecordedEvents(settings, recorded); // E3a
    if (sync.added.length || sync.removed.length || matcherMoved || rec.added.length || rec.removed.length || rec.foreground.length || rec.background.length) writeSettings(p, settings);
    sayGatedEvents(cv, gated);
    sayRecordedEvents(cv, recorded);
    if (matcherMoved) console.log("Orunmila's PreToolUse hook now also snapshots a NotebookEdit's notebook before it runs, so its change is recorded as a file write.");
    const plural = (n) => `${n} event${n === 1 ? '' : 's'}`;
    const added = [...sync.added, ...(rec.added.length ? [`the recorder on ${plural(rec.added.length)}`] : [])];
    const did = [
      added.length ? `Added: ${added.join(', ')}.` : 'No hook was added.',
      sync.removed.length ? `Taken out (this Claude Code has no such event): Orunmila's ${sync.removed.join(', ')}.` : '',
      rec.removed.length ? `Taken out: the recorder from ${plural(rec.removed.length)} this Claude Code cannot record.` : '',
      rec.foreground.length ? `Now in the foreground: the recorder on ${rec.foreground.join(', ')}.` : '', // HR7b
      rec.background.length ? `Now async: the recorder on ${rec.background.join(', ')}.` : '',
    ].filter(Boolean).join(' ');
    console.log(`Orunmila is already installed in ${p}: its hooks run that starter, which now runs ${rt.version}. ${did}`);
    for (const line of claudeHooksOff(p)) console.log(line); // slice d (LD529)
    return;
  }

  // The Closeout Gate is a SEPARATE registration from the Stain Map, so it must
  // be installable on its own. Someone who set capture up months ago and now
  // wants the gate would otherwise be turned away by the duplicate-install
  // guard before ever reaching it — the feature would be unreachable for every
  // existing user, which is most of them.
  //
  // --with-laws is the original spelling of --with-gate. It keeps working
  // forever: it is in install instructions people have already followed.
  // --intake (slice B2, LD133): the sender to the intake, for every event the
  // intake's router reads and every tool, beside today's capture hooks, never in
  // their place. Installing it is the switch (LD122); it does not start the intake.
  if (args.includes('--intake')) {
    if (adapter.id !== 'claude-code') {
      console.error(`--intake is claude-code only for now; ${adapter.label} keeps its current capture.`);
      process.exitCode = 1;
      return;
    }
    const settings = configToWrite(p);
    const sender = hookFor('src/capture/claude-code/intake-send.js');
    const port = require('../src/opon/intake/server').intakePort();
    const url = `http://127.0.0.1:${port}/hook`;
    // Item 2 (step 1.7, LD528): under Claude Code's sandbox, unless the intake's host is on its list, the four HTTP events
    // go by the command sender too, which runs outside the sandbox. Orunmila never changes the user's sandbox itself.
    // Slice d (LD529): the same where an allowedHttpHookUrls list has no pattern matching the intake's URL.
    const box = sandboxHere(port);
    const sc = require('../src/capture/claude-code/settings-scopes');
    const urls = sc.httpHookUrlsOf(claudeSettingsHere());
    const boxOk = !box.on || box.allowsIntake;
    const urlOk = !urls || sc.urlAllowed(url, urls.patterns);
    const byHttp = boxOk && urlOk;
    // One channel per event (H2, LD140): Claude Code's own HTTP hooks where they are
    // known to fire, so each session is pinned to the claude process; the command
    // sender for SessionStart (command-only) and the two not yet measured over HTTP.
    // Any earlier intake hook, sender or HTTP, is replaced, never doubled.
    const ours = (h) => h && ((h.type === 'command' && String(h.command || '').includes('intake-send.js')) || (h.type === 'http' && /^http:\/\/127\.0\.0\.1:[0-9]+\/hook$/.test(String(h.url || ''))));
    settings.hooks = settings.hooks || {};
    // S5b (D-S5-INST, D-S5-CH): StopFailure and Interrupt go by the command sender, as LD140 sends every event not
    // measured over HTTP, and only for a known version: each it has is rewritten as the seven are; each it lacks loses
    // every Orunmila hook (the Stain Map's too), the user's own kept. An unknown version leaves both as they are.
    const { GATED, LOADS, tellsLoads } = require('../src/capture/claude-events');
    // HL (1.3.0): the instruction files the harness loads, for a known version that tells of them; the recorder's own hook stays.
    const loads = gated.known && tellsLoads(cv.version) ? [LOADS] : [];
    for (const ev of gated.known ? [...INTAKE_EVENTS, ...gated.wire, LOADS] : INTAKE_EVENTS) {
      const kept = (settings.hooks[ev] || []).map((e) => ({ ...e, hooks: (e.hooks || []).filter((h) => !ours(h)) })).filter((e) => e.hooks.length);
      if (kept.length) settings.hooks[ev] = kept;
      else delete settings.hooks[ev];
    }
    const out = syncGatedEvents(settings, { known: gated.known, wire: [], lacks: gated.lacks }).removed;
    for (const ev of INTAKE_COMMAND_EVENTS) mergeClaudeHook(settings, ev, '*', sender);
    for (const ev of INTAKE_HTTP_EVENTS) {
      if (byHttp) (settings.hooks[ev] = settings.hooks[ev] || []).push({ matcher: '*', hooks: [{ type: 'http', url, timeout: 2 }] });
      else mergeClaudeHook(settings, ev, '*', sender);
    }
    for (const ev of [...gated.wire, ...loads]) mergeClaudeHook(settings, ev, '*', sender);
    const sent = [...INTAKE_COMMAND_EVENTS, ...(byHttp ? [] : INTAKE_HTTP_EVENTS), ...(gated.known ? [...gated.wire, ...loads] : [...GATED, LOADS].filter((ev) => Array.isArray(settings.hooks[ev]) && settings.hooks[ev].some((e) => ((e && e.hooks) || []).some(ours))))];
    // BB5b (LD276; brief v4 line 678): an installed Closeout Gate sends its checks to the intake too, by an argument,
    // never an environment prefix (not every shell a hook runs in reads one). The gate is never installed from here.
    let gates = 0;
    for (const e of settings.hooks.Stop || []) {
      for (const h of e.hooks || []) {
        if (h.type !== 'command' || !String(h.command || '').includes(GATE_HOOK_BASENAME)) continue;
        gates++;
        if (!/\s--marks$/.test(h.command)) h.command = `${h.command} --marks`;
      }
    }
    writeSettings(p, settings);
    if (cv) sayGatedEvents(cv, gated, 'orunmila install --intake'); // none with --gate-only, which skips the lookup
    // F6 (Fable's round 2, N3): the recorder is the plain install's alone; said here, so its absence is not a surprise.
    // F9 (Fable's round 3): how a plain install would add it, for the version found (none before 2.1.64).
    const ce = require('../src/capture/claude-events');
    console.log(`The recorder (Claude Code's other ${ce.RECORDED.length} hook events) is not part of the intake's hooks: ${ce.recorderAddWords(cv && cv.version)}.`);
    console.log(`The intake is registered in ${p}, beside any hooks already there:`);
    if (byHttp) console.log(`  HTTP hooks to ${url} for ${INTAKE_HTTP_EVENTS.join(', ')} (every tool; each session pinned to the claude process)`);
    console.log(`  the command sender for ${sent.join(', ')}`);
    if (!byHttp) {
      const why = [
        boxOk ? null : `Claude Code's sandbox is on here (sandbox.enabled in ${box.file}), and it drops an HTTP hook to a host its sandbox.network.allowedDomains does not list, with nothing said (checked with Claude Code 2.1.341)`,
        urlOk ? null : `allowedHttpHookUrls (in ${urls.files.join(', ')}) has no pattern that matches ${url}, and Claude Code drops an HTTP hook whose whole URL matches none, with nothing said (checked with Claude Code 2.1.341)`,
      ].filter(Boolean);
      console.log(`  No HTTP hook: ${why.join('; and ')}. So every event goes by the command sender${boxOk ? '' : ', which runs outside the sandbox'}. It records the same, but no session is pinned to the claude process, so a payload another program sends for a session is not told apart.`);
      const add = [
        boxOk ? null : `"127.0.0.1:${port}" to sandbox.network.allowedDomains (the agent's sandboxed commands can then reach the intake's port too)`,
        urlOk ? null : `"${url}" to allowedHttpHookUrls`,
      ].filter(Boolean);
      console.log(`  To keep the HTTP hooks: add ${add.join(', and ')}, then run orunmila install --intake again. Orunmila never changes your ${urlOk ? 'sandbox' : 'settings'}.`);
    } else {
      if (box.on) console.log(`  Claude Code's sandbox is on here (sandbox.enabled in ${box.file}), and ${box.allowFile} lets the intake's host through (sandbox.network.allowedDomains), so the HTTP hooks reach it.`);
      if (urls) console.log(`  allowedHttpHookUrls (in ${urls.files.join(', ')}) lets ${url} through, so the HTTP hooks reach it.`);
    }
    if (out.length) console.log(`  Taken out (this Claude Code has no such event): Orunmila's ${out.join(', ')}.`);
    if (gates) console.log("  the Closeout Gate's checks go to the intake too (--marks), so each session's record shows the law gate");
    // G4 (1.2.2's grid sweep): the judge, off by default, is what reads a silent law gate as Incomplete; said so.
    else console.log('The Closeout Gate is not installed here: with no law-gate checks, and the judge on, every session\'s record will be Incomplete (law gate silent). Add it with: orunmila install --gate-only');
    for (const line of claudeHooksOff(p)) console.log(line); // slice d (LD529)
    console.log('The intake records nothing until it runs: start it with');
    console.log('  orunmila intake start');
    console.log(`\nRestart ${adapter.label} (or start a new session) for this to take effect.`);
    return;
  }

  const wantsGate = args.includes('--with-gate') || args.includes('--with-laws');
  const gateOnly = args.includes('--gate-only');
  let captureInstalled = true;

  // --gate-only: register the gate and leave capture alone. The gate JUDGES the
  // events capture records (gate.js reads them back through readTurn), so it is
  // not a standalone product — without the Stain Map underneath it there is
  // nothing to judge and it will pass every turn in silence. Say so out loud
  // rather than installing something inert.
  if (gateOnly) {
    if (adapter.id !== 'claude-code' && adapter.id !== 'cursor') {
      console.error(`--gate-only is for claude-code and cursor; ${adapter.label} can run the Stain Map but not the Closeout Gate.`);
      process.exitCode = 1;
      return;
    }
    const state = lensState({ agentId: adapter.id, global });
    if (!state.stainMap.length) {
      console.log('Note: the Stain Map is NOT installed in this config.');
      console.log('The Closeout Gate judges the events the Stain Map records, so on its own it has');
      console.log('nothing to read and will pass every turn silently. Install both with:');
      console.log('  orunmila install --with-gate\n');
    }
    if (adapter.id === 'cursor') {
      installCursorGate(p);
      console.log(`${LENSES['closeout-gate'].name} installed for Cursor in ${p}: on afterAgentResponse and stop; a block reaches the agent as an automatic follow-up message.\n`);
    } else {
      const settings = configToWrite(p);
      const gate = hookFor('src/capture/claude-code/law-gate.js');
      mergeClaudeHook(settings, 'Stop', '*', gate);
      writeSettings(p, settings);
      console.log(`${LENSES['closeout-gate'].name} installed on the Stop hook in ${p}.\n`);
      for (const line of claudeHooksOff(p)) console.log(line); // slice d (LD529)
    }
    printLawsForReview({ root: process.cwd() });
    console.log(`\nRestart ${adapter.label} (or start a new session) for this to take effect.`);
    return;
  }

  if (adapter.id === 'claude-code') {
    const res = installClaudeCode(root, p, { tolerateExisting: wantsGate, gated, recorded });
    if (res && res.installed) {
      sayGatedEvents(cv, gated);
      sayRecordedEvents(cv, recorded);
    }
    if (res && res.installed === false) {
      captureInstalled = false;
      if (!wantsGate) {
        process.exitCode = 1;
        return;
      }
      console.log(`${LENSES['stain-map'].name} is already installed here — leaving it exactly as it is.`);
      console.log('Adding the second lens only.\n');
    }
  } else {
    // N3: each returns false, having said why, when the file is there and cannot be read; nothing was written.
    let wrote;
    if (adapter.id === 'antigravity') wrote = installAntigravity(adapter, root, p);
    else if (adapter.id === 'cursor') wrote = installCursor(adapter, root, p);
    else if (adapter.layout === 'groups') wrote = installGroups(adapter, root, p);
    else if (adapter.layout === 'entries') wrote = installEntries(adapter, root, p);
    else wrote = installGeneric(adapter, root, p);
    if (!wrote) return;
  }

  if (captureInstalled) console.log(`${LENSES['stain-map'].name} installed for ${adapter.label} into ${p}`);
  if (captureInstalled && adapter.installNote) console.log(adapter.installNote);
  // Slice d (LD529): settings that will run none of the hooks just written.
  if (adapter.id === 'claude-code') for (const line of claudeHooksOff(p)) console.log(line);
  if (adapter.id === 'codex') sayCodexHooksOff(p);
  // GS3 (the grid sweep's G4): install says an adapter is experimental, as `orunmila agents` and the report do.
  if (captureInstalled) {
    const { supportOf } = require('../src/capture/support');
    const support = supportOf(adapter.id);
    if (support.status === 'experimental') console.log(`${adapter.label} is ${support.words}.`);
  }

  // The law layer is opt-in and, when it goes in, it is READ OUT. A rule that
  // can interrupt someone's work must never be something they discover by being
  // interrupted — so installing it prints every law in force, its severity, and
  // the file to edit to change it.
  if (wantsGate) {
    if (adapter.id === 'cursor') {
      installCursorGate(p);
      console.log(`${LENSES['closeout-gate'].name} installed for Cursor: on afterAgentResponse and stop. A block reaches the agent as an automatic`);
      console.log("follow-up message (Cursor's stop hook takes nothing else); advice is kept in the gate's record, not shown.\n");
      printLawsForReview({ root: process.cwd() });
    } else if (adapter.id !== 'claude-code') {
      console.log(`\n${LENSES['closeout-gate'].name} is for claude-code and cursor; the Stain Map is installed, the gate is not.`);
    } else {
      const settings = configToWrite(p);
      const gate = hookFor('src/capture/claude-code/law-gate.js');
      mergeClaudeHook(settings, 'Stop', '*', gate);
      writeSettings(p, settings);
      console.log(`${LENSES['closeout-gate'].name} installed on the Stop hook.\n`);
      printLawsForReview({ root: process.cwd() });
    }
  } else if (adapter.id !== 'claude-code' && adapter.id !== 'cursor') {
    console.log(`\n${LENSES['closeout-gate'].name} runs for claude-code and cursor only; ${adapter.label} gets the Stain Map.`);
  } else {
    console.log(`\n${LENSES['closeout-gate'].name}, another lens, is available and NOT installed.`);
    console.log('The Stain Map you just installed only ever reports. The gate can REFUSE a turn whose');
    console.log('claims its own evidence does not support. See exactly what it would enforce first:');
    console.log('  orunmila laws');
    console.log(`Then add it with:  orunmila install --agent ${adapter.id === 'cursor' ? 'cursor' : 'claude-code'} --with-gate`);
    console.log('Compare the lenses any time with:  orunmila lenses');
  }

  if (adapter.reloadsHooks) console.log(`\n${adapter.label} picks these up in open sessions.`);
  else console.log(`\nRestart ${adapter.label} (or start a new session) for these to take effect.`);
}

/**
 * R3-7 (fix round 3, 2026-12-02): `orunmila uninstall [--agent ID] [--global]` takes Orunmila's own hook entries out of
 * every agent's config file it could have written in this folder (or, with --global, the home folder), or the one agent
 * --agent names, and nothing else: an entry is Orunmila's when the script its command runs is the starter
 * (`orunmila-start.js`) or lies under a `src/capture/` folder (an earlier version's direct path), or it is the intake's
 * HTTP hook (127.0.0.1:<port>/hook), or Antigravity's `orunmila` block. Each file's other entries and keys are kept, and
 * a file is written only when something was taken out. It says what it removed, file by file, and keeps every
 * recorded byte in Orunmila's home, naming `orunmila log delete` for that. Paths of every OS (`/` or `\`, quoted with
 * spaces) are read the same way.
 *   ourHook(h) -> boolean;  removeOurHooks(settings) -> { settings, removed: [{ event, command }] }
 */
function ourCommand(command) {
  const { words, at } = scriptOf(command);
  if (at < 0) return false;
  return path.basename(words[at]) === 'orunmila-start.js' || /(^|[\\/])src[\\/]capture[\\/]/.test(words[at]);
}
/** S5b: the base name of the script a command hook runs, through the starter when it names one; else null. */
function hookScript(h) {
  if (!h || h.type !== 'command' || typeof h.command !== 'string') return null;
  const { words, at } = scriptOf(h.command);
  if (at < 0) return null;
  return path.basename(path.basename(words[at]) === 'orunmila-start.js' ? String(words[at + 1] || '') : words[at]);
}
function ourHook(h) {
  if (!h || typeof h !== 'object') return false;
  if (h.type === 'http') return /^http:\/\/127\.0\.0\.1:[0-9]+\/hook$/.test(String(h.url || ''));
  if (typeof h.command === 'string') return ourCommand(h.command);
  return typeof h.bash === 'string' && ourCommand(h.bash); // C1: a Copilot entry's command is its bash and powershell
}
function removeOurHooks(settings) {
  const removed = [];
  const out = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...settings } : {};
  if (out.orunmila && typeof out.orunmila === 'object') {
    for (const ev of Object.keys(out.orunmila)) removed.push({ event: ev, command: 'the orunmila block' });
    delete out.orunmila;
  }
  const hooks = out.hooks && typeof out.hooks === 'object' && !Array.isArray(out.hooks) ? { ...out.hooks } : null;
  if (hooks) {
    for (const [ev, v] of Object.entries(hooks)) {
      if (typeof v === 'string') {
        if (ourCommand(v)) {
          removed.push({ event: ev, command: v });
          delete hooks[ev];
        }
        continue;
      }
      if (!Array.isArray(v)) continue;
      const kept = [];
      for (const entry of v) {
        if (entry && Array.isArray(entry.hooks)) {
          const left = entry.hooks.filter((h) => {
            if (!ourHook(h)) return true;
            removed.push({ event: ev, command: h.type === 'http' ? h.url : h.command });
            return false;
          });
          if (left.length) kept.push({ ...entry, hooks: left });
        } else if (ourHook(entry)) removed.push({ event: ev, command: entry.command || entry.bash });
        else kept.push(entry);
      }
      if (kept.length) hooks[ev] = kept;
      else delete hooks[ev];
    }
    out.hooks = hooks;
  }
  return { settings: out, removed };
}
function cmdUninstall() {
  const global = args.includes('--global');
  const asked = flag('agent', null);
  if (asked && !getAdapter(asked)) {
    console.error(`Unknown agent "${asked}". Try: orunmila agents`);
    process.exitCode = 2;
    return;
  }
  const ids = asked ? [asked] : listAgents().map((a) => a.id);
  let total = 0;
  let left = 0;
  for (const id of ids) {
    const adapter = getAdapter(id);
    // N3: an agent whose hooks live in the user's file (Junie) is changed only when named or with --global, so a plain
    // uninstall in one project never takes out hooks every project runs.
    if (!asked && !global && adapter.userConfig) continue;
    const p = configPath(adapter, { global, home: os.homedir(), cwd: process.cwd() });
    left += sayLeftIn(adapter, p); // FV: Orunmila's hooks a user copied into Factory's hooks.json
    for (const at of [p, ...earlierConfigPaths(adapter, { global, home: os.homedir() })]) {
      if (!fs.existsSync(at)) continue;
      const { settings, why } = configAt(at);
      if (!settings) {
        console.log(`${adapter.label}: ${at} ${why}, so it was left as it is; remove Orunmila's hooks from it by hand.`);
        process.exitCode = 1;
        continue;
      }
      const r = removeOurHooks(settings);
      if (!r.removed.length) continue;
      writeSettings(at, r.settings);
      total += r.removed.length;
      console.log(`${adapter.label}: removed ${r.removed.length} of Orunmila's hook ${r.removed.length === 1 ? 'entry' : 'entries'} from ${at}:`);
      for (const x of r.removed) console.log(`  [${x.event}] ${x.command}`);
    }
  }
  const inHome = global || Boolean(asked && getAdapter(asked).userConfig); // N3: Junie's hooks are only in the home folder
  if (!total && !left) console.log(`No Orunmila hook found in ${asked ? `${getAdapter(asked).label}'s config` : "any agent's config"} under ${inHome ? os.homedir() : process.cwd()}${inHome ? '' : ' (run with --global for the ones in your home folder)'}.`);
  else if (total) console.log('Every other hook and setting in those files is kept. Restart the agent (or start a new session) for this to take effect.');
  console.log(`Your recorded data is kept in ${orunmilaHome()}. To delete it: orunmila log delete (it lists what it would delete and asks for --yes).`);
  console.log('The intake, if you started it, keeps running until: orunmila intake stop; and orunmila intake agent uninstall if it starts at login.');
}

/**
 * Read the law set out loud at install time. Deliberately verbose about the two
 * things a person needs to consent to: which laws can STOP their agent, and
 * where to go to change any of it.
 */
function printLawsForReview({ root }) {
  const dim = (s) => `\x1b[2m${s}\x1b[0m`;
  const { loadLaws, activeLaws, lawPaths } = require('../src/laws/load');
  const { laws, errors } = loadLaws({ root });
  const active = activeLaws(laws);
  const blocking = active.filter((l) => l.severity === 'block');

  console.log('\x1b[1mThese are the laws you are about to be held to.\x1b[0m');
  console.log(dim('Read them now — a rule that can interrupt your work should not be a surprise later.\n'));

  if (blocking.length) {
    console.log(`\x1b[31m${blocking.length} law(s) CAN STOP A TURN:\x1b[0m`);
    for (const l of blocking) {
      console.log(`  • ${l.id} — ${l.title}`);
      if (l.remedy) console.log(dim(`      → ${l.remedy}`));
    }
  } else {
    console.log('No law is set to stop a turn. Every finding will be advice the agent can act on.');
  }

  const advisory = active.filter((l) => l.severity === 'warn');
  if (advisory.length) {
    console.log(`\n${advisory.length} law(s) advise only (surfaced at run time, never blocking):`);
    for (const l of advisory) console.log(dim(`  • ${l.id} — ${l.title}`));
  }

  if (errors.length) {
    console.log(`\n\x1b[31m${errors.length} law(s) failed to load and are NOT in force:\x1b[0m`);
    for (const e of errors) console.log(`  - ${e}`);
  }

  const p = lawPaths({ root });
  console.log('\nMake them yours:');
  console.log(`  your laws     ${p.user}`);
  console.log(`  this project  ${p.project}  (can add laws and promote them)`);
  // R3d-4 (F6): the laws lock (on by default, R3-3) refuses a project file's switch-off or downgrade of a blocking law.
  console.log(dim('  While the laws lock is on (the default), only your own file can switch off or downgrade a law that blocks;'));
  console.log(dim('  ORUNMILA_LAWS_LOCK=0 in your own shell turns the lock off.'));
  console.log(dim('  Retune any law without restating it:  { "id": "no-grep-as-basis", "severity": "block" }'));
  console.log(dim('  Switch one off, in your own laws file only:  { "id": "no-grep-as-basis", "enabled": false }'));
  console.log(dim('  Turn the whole gate off for a session: ORUNMILA_LAWS=off, in your own shell'));
  console.log(dim('  Scaffold your own file:                orunmila laws --init'));
}

/**
 * F24: the lens states `status` and `lenses` show. With --agent, that agent's alone, as before. Without it, every agent
 * whose config in this folder (or, with --global, the home folder) holds one of Orunmila's hooks, so a Cursor project
 * reads Cursor's hooks file; when none does, Claude Code's, as before.
 */
function lensStatesShown() {
  const global = args.includes('--global');
  const asked = flag('agent', null);
  if (asked) {
    const one = lensState({ agentId: asked, global });
    return one ? [one] : [];
  }
  const found = listAgents().map((a) => lensState({ agentId: a.id, global })).filter((s) => s && s.exists && (s.stainMap.length || s.gate.length));
  return found.length ? found : [lensState({ agentId: 'claude-code', global })];
}

/**
 * `orunmila lenses` — which lens is which, what each one can do, and which of
 * them you actually have installed right now.
 *
 * This command exists because the two lenses are easy to conflate and the
 * difference is the whole decision: one records and reports, the other can
 * stop your agent. Nobody should have to read source to find out which is live.
 */
function cmdLenses() {
  const dim = (t) => `\x1b[2m${t}\x1b[0m`;
  const bold = (t) => `\x1b[1m${t}\x1b[0m`;
  const states = lensStatesShown();
  const state = states[0];

  if (!state) {
    console.error(`Unknown agent "${flag('agent', '')}". Try: orunmila agents`);
    process.exitCode = 1;
    return;
  }

  console.log(bold('orunmila has three lenses. They are installed separately and used for different jobs.\n'));

  // Pad on VISIBLE width: the header cells carry ANSI bold codes, and padEnd
  // counts those bytes, which knocks the header out of line with the rows.
  // eslint-disable-next-line no-control-regex -- stripping ANSI requires matching ESC
  const ANSI_RE = /\x1b\[[0-9;]*m/g;
  const vis = (t) => String(t).replace(ANSI_RE, '').length;
  const pad = (t, n) => String(t) + ' '.repeat(Math.max(0, n - vis(t)));

  const rows = [
    ['', bold('The Stain Map'), bold('The Closeout Gate'), bold('The Babaláwo')],
    ['what it does', 'records + reports', 'refuses', 'judges the record'],
    ['when', 'after each turn', 'before a turn is allowed to end', "at each session's closeout"],
    ['can it stop the agent?', 'never', 'yes — 2 of its laws block', 'never'],
    ['agents', 'every agent with hooks', 'claude-code and cursor', 'claude-code (through the intake)'],
    ['install', 'orunmila install', 'orunmila install --with-gate', 'orunmila install --with-judge'],
    ['add to an existing install', '—', 'orunmila install --gate-only', 'orunmila install --with-judge'],
    ['turn off', '—', 'ORUNMILA_LAWS=off (your shell)', 'orunmila install --without-judge'],
    ['read it', 'orunmila trail', 'orunmila laws', 'orunmila report --verdicts --session ID'],
  ];
  const w0 = Math.max(...rows.map((r) => vis(r[0])));
  for (const [a, b, c, d] of rows) {
    console.log(`  ${pad(a, w0)}   ${pad(b, 22)} ${pad(c, 33)} ${d}`);
  }

  console.log(dim('\n  The gate judges the events the Stain Map records, so the gate needs the Stain'));
  console.log(dim('  Map underneath it. The Stain Map is useful entirely on its own. The Babaláwo'));
  console.log(dim("  judges the intake's record (install --intake), and is off until you turn it on."));
  // F6 (the 1.1.0 surface check): the laws lock is on by default, so the gate's off switch works from the user's shell.
  console.log(dim('  ORUNMILA_LAWS=off turns the gate off for one session, from your own shell; with'));
  console.log(dim("  the laws lock on (the default), a project's .claude settings cannot set it."));

  for (const st of states) {
    const who = st.adapter.id === 'claude-code' ? '' : ` for ${st.adapter.label}`;
    // AS4b (Fable's check): an agent with no hooks has no hooks file to wait for; it says so, and names the Sentinel.
    if (st.adapter.hookless) {
      console.log(`\n${bold(`Installed right now${who}`)}`);
      console.log(`  none: ${st.adapter.hookless}; orunmila watch-fs records its file changes.`);
      if (st.exists && st.stainMap.length) console.log(dim(`  An earlier Orunmila left hooks in ${st.configPath} that nothing reads: orunmila uninstall --agent ${st.adapter.id}`));
      continue;
    }
    console.log(`\n${bold(`Installed right now${who}`)} ${dim(`(${st.configPath})`)}`);
    if (!st.exists) {
      console.log('  neither — no config file at that path yet.');
      continue;
    }
    const mark = (on) => (on ? '\x1b[32m✓ installed\x1b[0m' : '\x1b[2m· not installed\x1b[0m');
    console.log(`  ${pad('The Stain Map', 20)} ${mark(st.stainMap.length)}`);
    for (const h of st.stainMap) console.log(dim(`      [${h.event}] ${h.command}`));
    if (st.adapter.id === 'claude-code' || st.adapter.id === 'cursor') {
      console.log(`  ${pad('The Closeout Gate', 20)} ${mark(st.gate.length)}`);
      for (const h of st.gate) console.log(dim(`      [${h.event}] ${h.command}`));
    } else {
      console.log(`  ${pad('The Closeout Gate', 20)} ${dim('· unavailable for this agent (claude-code and cursor only)')}`);
    }
  }

  const j = judgeState();
  const judgeMark = j.on ? '\x1b[32m✓ installed\x1b[0m' : '\x1b[2m· not installed\x1b[0m';
  console.log(`  ${pad('The Babaláwo', 20)} ${judgeMark} ${dim(`(${j.why})`)}`);
  if (j.problem) console.log(`      \x1b[33m${j.problem}: read as off\x1b[0m`);

  if (state.exists && state.stainMap.length && !state.gate.length && state.adapter.id === 'claude-code') {
    console.log(dim('\n  To add the gate without touching capture:  orunmila install --gate-only'));
  }
}

/** BJ1 (LD326): the judge's switch as `lenses` and `status` show it, from Orunmila's home; the environment noted. */
function judgeState() {
  const { readSwitches, switchesFile } = require('../src/opon/intake/switches');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const s = readSwitches(home);
  const env = process.env.ORUNMILA_JUDGE_LIVE;
  const shell = env === '1' || env === '0' ? `; ORUNMILA_JUDGE_LIVE=${env} in this shell wins for an intake started from it` : '';
  return { on: s.judge, problem: s.problem, why: `switch: ${switchesFile(home)}${shell}` };
}

function logSizeKB() {
  try {
    return Math.round(fs.statSync(eventlog.logPath()).size / 1024);
  } catch {
    return 0;
  }
}

/**
 * WB7 (step 1.1 of the 2026-12-16 plan, the record's growth budget): what Orunmila's home takes on disk, by part, read
 * by file size alone (nothing is opened), and a warning past ORUNMILA_DISK_WARN_GB (a number above 0; 10 unless set).
 * It never removes anything, and never changes the exit code: retention and prune are the user's to run. A home of more
 * than 500,000 files is counted up to there, and the line says "at least".
 */
function homeUse(home, cap = 500000) {
  const use = { total: 0, sessions: 0, keep: 0, reports: 0, events: 0, other: 0, files: 0, partial: false };
  const partOf = (rel) => {
    const top = rel.split(path.sep)[0];
    if (top === 'sessions') return 'sessions';
    if (top === 'reports') return 'reports';
    if (top === 'intake' && rel.split(path.sep)[1] === 'keep') return 'keep';
    if (/^events(\..+)?\.jsonl$/.test(top)) return 'events';
    return 'other';
  };
  const stack = [home];
  while (stack.length) {
    const dir = stack.pop();
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable: counted as nothing
    }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        if (use.files >= cap) {
          use.partial = true;
          return use;
        }
        let size;
        try {
          size = fs.lstatSync(p).size;
        } catch {
          continue;
        }
        use.files++;
        use.total += size;
        use[partOf(path.relative(home, p))] += size;
      }
    }
  }
  return use;
}

function sayDiskUse(home) {
  const use = homeUse(home);
  const v = Number(process.env.ORUNMILA_DISK_WARN_GB);
  const warnGb = Number.isFinite(v) && v > 0 ? v : 10;
  const words = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
  const parts = [['session logs', use.sessions], ["the log guard's copies", use.keep], ['per-turn reports', use.reports], ['the event log', use.events], ['other', use.other]];
  console.log(`\nOrunmila's home on disk: ${use.partial ? 'at least ' : ''}${words(use.total)} in ${home} (${parts.map(([k, n]) => `${k} ${words(n)}`).join(', ')})`);
  if (use.total > warnGb * 1e9) {
    console.log(`  \x1b[33mOver ${warnGb} GB\x1b[0m (ORUNMILA_DISK_WARN_GB): nothing is removed for you. orunmila retention --keep-days N removes old session logs whole, with the log guard's copies; orunmila prune trims the event log; the per-turn reports in ${path.join(home, 'reports')} can be deleted by hand if you no longer need them.`);
  }
}

function cmdStatus() {
  const all = eventlog.readAll();
  // F42: only a real id names a session; the Sentinel's rows name none (as F20 found in watch).
  const sessions = new Set(all.map((e) => e.session_id).filter((s) => typeof s === 'string' && s));
  if (legacy.isLegacy(eventlog.dataDir())) console.log(`\x1b[33m${legacy.WARNING}\x1b[0m\n`);

  // Which lenses are live, first — before any counts. A log with events in it
  // says capture ran at some point; it does not say the gate is on, and those
  // are the two separate things a person checking status actually wants.
  if (flag('agent', null) && !getAdapter(flag('agent', null))) {
    console.error(`Unknown agent: ${flag('agent', null)}. Try: orunmila agents`);
    process.exitCode = 1;
    return;
  }
  const shown = lensStatesShown(); // F24: every agent with Orunmila's hooks in this folder, or the one --agent names
  const recording = new Set(); // S-1: the lenses whose hooks here run and record (the judge line's "records sessions")
  for (const ls of shown) {
    const mk = (on) => (on ? '\x1b[32mon\x1b[0m' : '\x1b[2moff\x1b[0m');
    const gateCell = ls.adapter.id === 'claude-code' || ls.adapter.id === 'cursor'
      ? mk(ls.gate.length)
      : '\x1b[2mn/a (claude-code and cursor only)\x1b[0m';
    const who = ls.adapter.id === 'claude-code' ? '' : ` (${ls.adapter.label})`;
    console.log(`Lenses${who}: Stain Map ${mk(ls.stainMap.length)}  |  Closeout Gate ${gateCell}  |  Babaláwo ${mk(judgeState().on)}`);
    if (String(process.env.ORUNMILA_LAWS || '').toLowerCase() === 'off') {
      console.log('  \x1b[33mORUNMILA_LAWS=off is set in this shell — the gate is disabled regardless of install.\x1b[0m');
    }
    // AS4b: an agent with no hooks has no config Orunmila writes.
    console.log(ls.adapter.hookless ? `  config: none (${ls.adapter.hookless}; orunmila watch-fs records its file changes)` : `  config: ${ls.configPath}`);
    // IR (1.3.0): a config that is there and cannot be read or parsed: which hooks it holds is not known, never "off".
    const unread = ls.adapter.hookless ? null : configAt(ls.configPath).why;
    if (unread) {
      console.log(`  \x1b[31m${ls.configPath} ${unread}\x1b[0m, so whether it holds Orunmila's hooks is not known: "off" above is not a reading of it. Fix the file, then run this again; orunmila install writes nothing over it.`);
      process.exitCode = 1;
    }
    // #13: hooks that record to another home than this shell's: named, and exit 1, as a hook that records nothing is.
    if (sayHomeMismatch(ls)) process.exitCode = 1;
    // PM3 (LD291): a hook whose script is gone runs nothing; name each one, and exit 1 so a self-check can rely on it.
    const missing = ls.exists ? missingHookScripts(readJson(ls.configPath, {})) : [];
    if (missing.length) {
      console.log(`  \x1b[31m${missing.length} ${missing.length === 1 ? 'hook names a script that is' : 'hooks name a script that is'} not there\x1b[0m, so ${missing.length === 1 ? 'it records' : 'they record'} nothing:`);
      for (const m of missing) console.log(`    [${m.event}] ${m.script}`);
      // F3 (Fable's D3, LD445): a copy that is there but lacks the script was put there by another version's install.
      const moved = missing.filter((m) => m.version);
      const { SCRIPT_SINCE } = require('../src/runtime/install');
      const { compareVersions } = require('../src/runtime/update');
      for (const v of [...new Set(moved.map((m) => m.version))]) {
        const of = moved.filter((m) => m.version === v);
        const rels = [...new Set(of.map((m) => m.rel))];
        // F7 (N1): the version that first ships the scripts, never the reader's own (which may predate them).
        const since = rels.map((r) => SCRIPT_SINCE[r]).filter(Boolean).sort(compareVersions).pop() || require('../package.json').version;
        console.log(`  This home's copy of Orunmila is ${v.split('_')[0]} (${of[0].current}), and it has no ${rels.join(', ')}: an install by another version on this home replaced the copy these hooks were written for, and every project on this home runs that one copy. Run orunmila install with Orunmila ${since} or later, in any project on this home.`);
      }
      if (moved.length < missing.length) console.log('  Install again from a copy that stays (npm i -g orunmila, then orunmila install): a package runner\'s cache can be cleared.');
      process.exitCode = 1;
    }
    // S4c (D-STAT): the Claude Code version against the events Orunmila hooks in this file. S5b: for the intake's hooks
    // too, so a file with the intake alone is read.
    if (ls.adapter.id === 'claude-code' && ls.exists) sayClaudeEvents(readJson(ls.configPath, {}));
    // Slice d (step 1.7, LD529): settings that switch Orunmila's hooks off here, for Claude Code and for Codex.
    let hooksOff = false;
    if (ls.adapter.id === 'claude-code' && ls.exists && holdsOurHook(readJson(ls.configPath, {}))) {
      const off = claudeHooksOff(ls.configPath);
      for (const line of off) console.log(line);
      if (off.length) process.exitCode = 1;
      hooksOff = off.length > 0;
    }
    if (ls.adapter.id === 'codex' && ls.exists && ls.stainMap.length && sayCodexHooksOff(ls.configPath)) {
      process.exitCode = 1;
      hooksOff = true;
    }
    // Item 2 (step 1.7, LD528): the intake's HTTP hooks where Claude Code's sandbox drops them; slice d: or where an
    // allowedHttpHookUrls list lets them through to no pattern.
    let intakeDropped = false;
    if (ls.adapter.id === 'claude-code' && ls.exists && saySandboxDrop(ls)) {
      process.exitCode = 1;
      intakeDropped = true;
    }
    if (ls.adapter.id === 'claude-code' && ls.exists && sayHttpUrlDrop(ls)) {
      process.exitCode = 1;
      intakeDropped = true;
    }
    // G4 (1.2.2's grid sweep): the lens row reads every lens off after `install --intake` alone; the route is named.
    // S-1 (1.2.2's final review): never where a red line above says Claude Code runs none of the hooks here or drops the
    // intake's, and a lens counts toward "this install records sessions" below only where its hooks run.
    const intakeRoute = ls.adapter.id === 'claude-code' && intakeHooksHere(ls) && !hooksOff && !intakeDropped;
    if (intakeRoute) console.log("  The intake's hooks are here: sessions in this folder are recorded by the intake, while it runs (orunmila intake status says whether it does).");
    if (!hooksOff && (ls.stainMap.length || ls.gate.length || intakeRoute)) recording.add(ls);
    // Item 6 (step 1.7): when this folder was last recorded, and Claude Code's sessions here that Orunmila has no record of.
    if (ls.adapter.id === 'claude-code' && ls.exists && holdsOurHook(readJson(ls.configPath, {})) && sayFolderRecord(ls, sessions)) process.exitCode = 1;
    if (ls === shown[shown.length - 1]) {
      // 1.4g (T21, Z-L3; LD300 (4) keeps the judge off by default): what "Babaláwo off" means, said plainly once.
      const judging = require('../src/opon/intake/switches').judgeOn(process.env, orunmilaHome()).on; // the switch, or ORUNMILA_JUDGE_LIVE here
      // G4 (1.2.2's grid sweep): said only where hooks here record sessions, never in a folder with nothing installed.
      // S130-9: the judge reads the intake's record, and the intake records Claude Code: offered nowhere else.
      const claude = [...recording].filter((x) => x.adapter.id === 'claude-code');
      const byIntake = claude.some((x) => intakeHooksHere(x));
      if (!judging && !byIntake && claude.some((x) => x.stainMap.length)) console.log('  The Babaláwo, the judge, is off, as it is by default. To have sessions judged, it judges the sessions the intake records: orunmila install --intake, then orunmila install --with-judge, then orunmila intake start.');
      if (!judging && byIntake) console.log('  The Babaláwo, the judge, is off, as it is by default: this install records sessions and judges none, so no session verdict is written for them. To judge each session as it closes: orunmila install --with-judge.');
      console.log('  detail: orunmila lenses\n');
    }
  }

  console.log(`Event log: ${eventlog.logPath()}`);
  // E4b (Fable's D2): the recorder's rows are captured too, but are not a turn's evidence; say how many.
  const recordedRows = all.filter((e) => e.type === eventlog.TYPES.HOOK_EVENT).length;
  console.log(`Events captured: ${all.length}${recordedRows ? ` (${recordedRows} of them recorded hook events)` : ''}`);
  console.log(`Log size: ${logSizeKB()} KB`);
  console.log(`Sessions seen: ${sessions.size}`);
  if (sessions.size) console.log(`Most recent session: ${eventlog.latestSessionId()}`);
  // F32: the intake's session logs, counted beside the old log, so a home that has only them never reads as empty.
  const logged = loggedSessions();
  console.log(`Session logs (the intake's): ${logged.length} in ${path.join(orunmilaHome(), 'sessions')}${logged.length ? `, latest ${latestLoggedSession()}` : ''}`);
  // SEC2 (LD415): the sessions the intake holds (intake/held.json) each owe a log on disk; one with none was removed
  // while the intake held it, which no count of the folders present could show. Named, and exit 1, as a missing hook script is.
  let held;
  try {
    held = JSON.parse(readFileNow(path.join(orunmilaHome(), 'intake', 'held.json'), 'utf8'));
  } catch {
    held = null; // no held list: no intake has run here, or it holds nothing it wrote down
  }
  if (Array.isArray(held)) {
    const gone = held.filter((id) => typeof id !== 'string' || !sessionLogDir(id));
    console.log(`Sessions the intake holds: ${held.length}${gone.length ? `; ${gone.length} of them ${gone.length === 1 ? 'has' : 'have'} no log on disk: ${gone.join(', ')}` : ''}`);
    if (gone.length) {
      console.log('  \x1b[31mA held session\'s log was removed while the intake held it: its record is gone, and nothing can verify it.\x1b[0m');
      process.exitCode = 1;
    }
    // D12 (c), LD523: a stop by a signal needs no token, and on Linux nothing starts the intake again by itself (the launch
    // agent is macOS's, the Startup script Windows's). ORUNMILA_AGENT_PLATFORM is for tests, as for `intake agent`.
    if ((process.env.ORUNMILA_AGENT_PLATFORM || process.platform) === 'linux') {
      console.log('Intake keeper: none on Linux. After a stop by a signal, or a crash, the intake stays down until it is started again; orunmila intake keep runs it, and starts it again after either.');
    }
  }
  // NL1 (step 1.2 of the 2026-12-16 plan): hook payloads the sender could not hand over wait in the spool as notes until
  // an intake names them (src/opon/intake/spool.js), so a stopped or stalled intake's losses show here, not only later.
  // Said, never a change of the exit code: the record names them as gaps once an intake reads them.
  const spoolDir = path.join(orunmilaHome(), 'intake', 'spool');
  const spooled = require('../src/opon/intake/spool').readSpool(spoolDir);
  const noted = spooled.notes.length + spooled.unreadable.length;
  if (noted || spooled.full) {
    const latest = spooled.notes.length ? `, the latest sent at ${spooled.notes[spooled.notes.length - 1].at}` : '';
    const more = spooled.full ? `, and more that left no note (the spool holds ${require('../src/opon/intake/spool').SPOOL_MAX})` : '';
    console.log(`\x1b[33mHook payloads that never reached the intake: ${noted} noted${latest}${more}\x1b[0m, in ${spoolDir}. An intake names each as a gap in its session's log once it holds that session, or in its error log after a day; the payloads themselves are not kept. Is the intake running? orunmila intake status`);
  }
  // R3-9 (Q1): each time the starter did not use a variable a project's .claude settings may have set (laws lock on).
  // #12: the starter moves a full file to env-refused.1.jsonl (one older file kept), so both are counted and named.
  const refusedFile = path.join(orunmilaHome(), 'runtime', 'env-refused.jsonl');
  const olderFile = path.join(orunmilaHome(), 'runtime', 'env-refused.1.jsonl');
  const linesOf = (f) => {
    try {
      return readFileNow(f, 'utf8').split('\n').filter(Boolean);
    } catch {
      return []; // none written: the starter never refused one, or never filled a file
    }
  };
  const olderLines = linesOf(olderFile);
  const refusedLines = [...olderLines, ...linesOf(refusedFile)];
  if (refusedLines.length) {
    let last;
    try {
      last = JSON.parse(refusedLines[refusedLines.length - 1]);
    } catch {
      last = null;
    }
    const names = last && Array.isArray(last.refused) ? last.refused.map((r) => r.name).join(', ') : 'unreadable';
    // ENV12b: the count is of the notes kept (older ones drop at the starter's cap), and only a file holding any is named.
    const files = [olderLines.length ? `${olderFile} (the older ones)` : null, refusedLines.length > olderLines.length ? refusedFile : null].filter(Boolean);
    console.log(`\x1b[33mThe starter did not use a variable a project's .claude settings may have set, ${refusedLines.length} ${refusedLines.length === 1 ? 'time' : 'times'} in the notes kept\x1b[0m (last: ${last && last.at ? last.at : 'unknown'}, ${names}); each is named in ${files.join(' and ')}.`);
  }
  if (sessions.size > 50) {
    console.log(`\nThe log holds ${sessions.size} sessions. To cap it: orunmila prune [--keep N] (default 20).`);
  }
  sayDiskUse(orunmilaHome()); // WB7

  // The sentinel's one deliberate blind spot, printed so it's never a mystery
  // what the "skin" cannot feel (PRD 6.4: ignore list must be visible).
  const root = process.cwd();
  // NP (1.3.0): a .env that is there and cannot be read is never waited for, so its values are not known to the intake.
  const envUnread = require('../src/opon/intake/leak-check').unreadEnv(root);
  if (envUnread.length) console.log(`\n\x1b[33mNot read: ${envUnread.join(', ')}\x1b[0m (a named pipe, or no permission to read it). The intake hides a .env file's values from its record by knowing them; it does not know these, so of them only what looks like a known secret format is hidden.`);
  const ignore = effectiveIgnore(root);
  console.log(`\nFilesystem Sentinel ignore list (root: ${root}):`);
  for (const entry of ignore) console.log(`  - ${entry}`);
  console.log('Override in .orunmila/ignore (one path per line; "!entry" un-ignores a default).');
}

/**
 * S4c (D-STAT): one line on the Claude Code version (as install finds it) and Orunmila's hooks: the gated events wired,
 * those this version has and Orunmila does not hook (install adds them), and Orunmila's hooks on an event this version
 * lacks, which exit 1: Claude Code checks the hook map against its own events, and such a file may be refused whole.
 * S5b: the Stain Map (its four capture scripts) and the intake (its sender or HTTP hook) are each read alone, so an
 * event one route takes and the other does not is named with that route's install. Only StopFailure and Interrupt are
 * ever taken out by an install; PostToolUseFailure is written at every install, so for it the line says to update.
 * A file with neither route (the Closeout Gate alone) says nothing here.
 */
function sayClaudeEvents(settings) {
  const ce = require('../src/capture/claude-events');
  const hooks = (settings && settings.hooks) || {};
  const on = (ev, test) => Array.isArray(hooks[ev]) && hooks[ev].some((e) => ((e && e.hooks) || []).some((h) => ourHook(h) && test(h)));
  const intake = (h) => h.type === 'http' || hookScript(h) === 'intake-send.js';
  const stain = (h) => CLAUDE_HOOK_BASENAMES.includes(hookScript(h));
  const routes = [
    { on: Object.keys(hooks).some((ev) => on(ev, stain)), test: stain, has: 'Orunmila does not hook', cmd: 'orunmila install' },
    { on: Object.keys(hooks).some((ev) => on(ev, intake)), test: intake, has: 'the intake does not receive', cmd: 'orunmila install --intake' },
  ].filter((r) => r.on);
  if (!routes.length) return;
  const cv = ce.findClaudeVersion({});
  const ours = Object.keys(hooks).filter((ev) => on(ev, () => true));
  const wired = ce.GATED.filter((ev) => ours.includes(ev));
  const wiredWords = wired.length ? `${wired.join(' and ')} wired` : 'StopFailure and Interrupt not wired';
  // E3b (1.2.0; LD438): the recorder's events, against the version: those it has that the recorder is not on (install
  // adds them), and those the recorder is on that it cannot record (install takes the recorder out; exit 1, since
  // Claude Code warns about an event it lacks, a settings warning, and skips it: F4, Fable's D10). Said with the Stain
  // Map's route, or any recorder.
  const recOn = Object.keys(hooks).filter((ev) => on(ev, (h) => hookScript(h) === RECORDER));
  const sayRecorder = (v) => {
    if (!recOn.length && !routes.some((r) => r.test === stain)) {
      // F6 (Fable's round 2, N3): the intake's hooks alone carry none of the recorder's events; said, not left silent.
      // F9 (Fable's round 3): with how a plain install would add it for this version, never "adds it" where it would not.
      console.log(`  Recorder: not in this file (the intake's hooks are not the recorder's: of the ${ce.RECORDED.length} events it records they carry ${ce.RECORDED.filter((ev) => ours.includes(ev)).length}, for the intake's own record): ${ce.recorderAddWords(v)}`);
      return;
    }
    const words = `on ${recOn.length} event${recOn.length === 1 ? '' : 's'}`;
    const all = ce.RECORDED.length;
    if (!v) console.log(`  Recorder: ${words}, not checked against a version`);
    else {
      const has = ce.recordedFor(v);
      console.log(`  Recorder: ${words}; this Claude Code has ${has.wire.length === all ? `all ${all}` : `${has.wire.length} of the ${all}`} it records`);
      const unwired = has.wire.filter((ev) => !recOn.includes(ev));
      if (unwired.length) console.log(`  This version has ${unwired.join(', ')}, which the recorder is not on here: orunmila install adds them.`);
      const off = has.lacks.filter((ev) => recOn.includes(ev));
      if (off.length) {
        const why = ce.atLeast(v, ce.ASYNC_FLOOR) ? 'it does not have them, and warns about each in this settings file' : `before ${ce.ASYNC_FLOOR} it runs no hook in the background, and it lacks some of them`;
        console.log(`  \x1b[31mThe recorder is on ${off.join(', ')}, which Claude Code ${v} cannot record\x1b[0m (${why}): orunmila install takes the recorder out of them.`);
        process.exitCode = 1;
      }
    }
    console.log(`  ${Object.keys(ce.NOT_WIRED).join(' and ')}: never hooked (a hook there replaces Claude Code's own worktree handling)`);
  };
  if (!cv.version) {
    console.log(`  Claude Code: ${cv.words}; ${wiredWords}, not checked against a version (${routes[0].cmd} --claude-version X.Y.Z)`);
    sayRecorder(null);
    return;
  }
  sayRecorder(cv.version);
  console.log(`  Claude Code: ${cv.words}; ${wiredWords}`);
  for (const r of routes) {
    const unwired = [...ce.gatedFor(cv.version).wire, ...(r.test === intake && ce.tellsLoads(cv.version) ? [ce.LOADS] : [])].filter((ev) => !on(ev, r.test));
    if (unwired.length) console.log(`  This version has ${unwired.join(', ').replace(/, ([^,]*)$/, ' and $1')}, which ${r.has} here: ${r.cmd} adds ${unwired.length === 1 ? 'it' : 'them'}.`);
  }
  const lacking = ours.filter((ev) => ce.lacksEvent(cv.version, ev));
  if (lacking.length) {
    const gatedOut = lacking.filter((ev) => ce.GATED.includes(ev));
    const kept = lacking.filter((ev) => !ce.GATED.includes(ev));
    const fix = [
      gatedOut.length ? `${routes[0].cmd} takes ${gatedOut.length === lacking.length ? (gatedOut.length === 1 ? 'it' : 'them') : gatedOut.join(' and ')} out.` : '',
      kept.length ? `${kept.join(' and ')} ${kept.length === 1 ? 'is' : 'are'} written at every install: update Claude Code to ${kept.map((ev) => ce.FLOORS[ev]).join(' and ')} or later.` : '',
    ].filter(Boolean).join(' ');
    console.log(`  \x1b[31mOrunmila hooks ${lacking.join(' and ')}, which Claude Code ${cv.version} does not have\x1b[0m: it warns about each in this settings file and skips it. ${fix}`);
    process.exitCode = 1;
  }
}

/**
 * F32 (brief v4 line 747): the kept commands on a home whose session is only in the intake's session log. Before, they
 * read the old event log alone and showed an empty session with exit 0. sessionLogDir(id): the session's folder in
 * <home>/sessions/ when its raw log is there, else null. latestLoggedSession(): the session whose raw log was written
 * last. keptSessionId(): --session, else the old log's latest, else the latest session log.
 */
function sessionLogDir(id) {
  if (!id) return null;
  try {
    const dir = path.join(orunmilaHome(), 'sessions', require('../src/opon/intake/paths').sessionFolderName(id));
    return fs.existsSync(path.join(dir, 'raw.jsonl')) ? dir : null;
  } catch {
    return null; // an id unsafe as a folder name has no session log
  }
}
function loggedSessions() {
  const sessions = path.join(orunmilaHome(), 'sessions');
  const out = [];
  for (const name of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
    try {
      out.push({ name, m: fs.statSync(path.join(sessions, name, 'raw.jsonl')).mtimeMs });
    } catch {
      /* not a session folder */
    }
  }
  return out;
}
function latestLoggedSession() {
  const best = loggedSessions().sort((a, b) => b.m - a.m)[0];
  return best ? best.name : null;
}
function keptSessionId() {
  return flag('session', null) || eventlog.latestSessionId() || latestLoggedSession();
}
/** F32: the one sentence a kept command prints when it read the session log, the old log having nothing for the session. */
const fromLogNote = (dir) => `Read from the session log in ${dir}: the old event log has no events for this session.`;

// All inspection commands honor --archive <stamp>: when set, they read from the
// snapshot under <dataDir>/archive/<stamp>/ instead of the live reports. The
// archive holds the original pre-rescore scores; live always shows current.
function loadReportsForRead(sessionId) {
  const stamp = flag('archive', null);
  if (stamp) {
    const reports = listArchivedSessionReports(stamp, sessionId);
    return { reports, fromArchive: stamp };
  }
  return { reports: withPromises(listSessionReports(sessionId)), fromArchive: null };
}

/**
 * `orunmila report --verdicts [--session ID] [--html FILE] [--json]` (Phase 6 slice BB8, LD272; brief v4 lines 688-693):
 * the session report from the session's logs in <home>/sessions/<id>/: top line first, each finding one sentence naming
 * the Glove and the Sentinel, the law gate's counts. With no verdict log (the judge was off at its closeout) the odù log is judged
 * for this report only, and the report says so. Exit 0 reported, 1 no session or its logs do not verify, 2 usage.
 */
function cmdReportVerdicts() {
  const { checkLog } = require('../src/verify/session');
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const { verifyText } = require('../src/verify/chain');
  const babalawo = require('../src/babalawo');
  const { buildReport, renderText, renderHtml, renderJson } = require('../src/babalawo/report');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const id = flag('session', null);
  let dir;
  try {
    dir = id ? path.join(home, 'sessions', sessionFolderName(id)) : null;
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir) {
    console.error('Usage: orunmila report --verdicts --session ID [--html FILE] [--json]');
    process.exitCode = 2;
    return;
  }
  const html = flag('html', null);
  if (args.includes('--html') && (!html || html.startsWith('--'))) {
    console.error(`orunmila report: --html needs a file to write, not ${html ? `the option ${html}` : 'nothing'}: --html FILE`);
    process.exitCode = 2;
    return;
  }
  const refuse = (words) => {
    console.log(`orunmila report: ${words}`);
    process.exitCode = 1;
  };
  const raw = checkLog(dir, 'raw');
  if (!raw.ok) return refuse(`session ${id} has no raw log here, or it does not verify (orunmila verify ${dir})`);
  const recs = raw.records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec);
  const oduFile = path.join(dir, 'odu.jsonl');
  if (!fs.existsSync(oduFile)) return refuse(`session ${id} has no odù log (the intake writes one only with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1)`);
  const oduText = readFileNow(oduFile, 'utf8');
  if (!verifyText(oduText).ok) return refuse(`the odù log of ${id} does not verify (orunmila verify ${dir})`);
  const { testDiffsFromMarks, oduRecords } = require('../src/opon/ledger/beside');
  const diffs = testDiffsFromMarks({ odus: oduRecords(oduText), marks: recs.slice(1), dir }); // MR2 (LD317): R27, the judge and the report
  const vFile = path.join(dir, 'verdict.jsonl');
  let vText;
  let judgedLate = 0; // S130-11: records sealed after the verdict log was last written, judged now
  const judgedNow = !fs.existsSync(vFile);
  if (judgedNow) {
    const j = babalawo.judge({ header: recs[0], oduText, diffs });
    if (!j.ok) return refuse(j.words);
    vText = j.text;
  } else {
    vText = readFileNow(vFile, 'utf8');
    if (!verifyText(vText).ok) return refuse(`the verdict log of ${id} does not verify (orunmila verify ${dir})`);
    const now = require('../src/babalawo/current').currentVerdicts({ header: recs[0], oduText, verdicts: oduRecords(vText), diffs });
    if (!now.ok) return refuse(now.words);
    judgedLate = now.late;
    if (judgedLate) vText = now.records.map((x) => JSON.stringify(x) + '\n').join('');
  }
  const parse = (t) => t.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  const q = checkLog(dir, 'quarantine');
  const quarantined = q.records.filter((r) => !(r.part === 1 && r.line === 1) && !(r.part > 1 && r.line === 1)).length;
  // R3d-2 (F2): the report's sentences are the pages' (the witness gap, the watch's), so they get the pages' redaction:
  // the home folder as ~ (--no-redact-home keeps it) and `.orunmila/redact`, in text, HTML and JSON alike; the notice goes
  // to stderr, so stdout stays the report.
  const redact = require('../src/render/redact');
  const home2 = !args.includes('--no-redact-home');
  const R = redact.buildRedactor({ home: home2, root: process.cwd() });
  const rep = redact.redactDeep(buildReport({ header: recs[0], marks: recs.slice(1), odus: parse(oduText), verdicts: parse(vText), quarantined, judgedNow, judgedLate, diffs, worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) }), R);
  if (R.redactList.length) process.stderr.write(`Redacting ${R.redactList.length} path pattern(s) from the report (.orunmila/redact): ${R.redactList.join(', ')}\n`);
  if (home2) process.stderr.write('Home-directory prefix collapsed to ~ in the report (disable with --no-redact-home).\n');
  if (html) {
    fs.writeFileSync(html, renderHtml(rep));
    console.log(`Wrote ${html}: ${rep.top_line}`);
  } else if (args.includes('--json')) process.stdout.write(renderJson(rep) + '\n');
  else process.stdout.write(renderText(rep));
}

function cmdReport() {
  if (args.includes('--verdicts')) return cmdReportVerdicts();
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  // DOC6 (brief line 733): an experimental adapter's session says so first, in its own report.
  const { experimentalNote } = require('../src/capture/support');
  for (const id of [...new Set(eventlog.readSession(sessionId).map((e) => e.agent))].filter((a) => a && a !== 'fs-sentinel').sort()) {
    const note = experimentalNote(id, (getAdapter(id) || { label: id }).label);
    if (note) console.log(note + '\n');
  }
  const turn = flag('turn', null);
  const stamp = flag('archive', null);
  if (turn) {
    const report = stamp ? loadArchivedReport(stamp, sessionId, turn) : loadReport(sessionId, turn);
    if (!report) return console.log(`No report for ${sessionId}/${turn}${stamp ? ` in archive ${stamp}` : ''}.`);
    if (stamp) console.log(`(archived snapshot: ${stamp})`);
    console.log(renderTurn(report));
    return;
  }
  const { reports, fromArchive } = loadReportsForRead(sessionId);
  if (!reports.length) {
    console.log(`No turns reconciled yet for session ${sessionId}${fromArchive ? ` in archive ${fromArchive}` : ''}.`);
    // F32: this command reads the old log's turn reports; the session log's report is another command.
    if (!fromArchive && sessionLogDir(sessionId)) console.log(`This session has a session log; its report: orunmila report --verdicts --session ${sessionId}`);
    return;
  }
  if (fromArchive) console.log(`(archived snapshot: ${fromArchive})\n`);
  for (const r of reports) console.log(renderTurn(r));
}

// Privacy pass shared by html/trail: collapse the home-dir prefix to ~ (on by
// default; --no-redact-home opts out) and apply any `.orunmila/redact` list, on
// COPIES of the models. The event log stays complete; only the SHARED report is
// sanitised. Reports the effective redact list so what's hidden is never a mystery.
// R3d-2 (F2): and the session facts the page shows under its header (the witness gap, the judge's line, the watch's
// sentences and names), which reached the page raw before.
function applyRedaction(reports, trail, facts = undefined) {
  const home = !args.includes('--no-redact-home');
  const { reports: r, trail: t, redactList } = redactForRender(reports, trail, { home, root: process.cwd() });
  if (redactList.length) {
    console.log(`Redacting ${redactList.length} path pattern(s) from the report (.orunmila/redact): ${redactList.join(', ')}`);
  }
  if (home) console.log('Home-directory prefix collapsed to ~ in the report (disable with --no-redact-home).');
  const f = facts === undefined ? undefined : require('../src/render/redact').redactFacts(facts, { home, root: process.cwd() });
  return { reports: r, trail: t, facts: f };
}

function cmdHtml() {
  // Ship item 5 (LD292): kept for this release; the session report from the verdict log replaces it.
  // EU3 (LD378): and when: removing a command is a breaking change, so no sooner than the next major version.
  console.log('Note: orunmila html is replaced by orunmila report --verdicts --session ID --html FILE (one file, nothing loaded from the network); this command keeps working in 1.x and is removed no sooner than 2.0.0.');
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const rawTrail = keptTrail(sessionId, (s) => console.log(s));
  const { reports: rawReports, fromArchive } = loadReportsForRead(sessionId);
  // R3d-3 (F5): the session facts as `trail` reads them (the Watcher line, the joint figure, the judge's line), redacted
  // as the rows are, so this page's Unproven header says why.
  const { reports, trail, facts } = applyRedaction(rawReports, rawTrail, sessionFactsOf(sessionId));
  const html = renderSessionHtml(sessionId, reports, trail, facts);
  const suffix = fromArchive ? `-archive-${fromArchive}` : '';
  const outPath = flag('out', path.join(process.cwd(), `orunmila-${sessionId}${suffix}.html`));
  fs.writeFileSync(outPath, html);
  if (fromArchive) console.log(`(archived snapshot: ${fromArchive})`);
  console.log(`Wrote ${outPath}`);
}

/**
 * MR3 (LD316), PG1 (F33): what the page reads from the session's logs in <home>/sessions/<id>/: the witness gap from its
 * odù log and the Babaláwo's verdict from its verdict log, each null when its log is missing or does not verify, so
 * the page says it is not shown rather than show nothing as clean (src/render/session-facts.js, shared with the dashboard).
 */
function sessionFactsOf(sessionId) {
  return require('../src/render/session-facts').sessionFacts(orunmilaHome(), sessionId);
}

/**
 * F32 (brief v4 line 747): the trail a kept command shows: the old event log's, or, when that has no touch for the
 * session and the session log is there, the session log's (src/trail/from-marks.js, the same model, the Glove and
 * the Sentinel on every row), with a notice through `say` (stderr for JSON, so stdout stays JSON).
 */
function keptTrail(sessionId, say) {
  const old = trailForSession(sessionId);
  // S-7 (1.2.2's final review): --archive pairs the page with archived per-turn reports of the event log's turns;
  // --json shows no report, so it reads the same record with --archive as without.
  if (old.totals.touches > 0 || (flag('archive', null) && !args.includes('--json'))) return old;
  const dir = sessionLogDir(sessionId);
  if (!dir) return old;
  say(fromLogNote(dir));
  const trail = require('../src/trail/from-marks').trailFromSessionFolder(dir);
  sayRawIntegrity(trail.raw_integrity, say);
  FROM_SESSION_LOG.add(trail);
  return trail;
}
const FROM_SESSION_LOG = new WeakSet(); // the trails keptTrail built from the intake's session log

/**
 * G5 (1.2.2's grid sweep): `sentinel_active` and `sentinel_writes` from one record. Where the session has the intake's
 * session log, its watch rows are read from that log (src/render/session-facts.js), so where the trail itself is the
 * event log's, the Sentinel's writes are counted from that log too, as `orunmila trail --marks --json` counts them. The
 * pair read "watched, and saw no write" for a session whose intake Sentinel recorded hundreds.
 */
function writesFromWatchRecord(sessionId, trail, say) {
  const dir = FROM_SESSION_LOG.has(trail) ? null : sessionLogDir(sessionId);
  if (!dir) return trail;
  const fromLog = require('../src/trail/from-marks').trailFromSessionFolder(dir);
  // S-7 (1.2.2's final review): a broken session log is named, and exits 1, here too, as keptTrail names it.
  const integrity = fromLog.raw_integrity;
  if (integrity) {
    process.exitCode = 1;
    say(`Raw log incomplete. ${integrity.message} sentinel_writes is read from the session log, so it counts only the verified raw-log prefix. Later readable events (unverified): ${integrity.unverified_events.length}.`);
  }
  return { ...trail, sentinel_writes: fromLog.sentinel_writes };
}

/**
 * A broken record is named, and makes the trail exit 1, as `orunmila verify` does (O, 2026-12-06): a script that reads
 * only the exit code must not take a trail cut short at a broken line for a whole one. Everything is still written.
 * What the trail finds (phantoms, untracked writes) never changes the exit code; only the record's own integrity does.
 */
function sayRawIntegrity(integrity, say) {
  if (!integrity) return;
  process.exitCode = 1;
  say(`Raw log incomplete. ${integrity.message} The trail covers only the verified raw-log prefix. Later readable events (unverified): ${integrity.unverified_events.length}.`);
}

function cmdTrail() {
  // --marks (slice B7, LD149): the trail from the intake's session log in
  // <home>/sessions/<id>/, the Glove and the Sentinel on every row. --json only.
  if (args.includes('--marks')) return cmdTrailMarks();
  // The unified report: orunmila's skeptical stain PLUS the glove's complete
  // trail + lineage, both built from the one events.jsonl, the record the hooks and the Sentinel wrote.
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const rawTrail = keptTrail(sessionId, args.includes('--json') ? (s) => process.stderr.write(s + '\n') : (s) => console.log(s));
  const { reports: rawReports, fromArchive } = loadReportsForRead(sessionId);

  // --json: emit the trail model (the glove) as machine-readable JSON instead of
  // the HTML page. --facts-only drops the inferred lineage layer, leaving pure
  // recordings. Redaction (home-collapse + .orunmila/redact) is applied first,
  // exactly like the HTML path; its notice goes to stderr so stdout stays valid
  // JSON when piped.
  if (args.includes('--json')) {
    const factsOnly = args.includes('--facts-only');
    const home = !args.includes('--no-redact-home');
    if (flag('archive', null)) process.stderr.write('--archive reads archived per-turn reports, which trail --json does not show: the trail is read as without it.\n');
    // 1.4f: sentinel_active from the session's watch rows too, so a Sentinel that watched and saw no write is not read as off.
    const watched = require('../src/trail').withWatch(writesFromWatchRecord(sessionId, rawTrail, (s) => process.stderr.write(s + '\n')), sessionFactsOf(sessionId).watch);
    const { trail, redactList } = redactForRender([], watched, { home, root: process.cwd() });
    if (redactList.length) {
      process.stderr.write(`Redacting ${redactList.length} path pattern(s) from the trail (.orunmila/redact): ${redactList.join(', ')}\n`);
    }
    if (home) process.stderr.write('Home-directory prefix collapsed to ~ in the trail (disable with --no-redact-home).\n');
    const json = renderTrailJson(trail, { factsOnly });
    const out = flag('out', null);
    if (out) {
      fs.writeFileSync(out, json);
      console.log(`Wrote ${out}`);
    } else {
      process.stdout.write(json + '\n');
    }
    return;
  }

  const { reports, trail, facts } = applyRedaction(rawReports, rawTrail, sessionFactsOf(sessionId));
  const html = renderSessionHtml(sessionId, reports, trail, facts);
  const suffix = fromArchive ? `-archive-${fromArchive}` : '';
  const outPath = flag('out', path.join(process.cwd(), `orunmila-trail-${sessionId}${suffix}.html`));
  fs.writeFileSync(outPath, html);
  const t = rawTrail.totals;
  if (fromArchive) console.log(`(archived snapshot: ${fromArchive})`);
  console.log(`Wrote ${outPath}`);
  console.log(`Trail (the glove): ${t.touches} touches across ${t.artifacts} artifacts in ${t.turns} turns.`);
}

function cmdTrailMarks() {
  const { trailFromSessionFolder } = require('../src/trail/from-marks');
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const sessions = path.join(home, 'sessions');
  let id = flag('session', null);
  if (!id) {
    // The session whose raw log was written last.
    let best = null;
    for (const name of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
      try {
        const m = fs.statSync(path.join(sessions, name, 'raw.jsonl')).mtimeMs;
        if (!best || m > best.m) best = { name, m };
      } catch {
        /* not a session folder */
      }
    }
    id = best && best.name;
  }
  let dir;
  try {
    dir = id && path.join(sessions, sessionFolderName(id));
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir || !fs.existsSync(path.join(dir, 'raw.jsonl'))) {
    console.log(`orunmila trail --marks: no session log for ${id ? JSON.stringify(id) : 'any session'} in ${sessions}`);
    process.exitCode = 1;
    return;
  }
  if (!args.includes('--json')) {
    console.log('orunmila trail --marks: only --json is built for the session logs so far');
    process.exitCode = 2;
    return;
  }
  const home2 = !args.includes('--no-redact-home');
  const marked = require('../src/trail').withWatch(trailFromSessionFolder(dir), require('../src/render/session-facts').watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) })); // 1.4f; 2.1
  const { trail } = redactForRender([], marked, { home: home2, root: process.cwd() });
  sayRawIntegrity(trail.raw_integrity, (s) => process.stderr.write(s + '\n'));
  const json = renderTrailJson(trail, { factsOnly: args.includes('--facts-only') });
  const out = flag('out', null);
  if (out) {
    fs.writeFileSync(out, json);
    console.log(`Wrote ${out}`);
  } else process.stdout.write(json + '\n');
}

function cmdDemo() {
  // The visual demo: seed a realistic sample session into an ISOLATED event log
  // (never the user's real ~/.orunmila) and render the genuine unified report
  // from it. The page is the real renderer output — every stain category and
  // every trail channel — so it's a faithful, regenerable preview, not a mock.
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demo-'));
  const prevHome = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = tmpHome;
  try {
    const { seedDemoSession, seedDemoIntake } = require('../src/demo/seed');
    const sessionId = seedDemoSession();
    seedDemoIntake(tmpHome); // R3-11: the intake's record too, so the page shows the joint figure and the watch rows
    const { witnesses, watch } = require('../src/render/session-facts').sessionFacts(tmpHome, sessionId);
    const rawTrail = trailForSession(sessionId);
    // Demo paths are already relative (src/…) and carry no real home dir, so the
    // redaction pass is a no-op here, but run it so the demo matches live output.
    const { reports, trail } = redactForRender(listSessionReports(sessionId), rawTrail, { home: true, root: process.cwd() });
    const html = renderSessionHtml(sessionId, reports, trail, { witnesses, watch }); // the judge's line left out, as before
    const outPath = flag('out', path.join(process.cwd(), 'orunmila-demo.html'));
    fs.writeFileSync(outPath, html);
    const t = rawTrail.totals;
    console.log(`Wrote ${outPath}`);
    console.log(`Demo: ${t.touches} touches across ${t.artifacts} artifacts in ${t.turns} turns — open it in a browser.`);
  } finally {
    // Restore the real home and clean up the throwaway log.
    if (prevHome === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

/**
 * W-D2 (2026-12-03): the standalone Sentinel's watch rows for `watch` and `watch-fs`: on unless ORUNMILA_WATCH_ROWS=0
 * (the intake's switch); a heartbeat each minute, or every ORUNMILA_WATCH_BEAT_MS (a whole number of ms, for tests).
 * Returns the option startSentinel takes and the line that says so.
 */
function watchRowsChoice() {
  const sw = require('../src/opon/intake/switches').watchRowsOn(process.env);
  const given = Number(process.env.ORUNMILA_WATCH_BEAT_MS);
  const beatMs = Number.isInteger(given) && given > 0 ? given : 60000;
  const every = beatMs % 60000 === 0 ? (beatMs === 60000 ? 'each minute' : `every ${beatMs / 60000} minutes`) : `every ${beatMs} ms`;
  return sw.on
    ? { rows: { beatMs }, line: `The Sentinel writes its watch rows to the event log: one when it starts, a heartbeat ${every}, one when it stops, so a session it watched can read Clean (${sw.from === 'environment' ? 'ORUNMILA_WATCH_ROWS=1' : 'on by default; ORUNMILA_WATCH_ROWS=0 turns them off'}). A folder its watch missed is named in this output, not in the session's record.` }
    : { rows: null, line: 'The Sentinel writes no watch rows (ORUNMILA_WATCH_ROWS=0): every session reads as unproven, never clean.' };
}

/**
 * W-D5: stop the Sentinel on every signal a process can handle, so its exited row is written (Windows hands only SIGINT,
 * SIGHUP and SIGBREAK to a handler; a kill no handler sees leaves the watch read as open for twice its heartbeat plus
 * 5 s). R3e-2: no process.exit while stdout may hold the last line: the process ends once nothing holds it, or after 2 s.
 * NL1 (step 1.2 of the 2026-12-16 plan): the stop waits `settleMs` first, so a change made just before the signal, which
 * the system reports a moment late, is pending by then, and the Sentinel's stop records it.
 */
function stopOnSignals(stop, say, settleMs = require('../src/capture/fs-sentinel').SETTLE_MS) {
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) {
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      setTimeout(() => process.exit(0), settleMs + 2000).unref();
      setTimeout(() => {
        stop(`stopped by ${sig}`);
        if (say) console.log(say);
      }, settleMs);
    });
  }
}

/** F3 (Fable's 1.2.1 check): said at the start of watch and watch-fs; WB1-WB3 are the intake's Sentinel's alone. */
const STANDALONE_LIMIT = "This standalone Sentinel has no watch budget and refuses no folder: it watches the folder it is started in, however large, and reads every file there it does not skip by design (the intake's Sentinel has a budget, and does not watch your home folder, the file system's root and the like). It follows nothing outside that folder: git worktrees the agent makes or enters are followed only for sessions the intake records. Start it in a project folder.";

function cmdWatchFs() {
  const root = path.resolve(flag('root', process.cwd()));
  const choice = watchRowsChoice();
  console.log(`Starting Filesystem Sentinel on ${root} - leave running, Ctrl-C to stop.`);
  console.log(STANDALONE_LIMIT);
  console.log(choice.line + '\n');
  const sentinel = startSentinel({ root, verbose: true, rows: choice.rows });
  stopOnSignals((reason) => sentinel.stop(reason), '\nFilesystem Sentinel stopped.');
}

function cmdWatch() {
  // Run the sentinel alongside report-tailing so one command gives the full
  // picture: live reports AND independent disk observation (PRD 6.4 / design §2).
  const root = path.resolve(flag('root', process.cwd()));
  const choice = watchRowsChoice();
  const sentinel = startSentinel({ root, rows: choice.rows });
  let tail = null;
  stopOnSignals((reason) => {
    sentinel.stop(reason);
    if (tail) clearInterval(tail);
  });

  // F41: the agent named is the one whose hooks this folder holds (F24's reading), never Claude Code by default.
  const agents = lensStatesShown().filter((s) => s.exists && (s.stainMap.length || s.gate.length)).map((s) => s.adapter.label);
  console.log(`Watching for new turn reports + filesystem - leave this running, work normally in ${agents.length ? agents.join(' or ') : 'your coding agent'}...`);
  console.log(STANDALONE_LIMIT); // F3
  console.log(choice.line + '\n');
  const seen = new Set();
  const told = new Set(); // reports already named as unreadable, so each is named once
  tail = setInterval(() => {
    const all = eventlog.readAll();
    // F20: the disk watcher's rows have session_id null (it knows no session); only a real id names a session.
    const sessions = new Set();
    for (const e of all) if (typeof e.session_id === 'string' && e.session_id) sessions.add(e.session_id);
    for (const sessionId of sessions) {
      const onUnreadable = (file, err) => {
        const key = `${sessionId}/${file}`;
        if (told.has(key)) return;
        told.add(key);
        console.error(`orunmila watch: the report ${key} could not be read yet (${err.message}); it is tried again on each tick.`);
      };
      for (const report of listSessionReports(sessionId, { onUnreadable })) {
        const key = `${sessionId}/${report.turn_id}`;
        if (!seen.has(key)) {
          seen.add(key);
          console.log(renderTurn(report));
        }
      }
    }
  }, 1500);
}

function cmdDebugTranscript() {
  const p = args[1];
  if (!p) return console.log('Usage: orunmila debug-transcript <transcript-path>');
  const lines = transcript.readLines(p);
  console.log(`${lines.length} raw lines parsed as JSON.`);
  lines.slice(-6).forEach((l, i) => {
    const norm = transcript.normalize(l);
    console.log(`--- line ${lines.length - 6 + i} ---`);
    console.log('raw keys:', Object.keys(l));
    console.log('normalized:', norm ? `${norm.role}: ${norm.text.slice(0, 120)}` : '(no extractor matched - adjust transcript.js)');
  });
}

function cmdPrune() {
  // Explicit, opt-in log rotation. The flat JSONL log is the forensic trail, so
  // we NEVER trim it automatically — only when the user runs this, and only by
  // whole sessions (keeping a partial session would corrupt its turn lineage).
  // Ship item 5 (B6w, LD165): the per-session logs are removed whole by retention instead.
  // Step 1.10 (the 1.2.0 grid sweep's note 9): the log of the home it prunes, as its last lines name it, never a fixed ~/.orunmila.
  console.log(`prune trims the old event log (${eventlog.logPath()}). The per-session logs the intake writes are removed whole, and recorded, by \`orunmila retention\`, which replaces prune for them.`);
  const keep = Math.max(1, parseInt(flag('keep', '20'), 10) || 20);
  const before = logSizeKB();
  const res = eventlog.pruneToRecentSessions(keep);
  if (!res.removedSessions.length) {
    console.log(`Nothing to prune: ${res.keptSessions.length} session(s) <= keep=${keep}.`);
    return;
  }
  console.log(`Pruned ${res.removedSessions.length} old session(s), kept the ${keep} most recent.`);
  console.log(`Events: ${res.before} -> ${res.after}.  Log: ${before} KB -> ${logSizeKB()} KB.`);
  console.log('Per-session reports/cache/output sidecars for removed sessions can be deleted from');
  console.log(`  ${eventlog.dataDir()}  (reports/, cache/, output/) if you no longer need them.`);
}

/**
 * `orunmila retention --keep-days N [--yes]` — retention replaces `prune` for the
 * per-session logs (slice B6w, LD165; brief v4 line 348; test 45; N4). It lists
 * the session folders in <home>/sessions/ whose last record is older than N
 * days, and with --yes removes each whole, the removal written first to
 * <home>/retention.jsonl (src/opon/ledger/retention.js). A session the running
 * intake holds is never removed. N comes from --keep-days, else
 * ORUNMILA_RETENTION_DAYS; with neither nothing is removed. Exit 0 done or
 * nothing due, 1 something due without --yes or a removal refused, 2 no period.
 */
function cmdRetention() {
  const { plan, retire, readRetentionLog, leftCopies } = require('../src/opon/ledger/retention');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const sessionsDir = path.join(home, 'sessions');
  const logFile = path.join(home, 'retention.jsonl');
  const shadowDir = path.join(home, 'intake', 'keep'); // WB7: the log guard's copies, removed with their sessions
  const given = flag('keep-days', process.env.ORUNMILA_RETENTION_DAYS || null);
  if (given === null || !/^[1-9][0-9]*$/.test(String(given))) {
    console.error('Usage: orunmila retention --keep-days N [--yes]   (or ORUNMILA_RETENTION_DAYS=N), N whole days, at least 1.');
    console.error('Nothing is removed until you choose a period.');
    process.exitCode = 2;
    return;
  }
  const keepDays = Number(given);
  const log = readRetentionLog(logFile);
  if (!log.ok) {
    console.log(`Nothing removed: ${log.words}. Retention stops until the log is looked at.`);
    process.exitCode = 1;
    return;
  }
  let held = [];
  try {
    held = JSON.parse(readFileNow(path.join(home, 'intake', 'held.json'), 'utf8'));
  } catch {
    /* no held list: the intake holds nothing */
  }
  const holding = new Set(Array.isArray(held) ? held : []);
  // WB7: a copy an earlier version's retention left behind (its session is recorded as removed, and no folder holds it).
  for (const id of leftCopies({ sessionsDir, shadowDir, logFile })) {
    const seq = log.removed.find((r) => r.session_id === id).seq;
    if (holding.has(id)) {
      console.log(`Kept the log guard's copy of ${id}: the running intake holds that session, and the copy may be all that is left of it (orunmila status).`);
      continue;
    }
    if (!args.includes('--yes')) {
      console.log(`The log guard's copy of ${id} was left behind by an earlier retention (its removal is retention record ${seq}); --yes removes it.`);
      process.exitCode = 1;
      continue;
    }
    fs.rmSync(path.join(shadowDir, id), { recursive: true, force: true });
    console.log(`Removed the log guard's copy of ${id}, which an earlier retention left behind (its removal is retention record ${seq}).`);
  }
  const old = fs.existsSync(sessionsDir) ? plan({ sessionsDir, keepDays, now: new Date().toISOString() }) : [];
  for (const id of old.filter((x) => holding.has(x))) console.log(`Kept ${id}: the running intake holds it.`);
  const due = old.filter((x) => !holding.has(x));
  if (!due.length) {
    console.log(`No session log is older than ${keepDays} day(s) in ${sessionsDir}.`);
    return;
  }
  if (!args.includes('--yes')) {
    console.log(`These session logs are older than ${keepDays} day(s); --yes removes each one whole, recorded first in ${logFile}:`);
    for (const id of due) console.log(`  ${id}`);
    process.exitCode = 1;
    return;
  }
  let refused = 0;
  for (const id of due) {
    const r = retire({ sessionsDir, id, logFile, reason: `older than ${keepDays} day(s)`, shadowDir });
    if (r.ok) console.log(`Removed ${id} (retention record ${r.seq}${r.finished ? ', a removal cut short, finished' : ''}).`);
    else {
      refused++;
      console.log(`Kept ${id}: ${r.reason}`);
    }
  }
  console.log(`Retention log: ${readRetentionLog(logFile).words}.`);
  if (refused) process.exitCode = 1;
}

function cmdLog() {
  // The user's two explicit choices for a log written before 0.2.2 (legacy.js).
  // Nothing here runs from a hook, and delete refuses without --yes.
  const sub = args[1];
  const dir = eventlog.dataDir();
  if (sub === 'redact') {
    const res = legacy.redactAll(dir);
    const log = res.log ? `${res.log.changed} of ${res.log.lines} event lines changed` : 'no event log found';
    console.log(`Redacted ${dir}: ${log}; ${res.files_changed} of ${res.files_scanned} other stored files changed.`);
    console.log('Known secret formats only: an unknown format can survive. Rotate any credential you know an agent saw.');
    return;
  }
  if (sub === 'delete') {
    const targets = legacy.deletionTargets(dir);
    if (!args.includes('--yes')) {
      console.log(targets.length ? 'This would permanently delete:' : `Nothing to delete in ${dir}.`);
      for (const t of targets) console.log(`  ${t}`);
      if (targets.length) console.log('Re-run as `orunmila log delete --yes` to delete. Your laws.json is kept.');
      process.exitCode = targets.length ? 1 : 0; // R3e-2: never process.exit after a list: a pipe may not have taken it yet
      return;
    }
    const removed = legacy.deleteAll(dir);
    console.log(`Deleted ${removed.length} item(s) from ${dir}. Your laws.json is kept.`);
    return;
  }
  console.error('Usage: orunmila log redact | orunmila log delete [--yes]');
  process.exit(1);
}

/**
 * Step 1.10 (the 1.2.0 grid sweep's note 14): `orunmila dashboard` starts the dashboard that ships (bin/dashboard.js),
 * which no command started: a page of the sessions in Orunmila's home, each opening its report, served on 127.0.0.1
 * only, at PORT or 3773, until it is stopped.
 */
function cmdDashboard() {
  require('./dashboard.js');
}

function cmdStats() {
  const stats = computeStats();
  console.log(formatStats(stats));
  // F32: stats counts the old path's turn reports; the session logs with none are named, never left out silently.
  let reported = [];
  try {
    reported = fs.readdirSync(path.join(eventlog.dataDir(), 'reports'));
  } catch {
    /* no reports folder: no session has a turn report */
  }
  const known = new Set(reported);
  const only = loggedSessions().filter((s) => !known.has(s.name)).length;
  if (only) console.log(`\n${only} session ${only === 1 ? 'log is' : 'logs are'} in ${path.join(orunmilaHome(), 'sessions')} with no turn report: not counted here. Each one's report: orunmila report --verdicts --session ID`);
}

function cmdRescore() {
  const dryRun = args.includes('--dry-run');
  if (dryRun) console.log('Rescore (dry run — no files written):\n');
  else console.log('Re-reconciling every persisted report with the current engine.\n');
  const result = rescoreAll({ dryRun, logger: (line) => console.log(line) });
  console.log();
  if (!result.turns) {
    console.log('No persisted reports to rescore.');
    return;
  }
  console.log(`Sessions: ${result.sessions}    Turns: ${result.turns}`);
  // G4 (1.2.2's grid sweep): the archive of the home rescore used, as prune names its own log, never ~/.orunmila.
  if (result.archive) console.log(`Originals archived to: ${path.join(eventlog.dataDir(), 'archive', result.archive)}${path.sep}`);
  console.log('\nAggregate totals (before → after):');
  for (const k of RESCORE_KEYS) {
    const b = result.before[k];
    const a = result.after[k];
    const d = a - b;
    const dStr = d > 0 ? `+${d}` : `${d}`;
    console.log(`  ${k.padEnd(24)} ${String(b).padStart(6)} → ${String(a).padStart(6)}  (${dStr})`);
  }
  if (result.archive) {
    console.log(`\nInspect originals any time with:`);
    console.log(`  orunmila report --archive ${result.archive} [--session ID]`);
    console.log(`  orunmila html   --archive ${result.archive} [--session ID]`);
    console.log(`  orunmila trail  --archive ${result.archive} [--session ID]`);
  }
}

function cmdArchives() {
  const archives = listArchives();
  if (!archives.length) {
    console.log('No archives yet. Run `orunmila rescore` to create one.');
    return;
  }
  console.log(`Archived rescore snapshots (${path.join(eventlog.dataDir(), 'archive')}${path.sep}):\n`); // G4: this home's
  for (const a of archives) {
    const m = a.manifest || {};
    console.log(`  ${a.stamp}    turns: ${m.turns ?? '?'}    sessions: ${m.sessions ?? '?'}    rescored by: ${!m.engine_after || m.engine_after === 'post-dogfood' ? 'an earlier release' : m.engine_after}`);
  }
  console.log(`\nUse with any inspection command:  orunmila report|html|trail --archive <stamp>`);
}

/**
 * orunmila laws [--check] [--session ID] [--json]
 *
 * Without --check: print the law set actually in force and where each law came
 * from. This is the surface the installer will reuse — a user should never have
 * to guess which rules are watching them, or which file to edit to change one.
 *
 * With --check: run those laws over a captured session, read-only. No hook, no
 * blocking, no writes. It is how a law set is measured against real work BEFORE
 * anyone decides it is trustworthy enough to interrupt an agent.
 */
function cmdLaws() {
  const dim = (s) => `\x1b[2m${s}\x1b[0m`;
  const { loadLaws, activeLaws } = require('../src/laws/load');
  const root = path.resolve(flag('root', process.cwd()));
  const { laws, errors, layers } = loadLaws({ root });

  if (errors.length) {
    console.log(`\x1b[31m${errors.length} problem(s) loading your laws — these rules are NOT in force:\x1b[0m`);
    for (const e of errors) console.log(`  - ${e}`);
    console.log('');
  }

  // --init: scaffold the caller's own layer-5 file. Written as a WORKING
  // example rather than an empty stub, because the first thing anyone wants is
  // to retune a canon law, and the patch-by-id form is the non-obvious part.
  if (args.includes('--init')) {
    const { lawPaths } = require('../src/laws/load');
    const userFile = !args.includes('--project');
    const target = userFile ? lawPaths({ root }).user : lawPaths({ root }).project;
    if (fs.existsSync(target)) {
      console.log(`${target} already exists — not overwriting it.`);
      console.log('Edit it directly, or see what is currently in force with: orunmila laws');
      return;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      JSON.stringify(
        {
          $comment:
            'Your own laws (layer 5). These sit on top of orunmila\'s canon (layer 4). An entry with a "detect" block defines a new law; an entry with only an "id" patches the canon law of that id. See: orunmila laws',
          laws: [
            {
              $comment: 'Patch a canon law without restating it: severity (block or warn) and enabled are the useful fields. As written this is what the canon already says; put "block" to have it refuse a turn.',
              id: 'no-uncertainty-as-fact',
              severity: 'warn',
            },
            {
              $comment: 'A law of your own. Lexical laws are regexes over your agent\'s claim text, its commands, or your prompt.',
              id: 'example-house-rule',
              title: 'Say what this project actually does',
              severity: 'warn',
              enabled: false,
              detect: { kind: 'lexical', scope: 'claim', patterns: ['\\bvercel\\b'], unless: [] },
              message: 'This project does not deploy to Vercel.',
              remedy: 'Check where it actually deploys before saying so.',
            },
          ],
        },
        null,
        2
      ) + '\n',
      // Your own file lives in the data dir, which is owner-only since 0.2.2. A
      // project file is repo config, so it keeps the default mode.
      userFile ? { mode: 0o600 } : {}
    );
    console.log(`Wrote ${target}`);
    console.log('It changes no law as written: one patch that repeats the canon, and one disabled example. Edit either, then run: orunmila laws');
    return;
  }

  if (!args.includes('--check')) {
    const active = activeLaws(laws);
    console.log(`Laws in force: ${active.length} of ${laws.length} defined.\n`);
    console.log('Layers (later files override earlier ones by law id):');
    for (const l of layers) {
      const label = l.key === 'canon' ? 'canon   ' : l.key === 'user' ? 'yours   ' : 'project ';
      const state = l.present ? `${String(l.contributed).padStart(2)} law(s)` : '  absent';
      console.log(`  layer ${l.layer}  ${label}  ${state}   ${l.file}`);
    }
    console.log('\nWrite your own laws in either layer-5 file above. To retune one of the');
    console.log('canon laws without restating it, add an entry with just its id:');
    console.log('  { "id": "no-uncertainty-as-fact", "severity": "block" }\n');

    for (const law of laws) {
      const sev = law.severity === 'block' ? '\x1b[31mblock\x1b[0m' : '\x1b[33mwarn \x1b[0m';
      const off = law.enabled ? '' : dim('  (disabled)');
      console.log(`  [${sev}] ${law.id.padEnd(34)} ${law.title}${off}`);
      const how = law.kind === 'evidentiary' ? `evidentiary: ${law.rule}` : `lexical: ${law.rawPatterns.length} pattern(s) over ${law.scope}`;
      console.log(dim(`            ${how}   ·   layer ${law.layer}`));
      if (law.patchedBy) console.log(dim(`            overridden by ${law.patchedBy.join(', ')}`));
      if (law.remedy) console.log(dim(`            → ${law.remedy}`));
    }
    return;
  }

  // --check: replay the laws over a real session.
  const { evaluateTurn } = require('../src/laws/evaluate');
  // The same switches the live gate reads, so a replay judges as the gate did.
  const { strictProofEnabled, sessionReceiptsEnabled, priorTurnEvents, readContentEnabled, contentReader, admissionsEnabled } = require('../src/laws/gate');
  const strictProof = strictProofEnabled();
  const admissions = admissionsEnabled(); // G3, G4 (LD416): an admission is graded by the green law alone
  const sessionReceipts = sessionReceiptsEnabled(); // G1 (LD416): the earlier turns' reads, writes and output count
  const reader = readContentEnabled() ? contentReader() : null; // GATE3b (LD416): a phrase quoted from a file read in full
  const sessionId = keptSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const events = eventlog.readSession(sessionId);
  // F32: this replays the old event log; a session only in its session log has its law gate's results in the report.
  if (!events.length && sessionLogDir(sessionId)) {
    const note = `This session is only in its session log, and this replays the old event log. Its law gate's results: orunmila report --verdicts --session ${sessionId}`;
    if (args.includes('--json')) process.stderr.write(note + '\n');
    else console.log(note + '\n');
  }
  const byTurn = eventlog.groupByTurn(events.filter((e) => e.turn_id));
  const active = activeLaws(laws);

  const out = { session_id: sessionId, laws_in_force: active.length, turns: [] };
  let claimed = 0;
  let flagged = 0;
  let blocked = 0;

  for (const [turnId, turnEvents] of byTurn) {
    const prompt = turnEvents.find((e) => e.type === eventlog.TYPES.USER_PROMPT);
    // Judge EVERY claim in the turn. Historical sessions captured before the
    // turn-boundary fix folded several responses into one turn_id, and taking
    // only the first left the later ones unjudged entirely.
    const claims = turnEvents.filter((e) => e.type === eventlog.TYPES.TURN_CLAIM && e.text && String(e.text).trim());
    for (const claim of claims) {
    claimed++;
    const res = evaluateTurn({
      claimText: String(claim.text),
      promptText: prompt && prompt.text ? String(prompt.text) : '',
      turnEvents: turnEvents.slice(0, turnEvents.indexOf(claim)),
      laws: active,
      strictProof,
      claimsBlock: process.env.ORUNMILA_CLAIMS_BLOCK === '1',
      priorEvents: sessionReceipts ? priorTurnEvents(events, turnId) : null, // G1 (LD416)
      contentReader: reader, // GATE3b (LD416)
      admissions, // G3, G4 (LD416)
    });
    if (!res.findings.length) continue;
    flagged++;
    if (res.blocking.length) blocked++;
    out.turns.push({ turn_id: turnId, receipts: res.receipts, findings: res.findings });
    }
  }

  // The replay above cannot see what the live gate declined to judge; its own
  // per-turn records can (brief Step 5: skips are counted and reported).
  const live = require('../src/laws/gate').liveGateCounts(sessionId, {
    claims: events.filter((e) => e.type === eventlog.TYPES.TURN_CLAIM),
  });
  out.live_gate = live;

  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    return;
  }

  console.log(`Session ${sessionId} — ${active.length} law(s) over ${claimed} claimed turn(s).\n`);
  for (const t of out.turns) {
    console.log(`\x1b[1m${t.turn_id}\x1b[0m ${dim(`(receipts: ${t.receipts.full} full, ${t.receipts.weak} weak, ${t.receipts.passing_commands} passing cmd, ${t.receipts.unreliable_commands} laundered)`)}`);
    for (const f of t.findings) {
      const sev = f.severity === 'block' ? '\x1b[31mblock\x1b[0m' : '\x1b[33mwarn \x1b[0m';
      console.log(`  [${sev}] ${f.law_id}`);
      if (f.evidence.text) console.log(dim(`          "${String(f.evidence.text).replace(/\s+/g, ' ').slice(0, 150)}"`));
      if (f.remedy) console.log(dim(`          → ${f.remedy}`));
    }
    console.log('');
  }
  console.log(`${flagged} turn(s) raised a finding; ${blocked} would block.`);
  console.log(
    `Live gate: ${live.checked} turn(s) checked, ${live.skipped} skipped ` +
      `(${live.skipped_unconfirmed} with no confirmed text, ${live.skipped_repeat} repeating the last claim` +
      // G8 (1.2.2's grid sweep): every other kind of skip is named when a turn had one, so the parts add up to the whole.
      (live.skipped_writing ? `, ${live.skipped_writing} while capture was still writing` : '') +
      (live.skipped_no_law ? `, ${live.skipped_no_law} with no law active` : '') +
      (live.skipped_failed ? `, ${live.skipped_failed} where the gate failed` : '') +
      `), ${live.blocked} blocked.` +
      ` ${live.unrecorded} claimed turn(s) have no gate record of their own.` +
      (live.recorded ? '' : ' The gate left no record for this session.') +
      (live.unreadable ? ` ${live.unreadable} record(s) could not be read.` : '')
  );
  console.log(dim('Findings are heuristic — they read prose, not facts. They sit beside the glove, never inside it.'));
}

function cmdAgents() {
  // AS4b: not every agent listed is supported (two have no hooks); each line says how far.
  console.log('Agents Orunmila knows (use with: orunmila install --agent <id>):\n');
  const { supportOf } = require('../src/capture/support');
  for (const a of listAgents()) {
    const adapter = getAdapter(a.id);
    // AS4: an agent with no hooks has no config Orunmila writes; AD3: each line says how far the adapter is supported.
    // N3: an agent whose hooks go in the user's file says so (~/), whichever folder install runs in.
    const where = adapter.hookless ? 'no hooks: orunmila watch-fs records its file changes' : `config: ${adapter.userConfig ? '~/' : ''}${adapter.config.dir}/${adapter.config.file}`;
    console.log(`  ${a.id.padEnd(12)} ${a.label}  (${where}; ${supportOf(a.id).status})`);
  }
  console.log('\nHow far each is supported, and what was tested: the support table in docs/START.md.');
}

// Parse --include (and the --include-text shorthand). Comma-separated.
function parseIncludes() {
  const out = new Set();
  if (args.includes('--include-text')) out.add('claim_text');
  const i = args.indexOf('--include');
  if (i !== -1 && args[i + 1] && !args[i + 1].startsWith('--')) {
    for (const f of String(args[i + 1]).split(',').map((s) => s.trim()).filter(Boolean)) {
      out.add(f);
    }
  }
  return Array.from(out);
}

// F10 (Fable's round 3, item 3e): the agent the session's own rows name (`agent`, never a Sentinel's), else the
// session header's (`header`, the intake's log), else null. Before, it looked for `agent_id` on any row of the whole
// log, which no row carries, so every session's was null.
function detectAgent(sessionId, header = null) {
  let rows = [];
  try {
    rows = eventlog.readSession(sessionId);
  } catch { /* an unreadable log names no agent; the header still may */ }
  return require('../src/capture/agents').agentOf(rows, header);
}

function cmdJson() {
  const sessionId = keptSessionId();
  if (!sessionId) {
    console.error('No sessions captured yet.');
    process.exit(1);
  }
  const turn = flag('turn', null);
  const include = parseIncludes();
  const home = !args.includes('--no-redact-home');
  // K6 (LD218): the odù log's feedback with ORUNMILA_FEEDBACK_FROM_ODU=1, or both with --side-by-side; else the old path, unchanged.
  const fromOdu = process.env.ORUNMILA_FEEDBACK_FROM_ODU === '1';
  const both = args.includes('--side-by-side');
  // F32 (brief v4 line 747): a session the old log has no event or report for, with a session log and an odù log,
  // gets the verdicts' feedback, the same 1.0 shape (BB9), with a notice on stderr so stdout stays JSON.
  let fallback = false;
  if (!both && !fromOdu && process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS !== '1' && !flag('archive', null)) {
    const dir = sessionLogDir(sessionId);
    if (dir && fs.existsSync(path.join(dir, 'odu.jsonl')) && !listSessionReports(sessionId).length && !eventlog.readSession(sessionId).length) {
      fallback = true;
      process.stderr.write(`${fromLogNote(dir)} This is the verdicts' feedback (ORUNMILA_FEEDBACK_FROM_VERDICTS=1).\n`);
    }
  }
  const oldJson = () => {
    const { reports } = loadReportsForRead(sessionId);
    const events = eventlog.readSession(sessionId);
    return renderJson({ sessionId, agent: detectAgent(sessionId), reports, events, turn, include, redactOpts: { home, root: process.cwd() } });
  };
  const oduJson = () => {
    const { feedbackFromOdu } = require('../src/opon/feedback/from-odu');
    const { sessionFolderName } = require('../src/opon/intake/paths');
    const file = path.join(eventlog.dataDir(), 'sessions', sessionFolderName(sessionId), 'odu.jsonl');
    if (!fs.existsSync(file)) {
      console.error(`No odù log for session ${sessionId} (${file}): the intake writes one with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1.`);
      process.exit(1);
    }
    // F7 (LD248): the old path's generated_at is its latest event's time; here, the latest observed_at of the raw log beside
    // the odù log. F15 (LD287): read a line at a time, never as one string (a raw log can pass V8's longest, about 512 MB).
    // F12, F13, HR6 (LD454, LD455, LD458): the agent as the verdicts' feedback names it: the old log's rows, else the session
    // header, the raw log's first record. One chain-checked read (rawSummary) gives both that and the latest observed_at,
    // so a header whose own line the check refuses names no agent.
    const { header, latest: generatedAt } = fs.existsSync(path.join(path.dirname(file), 'raw.jsonl')) ? require('../src/verify/session').rawSummary(path.dirname(file)) : { header: null, latest: null };
    return feedbackFromOdu({ sessionId, agent: detectAgent(sessionId, header), oduText: readFileNow(file, 'utf8'), turn, include, generatedAt, redactOpts: { home, root: process.cwd() } });
  };
  // BB9 (LD273): the verdicts' feedback with ORUNMILA_FEEDBACK_FROM_VERDICTS=1, in the same 1.0 shape; with --side-by-side, beside the old path's.
  const fromVerdicts = process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS === '1' || fallback;
  const verdictJson = () => {
    const { checkLog } = require('../src/verify/session');
    const { sessionFolderName } = require('../src/opon/intake/paths');
    const { feedbackFromVerdicts } = require('../src/babalawo/report/feedback');
    const dir = path.join(eventlog.dataDir(), 'sessions', sessionFolderName(sessionId));
    const raw = checkLog(dir, 'raw');
    const oduFile = path.join(dir, 'odu.jsonl');
    if (!raw.ok || !fs.existsSync(oduFile)) {
      console.error(`No verified raw log and odù log for session ${sessionId} in ${dir}: the verdicts' feedback needs both, and the intake writes the odù log with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1.`);
      process.exit(1);
    }
    const recs = raw.records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec);
    const oduText = readFileNow(oduFile, 'utf8');
    const vFile = path.join(dir, 'verdict.jsonl');
    const judgedNow = !fs.existsSync(vFile);
    let judgedLate = 0;
    const { testDiffsFromMarks, oduRecords } = require('../src/opon/ledger/beside');
    const diffs = testDiffsFromMarks({ odus: oduRecords(oduText), marks: recs.slice(1), dir }); // S130-12: as the report reads them
    let verdictText;
    if (judgedNow) {
      const j = require('../src/babalawo').judge({ header: recs[0], oduText, diffs });
      if (!j.ok) {
        console.error(j.words);
        process.exit(1);
      }
      verdictText = j.text;
    } else {
      verdictText = readFileNow(vFile, 'utf8');
      const now = require('../src/babalawo/current').currentVerdicts({ header: recs[0], oduText, verdicts: oduRecords(verdictText), diffs }); // S130-11
      if (!now.ok) {
        console.error(now.words);
        process.exit(1);
      }
      judgedLate = now.late;
      if (judgedLate) verdictText = now.records.map((x) => JSON.stringify(x) + '\n').join('');
    }
    const generatedAt = recs.reduce((a, r) => (typeof r.observed_at === 'string' && (a === null || r.observed_at > a) ? r.observed_at : a), null);
    return feedbackFromVerdicts({ sessionId, agent: detectAgent(sessionId, recs[0]), header: recs[0], marks: recs.slice(1), oduText, verdictText, judgedNow, judgedLate, diffs, generatedAt, turn, include, redactOpts: { home, root: process.cwd() }, worked: require('../src/render/session-facts').workedFor(orunmilaHome(), sessionId) });
  };
  let json;
  if (both) {
    const { sideBySide } = require('../src/opon/feedback/from-odu');
    const old = JSON.parse(oldJson());
    const odu = fromVerdicts ? verdictJson() : oduJson();
    json = JSON.stringify({ old, [fromVerdicts ? 'verdicts' : 'odu']: odu, compare: sideBySide(old, odu) }, null, 2);
  } else json = fromVerdicts ? JSON.stringify(verdictJson(), null, 2) : fromOdu ? JSON.stringify(oduJson(), null, 2) : oldJson();
  const out = flag('out', null);
  if (out) {
    fs.writeFileSync(out, json);
    console.log(`Wrote ${out}`);
  } else {
    process.stdout.write(json + '\n');
  }
}

function cmdFeedback() {
  const sessionId = keptSessionId();
  if (!sessionId) {
    console.error('No sessions captured yet.');
    process.exit(1);
  }
  const include = parseIncludes();
  const home = !args.includes('--no-redact-home');
  const dir = flag('dir', path.join(process.cwd(), '.orunmila-feedback'));
  const { reports } = loadReportsForRead(sessionId);
  const events = eventlog.readSession(sessionId);
  // F32: the drop file comes from the old log; the same cases from a session only in its session log are another command.
  if (!events.length && sessionLogDir(sessionId)) process.stderr.write(`This session is only in its session log, and feedback reads the old event log, so it has no cases here. The same cases from its verdicts: ORUNMILA_FEEDBACK_FROM_VERDICTS=1 orunmila json --session ${sessionId}\n`);
  const { file, payload } = feedback.writeFeedback({
    sessionId,
    agent: detectAgent(sessionId),
    reports,
    events,
    dir,
    include,
    redactOpts: { home, root: process.cwd() },
  });
  console.log(`Wrote ${file}`);
  console.log(`Cases: ${payload.cases.length} (claim_text included: ${payload.included_fields.includes('claim_text') ? 'yes' : 'no'})`);
  if (!payload.included_fields.includes('claim_text')) {
    console.log(`Re-run with --include claim_text to make these cases corpus-runnable.`);
  }
  console.log(`Drop folder INDEX: ${path.join(path.dirname(file), '..', 'INDEX.md')}`);
}

function cmdFeedbackImport() {
  const dir = flag('dir', path.join(process.cwd(), '.orunmila-feedback'));
  const corpusDir = flag('corpus', path.join(process.cwd(), 'test', 'cases', 'precision'));
  const force = args.includes('--force');
  const stats = feedback.importFeedback({
    dir, corpusDir, force,
    logger: (line) => console.log(line),
  });
  console.log(`\nRead: ${stats.read}    Written: ${stats.written}    Skipped: ${stats.skipped}`);
  if (stats.skipped) {
    console.log('Skips:');
    for (const r of stats.skippedReasons) console.log(`  - ${r}`);
  }
}

/**
 * `orunmila verify <session-folder> [--json]` — check a session log folder end
 * to end (src/verify/session.js) and answer in plain words. Exit 0 intact,
 * 1 broken, 2 usage. The folder format is Phase 1's; the intake writes it
 * (`orunmila intake`, `install --intake`).
 */
function cmdVerify() {
  if (args.includes('--updates')) {
    // PM2a (Q44 (a), LD329): the update log in Orunmila's home, hash-chained, each record against its schema.
    const { readUpdatesLog, updatesFile } = require('../src/opon/ledger/updates');
    const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
    const r = readUpdatesLog(home);
    console.log(`${updatesFile(home)}: ${r.words}`);
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  const dir = args[1] && !args[1].startsWith('--') ? args[1] : null;
  if (!dir) {
    console.error('Usage: orunmila verify <session-folder> [--json]');
    process.exit(2);
  }
  const { verifySession } = require('../src/verify/session');
  const r = verifySession(path.resolve(dir));
  if (args.includes('--json')) process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  else console.log(r.words);
  process.exitCode = r.ok ? 0 : 1;
}

/**
 * `orunmila leak-check [--root dir] [--path p]...` — search everything Orunmila
 * stored, and the report files it wrote, for the exact values of the project's
 * `.env` files (LD93, LD95). Run by hand: nothing runs it automatically.
 * Prints names, never values. Exit 0 none found, 1 found, 2 nothing checked, a
 * path not read, or a failure.
 */
function cmdLeakCheck() {
  try {
    leakCheck();
  } catch (err) {
    // The code only: an error's message is never printed, so it cannot carry a value.
    console.log(`leak-check failed (${(err && (err.code || err.name)) || 'error'}): nothing reliable was checked.`);
    process.exitCode = 2;
  }
}

function leakCheck() {
  const lc = require('../src/opon/intake/leak-check');
  // Every argument is --root <dir> or --path <file-or-folder>; anything else
  // (--path=x, a typo) is refused, so a path is never dropped in silence.
  const paths = [];
  let root = process.cwd();
  for (let i = 1; i < args.length; i++) {
    const value = args[i + 1];
    if ((args[i] !== '--path' && args[i] !== '--root') || !value || value.startsWith('--')) {
      console.log(`Usage: orunmila leak-check [--root dir] [--path file-or-folder]...  (not understood: ${args[i]})`);
      process.exitCode = 2;
      return;
    }
    if (args[i] === '--path') paths.push(path.resolve(value));
    else root = value;
    i++;
  }
  root = path.resolve(root);
  const { entries, files: envFiles, unreadable: envUnread, sources } = lc.readEnvEntries(root);
  for (const u of envUnread) console.log(`NOT READ  ${u}`);
  if (!entries.length) {
    console.log(envFiles.length
      ? `No value in ${envFiles.join(', ')} can be checked (it needs 8+ characters, or 4+ under a secret name; true, false, null, undefined and the like are not looked for).`
      : `No readable .env file in ${root}: there is nothing to check against.`);
    console.log('Nothing was checked.');
    process.exitCode = 2;
    return;
  }
  // The data dir by the same rule as eventlog.dataDir(), which would create it.
  const data = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const targets = lc.defaultTargets({ dataDir: data, root });
  for (const p of paths) targets.push({ path: p, required: true });
  const r = lc.scan(targets, entries, { skip: sources });
  const unread = [...envUnread, ...r.unreadable];
  console.log(`Checked ${entries.length} value(s) from ${envFiles.join(', ')} in ${root}`);
  console.log(`against ${r.files} file(s): the data dir ${data}, report files in the root, and each --path.`);
  for (const h of r.hits) {
    console.log(`\x1b[31mLEAK\x1b[0m  ${h.file} line ${h.line}, byte ${h.byte}  ${h.names.join(', ')} (${h.length} characters), ${h.count} time(s) in this file`);
  }
  for (const u of r.unreadable) console.log(`NOT READ  ${u}`);
  console.log('Not checked: anything printed to the terminal or piped (trail --json, json without --out). Pass a saved copy with --path.');
  if (r.hits.length) {
    const files = new Set(r.hits.map((h) => h.file)).size;
    console.log(`\n${r.hits.length} value(s) found in ${files} file(s). Values are never printed.`);
    console.log('Rotate each secret named above. `orunmila log redact` removes known formats only, not these values.');
    process.exitCode = 1;
    return;
  }
  if (!r.files) {
    console.log('\nNo file was checked: there is no data dir, report file or --path to read.');
    process.exitCode = 2;
    return;
  }
  if (unread.length) {
    console.log(`\nNo value found, but ${unread.length} path(s) were not read, so this is not a clean result.`);
    process.exitCode = 2;
    return;
  }
  console.log('\nNo value found.');
}

/**
 * `orunmila intake run|start|status|stop` — the intake server (slice B1e,
 * LD132): one per machine, on a Unix socket in Orunmila's home. `run` serves in
 * the foreground (what a launch agent runs); `start` runs it detached and waits
 * up to 5 s for it to answer; `status` exits 0 when one answers, 1 when none
 * does; `stop` asks it to stop over its socket with this run's stop token (TE2, LD283; D12, 1.2.1), sends SIGTERM
 * only with --force, and waits for it to go. A stop by a signal is recorded as one, not as a stop with the token, and
 * exits 1, so the launch agent restarts it.
 */
/**
 * PM2c3 (LD334): what node runs for `intake run`: the starter and the current version's CLI, when `install` made them
 * (so a restart runs the version an update switched to), else this copy.
 */
function intakeArgv(home, sub = 'run') {
  const starter = path.join(home, 'bin', 'orunmila-start.js');
  const { starterTarget } = require('../src/runtime/install');
  return fs.existsSync(starter) && starterTarget(starter, 'bin/orunmila.js').ok ? [starter, 'bin/orunmila.js', 'intake', sub] : [__filename, 'intake', sub];
}

/**
 * WB2, WB3 (step 1.1 of the 2026-12-16 plan): the watch budget from its switches, each a whole number above 0:
 * ORUNMILA_SENTINEL_MAX_FOLDERS, ORUNMILA_SENTINEL_MAX_FILES, ORUNMILA_SENTINEL_MAX_TEXT_MB. Every folder watched
 * together may use twice the one-folder figure. A switch not set, or not such a number, leaves the default.
 */
function sentinelBudgetFrom(env) {
  const n = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const out = {};
  const folders = n(env.ORUNMILA_SENTINEL_MAX_FOLDERS);
  const files = n(env.ORUNMILA_SENTINEL_MAX_FILES);
  const text = n(env.ORUNMILA_SENTINEL_MAX_TEXT_MB);
  if (folders !== null) Object.assign(out, { folders, intakeFolders: 2 * folders });
  if (files !== null) Object.assign(out, { files, intakeFiles: 2 * files });
  if (text !== null) Object.assign(out, { textBytes: text * 1024 * 1024, intakeTextBytes: 2 * text * 1024 * 1024 });
  return out;
}

async function cmdIntake() {
  const { createServer, intakePaths, readInstallKey, statusOf, intakePort } = require('../src/opon/intake/server');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const p = intakePaths(home);
  const sub = args[1];
  const waitFor = async (cond, ms = 5000) => {
    for (let end = Date.now() + ms; Date.now() < end; ) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return cond();
  };
  if (sub === 'run') {
    const { createRouter } = require('../src/opon/intake/router');
    const { nowMono } = require('../src/opon/intake/mono');
    const { judgeOn, livePathOn, switchesFile, logGuardOn, peerBusyOn, vcsMarksOn, commandFactsOn, guardUnrestoredOn, lawsLockOn, tripwireRuntimeOn, watchRowsOn, followOutsideOn, watchMemoryOn, followWorktreesOn, followWorktreesWords, commandStainOn, commandStainWords, refStainOn, refStainWords, dyeOn, dyeWords } = require('../src/opon/intake/switches');
    const judge = judgeOn(process.env, home); // BJ1 (LD326): the install's switch, the environment winning where set
    const livePath = livePathOn(process.env, home); // F38 (LD382): ORUNMILA_OPON_LIVE where set, else the judge's switch
    const logGuard = logGuardOn(process.env); // MR7: on unless ORUNMILA_LOG_GUARD=0
    const peerBusy = peerBusyOn(process.env); // PB1: on unless ORUNMILA_PEER_BUSY=0
    const vcsMarks = vcsMarksOn(process.env); // DF1 (LD395): on unless ORUNMILA_VCS_MARKS=0
    const commandFacts = commandFactsOn(process.env); // DF1 (LD395): on unless ORUNMILA_COMMAND_FACTS=0
    const guardUnrestored = guardUnrestoredOn(process.env); // R3-3 (R3-D8): on unless ORUNMILA_GUARD_UNRESTORED=0
    const lawsLock = lawsLockOn(process.env); // R3-3 (R3-D8): on unless ORUNMILA_LAWS_LOCK=0
    const tripwireRuntime = tripwireRuntimeOn(process.env); // R3-3 (R3-D8): on unless ORUNMILA_TRIPWIRE_RUNTIME=0
    const watchRows = watchRowsOn(process.env); // W1 (R3-D17): the Sentinel's own rows; on unless ORUNMILA_WATCH_ROWS=0
    const followOutside = followOutsideOn(process.env, home); // W2 (R3-D21): the user's choice, off until made
    const watchMemory = watchMemoryOn(process.env, home); // W2 (R3-D21): the user's choice, off until made
    const followWorktrees = followWorktreesOn(process.env, home); // step 2.2 (O, 9 Dec): on unless the user turned it off
    const commandStain = commandStainOn(process.env, home); // step 2.3 (O, 9 Dec): on unless the user turned it off
    const refStain = refStainOn(process.env, home); // step 2.4 (O, 9 Dec): on unless the user turned it off
    const dye = dyeOn(process.env, home); // step 2.5 (O, 9 Dec): on unless the user turned it off
    const router = createRouter({
      home,
      clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }),
      sleepMeter: require('../src/capture/sleep-meter').createSleepMeter(), // 1.3.0: how long the computer slept, beside that clock
      checkSender: require('../src/opon/intake/peer').isAgentProgram, // the pid runs claude (LD139)
      pinGone: (pid) => require('../src/opon/intake/server').pinGone(pid), // D12 (a), LD523: a resumed session re-pins once its process is gone
      codeRoot: path.join(__dirname, '..', 'src'),
      orunmilaVersion: require('../package.json').version,
      installKey: readInstallKey(home),
      sentinel: true, // the Sentinel runs inside the intake (B4, LD145)
      watchRows: watchRows.on, // W1 (R3-D17): started, heartbeat and exited rows per watched folder in each session's log
      followOutside: followOutside.on, // W2 (R3-D21): follow a folder outside the project the agent writes in
      watchMemory: watchMemory.on, // W2 (R3-D21): watch the agent's memory folder
      followWorktrees: followWorktrees.on, // step 2.2: follow a git worktree a command of the session makes or enters
      commandStain: commandStain.on, // step 2.3: fingerprint a command's folder no watch covers, before and after
      refStain: refStain.on, // step 2.4: git's own reflogs read, each move of a ref recorded
      dye: dye.on, // step 2.5: the programs the agent starts, each one left running recorded
      baseline: livePath.on, // the Ọpọ́n's live path: the baseline at session start (N1b, LD170), stations 2-6 and odu.jsonl (L1c, LD200); ORUNMILA_OPON_LIVE where set, else on with the judge (F38)
      guard: logGuard.on, // TE1 (LD279): every session's logs watched for a change Orunmila did not make, and put back; on by default since MR7
      guardUnrestored: guardUnrestored.on, // SEC3b (LD415): a log whose copy was changed too is still marked; on by default since R3-3
      lawsLock: lawsLock.on, // SEC5 (LD415), SEC5c: the user's own law file and config.laws_lock in each header; on by default since R3-3
      judge: judge.on, // the judge at each closeout (BB6), only when switched on (BJ1: install --with-judge, or ORUNMILA_JUDGE_LIVE=1; Q38)
      // Q12 (a) (LD289): extra folders the Sentinel watches, absolute paths joined by the path delimiter (none by default)
      watchExtra: (process.env.ORUNMILA_WATCH_EXTRA || '').split(path.delimiter).filter((x) => x && path.isAbsolute(x)),
      asyncStart: process.env.ORUNMILA_ASYNC_START === '1', // SN1 (LD294): a session's start off the intake's thread (F16)
      peerBusy: peerBusy.on, // AT1b (LD330): a peer's working time noted in each session's log; on by default since PB1
      vcsMarks: vcsMarks.on, // VC1 (LD372, test 60): git, PR and CI state on a command's mark; on by default since DF1 (LD395)
      commandFacts: commandFacts.on, // CF1-CF5 (LD385): a command's own facts, the tripwire and the transcript check; on by default since DF1 (LD395)
      // T32 (LD374, test 32): past this many paths waiting at once, the Sentinel drops the flood and writes a gap; WB5: 20,000 unless set
      sentinelMaxPending: Number.isInteger(Number(process.env.ORUNMILA_SENTINEL_MAX_PENDING)) && Number(process.env.ORUNMILA_SENTINEL_MAX_PENDING) > 0 ? Number(process.env.ORUNMILA_SENTINEL_MAX_PENDING) : undefined,
      sentinelBudget: sentinelBudgetFrom(process.env), // WB2, WB3: the watch budget, raised by its switches
    });
    // TE2 (LD283): a stop asked for comes over the socket (`orunmila intake stop`) and exits 0; a signal with no ask is
    // a tampered mark in every held session, kept in last-stop.json for the next start's gap, and exits 1, so the
    // launch agent (KeepAlive SuccessfulExit false) starts the intake again.
    // W4a (LD343): a kill no handler sees, a crash and a reboot are told apart at this start, from the notes the last run
    // left (src/opon/intake/prior-end.js): run.json while it ran, last-stop.json for a handled signal or a crash.
    const ends = require('../src/opon/intake/prior-end');
    const lastStop = ends.lastStopFile(p.dir);
    const runFile = ends.runNote(p.dir);
    const readNote = (f) => {
      try {
        return JSON.parse(readFileNow(f, 'utf8'));
      } catch {
        return null; // none kept
      }
    };
    const resumeAlso = ends.priorEnd({ lastStop: readNote(lastStop), run: readNote(runFile), bootNow: ends.bootTime() });
    let stopping = false;
    let server = null;
    const ranOut = () => fs.rmSync(runFile, { force: true }); // a stop this intake makes itself: nothing to tell at the next start
    const onStop = async (reason) => {
      if (stopping) return;
      stopping = true;
      // SEC1 (LD415): the line `orunmila intake stop` sends, with this run's stop token (D12), is one anything else running
      // as this user can send too once it reads the token, so a stop over the socket is a mark in every held session (router.stop, socket) and a note the next start names
      // (prior-end.js); it still exits 0, so the launch agent and the keeper read it as a stop asked for (D-SEC1-b).
      const held = router.held().length;
      await server.stop(`stopped as asked: ${reason}`, { socket: true });
      writeFileNow(lastStop, JSON.stringify({ socket: true, at: new Date().toISOString(), held }) + '\n', { mode: 0o600 });
      ranOut();
      process.exit(0);
    };
    server = createServer({ home, router, httpPort: intakePort(), onStop, resumeAlso, version: require('../package.json').version });
    const r = await server.start();
    if (!r.ok) {
      console.error(`orunmila intake: ${r.reason}`);
      process.exit(r.code === 'running' ? 3 : 1);
    }
    fs.rmSync(lastStop, { force: true }); // named once, in this start's gaps
    writeFileNow(runFile, JSON.stringify({ pid: process.pid, boot: ends.bootTime(), started_at: new Date().toISOString() }) + '\n', { mode: 0o600 }); // W4a
    process.on('uncaughtException', (e) => {
      // W4a: a crash leaves its own note, so the next start says it crashed, never that it was killed.
      try {
        writeFileNow(lastStop, JSON.stringify({ crash: String((e && e.message) || e).slice(0, 300), at: new Date().toISOString() }) + '\n', { mode: 0o600 });
        ranOut();
      } finally {
        console.error(e);
        process.exit(1);
      }
    });
    console.log(`orunmila intake: listening on ${r.sock} (pid ${process.pid})` + (r.squat ? `; another process held the socket: recorded in ${p.errors}` : ''));
    console.log(r.http.listening ? `orunmila intake: HTTP on 127.0.0.1:${r.http.port}` : `orunmila intake: HTTP port 127.0.0.1:${r.http.port} is held by another process (recorded in ${p.errors}); tried again every second`);
    const why = judge.from === 'environment' ? `ORUNMILA_JUDGE_LIVE=${judge.on ? 1 : 0}` : judge.from === 'switch' ? `the switch in ${switchesFile(home)}` : 'turn it on with: orunmila install --with-judge';
    console.log(`orunmila intake: the judge is ${judge.on ? 'on' : 'off'} (${why})`);
    // F38: the record the judge reads, and why it is on or off; a judge with none says it has nothing to judge.
    if (judge.on && !livePath.on) console.log('orunmila intake: the judge has no record to judge (ORUNMILA_OPON_LIVE=0): no odù log is written, so no session is judged');
    else if (livePath.on) console.log(`orunmila intake: the record the judge reads is on (${livePath.from === 'environment' ? 'ORUNMILA_OPON_LIVE=1' : 'the judge is on'}): a baseline at each session's start, and its odù log`);
    const dflt = (name, sw) => (sw.from === 'environment' ? `${name}=${sw.on ? 1 : 0}` : `on by default; ${name}=0 turns it off`);
    console.log(logGuard.on ? `orunmila intake: every session's logs are guarded: a change Orunmila did not make is recorded and put back (${dflt('ORUNMILA_LOG_GUARD', logGuard)})` : 'orunmila intake: the logs are not guarded (ORUNMILA_LOG_GUARD=0)');
    // R3-3 (R3-D8): three protections on by default, each with where its state came from.
    if (logGuard.on) console.log(guardUnrestored.on ? `orunmila intake: a log whose copy was changed too is still marked, though not put back (${dflt('ORUNMILA_GUARD_UNRESTORED', guardUnrestored)})` : 'orunmila intake: a log whose copy was changed too is not marked (ORUNMILA_GUARD_UNRESTORED=0)'); // SEC3b (LD415)
    console.log(lawsLock.on ? `orunmila intake: the laws lock is on: a project file cannot switch off or downgrade a law that blocks, nor switch off R1 or R7 in its rules file, and the project's .claude settings cannot switch the gate off (${dflt('ORUNMILA_LAWS_LOCK', lawsLock)})` : 'orunmila intake: the laws lock is off (ORUNMILA_LAWS_LOCK=0)'); // SEC5, SEC5c, Q15
    console.log(tripwireRuntime.on ? `orunmila intake: Orunmila's own runtime copy is on the outside tripwire, named at each closeout if it changed (${dflt('ORUNMILA_TRIPWIRE_RUNTIME', tripwireRuntime)})` : "orunmila intake: Orunmila's own runtime copy is not on the outside tripwire (ORUNMILA_TRIPWIRE_RUNTIME=0)"); // SEC4
    // WB2, WB3: the watch budget in force, and how to raise it.
    {
      const { BUDGET } = require('../src/opon/intake/sentinel');
      const bud = { ...BUDGET, ...sentinelBudgetFrom(process.env) };
      const mibOf = (n) => Math.round(n / (1024 * 1024));
      console.log(`orunmila intake: the Sentinel watches a folder up to ${bud.folders} folders, ${bud.files} files and ${mibOf(bud.textBytes)} MiB of text kept for diffs (every folder together: twice that); past it the folder is not watched and a gap says why (ORUNMILA_SENTINEL_MAX_FOLDERS, ORUNMILA_SENTINEL_MAX_FILES, ORUNMILA_SENTINEL_MAX_TEXT_MB raise it). It never watches the file system's root, your home folder or one above it, the temporary folder itself, a system folder, or the folder Orunmila keeps its records in`);
    }
    console.log(watchRows.on ? `orunmila intake: each session's log shows the Sentinel watching its folders: a row when a watch starts, a heartbeat each minute, a row when it stops; a session with none reads as unproven, never clean (${dflt('ORUNMILA_WATCH_ROWS', watchRows)})` : "orunmila intake: the Sentinel writes no watch rows (ORUNMILA_WATCH_ROWS=0): every session reads as unproven, never clean"); // W1
    const chosen = (sw, v, k) => (sw.from === 'environment' ? `${v}=${sw.on ? 1 : 0}` : sw.from === 'switch' ? `the switch in ${switchesFile(home)}` : `your choice: orunmila install --with-${k}`);
    console.log(`orunmila intake: folders outside the project the agent writes in are ${followOutside.on ? '' : 'not '}followed (${chosen(followOutside, 'ORUNMILA_FOLLOW_OUTSIDE', 'follow-outside')}); the agent's memory folder is ${watchMemory.on ? '' : 'not '}watched (${chosen(watchMemory, 'ORUNMILA_WATCH_MEMORY', 'watch-memory')})`); // W2
    console.log(`orunmila intake: ${followWorktreesWords(followWorktrees, switchesFile(home))}`); // step 2.2
    console.log(`orunmila intake: ${commandStainWords(commandStain, switchesFile(home))}`); // step 2.3
    console.log(`orunmila intake: ${refStainWords(refStain, switchesFile(home))}`); // step 2.4
    console.log(`orunmila intake: ${dyeWords(dye, switchesFile(home))}`); // step 2.5
    console.log(peerBusy.on ? `orunmila intake: each session's log notes when a peer sharing its folder is working (${dflt('ORUNMILA_PEER_BUSY', peerBusy)})` : "orunmila intake: a peer's busy time is not noted (ORUNMILA_PEER_BUSY=0)");
    // DF1 (LD395): the two switches on by default for 1.0.0, each with where its state came from.
    console.log(vcsMarks.on ? `orunmila intake: a git or gh command's mark carries the git, pull-request and CI state its output shows (${dflt('ORUNMILA_VCS_MARKS', vcsMarks)})` : "orunmila intake: git, pull-request and CI state is not put on a command's mark (ORUNMILA_VCS_MARKS=0)");
    console.log(commandFacts.on ? `orunmila intake: command facts are on: each command's hosts and a sudo, a test run's counts, an install's packages, the outside tripwire and the transcript check (${dflt('ORUNMILA_COMMAND_FACTS', commandFacts)})` : 'orunmila intake: command facts are off (ORUNMILA_COMMAND_FACTS=0)');
    // PM2c2 (LD333): the daily update check, read at each tick so the switch takes effect without a restart; the update
    // runs as its own process (src/runtime/daily.js), never in the intake's. ORUNMILA_UPDATE_POLL_MS is for tests.
    const { updatesOn } = require('../src/opon/intake/switches');
    const daily = require('../src/runtime/daily');
    const upd = updatesOn(process.env, home);
    console.log(`orunmila intake: the daily update check is ${upd.on ? 'on' : 'off'} (${upd.from === 'environment' ? `ORUNMILA_UPDATES=${upd.on ? 1 : 0}` : upd.from === 'switch' ? `the switch in ${switchesFile(home)}` : 'turn it on with: orunmila install --with-updates'})`);
    setInterval(() => {
      try {
        if (updatesOn(process.env, home).on && daily.due(home)) daily.startUpdate(home);
      } catch (e) {
        console.error(`orunmila intake: the daily update check could not start (${e.code || e.message})`);
      }
    }, Number(process.env.ORUNMILA_UPDATE_POLL_MS) > 0 ? Number(process.env.ORUNMILA_UPDATE_POLL_MS) : 60 * 60 * 1000).unref();
    // DP (1.3.0): the checks of dated promises, each due one run in a process of its own (src/promises), at the start and
    // every hour. ORUNMILA_PROMISES_POLL_MS is for tests.
    const promises = require('../src/promises');
    console.log(`orunmila intake: a promise's check is ${promises.runsOn(process.env) ? 'run on its date, only one a person set (on by default; ORUNMILA_PROMISES=0 turns it off)' : 'not run (ORUNMILA_PROMISES=0)'}`);
    const checkPromises = () => {
      try {
        promises.startDue(home);
      } catch (e) {
        console.error(`orunmila intake: the promises could not be read (${e.code || e.message})`);
      }
    };
    checkPromises();
    setInterval(checkPromises, Number(process.env.ORUNMILA_PROMISES_POLL_MS) > 0 ? Number(process.env.ORUNMILA_PROMISES_POLL_MS) : 60 * 60 * 1000).unref();
    // W4a: SIGBREAK (Ctrl+Break) is the one more signal Windows lets a console process handle.
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) {
      process.on(sig, async () => {
        if (stopping) return;
        stopping = true;
        await server.stop(`stopped by ${sig}, not by a stop with this run's token`, { signal: sig });
        writeFileNow(lastStop, JSON.stringify({ signal: sig, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
        ranOut();
        process.exit(1);
      });
    }
    // PM2c3 (LD334): an intake run from the copy in Orunmila's home moves onto the version an update switched to, once
    // it holds no session (so no session's record sees its code change): a stop as asked, then a start through the
    // starter; under the launch agent, exit 75 and launchd starts it again (KeepAlive after a failed exit).
    const runtimeDir = path.join(home, 'runtime');
    let ownFolder = null;
    try {
      if (path.dirname(fs.realpathSync(path.join(__dirname, '..'))) === fs.realpathSync(runtimeDir)) ownFolder = path.basename(fs.realpathSync(path.join(__dirname, '..')));
    } catch {
      ownFolder = null; // no runtime in the home: this intake runs from another copy, and stays on it
    }
    if (ownFolder) {
      const pollMs = Number(process.env.ORUNMILA_UPDATE_POLL_MS) > 0 ? Number(process.env.ORUNMILA_UPDATE_POLL_MS) : 60 * 1000;
      setInterval(async () => {
        if (stopping) return;
        let cur;
        try {
          cur = readFileNow(path.join(runtimeDir, 'current'), 'utf8').trim();
        } catch {
          return;
        }
        if (cur === ownFolder || !/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(cur) || router.held().length) return;
        stopping = true;
        const to = cur.split('_')[0];
        console.log(`orunmila intake: moving onto ${to} (an update switched to it, and no session is held)`);
        await server.stop(`moving onto Orunmila ${to}: an update switched to it while no session was held`);
        ranOut(); // W4a: a planned move, not a kill
        if (process.env.XPC_SERVICE_NAME === require('../src/opon/intake/launch-agent').LABEL || process.env.ORUNMILA_KEPT === '1') process.exit(75); // launchd, or W2b's keeper, starts it again
        const out = openForWriteNow(p.out, { append: true, mode: 0o600 }).fd;
        require('child_process').spawn(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), 'bin/orunmila.js', 'intake', 'run'], { detached: true, stdio: ['ignore', out, out], env: process.env, windowsHide: true }).unref();
        process.exit(0);
      }, pollMs).unref();
    }
    return;
  }
  if (sub === 'keep') {
    // W2b (LD338): the intake kept running, as launchd's KeepAlive keeps the launch agent's: started (through the
    // starter when installed, so each start runs the current version), and started again after a failed exit (a crash,
    // a stop by a signal, a move onto an update); a stop asked for (exit 0) ends it. Another intake already
    // running (exit 3): tried again every 10 s, as the launch agent's ThrottleInterval.
    for (;;) {
      const r = require('child_process').spawnSync(process.execPath, intakeArgv(home, 'run'), { stdio: 'inherit', env: { ...process.env, ORUNMILA_KEPT: '1' }, windowsHide: true });
      if (r.status === 0) {
        console.log('orunmila intake keep: the intake stopped as asked; keeping it ends');
        return;
      }
      const wait = r.status === 3 ? 10000 : 1000;
      console.log(`orunmila intake keep: the intake exited ${r.status === null ? `on ${r.signal}` : r.status}; starting it again in ${wait / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  // #13: an intake of this shell's home, where this folder's hooks record to another: named first; the start and the
  // status go on as asked, and their exit codes are theirs (`orunmila status` exits 1 for it).
  if (sub === 'start' || sub === 'status') for (const ls of lensStatesShown()) sayHomeMismatch(ls);
  if (sub === 'start') {
    const st = await statusOf(p.sock);
    if (st) {
      console.log(`orunmila intake: already running (pid ${st.pid}) on ${p.sock}`);
      return;
    }
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    const out = openForWriteNow(p.out, { append: true, mode: 0o600 }).fd;
    // PM2c3 (LD334): through the starter when `install` made one, so the intake is the starter's child and has a pid of
    // its own; none answered before this start, so the one that answers now is this one.
    const child = require('child_process').spawn(process.execPath, intakeArgv(home), { detached: true, stdio: ['ignore', out, out], env: process.env, windowsHide: true });
    child.unref();
    fs.closeSync(out);
    let seen = null;
    await waitFor(async () => (seen = await statusOf(p.sock, 300)) !== null);
    if (seen) {
      console.log(`orunmila intake: started (pid ${seen.pid}${seen.version ? `, Orunmila ${seen.version}` : ''}) on ${p.sock}`);
      return;
    }
    console.log(`orunmila intake: did not start within 5 s; its output is in ${p.out}`);
    process.exitCode = 1;
    return;
  }
  if (sub === 'status') {
    const st = await statusOf(p.sock);
    if (!st) {
      console.log(`orunmila intake: not running (nothing answers on ${p.sock})`);
      process.exitCode = 1;
      return;
    }
    const h = st.http;
    const web = h ? `; http 127.0.0.1:${h.port}${h.listening ? '' : ' (not listening: another process holds it)'}` : '; no HTTP';
    console.log(`orunmila intake: running (pid ${st.pid}) since ${st.started_at} on ${st.socket}${web}; ${st.held.length} session(s) held`);
    return;
  }
  if (sub === 'stop') {
    const force = args.includes('--force');
    const st = await statusOf(p.sock);
    if (!st) {
      console.log(`orunmila intake: not running (nothing answers on ${p.sock})`);
      process.exitCode = 1;
      return;
    }
    // D12 (c), LD523: the stop carries this run's token, read from <home>/intake/stop.token; an intake refuses a stop
    // without it, and runs on. The answer is read: a refusal, or no answer, ends here; only --force sends SIGTERM, which
    // the intake's record names as a stop by a signal, not one with this run's token (TE2). An intake from before 1.2.1
    // takes the stop without a token, as before.
    let token = null;
    try {
      token = readFileNow(p.stopToken, 'utf8').trim() || null;
    } catch {
      token = null; // none to read: the stop goes without it, and an intake from 1.2.1 on refuses it
    }
    const answer = await new Promise((resolve) => {
      let got = '';
      let done = false;
      const c = require('net').createConnection(p.sock);
      const finish = (v) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        c.destroy();
        resolve(v);
      };
      const timer = setTimeout(() => finish(null), 2000);
      c.setEncoding('utf8');
      c.on('data', (d) => {
        got += d;
        const i = got.indexOf('\n');
        if (i === -1) return;
        let a;
        try {
          a = JSON.parse(got.slice(0, i));
        } catch {
          a = null; // not an answer line: read as no answer
        }
        finish(a);
      });
      c.on('error', () => finish(null));
      c.on('close', () => finish(null));
      c.on('connect', () => c.end(JSON.stringify({ op: 'stop', reason: 'orunmila intake stop', ...(token ? { token } : {}) }) + '\n'));
    });
    const stopped = async (ms) => waitFor(async () => !fs.existsSync(p.lock) && (await statusOf(p.sock, 300)) === null, ms);
    let gone = answer && answer.ok === true ? await stopped(7000) : false;
    if (!gone && answer && answer.ok === false) {
      const why = answer.refused === 'no_token' ? `no stop token: ${p.stopToken} could not be read` : `the token in ${p.stopToken} is not this run's`;
      console.log(`orunmila intake: the intake (pid ${st.pid}) refused the stop (${why}), and is still running; its record names the refusal`);
    } else if (!gone) console.log(`orunmila intake: pid ${st.pid} did not ${answer ? 'stop within 7 s' : 'answer the stop within 2 s'}`);
    if (!gone && force) {
      // D12 (c): only when asked; the intake's record names this as a stop by SIGTERM, not one with this run's token, and it
      // exits 1, so under the launch agent launchd starts it again (KeepAlive after a failed exit, launch-agent.js).
      console.log(`orunmila intake: --force: sending SIGTERM to pid ${st.pid} (it then exits 1: under a launch agent, launchd starts it again)`);
      try {
        process.kill(st.pid, 'SIGTERM');
      } catch (e) {
        console.log(`orunmila intake: SIGTERM could not be sent (${e.code || e.message})`);
      }
      gone = await stopped(5000);
    } else if (!gone) console.log('orunmila intake: nothing more was sent. orunmila intake stop --force sends it SIGTERM, which its record names as a stop by a signal, not one with this run\'s token');
    if (gone) console.log(`orunmila intake: stopped (pid ${st.pid})`);
    else if (force) console.log(`orunmila intake: pid ${st.pid} did not stop`);
    // SEC1 (LD415): a stop over the socket is in the record of every session held at the stop, and the next start names it.
    const held = Array.isArray(st.held) ? st.held.length : 0;
    if (gone && held) console.log(`orunmila intake: ${held} ${held === 1 ? 'session was' : 'sessions were'} held: ${held === 1 ? 'its record now says' : 'each record now says'} the intake was stopped${force && !(answer && answer.ok) ? ' by SIGTERM' : ' over its socket (what this command sends, with the stop token, and what any other process running as you that reads the token can send)'}, and the next start names it`);
    if (!gone) process.exitCode = 1;
    return;
  }
  if (sub === 'agent' && (process.env.ORUNMILA_AGENT_PLATFORM || process.platform) === 'win32') {
    // W2b (LD338): on Windows, a script in the user's Startup folder that runs `intake keep` hidden at each login.
    // ORUNMILA_AGENT_PLATFORM and ORUNMILA_STARTUP_DIR exist for tests: they never touch a real Startup folder.
    const { createStartup } = require('../src/opon/intake/startup-win');
    const dir = process.env.ORUNMILA_STARTUP_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    const s = createStartup({ platform: 'win32', dir });
    const act = args[2];
    if (act === 'install') {
      const r = s.install({ node: process.execPath, args: intakeArgv(home, 'keep'), env: process.env });
      console.log(`orunmila intake agent: installed ${r.file}; at each login it starts the intake, hidden, and keeps it running (remove with: orunmila intake agent uninstall)`);
    } else if (act === 'uninstall') {
      const r = s.uninstall();
      console.log(r.removed ? `orunmila intake agent: removed ${r.removed}` : `orunmila intake agent: none installed (${s.file} is absent)`);
    } else if (act === 'status') {
      const r = s.status();
      console.log(r.installed ? `orunmila intake agent: installed (${r.file}): the intake starts at each login` : `orunmila intake agent: not installed (${r.file} is absent)`);
      if (!r.installed) process.exitCode = 1;
    } else {
      console.log('Usage: orunmila intake agent install|uninstall|status');
      process.exitCode = 2;
    }
    return;
  }
  if (sub === 'agent') {
    // The per-user launch agent (slice LA, LD143). ORUNMILA_LAUNCH_AGENTS_DIR and
    // ORUNMILA_LAUNCHCTL exist for tests: they never touch the real launchd.
    const { createLaunchAgent } = require('../src/opon/intake/launch-agent');
    const launchctl = process.env.ORUNMILA_LAUNCHCTL || '/bin/launchctl';
    const agent = createLaunchAgent({
      uid: process.getuid ? process.getuid() : null,
      dir: process.env.ORUNMILA_LAUNCH_AGENTS_DIR || path.join(os.homedir(), 'Library', 'LaunchAgents'),
      run: (a) => require('child_process').spawnSync(launchctl, a, { encoding: 'utf8' }),
    });
    const act = args[2];
    let r;
    if (act === 'install') r = agent.install({ node: process.execPath, script: __filename, home, env: process.env, args: intakeArgv(home) }); // PM2c3 (LD334)
    else if (act === 'uninstall') r = agent.uninstall();
    else if (act === 'status') r = agent.status();
    else {
      console.log('Usage: orunmila intake agent install|uninstall|status');
      process.exitCode = 2;
      return;
    }
    if (!r.ok) {
      console.error(`orunmila intake agent: ${r.reason}`);
      process.exitCode = 1;
      return;
    }
    if (act === 'install') console.log(`orunmila intake agent: installed ${r.plist} and loaded it (${agent.service}); remove with: orunmila intake agent uninstall (launchctl bootout ${agent.service})`);
    else if (act === 'uninstall') console.log(r.removed ? `orunmila intake agent: booted out ${agent.service} and removed ${r.removed}` : `orunmila intake agent: none installed (${agent.plist} is absent); booted out ${agent.service} if it was loaded`);
    else {
      console.log(r.loaded ? `orunmila intake agent: loaded (${agent.service}), state ${r.state || 'unknown'}${r.pid ? `, pid ${r.pid}` : ''}` : `orunmila intake agent: not loaded (${agent.service})`);
      if (!r.loaded) process.exitCode = 1;
    }
    return;
  }
  console.log('Usage: orunmila intake run|start|status|stop|keep|agent');
  process.exitCode = 2;
}

/**
 * `orunmila replay <session-folder> [--out file] [--expect file]` (Phase 2
 * slice R1, LD152): the Ọpọ́n's output for a recorded raw log. With --expect,
 * compares it with an earlier output and names the first line that differs
 * (exit 1); exit 0 when they are the same. A log that does not verify is
 * refused (exit 1).
 */
function cmdReplay() {
  const { replayFolder } = require('../src/opon/replay');
  const dir = args[1] && !args[1].startsWith('--') ? args[1] : null;
  if (!dir) {
    console.error('Usage: orunmila replay <session-folder> [--out file] [--expect file]');
    process.exitCode = 2;
    return;
  }
  const r = replayFolder(dir);
  if (!r.ok) {
    console.log(r.words);
    process.exitCode = 1;
    return;
  }
  const expect = flag('expect', null);
  if (expect) {
    const want = readNamed(expect).split('\n');
    const got = r.text.split('\n');
    for (let i = 0; i < Math.max(want.length, got.length); i++) {
      if (want[i] !== got[i]) {
        console.log(`replay differs from ${expect} at line ${i + 1}:\n  expected: ${want[i] === undefined ? '(no line)' : want[i]}\n  replayed: ${got[i] === undefined ? '(no line)' : got[i]}`);
        process.exitCode = 1;
        return;
      }
    }
    console.log(`replay matches ${expect} (${r.lines.length} lines)`);
    return;
  }
  const out = flag('out', null);
  if (out) {
    fs.writeFileSync(out, r.text);
    console.log(`Wrote ${out} (${r.words})`);
  } else process.stdout.write(r.text);
}

/**
 * `orunmila judge --session <id> [--rules <file>]` (Phase 6 slice BB6; brief v4 line 684): judge a session's sealed odù
 * log again and append to its verdict log (verdict.jsonl beside the other two): each verdict that changed supersedes
 * the old one, which is never edited. The rules are the header's (the rules file as it was at session start), or the
 * file named. Nothing else in the folder is written. Exit 0 judged, 1 refused (a session the intake still holds, TE1's
 * rest; a log that does not verify, a rules file that cannot be read), 2 usage.
 */
async function cmdJudge() {
  const { checkLog } = require('../src/verify/session');
  const { statusOf, intakePaths } = require('../src/opon/intake/server');
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const { verifyText } = require('../src/verify/chain');
  const { canonicalize } = require('../src/verify/canonical');
  const babalawo = require('../src/babalawo');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const id = flag('session', null);
  let dir;
  try {
    dir = id && path.join(home, 'sessions', sessionFolderName(id));
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir) {
    console.error('Usage: orunmila judge --session <id> [--rules <file>]');
    process.exitCode = 2;
    return;
  }
  const refuse = (words) => {
    console.log(`orunmila judge: ${words}`);
    process.exitCode = 1;
  };
  // TE1's rest (LD285): one writer per verdict log. While the intake holds the session it may write the verdict log at
  // a closeout, and with ORUNMILA_LOG_GUARD=1 it takes any other write for tampering and puts the log back.
  const st = await statusOf(intakePaths(home).sock, 1000);
  if (st && Array.isArray(st.held) && st.held.includes(id)) {
    return refuse(`not judged: the intake still holds session ${id} (it releases a session 30 minutes after its last payload), and only one process writes a session's verdict log; judge it after that`);
  }
  const raw = checkLog(dir, 'raw');
  if (!raw.ok) return refuse(`not judged: the raw log of ${id} is missing or does not verify (orunmila verify ${dir})`);
  const oduFile = path.join(dir, 'odu.jsonl');
  if (!fs.existsSync(oduFile)) return refuse(`not judged: session ${id} has no odù log (the intake writes one only with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1)`);
  const file = path.join(dir, 'verdict.jsonl');
  let prior = [];
  if (fs.existsSync(file)) {
    const text = readFileNow(file, 'utf8');
    if (!verifyText(text).ok) return refuse(`not judged: the verdict log ${file} does not verify, and it is never edited`);
    prior = text.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  }
  const rulesPath = flag('rules', null);
  let rulesText;
  if (rulesPath) {
    try {
      rulesText = readNamed(rulesPath);
    } catch (e) {
      return refuse(`not judged: the rules file ${rulesPath} could not be read (${e.code || e.message})`);
    }
  }
  const oduText = readFileNow(oduFile, 'utf8');
  const { testDiffsFromMarks, oduRecords } = require('../src/opon/ledger/beside');
  const diffs = testDiffsFromMarks({ odus: oduRecords(oduText), marks: raw.records.map((x) => x.rec), dir }); // MR2 (LD317): R27
  const r = babalawo.judge({ header: raw.records[0].rec, oduText, rulesText, prior, diffs });
  if (!r.ok) return refuse(r.words);
  if (r.added.length) appendFileNow(file, r.added.map((x) => canonicalize(x) + '\n').join(''), { mode: 0o600 });
  const s = r.records.filter((x) => x.record === 'session_verdict').pop();
  // N1 (Fable's check of 2.1): the session's verdict is the judge's through the watch, the one rule the report, the pages
  // and the trailer apply (proof.js provenVerdict); where the watch lowers it, the judge's own word is named as the judge's.
  const facts = require('../src/render/session-facts');
  const { provenVerdict, unprovenWhy, judgedOf } = require('../src/opon/watch/proof');
  const watch = facts.watchOf(dir, { worked: facts.workedFor(home, id) });
  const judged = judgedOf(s.counts);
  const shown = provenVerdict(s.verdict, watch, judged);
  const by = `${s.rules_source} rules, ${babalawo.name} ${babalawo.version}`;
  const said = shown === s.verdict ? `the session's verdict: ${s.verdict} (${by})` : `the judge's verdict: ${s.verdict} (${by}); the session reads ${shown}: ${require('../src/render/trailer').whyWords(unprovenWhy(s.verdict, watch, judged)).join('; ')} (orunmila report --verdicts --session ${id})`;
  console.log(`orunmila judge: judged ${id}: ${r.added.length} record(s) added to ${file}; ${said}`);
}

/**
 * `orunmila trailer --session ID [--append FILE]` (MR4, LD318): the session's verdict as git trailers (src/render/trailer.js),
 * printed, or appended to a commit message file (a `commit-msg` hook passes it as $1). A convenience outside the evidence
 * path: it reads the session folder and writes only the file named. Exit 0 done, 1 no session here or its verdict log
 * does not verify, 2 usage.
 */
function cmdTrailer() {
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const { verifyText } = require('../src/verify/chain');
  const { trailerLines, appendTrailers } = require('../src/render/trailer');
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  const id = flag('session', null);
  let dir;
  try {
    dir = id ? path.join(home, 'sessions', sessionFolderName(id)) : null;
  } catch {
    dir = null; // an id unsafe as a folder name has no session log
  }
  if (!dir) {
    console.error('Usage: orunmila trailer --session ID [--append FILE]');
    process.exitCode = 2;
    return;
  }
  const refuse = (words) => {
    console.log(`orunmila trailer: ${words}`);
    process.exitCode = 1;
  };
  if (!fs.existsSync(path.join(dir, 'raw.jsonl'))) return refuse(`session ${id} has no session log here (${dir})`);
  let footer;
  try {
    footer = JSON.parse(readFileNow(path.join(dir, 'footer.json'), 'utf8'));
  } catch {
    footer = null; // not closed out yet
  }
  let sessionVerdict = null;
  let late = 0;
  const vFile = path.join(dir, 'verdict.jsonl');
  if (fs.existsSync(vFile)) {
    const text = readFileNow(vFile, 'utf8');
    if (!verifyText(text).ok) return refuse(`the verdict log of ${id} does not verify (orunmila verify ${dir}), so no verdict is given`);
    const now = require('../src/render/session-facts').verdictsNow(dir); // S130-11: the whole record's, as the report gives it
    if (!now) return refuse(`the logs of ${id} do not verify, or what came after its verdict log was written could not be judged (orunmila report --verdicts --session ${id} says which), so no verdict is given`);
    sessionVerdict = now.records.filter((r) => r.record === 'session_verdict').pop() || null;
    late = now.late;
  }
  // R3d-1 (F1): the watch rows read as the report reads them, so the trailer never says clean where the report says unproven.
  const watch = sessionVerdict ? require('../src/render/session-facts').watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) }) : null;
  const lines = trailerLines({ sessionId: id, footer, sessionVerdict, watch });
  const file = flag('append', null);
  // On stderr, so the lines can still be piped into a commit message.
  if (late) console.error(`orunmila trailer: ${require('../src/babalawo/current').lateWords(late, 'trailer')}${footer ? ' The seal is the closeout\'s, from before them.' : ''}`);
  if (!file) return void process.stdout.write(lines.join('\n') + '\n');
  fs.writeFileSync(file, appendTrailers(readFileNow(file, 'utf8'), lines));
  console.log(`orunmila trailer: ${lines.length} trailers in ${file}`);
}

/**
 * `orunmila update` (PM2c1, LD332; LD268): the copy in Orunmila's home brought up to the registry's latest version
 * (src/runtime/update.js), switched to only while no session is held: none held by the running intake, or, with no
 * intake running, none it will resume (its held.json). The registry (SEC7, R3-1; switches.js registryFor): by hand,
 * ORUNMILA_REGISTRY, else the one `orunmila install --registry` named, else npm's own setting, else npm's public
 * registry; with --auto, the named one, else npm's public registry, the environment never read. It is sent the
 * package's name and nothing else. Exit 0 up to date, switched or waiting; 1
 * refused or failed (the update log has each failed self-check).
 */
async function cmdUpdate() {
  const { statusOf, intakePaths } = require('../src/opon/intake/server');
  const home = orunmilaHome();
  // PM2c2 (LD333): `--auto`, started by the daily check: only with the switch on, one at a time (runtime/update.lock,
  // taken over after 30 minutes), its answer in runtime/last-update; it prints nothing (no one reads a detached run).
  let lock = null;
  if (args.includes('--auto')) {
    if (!require('../src/opon/intake/switches').updatesOn(process.env, home).on) return;
    lock = path.join(home, 'runtime', 'update.lock');
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs < 30 * 60 * 1000) return; // another update runs
        fs.writeFileSync(lock, String(process.pid), { mode: 0o600 });
      } catch {
        return;
      }
    }
  }
  // SEC7 (R3-1, LD418): --auto reads only the user's switches file for its registry, never the environment, which a repo's
  // `.claude/settings.json` env block sets for every hook; by hand, ORUNMILA_REGISTRY, then the switch, then npm's setting.
  const reg = require('../src/opon/intake/switches').registryFor(process.env, home, { auto: Boolean(lock) });
  const registry = reg.url;
  const regWhy = { environment: 'ORUNMILA_REGISTRY', switch: 'your switches file, orunmila install --registry', npm: "npm's own registry setting", default: "npm's public registry" }[reg.from];
  const held = async () => {
    const st = await statusOf(intakePaths(home).sock, 1000);
    if (st) return Array.isArray(st.held) && st.held.length > 0;
    try {
      const h = JSON.parse(readFileNow(path.join(home, 'intake', 'held.json'), 'utf8'));
      return Array.isArray(h) && h.length > 0;
    } catch {
      return false; // no held list: nothing to resume
    }
  };
  if (lock) {
    try {
      const r = await require('../src/runtime/update').updateNow({ home, registry, held });
      const file = path.join(home, 'runtime', 'last-update');
      fs.writeFileSync(`${file}.${process.pid}.tmp`, `${new Date().toISOString()} ${r.status}: ${r.words} (asked ${registry}, ${regWhy}; the environment is not read for --auto)\n`, { mode: 0o600 });
      fs.renameSync(`${file}.${process.pid}.tmp`, file);
    } finally {
      fs.rmSync(lock, { force: true });
    }
    return;
  }
  console.log(`orunmila update: asking ${registry} (${regWhy}) for the latest orunmila (only the package's name is sent)`);
  const r = await require('../src/runtime/update').updateNow({ home, registry, held });
  console.log(`orunmila update: ${r.words}`);
  process.exitCode = r.status === 'refused' || r.status === 'failed' ? 1 : 0;
}

/**
 * 1.3.0 (src/answers): `review` asks a person about a session's findings, `answer` takes one, `score` says how often
 * Orunmila was right. Only `review` and `answer` write, one line each time, and only with a person at the keyboard.
 */
function answersNow(home) {
  const A = require('../src/answers');
  const { answers, unread } = A.readAnswers(home);
  const aside = new Set(answers.length ? A.byAgent(answers, eventlog.readAll()) : []);
  return { answers: answers.filter((a) => !aside.has(a.id)), setAside: aside.size, unread };
}
function sessionItems(home, sessionId) {
  const A = require('../src/answers');
  const claims = new Map();
  for (const e of eventlog.readSession(sessionId)) if (e.type === eventlog.TYPES.TURN_CLAIM && e.text) claims.set(e.turn_id, String(e.text));
  return A.itemsOf({ sessionId, reports: listSessionReports(sessionId), gate: A.gateRecords(home, sessionId), claims });
}
const notAPerson = () => require('../src/answers').personOnly({ isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY), env: process.env });
function refuseAnswer(why) {
  console.error(`orunmila ${cmd}: ${why}. Nothing was written.`);
  process.exitCode = 2;
}

async function cmdReview() {
  const A = require('../src/answers');
  const { learn, inOrder, orderText } = require('../src/answers/learn');
  const home = eventlog.dataDir();
  const list = args.includes('--list');
  const why = list ? null : notAPerson();
  if (why) return refuseAnswer(`${why} (orunmila review --list shows the findings anywhere)`);
  const sessionId = flag('session', null) || eventlog.latestSessionId();
  if (!sessionId) return console.log('No sessions captured yet.');
  const { answers } = answersNow(home);
  const model = learn(answers);
  const all = sessionItems(home, sessionId);
  const items = inOrder(args.includes('--all') ? all : A.toAsk(all, answers), model);
  if (list && args.includes('--json')) return console.log(JSON.stringify({ session_id: sessionId, order: { learned: model.learned, answers: model.answers }, items }, null, 2));
  if (!items.length) return console.log(`Nothing to ask about session ${sessionId}: ${all.length ? 'every finding is answered' : 'it has no finding and nothing that passed'}.`);
  console.log(`Session ${sessionId}: ${items.filter((i) => !i.green).length} finding(s), and ${items.filter((i) => i.green).length} that passed.\n${orderText(model)}`);
  if (list) return console.log(`\n${items.map(A.itemText).join('\n')}\n\nAnswer one: orunmila answer ID right|false-alarm --session ${sessionId}`);
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  let waiting = null;
  rl.on('close', () => {
    closed = true;
    if (waiting) waiting(null);
  });
  const ask = (q) => new Promise((resolve) => {
    if (closed) return resolve(null);
    waiting = resolve;
    rl.question(q, resolve);
  });
  const n = await A.reviewWith({ items, ask, say: (l) => console.log(l), record: (item, answer) => A.addAnswer(home, { item, answer }) });
  rl.close();
  console.log(`\n${n} answer${n === 1 ? '' : 's'} kept in ${A.answersPath(home)}. Something Orunmila missed? orunmila answer missed "what it was". The score: orunmila score`);
}

function cmdAnswer() {
  const A = require('../src/answers');
  const home = eventlog.dataDir();
  const [, id, word] = args;
  const answer = { right: 'right', 'false-alarm': 'wrong', wrong: 'wrong' }[word];
  const missed = id === 'missed' && word && !word.startsWith('--');
  if (!missed && (!id || !answer)) return refuseAnswer('usage: orunmila answer ID right|false-alarm [--session ID], or orunmila answer missed "what it was" [--session ID] [--turn ID]');
  const why = notAPerson();
  if (why) return refuseAnswer(why);
  const sessionId = flag('session', null) || eventlog.latestSessionId();
  if (missed) A.addAnswer(home, { missed: word, sessionId, turn: flag('turn', null) });
  else {
    const item = sessionId && sessionItems(home, sessionId).find((i) => i.id === id);
    if (!item) return refuseAnswer(`no finding ${id} in session ${sessionId} (orunmila review --list --all --session ID)`);
    A.addAnswer(home, { item, answer });
  }
  console.log(`Kept in ${A.answersPath(home)}.`);
}

function cmdScore() {
  const { scoreOf, scoreText } = require('../src/answers/score');
  const { learn, orderText } = require('../src/answers/learn');
  const { answers, setAside, unread } = answersNow(eventlog.dataDir());
  const score = scoreOf(answers);
  const model = learn(answers);
  if (args.includes('--json')) return console.log(JSON.stringify({ ...score, set_aside: setAside, unread, order: { learned: model.learned, answers: model.answers, steps: model.steps } }, null, 2));
  console.log(scoreText(score, { setAside, unread, order: orderText(model) }));
}

/** 1.3.0 (src/promises): a promise given a day, and what came of it, beside the claim in every report. */
const promisesNow = () => {
  const P = require('../src/promises');
  const home = eventlog.dataDir();
  if (!fs.existsSync(P.promisesPath(home))) return { promises: [], unread: 0 };
  return P.readPromises(home, { events: eventlog.readAll() });
};
function withPromises(reports) {
  return require('../src/promises').beside(reports, promisesNow().promises);
}

function cmdPromises() {
  const P = require('../src/promises');
  const home = eventlog.dataDir();
  if (args.includes('--run')) {
    const rows = P.runDue(home, { events: eventlog.readAll() });
    if (!rows.length) return console.log('No promise has a check due.');
    for (const r of rows) console.log(`${r.id}  ${r.result === 'not_run' ? `not run: ${r.why}` : `${r.result} (exit ${r.exit})`}`);
    return;
  }
  const { promises, unread } = promisesNow();
  const sessionId = flag('session', null) || eventlog.latestSessionId();
  const set = new Set(promises.map((p) => p.id));
  const open = sessionId ? P.promisesOf({ sessionId, reports: listSessionReports(sessionId) }).filter((p) => !set.has(p.id)) : [];
  if (args.includes('--json')) return console.log(JSON.stringify({ promises: promises.map(({ path: _path, ...p }) => p), no_date_yet: open, unread }, null, 2));
  if (!promises.length && !open.length) return console.log(`No promise was given a date, and session ${sessionId || '(none)'} made none.`);
  for (const p of promises) console.log(`${p.id}  ${P.laterWords(p)}${p.why && p.state === 'due' ? ` (${p.why})` : ''}\n          "${p.words}"${p.check ? `\n          the check: ${p.check}` : p.state === 'due' ? `\n          Did it hold? orunmila promise ${p.id} held|broken` : ''}`);
  for (const p of open) console.log(`${p.id}  no date yet\n          "${p.text}"`);
  if (open.length) console.log(`\nGive one a day, and a command that would prove it wrong: orunmila promise ID --by YYYY-MM-DD --check "npm test" --session ${sessionId}`);
  if (unread) console.log(`\nNot read: ${unread} line(s) of ${P.promisesPath(home)}.`);
}

function cmdPromise() {
  const P = require('../src/promises');
  const home = eventlog.dataDir();
  const [, id, word] = args;
  const by = P.dayFrom(flag('by', null));
  const said = word === 'held' || word === 'broken' ? word : null;
  if (!id || (!said && !by)) return refuseAnswer('usage: orunmila promise ID --by YYYY-MM-DD [--check "command"] [--session ID], or orunmila promise ID held|broken');
  const why = notAPerson();
  if (why) return refuseAnswer(why);
  if (said) {
    if (!promisesNow().promises.some((p) => p.id === id)) return refuseAnswer(`no promise ${id} has a date (orunmila promises)`);
    P.settle(home, { id, result: said });
  } else {
    const sessionId = flag('session', null) || eventlog.latestSessionId();
    const known = promisesNow().promises.find((p) => p.id === id);
    const promise = (sessionId && P.promisesOf({ sessionId, reports: listSessionReports(sessionId) }).find((p) => p.id === id)) || (known && { ...known, text: known.words });
    if (!promise) return refuseAnswer(`no promise ${id} in session ${sessionId} (orunmila promises --session ID)`);
    const check = flag('check', null);
    P.setPromise(home, { promise, by, check, folder: process.cwd() });
    console.log(check ? `On ${by} Orunmila runs this in ${process.cwd()}, as you: ${check}\nThe intake runs it by itself where one is running; orunmila promises --run runs what is due.` : `On ${by} it is due, and waits for your word: orunmila promise ${id} held|broken`);
  }
  console.log(`Kept in ${P.promisesPath(home)}.`);
}

const COMMANDS = {
  promises: cmdPromises, // 1.3.0
  promise: cmdPromise,
  review: cmdReview, // 1.3.0
  answer: cmdAnswer,
  score: cmdScore,
  install: cmdInstall,
  uninstall: cmdUninstall, // R3-7
  update: cmdUpdate,
  replay: cmdReplay,
  judge: cmdJudge,
  intake: cmdIntake,
  agents: cmdAgents,
  laws: cmdLaws,
  stats: cmdStats,
  dashboard: cmdDashboard, // step 1.10 (note 14)
  status: cmdStatus,
  prune: cmdPrune,
  retention: cmdRetention,
  log: cmdLog,
  lenses: cmdLenses,
  report: cmdReport,
  html: cmdHtml,
  trail: cmdTrail,
  glove: cmdTrail, // alias: "the glove" is the user-facing name for the trail lens
  rescore: cmdRescore,
  archives: cmdArchives,
  json: cmdJson,
  feedback: cmdFeedback,
  'feedback-import': cmdFeedbackImport,
  demo: cmdDemo,
  watch: cmdWatch,
  'watch-fs': cmdWatchFs,
  'debug-transcript': cmdDebugTranscript,
  verify: cmdVerify,
  'leak-check': cmdLeakCheck,
  trailer: cmdTrailer,
};

// The installed version, one line, exit 0 (SECURITY.md asks a reporter to give it; OW2, LD151). `-v` and `version`
// too, as 0.2.4 on `main` reads them (issue 2).
// R3e-2 (CI on macOS, run 47121080354): neither ends with process.exit. On macOS a pipe takes stdout asynchronously, and
// process.exit drops what it has not taken: the help (8.5 KB) reached its reader without its last lines. The exit code is
// set, and the process ends once stdout has taken it all.
const HELP = cmd === '--help' || cmd === '-h' || cmd === 'help';
// HP1 (LD464; O, 2026-12-07: "why is orunmila install --help installing orunmila?"): a command followed by --help or -h
// prints its own lines of the usage and runs nothing, so it writes nothing. Before, every command ran: install --help
// installed, update --help asked the registry, watch --help watched. No command reads either flag itself.
const ASKS_HELP = Boolean(COMMANDS[cmd]) && args.slice(1).some((a) => a === '--help' || a === '-h');

/** HP1: the lines of the usage that start `  orunmila <name>`, each with the indented lines that continue it. */
function usageOf(usage, name) {
  const out = [];
  let on = false;
  for (const line of usage.split('\n')) {
    if (line.startsWith('  orunmila ')) on = line.slice('  orunmila '.length).split(' ')[0] === name;
    else if (!line.startsWith('   ')) on = false;
    if (on) out.push(line);
  }
  return `Usage:\n${out.join('\n')}\n\nNothing was run. Every command: orunmila --help. Every switch and limit: docs/GUIDE.md`;
}

if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
  console.log(require('../package.json').version);
} else if (!cmd || HELP || !COMMANDS[cmd] || ASKS_HELP) {
  // R3-8 (2026-12-02): asking for help is not an error. `--help`, `-h` and `help` print the usage and exit 0, as most
  // tools do; an unknown command prints it and exits 1.
  const USAGE = `orunmila - claim-vs-reality verification for AI coding agents
(a claim-reality gap is where what an agent claimed and what the record shows differ: what differs, not why)

Usage: orunmila <command> [options]

THREE LENSES, installed separately (orunmila lenses — which do I have?):

  The Stain Map      records + reports. Never refuses. Every agent with hooks (orunmila agents).
  The Closeout Gate  refuses a turn whose claims its evidence doesn't support.
                     claude-code and cursor. 2 of its 8 laws block; the rest advise.
  The Babaláwo       judges each session's record at its closeout. Never refuses. Off until you turn it on.

THREE WITNESSES: the Glove (the agent's own hooks), the Sentinel (a watcher on the disk) and Protocol (with the
intake: worktrees, a command's own folder, git's record of its refs, the programs left running).

Install
  orunmila install [--agent ID] [--global]        the Stain Map alone (default agent: claude-code)
  orunmila install --claude-version X.Y.Z | unknown
                                                  the Claude Code version, where claude is not on PATH: StopFailure,
                                                  Interrupt and the recorder's 26 events are written only for a
                                                  version that has them
  orunmila install --allow-older                  install over a home that runs a newer Orunmila (refused without it):
                                                  every project on the home moves back to this copy
  orunmila install --with-gate [--agent ID]       the Closeout Gate too, for claude-code or cursor (--with-laws is the original spelling)
  orunmila install ... --dry-run [--json]         what install would write and say, written nowhere (--json: each file's text
                                                  before and after); a flag install does not take is refused, nothing written
  orunmila install --gate-only                    add the Closeout Gate to an existing Stain Map install
  orunmila install --intake                       send the Stain Map's hook payloads to the intake too (claude-code; start
                                                  it first); StopFailure and Interrupt by the Claude Code version, as
                                                  above; the recorder is a separate hook, not sent
  orunmila install --with-judge | --without-judge  the Babaláwo on or off (from the intake's next start)
  orunmila install --with-updates | --without-updates  the daily update check on or off (a plain install turns it on; orunmila update by hand, always)
  orunmila install --registry URL | default      the registry the daily check asks (it never reads the environment's); default: npm's public one
  orunmila install --with-verify-runtime | --without-verify-runtime
                                                  each hook fingerprints Orunmila's runtime copy first, refusing a changed one (offered at install)
  orunmila install --with-watch-memory | --without-watch-memory
                                                  watch the agent's memory folder too (offered at install; off until you choose)
  orunmila install --with-follow-outside | --without-follow-outside
                                                  watch each folder outside the project the agent writes in (offered; off until you choose)
  orunmila install --with-follow-worktrees | --without-follow-worktrees
                                                  follow each git worktree the agent makes or enters, watched whole (on by default)
  orunmila install --with-command-stain | --without-command-stain
                                                  fingerprint a command's folder no watch covers, before and after (on by default)
  orunmila install --with-ref-stain | --without-ref-stain
                                                  read git's own reflogs, each move of a ref recorded (on by default)
  orunmila install --with-dye | --without-dye     record each program the agent starts and leaves running (on by default)
  orunmila uninstall [--agent ID] [--global]      take Orunmila's own hooks out of every agent's config here (or one agent's),
                                                  saying what it removed; every other hook and all recorded data kept
  orunmila lenses [--agent ID] [--global]         the three lenses side by side + which are installed right now
  orunmila agents                                 every agent Orunmila knows and its config location,
                                                  and whether each is supported or experimental
  orunmila --version                              the installed version
  orunmila --help                                 this text (exit 0)
  orunmila <command> --help                       that command's own lines of this text; it runs nothing (exit 0)

The Stain Map — read what the record shows
  orunmila trail [--session ID] [--out path] [--archive STAMP] [--no-redact-home]
                                                  THE REPORT: recorded trail (the glove) + lineage + stains
  orunmila trail --json [--facts-only] [--session ID] [--out path]
                                                  machine-readable trail, with worked_in (each folder the agent worked
                                                  in); --facts-only drops the inferred lineage layer and the folders
                                                  known only from a command's words
  orunmila trail --json --marks [--facts-only] [--session ID]
                                                  the same, from the intake's session log: the Glove, the
                                                  Sentinel and what Protocol found, each row by its source
                                                  (each trail exits 1 when the record is broken, as verify does;
                                                  what it finds never changes the exit code)
  orunmila report [--session ID] [--turn ID] [--archive STAMP]   terminal stain report (live, or a pinned snapshot)
  orunmila html [--session ID] [--out path] [--archive STAMP]    the same page as trail (report --verdicts --html replaces it; removed no sooner than 2.0.0)
  orunmila json [--session ID] [--turn ID] [--include claim_text] [--out path]
                                                  per-turn stain output (schema_version 1.0), to stdout or a file
  orunmila json --session ID --side-by-side       the same beside the odù log's (ORUNMILA_FEEDBACK_FROM_ODU=1: the odù log's alone)
  orunmila demo [--out path]                      sample report from a scripted session — no setup, for a first look
  orunmila watch [--root dir]                     live-tail new turn reports + run the filesystem sentinel; keep it running
                                                  in the project folder: its watch rows are what let a session read Clean
                                                  (ORUNMILA_WATCH_ROWS=0 writes none); a folder its watch missed is named
                                                  in its output and in those rows: the session then reads Unproven
  orunmila watch-fs [--root dir]                  run ONLY the filesystem sentinel (independent disk observer), with its rows

The Closeout Gate — read and tune what it enforces
  orunmila laws [--root dir]                      the laws in force + which layer each came from (4 = canon, 5 = yours)
  orunmila laws --check [--session ID] [--json]   replay those laws over a captured session, read-only
  orunmila laws --init [--project]                scaffold your own laws file (in Orunmila's home), or with
                                                  --project the project's .orunmila/laws.json, to commit
                                                  ORUNMILA_LAWS=off, in your own shell, disables the gate for one session

Your answers — how often Orunmila is right, by you
  orunmila review [--session ID] [--all]          asks you about each finding of a session, and a few things that passed:
                                                  right, or a false alarm; one letter each. Only a person can answer
  orunmila review --list [--json] [--session ID] [--all]   the same findings, listed; it writes nothing
  orunmila answer ID right|false-alarm [--session ID]      one answer
  orunmila answer missed "what" [--session ID] [--turn ID]  something Orunmila did not find
  orunmila score [--json]                         false blocks, false passes, what was missed, and each rule's share right,
                                                  with the answers behind each. Your answers also teach the order findings
                                                  are asked in; none is ever hidden (ORUNMILA_LEARN=0: a fixed order)

Promises — "the fix will hold", checked on a day
  orunmila promises [--session ID] [--json]       the promises given a day and what came of each, and a session's others
  orunmila promises --run                         run the checks that are due (the intake does it by itself, every hour)
  orunmila promise ID --by YYYY-MM-DD [--check "command"] [--session ID]
                                                  the day, and a command that would prove it wrong, run here as you on
                                                  that day; with none, you are asked. Only a person can set one
  orunmila promise ID held|broken                 your own word on it

All lenses
  orunmila status [--agent ID]                    which lenses are live, event log location, size, counts, and each
                                                  variable the hooks' starter did not use from a project's .claude settings;
                                                  hook payloads that never reached the intake, noted in the spool;
                                                  what Orunmila's home takes on disk, part by part, with a warning past
                                                  ORUNMILA_DISK_WARN_GB (10 unless set): it removes nothing; on Linux,
                                                  that nothing starts the intake again by itself. Exits 1 when a hook here
                                                  records nothing: a hook script that is not there, hooks that record to
                                                  another Orunmila home, a setting that switches hooks off, a sandbox or an
                                                  allowedHttpHookUrls list that drops the intake's HTTP hooks, or Claude
                                                  Code sessions here that stopped reaching Orunmila; a settings file here
                                                  that it cannot read; a hook on an event this Claude Code version does
                                                  not have, or the recorder on events it cannot record; and when a held
                                                  session's log was removed while the intake held it
  orunmila stats                                  cross-agent reliability scores, phantom rates, comparisons
  orunmila dashboard                              a page of the sessions in the event log whose turn reports hold a
                                                  claim, or a turn whose claims were not read, each opening its
                                                  report, at http://127.0.0.1:3773 (PORT=N for another port); this
                                                  machine only. The intake's session logs it does not list are
                                                  counted on it
  orunmila prune [--keep N]                       cap the log to the N most-recent sessions (explicit, never automatic)
  orunmila retention --keep-days N [--yes]        remove session logs older than N days, each whole (the log guard's copy
                                                  too) and recorded first
  orunmila log redact                             scrub known secret formats from everything already stored
  orunmila log delete [--yes]                     delete stored session data (lists it first; --yes to delete)
  orunmila leak-check [--root dir] [--path p]     search stored data and report files for this project's .env
                                                  values (names printed, never values; exit 1 if any found)
  orunmila rescore [--dry-run]                    re-reconcile every persisted report (originals archived, never deleted)
  orunmila archives                               list archived rescore snapshots, readable with --archive <stamp>
  orunmila feedback [--session ID] [--include claim_text]   write sanitized accuracy cases to a local drop folder
  orunmila feedback-import [--dir path] [--force]  copy the drop folder's cases into test/cases/precision/ under this
                                                  folder: run it in a clone of Orunmila, to add them to its corpus
  orunmila debug-transcript <path>                inspect why transcript parsing isn't matching your install
  orunmila verify <session-folder> [--json]       check a session log folder's hash chains, records and kept files
                                                  (the per-session logs the intake writes, in ~/.orunmila/sessions/)
  orunmila verify --updates                       check the update log (~/.orunmila/updates.jsonl): each update, chained
  orunmila update                                 bring the copy in ~/.orunmila up to npm's latest; switched only while
                                                  no session is held (this and the daily check are the only network calls: the package's name is sent);
                                                  a version not published by Orunmila's publisher (its npm provenance
                                                  names a GitHub Actions run of RevSheggs/orunmila) is refused undownloaded
  orunmila intake run|start|status|stop|keep      the intake server, one per machine (install --intake sends to it);
                                                  keep runs it and starts it again after a failed exit (a crash, a stop
                                                  by a signal)
  orunmila intake stop [--force]                  stop it, sending the stop token it wrote at its start (in its folder,
                                                  ~/.orunmila/intake); refused or unanswered: exit 1 and nothing more
                                                  sent, unless --force: then SIGTERM, which the record names as a stop
                                                  by a signal, not one with this run's token
  orunmila intake agent install|uninstall|status  keep the intake running at login: a launch agent on macOS, a script
                                                  in the Startup folder on Windows (it runs orunmila intake keep); none on Linux
  orunmila replay <session-folder> [--expect file] [--out file]
                                                  the Opon's settled groups for a session log, replayed
  orunmila judge --session ID [--rules file]      judge a session's odù log again; new verdicts supersede, old ones stay
  orunmila report --verdicts --session ID [--html FILE] [--json] [--no-redact-home]
                                                  the session report: top line (Unproven when the log does not show the
                                                  Sentinel watching, when the agent worked in a folder no watch covered,
                                                  when what the agent said as a turn ended was never read, or when the
                                                  judge had no record of the session to judge), the share of the agent's
                                                  edits inside the watched folders both the Glove and the Sentinel
                                                  recorded, each finding naming what the Glove and the
                                                  Sentinel saw, and Protocol, the intake's third witness,
                                                  where it found something
  orunmila trailer --session ID [--append FILE]   the session's verdict as git trailers for a commit message
                                                  (a convenience, not evidence: orunmila verify checks the record)

Docs: docs/START.md (new to Orunmila) · README.md (the way in) · docs/GUIDE.md (every lens, law, switch and limit) · known issues with status: https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md
`;
  console.log(ASKS_HELP ? usageOf(USAGE, cmd === 'glove' ? 'trail' : cmd) : USAGE);
  process.exitCode = cmd && !HELP && !ASKS_HELP ? 1 : 0;
} else {
  // NP (1.3.0): a redaction list that is there and cannot be read (src/render/redact.js), or a file of Orunmila's that is no
  // regular file, stops the command in one line that names it; any other error is Node's to print, with where it came from.
  const failed = (e) => {
    if (!e || (e.code !== 'EREDACT' && e.code !== 'ENOTREG')) throw e;
    console.error(`orunmila ${cmd}: ${e.message}`);
    process.exit(1);
  };
  try {
    const going = COMMANDS[cmd]();
    if (going && typeof going.then === 'function') going.then(undefined, failed);
  } catch (e) {
    failed(e);
  }
}
