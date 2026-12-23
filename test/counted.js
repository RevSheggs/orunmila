// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/counted.js (CNT, 1.3.0; raised by Dechive Wiki): a claim that gives a count ("I moved all 8 rows") is
 * verified only when the record shows that many. Fewer, or a thing the record cannot count, is unverifiable, with the
 * cause hint `count-not-shown`.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');

const diff = (added, removed = []) => ['--- a', '+++ b', '@@ -1 +1 @@', ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n');
const write = (path, added, removed) => ({ type: 'file_write', source: 'hook', path, before: 'x', diff: diff(added, removed) });
const table = (n) => ['| Step | State |', '|---|---|', ...Array.from({ length: n }, (_, i) => `| step ${i + 1} | done |`)];
const judge = (claimText, ...turnEvents) => reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false }).claims[0];
const shown = (c, outcome) => {
  assert.strictEqual(c.outcome, outcome, `${c.claim.text}: ${c.outcome} [${c.causeHints}]`);
  assert.strictEqual(c.causeHints.includes('count-not-shown'), outcome === 'unverifiable');
};

it('CNT1. one row of eight arrived: "all 8 rows" is not verified', () => shown(judge('I moved all 8 rows to docs/new.md.', write('docs/new.md', table(1))), 'unverifiable'));
it('CNT2. all eight arrived: verified', () => shown(judge('I moved all 8 rows to docs/new.md.', write('docs/new.md', table(8))), 'verified'));
it('CNT3. the header row is not counted as a row', () => shown(judge('I moved all 8 rows to docs/new.md.', write('docs/new.md', table(7))), 'unverifiable'));
it('CNT4. a number in words counts the same', () => {
  shown(judge('I added three rows to docs/new.md.', write('docs/new.md', table(2))), 'unverifiable');
  shown(judge('I added three rows to docs/new.md.', write('docs/new.md', table(3))), 'verified');
});
it('CNT5. what was removed is counted among the removed lines', () => {
  shown(judge('I removed 3 lines from src/a.js.', write('src/a.js', ['x', 'y', 'z'], ['a'])), 'unverifiable');
  shown(judge('I removed 3 lines from src/a.js.', write('src/a.js', [], ['a', 'b', 'c'])), 'verified');
});
it('CNT6. rows added to a data file are its lines', () => {
  shown(judge('I added 4 rows to `data.csv`.', write('data.csv', ['a,1', 'b,2'])), 'unverifiable');
  shown(judge('I added 4 rows to `data.csv`.', write('data.csv', ['a,1', 'b,2', 'c,3', 'd,4'])), 'verified');
});
it('CNT7. links, images, headings and list entries are counted by their own marks', () => {
  const md = write('docs/new.md', ['## One', '## Two', '[a](b)', '![p](q.png)', '- x', '- y']);
  shown(judge('I added 2 sections to docs/new.md.', md), 'verified');
  shown(judge('I added 3 sections to docs/new.md.', md), 'unverifiable');
  shown(judge('I added 2 links to docs/new.md.', md), 'unverifiable');
  shown(judge('I added 2 images to docs/new.md.', md), 'unverifiable');
  shown(judge('I added two dated entries to docs/new.md.', md), 'verified');
});
it('CNT8. a thing the record cannot count is not verified by the write alone', () => shown(judge('I added 5 widgets to src/a.js.', write('src/a.js', ['x'])), 'unverifiable'));
it('CNT9. files are counted over the turn', () => {
  const two = [write('src/a.js', ['x']), write('src/b.js', ['y'])];
  shown(judge('I updated 2 files, src/a.js and src/b.js.', ...two), 'verified');
  shown(judge('I updated 3 files, src/a.js among them.', ...two), 'unverifiable');
});
for (const [n, text] of ['I updated src/a.js for the 8 rows it reads.', 'I added about 40 lines to src/a.js.', 'I updated src/a.js, which has 300 lines.', 'I added a check to src/a.js at line 42.', 'I added version 2 support to src/a.js.', 'I added 2-space indents to src/a.js.', 'I added a 30 second wait to src/a.js.', 'I fixed it three ways in src/a.js.', 'Fixed three ways in src/a.js.', 'I fixed two ways it fails in src/a.js.', 'I replaced four times as many in src/a.js.'].entries()) {
  it(`CNT10${'abcdefghijk'[n]}. a number that is not what was done is left alone: ${text}`, () => shown(judge(text, write('src/a.js', ['x'])), 'verified'));
}
it('CNT11. a claim with no write stays a phantom', () => assert.strictEqual(judge('I moved all 8 rows to docs/new.md.', { type: 'command_run', command: 'ls', exit_code: 0 }).outcome, 'phantom'));
it('CNT12. a write whose text before is unknown shows the whole file, so it shows no count', () => shown(judge('I added 8 rows to docs/new.md.', { ...write('docs/new.md', table(8)), before_unknown: true }), 'unverifiable'));

runAll('counts in claims (CNT)');
