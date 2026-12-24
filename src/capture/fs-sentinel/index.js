#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * index.js  (orunmila watch-fs)
 *
 * The Filesystem Sentinel entry point — PRD 6.4, "the most important addition."
 * This is the independent observer: it watches the project tree itself and logs
 * a file_write event for each real content change it sees, whether or not any
 * agent hook announced it (a folder its watch missed is named in its own output,
 * BW1). The hooks record what the agent's tools did; this stream
 * records what changed on disk. A change only this stream has is the untracked_write
 * the reconciler later surfaces at the top of the report.
 *
 * It deliberately reuses the SAME event log and the SAME unifiedDiff() the hook
 * layer uses, with source:"fs-sentinel" as the only discriminator — so the
 * reconciler can compare like with like.
 *
 * Correlation honesty: this process does not know Claude Code's session_id or
 * turn_id (it's a separate process). So sentinel events are stamped
 * turn_id:null / session_id:null and the reconciler buckets them into a turn by
 * TIMESTAMP WINDOW (see matcher untracked_write). That heuristic is documented,
 * not hidden — its failure mode (a write near a turn boundary landing in the
 * adjacent turn) is visible, never silent.
 *
 * Pipeline per raw fs event:
 *   walker(onPath) -> debounce(~150ms per path, a minute at most: quiet.js) -> store.diffAndUpdate (hash
 *   compare, drops touch-without-modify) -> append file_write event.
 *
 * NL1 (step 1.2 of the 2026-12-16 plan, no silent loss): stop() records each
 * change still in its debounce before the exited row, where it used to drop
 * them with their timers; `debounceMs` (DEBOUNCE_MS unless given) is the wait.
 *
 * UR (1.3.0): a file that is there and cannot be read (no permission, another
 * program's lock) is never recorded as deleted. It is looked at again (unread.js;
 * `unreadMs`, `unreadEveryMs`), then judged by its size and times: a change is
 * recorded with its text unknown (`hash_after` null, and its diff says so), and
 * this process's output names the file once.
 */

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { append, TYPES } = require('../../store/eventlog');
const { unifiedDiff } = require('../../reconcile/difftool');
const { redactString } = require('../../store/secrets');
const { createWalker, unheldDetail, SWEEP_MS } = require('./walker');
const { createStore } = require('./hasher');
const { createUnread, codesOf } = require('./unread');
const { saysGone, goneNow } = require('../../store/no-wait');
const { effectiveIgnore, isIgnored } = require('./ignore');
const { createSleepMeter, sleptDetail } = require('../sleep-meter');
const { createLarge } = require('./large');
const { quietIn } = require('./quiet');

const DEBOUNCE_MS = 150;
// NL1: how long a signal's stop waits first, so a raw event the system reports late (FSEvents batches it by tens of ms; a
// loaded machine takes longer) is pending by the stop, which records it.
const SETTLE_MS = 2 * DEBOUNCE_MS;
const ROOT_CHECK_MS = 1000; // NL2: how often the folder it watches is checked for its removal

function startSentinel(opts = {}) {
  const root = path.resolve(opts.root || process.cwd());
  const ignoreList = effectiveIgnore(root, opts);
  const store = createStore();

  const pending = new Map(); // absPath -> timeout handle (debounce)
  const debounceMs = Number.isInteger(opts.debounceMs) && opts.debounceMs > 0 ? opts.debounceMs : DEBOUNCE_MS;
  const log = opts.log || ((msg) => process.stderr.write(msg + '\n'));

  function onError(err) {
    log(`[fs-sentinel] ${err.message}`);
  }

  // Canonicalise to forward slashes so the event log is platform-independent
  // (Windows path.relative yields back-slashes): the reconciler's basename
  // match, the diff headers, and the HTML report all assume POSIX separators.
  const relOf = (absPath) => path.relative(root, absPath).split(/[\\/]/).join('/');

  // UR: the files that are there and it was refused.
  const unread = createUnread({
    read: (absPath) => store.read(absPath),
    done: (absPath, at, next) => emit(absPath, { at, next }),
    changed: (absPath, u) => {
      const relPath = relOf(absPath);
      const prev = store.get(absPath);
      const kind = u.there ? 'modify' : 'create';
      write(absPath, relPath, { kind, hash_before: u.there && prev && !u.marked ? prev.hash : null, hash_after: null, binary: false }, unknownText(relPath, `it is there and could not be read (${u.code}), so what changed in it is not known`), [], u.at);
      if (opts.verbose) log(`[fs-sentinel] ${kind} ${relPath} (not read)`);
    },
    lost: (list) => {
      const n = list.length;
      const names = list.slice(0, 10).map(([absPath]) => relOf(absPath)).join(', ') + (n > 10 ? ` and ${n - 10} more` : '');
      log(`[fs-sentinel] ${names}: there, and could not be read (${codesOf(list)}); a change is recorded by size and time only, its text unknown, until ${n === 1 ? 'it' : 'they'} can be read again`);
    },
    now: () => new Date().toISOString(),
    looksMs: opts.unreadMs,
    everyMs: opts.unreadEveryMs,
  });
  const unknownText = (relPath, why) => `${relPath}: ${why}.`;
  /** Every file it holds under a folder: those it read, and those it was refused. */
  const heldUnder = (absDir) => [...new Set([...store.under(absDir), ...unread.paths().filter((p) => p.startsWith(absDir + path.sep))])];

  function emit(absPath, { at, next } = {}) {
    const change = store.diffAndUpdate(absPath, { next, takeUnread: unread.take });
    if (change && change.unread) return unread.met(absPath, new Date().toISOString(), change, store.get(absPath));
    if (!change) {
      // RN-F01w (the 1.2.0 release's first Windows run): a path it never held that is gone may be a removed folder
      // whose own watch ended before it reported its files (Windows); each file held under it is read again, so its
      // deletion is recorded. A file still there is left to its own event.
      if (!store.get(absPath) && goneNow(absPath)) for (const child of heldUnder(absPath)) if (goneNow(child)) emit(child);
      return; // unchanged content — the touch-without-modify drop.
    }

    const relPath = relOf(absPath);
    if (!change.kind) return log(`[fs-sentinel] ${unknownText(relPath, `it could not be read (${change.was.code}) until now, so what changed in it until then is not known`)}`); // UR
    // Both sides are redacted whole before diffing, as in the hook layer. A
    // hunk inside a key file shows key lines with neither BEGIN nor END, and
    // nothing could recognise them once the diff had cut them out.
    let diff;
    let kinds = [];
    if (change.binary) {
      diff = `Binary file ${relPath} changed (${change.kind}).`;
    } else if (change.unknown) {
      diff = unknownText(relPath, `its text before this change was never read (${change.was.code}), so what changed in it is not known`); // UR
    } else {
      const b = redactString(change.before);
      const a = redactString(change.after);
      diff = unifiedDiff(b.text, a.text, relPath);
      kinds = [...new Set(b.kinds.concat(a.kinds))];
    }

    write(absPath, relPath, change, diff, kinds, at);
    if (opts.verbose) log(`[fs-sentinel] ${change.kind} ${relPath}`);
  }

  /** One file_write row; `at`, when it is not now: a change found by a later look is stamped at its own event (UR). */
  function write(absPath, relPath, change, diff, kinds, at) {
    const event = {
      session_id: null, // unknown from this process; correlated by time window
      turn_id: null,
      agent: 'fs-sentinel',
      source: 'fs-sentinel',
      type: TYPES.FILE_WRITE,
      path: absPath,
      rel_path: relPath,
      diff,
      hash_before: change.hash_before,
      hash_after: change.hash_after,
      binary: !!change.binary,
      change_kind: change.kind,
      failed: false,
    };
    if (change.unknown || (change.kind !== 'delete' && change.hash_after === null)) event.text_unread = true; // UR: its diff is words
    if (at) event.ts = at;
    if (kinds.length) event.redactions = kinds;
    append(event);
  }

  // LF (1.3.0): a very large file is read in a worker, and its change recorded when that is done, at its own time.
  const large = createLarge({ bytes: opts.largeBytes, run: opts.largeRun, read: { module: require.resolve('./hasher'), fn: 'snapshot', args: (abs) => [abs] }, done: (abs, at, next) => emit(abs, { at, next }) });

  function onPath(absPath) {
    // Coalesce a burst of raw events for the same path (atomic-save dance).
    const prev = pending.get(absPath);
    if (prev) clearTimeout(prev);
    const since = prev ? prev.since : performance.now(); // QW: its first change not read yet
    const timer = setTimeout(() => {
      pending.delete(absPath);
      const at = new Date().toISOString();
      if (!large.take(absPath, at)) emit(absPath);
    }, quietIn(debounceMs, opts.maxWaitMs, performance.now() - since));
    timer.since = since;
    pending.set(absPath, timer);
  }

  // BW1 (the blind Sentinel of 2026-12-16; test/watch-blind.js): a folder that appeared is walked again once its watch
  // has had time to go live (opts.settleMs, the walker's 1000 ms unless given), and every opts.sweepMs (SWEEP_MS, 60 s,
  // unless given; 0 turns it off) a sweep watches any folder under root the watch does not hold, records each file that
  // differs from what it held, as the sweep found it, and says so here. UH (1.3.0): with `rows`, an `unheld` row names the folders and that window too.
  const sweepMs = Number.isInteger(opts.sweepMs) && opts.sweepMs >= 0 ? opts.sweepMs : SWEEP_MS;
  // UH: what the walker did not hold, kept until the `started` row is written (its first walk comes before it), then a row each.
  let early = [];
  function notHeld(folders, since, until) {
    if (!opts.rows) return;
    if (early) early.push([folders, since, until]);
    else put({ says: 'unheld', ...unheldDetail(folders, since, until) });
  }
  const walker = createWalker({
    root,
    isIgnored: (rel) => isIgnored(rel, ignoreList),
    onPath,
    onError: (err) => {
      onError(err);
      if (err && err.unheld) notHeld([err.unheld.folder], err.unheld.since, err.unheld.until); // UH
    },
    onWatcherCount: opts.onWatcherCount,
    // BW4: what it holds, by size and times, for the look a moment after the start (walker.js).
    held: {
      differs: (f) => {
        if (unread.holds(f)) return false; // UR: it has looks of its own
        const had = store.get(f);
        if (!had || had.fresh) return true; // FT: read too soon after it was written for its times to tell
        try {
          const st = fs.statSync(f);
          return had.size !== st.size || had.mtimeMs !== st.mtimeMs || had.ctimeMs !== st.ctimeMs;
        } catch {
          return true;
        }
      },
      files: () => heldUnder(root),
    },
    settleMs: opts.settleMs,
    sweepMs,
    onUnwatched: (rels, { since, at }) => {
      const n = rels.length;
      const list = n > 10 ? `${rels.slice(0, 10).join(', ')} and ${n - 10} more` : rels.join(', ');
      log(`[fs-sentinel] ${n === 1 ? 'a folder' : `${n} folders`} the watch did not hold, found by a sweep at ${new Date(at).toISOString()}: ${list}; a change there after ${new Date(since).toISOString()} was not seen live; watching ${n === 1 ? 'it' : 'them'} now, each file that differs recorded as this sweep found it`);
      notHeld(rels, since, at); // UH
    },
  });

  // Initial walk seeds baselines so pre-existing files don't all emit a write,
  // and so a later edit reads as a real diff against known content.
  const files = walker.start();
  for (const f of files) {
    const s = store.seed(f);
    if (s && s.unread) unread.begin(f, s); // UR: there, and refused: held as there
  }

  log(
    `[fs-sentinel] watching ${root} ` +
      `(${walker.watcherCount()} dirs, ${files.length} files baselined)`
  );
  log(`[fs-sentinel] ignoring: ${ignoreList.join('  ')}`);

  // W1 on the hooks' route (2026-12-03, research/fix-watch-2026-12-03 W-D1, W-D2): with `rows: { beatMs }`, the
  // Sentinel's own watch rows in the event log: `started` now, a `tick` heartbeat every beatMs, `exited` at stop; each
  // names the folder by its real path (the hooks record theirs the same way, so the two match on every OS), and how
  // many folders it holds open (0: holding nothing). src/opon/watch/from-events.js reads them. Off unless asked for.
  const rows = opts.rows && Number.isInteger(opts.rows.beatMs) && opts.rows.beatMs > 0 ? opts.rows : null;
  let realRoot = root;
  try {
    realRoot = fs.realpathSync.native(root);
  } catch {
    /* a folder that cannot be resolved keeps its resolved path */
  }
  const sleep = createSleepMeter(); // 1.3.0: looked at with each check of the folder, so a sleep is measured from the check before it
  let slept = sleep.look(process.hrtime.bigint());
  let rowFailed = false;
  function row(says, extra = {}) {
    const was = slept;
    slept = sleep.look(process.hrtime.bigint());
    put({ says, watched_as: 'project', watchers: walker.watcherCount(), ...sleptDetail(slept, was), ...extra });
  }
  function put(fields) {
    try {
      append({ session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: TYPES.SENTINEL_WATCH, root: realRoot, pid: process.pid, ...fields });
    } catch (err) {
      // A row that cannot be written leaves a gap the proof reads as unproven; the watch itself goes on.
      if (!rowFailed) log(`[fs-sentinel] a watch row could not be written (${err.message}); the time it covers reads as unproven`);
      rowFailed = true;
    }
  }
  // NL2 (O, 18 Dec: "orunmila shouldnt miss anything"): the folder it watches removed whole. macOS reports no change under
  // a watched folder that is itself removed (measured 18 Dec: `rm -rf` of it, every file gone, nothing reported), and
  // Linux's watch ends with the folder. Every opts.rootCheckMs (1 s unless given) the folder there is compared with the
  // one the watch began on, by device and inode: when it is gone or another, what waits is recorded, each file it held
  // that is gone is recorded as deleted, once, and it says so here; a folder made again in its place is swept at once
  // (watched anew, each file in it that differs recorded). Where the system did report the deletions, the store holds
  // those files no more, and nothing is recorded twice.
  // Its device and inode, and its birth time where the system keeps one apart from its last change (decided at the
  // start: Linux can give a folder made again the inode of the one removed; without statx a birth time equals the last
  // change, BW1d, C2).
  let ownBirth;
  const idOf = () => {
    try {
      const st = fs.statSync(root);
      if (!st.isDirectory()) return null;
      if (ownBirth === undefined) ownBirth = st.birthtimeMs !== st.ctimeMs;
      return `${st.dev}:${st.ino}${ownBirth ? `:${st.birthtimeMs}` : ''}`;
    } catch (err) {
      return saysGone(err) ? null : undefined; // UR: out of reach is not removed: nothing is concluded until it can be looked at
    }
  };
  let rootId = idOf() || null;
  function rootCheck() {
    sleep.look(process.hrtime.bigint());
    const id = idOf();
    if (id === undefined || id === rootId) return;
    const was = rootId;
    rootId = id;
    for (const [absPath, at] of large.flush()) emit(absPath, { at });
    for (const [absPath, t] of [...pending]) {
      clearTimeout(t);
      pending.delete(absPath);
      emit(absPath);
    }
    const gone = heldUnder(root).filter(goneNow); // UR: gone, not only out of reach
    for (const f of gone) emit(f);
    if (was !== null) log(`[fs-sentinel] ${root} itself was removed${id ? ' and made again' : ''}: ${gone.length} file(s) it held there recorded as deleted, stamped when found, not when removed${id ? '; watching the folder there now' : '; looking for it again each second'}; a file made and removed in between is not seen`);
    if (id !== null) {
      walker.forget(); // its watches were on the folder removed
      walker.sweep();
    }
  }
  const rootCheckMs = Number.isInteger(opts.rootCheckMs) && opts.rootCheckMs > 0 ? opts.rootCheckMs : ROOT_CHECK_MS;
  const checker = setInterval(rootCheck, rootCheckMs);
  if (checker.unref) checker.unref();

  let beat = null;
  if (rows) {
    row('started', { beat_ms: rows.beatMs, exclusions: ignoreList });
    const waiting = early;
    early = null;
    for (const w of waiting) notHeld(...w);
    beat = setInterval(() => row('tick'), rows.beatMs);
    if (beat.unref) beat.unref();
  }

  function stop(reason = 'stopped') {
    // NL1: a change still in its debounce is recorded now, not dropped with its timer; one that cannot be is said, and
    // the others are still recorded.
    const waiting = [...pending];
    pending.clear();
    for (const [absPath, t, at] of [...large.flush().map(([f, when]) => [f, null, when]), ...waiting]) {
      clearTimeout(t);
      try {
        emit(absPath, { at });
      } catch (err) {
        log(`[fs-sentinel] a change to ${absPath} could not be recorded at the stop (${err.message})`);
      }
    }
    try {
      unread.settle(); // UR: a file it was refused is looked at once more, and said, not left to a look that will not come
    } catch (err) {
      log(`[fs-sentinel] a file that could not be read could not be recorded at the stop (${err.message})`);
    }
    unread.close();
    if (beat) {
      clearInterval(beat);
      beat = null;
      row('exited', { reason }); // before the walker closes, so it still names what the watch held
    }
    clearInterval(checker); // NL2
    walker.close();
  }

  return { stop, walker, store, ignoreList, root, sweepMs };
}

// CLI entry: `node src/capture/fs-sentinel/index.js [root]`
function main() {
  const root = process.argv[2] || process.cwd();
  const sentinel = startSentinel({ root, verbose: true });

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    // NL1: a settle first, so a change the system reports a moment late still reaches the stop (bin/orunmila.js stopOnSignals).
    setTimeout(() => {
      sentinel.stop();
      process.stderr.write('[fs-sentinel] stopped.\n');
      process.exit(0);
    }, SETTLE_MS);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) main();

module.exports = { startSentinel, DEBOUNCE_MS, SETTLE_MS };
