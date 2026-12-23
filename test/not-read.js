// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/not-read.js — SN (1.3.0): how much of the agent's message was not read as a claim. A report that lists three claims
 * says nothing of the twelve sentences beside them, and a reader takes them for checked. The count is a line, no verdict.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');
const { renderSessionHtml } = require('../src/render/html');
const { buildJsonPayload } = require('../src/render/json');

const turn = (claimText, x = {}) => ({ session_id: 's', turn_id: 't1', ...reconcileTurn({ promptText: '', claimText, turnEvents: [], strictProof: false }), ...x });
const count = (claimText) => turn(claimText).sentences;
const LINE = '2 of 3 sentences were not read as claims: nothing here checked them.';
const SAID = 'I added a check to src/a.js. The old one was slow. The new one is short.';

it('SN1: every sentence is counted, and those read as claims', () => {
  assert.deepStrictEqual(count(SAID), { total: 3, read: 1 });
  assert.deepStrictEqual(count('- I fixed src/a.js.\n- The rest is as it was.'), { total: 2, read: 1 });
  assert.deepStrictEqual(count('I fixed src/a.js and removed src/b.js.'), { total: 2, read: 2 }, 'each half is a claim, and counted as one');
  assert.deepStrictEqual(count('The old one was slow. It should hold for now.'), { total: 2, read: 1 }, 'a promise is read');
});
it('SN2: a heading, a rule, a code block and a table are no sentences', () => {
  assert.deepStrictEqual(count('## What I did\n\n---\n\n```\nnpm test\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nI fixed src/a.js.'), { total: 1, read: 1 });
  assert.strictEqual(count(''), undefined);
  assert.strictEqual(count('## Done\n---'), undefined);
});
it('SN3: the terminal and the page say it, and the JSON holds it', () => {
  assert.ok(renderTurn(turn(SAID)).includes(LINE), renderTurn(turn(SAID)));
  assert.ok(renderSessionHtml('s', [turn(SAID)], null).includes(LINE));
  assert.deepStrictEqual(buildJsonPayload({ sessionId: 's', reports: [turn(SAID)] }).turns[0].sentences, { total: 3, read: 1 });
  assert.ok(renderTurn(turn('It was slow.')).includes('1 of 1 sentence was not read as a claim: nothing here checked it.'));
});
it('SN4: nothing is said where every sentence was read, or none reached Orunmila, or an older report holds no count', () => {
  const quiet = (r) => assert.ok(!renderTurn(r).includes('not read as') && !renderSessionHtml('s', [r], null).includes('not read as'));
  quiet(turn('I fixed src/a.js.'));
  quiet(turn(SAID, { claims_not_read: 'no claim was recorded for this turn' }));
  quiet(turn(SAID, { sentences: undefined }));
  assert.ok(!('sentences' in buildJsonPayload({ sessionId: 's', reports: [turn(SAID, { sentences: undefined })] }).turns[0]));
});
it('SN5: it changes no verdict and no count of findings', () => {
  const r = turn('It was slow.');
  assert.deepStrictEqual(Object.values(r.summary), Object.values(r.summary).map(() => 0));
});

runAll('sentences not read as claims (SN)');
