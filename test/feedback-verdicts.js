// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/feedback-verdicts.js — the agent's feedback from the verdicts (Phase 6 slice BB9; brief v4 lines 614, 691; plan
 * section 8). The agent's loop reads `orunmila json` (skills/agent-review-workflow step 2); with
 * ORUNMILA_FEEDBACK_FROM_VERDICTS=1 it is built from the session's logs: K6's 1.0 shape from the odù log, each phantom
 * claim carrying its verdict, the session verdict and the report's findings beside it. Off by default: the old path is
 * kept for one release (Ship item 5). Hand-built session logs (test/helpers-opon.js); made-up paths.
 */

const { assert, fs, path, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const { makeLog, M } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');

const check = (ms, result) => ({ ...M.claimed(ms), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result, findings: [] } });
const sweep = (ms, says, detail) => ({ ...M.tick(ms), target: { kind: 'process', name: 'closeout' }, says, detail });

/** A home with one closed session: a phantom file claim the rescan disproves (high), and a hand edit. */
function home(base, { verdictLog, config = {}, prompt = null }) {
  const s = makeLog(path.join(base, 'sessions'), config, { baseline: [{ path: 'config.ts', size: 4, fingerprint: 'sha256:' + 'a'.repeat(64) }] });
  s.append(prompt ? { ...M.prompted(0), detail: { prompt, from_human: true } } : M.prompted(0));
  s.append(M.disk(100, 'src/hand.ts'));
  s.append({ ...M.claimed(900), detail: { text: 'I updated config.ts.' } });
  s.append(check(901, 'passed'));
  s.append(M.turnEnded(902));
  s.append(M.sessionEnded(1000));
  s.append(sweep(4100, 'started', {}));
  s.append(sweep(4200, 'exited', { exit_status: 'pass' }));
  const r = replayFolder(s.dir);
  fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
  if (verdictLog) fs.writeFileSync(path.join(s.dir, 'verdict.jsonl'), r.verdict);
  return { ORUNMILA_HOME: base };
}
const json = (env, extra = []) => {
  const r = run('bin/orunmila.js', { args: ['json', '--session', 'ses_replay_test', ...extra], env });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
};

it("BB9: with the flag, orunmila json keeps the 1.0 shape the agent's loop reads, and adds each claim's verdict, the session verdict and the findings", () => {
  const base = tmpDir();
  try {
    const out = json({ ...home(base, { verdictLog: true }), ORUNMILA_FEEDBACK_FROM_VERDICTS: '1' });
    assert.deepStrictEqual([out.schema_version, out.source, out.session_id], ['1.0', 'verdict_log', 'ses_replay_test']);
    const claim = out.turns.find((t) => t.turn === 't1').claims[0];
    assert.deepStrictEqual([claim.outcome, claim.verdict, claim.verdict_confidence], ['phantom', 'violation', 'high']);
    assert.strictEqual(out.summary.phantom, 1, 'the summary the loop reads');
    assert.deepStrictEqual([out.session_verdict, out.top_line, out.judged_now], ['violation', '1 violation', false]);
    assert.ok(out.verdicts.some((f) => f.rule === 'R6' && /src\/hand\.ts changed/.test(f.sentence)), JSON.stringify(out.verdicts));
    assert.ok(out.verdicts.every((f) => typeof f.sentence === 'string' && f.verdict), 'every finding in words, with its verdict');
  } finally {
    rmrf(base);
  }
});

it('BB9: with no verdict log the odù log is judged for this answer only, and it says so', () => {
  const base = tmpDir();
  try {
    const out = json({ ...home(base, { verdictLog: false }), ORUNMILA_FEEDBACK_FROM_VERDICTS: '1' });
    assert.deepStrictEqual([out.source, out.judged_now, out.session_verdict], ['verdict_log', true, 'violation']);
  } finally {
    rmrf(base);
  }
});

// F10 (Fable's round 3, item 3e): a session only in its session log names its agent from the log's header.
it("F10: the verdicts' feedback names the agent the session header names, when the old log has no row of it", () => {
  const base = tmpDir();
  try {
    assert.strictEqual(json({ ...home(base, { verdictLog: true }), ORUNMILA_FEEDBACK_FROM_VERDICTS: '1' }).agent, 'claude-code');
  } finally {
    rmrf(base);
  }
});

// F12 (Fable's round 4, item 1): the odù log's feedback names it the same way, from the raw log's header line.
it("F12: the odù log's feedback names the agent the session header names, when the old log has no row of it", () => {
  const base = tmpDir();
  try {
    const out = json({ ...home(base, { verdictLog: false }), ORUNMILA_FEEDBACK_FROM_ODU: '1' });
    assert.deepStrictEqual([out.source, out.agent], ['odu_log', 'claude-code']);
  } finally {
    rmrf(base);
  }
});

// F13 (Fable's round 5, item 2): a header the raw log's chain check refuses names no agent, as on the verdicts' path.
it("F13: the odù log's feedback takes no agent from a header the chain check refuses", () => {
  const base = tmpDir();
  try {
    const env = home(base, { verdictLog: false });
    const raw = path.join(base, 'sessions', 'ses_replay_test', 'raw.jsonl');
    const lines = fs.readFileSync(raw, 'utf8').split('\n');
    const h = JSON.parse(lines[0]);
    h.agent.version = '9.9.9'; // changed after its hash was taken
    lines[0] = JSON.stringify(h);
    fs.writeFileSync(raw, lines.join('\n'));
    assert.strictEqual(json({ ...env, ORUNMILA_FEEDBACK_FROM_ODU: '1' }).agent, null);
  } finally {
    rmrf(base);
  }
});

// F13: the same read gives generated_at, the latest observed_at of the raw log (F7, LD248), as latestObservedAt did.
it("F13: the odù log's feedback is dated by the raw log's latest observed_at", () => {
  const base = tmpDir();
  try {
    const env = home(base, { verdictLog: false });
    const raw = fs.readFileSync(path.join(base, 'sessions', 'ses_replay_test', 'raw.jsonl'), 'utf8').split('\n').filter(Boolean);
    const latest = raw.map((l) => JSON.parse(l).observed_at).sort().pop();
    assert.ok(raw.length > 2 && latest, 'a raw log with marks');
    assert.strictEqual(json({ ...env, ORUNMILA_FEEDBACK_FROM_ODU: '1' }).generated_at, latest);
  } finally {
    rmrf(base);
  }
});

it('F12: a header line longer than one block read is read whole, and only that line', () => {
  const base = tmpDir();
  try {
    // The reader takes 64 KB at a time. This header is about 70 KB, so it spans two blocks; the prompt after it is about
    // 70 KB more, so a third block starts inside the prompt's line, and a reader that went on past the newline would
    // join a piece of it to the header.
    const home2 = home(base, { verdictLog: false, config: { pad: 'x'.repeat(70000) }, prompt: 'p'.repeat(70000) });
    const out = json({ ...home2, ORUNMILA_FEEDBACK_FROM_ODU: '1' });
    assert.strictEqual(out.agent, 'claude-code');
  } finally {
    rmrf(base);
  }
});

it('BB9: without the flag the old path answers, unchanged, for a session the old event log has (Ship item 5)', () => {
  const base = tmpDir();
  try {
    // F32 (LD381): the old path answers whenever the old log has the session; only a session it has nothing for falls
    // back to the verdicts' feedback (test/trail-marks.js, F32).
    fs.writeFileSync(path.join(base, 'events.jsonl'), JSON.stringify({ session_id: 'ses_replay_test', turn_id: 't1', type: 'user_prompt', ts: '2026-11-22T12:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n');
    const out = json(home(base, { verdictLog: true }));
    assert.notStrictEqual(out.source, 'verdict_log');
    assert.strictEqual(out.verdicts, undefined);
  } finally {
    rmrf(base);
  }
});

runAll('feedback-verdicts');
