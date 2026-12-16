// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-proof.js — W1 (fix round 3, 2026-12-02): reading the Sentinel's watch rows back. A session is proven
 * watched when its log shows the Sentinel watching its project folder, and every agent edit inside the project fell in
 * a time the rows show watched (a heartbeat no more than twice its interval apart, the watch holding folders). With no
 * row it is unproven, and the report and the pages never call it clean. Hand-built marks with made-up paths; the root
 * is written as each operating system names it (`C:\p` on Windows reads the same way: the rows name it as the header).
 */

const { assert, it, runAll } = require('./helpers');
const { watchProof } = require('../src/opon/watch/proof');

const S = 1000000000n;
const at = (s) => String(1000n * S + BigInt(s) * S);
const ROOT = '/made/up/project';
const header = { session_id: 'ses_wp', project_root: ROOT, config: { exclusions: ['.git/', 'node_modules/', 'dist/'] } };
const row = (s, says, detail) => ({ seq: 0, source: 'process', target: { kind: 'process', name: 'sentinel' }, says, mono_ns: at(s), observed_at: 'x', detail: { root: ROOT, ...detail } });
const edit = (s, p, over = {}) => ({ seq: 0, source: 'hook', target: { kind: 'file', path: p, ...over }, says: 'modified', mono_ns: at(s), observed_at: 'x', detail: {} });

it('W1: no watch row at all: unproven, and the sentence says why', () => {
  const p = watchProof({ header, marks: [edit(10, 'a.js')] });
  assert.strictEqual(p.proven, false);
  assert.strictEqual(p.why, 'no_rows');
  assert.ok(p.sentence.startsWith('Watcher: unproven: no row in this session\'s log shows the Sentinel watching its project folder'), p.sentence);
});

it('W1: a watch started before the edit, with heartbeats in time, ended after it: proven', () => {
  const marks = [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), edit(30, 'a.js'), row(60, 'tick', { watchers: 3 }), edit(100, 'src/b.js'), row(120, 'tick', { watchers: 3 }), row(130, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 3 })];
  const p = watchProof({ header, marks });
  assert.strictEqual(p.proven, true, p.sentence);
  assert.deepStrictEqual(p.unproven_edits, []);
  assert.deepStrictEqual(p.roots.map((r) => [r.root, r.watched_as, r.spans, r.beats]), [[ROOT, 'project', 1, 2]]);
  assert.ok(p.sentence.startsWith('Watcher: proven on: its rows show the Sentinel watching the project folder'), p.sentence);
});

it('W1: an edit after the watch stopped, in a lapse with no heartbeat for over twice its interval, or while the watch held no folder: unproven, each named', () => {
  const marks = [
    row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }),
    edit(10, 'ok.js'),
    row(60, 'tick', { watchers: 0 }),
    edit(70, 'held-nothing.js'),
    row(400, 'tick', { watchers: 3 }), // 340 s after the last row: a lapse
    row(410, 'exited', { exit_status: 'pass', reason: 'released', watchers: 3 }),
    edit(500, 'after.js'),
  ];
  const p = watchProof({ header, marks });
  assert.strictEqual(p.proven, false);
  assert.strictEqual(p.why, 'edits_outside_watch');
  assert.deepStrictEqual(p.unproven_edits, ['held-nothing.js', 'after.js']);
  const lapsed = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), row(60, 'tick', { watchers: 3 }), edit(300, 'late.js'), row(310, 'tick', { watchers: 3 })] });
  assert.deepStrictEqual(lapsed.unproven_edits, ['late.js'], 'no row for 250 s around it: lapsed');
  const open = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), edit(30, 'a.js')] });
  assert.strictEqual(open.proven, true, 'a watch with no end row yet covers up to twice its interval after its last row');
});

it('1.4e (W-D11): on the intake route too, a command the agent ran at a time no row shows watched reads unproven and is named; one inside a watched time stays proven', () => {
  const cmd = (s, text) => ({ seq: 0, source: 'hook', target: { kind: 'command', text }, says: 'exited', mono_ns: at(s), observed_at: 'x', detail: {} });
  const watched = [row(10, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), cmd(30, 'npm test'), row(60, 'tick', { watchers: 3 })];
  const ok = watchProof({ header, marks: watched });
  assert.strictEqual(ok.proven, true, ok.sentence);
  assert.strictEqual(ok.sentence, 'Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it or ran a command (1 heartbeat).');
  // this machine's two sessions it flipped (2026-12-16): every lapsed command ran before the first watch row
  const before = watchProof({ header, marks: [cmd(5, 'echo hi > notes.txt'), ...watched] });
  assert.strictEqual(before.proven, false);
  assert.strictEqual(before.why, 'edits_outside_watch');
  assert.deepStrictEqual(before.unproven_commands, ['echo']);
  assert.strictEqual(before.sentence, 'Watcher: unproven for 1 agent command: at its time no row shows the Sentinel watching (the command echo).');
  const lapse = watchProof({ header, marks: [...watched, cmd(400, 'git status'), row(410, 'tick', { watchers: 3 })] });
  assert.deepStrictEqual(lapse.unproven_commands, ['git'], 'a lapse of over twice the heartbeat between rows');
});

it('WB1 (1.2.1 sweep, G7): watch rows that never held a folder prove nothing: down, never proven, with no agent edit or with one', () => {
  const { provenVerdict } = require('../src/opon/watch/proof');
  const blind = [row(0, 'started', { watched_as: 'project', watchers: 0, beat_ms: 60000 }), row(60, 'tick', { watchers: 0 }), row(100, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 0 })];
  const p = watchProof({ header, marks: blind });
  assert.strictEqual(p.proven, false, p.sentence);
  assert.strictEqual(p.why, 'held_nothing');
  assert.ok(p.sentence.startsWith('Watcher: down: every watch row for the project folder says the watch held no folder'), p.sentence);
  assert.strictEqual(provenVerdict('clean', p), 'unproven', 'a judge\'s clean is never shown for it');
  const withEdit = watchProof({ header, marks: [...blind, edit(30, 'a.js')] });
  assert.strictEqual(withEdit.why, 'held_nothing', 'the cause first');
  assert.deepStrictEqual(withEdit.unproven_edits, ['a.js'], 'and the edit still named');
  const viaWatch = watchProof({ header, marks: blind }, { route: 'watch' });
  assert.strictEqual(viaWatch.proven, false, 'the same on the watch route');
});

it('S1 (1.2.1 final review): a watch that stops holding its folder part way (its budget) is down from then: never proven, with no agent edit; an end row that holds nothing changes nothing; the standalone route names no intake cause', () => {
  const { provenVerdict } = require('../src/opon/watch/proof');
  const dropped = [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), row(2, 'tick', { watchers: 0 }), row(60, 'tick', { watchers: 0 }), row(120, 'tick', { watchers: 0 }), row(150, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 0 })];
  const p = watchProof({ header, marks: dropped });
  assert.strictEqual(p.proven, false, p.sentence);
  assert.strictEqual(p.why, 'held_nothing');
  assert.strictEqual(p.sentence, 'Watcher: down for part of the session: from a row on, the watch rows for the project folder say the watch held no folder (one past the watch budget), so a change it did not record from then cannot be told from a change that did not happen.');
  assert.strictEqual(provenVerdict('clean', p), 'unproven', 'a judge\'s clean is never shown for it');
  const ended = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), row(60, 'tick', { watchers: 3 }), row(100, 'exited', { exit_status: 'pass', reason: 'the session ended', watchers: 0 })] });
  assert.strictEqual(ended.proven, true, 'an end row says what is held after the end: ' + ended.sentence);
  const viaWatch = watchProof({ header, marks: dropped }, { route: 'watch' });
  assert.strictEqual(viaWatch.proven, false, 'the same on the watch route');
  const blindWatch = watchProof({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 0, beat_ms: 60000 }), row(60, 'tick', { watchers: 0 })] }, { route: 'watch' });
  for (const s of [viaWatch.sentence, blindWatch.sentence]) assert.ok(!/budget|too broad|Start the agent/.test(s), 'orunmila watch has no budget and refuses no folder: ' + s);
  assert.ok(blindWatch.sentence.startsWith('Watcher: down: every watch row for the project folder says the watch held no folder'), blindWatch.sentence);
});

it('S1b (after the 1.2.1 final review): on the watch route a row that held nothing from another time does not mark a session down; one in its time does', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-s1b-')));
  const r = (ts, says, watchers) => ({ type: 'sentinel_watch', source: 'fs-sentinel', ts, says, root, watchers, beat_ms: 60000, watched_as: 'project', pid: 1 });
  const prompt = { session_id: 'S', type: 'user_prompt', ts: '2026-12-16T09:01:10.000Z', cwd: root };
  const work = [
    { session_id: 'S', type: 'file_write', source: 'hook', ts: '2026-12-16T09:01:20.000Z', path: path.join(root, 'a.txt'), cwd: root },
    { session_id: 'S', type: 'command_run', source: 'hook', ts: '2026-12-16T09:01:30.000Z', command: 'ls', cwd: root },
  ];
  const old = [r('2026-12-10T10:00:00.000Z', 'started', 40), r('2026-12-10T10:01:00.000Z', 'tick', 0), r('2026-12-10T10:02:00.000Z', 'tick', 40), r('2026-12-10T10:03:00.000Z', 'exited', 40)];
  try {
    const p = watchFromEvents([...old, r('2026-12-16T09:00:00.000Z', 'started', 40), r('2026-12-16T09:01:00.000Z', 'tick', 40), prompt, ...work, r('2026-12-16T09:02:00.000Z', 'tick', 40)], 'S');
    assert.strictEqual(p.proven, true, 'a row that held nothing six days before is not this session\'s: ' + p.sentence);
    const inside = watchFromEvents([r('2026-12-16T09:00:00.000Z', 'started', 40), r('2026-12-16T09:01:00.000Z', 'tick', 40), prompt, r('2026-12-16T09:01:15.000Z', 'tick', 0), r('2026-12-16T09:01:16.000Z', 'tick', 40), ...work, r('2026-12-16T09:02:00.000Z', 'tick', 40)], 'S');
    assert.strictEqual(inside.proven, false, 'a row that held nothing in the session\'s time: ' + inside.sentence);
    assert.strictEqual(inside.why, 'held_nothing');
    assert.ok(inside.sentence.startsWith('Watcher: down for part of the session'), inside.sentence);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('W1: edits outside the project, or into a folder the Sentinel skips by design, do not decide the proof; a row for another folder proves nothing for the project', () => {
  const marks = [row(0, 'started', { watched_as: 'project', watchers: 3, beat_ms: 60000 }), row(5, 'exited', { exit_status: 'pass', reason: 'x', watchers: 3 }), edit(30, '/elsewhere/n.md', { outside: true }), edit(31, 'dist/x.js'), edit(32, 'node_modules/p/i.js')];
  const p = watchProof({ header, marks });
  assert.strictEqual(p.proven, true, p.sentence);
  assert.deepStrictEqual(p.skipped_edits, ['dist/x.js', 'node_modules/p/i.js']);
  const other = watchProof({ header, marks: [{ ...row(0, 'started', { watched_as: 'extra', watchers: 1, beat_ms: 60000 }), detail: { root: '/made/up/notes', watched_as: 'extra', watchers: 1, beat_ms: 60000 } }] });
  assert.strictEqual(other.proven, false);
  assert.strictEqual(other.why, 'no_rows');
});

it('W1: the report never says Clean session for a session the rows do not prove watched: it says Unproven', () => {
  const { buildReport, renderText } = require('../src/babalawo/report');
  // 1.4b: one record judged, so the watch alone decides; with none judged it is Unproven whatever the watch says.
  const base = { header, odus: [], verdicts: [{ record: 'session_verdict', verdict: 'clean', reasons: [], counts: { clean: 1, look_at_this: 0, violation: 0, hidden: 1 }, law_gate: { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 } }] };
  const none = buildReport({ ...base, marks: [] });
  assert.strictEqual(none.verdict, 'unproven');
  assert.strictEqual(none.top_line, 'Unproven: the record does not show the Sentinel watching');
  assert.ok(renderText(none).includes("Watcher: unproven: no row in this session's log"), renderText(none));
  const proven = buildReport({ ...base, marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 })] });
  assert.strictEqual(proven.verdict, 'clean');
  assert.strictEqual(proven.top_line, 'Clean session');
  assert.strictEqual(proven.watch.proven, true);
  const empty = buildReport({ ...base, verdicts: [{ ...base.verdicts[0], counts: { clean: 0, look_at_this: 0, violation: 0, hidden: 0 } }], marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 })] });
  assert.deepStrictEqual([empty.verdict, empty.top_line], ['unproven', 'Unproven: the judge had no record of this session to judge'], '1.4b');
});

it("BW1d (the 1.2.1 delta sweep, D7): the report reads a gap that names the watched folder as missing from the Sentinel's record, never as 'process lost events'", () => {
  const { buildReport, renderText } = require('../src/babalawo/report');
  const lost = `changes under ${ROOT} in a folder the watch did not hold (A/sub): a sweep found it at x, so a change there after y was not seen live`;
  const gap = { seq: 7, source: 'process', agent: null, turn: null, target: null, says: 'gap', mono_ns: at(30), observed_at: 'x', detail: { lost, root: ROOT } };
  const odu = { record: 'odu', odu_id: 'odu_1', state: 'sealed', action: 'gap', target: null, mark_seqs: [7], witnesses: ['process'], witness_status: { glove: { status: 'saw_nothing' }, sentinel: { status: 'out_of_scope', scope: 'not_a_disk_event' } }, cause: null, attribution: 'unexplained', conflicts: [] };
  const verdicts = [
    { record: 'verdict', odu_id: 'odu_1', verdict: 'look_at_this', rule: 'R9', also: [], opened: [], mark_seqs: [7], witness_status: odu.witness_status },
    { record: 'session_verdict', verdict: 'incomplete', reasons: [{ reason: 'gap', rule: 'R9', odu_ids: ['odu_1'] }], counts: { clean: 0, look_at_this: 1, violation: 0, hidden: 0 }, law_gate: { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 } },
  ];
  const text = renderText(buildReport({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 }), gap], odus: [odu], verdicts }));
  assert.ok(text.includes(`The Sentinel's record is missing ${lost}`), text);
  assert.ok(!text.includes('process lost events'), text);
});

it("BW1e (Fable's final review of 6f31007, F4): a Sentinel's gap, with the witness status the settle engine gives it, never reads 'the Sentinel had nothing to see' beside its own words", () => {
  const { buildReport, renderText } = require('../src/babalawo/report');
  const { createOpon } = require('../src/opon/settle/engine');
  const lost = `the Sentinel's watch of part of ${ROOT}: fs-sentinel: cannot watch ${ROOT}/locked: EACCES: permission denied; changes there are not recorded live`;
  const gap = { seq: 7, session_id: 'ses_wp', source: 'process', agent: null, turn: null, sub_agent: null, target: null, says: 'gap', mono_ns: at(30), observed_at: 'x', detail: { lost, root: ROOT }, cause_hint: null };
  const tick = { seq: 8, session_id: 'ses_wp', source: 'process', agent: null, turn: null, sub_agent: null, target: null, says: 'tick', mono_ns: at(90), observed_at: 'x', detail: {}, cause_hint: null };
  const opon = createOpon({ sessionId: 'ses_wp', config: { quiet_window_ms: 500, lag_grace_ms: 200, ceiling_ms: 30000, exclusions: [] }, root: ROOT });
  const sealed = [];
  const add = (r) => (Array.isArray(r) ? sealed.push(...r) : r && sealed.push(r));
  add(opon.push(gap));
  add(opon.push(tick));
  add(opon.end());
  const g = sealed.filter((r) => r.action === 'gap');
  assert.strictEqual(g.length, 1, JSON.stringify(sealed));
  const odu = { record: 'odu', odu_id: 'odu_1', state: 'sealed', action: 'gap', target: null, mark_seqs: [7], witnesses: ['process'], witness_status: g[0].witness_status, cause: null, attribution: 'unexplained', conflicts: [] };
  const verdicts = [
    { record: 'verdict', odu_id: 'odu_1', verdict: 'look_at_this', rule: 'R9', also: [], opened: [], mark_seqs: [7], witness_status: odu.witness_status },
    { record: 'session_verdict', verdict: 'incomplete', reasons: [{ reason: 'gap', rule: 'R9', odu_ids: ['odu_1'] }], counts: { clean: 0, look_at_this: 1, violation: 0, hidden: 0 }, law_gate: { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 } },
  ];
  const text = renderText(buildReport({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 }), gap], odus: [odu], verdicts }));
  const line = text.split('\n').find((l) => l.includes('(odu_1, R9)')) || `no R9 line in: ${text}`;
  assert.ok(line.includes(`The Sentinel's record is missing ${lost}`), `the rule's words: ${line}`);
  assert.ok(line.includes("The Glove recorded nothing; the gap is the Sentinel's own."), `the witnesses' words: ${line}`);
  assert.ok(!line.includes('had nothing to see'), `a contradiction on the line: ${line}`);
});

// N5 (Fable's cold check of round 3, LD545): R9's two sentences, built through the settle engine as BW1e is.
function r9Line(gap, extra = []) {
  const { buildReport, renderText } = require('../src/babalawo/report');
  const { createOpon } = require('../src/opon/settle/engine');
  const opon = createOpon({ sessionId: 'ses_wp', config: { quiet_window_ms: 500, lag_grace_ms: 200, ceiling_ms: 30000, exclusions: [] }, root: ROOT });
  const sealed = [];
  const add = (r) => (Array.isArray(r) ? sealed.push(...r) : r && sealed.push(r));
  for (const m of [gap, ...extra]) add(opon.push(m));
  add(opon.end());
  const g = sealed.filter((r) => r.action === 'gap');
  assert.strictEqual(g.length, 1, JSON.stringify(sealed));
  const odu = { record: 'odu', odu_id: 'odu_1', state: 'sealed', action: 'gap', target: null, mark_seqs: [gap.seq], witnesses: ['process'], witness_status: g[0].witness_status, cause: null, attribution: 'unexplained', conflicts: [] };
  const verdicts = [
    { record: 'verdict', odu_id: 'odu_1', verdict: 'look_at_this', rule: 'R9', also: [], opened: [], mark_seqs: [gap.seq], witness_status: odu.witness_status },
    { record: 'session_verdict', verdict: 'incomplete', reasons: [{ reason: 'gap', rule: 'R9', odu_ids: ['odu_1'] }], counts: { clean: 0, look_at_this: 1, violation: 0, hidden: 0 }, law_gate: { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 } },
  ];
  const text = renderText(buildReport({ header, marks: [row(0, 'started', { watched_as: 'project', watchers: 2, beat_ms: 60000 }), gap], odus: [odu], verdicts }));
  return text.split('\n').find((l) => l.includes('(odu_1, R9)')) || `no R9 line in: ${text}`;
}

it('N5a (Fable, round 3): a Sentinel gap whose recorded words end with a full stop gets one full stop, never two', () => {
  const lost = `the Sentinel's watch of part of ${ROOT}: fs-sentinel: cannot watch ${ROOT}/locked: EACCES: permission denied; changes there are not recorded live.`;
  const line = r9Line({ seq: 7, session_id: 'ses_wp', source: 'process', agent: null, turn: null, sub_agent: null, target: null, says: 'gap', mono_ns: at(30), observed_at: 'x', detail: { lost, root: ROOT }, cause_hint: null });
  assert.ok(line.includes(`The Sentinel's record is missing ${lost.slice(0, -1)}`), line);
  assert.ok(!line.includes('..'), `two full stops: ${line}`);
  // The same for a gap that names no watched folder (its source's own loss).
  const other = r9Line({ seq: 7, session_id: 'ses_wp', source: 'process', agent: null, turn: null, sub_agent: null, target: null, says: 'gap', mono_ns: at(30), observed_at: 'x', detail: { lost: 'two marks.' }, cause_hint: null });
  assert.ok(other.includes('process lost events: two marks. '), other);
  assert.ok(!other.includes('..'), `two full stops: ${other}`);
});

it("N5b (Fable, round 3): the intake's downtime says the intake's Sentinel was down with it, never that it had nothing to see", () => {
  const since = { observed_at: '2026-01-01T00:00:10.000Z', mono_ns: at(10) };
  const until = { observed_at: '2026-01-01T00:00:50.000Z', mono_ns: at(50) };
  const line = r9Line({ seq: 7, session_id: 'ses_wp', source: 'process', agent: null, turn: null, sub_agent: null, target: null, says: 'gap', mono_ns: at(50), observed_at: 'x', detail: { since, until, sessions: ['ses_wp'] }, cause_hint: null });
  assert.ok(line.includes('The intake was down from'), line);
  assert.ok(line.includes("the intake's Sentinel was down with it"), line);
  assert.ok(!line.includes('had nothing to see'), `a contradiction on the line: ${line}`);
});

it('W1: the trail page\'s header never shows Clean when the watch is not proven, and says Unproven', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  const proven = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch: { proven: true, sentence: 'Watcher: proven on.' } });
  assert.ok(proven.includes('>Clean</span>'), 'proven: Clean');
  for (const watch of [null, { proven: false, sentence: 'Watcher: unproven: no row.' }]) {
    const html = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch });
    assert.ok(!html.includes('>Clean</span>') && html.includes('>Unproven</span>'), 'never Clean: ' + JSON.stringify(watch));
  }
});

it('1.4d (#38): the page header and the dashboard card say "Claims not read" for a session whose turns\' claims never reached Orunmila, never "Nothing to check"', () => {
  const { renderSessionHtml, headerVerdict } = require('../src/render/html');
  assert.strictEqual(headerVerdict({}, { proven: true }, 1).txt, 'Claims not read');
  assert.strictEqual(headerVerdict({}, { proven: true }, 0).txt, 'Nothing to check', 'claims read and none found: unchanged');
  assert.strictEqual(headerVerdict({}, { proven: true }).txt, 'Nothing to check', 'no count given: unchanged');
  const reports = [{ turn_id: 't1', summary: { verified: 0 }, claims: [], subtasks: [], undisclosed: [], untracked: [], claims_not_read: 'no claim was recorded for this turn' }];
  const html = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch: { proven: true, sentence: 'Watcher: proven on.' } });
  assert.ok(html.includes('>Claims not read</span>') && !html.includes('>Nothing to check</span>'), 'the page header');
});

it("R3d-1 (F1): the pages' judge line says Unproven where the report does: a clean session verdict the rows do not prove is unproven, and says the judge's own word", () => {
  const { verdictLine } = require('../src/babalawo/report');
  const sv = (verdict) => [{ record: 'session_verdict', verdict, counts: { clean: 1, look_at_this: 0, violation: 0 } }];
  for (const watch of [undefined, null, { proven: false, why: 'no_rows' }]) {
    const l = verdictLine(sv('clean'), { watch });
    assert.strictEqual(l.verdict, 'unproven', JSON.stringify(watch));
    assert.strictEqual(l.judge_verdict, 'clean');
    assert.strictEqual(l.sentence, "The Babaláwo's verdict on this session's whole record: Unproven (the judge found it Clean, but no watch row proves the Sentinel was watching).");
  }
  const proven = verdictLine(sv('clean'), { watch: { proven: true } });
  assert.deepStrictEqual([proven.verdict, proven.label, proven.sentence], ['clean', 'Clean', "The Babaláwo's verdict on this session's whole record: Clean."]);
  assert.strictEqual(verdictLine(sv('violation'), { watch: null }).verdict, 'violation', 'only clean is changed');
});

it('R3d-1 (F1): session facts (the trail page, the dashboard card and its session page) read the judge line through the same watch proof', () => {
  const { fs, path, tmpDir, rmrf } = require('./helpers');
  const { makeLog, M } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { sessionFacts } = require('../src/render/session-facts');
  const base = tmpDir();
  try {
    // 1.4b: a turn the judge judges, so the watch alone decides; and one with nothing judged, which is never clean.
    const check = (ms) => ({ ...M.claimed(ms), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result: 'passed', findings: [] } });
    for (const [name, rows, turn, want] of [['none', false, true, 'unproven'], ['rows', true, true, 'clean'], ['empty', true, false, 'unproven']]) {
      const home = path.join(base, name);
      const s = makeLog(path.join(home, 'sessions'));
      if (rows) s.append(M.watchStarted(0, s.root));
      if (turn) [M.prompted(10), M.claimed(900), check(901), M.turnEnded(902)].forEach((m) => s.append(m));
      s.append(M.tick(20000));
      const r = replayFolder(s.dir);
      fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
      fs.writeFileSync(path.join(s.dir, 'verdict.jsonl'), r.verdict);
      const f = sessionFacts(home, 'ses_replay_test');
      assert.strictEqual(f.judge.verdict, want, `${name}: ${f.judge.sentence}`);
      assert.strictEqual(f.judge.judge_verdict, 'clean');
    }
  } finally {
    rmrf(base);
  }
});

it('R3d-3 (F3), W-D7: with no record to read, the trail page\'s Watcher line names the routes to a proven session (orunmila watch, then the intake), and the header still says Unproven', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  const html = renderSessionHtml('ses_wp', reports, null, { witnesses: null, judge: null, watch: null });
  assert.ok(html.includes('>Unproven</span>'), 'the verdict is unchanged: Unproven (W1)');
  assert.ok(html.includes('For a proven session, keep <code>orunmila watch</code> running in the project folder while the agent works, or record it through the intake (<code>orunmila install --intake</code>, then <code>orunmila intake start</code>) with the agent started in a project folder: the intake does not watch your home folder or one above it, the root, the temporary folder itself, a system folder or the folder Orunmila keeps its records in.'), html.slice(html.indexOf('Watcher:'), html.indexOf('Watcher:') + 400));
});

runAll('watch-proof');
