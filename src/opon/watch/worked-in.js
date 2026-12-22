// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/worked-in.js: slice 2.1, "where the agent worked" (Protocol, way A; research/protocol-plan-2026-12-16/
 * slice-2.1-plan.md). Written against test/worked-in.js (WI1-WI9), which was seen red before it landed (18 Dec). It
 * sits beside proof.js, which calls it for the watch proof's `worked_in` (plan, "The watch side, read and placed");
 * the trail requires it from there.
 *
 * workedIn(events, { watchedAt, caseFolds }) -> [{ folder, known_by, inferred, unresolved, commands, writes, reads,
 *   mentions, first_at, last_at, watched }], in the order each folder is first met.
 *
 * The walk keeps a current folder, moved only by a recorded working folder (a `user_prompt`'s `cwd`, the recorder's
 * CwdChanged `hook_event`: its `fields.new_cwd`, else its row's `cwd`), so recorded facts lead:
 *   - a `file_write` counts on its own `cwd` (else the current folder);
 *   - a `file_read` counts on the current folder;
 *   - a `command_run` counts on the target of a leading change of folder in its first part (`cd`, `pushd`,
 *     PowerShell's `Set-Location` and `sl`, cmd's `cd /d`; `~` is the home folder), resolved against the current
 *     folder, else on the current folder (a change that names no folder, as `cd`, `cd -` or `cd && make`, or a relative
 *     one before any recorded folder, names none); the words never move the current folder (a recorded change does);
 *   - each other absolute path in a command's words adds its folder as a mention (`path_in_command`), counted in
 *     `mentions` only: naming a path is not working there. Where the current folder is a Windows one, a cmd switch
 *     (`/s`, `/A:D`) is not a path.
 * `known_by` lists how a folder is known (`cwd` recorded; `cd` and `path_in_command` inferred from text); `inferred` is
 * true when no recording names it. A command's words are split on whitespace and the separators (&&, ||, ;, |, &, a new
 * line) outside quotes; a quoted run, and a backslash before a space outside a Windows path, stay in their word; other
 * shell quoting is not read (`tokens`). Where the current folder is a Windows one, Git Bash's `/c/x` is `C:\x`. A target
 * that exists is resolved to its real path; one that does not is resolved against the current folder, read through its
 * nearest folder that exists (its real path, the rest kept), and marked `unresolved`; a closing separator is dropped.
 * The path style (Windows or POSIX) is read from the folder itself, never from the machine. `watched`: with `watchedAt(folder, ts)`, true when it holds at every time the
 * agent ran a command or wrote there (a folder with neither: at every time counted there); null when no watch was read.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const isWin = (p) => typeof p === 'string' && (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\'));
const isAbs = (p) => typeof p === 'string' && (isWin(p) || p.startsWith('/'));
const lib = (p) => (isWin(p) ? path.win32 : path.posix);

/** A word that has begun as a Windows path (a drive, or a share): its backslashes are separators, never escapes. */
const winWord = (w) => /^[A-Za-z]:([\\/]|$)/.test(w) || w.startsWith('\\\\');

/**
 * A command's words and list operators (&&, ||, ;, |, a lone &, a new line), on whitespace and operators outside quotes.
 * Read: a quoted run ('…' or "…") stays in its word, its quotes dropped (S1, Fable's check of 2.1: `cd "/x/My Project"`
 * read as /x/My); a backslash before a space stays in its word as that space, except in a word begun as a Windows path,
 * where it is a separator (S1 of the fix round's check: `cd C:\x\ && y` read `C:\x ` with the space); a backslash at a
 * line's end continues the line. Not read: other shell quoting (a quote escaped inside quotes, $'…', expansions).
 */
function tokens(command) {
  const s = String(command || '');
  const out = [];
  let cur = '';
  let has = false;
  let quote = null;
  const end = () => {
    if (has) out.push({ word: cur });
    cur = '';
    has = false;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      continue;
    }
    if (c === '\\' && (s[i + 1] === '\n' || (s[i + 1] === '\r' && s[i + 2] === '\n'))) {
      i += s[i + 1] === '\n' ? 1 : 2; // a continued line is one line
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (c === '\\' && /\s/.test(s[i + 1] || '') && !winWord(cur)) {
      cur += s[++i];
      has = true;
    } else if (c === '\n') {
      end();
      out.push({ op: '\n' });
    } else if (/\s/.test(c)) end();
    else if (s.startsWith('&&', i) || s.startsWith('||', i)) {
      end();
      out.push({ op: s.slice(i, i + 2) });
      i++;
    } else if (c === ';' || c === '|' || c === '&') {
      end();
      out.push({ op: c });
    } else {
      cur += c;
      has = true;
    }
  }
  end();
  return out;
}

/** A command's words, as `tokens` splits them, operators left out. */
const words = (command) => tokens(command).filter((t) => 'word' in t).map((t) => t.word);

/** A command's first part: its words before the first list operator (&&, ||, ;, |, &, a new line) outside quotes. */
function firstPart(command) {
  const t = tokens(command);
  const at = t.findIndex((x) => 'op' in x);
  return (at < 0 ? t : t.slice(0, at)).map((x) => x.word);
}

/**
 * The folder a command's leading change of folder names (as written), or null. Only the command's first part is read,
 * so `cd && make` names none (the docs sweep, 18 Dec: it took `make` for a folder); `cd -` names none.
 */
function leadingTarget(command) {
  const w = firstPart(command);
  const verb = (w[0] || '').toLowerCase();
  if (verb === 'cd' && (w[1] || '').toLowerCase() === '/d') return w[2] || null; // cmd's cd /d
  if (['cd', 'pushd', 'set-location', 'sl'].includes(verb)) return w[1] && !w[1].startsWith('-') ? w[1] : w[2] || null;
  return null;
}

function realOf(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/**
 * S3 (Fable's check of the 2.1 fix round): where the current folder is a Windows one, Git Bash's `/c/x` (the shell
 * Claude Code runs commands in on Windows) is `C:\x`, and `/c` the drive's root. Elsewhere a path is kept as it is.
 */
function gitBash(base, p) {
  if (!isWin(base) || typeof p !== 'string') return p;
  const m = /^\/([A-Za-z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:\\${(m[2] || '').slice(1).replace(/\//g, '\\')}` : p;
}

/** A path without its closing separators (not its root's): `C:\x\` and `/x/` name C:\x and /x. */
function trimEnd(L, p) {
  const top = L.parse(p).root;
  const sep = L === path.win32 ? /[\\/]$/ : /\/$/;
  let r = p;
  while (r.length > top.length && sep.test(r)) r = r.slice(0, -1);
  return r;
}

/**
 * A folder named in words, resolved against `base`: its real path when it exists, else as resolved, unresolved. `~` is
 * the home folder of the machine reading the record (Orunmila reads the record where it was written). A relative name
 * with no recorded folder to resolve it against names no folder: null (the docs sweep, 18 Dec: it gave one under /).
 */
function resolveFolder(base, given) {
  const target = gitBash(base, /^~([\\/]|$)/.test(given) ? path.join(os.homedir(), given.slice(1)) : given);
  if (!isAbs(target) && !isAbs(base)) return null;
  const L = isAbs(target) ? lib(target) : lib(base || '/');
  const abs = trimEnd(L, isAbs(target) ? L.normalize(target) : L.resolve(base || L.sep, target));
  const real = realOf(abs);
  return real ? { folder: real, unresolved: false } : { folder: realDeep(L, abs), unresolved: true };
}

/**
 * S3 (Fable's check of 2.1): a folder that is not there, read through its nearest folder that is (its real path), with
 * the rest kept: a link in its path (macOS's /tmp is /private/tmp) then reads as the folder the watch knows. A real path
 * of the other style is never used: on Windows, `/` resolves to the drive (C:\), and `/made/up` would read C:\/made/up.
 * `resolve` is the real-path lookup, given by a test (WI35) so that case runs on every system.
 */
function realDeep(L, abs, resolve = realOf) {
  const tail = [];
  let at = abs;
  while (L.dirname(at) !== at) {
    tail.unshift(L.basename(at));
    at = L.dirname(at);
    const real = resolve(at);
    if (real && isWin(real) === isWin(abs)) return L.join(real, ...tail);
  }
  return abs;
}

/** A cmd switch (`/s`, `/b`, `/A:D`): where the current folder is a Windows one, such a word names no path. */
const SWITCH = /^\/[A-Za-z?]+(:[A-Za-z-]*)?$/;

/** The folder of an absolute path named in words: itself when it is a folder that exists, else its parent. */
function folderOfMention(p) {
  const real = realOf(p);
  if (real) {
    try {
      if (fs.statSync(real).isDirectory()) return real;
    } catch {
      /* gone between the two calls: its parent */
    }
  }
  return lib(p).dirname(lib(p).normalize(p));
}

function workedIn(events, { watchedAt = null, caseFolds = false } = {}) {
  const byKey = new Map();
  const key = (f) => (caseFolds ? f.toLowerCase() : f);
  const touch = (folder, how, ts, extra = {}) => {
    const k = key(folder);
    let e = byKey.get(k);
    if (!e) {
      e = { folder, known_by: [], inferred: true, unresolved: false, commands: 0, writes: 0, reads: 0, mentions: 0, first_at: ts || null, last_at: ts || null, times: [], work: [] };
      byKey.set(k, e);
    }
    if (!e.known_by.includes(how)) e.known_by.push(how);
    if (how === 'cwd') e.inferred = false;
    if (extra.unresolved && !e.known_by.includes('cwd')) e.unresolved = true; // no recording names it (WI29)
    if (how === 'cwd' && e.unresolved) e.unresolved = false; // a recording names it: it was there
    if (ts && (!e.first_at || ts < e.first_at)) e.first_at = ts;
    if (ts && (!e.last_at || ts > e.last_at)) e.last_at = ts;
    if (ts && how !== 'path_in_command') e.times.push(ts);
    if (ts && extra.work) e.work.push(ts); // a command or a write: the times `watched` is judged at
    return e;
  };

  let current = null;
  for (const ev of events || []) {
    if (!ev || typeof ev !== 'object') continue;
    // The recorder's folder change names where it went in its fields (new_cwd); its row's own cwd may be the folder it
    // left (the docs sweep, 18 Dec). Read as a real path when it is there, as the row's cwd is.
    const change = ev.type === 'hook_event' && ev.hook === 'CwdChanged';
    const to = change && ev.fields && isAbs(ev.fields.new_cwd) ? realOf(ev.fields.new_cwd) || ev.fields.new_cwd : ev.cwd;
    if ((ev.type === 'user_prompt' || change) && isAbs(to)) {
      current = to;
      touch(current, 'cwd', ev.ts);
      continue;
    }
    if (ev.type === 'file_write') {
      const at = isAbs(ev.cwd) ? ev.cwd : current;
      if (at) touch(at, 'cwd', ev.ts, { work: true }).writes += 1;
      continue;
    }
    if (ev.type === 'file_read') {
      if (current) touch(current, 'cwd', ev.ts).reads += 1;
      continue;
    }
    if (ev.type !== 'command_run' || ev.background_end === true) continue; // BG (1.3.0): a command's end is not a second one
    const target = leadingTarget(ev.command);
    const r = target ? resolveFolder(current, target) : null;
    if (r) {
      touch(r.folder, 'cd', ev.ts, { unresolved: r.unresolved, work: true }).commands += 1;
    } else if (current) {
      touch(current, 'cwd', ev.ts, { work: true }).commands += 1;
    }
    for (const w of words(ev.command)) {
      if (w === target || !isAbs(w)) continue;
      if (isWin(current) && SWITCH.test(w)) continue; // cmd's `dir /s /b`: switches, not paths (N2, WI30)
      touch(folderOfMention(gitBash(current, w)), 'path_in_command', ev.ts).mentions += 1; // S3: /c/x is C:\x there
    }
  }

  return [...byKey.values()].map((e) => {
    const { times, work, ...out } = e;
    // Judged at the times the agent ran a command or wrote there (what lowers Clean); a folder with neither, at the times
    // counted there (the docs sweep, 18 Dec: a prompt sent before the watch's first row lowered a watched folder).
    const at = work.length ? work : times.length ? times : [out.first_at];
    out.watched = typeof watchedAt === 'function' ? at.every((t) => watchedAt(out.folder, t) === true) : null;
    return out;
  });
}

/** The folders the agent worked in (a command or a write) that no watch covered: the watch proof's `worked_unwatched`. */
const workedUnwatched = (list) => (list || []).filter((e) => e.watched === false && e.commands + e.writes > 0).map((e) => e.folder);

/** On by default (O, 9 Dec: every witness on by default); ORUNMILA_WORKED_IN=0 turns it off. */
const workedInOn = (env = process.env) => env.ORUNMILA_WORKED_IN !== '0';

// resolveFolder: step 2.2's router names the folder a command runs in as this walk does (src/opon/intake/router.js).
module.exports = { workedIn, workedUnwatched, workedInOn, leadingTarget, resolveFolder, words, realDeep };
