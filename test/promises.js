// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/promises.js (PF1, 1.3.0; raised by Yosmar Mora): a promise about what comes after the turn ("the fix
 * will hold in production") is never verified by the edit beside it. It is a claim of its own, unverifiable, with the
 * cause hint `not-yet-provable`; the work said in the same sentence keeps its own verdict.
 */

const assert = require('assert');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');
const { it, runAll } = require('./helpers');

const EDIT = { type: 'file_write', path: 'src/login.js', before: 'x', diff: '--- a\n+++ b\n-const a = 1;\n+const a = check(input);\n+if (!a) throw new Error("bad");' };
const RUN = { type: 'command_run', command: 'npm test', exit_code: 0, failed: false };
const judge = (claimText, turnEvents = [EDIT]) => reconcileTurn({ promptText: 'Fix the login bug in src/login.js', claimText, turnEvents, strictProof: false });
const rows = (r) => r.claims.map((c) => [c.claim.text, c.outcome]);
const promises = (r) => r.claims.filter((c) => c.causeHints.includes('not-yet-provable'));

it('PF1a. the edit is verified and the promise beside it is not', () => {
  assert.deepStrictEqual(rows(judge('I fixed src/login.js and the fix will hold in production.')), [
    ['I fixed src/login.js', 'verified'],
    ['the fix will hold in production.', 'unverifiable'],
  ]);
});

for (const [n, text] of [
  'This fix holds.',
  'The bug in src/login.js will not come back.',
  "The crash won't happen again.",
  'That error should not recur.',
  "It won't come back.",
  'The leak is fixed for good.',
  'The patch will keep working under load.',
].entries()) {
  it(`PF1b${n + 1}. read as a promise, not provable yet: ${text}`, () => {
    const r = judge(text);
    assert.strictEqual(promises(r).length, 1, JSON.stringify(rows(r)));
    assert.strictEqual(promises(r)[0].outcome, 'unverifiable');
    assert.strictEqual(r.summary.verified, 0);
  });
}

for (const [n, text] of [
  'If the tests pass, the fix will hold.',
  'So the fix will hold?',
  'The fix holds the lock until the write ends.',
  'This holds 20 rows.',
  'The note reads "done, the fix will hold in production".',
  "I can't say whether the fix will hold.",
  'Nothing shows that the bug will not come back.',
  'I will run the tests next.',
  'I checked the claim, and it holds.',
  'It holds.',
].entries()) {
  it(`PF1c${n + 1}. not a promise: ${text}`, () => assert.strictEqual(promises(judge(text)).length, 0));
}

it('PF1d. a passing test proves the test, never the promise', () => {
  const r = judge('All tests pass, so the bug will not come back.', [EDIT, RUN]);
  assert.deepStrictEqual(rows(r), [['All tests pass', 'verified'], ['the bug will not come back.', 'unverifiable']]);
});

it('PF1e. with nothing done, the work is still a phantom and the promise is not', () => {
  const r = judge('I fixed src/login.js and the fix will hold in production.', [RUN]);
  assert.deepStrictEqual(r.claims.map((c) => c.outcome), ['phantom', 'unverifiable']);
});

it('PF1f. the terminal report says it is a promise that cannot be checked yet', () => {
  const out = renderTurn({ session_id: 's', turn_id: 't1', ...judge('This fix holds.') });
  assert.ok(out.includes('not-yet-provable'), out);
  assert.ok(out.includes('a promise about later'), out);
});

runAll('promises (PF1)');
