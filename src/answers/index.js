// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/answers/index.js — a person answers what Orunmila found (1.3.0; raised by Yosmar Mora: who grades the gate?).
 *
 *   itemsOf({ sessionId, reports, gate, claims? })  every finding of a session's turn reports and of the law gate, and
 *                                      each thing that passed (`green`): a claim read as verified, a turn the gate let by
 *   toAsk(items, answers)              the findings with no answer yet, and a small sample of what passed: a false alarm is
 *                                      seen by whoever it stopped, a false pass by nobody unless it is asked about
 *   addAnswer(home, { item, answer } | { missed, sessionId, turn })   one line in <home>/answers.jsonl
 *   readAnswers(home)                  { answers, unread }: the last answer on each item; `unread`, lines that are not JSON
 *   personOnly({ isTTY, env })         null when a person can be at the keyboard, else why not
 *   byAgent(answers, events, { commands, file }?)   the ids of the answers an agent's own command gave, by the record
 *                                      (src/promises asks the same of the checks it is to run)
 *   gateRecords(home, sessionId)       the gate's own record of each turn, with the turn's id
 *   reviewWith({ items, ask, say, record })   the questions, one at a time
 *
 * An answer keeps the kind of the finding and never its words. It changes no record, no verdict and no report: it is read
 * by the score (score.js) and by the order findings are shown in (learn.js). Nothing leaves the machine.
 *
 * Limit: answers.jsonl is a plain file of the user's own. A command that hides what it runs, or a program with the
 * user's rights that writes the file itself, is not caught here; what the record shows an agent did, byAgent sets aside.
 */

const fs = require('fs');
const path = require('path');
const { readFileNow, appendFileNow } = require('../store/no-wait');
const { redactString } = require('../store/secrets');

const FILE = 'answers.jsonl';
const FILE_MODE = 0o600;
const ANSWERS = ['right', 'wrong', 'missed'];
const answersPath = (home) => path.join(home, FILE);

const itemId = (parts) => require('crypto').createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 8);

// Neither found nor passed: nothing was checked, or the agent said itself that it was left undone.
const NOT_JUDGED = new Set(['unverifiable', 'unverifiable_ask', 'addressed', 'acknowledged_incomplete']);

function itemsOf({ sessionId, reports = [], gate = [], claims = new Map() }) {
  const out = [];
  const times = new Map(); // the same words twice in a turn are two items
  const add = (turn, kind, text, x = {}) => {
    const key = JSON.stringify([turn, kind, text]);
    const n = times.get(key) || 0;
    times.set(key, n + 1);
    out.push({ id: itemId([sessionId, turn, kind, text, n]), session: sessionId, turn, kind, hint: null, green: false, text, ...x });
  };
  for (const r of reports) {
    for (const c of r.claims || []) {
      if (NOT_JUDGED.has(c.outcome)) continue;
      add(r.turn_id, c.outcome, String((c.claim && c.claim.text) || ''), { hint: (c.causeHints || [])[0] || null, green: c.outcome === 'verified' });
    }
    for (const s of r.subtasks || []) if (!NOT_JUDGED.has(s.outcome)) add(r.turn_id, s.outcome, String((s.task && s.task.text) || ''));
    for (const u of r.undisclosed || []) add(r.turn_id, 'undisclosed', String(u.rel_path || u.path || ''));
    for (const u of r.untracked || []) add(r.turn_id, 'untracked_write', String(u.rel_path || u.path || ''));
  }
  for (const g of gate) {
    if (!g || g.skipped_no_law || g.skipped_gate_failed || g.skipped_unconfirmed_claim || g.skipped_stale_claim || g.skipped_capture_writing) continue;
    for (const f of g.findings || []) add(g.turn, `law:${f.law_id}`, String(f.text || ''), { blocked: f.blocked === true });
    // A record from before 1.3.0 kept no finding, so its silence is no pass.
    if (g.findings_kept === true && !(g.findings || []).length) add(g.turn, 'gate_pass', '', { green: true, claim: claims.get(g.turn) || null });
  }
  return out;
}

/** One pass for every four findings, and always one: `green` items are drawn by their ids, so the same ones each time. */
const ONE_PASS_FOR = 4;
function toAsk(items, answers) {
  const done = new Set(answers.map((a) => a.id));
  const found = items.filter((i) => !i.green);
  const passed = items.filter((i) => i.green).sort((a, b) => (a.id < b.id ? -1 : 1));
  const drawn = Math.max(1, Math.ceil(found.length / ONE_PASS_FOR)) - passed.filter((i) => done.has(i.id)).length;
  return [...found.filter((i) => !done.has(i.id)), ...passed.filter((i) => !done.has(i.id)).slice(0, Math.max(0, drawn))];
}

function addAnswer(home, { item, answer, missed, sessionId = null, turn = null }) {
  const at = new Date().toISOString();
  const row = missed !== undefined
    ? { v: 1, at, id: itemId(['missed', sessionId, turn, missed, at]), session: sessionId, turn, kind: 'missed', answer: 'missed', words: redactString(String(missed)).text }
    : { v: 1, at, id: item.id, session: item.session, turn: item.turn, kind: item.kind, hint: item.hint, green: item.green, ...(item.blocked === undefined ? {} : { blocked: item.blocked }), answer };
  if (!ANSWERS.includes(row.answer)) throw new Error(`not an answer: ${row.answer}`);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const p = answersPath(home);
  let cut = false; // a line cut short by a crash ends here, so this one is not lost to it
  try {
    const was = readFileNow(p, 'utf8');
    cut = was !== '' && !was.endsWith('\n');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  appendFileNow(p, `${cut ? '\n' : ''}${JSON.stringify(row)}\n`, { mode: FILE_MODE });
  return row;
}

function readAnswers(home) {
  let text;
  try {
    text = readFileNow(answersPath(home), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { answers: [], unread: 0 };
    throw e;
  }
  const last = new Map();
  let unread = 0;
  for (const line of text.split('\n').filter(Boolean)) {
    let a = null;
    try {
      a = JSON.parse(line);
    } catch {
      /* counted below */
    }
    if (!a || typeof a.id !== 'string' || typeof a.kind !== 'string' || typeof a.at !== 'string' || !ANSWERS.includes(a.answer)) unread++;
    else last.set(a.id, a);
  }
  return { answers: [...last.values()], unread };
}

// What each agent sets in the environment of the commands it runs.
const AGENT_ENV = ['CLAUDECODE', 'CURSOR_AGENT', 'GEMINI_CLI', 'CODEX_SANDBOX'];
function personOnly({ isTTY, env }) {
  const k = AGENT_ENV.find((n) => env[n]);
  if (k) return `only a person answers, and this shell is an agent's own (${k} is set): run it in a terminal of yours`;
  if (!isTTY) return 'only a person answers, and no keyboard is attached here: run it in a terminal of yours';
  return null;
}

const BEFORE_MS = 10 * 60 * 1000; // a command is recorded as it ends, so its answers came before
const AFTER_MS = 5 * 1000;
/** Does one step of this shell line run `orunmila <one of commands>` (`review` with --list only looks)? */
function runs(command, commands) {
  const words = String(command || '').split(/[\s;&|()'"`]+/).filter(Boolean);
  return words.some((w, i) => /^orunmila(\.js|\.cmd)?$/.test(w.split(/[\\/]/).pop().split('@')[0]) &&
    commands.includes(words[i + 1]) && !(words[i + 1] === 'review' && words.slice(i + 2).includes('--list')));
}
function byAgent(answers, events, { commands = ['answer', 'review'], file = FILE } = {}) {
  const own = events.filter((e) => (e.type === 'command_run' && runs(e.command, commands)) || (e.type === 'file_write' && e.source !== 'fs-sentinel' && path.basename(String(e.path || '')) === file));
  return answers.filter((a) => own.some((e) => {
    if (e.type === 'command_run' && String(e.command).split(/[^0-9a-z]+/).includes(a.id)) return true;
    const gap = Date.parse(e.ts) - Date.parse(a.at);
    return gap <= BEFORE_MS && gap >= -AFTER_MS;
  })).map((a) => a.id);
}

function gateRecords(home, sessionId) {
  const dir = path.join(home, 'laws-state', String(sessionId));
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return []; // the gate left no record of this session
  }
  const out = [];
  for (const name of names.filter((n) => /^t\d+\.json$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    try {
      out.push({ ...JSON.parse(readFileNow(path.join(dir, name), 'utf8')), turn: name.slice(0, -5) });
    } catch {
      /* half written, or not JSON: `laws --check` counts it */
    }
  }
  return out;
}

const SAYS = {
  phantom: 'Claimed, and the record shows nothing behind it',
  phantom_verification: 'Said to be tested, with no passing run behind it',
  partial: 'Claimed, and the change is only a stub or comments',
  silently_dropped: 'Asked for, not done and not mentioned',
  undisclosed: 'Changed, and the agent did not say so',
  untracked_write: 'Changed on disk, with no tool call behind it',
  verified: 'Passed: the record backs this claim',
  gate_pass: 'Passed: the law gate had nothing to say on this turn',
};
const saysOf = (i) => SAYS[i.kind] || (i.kind.startsWith('law:') ? `The law ${i.kind.slice(4)}${i.blocked ? ' stopped the turn' : ' spoke'}` : i.kind);
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 220);
/** An item in two lines, the same in the list and in the questions. */
function itemText(i) {
  const words = oneLine(i.text || i.claim || '');
  return `${i.id}  ${i.turn}  ${saysOf(i)}${i.hint ? ` (${i.hint})` : ''}${words ? `\n          "${words}"` : ''}`;
}

async function reviewWith({ items, ask, say, record }) {
  let n = 0;
  for (const [at, item] of items.entries()) {
    say(`\n${at + 1} of ${items.length}  ${itemText(item)}`);
    for (;;) {
      const got = await ask(item.green ? 'Was it right to pass?  r right   f no, it should not have passed   s skip   q stop: ' : 'Is this finding right?  r right   f false alarm   s skip   q stop: ');
      const key = got === null ? 'q' : String(got).trim().toLowerCase()[0];
      if (key === 'q') return n;
      if (key === 's') break;
      if (key !== 'r' && key !== 'f') continue;
      record(item, key === 'r' ? 'right' : 'wrong');
      n++;
      break;
    }
  }
  return n;
}

module.exports = { itemId, itemsOf, toAsk, addAnswer, readAnswers, personOnly, byAgent, gateRecords, reviewWith, itemText, answersPath };
