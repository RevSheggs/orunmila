// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * walker.js
 *
 * Portable recursive watching WITHOUT fs.watch(recursive:true). Node's recursive
 * mode is only reliable on macOS/Windows; on Linux it's experimental and has
 * historically dropped events. A trust tool must not ship a watcher that silently
 * misses writes, so we do it the explicit way (PRD 6.4, design SENTINEL §1), and
 * (BW1, below) sweep for a folder the watch missed, and name it:
 *
 *   1. Walk the tree once, attaching a NON-recursive fs.watch per directory.
 *   2. When any watched dir reports a change, if a brand-new subdirectory
 *      appeared, attach a watcher to it too (and walk it, in case files landed
 *      inside before we got there).
 *
 * The walker does not hash or diff — it only answers "a path under here may have
 * changed" and hands that path to the caller's onPath callback. Ignore decisions
 * are made here (so we never even attach a watcher inside node_modules/).
 *
 * Failure visibility (PRD: a silently-dead watcher is the worst outcome):
 *   - per-dir attach errors go to onError with the dir and the errno;
 *   - ENOSPC (Linux inotify watch limit) is surfaced with the actual fix, not
 *     swallowed.
 *
 * WB2 (step 1.1 of the 2026-12-16 plan, the watch budget): `maxDirs`, the most
 * folders it holds a watch on, and `maxFiles`, the most files one walk lists
 * (each a number, or a function read at use, for a budget shared with other
 * walkers; no limit unless given). Past either it attaches and walks no more,
 * and calls onBudget(kind, limit) once ('folders' or 'files'), so its caller
 * stops the watch and names it; never a silent stop.
 *
 * BW1 (the blind Sentinel of 2026-12-16; test/watch-blind.js): a new watch is
 * not live at once (NF65: on macOS a change made at once is lost, never late),
 * so the walk of a folder that has just appeared misses what is made after it
 * and before its watches go live, and a folder made then is never watched: a
 * `git worktree add` left about 25 folders unwatched for hours while the rows said
 * the watch held. Two answers:
 *   settleMs  (1000 unless given; 0 turns it off) a folder that appeared is
 *             walked again settleMs later, and again (2x, 3x... up to
 *             SETTLE_ROUNDS) while each walk attaches a folder; a file it
 *             finds goes to onPath, where the caller's compare drops one it
 *             holds unchanged
 *   sweepMs   (off unless given) every sweepMs each folder under root is
 *             checked: one the walker does not hold, or holds on a folder no
 *             longer there, is watched and walked, its files go to onPath, and
 *             onUnwatched(rels, { since, at }) names them (relative, `/`) with
 *             the time of the sweep before (or the start) and of this one, the
 *             window in which a change there was not seen live. sweep() runs
 *             one now and returns the folders it found. A timed sweep checks
 *             sweepSlice folders (500 unless given) per turn of the event loop,
 *             so a large tree never holds the process for long (the intake must
 *             answer a hook within 1 s); sweepSoon() starts one so, and resolves
 *             with the folders it found.
 * BW1d (the 1.2.1 delta sweep): a folder the walker cannot watch is named once,
 * not at every sweep; the sweep knows a held folder by device and inode, never
 * its birth time; a watch that fails while live is dropped, so the next sweep
 * watches the folder again and names it; the first window opens before the
 * first walk.
 * BW1e (Fable's final review of the 1.2.1 fix round): a watch that succeeds forgets the error named for its folder, so
 * one that fails again later is named again; unwatchable() gives the error named for each folder it cannot watch now
 * (one there and not held), so a caller can tell a listener that comes later.
 */

const fs = require('fs');
const path = require('path');
const { setImmediate } = require('timers'); // BW1c: the sliced sweep

const SETTLE_MS = 1000; // BW1
const SETTLE_ROUNDS = 5;
const SWEEP_MS = 60000; // BW1: how often the Sentinels (watch-fs and the intake's) sweep; the walker's own default is off
const SWEEP_SLICE = 500; // BW1c: folders a timed sweep checks per turn of the event loop

function createWalker({ root, isIgnored, onPath, onError, onWatcherCount, onSkipped, maxDirs = Infinity, maxFiles = Infinity, onBudget = null, settleMs = SETTLE_MS, sweepMs = 0, onUnwatched = null, sweepSlice = SWEEP_SLICE }) {
  const watchers = new Map(); // absDir -> FSWatcher
  let closed = false;
  let exceeded = null; // WB2: 'folders' or 'files' once past the budget
  const settles = new Map(); // BW1: absDir -> the timer of its settle walk
  let sweepTimer = null;
  let lastSweep = null; // BW1: when the sweep before (or the start) ran, ms
  let attached = 0; // BW1: watches begun, so a settle walk knows it found a folder
  let sweeping = null; // BW1c: a timed sweep under way: { stack, found, at, done: [resolve...] }
  const failed = new Map(); // BW1d (C1): absDir -> { code, error } named for it, so the sweep's retries name it once
  const limitOf = (x) => (typeof x === 'function' ? x() : x);
  function over(kind, limit) {
    if (exceeded) return;
    exceeded = kind;
    if (onBudget) onBudget(kind, limit);
  }

  function rel(absPath) {
    return path.relative(root, absPath);
  }

  function ignored(absPath) {
    const r = rel(absPath);
    if (r === '') return false; // never ignore the root itself
    return isIgnored(r);
  }

  // A path may name a new directory after a rename/rebuild. Retire the old
  // inode and its descendants before reusing that pathname.
  function detachTree(absDir) {
    let changed = false;
    for (const [dir, entry] of watchers) {
      if (dir !== absDir && !dir.startsWith(absDir + path.sep)) continue;
      watchers.delete(dir);
      entry.watcher.close();
      changed = true;
    }
    if (changed && onWatcherCount) onWatcherCount(watchers.size);
  }

  function markMissing(absDir) {
    const entry = watchers.get(absDir);
    if (entry) entry.missing = true;
  }

  /** Watch absDir; true when a watch was begun on it (BW1), false when it was held already or could not be. */
  function attach(absDir) {
    if (closed || exceeded || ignored(absDir)) return false;
    let identity;
    try {
      identity = fs.statSync(absDir);
    } catch (err) {
      markMissing(absDir);
      failOnce(absDir, err);
      return false;
    }
    const prior = watchers.get(absDir);
    // A deleted directory's inode can be reused before the next notification.
    if (prior && !prior.missing && prior.dev === identity.dev && prior.ino === identity.ino &&
        prior.birthtimeMs === identity.birthtimeMs) return false;
    if (prior) detachTree(absDir);
    const cap = limitOf(maxDirs); // WB2
    if (watchers.size >= cap) {
      over('folders', cap);
      return false;
    }
    let watcher;
    try {
      watcher = fs.watch(absDir, { persistent: true }, (eventType, filename) => {
        if (closed) return;
        // filename can be null on some platforms; fall back to re-scanning dir.
        if (!filename) {
          rescanDir(absDir);
          return;
        }
        const abs = path.join(absDir, String(filename));
        handle(abs);
      });
    } catch (err) {
      failOnce(absDir, err);
      return false;
    }
    const entry = { watcher, dev: identity.dev, ino: identity.ino, birthtimeMs: identity.birthtimeMs, missing: false };
    // BW1d (C3): a watch that fails while live is closed by Node with no 'close' event: drop it, so it is not counted as
    // held, and the next sweep watches the folder again and names it.
    watcher.on('error', (err) => {
      reportAttachError(absDir, err);
      if (watchers.get(absDir) !== entry) return;
      watchers.delete(absDir);
      try {
        watcher.close();
      } catch {
        /* already closed */
      }
      if (onWatcherCount) onWatcherCount(watchers.size);
    });
    watchers.set(absDir, entry);
    failed.delete(absDir); // BW1e (F3): watched now, so a later failure is named again
    attached++;
    watcher.on('close', () => {
      if (watchers.get(absDir) !== entry) return;
      watchers.delete(absDir);
      if (onWatcherCount) onWatcherCount(watchers.size);
    });
    if (onWatcherCount) onWatcherCount(watchers.size);
    return true;
  }

  /**
   * BW1: absDir appeared; walk it again once its watches have had time to go live (settleMs x round), and again while
   * a walk begins a watch. A walk already due for it, or for a folder above it, covers it.
   */
  function settleLater(absDir, round) {
    if (!(settleMs > 0) || closed) return;
    for (const d of settles.keys()) if (absDir === d || absDir.startsWith(d + path.sep)) return;
    const timer = setTimeout(() => {
      settles.delete(absDir);
      if (closed || exceeded || !fs.existsSync(absDir)) return;
      const was = attached;
      for (const f of walk(absDir)) onPath(f);
      if (attached > was && round < SETTLE_ROUNDS) settleLater(absDir, round + 1);
    }, settleMs * round);
    if (timer.unref) timer.unref();
    settles.set(absDir, timer);
  }

  /**
   * BW1d (C2): the walker holds absDir now: a watch on the same folder, known by device and inode, never by birth time
   * (on Linux without statx that reads as the folder's last change, so every changed folder would read as replaced).
   */
  function heldNow(absDir) {
    const e = watchers.get(absDir);
    if (!e || e.missing) return false;
    try {
      const s = fs.statSync(absDir);
      return s.dev === e.dev && s.ino === e.ino;
    } catch {
      return false;
    }
  }

  /**
   * BW1: every folder under root that the walker does not hold (or holds on a folder no longer there) is watched and
   * walked, its files go to onPath, and onUnwatched names them with the window they were not held in. Returns them.
   */
  /** BW1c: check up to `max` folders of a sweep under way. */
  function sweepSome(s, max) {
    let n = 0;
    while (s.stack.length && n < max && !closed && !exceeded) {
      n++;
      const dir = s.stack.pop();
      if (ignored(dir)) continue;
      if (!heldNow(dir) && attach(dir)) {
        s.found.push(dir);
        for (const f of walk(dir)) onPath(f); // the walk watches the folders under it
        continue;
      }
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue; // gone since, or not readable: attach() said so when it could not watch it
      }
      for (const ent of entries) if (ent.isDirectory()) s.stack.push(path.join(dir, ent.name));
    }
  }
  /** BW1c: a sweep's end: the folders it found named, with the window. */
  function sweepEnd(s) {
    const since = lastSweep === null ? s.at : lastSweep;
    lastSweep = s.at;
    if (!closed && s.found.length && onUnwatched) onUnwatched(s.found.map((d) => rel(d).split(path.sep).join('/') || '.'), { since, at: s.at });
    return s.found;
  }
  function sweep() {
    if (closed || exceeded) return [];
    const s = { stack: [root], found: [], at: Date.now() };
    sweepSome(s, Infinity);
    return sweepEnd(s);
  }
  /** BW1c: a sweep in slices, one per turn of the event loop; resolves with the folders it found. One at a time. */
  function sweepSoon() {
    return new Promise((resolve) => {
      if (closed || exceeded) return resolve([]);
      if (sweeping) return sweeping.done.push(resolve);
      sweeping = { stack: [root], found: [], at: Date.now(), done: [resolve] };
      const step = () => {
        const s = sweeping;
        if (!s) return;
        sweepSome(s, sweepSlice);
        if (s.stack.length && !closed && !exceeded) {
          setImmediate(step); // BW1d (Fable's cold check): never unref'd, which would wait for another wake of the loop
          return;
        }
        sweeping = null;
        const found = sweepEnd(s);
        for (const r of s.done) r(closed ? [] : found);
      };
      step();
    });
  }

  /** BW1d (C1): name a folder's attach error once: the sweep tries each folder it does not hold every minute. */
  function failOnce(absDir, err) {
    const code = (err && (err.code || err.message)) || 'error';
    const had = failed.get(absDir);
    if (had && had.code === code) return;
    failed.set(absDir, { code, error: reportAttachError(absDir, err) });
  }

  /**
   * BW1e (F2): the error named for each folder the walker cannot watch now, oldest first: one still there (a watch that
   * succeeds forgets its folder's error, in attach).
   */
  function unwatchable() {
    const out = [];
    for (const [dir, f] of failed) if (fs.existsSync(dir)) out.push(f.error);
    return out;
  }

  /** The error named for absDir, given to onError, and returned (BW1e). */
  function reportAttachError(absDir, err) {
    const e =
      err && err.code === 'ENOSPC'
        ? new Error(
            `fs-sentinel: inotify watch limit hit attaching to ${absDir}. ` +
              'Raise it with: echo fs.inotify.max_user_watches=524288 | ' +
              'sudo tee -a /etc/sysctl.conf && sudo sysctl -p'
          )
        : new Error(`fs-sentinel: cannot watch ${absDir}: ${err && err.message}`);
    onError(e);
    return e;
  }

  // Something changed at `abs`. If it's a (new) directory, start watching it and
  // walk it. Either way, tell the caller a path may have changed so it can hash.
  function handle(abs) {
    if (ignored(abs)) {
      // W3 (fix round 3): a path skipped by design changed (made, changed or removed); the caller may count it. It is
      // never hashed, and nothing inside it is watched from here. (Before, a skipped path that vanished went to onPath,
      // which recorded nothing for it: the store never holds a skipped path.)
      if (onSkipped) onSkipped(abs);
      return;
    }
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      // Path vanished (delete/rename). Still report it so the store can record
      // a deletion. Its own watcher may still have queued child deletions.
      // Let those reach the store; attach() retires the old tree on replacement.
      markMissing(abs);
      onPath(abs);
      return;
    }
    if (stat.isDirectory()) {
      {
        const fresh = attach(abs);
        // Files that landed in this newly-appeared dir before our watcher
        // attached are genuinely new writes — report them, don't silently
        // seed them. Without this, a file created in a brand-new subdir
        // during the attach window is lost (the race is wider on Windows,
        // where parent-dir change delivery lags behind the write). onPath is
        // idempotent via the store's hash compare, so re-reporting a file the
        // freshly-attached watcher also caught emits nothing the second time.
        for (const f of walk(abs)) onPath(f);
        // BW1: what is made after this walk and before the new watches are live is seen by no watch; walk it again.
        if (fresh) settleLater(abs, 1);
      }
      return;
    }
    onPath(abs);
  }

  // On a filename-less raw event, we can't know which child changed; re-stat the
  // directory's entries and let the store's hash compare decide what's real.
  function rescanDir(absDir) {
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      markMissing(absDir);
      return;
    }
    for (const ent of entries) {
      const abs = path.join(absDir, ent.name);
      if (ignored(abs)) continue;
      if (ent.isDirectory()) {
        // BW1: a folder new here is walked, as handle() walks one, so the folders under it are watched too.
        if (attach(abs)) {
          for (const f of walk(abs)) onPath(f);
          settleLater(abs, 1);
        }
      } else onPath(abs);
    }
  }

  /**
   * Walk a directory tree, attaching watchers. Returns the list of regular files
   * discovered (absolute paths) so the caller can SEED their hashes as baselines
   * — seeding matters so a pre-existing file edited later reads as 'modify', and
   * so the very first walk doesn't emit a write for every file already on disk.
   */
  function walk(absDir) {
    const files = [];
    const stack = [absDir];
    const cap = limitOf(maxFiles); // WB2
    while (stack.length && !exceeded && !closed) {
      const dir = stack.pop();
      if (ignored(dir)) continue;
      attach(dir);
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        onError(new Error(`fs-sentinel: cannot read ${dir}: ${err && err.message}`));
        continue;
      }
      for (const ent of entries) {
        const abs = path.join(dir, ent.name);
        if (ignored(abs)) continue;
        if (ent.isDirectory()) stack.push(abs);
        else if (ent.isFile()) {
          if (files.length >= cap) {
            over('files', cap);
            break;
          }
          files.push(abs);
        }
      }
    }
    return exceeded ? [] : files;
  }

  function start() {
    lastSweep = Date.now(); // BW1: the first sweep's window opens at the start, before the first walk (BW1d, C4)
    const files = walk(root);
    if (sweepMs > 0 && !sweepTimer) {
      sweepTimer = setInterval(sweepSoon, sweepMs);
      if (sweepTimer.unref) sweepTimer.unref();
    }
    return files;
  }

  function close() {
    closed = true;
    if (sweepTimer) clearInterval(sweepTimer); // BW1
    sweepTimer = null;
    if (sweeping) {
      const s = sweeping;
      sweeping = null;
      for (const r of s.done) r([]); // BW1c: a sweep under way ends with the walker
    }
    for (const t of settles.values()) clearTimeout(t);
    settles.clear();
    for (const w of watchers.values()) {
      try {
        w.watcher.close();
      } catch {
        /* already gone */
      }
    }
    watchers.clear();
  }

  function watcherCount() {
    return watchers.size;
  }

  return { start, walk, attach, close, watcherCount, sweep, sweepSoon, unwatchable };
}

module.exports = { createWalker, SETTLE_MS, SETTLE_ROUNDS, SWEEP_MS, SWEEP_SLICE };
