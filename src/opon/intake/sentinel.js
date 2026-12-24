// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/sentinel.js — the Sentinel inside the intake (slice B4,
 * LD145; brief v4 station 1, lines 345-351; design D-I 4.2(c): one watcher per
 * folder, run by the intake). The router owns it: a held session's project
 * root is watched from its first session to its last.
 *
 *   createSentinels({ clock, key, diffOf, emit, debounceMs = 150, maxPending = 20000, budget?, onBlind?, unreadMs?, unreadEveryMs? })
 *     maxPending  T32 (test 32, LD374; ORUNMILA_SENTINEL_MAX_PENDING): with more
 *                 paths than this waiting at once under a root, the rest of the
 *                 flood is dropped and one gap says so; WB5: 20,000 by default
 *                 (no limit before 1.3.0), so a flood never grows the queue without end
 *     budget      WB2, WB3 (step 1.1 of the 2026-12-16 plan, the watch budget; the 10 Dec memory crash): the most
 *                 `folders` a root's watch holds, the most `files` it holds, and the most `textBytes` of their text it
 *                 keeps for diffs; `intakeFolders`, `intakeFiles`, `intakeTextBytes` for every root together (BUDGET
 *                 below by default; a large user repo measured 282 folders, 2,696 files, 68.4 MiB, and F16's test project 100,000 files). Past the folders or
 *                 files budget, at the watch's start or later, the root's watch is stopped: it holds no file and no
 *                 folder, one gap names the budget, and onBlind(root, kind) lets the router write a row saying the watch
 *                 holds nothing, so replay reads the Sentinel as down there (settle/engine.js, WB1). Past the text
 *                 budget it keeps no more files' text: a change to such a file is still a mark, with no diff, and a gap
 *                 names the diff lost (as NF30's); one gap says when the budget fills
 *     settleMs, sweepMs  BW1 (the blind Sentinel of 2026-12-16; test/watch-blind.js): the walker walks a folder that
 *                 appeared again settleMs later (its own 1000 ms unless given), and sweeps every sweepMs (SWEEP_MS,
 *                 60,000 ms, unless given; 0 turns it off) for folders under a root its watch does not hold; each sweep
 *                 that finds one watches it, records each file that differs from what it held, as the sweep found it,
 *                 and writes one gap naming the folders and
 *                 the window (from the sweep before) in which a change there was not seen live
 *     unreadMs, unreadEveryMs  UR (1.3.0): a file that is there and cannot be read is never recorded as deleted: it is
 *                              looked at again, then judged by its size and times (src/capture/fs-sentinel/unread.js,
 *                              whose looks these are); a change to it is recorded with its text unknown, one gap naming it
 *     emit(root, mark, keep)   a translated mark (no session_id yet) for every
 *                              held session of `root`, with the files to keep
 *     .ignoreFor(root)  what this Sentinel does not watch under root: today's
 *                       list (src/capture/fs-sentinel/ignore.js) less
 *                       `.orunmila/`, which is watched (N3); the logs live
 *                       outside the project, so watching it cannot loop
 *     .watch(root, limit, initial?, { depth }?)
 *                           start (or count one more user of) root's watcher;
 *                           `limit` is the header's diff_size_limit_bytes; W2 (fix round 3): depth 'folder' watches
 *                           root's own files only, not the folders under it (a folder the agent wrote in, followed)
 *     .unwatch(root)        one user fewer; the last closes the watcher
 *     .roots()              the roots watched, sorted
 *     .health(root)         W1 (fix round 3): { watchers }, the folders its watch holds open now (0: not watched); R3c-1:
 *                           pending (paths waiting out their debounce, or the first looks at a file it was refused), dropping (a flood past maxPending is being
 *                           dropped) and raw (path events the walker handed over since the watch began)
 *     .summary(root)        W3 (fix round 3): { skipped: { folder: changes }, git: { head, refs } | null }, counted
 *                           since root's watch began: each folder at the top of root that the Sentinel skips by design
 *                           (.git, node_modules, .hg, .svn, the build folders, the user's own) has one shallow watch of
 *                           its own, its changes counted, never hashed or diffed; for .git, what HEAD names now and
 *                           the refs under refs/heads (and packed-refs) that changed, at most 20 named
 *     .flush(roots?)        SG1: record every change still waiting out its debounce now (in `roots` only, when given:
 *                           SG1b), each stamped at its last raw event, as its timer would have; one that cannot be
 *                           recorded is named in a gap (SG1b); and a folder the watch was refused again since the last
 *                           sweep is named (N2, W122), as a release and a stop come here first; a file it was refused is
 *                           looked at once more, and said (UR); the watches stay open
 *     .gone(root)           step 2.2: root was removed (a worktree git removed): what waits is recorded, then each file
 *                           the watch held that is not there now is recorded as deleted (macOS reports nothing under a
 *                           watched folder that is itself removed); past maxPending of them, one gap names the rest
 *     .recheck(roots)       WT29: a last look at each root as a session ends: each file that differs from what its watch
 *                           holds is recorded, so a change the watch missed is not lost; how many had moved
 *     .stop()               close every watcher, each change still waiting recorded first (SG1)
 *
 * Each content change it sees becomes one `sentinel` mark (created, modified or
 * deleted; a touch that changes no byte is no mark), stamped at the last raw
 * event of its burst, after a 150 ms debounce per path (a minute at most, QW), as
 * today's Sentinel does. Its detail names the root it watches (NF11, `root`), the size and
 * fingerprint after, the fingerprint before (left out on `created`, line 265),
 * the line counts, and the diff kept beside the log whole (NF14, NF21), or
 * `no_diff` `binary` or `too_large` (over the header's limit). A file on the
 * redaction list (`.env`, `.env.*`) is fingerprinted with the install key and
 * never diffed (line 249). A folder it cannot watch or read is a `gap` mark
 * (N2, line 347), and so is a diff that came back empty from a changed text
 * file (NF30). Baselines are read once at watch: a big project costs that read
 * (Phase 5's large repos), within the budget. WB4: a file over the diff limit is
 * fingerprinted in chunks as it is read, never held whole.
 */

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { createWalker, unheldDetail, SWEEP_MS } = require('../../capture/fs-sentinel/walker');
const { effectiveIgnore, isIgnored } = require('../../capture/fs-sentinel/ignore');
const { looksBinary, freshAt } = require('../../capture/fs-sentinel/hasher');
const { createLarge, LARGE_BYTES } = require('../../capture/fs-sentinel/large');
const { quietIn } = require('../../capture/fs-sentinel/quiet');
const { createUnread, unreadOf, compare, codesOf } = require('../../capture/fs-sentinel/unread');
const { fingerprint, fingerprintHash, onRedactionList } = require('./redact');
const { regularBytes } = require('./regular-file');
const { readFileNow, chunksNow, saysGone, goneNow } = require('../../store/no-wait');

const DEBOUNCE_MS = 150;
const MIB = 1024 * 1024;
const BUDGET = { folders: 25000, files: 250000, textBytes: 512 * MIB, intakeFolders: 50000, intakeFiles: 500000, intakeTextBytes: 1024 * MIB }; // WB2, WB3
const MAX_PENDING = 20000; // WB5
const WATCHED_ANYWAY = '.orunmila'; // N3
const MAX_REFS = 20;

/** W3: the folders at the top of a root the Sentinel skips by design (single-name entries of its ignore list). */
const topSkipped = (ignore) => [...new Set(ignore.map((e) => String(e).replace(/\/+$/, '').replace(/^\.\//, '')).filter((n) => n && !n.includes('/')))];

/** W3: what .git's HEAD names: a ref (refs/heads/x) or a commit; null when it cannot be read. */
function readHead(gitDir) {
  try {
    const t = readFileNow(path.join(gitDir, 'HEAD'), 'utf8').trim();
    return t.startsWith('ref: ') ? t.slice(5) : t.slice(0, 40) || null;
  } catch {
    return null;
  }
}

function countLines(diff) {
  let added = 0;
  let removed = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+') && !l.startsWith('+++')) added++;
    else if (l.startsWith('-') && !l.startsWith('---')) removed++;
  }
  return { added, removed };
}

/**
 * A file's state: { size, fingerprint, buf (text within the limit, else null), binary, big, mtimeMs, ctimeMs, fresh (FT:
 * read so soon after it was written that its times cannot tell a later write; hasher.js) }, or null when no regular file
 * is there. UR: one that is there and cannot be read is { unread (the error's code), size, mtimeMs, ctimeMs }, never
 * null. WB4: a file within the limit is read once, at most `limit` bytes; one over it (or grown past it since its stat) is read in chunks and hashed as it goes, never held whole. A text file within the limit that could only be read
 * in chunks (it shrank meanwhile) has no text: a change to it has no diff, and a gap says so (change below).
 */
function snapFile(abs, limit, key) {
  try {
    const from = Date.now();
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    const times = { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, fresh: freshAt(st, from) }; // from before the read: a change during it moves them again
    if (st.size <= limit) {
      const buf = regularBytes(abs, limit);
      if (buf !== null) {
        const binary = looksBinary(buf);
        return { size: buf.length, fingerprint: fingerprint(abs, buf, key), buf: binary ? null : buf, binary, big: false, ...times };
      }
    }
    const h = fingerprintHash(abs, key);
    let binary = false;
    const { size } = chunksNow(abs, (chunk, at) => {
      if (at === 0) binary = looksBinary(chunk); // looksBinary reads the first 8 KiB, within the first chunk
      h.update(chunk);
    });
    return { size, fingerprint: h.digest(), buf: null, binary, big: size > limit, ...times };
  } catch (e) {
    return unreadOf(abs, e); // UR: gone, or there and refused
  }
}
/** WB3, WB4: a text file the Sentinel holds no copy of (its budget was full, or it could only be read in chunks). */
const textless = (s) => Boolean(s) && !s.binary && !s.big && !s.buf;

const ignoreFor = (root) => effectiveIgnore(root).filter((e) => String(e).replace(/\/+$/, '') !== WATCHED_ANYWAY);

function createSentinels({ clock, key, diffOf, emit, debounceMs = DEBOUNCE_MS, maxPending = MAX_PENDING, budget = {}, onBlind = null, settleMs, sweepMs = SWEEP_MS, unreadMs, unreadEveryMs, largeBytes = LARGE_BYTES, largeRun, maxWaitMs }) {
  const watched = new Map(); // root -> { users, walker, store, pending, limit, ignore, bytes, blind, textFull }
  const b = { ...BUDGET };
  for (const k of Object.keys(BUDGET)) if (budget && Number.isFinite(budget[k]) && budget[k] >= 0) b[k] = budget[k];

  const snap = (abs, limit) => snapFile(abs, limit, key);

  /** WB2, WB3: what every root's watch holds now, and the budget left to `w` given the others. */
  function totals() {
    const t = { folders: 0, files: 0, bytes: 0 };
    for (const x of watched.values()) {
      t.folders += x.walker && !x.blind ? x.walker.watcherCount() : 0;
      t.files += x.store.size;
      t.bytes += x.bytes;
    }
    return t;
  }
  const mine = (w) => ({ folders: w.walker && !w.blind ? w.walker.watcherCount() : 0, files: w.store.size, bytes: w.bytes });
  const capOf = (w, own, all, k) => Math.max(0, Math.min(b[own], b[all] - (totals()[k] - mine(w)[k])));
  const folderCap = (w) => capOf(w, 'folders', 'intakeFolders', 'folders');
  const fileCap = (w) => capOf(w, 'files', 'intakeFiles', 'files');
  const textCap = (w) => capOf(w, 'textBytes', 'intakeTextBytes', 'bytes');
  const mib = (n) => `${Math.round((n / MIB) * 10) / 10} MiB`;

  /** WB3: a file's state as the store keeps it: its text only while the text budget allows. */
  function hold(root, w, s) {
    if (!s || !s.buf) return s;
    const cap = textCap(w);
    if (w.bytes + s.buf.length <= cap) {
      w.bytes += s.buf.length;
      return s;
    }
    if (!w.textFull) {
      w.textFull = true;
      gap(root, `the text of more files under ${root}: the Sentinel's text budget (${mib(b.textBytes)} for one folder, ${mib(b.intakeTextBytes)} for every folder watched together) is full, so it keeps no copy of their text; a change to one of them is still recorded, without its diff (ORUNMILA_SENTINEL_MAX_TEXT_MB raises it)`);
    }
    return { ...s, buf: null };
  }
  /** WB3: a file's held copy leaves the store, and its text the count. */
  function drop(w, abs) {
    const old = w.store.get(abs);
    if (old && old.buf) w.bytes -= old.buf.length;
    w.store.delete(abs);
  }

  /** WB2: past its folders or files budget, a root's watch stops: nothing held, one gap, and the router told at once. */
  function blindRoot(root, w, kind, limit) {
    if (w.blind) return;
    w.blind = kind;
    for (const p of w.pending.values()) clearTimeout(p.timer);
    w.pending.clear();
    w.unread.close();
    w.dropping = false;
    w.walker.close();
    closeSkips(w);
    w.store.clear();
    w.bytes = 0;
    const own = kind === 'folders' ? b.folders : b.files;
    const all = kind === 'folders' ? b.intakeFolders : b.intakeFiles;
    w.blindLost = `changes under ${root}: it holds more than ${limit} ${kind} the Sentinel could take on (its budget: ${own} ${kind} for one folder, ${all} for every folder watched together), so the Sentinel stopped watching it and holds none of its files; a change there is not seen live, and this session's hooks are still recorded (${kind === 'folders' ? 'ORUNMILA_SENTINEL_MAX_FOLDERS' : 'ORUNMILA_SENTINEL_MAX_FILES'} raises it)`;
    gap(root, w.blindLost);
    if (onBlind) onBlind(root, kind);
  }

  /**
   * BW1: a sweep found folders under root the watch did not hold (a new watch not yet live when they were made, the 16
   * Dec blind Sentinel): one gap names them and the window, from the sweep before to this one. The walker watches them
   * now, and their files went to onPath, so each that differs from what the store held is recorded, as the sweep found it
   * (after its debounce; one past maxPending is dropped, and that gap says so).
   */
  function unheld(root, w, rels, { since, at }) {
    if (w.blind) return;
    const n = rels.length;
    const list = n > 10 ? `${rels.slice(0, 10).join(', ')} and ${n - 10} more` : rels.join(', ');
    const them = n === 1 ? 'it' : 'them';
    gap(root, `changes under ${root} in ${n === 1 ? 'a folder' : `${n} folders`} the watch did not hold (${list}): a sweep found ${them} at ${new Date(at).toISOString()}, so a change there after ${new Date(since).toISOString()} was not seen live; the Sentinel watches ${them} now and records each file that differs, as this sweep found it`, null, { unheld: unheldDetail(rels, since, at) });
  }

  /** F5 (Fable's 1.2.1 check): the words of the gap a stopped watch of `root` wrote, or null: a session that joins it later is told the same. */
  function blindWords(root) {
    const w = watched.get(root);
    return w && w.blind ? w.blindLost : null;
  }

  /** The words of the gap for a part of root the walker could not watch or read (N2). */
  const attachLost = (root, err) => `the Sentinel's watch of part of ${root}: ${err.message}; changes there ${err.past ? 'were not recorded live then' : 'are not recorded live'}`;

  /**
   * BW1e (Fable's final review of the 1.2.1 fix round, F2): the words of every gap a session that joins root's watch now
   * is told, as the sessions watching then were: the stopped watch's (F5), else one for each folder the walker cannot
   * watch now (it names such a folder once, to the sessions watching then). None when root is not watched.
   */
  function joinWords(root) {
    const w = watched.get(root);
    if (!w) return [];
    const blind = blindWords(root);
    if (blind) return [{ lost: blind }];
    return w.walker.unwatchable().map((err) => ({ lost: attachLost(root, err), ...partOf(err) }));
  }

  /** UH (1.3.0): what an error of the walker's leaves not watched, as a gap's detail (walker.js `unheld`). */
  const partOf = (err) => (err.unheld ? { unheld: unheldDetail([err.unheld.folder], err.unheld.since, err.unheld.until) } : {});

  function gap(root, lost, at, more = {}) {
    const now = at || clock();
    emit(root, { schema_version: 1, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: null, says: 'gap', detail: { lost, root, ...more }, cause_hint: null }, []);
  }

  const relOf = (root, abs) => path.relative(root, abs).split(path.sep).join('/');
  /** Every file the watch of w holds: those it read, and those it was refused (UR). */
  const heldBy = (w) => [...new Set([...w.store.keys(), ...w.unread.paths()])];

  /** UR: a change to a file that is there and cannot be read: its size is known, its text is not. */
  function changedUnread(root, w, abs, u) {
    const prev = w.store.get(abs);
    const detail = { root, size: u.size };
    if (u.there) detail.fingerprint_before = prev && !u.marked ? prev.fingerprint : null;
    Object.assign(detail, { fingerprint: null, entry: 'unreadable', lines_added: null, lines_removed: null });
    emit(root, { schema_version: 1, source: 'sentinel', agent: null, turn: null, sub_agent: null, observed_at: u.at.wall, mono_ns: u.at.mono, target: { kind: 'file', path: relOf(root, abs) }, says: u.there ? 'modified' : 'created', detail, cause_hint: null }, []);
  }

  /** UR: the files whose text is not known, named in one gap. */
  function lostText(root, list) {
    const n = list.length;
    const names = list.slice(0, 10).map(([abs]) => relOf(root, abs)).join(', ') + (n > 10 ? ` and ${n - 10} more` : '');
    const [it, is] = n === 1 ? ['it', 'is'] : ['they', 'are'];
    gap(root, `the text of ${n === 1 ? 'a file' : `${n} files`} under ${root} (${names}): ${it} ${is} there and could not be read (${codesOf(list)}), so what changed in ${n === 1 ? 'it' : 'them'} is not known; a later change is recorded by size and time only, until ${it} can be read again`);
  }

  function change(root, w, abs, at, reading) {
    if (w.blind) return; // WB2: a stopped watch records nothing
    const prev = w.store.get(abs) || null;
    const next = reading === undefined ? snap(abs, w.limit) : reading;
    if (next && next.unread) return w.unread.met(abs, at, next, prev); // UR: there, and refused: never a deletion
    const u = w.unread.take(abs);
    const c = compare(prev, u, next, Boolean(prev && next) && prev.fingerprint === next.fingerprint);
    const rel = relOf(root, abs);
    const unknownBefore = () => gap(root, `the text of ${rel} until now: it was there and could not be read (${u.code}), so what changed in it until then is not known`, at); // UR
    if (!c.says) {
      if (!next) {
        // RN-F01w (the 1.2.0 release's first Windows run): a path never held that is gone may be a removed folder whose
        // own watch ended before it reported its files (Windows); each file held under it is recorded as deleted.
        const prefix = abs + path.sep;
        if (goneNow(abs)) for (const k of heldBy(w)) if (k.startsWith(prefix) && goneNow(k)) change(root, w, k, at);
        return; // never known, now gone (or not a file)
      }
      if (prev) Object.assign(prev, { mtimeMs: next.mtimeMs, ctimeMs: next.ctimeMs, fresh: next.fresh }); // a touch without a change
      else w.store.set(abs, hold(root, w, next)); // UR: refused since the watch began, read now, and nothing of it had moved
      if (c.owed) unknownBefore();
      if (!prev && w.store.size > fileCap(w)) blindRoot(root, w, 'files', fileCap(w));
      return;
    }
    const says = c.says;
    const detail = { root };
    if (next) detail.size = next.size;
    if (says !== 'created') detail.fingerprint_before = c.before === 'text' ? prev.fingerprint : null;
    detail.fingerprint = next ? next.fingerprint : null;
    const keep = [];
    let lost = false;
    let unheld = false; // WB3, WB4: no copy of its text was held, so no diff
    if (onRedactionList(abs)) {
      Object.assign(detail, { lines_added: null, lines_removed: null }); // its diff would hold the values (line 249)
    } else if ((prev && prev.binary) || (next && next.binary)) {
      Object.assign(detail, { lines_added: null, lines_removed: null, no_diff: 'binary' });
    } else if ((prev && prev.big) || (next && next.big)) {
      Object.assign(detail, { lines_added: null, lines_removed: null, no_diff: 'too_large' });
    } else if (c.before === 'unknown') {
      Object.assign(detail, { lines_added: null, lines_removed: null }); // UR: nothing to compare it with
    } else if (textless(prev) || textless(next)) {
      Object.assign(detail, { lines_added: null, lines_removed: null });
      unheld = true;
    } else {
      const diff = diffOf(prev ? prev.buf.toString('utf8') : '', next ? next.buf.toString('utf8') : '', rel);
      if (diff) {
        const lines = countLines(diff);
        Object.assign(detail, { lines_added: lines.added, lines_removed: lines.removed });
        keep.push({ slot: 'diff_ref', text: diff });
      } else {
        Object.assign(detail, { lines_added: null, lines_removed: null });
        lost = true;
      }
    }
    // WB3: kept with its text only while the budget allows (the diff above was made from the text just read); its old
    // copy leaves the count first, so a file's text is counted once.
    drop(w, abs);
    if (next) w.store.set(abs, hold(root, w, next));
    emit(root, { schema_version: 1, source: 'sentinel', agent: null, turn: null, sub_agent: null, observed_at: at.wall, mono_ns: at.mono, target: { kind: 'file', path: rel }, says, detail, cause_hint: null }, keep);
    if (lost) gap(root, `the diff of a change to ${rel}: it came back empty from a changed text file, so no diff program ran (NF30)`, at);
    if (unheld) gap(root, `the diff of a change to ${rel}: the Sentinel held no copy of its text ${textless(prev) ? 'before the change' : 'after it'}, because its text budget was full or the file changed while it was read; the change itself is recorded, with its fingerprints`, at);
    if (c.owed) unknownBefore();
    // WB2: a file the store cannot take on stops the watch, after this change is recorded.
    if (!prev && next && w.store.size > fileCap(w)) blindRoot(root, w, 'files', fileCap(w));
  }

  /** `initial` (SN1, LD294): abs -> state, read off the intake's thread; a file it does not hold is read here. */
  function watch(root, limit, initial = null, { depth = 'tree' } = {}) {
    const have = watched.get(root);
    if (have) {
      have.users++;
      // Step 2.2 (O, 18 Dec: "orunmila shouldnt miss anything"): a root held folder-only and now asked for whole (a
      // worktree followed where a peer session follows its top folder only) is watched whole from now on, for all of them.
      if (have.folderOnly && depth !== 'folder' && !have.blind) deepen(root, have, initial);
      return;
    }
    const folderOnly = depth === 'folder'; // W2: this folder's own files; nothing under it, and no summary
    const ignore = folderOnly ? [] : ignoreFor(root);
    const w = { users: 1, folderOnly, store: new Map(), pending: new Map(), limit, ignore, walker: null, skipped: new Map(), skipWatchers: [], skipNames: folderOnly ? [] : topSkipped(ignore), git: { head: null, refs: new Set() }, raw: 0, bytes: 0, blind: null, textFull: false, rootId: rootIdOf(root) || null };
    w.unread = createUnread({
      read: (abs) => snap(abs, w.limit),
      done: (abs, at, r) => record(root, w, abs, at, r),
      changed: (abs, u) => changedUnread(root, w, abs, u),
      lost: (list) => lostText(root, list),
      now: clock,
      looksMs: unreadMs,
      everyMs: unreadEveryMs,
    });
    // LF (1.3.0): a very large file's change is recorded once a worker has read it, stamped at its own time.
    w.large = createLarge({ bytes: largeBytes, run: largeRun, read: { module: __filename, fn: 'snapFile', args: (abs) => [abs, w.limit, key] }, done: (abs, at, reading) => { if (watched.get(root) === w) record(root, w, abs, at, reading); } });
    watched.set(root, w);
    begin(root, w, initial);
  }

  /**
   * Step 2.2: a folder-only watch made whole. The whole watch starts before the folder-only one closes, so a change in
   * between reaches one of them (the debounce makes two sightings one mark); a file already held keeps its state, and one
   * the whole watch leaves out by design (.gitignore, a skipped folder) is held no more.
   */
  function deepen(root, w, initial) {
    const old = w.walker;
    w.folderOnly = false;
    w.ignore = ignoreFor(root);
    w.skipNames = topSkipped(w.ignore);
    const listed = new Set(begin(root, w, initial));
    old.close();
    if (!w.blind) for (const k of heldBy(w)) if (!listed.has(k)) {
      drop(w, k);
      w.unread.take(k);
    }
  }

  /** The walker of w's depth started on root, and the files it lists held (a file already held keeps its state). */
  function begin(root, w, initial) {
    const folderOnly = w.folderOnly;
    const ignore = w.ignore;
    const isDir = (rel) => {
      try {
        return fs.statSync(path.join(root, rel)).isDirectory();
      } catch {
        return false;
      }
    };
    w.walker = createWalker({
      root,
      isIgnored: folderOnly ? (rel) => rel.includes(path.sep) || isDir(rel) : (rel) => isIgnored(rel, ignore),
      maxDirs: () => folderCap(w), // WB2
      maxFiles: () => fileCap(w),
      onBudget: (kind, cap) => blindRoot(root, w, kind, cap),
      settleMs, // BW1: the walker's own (1000 ms) unless given
      sweepMs: folderOnly ? 0 : sweepMs, // BW1: a folder-only watch has no folder under it to lose
      onUnwatched: (rels, info) => unheld(root, w, rels, info),
      onSkipped: (abs) => skippedChange(root, w, abs), // W3
      held: { differs: (f) => differs(w, f), files: () => heldBy(w) }, // BW4
      onPath: (abs) => {
        w.raw += 1; // R3c-1: every path event the walker hands over, for health()
        const at = clock(); // the last raw event of a burst stamps the mark
        const prev = w.pending.get(abs);
        if (!prev && w.pending.size >= maxPending) {
          // T32 (test 32, LD374): flooded past its limit, the Sentinel drops what comes after it, and says so once per flood.
          if (!w.dropping) gap(root, `changes under ${root}: more than ${maxPending} paths were waiting at once, so the Sentinel dropped the rest of this flood and did not record them live; the closeout's rescan reads the folder again only when the live path is on (ORUNMILA_OPON_LIVE=1, or the judge on), and with it off nothing reads them again`, at);
          w.dropping = true;
          return;
        }
        if (prev) clearTimeout(prev.timer);
        const since = prev ? prev.since : performance.now(); // QW: its first change not read yet
        const timer = setTimeout(() => {
          w.pending.delete(abs);
          if (!w.pending.size) w.dropping = false; // the flood has drained: a later one is named again
          if (watched.get(root) !== w) return;
          if (!w.large.take(abs, at)) change(root, w, abs, at); // LF: a very large file is read in a worker
        }, quietIn(debounceMs, maxWaitMs, performance.now() - since));
        w.pending.set(abs, { timer, at, since });
      },
      onError: (err) => gap(root, attachLost(root, err), null, partOf(err)),
    });
    const listed = w.walker.start();
    for (const f of w.blind ? [] : listed) {
      if (w.store.has(f)) continue; // step 2.2, deepened: held already
      const s = initial && initial.has(f) ? initial.get(f) : snap(f, w.limit);
      if (s && s.unread) w.unread.begin(f, s); // UR: there, and refused
      else if (s) w.store.set(f, hold(root, w, s)); // WB3
    }
    if (!w.blind) for (const name of w.skipNames) skipWatch(root, w, name); // W3
    return listed;
  }

  /** W3: a change under a skipped folder at the top of root, from root's own watch: counted, and its shallow watch begun. */
  function skippedChange(root, w, abs) {
    if (w.blind) return;
    const name = path.relative(root, abs).split(path.sep)[0];
    if (!w.skipNames.includes(name)) return; // a skipped name deeper in the tree: not summarised
    bump(w, name);
    skipWatch(root, w, name, abs === path.join(root, name)); // #14: the folder itself changed (removed, made, renamed): watched anew
  }
  /** W3: a skipped folder's watches closed and forgotten. */
  function closeSkips(w, name = null) {
    for (const x of w.skipWatchers) {
      if (name !== null && x.name !== name) continue;
      try {
        x.fw.close();
      } catch {
        /* already gone */
      }
    }
    w.skipWatchers = name === null ? [] : w.skipWatchers.filter((x) => x.name !== name);
  }
  const identity = (st) => `${st.dev}:${st.ino}:${st.birthtimeMs}`;
  const bump = (w, name) => w.skipped.set(name, (w.skipped.get(name) || 0) + 1);

  /**
   * W3: one shallow watch on root/name, a folder skipped by design: each change counted; .git's HEAD and refs read.
   * #14 (TODO.md, read from code: Linux ends a watch when its folder is removed): a folder removed and made again
   * (`rm -rf node_modules`, then an install) is watched again: when root's own watch reports a change to the folder
   * itself (`anew`), or its watch ended, or the folder there is no longer the one it watched (an inode can be reused at
   * once, so `anew` does not rest on it), its watch is closed and begun anew on the folder there now.
   */
  function skipWatch(root, w, name, anew = false) {
    const dir = path.join(root, name);
    let st;
    try {
      st = fs.statSync(dir);
    } catch {
      st = null;
    }
    const have = w.skipWatchers.filter((x) => x.name === name);
    if (have.length) {
      if (!anew && st && st.isDirectory() && have.every((x) => !x.ended) && have[0].id === identity(st)) return; // the same folder, still watched
      closeSkips(w, name);
    }
    if (!st || !st.isDirectory()) return; // not there yet: root's own watch sees it appear (skippedChange)
    const id = identity(st);
    const add = (d, on) => {
      try {
        const fw = fs.watch(d, { persistent: true }, (ev, f) => {
          if (watched.get(root) !== w) return;
          bump(w, name);
          on(f ? String(f) : null);
        });
        const entry = { name, fw, id, ended: false };
        fw.on('error', () => {
          entry.ended = true; // #14: the next change seen at the top of root watches it again
          try {
            fw.close(); // a folder removed or not readable: its changes are no longer counted
          } catch {
            /* already closed */
          }
        });
        fw.on('close', () => {
          entry.ended = true;
        });
        w.skipWatchers.push(entry);
      } catch {
        /* not watchable: its changes are not counted */
      }
    };
    if (name !== '.git') return add(dir, () => {});
    w.git.head = readHead(dir);
    add(dir, (f) => {
      if (f === 'HEAD') w.git.head = readHead(dir);
      if (f === 'packed-refs') w.git.refs.add('packed-refs');
    });
    const heads = path.join(dir, 'refs', 'heads'); // none there: add() watches nothing
    add(heads, (f) => f && w.git.refs.add(`refs/heads/${f.split(path.sep).join('/')}`));
  }

  /** W3: the counts and .git's state since root's watch began. */
  function summary(root) {
    const w = watched.get(root);
    if (!w) return { skipped: {}, git: null };
    const skipped = Object.fromEntries([...w.skipped].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    const git = w.git.head !== null || w.git.refs.size ? { ...(w.git.head !== null ? { head: w.git.head } : {}), refs: [...w.git.refs].sort().slice(0, MAX_REFS) } : null;
    return { skipped, git };
  }

  /**
   * SG1: each path still waiting out its debounce is read and recorded now, as its timer would have done. SG1b: one that
   * cannot be read or recorded is named in a gap, and the rest are still recorded; if the gap cannot be written either,
   * nothing more is said of it, and the stop goes on.
   */
  function record(root, w, abs, at, reading, waited = '') {
    try {
      change(root, w, abs, at, reading);
    } catch (e) {
      try {
        gap(root, `a change to ${relOf(root, abs)}${waited}: it could not be recorded (${e.message})`, at);
      } catch {
        /* the gap could not be written either: the stop goes on */
      }
    }
  }
  function flushRoot(root, w) {
    for (const [abs, at] of w.large.flush()) record(root, w, abs, at, undefined, ' still waiting when the watch ended');
    for (const [abs, p] of [...w.pending]) {
      clearTimeout(p.timer);
      w.pending.delete(abs);
      record(root, w, abs, p.at, undefined, ' still waiting when the watch ended');
    }
    w.dropping = false;
    try {
      w.unread.settle(); // UR: a file it was refused is looked at once more, and said, not left to a look that may not come
    } catch {
      /* what it says could not be written: the stop goes on (SG1b) */
    }
    // N2 (W122's own check): a folder refused again before the next sweep is named now, while the sessions still watch:
    // a release and a stop flush here before the watch ends. A stopped watch's gap already says it holds nothing.
    try {
      if (!w.blind) w.walker.nameOwed();
    } catch {
      /* the gap could not be written: the stop goes on (SG1b) */
    }
  }

  function close(root, w) {
    flushRoot(root, w); // SG1: a change from the watch's last moment is recorded, never cleared unread
    w.unread.close();
    w.walker.close();
    closeSkips(w);
    watched.delete(root);
  }

  function unwatch(root) {
    const w = watched.get(root);
    if (!w) return;
    if (--w.users <= 0) close(root, w);
  }

  const roots = () => [...watched.keys()].sort();

  /** W1 (fix round 3): how many folders the watch of `root` holds open now; 0 when root is not watched. R3c-1: and how many
   * paths wait, whether a flood is being dropped, and how many path events reached it, so a caller can wait on the
   * Sentinel's own state rather than a fixed time. */
  function health(root) {
    const w = watched.get(root);
    if (!w) return { watchers: 0, pending: 0, dropping: false, raw: 0 };
    return { watchers: w.walker.watcherCount(), pending: w.pending.size + w.unread.waiting() + w.large.waiting(), dropping: Boolean(w.dropping), raw: w.raw };
  }

  /** SG1; SG1b: `only`, the roots to flush (a session's own, at its release); every root without it. */
  function flush(only = null) {
    for (const [root, w] of [...watched]) if (!only || only.includes(root)) flushRoot(root, w);
  }

  /**
   * Step 2.2: root itself was removed (a worktree git removed; WT28: any watched root, through replaced() below). macOS
   * reports no change under a watched folder that is itself removed (measured 18 Dec: a file or a folder removed inside
   * the root is reported, the root removed is not; `rm -rf` of the root, three files gone, nothing recorded), so
   * what waits is recorded first (SG1), then each file the watch held that is not on disk now is recorded as deleted, as
   * the Sentinel finds it, stamped now; past maxPending of them, the rest are named in one gap (T32's rule). Where the
   * deletions were reported (Linux, Windows), the watch holds them no more, and nothing is recorded twice. How many marks.
   */
  function gone(root) {
    const w = watched.get(root);
    if (!w || w.blind) return 0;
    flushRoot(root, w);
    const at = clock();
    const missing = heldBy(w).filter(goneNow).sort(); // UR: gone, not only out of reach
    const take = missing.slice(0, maxPending);
    for (const k of take) change(root, w, k, at);
    if (missing.length > take.length) gap(root, `the deletion of ${missing.length - take.length} more files under ${root}: the folder was removed, and more than ${maxPending} files the Sentinel held there were gone at once, so it recorded the first ${maxPending} and not the rest`, at);
    return take.length;
  }

  /**
   * BW4, WT29: whether a file there is not as w holds it, told by its size and times alone, so none is read for it. One
   * the watch was refused has looks of its own (UR); one it cannot look at now is looked at by its own change. FT: one
   * held `fresh` may differ, its size and times the same: it is read again too (`sure` leaves it out).
   */
  function differs(w, f, sure = false) {
    if (w.unread.holds(f)) return false;
    const held = w.store.get(f);
    if (!held || (held.fresh && !sure)) return true;
    try {
      const st = fs.statSync(f);
      return held.size !== st.size || held.mtimeMs !== st.mtimeMs || held.ctimeMs !== st.ctimeMs;
    } catch {
      return true;
    }
  }

  /**
   * WT29 (1.3.0): a last look at each root in `only`, as a session ends: what waits is recorded, then each file whose size
   * or times are not those the watch holds, each it does not hold, and each it holds that is gone is looked at, and one
   * that differs is recorded as this look found it, stamped now. A file that has not moved is not read, unless it is held
   * `fresh` (FT). Past maxPending, the rest are named in one gap (T32's rule). Returns how many had moved, of those it took.
   */
  function recheck(only) {
    let looked = 0;
    for (const root of only) {
      const w = watched.get(root);
      if (!w || w.blind) continue;
      flushRoot(root, w);
      const asked = w.walker.walk(root).filter((f) => differs(w, f));
      const moved = asked.filter((f) => differs(w, f, true));
      const sure = new Set(moved);
      const fresh = asked.filter((f) => !sure.has(f)); // FT: read again, and never counted as changed until they are
      if (w.blind) continue; // the walk went past its budget, and a gap said so
      moved.push(...heldBy(w).filter(goneNow));
      moved.sort();
      const at = clock();
      const take = moved.slice(0, maxPending);
      for (const f of [...take, ...fresh]) record(root, w, f, at);
      const rest = moved.length - take.length;
      if (rest) gap(root, `${rest} more file${rest === 1 ? '' : 's'} changed under ${root}: the last look at it, as the session ended, found more than ${maxPending} the watch had not reported, so the Sentinel recorded the first ${maxPending} and not the rest`, at);
      looked += take.length;
    }
    return looked;
  }

  /**
   * WT28: the folder at root now, or null when there is none: its device and inode, and its birth time where the system
   * keeps one apart from its last change (Linux can give a folder made again the inode of the one removed, as CI run
   * 50305187945 showed for a file; without statx, a folder's birth time reads as its last change and equals it: BW1d,
   * C2). `bt` is decided when the watch begins: true, false, or undefined (decide it from this reading). UR: undefined
   * when the system will not say (no permission to look): a folder out of reach is not a folder removed.
   */
  function rootIdOf(root, bt) {
    try {
      const st = fs.statSync(root);
      if (!st.isDirectory()) return null;
      const own = bt === undefined ? st.birthtimeMs !== st.ctimeMs : bt;
      return { key: `${st.dev}:${st.ino}${own ? `:${st.birthtimeMs}` : ''}`, bt: own };
    } catch (e) {
      return saysGone(e) ? null : undefined;
    }
  }
  const sameRoot = (a, b) => (a === null || b === null ? a === b : a.key === b.key);

  /**
   * WT28 (O, 18 Dec: "orunmila shouldnt miss anything"): each root in `only` whose folder is no longer the one its watch
   * holds (removed whole, or removed and made again) is acted on, once: what waits is recorded, then each file the watch
   * held that is gone is recorded as deleted (gone()), and one gap says the folder was removed, stamped when found; a
   * folder made again in its place is swept at once (the walker watches it anew, each file in it that differs from what
   * the watch held is recorded, and the sweep's own gap names the window). The router calls this at each command's end
   * and each watch beat. Where the system did report the deletions (Linux, Windows), the watch holds those files no more,
   * and nothing is recorded twice. Returns the roots acted on.
   */
  function replaced(only) {
    const acted = [];
    for (const root of only) {
      const w = watched.get(root);
      if (!w || w.blind) continue;
      const id = rootIdOf(root, w.rootId ? w.rootId.bt : undefined);
      if (id === undefined || sameRoot(id, w.rootId)) continue;
      const was = w.rootId;
      w.rootId = id;
      const n = gone(root);
      if (was !== null) {
        const at = clock();
        gap(root, `changes under ${root}: the folder itself was removed${id ? ' and made again' : ''}, which a watch does not report file by file on every system (macOS reports nothing under it); the Sentinel found it at ${at.wall}, recorded each file it held there that is gone as deleted (${n}), stamped then, not when removed, and ${id ? 'watches the folder there now' : 'looks for it again at each command\'s end and each watch beat'}; a file made and removed in between is not seen`, at);
      }
      if (id !== null) {
        w.walker.forget(); // its watches were on the folder removed (Linux ends them; a reused inode would read as held)
        w.walker.sweep();
      }
      acted.push(root);
    }
    return acted;
  }

  /** LF: a very large file as the watch of `root` holds it, where its size and times have not moved since; else null (read it). */
  function heldLarge(root, abs) {
    const w = watched.get(root);
    const h = w && !w.blind ? w.store.get(abs) : null;
    if (!h || h.size <= largeBytes || differs(w, abs) || fs.lstatSync(abs).isSymbolicLink()) return null;
    return { exists: true, size: h.size, fingerprint: h.fingerprint };
  }

  function stop() {
    for (const [root, w] of [...watched]) close(root, w);
  }

  return { watch, unwatch, roots, flush, gone, recheck, replaced, stop, ignoreFor, health, heldLarge, summary, blindWords, joinWords, sweepMs };
}

module.exports = { createSentinels, snapFile, ignoreFor, DEBOUNCE_MS, BUDGET, MAX_PENDING };
