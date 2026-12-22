// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/claude-code/settings-scopes.js — step 1.7 of the 2026-12-16 plan ("never silently absent"): the Claude
 * Code settings files that apply to a folder, in Claude Code's order ("Settings precedence, highest first: managed
 * settings, command line, project local, shared project, user", its settings page, read 2026-12-16), and what they say
 * about the hooks' way to Orunmila's intake.
 *
 *   scopesFor({ cwd, home, env, platform, global, managedRoot }) -> [{ scope, file }]
 *     managed (its file, then each `managed-settings.d/*.json` in name order), this folder's
 *     `.claude/settings.local.json` and `.claude/settings.json`, then the user's `settings.json` in CLAUDE_CONFIG_DIR,
 *     else `~/.claude` (the settings page: "Claude Code then stores your settings ... there instead"). `global`: managed
 *     and the user's. The command line (`--settings`) is not a file here and is not read; nor are macOS's managed
 *     preferences or Windows' registry policy. `managedRoot` replaces the OS's managed folder (tests).
 *   readScopes(scopes) -> [{ scope, file, settings, unreadable }]: settings null where the file is not there or is not
 *     a JSON object (`unreadable` true for one that is there and is not).
 *   sandboxOf(read, { platform, port }) -> { on, file, allowsIntake, allowFile, why }
 *     on: `sandbox.enabled` as the first file by precedence that sets it to true or false says (default false). Never
 *     on native Windows ("Bash sandboxing runs on macOS, Linux, and WSL2", the sandboxing page). allowsIntake: an
 *     entry of `sandbox.network.allowedDomains`, in any file (the lists merge), that is `127.0.0.1` or
 *     `127.0.0.1:<port>`. Under the sandbox, Claude Code drops an HTTP hook to a host not on that list, with nothing
 *     said (five real sessions, Claude Code 2.1.341, macOS, 2026-12-16; LD528); command hooks run outside it.
 *     unread (F6, Fable's 1.2.1 check): the entries Orunmila does not read that may let the intake through, `localhost`
 *     (with or without a port) and any with a `*`, so a drop is never said as a fact where one of them may allow it.
 *   hooksOffOf(read) -> { disabledBy, managedOnlyBy }; httpHookUrlsOf(read) -> null | { patterns, files };
 *   urlAllowed(url, patterns): the settings that switch Orunmila's hooks off, or drop its HTTP hooks (slice d, LD529).
 */

const fs = require('fs');
const path = require('path');
const { readFileNow } = require('../../store/no-wait');

const MANAGED = {
  darwin: '/Library/Application Support/ClaudeCode',
  linux: '/etc/claude-code',
  win32: 'C:\\Program Files\\ClaudeCode',
};
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function managedFiles(platform, managedRoot) {
  const dir = managedRoot || MANAGED[platform] || MANAGED.linux;
  // W121 (the 1.2.1 CI run on Windows): each platform's managed folder joined by its own rules, whatever the host's.
  const join = managedRoot ? path.join : platform === 'win32' ? path.win32.join : path.posix.join;
  const files = [join(dir, 'managed-settings.json')];
  let names = [];
  try {
    names = fs.readdirSync(join(dir, 'managed-settings.d')).filter((n) => n.endsWith('.json')).sort();
  } catch {
    /* no drop-in folder */
  }
  for (const n of names) files.push(join(dir, 'managed-settings.d', n));
  return files;
}

function scopesFor({ cwd = process.cwd(), home = require('os').homedir(), env = process.env, platform = process.platform, global = false, managedRoot = null } = {}) {
  const user = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
  const out = managedFiles(platform, managedRoot).map((file) => ({ scope: 'managed', file }));
  if (!global) {
    out.push({ scope: 'local', file: path.join(cwd, '.claude', 'settings.local.json') });
    out.push({ scope: 'project', file: path.join(cwd, '.claude', 'settings.json') });
  }
  out.push({ scope: 'user', file: user });
  return out;
}

function readScopes(scopes) {
  return scopes.map(({ scope, file }) => {
    let text;
    try {
      text = readFileNow(file, 'utf8');
    } catch (e) {
      return { scope, file, settings: null, unreadable: e.code !== 'ENOENT' && e.code !== 'ENOTDIR' }; // NP: there, and not to be read (no permission, a pipe)
    }
    try {
      const v = JSON.parse(text);
      return isObject(v) ? { scope, file, settings: v, unreadable: false } : { scope, file, settings: null, unreadable: true };
    } catch {
      return { scope, file, settings: null, unreadable: true };
    }
  });
}

function sandboxOf(read, { platform = process.platform, port } = {}) {
  let on = false;
  let file = null;
  for (const r of read) {
    const sb = r.settings && isObject(r.settings.sandbox) ? r.settings.sandbox : null;
    if (sb && typeof sb.enabled === 'boolean') {
      on = sb.enabled;
      file = r.file;
      break;
    }
  }
  const hosts = new Set(['127.0.0.1', ...(port === undefined ? [] : [`127.0.0.1:${port}`])]);
  let allowFile = null;
  const unread = [];
  for (const r of read) {
    const sb = r.settings && isObject(r.settings.sandbox) ? r.settings.sandbox : null;
    const list = sb && isObject(sb.network) && Array.isArray(sb.network.allowedDomains) ? sb.network.allowedDomains : [];
    for (const d of list) if (typeof d === 'string' && (d.includes('*') || d.trim().toLowerCase().split(':')[0] === 'localhost') && !unread.includes(d)) unread.push(d);
    if (allowFile === null && list.some((d) => typeof d === 'string' && hosts.has(d.trim()))) allowFile = r.file;
  }
  if (on && platform === 'win32') return { on: false, file, allowsIntake: allowFile !== null, allowFile, unread, why: 'native Windows has no Bash sandbox' };
  return { on, file, allowsIntake: allowFile !== null, allowFile, unread, why: null };
}

/**
 * Slice d (LD529): the settings that switch Orunmila's hooks off (it writes them to a folder's or the user's file, never
 * a managed one). disabledBy: the file that makes `disableAllHooks` true, as the first file by precedence that sets it to
 * true or false says (a real session ran no hook with true in the project's file, and ran both with false in the local
 * one). managedOnlyBy: the managed file that makes `allowManagedHooksOnly` true ("Managed" scope; "Everything else is
 * blocked: user, project, and local hooks", the settings reference); set elsewhere, it does nothing.
 */
function hooksOffOf(read) {
  const first = (key, scopes) => read.find((r) => scopes(r.scope) && r.settings && typeof r.settings[key] === 'boolean');
  const d = first('disableAllHooks', () => true);
  const m = first('allowManagedHooksOnly', (s) => s === 'managed');
  return { disabledBy: d && d.settings.disableAllHooks ? d.file : null, managedOnlyBy: m && m.settings.allowManagedHooksOnly ? m.file : null };
}

/**
 * Slice d: `allowedHttpHookUrls` ("Any file. Arrays merge across settings files."; default "unset, so any URL is
 * allowed"): null where no file sets a list, else every string pattern and the files that set one.
 */
function httpHookUrlsOf(read) {
  const set = read.filter((r) => r.settings && Array.isArray(r.settings.allowedHttpHookUrls));
  if (!set.length) return null;
  return { patterns: set.flatMap((r) => r.settings.allowedHttpHookUrls.filter((p) => typeof p === 'string')), files: set.map((r) => r.file) };
}

/**
 * Slice d: whether a hook's URL matches a pattern, as eleven real sessions showed it (Claude Code 2.1.341, macOS): `*`
 * is any run of characters, none too, across `:` and `/`; the whole URL must match (`.../hook` let no `.../hook/x`
 * through); the scheme and host compare without case (`HTTP://` matched; the docs: "Hostname matching is
 * case-insensitive"), the path with case (`/HOOK/` dropped `/hook/`). An empty list lets none through.
 */
function urlAllowed(url, patterns) {
  const fold = (s) => {
    const i = s.indexOf('://');
    const end = i === -1 ? -1 : s.indexOf('/', i + 3);
    return end === -1 ? s.toLowerCase() : s.slice(0, end).toLowerCase() + s.slice(end);
  };
  const u = fold(url);
  return patterns.some((p) => new RegExp(`^${fold(p).split('*').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(u));
}

module.exports = { scopesFor, readScopes, sandboxOf, managedFiles, MANAGED, hooksOffOf, httpHookUrlsOf, urlAllowed };
