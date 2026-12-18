// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/worktrees.js: Protocol 1.3.0, step 2.2 (worktree stain; research/protocol-plan-2026-12-16/
 * slice-2.2-plan.md, "What the slice builds" 3 and 5). Git's own list of a repository's worktrees, read from the files
 * git keeps, with no git program started: a defender trusts only the record it keeps itself (O, 14 Dec). Written
 * against test/worktree-stain.js WT6-WT9, seen red first (18 Dec).
 *
 *   commonDirOf(folder, { io, home }) -> { common, top } | null
 *     Walks up from `folder` to the first `.git`, stopping below `home` and at the file system's root. A `.git` folder is
 *     the common folder; a `.git` file (a linked worktree) is one `gitdir: <admin>` line, and the common folder is that
 *     admin folder's `commondir`. `top` is the folder holding the `.git`.
 *   listWorktrees(common, { io, caseFolds }) -> [{ name, folder, state: 'live' | 'gone' }], by name
 *     Each entry of `<common>/worktrees/` (at most 1,000): its `gitdir` names the worktree's `.git` file. Kept as live only
 *     when that `.git` file names the same entry back (the two-way check); gone when its folder is not there.
 *   followVerdict(folder, { project, followed, exclusions, refused, tooBroad, style, caseFolds }) -> { follow, why, refusal }
 *     Whether a worktree is followed: never past step 1.1's refusals (`refused`, root-guard.js) or the router's too broad
 *     (`tooBroad`); not inside the project, which its own watch covers, unless under a folder skipped by design; not
 *     inside a tree already followed. `why`: 'refused' (with `refusal`), 'too_broad', 'inside_project', 'inside_followed'.
 *
 * Every file read is untrusted content: at most 4 KiB, one line, or it is not read. The path style (Windows or POSIX)
 * is read from the path itself, never from the machine, so a test reads Windows forms on every OS. `io` is the file
 * reader (`read(p, max)`, `list(p)`, `kind(p)`, `real(p)`); by default the file system's.
 */

const fs = require('fs');
const path = require('path');
const { isIgnored } = require('../../capture/fs-sentinel/ignore');
const { readRegular } = require('./regular-file');

const MAX_FILE = 4096;
const MAX_ENTRIES = 1000;

const isWin = (p) => typeof p === 'string' && (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\'));
const lib = (p) => (isWin(p) ? path.win32 : path.posix);

const fileIo = {
  // Opened first and judged on that descriptor (regular-file.js): a file swapped for a FIFO after a check never holds the
  // intake (Fable's cold check, 18 Dec, finding 1).
  read(p, max) {
    const b = readRegular(p, max);
    return b === null ? null : b.toString('utf8');
  },
  list(p) {
    try {
      return fs.readdirSync(p);
    } catch {
      return null;
    }
  },
  kind(p) {
    try {
      const st = fs.statSync(p);
      return st.isFile() ? 'file' : st.isDirectory() ? 'dir' : null;
    } catch {
      return null;
    }
  },
  real(p) {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return null;
    }
  },
};

/** A file's one line, or null: none, more than one, or empty. */
function oneLine(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split(/\r?\n/);
  if (lines.slice(1).some((l) => l.trim() !== '')) return null;
  const first = lines[0].trim();
  return first || null;
}

/** A path named in a file, as git reads it: relative to the folder the file is in. */
const resolveIn = (L, dir, named) => L.resolve(dir, named);

function strip(L, p) {
  let r = L.normalize(p);
  const top = L.parse(r).root;
  while (r.length > top.length && (r.endsWith('/') || r.endsWith('\\'))) r = r.slice(0, -1);
  return r;
}

function commonDirOf(folder, { io = fileIo, home = null } = {}) {
  if (typeof folder !== 'string' || !folder) return null;
  const L = lib(folder);
  const same = (a, b) => strip(L, a) === strip(L, b);
  let d = strip(L, folder);
  while (!(home && same(d, home)) && L.parse(d).root !== d) {
    const g = L.join(d, '.git');
    const k = io.kind(g);
    if (k === 'dir') return { common: g, top: d };
    if (k === 'file') {
      const line = oneLine(io.read(g, MAX_FILE));
      if (!line || !line.startsWith('gitdir:')) return null;
      const admin = resolveIn(L, d, line.slice(7).trim());
      const cd = oneLine(io.read(L.join(admin, 'commondir'), MAX_FILE));
      return cd ? { common: strip(L, L.resolve(admin, cd)), top: d } : null;
    }
    d = L.dirname(d);
  }
  return null;
}

function listWorktrees(common, { io = fileIo, caseFolds = false } = {}) {
  if (typeof common !== 'string' || !common) return [];
  const L = lib(common);
  const key = (p) => {
    const r = strip(L, io.real(p) || p);
    return caseFolds ? r.toLowerCase() : r;
  };
  const names = io.list(L.join(common, 'worktrees'));
  if (!Array.isArray(names)) return [];
  const out = [];
  for (const name of [...names].sort().slice(0, MAX_ENTRIES)) {
    const entry = L.join(common, 'worktrees', name);
    const named = oneLine(io.read(L.join(entry, 'gitdir'), MAX_FILE));
    if (!named) continue;
    const gitFile = resolveIn(L, entry, named);
    const folder = strip(L, L.dirname(gitFile));
    if (io.kind(folder) !== 'dir') {
      out.push({ name, folder, state: 'gone' });
      continue;
    }
    const back = oneLine(io.read(gitFile, MAX_FILE));
    if (!back || !back.startsWith('gitdir:')) continue;
    if (key(resolveIn(L, folder, back.slice(7).trim())) !== key(entry)) continue; // the two-way check
    out.push({ name, folder: strip(L, io.real(folder) || folder), state: 'live' });
  }
  return out;
}

function followVerdict(folder, { project = null, followed = [], exclusions = [], refused = null, tooBroad = null, style = null, caseFolds = false } = {}) {
  const L = style || lib(folder);
  const f = (p) => {
    const r = strip(L, L.resolve(p));
    return caseFolds ? r.toLowerCase() : r;
  };
  const holds = (outer, inner) => inner === outer || inner.startsWith(outer.endsWith(L.sep) ? outer : outer + L.sep);
  const refusal = typeof refused === 'function' ? refused(folder) : null;
  if (refusal) return { follow: false, why: 'refused', refusal };
  if (typeof tooBroad === 'function' && tooBroad(folder)) return { follow: false, why: 'too_broad' };
  if (project && holds(f(project), f(folder)) && !isIgnored(L.relative(f(project), f(folder)), exclusions)) return { follow: false, why: 'inside_project' };
  if ((followed || []).some((t) => holds(f(t), f(folder)))) return { follow: false, why: 'inside_followed' };
  return { follow: true };
}

module.exports = { commonDirOf, listWorktrees, followVerdict, MAX_FILE, MAX_ENTRIES };
