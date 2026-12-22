// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/regular-file.js — read a file only if it is a regular file
 * (NF83, decision LD73). The session header reads files the agent can replace:
 * a FIFO there with no writer would block the read, and with it the session's
 * start; a device could feed it without end.
 *
 *   readRegular(p, maxBytes?) -> the file's bytes (a Buffer), or null when p
 *                     is absent, unreadable, not a regular file, or longer
 *                     than maxBytes (no limit when it is not given)
 *   streamRegular(p, onChunk, chunkBytes?) -> the file's size, its bytes handed
 *                     to onChunk(chunk, offset) in order, one chunk at a time
 *                     (WB4: a file over the diff limit is never held whole), or
 *                     null as readRegular; a chunk is only valid during its call
 *
 * The open file is judged by fstat on that same descriptor, so a
 * file swapped in after the check is never the one read (NF84). Its length is
 * checked again after the read, for a file that grew after the fstat. The open is
 * src/store/no-wait.js openNow's (1.3.0): a FIFO is never waited for, nor opened.
 */

const fs = require('fs');
const { openNow } = require('../../store/no-wait');

function readRegular(p, maxBytes = Infinity) {
  let fd;
  try {
    const now = openNow(p);
    fd = now.fd;
    if (now.st.size > maxBytes) return null;
    const buf = fs.readFileSync(fd);
    return buf.length > maxBytes ? null : buf;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * readRange(p, from, maxBytes) -> { buf, size, ino, dev } or null as readRegular: at most maxBytes from byte `from`
 * (none past the end), with the file's size and id as fstat gave them on the same descriptor. Protocol step 2.4 reads
 * git's reflogs with it, a part at a time (Fable's cold check, 18 Dec, finding 1).
 */
function readRange(p, from, maxBytes) {
  let fd;
  try {
    const now = openNow(p);
    fd = now.fd;
    const st = now.st;
    const n = Math.max(0, Math.min(st.size - from, maxBytes));
    const buf = Buffer.alloc(n);
    const got = n > 0 ? fs.readSync(fd, buf, 0, n, from) : 0;
    return { buf: buf.subarray(0, got), size: st.size, ino: st.ino, dev: st.dev };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function streamRegular(p, onChunk, chunkBytes = 1024 * 1024) {
  let fd;
  try {
    fd = openNow(p).fd;
    const buf = Buffer.allocUnsafe(chunkBytes);
    let size = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, chunkBytes, null);
      if (n === 0) return size;
      onChunk(buf.subarray(0, n), size);
      size += n;
    }
  } catch {
    return null;
  } finally {
    if (typeof fd === 'number') fs.closeSync(fd); // NF83: closed whatever happened
  }
}

module.exports = { readRegular, readRange, streamRegular };
