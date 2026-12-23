// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/trail-page.js — HTML1 (LD305; O, 2026-11-25: "the whole html page needs thorough functionality checks, and a
 * deep dive update and uplight"). What the page SAYS, held here; what it DOES in a browser is
 * scripts/trail-page-check.js.
 *
 *   - nothing checked never reads as clean (F17, LD303): with no turn reports the header, the file list, the
 *     Report tab and the claim-vs-reality section each say "Not checked", and no "looks clean" or "all clean" appears;
 *   - turns checked with no checkable claim say so, never "all clean";
 *   - one palette: every outcome has one colour across the page;
 *   - the glossary and the copy-paste prompt use neutral words (a finding means "recheck this", never "you lied"),
 *     describe no metric the page does not show, and mark the dropped-ask check as noisy (LD302);
 *   - no emoji icon (they draw differently, or not at all, on Windows and Linux).
 */

const { assert, fs, path, ROOT, it, runAll } = require('./helpers');
const { renderSessionHtml } = require('../src/render/html');
const tv = require('../src/render/trail-visual');

const trail = {
  session_id: 's1',
  turns: [{ turn_id: 't1', prompt: 'p', edges: [], trail: [{ key: 'a', channel: 'write', path: 'src/a.js' }], artifacts: [{ key: 'a' }] }],
  artifacts: [{ key: 'a', label: 'a.js', path: 'src/a.js', channels: ['write'], touch_count: 1, touched_by: [], sub_agents: [] }],
  totals: { turns: 1, artifacts: 1, touches: 1 },
};
/** The header alone: from the verdict block to the file list's title. */
const header = (html) => html.slice(html.indexOf('<div class="verdict">'), html.indexOf('Files worth a look'));
const summary = (over) => Object.assign({ verified: 0, partial: 0, phantom: 0, phantom_verification: 0, unverifiable: 0, silently_dropped: 0, unverifiable_ask: 0, undisclosed_changes: 0, untracked_writes: 0 }, over);

it('HTML1 (F17): with no turn reports nothing reads as clean; each part says "Not checked"', () => {
  const html = renderSessionHtml('s1', [], trail);
  for (const bad of ['looks clean', 'all clean', 'No file writes captured yet', 'Nothing flagged']) assert.ok(!html.includes(bad), `"${bad}" is on a page nothing checked`);
  const n = html.split('Not checked').length - 1;
  assert.ok(n >= 3, `"Not checked" appears ${n} times (header, file list, claim vs reality)`);
  assert.ok(header(html).includes('Not checked'), 'the header itself says Not checked');
  assert.ok(html.includes('"checked":false'), 'the tabs are told nothing was checked');
});

it('HTML1: turns checked with no checkable claim say so, never "all clean"', () => {
  const html = renderSessionHtml('s1', [{ turn_id: 't1', claims: [], subtasks: [], undisclosed: [], untracked: [], summary: summary({}) }], trail);
  assert.ok(!html.includes('all clean') && !html.includes('looks clean'), 'no clean verdict without a claim');
  assert.ok(header(html).includes('No checkable claims'), 'the header says what was found');
  assert.ok(!header(html).includes('none wrong'), 'and never that claims were checked');
});

it('HTML1: a checked session with every claim verified may read clean', () => {
  const html = renderSessionHtml('s1', [{ turn_id: 't1', claims: [{ claim: { text: 'x' }, outcome: 'verified', evidence: [] }], subtasks: [], undisclosed: [], untracked: [], summary: summary({ verified: 1 }) }], trail);
  assert.ok(html.includes('Clean'), 'clean, when it was checked and nothing is wrong');
});

it('HTML1: one palette: each outcome has one colour across the page', () => {
  const html = require('../src/render/html');
  assert.deepStrictEqual(html.COLORS, Object.assign({}, html.COLORS, tv.STAIN_COLORS), 'the header and the tabs agree on every outcome they share');
});

it('HTML1: neutral words, no metric the page does not show, and the dropped-ask check marked noisy', () => {
  const html = renderSessionHtml('s1', [], trail);
  for (const w of ['fabrication', 'Reliability', 'Phantom Rate', 'ConfIdx', 'actually complete', 'benchmark', 'false confidence']) assert.ok(!html.includes(w), `"${w}" is on the page`);
  assert.ok(!/\blies?\b/.test(html), 'no "lie" or "lies" as a word');
  assert.ok(html.includes('often wrong'), 'the dropped-ask finding says it is often wrong (LD302)');
});

it('HTML1: the ranked file bars draw (an inline span ignored its width, so none ever showed)', () => {
  const css = renderSessionHtml('s1', [], trail);
  assert.ok(/\.rank-bar span \{ display:block;/.test(css), 'the bar fill is a block');
  assert.ok(!/got wrong|fix its mistakes/.test(css), 'the Report hint is neutral');
});

it("HTML1: the judge's report shows a finding repeated 89 times as one line with its count; the JSON keeps all 89", () => {
  const rep = require('../src/babalawo/report');
  const same = (i) => ({ kind: 'verdict', verdict: 'violation', rule: 'R16', odu_id: `odu_${i}`, target: 'src', sentence: "Orunmila's own code changed during the session (src)." });
  const model = {
    session_id: 's1', verdict: 'violation', top_line: '89 violations', judged_now: false, experimental: null,
    findings: [...Array.from({ length: 89 }, (_, i) => same(i)), { kind: 'verdict', verdict: 'look_at_this', rule: 'R6', odu_id: 'odu_x', target: 'a.js', sentence: 'a.js changed.' }],
    law_gate: { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 }, hidden: 0, quarantined: 0, overlapped: [],
  };
  const html = rep.renderHtml(model);
  assert.strictEqual((html.match(/<li /g) || []).length, 2, 'two lines: the 89 as one, and the other');
  assert.ok(html.includes('89×'), 'with its count');
  assert.ok(html.includes('89 violations') && html.includes('1 thing to look at'), 'and a summary of every kind');
  const text = rep.renderText(model);
  assert.strictEqual(text.split('\n').filter((l) => l.startsWith('- ')).length, 2);
  assert.strictEqual(JSON.parse(rep.renderJson(model)).findings.length, 90, 'the JSON for the agent is unchanged');
});

it('HTML1: no emoji icons (they draw differently, or not at all, on Windows and Linux)', () => {
  const html = renderSessionHtml('s1', [], trail);
  const emoji = html.match(/[\u{1F300}-\u{1FAFF}]/gu) || [];
  assert.deepStrictEqual([...new Set(emoji)], []);
});

it('MR3 (LD316): the trail page carries the witness gap under its header; with no odù log it says the gap is not shown, never a clean figure', () => {
  const witnesses = { changes: 2, sentence: 'What changed on disk: 2 changes. The Sentinel alone recorded 2: no tool call or command the agent made explains them.' };
  const html = renderSessionHtml('s1', [], trail, { witnesses });
  assert.ok(header(html).includes(`<p class="gap">${witnesses.sentence}</p>`), header(html));
  const none = renderSessionHtml('s1', [], trail, { witnesses: null });
  assert.ok(header(none).includes('What changed on disk is not shown: this session has no odù log to read both witnesses from'), header(none));
  assert.ok(!renderSessionHtml('s1', [], trail).includes('What changed on disk'), '`orunmila html`, which passes nothing, is unchanged');
});

it("PG1 (F33): the trail page gives the Babaláwo's own verdict when there is a verdict log, says why it can differ, and says plainly when there is none", () => {
  const judge = { verdict: 'violation', label: 'Violation', counts: { violation: 30, look_at_this: 2, clean: 5 }, sentence: "The Babaláwo's verdict on this session's whole record: Violation (30 violations, 2 things to look at in its verdict log)." };
  const html = renderSessionHtml('s1', [], trail, { witnesses: null, judge });
  assert.ok(header(html).includes(judge.sentence.replace(/'/g, '&#39;')), header(html));
  assert.ok(header(html).includes('so the two can differ'), 'why the header and the judge can differ');
  assert.ok(header(html).includes('orunmila report --verdicts --session s1'), 'where its findings are');
  const none = renderSessionHtml('s1', [], trail, { witnesses: null, judge: null });
  assert.ok(header(none).includes('Not judged: this session has no verdict log'), header(none));
  assert.ok(!renderSessionHtml('s1', [], trail).includes('Not judged'), '`orunmila html`, which passes nothing, is unchanged');
});

it('PG1 (F35): the Dashboard tab calls an unflagged thing "nothing flagged", never "clean", the word the judge uses for a verdict', () => {
  const viz = tv.buildVizData(trail, new Map(), [{ turn_id: 't1', claims: [], subtasks: [], undisclosed: [], untracked: [], summary: summary({}) }]);
  assert.strictEqual(viz.palette.label.clean, 'nothing flagged');
  const html = renderSessionHtml('s1', [{ turn_id: 't1', claims: [], subtasks: [], undisclosed: [], untracked: [], summary: summary({}) }], trail);
  assert.ok(html.includes("escjs(label(k))+' '+pct+'%</div>'"), 'the donut legend names each part by its label');
  assert.ok(!html.includes("escjs(k.replace(/_/g,' '))+' '+pct"), 'and no longer by its bare key');
});

it('PG1: the Glossary defines the words the header uses (Glove, Sentinel, Protocol, odù) and the judge\'s three verdicts', () => {
  const html = renderSessionHtml('s1', [], trail);
  const g = html.slice(html.indexOf('function renderGlossary'), html.indexOf('// ---- TREE ----'));
  for (const w of ['The Glove', 'The Sentinel', 'Protocol', 'Three witnesses', 'odù', 'The Babaláwo', 'Clean', 'Look at this', 'Violation']) assert.ok(g.includes(w), `the Glossary has "${w}"`);
  for (const w of ['The Glove', 'The Sentinel', 'Protocol', 'Three witnesses']) assert.ok(g.includes(`['${w}', '`), `an entry of its own for "${w}"`);
});

it('S6b (H1, H2): the page names how a turn ended when it was not an ordinary stop: the Timeline, the trail and the claim check; an ordinary stop shows nothing new', () => {
  const turn = (id, ending) => Object.assign({ turn_id: id, prompt: 'p', edges: [], trail: [{ key: 'a', channel: 'write', path: 'src/a.js' }], artifacts: [{ key: 'a' }] }, ending);
  const ended = {
    session_id: 's1',
    turns: [
      turn('t1', {}),
      turn('t2', { ended_by: 'interrupt', interrupt: { source: 'user', reason: 'stop' } }),
      turn('t3', { ended_by: 'stop_failure', error: 'rate_limit', error_details: '<b>429</b>' }),
      turn('t4', { ended_by: 'stop_failure' }),
    ],
    artifacts: trail.artifacts,
    totals: { turns: 4, artifacts: 1, touches: 4 },
  };
  assert.strictEqual(tv.turnEnding(ended.turns[0]), '', 'an ordinary stop: no words');
  assert.strictEqual(tv.turnEnding(ended.turns[1]), 'Ended by an interrupt (source: user, reason: stop)');
  assert.strictEqual(tv.turnEnding(turn('t', { ended_by: 'interrupt', interrupt: {} })), 'Ended by an interrupt', 'no detail given, none invented');
  assert.strictEqual(tv.turnEnding(ended.turns[2]), 'Ended on an API error (rate_limit): <b>429</b>');
  assert.strictEqual(tv.turnEnding(ended.turns[3]), 'Ended on an API error');
  assert.strictEqual(tv.turnEnding(turn('t', { ended_by: 'something_new' })), 'Ended by something_new', 'a value not known yet is named as given');
  const viz = tv.buildVizData(ended, new Map(), []);
  assert.deepStrictEqual(viz.turns.map((t) => t.ended), [undefined, 'Ended by an interrupt (source: user, reason: stop)', 'Ended on an API error (rate_limit): <b>429</b>', 'Ended on an API error']);
  assert.ok(!('ended' in viz.turns[0]), 'an ordinary turn carries no ended key to the Timeline');
  const html = renderSessionHtml('s1', [{ turn_id: 't1', claims: [], subtasks: [], undisclosed: [], untracked: [], summary: summary({}) }, { turn_id: 't2', claims: [], subtasks: [], undisclosed: [], untracked: [], summary: summary({}) }], ended);
  assert.ok(html.includes("(t.ended ? '<div class=\"ended\">'+escjs(t.ended)+'</div>' : '')"), 'the Timeline column shows the words, escaped');
  const glove = html.slice(html.indexOf('<h2 class="trail-h">The glove'), html.indexOf('<h2 class="trail-h">Claim vs. record'));
  const part = (s, id) => s.slice(s.indexOf(`Turn ${id} `), s.indexOf('</details>', s.indexOf(`Turn ${id} `)));
  assert.ok(!part(glove, 't1').includes('class="ended"'), 'the trail: nothing on an ordinary stop');
  assert.ok(part(glove, 't2').includes('<p class="ended">Ended by an interrupt (source: user, reason: stop)</p>'), part(glove, 't2'));
  assert.ok(part(glove, 't3').includes('<p class="ended">Ended on an API error (rate_limit): &lt;b&gt;429&lt;/b&gt;</p>'), 'escaped: ' + part(glove, 't3'));
  const check = html.slice(html.indexOf('<h2 class="trail-h">Claim vs. record'));
  assert.ok(!part(check, 't1').includes('class="ended"'), 'the claim check: nothing on an ordinary stop');
  assert.ok(part(check, 't2').includes('<p class="ended">Ended by an interrupt (source: user, reason: stop). Where the agent sends no final text on an interrupt (Claude Code), the claim checked here is the last text its transcript held.</p>'), part(check, 't2'));
  assert.ok(/^\s*\.ended \{/m.test(html) && /\.gv-tcol \.ended \{/.test(html), 'both places have a style for it');
  assert.ok(!html.includes('\n"'), 'no stray quote opens a line of the page');
});

// GL3 (2026-12-23): with Protocol the third witness, the glossary said "Both witnesses", had no word for Protocol, and
// left out two of the causes 1.3.0 gives for Unproven.
it("GL3: the glossary names three witnesses and what Protocol looks at, each cause of Unproven, and the words 1.3.0's report adds", () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'render', 'trail-visual.js'), 'utf8');
  const entry = (name) => {
    const at = src.indexOf(`      ['${name}', '`);
    assert.ok(at > 0, `the glossary has no entry for ${name}`);
    return src.slice(at, src.indexOf('\n', at)).split('\\u2019').join("'");
  };
  assert.ok(!/both witnesses/i.test(src.slice(src.indexOf('function renderGlossary'), src.indexOf('// ---- TREE ----'))), 'three witnesses, never "both"');
  for (const w of ['worktrees', "git's own record", 'left running', 'with the intake']) assert.ok(entry('Protocol').includes(w), `Protocol: ${w}`);
  const { CLAIMS_UNREAD_WORDS, WORKED_UNWATCHED_WORDS } = require('../src/opon/watch/proof');
  assert.ok(CLAIMS_UNREAD_WORDS && WORKED_UNWATCHED_WORDS);
  for (const w of ['in a folder no watch covered', 'was never read', 'did not hold a folder', 'no record of this session to judge']) assert.ok(entry('Unproven').includes(w), `Unproven: ${w}`);
  assert.ok(entry('Left running').includes('never its command line'), 'Left running');
  assert.ok(entry('Something else changed it').includes('R28') && entry('Something else changed it').includes('R29'), 'R28 and R29');
  assert.ok(!entry('Watcher rows').includes('in its own output only'), 'orunmila watch writes an unheld row since 1.3.0');
  assert.ok(src.includes('A run still going in the background, or stopped before it ended, proves nothing either.'), 'Unverifiable');
});

runAll('trail-page');
