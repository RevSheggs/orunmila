// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/tamper.js — tampering marks for what was frozen at session
 * start (slice B3, LD147; brief v4 lines 245, 349-350; tests 10, 30, 42, 52,
 * mark side; ledger A3, NF41, NF42).
 *
 *   createTamperWatch({ header, codeRoot, lawPacks, prior, unread, letGoMs, clock })
 *     header     the session's header (what was frozen, line 349)
 *     lawPacks   { name: path } as the header was built with
 *     prior      the session's earlier tampered marks, and its gaps that name a
 *                frozen file refused at its start (a restart goes on from them)
 *     unread     the frozen files the system refused as the header was built; one of Orunmila's own code (or a folder of
 *                it) is a line of its one fingerprint, so once it can be read, the code is as it was when it fingerprints
 *                as frozen with those lines put back
 *     letGoMs    how long a refusal lasts before it is tampering (2,100 ms)
 *     .check(last?)  every frozen item fingerprinted again: one `tampered` mark per
 *                item whose fingerprint differs from the last one recorded for
 *                it (the header's, or the last tampered mark's). UR (1.3.0): an
 *                item that is there and cannot be read is not absent: a moment's
 *                lock (a virus scanner, an editor saving on Windows) is no mark;
 *                refused for letGoMs, or at the session's end (`last`) after up to
 *                150 ms of tries, it is one, its fingerprint null and `entry`
 *                unreadable
 *     .saw(abs, fingerprint, before, unread?)
 *                a Sentinel mark for a file in the project's `.orunmila/` (test
 *                10): a tampered mark when that fingerprint is new for the file;
 *                `before` is the Sentinel's, used for a file that was not frozen;
 *                `unread`, that the Sentinel was refused it
 *   Marks carry no session_id (the router adds it): source `process`, target
 *   the file (or Orunmila's code folder, `dir`), detail { what,
 *   fingerprint_before, fingerprint, reason }; `null` fingerprints mean absent.
 *
 * A settings file is `hook_settings` only when what can change the hooks changed in it (hook-parts.js, 1.3.0): the model
 * switched, or a permission given, writes the same file and is no tampering. The outside tripwire still names the user's
 * own settings file at the closeout, whatever changed in it.
 *
 * `what`: the rules, byproducts and ignore lists, the law packs, and any other
 * file in `.orunmila/` are `frozen_config`; the agent's hook settings
 * `hook_settings`; Orunmila's own code `orunmila_code`. Fingerprints are plain
 * SHA-256, as the header's. Preventing the change is not built (output 1 has
 * no separate user: LD257, LD261, LD366). A law file's change is used from the
 * next turn on (GS3: src/laws/gate.js decideForTurn loads the law files at each
 * turn's end), and Claude Code reloads hook settings at once (NF42); each mark's
 * reason says which.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { regularBytes } = require('./regular-file');
const { codeFingerprint, patient } = require('./header');
const { partsFingerprint } = require('./hook-parts');
const { refusedBy, LOOKS_MS } = require('../../capture/fs-sentinel/unread');

const LET_GO_MS = LOOKS_MS.reduce((a, b) => a + b, 0); // as long as a Sentinel waits
const plain = (p, read, bytes = null) => {
  const buf = read(() => regularBytes(p));
  if (bytes) bytes(buf);
  return 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex');
};

const REASON = {
  frozen_config: 'changed during the session; the session goes on with the copy frozen at its start, and the change takes effect only at the next session',
  hook_settings: "the agent's hook settings changed during the session; Claude Code may already use the change (NF42), so the record from here on may not be what was frozen",
  orunmila_code: "Orunmila's own code changed during the session; the code that records the rest of it may not be the code fingerprinted at its start",
};
// GS3 (the grid sweep's G7): a law file is frozen_config too, but its change is used at once.
const LAW_REASON = "a law file changed during the session; the Closeout Gate reads the law files at each turn's end, so where it is installed, each turn that ends after the change is checked by the changed laws";

/** Where `abs` is in Orunmila's code folder, with `/` separators ('' for the folder itself), or null when it is not in it. */
function codeRel(codeRoot, abs) {
  let real = codeRoot;
  try {
    real = fs.realpathSync.native(codeRoot); // a gap holds the real path, and an installed copy is often reached by a link
  } catch {
    /* gone: as given */
  }
  for (const root of [codeRoot, real]) {
    const rel = path.relative(root, abs);
    if (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return null;
}

function itemsOf(header, codeRoot, lawPacks, unreadCode) {
  const root = header.project_root;
  const fz = header.frozen || {};
  const items = [];
  for (const name of ['rules', 'byproducts', 'ignore']) items.push({ what: 'frozen_config', abs: path.join(root, '.orunmila', name), frozen: fz[name] === undefined ? null : fz[name], now: plain });
  for (const [name, fp] of Object.entries(fz.law_packs || {})) {
    if (lawPacks && lawPacks[name]) items.push({ what: 'frozen_config', reason: LAW_REASON, abs: lawPacks[name], frozen: fp, now: plain });
  }
  for (const [p, fp] of Object.entries(fz.hook_settings || {})) items.push({ what: 'hook_settings', abs: p, frozen: fp, now: plain, parts: (fz.hook_parts || {})[p] });
  if (codeRoot && header.orunmila) items.push({ what: 'orunmila_code', abs: codeRoot, dir: true, frozen: header.orunmila.code_fingerprint, now: (p, read) => codeFingerprint(p, { read }), anyway: (p) => codeFingerprint(p, { refusals: true, unread: unreadCode }) });
  return items;
}

function createTamperWatch({ header, codeRoot, lawPacks, prior = [], unread = [], letGoMs = LET_GO_MS, clock }) {
  const unreadCode = new Set(); // UR: the files of Orunmila's own code refused as the session started
  const items = itemsOf(header, codeRoot, lawPacks, unreadCode);
  const last = new Map(items.map((i) => [i.abs, i.frozen])); // abs path -> the last fingerprint recorded; undefined: never read
  // 1.3.0: what in each settings file can change the hooks, as last known (hook-parts.js); undefined: not known, so any change counts.
  const parts = new Map(items.filter((i) => i.what === 'hook_settings').map((i) => [i.abs, i.parts]));
  const refusedSince = new Map(); // UR: abs path -> when a read of it was first refused, ns
  const saidUnread = new Set(); // UR: the paths whose refusal is recorded
  const neverRead = (abs) => {
    const rel = codeRoot ? codeRel(codeRoot, abs) : null;
    if (rel !== null) unreadCode.add(rel);
    last.set(abs, undefined);
  };
  for (const p of unread) neverRead(p);
  const whatOf = new Map(items.map((i) => [i.abs, i.what]));
  const reasonOf = new Map(items.map((i) => [i.abs, i.reason || REASON[i.what]]));
  // W3b: a recorded path has `/` separators (an outside one is absolute: C:/x on Windows); path.resolve gives the native
  // spelling the items are keyed by, so after a restart a change already recorded is not recorded again on Windows either.
  const absOf = (m) => path.resolve(header.project_root, m.says === 'gap' && m.target.as_written ? m.target.as_written : m.target.path);
  for (const m of prior) {
    if (!m || !m.target || typeof m.target.path !== 'string' || !m.detail) continue;
    const abs = absOf(m);
    if (m.says === 'gap') neverRead(abs);
    else if (m.detail.entry === 'unreadable') saidUnread.add(abs); // what it held before stands: read again the same, nothing changed
    else {
      last.set(abs, m.detail.fingerprint);
      if (parts.has(abs)) parts.set(abs, undefined); // the header's are of the file before this change
    }
  }

  /** `refused`: the code a read of it fails with, when that is what the mark says; what it last held is kept. */
  function mark(abs, what, before, after, dir, refused = null) {
    const now = clock();
    if (refused === null) last.set(abs, after);
    else saidUnread.add(abs);
    const why = reasonOf.get(abs) || REASON[what];
    return {
      schema_version: 1,
      source: 'process',
      agent: null,
      turn: null,
      sub_agent: null,
      observed_at: now.wall,
      mono_ns: now.mono,
      target: { kind: dir ? 'dir' : 'file', path: abs },
      says: 'tampered',
      detail: { what, fingerprint_before: before === undefined ? null : before, fingerprint: after, ...(refused === null ? {} : { entry: 'unreadable' }), reason: refused === null ? why : `it is there and could not be read (${refused}), so what it holds now is not known; ${why}` },
      cause_hint: null,
    };
  }

  function check(atEnd = false) {
    const out = [];
    const read = atEnd ? patient() : (fn) => fn(); // UR: no check comes after the last one, so a moment's lock is waited out in it
    for (const i of items) {
      const was = last.get(i.abs);
      let fp;
      let holds = null; // the bytes just read of a settings file; none for one that is not there
      try {
        fp = i.now(i.abs, read, (buf) => (holds = buf));
      } catch (e) {
        if (!refusedBy(e)) fp = null; // not there, or no regular file
        else {
          // UR: there, and refused. The next check looks again; only a refusal that lasts is said, once.
          const now = BigInt(clock().mono);
          if (!refusedSince.has(i.abs)) refusedSince.set(i.abs, now);
          if (saidUnread.has(i.abs) || (!atEnd && now - refusedSince.get(i.abs) < BigInt(letGoMs) * 1000000n)) continue;
          if (was === undefined || (i.anyway && i.anyway(i.abs) === was)) continue; // so since the session's start, which said it
          out.push(mark(i.abs, i.what, was, null, i.dir, e.code));
          continue;
        }
      }
      refusedSince.delete(i.abs);
      saidUnread.delete(i.abs);
      if (parts.has(i.abs)) {
        const [had, has] = [parts.get(i.abs), partsFingerprint(holds)];
        parts.set(i.abs, has === null ? undefined : has);
        if (had !== undefined && had === has) {
          last.set(i.abs, fp); // the file as it was, or changed with nothing in it that can change the hooks
          continue;
        }
      }
      if (was === undefined) last.set(i.abs, fp); // UR: its first reading: the gap at the start says what is not known of it
      else if (fp !== was && unreadCode.size && i.anyway && i.anyway(i.abs) === was) last.set(i.abs, fp); // UR: the same, of a file of the code
      else if (fp !== was) out.push(mark(i.abs, i.what, was, fp, i.dir));
    }
    return out;
  }

  function saw(abs, fingerprint, before = null, unread = false) {
    const was = last.has(abs) ? last.get(abs) : before;
    if (unread) return saidUnread.has(abs) ? null : mark(abs, whatOf.get(abs) || 'frozen_config', was, null, false, 'the Sentinel was refused it');
    saidUnread.delete(abs);
    if (fingerprint === was) return null;
    return mark(abs, whatOf.get(abs) || 'frozen_config', was, fingerprint, false);
  }

  return { check, saw };
}

module.exports = { createTamperWatch, LAW_REASON };
