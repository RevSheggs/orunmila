// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * walker.js
 *
 * Portable recursive watching WITHOUT fs.watch(recursive:true). Node's recursive
 * mode is only reliable on macOS/Windows; on Linux it's experimental and has
 * historically dropped events. A trust tool can't ship a watcher that silently
 * misses writes, so we do it the explicit way (PRD 6.4, design SENTINEL §1):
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
 */

const fs = require('fs');
const path = require('path');

function createWalker({ root, isIgnored, onPath, onError, onWatcherCount, onSkipped, maxDirs = Infinity, maxFiles = Infinity, onBudget = null }) {
  const watchers = new Map(); // absDir -> FSWatcher
  let closed = false;
  let exceeded = null; // WB2: 'folders' or 'files' once past the budget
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

  function attach(absDir) {
    if (closed || exceeded || ignored(absDir)) return;
    let identity;
    try {
      identity = fs.statSync(absDir);
    } catch (err) {
      markMissing(absDir);
      reportAttachError(absDir, err);
      return;
    }
    const prior = watchers.get(absDir);
    // A deleted directory's inode can be reused before the next notification.
    if (prior && !prior.missing && prior.dev === identity.dev && prior.ino === identity.ino &&
        prior.birthtimeMs === identity.birthtimeMs) return;
    if (prior) detachTree(absDir);
    const cap = limitOf(maxDirs); // WB2
    if (watchers.size >= cap) return over('folders', cap);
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
      reportAttachError(absDir, err);
      return;
    }
    watcher.on('error', (err) => reportAttachError(absDir, err));
    const entry = { watcher, dev: identity.dev, ino: identity.ino, birthtimeMs: identity.birthtimeMs, missing: false };
    watchers.set(absDir, entry);
    watcher.on('close', () => {
      if (watchers.get(absDir) !== entry) return;
      watchers.delete(absDir);
      if (onWatcherCount) onWatcherCount(watchers.size);
    });
    if (onWatcherCount) onWatcherCount(watchers.size);
  }

  function reportAttachError(absDir, err) {
    if (err && err.code === 'ENOSPC') {
      onError(
        new Error(
          `fs-sentinel: inotify watch limit hit attaching to ${absDir}. ` +
            'Raise it with: echo fs.inotify.max_user_watches=524288 | ' +
            'sudo tee -a /etc/sysctl.conf && sudo sysctl -p'
        )
      );
    } else {
      onError(new Error(`fs-sentinel: cannot watch ${absDir}: ${err && err.message}`));
    }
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
        attach(abs);
        // Files that landed in this newly-appeared dir before our watcher
        // attached are genuinely new writes — report them, don't silently
        // seed them. Without this, a file created in a brand-new subdir
        // during the attach window is lost (the race is wider on Windows,
        // where parent-dir change delivery lags behind the write). onPath is
        // idempotent via the store's hash compare, so re-reporting a file the
        // freshly-attached watcher also caught emits nothing the second time.
        for (const f of walk(abs)) onPath(f);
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
      if (ent.isDirectory()) attach(abs);
      else onPath(abs);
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
    return walk(root);
  }

  function close() {
    closed = true;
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

  return { start, walk, attach, close, watcherCount };
}

module.exports = { createWalker };
