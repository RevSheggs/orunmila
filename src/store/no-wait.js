// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/store/no-wait.js — read, append to or write a file by its path, and never wait for it (NP, 1.3.0; found 22 Dec
 * 2026). Reading a named pipe waits until some program writes to it, and opening one is enough to wait: a pipe where
 * Orunmila expects a file (one `mkfifo` in a watched folder, or at .orunmila/ignore, .claude/settings.json, a
 * transcript, the path of an edit, a file of Orunmila's own home) froze `orunmila watch` for good, held the intake's
 * thread, and held a hook until the agent's own limit cut it. Every file Orunmila opens by its path is opened here;
 * test/named-pipes.js (NP27) refuses a shipped file that opens one itself.
 *
 *   readFileNow(p, options?)       as fs.readFileSync(p, options), with its errors
 *   openNow(p)                     { fd, st }: the regular file at p open for reading, and what it is; the caller closes it
 *   openForWriteNow(p, { append, read, mode }?)
 *                                  { fd, st }: the regular file at p, made if there is none, open to append to (or emptied)
 *   appendFileNow(p, data, options?), writeFileNow(p, data, options?)
 *                                  as fs.appendFileSync and fs.writeFileSync ({ mode })
 *   chunksNow(p, onChunk, chunkBytes?)
 *                                  { size, st }: the regular file at p, its bytes given to onChunk(chunk, offset) in order,
 *                                  never held whole; a chunk is only valid during its call
 *   saysGone(err)                  true when a failed call says nothing is there (ENOENT, or a file where a folder was)
 *   goneNow(p)                     nothing is at p now; false when the system will not say (no permission, a lock), where
 *                                  fs.existsSync answers as if it were gone (UR, 1.3.0)
 *   standIn({ read, write })       a dry run in the disk's place (src/runtime/dry-run.js): read(p) gives the bytes, throws, or
 *                                  gives undefined for what is on disk; write(p, data, { append, mode }) takes each write.
 *                                  null takes it away. Gives the one before
 *
 * What is there but is no regular file (a named pipe, a socket, a device) is an error whose code is ENOTREG, at once.
 * For reading, the path is looked at before it is opened: opening a pipe's reading end lets a program that waits to write
 * go on, and closing it again breaks that program's write, so a user's own pipe is never touched. The open is
 * O_NONBLOCK, and the open file is looked at again, so one swapped in between is not waited for, and never read (NF84).
 * For writing, O_NONBLOCK makes the open of a pipe with no reader fail at once (ENXIO), and one with a reader is refused
 * before a byte goes in. A regular file ignores O_NONBLOCK. Windows has no such flag and no named pipe a folder can hold.
 */

const fs = require('fs');

const C = fs.constants;
const NOW = C.O_NONBLOCK || 0;

const kindOf = (st) => (st.isFIFO() ? 'a named pipe' : st.isSocket() ? 'a socket' : st.isCharacterDevice() || st.isBlockDevice() ? 'a device' : 'something else');
const notRegular = (p, st) => Object.assign(new Error(`ENOTREG: ${kindOf(st)}, not a regular file, open '${p}'`), { code: 'ENOTREG', syscall: 'open', path: String(p) });
/** As fs says it when a folder is read, on every OS. */
const isFolder = () => Object.assign(new Error('EISDIR: illegal operation on a directory, read'), { code: 'EISDIR', syscall: 'read' });

/** What stat says of p, when it is a regular file; refused otherwise, a folder as fs refuses one that is read. */
function plain(p, st) {
  if (st.isDirectory()) throw isFolder();
  if (!st.isFile()) throw notRegular(p, st);
  return st;
}

/** The open file, if it is a regular one; closed again and refused otherwise. */
function regular(p, fd) {
  try {
    return { fd, st: plain(p, fs.fstatSync(fd)) };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function openNow(p) {
  let st = null;
  try {
    st = fs.statSync(p);
  } catch {
    /* not there, or not to be looked at: the open below says why, in fs's own words */
  }
  if (st) plain(p, st);
  return regular(p, fs.openSync(p, C.O_RDONLY | NOW));
}

function chunksNow(p, onChunk, chunkBytes = 1024 * 1024) {
  const { fd, st } = openNow(p);
  try {
    // A small file gets a small buffer; one that grows as it is read is still read in useful pieces.
    const buf = Buffer.allocUnsafe(Math.min(chunkBytes, Math.max(st.size + 1, 65536)));
    let size = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) return { size, st };
      onChunk(buf.subarray(0, n), size);
      size += n;
    }
  } finally {
    fs.closeSync(fd);
  }
}

const saysGone = (err) => Boolean(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
function goneNow(p) {
  try {
    fs.statSync(p);
    return false;
  } catch (e) {
    return saysGone(e);
  }
}

let stand = null;
function standIn(o) {
  const was = stand;
  stand = o;
  return was;
}

function readFileNow(p, options) {
  if (stand) {
    const planned = stand.read(p);
    const enc = typeof options === 'string' ? options : options && options.encoding;
    if (planned !== undefined) return enc ? planned.toString(enc) : planned;
  }
  const { fd } = openNow(p);
  try {
    return fs.readFileSync(fd, options);
  } finally {
    fs.closeSync(fd);
  }
}

function openForWriteNow(p, { append = false, read = false, mode = 0o666 } = {}) {
  let fd;
  try {
    fd = fs.openSync(p, (read ? C.O_RDWR : C.O_WRONLY) | C.O_CREAT | (append ? C.O_APPEND : C.O_TRUNC) | NOW, mode);
  } catch (e) {
    let st = null;
    try {
      st = fs.statSync(p);
    } catch {
      /* the open's own error says it */
    }
    if (st && !st.isFile() && !st.isDirectory()) throw notRegular(p, st);
    throw e;
  }
  return regular(p, fd);
}

function put(p, data, options) {
  if (stand) return stand.write(p, data, options);
  const { fd } = openForWriteNow(p, options);
  try {
    fs.appendFileSync(fd, data);
  } finally {
    fs.closeSync(fd);
  }
}
const appendFileNow = (p, data, { mode } = {}) => put(p, data, { append: true, mode });
const writeFileNow = (p, data, { mode } = {}) => put(p, data, { mode });

module.exports = { readFileNow, openNow, chunksNow, openForWriteNow, appendFileNow, writeFileNow, saysGone, goneNow, standIn };
