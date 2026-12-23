// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/fs-sentinel/unread.js — the files a Sentinel watches that are there and cannot be read (UR, 1.3.0; found
 * 22 Dec 2026; both Sentinels keep one of these).
 *
 * A Sentinel reads a file after each event for it. A read the system refuses (no permission, another program's lock on
 * Windows, no file handle left, a disk error) says nothing of the file's being there; both Sentinels recorded such a
 * file as deleted. It is looked at again after LOOKS_MS, as a virus scanner or an editor soon lets go. Still refused, it
 * is judged by what a stat says of it, against what was last known:
 *
 *   its size or modified time moved   a change, its text unknown (`changed`), and its name in a gap (`lost`)
 *   only its change time moved        the gap alone: its permissions changed, or its modified time was set back, and
 *                                     whether its text changed is not known
 *   nothing moved                     nothing to say: it is only locked
 *
 * and looked at again every EVERY_MS from then on, as no event comes when a lock ends.
 *
 *   createUnread({ read, done, changed, lost, now, looksMs?, everyMs?, most? })
 *     read(abs)          the Sentinel's own reading: null when nothing (or no regular file) is there, `unread` (the
 *                        error's code) with { size, mtimeMs, ctimeMs } when it is there and cannot be read (unreadOf)
 *     done(abs, at, r)   it can be read again, or is gone: the Sentinel's own comparison goes on with that reading
 *     changed(abs, u)    record a change with its text unknown; u.there false: the record does not say it is there yet
 *     lost(list)         [[abs, u], ...]: files whose text is not known, each given once
 *     now()              the time a look finds something at, once a file's own event is long past
 *     .met(abs, at, r, held)  a reading that was refused, at an event's time; held: the last one that was not, or null
 *     .begin(abs, r)     refused as the watch begins: it is there, and nothing is owed until something of it moves
 *     .take(abs)         its entry, taken off the list: it was read, or it is gone
 *     .waiting()         how many have something to say of them that is not said yet: moved, and within their first looks
 *     .paths()           the files on the list
 *     .settle()          a flush: each looked at once more now, and what is still refused is said without waiting
 *     .close()           no more looks
 *
 *   compare(prev, u, next, same)  what a reading that was not refused says (below)
 *   refusedBy(err)  true when a failed call was refused (no permission, a lock, no handle left), so what is there is not known
 *
 * At most `most` files past their first looks are looked at a time, in turn, so a folder of thousands never holds the
 * process for long.
 */

const fs = require('fs');
const { saysGone } = require('../../store/no-wait');

const LOOKS_MS = [300, 600, 1200];
const EVERY_MS = 60000;
const MOST = 1000;
const NOT_A_FILE = new Set(['ENOTREG', 'EISDIR', 'ELOOP']); // a pipe, a socket, a device; a folder; links that lead nowhere

const stamp = ({ size, mtimeMs, ctimeMs }) => ({ size, mtimeMs, ctimeMs });

/** Whether a failed call says the system would not let it look or read: not that nothing (or no regular file) is there. */
const refusedBy = (err) => Boolean(err) && typeof err.code === 'string' && !saysGone(err) && !NOT_A_FILE.has(err.code);

/** What a failed read of abs says: null when no regular file is there, else its code and what a stat says of it. */
function unreadOf(abs, err) {
  if (!err || typeof err.code !== 'string') throw err; // not the system's word (no install key): the caller's to see
  if (!refusedBy(err)) return null;
  const unread = err.code;
  try {
    const st = fs.statSync(abs);
    return st.isFile() ? { unread, ...stamp(st) } : null;
  } catch (e) {
    return saysGone(e) ? null : { unread, size: null, mtimeMs: null, ctimeMs: null };
  }
}

/** '' when nothing of the file moved, 'touched' when only its change time did (or a stat is refused too), else 'changed'. */
function moved(known, now) {
  if (!known) return 'changed';
  if (now.size === null) return 'touched';
  if (now.size !== known.size || now.mtimeMs !== known.mtimeMs) return 'changed';
  return now.ctimeMs === known.ctimeMs ? '' : 'touched';
}

/**
 * What a reading that was not refused says, against what the Sentinel held: `prev`, the last text it read, or null;
 * `u`, the file's entry when it was refused since (take), or null; `next`, the reading (null: nothing is there);
 * `same`, whether prev's text and next's are equal.
 *   says    'created', 'modified', 'deleted', or null: nothing to record (never there, a touch, or a first reading of a
 *           file that has not moved)
 *   before  'text' when prev is what was there before the change, 'unknown' when that text was never read
 *   owed    the record has yet to say that a text it needs is not known
 */
function compare(prev, u, next, same) {
  if (!prev && !(u && u.there)) return { says: next ? 'created' : null, before: 'text', owed: false };
  if (prev && !(next && same)) return { says: next ? 'modified' : 'deleted', before: 'text', owed: false };
  if (prev) return { says: u && u.marked ? 'modified' : null, before: 'unknown', owed: false }; // changed unread, and back
  const how = next ? moved(u.known, next) : 'changed';
  return { says: !next ? 'deleted' : how === 'changed' || u.marked ? 'modified' : null, before: 'unknown', owed: how !== '' && !u.named };
}

function createUnread({ read, done, changed, lost, now, looksMs = LOOKS_MS, everyMs = EVERY_MS, most = MOST }) {
  const entries = new Map(); // abs -> { at, code, size, mtimeMs, ctimeMs, known, there, marked, named, told, looks }
  let timer = null;
  let due = Infinity;
  let closed = false;

  /** The next look: the soonest any file is owed. One already due sooner stays. */
  function plan() {
    if (closed || !entries.size) return;
    let ms = everyMs;
    for (const u of entries.values()) if (!u.told) ms = Math.min(ms, looksMs[u.looks]);
    if (timer && due <= Date.now() + ms) return;
    clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(() => {
      timer = null;
      pass(false);
    }, ms);
    if (timer.unref) timer.unref();
  }

  /** Every file of the list looked at once; said: those past their looks, and with `all` each one still refused. */
  function pass(all) {
    const say = [];
    let told = 0;
    try {
      for (const [abs, u] of [...entries]) {
        if (entries.get(abs) !== u || (u.told && ++told > most)) continue;
        const r = read(abs);
        if (!r || !r.unread) {
          done(abs, u.told ? now() : u.at, r);
          continue;
        }
        Object.assign(u, stamp(r), { code: r.unread });
        if (u.told) {
          entries.delete(abs); // to the end of the list, so the next look takes the others first
          entries.set(abs, u);
          if (moved(u.known, u)) u.at = now(); // it moved with no event of its own
        }
        if (u.told || all || ++u.looks >= looksMs.length) say.push([abs, u]);
      }
    } finally {
      speak(say);
      plan();
    }
  }

  function speak(list) {
    const names = [];
    for (const [abs, u] of list) {
      u.told = true;
      const how = moved(u.known, u);
      if (!how) continue;
      if (how === 'changed') {
        changed(abs, u);
        u.there = true;
        u.marked = true;
      }
      if (u.size !== null) u.known = stamp(u);
      if (u.named) continue;
      u.named = true;
      names.push([abs, u]);
    }
    if (names.length) lost(names);
  }

  function met(abs, at, r, held) {
    let u = entries.get(abs);
    if (!u) {
      if (!held && r.size === null) return; // never held, and not even to be looked at: nothing is known of it
      u = { known: held ? stamp(held) : null, there: Boolean(held), marked: false, named: false, told: false, looks: 0 };
      entries.set(abs, u);
    }
    Object.assign(u, stamp(r), { at, code: r.unread });
    if (u.told) speak([[abs, u]]);
    plan();
  }

  function begin(abs, r) {
    if (entries.has(abs)) return; // a watch made whole (step 2.2) lists it again: what is known of it stands
    entries.set(abs, { ...stamp(r), at: now(), code: r.unread, known: stamp(r), there: true, marked: false, named: false, told: false, looks: 0 });
    plan();
  }

  function take(abs) {
    const u = entries.get(abs) || null;
    entries.delete(abs);
    return u;
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    timer = null;
    entries.clear();
  }

  const waiting = () => [...entries.values()].reduce((n, u) => n + (!u.told && moved(u.known, u) ? 1 : 0), 0);
  return { met, begin, take, waiting, paths: () => [...entries.keys()], holds: (abs) => entries.has(abs), settle: () => pass(true), close };
}

/** The codes the files of a list were refused with, each once. */
const codesOf = (list) => [...new Set(list.map(([, u]) => u.code))].join(', ');

module.exports = { createUnread, unreadOf, refusedBy, compare, stamp, codesOf, LOOKS_MS, EVERY_MS };
