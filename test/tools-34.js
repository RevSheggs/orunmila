// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/tools-34.js — hook round 1.2.0, part 2 (all 34 hooks): Claude Code's tools that capture did not know.
 *
 * H4a: PowerShell (Windows' shell tool; the hooks reference: "a hook that matches only `Bash` never fires there") is a
 * command, on both routes: capture writes a command_run, named PowerShell so the record does not call it Bash; a
 * failure's "Exit code N" is read as Bash's is (NF22); the intake's marks and the events-v0 translation name the tool.
 */

const { assert, fs, path, tmpHome, rmrf, run, it, runAll } = require('./helpers');
const agents = require('../src/capture/agents');
const { translatePayload } = require('../src/opon/intake/adapters/claude-code');
const { translateEvents } = require('../src/opon/intake/adapters/events-v0');

const HEADERS = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases', 'spec', 'session-headers.json'), 'utf8'));
const SID = HEADERS.good.header.session_id;
const HOOK = (name) => `src/capture/claude-code/${name}`;
const readEvents = (home) => {
  const p = path.join(home, 'events.jsonl');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const post = (tool_name, tool_input, tool_response, extra = {}) => ({ session_id: 'S', transcript_path: '/tmp/t.jsonl', cwd: '/p', hook_event_name: 'PostToolUse', tool_name, tool_input, tool_response, tool_use_id: 'toolu_9', ...extra });

it('H4a: PowerShell is a command tool, in any case, as Bash is', () => {
  for (const name of ['PowerShell', 'powershell', 'POWERSHELL']) assert.strictEqual(agents.defaultClassifyTool(name, {}), 'command', name);
  assert.strictEqual(agents.REGISTRY['claude-code'].classifyTool('PowerShell', { command: 'Get-ChildItem' }), 'command');
});

it('H4a: a PowerShell call is captured as a command_run named PowerShell; a Bash call carries no tool name, as before', () => {
  const home = tmpHome();
  const env = { ORUNMILA_HOME: home };
  assert.strictEqual(run(HOOK('post-tool-use.js'), { env, input: JSON.stringify(post('PowerShell', { command: 'npm test' }, { stdout: '5 passing', stderr: '', interrupted: false })) }).status, 0);
  assert.strictEqual(run(HOOK('post-tool-use.js'), { env, input: JSON.stringify(post('Bash', { command: 'npm test' }, { stdout: 'ok', stderr: '', interrupted: false }, { tool_use_id: 'toolu_10' })) }).status, 0);
  const runs = readEvents(home).filter((e) => e.type === 'command_run');
  assert.strictEqual(runs.length, 2, JSON.stringify(readEvents(home)));
  const [ps, bash] = runs;
  assert.deepStrictEqual([ps.command, ps.tool_name, ps.failed, ps.exit_code, ps.stdout_excerpt], ['npm test', 'PowerShell', false, null, '5 passing']);
  assert.ok(!('tool_name' in bash), 'a Bash row is as it was');
  assert.ok(!readEvents(home).some((e) => e.type === 'tool_call'), 'no PowerShell call falls through to a generic tool call');
  rmrf(home);
});

it('H4a: a failed PowerShell call states its code as Bash does ("Exit code N"); exact capture reads it, as for Bash (NF22)', () => {
  const home = tmpHome();
  const input = JSON.stringify({ ...post('PowerShell', { command: 'npm test' }, undefined), hook_event_name: 'PostToolUseFailure', error: 'Exit code 3\nFAIL test/a.js' });
  assert.strictEqual(run(HOOK('post-tool-use.js'), { env: { ORUNMILA_HOME: home, ORUNMILA_EXACT_CAPTURE: '1' }, input }).status, 0);
  const r = readEvents(home).find((e) => e.type === 'command_run');
  assert.deepStrictEqual([r.tool_name, r.failed, r.exit_code, r.stdout_excerpt], ['PowerShell', true, 3, 'FAIL test/a.js']);
  rmrf(home);
});

it('H4a: the intake names the tool PowerShell in its command marks, the code from a failure as for Bash', () => {
  const ctx = { turn: 't4', observedAt: '2026-11-16T10:00:00.000Z' };
  const ok = translatePayload({ ...post('PowerShell', { command: 'npm test' }, { stdout: 'ok', stderr: '', interrupted: false }), session_id: SID }, ctx).marks[0].mark;
  assert.deepStrictEqual([ok.says, ok.target, ok.detail.tool, ok.detail.exit_status], ['exited', { kind: 'command', text: 'npm test' }, 'PowerShell', 'pass']);
  const bad = translatePayload({ ...post('PowerShell', { command: 'npm test' }, {}), session_id: SID, hook_event_name: 'PostToolUseFailure', error: 'Exit code 2' }, ctx).marks[0].mark;
  assert.deepStrictEqual([bad.detail.tool, bad.detail.exit_status, bad.detail.exit_code], ['PowerShell', 'fail', 2]);
});

it('H4a: events-v0 names a PowerShell row PowerShell and a Bash row Bash', () => {
  const g = (over) => ({ ts: '2026-11-16T09:00:00.000Z', session_id: SID, turn_id: 't3', agent: 'claude-code', source: 'hook', failed: false, call_id: 'toolu_01', type: 'command_run', command: 'npm test', exit_code: null, stdout_excerpt: 'ok', output_path: null, ...over });
  const r = translateEvents([g({ tool_name: 'PowerShell' }), g({ call_id: 'toolu_02' })], { sessionId: SID });
  assert.deepStrictEqual(r.rejects, []);
  assert.deepStrictEqual(r.marks.map((x) => x.mark.detail.tool), ['PowerShell', 'Bash']);
});

// H4b: the laws and the command facts read PowerShell's own forms. A PowerShell search (Select-String, its alias sls,
// and findstr) is a pattern match, as grep is: a weak receipt for no-grep-as-basis, never a read. A pipe still makes an
// exit code unreliable (PowerShell has no pipefail). Start-Process -Verb RunAs asks for administrator rights, as sudo does.
const evaluate = require('../src/laws/evaluate');
const { asksElevation } = require('../src/capture/command-facts');

it('H4b: a PowerShell search is a pattern match, in a pipeline or alone, in any case; reading a file is not', () => {
  for (const cmd of ['Get-Content src/a.ts | Select-String -Pattern debit', 'Select-String -Path src/a.ts -Pattern debit', 'sls debit src/a.ts', 'findstr /s debit *.ts', 'Get-ChildItem -Recurse | select-string debit', 'cd src; Select-String debit a.ts']) {
    const { full, weak } = evaluate.classifyShellLine(cmd);
    assert.ok(weak.some((s) => /select-string|sls|findstr/i.test(s)), `${cmd}: weak ${JSON.stringify(weak)}`);
    assert.ok(!full.some((s) => /select-string|sls|findstr/i.test(s)), `${cmd}: full ${JSON.stringify(full)}`);
  }
  for (const cmd of ['Get-Content src/a.ts', 'Get-Content src/Select-Stringer.ts', 'npm test']) assert.deepStrictEqual(evaluate.classifyShellLine(cmd).weak, [], cmd);
});

it('H4b: a turn that only searched a file with Select-String holds a weak receipt for it, not a read', () => {
  const r = evaluate.buildReceipts([{ type: 'command_run', command: 'Select-String -Path src/wallet/debit.ts -Pattern balance', exit_code: null, failed: false, stdout_excerpt: 'src/wallet/debit.ts:12: balance', tool_name: 'PowerShell' }]);
  assert.ok(r.weak.some((x) => x.kind === 'shell_pattern' && x.text.includes('debit.ts')), JSON.stringify(r));
  assert.ok(!r.full.some((x) => x.text.includes('debit.ts')), JSON.stringify(r.full));
});

it('H4b: a piped PowerShell test run is not proof of green, as a piped Bash one is not', () => {
  const r = evaluate.buildReceipts([{ type: 'command_run', command: 'npm test | Select-Object -Last 5', exit_code: null, failed: false, stdout_excerpt: '', tool_name: 'PowerShell' }]);
  assert.deepStrictEqual([r.passingCommands.length, r.unreliableCommands.length], [0, 1]);
});

it('H4b: Start-Process -Verb RunAs asks for administrator rights, in any case and either spelling of the argument', () => {
  for (const cmd of ['Start-Process npm -ArgumentList test -Verb RunAs', 'start-process pwsh -verb runas', 'Start-Process -FilePath x.exe -Verb:RunAs', 'saps cmd -Verb RunAs', 'cd C:\\work; Start-Process x -Verb RunAs']) assert.strictEqual(asksElevation(cmd), true, cmd);
  for (const cmd of ['Start-Process notepad', 'Start-Process x -Verb Open', 'echo RunAs', 'Get-Process -Verb RunAs']) assert.strictEqual(asksElevation(cmd), false, cmd);
  assert.strictEqual(asksElevation('sudo npm i -g x'), true, 'sudo as before');
});

runAll();
