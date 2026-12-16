// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/start-worker.js — a session's start, off the intake's thread (Phase 6 slice SN1, LD294; F16: on a
 * project of 100,000 files the baseline snapshot took 4.0 s and the Sentinel's first read 4.6 s, both on the intake's
 * one thread, longer than Claude Code's HTTP hooks wait). The intake hands the work to a worker thread and goes on
 * answering; the session's payloads wait in its queue meanwhile (router.js, asyncStart).
 *
 *   prepareOffThread(job) -> Promise<{ baseline: { text, fingerprint }, store: [[abs, state], ...] | null }>
 *     job: { root, exclusions, key (bytes), envValues, maxEntries?, sentinel: { ignore, limit, files?, textBytes? } | null }
 *     The baseline is src/opon/net/baseline.js's snapshot, exactly as the session's start takes it in the thread;
 *     the store is the Sentinel's first read of each file it would watch (sentinel.js snapFile), so its watch starts
 *     without reading them again. A failure rejects, and the caller starts the session in its own thread.
 *     WB6 (the watch budget): past `maxEntries` the baseline is null and `baselineOver` names the limit; past the
 *     Sentinel's `files` or `textBytes` the store is null, so the watch reads in its own thread, under its own budget,
 *     and says so (sentinel.js), and the worker never holds or hands over more than that.
 */

const path = require('path');
const fs = require('fs');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

/** The work itself, in whichever thread runs it. */
function prepare(job) {
  const { snapshot } = require('../net/baseline');
  const key = Buffer.from(job.key);
  let b = null;
  let baselineOver = null;
  try {
    b = snapshot(job.root, { exclusions: job.exclusions, key, envValues: job.envValues, maxEntries: job.maxEntries === undefined ? Infinity : job.maxEntries });
  } catch (e) {
    if (!e || !e.overBudget) throw e;
    baselineOver = e.overBudget; // WB6
  }
  let store = null;
  if (job.sentinel) {
    const maxFiles = Number.isFinite(job.sentinel.files) ? job.sentinel.files : Infinity;
    const maxText = Number.isFinite(job.sentinel.textBytes) ? job.sentinel.textBytes : Infinity;
    let text = 0;
    let past = false; // WB6
    const { snapFile } = require('./sentinel');
    const { isIgnored } = require('../../capture/fs-sentinel/ignore');
    const top = fs.realpathSync(job.root);
    store = [];
    const walk = (dir) => {
      let list;
      try {
        list = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return; // the watcher reads what it can when it starts
      }
      for (const e of list) {
        if (past) return;
        const abs = path.join(dir, e.name);
        const rel = path.relative(top, abs).split(path.sep).join('/');
        if (isIgnored(e.isDirectory() ? rel + '/' : rel, job.sentinel.ignore)) continue;
        if (e.isDirectory() && !e.isSymbolicLink()) walk(abs);
        else if (e.isFile()) {
          const s = snapFile(abs, job.sentinel.limit, key);
          if (s) store.push([abs, s]);
          if (s && s.buf) text += s.buf.length;
          if (store.length > maxFiles || text > maxText) past = true;
        }
      }
    };
    walk(top);
    if (past) store = null; // WB6: the watch reads for itself, under its budget
  }
  return { baseline: b ? { text: b.text, fingerprint: b.fingerprint } : null, baselineOver, store };
}

function prepareOffThread(job) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { ...job, key: Array.from(job.key) } });
    let done = false;
    w.once('message', (m) => {
      done = true;
      if (m && m.ok) resolve(m.result);
      else reject(new Error((m && m.error) || 'the start worker gave no answer'));
    });
    w.once('error', (e) => {
      if (!done) reject(e);
    });
    w.once('exit', (code) => {
      if (!done) reject(new Error(`the start worker exited ${code} with no answer`));
    });
  });
}

if (!isMainThread && workerData && workerData.root) {
  try {
    parentPort.postMessage({ ok: true, result: prepare(workerData) });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: e.message });
  }
}

module.exports = { prepareOffThread, prepare };
