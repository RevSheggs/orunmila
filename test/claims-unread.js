// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/claims-unread.js — a session with a turn whose claims were never read is not called clean (CU, 1.3.0; O approved).
 * No claim of such a turn was checked, so a false one in it would not show. The record says which turns: a turn that
 * ended with no claim, or whose claim is empty and unconfirmed. An interrupted turn made no final claim, so it is none.
 * One rule (src/opon/watch/proof.js) for the report, the pages, `orunmila judge` and the commit trailer, on both routes.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { M } = require('./helpers-opon');
const { watchProof, unprovenWhy, provenVerdict } = require('../src/opon/watch/proof');
const { watchFromEvents } = require('../src/opon/watch/from-events');

const ROOT = '/made/up/project';
const header = { session_id: 'ses_cu', project_root: ROOT, config: { exclusions: [] } };
const claim = (ms, turn, detail) => ({ ...M.claimed(ms, turn), detail });
const end = (ms, turn, detail = {}) => ({ ...M.turnEnded(ms, turn), detail });
const UNREAD = { text: '', claim_unconfirmed: true };
const proof = (...marks) => watchProof({ header, marks: [M.watchStarted(0, ROOT), M.prompted(1), ...marks, M.tick(5000)] });
const WORDS = 'what the agent said as a turn ended was never read';

it('CU1: a turn whose claim never came, or came empty and unconfirmed, is unread; one said, said to be empty, interrupted, still open, or read at a later end is not', () => {
  const unread = (...marks) => proof(...marks).claims_unread;
  assert.deepStrictEqual(unread(claim(10, 't1', UNREAD), end(11, 't1')), ['t1']);
  assert.deepStrictEqual(unread(end(11, 't1'), claim(20, 't2', UNREAD), end(21, 't2', { ended_by: 'stop_failure' })), ['t1', 't2']);
  for (const read of [
    [claim(10, 't1', { text: 'done' }), end(11, 't1')],
    [claim(10, 't1', { text: '' }), end(11, 't1')],
    [claim(10, 't1', { text: 'half way', claim_unconfirmed: true, claim_source: 'transcript' }), end(11, 't1')],
    [claim(10, 't1', { ...UNREAD, claim_source: 'transcript' }), end(11, 't1', { ended_by: 'interrupt' })],
    [claim(10, 't1', UNREAD)],
    [claim(10, 't1', UNREAD), end(11, 't1'), claim(12, 't1', { text: 'done' }), end(13, 't1')],
  ]) assert.strictEqual(unread(...read), undefined, JSON.stringify(read.map((m) => m.detail)));
});

it('CU2: clean is then Unproven, beside any other reason; any other verdict stands; the words are the same wherever it is said', () => {
  const watch = proof(claim(10, 't1', UNREAD), end(11, 't1'));
  assert.strictEqual(watch.proven, true, 'the watch itself is proven');
  assert.deepStrictEqual(unprovenWhy('clean', watch, 3), ['claims_unread']);
  assert.deepStrictEqual(unprovenWhy('clean', { ...watch, proven: false }, 0), ['nothing_judged', 'unwatched', 'claims_unread']);
  assert.strictEqual(provenVerdict('violation', watch, 3), 'violation');
  const sv = { record: 'session_verdict', verdict: 'clean', counts: { clean: 3, look_at_this: 0, violation: 0 }, judge: { name: 'babalawo', version: '1' } };
  const { verdictLine, buildReport, renderText } = require('../src/babalawo/report');
  assert.strictEqual(verdictLine([sv], { watch }).sentence, `The Babaláwo's verdict on this session's whole record: Unproven (the judge found it Clean, but ${WORDS}).`);
  const { trailerLines } = require('../src/render/trailer');
  assert.ok(trailerLines({ sessionId: 's', footer: null, sessionVerdict: sv, watch }).join('\n').includes(`unproven (judge: clean, babalawo 1; ${WORDS})`));
  const marks = [M.watchStarted(0, ROOT), claim(10, 't1', UNREAD), end(11, 't1'), claim(20, 't2', UNREAD), end(21, 't2')];
  const text = renderText(buildReport({ header, marks, odus: [], verdicts: [sv] }));
  assert.ok(text.startsWith(`Unproven: ${WORDS}\n`), text);
  assert.ok(text.includes('What the agent said as 2 turns ended was never read (t1, t2), so no claim in them was checked: none came with the turn\'s end.'), text);
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: { verified: 1 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  const html = renderSessionHtml('ses_cu', reports, null, { witnesses: null, judge: null, watch });
  assert.ok(html.includes('>Unproven</span>') && html.includes('What the agent said as 1 turn ended was never read (t1)'), 'the page');
});

it("CU3: on the hooks' route the event log's own turns are read by the same rule", () => {
  const root = fs.realpathSync.native(tmpDir());
  const ts = (s) => new Date(Date.UTC(2026, 11, 2, 9) + s * 1000).toISOString();
  const of = (...own) => watchFromEvents([
    { ts: ts(0), session_id: null, type: 'sentinel_watch', says: 'started', root, watched_as: 'project', watchers: 1, beat_ms: 60000 },
    { ts: ts(5), session_id: 'ses_cu', type: 'user_prompt', turn_id: 't1', cwd: root },
    ...own.map((e, i) => ({ ts: ts(10 + i), session_id: 'ses_cu', turn_id: 't1', ...e })),
  ], 'ses_cu').claims_unread;
  try {
    assert.deepStrictEqual(of({ type: 'turn_claim', text: '', claim_unconfirmed: true }, { type: 'turn_end' }), ['t1']);
    assert.deepStrictEqual(of({ type: 'turn_end' }), ['t1']);
    assert.strictEqual(of({ type: 'turn_claim', text: 'done' }, { type: 'turn_end' }), undefined);
    assert.strictEqual(of({ type: 'turn_claim', text: '', claim_unconfirmed: true }, { type: 'turn_end', ended_by: 'interrupt' }), undefined);
  } finally {
    fs.rmdirSync(root);
  }
});

it("CU4: an interrupted turn's transcript that is there and cannot be read is named in a gap, as one over the cap is; one that is not there is not", () => {
  const { createRouter } = require('../src/opon/intake/router');
  const { checkLog } = require('../src/verify/session');
  const base = fs.realpathSync.native(tmpDir());
  const project = path.join(base, 'p');
  fs.mkdirSync(project);
  let n = 0;
  const router = createRouter({ home: path.join(base, 'home'), clock: () => ({ mono: String(++n), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [] });
  try {
    const at = path.join(base, 'folder.jsonl');
    fs.mkdirSync(at); // there, and no file to read, on every system
    for (const [id, tp] of [['ses_there', at], ['ses_none', path.join(base, 'none.jsonl')]]) {
      router.payload({ session_id: id, cwd: project, transcript_path: tp, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
      router.payload({ session_id: id, cwd: project, transcript_path: tp, hook_event_name: 'Interrupt', source: 'user', reason: 'stop' }, { channel: 'command' });
    }
    const gaps = (id) => checkLog(path.join(base, 'home', 'sessions', id), 'raw').records.map((r) => r.rec).filter((m) => m.says === 'gap').map((m) => m.detail.lost);
    assert.deepStrictEqual(gaps('ses_there'), ["the interrupted turn's own text: its transcript is there and could not be read, and the turn's claim is empty"]);
    assert.deepStrictEqual(gaps('ses_none'), []);
  } finally {
    router.stop('test');
    rmrf(base);
  }
});

it('CU5: a claim the hooks kept and the intake never got is said to be so, never that no claim was checked', () => {
  const kept = (...turns) => watchProof({ header, marks: [M.watchStarted(0, ROOT), end(11, 't1'), end(21, 't2'), M.tick(5000)] }, { worked: { real: (p) => p, events: turns.map((turn_id) => ({ type: 'turn_claim', turn_id, text: 'done', ts: '2026-12-02T09:00:00.000Z' })) } });
  assert.strictEqual(kept('t1', 't2').claims_unread_sentence, "What the agent said as 2 turns ended never reached the intake (t1, t2), so the judge checked no claim in them; the hooks' own record holds it, and the claims shown from there were checked.");
  assert.strictEqual(kept('t2').claims_unread_sentence, "What the agent said as 1 turn ended was never read (t1), so no claim in it was checked: none came with the turn's end. What the agent said as 1 turn ended never reached the intake (t2), so the judge checked no claim in it; the hooks' own record holds it, and the claims shown from there were checked.");
  assert.deepStrictEqual(kept('t1', 't2').claims_unread, ['t1', 't2'], 'still unread for the verdict');
});

runAll('claims-unread');
