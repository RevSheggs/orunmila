// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/runtime/dry-run.js — step 1.8 (1.2.2; T34, the 14 Dec review's joined lesson 6): `orunmila install --dry-run`.
 * Install's own code runs whole, its reads real, and every write the file-system module offers is held back:
 *
 *   held     writeFileSync, mkdirSync, renameSync, copyFileSync, chmodSync, rmSync, unlinkSync: kept in a plan, and
 *            readFileSync and existsSync see the plan first, so a second write in the same run reads the first (F28);
 *            src/store/no-wait.js's reads and writes (1.3.0, NP) go to the plan the same way (its standIn)
 *   refused  every other way to write (appendFile, streams, links, fs.promises, a file opened for writing): the dry run
 *            stops there and says which, so a write no one planned for is never made (fails closed)
 *   said     console.log and console.error are kept as lines, and process.exit becomes the run's exit code
 *
 *   plan(fn) -> { exitCode, said: [{ to: 'out' | 'err', line }], files: [{ path, before, after }], copies: [{ dir,
 *               count }], dirs: [path], refused: null | 'fs.<name>' }
 *
 * One process, one plan at a time; everything is put back when `fn` returns or throws.
 */

const fs = require('fs');
const path = require('path');
const { readFileNow, standIn } = require('../store/no-wait');

const HELD = ['writeFileSync', 'mkdirSync', 'renameSync', 'copyFileSync', 'chmodSync', 'rmSync', 'unlinkSync', 'readFileSync', 'existsSync', 'openSync', 'open'];
const WRITERS = ['appendFile', 'appendFileSync', 'chown', 'chownSync', 'chmod', 'copyFile', 'cp', 'cpSync', 'createWriteStream', 'fchown', 'fchownSync', 'fchmod', 'fchmodSync', 'ftruncate', 'ftruncateSync', 'futimes', 'futimesSync', 'lchown', 'lchownSync', 'lchmod', 'lchmodSync', 'link', 'linkSync', 'lutimes', 'lutimesSync', 'mkdir', 'mkdtemp', 'mkdtempSync', 'mkdtempDisposableSync', 'rename', 'rm', 'rmdir', 'rmdirSync', 'symlink', 'symlinkSync', 'truncate', 'truncateSync', 'unlink', 'utimes', 'utimesSync', 'writeFile', 'write', 'writeSync', 'writev', 'writevSync'];
const PROMISE_WRITERS = ['appendFile', 'chmod', 'chown', 'copyFile', 'cp', 'lchown', 'link', 'lutimes', 'mkdir', 'mkdtemp', 'open', 'rename', 'rm', 'rmdir', 'symlink', 'truncate', 'unlink', 'utimes', 'writeFile'];

class Refused extends Error {}
class Exit extends Error {}

const under = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const C = fs.constants;
/** An open that can only read, however its flags are given (NP: src/store/no-wait.js opens with O_NONBLOCK). */
const reads = (flags) => flags === undefined || flags === 'r' || (typeof flags === 'number' && (flags & (C.O_WRONLY | C.O_RDWR | C.O_CREAT | C.O_TRUNC | C.O_APPEND)) === 0);

function plan(fn) {
  const real = {};
  const realPromises = {};
  const files = new Map(); // final path -> Buffer
  const before = new Map(); // path -> its text before the run, or null
  const copies = new Map(); // destination -> source
  const dirs = new Set();
  const gone = new Set(); // removed in the plan (nothing is removed on disk)
  const said = [];
  const out = { exitCode: 0, said, files: [], copies: [], dirs: [], refused: null };
  const abs = (p) => path.resolve(String(p));
  const realText = (p) => {
    try {
      return real.readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  };
  const note = (p) => {
    if (!before.has(p)) before.set(p, realText(p));
  };
  const planned = (p) => files.has(p) || copies.has(p) || dirs.has(p) || [...files.keys(), ...copies.keys(), ...dirs].some((q) => under(q, p));
  const refuse = (name) => () => {
    throw new Refused(name);
  };

  /** What the plan has at a path, for every read of it (NP: src/store/no-wait.js asks here first); undefined: what is on disk. */
  const planRead = (file) => {
    const p = abs(file);
    if (files.has(p)) return Buffer.from(files.get(p));
    if (copies.has(p)) return planRead(copies.get(p)) || real.readFileSync(copies.get(p));
    if (gone.has(p)) {
      const e = new Error(`ENOENT: no such file or directory, open '${p}'`);
      e.code = 'ENOENT';
      throw e;
    }
    return undefined;
  };
  /** A write through src/store/no-wait.js (NP): planned as writeFileSync's is; an append is refused, as appendFileSync is. */
  const planWrite = (file, data, { append }) => {
    if (append) throw new Refused('fs.appendFileSync');
    held.writeFileSync(file, data);
  };

  const held = {
    writeFileSync(file, data, opts) {
      if (typeof file === 'number') throw new Refused('fs.writeFileSync on an open file');
      const p = abs(file);
      note(p);
      const flag = opts && typeof opts === 'object' ? opts.flag : null;
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), opts && opts.encoding ? opts.encoding : 'utf8');
      const was = files.get(p) || (flag && String(flag).startsWith('a') && !gone.has(p) ? Buffer.from(realText(p) || '') : null);
      files.set(p, was && flag && String(flag).startsWith('a') ? Buffer.concat([was, buf]) : buf);
      gone.delete(p);
    },
    mkdirSync(dir) {
      dirs.add(abs(dir));
    },
    renameSync(from, to) {
      const a = abs(from);
      const b = abs(to);
      for (const m of [files, copies]) {
        for (const [k, v] of [...m]) {
          if (!under(k, a)) continue;
          m.delete(k);
          const nk = b + k.slice(a.length);
          if (m === files) note(nk);
          m.set(nk, v);
        }
      }
      for (const d of [...dirs]) if (under(d, a)) { dirs.delete(d); dirs.add(b + d.slice(a.length)); }
    },
    copyFileSync(from, to) {
      copies.set(abs(to), abs(from));
    },
    chmodSync() {},
    rmSync(p) {
      const a = abs(p);
      for (const m of [files, copies]) for (const k of [...m.keys()]) if (under(k, a)) m.delete(k);
      for (const d of [...dirs]) if (under(d, a)) dirs.delete(d);
      if (real.existsSync(a)) gone.add(a);
    },
    unlinkSync(p) {
      const a = abs(p);
      files.delete(a);
      copies.delete(a);
      if (real.existsSync(a)) gone.add(a);
    },
    readFileSync(file, opts) {
      return typeof file === 'number' ? real.readFileSync(file, opts) : readFileNow(file, opts); // the plan first (planRead), then the disk
    },
    existsSync(p) {
      const a = abs(p);
      if (planned(a)) return true;
      if (gone.has(a)) return false;
      return real.existsSync(p);
    },
    openSync(p, flags, mode) {
      if (reads(flags)) return real.openSync(p, flags, mode);
      throw new Refused(`fs.openSync(${JSON.stringify(String(flags))})`);
    },
    // N-8 (1.2.2's final review): the callback form, as openSync: a read goes through, a write is refused.
    open(p, ...rest) {
      const flags = typeof rest[0] === 'function' ? undefined : rest[0];
      if (reads(flags)) return real.open(p, ...rest);
      throw new Refused(`fs.open(${JSON.stringify(String(flags))})`);
    },
  };

  const log = console.log;
  const error = console.error;
  const exit = process.exit;
  const exitCode = process.exitCode;
  const stoodIn = standIn({ read: planRead, write: planWrite });
  try {
    for (const k of HELD) {
      real[k] = fs[k];
      fs[k] = held[k];
    }
    for (const k of WRITERS) {
      if (typeof fs[k] !== 'function') continue;
      real[k] = fs[k];
      fs[k] = refuse(`fs.${k}`);
    }
    for (const k of PROMISE_WRITERS) {
      if (!fs.promises || typeof fs.promises[k] !== 'function') continue;
      realPromises[k] = fs.promises[k];
      fs.promises[k] = () => Promise.reject(new Refused(`fs.promises.${k}`));
    }
    console.log = (...a) => said.push({ to: 'out', line: a.map(String).join(' ') });
    console.error = (...a) => said.push({ to: 'err', line: a.map(String).join(' ') });
    process.exit = (code) => {
      throw new Exit(String(code === undefined ? 0 : code));
    };
    process.exitCode = undefined;
    fn();
    out.exitCode = Number(process.exitCode) || 0;
  } catch (e) {
    if (e instanceof Exit) out.exitCode = Number(e.message) || 0;
    else if (e instanceof Refused) {
      out.refused = e.message;
      out.exitCode = 1;
    } else throw e;
  } finally {
    standIn(stoodIn);
    for (const k of Object.keys(real)) fs[k] = real[k];
    for (const k of Object.keys(realPromises)) fs.promises[k] = realPromises[k];
    console.log = log;
    console.error = error;
    process.exit = exit;
    process.exitCode = exitCode;
  }
  for (const [p, buf] of files) out.files.push({ path: p, before: before.has(p) ? before.get(p) : null, after: buf.toString('utf8') });
  // The copies, as one folder and a count: the deepest folder holding every copied file (install copies one tree).
  const dests = [...copies.keys()];
  if (dests.length) {
    let dir = path.dirname(dests[0]);
    while (!dests.every((d) => under(d, dir)) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    out.copies = [{ dir, count: dests.length }];
  }
  out.dirs = [...dirs].filter((d) => !real.existsSync(d)).sort();
  return out;
}

/** The hooks' commands and addresses in a settings text, each as "<event>: <command>", for any agent's layout (all strings under a
 * hook's command, bash, powershell or url, or a hooks map's own string values, by the event key above them). */
function hookLines(text) {
  let obj;
  try {
    obj = JSON.parse(text || '{}');
  } catch {
    return [];
  }
  const out = new Set();
  const walk = (x, ev, inHooks) => {
    if (typeof x === 'string') {
      if (ev) out.add(`${ev}: ${x}`);
      return;
    }
    if (Array.isArray(x)) return x.forEach((y) => walk(y, ev, false));
    if (!x || typeof x !== 'object') return;
    for (const [k, v] of Object.entries(x)) {
      if (k === 'hooks' || k === 'orunmila') walk(v, ev, true);
      else if (inHooks) walk(v, k, false);
      else if (['command', 'bash', 'powershell', 'url'].includes(k) && typeof v === 'string') out.add(`${ev || '?'}: ${v}`);
      else if (v && typeof v === 'object') walk(v, ev, false);
    }
  };
  walk(obj, null, false);
  return [...out];
}

/** The plan as words for a person: what would change, then what install would say. */
function words(p) {
  const lines = ['Dry run: nothing was written. What install would do:', ''];
  if (p.refused) lines.push(`It stopped at a write it does not plan for (${p.refused}), so nothing was written and nothing more is shown.`, '');
  for (const f of p.files) {
    const was = new Set(hookLines(f.before));
    const now = new Set(hookLines(f.after));
    const add = [...now].filter((x) => !was.has(x));
    const drop = [...was].filter((x) => !now.has(x));
    // G1, G4, G6, Fable's F4 (1.2.2's grid sweep): a file whose text would not change is not "Changed", and a new file
    // with no hook in it says so, never "other lines change".
    lines.push(`${f.before === null ? 'New file' : f.before === f.after ? 'Unchanged' : 'Changed'}: ${f.path}`);
    for (const x of add) lines.push(`  + ${x}`);
    for (const x of drop) lines.push(`  - ${x}`);
    if (!add.length && !drop.length) lines.push(f.before === null ? '  (a new file with no hook in it)' : f.before === f.after ? '  (the same text)' : '  (no hook added or taken out; other lines change)');
  }
  for (const c of p.copies) lines.push(`Would copy: ${c.count} files of Orunmila into ${c.dir}`); // nothing was copied
  if (p.files.length || p.copies.length) lines.push('');
  lines.push(`Install would say (and exit ${p.exitCode}):`);
  // Fable's F5 (1.2.2's grid sweep): every line of a message of several lines is marked, so none reads as the dry run's own.
  for (const s of p.said) for (const l of String(s.line).split('\n')) lines.push(`  ${s.to === 'err' ? '! ' : '| '}${l}`);
  return lines.join('\n');
}

module.exports = { plan, hookLines, words };
