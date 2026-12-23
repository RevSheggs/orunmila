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

// H5a: NotebookEdit (SDK NotebookEditInput: notebook_path, new_source, cell_id, edit_mode) is a write. Before, it was a
// generic tool call with no path and no diff, and its PreToolUse never fired (the matcher named Write|Edit|MultiEdit).
const { spawnSync } = require('child_process');
const BIN = path.join(__dirname, '..', 'bin', 'orunmila.js');
const NB = (cells) => JSON.stringify({ cells: cells.map((s) => ({ cell_type: 'code', source: [s], metadata: {}, outputs: [] })), nbformat: 4, nbformat_minor: 5, metadata: {} }, null, 1) + '\n';

it('H5a: NotebookEdit is a write; the file it names is notebook_path', () => {
  assert.strictEqual(agents.defaultClassifyTool('NotebookEdit', {}), 'write');
  assert.strictEqual(agents.REGISTRY['claude-code'].fields.filePath({ notebook_path: '/p/a.ipynb', new_source: 'x' }), '/p/a.ipynb');
  assert.strictEqual(agents.REGISTRY['claude-code'].fields.filePath({ file_path: '/p/b.ts' }), '/p/b.ts', 'file_path first, as before');
});

it('H5a: a NotebookEdit is captured as a file_write of the notebook, with its diff, through PreToolUse and PostToolUse', () => {
  const home = tmpHome();
  const work = fs.mkdtempSync(path.join(require('os').tmpdir(), 'h5a-'));
  const nb = path.join(work, 'a.ipynb');
  fs.writeFileSync(nb, NB(['x = 1']));
  const env = { ORUNMILA_HOME: home };
  const input = { notebook_path: nb, cell_id: 'c1', new_source: 'x = 2', edit_mode: 'replace' };
  assert.strictEqual(run(HOOK('pre-tool-use.js'), { env, input: JSON.stringify({ session_id: 'S', hook_event_name: 'PreToolUse', tool_name: 'NotebookEdit', tool_input: input, tool_use_id: 'toolu_nb' }) }).status, 0);
  fs.writeFileSync(nb, NB(['x = 2']));
  assert.strictEqual(run(HOOK('post-tool-use.js'), { env, input: JSON.stringify(post('NotebookEdit', input, { notebook_path: nb, new_source: 'x = 2' }, { tool_use_id: 'toolu_nb' })) }).status, 0);
  const w = readEvents(home).filter((e) => e.type === 'file_write');
  assert.strictEqual(w.length, 1, JSON.stringify(readEvents(home)));
  assert.strictEqual(w[0].path, nb);
  assert.ok(/-\s*"x = 1"/.test(w[0].diff) && /\+\s*"x = 2"/.test(w[0].diff), w[0].diff);
  assert.ok(!readEvents(home).some((e) => e.type === 'tool_call'), 'no generic tool call');
  rmrf(home);
  rmrf(work);
});

it('H5a: the intake marks a NotebookEdit as a file write of notebook_path', () => {
  const ctx = { turn: 't4', observedAt: '2026-11-16T10:00:00.000Z' };
  const m = translatePayload({ ...post('NotebookEdit', { notebook_path: '/p/a.ipynb', new_source: 'x' }, {}), session_id: SID }, ctx).marks[0].mark;
  assert.deepStrictEqual([m.target, m.detail.tool], [{ kind: 'file', path: '/p/a.ipynb' }, 'NotebookEdit']);
});

function installIn(proj, home, extra = []) {
  return spawnSync(process.execPath, [BIN, 'install', ...extra], { cwd: proj, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila'), ORUNMILA_INTAKE_PORT: '0' } });
}
const settingsOf = (proj) => JSON.parse(fs.readFileSync(path.join(proj, '.claude', 'settings.json'), 'utf8'));

it('H5a: a fresh install snapshots NotebookEdit before it runs (PreToolUse matcher)', () => {
  const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'h5a-home-'));
  const proj = fs.mkdtempSync(path.join(require('os').tmpdir(), 'h5a-proj-'));
  try {
    const r = installIn(proj, home);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(settingsOf(proj).hooks.PreToolUse.map((e) => e.matcher), ['Write|Edit|MultiEdit|NotebookEdit']);
  } finally {
    rmrf(home);
    rmrf(proj);
  }
});

it("H5a: an install run again gives Orunmila's own PreToolUse entry NotebookEdit and says so; a user's own entry is untouched", () => {
  const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'h5a-home-'));
  const proj = fs.mkdtempSync(path.join(require('os').tmpdir(), 'h5a-proj-'));
  try {
    assert.strictEqual(installIn(proj, home).status, 0);
    const s = settingsOf(proj);
    s.hooks.PreToolUse[0].matcher = 'Write|Edit|MultiEdit'; // as 1.1.x wrote it
    s.hooks.PreToolUse.push({ matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command: 'node ./mine.js' }] });
    fs.writeFileSync(path.join(proj, '.claude', 'settings.json'), JSON.stringify(s, null, 2));
    const r = installIn(proj, home);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(settingsOf(proj).hooks.PreToolUse.map((e) => e.matcher), ['Write|Edit|MultiEdit|NotebookEdit', 'Write|Edit|MultiEdit']);
    assert.ok(/NotebookEdit/.test(r.stdout), r.stdout);
    const again = installIn(proj, home);
    assert.ok(!/NotebookEdit/.test(again.stdout), 'said once, when it changed: ' + again.stdout);
  } finally {
    rmrf(home);
    rmrf(proj);
  }
});

// E1 (LD437, LD439, LD440): the table install wires every other event from. The 34 are the hooks reference page's
// (code.claude.com/docs/en/hooks, read 2026-12-07); the first version of each is from the SDK packages (floors.json).
const ce = require('../src/capture/claude-events');
const DOCS_34 = ['SessionStart', 'Setup', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'Notification', 'MessageDisplay', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'Stop', 'StopFailure', 'TeammateIdle', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'PreCompact', 'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Elicitation', 'ElicitationResult', 'SessionEnd'];
const WIRED_BEFORE = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'StopFailure'];

it('E1: every one of the 34 is wired before, recorded, or named as not wired; none twice', () => {
  assert.strictEqual(DOCS_34.length, 34);
  assert.strictEqual(ce.RECORDED.length, 26, ce.RECORDED.join(' '));
  assert.deepStrictEqual(Object.keys(ce.NOT_WIRED).sort(), ['WorktreeCreate', 'WorktreeRemove']);
  const all = [...WIRED_BEFORE, ...ce.RECORDED, ...Object.keys(ce.NOT_WIRED)];
  assert.strictEqual(new Set(all).size, all.length, 'no event in two places');
  assert.deepStrictEqual([...all].sort(), [...DOCS_34].sort());
  for (const r of Object.values(ce.NOT_WIRED)) assert.ok(/replaces Claude Code's own worktree/.test(r), r);
});

it('E1: each recorded event has its first Claude Code version, and is written only from 2.1.64 (async) or its own floor, whichever is later', () => {
  assert.strictEqual(ce.ASYNC_FLOOR, '2.1.64');
  assert.deepStrictEqual(
    { SubagentStart: ce.EVENT_FIRST.SubagentStart, PermissionRequest: ce.EVENT_FIRST.PermissionRequest, Setup: ce.EVENT_FIRST.Setup, ConfigChange: ce.EVENT_FIRST.ConfigChange, PostToolBatch: ce.EVENT_FIRST.PostToolBatch, MessageDisplay: ce.EVENT_FIRST.MessageDisplay, DirectoryAdded: ce.EVENT_FIRST.DirectoryAdded, PreSkillShellCommand: ce.EVENT_FIRST.PreSkillShellCommand, SessionStart: ce.EVENT_FIRST.SessionStart },
    { SubagentStart: '2.0.43', PermissionRequest: '2.0.45', Setup: '2.1.10', ConfigChange: '2.1.48', PostToolBatch: '2.1.118', MessageDisplay: '2.1.152', DirectoryAdded: '2.1.219', PreSkillShellCommand: '2.1.332', SessionStart: null },
  );
  assert.deepStrictEqual(Object.keys(ce.EVENT_FIRST).sort(), [...ce.RECORDED].sort());
  const all = ce.recordedFor('2.1.337');
  assert.deepStrictEqual([all.known, all.wire.length, all.lacks], [true, 26, []]);
  assert.deepStrictEqual(ce.recordedFor('2.1.63'), { known: true, wire: [], lacks: ce.RECORDED });
  const mid = ce.recordedFor('2.1.100');
  assert.ok(mid.wire.includes('SessionStart') && mid.wire.includes('CwdChanged') && mid.wire.includes('PermissionDenied'), mid.wire.join(' '));
  assert.ok(mid.lacks.includes('PostToolBatch') && mid.lacks.includes('MessageDisplay') && mid.lacks.includes('PreSkillShellCommand'), mid.lacks.join(' '));
  assert.strictEqual(mid.wire.length + mid.lacks.length, 26);
  assert.deepStrictEqual(ce.recordedFor(null), { known: false, wire: [], lacks: [] });
});

it('E1: FileChanged is written with no matcher (it would name files for Claude Code to watch); every other recorded event with *', () => {
  assert.strictEqual(ce.matcherFor('FileChanged'), null);
  for (const e of ce.RECORDED.filter((x) => x !== 'FileChanged')) assert.strictEqual(ce.matcherFor(e), '*', e);
});

// E2 (LD438): the recorder. One hook_event row per event, no turn_id (so no per-turn reader sees it), at_turn read
// without moving the turn counter, only each event's allow-listed fields, text that carries content as its length.
const RECORD = HOOK('record-event.js');
const B = { session_id: 'S', transcript_path: '/tmp/t.jsonl', cwd: '/p', prompt_id: 'pr-1', permission_mode: 'default' };
const SAMPLES = {
  SessionStart: { source: 'resume', model: 'claude-x', session_title: 'my secret title', seconds_since_last_response: 40 },
  Setup: { trigger: 'init' },
  UserPromptExpansion: { expansion_type: 'slash_command', command_name: 'review', command_args: 'all the args', prompt: 'expanded secret text' },
  PreSkillShellCommand: { tool_name: 'Bash', tool_input: { command: 'git status' }, tool_use_id: 'skill-1', command_name: 'security-review', invoked_by: 'user' },
  PermissionRequest: { tool_name: 'Write', tool_input: { file_path: '/p/a.ts', content: 'secret body' } },
  PermissionDenied: { tool_name: 'Bash', tool_input: { command: 'rm -rf build' }, tool_use_id: 'toolu_d', reason: 'classifier' },
  PostToolBatch: { tool_calls: [{ tool_name: 'Read', tool_input: { file_path: '/p/a' }, tool_use_id: 't1', tool_response: 'secret file text' }, { tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 't2' }] },
  Notification: { message: 'secret note', title: 'Title', notification_type: 'idle_prompt' },
  MessageDisplay: { turn_id: 'ct-1', message_id: 'm-1', index: 3, final: true, delta: 'secret displayed text' },
  SubagentStart: { agent_id: 'ag-1', agent_type: 'Explore' },
  SubagentStop: { stop_hook_active: false, agent_id: 'ag-1', agent_type: 'Explore', agent_transcript_path: '/tmp/ag.jsonl', last_assistant_message: 'secret subagent words', background_tasks: [{}, {}], session_crons: [] },
  TaskCreated: { task_id: 'k1', task_subject: 'secret subject', task_description: 'secret description' },
  TaskCompleted: { task_id: 'k1', task_subject: 'secret subject', teammate_name: 'ana' },
  TeammateIdle: { teammate_name: 'ana', team_name: 'x' },
  InstructionsLoaded: { file_path: '/p/CLAUDE.md', memory_type: 'Project', load_reason: 'session_start', globs: ['src/**'] },
  ConfigChange: { source: 'project_settings', file_path: '/p/.claude/settings.json' },
  CwdChanged: { old_cwd: '/p', new_cwd: '/p/sub' },
  DirectoryAdded: { directory: '/q', source: 'slash_command' },
  FileChanged: { file_path: '/p/.env', event: 'change' },
  PreCompact: { trigger: 'auto', custom_instructions: 'secret instructions' },
  PostCompact: { trigger: 'auto', compact_summary: 'secret summary of the conversation' },
  PreModelSwitch: { from_model: 'a', to_model: 'b', requested_model: 'opus', source: 'command', context_tokens: 10, prompt_cache_warm: true, cache_ttl: '5m', estimated_cache_write_usd: 0.1, pricing: 'catalog' },
  PostModelSwitch: { from_model: 'a', to_model: 'b', requested_model: null, source: 'auto', context_tokens: 10, prompt_cache_warm: false, cache_ttl: '1h', estimated_cache_write_usd: 0.2, pricing: 'default' },
  Elicitation: { mcp_server_name: 'db', message: 'secret question', mode: 'url', url: 'https://auth.example.com/x?token=secret', elicitation_id: 'e1', requested_schema: { a: 1 } },
  ElicitationResult: { mcp_server_name: 'db', elicitation_id: 'e1', mode: 'form', action: 'accept', content: { password: 'secret answer' } },
  SessionEnd: { reason: 'prompt_input_exit' },
};

function recordAll(home, extraEnv = {}) {
  for (const [ev, p] of Object.entries(SAMPLES)) {
    const r = run(RECORD, { env: { ORUNMILA_HOME: home, ...extraEnv }, input: JSON.stringify({ ...B, hook_event_name: ev, ...p }) });
    assert.strictEqual(r.status, 0, ev + r.stderr);
    assert.strictEqual(r.stdout, '', `${ev} prints nothing`);
  }
}

it('E2: each of the 26 events gives one hook_event row with no turn_id, the payload prompt_id, and its own fields', () => {
  assert.deepStrictEqual(Object.keys(SAMPLES).sort(), [...ce.RECORDED].sort(), 'a sample per recorded event');
  const home = tmpHome();
  recordAll(home);
  const rows = readEvents(home);
  assert.ok(rows.every((e) => e.type === 'hook_event'), JSON.stringify(rows.map((e) => e.type)));
  assert.deepStrictEqual(rows.map((e) => e.hook).sort(), [...ce.RECORDED].sort());
  for (const e of rows) {
    assert.ok(!('turn_id' in e), `${e.hook}: no turn_id`);
    assert.deepStrictEqual([e.session_id, e.agent, e.source, e.prompt_id, e.permission_mode], ['S', 'claude-code', 'hook', 'pr-1', 'default'], e.hook);
  }
  const f = (h) => rows.find((e) => e.hook === h).fields;
  assert.deepStrictEqual(f('SessionStart'), { source: 'resume', model: 'claude-x', session_title_chars: 15, seconds_since_last_response: 40 });
  assert.deepStrictEqual(f('PreSkillShellCommand'), { tool_name: 'Bash', tool_use_id: 'skill-1', command_name: 'security-review', invoked_by: 'user', command: 'git status' });
  assert.deepStrictEqual(f('PermissionRequest'), { tool_name: 'Write', path: '/p/a.ts' });
  assert.deepStrictEqual(f('PermissionDenied'), { tool_name: 'Bash', tool_use_id: 'toolu_d', reason: 'classifier', command: 'rm -rf build' });
  assert.deepStrictEqual(f('PostToolBatch'), { tool_count: 2, tool_calls: [{ tool_name: 'Read', tool_use_id: 't1' }, { tool_name: 'Bash', tool_use_id: 't2' }] });
  assert.deepStrictEqual(f('MessageDisplay'), { claude_turn_id: 'ct-1', message_id: 'm-1', index: 3, final: true, delta_chars: 21 });
  assert.deepStrictEqual(f('SubagentStop'), { stop_hook_active: false, agent_id: 'ag-1', agent_type: 'Explore', agent_transcript_path: '/tmp/ag.jsonl', last_assistant_message_chars: 21, background_tasks: 2, session_crons: 0 });
  assert.deepStrictEqual(f('InstructionsLoaded'), { file_path: '/p/CLAUDE.md', memory_type: 'Project', load_reason: 'session_start', globs: ['src/**'] });
  assert.deepStrictEqual(f('CwdChanged'), { old_cwd: '/p', new_cwd: '/p/sub' });
  assert.deepStrictEqual(f('Elicitation'), { mcp_server_name: 'db', mode: 'url', elicitation_id: 'e1', message_chars: 15, url_host: 'auth.example.com' });
  assert.deepStrictEqual(f('ElicitationResult'), { mcp_server_name: 'db', elicitation_id: 'e1', mode: 'form', action: 'accept', has_content: true });
  assert.deepStrictEqual(f('PostModelSwitch'), { from_model: 'a', to_model: 'b', requested_model: null, source: 'auto', context_tokens: 10, prompt_cache_warm: false, cache_ttl: '1h', estimated_cache_write_usd: 0.2, pricing: 'default' });
  rmrf(home);
});

it('E2: no text that carries content reaches the log, only its length', () => {
  const home = tmpHome();
  recordAll(home);
  const raw = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8');
  assert.ok(!/secret/.test(raw), raw.split('\n').filter((l) => /secret/.test(l)).join('\n'));
  rmrf(home);
});

it('E2: the recorder never moves the turn counter: after a Stop closes t1, a SessionEnd row says at_turn t1 and t1 stays closed', () => {
  const home = tmpHome();
  const env = { ORUNMILA_HOME: home };
  run(HOOK('user-prompt-submit.js'), { env, input: JSON.stringify({ ...B, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }) });
  run(HOOK('stop.js'), { env, input: JSON.stringify({ ...B, hook_event_name: 'Stop', last_assistant_message: 'done' }) });
  const state = path.join(home, 'cache', 'S', 'turn.json');
  const before = fs.readFileSync(state, 'utf8');
  run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'SessionEnd', reason: 'other' }) });
  assert.strictEqual(fs.readFileSync(state, 'utf8'), before, 'turn.json unchanged');
  assert.strictEqual(readEvents(home).find((e) => e.type === 'hook_event').at_turn, 't1');
  const fresh = tmpHome();
  run(RECORD, { env: { ORUNMILA_HOME: fresh }, input: JSON.stringify({ ...B, session_id: 'NEW', hook_event_name: 'SessionStart', source: 'startup' }) });
  const row = readEvents(fresh)[0];
  assert.strictEqual(row.at_turn, null, 'no turn yet: null, not an invented t1');
  assert.ok(!fs.existsSync(path.join(fresh, 'cache', 'NEW', 'turn.json')), 'no turn state written');
  rmrf(home);
  rmrf(fresh);
});

it('E2: a non-final MessageDisplay flush writes nothing; bad JSON writes nothing; an event it does not know keeps only its key names', () => {
  const home = tmpHome();
  const env = { ORUNMILA_HOME: home };
  assert.strictEqual(run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'MessageDisplay', message_id: 'm', index: 0, final: false, delta: 'x' }) }).status, 0);
  assert.strictEqual(run(RECORD, { env, input: 'not json' }).status, 0);
  assert.strictEqual(readEvents(home).length, 0);
  run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'BrandNewEvent', secret_field: 'secret value' }) });
  const row = readEvents(home)[0];
  assert.deepStrictEqual([row.hook, row.fields], ['BrandNewEvent', { unknown_event_keys: ['agent_id', 'cwd', 'hook_event_name', 'permission_mode', 'prompt_id', 'secret_field', 'session_id', 'transcript_path'].filter((k) => k !== 'agent_id') }]);
  rmrf(home);
});

it('E2: a secret in a kept string is redacted, as every event is', () => {
  const home = tmpHome();
  const token = 'ghp_' + 'a'.repeat(36);
  run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, hook_event_name: 'PreSkillShellCommand', tool_name: 'Bash', tool_input: { command: `curl -H "Authorization: token ${token}" https://api.github.com` }, tool_use_id: 's', command_name: 'x', invoked_by: 'claude' }) });
  const raw = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8');
  assert.ok(!raw.includes(token), raw);
  rmrf(home);
});

it('E2: a kept name whose value is an object, or a list of objects, is left out, not written whole', () => {
  const home = tmpHome();
  run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, hook_event_name: 'SessionStart', source: { secret: 'secret' }, model: 'm', agent_type: [{ secret: 1 }] }) });
  assert.deepStrictEqual(readEvents(home)[0].fields, { model: 'm' });
  rmrf(home);
});

it('E2: the capture hooks do not load the recorder\'s field module: loading core alone leaves it out', () => {
  const r = spawnSync(process.execPath, ['-e', "require('./src/capture/core'); process.stdout.write(String(Object.keys(require.cache).some((k) => k.endsWith('hook-event.js'))))"], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.strictEqual(r.stdout, 'false', r.stderr);
});

// E3a (LD438, LD439): install wires the recorder, async, to each recorded event the Claude Code version has; never with no
// version known, never to WorktreeCreate or WorktreeRemove; an install run again adds and takes out only the recorder's
// own entries; uninstall takes them out.
const isRec = (h) => h && h.type === 'command' && /record-event\.js/.test(String(h.command));
const recEvents = (s) => Object.keys(s.hooks || {}).filter((ev) => s.hooks[ev].some((e) => (e.hooks || []).some(isRec))).sort();
function scratch() {
  const os = require('os');
  return { home: fs.mkdtempSync(path.join(os.tmpdir(), 'e3-home-')), proj: fs.mkdtempSync(path.join(os.tmpdir(), 'e3-proj-')) };
}
function done(t) {
  rmrf(t.home);
  rmrf(t.proj);
}

it('E3a: a fresh install for 2.1.336 records all 26 other events, async, through the starter; FileChanged has no matcher; 33 events in all', () => {
  const t = scratch();
  try {
    const r = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const s = settingsOf(t.proj);
    assert.deepStrictEqual(recEvents(s), [...ce.RECORDED].sort());
    assert.strictEqual(Object.keys(s.hooks).length, 33, Object.keys(s.hooks).join(' '));
    assert.ok(!('WorktreeCreate' in s.hooks) && !('WorktreeRemove' in s.hooks));
    const stopCmd = s.hooks.Stop[0].hooks[0].command;
    for (const ev of ce.RECORDED) {
      const want = { hooks: [{ type: 'command', command: stopCmd.replace('stop.js', 'record-event.js'), ...(ce.asyncFor(ev) && { async: true }) }] }; // HR7: PostCompact in the foreground
      if (ev !== 'FileChanged') want.matcher = '*';
      assert.deepStrictEqual(s.hooks[ev], [want], ev);
    }
    assert.ok(/recorder/i.test(r.stdout) && /26/.test(r.stdout), r.stdout);
    assert.ok(/WorktreeCreate and WorktreeRemove are never hooked/.test(r.stdout), r.stdout);
  } finally {
    done(t);
  }
});

it('E3a: the recorder hook install wrote runs: its command, given an event, writes a hook_event row', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    const cmd = settingsOf(t.proj).hooks.CwdChanged[0].hooks[0].command;
    const ohome = path.join(t.home, '.orunmila');
    const r = spawnSync(cmd, { shell: true, cwd: t.proj, encoding: 'utf8', input: JSON.stringify({ ...B, hook_event_name: 'CwdChanged', old_cwd: '/a', new_cwd: '/b' }), env: { ...process.env, HOME: t.home, USERPROFILE: t.home, ORUNMILA_HOME: ohome } });
    assert.strictEqual(r.status, 0, r.stderr);
    const row = readEvents(ohome).find((e) => e.type === 'hook_event');
    assert.deepStrictEqual(row && [row.hook, row.fields], ['CwdChanged', { old_cwd: '/a', new_cwd: '/b' }]);
  } finally {
    done(t);
  }
});

it('E3a: for 2.1.100 only the events it has; for 2.1.63 (before async) and with no version known, none, and it says how to add them', () => {
  for (const [v, want] of [['2.1.100', ce.recordedFor('2.1.100').wire], ['2.1.63', []], ['unknown', []]]) {
    const t = scratch();
    try {
      const r = installIn(t.proj, t.home, ['--claude-version', v]);
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.deepStrictEqual(recEvents(settingsOf(t.proj)), [...want].sort(), v);
      if (v === 'unknown') assert.ok(/--claude-version X\.Y\.Z/.test(r.stdout) && /recorder/i.test(r.stdout), r.stdout);
      else assert.ok(r.stdout.includes(ce.recordedFor(v).lacks[0]), `${v} names what it lacks: ${r.stdout}`);
    } finally {
      done(t);
    }
  }
  assert.ok(ce.recordedFor('2.1.100').wire.length > 0 && ce.recordedFor('2.1.100').lacks.length > 0, 'a version between: some of each');
});

it("E3a: an install run again adds the recorder where the version now has it, takes only the recorder's own entries out where it lacks it, and with no version known changes nothing", () => {
  const t = scratch();
  const file = () => path.join(t.proj, '.claude', 'settings.json');
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.100']).status, 0);
    const up = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(up.status, 0, up.stdout + up.stderr);
    assert.deepStrictEqual(recEvents(settingsOf(t.proj)), [...ce.RECORDED].sort());
    assert.ok(new RegExp(`the recorder on ${ce.recordedFor('2.1.100').lacks.length} events`).test(up.stdout), up.stdout);
    const s = settingsOf(t.proj);
    s.hooks.PostModelSwitch.push({ matcher: '*', hooks: [{ type: 'command', command: 'node ./mine.js' }] }); // the user's own
    fs.writeFileSync(file(), JSON.stringify(s, null, 2));
    const down = installIn(t.proj, t.home, ['--claude-version', '2.1.100']);
    assert.strictEqual(down.status, 0, down.stdout + down.stderr);
    const after = settingsOf(t.proj);
    assert.deepStrictEqual(recEvents(after), [...ce.recordedFor('2.1.100').wire].sort());
    assert.deepStrictEqual(after.hooks.PostModelSwitch, [{ matcher: '*', hooks: [{ type: 'command', command: 'node ./mine.js' }] }], "the user's own kept");
    assert.ok(!('PreSkillShellCommand' in after.hooks), 'an emptied event is removed');
    // The capture hooks as they were, but Interrupt (2.1.335), which 2.1.100 lacks, so the gated sync takes it out (S4b).
    assert.deepStrictEqual(Object.keys(after.hooks).filter((ev) => !ce.RECORDED.includes(ev)).sort(), Object.keys(s.hooks).filter((ev) => !ce.RECORDED.includes(ev) && ev !== 'Interrupt').sort(), 'the capture hooks untouched');
    const before = fs.readFileSync(file(), 'utf8');
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', 'unknown']).status, 0);
    assert.strictEqual(fs.readFileSync(file(), 'utf8'), before, 'unknown: nothing changed');
  } finally {
    done(t);
  }
});

it('E3a: a change to the recorder alone is written: 2.1.334 to 2.1.331 takes out PreSkillShellCommand (2.1.332) and nothing else', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.334']).status, 0);
    const before = settingsOf(t.proj);
    assert.ok('PreSkillShellCommand' in before.hooks && !('Interrupt' in before.hooks));
    const r = installIn(t.proj, t.home, ['--claude-version', '2.1.331']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const after = settingsOf(t.proj);
    delete before.hooks.PreSkillShellCommand;
    assert.deepStrictEqual(after, before);
    assert.ok(/Taken out: the recorder from 1 event /.test(r.stdout), r.stdout);
  } finally {
    done(t);
  }
});

it('E3a: uninstall takes every recorder entry out; a recorder from another copy makes a plain install refuse, as a capture hook does', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    assert.deepStrictEqual(recEvents(settingsOf(t.proj)), [...ce.RECORDED].sort(), 'there to take out');
    const u = spawnSync(process.execPath, [BIN, 'uninstall', '--agent', 'claude-code'], { cwd: t.proj, encoding: 'utf8', env: { ...process.env, HOME: t.home, USERPROFILE: t.home, ORUNMILA_HOME: path.join(t.home, '.orunmila') } });
    assert.strictEqual(u.status, 0, u.stdout + u.stderr);
    assert.deepStrictEqual(recEvents(settingsOf(t.proj)), []);
    fs.writeFileSync(path.join(t.proj, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "/elsewhere/orunmila/src/capture/claude-code/record-event.js"', async: true }] }] } }));
    const r = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(/Refusing to install/.test(r.stderr) && /record-event\.js/.test(r.stderr), r.stderr);
    const u2 = spawnSync(process.execPath, [BIN, 'uninstall', '--agent', 'claude-code'], { cwd: t.proj, encoding: 'utf8', env: { ...process.env, HOME: t.home, USERPROFILE: t.home, ORUNMILA_HOME: path.join(t.home, '.orunmila') } });
    assert.strictEqual(u2.status, 0, u2.stdout + u2.stderr);
    assert.deepStrictEqual(recEvents(settingsOf(t.proj)), [], 'a recorder named by its own path is Orunmila\'s too');
  } finally {
    done(t);
  }
});

it("E3a: the recorder sits beside the intake's SessionStart sender, and going below 2.1.64 takes the recorder out and leaves the sender", () => {
  const t = scratch();
  const sender = (s) => (s.hooks.SessionStart || []).flatMap((e) => e.hooks).filter((h) => /intake-send\.js/.test(String(h.command)));
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--intake', '--claude-version', 'unknown']).status, 0);
    assert.strictEqual(sender(settingsOf(t.proj)).length, 1);
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    let s = settingsOf(t.proj);
    assert.strictEqual(sender(s).length, 1, 'the sender kept');
    assert.ok(recEvents(s).includes('SessionStart'), 'the recorder added beside it');
    const down = installIn(t.proj, t.home, ['--claude-version', '2.1.63']);
    assert.strictEqual(down.status, 0, down.stdout + down.stderr);
    s = settingsOf(t.proj);
    assert.deepStrictEqual(recEvents(s), []);
    assert.strictEqual(sender(s).length, 1, 'the sender kept');
    assert.ok(/2\.1\.64/.test(down.stdout), down.stdout);
  } finally {
    done(t);
  }
});

// E3b (LD438): status names the recorder's events against the version, as it does StopFailure and Interrupt.
function statusIn(t, version) {
  return spawnSync(process.execPath, [BIN, 'status'], { cwd: t.proj, encoding: 'utf8', env: { ...process.env, HOME: t.home, USERPROFILE: t.home, ORUNMILA_HOME: path.join(t.home, '.orunmila'), ORUNMILA_CLAUDE_VERSION: version } });
}

it('E3b: status for the version installed says the recorder is on all it has, and names the two never hooked; exit 0', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    const r = statusIn(t, '2.1.336');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('  Recorder: on 26 events; this Claude Code has all 26 it records\n'), r.stdout);
    assert.ok(r.stdout.includes('  WorktreeCreate and WorktreeRemove: never hooked'), r.stdout);
    const u = statusIn(t, 'unknown');
    assert.strictEqual(u.status, 0, u.stdout + u.stderr);
    assert.ok(u.stdout.includes('  Recorder: on 26 events, not checked against a version\n'), u.stdout);
  } finally {
    done(t);
  }
});

it('E3b: an install made for 2.1.100, read for 2.1.336, names the events the recorder is not on, with install to add them; exit 0', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.100']).status, 0);
    const r = statusIn(t, '2.1.336');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const missing = ce.recordedFor('2.1.100').lacks;
    assert.ok(r.stdout.includes(`  This version has ${missing.join(', ')}, which the recorder is not on here: orunmila install adds them.\n`), r.stdout);
  } finally {
    done(t);
  }
});

it('E3b: the recorder on events the found version cannot record is named, with install to take it out; exit 1', () => {
  // 2.1.334 to 2.1.331: only the recorder is off (PreSkillShellCommand, 2.1.332), so the exit is the recorder's alone.
  for (const [from, v, why] of [['2.1.336', '2.1.100', 'lacks'], ['2.1.336', '2.1.63', 'background'], ['2.1.334', '2.1.331', 'lacks']]) {
    const t = scratch();
    try {
      assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', from]).status, 0);
      const r = statusIn(t, v);
      assert.strictEqual(r.status, 1, v + r.stdout + r.stderr);
      const off = ce.recordedFor(v).lacks.filter((ev) => ce.recordedFor(from).wire.includes(ev));
      assert.ok(r.stdout.includes(`The recorder is on ${off.join(', ')}, which Claude Code ${v} cannot record`), r.stdout);
      assert.ok(r.stdout.includes('orunmila install takes the recorder out of them'), r.stdout);
      assert.ok(why === 'lacks' ? !/2\.1\.64/.test(r.stdout.split('The recorder is on')[1].split('\n')[0]) : /2\.1\.64/.test(r.stdout), r.stdout);
    } finally {
      done(t);
    }
  }
});

// F1 (Fable's D1, 2026-12-07): a session holding only recorded hook events (Claude Code opened and closed, no prompt) is
// not the latest session, and prune drops it before a session with work; a kept session keeps its own recorded rows.
function cli(home, args) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: home } });
}
function workThenIdle(home) {
  const env = { ORUNMILA_HOME: home };
  const W = { ...B, session_id: 'WORK' };
  run(HOOK('user-prompt-submit.js'), { env, input: JSON.stringify({ ...W, hook_event_name: 'UserPromptSubmit', prompt: 'do it' }) });
  run(HOOK('stop.js'), { env, input: JSON.stringify({ ...W, hook_event_name: 'Stop', last_assistant_message: 'done' }) });
  run(RECORD, { env, input: JSON.stringify({ ...W, hook_event_name: 'SessionEnd', reason: 'other' }) });
  for (const ev of ['SessionStart', 'InstructionsLoaded', 'SessionEnd']) run(RECORD, { env, input: JSON.stringify({ ...B, session_id: 'IDLE', hook_event_name: ev }) });
}

it('F1: a session with only recorded hook events is not the most recent session; one with work is', () => {
  const home = tmpHome();
  try {
    workThenIdle(home);
    const r = cli(home, ['status']);
    assert.ok(/Most recent session: WORK\n/.test(r.stdout), r.stdout);
    const only = tmpHome();
    try {
      run(RECORD, { env: { ORUNMILA_HOME: only }, input: JSON.stringify({ ...B, session_id: 'IDLE', hook_event_name: 'SessionStart' }) });
      assert.ok(/Most recent session: IDLE\n/.test(cli(only, ['status']).stdout), 'with nothing else, it is still named');
    } finally {
      rmrf(only);
    }
  } finally {
    rmrf(home);
  }
});

it('F1: prune --keep 1 keeps the session with work, with its own recorded rows, and drops the one with only recorded rows', () => {
  const home = tmpHome();
  try {
    workThenIdle(home);
    const r = cli(home, ['prune', '--keep', '1']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const rows = readEvents(home);
    assert.deepStrictEqual([...new Set(rows.map((e) => e.session_id))], ['WORK'], r.stdout);
    assert.ok(rows.some((e) => e.type === 'hook_event' && e.hook === 'SessionEnd'), 'its own recorded row kept');
    assert.ok(rows.some((e) => e.type === 'turn_claim'), 'its work kept');
  } finally {
    rmrf(home);
  }
});

// F2 (Fable's D4, D7): the fields the hooks reference gives that the recorder dropped, and a check it lacked.
it('F2: inside a subagent a row says which (sub_agent_id, sub_agent_type, never a top-level agent_id); every row keeps cwd', () => {
  const home = tmpHome();
  try {
    run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, hook_event_name: 'PermissionDenied', agent_id: 'ag-2', agent_type: 'Explore', tool_name: 'mcp__db__query', tool_input: {}, tool_use_id: 't', reason: 'r', mcp_server: { name: 'db', source: 'project' }, permission_suggestions: [{}, {}] }) });
    const row = readEvents(home)[0];
    // cwd as realCwd gives it (W-D3): '/p' does not exist, so path.resolve's, which on Windows carries the drive (CI, 3970bb7).
    assert.deepStrictEqual([row.sub_agent_id, row.sub_agent_type, row.agent, row.cwd], ['ag-2', 'Explore', 'claude-code', path.resolve('/p')]);
    assert.ok(!('agent_id' in row), 'no top-level agent_id');
    assert.deepStrictEqual(row.fields, { tool_name: 'mcp__db__query', tool_use_id: 't', reason: 'r', mcp_server_name: 'db', mcp_server_source: 'project', permission_suggestions: 2 });
  } finally {
    rmrf(home);
  }
});

it('F2: command_source, SessionStart\'s context and cache fields, and a flat pricing object are kept; a nested one is not', () => {
  const home = tmpHome();
  const env = { ORUNMILA_HOME: home };
  try {
    run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'x', command_source: 'plugin' }) });
    run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'PreSkillShellCommand', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 's', command_name: 'x', command_source: 'skill', invoked_by: 'user' }) });
    run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'SessionStart', source: 'resume', context_tokens: 900, prompt_cache_likely_expired: true, estimated_cache_write_usd: 0.4 }) });
    run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'PostModelSwitch', from_model: 'a', to_model: 'b', pricing: { input_per_mtok: 3, source: 'catalog' } }) });
    run(RECORD, { env, input: JSON.stringify({ ...B, hook_event_name: 'PreModelSwitch', from_model: 'a', to_model: 'b', pricing: { tiers: { secret: 'secret' } } }) });
    const f = (h) => readEvents(home).find((e) => e.hook === h).fields;
    assert.strictEqual(f('UserPromptExpansion').command_source, 'plugin');
    assert.strictEqual(f('PreSkillShellCommand').command_source, 'skill');
    assert.deepStrictEqual(f('SessionStart'), { source: 'resume', context_tokens: 900, prompt_cache_likely_expired: true, estimated_cache_write_usd: 0.4 });
    assert.deepStrictEqual(f('PostModelSwitch').pricing, { input_per_mtok: 3, source: 'catalog' });
    assert.ok(!('pricing' in f('PreModelSwitch')), 'a nested pricing object is left out');
  } finally {
    rmrf(home);
  }
});

it('F2: PostToolBatch keeps a call\'s tool name and id only when each is a string', () => {
  const home = tmpHome();
  try {
    run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, hook_event_name: 'PostToolBatch', tool_calls: [{ tool_name: { text: 'secret body' }, tool_use_id: ['secret'] }, { tool_name: 'Read', tool_use_id: 't1' }] }) });
    assert.deepStrictEqual(readEvents(home)[0].fields, { tool_count: 2, tool_calls: [{ tool_name: null, tool_use_id: null }, { tool_name: 'Read', tool_use_id: 't1' }] });
  } finally {
    rmrf(home);
  }
});

// E4a (Fable's D2): the trail shows the recorded hook events: `trail --json` (and --facts-only) holds the session's
// `hook_events` and their count, each string redacted as the rest of the trail is (the home folder collapsed to ~).
it('E4a: trail --json lists the session\'s recorded hook events, in order, with their count; --facts-only keeps them', () => {
  const home = fs.realpathSync(tmpHome());
  try {
    workThenIdle(home);
    for (const extra of [[], ['--facts-only']]) {
      const r = cli(home, ['trail', '--json', '--session', 'WORK', ...extra]);
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      const t = JSON.parse(r.stdout);
      assert.deepStrictEqual(t.hook_events.map((h) => [h.hook, h.at_turn, h.fields]), [['SessionEnd', 't1', { reason: 'other' }]], extra.join(''));
      assert.ok(typeof t.hook_events[0].ts === 'string' && !('session_id' in t.hook_events[0]));
      assert.strictEqual(t.totals.hook_events, 1);
      assert.strictEqual(t.totals.turns, 1, 'turns as before');
    }
    const idle = JSON.parse(cli(home, ['trail', '--json', '--session', 'IDLE']).stdout);
    assert.deepStrictEqual([idle.totals.turns, idle.hook_events.map((h) => h.hook)], [0, ['SessionStart', 'InstructionsLoaded', 'SessionEnd']]);
  } finally {
    rmrf(home);
  }
});

it('E4a: a path in a recorded hook event is redacted in trail --json, as the trail\'s own paths are', () => {
  const home = fs.realpathSync(tmpHome());
  try {
    const inside = path.join(home, 'work', 'sub');
    run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, session_id: 'R', cwd: path.join(home, 'work'), hook_event_name: 'CwdChanged', old_cwd: path.join(home, 'work'), new_cwd: inside }) });
    const r = cli(home, ['trail', '--json', '--session', 'R']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(!r.stdout.includes(home), r.stdout);
    const h = JSON.parse(r.stdout).hook_events[0];
    assert.strictEqual(h.fields.new_cwd, path.join('~', 'work', 'sub').split(path.sep).join(require('path').sep));
  } finally {
    rmrf(home);
  }
});

// E4b (Fable's D2): the trail page shows the recorded hook events, escaped; a session with none says why there may be
// none; status says how many of the events captured are recorded hook events.
function pageOf(home, session) {
  const out = path.join(home, `${session}.html`);
  const r = cli(home, ['trail', '--session', session, '--out', out]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  return fs.readFileSync(out, 'utf8');
}

it('E4b: the trail page lists the recorded hook events by name and count, each value escaped', () => {
  const home = fs.realpathSync(tmpHome());
  try {
    workThenIdle(home);
    run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, session_id: 'WORK', hook_event_name: 'ConfigChange', source: 'project_settings', file_path: '<b>x</b>.json' }) });
    const html = pageOf(home, 'WORK');
    assert.ok(html.includes('Hook events recorded (2)'), html.slice(-3000));
    assert.ok(html.includes('SessionEnd') && html.includes('ConfigChange') && html.includes('project_settings'));
    assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;.json') && !html.includes('<b>x</b>'), 'escaped');
  } finally {
    rmrf(home);
  }
});

it('E4b: a page whose session has no recorded hook event says none were recorded and why there may be none', () => {
  const home = fs.realpathSync(tmpHome());
  try {
    const env = { ORUNMILA_HOME: home };
    run(HOOK('user-prompt-submit.js'), { env, input: JSON.stringify({ ...B, session_id: 'P', hook_event_name: 'UserPromptSubmit', prompt: 'x' }) });
    run(HOOK('stop.js'), { env, input: JSON.stringify({ ...B, session_id: 'P', hook_event_name: 'Stop', last_assistant_message: 'ok' }) });
    const html = pageOf(home, 'P');
    assert.ok(html.includes('No hook events recorded for this session'), html.slice(-3000));
    assert.ok(html.includes('2.1.64'));
  } finally {
    rmrf(home);
  }
});

it('E4b: the page counts each hook, names a row\'s subagent and turn, and shows at most 500 rows, saying so', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const sub = { ts: 't0', hook: 'SubagentStop', at_turn: 't3', sub_agent_id: 'a1', sub_agent_type: 'Explore', fields: { tools: ['Read', 'Bash'] } };
  const many = Array.from({ length: 500 }, (_, i) => ({ ts: `t${i + 1}`, hook: 'FileChanged', at_turn: null, fields: { event: 'change' } }));
  const html = renderSessionHtml('S', [], { turns: [], hook_events: [sub, ...many], totals: {} });
  assert.ok(html.includes('Hook events recorded (501)'), html.slice(-3000));
  assert.ok(html.includes('SubagentStop 1 &middot; FileChanged 500'), 'count by hook');
  assert.ok(html.includes('Explore a1') && html.includes('after or in t3') && html.includes('tools=<code>Read, Bash</code>'), 'row');
  assert.ok(html.includes('no turn on record when recorded') && !html.includes('before the first turn'), 'no turn record (F6: as the data says)');
  assert.strictEqual(html.split('<span class="trail-channel">').length - 1, 500, 'rows shown');
  assert.ok(html.includes('The first 500 of 501 are shown'), 'says so');
});

// F3 (Fable's D3, LD445): every project on one Orunmila home runs the one copy `runtime/current` names. An install by
// another version replaces it for all of them; one by an older version leaves hooks a newer one wrote naming a script
// the copy lacks. Install refuses to move a home back to an older version unless asked; status names the cause.
const currentOf = (t) => fs.readFileSync(path.join(t.home, '.orunmila', 'runtime', 'current'), 'utf8').trim();
function setCurrent(t, folder, from) {
  const dir = path.join(t.home, '.orunmila', 'runtime', folder);
  if (from) fs.cpSync(path.join(t.home, '.orunmila', 'runtime', from), dir, { recursive: true });
  else fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(t.home, '.orunmila', 'runtime', 'current'), folder + '\n');
}

it('F3: install refuses to move a home that runs a newer Orunmila back to this one, unless --allow-older', () => {
  const t = scratch();
  const proj2 = fs.mkdtempSync(path.join(require('os').tmpdir(), 'f3-proj2-'));
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    const mine = currentOf(t);
    setCurrent(t, '0.0.1_bbbbbbbbbbbb');
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0, 'an older copy in use is replaced, as before');
    assert.strictEqual(currentOf(t), mine);
    setCurrent(t, '99.0.0_aaaaaaaaaaaa');
    const r = installIn(proj2, t.home, ['--claude-version', '2.1.336']);
    const out = r.stdout + r.stderr;
    assert.strictEqual(r.status, 1, out);
    assert.ok(out.includes('runs Orunmila 99.0.0') && out.includes('orunmila install --allow-older') && out.includes('Nothing was written'), out);
    assert.strictEqual(currentOf(t), '99.0.0_aaaaaaaaaaaa');
    assert.ok(!fs.existsSync(path.join(proj2, '.claude')), 'nothing written in the project');
    const r2 = installIn(proj2, t.home, ['--claude-version', '2.1.336', '--allow-older']);
    assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
    assert.strictEqual(currentOf(t), mine);
  } finally {
    done(t);
    rmrf(proj2);
  }
});

it('F3: status names a home whose copy lacks a hook\'s script as moved by another version, and the way back', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    setCurrent(t, '1.0.0_cccccccccccc', currentOf(t));
    fs.rmSync(path.join(t.home, '.orunmila', 'runtime', '1.0.0_cccccccccccc', 'src', 'capture', 'claude-code', 'record-event.js'));
    const r = statusIn(t, '2.1.336');
    assert.strictEqual(r.status, 1, r.stdout);
    assert.ok(r.stdout.includes('26 hooks name a script that is not there'), r.stdout);
    assert.ok(r.stdout.includes("This home's copy of Orunmila is 1.0.0") && r.stdout.includes('has no src/capture/claude-code/record-event.js'), r.stdout);
    // F7 (Fable's round 2, N1): the version that first ships the script, never the reader's own.
    assert.strictEqual(require('../src/runtime/install').SCRIPT_SINCE['src/capture/claude-code/record-event.js'], '1.2.0');
    assert.ok(r.stdout.includes('Run orunmila install with Orunmila 1.2.0 or later'), r.stdout);
    // RN-HK34 (the 1.2.0 release's mutation gate, run 48359759555): the same, read by a copy whose own version is not the
    // script's. From 1.2.0 the two were equal, so a status naming the reader's own version read as right, and the mutant
    // that does so survived on every OS.
    const preload = path.join(t.home, 'reader-version.js');
    fs.writeFileSync(preload, `require(${JSON.stringify(path.join(__dirname, '..', 'package.json'))}).version = '0.0.0-reader';\n`);
    const other = spawnSync(process.execPath, ['--require', preload, BIN, 'status'], { cwd: t.proj, encoding: 'utf8', env: { ...process.env, HOME: t.home, USERPROFILE: t.home, ORUNMILA_HOME: path.join(t.home, '.orunmila'), ORUNMILA_CLAUDE_VERSION: '2.1.336' } });
    assert.ok(other.stdout.includes('Run orunmila install with Orunmila 1.2.0 or later'), other.stdout);
    assert.ok(!other.stdout.includes('0.0.0-reader or later'), 'never the reader\'s own version: ' + other.stdout);
    assert.ok(!r.stdout.includes("a package runner's cache"), 'not the cache');
    fs.rmSync(path.join(t.home, '.orunmila', 'runtime', '1.0.0_cccccccccccc'), { recursive: true });
    const gone = statusIn(t, '2.1.336');
    assert.ok(gone.stdout.includes("a package runner's cache") && !gone.stdout.includes("This home's copy"), 'a copy that is gone: the cache, as before');
  } finally {
    done(t);
  }
});

// F4 (Fable's D10): Claude Code warns about an event it does not have and skips that entry (the settings docs, "Fix a
// broken settings file"); it does not refuse the file. The feedback drop names the repository package.json names.
it('F4: install and status say Claude Code warns about an event it lacks and skips it, never that it refuses the file', () => {
  const t = scratch();
  try {
    const u = installIn(t.proj, t.home, ['--claude-version', 'unknown']);
    assert.ok(u.stdout.includes('a Claude Code without them warns about each and skips it') && !u.stdout.includes('may refuse'), u.stdout);
    rmrf(path.join(t.proj, '.claude'));
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    const r = statusIn(t, '2.1.100');
    assert.strictEqual(r.status, 1, r.stdout);
    assert.ok(r.stdout.includes('it does not have them, and warns about each in this settings file'), r.stdout);
    assert.ok(r.stdout.includes('which Claude Code 2.1.100 does not have\x1b[0m: it warns about each in this settings file and skips it.'), r.stdout);
    assert.ok(!r.stdout.includes('may refuse'), r.stdout);
  } finally {
    done(t);
  }
});

it('F4: the feedback drop names the repository package.json names', () => {
  const pkg = require('../package.json');
  assert.strictEqual(require('../src/feedback').REPO_URL, pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, ''));
});

// F5 (Fable's D1, the dashboard): a session holding only recorded hook events is listed after every session with work,
// as `status` and `prune` rank it since F1; sessions with work are ranked by their last row that is not one.
it('F5: the dashboard lists a session with work before a newer one holding only recorded hook events', async () => {
  const http = require('http');
  const { spawn } = require('child_process');
  const { sleep } = require('./helpers');
  const home = fs.realpathSync(tmpHome());
  const row = (o) => JSON.stringify({ agent: 'claude-code', source: 'hook', ...o }) + '\n';
  fs.writeFileSync(path.join(home, 'events.jsonl'), [
    row({ session_id: 'aaaa0001', turn_id: 't1', type: 'user_prompt', ts: '2026-12-07T10:00:00.000Z', text: 'go' }),
    row({ session_id: 'bbbb0002', turn_id: 't1', type: 'user_prompt', ts: '2026-12-07T09:00:00.000Z', text: 'go' }),
    row({ session_id: 'bbbb0002', type: 'hook_event', hook: 'SessionEnd', ts: '2026-12-07T10:30:00.000Z', fields: {} }),
    row({ session_id: 'cccc0003', type: 'hook_event', hook: 'SessionStart', ts: '2026-12-07T11:00:00.000Z', fields: {} }),
    row({ session_id: 'cccc0003', type: 'hook_event', hook: 'SessionEnd', ts: '2026-12-07T11:01:00.000Z', fields: {} }),
  ].join(''));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: home, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:\d+/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const body = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/api/sessions' }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => resolve(b));
    }).on('error', reject));
    assert.deepStrictEqual(JSON.parse(body).map((s) => s.id), ['aaaa0001', 'bbbb0002', 'cccc0003'], body.slice(0, 500));
  } finally {
    child.kill('SIGKILL');
    rmrf(home);
  }
});

it('E4b: status says how many of the events captured are recorded hook events', () => {
  const home = tmpHome();
  try {
    workThenIdle(home);
    const r = cli(home, ['status']);
    const n = readEvents(home).length;
    assert.ok(r.stdout.includes(`Events captured: ${n} (4 of them recorded hook events)\n`), r.stdout);
  } finally {
    rmrf(home);
  }
});

// F6 (Fable's round 2: N2, N3, D4, D5; the surface sweep's S-3, S-4): the words the commands print about the recorder.
it('F6: stats says how many of its events are recorded hook events, and adds nothing when there are none', () => {
  const home = tmpHome();
  const none = tmpHome();
  try {
    workThenIdle(home);
    const r = cli(home, ['stats']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`Events: ${readEvents(home).length} (4 of them recorded hook events)\n`), r.stdout);
    const env = { ORUNMILA_HOME: none };
    run(HOOK('user-prompt-submit.js'), { env, input: JSON.stringify({ ...B, session_id: 'P', hook_event_name: 'UserPromptSubmit', prompt: 'x' }) });
    run(HOOK('stop.js'), { env, input: JSON.stringify({ ...B, session_id: 'P', hook_event_name: 'Stop', last_assistant_message: 'ok' }) });
    const p = cli(none, ['stats']);
    assert.ok(p.stdout.includes(`Events: ${readEvents(none).length}\n`), p.stdout);
  } finally {
    rmrf(home);
    rmrf(none);
  }
});

it('F6: install says the recorder takes all 26 (or how many), that FileChanged records only a watched file, and where the rows show', () => {
  const t = scratch();
  try {
    const r = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`The recorder takes all ${ce.RECORDED.length} of Claude Code's other hook events (async`), r.stdout);
    assert.ok(r.stdout.includes('FileChanged records only a file something else names for Claude Code to watch'), r.stdout);
    // F9 (Fable's round 3, defect 4): stats counts them too.
    assert.ok(r.stdout.includes('The rows show on the trail page ("Hook events recorded"), in orunmila trail --json (hook_events), and in orunmila status and orunmila stats (their count).'), r.stdout);
    rmrf(path.join(t.proj, '.claude'));
    const older = ce.recordedFor('2.1.64');
    const o = installIn(t.proj, t.home, ['--claude-version', '2.1.64']);
    assert.strictEqual(o.status, 0, o.stdout + o.stderr);
    assert.ok(o.stdout.includes(`The recorder takes ${older.wire.length} of Claude Code's other ${ce.RECORDED.length} hook events (async`), o.stdout);
    assert.strictEqual(o.stdout.includes('FileChanged records only'), older.wire.includes('FileChanged'), o.stdout);
  } finally {
    done(t);
  }
});

it('F6: install --intake, and status on a file with the intake alone, say the recorder is not there and that install adds it', () => {
  const t = scratch();
  try {
    const r = installIn(t.proj, t.home, ['--intake', '--claude-version', '2.1.336']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    // F9: the advice names the version it holds for.
    assert.ok(r.stdout.includes(`The recorder (Claude Code's other ${ce.RECORDED.length} hook events) is not part of the intake's hooks: orunmila install adds it (all ${ce.RECORDED.length} for Claude Code 2.1.336).`), r.stdout);
    const s = statusIn(t, '2.1.336');
    assert.ok(s.stdout.includes(`  Recorder: not in this file (the intake's hooks are not the recorder's: of the ${ce.RECORDED.length} events it records they carry 3, for the intake's own record): orunmila install adds it (all ${ce.RECORDED.length} for Claude Code 2.1.336)\n`), s.stdout);
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0, 'the advice holds');
    assert.deepStrictEqual(recEvents(settingsOf(t.proj)), [...ce.RECORDED].sort());
  } finally {
    done(t);
  }
});

it('F6: trail --json keeps a recorded event\'s prompt_id and permission_mode, and has neither key when the row has none', () => {
  const home = fs.realpathSync(tmpHome());
  try {
    const env = { ORUNMILA_HOME: home };
    run(RECORD, { env, input: JSON.stringify({ ...B, session_id: 'R', hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'hi', prompt_id: 'pr-1', permission_mode: 'plan' }) });
    const { prompt_id: _p, permission_mode: _m, ...bare } = B;
    run(RECORD, { env, input: JSON.stringify({ ...bare, session_id: 'R', hook_event_name: 'SessionEnd', reason: 'other' }) });
    const r = cli(home, ['trail', '--json', '--session', 'R']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const [a, b] = JSON.parse(r.stdout).hook_events;
    assert.deepStrictEqual([a.prompt_id, a.permission_mode], ['pr-1', 'plan']);
    assert.ok(!('prompt_id' in b) && !('permission_mode' in b), JSON.stringify(b));
  } finally {
    rmrf(home);
  }
});

// F7 (Fable's round 2, N1): a hook script a version first ships cannot be published under an older version number, or
// F3's refusal could not tell the two apart. prepublishOnly runs the check first.
it('F7: the version check refuses a package.json below a script\'s first version, and passes one at or above it', () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'f7-'));
  try {
    const at = (version) => {
      const p = path.join(dir, 'package.json');
      fs.writeFileSync(p, JSON.stringify({ name: 'orunmila', version }));
      return spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'version-floor.js'), '--package', p], { encoding: 'utf8' });
    };
    const low = at('1.1.1');
    assert.strictEqual(low.status, 1, low.stdout + low.stderr);
    assert.ok((low.stdout + low.stderr).includes('package.json says 1.1.1, below 1.2.0, the first version to ship src/capture/claude-code/record-event.js'), low.stdout + low.stderr);
    for (const v of ['1.2.0', '1.10.0', '2.0.0']) assert.strictEqual(at(v).status, 0, v);
    const odd = at('not-a-version');
    assert.ok(odd.status === 1 && odd.stderr.includes('is not a version this check reads'), 'a version it cannot read is refused, saying so: ' + odd.stderr);
    assert.ok(require('../package.json').scripts.prepublishOnly.startsWith('node scripts/version-floor.js && '), 'runs first at publish');
  } finally {
    rmrf(dir);
  }
});

// F8 (the surface sweep's S-6, S-7, S-8; Fable's round 2, D2 and N6): the pages a user reads first name the recorder in
// the Glove; the guide counts the recorder's limits right and names the readers that leave its rows out (each checked
// on a scratch session: json, laws --check, report and the feedback drop hold no hook_event).
it('F8: README, SKILL.md and START.md name the recorder in the Glove; the guide counts five limits and names the readers without the rows', () => {
  const doc = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\s+/g, ' ');
  const glove = "On Claude Code (2.1.64 and later) it also records the session's other hook events";
  for (const f of ['README.md', 'SKILL.md', 'docs/START.md']) assert.ok(doc(f).includes(glove), f);
  const guide = doc('docs/GUIDE.md');
  assert.ok(guide.includes('Five limits of the recorder.') && !guide.includes('Four limits of the recorder.'), 'the count');
  assert.ok(guide.includes('`orunmila report`, `orunmila json`, `orunmila laws --check` and `orunmila feedback` leave them out'), 'the readers');
  assert.ok(guide.includes('`orunmila status` and `orunmila stats` say how many there are'), 'stats too');
});

// F9 (Fable's round 3, defects 1 and 4, and its note on stats): "orunmila install adds it" was said whatever the
// version; a plain install writes the recorder only for a version it knows, and none below 2.1.64. Stats with no
// reconciled turn said nothing of the events it holds.
it('F9: status on a file with the intake alone says how install would add the recorder for the version found', () => {
  const t = scratch();
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--intake', '--claude-version', '2.1.336']).status, 0);
    const old = statusIn(t, '2.1.50');
    assert.ok(old.stdout.includes(`  Recorder: not in this file (the intake's hooks are not the recorder's: of the ${ce.RECORDED.length} events it records they carry 3, for the intake's own record): Claude Code 2.1.50 can record none of them (the recorder needs 2.1.64 or later): update Claude Code, then orunmila install adds it\n`), old.stdout);
    const unknown = statusIn(t, 'unknown');
    assert.ok(unknown.stdout.includes('  Recorder: not in this file (') && unknown.stdout.includes('): orunmila install --claude-version X.Y.Z adds it (a plain install writes it only for a Claude Code version it knows)\n'), unknown.stdout);
    const some = ce.recordedFor('2.1.100').wire.length;
    assert.ok(statusIn(t, '2.1.100').stdout.includes(`: orunmila install adds it (${some} of the ${ce.RECORDED.length} for Claude Code 2.1.100)\n`), 'some of them');
    // Each piece of advice holds: below 2.1.64 a plain install writes no recorder hook.
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.50']).status, 0);
    assert.deepStrictEqual(recEvents(settingsOf(t.proj)), []);
  } finally {
    done(t);
  }
});

it('F9: install --intake says how a plain install would add the recorder for the version it found', () => {
  for (const [v, words] of [['2.1.50', 'Claude Code 2.1.50 can record none of them (the recorder needs 2.1.64 or later): update Claude Code, then orunmila install adds it.'], ['unknown', 'orunmila install --claude-version X.Y.Z adds it (a plain install writes it only for a Claude Code version it knows).']]) {
    const t = scratch();
    try {
      const r = installIn(t.proj, t.home, ['--intake', '--claude-version', v]);
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.ok(r.stdout.includes(`The recorder (Claude Code's other ${ce.RECORDED.length} hook events) is not part of the intake's hooks: ${words}\n`), v + r.stdout);
    } finally {
      done(t);
    }
  }
});

it('F9: stats with no reconciled turn still says how many events it holds, and how many are recorded hook events', () => {
  const home = tmpHome();
  const empty = tmpHome();
  try {
    for (const ev of ['SessionStart', 'SessionEnd']) run(RECORD, { env: { ORUNMILA_HOME: home }, input: JSON.stringify({ ...B, session_id: 'IDLE', hook_event_name: ev }) });
    const r = cli(home, ['stats']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('No reconciled sessions yet') && r.stdout.includes('Events captured: 2 (2 of them recorded hook events)\n'), r.stdout);
    const e = cli(empty, ['stats']);
    assert.ok(e.stdout.includes('No reconciled sessions yet') && !e.stdout.includes('Events captured'), 'nothing held: nothing more said');
  } finally {
    rmrf(home);
    rmrf(empty);
  }
});

// F10 (Fable's round 3, item 3e): `json` and `feedback` named the agent from `agent_id` on any row of the whole log;
// rows carry `agent` (87,877 of 87,877 on one user's machine, none with agent_id), so it was null for every session.
// A Sentinel row names the Sentinel, never the agent; stats took a session's first row with `agent`, so a session
// whose record opened on a Sentinel row was counted under fs-sentinel.
const sentinelRow = (sid, ts) => JSON.stringify({ ts, session_id: sid, turn_id: 't1', agent: 'fs-sentinel', source: 'fs-sentinel', type: 'sentinel_watch', says: 'started' }) + '\n';

it("F10: a session's agent is its last row naming an adapter, never the Sentinel or another session's; else the header's", () => {
  assert.strictEqual(agents.agentOf([{ agent: 'claude-code' }, { agent: 'fs-sentinel' }]), 'claude-code');
  assert.strictEqual(agents.agentOf([{ agent: 'cursor' }, { agent: 'claude-code' }, {}]), 'claude-code', 'the last one');
  assert.strictEqual(agents.agentOf([{ agent: 'fs-sentinel' }, { agent: 'acme' }, { agent_id: 'claude-code' }]), null);
  assert.strictEqual(agents.agentOf([], { agent: { name: 'claude-code', version: null } }), 'claude-code', 'the header');
  assert.strictEqual(agents.agentOf([{ agent: 'cursor' }], { agent: { name: 'claude-code' } }), 'cursor', 'rows first');
  for (const h of [null, {}, { agent: null }, { agent: { name: '' } }]) assert.strictEqual(agents.agentOf(undefined, h), null, JSON.stringify(h));
});

// F13 (Fable's round 5, item 4): the header's name counts only when it is an adapter's id, as a row's does.
it("F13: a header naming the Sentinel or an agent with no adapter names no agent", () => {
  for (const name of ['fs-sentinel', 'made-up-agent', 'constructor']) assert.strictEqual(agents.agentOf([], { agent: { name } }), null, name);
  assert.strictEqual(agents.agentOf([], { agent: { name: 'cursor' } }), 'cursor');
});

it('F10: json and the feedback drop name the session\'s agent, from its own rows, past a Sentinel row and another session', () => {
  const home = fs.realpathSync(tmpHome());
  try {
    workThenIdle(home);
    fs.appendFileSync(path.join(home, 'events.jsonl'), sentinelRow('WORK', '2026-12-07T12:00:00.000Z') + JSON.stringify({ ts: '2026-12-07T12:00:01.000Z', session_id: 'OTHER', turn_id: 't1', agent: 'cursor', source: 'hook', type: 'user_prompt', text: 'x' }) + '\n');
    const j = cli(home, ['json', '--session', 'WORK']);
    assert.strictEqual(j.status, 0, j.stdout + j.stderr);
    assert.strictEqual(JSON.parse(j.stdout).agent, 'claude-code', j.stdout.slice(0, 300));
    const dir = path.join(home, 'drop');
    const f = cli(home, ['feedback', '--session', 'WORK', '--dir', dir]);
    assert.strictEqual(f.status, 0, f.stdout + f.stderr);
    const wrote = f.stdout.split('\n')[0];
    assert.ok(wrote.startsWith('Wrote '), f.stdout);
    assert.strictEqual(JSON.parse(fs.readFileSync(wrote.slice('Wrote '.length), 'utf8')).agent, 'claude-code');
  } finally {
    rmrf(home);
  }
});

it('F10: stats counts a session whose record opens on a Sentinel row under its agent, not under fs-sentinel', () => {
  const home = tmpHome();
  try {
    fs.writeFileSync(path.join(home, 'events.jsonl'), sentinelRow('WORK', '2026-12-07T09:00:00.000Z'));
    workThenIdle(home);
    const r = cli(home, ['stats']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('--- claude-code (1 session, 1 turn) ---') && !r.stdout.includes('--- fs-sentinel'), r.stdout);
  } finally {
    rmrf(home);
  }
});

/** The Glossary tab as a reader sees it: the page's own renderGlossary, run against a stub element. */
function glossaryHtml() {
  const page = require('../src/render/trail-visual').renderTrailVisual({});
  const start = page.indexOf('function renderGlossary(){');
  assert.ok(start > 0, 'the page has a renderGlossary');
  let depth = 0;
  let quote = null;
  let end = -1;
  for (let i = page.indexOf('{', start); i < page.length && end < 0; i++) {
    const c = page[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (c === '/' && page[i + 1] === '/') {
      const nl = page.indexOf('\n', i); // a line comment: its apostrophes open nothing
      i = nl < 0 ? page.length : nl; // HR6 (T7): a comment at the very end ends the scan, never restarts it
    }
    else if (c === "'" || c === '"') quote = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) end = i + 1;
  }
  const el = { innerHTML: '' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ctx = { document: { getElementById: () => el }, P: { stain: {}, channel: {}, glyph: {} }, escjs: esc };
  require('vm').runInNewContext(`${page.slice(start, end)}; renderGlossary();`, ctx);
  return el.innerHTML;
}

// F14 (the hooks round's close-out sweep): the trail page lists "Hook events recorded", and its glossary did not define
// it; its Glove was "each prompt, tool call, command and claim", as README and START were before F8.
it('F14: the trail glossary defines "Hook events recorded", and its Glove names the recorder', () => {
  const html = glossaryHtml();
  const entry = (term) => (html.split(`<b>${term}</b>: `)[1] || '').split('</div>')[0];
  const { ASYNC_FLOOR } = require('../src/capture/claude-events');
  assert.ok(entry('The Glove').includes(`On Claude Code (${ASYNC_FLOOR} and later) it also records the session`), entry('The Glove'));
  const hooks = entry('Hook events recorded');
  for (const words of ['recorder', 'Recorded, not judged', 'orunmila trail --json']) assert.ok(hooks.includes(words), `${words}: ${hooks}`);
});

// HR7 (LD463; research hook-visibility-2026-12-07): a print-mode `/compact` exits about 0.8 s after PostCompact; written
// async, its row was lost in 2 runs of 2, and written in the foreground it was kept (1 of 1). PostCompact has no decision
// control, so in the foreground it still cannot steer the agent. Every other recorded event stays async (LD438).
it('HR7: PostCompact is recorded in the foreground, every other recorded event in the background, and install says why', () => {
  assert.deepStrictEqual(Object.keys(ce.FOREGROUND), ['PostCompact']);
  const t = scratch();
  try {
    const r = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const s = settingsOf(t.proj);
    for (const ev of ce.RECORDED) assert.strictEqual(s.hooks[ev][0].hooks[0].async, ev === 'PostCompact' ? undefined : true, ev);
    assert.ok(r.stdout.includes('PostCompact is recorded in the foreground: Claude Code can exit right after it'), r.stdout);
  } finally {
    done(t);
  }
});

// HR7b (the claim-reality close-out's cold verify): an install run again skipped any event the recorder was already on, so
// a PostCompact entry an earlier build wrote async stayed async, and its row could still be lost. Orunmila's own recorder
// entries are brought in line with asyncFor, both ways; the user's own hooks on the same event are left as they are.
it("HR7b: an install run again brings the recorder's own entries in line with asyncFor, says which, and leaves the user's own", () => {
  const t = scratch();
  const file = () => path.join(t.proj, '.claude', 'settings.json');
  try {
    assert.strictEqual(installIn(t.proj, t.home, ['--claude-version', '2.1.336']).status, 0);
    const s = settingsOf(t.proj);
    s.hooks.PostCompact[0].hooks[0].async = true; // as a build before HR7 wrote it
    delete s.hooks.SessionEnd[0].hooks[0].async; // the other way
    const mine = { matcher: '*', hooks: [{ type: 'command', command: 'node ./mine.js', async: true }] };
    s.hooks.PostCompact.push(mine); // the user's own, async by their choice
    fs.writeFileSync(file(), JSON.stringify(s, null, 2));
    const r = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const after = settingsOf(t.proj);
    assert.strictEqual(after.hooks.PostCompact[0].hooks[0].async, undefined, 'PostCompact: foreground');
    assert.strictEqual(after.hooks.SessionEnd[0].hooks[0].async, true, 'SessionEnd: async');
    assert.deepStrictEqual(after.hooks.PostCompact[1], mine, "the user's own kept");
    for (const ev of ce.RECORDED) assert.strictEqual(after.hooks[ev][0].hooks[0].async, ce.asyncFor(ev) ? true : undefined, ev);
    assert.ok(r.stdout.includes('Now in the foreground: the recorder on PostCompact.'), r.stdout);
    assert.ok(r.stdout.includes('Now async: the recorder on SessionEnd.'), r.stdout);
    const before = fs.readFileSync(file(), 'utf8');
    const again = installIn(t.proj, t.home, ['--claude-version', '2.1.336']);
    assert.strictEqual(again.status, 0, again.stdout + again.stderr);
    assert.strictEqual(fs.readFileSync(file(), 'utf8'), before, 'nothing to bring in line: nothing written');
    assert.ok(!again.stdout.includes('Now in the foreground') && !again.stdout.includes('Now async'), again.stdout);
  } finally {
    done(t);
  }
});

runAll();
