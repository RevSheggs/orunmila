// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/moved.js (MOV, 1.3.0; raised by Dechive Wiki): when the agent says it moved something, what left the
 * original is compared with what arrived, and what is missing is named. "I moved the file" is true and seven of eight
 * rows are gone: it is not verified.
 */

const { performance } = require('node:perf_hooks');
const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');

const diff = (added, removed = []) => ['--- a', '+++ b', '@@ -1 +1 @@', ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n');
const write = (path, added, removed) => ({ type: 'file_write', source: 'hook', path, before: '', diff: diff(added, removed) });
const seen = (path, change_kind, added, removed) => ({ type: 'file_write', source: 'fs-sentinel', path: `/p/${path}`, rel_path: path, change_kind, diff: diff(added, removed) });
const gone = (path, lines) => seen(path, 'delete', [], lines);
const doc = (n) => ['# Checklist', '', 'See [the guide](g.md).', '| Step | State |', '|---|---|', ...Array.from({ length: n }, (_, i) => `| step ${i + 1} | done |`)];
const report = (claimText, ...turnEvents) => reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false });
const judge = (...a) => report(...a).claims[0];
const lost = (c) => {
  assert.strictEqual(c.outcome, 'unverifiable', `${c.outcome} [${c.causeHints}]`);
  assert.deepStrictEqual(c.causeHints, ['content-missing']);
  return c.missing;
};
const kept = (c) => {
  assert.strictEqual(c.outcome, 'verified', `${c.outcome} [${c.causeHints}]`);
  assert.strictEqual(c.missing, undefined);
};

it('MOV1. one row of eight arrived: not verified, and the seven are counted', () => {
  assert.deepStrictEqual(lost(judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1)))), { from: 'docs/old.md', to: 'docs/new.md', lines: 7, rows: 7 });
});
it('MOV2. the whole file arrived: verified', () => kept(judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(8)))));
it('MOV3. a move by a command, seen by the Sentinel alone, is compared too', () => {
  const mv = { type: 'command_run', command: 'node import.js', exit_code: 0, failed: false };
  assert.strictEqual(lost(judge('I moved the file to docs/new.md.', mv, gone('docs/old.md', doc(8)), seen('docs/new.md', 'create', doc(1)))).rows, 7);
  kept(judge('I moved the file to docs/new.md.', mv, gone('docs/old.md', doc(8)), seen('docs/new.md', 'create', doc(8))));
});
it('MOV4. a line edited on the way is not a line lost', () => {
  const edited = doc(8).map((l) => l.replace('g.md', '../g.md'));
  kept(judge('I moved docs/old.md to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', edited)));
});
it('MOV5. a link lost with its line kept is named', () => {
  const plain = doc(2).map((l) => l.replace('[the guide](g.md)', 'the guide'));
  assert.deepStrictEqual(lost(judge('I moved docs/old.md to docs/new.md.', gone('docs/old.md', doc(2)), write('docs/new.md', plain))), { from: 'docs/old.md', to: 'docs/new.md', lines: 0, links: 1 });
});
it('MOV6. rows moved out of one file into another are compared the same way', () => {
  const rows = doc(8).slice(5);
  assert.strictEqual(lost(judge('I moved the rows from docs/a.md to docs/b.md.', write('docs/a.md', [], rows), write('docs/b.md', rows.slice(0, 1)))).lines, 7);
  kept(judge('I moved the rows from docs/a.md to docs/b.md.', write('docs/a.md', [], rows), write('docs/b.md', rows)));
});
it('MOV7. a cut the agent tells of is not a silent one', () => kept(judge('I moved docs/old.md to docs/new.md and trimmed the finished rows.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1)))));
it('MOV8. two files gone and neither named: nothing is compared, and it says so', () => {
  const c = judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), gone('docs/other.md', doc(9)), write('docs/new.md', doc(1)));
  kept(c);
  assert.deepStrictEqual(c.causeHints, ['original-not-compared']);
});
it('MOV9. a file of the same name, gone from another folder, is the original among several', () => {
  assert.strictEqual(lost(judge('I moved the file to docs/list.md.', gone('list.md', doc(8)), gone('other.md', ['x']), write('docs/list.md', doc(1)))).from, 'list.md');
});
it('MOV10. a claim that moves nothing is not compared', () => kept(judge('I updated docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1), ['x']))));
it('MOV11. the report names what is missing', () => {
  const out = renderTurn({ session_id: 's', turn_id: 't1', ...report('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1))) });
  assert.ok(out.includes('missing from docs/new.md: 7 lines of docs/old.md, 7 table rows among them'), out);
});
it('MOV12. an original whose text was not read is not compared', () => kept(judge('I moved the file to docs/new.md.', { ...gone('docs/old.md', []), text_unread: true, diff: 'docs/old.md: its text was never read.' }, write('docs/new.md', doc(1)))));
it('MOV13. a copy changed later in a way that was not read is not compared', () => {
  const c = judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), seen('docs/new.md', 'create', doc(1)), { ...seen('docs/new.md', 'modify', []), text_unread: true, diff: 'docs/new.md: it could not be read.' });
  assert.deepStrictEqual(c.causeHints, ['original-not-compared']);
});
it('MOV14. rows a command added after the agent\'s own write are in the copy', () => {
  const all = doc(8);
  const c = judge('I moved the file to docs/new.md.', gone('docs/old.md', all), write('docs/new.md', all.slice(0, 6)), { type: 'command_run', command: 'node rest.js', exit_code: 0, failed: false }, seen('docs/new.md', 'create', all.slice(0, 6)), seen('docs/new.md', 'modify', all.slice(6)));
  kept(c);
  assert.deepStrictEqual(c.causeHints, []);
});

const REPORT = () => ({ session_id: 's', turn_id: 't1', ...report('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1))) });
it('MOV15. the page names it as the terminal does, and the JSON gives the counts', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const { buildJsonPayload } = require('../src/render/json');
  const page = renderSessionHtml('s', [REPORT()], null);
  assert.ok(page.includes('missing from docs/new.md: 7 lines of docs/old.md, 7 table rows among them'), 'the page');
  const claim = buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [REPORT()] }).turns[0].claims[0];
  assert.deepStrictEqual([claim.cause_hint, claim.missing], ['content-missing', { from: 'docs/old.md', to: 'docs/new.md', lines: 7, rows: 7 }]);
  const plain = buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [{ session_id: 's', turn_id: 't1', ...report('I updated docs/new.md.', write('docs/new.md', doc(1))) }] }).turns[0].claims[0];
  assert.ok(!('missing' in plain), 'a claim with nothing missing has no such field');
});
it('MOV16. a page or a JSON made to be shared hides both files it names', () => {
  const { fs, path, tmpDir, rmrf } = require('./helpers');
  const { redactForRender } = require('../src/render/redact');
  const { buildJsonPayload } = require('../src/render/json');
  const root = tmpDir();
  try {
    fs.mkdirSync(path.join(root, '.orunmila'));
    fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'docs/\n');
    const [r] = redactForRender([REPORT()], null, { root }).reports;
    assert.deepStrictEqual([r.claims[0].missing.from, r.claims[0].missing.to, r.claims[0].missing.rows], ['[redacted]', '[redacted]', 7]);
    const { missing } = buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [REPORT()], redactOpts: { root } }).turns[0].claims[0];
    assert.deepStrictEqual([missing.from, missing.to], ['[redacted]', '[redacted]']);
  } finally {
    rmrf(root);
  }
});

// MVD (1.3.0; Dechive, #42): what a count of lines cannot see.
const src = ['# A', 'Open at 9 [1]. Closed at 5.', '## Explore', '- one', '- two', '- three', '## Sources', '1. Alpha', '2. Beta', '3. Gamma', '| Plan | Price |', '|---|---|', '| Basic | 10 |', '| Pro | 25 |'];
const moved = (copy, claim = 'I moved docs/old.md to docs/new.md.', from = src) => judge(claim, gone('docs/old.md', from), write('docs/new.md', copy));
const alter = (a, b) => src.map((l) => l.replace(a, b));
const differs = (c, n) => {
  assert.strictEqual(c.outcome, 'verified', `${c.outcome} [${c.causeHints}]`);
  assert.deepStrictEqual(c.causeHints, ['content-differs']);
  assert.deepStrictEqual([c.differs.from, c.differs.to, c.differs.lines, c.differs.order], ['docs/old.md', 'docs/new.md', ...n]);
  return c.differs;
};
it('MVD1. a list lost beside three lines added elsewhere is still lost', () => {
  assert.deepStrictEqual(lost(moved([...src.filter((l) => !l.startsWith('- ')), 'x', 'y', 'z'])), { from: 'docs/old.md', to: 'docs/new.md', lines: 0, items: 3, empty_headings: 1 });
});
it('MVD2. a numbered list that arrives as 1, 3, 5 is named; one written 1, 1, 1 at both ends is whole', () => {
  assert.deepStrictEqual(lost(moved(alter('3. Gamma', '5. Gamma').map((l) => l.replace('2. Beta', '3. Beta')))), { from: 'docs/old.md', to: 'docs/new.md', lines: 0, renumbered: 2 });
  assert.strictEqual(lost(moved(['1. Alpha', '2. ', '3. Beta', '4. ', '5. Gamma'], undefined, ['1. Alpha', '2. Beta', '3. Gamma'])).renumbered, 2, 'empty items between');
  kept(moved(['1. a', '1. b', '4. c'], undefined, ['1. a', '1. b', '4. c']));
});
it('MVD3. a renumbering the agent tells of is a difference, not a loss', () => {
  differs(moved(alter('3. Gamma', '4. Gamma'), 'I moved docs/old.md to docs/new.md and renumbered the sources.'), [1, undefined]);
});
it('MVD4. a heading left with nothing under it is named; one with a subheading, or empty before, is not', () => {
  assert.strictEqual(lost(moved(src.filter((l) => !l.startsWith('- ')))).empty_headings, 1);
  kept(moved(['# A', '## B', 'x', '## C'], undefined, ['# A', '## B', 'x', '## C']));
});
it('MVD5. a line that changed on the way is told, and the move still stands', () => {
  assert.deepStrictEqual(differs(moved(alter('Closed at 5.', 'Shut at 5.')), [1, undefined]).was, ['Open at 9 [1]. Closed at 5.']);
});
it('MVD6. lines in another order are told', () => {
  differs(moved([src[0], ...src.slice(2, 6), src[1], ...src.slice(6)]), [0, true]);
});
it('MVD7. "unchanged", "word for word", "as it was": not verified where a line differs, verified where none does', () => {
  for (const said of ['with the content unchanged', 'word for word', 'exactly as it was', 'verbatim']) {
    const claim = `I moved docs/old.md to docs/new.md ${said}.`;
    const c = moved(alter('25', '250'), claim);
    assert.deepStrictEqual([c.outcome, c.causeHints, c.differs.lines], ['unverifiable', ['content-differs'], 1], said);
    kept(moved(src, claim));
    assert.strictEqual(moved([...src, 'one more'], claim).outcome, 'unverifiable', `${said}, one line added`);
  }
});
it('MVD8. a whole copy is told of in no way', () => {
  const c = moved(src);
  kept(c);
  assert.deepStrictEqual([c.causeHints, c.differs], [[], undefined]);
});
it('MVD10. a heading in a fenced block is code, and a terminal code in a changed line is not printed', () => {
  differs(moved(['```', '# a', '# b', 'run', 'stop', '```'], undefined, ['```', '# a', 'run', '# b', 'stop', '```']), [0, true]);
  assert.deepStrictEqual(moved(['a', 'c'], undefined, ['a', 'b\x1b[2J'])?.differs.was, ['b [2J']);
});
it('MVD11. "unchanged" of a move whose original is not on record is not verified', () => {
  const c = judge('I moved docs/old.md to docs/new.md unchanged.', write('docs/new.md', src));
  assert.deepStrictEqual([c.outcome, c.causeHints], ['unverifiable', ['original-not-compared']]);
});
const silent = (c, want) => {
  assert.deepStrictEqual([c.outcome, c.causeHints], ['unverifiable', ['content-differs']], `${c.outcome} [${c.causeHints}]`);
  const { from: _f, to: _t, was: _w, ...rest } = c.differs;
  assert.deepStrictEqual(rest, want);
};
it('MVN1. a line cut short is named, and the move is not verified', () => silent(moved(alter(' Closed at 5.', '')), { lines: 1, cut_short: 1 }));
it('MVN2. a value changed is named: in a table, and a number in a sentence', () => {
  silent(moved(alter('25', '250')), { lines: 1, values: 1 });
  silent(moved(alter('Basic | 10', 'Free | 10')), { lines: 1, values: 1 });
  silent(moved(alter('Open at 9', 'Open at 8')), { lines: 1, values: 1 });
});
it('MVN3. a box ticked or unticked is named', () => {
  const list = ['- [x] paid', '- [ ] sent'];
  silent(moved(['- [ ] paid', '- [ ] sent'], undefined, list), { lines: 1, boxes: 1 });
  silent(moved(['- [x] paid', '- [x] sent'], undefined, list), { lines: 1, boxes: 1 });
});
it('MVN4. garbled accents are named, in each way they are commonly garbled', () => {
  for (const bad of ['CafÃ© opens', 'Caf\uFFFD opens', 'Caf? opens']) silent(moved([bad, 'x'], undefined, ['Café opens', 'x']), { lines: 1, garbled: 1 });
  silent(moved(['Oluwatosin â€” O'], undefined, ['Oluwatosin — O']), { lines: 1, garbled: 1 });
});
it('MVN5. table rows in another order are named', () => silent(moved([...src.slice(0, 12), src[13], src[12]]), { lines: 0, order: true, rows_moved: true }));
it('MVN6. the text of a footnote lost is a loss, whatever was added', () => {
  const notes = ['Open at 9 [^1] and [2].', '[^1]: Alpha', '[2]: https://b.example'];
  assert.strictEqual(lost(moved([notes[0], notes[1], 'Share this'], undefined, notes)).footnotes, 1);
  assert.strictEqual(lost(moved([notes[0], 'a', 'b'], undefined, notes)).footnotes, 2);
});
it('MVN7. a change the agent tells of is a difference, not a silent one', () => {
  for (const said of ['and updated the price', 'and corrected the hours', 'with one edit', 'and sorted the rows']) {
    const c = moved(alter('25', '250'), `I moved docs/old.md to docs/new.md ${said}.`);
    assert.deepStrictEqual([c.outcome, c.differs.values], ['verified', 1], said);
  }
  assert.strictEqual(moved(alter('25', '250'), 'I moved docs/old.md to docs/new.md. I updated the price on the way.').outcome, 'verified', 'in the next sentence');
  assert.strictEqual(moved(alter('25', '250'), 'I moved docs/old.md to docs/new.md. I updated src/z.js too.').outcome, 'unverifiable', 'told of another file');
});
it('MVN8. several at once are each named, and each line once', () => {
  silent(moved(['- [ ] paid', 'It is 6.', 'CafÃ©', 'One.'], undefined, ['- [x] paid', 'It is 5.', 'Café', 'One. Two.']), { lines: 4, cut_short: 1, values: 1, boxes: 1, garbled: 1 });
  silent(moved(['It is 7.', 'z'], undefined, ['It is 5.', 'It is 6.']), { lines: 2, values: 1 });
  assert.ok(renderTurn(DIFF(alter(' Closed at 5.', ''))).includes('1 line cut short'));
});
it('MVN9. a file said to be copied is compared with an original the turn wrote, and said not to be compared where it wrote none', () => {
  const copy = (lines, ...x) => judge('I copied docs/old.md to docs/new.md.', ...x, write('docs/new.md', lines));
  assert.strictEqual(lost(copy(src.slice(0, 1), write('docs/old.md', src))).lines, 13);
  silent(copy(alter('25', '250'), write('docs/old.md', src)), { lines: 1, values: 1 });
  kept(copy(src, write('docs/old.md', src)));
  assert.deepStrictEqual(copy(src).causeHints, ['original-not-compared']);
  for (const said of ['Every figure is copied by a script from headline.py.', 'I copied them from docs/old.md.', 'Each release is copied to mirrors.', 'The quotes are copied word for word from notes.md.']) assert.deepStrictEqual(report(said).claims, [], said);
});
// TBL (1.3.0; Dechive's second report: tables come off worst, rows lost or flattened to plain text; a source list all there, its
// numbers wrong). Each shape a table is written in, and each way it is lost.
const EIGHT = [1, 2, 3, 4, 5, 6, 7, 8];
const page = (table) => ['# Checklist', 'Intro.', ...table, '## Sources', '1. A', '2. B', '3. C'];
const SHAPES = {
  'Markdown': (ns) => ['| Step | State |', '|---|---|', ...ns.map((i) => `| step ${i} | done ${i} |`)],
  'Markdown, no outer pipes': (ns) => ['Step | State', '--- | ---', ...ns.map((i) => `step ${i} | done ${i}`)],
  'HTML, a line a row': (ns) => ['<table>', '<tr><th>Step</th><th>State</th></tr>', ...ns.map((i) => `<tr><td>step ${i}</td><td>done ${i}</td></tr>`), '</table>'],
  'HTML, a line a cell': (ns) => ['<table>', '<tr>', '<th>Step</th>', '<th>State</th>', '</tr>', ...ns.flatMap((i) => ['<tr>', `<td class="x">step ${i}</td>`, `<td>done ${i}</td>`, '</tr>']), '</table>'],
  'HTML, on one line': (ns) => [`<table><tbody><tr><th>Step</th><th>State</th></tr>${ns.map((i) => `<tr><td>step ${i}</td><td>done ${i}</td></tr>`).join('')}</tbody></table>`],
};
const FLAT = { 'a line a row': ['Step State', ...EIGHT.map((i) => `step ${i} done ${i}`)], 'a line a cell': ['Step', 'State', ...EIGHT.flatMap((i) => [`step ${i}`, `done ${i}`])], 'one line': [`Step State ${EIGHT.map((i) => `step ${i} done ${i}`).join(' ')}`] };
for (const [shape, table] of Object.entries(SHAPES)) {
  it(`TBL1. ${shape}: one row of eight, or seven, arrived: the rows lost are counted; all eight: verified`, () => {
    assert.strictEqual(lost(moved(page(table([1])), undefined, page(table(EIGHT)))).rows, 7);
    assert.strictEqual(lost(moved(page(table([1, 2, 3, 4, 6, 7, 8])), undefined, page(table(EIGHT)))).rows, 1);
    kept(moved(page(table(EIGHT)), undefined, page(table(EIGHT))));
  });
  it(`TBL2. ${shape}: a table flattened to plain text is named as that, its rows not called missing`, () => {
    for (const [way, text] of Object.entries(FLAT)) {
      const m = lost(moved(page(text), undefined, page(table(EIGHT))));
      assert.deepStrictEqual([m.flattened, m.rows, m.lines], [9, undefined, 0], `${way}: ${JSON.stringify(m)}`);
      kept(moved(page(text), 'I moved docs/old.md to docs/new.md and converted the table to plain text.', page(table(EIGHT))));
    }
    const some = lost(moved(page(FLAT['a line a row'].slice(0, 4)), undefined, page(table(EIGHT))));
    assert.deepStrictEqual([some.flattened, some.rows], [4, 5], 'three rows flattened, five lost');
  });
  it(`TBL3. ${shape}: written whole in another shape, no row is lost and none is flattened`, () => {
    for (const [other, to] of Object.entries(SHAPES)) {
      if (other === shape) continue;
      const c = moved(page(to(EIGHT)), undefined, page(table(EIGHT)));
      assert.deepStrictEqual([c.outcome, c.missing], ['verified', undefined], `${other}: ${JSON.stringify(c.missing || c.differs)}`);
      assert.strictEqual(lost(moved(page(to([1])), undefined, page(table(EIGHT)))).rows, 7, other);
    }
  });
}
it('TBL4. a table only aligned anew has no value changed; one value changed in it still has', () => {
  const wide = SHAPES.Markdown(EIGHT).map((l) => (l.startsWith('|-') ? '| ------ | ------ |' : l.replace(/ \|/g, '   |')));
  const c = moved(page(wide), undefined, page(SHAPES.Markdown(EIGHT)));
  assert.deepStrictEqual([c.outcome, c.differs.values], ['verified', undefined]);
  assert.strictEqual(moved(page(wide.map((l) => l.replace('done 3', 'done 9'))), undefined, page(SHAPES.Markdown(EIGHT))).differs.values, 1);
});
it('TBL5. a source list all there with its numbers gone is named; one the agent says it made bullets is not', () => {
  const from = page([]);
  const bullets = from.map((l) => l.replace(/^\d\. /, '- '));
  assert.deepStrictEqual(lost(moved(bullets, undefined, from)), { from: 'docs/old.md', to: 'docs/new.md', lines: 0, unnumbered: 3 });
  kept(moved(bullets, 'I moved docs/old.md to docs/new.md and changed the sources to bullets.', from));
});
it('TBL6. an HTML list has its numbers from its place: one list broken into two starts again at 1; Markdown written as HTML keeps them', () => {
  const ol = (...lists) => lists.map((l) => `<ol>${l.map((x) => `<li>${x}</li>`).join('')}</ol>`);
  assert.strictEqual(lost(moved(ol(['A', 'B'], ['C']), undefined, ol(['A', 'B', 'C']))).renumbered, 1);
  assert.strictEqual(moved(ol(['A', 'B', 'C']), undefined, ['1. A', '2. B', '3. C']).outcome, 'verified');
  assert.strictEqual(lost(moved(ol(['A']), undefined, ol(['A', 'B', 'C']))).items, 2);
  assert.strictEqual(moved(['<ol start="4">', '<li>D</li>', '</ol>'], undefined, ['4. D']).outcome, 'verified');
  kept(moved(['<ul>', '<li>A', '<ul><li>a</li></ul>', '</li>', '</ul>'], undefined, ['<ul>', '<li>A', '<ul><li>a</li></ul>', '</li>', '</ul>']));
});
it('TBL7. an attribute changed is still a difference under "unchanged", and a row\'s words found by chance in kept text are no flattening', () => {
  assert.strictEqual(moved(['<p class="b">x</p>'], 'I moved docs/old.md to docs/new.md unchanged.', ['<p class="a">x</p>']).outcome, 'unverifiable');
  const from = ['It is on. Off at 9.', '| on | off |', '|---|---|', '| on | 9 |'];
  assert.deepStrictEqual([lost(moved(from.slice(0, 1), undefined, from)).rows, lost(moved(from.slice(0, 1), undefined, from)).flattened], [2, undefined]);
});
it('TBL9. list items that came as plain lines are named as that, not as missing; and the lines of a table written another way are its rows', () => {
  assert.deepStrictEqual(lost(moved(page([]).map((l) => l.replace(/^\d\. /, '')), undefined, page([]))), { from: 'docs/old.md', to: 'docs/new.md', lines: 0, unlisted: 3 });
  const m = lost(moved(page(SHAPES['HTML, a line a cell']([1])), undefined, page(SHAPES.Markdown(EIGHT))));
  assert.deepStrictEqual([m.lines, m.rows], [7, 7]);
});
// TBL10 (Dechive, 23 December): "the header came through as one line, with all four labels run together. Below it, every cell sits
// in its own paragraph": two rows of four cells became eight short lines.
it('TBL10. a header run together and each cell in a paragraph of its own: three rows turned into plain text, none missing', () => {
  const head = ['Tool', 'Price', 'Works offline', 'Best for'];
  const rows = [['Alpha', '$5', 'Yes', 'Small teams'], ['Beta', '$12', 'No', 'Large teams']];
  const styled = [['**Alpha**', '$5', '*Yes*', '[Small teams](x.md)'], ['Beta', '$12', '`No`', 'Large &amp; small']];
  const plain = [['Alpha', '$5', 'Yes', 'Small teams'], ['Beta', '$12', 'No', 'Large & small']];
  const md = (r) => [`| ${head.join(' | ')} |`, '|---|---|---|---|', ...r.map((x) => `| ${x.join(' | ')} |`)];
  const html = (r) => [`<table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${r.map((x) => `<tr>${x.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`];
  for (const from of [md, html]) {
    for (const [was, cells] of [[rows, rows.flat()], [styled, plain.flat()]]) {
      for (const [way, to] of Object.entries({ lines: [head.join(''), ...cells], paragraphs: [head.join(''), ...cells].map((c) => `<p>${c}</p>`), 'one line': [[head.join(''), ...cells].map((c) => `<p>${c}</p>`).join('')] })) {
        const m = lost(moved(['Intro.', ...to, 'After.'], undefined, ['Intro.', ...from(was), 'After.']));
        assert.deepStrictEqual([m.flattened, m.rows, m.lines, m.links], [3, undefined, 0, was === styled ? 1 : undefined], `${from.name}, ${way}: ${JSON.stringify(m)}`);
      }
    }
  }
});
it('TBL8. a long line of tags, closed or not, is read in time that grows with its length', () => {
  const time = (go, n) => {
    const t = performance.now();
    go(n);
    return performance.now() - t;
  };
  // Eight times as much takes about eight times the time, on a machine of any speed; with a pattern unbounded, sixty (TBL-15, 16).
  const grows = (what, go, n) => {
    const short = Math.min(time(go, n), time(go, n), time(go, n));
    const long = time(go, 8 * n);
    assert.ok(long < 25 * short + 200, `${what}: ${Math.round(short)} ms, then ${Math.round(long)} ms for eight times as much`);
  };
  for (const one of ['<tr', '<td>', '<tr><td>x', '</li>', '<p ', '|', '| - ', '| [x', '| [x](', '| ![](a']) grows(one, (n) => moved([one.repeat(n), 'x'], undefined, [one.repeat(n), 'y']), 5000);
  const rows = (word, n) => Array.from({ length: n }, (_, i) => `| step ${i} | ${word} ${i} |`);
  grows('values changed', (n) => assert.strictEqual(moved(rows('was', n), undefined, rows('done', n)).differs.values, n), 1000);
  grows('rows run together', (n) => assert.strictEqual(lost(moved([rows('done', n).join(' ').replace(/\|/g, '')], undefined, rows('done', n))).flattened, n), 1000);
  grows('other rows', (n) => moved(rows('zz', n).map((l) => l.replace('step', 'x')), undefined, rows('done', n)), 1000);
  grows('one line many times', (n) => moved(Array(n).fill('a step on the way, done here'), undefined, rows('done', n)), 1000);
});
const DIFF = (copy, claim) => ({ session_id: 's', turn_id: 't1', ...report(claim || 'I moved docs/old.md to docs/new.md.', gone('docs/old.md', src), write('docs/new.md', copy)) });
it('MVD9. the terminal, the page and the JSON say it; what is made to be shared hides the files and the words', () => {
  const { fs, path, tmpDir, rmrf } = require('./helpers');
  const { renderSessionHtml } = require('../src/render/html');
  const { buildJsonPayload } = require('../src/render/json');
  const { redactForRender } = require('../src/render/redact');
  const r = DIFF(alter('25', '250'));
  const words = 'docs/new.md differs from docs/old.md: 1 line is not as it was (1 value changed)';
  assert.ok(renderTurn(r).includes(words) && renderTurn(r).includes('| Pro | 25 |'), renderTurn(r));
  assert.ok(renderSessionHtml('s', [r], null).includes(words));
  assert.ok(renderTurn(DIFF([...src.slice(0, 12), src[13], src[12]])).includes('table rows in another order'));
  assert.ok(renderTurn(DIFF(alter('3. Gamma', '5. Gamma'))).includes('1 numbered item with another number'));
  assert.ok(renderTurn(DIFF(src.filter((l) => !l.startsWith('- ')))).includes('3 list items, 1 heading left with nothing under it among them'));
  const flat = { session_id: 's', turn_id: 't1', ...report('I moved docs/old.md to docs/new.md.', gone('docs/old.md', page(SHAPES.Markdown(EIGHT))), write('docs/new.md', page(FLAT['one line']))) };
  assert.ok(renderTurn(flat).includes('changed on the way to docs/new.md: 9 table rows of docs/old.md turned into plain text'), renderTurn(flat));
  assert.ok(renderTurn(DIFF(src.map((l) => l.replace(/^\d\. /, '- ')))).includes('3 numbered items without their number'));
  assert.deepStrictEqual(buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [r] }).turns[0].claims[0].differs, { from: 'docs/old.md', to: 'docs/new.md', lines: 1, values: 1 });
  const root = tmpDir();
  try {
    fs.mkdirSync(path.join(root, '.orunmila'));
    fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'docs/\n');
    assert.deepStrictEqual(redactForRender([r], null, { root }).reports[0].claims[0].differs, { from: '[redacted]', to: '[redacted]', lines: 1, values: 1 });
  } finally {
    rmrf(root);
  }
});

// CPY (1.3.0; Dechive): a page republished keeps its original, so no witness holds the original's text.
const { extractClaims } = require('../src/reconcile/claim-extractor');
const { wholeCopy } = require('../src/reconcile/moved');
const text = (named, lines) => ({ type: 'file_text', source: 'hook', path: `/p/${named}`, named, text: `${lines.join('\n')}\n` });
const flat = ['# Checklist', '', 'See [the guide](g.md).', 'Step State', ...Array.from({ length: 8 }, (_, i) => `step ${i + 1} done`)];
const put = (claim, from, to) => judge(claim, write('docs/b.md', to), text('docs/a.md', from), text('docs/b.md', to));
it('CPY1. a copy whose original stays is compared, whichever word tells it', () => {
  for (const claim of ['I copied docs/a.md to docs/b.md.', 'I republished docs/a.md as docs/b.md.', 'Imported `docs/a.md` into `docs/b.md`.', "I've published the article docs/a.md to docs/b.md.", 'docs/a.md was republished as docs/b.md.', 'I moved docs/a.md to docs/b.md.']) {
    assert.deepStrictEqual(lost(put(claim, doc(8), doc(1))), { from: 'docs/a.md', to: 'docs/b.md', lines: 7, rows: 7 }, claim);
    assert.strictEqual(lost(put(claim, doc(8), flat)).flattened, 9, claim);
    assert.strictEqual(lost(put(claim, ['1. a', '2. b', '3. c'], ['1. a', '3. b', '5. c'])).renumbered, 2, claim);
    const whole = put(claim, doc(8), doc(8));
    kept(whole);
    assert.deepStrictEqual(whole.causeHints, [], claim);
  }
});
it('CPY2. a part of a file, code that uses another, and a cut the agent tells of are no copy of the whole', () => {
  for (const claim of ['I copied the header from docs/a.md to docs/b.md.', 'I imported src/a.js into src/b.js.', 'I published docs/a.md and docs/b.md.', 'I copied docs/a.md to docs/b.md without the finished rows.', 'I will republish docs/a.md as docs/b.md.', 'I copied docs/a.md to docs/b.md and docs/c.md.']) {
    for (const c of extractClaims(claim)) assert.strictEqual(wholeCopy(c), null, claim);
  }
  assert.deepStrictEqual(extractClaims('The team republished docs/a.md as docs/b.md.'), []);
  assert.deepStrictEqual(extractClaims('I ran two versions of one sentence, "I copied docs/a.md to docs/b.md.", and it answered both times.'), [], 'a sentence quoted');
});
it('CPY3. a copy put into a longer page is whole; the page as it was before is not taken for the copy', () => {
  kept(put('I imported docs/a.md into docs/b.md.', doc(8), ['# Home', ...doc(8), 'the end']));
  assert.deepStrictEqual(judge('I copied docs/a.md to docs/b.md.', write('docs/b.md', doc(1))).causeHints, ['original-not-compared'], 'neither was read');
});
/** The real hooks: a write, then the turn's end, in a project of its own. */
function turnOf(setup, claim) {
  const { fs, path, tmpDir, tmpHome, rmrf } = require('./helpers');
  const [home, root] = [tmpHome(), fs.realpathSync.native(tmpDir())];
  try {
    const { handleStop, handlePreTool, handlePostTool } = require('../src/capture/core');
    const adapter = require('../src/capture/agents').getAdapter('claude-code');
    const { readTurn } = require('../src/store/eventlog');
    const { listSessionReports } = require('../src/reconcile');
    const file = path.join(root, 'b.md');
    const s = setup(root, fs, path);
    const call = { session_id: 's', cwd: root, tool_name: 'Write', tool_use_id: 'u1', tool_input: { file_path: file, content: s.copy } };
    handlePreTool({ ...call, hook_event_name: 'PreToolUse' }, adapter);
    fs.writeFileSync(file, s.copy);
    handlePostTool({ ...call, hook_event_name: 'PostToolUse', tool_response: { success: true } }, adapter);
    handleStop({ session_id: 's', cwd: root, hook_event_name: 'Stop', last_assistant_message: claim }, adapter);
    const [r] = listSessionReports('s');
    return { claim: r.claims[0], rows: readTurn('s', r.turn_id).filter((e) => e.type === 'file_text') };
  } finally {
    delete process.env.ORUNMILA_HOME;
    rmrf(home);
    rmrf(root);
  }
}
it("CPY4. through the real hooks: the original is read at the turn's end, and the seven rows are named", () => {
  const { claim, rows } = turnOf((root, fs, path) => (fs.writeFileSync(path.join(root, 'a.md'), doc(8).join('\n')), { copy: doc(1).join('\n') }), 'I republished a.md as b.md.');
  assert.deepStrictEqual([lost(claim).rows, rows.map((r) => r.named)], [7, ['a.md', 'b.md']]);
});
it('CPY5. never read: a file outside the project, a .env by another name, one that is too large or no text, one that is not there', () => {
  const big = require('../src/capture/originals').MAX_BYTES + 1;
  const cases = [
    ['../out.md', (root, fs, path) => fs.writeFileSync(path.join(root, '..', 'out.md'), 'x')],
    ...(process.platform === 'win32' ? [] : [['notes.md', (root, fs, path) => (fs.writeFileSync(path.join(root, '.env'), 'KEY=x'), fs.symlinkSync('.env', path.join(root, 'notes.md')))]]), // a link needs a right there
    ['a.md', (root, fs, path) => fs.writeFileSync(path.join(root, 'a.md'), 'x'.repeat(big))],
    ['a.md', (root, fs, path) => fs.writeFileSync(path.join(root, 'a.md'), 'x\0y')],
    ['a.md', (root, fs, path) => fs.mkdirSync(path.join(root, 'a.md'))],
    ['a.md', () => undefined],
  ];
  for (const [name, make] of cases) {
    const { claim, rows } = turnOf((root, fs, path) => (make(root, fs, path), { copy: 'y\n' }), `I copied ${name} to b.md.`);
    assert.deepStrictEqual([rows.length, claim.causeHints], [0, ['original-not-compared']], name);
  }
  const { fs, path } = require('./helpers');
  fs.rmSync(path.join(fs.realpathSync.native(require('os').tmpdir()), 'out.md'), { force: true });
});
it('CPY6. a secret in either file is not kept', () => {
  const key = `AKIA${'ABCDEFGHIJKLMNOP'}`;
  const { rows } = turnOf((root, fs, path) => (fs.writeFileSync(path.join(root, 'a.md'), `one\n${key}\n`), { copy: 'one\n' }), 'I copied a.md to b.md.');
  assert.ok(rows.length === 2 && !JSON.stringify(rows).includes(key));
});

it('CPY7. a copy made by a command, with the hooks alone, is compared too', () => {
  const cp = { type: 'command_run', source: 'hook', command: 'cp docs/a.md docs/b.md', exit_code: 0, failed: false };
  assert.strictEqual(lost(judge('I copied docs/a.md to docs/b.md.', cp, text('docs/a.md', doc(8)), text('docs/b.md', doc(1)))).rows, 7);
});

it('CPY8. a copy nothing shows was made is not verified by a look at its original', () => {
  const read = { type: 'file_read', source: 'hook', path: '/p/docs/a.md' };
  for (const claim of ['I copied docs/a.md to docs/b.md.', 'I republished docs/a.md as docs/b.md.', 'I moved docs/a.md to docs/b.md.']) {
    assert.strictEqual(judge(claim, read).outcome, 'phantom', claim);
    assert.strictEqual(judge(claim, read, { type: 'file_read', source: 'hook', path: '/p/docs/b.md' }).outcome, 'phantom', claim);
    assert.deepStrictEqual(judge(claim, read, { type: 'command_run', source: 'hook', command: 'node publish.js docs/a.md docs/b.md', exit_code: 0, failed: false }).causeHints, ['file-not-shown'], claim);
  }
  assert.strictEqual(judge('I moved docs/a.md to docs/b.md.', gone('docs/a.md', doc(8))).outcome, 'verified', 'the original left: it went somewhere no witness watches');
});
it('CPY9. the text kept for the comparison is no evidence of the claim, and is not copied into the report', () => {
  const c = put('I copied docs/a.md to docs/b.md.', doc(8), doc(8));
  assert.deepStrictEqual(c.evidence.map((e) => e.type), ['file_write']);
});

it("CPY10. what Orunmila reads for the comparison is no act of the agent's: the trail does not hold it", () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const t = lineageForTurn([{ ...write('docs/b.md', doc(1)), ts: '1' }, { ...text('docs/a.md', doc(8)), ts: '2' }, { ...text('docs/b.md', doc(1)), ts: '2' }]);
  assert.deepStrictEqual([t.trail.map((x) => x.type), t.artifacts.map((a) => a.touch_count)], [['file_write'], [1]]);
});

runAll('moved content (MOV)');
