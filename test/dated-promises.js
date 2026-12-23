// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/dated-promises.js — DP (1.3.0; raised by Yosmar Mora): a promise is given a date by a person, and what would prove
 * it wrong. On the date Orunmila runs that check, not the agent, and the result stands beside the claim. One no command can
 * check waits for a person. Only a check a person set is ever run.
 */

const { assert, fs, path, it, runAll, run, tmpHome, tmpDir, rmrf, sleep } = require('./helpers');
const P = require('../src/promises');

const CLAIM = { claim: { text: 'The fix will hold in production.' }, outcome: 'unverifiable', causeHints: ['not-yet-provable'] };
const REPORT = {
  session_id: 's1',
  turn_id: 't1',
  claims: [{ claim: { text: 'I fixed a.js.' }, outcome: 'verified', causeHints: [] }, CLAIM],
  subtasks: [], undisclosed: [], untracked: [],
  summary: { verified: 1, partial: 0, phantom: 0, phantom_verification: 0, unverifiable: 1, silently_dropped: 0, undisclosed_changes: 0, untracked_writes: 0 },
};
const NODE = JSON.stringify(process.execPath);
const day = (n) => P.dayOf(new Date(Date.now() + n * 24 * 60 * 60 * 1000));
/** A home and a folder with one promise, dated `by`, checked by `check`. */
function dated({ by = day(0), check = `${NODE} -e "process.exit(0)"` } = {}) {
  const home = tmpHome();
  const folder = tmpDir();
  const [promise] = P.promisesOf({ sessionId: 's1', reports: [REPORT] });
  P.setPromise(home, { promise, by, check, folder });
  return { home, folder, id: promise.id, state: () => P.readPromises(home).promises[0], done: () => [home, folder].forEach(rmrf) };
}

it('DP1: a promise in a session is found with an id of its own, and nothing else is', () => {
  const l = P.promisesOf({ sessionId: 's1', reports: [REPORT] });
  assert.deepStrictEqual(l.map((p) => [p.turn, p.text]), [['t1', 'The fix will hold in production.']]);
  assert.match(l[0].id, /^[0-9a-f]{8}$/);
});

it('DP2: before its date nothing runs; on it Orunmila runs the check, and exit 0 is held, on that date', () => {
  const later = dated({ by: day(3) });
  const today = dated();
  try {
    assert.deepStrictEqual([P.runDue(later.home).length, later.state().state], [0, 'waiting']);
    assert.strictEqual(P.runDue(today.home).length, 1);
    assert.deepStrictEqual([today.state().state, today.state().on], ['held', day(0)]);
    assert.strictEqual(P.runDue(today.home).length, 0, 'answered: not run again');
  } finally {
    later.done();
    today.done();
  }
});

it('DP3: a check that fails is broken; one that could not run is neither, stays due, and is tried again the next day', () => {
  const broken = dated({ check: `${NODE} -e "process.exit(3)"` });
  const none = dated({ check: 'orunmila-no-such-program-here' });
  const gone = dated();
  try {
    P.runDue(broken.home);
    assert.deepStrictEqual([broken.state().state, broken.state().exit], ['broken', 3]);
    P.runDue(none.home);
    assert.strictEqual(none.state().state, 'due');
    assert.ok(none.state().why, 'and it says why');
    assert.strictEqual(P.runDue(none.home).length, 0, 'once a day');
    assert.strictEqual(P.runDue(none.home, { now: new Date(Date.now() + 24 * 60 * 60 * 1000) }).length, 1);
    rmrf(gone.folder);
    P.runDue(gone.home);
    assert.deepStrictEqual([gone.state().state, /folder/.test(gone.state().why)], ['due', true]);
  } finally {
    [broken, none, gone].forEach((d) => d.done());
  }
});

it('DP4: the check runs in the folder it was set in, with the PATH of the person who set it; one past its time is stopped, and is not broken', () => {
  const d = dated({ check: `${NODE} -e "require('fs').writeFileSync('ran', process.env.PATH)"` });
  const slow = dated({ check: `${NODE} -e "setTimeout(() => {}, 60000)"` });
  try {
    const was = process.env.PATH;
    process.env.PATH = `${path.dirname(process.execPath)}${path.delimiter}/other`;
    try {
      P.runDue(d.home);
    } finally {
      process.env.PATH = was;
    }
    assert.strictEqual(fs.readFileSync(path.join(d.folder, 'ran'), 'utf8'), was);
    P.runDue(slow.home, { timeoutMs: 300 });
    assert.deepStrictEqual([slow.state().state, /stopped after/.test(slow.state().why)], ['due', true]);
  } finally {
    d.done();
    slow.done();
  }
});

it("DP5: a check the record shows an agent's own command set is never run", () => {
  const d = dated();
  try {
    const at = d.state().at;
    const events = [{ type: 'command_run', command: `script -q /dev/null orunmila promise ${d.id} --by 2026-01-01 --check x`, ts: at }];
    assert.deepStrictEqual(P.runDue(d.home, { events }), []);
    assert.strictEqual(P.readPromises(d.home, { events }).promises[0].state, 'refused');
    assert.strictEqual(P.runDue(d.home, { events: [{ type: 'command_run', command: 'orunmila promises', ts: at }] }).length, 1);
  } finally {
    d.done();
  }
});

it('DP6: one no command can check waits for a person, and takes their word', () => {
  const d = dated({ check: null });
  try {
    assert.strictEqual(P.runDue(d.home).length, 0);
    assert.strictEqual(d.state().state, 'due');
    P.settle(d.home, { id: d.id, result: 'broken' });
    assert.deepStrictEqual([d.state().state, d.state().who], ['broken', 'person']);
    P.setPromise(d.home, { promise: P.promisesOf({ sessionId: 's1', reports: [REPORT] })[0], by: day(5), check: null, folder: d.folder });
    assert.strictEqual(d.state().state, 'waiting', 'a new date opens it again');
  } finally {
    d.done();
  }
});

it('DP7: the result stands beside the claim: in the terminal, on the page and in the JSON; the claim keeps its outcome', () => {
  const d = dated();
  try {
    P.runDue(d.home);
    const [r] = P.beside([REPORT], P.readPromises(d.home).promises);
    assert.strictEqual(r.claims[1].outcome, 'unverifiable');
    assert.deepStrictEqual(r.claims[1].later, { by: day(0), state: 'held', on: day(0) });
    assert.strictEqual(r.claims[0].later, undefined);
    assert.strictEqual(REPORT.claims[1].later, undefined, 'the report on disk is not touched');
    const words = `held when checked on ${day(0)}`;
    assert.ok(require('../src/render/terminal').renderTurn(r).includes(words));
    assert.ok(require('../src/render/html').renderSessionHtml('s1', [r], null).includes(words));
    const json = JSON.parse(require('../src/render/json').renderJson({ sessionId: 's1', agent: 'claude-code', reports: [r], events: [], redactOpts: { home: true, root: d.folder } }));
    assert.deepStrictEqual(json.turns[0].claims[1].later, { by: day(0), state: 'held', on: day(0) });
  } finally {
    d.done();
  }
});

it('DP8: the commands: the list is for anyone; a date, a check and an answer are refused to a program; a date is a real day', () => {
  const home = tmpHome();
  const cwd = tmpDir();
  try {
    fs.mkdirSync(path.join(home, 'reports', 's1'), { recursive: true });
    fs.writeFileSync(path.join(home, 'reports', 's1', 't1.json'), JSON.stringify(REPORT));
    const cli = (...args) => run('bin/orunmila.js', { args, cwd, env: { ORUNMILA_HOME: home } });
    const [p] = P.promisesOf({ sessionId: 's1', reports: [REPORT] });
    const list = cli('promises', '--session', 's1');
    assert.strictEqual(list.status, 0, list.stderr);
    assert.ok(list.stdout.includes(p.id) && list.stdout.includes('no date yet'), list.stdout);
    const r = cli('promise', p.id, '--by', day(1), '--check', 'npm test', '--session', 's1');
    assert.deepStrictEqual([r.status, r.stderr.includes('only a person')], [2, true]);
    assert.ok(!fs.existsSync(path.join(home, 'promises.jsonl')));
    for (const bad of ['tomorrow', '2026-02-30', '2026-13-01']) assert.strictEqual(P.dayFrom(bad), null, bad);
    assert.strictEqual(P.dayFrom('2028-02-29'), '2028-02-29');
    P.setPromise(home, { promise: p, by: day(0), check: `${NODE} -e "process.exit(0)"`, folder: cwd });
    assert.ok(cli('promises', '--run').stdout.includes('held'));
    assert.ok(cli('report', '--session', 's1').stdout.includes(`held when checked on ${day(0)}`));
  } finally {
    rmrf(home);
    rmrf(cwd);
  }
});

it('DP9: the intake runs what is due by itself; ORUNMILA_PROMISES=0 runs nothing', async () => {
  const d = dated();
  const off = dated();
  try {
    assert.strictEqual(P.startDue(off.home, { env: { ...process.env, ORUNMILA_PROMISES: '0' } }), false);
    assert.strictEqual(P.startDue(d.home), true);
    for (const end = Date.now() + 15000; Date.now() < end && d.state().state !== 'held'; ) await sleep(100);
    assert.strictEqual(d.state().state, 'held');
    assert.strictEqual(P.startDue(d.home), false, 'nothing due');
    assert.strictEqual(off.state().state, 'due');
  } finally {
    d.done();
    off.done();
  }
});

runAll('a promise with a date (DP, 1.3.0)');
