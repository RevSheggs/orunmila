// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/sandbox-blocked.js — step 1.5 (D2b, approved by O 2026-12-16, LD513): a command the agent's sandbox blocked
 * while it ran is never a pass, on either route (the event log and the intake's marks), and every reader names it.
 *
 * Shapes are Claude Code 2.1.341's, measured on macOS (Seatbelt) by `claude -p` in throwaway projects: with the exit
 * masked (`cmd ; echo`), PostToolUse fires with the block in `tool_response.stderr`; with it not masked,
 * PostToolUseFailure fires with the block at the end of `error`. Hand-built events; no real session data.
 */

const { assert, fs, path, tmpHome, rmrf, run, it, runAll } = require('./helpers');
const { evaluateTurn, buildReceipts } = require('../src/laws/evaluate');
const { status, factsLine } = require('../src/laws/facts');
const { proofOfPass } = require('../src/laws/proof');
const { classify } = require('../src/reconcile/provenance');
const { buildReceiptsFromMarks, proofEventsFromMarks } = require('../src/opon/gate/receipts');
const { toEvent } = require('../src/trail/from-marks');
const { translateEvents } = require('../src/opon/intake/adapters/events-v0');
const { renderFindings } = require('../src/laws/gate');

const VIOL = '<sandbox_violations>\ndeny network-outbound example.com:443 (user denied)\n</sandbox_violations>';
const GREEN = [{ id: 'no-green-without-command', title: 'No green claim without a passing command', severity: 'block', kind: 'semantic', rule: 'verification_without_command', enabled: true }];

// The event log's rows, as the legacy capture writes them for Claude Code.
const row = (over) => ({ ts: '2026-12-16T09:00:00.000Z', session_id: 'S', turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'command_run', command: 'npm test', exit_code: null, failed: false, stdout_excerpt: '', call_id: 'toolu_1', ...over });
const maskedRow = row({ sandbox_blocked: true });
const failedRow = row({ exit_code: 56, failed: true, sandbox_blocked: true });

// The intake's marks, as the Claude Code adapter writes them.
let n = 0;
const mark = (detail, text = 'npm test') => ({ schema_version: 1, session_id: 'S', source: 'hook', agent: 'claude-code', turn: 't1', sub_agent: null, observed_at: '2026-12-16T09:00:00.000Z', mono_ns: String(++n), cause_hint: `toolu_${n}`, target: { kind: 'command', text }, says: 'exited', detail: { tool: 'Bash', ...detail } });

it('1.5 capture: a blocked command is marked sandbox_blocked on the event log, on either route; an unblocked one has no such key', () => {
  const post = (payload) => {
    const home = tmpHome();
    const r = run('src/capture/claude-code/post-tool-use.js', { env: { ORUNMILA_HOME: home }, input: JSON.stringify(payload) });
    assert.strictEqual(r.status, 0);
    const p = path.join(home, 'events.jsonl');
    const events = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    rmrf(home);
    return events.find((e) => e.type === 'command_run');
  };
  const base = { session_id: 'S', tool_name: 'Bash', tool_input: { command: 'curl -sS https://example.com ; echo' }, tool_use_id: 'c1' };
  const masked = post({ ...base, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: VIOL } });
  assert.strictEqual(masked.sandbox_blocked, true, 'masked: PostToolUse with the block in stderr');
  assert.strictEqual(masked.failed, false);
  const failed = post({ ...base, hook_event_name: 'PostToolUseFailure', error: 'Exit code 56\ncurl: (56) CONNECT tunnel failed, response 403\n\n' + VIOL });
  assert.strictEqual(failed.sandbox_blocked, true, 'failed: PostToolUseFailure with the block at the end of error');
  assert.strictEqual(failed.failed, true);
  assert.ok(failed.stdout_excerpt.includes('deny network-outbound example.com:443'), 'the block stays in the excerpt, though the failure route keeps no other output');
  const plain = post({ ...base, hook_event_name: 'PostToolUse', tool_response: { stdout: 'ok', stderr: '' } });
  assert.ok(!('sandbox_blocked' in plain), 'an unblocked row is as before');
  const empty = post({ ...base, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '<sandbox_violations>\n</sandbox_violations>' } });
  assert.ok(!('sandbox_blocked' in empty), 'an empty block blocked nothing');
});

it('1.5 green law (event log): a blocked run is no passing command, and the finding names it apart from failures and pipes', () => {
  for (const e of [maskedRow, row({ exit_code: 0, sandbox_blocked: true }), failedRow]) {
    const r = buildReceipts([e]);
    assert.strictEqual(r.passingCommands.length, 0, JSON.stringify(e));
    assert.strictEqual(r.failedCommands.length, 0);
    assert.strictEqual(r.unreliableCommands.length, 0);
    assert.deepStrictEqual(r.blockedCommands, [{ command: 'npm test', exit_code: e.exit_code }]);
  }
  const res = evaluateTurn({ claimText: 'The tests pass.', turnEvents: [maskedRow, failedRow], laws: GREEN });
  assert.strictEqual(res.findings.length, 1);
  assert.deepStrictEqual(res.findings[0].evidence.sandbox_blocked_commands, ['exit unknown: npm test', 'exit 56: npm test']);
  assert.deepStrictEqual(res.findings[0].evidence.failed_commands, []);
  assert.strictEqual(res.receipts.blocked_commands, 2);
  const plain = evaluateTurn({ claimText: 'The tests pass.', turnEvents: [row({ exit_code: 1, failed: true })], laws: GREEN });
  assert.ok(!('sandbox_blocked_commands' in plain.findings[0].evidence), 'a turn with no blocked run has the finding as before');
  assert.ok(!('blocked_commands' in plain.receipts), 'and the counts as before');
  const text = renderFindings(res.findings, { blocking: true });
  assert.ok(text.includes('blocked by the sandbox while they ran: exit unknown: npm test | exit 56: npm test'), text);
});

it('1.5 claims block: a proved: line whose only run was blocked names the block, and only the runs it names', () => {
  const claimText = ['Done.', '```orunmila-claims', 'proved: npm test', '```'].join('\n');
  const res = evaluateTurn({ claimText, turnEvents: [maskedRow, row({ call_id: 'toolu_2', command: 'npm run lint', sandbox_blocked: true })], laws: GREEN, claimsBlock: true });
  const declared = res.findings.filter((f) => f.evidence && f.evidence.declared_command === 'npm test');
  assert.strictEqual(declared.length, 1, JSON.stringify(res.findings));
  assert.deepStrictEqual(declared[0].evidence.sandbox_blocked_commands, ['exit unknown: npm test'], 'npm run lint is not the declared command');
});

it('1.5 green law (marks): a blocked mark is no passing command and no pipe, with or without a code', () => {
  for (const d of [{ exit_status: 'blocked' }, { exit_status: 'blocked', exit_code: 0 }, { exit_status: 'blocked', exit_code: 56 }]) {
    const r = buildReceiptsFromMarks([mark(d)]);
    assert.strictEqual(r.passingCommands.length, 0, JSON.stringify(d));
    assert.strictEqual(r.unreliableCommands.length, 0, 'not filed as a pipe');
    assert.deepStrictEqual(r.blockedCommands, [{ command: 'npm test', exit_code: Number.isInteger(d.exit_code) ? d.exit_code : null }]);
  }
  const res = evaluateTurn({ claimText: 'The tests pass.', laws: GREEN, receipts: buildReceiptsFromMarks([mark({ exit_status: 'blocked' })]) });
  assert.deepStrictEqual(res.findings[0].evidence.sandbox_blocked_commands, ['exit unknown: npm test']);
  assert.deepStrictEqual(res.findings[0].evidence.exit_code_laundered_by_pipe, []);
});

it('1.5 strict proof and the facts line: a blocked run is never proof; with a failing code it is a failed run', () => {
  assert.strictEqual(status(maskedRow), 'blocked by the sandbox');
  assert.strictEqual(status(row({ exit_code: 0, sandbox_blocked: true })), 'blocked by the sandbox');
  assert.strictEqual(status(failedRow), 'fail, exit 56, blocked by the sandbox');
  assert.strictEqual(status(row({ failed: true, sandbox_blocked: true })), 'fail, blocked by the sandbox');
  assert.strictEqual(status(row({})), 'pass', 'an unblocked Claude Code row is as before');
  for (const e of [maskedRow, row({ exit_code: 0, sandbox_blocked: true })]) {
    const p = proofOfPass([e]);
    assert.strictEqual(p.proven, false, JSON.stringify(e));
    assert.strictEqual(p.runs[0].verdict, 'unknown');
  }
  assert.strictEqual(proofOfPass([failedRow]).runs[0].verdict, 'failed');
  const later = proofOfPass([row({ exit_code: 0 }), maskedRow]);
  assert.strictEqual(later.proven, true, 'a blocked run after a proof decides nothing, as an unknown run does today');
  assert.ok(factsLine([maskedRow]).includes('npm test (blocked by the sandbox)'), factsLine([maskedRow]));
  // The intake's marks, as strict proof reads them.
  const ev = proofEventsFromMarks([mark({ exit_status: 'blocked', exit_code: 0 })]);
  assert.strictEqual(ev[0].sandbox_blocked, true);
  assert.strictEqual(proofOfPass(ev).proven, false, 'a stated 0 with a block is no proof');
  assert.ok(!('sandbox_blocked' in proofEventsFromMarks([mark({ exit_status: 'pass' })])[0]), 'an unblocked mark is as before');
});

it('1.5 provenance: a green claim whose every test run was blocked is unverifiable (sandbox-blocked), never a receipt', () => {
  const claim = { text: 'The tests pass.', verificationClaim: true, targets: [] };
  for (const strictProof of [false, true]) {
    const all = classify(claim, [maskedRow], { strictProof });
    assert.strictEqual(all.provenance, 'unverifiable', `strict ${strictProof}`);
    assert.deepStrictEqual(all.causeHints, ['sandbox-blocked']);
    const allFailed = classify(claim, [failedRow], { strictProof });
    assert.deepStrictEqual([allFailed.provenance, allFailed.causeHints], ['unverifiable', ['sandbox-blocked']], `a blocked failure is the sandbox's, strict ${strictProof}`);
    const withPass = classify(claim, [maskedRow, row({ call_id: 'toolu_2', exit_code: 0 })], { strictProof });
    assert.strictEqual(withPass.provenance, 'receipt_matches', 'an unblocked passing run still stands');
    const withFail = classify(claim, [maskedRow, row({ call_id: 'toolu_2', exit_code: 1, failed: true })], { strictProof });
    assert.strictEqual(withFail.provenance, 'disregarded_failure', 'an unblocked failing run is still a failure');
  }
});

it('1.5 the two routes carry the block to each other: event log to marks, and marks to the trail', () => {
  const r = translateEvents([maskedRow, row({ call_id: 'toolu_2', exit_code: 56, failed: true, sandbox_blocked: true }), row({ call_id: 'toolu_3' })]);
  assert.strictEqual(r.rejects.length, 0, JSON.stringify(r.rejects));
  const [m1, m2, m3] = r.marks.map((x) => x.mark);
  assert.strictEqual(m1.detail.exit_status, 'blocked');
  assert.ok(!('exit_code' in m1.detail));
  assert.strictEqual(m2.detail.exit_status, 'blocked');
  assert.strictEqual(m2.detail.exit_code, 56, 'a stated code stays');
  assert.strictEqual(m3.detail.exit_status, 'pass', 'an unblocked row is as before');
  const e1 = toEvent(mark({ exit_status: 'blocked' }), '/nonexistent');
  assert.deepStrictEqual([e1.type, e1.exit_code, e1.failed, e1.sandbox_blocked], ['command_run', null, false, true]);
  const e2 = toEvent(mark({ exit_status: 'blocked', exit_code: 56 }), '/nonexistent');
  assert.deepStrictEqual([e2.exit_code, e2.sandbox_blocked], [56, true]);
  assert.ok(!('sandbox_blocked' in toEvent(mark({ exit_status: 'pass' }), '/nonexistent')), 'an unblocked mark is as before');
});

it('1.5 the trail and its page name a blocked run; an unblocked one reads as before', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const { renderTrailEntry } = require('../src/render/html');
  const trail = lineageForTurn([maskedRow, row({ call_id: 'toolu_2', command: 'npm run lint' })]).trail;
  const [blocked, plain] = trail.filter((t) => t.type === 'command_run');
  assert.strictEqual(blocked.sandbox_blocked, true);
  assert.ok(!('sandbox_blocked' in plain));
  assert.ok(renderTrailEntry(blocked).includes('blocked by the sandbox: no pass'), renderTrailEntry(blocked));
  assert.ok(!renderTrailEntry(plain).includes('blocked by the sandbox'));
});

it('1.5 the law gate on the intake\'s marks: a blocked run is no proof, the block is named, and the facts line says it', () => {
  const crypto = require('crypto');
  const { createRouter } = require('../src/opon/intake/router');
  const { nowMono } = require('../src/opon/intake/mono');
  const { tmpDir } = require('./helpers');
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const env = { ORUNMILA_HOME: home, ORUNMILA_GATE_FROM_MARKS: '1', ORUNMILA_STRICT_PROOF: '1', ORUNMILA_FACTS_LINE: '1', ORUNMILA_LAWS: undefined };
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const setEnv = (values) => { for (const [k, v] of Object.entries(values)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  try {
    setEnv(env);
    const { runGate } = require('../src/laws/gate');
    const { getAdapter } = require('../src/capture/agents');
    const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: 't', installKey: crypto.randomBytes(32), hookSettingsFor: () => [] });
    const send = (p) => router.payload({ session_id: 'sb1', cwd: root, ...p }, { channel: 'command' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'Run the tests.' });
    send({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test ; echo' }, tool_use_id: 'b1', tool_response: { stdout: '', stderr: VIOL } });
    router.stop('test complete');
    let check;
    const out = runGate({ session_id: 'sb1', hook_event_name: 'Stop', last_assistant_message: 'All tests pass.' }, getAdapter('claude-code'), { root, onCheck: (c) => { check = c; } });
    const green = check.findings.filter((f) => f.law_id === 'no-green-without-command');
    assert.strictEqual(green.length, 1, JSON.stringify(check));
    assert.deepStrictEqual(green[0].evidence.sandbox_blocked_commands, ['exit unknown: npm test ; echo']);
    assert.deepStrictEqual(green[0].evidence.test_runs, ['unknown: npm test ; echo'], 'strict proof: no proof');
    const text = JSON.stringify(out);
    assert.ok(text.includes('npm test ; echo (blocked by the sandbox)'), 'the facts line names the block: ' + text);
  } finally {
    setEnv(saved);
    rmrf(home);
    rmrf(root);
  }
});

runAll('sandbox-blocked');
