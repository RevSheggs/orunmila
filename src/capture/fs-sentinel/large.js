// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/fs-sentinel/large.js — a change to a very large file, read off the thread (1.3.0; both Sentinels). A file is
 * read whole to be fingerprinted: half a second for 1 GiB, four for 8, and nothing else was recorded meanwhile, over and
 * over for a database an agent writes to. A file over LARGE_BYTES is read in a worker thread, one file at a time; its
 * change is recorded when the reading is done, stamped at the change's own time.
 *
 *   createLarge({ read, done, bytes?, run? })
 *     read           { module, fn, args(abs) }: the Sentinel's own reading, called in the worker as
 *                    require(module)[fn](...args), so both threads read one way
 *     done(abs, at, reading)  the change, with its reading (undefined: the worker could not give one, so read it here)
 *     .take(abs, at) true when the change waits for a reading in the worker: the file is large, or one of it is under way
 *                    (it is read once more after that, however many changes came). False: the caller's to read now
 *     .waiting()     how many files wait
 *     .flush()       [[abs, at], ...]: every change still waiting, given up to the caller, which reads each now
 */

const fs = require('fs');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const LARGE_BYTES = 64 * 1024 * 1024;

let line = Promise.resolve(); // one reading at a time, for every watch of the process

/** One reading in a worker; undefined when it gives none. */
function runInWorker(job) {
  return new Promise((resolve) => {
    let w;
    try {
      w = new Worker(__filename, { workerData: { largeRead: job } });
    } catch {
      return resolve(undefined);
    }
    w.unref(); // a watch that is stopped does not wait for it
    w.once('message', (m) => resolve(m.ok ? m.reading : undefined));
    w.once('error', () => resolve(undefined));
    w.once('exit', () => resolve(undefined));
  });
}

function createLarge({ read, done, bytes = LARGE_BYTES, run = runInWorker }) {
  const jobs = new Map(); // abs -> { at, again }

  function start(abs, at) {
    const job = { at, again: null };
    jobs.set(abs, job);
    line = line.then(() => (jobs.get(abs) === job ? run({ module: read.module, fn: read.fn, args: read.args(abs) }) : null)).then((reading) => {
      setTimeout(() => { // on its own, so what a caller throws is the caller's, and the next reading goes on
        if (jobs.get(abs) !== job) return; // flushed meanwhile
        jobs.delete(abs);
        if (job.again !== null) start(abs, job.again);
        done(abs, job.at, reading);
      }, 0);
    });
  }

  function take(abs, at) {
    const job = jobs.get(abs);
    if (job) {
      job.again = at;
      return true;
    }
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size <= bytes) return false;
    } catch {
      return false; // gone, or refused: the caller's own reading says which
    }
    start(abs, at);
    return true;
  }

  function flush() {
    const out = [...jobs].map(([abs, j]) => [abs, j.again !== null ? j.again : j.at]);
    jobs.clear();
    return out;
  }

  return { take, waiting: () => jobs.size, flush };
}

module.exports = { createLarge, LARGE_BYTES }; // before the worker's part, which may load what loads this

if (!isMainThread && workerData && workerData.largeRead) {
  const { module: from, fn, args } = workerData.largeRead;
  try {
    parentPort.postMessage({ ok: true, reading: require(from)[fn](...args.map((a) => (a instanceof Uint8Array ? Buffer.from(a) : a))) });
  } catch {
    parentPort.postMessage({ ok: false });
  }
}
