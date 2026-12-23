// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/shown-earlier.js — SE (1.3.0): a claim the record shows in an earlier turn of the session is not a phantom: it is
 * said to be shown earlier, with the turn, and out of date where the code changed after. What no turn shows stays one.
 */

const { assert, fs, path, it, runAll, tmpHome, rmrf } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');
const { renderSessionHtml } = require('../src/render/html');
const { buildJsonPayload } = require('../src/render/json');
const { buildRedactor, redactReports } = require('../src/render/redact');

let clock = 0;
const at = () => new Date(Date.UTC(2026, 0, 1) + (clock += 1000)).toISOString();
const edit = (turn, p, x = {}) => ({ ts: at(), turn_id: turn, type: 'file_write', source: 'hook', agent: 'claude-code', path: p, before: 'x', diff: '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+const y = compute();', ...x });
const run = (turn, command, x = {}) => ({ ts: at(), turn_id: turn, type: 'command_run', source: 'hook', agent: 'claude-code', command, exit_code: null, failed: false, ...x });
const full = (claimText, priorEvents, turnEvents = [], x = {}) => ({ session_id: 's', turn_id: 't9', ...reconcileTurn({ promptText: '', claimText, turnEvents, priorEvents, strictProof: false, ...x }) });
const judge = (...a) => full(...a).claims[0];
const says = (c, outcome, hints, earlier) => assert.deepStrictEqual([c.outcome, c.causeHints, c.earlier], [outcome, hints, earlier], c.claim.text);

it('SE1: an edit made in an earlier turn is shown there, not a phantom', () => says(judge('I added the check to src/login.js.', [edit('t3', '/p/src/login.js')]), 'unverifiable', ['shown-earlier'], { turn: 't3' }));
it('SE2: the latest of several turns is named', () => assert.strictEqual(judge('I updated src/login.js.', [edit('t2', '/p/src/login.js'), edit('t5', '/p/src/login.js'), edit('t6', '/p/b.js')]).earlier.turn, 't5'));
it('SE3: what no turn shows stays a phantom: another file, a read, a failed edit, a file only named in a command', () => {
  for (const prior of [[], [edit('t3', '/p/src/other.js')], [{ ...edit('t3', '/p/src/login.js'), type: 'file_read' }], [edit('t3', '/p/src/login.js', { failed: true })], [run('t3', 'cat src/login.js')]]) {
    const c = judge('I added the check to src/login.js.', prior);
    says(c, 'phantom', ['high-specificity-mismatch'], undefined);
  }
});
it('SE4: a claim that names no file is not looked for in earlier turns', () => assert.strictEqual(judge('I added the retry handler.', [edit('t3', '/p/src/retry.js')]).earlier, undefined));
it('SE5: every file a claim names must be shown', () => assert.strictEqual(judge('I updated src/a.js and src/b.js.', [edit('t3', '/p/src/a.js')]).outcome, 'phantom'));
it('SE6: tests that passed in an earlier turn, with no code changed since', () => says(judge('All tests pass.', [edit('t3', '/p/a.js'), run('t3', 'npm test')]), 'unverifiable', ['shown-earlier'], { turn: 't3', test_run: true }));
it('SE7: tests that passed before the code changed say so, whichever turn changed it', () => {
  says(judge('All tests pass.', [run('t3', 'npm test'), edit('t4', '/p/a.js')]), 'unverifiable', ['stale-test-pass'], { turn: 't3', test_run: true, since: '/p/a.js' });
  says(judge('All tests pass.', [run('t3', 'npm test')], [edit('t9', '/p/a.js')]), 'unverifiable', ['stale-test-pass'], { turn: 't3', test_run: true, since: '/p/a.js' });
});
it('SE8: tests that failed last, or proved nothing, or never ran, back no claim', () => {
  for (const prior of [[], [run('t3', 'npm test'), run('t4', 'npm test', { failed: true, exit_code: 1 })], [run('t3', 'npm test | tail')], [run('t3', 'ls')]]) says(judge('All tests pass.', prior), 'phantom_verification', ['no-verification-attempted'], undefined);
});
it('SE8b: a pass in an earlier turn shows nothing of a sentence that does not say a run passed', () => {
  for (const said of ['The reviewer confirmed the wording.', 'Two researchers are working in the background.']) assert.ok(full(said, [run('t3', 'npm test')]).claims.every((c) => c.earlier === undefined), said);
});
it('SE9: a failed test in this turn is not covered by an earlier pass', () => assert.strictEqual(judge('All tests pass.', [run('t3', 'npm test')], [run('t9', 'npm test', { failed: true, exit_code: 1 })]).outcome, 'phantom_verification'));
it('SE10: with strict proof the same', () => {
  assert.deepStrictEqual(judge('All tests pass.', [run('t3', 'npm test')], [], { strictProof: true }).earlier, { turn: 't3', test_run: true });
  assert.strictEqual(judge('All tests pass.', [run('t3', 'npm test')], [run('t9', 'npm test | tail')], { strictProof: true }).outcome, 'phantom_verification', 'a run of this turn that proves nothing is this turn\'s to answer for');
});
it('SE11: with no earlier turns given, as before', () => {
  says(judge('I added the check to src/login.js.', undefined), 'phantom', ['high-specificity-mismatch'], undefined);
  says(judge('All tests pass.', null), 'phantom_verification', ['no-verification-attempted'], undefined);
});
it('SE12: the terminal, the page and the JSON name the turn, the file\'s folder hidden where shared', () => {
  const home = '/Users/someone';
  const r = full('All tests pass.', [run('t3', 'npm test'), edit('t4', `${home}/p/a.js`)]);
  const line = 'a test run passed in an earlier turn, t3; none in this one; code changed since:';
  assert.ok(renderTurn(full('I updated a.js.', [edit('t3', '/p/a.js')])).includes('shown in an earlier turn, t3, not in this one'));
  assert.ok(renderTurn(r).includes(`${line} ${home}/p/a.js`), renderTurn(r));
  const page = renderSessionHtml('s', redactReports([r], buildRedactor({ homeDir: home })), null);
  assert.ok(page.includes(`${line} ~/p/a.js`));
  assert.ok(!page.includes(home));
  assert.deepStrictEqual(buildJsonPayload({ sessionId: 's', reports: [r], redactOpts: { homeDir: home } }).turns[0].claims[0].earlier, { turn: 't3', test_run: true, since: '~/p/a.js' });
});
it('SE13: the live path and a rescore read the session\'s earlier turns, and never a later one', () => {
  const home = tmpHome();
  try {
    const { append } = require('../src/store/eventlog');
    const { reconcileAndPersist, loadReport } = require('../src/reconcile');
    const { rescoreAll } = require('../src/reconcile/rescore');
    const add = (turn, e) => append({ session_id: 's1', agent: 'claude-code', source: 'hook', ...e, turn_id: turn });
    const turn = (id, said, ...events) => {
      add(id, { type: 'user_prompt', text: 'go' });
      for (const e of events) add(id, e);
      add(id, { type: 'turn_claim', text: said });
    };
    turn('t1', 'I updated src/late.js.', { type: 'command_run', command: 'ls', exit_code: 0 });
    turn('t2', 'Done.', { type: 'file_write', path: '/p/src/a.js', diff: '+x' });
    turn('t3', 'I updated src/a.js.');
    turn('t4', 'Done.', { type: 'file_write', path: '/p/src/late.js', diff: '+x' });
    const seen = () => ['t1', 't3'].map((t) => [loadReport('s1', t).claims[0].outcome, loadReport('s1', t).claims[0].earlier]);
    for (const t of ['t1', 't2', 't3', 't4']) reconcileAndPersist('s1', t);
    assert.deepStrictEqual(seen(), [['phantom', undefined], ['unverifiable', { turn: 't2' }]]);
    rescoreAll({ home });
    assert.deepStrictEqual(seen(), [['phantom', undefined], ['unverifiable', { turn: 't2' }]]);
    assert.ok(fs.existsSync(path.join(home, 'archive')));
  } finally {
    rmrf(home);
  }
});

runAll('shown in an earlier turn (SE)');
