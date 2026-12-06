// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/claude-events.js — which Claude Code hook events a version has, and how `install` and `status` learn the
 * version (hook round 1.2.0, S4; D-INST, D-VER). Claude Code checks a settings file's hook map against its own list of
 * events, and a name outside the list is an error (its SDK validates the map as a record over that list), so an event
 * is written only for a version known to have it. No hook payload carries the version.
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

const lacksEvent = (version, event) => Boolean(version && FLOORS[event] && !atLeast(version, FLOORS[event]));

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
    const opts = { env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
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

module.exports = { FLOORS, GATED, parseVersion, atLeast, gatedFor, lacksEvent, findClaudeVersion };
