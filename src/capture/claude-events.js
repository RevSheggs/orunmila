// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/claude-events.js — which Claude Code hook events a version has, and how `install` and `status` learn the
 * version (hook round 1.2.0, S4; D-INST, D-VER). Claude Code checks a settings file's hook map against its own list of
 * events: a name outside the list is a settings warning, that entry skipped and the rest of the file kept (the settings
 * docs, "Fix a broken settings file"; F4, Fable's D10), and its SDK types the map as a record over that list. So an
 * event is written only for a version known to have it. No hook payload carries the version.
 *
 *   FLOORS                  the first Claude Code with each event Orunmila writes that not every version has, from its
 *                           SDK packages (each package's own HOOK_EVENTS list and the Claude Code version it carries)
 *   GATED                   the events written only for a version at or past its floor: StopFailure and Interrupt.
 *                           PostToolUseFailure is written at every install, as before 1.2.0; status names it for an
 *                           older version
 *   parseVersion(text)      the leading x.y.z of `claude --version`'s output, or null
 *   atLeast(v, floor)       each part compared as a number
 *   gatedFor(version)       -> { known, wire, lacks }: the gated events this version has, and those it lacks
 *   lacksEvent(version, ev) true when a known version is before ev's floor
 *   findClaudeVersion({ given, env, platform, timeoutMs })
 *                           -> { version, from, words, reason?, error? }: `given` (install's --claude-version: a version, or
 *                           `unknown`; anything else is an error), else env.ORUNMILA_CLAUDE_VERSION (the same; tests pin
 *                           it), else `claude --version` from env.PATH. Never throws: a failure is version null and words
 *                           saying why, and for `claude --version` a reason: none-on-path, timeout, failed, exit (on Windows
 *                           also a claude missing from PATH, as cmd.exe exits 1), no-version.
 *
 * Every OS: on Windows `claude --version` runs through cmd.exe (shell, a fixed string), which finds claude.exe (the
 * native installer) or claude.cmd (npm's shim); Node will not start a .cmd without a shell. Elsewhere it runs directly.
 */

const { spawnSync } = require('child_process');

const FLOORS = { PostToolUseFailure: '2.0.56', StopFailure: '2.1.78', Interrupt: '2.1.335' };
const GATED = ['StopFailure', 'Interrupt'];

function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const m = /^\s*(\d+)\.(\d+)\.(\d+)(?![.\d])/.exec(text);
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : null;
}

function atLeast(v, floor) {
  const a = v.split('.').map(Number);
  const b = floor.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

function gatedFor(version) {
  if (!version) return { known: false, wire: [], lacks: [] };
  return { known: true, wire: GATED.filter((e) => atLeast(version, FLOORS[e])), lacks: GATED.filter((e) => !atLeast(version, FLOORS[e])) };
}

/** HL (1.3.0): whether this version tells a hook of each instruction file it loads; `install --intake` sends it to the intake then. */
const LOADS = 'InstructionsLoaded';
const tellsLoads = (version) => Boolean(version) && atLeast(version, EVENT_FIRST[LOADS]);
const lacksEvent = (version, event) => Boolean(version && FLOORS[event] && !atLeast(version, FLOORS[event]));

/**
 * E1 (1.2.0, all 34 hooks; LD437-LD440). The hooks reference page lists 34 events. Six are wired as before
 * (UserPromptSubmit, PreToolUse, PostToolUse, PostToolUseFailure, Stop, StopFailure); two are never wired (NOT_WIRED);
 * the other 26 go to the recorder (src/capture/claude-code/record-event.js), written with `async: true`, so they never
 * slow or steer the agent.
 *
 *   EVENT_FIRST         the first Claude Code with each recorded event, from the SDK packages' own event lists
 *                       (research floors.json); null: in the oldest SDK package (0.0.4), so every version has it
 *   ASYNC_FLOOR         the first Claude Code whose SDK declares a command hook's `async` (0.2.64's Settings type;
 *                       earlier packages declare no settings at all, so before it the field is not known to be read)
 *   RECORDED            the 26, in the reference page's order
 *   NOT_WIRED           event -> why Orunmila never hooks it
 *   recordedFor(v)      -> { known, wire, lacks }: those this version gets (at or past both floors), those it does not
 *   recorderAddWords(v) how a plain install would add the recorder for v (none before ASYNC_FLOOR; a version needed)
 *   matcherFor(event)   '*', or null for FileChanged, whose matcher names files Claude Code starts watching (an omitted
 *                       one "adds nothing to the watch list")
 */
const EVENT_FIRST = {
  SessionStart: null,
  Setup: '2.1.10',
  UserPromptExpansion: '2.1.116',
  PreSkillShellCommand: '2.1.332',
  PermissionRequest: '2.0.45',
  PermissionDenied: '2.1.89',
  PostToolBatch: '2.1.118',
  Notification: null,
  MessageDisplay: '2.1.152',
  SubagentStart: '2.0.43',
  SubagentStop: null,
  TaskCreated: '2.1.84',
  TaskCompleted: '2.1.33',
  TeammateIdle: '2.1.33',
  InstructionsLoaded: '2.1.64',
  ConfigChange: '2.1.48',
  CwdChanged: '2.1.83',
  DirectoryAdded: '2.1.219',
  FileChanged: '2.1.83',
  PreCompact: null,
  PostCompact: '2.1.76',
  PreModelSwitch: '2.1.251',
  PostModelSwitch: '2.1.251',
  Elicitation: '2.1.63',
  ElicitationResult: '2.1.63',
  SessionEnd: null,
};
const ASYNC_FLOOR = '2.1.64';
const RECORDED = Object.keys(EVENT_FIRST);
// HR7 (LD463): the recorded events written in the foreground, each with why. A print-mode `/compact` exits about 0.8 s
// after PostCompact, before a background hook writes its row (lost in 2 runs of 2; kept in the foreground, 1 of 1).
// PostCompact has no decision control, so in the foreground it still cannot steer the agent. It holds Claude Code once per
// compaction for one recorder run: 30-37 ms in 6 runs on macOS, the recorder alone, the starter's own start not included.
const FOREGROUND = Object.freeze({ PostCompact: 'Claude Code can exit right after it (a print-mode /compact does), before a hook in the background has written its row' });
const asyncFor = (event) => !(event in FOREGROUND);
const WORKTREE_WHY = "a hook there replaces Claude Code's own worktree handling (the hooks reference), so an observer would break --worktree and ExitWorktree; a move is still seen by CwdChanged, SessionStart, the Sentinel and Protocol";
const NOT_WIRED = { WorktreeCreate: WORKTREE_WHY, WorktreeRemove: WORKTREE_WHY };

function recordedFor(version) {
  if (!version) return { known: false, wire: [], lacks: [] };
  const has = (e) => atLeast(version, ASYNC_FLOOR) && (!EVENT_FIRST[e] || atLeast(version, EVENT_FIRST[e]));
  return { known: true, wire: RECORDED.filter(has), lacks: RECORDED.filter((e) => !has(e)) };
}

/**
 * F9 (Fable's round 3, defect 1): how a plain install would add the recorder, for this version. "Adds it" is said only
 * where it would: a plain install writes the recorder for a known version alone, and none before ASYNC_FLOOR (every
 * version from it has the events no floor names, so `wire` is empty only before it).
 */
function recorderAddWords(version) {
  const all = RECORDED.length;
  if (!version) return 'orunmila install --claude-version X.Y.Z adds it (a plain install writes it only for a Claude Code version it knows)';
  const n = recordedFor(version).wire.length;
  if (!n) return `Claude Code ${version} can record none of them (the recorder needs ${ASYNC_FLOOR} or later): update Claude Code, then orunmila install adds it`;
  return `orunmila install adds it (${n === all ? `all ${all}` : `${n} of the ${all}`} for Claude Code ${version})`;
}

const matcherFor = (event) => (event === 'FileChanged' ? null : '*');

/** A stated version: x.y.z, or `unknown`; else null. */
function stated(value) {
  if (value === 'unknown') return { version: null };
  const v = parseVersion(value);
  return v && v === String(value).trim() ? { version: v } : null;
}

function findClaudeVersion({ given, env = process.env, platform = process.platform, timeoutMs = 5000 } = {}) {
  if (given !== undefined && given !== null) {
    const s = stated(given);
    if (!s) return { version: null, from: 'flag', words: `--claude-version ${JSON.stringify(given)} is not a version`, error: `--claude-version takes a version such as 2.1.336, or unknown; not ${JSON.stringify(given)}` };
    return { version: s.version, from: 'flag', words: s.version ? `${s.version} (--claude-version)` : 'unknown (--claude-version unknown)' };
  }
  const pinned = env.ORUNMILA_CLAUDE_VERSION;
  if (pinned !== undefined && pinned !== '') {
    const s = stated(pinned);
    if (!s) return { version: null, from: 'environment', words: `unknown (ORUNMILA_CLAUDE_VERSION=${JSON.stringify(pinned)} is not a version)` };
    return { version: s.version, from: 'environment', words: s.version ? `${s.version} (ORUNMILA_CLAUDE_VERSION)` : 'unknown (ORUNMILA_CLAUDE_VERSION=unknown)' };
  }
  let r;
  try {
    // GSF3: cmd.exe looks for a program where the caller stands (the project) before PATH; this variable tells it not to
    const opts = { env: platform === 'win32' ? { ...env, NoDefaultCurrentDirectoryInExePath: '1' } : env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
    r = platform === 'win32' ? spawnSync('claude --version', { ...opts, shell: true }) : spawnSync('claude', ['--version'], opts);
  } catch (e) {
    r = { error: e };
  }
  const from = 'claude --version';
  if (r.error && r.error.code === 'ENOENT') return { version: null, from, reason: 'none-on-path', words: 'unknown (no claude on PATH)' };
  if (r.error && r.error.code === 'ETIMEDOUT') return { version: null, from, reason: 'timeout', words: `unknown (claude --version gave no answer within ${timeoutMs / 1000} s)` };
  if (r.error) return { version: null, from, reason: 'failed', words: `unknown (claude --version could not run: ${r.error.code || r.error.message})` };
  if (r.status !== 0) return { version: null, from, reason: 'exit', words: `unknown (claude --version exited ${r.status === null ? `on ${r.signal}` : r.status}; on Windows this is also how a claude missing from PATH shows)` };
  const v = parseVersion(r.stdout);
  return v ? { version: v, from, words: `${v} (claude --version)` } : { version: null, from, reason: 'no-version', words: 'unknown (claude --version printed no version)' };
}

module.exports = { LOADS, tellsLoads, FLOORS, GATED, parseVersion, atLeast, gatedFor, lacksEvent, findClaudeVersion, EVENT_FIRST, ASYNC_FLOOR, RECORDED, FOREGROUND, asyncFor, NOT_WIRED, recordedFor, recorderAddWords, matcherFor };
