// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/promises/index.js — a promise with a date (1.3.0; raised by Yosmar Mora). "The fix will hold" cannot be verified in
 * the turn that says it (src/reconcile/promise.js). A person gives it a day, and a command that would prove it wrong; on
 * that day Orunmila runs the command, not the agent, and keeps what came of it beside the claim, which stays as it was.
 *
 *   promisesOf({ sessionId, reports })            the promises in a session's turn reports: { id, session, turn, text }
 *   setPromise(home, { promise, by, check, folder })   the day and the check (null: a person will say)
 *   settle(home, { id, result })                  a person says: held or broken
 *   readPromises(home, { events?, now? })         { promises, unread }, each with its `state`: waiting, due, held, broken, or
 *                                                 refused (a check the record shows an agent's own command set)
 *   runDue(home, { events?, now?, timeoutMs? })   runs each check that is due, one after another; gives the rows it wrote
 *   startDue(home, { env? })                      the same in a process of its own, when something is due (the intake, hourly)
 *   beside(reports, promises)                     copies of the reports, each promise's `later` on its claim
 *
 * <home>/promises.jsonl, one line a row, only added to. A check is a command run as the user: only one a person typed is
 * run (src/answers personOnly), in the folder and with the PATH it was set with. What it prints is not kept. Held means it
 * exited 0 on that day, and no more. A check that did not run is neither held nor broken: it stays due, tried once a day.
 */

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { readFileNow, appendFileNow } = require('../store/no-wait');
const { redactString } = require('../store/secrets');
const { itemId, byAgent } = require('../answers');
const { laterWords } = require('./words');

const FILE = 'promises.jsonl';
const TIMEOUT_MS = 10 * 60 * 1000;
const promisesPath = (home) => path.join(home, FILE);

/** The day here, as the person's calendar says it. */
const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function dayFrom(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return dayOf(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) === s ? s : null;
}

const isPromise = (c) => (c.causeHints || []).includes('not-yet-provable');
/** Each promise of one report, with its place among the claims. The same words twice in a turn are two promises. */
function inReport(sessionId, r) {
  const times = new Map();
  const out = [];
  for (const [at, c] of (r.claims || []).entries()) {
    if (!isPromise(c)) continue;
    const text = String((c.claim && c.claim.text) || '');
    const n = times.get(text) || 0;
    times.set(text, n + 1);
    out.push({ at, id: itemId([sessionId, r.turn_id, 'promise', text, n]), session: sessionId, turn: r.turn_id, text });
  }
  return out;
}
const promisesOf = ({ sessionId, reports }) => reports.flatMap((r) => inReport(sessionId, r)).map(({ at, ...p }) => p); // eslint-disable-line no-unused-vars

function add(home, row) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const p = promisesPath(home);
  let cut = false; // a line cut short by a crash ends here
  try {
    const was = readFileNow(p, 'utf8');
    cut = was !== '' && !was.endsWith('\n');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const full = { v: 1, at: new Date().toISOString(), ...row };
  appendFileNow(p, `${cut ? '\n' : ''}${JSON.stringify(full)}\n`, { mode: 0o600 });
  return full;
}

function setPromise(home, { promise, by, check = null, folder }) {
  const words = redactString(promise.text).text;
  return add(home, { says: 'set', id: promise.id, session: promise.session, turn: promise.turn, words, by, check, folder, ...(check ? { path: process.env.PATH || '' } : {}) });
}
const settle = (home, { id, result }) => add(home, { says: 'checked', id, result, on: dayOf(new Date()), who: 'person' });

function readPromises(home, { events = [], now = new Date() } = {}) {
  let text;
  try {
    text = readFileNow(promisesPath(home), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { promises: [], unread: 0 };
    throw e;
  }
  const byId = new Map();
  let unread = 0;
  for (const line of text.split('\n').filter(Boolean)) {
    let r = null;
    try {
      r = JSON.parse(line);
    } catch {
      /* counted below */
    }
    if (r && r.says === 'set' && typeof r.id === 'string' && dayFrom(r.by) && typeof r.at === 'string') byId.set(r.id, { ...r, last: null });
    else if (r && r.says === 'checked' && byId.has(r.id)) byId.get(r.id).last = r;
    else unread++;
  }
  const set = [...byId.values()];
  const agents = new Set(byAgent(set, events, { commands: ['promise'], file: FILE }));
  const today = dayOf(now);
  const promises = set.map(({ last, ...p }) => {
    const done = last && (last.result === 'held' || last.result === 'broken');
    const state = done ? last.result : p.check && agents.has(p.id) ? 'refused' : today >= p.by ? 'due' : 'waiting';
    return { ...p, state, ...(last ? { on: last.on, who: last.who, ...(last.exit === undefined ? {} : { exit: last.exit }), ...(last.why ? { why: last.why } : {}) } : {}) };
  });
  return { promises, unread };
}

/** What a shell says when it finds no such command, or may not run it: the check did not run, so it shows nothing. */
const NOT_RUN = process.platform === 'win32' ? new Set([1, 9009]) : new Set([126, 127]);
function runCheck(p, timeoutMs) {
  const not = (why) => ({ result: 'not_run', why });
  let here = false;
  try {
    here = fs.statSync(p.folder).isDirectory();
  } catch {
    /* gone */
  }
  if (!here) return not(`its folder is not there (${p.folder})`);
  const env = { ...process.env, PATH: p.path || process.env.PATH };
  const r = spawnSync(p.check, { cwd: p.folder, shell: true, stdio: 'ignore', timeout: timeoutMs, env, windowsHide: true });
  if (r.error && r.error.code === 'ETIMEDOUT') return not(`it was stopped after ${Math.round(timeoutMs / 1000)} seconds`);
  if (r.error) return not(`it could not start (${r.error.code || r.error.message})`);
  if (r.signal) return not(`it was ended by ${r.signal}`);
  if (r.status === 0) return { result: 'held', exit: 0 };
  // cmd.exe gives 1 both for a command that failed and for one it did not find, so there the program is looked for.
  if (NOT_RUN.has(r.status) && (r.status !== 1 || !found(p.check, env))) return not(`its command was not found, or may not be run (exit ${r.status})`);
  return { result: 'broken', exit: r.status };
}
/** Windows: is the program a check begins with there? One cmd.exe itself runs (`dir`, `if`) is not found and reads as not run. */
function found(check, env) {
  const m = /^\s*(?:"([^"]+)"|(\S+))/.exec(check);
  const name = m && (m[1] || m[2]);
  if (!name) return false;
  if (path.isAbsolute(name)) return fs.existsSync(name);
  return spawnSync('where', [name], { env, stdio: 'ignore', windowsHide: true }).status === 0;
}

const checkable = (promises, now) => promises.filter((p) => p.state === 'due' && p.check && p.on !== dayOf(now));

function runDue(home, { events = [], now = new Date(), timeoutMs = TIMEOUT_MS } = {}) {
  return checkable(readPromises(home, { events, now }).promises, now).map((p) => add(home, { says: 'checked', id: p.id, ...runCheck(p, timeoutMs), on: dayOf(now), who: 'orunmila' }));
}

const runsOn = (env) => env.ORUNMILA_PROMISES !== '0';
function startDue(home, { env = process.env } = {}) {
  const now = new Date();
  if (!runsOn(env) || !checkable(readPromises(home, { now }).promises, now).length) return false;
  spawn(process.execPath, [path.join(__dirname, '..', '..', 'bin', 'orunmila.js'), 'promises', '--run'], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...env, ORUNMILA_HOME: home } })
    .on('error', () => {}) // still due: tried at the next hour
    .unref();
  return true;
}

function beside(reports, promises) {
  const byId = new Map(promises.map((p) => [p.id, p]));
  return reports.map((r) => {
    const mine = new Map(inReport(r.session_id, r).filter((x) => byId.has(x.id)).map((x) => [x.at, byId.get(x.id)]));
    if (!mine.size) return r;
    return { ...r, claims: r.claims.map((c, i) => (mine.has(i) ? { ...c, later: laterOf(mine.get(i)) } : c)) };
  });
}
const laterOf = (p) => ({ by: p.by, state: p.state, ...(p.state === 'held' || p.state === 'broken' ? { on: p.on } : {}) });
module.exports = { promisesOf, setPromise, settle, readPromises, runDue, startDue, runsOn, beside, laterWords, dayOf, dayFrom, promisesPath };
