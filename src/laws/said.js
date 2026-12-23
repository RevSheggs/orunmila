// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/laws/said.js: what the agent said since the gate last read its transcript (O, 23 Dec: a limit stated as fact
 * between two tool calls was read by no law, since the Stop hook is given the closing message alone).
 *
 *   saidSince(file, from, { cap }?) -> { texts: [string], next } | null
 *
 * `texts` are the main agent's text blocks, in order: from byte `from` on, or, with no `from` (or a file now shorter than
 * it), the last turn's. `next` is where the following read starts: after the last whole line. A sub-agent's lines are
 * left out. At most the last `cap` bytes are read, so a very long transcript never holds the hook. null when there is
 * nothing to read (no file, no permission, a pipe). The transcript can lag the turn (N10): so only what stands before
 * the closing message is taken from it, nothing it says ever blocks, and a line written late is read at the next Stop.
 */

const fs = require('fs');
const { openNow } = require('../store/no-wait');
const { parseLines, lastTurnIn, normalize } = require('../capture/transcript');

const CAP = 8 * 1024 * 1024;

function saidSince(file, from, { cap = CAP } = {}) {
  if (typeof file !== 'string' || !file) return null;
  let open;
  try {
    open = openNow(file);
  } catch {
    return null;
  }
  try {
    const { size } = open.st;
    const known = Number.isInteger(from) && from >= 0 && from <= size;
    const start = Math.max(known ? from : 0, size - cap);
    const buf = Buffer.alloc(size - start);
    let got = 0;
    for (let n = 1; got < buf.length && n > 0; got += n) n = fs.readSync(open.fd, buf, got, buf.length - got, start + got);
    const end = buf.subarray(0, got).lastIndexOf(10) + 1; // a line still being written waits for the next read
    const { lines, start: prompt } = lastTurnIn(parseLines(buf.toString('utf8', 0, end)));
    const mine = known ? lines : prompt === -1 ? [] : lines.slice(prompt + 1);
    return { texts: mine.map(normalize).filter((x) => x && x.role === 'assistant').map((x) => x.text), next: start + end };
  } catch {
    return null;
  } finally {
    fs.closeSync(open.fd);
  }
}

module.exports = { saidSince };
