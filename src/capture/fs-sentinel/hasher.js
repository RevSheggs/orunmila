// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * hasher.js
 *
 * The thing that turns "the OS told us this path changed" into "the BYTES
 * actually changed." Editors and build tools fire fs events on touch/rename/
 * atomic-swap that don't alter content; without a content compare the sentinel
 * would cry wolf on every save-without-change. (PRD 6.4: ignore touch-without-
 * modify.)
 *
 * It also holds last-known CONTENT, not just the hash, so the emitted event can
 * carry a real unifiedDiff(before, after) — identical in shape to what the hook
 * layer produces, which is what lets the reconciler treat both streams the same.
 *
 * Memory honesty (PRD: "documented, not silent"): keeping full last-content for
 * every file is fine at hobby scale but unbounded on a giant tree. Files larger
 * than MAX_CONTENT_BYTES are tracked by hash ONLY — we still detect THAT they
 * changed, we just can't show a line diff for them (diffFromEmpty=false marks
 * this). Binary files are flagged so the renderer doesn't print garbage. A file
 * is hashed in chunks as it is read, so its size is no limit (1.3.0: Node reads
 * no file over 2 GiB whole, and a larger one was recorded as nothing at all).
 *
 * UR (1.3.0): a file that is there and cannot be read gives { unread, size,
 * mtimeMs, ctimeMs }, never null, so it is never taken for a deletion
 * (unread.js; index.js keeps the list of such files).
 *
 * FT (1.3.0): a system's file times move in steps, so a file read just after it was written can be written again with as
 * many bytes and keep the same times. A snapshot read that soon has `fresh` true: its times cannot say it is unchanged,
 * so whoever compares by them reads it again.
 */

const path = require('path');
const crypto = require('crypto');
const { chunksNow } = require('../../store/no-wait');
const { unreadOf, compare } = require('./unread');

const MAX_CONTENT_BYTES = 2 * 1024 * 1024; // 2 MB: above this we keep hash only.

const STEP_MS = 100; // FT: longer than a step of the clock file times are taken from: up to 10 ms on Linux, 16 on Windows
const WHOLE_MS = 2000; // and than one of a drive that keeps whole seconds, or every other one (exFAT, FAT)

/** FT: whether a file with these times, read at `at` (ms), could be written again and keep them. */
const freshAt = (st, at) => [st.mtimeMs, st.ctimeMs].some((t) => at - t <= (t % 1000 === 0 ? WHOLE_MS : STEP_MS));

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// Heuristic: a NUL byte in the first 8k means "treat as binary" — same trick
// git uses. Good enough to avoid emitting a meaningless text diff for images.
function looksBinary(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * A store mapping absolute path -> { hash, content|null, binary, size, mtimeMs, ctimeMs, fresh }.
 * `content` is null when the file is too large or binary (hash-only tracking).
 */
function createStore() {
  const map = new Map();

  /** Record the current on-disk state as the baseline, WITHOUT emitting. One it was refused is given back, not held (UR). */
  function seed(absPath) {
    const snap = snapshot(absPath);
    if (snap && !snap.unread) map.set(absPath, snap);
    return snap;
  }

  function get(absPath) {
    return map.get(absPath) || null;
  }

  /**
   * Compare current disk state to last-known. Returns null if unchanged (or the
   * file vanished and we never had it), otherwise a change descriptor with the
   * before/after content needed for a diff. Updates the store as a side effect.
   * UR: a file it is refused gives { unread, size, mtimeMs, ctimeMs } and leaves
   * the store as it was; `takeUnread(absPath)` gives the entry of one it was
   * refused before (unread.js), or null; a change whose text before was never
   * read has `unknown` true.
   */
  function diffAndUpdate(absPath, { next = snapshot(absPath), takeUnread = () => null } = {}) {
    const prev = map.get(absPath) || null;
    if (next && next.unread) return next;
    const u = takeUnread(absPath);
    const c = compare(prev, u, next, Boolean(prev && next) && prev.hash === next.hash);
    if (next) map.set(absPath, next);
    else map.delete(absPath);
    if (!c.says) return c.owed ? { kind: null, was: u } : null; // touch without modify — the noise we exist to suppress.
    const unknown = c.before === 'unknown';
    return {
      kind: KINDS[c.says], // file gone: a deletion (content -> empty)
      hash_before: prev && !unknown ? prev.hash : null,
      hash_after: next ? next.hash : null,
      before: prev && !unknown ? prev.content || '' : '',
      after: next ? next.content || '' : '',
      binary: Boolean((next && next.binary) || (prev && prev.binary)),
      ...(unknown ? { unknown, was: u } : {}),
    };
  }

  function size() {
    return map.size;
  }

  /** RN-F01w: every file held under a folder (its path plus a separator), for a folder that vanished. */
  function under(absDir) {
    const prefix = absDir.endsWith(path.sep) ? absDir : absDir + path.sep;
    return [...map.keys()].filter((p) => p.startsWith(prefix));
  }

  return { seed, get, read: snapshot, diffAndUpdate, size, under };
}

const KINDS = { created: 'create', modified: 'modify', deleted: 'delete' };

/** Read a file and produce its snapshot: null when no regular file is there, { unread, ... } when one is and cannot be read. */
function snapshot(absPath) {
  try {
    const from = Date.now();
    const h = crypto.createHash('sha256');
    const parts = [];
    let binary = false;
    const { size, st } = chunksNow(absPath, (chunk, at) => {
      h.update(chunk);
      if (at === 0) binary = looksBinary(chunk);
      if (at + chunk.length <= MAX_CONTENT_BYTES) parts.push(Buffer.from(chunk)); // the whole text, when it is within the limit
    });
    return {
      hash: h.digest('hex'),
      content: binary || size > MAX_CONTENT_BYTES ? null : Buffer.concat(parts).toString('utf8'),
      binary,
      size,
      mtimeMs: st.mtimeMs,
      ctimeMs: st.ctimeMs,
      fresh: freshAt(st, from),
    };
  } catch (err) {
    return unreadOf(absPath, err);
  }
}

module.exports = { createStore, snapshot, sha256, looksBinary, freshAt, MAX_CONTENT_BYTES };
