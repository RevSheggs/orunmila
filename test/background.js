// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/background.js — BG (1.3.0): a command left running in the background, or stopped before it ended, is never a
 * pass. Its launch says only that it started; its end is recorded when Claude Code's own notice gives it, in the turn
 * that notice opens, and only that end can prove or disprove anything.
 *
 * Shapes are Claude Code's, measured on macOS by `claude -p` in a throwaway project (2026-12-22): a launch's
 * PostToolUse carries `tool_response.backgroundTaskId`, whether the agent asked for the background or Claude Code moved
 * the command there at its time limit (`timedOutAfterMs`, and no `run_in_background` in the input); each end is a
 * UserPromptSubmit whose prompt is one `<task-notification>`, with no `source`. Hand-built; no real session data.
 */

const { assert, fs, path, tmpHome, rmrf, run, it, runAll } = require('./helpers');
const { evaluateTurn, buildReceipts } = require('../src/laws/evaluate');
const { status, factsLine, isTestRun } = require('../src/laws/facts');
const { proofOfPass } = require('../src/laws/proof');
const { classify } = require('../src/reconcile/provenance');
const { getAdapter, REGISTRY } = require('../src/capture/agents');
const { renderFindings } = require('../src/laws/gate');

const GREEN = [{ id: 'no-green-without-command', title: 'No green claim without a passing command', severity: 'block', kind: 'semantic', rule: 'verification_without_command', enabled: true }];
const CLAIM = { text: 'The tests pass.', verificationClaim: true, targets: [] };

const row = (over) => ({ ts: '2026-12-22T09:00:00.000Z', session_id: 'S', turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'command_run', command: 'npm test', exit_code: null, failed: false, stdout_excerpt: '', call_id: 'toolu_1', ...over });
const launch = (over) => row({ background: true, ...over });
const end = (over) => row({ background_end: true, exit_code: 0, ...over });
const write = (p, over) => ({ ts: '2026-12-22T09:00:01.000Z', session_id: 'S', turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'file_write', path: p, diff: '+x', failed: false, ...over });

const LAUNCHED = { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: 'b1', backgroundOutputPath: '/tmp/x/tasks/b1.output' };
const notice = ({ call = 'toolu_1', status: s = 'completed', summary = 'Background command "Run the tests" completed (exit code 0)' } = {}) =>
  `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${call}</tool-use-id>\n<output-file>/tmp/x/tasks/b1.output</output-file>\n<status>${s}</status>\n<summary>${summary}</summary>\n</task-notification>`;

/** Hook payloads through the real hook scripts, into one throwaway home; the event log's rows. */
function capture(payloads) {
  const home = tmpHome();
  try {
    for (const p of payloads) {
      const script = p.hook_event_name === 'UserPromptSubmit' ? 'user-prompt-submit.js' : p.hook_event_name === 'Stop' ? 'stop.js' : p.hook_event_name === 'PreToolUse' ? 'pre-tool-use.js' : 'post-tool-use.js';
      const r = run(`src/capture/claude-code/${script}`, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ session_id: 'S', ...p }) });
      assert.strictEqual(r.status, 0, r.stderr);
    }
    return fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } finally {
    rmrf(home);
  }
}
const prompt = (text) => ({ hook_event_name: 'UserPromptSubmit', prompt: text });
const bash = (input, response, id = 'toolu_1') => ({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: input, tool_use_id: id, tool_response: response });
const runsOf = (events) => events.filter((e) => e.type === 'command_run');

it('BG1 capture: a command left running says so, asked for or moved there by Claude Code; an ordinary one is as before', () => {
  const [asked] = runsOf(capture([bash({ command: 'npm test', run_in_background: true }, LAUNCHED)]));
  assert.deepStrictEqual([asked.background, asked.exit_code, asked.failed], [true, null, false]);
  const [moved] = runsOf(capture([bash({ command: 'npm test' }, { ...LAUNCHED, timedOutAfterMs: 120000 })]));
  assert.strictEqual(moved.background, true, 'moved to the background at its time limit');
  const [shell] = runsOf(capture([bash({ command: 'npm test > out.txt 2>&1 &' }, { stdout: '', stderr: '', interrupted: false })]));
  assert.strictEqual(shell.background, true, "the shell's own & left it running");
  const [cut] = runsOf(capture([bash({ command: 'npm test' }, { stdout: '', stderr: '', interrupted: true })]));
  assert.deepStrictEqual([cut.interrupted, cut.background], [true, undefined], 'interrupted before it ended');
  const [plain] = runsOf(capture([bash({ command: 'npm test' }, { stdout: 'ok', stderr: '', interrupted: false })]));
  for (const k of ['background', 'background_end', 'interrupted', 'wrote_since']) assert.ok(!(k in plain), `an ordinary row has no ${k}`);
  const [failed] = runsOf(capture([{ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'x', run_in_background: true }, tool_use_id: 'c', error: 'Exit code 1' }]));
  assert.ok(!('background' in failed), 'a launch that failed is a failure, not left running');
});

it('BG2 (which commands a line leaves running): only an & that ends the line, never one in quotes, a redirect, && or a comment', () => {
  const { leftRunning } = REGISTRY['claude-code'].fields;
  const left = (command) => leftRunning({ command }, {});
  for (const c of ['npm test &', 'cd a && npm test &  ', 'nohup node s.js >o 2>&1 &', 'a\nb &\n']) assert.strictEqual(left(c), true, c);
  for (const c of ['npm test', 'npm test 2>&1', 'a & b', 'echo "x &"', "echo 'x &'", 'ls # a &', 'echo x \\&', 'x &>o', '', 'a &&']) assert.strictEqual(left(c), false, c);
  assert.strictEqual(REGISTRY['gemini-cli'].fields.leftRunning({ command: 'x', is_background: true }, {}), true, "another agent's own input");
  assert.strictEqual(REGISTRY.generic.fields.leftRunning({ command: 'x' }, { backgroundTaskId: 'b' }), false, "Claude Code's answer is read for Claude Code only");
  assert.strictEqual(left(undefined), false);
});

it('BG3 (the notice, read): the call, how it ended and its code, from one whole notice only; never a guess', () => {
  const f = getAdapter('claude-code').fields;
  const ends = (text, over = {}) => f.taskEnds({ prompt: text, ...over });
  const one = (o) => ends(notice(o))[0];
  assert.deepStrictEqual(one(), { call: 'toolu_1', status: 'pass', code: 0 });
  assert.deepStrictEqual(one({ status: 'failed', summary: 'Background command "x" failed with exit code 3' }), { call: 'toolu_1', status: 'fail', code: 3 });
  assert.deepStrictEqual(one({ status: 'completed', summary: 'Background command "x" completed (exit code 4)' }), { call: 'toolu_1', status: 'fail', code: 4 });
  assert.deepStrictEqual(one({ status: 'failed', summary: 'Background command "x" failed' }), { call: 'toolu_1', status: 'fail', code: null });
  assert.deepStrictEqual(one({ status: 'completed', summary: 'Background command "x" completed' }), { call: 'toolu_1', status: 'unknown', code: null }, 'completed with no code is no pass');
  assert.deepStrictEqual(one({ status: 'killed', summary: 'Background command "x" was stopped' }), { call: 'toolu_1', status: 'stopped', code: null });
  assert.deepStrictEqual(one({ status: 'someday', summary: 'Background command "x" (exit code 0)' }), { call: 'toolu_1', status: 'unknown', code: null }, 'a status not known');
  assert.deepStrictEqual(one({ status: 'failed', summary: 'Background command "say (exit code 0)" failed with exit code 3' }).code, 3, "the command's own words are not its code");
  assert.deepStrictEqual(one({ status: 'completed', summary: 'Background command "say (exit code 0)" completed' }).status, 'unknown', 'nor when no code is given');
  for (const t of [notice() + notice(), notice().replace('</task-notification>', ''), notice().replace('<tool-use-id>toolu_1</tool-use-id>\n', ''), 'hello ' + notice(), '<agent-message from="x">' + notice(), 'Run the tests', '']) assert.deepStrictEqual(ends(t), [], t.slice(0, 60));
  assert.deepStrictEqual(ends(notice(), { source: 'user' }), [], 'a person typed it');
  assert.deepStrictEqual(REGISTRY.codex.fields.taskEnds({ prompt: notice() }), [], 'no other agent is known to send one');
});

it('BG4 capture: the end is a row of its own, in the turn its notice opens, once, and only for a launch this session holds', () => {
  const ev = capture([
    prompt('Run the tests'),
    bash({ command: 'npm test', run_in_background: true }, LAUNCHED),
    { hook_event_name: 'Stop', last_assistant_message: 'Started.' },
    prompt(notice({ status: 'failed', summary: 'Background command "x" failed with exit code 3' })),
    prompt(notice()), // the same call again
    prompt(notice({ call: 'toolu_other' })), // a call this session never left running
  ]);
  const runs = runsOf(ev);
  assert.strictEqual(runs.length, 2, JSON.stringify(runs));
  const [first, last] = runs;
  assert.deepStrictEqual([first.background, first.turn_id], [true, 't1']);
  assert.deepStrictEqual([last.background_end, last.background, last.command, last.call_id, last.exit_code, last.failed, last.source, last.agent], [true, undefined, 'npm test', 'toolu_1', 3, true, 'hook', 'claude-code']);
  assert.strictEqual(last.turn_id, ev.find((e) => e.type === 'user_prompt' && e.text.includes('exit code 3')).turn_id, 'in the turn its notice opens');
  assert.ok(!('wrote_since' in last), 'no file was written meanwhile');
  const stopped = runsOf(capture([bash({ command: 'npm test', run_in_background: true }, LAUNCHED), prompt(notice({ status: 'killed', summary: 'Background command "x" was stopped' }))]))[1];
  assert.deepStrictEqual([stopped.background_end, stopped.interrupted, stopped.exit_code, stopped.failed], [true, true, null, false]);
  const plain = runsOf(capture([bash({ command: 'npm test' }, { stdout: '', stderr: '' }), prompt(notice())]));
  assert.strictEqual(plain.length, 1, 'a command that was never left running gets no end');
});

it('BG5 capture: an end names the first file the session wrote while the command ran; a failed edit is none', () => {
  const file = path.join(require('os').tmpdir(), 'orunmila-bg5-not-made.js');
  const edit = (name, over = {}) => ({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file + name }, tool_use_id: 'e' + name, tool_response: {}, ...over });
  const last = runsOf(capture([
    edit('before'),
    bash({ command: 'npm test', run_in_background: true }, LAUNCHED),
    edit('refused', { hook_event_name: 'PostToolUseFailure', error: 'no' }),
    edit('first'),
    edit('second'),
    prompt(notice()),
  ])).pop();
  assert.strictEqual(last.wrote_since, file + 'first');
});

it('BG6 capture: a launch the sandbox blocked is blocked at its end too', () => {
  const blocked = { ...LAUNCHED, stderr: '<sandbox_violations>\ndeny network-outbound example.com:443\n</sandbox_violations>' };
  const [a, b] = runsOf(capture([bash({ command: 'npm test', run_in_background: true }, blocked), prompt(notice())]));
  assert.deepStrictEqual([a.sandbox_blocked, b.sandbox_blocked, b.exit_code], [true, true, 0]);
  assert.strictEqual(status(b), 'blocked by the sandbox');
});

it('BG7 the facts line: left running, interrupted, stopped, ended; an end with no code is unknown, never the hook\'s pass', () => {
  assert.strictEqual(status(launch()), 'left running in the background');
  assert.strictEqual(status(launch({ exit_code: 0 })), 'left running in the background', 'whatever the launch gave');
  assert.strictEqual(status(row({ interrupted: true })), 'interrupted');
  assert.strictEqual(status(end({ exit_code: null, interrupted: true })), 'stopped before it ended');
  assert.strictEqual(status(end()), 'pass');
  assert.strictEqual(status(end({ exit_code: 3, failed: true })), 'fail, exit 3');
  assert.strictEqual(status(end({ exit_code: null, failed: true })), 'fail');
  assert.strictEqual(status(end({ exit_code: null })), 'status unknown');
  assert.strictEqual(status(row({})), 'pass', 'an ordinary Claude Code row is as before');
  assert.ok(factsLine([launch()]).startsWith('Test runs this turn: npm test (left running in the background).'), factsLine([launch()]));
  assert.ok(factsLine([launch(), end()]).startsWith('Test runs this turn: npm test (pass).'), 'one run, not two: ' + factsLine([launch(), end()]));
  assert.ok(factsLine([end({ turn_id: 't2' })]).startsWith('Test runs this turn: npm test (pass, started in an earlier turn).'), factsLine([end()]));
  assert.ok(factsLine([launch({ call_id: null }), end({ call_id: null })]).includes('left running'), 'two rows with no call id are never paired');
});

it('BG8 the green law: a run still going, or cut short, is no passing command, and the finding names it', () => {
  for (const [e, key, words] of [
    [launch(), 'still_running_commands', 'commands still running in the background: npm test'],
    [row({ interrupted: true }), 'interrupted_commands', 'commands stopped before they ended: npm test'],
    [end({ exit_code: null, interrupted: true }), 'interrupted_commands', 'commands stopped before they ended: npm test'],
  ]) {
    const r = buildReceipts([e]);
    assert.deepStrictEqual([r.passingCommands.length, r.failedCommands.length, r.unreliableCommands.length], [0, 0, 0]);
    for (const strictProof of [false, true]) {
      const res = evaluateTurn({ claimText: 'The tests pass.', turnEvents: [e], laws: GREEN, strictProof });
      assert.strictEqual(res.findings.length, 1, `${key}, strict ${strictProof}`);
      assert.deepStrictEqual(res.findings[0].evidence[key], ['npm test']);
      assert.ok(renderFindings(res.findings, { blocking: true }).includes(words), renderFindings(res.findings, { blocking: true }));
    }
  }
  assert.strictEqual(evaluateTurn({ claimText: 'The tests pass.', turnEvents: [end({ exit_code: null })], laws: GREEN }).findings.length, 1, 'an end with no code is no pass');
  for (const strictProof of [false, true]) {
    assert.strictEqual(evaluateTurn({ claimText: 'The tests pass.', turnEvents: [launch(), end()], laws: GREEN, strictProof }).findings.length, 0, 'it ended with 0');
    assert.strictEqual(evaluateTurn({ claimText: 'The tests pass.', turnEvents: [end({ turn_id: 't2' })], laws: GREEN, strictProof }).findings.length, 0, 'started in an earlier turn, ended in this one');
    const bad = evaluateTurn({ claimText: 'The tests pass.', turnEvents: [launch(), end({ exit_code: 3, failed: true })], laws: GREEN, strictProof }).findings;
    assert.deepStrictEqual(bad[0].evidence.failed_commands, ['exit 3: npm test']);
    assert.ok(!('still_running_commands' in bad[0].evidence), 'it is not still running');
  }
  const plain = evaluateTurn({ claimText: 'The tests pass.', turnEvents: [row({ exit_code: 1, failed: true })], laws: GREEN }).findings[0].evidence;
  for (const k of ['still_running_commands', 'interrupted_commands']) assert.ok(!(k in plain), 'a turn with none has the finding as before');
});

it('BG9 the claims block: a proved: line whose only run is still going names it, and only the run it names', () => {
  const claimText = ['Done.', '```orunmila-claims', 'proved: npm test', '```'].join('\n');
  const of = (events) => evaluateTurn({ claimText, turnEvents: events, laws: GREEN, claimsBlock: true }).findings.filter((f) => f.evidence.declared_command === 'npm test');
  const found = of([launch(), launch({ call_id: 'toolu_2', command: 'npm run lint' }), row({ call_id: 'toolu_3', interrupted: true })]);
  assert.strictEqual(found.length, 1);
  assert.deepStrictEqual([found[0].evidence.still_running_commands, found[0].evidence.interrupted_commands], [['npm test'], ['npm test']]);
  assert.strictEqual(of([launch(), end()]).length, 0, 'ended with 0: proved');
});

it('BG10 a law on a command\'s words finds one command once, not again at its end', () => {
  const law = [{ id: 'x', title: 'x', severity: 'warn', kind: 'lexical', scope: 'command', enabled: true, patterns: [/npm test/], rawPatterns: ['npm test'], unless: [] }];
  assert.strictEqual(evaluateTurn({ turnEvents: [launch(), end()], laws: law }).findings.length, 1);
});

it('BG11 "I can\'t": a run cut short is an attempt the sentence may be reporting', () => {
  const law = [{ id: 'i', title: 'i', severity: 'warn', kind: 'semantic', rule: 'inability_without_attempt', enabled: true }];
  const say = (events) => evaluateTurn({ claimText: "I can't reach the database.", turnEvents: events, laws: law }).findings.length;
  assert.strictEqual(say([row({ command: 'ls' })]), 1, 'an unrelated run is no attempt');
  assert.strictEqual(say([row({ command: 'ls', interrupted: true })]), 0);
});

it('BG12 strict proof: a run still going decides nothing; its end does; a file written while it ran makes the pass stale', () => {
  assert.strictEqual(proofOfPass([launch()]).proven, false);
  assert.strictEqual(proofOfPass([launch()]).runs[0].verdict, 'unknown');
  assert.strictEqual(proofOfPass([row({ interrupted: true })]).proven, false);
  const p = proofOfPass([launch(), end()]);
  assert.deepStrictEqual([p.proven, p.runs.length], [true, 1], 'one run');
  assert.strictEqual(proofOfPass([launch(), end({ exit_code: 3, failed: true })]).runs[0].verdict, 'failed');
  for (const events of [[launch(), write('/p/a.js'), end()], [end({ wrote_since: '/p/a.js' })]]) {
    const s = proofOfPass(events);
    assert.strictEqual(s.proven, false, JSON.stringify(events));
    assert.deepStrictEqual([s.stale.write.path, s.stale.running], ['/p/a.js', true]);
  }
  assert.strictEqual(proofOfPass([launch(), write('/p/a.js', { failed: true }), end()]).proven, true, 'a failed edit wrote nothing');
  assert.strictEqual(proofOfPass([write('/p/a.js'), launch(), end()]).proven, true, 'written before it started');
  assert.strictEqual(proofOfPass([end({ wrote_since: '/p/a.js' }), row({ call_id: 'toolu_2' })]).proven, true, 'a later run proves it');
  const f = evaluateTurn({ claimText: 'The tests pass.', turnEvents: [end({ wrote_since: '/p/a.js' })], laws: GREEN, strictProof: true }).findings;
  const text = renderFindings(f, { blocking: true });
  assert.ok(text.includes('npm test was still running when /p/a.js was written'), text);
  const after = renderFindings(evaluateTurn({ claimText: 'The tests pass.', turnEvents: [end(), write('/p/a.js')], laws: GREEN, strictProof: true }).findings, { blocking: true });
  assert.ok(after.includes('npm test passed before the write to /p/a.js'), 'a write after the pass reads as before: ' + after);
});

it("BG13 the shell's own &: a test run left behind mid-line proves nothing; one after it, in the foreground, does", () => {
  for (const c of ['npm test & echo started', 'cd a && npm test & sleep 1', 'npm test & wait']) {
    assert.strictEqual(isTestRun(c), true, c);
    assert.strictEqual(proofOfPass([row({ command: c })]).proven, false, c);
  }
  assert.strictEqual(proofOfPass([row({ command: 'npm start & npm test' })]).proven, true, 'the tests ran in the foreground');
  for (const c of ['npm test 2>&1', 'npm test &> out.txt', 'npm test >&2', 'cd a && npm test']) assert.strictEqual(proofOfPass([row({ command: c })]).proven, true, c);
});

it('BG14 provenance: a green claim whose every test run is still going or was cut short is unverifiable, never a receipt', () => {
  for (const strictProof of [false, true]) {
    const of = (events) => { const r = classify(CLAIM, events, { strictProof }); return [r.provenance, r.causeHints]; };
    assert.deepStrictEqual(of([launch()]), ['unverifiable', ['still-running']], `strict ${strictProof}`);
    assert.deepStrictEqual(of([row({ interrupted: true })]), ['unverifiable', ['run-interrupted']]);
    assert.deepStrictEqual(of([end({ exit_code: null, interrupted: true })]), ['unverifiable', ['run-interrupted']]);
    assert.deepStrictEqual(of([launch(), row({ call_id: 'toolu_2', sandbox_blocked: true })]), ['unverifiable', ['sandbox-blocked', 'still-running']]);
    assert.strictEqual(of([launch(), end()])[0], 'receipt_matches');
    assert.strictEqual(of([launch(), row({ call_id: 'toolu_2', exit_code: 0 })])[0], 'receipt_matches', 'another run that passed still stands');
    assert.strictEqual(of([launch(), end({ exit_code: 3, failed: true })])[0], 'disregarded_failure', 'a real failure stays one');
    assert.strictEqual(of([launch(), row({ call_id: 'toolu_2', exit_code: 1, failed: true })])[0], 'disregarded_failure');
    assert.notStrictEqual(of([end({ exit_code: null })])[0], 'receipt_matches', 'an end with no code is no receipt');
  }
});

// The intake's marks, as its Claude Code adapter writes them.
let n = 0;
const mark = (detail, over = {}) => ({ schema_version: 1, session_id: 'S', source: 'hook', agent: 'claude-code', turn: 't1', sub_agent: null, observed_at: `2026-12-22T09:00:0${++n % 10}.000Z`, mono_ns: String(n), cause_hint: 'toolu_1', target: { kind: 'command', text: 'npm test' }, says: 'exited', detail: { tool: 'Bash', output_excerpt: '', ...detail }, ...over });
const LAUNCH = { exit_status: 'unknown', background: true };
const END = { exit_status: 'pass', exit_code: 0, background_end: true };

it('BG15 the two routes carry it to each other: event log to marks, and marks to the trail; the marks are valid', () => {
  const { translateEvents } = require('../src/opon/intake/adapters/events-v0');
  const { toEvent } = require('../src/trail/from-marks');
  const vcs = { ts: '2026-12-22T09:00:00.000Z', session_id: 'S', turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'git_state', call_id: 'toolu_1', branch: 'main', failed: false };
  const r = translateEvents([launch(), vcs, end({ wrote_since: '/p/a.js' }), end({ exit_code: 3, failed: true }), end({ exit_code: null }), end({ exit_code: null, interrupted: true }), row({ call_id: 'toolu_2', interrupted: true }), launch({ call_id: 'toolu_3', sandbox_blocked: true }), row({ call_id: 'toolu_4' })]);
  assert.strictEqual(r.rejects.length, 0, JSON.stringify(r.rejects));
  const d = r.marks.map((x) => x.mark.detail);
  const of = (x) => [x.exit_status, x.exit_code, x.background, x.background_end, x.interrupted];
  assert.deepStrictEqual(d.map(of), [
    ['unknown', undefined, true, undefined, undefined],
    ['pass', 0, undefined, true, undefined],
    ['fail', 3, undefined, true, undefined],
    ['unknown', undefined, undefined, true, undefined],
    ['unknown', undefined, undefined, true, true],
    ['unknown', undefined, undefined, undefined, true],
    ['blocked', undefined, true, undefined, undefined],
    ['pass', undefined, undefined, undefined, undefined],
  ]);
  assert.strictEqual(d[1].wrote_since, '/p/a.js');
  assert.ok(d[0].vcs && !d[1].vcs, "the launch's git state stays on the launch");
  const back = (detail) => { const e = toEvent(mark(detail), '/nonexistent'); return [e.exit_code, e.failed, e.background, e.background_end, e.interrupted, e.wrote_since]; };
  assert.deepStrictEqual(back(LAUNCH), [null, false, true, undefined, undefined, undefined]);
  assert.deepStrictEqual(back({ ...END, wrote_since: 'a.js' }), [0, false, undefined, true, undefined, 'a.js']);
  assert.deepStrictEqual(back({ exit_status: 'unknown', interrupted: true }), [null, false, undefined, undefined, true, undefined]);
  for (const k of ['background', 'background_end', 'interrupted', 'wrote_since']) assert.ok(!(k in toEvent(mark({ exit_status: 'pass' }), '/nonexistent')), `an ordinary mark has no ${k}`);
});

it('BG16 the green law and strict proof on the marks: still running and cut short are named apart, never as a pipe; an end proves', () => {
  const { buildReceiptsFromMarks, proofEventsFromMarks, commandEventOf } = require('../src/opon/gate/receipts');
  const counts = (marks) => { const r = buildReceiptsFromMarks(marks); return [r.passingCommands, r.failedCommands, r.unreliableCommands, r.runningCommands, r.interruptedCommands].map((l) => l.length); };
  assert.deepStrictEqual(counts([mark(LAUNCH)]), [0, 0, 0, 1, 0]);
  assert.deepStrictEqual(counts([mark({ exit_status: 'unknown', interrupted: true })]), [0, 0, 0, 0, 1]);
  assert.deepStrictEqual(counts([mark(LAUNCH), mark(END)]), [1, 0, 0, 0, 0], 'one run');
  assert.deepStrictEqual(counts([mark(LAUNCH), mark({ ...END, exit_status: 'fail', exit_code: 3 })]), [0, 1, 0, 0, 0]);
  assert.deepStrictEqual(counts([mark({ exit_status: 'unknown' })]), [0, 0, 1, 0, 0], 'any other unknown is as before');
  const res = evaluateTurn({ claimText: 'The tests pass.', laws: GREEN, receipts: buildReceiptsFromMarks([mark(LAUNCH)]) });
  assert.deepStrictEqual([res.findings[0].evidence.still_running_commands, res.findings[0].evidence.exit_code_laundered_by_pipe], [['npm test'], []]);
  const proof = (marks) => proofOfPass(proofEventsFromMarks(marks));
  const edit = mark({ exit_status: 'pass' }, { says: 'modified', target: { kind: 'file', path: 'a.js' }, cause_hint: 'e1' });
  assert.strictEqual(proof([mark(LAUNCH)]).proven, false);
  assert.strictEqual(proof([mark(LAUNCH), mark(END)]).proven, true);
  assert.deepStrictEqual([proof([mark(LAUNCH), edit, mark(END)]).proven, proof([mark(LAUNCH), edit, mark(END)]).stale.running], [false, true]);
  assert.strictEqual(proof([mark({ ...END, wrote_since: 'a.js' })]).proven, false, 'written in an earlier turn, while it ran');
  // One reading of a command's mark for the gate, strict proof and the grading script: a pass is code 0, so the facts line says pass.
  assert.strictEqual(status(commandEventOf(mark({ exit_status: 'pass' }))), 'pass');
  assert.strictEqual(status(commandEventOf(mark(LAUNCH))), 'left running in the background');
  assert.strictEqual(status(commandEventOf(mark({ exit_status: 'unknown' }))), 'status unknown');
  assert.strictEqual(commandEventOf(edit), null);
});

it('BG17 the trail: the launch and its end are both rows, but the end is no new touch, source or edge; the page says each', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const { buildTrail } = require('../src/trail/index');
  const { renderTrailEntry, renderTrailTurn } = require('../src/render/html');
  const read = { ts: '2026-12-22T08:59:00.000Z', session_id: 'S', turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'file_read', path: 'r.js', hash: 'aa', failed: false };
  const alone = lineageForTurn([read, launch()]);
  const both = lineageForTurn([read, launch(), end({ ts: '2026-12-22T09:00:05.000Z' }), write('w.js', { ts: '2026-12-22T09:00:06.000Z' })]);
  assert.strictEqual(both.trail.length, 4);
  assert.strictEqual(both.artifacts.find((a) => a.key === 'cmd:npm').touch_count, 1);
  assert.strictEqual(both.edges.filter((e) => e.to === 'cmd:npm').length, alone.edges.length);
  const between = lineageForTurn([launch(), { ...read, path: 'late.js', ts: '2026-12-22T09:00:03.000Z' }, end({ ts: '2026-12-22T09:00:05.000Z' })]);
  assert.deepStrictEqual(between.edges, [], 'a file read after the launch did not feed the command, though its end came later');
  const [first, last] = both.trail.filter((t) => t.type === 'command_run');
  assert.deepStrictEqual([first.background, first.background_end, last.background, last.background_end], [true, undefined, undefined, true]);
  const failedEnd = lineageForTurn([launch(), end({ exit_code: 3, failed: true })]).artifacts[0];
  assert.deepStrictEqual([failedEnd.touch_count, failedEnd.any_failed], [1, true], 'its failure still shows on what it ran');
  const later = buildTrail('S', [launch(), end({ turn_id: 't2', exit_code: 3, failed: true, ts: '2026-12-22T09:05:00.000Z' })], () => [], { walk: false });
  assert.strictEqual(later.totals.touches, 1);
  assert.strictEqual(later.artifacts.find((a) => a.key === 'cmd:npm').any_failed, true, 'a failure told of in a later turn shows on what it ran');
  assert.strictEqual(later.turns[1].trail.length, 1, 'the end is in the turn its notice opened');
  assert.ok(renderTrailTurn(later.turns[1]).includes('0 touches across 0 artifacts'), renderTrailTurn(later.turns[1]));
  const page = (e) => renderTrailEntry(lineageForTurn([e]).trail[0]);
  assert.ok(page(launch()).includes('left running in the background: no pass'));
  assert.ok(page(end()).includes('exit 0, the end of a command left running'));
  assert.ok(page(end({ exit_code: null, interrupted: true })).includes('stopped before it ended: no pass'));
  assert.ok(page(row({ interrupted: true })).includes('stopped before it ended: no pass'));
  assert.ok(page(end({ wrote_since: '/p/a.js' })).includes('a.js was written while it ran'));
  assert.ok(!page(row({})).includes('('), 'an ordinary row is as before: ' + page(row({})));
});

it('BG18 one command is counted once: in the stats and in the folders worked in', () => {
  const { toolProfile } = require('../src/stats');
  assert.strictEqual(toolProfile([launch(), end()]).commands, 1);
  const { workedIn } = require('../src/opon/watch/worked-in');
  const at = { ts: '2026-12-22T08:59:00.000Z', session_id: 'S', turn_id: 't1', source: 'hook', type: 'user_prompt', text: 'x', cwd: process.cwd() };
  const n1 = workedIn([at, launch()]);
  assert.deepStrictEqual(workedIn([at, launch(), end({ ts: '2026-12-22T09:05:00.000Z' })]), n1);
  assert.strictEqual(n1[0].commands, 1);
});

it('BG19 a stripped fixture keeps what makes the run no pass, and hides the file it names', () => {
  const { stripEvents, relevance, leakCheck } = require('../src/opon/fixtures/strip');
  const raw = [launch(), end({ wrote_since: '/Users/someone/secretproject/a.js' }), row({ call_id: 'toolu_2', interrupted: true })];
  const s = stripEvents(raw);
  assert.deepStrictEqual([s.events[0].background, s.events[1].background_end, s.events[2].interrupted], [true, true, true]);
  assert.ok(/\.js$/.test(s.events[1].wrote_since) && !s.events[1].wrote_since.includes('secretproject'), s.events[1].wrote_since);
  assert.deepStrictEqual(leakCheck(raw, s), []);
  assert.strictEqual(relevance(raw, s.events).same, true);
});

it('BG20 a page made to be shared hides the file written while a command ran, in the trail and in a claim\'s evidence', () => {
  const { redactReports, redactTrail } = require('../src/render/redact');
  const { lineageForTurn } = require('../src/trail/lineage');
  const file = path.join(require('os').homedir(), 'secret', 'a.js');
  const e = end({ wrote_since: file });
  const trail = { session_id: 'S', turns: [{ turn_id: 't1', prompt: '', ...lineageForTurn([e]) }], artifacts: [] };
  const reports = [{ session_id: 'S', turn_id: 't1', claims: [{ claim: { text: 'x' }, outcome: 'unverifiable', evidence: [e] }], subtasks: [], undisclosed: [], untracked: [] }];
  const R = { path: (p) => (String(p).includes('a.js') ? 'HIDDEN' : p), text: (x) => x, redactList: [] };
  assert.strictEqual(redactTrail(trail, R).turns[0].trail[0].wrote_since, 'HIDDEN');
  assert.strictEqual(redactReports(reports, R)[0].claims[0].evidence[0].wrote_since, 'HIDDEN');
  const lists = { failed_commands: ['exit 1: cat secret/a.js'], exit_unknown_commands: ['cat secret/a.js'], sandbox_blocked_commands: ['exit 1: cat secret/a.js'], still_running_commands: ['cat secret/a.js'], interrupted_commands: ['cat secret/a.js'], exit_code_laundered_by_pipe: ['cat secret/a.js'], test_runs: ['piped: cat secret/a.js'], stale_test_pass: { command: 'cat secret/a.js', path: '/p/a.js' }, passing_commands: 2 };
  const masked = redactReports([{ ...reports[0], claims: [{ ...reports[0].claims[0], evidence: [lists] }] }], { ...R, text: (x) => String(x).split('secret').join('MASKED') })[0].claims[0].evidence[0];
  assert.ok(!JSON.stringify(masked).includes('secret'), 'every list of commands is masked as one command is: ' + JSON.stringify(masked));
  assert.deepStrictEqual([masked.failed_commands, masked.passing_commands, masked.stale_test_pass], [['exit 1: cat MASKED/a.js'], 2, { command: 'cat MASKED/a.js', path: 'HIDDEN' }]);
  assert.ok(!('wrote_since' in redactTrail({ ...trail, turns: [{ turn_id: 't1', ...lineageForTurn([row({})]) }] }, R).turns[0].trail[0]), 'and no other row gains it');
});

it('BG21 the trail page counts a command left running once, and shows its failure on it, whichever turn its end came in', () => {
  const { buildVizData } = require('../src/render/trail-visual');
  const { buildTrail } = require('../src/trail/index');
  const model = buildTrail('S', [launch(), end({ turn_id: 't2', exit_code: 3, failed: true, ts: '2026-12-22T09:05:00.000Z' })], () => [], { walk: false });
  const g = buildVizData(model);
  assert.deepStrictEqual(g.trail.map((r) => [r.turn, r.failed]), [['t1', true]]);
  assert.deepStrictEqual(g.turns.map((t) => t.touches), [1, 0]);
});

// The intake: one router over one throwaway home and project, fed payloads as Claude Code sends them.
function intake(over = {}) {
  const { createRouter } = require('../src/opon/intake/router');
  const { nowMono } = require('../src/opon/intake/mono');
  const { tmpDir } = require('./helpers');
  const { checkLog } = require('../src/verify/session');
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const make = () => createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src', 'laws'), orunmilaVersion: 't', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [], ...over });
  const t = { home, root, router: make() };
  t.send = (p) => t.router.payload({ session_id: 'bgi', cwd: root, ...p }, { channel: 'command' });
  t.restart = () => { t.router.stop('test'); t.router = make(); };
  t.marks = () => { const log = checkLog(path.join(home, 'sessions', 'bgi'), 'raw'); assert.strictEqual(log.ok, true, JSON.stringify(log.fail)); return log.records.map((r) => r.rec).slice(1); };
  t.runs = () => t.marks().filter((m) => m.source === 'hook' && m.says === 'exited' && m.target.kind === 'command');
  t.done = () => { try { t.router.stop('test'); } finally { rmrf(home); rmrf(root); } };
  return t;
}
const outcome = (m) => [m.cause_hint, m.target.text, m.detail.exit_status, m.detail.exit_code, m.detail.background, m.detail.background_end, m.detail.interrupted, m.detail.wrote_since];

it('BG22 the intake: a command moved to the background is not a pass; its end is a mark of its own, once, with what was written meanwhile, a restart between them or none', () => {
  for (const restart of [false, true]) {
    const t = intake();
    try {
      t.send(prompt('Run the tests'));
      t.send(bash({ command: 'npm test' }, { ...LAUNCHED, timedOutAfterMs: 120000 }));
      const file = path.join(t.root, 'src.js');
      t.send({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, tool_use_id: 'w1' });
      fs.writeFileSync(file, 'x\n');
      t.send({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, tool_use_id: 'w1', tool_response: {} });
      t.send({ hook_event_name: 'Stop', last_assistant_message: 'Started.' });
      if (restart) t.restart();
      t.send(prompt(notice({ status: 'failed', summary: 'Background command "x" failed with exit code 3' })));
      t.send(prompt(notice()));
      t.send(prompt(notice({ call: 'toolu_other' })));
      const runs = t.runs();
      assert.deepStrictEqual(runs.map(outcome), [
        ['toolu_1', 'npm test', 'unknown', undefined, true, undefined, undefined, undefined],
        ['toolu_1', 'npm test', 'fail', 3, undefined, true, undefined, 'src.js'],
      ], `restart ${restart}`);
      assert.deepStrictEqual(runs.map((m) => m.turn), ['t1', 't2'], 'in the turn its notice opens');
      assert.strictEqual(runs[1].agent, 'claude-code');
      const { compile } = require('../src/verify/schema');
      const check = compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8')));
      for (const m of runs) assert.deepStrictEqual(check(m), [], 'a valid mark');
    } finally {
      t.done();
    }
  }
});

it('BG23 the intake: how each kind of end reads; a blocked launch stays blocked; the sub-agent that started it is named', () => {
  const t = intake();
  try {
    t.send(prompt('go'));
    const go = (id, response = LAUNCHED, over = {}) => t.send({ ...bash({ command: 'run ' + id, run_in_background: true }, response, id), ...over });
    go('a');
    go('b');
    go('c');
    go('d', { ...LAUNCHED, stderr: '<sandbox_violations>\ndeny network-outbound example.com:443\n</sandbox_violations>' });
    go('e', LAUNCHED, { agent_id: 'ag9', agent_type: 'Explore' });
    t.send(prompt(notice({ call: 'a' })));
    t.send(prompt(notice({ call: 'b', summary: 'Background command "x" completed' })));
    t.send(prompt(notice({ call: 'c', status: 'killed', summary: 'Background command "x" was stopped' })));
    t.send(prompt(notice({ call: 'd' })));
    t.send(prompt(notice({ call: 'e' })));
    const ends = t.runs().filter((m) => m.detail.background_end);
    assert.deepStrictEqual(ends.map((m) => [m.cause_hint, m.detail.exit_status, m.detail.exit_code, m.detail.interrupted]), [['a', 'pass', 0, undefined], ['b', 'unknown', undefined, undefined], ['c', 'unknown', undefined, true], ['d', 'blocked', 0, undefined], ['e', 'pass', 0, undefined]]);
    assert.deepStrictEqual(ends[4].sub_agent, { id: 'ag9', type: 'Explore' });
    assert.strictEqual(ends[0].sub_agent, null);
  } finally {
    t.done();
  }
});

it('BG24 the intake: what a background install did to the lock file is measured at its real end', () => {
  const t = intake({ commandFacts: true });
  try {
    const lock = (v) => fs.writeFileSync(path.join(t.root, 'package-lock.json'), JSON.stringify({ name: 'p', lockfileVersion: 3, packages: { '': {}, ...(v ? { 'node_modules/left': { version: v } } : {}) } }));
    lock(null);
    t.send(prompt('go'));
    t.send({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm install left', run_in_background: true }, tool_use_id: 'toolu_1' });
    t.send(bash({ command: 'npm install left', run_in_background: true }, LAUNCHED));
    lock('1.0.0');
    t.send(prompt(notice()));
    const [first, last] = t.runs();
    assert.ok(!first.detail.packages, 'the launch has not installed anything yet: ' + JSON.stringify(first.detail));
    assert.ok(JSON.stringify(last.detail.packages || null).includes('left'), JSON.stringify(last.detail));
  } finally {
    t.done();
  }
});

it("BG25 the shell's own & mid-line, by default too: the line's code is the next step's, so the tests it left running are no pass anywhere", () => {
  const { buildReceiptsFromMarks } = require('../src/opon/gate/receipts');
  const CLAIMED = { claimText: 'The tests pass.', laws: GREEN };
  for (const c of ['npm test & echo started', 'cd a && npm test & sleep 1', 'npm test | tee out.txt & echo x', 'CI=1 npm test &\necho x']) {
    const e = row({ command: c, exit_code: 0 });
    const res = evaluateTurn({ ...CLAIMED, turnEvents: [e] });
    assert.deepStrictEqual(res.findings.length && res.findings[0].evidence.still_running_commands, [c], c);
    assert.strictEqual(status(e), 'left running in the background', c);
    assert.deepStrictEqual((({ provenance, causeHints }) => [provenance, causeHints])(classify(CLAIM, [e], {})), ['unverifiable', ['still-running']], c);
    const m = buildReceiptsFromMarks([mark({ exit_status: 'pass' }, { target: { kind: 'command', text: c } })]);
    assert.deepStrictEqual([m.passingCommands.length, m.runningCommands.length], [0, 1], c + ', on the marks');
  }
  for (const c of ['npm test', 'npm start & npm test', 'npm test 2>&1', 'npm test &> out.txt', 'npm test & wait $!', 'npm test & wait', 'node server.js & echo x', 'echo "npm test & x"', 'npm test & npm test']) {
    const e = row({ command: c, exit_code: 0 });
    assert.strictEqual(evaluateTurn({ ...CLAIMED, turnEvents: [e] }).findings.length, 0, c + ': as before');
    assert.strictEqual(status(e), 'pass', c);
  }
  assert.strictEqual(status(row({ command: 'npm test & false', exit_code: 1, failed: true })), 'fail, exit 1', 'a code that says fail stays one');
});

runAll('background');
