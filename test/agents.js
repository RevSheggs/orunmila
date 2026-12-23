// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/agents.js
 *
 * Covers the agent-agnostic capture layer added by the multi-agent refactor:
 *   - the adapter registry (src/capture/agents.js): tool classification across
 *     agents' differing tool names, and the liberal field accessors;
 *   - the shared core helpers (src/capture/core.js): host parsing, failure
 *     detection, read provenance;
 *   - the universal connector (src/capture/connector.js) end-to-end for a
 *     NON-Claude agent (Cursor), proving a foreign payload shape becomes the
 *     same canonical events with the right `agent` stamp.
 *
 * This is the regression guard for "adding an agent is data, not a fork": if a
 * default field name or tool-name union regresses, a foreign agent silently
 * stops capturing, and these tests catch it.
 */

const { assert, fs, path, tmpHome, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const agents = require('../src/capture/agents');
const core = require('../src/capture/core');

const CONNECTOR = 'src/capture/connector.js';

function readEvents(home) {
  const p = path.join(home, 'events.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
}

// --- registry: tool classification ----------------------------------------

it('agents: classifyTool maps each agent\'s write tool to "write"', () => {
  const c = agents.defaultClassifyTool;
  for (const name of ['Write', 'Edit', 'MultiEdit', 'edit_file', 'apply_patch', 'str_replace_editor']) {
    assert.strictEqual(c(name, {}), 'write', `${name} should be write`);
  }
});

it('agents: classifyTool maps reads, pattern-reads, commands distinctly', () => {
  const c = agents.defaultClassifyTool;
  assert.strictEqual(c('Read', {}), 'read');
  assert.strictEqual(c('read_file', {}), 'read');
  assert.strictEqual(c('view_file', {}), 'read');
  assert.strictEqual(c('list_dir', {}), 'read');
  assert.strictEqual(c('Grep', {}), 'pattern_read');
  assert.strictEqual(c('codebase_search', {}), 'pattern_read');
  assert.strictEqual(c('find_by_name', {}), 'pattern_read');
  assert.strictEqual(c('grep_search', {}), 'pattern_read');
  assert.strictEqual(c('Bash', {}), 'command');
  assert.strictEqual(c('run_terminal_cmd', {}), 'command');
  assert.strictEqual(c('run_command', {}), 'command');
});

it('agents: classifyTool detects network by tool name, mcp, and outbound url input', () => {
  const c = agents.defaultClassifyTool;
  assert.strictEqual(c('WebFetch', {}), 'network');
  assert.strictEqual(c('mcp__browser__navigate', {}), 'network');
  assert.strictEqual(c('some_unknown_tool', { url: 'https://x.com' }), 'network');
  assert.strictEqual(c('ExitPlanMode', {}), 'tool', 'unknown non-network tool falls through');
});

it('agents: default field accessors read Claude names AND alternatives', () => {
  const f = agents.defaultFields;
  assert.strictEqual(f.sessionId({ session_id: 'A' }), 'A');
  assert.strictEqual(f.sessionId({ sessionId: 'B' }), 'B');
  assert.strictEqual(f.sessionId({ conversation_id: 'C' }), 'C', 'cursor-style id');
  assert.strictEqual(f.sessionId({}), 'unknown', 'no id → unknown');
  assert.strictEqual(f.toolName({ tool_name: 'Write' }), 'Write');
  assert.strictEqual(f.toolName({ toolName: 'Edit' }), 'Edit');
  assert.strictEqual(f.toolName({ tool: 'edit_file' }), 'edit_file');
  assert.strictEqual(f.toolName({}), '');
  assert.deepStrictEqual(f.toolInput({ tool_input: { a: 1 } }), { a: 1 });
  assert.deepStrictEqual(f.toolInput({ toolInput: { b: 2 } }), { b: 2 });
  assert.deepStrictEqual(f.toolInput({ input: { c: 3 } }), { c: 3 });
  assert.deepStrictEqual(f.toolInput({ arguments: { d: 4 } }), { d: 4 });
  assert.deepStrictEqual(f.toolInput({}), {});
  assert.strictEqual(f.filePath({ file_path: '/a' }), '/a');
  assert.strictEqual(f.filePath({ path: '/b' }), '/b');
  assert.strictEqual(f.filePath({ filePath: '/c' }), '/c');
  assert.strictEqual(f.filePath({ target_file: '/x.js' }), '/x.js', 'cursor write target');
  assert.strictEqual(f.filePath({}), null);
  assert.strictEqual(f.prompt({ prompt: 'hi' }), 'hi');
  assert.strictEqual(f.prompt({ user_prompt: 'hey' }), 'hey');
  assert.strictEqual(f.prompt({ message: 'yo' }), 'yo');
  assert.strictEqual(f.prompt({ text: 'sup' }), 'sup');
  assert.strictEqual(f.prompt({}), '');
  assert.strictEqual(f.subAgentId({ agent_id: 'a1' }), 'a1');
  assert.strictEqual(f.subAgentId({ agentId: 'a2' }), 'a2');
  assert.strictEqual(f.subAgentId({ sub_agent_id: 'a3' }), 'a3');
  assert.strictEqual(f.subAgentId({}), null);
  assert.strictEqual(f.subAgentType({ agent_type: 't1' }), 't1');
  assert.strictEqual(f.subAgentType({ agentType: 't2' }), 't2');
  assert.strictEqual(f.subAgentType({ sub_agent_type: 't3' }), 't3');
  assert.strictEqual(f.subAgentType({}), null);
  assert.strictEqual(f.transcriptPath({ transcript_path: '/a' }), '/a');
  assert.strictEqual(f.transcriptPath({ transcriptPath: '/b' }), '/b');
  assert.strictEqual(f.transcriptPath({ transcript: '/c' }), '/c');
  assert.strictEqual(f.transcriptPath({}), null);
  assert.strictEqual(f.command({ command: 'ls' }), 'ls');
  assert.strictEqual(f.command({ cmd: 'pwd' }), 'pwd');
  assert.strictEqual(f.command({ script: 'echo' }), 'echo');
  assert.strictEqual(f.command({}), '');
  assert.strictEqual(f.pattern({ pattern: '*.js' }), '*.js');
  assert.strictEqual(f.pattern({ query: 'foo' }), 'foo');
  assert.strictEqual(f.pattern({ regex: 'bar' }), 'bar');
  assert.strictEqual(f.pattern({ glob: '**' }), '**');
  assert.strictEqual(f.pattern({}), null);
  assert.strictEqual(f.url({ url: 'https://a' }), 'https://a');
  assert.strictEqual(f.url({ uri: 'https://b' }), 'https://b');
  assert.strictEqual(f.url({ query: 'search' }), 'search');
  assert.strictEqual(f.url({}), null);
  assert.strictEqual(f.exitCode({ exit_code: 0 }), 0);
  assert.strictEqual(f.exitCode({ exitCode: 1 }), 1);
  assert.strictEqual(f.exitCode({ code: 2 }), 2);
  assert.strictEqual(f.exitCode({ success: false }), 1, 'boolean success → exit 1');
  assert.strictEqual(f.exitCode({ success: true }), 0);
  assert.strictEqual(f.exitCode({}), null, 'no signal → unknown, never fabricated');
});

it('agents: getAdapter is case-insensitive and defaults to claude-code; unknown → null', () => {
  assert.strictEqual(agents.getAdapter('CURSOR').id, 'cursor');
  assert.strictEqual(agents.getAdapter(undefined).id, 'claude-code');
  assert.strictEqual(agents.getAdapter('does-not-exist'), null);
});

it('agents: every adapter declares the four lifecycle phases, or says why it has no pre-tool one (AS3)', () => {
  for (const { id } of agents.listAgents()) {
    const a = agents.getAdapter(id);
    for (const phase of ['prompt', 'preTool', 'postTool', 'stop']) {
      if (phase === 'preTool' && !a.events.preTool && typeof a.noPreTool === 'string' && a.noPreTool) continue;
      // AS4: an agent with no hooks declares none, and says why.
      if (typeof a.hookless === 'string' && a.hookless) {
        assert.deepStrictEqual(a.events, {}, `${id}: hookless, so no events`);
        continue;
      }
      assert.ok(a.events[phase], `${id} missing ${phase} event`);
    }
  }
});

it('agents: configPath honours --global vs cwd', () => {
  const cursor = agents.getAdapter('cursor');
  assert.strictEqual(
    agents.configPath(cursor, { global: true, home: '/H', cwd: '/W' }),
    path.join('/H', '.cursor', 'hooks.json')
  );
  assert.strictEqual(
    agents.configPath(cursor, { global: false, home: '/H', cwd: '/W' }),
    path.join('/W', '.cursor', 'hooks.json')
  );
});

// --- core helpers ----------------------------------------------------------

it('core: hostOf parses a URL host and returns null for a bare query', () => {
  assert.strictEqual(core.hostOf('https://docs.example.com/x'), 'docs.example.com');
  assert.strictEqual(core.hostOf('how to center a div'), null);
  assert.strictEqual(core.hostOf(null), null);
});

it('core: isFailure is adapter-aware (exit code) with a top-level error fallback', () => {
  const a = agents.getAdapter('claude-code');
  assert.strictEqual(core.isFailure({}, a, { exit_code: 0 }), false);
  assert.strictEqual(core.isFailure({}, a, { exit_code: 2 }), true);
  assert.strictEqual(core.isFailure({ error: 'boom' }, a, {}), true, 'top-level error implies failure');
  assert.strictEqual(core.isFailure({}, a, {}), false, 'no signal → not a failure');
});

it('core: readProvenance hashes a real file and is null for a missing one', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'r.txt');
  fs.writeFileSync(f, 'hello');
  const prov = core.readProvenance(f);
  assert.ok(prov.hash && prov.bytes === 5, 'real file hashed with byte size');
  const missing = core.readProvenance(path.join(dir, 'nope.txt'));
  assert.strictEqual(missing.hash, null);
  rmrf(dir);
});

// --- connector end-to-end for a NON-claude agent (Cursor) ------------------

it('connector: a Cursor session produces canonical events stamped agent:cursor', () => {
  const home = tmpHome();
  const work = tmpDir();
  const file = path.join(work, 'util.js');
  fs.writeFileSync(file, 'export const x = 1;\n');

  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) =>
    run(CONNECTOR, { args: ['cursor', phase], input: JSON.stringify(payload), env });

  C('prompt', { conversation_id: 'C1', prompt: 'add a helper to util.js' });
  C('preTool', { conversation_id: 'C1', tool: 'edit_file', input: { target_file: file } });
  C('postTool', { conversation_id: 'C1', tool: 'edit_file', input: { target_file: file }, result: { success: true } });
  C('postTool', { conversation_id: 'C1', tool: 'run_terminal_cmd', input: { command: 'npm test' }, result: { exit_code: 0, stdout: 'ok' } });
  C('postTool', { conversation_id: 'C1', tool: 'web_search', input: { query: 'https://example.com/docs' }, result: {} });

  const events = readEvents(home);
  assert.ok(events.length >= 4, `expected several events, got ${events.length}`);
  assert.ok(events.every((e) => e.agent === 'cursor'), 'every event stamped agent:cursor');

  const byType = (t) => events.find((e) => e.type === t);
  assert.strictEqual(byType('user_prompt').text, 'add a helper to util.js');
  assert.strictEqual(byType('file_write').path, file);
  assert.strictEqual(byType('command_run').command, 'npm test');
  assert.strictEqual(byType('network_call').host, 'example.com');

  rmrf(home);
  rmrf(work);
});

it('connector: an unknown agent or phase no-ops and exits 0 (never blocks the host)', () => {
  const home = tmpHome();
  const bad = run(CONNECTOR, { args: ['no-such-agent', 'postTool'], input: '{}', env: { ORUNMILA_HOME: home } });
  assert.strictEqual(bad.status, 0);
  const badPhase = run(CONNECTOR, { args: ['cursor', 'no-such-phase'], input: '{}', env: { ORUNMILA_HOME: home } });
  assert.strictEqual(badPhase.status, 0);
  assert.strictEqual(readEvents(home).length, 0, 'misconfigured hook writes nothing');
  rmrf(home);
});

it('cli: install --agent cursor writes a .cursor/hooks.json pointing at the connector', () => {
  const home = tmpHome();
  const work = tmpDir();
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'cursor'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.cursor', 'hooks.json'), 'utf8'));
  // The starter's path is double-quoted so spaces/backslashes in it stay intact
  // on every platform; the connector and its args follow the closing quote (PM2b, LD331).
  // CU1: Cursor's own format, each event a list of commands (test/cursor.js holds the rest).
  assert.ok(cfg.hooks.postToolUse[0].command.includes('orunmila-start.js" src/capture/connector.js cursor postTool'), 'maps postToolUse → postTool');
  assert.ok(cfg.hooks.beforeSubmitPrompt[0].command.includes('" src/capture/connector.js cursor prompt'));
  rmrf(home);
  rmrf(work);
});

it('cli: install --agent claude-code quotes the hook script path (space/backslash safe)', () => {
  // The generated command must double-quote the script path so it survives a
  // path with spaces (C:\Users\Jane Doe\...) and Windows backslash separators.
  const home = tmpHome();
  const work = tmpDir();
  const r = run('bin/orunmila.js', { args: ['install'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.claude', 'settings.json'), 'utf8'));
  const cmd = cfg.hooks.PostToolUse[0].hooks[0].command;
  assert.ok(/^node "/.test(cmd), 'command opens with: node "');
  assert.ok(cmd.includes('orunmila-start.js" src/capture/claude-code/post-tool-use.js'), 'the starter\'s path is closed-quoted, its script after it (PM2b, LD331)');
  rmrf(home);
  rmrf(work);
});

// --- Codex adapter (AS1, agent adapters round, 2026-12-07) --------------------

const CODEX_PATCH = [
  '*** Begin Patch',
  '*** Add File: new.js',
  '+export const fresh = 1;',
  '*** Update File: a.js',
  '@@',
  '-const a = 1;',
  '+const a = 2;',
  '*** Delete File: b.js',
  '*** Update File: c.js',
  '*** Move to: d.js',
  '*** End Patch',
  '',
].join('\n');

it('AS1 agents: patchPaths names every file a Codex patch adds, updates, deletes or moves, each once, in order', () => {
  assert.deepStrictEqual(agents.patchPaths(CODEX_PATCH), ['new.js', 'a.js', 'b.js', 'c.js', 'd.js']);
  assert.deepStrictEqual(agents.patchPaths('*** Update File: a.js\r\n*** Update File: a.js\r\n'), ['a.js'], 'CRLF, and a path named twice is one file');
  assert.deepStrictEqual(agents.patchPaths('*** Update File: dir with space/x.js   \n'), ['dir with space/x.js'], 'spaces inside a path kept, trailing ones dropped');
  for (const none of [undefined, null, 42, {}, '', 'echo hi', '*** Begin Patch\n*** End Patch\n']) assert.deepStrictEqual(agents.patchPaths(none), [], `${JSON.stringify(none)}: no path`);
});

it('AS1 agents: codexResponse reads an "Exit code: N" opening, and invents no code without one', () => {
  assert.deepStrictEqual(agents.codexResponse('Exit code: 1\nWall time: 0.4 seconds\nOutput:\nlint failed\n'), { exit_code: 1, output: 'lint failed\n' });
  assert.deepStrictEqual(agents.codexResponse('Exit code: 0'), { exit_code: 0, output: '' });
  assert.deepStrictEqual(agents.codexResponse('Exit code: 0\nhello\n'), { exit_code: 0, output: 'hello\n' }, 'no Output: line, the rest is the output');
  assert.deepStrictEqual(agents.codexResponse('Success. Updated the following files:\nM a.js\n'), { output: 'Success. Updated the following files:\nM a.js\n' });
  assert.deepStrictEqual(agents.codexResponse('the text said Exit code: 3 later'), { output: 'the text said Exit code: 3 later' }, 'only an opening counts');
  assert.deepStrictEqual(agents.codexResponse('Output:\nExit code: 3\n'), { output: 'Output:\nExit code: 3\n' }, 'a line inside the output is output, not the code');
  assert.deepStrictEqual(agents.codexResponse({ content: [] }), { content: [] }, 'an object is kept');
  assert.deepStrictEqual(agents.codexResponse(undefined), {});
  const codex = agents.getAdapter('codex');
  assert.strictEqual(codex.fields.exitCode(codex.fields.toolResponse({ tool_response: 'Wall time: 1s\nOutput:\nx' })), null, 'unknown stays unknown');
});

it('AS1 connector: one Codex apply_patch that adds, updates, deletes and moves gives one file_write per file, each against its own before', () => {
  const home = tmpHome();
  const work = tmpDir();
  const at = (f) => path.join(work, f);
  fs.writeFileSync(at('a.js'), 'const a = 1;\n');
  fs.writeFileSync(at('b.js'), 'const b = 1;\n');
  fs.writeFileSync(at('c.js'), 'const c = 1;\n');
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['codex', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = { session_id: 'CX1', cwd: work, transcript_path: null, turn_id: 't-1', model: 'm', permission_mode: 'default' };
  const call = { ...common, tool_name: 'apply_patch', tool_use_id: 'call_1', tool_input: { command: CODEX_PATCH } };

  const outs = [];
  outs.push(C('prompt', { ...common, hook_event_name: 'UserPromptSubmit', prompt: 'rename c.js to d.js and tidy up' }));
  outs.push(C('preTool', { ...call, hook_event_name: 'PreToolUse' }));
  fs.writeFileSync(at('new.js'), 'export const fresh = 1;\n');
  fs.writeFileSync(at('a.js'), 'const a = 2;\n');
  fs.rmSync(at('b.js'));
  fs.renameSync(at('c.js'), at('d.js'));
  outs.push(C('postTool', { ...call, hook_event_name: 'PostToolUse', tool_response: 'Success. Updated the following files:\nA new.js\nM a.js\nD b.js\nM d.js\n' }));
  outs.push(C('stop', { ...common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Renamed c.js to d.js.' }));

  for (const o of outs) {
    assert.strictEqual(o.status, 0);
    assert.strictEqual(o.stdout, '', 'Codex hooks print nothing (AD4)');
  }
  const writes = readEvents(home).filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(writes.map((w) => path.basename(w.path)), ['new.js', 'a.js', 'b.js', 'c.js', 'd.js']);
  const diff = (f) => writes.find((w) => path.basename(w.path) === f).diff;
  assert.ok(/\+export const fresh = 1;/.test(diff('new.js')), diff('new.js'));
  assert.ok(/-const a = 1;/.test(diff('a.js')) && /\+const a = 2;/.test(diff('a.js')), diff('a.js'));
  assert.ok(/-const b = 1;/.test(diff('b.js')), 'the deleted file shows its lines going');
  assert.ok(/-const c = 1;/.test(diff('c.js')) && /\+const c = 1;/.test(diff('d.js')), 'a move is the old name emptied and the new one filled');
  assert.ok(writes.every((w) => w.agent === 'codex' && w.call_id === 'call_1'));
  const claim = readEvents(home).find((e) => e.type === 'turn_claim');
  assert.strictEqual(claim.text, 'Renamed c.js to d.js.');
  assert.ok(!claim.claim_unconfirmed, 'the Stop payload carried the text');
  assert.ok(fs.readFileSync(path.join(home, 'last-turn-report.txt'), 'utf8').length > 0, 'the report goes to the last-turn file');
  rmrf(home);
  rmrf(work);
});

it('AS1 cli: install --agent codex writes .codex/hooks.json in Codex\'s group layout, keeps the user\'s hooks, and does not double on a second run', () => {
  const home = tmpHome();
  const work = tmpDir();
  fs.mkdirSync(path.join(work, '.codex'), { recursive: true });
  const theirs = { matcher: '^Bash$', hooks: [{ type: 'command', command: 'echo theirs', timeout: 5 }] };
  // An earlier Orunmila wrote one flat string per invented event: taken out.
  const old = { hooks: { PreToolUse: [theirs], after_tool: 'node "/old/orunmila/src/capture/connector.js" codex postTool' }, model: 'keep-me' };
  fs.writeFileSync(path.join(work, '.codex', 'hooks.json'), JSON.stringify(old));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'codex'], env: { ORUNMILA_HOME: home }, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(/trust/.test(r.stdout), 'install says the project hooks need trusting in Codex');
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.codex', 'hooks.json'), 'utf8'));
  assert.strictEqual(cfg.model, 'keep-me');
  assert.ok(!cfg.hooks.after_tool, 'the old invented event is gone');
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PreToolUse', 'Stop', 'UserPromptSubmit']);
  assert.deepStrictEqual(cfg.hooks.PreToolUse[0], theirs, 'the user\'s own hook kept, first');
  assert.strictEqual(cfg.hooks.PreToolUse.length, 2, 'one Orunmila group, not two');
  assert.strictEqual(cfg.hooks.PreToolUse[1].matcher, '^apply_patch$');
  for (const [ev, phase] of [['UserPromptSubmit', 'prompt'], ['PostToolUse', 'postTool'], ['Stop', 'stop']]) {
    assert.strictEqual(cfg.hooks[ev].length, 1, ev);
    assert.strictEqual(cfg.hooks[ev][0].matcher, undefined, `${ev}: no matcher`);
    const h = cfg.hooks[ev][0].hooks[0];
    assert.strictEqual(h.type, 'command');
    assert.strictEqual(h.timeout, 30, 'whole seconds');
    assert.ok(h.command.includes(`orunmila-start.js" src/capture/connector.js codex ${phase}`), h.command);
  }
  const u = run('bin/orunmila.js', { args: ['uninstall', '--agent', 'codex'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(u.status, 0);
  const after = JSON.parse(fs.readFileSync(path.join(work, '.codex', 'hooks.json'), 'utf8'));
  assert.deepStrictEqual(after.hooks, { PreToolUse: [theirs] }, 'uninstall leaves only the user\'s hook');
  rmrf(home);
  rmrf(work);
});

it('AS1b connector: a Codex patch on a remote target is a tool call, not a local diff; a review-only call takes no snapshot; a rendered output states no code', () => {
  const home = tmpHome();
  const work = tmpDir();
  fs.writeFileSync(path.join(work, 'a.js'), 'const a = 1;\n');
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['codex', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = { session_id: 'CX2', cwd: work, transcript_path: null, turn_id: 't-1', model: 'm', permission_mode: 'default' };
  const patch = '*** Begin Patch\n*** Update File: a.js\n@@\n-const a = 1;\n+const a = 2;\n*** End Patch\n';
  C('prompt', { ...common, hook_event_name: 'UserPromptSubmit', prompt: 'edit a.js' });
  C('preTool', { ...common, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_use_id: 'r1', tool_input: { command: patch }, review_only: true, tool_target_is_remote: false });
  // The session's cache folder also holds its turn state (turn.json); a write receipt is a `.before` snapshot.
  assert.deepStrictEqual(fs.readdirSync(path.join(home, 'cache', 'CX2')).filter((f) => f.endsWith('.before')), [], 'review-only: no write receipt started');
  C('preTool', { ...common, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_use_id: 'p1', tool_input: { command: patch }, tool_target_is_remote: true });
  C('postTool', { ...common, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_use_id: 'p1', tool_input: { command: patch }, tool_response: 'Success.', tool_target_is_remote: true });
  C('postTool', { ...common, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'npm run lint' }, tool_response: 'error: 1 problem\n', tool_target_is_remote: false });
  const ev = readEvents(home);
  assert.strictEqual(ev.filter((e) => e.type === 'file_write').length, 0, 'the local a.js was never read for a remote patch');
  const call = ev.find((e) => e.type === 'tool_call');
  assert.ok(call && call.tool_name === 'apply_patch' && call.call_id === 'p1', JSON.stringify(call));
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.command, cmd.exit_code, cmd.stdout_excerpt], ['npm run lint', null, 'error: 1 problem\n'], 'the code is unknown, never invented');
  rmrf(home);
  rmrf(work);
});

it('AS1b cli: install --agent codex keeps a user\'s value that is not a list, writes no hook there, and says so', () => {
  const home = tmpHome();
  const work = tmpDir();
  fs.mkdirSync(path.join(work, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(work, '.codex', 'hooks.json'), JSON.stringify({ hooks: { Stop: { command: 'echo mine' } } }));
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'codex'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 1, 'not a clean install');
  assert.ok(/"Stop" .* is not a list of hook groups/.test(r.stdout), r.stdout);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.codex', 'hooks.json'), 'utf8'));
  assert.deepStrictEqual(cfg.hooks.Stop, { command: 'echo mine' }, 'kept as it was');
  assert.ok(Array.isArray(cfg.hooks.UserPromptSubmit), 'the other events are written');
  rmrf(home);
  rmrf(work);
});

// --- Gemini CLI adapter (AS2, agent adapters round, 2026-12-07) ----------------

it('AS2 agents: geminiResponse reads an "Exit Code: N" line of llmContent, keeps error as stderr, and invents no code', () => {
  const g = agents.geminiResponse;
  assert.deepStrictEqual(g({ llmContent: 'Command: npm run lint\nOutput: 1 problem\nError: (none)\nExit Code: 1\nSignal: (none)', returnDisplay: '1 problem' }), { output: 'Command: npm run lint\nOutput: 1 problem\nError: (none)\nExit Code: 1\nSignal: (none)', exit_code: 1 });
  assert.strictEqual(g({ llmContent: 'Command: sleep 9\nExit Code: (none)\nSignal: 15' }).exit_code, undefined, '(none) is no code');
  assert.strictEqual(g({ llmContent: 'it said Exit Code: 4 inline' }).exit_code, undefined, 'only a line of its own');
  assert.deepStrictEqual(g({ returnDisplay: 'shown' }), { output: 'shown' }, 'returnDisplay when there is no llmContent');
  assert.deepStrictEqual(g({ llmContent: 'x', error: { message: 'denied' } }), { output: 'x', stderr: 'denied' });
  assert.deepStrictEqual(g('text'), {});
  assert.deepStrictEqual(g(undefined), {});
  const gem = agents.getAdapter('gemini-cli');
  assert.strictEqual(gem.fields.finalText({ prompt_response: 'Done.' }), 'Done.');
  assert.strictEqual(gem.fields.finalText({ prompt: 'ask' }), null, 'no prompt_response: no final text');
  for (const [name, kind] of [['replace', 'write'], ['write_file', 'write'], ['run_shell_command', 'command'], ['read_many_files', 'pattern_read'], ['list_directory', 'read'], ['search_file_content', 'pattern_read'], ['google_web_search', 'network'], ['web_fetch', 'network']]) {
    assert.strictEqual(gem.classifyTool(name, {}), kind, name);
  }
});

it('AS2 cli: install --agent gemini-cli writes the group layout with millisecond timeouts and named hooks, replacing an earlier flat install; --global writes ~/.gemini/settings.json', () => {
  const home = tmpHome();
  const work = tmpDir();
  const user = tmpDir();
  fs.mkdirSync(path.join(work, '.gemini'), { recursive: true });
  const old = { theme: 'dark', hooks: { SessionStart: 'node "/old/orunmila/src/capture/connector.js" gemini-cli prompt', SessionEnd: 'node "/old/orunmila/src/capture/connector.js" gemini-cli stop' } };
  fs.writeFileSync(path.join(work, '.gemini', 'settings.json'), JSON.stringify(old));
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'gemini-cli'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 0, r.stderr);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.gemini', 'settings.json'), 'utf8'));
  assert.strictEqual(cfg.theme, 'dark');
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['AfterAgent', 'AfterTool', 'BeforeAgent', 'BeforeTool'], 'the earlier SessionStart and SessionEnd strings are gone');
  assert.strictEqual(cfg.hooks.BeforeTool[0].matcher, '^(write_file|replace)$');
  const h = cfg.hooks.AfterAgent[0].hooks[0];
  assert.deepStrictEqual([h.type, h.name, h.timeout], ['command', 'orunmila-stop', 30000]);
  const g = run('bin/orunmila.js', { args: ['install', '--agent', 'gemini-cli', '--global'], env: { ORUNMILA_HOME: home, HOME: user, USERPROFILE: user }, cwd: work });
  assert.strictEqual(g.status, 0, g.stderr);
  assert.ok(fs.existsSync(path.join(user, '.gemini', 'settings.json')), 'the user file Gemini CLI reads');
  assert.ok(!fs.existsSync(path.join(user, '.gemini', 'config')), 'not the folder the earlier install wrote');
  rmrf(home);
  rmrf(work);
  rmrf(user);
});

it('AS2b connector: a Gemini tool that errs is failed; list_directory and read_many_files name what they read; web_fetch names its host; a retried AfterAgent takes its ask from the payload', () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['gemini-cli', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'GM2', transcript_path: path.join(work, 'none.json'), cwd: work, hook_event_name: ev, timestamp: '2026-12-07T10:00:00.000Z' });
  const post = (name, input, response) => C('postTool', { ...common('AfterTool'), tool_name: name, tool_input: input, tool_response: response });
  C('prompt', { ...common('BeforeAgent'), prompt: 'look around' });
  post('run_shell_command', { command: 'sleep 99' }, { llmContent: 'Command: sleep 99\nExit Code: (none)\nSignal: 15', returnDisplay: '', error: { message: 'timed out' } });
  post('list_directory', { dir_path: path.join(work, 'src') }, { llmContent: 'a.js', returnDisplay: 'a.js' });
  post('read_many_files', { include: ['src/**/*.js', 'README.md'] }, { llmContent: '...', returnDisplay: '2 files' });
  post('web_fetch', { prompt: 'Summarise https://example.com/docs/page and say what it means' }, { llmContent: 'ok', returnDisplay: 'ok' });
  C('stop', { ...common('AfterAgent'), prompt: 'look around', prompt_response: 'First answer.', stop_hook_active: false });
  C('stop', { ...common('AfterAgent'), prompt: 'look around', prompt_response: 'Second answer.', stop_hook_active: true });
  const ev = readEvents(home);
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.failed, cmd.exit_code], [true, null], 'a failure with no code stated is failed, its code unknown, never invented (AS3b)');
  const reads = ev.filter((e) => e.type === 'file_read');
  assert.deepStrictEqual(reads.map((r) => [r.path, r.read_kind]), [[path.join(work, 'src'), 'full'], ['src/**/*.js README.md', 'pattern']]);
  assert.strictEqual(ev.find((e) => e.type === 'network_call').host, 'example.com');
  const prompts = ev.filter((e) => e.type === 'user_prompt');
  assert.deepStrictEqual(prompts.map((p) => p.text), ['look around', 'look around'], 'the retry\'s turn takes its ask from AfterAgent\'s prompt');
  assert.deepStrictEqual(ev.filter((e) => e.type === 'turn_claim').map((c) => c.text), ['First answer.', 'Second answer.']);
  rmrf(home);
  rmrf(work);
});

it('AS4 cli: install --agent aider or continue writes nothing, names the Sentinel, and points at uninstall for an earlier install\'s file', () => {
  for (const [id, dir] of [['aider', '.aider'], ['continue', '.continue']]) {
    const home = tmpHome();
    const work = tmpDir();
    const r = run('bin/orunmila.js', { args: ['install', '--agent', id], env: { ORUNMILA_HOME: home }, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(/nothing was written/.test(r.stdout) && /orunmila watch-fs/.test(r.stdout), r.stdout);
    assert.ok(!fs.existsSync(path.join(work, dir)), `${id}: no folder, no hooks file`);
    // An earlier install's file: named, and uninstall takes Orunmila's entries out of it.
    fs.mkdirSync(path.join(work, dir));
    fs.writeFileSync(path.join(work, dir, 'hooks.json'), JSON.stringify({ hooks: { stop: `node "/old/orunmila/src/capture/connector.js" ${id} stop` }, mine: 1 }));
    const again = run('bin/orunmila.js', { args: ['install', '--agent', id], env: { ORUNMILA_HOME: home }, cwd: work });
    assert.ok(again.stdout.includes(`orunmila uninstall --agent ${id}`), again.stdout);
    assert.strictEqual(run('bin/orunmila.js', { args: ['uninstall', '--agent', id], env: { ORUNMILA_HOME: home }, cwd: work }).status, 0);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(work, dir, 'hooks.json'), 'utf8')), { hooks: {}, mine: 1 });
    rmrf(home);
    rmrf(work);
  }
});

// --- Antigravity adapter, as its docs describe it (AS3, 2026-12-07) -----------

it('AS3 agents: editBefore puts an edit_file\'s Replacement back to its Target, and gives up when that cannot be told', () => {
  const eb = agents.editBefore;
  assert.strictEqual(eb({ Target: 'a = 1', Replacement: 'a = 2' }, 'x\na = 2\ny\n'), 'x\na = 1\ny\n');
  assert.strictEqual(eb({ Target: 'a = 1', Replacement: 'a = 2' }, 'a = 2\na = 2\n'), null, 'the Replacement twice: which one is unknown');
  assert.strictEqual(eb({ Target: 'a = 1', Replacement: 'a = 2' }, 'nothing here\n'), null, 'the Replacement gone: a later edit moved it');
  assert.strictEqual(eb({ Target: 'gone', Replacement: '' }, 'abc'), null, 'a deletion leaves no place to put it back');
  assert.strictEqual(eb({ Path: '/x' }, 'abc'), null);
  assert.strictEqual(eb(undefined, 'abc'), null);
});

it('AS3 connector: Antigravity records its ask once a turn though PreInvocation fires before every model call, answers JSON, and marks its transcript claim unconfirmed', () => {
  const home = tmpHome();
  const work = tmpDir();
  const file = path.join(work, 'app.js');
  fs.writeFileSync(file, 'const x = 1;\nmodule.exports = x;\n');
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['antigravity', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev, ask) => ({ conversationId: 'AG2', transcriptPath: path.join(work, 'none.jsonl'), lastUserInput: ask, hookEventName: ev, cwd: work, workspacePaths: [work] });
  const outs = [];
  outs.push(['prompt', C('prompt', { ...common('PreInvocation', 'make x two'), invocationNum: 0, initialNumSteps: 0 })]);
  fs.writeFileSync(file, 'const x = 2;\nmodule.exports = x;\n');
  outs.push(['postTool', C('postTool', { ...common('PostToolUse', 'make x two'), toolCall: { id: 't1', name: 'edit_file', args: { Path: file, Target: 'const x = 1;', Replacement: 'const x = 2;' } }, stepIdx: 1, error: '' })]);
  outs.push(['prompt', C('prompt', { ...common('PreInvocation', 'make x two'), invocationNum: 1, initialNumSteps: 2 })]);
  outs.push(['postTool', C('postTool', { ...common('PostToolUse', 'make x two'), toolCall: { id: 't2', name: 'run_command', args: { CommandLine: 'npm run lint', WaitMsBeforeAsync: 5000 } }, stepIdx: 2, error: 'exit status 1' })]);
  outs.push(['prompt', C('prompt', { ...common('PreInvocation', 'make x two'), invocationNum: 2, initialNumSteps: 3 })]);
  outs.push(['stop', C('stop', { ...common('Stop', 'make x two'), executionNum: 0, terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false })]);
  outs.push(['prompt', C('prompt', { ...common('PreInvocation', 'now three'), invocationNum: 0, initialNumSteps: 4 })]);
  for (const [phase, o] of outs) {
    assert.strictEqual(o.status, 0);
    assert.deepStrictEqual(JSON.parse(o.stdout), phase === 'stop' ? { decision: 'allow' } : {}, `${phase} answers the JSON Antigravity's docs give for deciding nothing`);
  }
  const ev = readEvents(home);
  assert.deepStrictEqual(ev.filter((e) => e.type === 'user_prompt').map((e) => [e.turn_id, e.text]), [['t1', 'make x two'], ['t2', 'now three']], 'one ask a turn; the next turn opens after Stop');
  const w = ev.find((e) => e.type === 'file_write');
  assert.ok(/-const x = 1;/.test(w.diff) && /\+const x = 2;/.test(w.diff) && !/module\.exports/.test(w.diff.split('\n').filter((l) => /^[+-][^+-]/.test(l)).join('\n')), w.diff);
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.command, cmd.failed, cmd.exit_code], ['npm run lint', true, null], 'a failure is flagged; no code is documented, so none is invented (AS3b)');
  const claim = ev.find((e) => e.type === 'turn_claim');
  assert.strictEqual(claim.claim_unconfirmed, true);
  assert.strictEqual(claim.claim_source, 'transcript');
  assert.ok(ev.every((e) => e.agent === 'antigravity' && e.session_id === 'AG2'));
  rmrf(home);
  rmrf(work);
});

it('AS3 cli: install --agent antigravity writes its block as Antigravity reads it, keeps the user\'s blocks, replaces an earlier install whole, and uninstall takes only its block', () => {
  const home = tmpHome();
  const work = tmpDir();
  fs.mkdirSync(path.join(work, '.agents'), { recursive: true });
  const theirs = { PreToolUse: [{ matcher: 'run_command', hooks: [{ command: './scripts/safety-check.sh' }] }] };
  const earlier = { PreInvocation: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "/old/src/capture/connector.js" antigravity prompt' }] }], PreToolUse: [{ matcher: 'edit_file|write_file', hooks: [{ type: 'command', command: 'node "/old/src/capture/connector.js" antigravity preTool' }] }] };
  fs.writeFileSync(path.join(work, '.agents', 'hooks.json'), JSON.stringify({ 'safety-gate': theirs, orunmila: earlier }));
  for (let i = 0; i < 2; i++) assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'antigravity'], env: { ORUNMILA_HOME: home }, cwd: work }).status, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.agents', 'hooks.json'), 'utf8'));
  assert.deepStrictEqual(cfg['safety-gate'], theirs);
  assert.deepStrictEqual(Object.keys(cfg.orunmila).sort(), ['PostToolUse', 'PreInvocation', 'Stop'], 'no PreToolUse: it requires a decision');
  for (const ev of ['PreInvocation', 'Stop']) {
    assert.strictEqual(cfg.orunmila[ev].length, 1);
    assert.ok(!cfg.orunmila[ev][0].hooks && cfg.orunmila[ev][0].command.includes(`connector.js antigravity ${ev === 'Stop' ? 'stop' : 'prompt'}`), `${ev}: a bare handler`);
  }
  assert.strictEqual(cfg.orunmila.PostToolUse[0].matcher, '*');
  assert.ok(cfg.orunmila.PostToolUse[0].hooks[0].command.includes('connector.js antigravity postTool'));
  assert.strictEqual(run('bin/orunmila.js', { args: ['uninstall', '--agent', 'antigravity'], env: { ORUNMILA_HOME: home }, cwd: work }).status, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(work, '.agents', 'hooks.json'), 'utf8')), { 'safety-gate': theirs });
  rmrf(home);
  rmrf(work);
});

// --- what Fable's check of AS3, AS1b and AS2b found (AS3b, 2026-12-07) ----------

it('AS3b connector: an Antigravity edit that failed is never rebuilt into a diff, and a before-state capture cannot tell is marked unknown; a Claude Code write is as before', () => {
  const home = tmpHome();
  const work = tmpDir();
  const file = path.join(work, 'app.js');
  // The Replacement is already in the file once and the edit failed: rebuilding would show `-const x = 1;`, never there.
  fs.writeFileSync(file, 'const x = 2;\n');
  const env = { ORUNMILA_HOME: home };
  const C = (agent, phase, payload) => run(CONNECTOR, { args: [agent, phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ conversationId: 'AG3', transcriptPath: path.join(work, 'none.jsonl'), lastUserInput: 'edit', hookEventName: ev, cwd: work });
  const post = (name, args, error) => C('antigravity', 'postTool', { ...common('PostToolUse'), toolCall: { id: name, name, args }, stepIdx: 1, error });
  C('antigravity', 'prompt', { ...common('PreInvocation'), invocationNum: 0 });
  post('edit_file', { Path: file, Target: 'const x = 1;', Replacement: 'const x = 2;' }, 'target not found');
  post('write_file', { Path: path.join(work, 'new.js'), Content: 'a\n' }, '');
  fs.writeFileSync(path.join(work, 'new.js'), 'a\n');
  post('edit_file', { Path: file, Target: 'const x = 2;\n', Replacement: '' }, '');
  const ag = readEvents(home).filter((e) => e.type === 'file_write');
  assert.strictEqual(ag.length, 3);
  assert.ok(ag[0].failed === true && ag[0].before_unknown === true && !/^-const x = 1;/m.test(ag[0].diff), JSON.stringify(ag[0]));
  assert.ok(ag.every((e) => e.before_unknown === true), 'a failed edit, a write_file and a deletion: each before-state unknown');
  // Claude Code with no snapshot: no marker (its events are as they were).
  C('claude-code', 'postTool', { session_id: 'CC3', hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file }, tool_response: {} });
  const cc = readEvents(home).find((e) => e.type === 'file_write' && e.agent === 'claude-code');
  assert.ok(cc && !('before_unknown' in cc), JSON.stringify(cc));
  rmrf(home);
  rmrf(work);
});

it('AS3b connector: a different Antigravity ask while a turn is open is recorded, in that turn; the same ask again is not; a Stop with no readable input still answers', () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, input) => run(CONNECTOR, { args: ['antigravity', phase], input, env, cwd: work });
  const pre = (ask, n) => JSON.stringify({ conversationId: 'AG4', transcriptPath: path.join(work, 'none.jsonl'), lastUserInput: ask, hookEventName: 'PreInvocation', cwd: work, invocationNum: n });
  C('prompt', pre('first ask', 0));
  C('prompt', pre('first ask', 1));
  C('prompt', pre('second ask', 0));
  const prompts = readEvents(home).filter((e) => e.type === 'user_prompt').map((e) => [e.turn_id, e.text]);
  assert.deepStrictEqual(prompts, [['t1', 'first ask'], ['t1', 'second ask']], 'a mid-turn message stays with the work it interrupted (turnstate.js bumpTurn)');
  for (const bad of ['', 'not json']) {
    const o = C('stop', bad);
    assert.strictEqual(o.status, 0);
    assert.deepStrictEqual(JSON.parse(o.stdout), { decision: 'allow' }, `stdin ${JSON.stringify(bad)}: the Stop still gets its decision`);
  }
  assert.strictEqual(run(CONNECTOR, { args: ['claude-code', 'stop'], input: 'not json', env, cwd: work }).stdout, '', 'an adapter with no answers prints nothing, as before');
  rmrf(home);
  rmrf(work);
});

it('AS3b connector: Gemini CLI\'s grep_search and glob keep their pattern as the path, though they name a dir_path; list_directory keeps its folder', () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const post = (name, input) => run(CONNECTOR, { args: ['gemini-cli', 'postTool'], input: JSON.stringify({ session_id: 'GM3', cwd: work, hook_event_name: 'AfterTool', tool_name: name, tool_input: input, tool_response: { llmContent: '', returnDisplay: '' } }), env, cwd: work });
  post('grep_search', { pattern: 'needle', dir_path: path.join(work, 'src'), include_pattern: '*.js' });
  post('glob', { pattern: '**/*.ts', dir_path: path.join(work, 'src') });
  post('search_file_content', { pattern: 'TODO', dir_path: work });
  post('list_directory', { dir_path: path.join(work, 'src') });
  const reads = readEvents(home).filter((e) => e.type === 'file_read').map((e) => [e.path, e.read_kind]);
  assert.deepStrictEqual(reads, [['needle', 'pattern'], ['**/*.ts', 'pattern'], ['TODO', 'pattern'], [path.join(work, 'src'), 'full']]);
  rmrf(home);
  rmrf(work);
});

it('AS3b matcher: a write whose before-state is unknown is not taken for a new file, so a small diff is not graded a stub', () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  // N2b (D2): mostly comments with one line of code, which the new-file rule calls scaffolding. (Before D2 this was a
  // one-line `return null;`, which D2 now grades from the file itself: the N2b (D2) test below.)
  const write = { type: 'file_write', source: 'hook', path: '/w/util.js', diff: '--- a/util.js\n+++ b/util.js\n@@ -0,0 +1,5 @@\n+// a\n+// b\n+// c\n+// d\n+const port = compute();\n' };
  const grade = (e) => reconcileTurn({ promptText: '', claimText: 'I updated util.js.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims.map((c) => c.outcome);
  assert.deepStrictEqual(grade(write), ['partial'], 'the old reading: scaffolding in a new file');
  assert.deepStrictEqual(grade({ ...write, before_unknown: true }), ['verified'], 'before unknown: the file may be long, so no scaffolding grade');
});

// --- what Fable's check of AS4 and AS3b found (AS4b, 2026-12-07) ---------------

it('AS4b connector: an Antigravity ask holding a secret is recorded once a turn; a failed write whose before-state is unknown shows no change', () => {
  const home = tmpHome();
  const work = tmpDir();
  const file = path.join(work, 'app.js');
  fs.writeFileSync(file, 'const x = 2;\n');
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['antigravity', phase], input: JSON.stringify(payload), env, cwd: work });
  const ask = `use the token ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)} to push`;
  const pre = (n) => ({ conversationId: 'AG5', transcriptPath: path.join(work, 'none.jsonl'), lastUserInput: ask, hookEventName: 'PreInvocation', cwd: work, invocationNum: n });
  for (let n = 0; n < 4; n++) C('prompt', pre(n));
  C('postTool', { conversationId: 'AG5', lastUserInput: ask, hookEventName: 'PostToolUse', cwd: work, toolCall: { id: 'w1', name: 'write_file', args: { Path: file, Content: 'x' } }, error: 'permission denied' });
  const ev = readEvents(home);
  const prompts = ev.filter((e) => e.type === 'user_prompt');
  assert.strictEqual(prompts.length, 1, 'one ask, though PreInvocation fired four times');
  assert.ok(!prompts[0].text.includes('ghp_'), 'stored redacted');
  const w = ev.find((e) => e.type === 'file_write');
  assert.ok(w.failed === true && w.before_unknown === true, JSON.stringify(w));
  assert.ok(!/^\+const x = 2;/m.test(w.diff || ''), `a failed write shows no change: ${w.diff}`);
  rmrf(home);
  rmrf(work);
});

it('AS4b trail: a write whose before-state is unknown says so on its trail entry and on the trail page row; the laws say "exit unknown"', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const ev = { type: 'file_write', source: 'hook', path: '/w/a.js', turn_id: 't1', diff: '--- a/a.js\n+++ b/a.js\n@@ -0,0 +1,1 @@\n+x\n', before_unknown: true, ts: '2026-12-07T10:00:00.000Z' };
  const entry = lineageForTurn([ev]).trail.find((t) => t.type === 'file_write');
  assert.strictEqual(entry.before_unknown, true);
  assert.ok(!('before_unknown' in lineageForTurn([{ ...ev, before_unknown: undefined }]).trail.find((t) => t.type === 'file_write')), 'absent otherwise');
  const { renderTrailEntry } = require('../src/render/html');
  assert.ok(renderTrailEntry(entry).includes('before unknown: the whole file shown'), 'the trail page row');
  assert.ok(!renderTrailEntry({ ...entry, before_unknown: undefined }).includes('before unknown'), 'absent otherwise');
  const { exitLabel } = require('../src/laws/evaluate');
  assert.deepStrictEqual([exitLabel(1), exitLabel(0), exitLabel(null), exitLabel(undefined)], ['exit 1', 'exit 0', 'exit unknown', 'exit unknown']);
});

it('AS4b connector: a Codex call that fails with no code stated is failed, its code unknown, never 1', () => {
  const home = tmpHome();
  const work = tmpDir();
  const r = run(CONNECTOR, { args: ['codex', 'postTool'], input: JSON.stringify({ session_id: 'CX5', cwd: work, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'npm test' }, tool_response: 'killed', error: 'sandbox denied' }), env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 0);
  const cmd = readEvents(home).find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.failed, cmd.exit_code], [true, null]);
  rmrf(home);
  rmrf(work);
});

it('AS4b cli: agents, lenses and status name no hooks file for a hookless agent; install names the cn note, and the uninstall hint only while Orunmila hooks remain', () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' };
  const agentsOut = run('bin/orunmila.js', { args: ['agents'], env, cwd: work }).stdout;
  assert.ok(agentsOut.startsWith('Agents Orunmila knows'), agentsOut.slice(0, 80));
  const lenses = run('bin/orunmila.js', { args: ['lenses', '--agent', 'continue'], env, cwd: work }).stdout;
  assert.ok(lenses.includes('none: Continue') && !lenses.includes('no config file at that path'), lenses);
  const status = run('bin/orunmila.js', { args: ['status', '--agent', 'aider'], env, cwd: work }).stdout;
  assert.ok(status.includes('config: none (Aider has no hook system') && !status.includes('.aider'), status);
  const inst = run('bin/orunmila.js', { args: ['install', '--agent', 'continue'], env, cwd: work }).stdout;
  assert.ok(inst.includes('command-line tool (cn) reads Claude Code') && !inst.includes('orunmila uninstall'), inst);
  fs.mkdirSync(path.join(work, '.continue'));
  fs.writeFileSync(path.join(work, '.continue', 'hooks.json'), JSON.stringify({ hooks: {} }));
  assert.ok(!run('bin/orunmila.js', { args: ['install', '--agent', 'continue'], env, cwd: work }).stdout.includes('orunmila uninstall'), 'an emptied file: no hint');
  rmrf(home);
  rmrf(work);
});

// --- Qwen Code adapter (N1, 2026-12-07) ----------------------------------------

it('N1 cli: install --agent qwen-code writes .qwen/settings.json groups, named, in seconds, an anchored write matcher, keeps other settings, and says hooks need approval', () => {
  const home = tmpHome();
  const work = tmpDir();
  fs.mkdirSync(path.join(work, '.qwen'), { recursive: true });
  fs.writeFileSync(path.join(work, '.qwen', 'settings.json'), JSON.stringify({ model: { name: 'qwen3-coder' } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'qwen-code'], env: { ORUNMILA_HOME: home }, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(/approve/.test(r.stdout), r.stdout);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.qwen', 'settings.json'), 'utf8'));
  assert.deepStrictEqual(cfg.model, { name: 'qwen3-coder' });
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'Stop', 'StopFailure', 'UserPromptSubmit']);
  assert.strictEqual(cfg.hooks.PreToolUse.length, 1, 'not doubled');
  assert.strictEqual(cfg.hooks.PreToolUse[0].matcher, '^(write_file|edit|notebook_edit)$');
  const h = cfg.hooks.Stop[0].hooks[0];
  assert.deepStrictEqual([h.type, h.name, h.timeout], ['command', 'orunmila-stop', 30]);
  rmrf(home);
  rmrf(work);
});

it('N1 connector: Qwen Code pattern reads keep their pattern, read_many_files is a pattern read, a PostToolUseFailure is failed with no invented code, and no hook prints', () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['qwen-code', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'QW1', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev, permission_mode: 'default' });
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'look for needles' }));
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'grep_search', tool_input: { pattern: 'needle', path: path.join(work, 'src'), glob: '*.js' }, tool_response: {} }));
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'read_many_files', tool_input: { paths: ['src/a.js', 'README.md'] }, tool_response: {} }));
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'list_directory', tool_input: { path: path.join(work, 'src') }, tool_response: {} }));
  outs.push(C('postTool', { ...common('PostToolUseFailure'), tool_name: 'run_shell_command', tool_input: { command: 'npm test' }, error: 'Command failed', tool_use_id: 'c9' }));
  outs.push(C('stop', { ...common('Stop'), stop_hook_active: false, last_assistant_message: 'Found two needles.' }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Qwen hooks print nothing (AD4)');
  const ev = readEvents(home);
  assert.deepStrictEqual(ev.filter((e) => e.type === 'file_read').map((e) => [e.path, e.read_kind]), [['needle', 'pattern'], ['src/a.js README.md', 'pattern'], [path.join(work, 'src'), 'full']]);
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.command, cmd.failed, cmd.exit_code], ['npm test', true, null]);
  assert.strictEqual(ev.find((e) => e.type === 'turn_claim').text, 'Found two needles.');
  rmrf(home);
  rmrf(work);
});

it('N1b connector: a Qwen notebook_edit is a write; StopFailure closes the turn with its claim from the transcript; the ask is submitted_prompt; result_display is read', () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['qwen-code', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'QW2', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev });
  const nb = path.join(work, 'n.ipynb');
  fs.writeFileSync(nb, '{"cells": []}\n');
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'fix the notebook\n\n--- expanded @n.ipynb ---', submitted_prompt: 'fix the notebook' }));
  outs.push(C('preTool', { ...common('PreToolUse'), tool_name: 'notebook_edit', tool_input: { notebook_path: nb }, tool_use_id: 'n1' }));
  fs.writeFileSync(nb, '{"cells": [1]}\n');
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'notebook_edit', tool_input: { notebook_path: nb }, tool_response: {}, tool_use_id: 'n1' }));
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'run_shell_command', tool_input: { command: 'npm test' }, tool_response: { result_display: 'Exit Code: 0\n1 passed' }, tool_use_id: 'c1' }));
  outs.push(C('stop', { ...common('StopFailure'), error: 'rate_limit', error_details: '429', last_assistant_message: 'API Error: 429 rate limited' }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Qwen hooks print nothing (AD4)');
  const ev = readEvents(home);
  assert.deepStrictEqual(ev.filter((e) => e.type === 'user_prompt').map((e) => e.text), ['fix the notebook']);
  const w = ev.filter((e) => e.type === 'file_write');
  assert.strictEqual(w.length, 1);
  assert.ok(w[0].path === nb && /-\{"cells": \[\]\}/.test(w[0].diff) && /\+\{"cells": \[1\]\}/.test(w[0].diff), w[0].diff);
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.exit_code, cmd.failed, cmd.stdout_excerpt.includes('1 passed')], [0, false, true]);
  const claim = ev.find((e) => e.type === 'turn_claim');
  assert.deepStrictEqual([claim.text, claim.claim_unconfirmed, claim.claim_source], ['', true, 'transcript'], 'never the error text');
  const end = ev.find((e) => e.type === 'turn_end');
  assert.deepStrictEqual([end.ended_by, end.error, end.error_details], ['stop_failure', 'rate_limit', '429']);
  assert.strictEqual(ev.filter((e) => e.type === 'turn_end').length, 1);
  rmrf(home);
  rmrf(work);
});

it('N1b laws: a failed command with no stated code is "exit unknown" in each of the green law\'s three findings', () => {
  const { evaluateTurn } = require('../src/laws/evaluate');
  const law = { id: 'no-green-without-command', title: 'green', severity: 'block', kind: 'rule', rule: 'verification_without_command', enabled: true };
  const turnEvents = [{ type: 'command_run', command: 'npm test', exit_code: null, failed: true, stdout_excerpt: '' }];
  const failedOf = (r) => r.findings.map((f) => f.evidence.failed_commands);
  // The default rule, and the strict proof's.
  assert.deepStrictEqual(failedOf(evaluateTurn({ claimText: 'All tests pass.', turnEvents, laws: [law] })), [['exit unknown: npm test']]);
  assert.deepStrictEqual(failedOf(evaluateTurn({ claimText: 'All tests pass.', turnEvents, laws: [law], strictProof: true })), [['exit unknown: npm test']]);
  // The claims block's proved: line.
  const block = 'Done.\n\n```orunmila-claims\nproved: npm test\n```\n';
  const r = evaluateTurn({ claimText: block, turnEvents, laws: [law], claimsBlock: true });
  const proved = r.findings.find((f) => f.evidence.declared_command === 'npm test');
  assert.deepStrictEqual(proved && proved.evidence.failed_commands, ['exit unknown: npm test']);
  // A stated code still reads as before.
  assert.deepStrictEqual(failedOf(evaluateTurn({ claimText: 'All tests pass.', turnEvents: [{ ...turnEvents[0], exit_code: 2 }], laws: [law] })), [['exit 2: npm test']]);
});

// --- Qoder adapter (N2, 2026-12-07) ---------------------------------------------

it("N2 cli: install --agent qoder writes .qoder/settings.json groups in seconds with no name key (its settings table lists none), a write matcher with the IDE's own edit_file and delete_file, keeps other settings, and names folder trust", () => {
  const home = tmpHome();
  const work = tmpDir();
  fs.mkdirSync(path.join(work, '.qoder'), { recursive: true });
  fs.writeFileSync(path.join(work, '.qoder', 'settings.json'), JSON.stringify({ security: { folderTrust: { enabled: true } } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'qoder'], env: { ORUNMILA_HOME: home }, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(/trusts/.test(r.stdout) && /QODER_CONFIG_DIR/.test(r.stdout), r.stdout);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.qoder', 'settings.json'), 'utf8'));
  assert.deepStrictEqual(cfg.security, { folderTrust: { enabled: true } });
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'Stop', 'StopFailure', 'UserPromptSubmit']);
  assert.strictEqual(cfg.hooks.PreToolUse.length, 1, 'not doubled');
  assert.strictEqual(cfg.hooks.PreToolUse[0].matcher, 'Write|Edit|MultiEdit|NotebookEdit|edit_file|delete_file');
  const h = cfg.hooks.Stop[0].hooks[0];
  assert.deepStrictEqual(Object.keys(h).sort(), ['command', 'timeout', 'type'], "only keys the settings table lists (the reference page allows a name too; none is needed)");
  assert.strictEqual(h.timeout, 30);
  rmrf(home);
  rmrf(work);
});

it("N2 connector: Qoder's failure text gives its code and another text none; the IDE's string response, search_replace and grep_code are read; no hook prints", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['qoder', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'QD1', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev });
  const file = path.join(work, 'a.js');
  fs.writeFileSync(file, 'const a = 1;\n');
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'fix a.js' }));
  outs.push(C('preTool', { ...common('PreToolUse'), tool_name: 'search_replace', tool_input: { file_path: file }, tool_use_id: 'e1' }));
  fs.writeFileSync(file, 'const a = 2;\n');
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'search_replace', tool_input: { file_path: file }, tool_response: 'Edited a.js', tool_use_id: 'e1' }));
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'grep_code', tool_input: { query: 'needle' }, tool_response: 'no match', tool_use_id: 'g1' }));
  outs.push(C('postTool', { ...common('PostToolUse'), tool_name: 'run_in_terminal', tool_input: { command: 'npm test' }, tool_response: '1 passed\n', tool_use_id: 'c1' }));
  outs.push(C('postTool', { ...common('PostToolUseFailure'), tool_name: 'Bash', tool_input: { command: 'npm run lint' }, error: 'Command exited with non-zero status code 3', error_type: 'execution_failed', is_interrupt: false, tool_use_id: 'c2' }));
  outs.push(C('postTool', { ...common('PostToolUseFailure'), tool_name: 'Bash', tool_input: { command: 'npm run slow' }, error: 'Timed out after 120s. Command exited with non-zero status code 3', is_interrupt: false, tool_use_id: 'c3' }));
  outs.push(C('stop', { ...common('Stop'), stop_hook_active: false, last_assistant_message: 'Fixed a.js.' }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Qoder hooks print nothing (AD4)');
  const ev = readEvents(home);
  const w = ev.filter((e) => e.type === 'file_write');
  assert.strictEqual(w.length, 1);
  assert.ok(/-const a = 1;/.test(w[0].diff) && /\+const a = 2;/.test(w[0].diff), w[0].diff);
  assert.deepStrictEqual(ev.filter((e) => e.type === 'file_read').map((e) => [e.path, e.read_kind]), [['needle', 'pattern']]);
  const cmds = ev.filter((e) => e.type === 'command_run').map((e) => [e.command, e.exit_code, e.failed, e.stdout_excerpt]);
  assert.deepStrictEqual(cmds, [
    ['npm test', null, false, '1 passed\n'],
    ['npm run lint', 3, true, '\nCommand exited with non-zero status code 3'],
    ['npm run slow', null, true, '\nTimed out after 120s. Command exited with non-zero status code 3'],
  ]);
  assert.strictEqual(ev.find((e) => e.type === 'turn_claim').text, 'Fixed a.js.');
  rmrf(home);
  rmrf(work);
});

// --- what Fable's check of N2 and N1b found, and O's two decisions D1 and D2 (N2b, 2026-12-07) ----

it("N2b connector: the Qoder IDE's edit_file and delete_file are writes against their own before; search_web and fetch_content are network calls; a success flag states no exit code", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['qoder', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'QD2', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev });
  const a = path.join(work, 'a.js');
  const gone = path.join(work, 'gone.js');
  fs.writeFileSync(a, 'const a = 1;\nconst keep = 0;\n');
  fs.writeFileSync(gone, 'const g = 1;\n');
  const tool = (ev, name, input, id, extra = {}) => C(ev === 'PreToolUse' ? 'preTool' : 'postTool', { ...common(ev), tool_name: name, tool_input: input, tool_use_id: id, ...extra });
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'edit a.js and delete gone.js' }));
  outs.push(tool('PreToolUse', 'edit_file', { file_path: a }, 'e1'));
  fs.writeFileSync(a, 'const a = 2;\nconst keep = 0;\n');
  outs.push(tool('PostToolUse', 'edit_file', { file_path: a }, 'e1', { tool_response: 'Edited a.js' }));
  outs.push(tool('PreToolUse', 'delete_file', { file_path: gone }, 'd1'));
  fs.rmSync(gone);
  outs.push(tool('PostToolUse', 'delete_file', { file_path: gone }, 'd1', { tool_response: 'Deleted' }));
  outs.push(tool('PostToolUse', 'search_web', { query: 'qoder hooks' }, 's1', { tool_response: 'results' }));
  outs.push(tool('PostToolUse', 'fetch_content', { url: 'https://example.com/page' }, 'f1', { tool_response: 'page' }));
  outs.push(tool('PostToolUse', 'Bash', { command: 'npm test' }, 'c1', { tool_response: { success: true, output: '1 passed' } }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Qoder hooks print nothing (AD4)');
  const ev = readEvents(home);
  const w = ev.filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(w.map((e) => e.path), [a, gone]);
  assert.ok(/-const a = 1;/.test(w[0].diff) && /\+const a = 2;/.test(w[0].diff) && !/\+const keep/.test(w[0].diff), `against its own before: ${w[0].diff}`);
  assert.ok(/-const g = 1;/.test(w[1].diff), `the deleted file's lines go: ${w[1].diff}`);
  assert.deepStrictEqual(ev.filter((e) => e.type === 'network_call').map((e) => [e.tool_name, e.host]), [['search_web', null], ['fetch_content', 'example.com']]);
  assert.strictEqual(ev.filter((e) => e.type === 'tool_call').length, 0, 'none fell through to a generic tool call');
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.exit_code, cmd.failed], [null, false], 'success: true is a flag, not an exit code');
  rmrf(home);
  rmrf(work);
});

it('N2b connector: a Qoder StopFailure closes its turn with its error and final text; with a Stop for the same ending, in either order, the turn ends once', () => {
  for (const order of [['Stop', 'StopFailure'], ['StopFailure', 'Stop'], ['StopFailure']]) {
    const home = tmpHome();
    const work = tmpDir();
    const env = { ORUNMILA_HOME: home };
    const C = (phase, payload) => run(CONNECTOR, { args: ['qoder', phase], input: JSON.stringify(payload), env, cwd: work });
    const common = (ev) => ({ session_id: 'QD3', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev });
    C('prompt', { ...common('UserPromptSubmit'), prompt: 'run the tests' });
    C('postTool', { ...common('PostToolUse'), tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: 'ok' }, tool_use_id: 'c1' });
    for (const ev of order) {
      const o = C('stop', { ...common(ev), stop_hook_active: false, last_assistant_message: 'Ran the tests.', ...(ev === 'StopFailure' ? { error_type: 'rate_limit', error: 'rate limited', error_details: '429' } : {}) });
      assert.deepStrictEqual([o.status, o.stdout], [0, ''], `${ev}: prints nothing`);
    }
    const ev = readEvents(home);
    const ends = ev.filter((e) => e.type === 'turn_end');
    assert.strictEqual(ends.length, 1, `${order.join(' then ')}: one turn end, got ${ends.length}`);
    assert.deepStrictEqual(ev.filter((e) => e.type === 'turn_claim').map((c) => [c.text, c.claim_unconfirmed === true]), [['Ran the tests.', false]], order.join(' then '));
    const failedFirst = order[0] === 'StopFailure';
    assert.deepStrictEqual([ends[0].ended_by || null, ends[0].error_type || null, ends[0].error || null], failedFirst ? ['stop_failure', 'rate_limit', 'rate limited'] : [null, null, null], order.join(' then '));
    rmrf(home);
    rmrf(work);
  }
});

it('N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof', () => {
  const sig = (id) => agents.passSignalOf(id);
  assert.deepStrictEqual(['claude-code', 'qoder'].map(sig), ['hook', 'hook']);
  assert.deepStrictEqual(['codex', 'gemini-cli', 'antigravity', 'qwen-code', 'junie'].map(sig), ['code', 'code', 'code', 'code', 'code']);
  assert.deepStrictEqual(['cursor', 'generic', 'aider', 'continue', 'nope', undefined, 'constructor'].map(sig), [null, null, null, null, null, null, null], 'not stated: read as before');
  const testRun = (agent, extra = {}) => ({ type: 'command_run', source: 'hook', agent, command: 'npm test', exit_code: null, failed: false, stdout_excerpt: '', ...extra });
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const grade = (e) => reconcileTurn({ promptText: '', claimText: 'All tests pass.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims.map((c) => [c.outcome, c.causeHints]);
  assert.deepStrictEqual(grade(testRun('claude-code')), [['verified', []]]);
  assert.deepStrictEqual(grade(testRun('qoder')), [['verified', []]]);
  assert.deepStrictEqual(grade(testRun('cursor')), [['verified', []]], 'an agent with no stated signal: as before');
  for (const id of ['codex', 'junie']) assert.deepStrictEqual(grade(testRun(id)), [['unverifiable', ['run-proves-nothing']]], `${id}: unknown, never a receipt`);
  assert.deepStrictEqual(grade(testRun('codex', { exit_code: 0 })), [['verified', []]], 'a stated 0 passes');
  assert.deepStrictEqual(grade(testRun('codex', { failed: true })), [['phantom_verification', ['error-in-context']]], 'a flagged failure is a failure');
  const { status } = require('../src/laws/facts');
  assert.deepStrictEqual([status(testRun('claude-code')), status(testRun('qoder')), status(testRun('codex')), status(testRun(undefined))], ['pass', 'pass', 'status unknown', 'status unknown']);
  const { proofOfPass } = require('../src/laws/proof');
  assert.deepStrictEqual([proofOfPass([testRun('qoder')]).proven, proofOfPass([testRun('qwen-code')]).proven], [true, false], 'strict proof: Qoder can now pass (F-N2-2)');
  const { evaluateTurn } = require('../src/laws/evaluate');
  const law = { id: 'no-green-without-command', title: 'green', severity: 'block', kind: 'rule', rule: 'verification_without_command', enabled: true };
  const green = (e) => evaluateTurn({ claimText: 'All tests pass.', turnEvents: [e], laws: [law] }).findings.map((f) => [f.evidence.passing_commands, f.evidence.exit_unknown_commands]);
  assert.deepStrictEqual(green(testRun('claude-code')), [], 'passes as before');
  assert.deepStrictEqual(green(testRun('codex')), [[0, ['npm test']]], "a Codex run with no code is no receipt, and the finding names it");
  assert.deepStrictEqual(green(testRun('codex', { exit_code: 0 })), []);
});

it('N2b (D2) matcher: a write whose before-state is unknown and whose whole file is a stub of ten lines or fewer grades partial, marked stub-before-unknown; a real file, a one-line config and a longer stub do not; a not-implemented body is a stub in a new file too', () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const write = (body, extra = {}) => ({ type: 'file_write', source: 'hook', agent: 'antigravity', path: '/w/login.js', diff: unifiedDiff('', body, '/w/login.js'), before_unknown: true, ...extra });
  const grade = (e) => reconcileTurn({ promptText: '', claimText: 'I implemented login in login.js.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims.map((c) => [c.outcome, c.causeHints]);
  const STUB = "// login\nfunction login(user) {\n  throw new Error('not implemented');\n}\n";
  assert.deepStrictEqual(grade(write(STUB)), [['partial', ['stub-before-unknown']]]);
  assert.deepStrictEqual(grade(write('def login(user):\n    raise NotImplementedError\n')), [['partial', ['stub-before-unknown']]]);
  assert.deepStrictEqual(grade(write('fn login() {\n    todo!()\n}\n')), [['partial', ['stub-before-unknown']]]);
  assert.deepStrictEqual(grade(write('fn login() {\n    unimplemented!()\n}\n')), [['partial', ['stub-before-unknown']]]);
  assert.deepStrictEqual(grade(write('class Login {\n}\n')), [['partial', ['stub-before-unknown']]], 'no logic at all: an empty class');
  const real = Array.from({ length: 40 }, (_, i) => `const v${i} = compute(${i});`).join('\n') + '\n';
  assert.deepStrictEqual(grade(write(real)), [['verified', []]], 'a real file');
  assert.deepStrictEqual(grade(write('module.exports = { port: 3000 };\n')), [['verified', []]], 'a one-line config holds a value');
  assert.deepStrictEqual(grade(write('export const PORT = 3000;\n')), [['verified', []]], 'a declared value is not a signature');
  assert.deepStrictEqual(grade(write('function a() {\n  return null;\n}\n'.repeat(4))), [['verified', []]], 'twelve lines: over ten, not graded from the file alone');
  assert.deepStrictEqual(grade(write(STUB, { failed: true })).map((g) => g[0]), ['phantom'], 'a failed write is judged as failed, never as a stub');
  // Every agent: a known-new file whose body is a not-implemented throw.
  assert.deepStrictEqual(grade(write(STUB, { before_unknown: undefined, agent: 'claude-code', is_new: true })), [['partial', []]]);
});

// --- Junie adapter (N3, 2026-12-07) ---------------------------------------------

it("N3 cli: install --agent junie writes the user's ~/.junie/config.json, never the project's, in groups in seconds with an anchored write matcher, keeps the user's settings, and says it runs in every project", () => {
  const home = tmpHome();
  const user = tmpDir();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: user, USERPROFILE: user };
  fs.mkdirSync(path.join(user, '.junie'), { recursive: true });
  fs.writeFileSync(path.join(user, '.junie', 'config.json'), JSON.stringify({ model: 'x', hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo hi' }] }] } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'junie'], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(/every Junie session, in every project/.test(r.stdout), r.stdout);
  }
  assert.ok(!fs.existsSync(path.join(work, '.junie')), "the project's file, whose hooks Junie ignores, is not written");
  const cfg = JSON.parse(fs.readFileSync(path.join(user, '.junie', 'config.json'), 'utf8'));
  assert.strictEqual(cfg.model, 'x');
  assert.deepStrictEqual(cfg.hooks.SessionStart, [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo hi' }] }], "the user's own hook kept");
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PreToolUse', 'SessionStart', 'Stop', 'StopFailure', 'UserPromptSubmit']);
  assert.strictEqual(cfg.hooks.PreToolUse.length, 1, 'not doubled');
  assert.strictEqual(cfg.hooks.PreToolUse[0].matcher, '^(Write|Edit|apply_patch)$');
  for (const ev of ['UserPromptSubmit', 'Stop']) assert.strictEqual(cfg.hooks[ev][0].matcher, undefined, `${ev} takes no matcher`);
  assert.deepStrictEqual(Object.keys(cfg.hooks.Stop[0].hooks[0]).sort(), ['command', 'timeout', 'type']);
  assert.strictEqual(cfg.hooks.Stop[0].hooks[0].timeout, 30);
  // `orunmila agents` names the user file.
  assert.ok(/junie\s+Junie\s+\(config: ~\/\.junie\/config\.json; experimental\)/.test(run('bin/orunmila.js', { args: ['agents'], env, cwd: work }).stdout));
  // A plain uninstall in one project leaves hooks every project runs; naming Junie takes them out.
  run('bin/orunmila.js', { args: ['uninstall'], env, cwd: work });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(user, '.junie', 'config.json'), 'utf8')).hooks.Stop.length, 1, 'kept by a plain uninstall');
  const un = run('bin/orunmila.js', { args: ['uninstall', '--agent', 'junie'], env, cwd: work });
  assert.strictEqual(un.status, 0, un.stderr);
  const after = JSON.parse(fs.readFileSync(path.join(user, '.junie', 'config.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(after.hooks), ['SessionStart']);
  assert.ok(run('bin/orunmila.js', { args: ['uninstall', '--agent', 'junie'], env, cwd: work }).stdout.includes(`under ${user}.`), 'the second uninstall says it looked in the home folder');
  rmrf(home);
  rmrf(user);
  rmrf(work);
});

it("N3 connector: Junie's tool and Stop payloads, which name no session, take the prompt's; exit_code is read, a timed-out command's is unknown; apply_patch's files are writes; StopFailure closes its turn; no hook prints", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['junie', phase], input: JSON.stringify(payload), env, cwd: work });
  const file = path.join(work, 'a.js');
  const other = path.join(work, 'b.js');
  fs.writeFileSync(file, 'const a = 1;\n');
  fs.writeFileSync(other, 'const b = 1;\n');
  const outs = [];
  outs.push(C('prompt', { hook_event_name: 'UserPromptSubmit', session_id: 'JU1', cwd: work, project_path: work, prompt: 'fix a.js' }));
  outs.push(C('preTool', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file } }));
  fs.writeFileSync(file, 'const a = 2;\n');
  outs.push(C('postTool', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file }, tool_response: { output: 'ok', filePath: file }, tool_use_id: 'e1' }));
  const patch = '--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-const b = 1;\n+const b = 2;\n';
  outs.push(C('preTool', { hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { patch } }));
  fs.writeFileSync(other, 'const b = 2;\n');
  outs.push(C('postTool', { hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { patch }, tool_response: { output: 'applied' }, tool_use_id: 'p1' }));
  outs.push(C('postTool', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { output: 'ok', stdout: 'ok', stderr: '', interrupted: false, isImage: false, exit_code: 0 }, tool_use_id: 'c1' }));
  outs.push(C('postTool', { hook_event_name: 'PostToolUse', tool_name: 'powershell', tool_input: { command: 'npm run lint' }, tool_response: { output: 'bad', stdout: 'bad', stderr: '', exit_code: 2 }, tool_use_id: 'c2' }));
  outs.push(C('postTool', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm run slow' }, tool_response: { output: 'timed out', stdout: 'timed out', stderr: '', interrupted: true }, tool_use_id: 'c3' }));
  outs.push(C('stop', { hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Fixed a.js and b.js.' }));
  // A second turn that ends on an API failure.
  outs.push(C('prompt', { hook_event_name: 'UserPromptSubmit', session_id: 'JU1', cwd: work, project_path: work, prompt: 'and c.js' }));
  outs.push(C('stop', { hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 Too Many Requests' }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Junie hooks print nothing (AD4)');
  const ev = readEvents(home);
  assert.deepStrictEqual([...new Set(ev.map((e) => e.session_id))], ['JU1'], 'every event is the prompt\'s session');
  const w = ev.filter((e) => e.type === 'file_write');
  // The patch names b.js relative to the hook's folder, which the OS gives as its real path (macOS: /private/var/...).
  assert.deepStrictEqual(w.map((e) => e.path), [file, fs.realpathSync(other)]);
  assert.ok(/-const a = 1;/.test(w[0].diff) && /\+const a = 2;/.test(w[0].diff), w[0].diff);
  assert.ok(/-const b = 1;/.test(w[1].diff) && /\+const b = 2;/.test(w[1].diff), w[1].diff);
  const cmds = ev.filter((e) => e.type === 'command_run').map((e) => [e.command, e.exit_code, e.failed]);
  assert.deepStrictEqual(cmds, [['npm test', 0, false], ['npm run lint', 2, true], ['npm run slow', null, false]]);
  const claims = ev.filter((e) => e.type === 'turn_claim');
  assert.deepStrictEqual(claims.map((c) => [c.turn_id, c.text, c.claim_unconfirmed === true]), [['t1', 'Fixed a.js and b.js.', false], ['t2', '', true]]);
  const ends = ev.filter((e) => e.type === 'turn_end');
  assert.deepStrictEqual(ends.map((e) => [e.turn_id, e.ended_by || null, e.error || null]), [['t1', null, null], ['t2', 'stop_failure', 'rate_limit']]);
  rmrf(home);
  rmrf(work);
});

it("N3 connector: a carried session goes to the payload's folder's session, a payload that names its own keeps it, and an agent that does not carry is unchanged", () => {
  const home = tmpHome();
  const a = tmpDir();
  const b = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (cwd, phase, payload, agent = 'junie') => run(CONNECTOR, { args: [agent, phase], input: JSON.stringify(payload), env, cwd });
  C(a, 'prompt', { hook_event_name: 'UserPromptSubmit', session_id: 'SA', cwd: a, project_path: a, prompt: 'in a' });
  C(b, 'prompt', { hook_event_name: 'UserPromptSubmit', session_id: 'SB', cwd: b, project_path: b, prompt: 'in b' });
  C(a, 'postTool', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls a' }, tool_response: { exit_code: 0 } });
  C(b, 'postTool', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls b' }, tool_response: { exit_code: 0 } });
  C(a, 'postTool', { hook_event_name: 'PostToolUse', session_id: 'OWN', tool_name: 'Bash', tool_input: { command: 'ls own' }, tool_response: { exit_code: 0 } });
  const elsewhere = tmpDir();
  C(elsewhere, 'postTool', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls last' }, tool_response: { exit_code: 0 } });
  C(a, 'postTool', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls qwen' }, tool_response: {} }, 'qwen-code');
  const runs = readEvents(home).filter((e) => e.type === 'command_run').map((e) => [e.command, e.session_id]);
  assert.deepStrictEqual(runs, [['ls a', 'SA'], ['ls b', 'SB'], ['ls own', 'OWN'], ['ls last', 'SB'], ['ls qwen', 'unknown']]);
  rmrf(home);
  rmrf(a);
  rmrf(b);
  rmrf(elsewhere);
});

it('N3: anyPatchPaths reads a Codex patch, else a unified diff\'s headers (a deletion by its old name), and nothing else', () => {
  assert.deepStrictEqual(agents.anyPatchPaths('*** Begin Patch\n*** Update File: x.js\n@@\n-a\n+b\n*** End Patch\n'), ['x.js']);
  assert.deepStrictEqual(agents.anyPatchPaths('--- a/x.js\t2026-01-01\n+++ b/x.js\t2026-01-02\n@@\n-a\n+b\n--- a/gone.js\n+++ /dev/null\n@@\n-c\n--- /dev/null\n+++ b/new.js\n@@\n+d\n'), ['x.js', 'gone.js', 'new.js']);
  assert.deepStrictEqual(agents.anyPatchPaths('--- only a removed line\nno header after it\n'), []);
  assert.deepStrictEqual(agents.anyPatchPaths(null), []);
});

it("N3 cli: install leaves a hooks file it cannot read byte for byte, says so and exits 1 (Junie's groups, Cursor's, Antigravity's and the generic files)", () => {
  const home = tmpHome();
  const user = tmpDir();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: user, USERPROFILE: user };
  const cases = [['junie', path.join(user, '.junie', 'config.json')], ['cursor', path.join(work, '.cursor', 'hooks.json')], ['antigravity', path.join(work, '.agents', 'hooks.json')], ['generic', path.join(work, '.orunmila', 'agent-hooks.json')]];
  for (const [agent, p] of cases) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const text = '{\n  // my settings\n  "model": "x",\n}\n';
    fs.writeFileSync(p, text);
    const r = run('bin/orunmila.js', { args: ['install', '--agent', agent], env, cwd: work });
    assert.strictEqual(r.status, 1, `${agent}: ${r.stdout}`);
    assert.ok(/is not a JSON object Orunmila can read/.test(r.stdout) && /nothing was written/.test(r.stdout), r.stdout);
    assert.strictEqual(fs.readFileSync(p, 'utf8'), text, `${agent}: the file is untouched`);
  }
  // An empty file is a file with nothing in it: written.
  fs.writeFileSync(cases[0][1], '\n');
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'junie'], env, cwd: work }).status, 0);
  rmrf(home);
  rmrf(user);
  rmrf(work);
});

// --- Antigravity adapter -----------------------------------------------------

it('agents: antigravity field accessors read nested toolCall payloads', () => {
  const a = agents.getAdapter('antigravity');
  const payload = {
    session_id: 'AG1',
    toolCall: { name: 'edit_file', args: { file_path: '/x.js' }, result: { success: true } },
    transcriptPath: '/tmp/log.jsonl',
  };
  assert.strictEqual(a.fields.toolName(payload), 'edit_file');
  assert.strictEqual(a.fields.toolInput(payload).file_path, '/x.js');
  assert.strictEqual(a.fields.toolResponse(payload).success, true);
  assert.strictEqual(a.fields.transcriptPath(payload), '/tmp/log.jsonl');
});

it('agents: antigravity field accessors fall back to flat fields when toolCall is absent', () => {
  const a = agents.getAdapter('antigravity');
  assert.strictEqual(a.fields.toolName({ tool_name: 'view_file' }), 'view_file');
  assert.strictEqual(a.fields.toolName({ toolName: 'run_command' }), 'run_command');
  assert.strictEqual(a.fields.toolName({ tool: 'grep_search' }), 'grep_search');
  assert.strictEqual(a.fields.toolName({}), '');
  assert.deepStrictEqual(a.fields.toolInput({ tool_input: { x: 1 } }), { x: 1 });
  assert.deepStrictEqual(a.fields.toolInput({ toolInput: { y: 2 } }), { y: 2 });
  assert.deepStrictEqual(a.fields.toolInput({ input: { z: 3 } }), { z: 3 });
  assert.deepStrictEqual(a.fields.toolInput({ arguments: { w: 4 } }), { w: 4 });
  assert.deepStrictEqual(a.fields.toolInput({}), {});
  assert.deepStrictEqual(a.fields.toolResponse({ tool_response: { ok: true } }), { ok: true });
  assert.deepStrictEqual(a.fields.toolResponse({ tool_result: { ok: true } }), { ok: true });
  assert.deepStrictEqual(a.fields.toolResponse({ toolResponse: { ok: true } }), { ok: true });
  assert.deepStrictEqual(a.fields.toolResponse({ result: { ok: true } }), { ok: true });
  assert.deepStrictEqual(a.fields.toolResponse({}), {});
  assert.strictEqual(a.fields.transcriptPath({ transcript_path: '/a' }), '/a');
  assert.strictEqual(a.fields.transcriptPath({ transcript: '/c' }), '/c');
  assert.strictEqual(a.fields.transcriptPath({}), null);
});

it('1.9 (#38, from Christian Lamas\'s report): an Antigravity command\'s call id, code and output are read from its PostToolUse as documented (toolCall.id, result); a result with no code line states none', () => {
  const home = tmpHome();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['antigravity', phase], input: JSON.stringify(payload), env });
  const post = (id, CommandLine, result) => C('postTool', { conversationId: 'AG9', hookEventName: 'PostToolUse', toolCall: { id, name: 'run_command', args: { CommandLine, WaitMsBeforeAsync: 0 } }, stepIdx: 3, result });
  try {
    C('prompt', { conversationId: 'AG9', lastUserInput: 'run pytest' });
    post('toolu_01', 'pytest', 'Command exited with code 0.\n\nCommand output:\n1 passed in 0.04s\n'); // the docs' example's shape
    post('toolu_02', 'pytest -x', 'Command exited with code 1.\n\nCommand output:\n1 failed in 0.05s\n');
    post('toolu_03', 'pytest -q', '1 passed\nCommand exited with code 0.\n'); // the code line not first: no code
    const runs = readEvents(home).filter((e) => e.type === 'command_run');
    assert.deepStrictEqual(runs.map((r) => [r.call_id, r.command, r.exit_code, r.failed, r.stdout_excerpt]), [
      ['toolu_01', 'pytest', 0, false, '1 passed in 0.04s\n'],
      ['toolu_02', 'pytest -x', 1, true, '1 failed in 0.05s\n'],
      ['toolu_03', 'pytest -q', null, false, '1 passed\nCommand exited with code 0.\n'],
    ]);
    const { reconcileTurn } = require('../src/reconcile/matcher');
    const outcome = (e) => reconcileTurn({ promptText: '', claimText: 'All tests pass.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims.map((c) => c.outcome);
    assert.deepStrictEqual(outcome(runs[0]), ['verified'], 'a stated 0 backs the claim; in 1.2.0 the run had no code and proved nothing');
    assert.deepStrictEqual(outcome(runs[2]), ['unverifiable'], 'a test run whose code line is not first states no code: proves nothing, as before');
  } finally {
    rmrf(home);
  }
});

it('agents: antigravity configPath uses globalConfig for --global', () => {
  const a = agents.getAdapter('antigravity');
  assert.strictEqual(
    agents.configPath(a, { global: false, home: '/H', cwd: '/W' }),
    path.join('/W', '.agents', 'hooks.json')
  );
  assert.strictEqual(
    agents.configPath(a, { global: true, home: '/H', cwd: '/W' }),
    path.join('/H', '.gemini/config', 'hooks.json')
  );
});

it('connector: an Antigravity session produces canonical events stamped agent:antigravity', () => {
  const home = tmpHome();
  const work = tmpDir();
  const file = path.join(work, 'app.js');
  fs.writeFileSync(file, 'const x = 1;\n');

  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) =>
    run(CONNECTOR, { args: ['antigravity', phase], input: JSON.stringify(payload), env });

  C('prompt', { session_id: 'AG1', prompt: 'refactor app.js' });
  C('preTool', { session_id: 'AG1', toolCall: { name: 'edit_file', args: { file_path: file } } });
  C('postTool', { session_id: 'AG1', toolCall: { name: 'edit_file', args: { file_path: file }, result: { success: true } } });
  C('postTool', { session_id: 'AG1', toolCall: { name: 'run_command', args: { command: 'npm test' }, result: { exit_code: 0, stdout: 'pass' } } });
  C('postTool', { session_id: 'AG1', toolCall: { name: 'grep_search', args: { pattern: 'TODO' }, result: {} } });

  const events = readEvents(home);
  assert.ok(events.length >= 4, `expected several events, got ${events.length}`);
  assert.ok(events.every((e) => e.agent === 'antigravity'), 'every event stamped agent:antigravity');

  const byType = (t) => events.find((e) => e.type === t);
  assert.strictEqual(byType('user_prompt').text, 'refactor app.js');
  assert.strictEqual(byType('file_write').path, file);
  assert.strictEqual(byType('command_run').command, 'npm test');
  assert.strictEqual(byType('file_read').path, 'TODO');

  rmrf(home);
  rmrf(work);
});

it('cli: install --agent antigravity writes .agents/hooks.json in Antigravity format', () => {
  const home = tmpHome();
  const work = tmpDir();
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'antigravity'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.agents', 'hooks.json'), 'utf8'));
  assert.ok(cfg.orunmila, 'hooks live under the "orunmila" group');
  assert.ok(cfg.orunmila.PreInvocation, 'has PreInvocation event');
  assert.ok(cfg.orunmila.PostToolUse, 'has PostToolUse event');
  assert.ok(cfg.orunmila.Stop, 'has Stop event');
  const postCmd = cfg.orunmila.PostToolUse[0].hooks[0].command;
  assert.ok(postCmd.includes('orunmila-start.js" src/capture/connector.js antigravity postTool'), 'PostToolUse → postTool via connector, through the starter (PM2b, LD331)');
  rmrf(home);
  rmrf(work);
});

it('cli: install --agent unknown exits non-zero and lists known agents', () => {
  const home = tmpHome();
  const work = tmpDir();
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'nope'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 1);
  assert.ok((r.stderr + r.stdout).includes('claude-code'), 'lists known agents');
  rmrf(home);
  rmrf(work);
});

it('cli: install --agent claude-code refuses a second registration pointing at a different copy', () => {
  const home = tmpHome();
  const work = tmpDir();
  // Pre-seed settings.json with an orunmila hook from a DIFFERENT install copy —
  // the exact dual-install failure mode (~/.claude/orunmila vs tools/orunmila).
  // The guard matches by script basename, so the different path must not fool it.
  const claudeDir = path.join(work, '.claude');
  fs.mkdirSync(claudeDir, { recursive: true });
  const foreign = 'node "/some/other/copy/orunmila/src/capture/claude-code/stop.js"';
  fs.writeFileSync(
    path.join(claudeDir, 'settings.json'),
    JSON.stringify({ hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: foreign }] }] } }, null, 2)
  );

  const r = run('bin/orunmila.js', { args: ['install'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.notStrictEqual(r.status, 0, 'refuses with a non-zero exit');
  const out = (r.stderr + r.stdout).toLowerCase();
  assert.ok(out.includes('existing'), 'explains an existing install was found');
  assert.ok(out.includes('stop.js'), 'points at WHERE the existing hook lives');

  // It must NOT have added the repo copy alongside the foreign one.
  const cfg = JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
  assert.strictEqual(cfg.hooks.Stop.length, 1, 'no second Stop registration added');
  assert.strictEqual(cfg.hooks.Stop[0].hooks[0].command, foreign, 'existing hook left untouched');
  assert.ok(!cfg.hooks.PostToolUse, 'no new event registrations written');
  rmrf(home);
  rmrf(work);
});

// --- a read's line counts (LD125, the Fable cold verify's line-count check) ---
// Claude Code's Read counts the empty piece after a file's last newline as a
// line, in numLines and totalLines alike: on 1,342 of 1,342 results measured,
// numLines was the content's newline count + 1. Capture keeps both numbers as
// the tool gave them, so a whole read of a newline-ended file is `full`.

it('agents: a whole Read of a newline-ended file keeps the tool\'s counts and is full (LD125)', () => {
  const cc = agents.getAdapter('claude-code');
  const whole = { type: 'text', file: { filePath: '/x/f.txt', content: 'one\ntwo\nthree\n', numLines: 4, startLine: 1, totalLines: 4 } };
  const ext = cc.fields.readExtent(whole);
  assert.deepStrictEqual(ext, { start_line: 1, lines: 4, total_lines: 4 }, 'the counts as the tool stated them');
  assert.strictEqual(agents.readRange({ file_path: '/x/f.txt' }, ext).kind, 'full');
  const part = { type: 'text', file: { filePath: '/x/f.txt', content: 'one\ntwo\nthree', numLines: 3, startLine: 1, totalLines: 4 } };
  assert.strictEqual(agents.readRange({ file_path: '/x/f.txt', limit: 3 }, cc.fields.readExtent(part)).kind, 'range');
});

it('spec: read_range says what its line counts count (LD125)', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8'));
  const props = schema.definitions.detail.properties.read_range.properties;
  for (const k of ['lines', 'total_lines']) {
    assert.strictEqual(typeof props[k].description, 'string', `${k} has a description`);
    assert.strictEqual(typeof props[k].$comment, 'string', `${k} has a $comment`);
    assert.strictEqual(props[k].$ref, '#/definitions/line_number', `${k} keeps its type`);
  }
});

// --- Factory's Droid (N4, 2026-12-07) -------------------------------------------

it("N4 cli: install --agent factory writes .factory/settings.json's hooks in groups in seconds with Droid's exact write names, keeps the user's settings and hooks, and names the hooks.json events that would switch Orunmila's off", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  fs.mkdirSync(path.join(work, '.factory'), { recursive: true });
  const theirs = { matcher: 'Execute', hooks: [{ type: 'command', command: 'echo audit', timeout: 5 }] };
  fs.writeFileSync(path.join(work, '.factory', 'settings.json'), JSON.stringify({ model: 'x', hooks: { PreToolUse: [theirs] } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'factory'], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.ok(/trust the folder/.test(r.stdout) && /hooks\.json/.test(r.stdout), r.stdout);
  }
  assert.ok(!fs.existsSync(path.join(work, '.factory', 'hooks.json')), 'hooks.json, whose events would replace a user\'s own in settings.json, is not written');
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.factory', 'settings.json'), 'utf8'));
  assert.strictEqual(cfg.model, 'x');
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PreToolUse', 'Stop', 'UserPromptSubmit']);
  assert.deepStrictEqual(cfg.hooks.PreToolUse[0], theirs, "the user's own hook kept, first");
  assert.strictEqual(cfg.hooks.PreToolUse.length, 2, 'not doubled');
  assert.strictEqual(cfg.hooks.PreToolUse[1].matcher, 'Create|Edit|ApplyPatch');
  const h = cfg.hooks.Stop[0].hooks[0];
  assert.deepStrictEqual([h.type, h.timeout], ['command', 30]);
  // A hooks.json that defines one of Orunmila's events switches Orunmila's off there: said, exit 1, both files kept.
  fs.writeFileSync(path.join(work, '.factory', 'hooks.json'), JSON.stringify({ Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }], SessionStart: [] }));
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'factory'], env, cwd: work });
  assert.strictEqual(r.status, 1, r.stdout);
  assert.ok(/hooks\.json defines Stop, which replaces/.test(r.stdout) && !/SessionStart/.test(r.stdout), r.stdout);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(work, '.factory', 'hooks.json'), 'utf8')).Stop[0].hooks[0].command, 'echo mine', 'hooks.json untouched');
  assert.strictEqual(run('bin/orunmila.js', { args: ['uninstall', '--agent', 'factory'], env, cwd: work }).status, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(work, '.factory', 'settings.json'), 'utf8')).hooks, { PreToolUse: [theirs] });
  rmrf(home);
  rmrf(work);
});

it("N4 connector: Droid's Create, Edit and ApplyPatch are writes, Execute a command whose code-less run passed, LS a read and FetchUrl a network call; Stop's claim is the transcript's, unconfirmed; no hook prints", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['factory', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'FD1', transcript_path: path.join(work, 'none.jsonl'), cwd: work, permission_mode: 'auto-low', hook_event_name: ev });
  const a = path.join(work, 'a.js');
  const b = path.join(work, 'b.js');
  fs.writeFileSync(a, 'const a = 1;\n');
  fs.writeFileSync(b, 'const b = 1;\n');
  const tool = (ev, name, input, response) => C(ev === 'PreToolUse' ? 'preTool' : 'postTool', { ...common(ev), tool_name: name, tool_input: input, ...(response === undefined ? {} : { tool_response: response }) });
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'fix a.js and b.js', has_images: false }));
  outs.push(tool('PreToolUse', 'Edit', { file_path: a, old_str: 'const a = 1;', new_str: 'const a = 2;' }));
  fs.writeFileSync(a, 'const a = 2;\n');
  outs.push(tool('PostToolUse', 'Edit', { file_path: a, old_str: 'const a = 1;', new_str: 'const a = 2;' }, { success: true }));
  const patch = '*** Begin Patch\n*** Update File: b.js\n@@\n-const b = 1;\n+const b = 2;\n*** End Patch\n';
  outs.push(tool('PreToolUse', 'ApplyPatch', { input: patch }));
  fs.writeFileSync(b, 'const b = 2;\n');
  outs.push(tool('PostToolUse', 'ApplyPatch', { input: patch }, 'ok'));
  outs.push(tool('PostToolUse', 'Create', { file_path: path.join(work, 'new.js'), content: 'x\n' }, { success: true }));
  outs.push(tool('PostToolUse', 'Execute', { command: 'npm test' }, '1 passed\n'));
  outs.push(tool('PostToolUse', 'LS', { path: work }, 'a.js b.js'));
  outs.push(tool('PostToolUse', 'FetchUrl', { url: 'https://example.com/x' }, 'page'));
  outs.push(C('stop', { ...common('Stop'), stop_hook_active: false, tool_execution_count: 6, elapsed_time: 1200 }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Droid hooks print nothing (AD4)');
  const ev = readEvents(home);
  const w = ev.filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(w.map((e) => path.basename(e.path)), ['a.js', 'b.js', 'new.js']);
  assert.ok(/-const a = 1;/.test(w[0].diff) && /-const b = 1;/.test(w[1].diff), 'each against its own before');
  const cmd = ev.find((e) => e.type === 'command_run');
  assert.deepStrictEqual([cmd.command, cmd.exit_code, cmd.failed, cmd.stdout_excerpt], ['npm test', null, false, '1 passed\n']);
  assert.strictEqual(agents.passSignalOf('factory'), 'hook', 'a call that ends in an error fires no PostToolUse, so one that fired passed');
  assert.deepStrictEqual(ev.filter((e) => e.type === 'file_read').map((e) => e.read_kind), ['full']);
  assert.strictEqual(ev.find((e) => e.type === 'network_call').host, 'example.com');
  assert.strictEqual(ev.filter((e) => e.type === 'tool_call').length, 0);
  const claim = ev.find((e) => e.type === 'turn_claim');
  assert.deepStrictEqual([claim.claim_unconfirmed, claim.claim_source], [true, 'transcript']);
  rmrf(home);
  rmrf(work);
});

// --- Devin's command-line tool (N5, 2026-12-07) ------------------------------------

it("N5 cli: install --agent devin writes .devin/config.json's hooks in groups in seconds with an anchored write matcher, keeps the user's settings and hooks, --global writes ~/.config/devin/config.json, and names Claude Code's hooks Devin also runs", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: path.join(fakeHome, 'AppData', 'Roaming') };
  fs.mkdirSync(path.join(work, '.devin'), { recursive: true });
  const theirs = { matcher: 'exec', hooks: [{ type: 'command', command: 'echo audit', timeout: 5 }] };
  fs.writeFileSync(path.join(work, '.devin', 'config.json'), JSON.stringify({ permissions: { allow: ['Read'] }, hooks: { PreToolUse: [theirs] } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'devin'], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.ok(/\.claude\/settings\.json/.test(r.stdout), r.stdout);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.devin', 'config.json'), 'utf8'));
  assert.deepStrictEqual(cfg.permissions, { allow: ['Read'] });
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PreToolUse', 'Stop', 'UserPromptSubmit']);
  assert.deepStrictEqual(cfg.hooks.PreToolUse[0], theirs, "the user's own hook kept, first");
  assert.strictEqual(cfg.hooks.PreToolUse.length, 2, 'not doubled');
  assert.strictEqual(cfg.hooks.PreToolUse[1].matcher, '^(write|edit|apply_patch|notebook_edit)$');
  assert.ok(new RegExp(cfg.hooks.PreToolUse[1].matcher).test('write') && !new RegExp(cfg.hooks.PreToolUse[1].matcher).test('overwrite_all'), 'anchored');
  assert.strictEqual(cfg.hooks.Stop[0].matcher, undefined, 'Stop takes no matcher');
  const h = cfg.hooks.Stop[0].hooks[0];
  assert.deepStrictEqual([h.type, h.timeout], ['command', 30]);
  assert.ok(!fs.existsSync(path.join(work, '.devin', 'hooks.v1.json')));
  const g = run('bin/orunmila.js', { args: ['install', '--agent', 'devin', '--global'], env, cwd: work });
  assert.strictEqual(g.status, 0, g.stderr + g.stdout);
  const user = process.platform === 'win32' ? path.join(fakeHome, 'AppData', 'Roaming', 'devin', 'config.json') : path.join(fakeHome, '.config', 'devin', 'config.json');
  assert.ok(JSON.parse(fs.readFileSync(user, 'utf8')).hooks.Stop, 'the user file, where Devin reads it on this system');
  assert.strictEqual(run('bin/orunmila.js', { args: ['uninstall', '--agent', 'devin'], env, cwd: work }).status, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(work, '.devin', 'config.json'), 'utf8')).hooks, { PreToolUse: [theirs] });
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

// DW (1.3.0): Devin's docs (read 2026-12-23) give its user file on Windows as %APPDATA%\\devin\\config.json. Until 1.3.0 a
// global install there wrote ~/.config/devin, which Devin never reads, and Orunmila's Claude Code hooks then stepped aside
// for hooks that never ran, so the turn was not recorded.
it("DW: Devin's user file is %APPDATA%\\devin on Windows and ~/.config/devin elsewhere; a project's file, and another agent's user file, are the same on every system", () => {
  const devin = agents.getAdapter('devin');
  const at = (a, o) => agents.configPath(a, { global: true, home: '/h', cwd: '/w', ...o }).replace(/\\/g, '/');
  assert.strictEqual(at(devin, { platform: 'win32', env: { APPDATA: '/roam' } }), '/roam/devin/config.json');
  for (const env of [{}, { APPDATA: 'relative' }]) assert.strictEqual(at(devin, { platform: 'win32', env }), '/h/AppData/Roaming/devin/config.json', JSON.stringify(env));
  for (const platform of ['darwin', 'linux']) assert.strictEqual(at(devin, { platform, env: { APPDATA: '/roam' } }), '/h/.config/devin/config.json', platform);
  assert.strictEqual(at(devin, { global: false, platform: 'win32', env: { APPDATA: '/roam' } }), '/w/.devin/config.json');
  assert.strictEqual(at(agents.getAdapter('augment'), { platform: 'win32', env: { APPDATA: '/roam' } }), '/h/.augment/settings.json');
  const old = (a, o) => agents.earlierConfigPaths(a, { global: true, home: '/h', ...o }).map((p) => p.replace(/\\/g, '/'));
  assert.deepStrictEqual(old(devin, { platform: 'win32' }), ['/h/.config/devin/config.json']);
  assert.deepStrictEqual([old(devin, { platform: 'linux' }), old(devin, { global: false, platform: 'win32' }), old(agents.getAdapter('augment'), { platform: 'win32' })], [[], [], []]);
});

it("DW: on Windows, uninstall --agent devin --global takes out the hooks an earlier version left where Devin never read them, and keeps the user's own", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: path.join(fakeHome, 'AppData', 'Roaming') };
  const at = path.join(fakeHome, '.config', 'devin', 'config.json');
  const roaming = path.join(env.APPDATA, 'devin', 'config.json');
  const theirs = { hooks: [{ type: 'command', command: 'echo audit' }] };
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'devin', '--global'], env, cwd: work }).status, 0);
  if (process.platform === 'win32') {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.copyFileSync(roaming, at);
  }
  const cfg = JSON.parse(fs.readFileSync(at, 'utf8'));
  cfg.hooks.Stop.unshift(theirs);
  fs.writeFileSync(at, JSON.stringify(cfg));
  const r = run('bin/orunmila.js', { args: ['uninstall', '--agent', 'devin', '--global'], env, cwd: work });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(at, 'utf8')).hooks, { Stop: [theirs] });
  if (process.platform === 'win32') assert.deepStrictEqual(JSON.parse(fs.readFileSync(roaming, 'utf8')).hooks, {}, 'and where Devin reads them');
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

it('DW: install --agent windsurf says Windsurf is Devin Desktop now and names the install that records it, and writes nothing', () => {
  const home = tmpHome();
  const work = tmpDir();
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'Windsurf'], env: { ORUNMILA_HOME: home, HOME: work, USERPROFILE: work }, cwd: work });
  assert.strictEqual(r.status, 1);
  for (const w of ['Windsurf is now Devin Desktop', 'orunmila install --agent devin', 'Cascade']) assert.ok(r.stderr.includes(w), `${w}: ${r.stderr}`);
  assert.deepStrictEqual(fs.readdirSync(work), []);
  const other = run('bin/orunmila.js', { args: ['install', '--agent', 'constructor'], env: { ORUNMILA_HOME: home, HOME: work, USERPROFILE: work }, cwd: work });
  assert.ok(other.status === 1 && !other.stderr.includes('Devin Desktop') && !other.stderr.includes('undefined'), other.stderr);
  rmrf(home);
  rmrf(work);
});

it("N5 connector: Devin's write and edit are writes against their own before, apply_patch's files resolve against DEVIN_PROJECT_DIR; exec's success flag states no code, success false is a failure with its error; no hook prints", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home, DEVIN_PROJECT_DIR: work };
  const sub = path.join(work, 'sub'); // the hook's own folder is not stated: a patch's files resolve against the project
  fs.mkdirSync(sub);
  const C = (phase, payload) => run(CONNECTOR, { args: ['devin', phase], input: JSON.stringify(payload), env, cwd: sub });
  const common = (ev) => ({ session_id: 'DV1', prompt_id: 'p1', hook_event_name: ev });
  const a = path.join(work, 'a.js');
  const b = path.join(work, 'b.js');
  fs.writeFileSync(a, 'const a = 1;\n');
  fs.writeFileSync(b, 'const b = 1;\n');
  const tool = (ev, name, input, response) => C(ev === 'PreToolUse' ? 'preTool' : 'postTool', { ...common(ev), tool_name: name, tool_input: input, ...(response === undefined ? {} : { tool_response: response }) });
  const ok = { success: true, output: 'ok', error: null };
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'fix a.js and b.js' }));
  outs.push(tool('PreToolUse', 'edit', { file_path: a, old_string: 'const a = 1;', new_string: 'const a = 2;' }));
  fs.writeFileSync(a, 'const a = 2;\n');
  outs.push(tool('PostToolUse', 'edit', { file_path: a, old_string: 'const a = 1;', new_string: 'const a = 2;' }, ok));
  const patch = '*** Begin Patch\n*** Update File: b.js\n@@\n-const b = 1;\n+const b = 2;\n*** End Patch\n';
  outs.push(tool('PreToolUse', 'apply_patch', { patch }));
  fs.writeFileSync(b, 'const b = 2;\n');
  outs.push(tool('PostToolUse', 'apply_patch', { patch }, ok));
  outs.push(tool('PostToolUse', 'exec', { command: 'npm test', shell_id: 's1' }, { success: true, output: '1 passed', error: null }));
  outs.push(tool('PostToolUse', 'exec', { command: 'npm run lint', shell_id: 's1' }, { success: false, output: '', error: 'exit status 1' }));
  outs.push(C('stop', { ...common('Stop'), stop_hook_active: false }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Devin hooks print nothing (AD4)');
  const ev = readEvents(home);
  const w = ev.filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(w.map((e) => e.path), [a, b]);
  assert.ok(/-const a = 1;/.test(w[0].diff) && /-const b = 1;/.test(w[1].diff), 'each against its own before');
  const cmds = ev.filter((e) => e.type === 'command_run');
  assert.deepStrictEqual(cmds.map((c) => [c.command, c.exit_code, c.failed]), [['npm test', null, false], ['npm run lint', null, true]]);
  assert.ok(/exit status 1/.test(cmds[1].stdout_excerpt || ''), `the error is kept with the output: ${JSON.stringify(cmds[1])}`);
  assert.strictEqual(agents.passSignalOf('devin'), 'code', 'a success flag is no exit code: only a stated code passes');
  assert.strictEqual(ev.filter((e) => e.type === 'turn_end').length, 1);
  for (const c of ev.filter((e) => e.type === 'turn_claim')) assert.strictEqual(c.claim_unconfirmed, true, 'no final text anywhere: never a confirmed claim');
  rmrf(home);
  rmrf(work);
});

it("N5 connector: Orunmila's Claude Code hooks, run by Devin (which reads .claude/settings.json), step aside where Devin has Orunmila's own hooks, so a Devin turn is recorded once; elsewhere they record as before", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const base = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: path.join(fakeHome, 'AppData', 'Roaming') };
  const prompt = (env, sid) => run('src/capture/claude-code/user-prompt-submit.js', { input: JSON.stringify({ session_id: sid, transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), env, cwd: work });
  const sessions = () => readEvents(home).filter((e) => e.type === 'user_prompt').map((e) => e.session_id);
  fs.mkdirSync(path.join(work, '.devin'));
  fs.writeFileSync(path.join(work, '.devin', 'config.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node connector.js-like.js devin stop' }] }] } }));
  assert.strictEqual(prompt({ ...base, DEVIN_PROJECT_DIR: work }, 'S1').status, 0);
  assert.deepStrictEqual(sessions(), ['S1'], 'run by Devin, whose hooks file holds none of Orunmila\'s: recorded as before');
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'devin'], env: base, cwd: work }).status, 0);
  const r = prompt({ ...base, DEVIN_PROJECT_DIR: work }, 'S2');
  assert.deepStrictEqual([r.status, r.stdout], [0, '']);
  assert.deepStrictEqual(sessions(), ['S1'], "run by Devin, which has Orunmila's own hooks here: steps aside");
  const own = run(CONNECTOR, { args: ['devin', 'prompt'], input: JSON.stringify({ session_id: 'D1', hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), env: { ...base, DEVIN_PROJECT_DIR: work }, cwd: work });
  assert.strictEqual(own.status, 0);
  assert.deepStrictEqual(sessions(), ['S1', 'D1'], "Devin's own hook records the turn");
  assert.strictEqual(prompt(base, 'S3').status, 0);
  assert.deepStrictEqual(sessions(), ['S1', 'D1', 'S3'], 'run by Claude Code (no DEVIN_PROJECT_DIR): recorded');
  assert.strictEqual(run('bin/orunmila.js', { args: ['uninstall', '--agent', 'devin'], env: base, cwd: work }).status, 0);
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'devin', '--global'], env: base, cwd: work }).status, 0);
  assert.strictEqual(prompt({ ...base, DEVIN_PROJECT_DIR: work }, 'S4').status, 0);
  assert.deepStrictEqual(sessions(), ['S1', 'D1', 'S3'], "Orunmila's hooks in Devin's user file: steps aside too");
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

// --- Augment's Auggie (N6, 2026-12-07) ---------------------------------------------

it("N6 cli: install --agent augment writes .augment/settings.json's hooks in groups in milliseconds, PromptSubmit not UserPromptSubmit, an anchored write matcher, and the Stop group's metadata that asks for the final text; keeps the user's settings", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  fs.mkdirSync(path.join(work, '.augment'), { recursive: true });
  const theirs = { matcher: 'bash', hooks: [{ type: 'command', command: 'echo audit', timeout: 5000 }] };
  fs.writeFileSync(path.join(work, '.augment', 'settings.json'), JSON.stringify({ model: 'x', hooks: { PreToolUse: [theirs] } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'augment'], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.augment', 'settings.json'), 'utf8'));
  assert.strictEqual(cfg.model, 'x');
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PreToolUse', 'PromptSubmit', 'Stop']);
  assert.deepStrictEqual(cfg.hooks.PreToolUse[0], theirs);
  assert.strictEqual(cfg.hooks.PreToolUse.length, 2, 'not doubled');
  assert.strictEqual(cfg.hooks.PreToolUse[1].matcher, '^(write|edit|save-file|str-replace-editor|remove-files)$');
  assert.deepStrictEqual(cfg.hooks.Stop[0].metadata, { includeConversationData: true }, 'asks for the final text');
  assert.strictEqual(cfg.hooks.PostToolUse[0].metadata, undefined, 'only Stop asks');
  assert.deepStrictEqual([cfg.hooks.Stop[0].hooks[0].type, cfg.hooks.Stop[0].hooks[0].timeout], ['command', 30000]);
  assert.strictEqual(run('bin/orunmila.js', { args: ['uninstall', '--agent', 'augment'], env, cwd: work }).status, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(work, '.augment', 'settings.json'), 'utf8')).hooks, { PreToolUse: [theirs] });
  rmrf(home);
  rmrf(work);
});

it("N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints", () => {
  for (const cause of ['end_turn', 'error', 'interrupted']) {
    const home = tmpHome();
    const work = tmpDir();
    const env = { ORUNMILA_HOME: home };
    const C = (phase, payload) => run(CONNECTOR, { args: ['augment', phase], input: JSON.stringify(payload), env, cwd: work });
    const common = (ev) => ({ hook_event_name: ev, hook_type: ev, cwd: work, conversation_id: 'AU1', workspace_roots: [work] });
    const a = path.join(work, 'a.js');
    fs.writeFileSync(a, 'const a = 1;\n');
    const tool = (ev, name, input, out = {}) => C(ev === 'PreToolUse' ? 'preTool' : 'postTool', { ...common(ev), tool_name: name, tool_input: input, is_mcp_tool: false, ...out });
    const outs = [];
    outs.push(C('prompt', { ...common('PromptSubmit'), user_prompt: 'fix a.js' }));
    outs.push(tool('PreToolUse', 'edit', { path: 'a.js' }));
    fs.writeFileSync(a, 'const a = 2;\n');
    outs.push(tool('PostToolUse', 'edit', { path: 'a.js' }, { tool_output: 'ok', tool_is_error: false }));
    outs.push(tool('PostToolUse', 'save-file', { path: 'new.js', file_content: 'x\n' }, { tool_output: 'ok', tool_is_error: false }));
    outs.push(tool('PostToolUse', 'bash', { command: 'npm test' }, { tool_output: '1 passed', tool_is_error: false }));
    outs.push(tool('PostToolUse', 'bash', { command: 'npm run lint' }, { tool_error: 'lint failed', tool_is_error: true }));
    outs.push(tool('PostToolUse', 'launch-process', { command: 'npm run build' }, { tool_output: 'built', tool_is_error: false }));
    outs.push(tool('PostToolUse', 'view', { path: 'a.js' }, { tool_output: 'const a = 2;', tool_is_error: false }));
    outs.push(tool('PostToolUse', 'web-fetch', { url: 'https://example.com/x' }, { tool_output: 'page', tool_is_error: false }));
    outs.push(tool('PostToolUse', 'web-search', { query: 'auggie hooks' }, { tool_output: 'results', tool_is_error: false }));
    outs.push(C('stop', { ...common('Stop'), agent_stop_cause: cause, conversation: { userPrompt: 'fix a.js', agentTextResponse: 'Fixed a.js.', agentCodeResponse: [], timestamp: '2026-12-07T00:00:00Z' } }));
    for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Auggie hooks print nothing (AD4)');
    const ev = readEvents(home);
    assert.ok(ev.every((e) => e.session_id === undefined || e.session_id === null || e.session_id === 'AU1'), 'the conversation is the session');
    const w = ev.filter((e) => e.type === 'file_write');
    assert.deepStrictEqual(w.map((e) => e.path), [a, path.join(work, 'new.js')], 'relative paths resolve against the folder');
    assert.ok(/-const a = 1;/.test(w[0].diff), 'against its own before');
    const cmds = ev.filter((e) => e.type === 'command_run');
    assert.deepStrictEqual(cmds.map((c) => [c.command, c.exit_code, c.failed]), [['npm test', null, false], ['npm run lint', null, true], ['npm run build', null, false]]);
    assert.deepStrictEqual(ev.filter((e) => e.type === 'file_read').map((e) => e.path), [a], 'view is a read');
    assert.deepStrictEqual([cmds[0].stdout_excerpt, /lint failed/.test(cmds[1].stdout_excerpt || '')], ['1 passed', true]);
    assert.strictEqual(agents.passSignalOf('augment'), 'code');
    assert.deepStrictEqual(ev.filter((e) => e.type === 'network_call').map((e) => [e.tool_name, e.host]), [['web-fetch', 'example.com'], ['web-search', null]]);
    const claim = ev.find((e) => e.type === 'turn_claim');
    assert.deepStrictEqual([claim.text, claim.claim_unconfirmed === true], ['Fixed a.js.', false]);
    const end = ev.filter((e) => e.type === 'turn_end');
    assert.strictEqual(end.length, 1);
    assert.strictEqual(end[0].ended_by || null, { error: 'stop_failure', interrupted: 'interrupt' }[cause] || null, cause);
    rmrf(home);
    rmrf(work);
  }
});

// --- GitHub Copilot and Grok Build's terminal UI (C1, 2026-12-07) ------------------------------------------------

it("C1 cli: install --agent copilot writes .github/hooks/orunmila.json, version 1, one entry per event with the same command for bash and PowerShell, a timeoutSec and an edit matcher; keeps a user's entry; --global writes ~/.copilot/hooks; uninstall takes out only Orunmila's", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const p = path.join(work, '.github', 'hooks', 'orunmila.json');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const theirs = { type: 'command', bash: './audit.sh', powershell: './audit.ps1', timeoutSec: 5 };
  fs.writeFileSync(p, JSON.stringify({ version: 1, hooks: { preToolUse: [theirs] } }));
  for (let i = 0; i < 2; i++) {
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'copilot'], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.ok(/\.claude\/settings\.json/.test(r.stdout), r.stdout);
  }
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.strictEqual(cfg.version, 1);
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['agentStop', 'postToolUse', 'postToolUseFailure', 'preToolUse', 'userPromptSubmitted']);
  assert.deepStrictEqual(cfg.hooks.preToolUse[0], theirs, "the user's entry kept, first");
  assert.strictEqual(cfg.hooks.preToolUse.length, 2, 'not doubled');
  const pre = cfg.hooks.preToolUse[1];
  assert.deepStrictEqual([pre.type, pre.matcher, pre.timeoutSec, pre.bash === pre.powershell, /connector\.js copilot preTool$/.test(pre.bash)], ['command', 'edit|create', 30, true, true]);
  assert.strictEqual(cfg.hooks.agentStop[0].matcher, undefined);
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'copilot', '--global'], env, cwd: work }).status, 0);
  const glob = JSON.parse(fs.readFileSync(path.join(fakeHome, '.copilot', 'hooks', 'orunmila.json'), 'utf8'));
  assert.ok(glob.hooks.agentStop, 'the user folder');
  assert.strictEqual(glob.version, 1, 'a new file says version 1 (Copilot rejects a file without it)');
  const u = run('bin/orunmila.js', { args: ['uninstall', '--agent', 'copilot'], env, cwd: work });
  assert.strictEqual(u.status, 0);
  assert.ok(!/undefined/.test(u.stdout), u.stdout);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(p, 'utf8')), { version: 1, hooks: { preToolUse: [theirs] } });
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

it("C1 connector: Copilot's camelCase payloads: toolArgs as a JSON string or an object, edit and create are writes, view a read, bash's textResultForLlm its output, postToolUseFailure's error a failure with no code; agentStop's claim unconfirmed; no hook prints", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['copilot', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = () => ({ sessionId: 'CP1', timestamp: 1765100000000, cwd: work });
  const a = path.join(work, 'a.js');
  fs.writeFileSync(a, 'const a = 1;\n');
  const outs = [];
  outs.push(C('prompt', { ...common(), prompt: 'fix a.js' }));
  const editArgs = JSON.stringify({ path: a, old_str: 'const a = 1;', new_str: 'const a = 2;' });
  outs.push(C('preTool', { ...common(), toolName: 'edit', toolArgs: editArgs }));
  fs.writeFileSync(a, 'const a = 2;\n');
  outs.push(C('postTool', { ...common(), toolName: 'edit', toolArgs: editArgs, toolResult: { resultType: 'success', textResultForLlm: 'edited' } }));
  outs.push(C('postTool', { ...common(), toolName: 'create', toolArgs: { path: path.join(work, 'new.js'), file_text: 'x\n' }, toolResult: { resultType: 'success', textResultForLlm: 'created' } }));
  outs.push(C('postTool', { ...common(), toolName: 'view', toolArgs: { path: a }, toolResult: { resultType: 'success', textResultForLlm: 'const a = 2;' } }));
  outs.push(C('postTool', { ...common(), toolName: 'bash', toolArgs: { command: 'npm test' }, toolResult: { resultType: 'success', textResultForLlm: '1 passed' } }));
  outs.push(C('postTool', { ...common(), toolName: 'bash', toolArgs: { command: 'npm run lint' }, error: 'lint failed' }));
  outs.push(C('stop', { ...common(), transcriptPath: path.join(work, 'none.jsonl'), stopReason: 'end_turn', stop_hook_active: false }));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Copilot hooks print nothing (AD4)');
  const ev = readEvents(home);
  assert.ok(ev.every((e) => e.session_id === 'CP1'), 'sessionId is the session');
  const w = ev.filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(w.map((e) => e.path), [a, path.join(work, 'new.js')]);
  assert.ok(/-const a = 1;/.test(w[0].diff), `against its own before: ${w[0].diff}`);
  assert.deepStrictEqual(ev.filter((e) => e.type === 'file_read').map((e) => e.path), [a]);
  const cmds = ev.filter((e) => e.type === 'command_run');
  assert.deepStrictEqual(cmds.map((c) => [c.command, c.exit_code, c.failed]), [['npm test', null, false], ['npm run lint', null, true]]);
  assert.deepStrictEqual([cmds[0].stdout_excerpt, /lint failed/.test(cmds[1].stdout_excerpt || '')], ['1 passed', true]);
  assert.strictEqual(agents.passSignalOf('copilot'), 'code');
  const claim = ev.find((e) => e.type === 'turn_claim');
  assert.strictEqual(claim.claim_unconfirmed, true);
  rmrf(home);
  rmrf(work);
});

it("C1 grok-build: install writes .grok/hooks/orunmila.json in groups with no tool matcher; camelCase payloads: Edit a write, PostToolUseFailure a failure with its error and no code, toolOutput the output; StopFailure ends the turn so; no hook prints", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home, GROK_WORKSPACE_ROOT: work };
  const r = run('bin/orunmila.js', { args: ['install', '--agent', 'grok-build'], env: { ORUNMILA_HOME: home }, cwd: work });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.ok(/hooks-trust/.test(r.stdout), r.stdout);
  const cfg = JSON.parse(fs.readFileSync(path.join(work, '.grok', 'hooks', 'orunmila.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(cfg.hooks).sort(), ['PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'Stop', 'StopFailure', 'UserPromptSubmit']);
  assert.strictEqual(cfg.hooks.PreToolUse[0].matcher, undefined, "Grok's own tool names are not stated: every tool");
  const C = (phase, payload) => run(CONNECTOR, { args: ['grok-build', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ hookEventName: ev, sessionId: 'GB1', cwd: work, workspaceRoot: work });
  const a = path.join(work, 'a.js');
  fs.writeFileSync(a, 'const a = 1;\n');
  const outs = [];
  outs.push(C('prompt', { ...common('UserPromptSubmit'), prompt: 'fix a.js' }));
  outs.push(C('preTool', { ...common('PreToolUse'), toolName: 'Edit', toolInput: { file_path: a } }));
  fs.writeFileSync(a, 'const a = 2;\n');
  outs.push(C('postTool', { ...common('PostToolUse'), toolName: 'Edit', toolInput: { file_path: a }, toolOutput: 'ok' }));
  outs.push(C('postTool', { ...common('PostToolUse'), toolName: 'Bash', toolInput: { command: 'npm test' }, toolOutput: '1 passed' }));
  outs.push(C('postTool', { ...common('PostToolUseFailure'), toolName: 'Bash', toolInput: { command: 'npm run lint' }, error: 'exit status 1' }));
  outs.push(C('postTool', { ...common('PostToolUseFailure'), toolName: 'Bash', toolInput: { command: 'npm run build' } }));
  outs.push(C('stop', common('StopFailure')));
  for (const o of outs) assert.deepStrictEqual([o.status, o.stdout], [0, ''], 'Grok Build hooks print nothing (AD4)');
  const ev = readEvents(home);
  const w = ev.filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(w.map((e) => e.path), [a]);
  assert.ok(/-const a = 1;/.test(w[0].diff));
  const cmds = ev.filter((e) => e.type === 'command_run');
  assert.deepStrictEqual(cmds.slice(0, 2).map((c) => [c.command, c.exit_code, c.failed, c.stdout_excerpt]), [['npm test', null, false, '1 passed'], ['npm run lint', null, true, '\nexit status 1']]);
  assert.deepStrictEqual(cmds.slice(2).map((c) => [c.command, c.exit_code, c.failed]), [['npm run build', null, true]], 'PostToolUseFailure alone, with no error, is a failure');
  const end = ev.filter((e) => e.type === 'turn_end');
  assert.deepStrictEqual(end.map((e) => e.ended_by || null), ['stop_failure']);
  for (const c of ev.filter((e) => e.type === 'turn_claim')) assert.strictEqual(c.claim_unconfirmed, true);
  rmrf(home);
  rmrf(work);
});

it("C1: Orunmila's Claude Code and Cursor hooks, run by Grok Build's terminal UI (it reads .claude/settings.json and .cursor/hooks.json), step aside where it has Orunmila's own hooks; Grok Build's own record", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const base = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const grok = { ...base, GROK_WORKSPACE_ROOT: work, GROK_HOOK_EVENT: 'UserPromptSubmit' };
  const claude = (env, sid) => run('src/capture/claude-code/user-prompt-submit.js', { input: JSON.stringify({ session_id: sid, transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), env, cwd: work });
  const cursor = (env, sid) => run(CONNECTOR, { args: ['cursor', 'prompt'], input: JSON.stringify({ conversation_id: sid, prompt: 'hi', hook_event_name: 'beforeSubmitPrompt', workspace_roots: [work] }), env, cwd: work });
  const own = (sid) => run(CONNECTOR, { args: ['grok-build', 'prompt'], input: JSON.stringify({ hookEventName: 'UserPromptSubmit', sessionId: sid, cwd: work, workspaceRoot: work, prompt: 'hi' }), env: grok, cwd: work });
  const sessions = () => readEvents(home).filter((e) => e.type === 'user_prompt').map((e) => e.session_id);
  claude(grok, 'A1');
  cursor(grok, 'A2');
  assert.deepStrictEqual(sessions(), ['A1', 'A2'], 'no Grok Build hooks of Orunmila: recorded as before');
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'grok-build'], env: base, cwd: work }).status, 0);
  claude(grok, 'B1');
  cursor(grok, 'B2');
  own('B3');
  assert.deepStrictEqual(sessions(), ['A1', 'A2', 'B3'], "run by Grok Build, which has Orunmila's own hooks: they step aside; its own records");
  claude(base, 'C1');
  assert.deepStrictEqual(sessions(), ['A1', 'A2', 'B3', 'C1'], 'run by Claude Code: recorded');
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

// --- FV: what Fable's checks of N2b and N4-N6 found (2026-12-07) -------------------------------------------------------

it("FV (Fable's check of N5): a hook steps aside only for an agent that runs its files, while that agent's variable names a folder that exists and the hook runs in it; otherwise it records", () => {
  const home = tmpHome();
  const P = tmpDir();
  const Q = tmpDir();
  const fakeHome = tmpDir();
  const sub = path.join(P, 'sub');
  fs.mkdirSync(sub);
  const base = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const claude = (cwd, extra, sid) => run('src/capture/claude-code/user-prompt-submit.js', { input: JSON.stringify({ session_id: sid, transcript_path: path.join(cwd, 'none.jsonl'), cwd, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), env: { ...base, ...extra }, cwd });
  const codex = (cwd, extra, sid) => run(CONNECTOR, { args: ['codex', 'prompt'], input: JSON.stringify({ session_id: sid, turn_id: 'u1', cwd, hook_event_name: 'UserPromptSubmit', model: 'm', prompt: 'hi' }), env: { ...base, ...extra }, cwd });
  const sessions = () => readEvents(home).filter((e) => e.type === 'user_prompt').map((e) => e.session_id);
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'devin', '--global'], env: base, cwd: Q }).status, 0);
  claude(Q, { DEVIN_PROJECT_DIR: path.join(P, 'no-such-folder') }, 'G1');
  claude(Q, { DEVIN_PROJECT_DIR: 'x' }, 'G2');
  claude(Q, { DEVIN_PROJECT_DIR: P }, 'G3');
  codex(P, { DEVIN_PROJECT_DIR: P }, 'G4');
  assert.deepStrictEqual(sessions(), ['G1', 'G2', 'G3', 'G4'], 'a folder that does not exist, a relative name, a hook run elsewhere, an agent whose files Devin does not run: recorded');
  claude(P, { DEVIN_PROJECT_DIR: P }, 'G5');
  claude(sub, { DEVIN_PROJECT_DIR: P }, 'G6');
  // RN-ASFV (the 1.2.0 release's mutation gate on Linux, run 48359759555): the folder named through a link is read as its
  // real path, on every OS. Before, only macOS's linked temp folder made a name differ from its real path, so on Linux a
  // hook that read the name unresolved still stepped aside, and the mutant that drops the real path survived there.
  const viaLink = path.join(tmpDir(), 'via-link');
  fs.symlinkSync(P, viaLink, 'junction'); // a junction on Windows, which needs no administrator rights
  claude(P, { DEVIN_PROJECT_DIR: viaLink }, 'G6b');
  assert.deepStrictEqual(sessions(), ['G1', 'G2', 'G3', 'G4'], 'run in the folder Devin names, or below it, with its hooks of Orunmila: the Claude Code hook steps aside');
  claude(P, {}, 'G7');
  assert.deepStrictEqual(sessions(), ['G1', 'G2', 'G3', 'G4', 'G7'], 'no variable: recorded');
  rmrf(home);
  rmrf(P);
  rmrf(Q);
  rmrf(fakeHome);
  rmrf(path.dirname(viaLink)); // the link's own folder (P, its target, is already gone)
});

it("FV (Fable's check of N4): install names no hooks.json event whose entry already runs Orunmila's hook, so it can end at exit 0; uninstall names Orunmila's hooks left in hooks.json, exits 1 and never writes it", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const install = () => run('bin/orunmila.js', { args: ['install', '--agent', 'factory'], env, cwd: work });
  assert.strictEqual(install().status, 0);
  const settings = JSON.parse(fs.readFileSync(path.join(work, '.factory', 'settings.json'), 'utf8'));
  const hj = path.join(work, '.factory', 'hooks.json');
  const copied = { ...settings.hooks, Notification: [{ hooks: [{ type: 'command', command: './notify.sh' }] }] };
  fs.writeFileSync(hj, JSON.stringify(copied));
  const r = install();
  assert.strictEqual(r.status, 0, r.stdout);
  assert.ok(!/defines/.test(r.stdout), r.stdout);
  fs.writeFileSync(hj, JSON.stringify({ ...copied, Stop: [{ hooks: [{ type: 'command', command: './mine.sh' }] }] }));
  const r2 = install();
  assert.strictEqual(r2.status, 1, r2.stdout);
  assert.ok(/defines Stop, which replaces the same event/.test(r2.stdout), r2.stdout);
  fs.writeFileSync(hj, JSON.stringify(copied));
  const before = fs.readFileSync(hj, 'utf8');
  const u = run('bin/orunmila.js', { args: ['uninstall', '--agent', 'factory'], env, cwd: work });
  assert.strictEqual(u.status, 1, u.stdout);
  assert.ok(/removed \d+ of Orunmila's hook entries from/.test(u.stdout), u.stdout);
  assert.ok(/hooks\.json still holds Orunmila's hooks for .*Stop.*remove them from it by hand/.test(u.stdout), u.stdout);
  assert.ok(!/No Orunmila hook found/.test(u.stdout), u.stdout);
  assert.strictEqual(fs.readFileSync(hj, 'utf8'), before, 'hooks.json is never written');
  const u2 = run('bin/orunmila.js', { args: ['uninstall', '--agent', 'factory'], env, cwd: work });
  assert.strictEqual(u2.status, 1, u2.stdout);
  assert.ok(/still holds Orunmila's hooks/.test(u2.stdout) && !/No Orunmila hook found/.test(u2.stdout), 'nothing left in settings.json, some in hooks.json: ' + u2.stdout);
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

it("FV (Fable's check of N2b) D2: a short file that branches, loops or declares nothing is not a stub; a declaration on one line whose body is empty or a stub body is", () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const grade = (body) => {
    const e = { type: 'file_write', source: 'hook', agent: 'antigravity', path: '/w/login.js', diff: unifiedDiff('', body, '/w/login.js'), before_unknown: true };
    const c = reconcileTurn({ promptText: '', claimText: 'I implemented login in login.js.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims[0];
    return [c.outcome, c.causeHints];
  };
  const real = {
    'if and return': 'function isAdult(age) {\n  if (age >= 18) {\n    return true;\n  }\n  return false;\n}\n',
    'a loop': 'function hasAdmin(users) {\n  for (const u of users) {\n    if (u.role === "admin") {\n      return true;\n    }\n  }\n  return false;\n}\n',
    'else': 'module.exports = function allowed(req) {\n  if (!req.user) {\n    return false;\n  } else {\n    return true;\n  }\n};\n',
    'an empty object': '{}\n',
    'an empty config call': 'export default defineConfig({\n});\n',
    'a call': 'startServer(loadConfig(), [\n]);\n',
    'Python that branches': 'def is_adult(age):\n    if age >= 18:\n        return True\n    return False\n',
    'one line with logic': 'function add(a, b) { return a + b; }\n',
  };
  for (const [k, body] of Object.entries(real)) assert.deepStrictEqual(grade(body), ['verified', []], k);
  const stubs = {
    'an empty function on one line': 'function handler() {}\n',
    'an empty class on one line': 'class Service {}\n',
    'return null on one line': 'function handler() { return null; }\n',
    'an arrow to null': 'export const handler = () => null;\n',
    'def with pass on one line': 'def handler(): pass\n',
    "Python's ellipsis": 'def handler():\n    ...\n',
    'not implemented yet': 'function f() {\n  throw new Error("not implemented yet");\n}\n',
    'a TODO throw': 'function f() {\n  throw new Error("TODO");\n}\n',
    "Go's panic": 'func F() {\n\tpanic("not implemented")\n}\n',
    'a typed signature': 'export function f(): string | null {\n  return null;\n}\n',
    'a method': 'class A {\n  run() {\n    return null;\n  }\n}\n',
    'a TODO comment alone': '// TODO: implement login\n',
  };
  for (const [k, body] of Object.entries(stubs)) assert.deepStrictEqual(grade(body), ['partial', ['stub-before-unknown']], k);
});

it("FV (Fable's check of N2b): a second Qoder Stop, or a second StopFailure, with nothing between is an ending of its own and recorded; a Stop after a StopFailure that carried no text ends that turn once", () => {
  const cases = [
    [['Stop', 'Stop'], 2],
    [['StopFailure', 'StopFailure'], 2],
    [['StopFailure-bare', 'Stop'], 1],
  ];
  for (const [order, want] of cases) {
    const home = tmpHome();
    const work = tmpDir();
    const env = { ORUNMILA_HOME: home };
    const C = (phase, payload) => run(CONNECTOR, { args: ['qoder', phase], input: JSON.stringify(payload), env, cwd: work });
    const common = (ev) => ({ session_id: 'QD9', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev });
    C('prompt', { ...common('UserPromptSubmit'), prompt: 'run the tests' });
    order.forEach((ev, i) => {
      const failure = ev.startsWith('StopFailure');
      const text = ev === 'StopFailure-bare' ? {} : { last_assistant_message: 'Ran the tests.' };
      C('stop', { ...common(failure ? 'StopFailure' : 'Stop'), stop_hook_active: false, ...text, ...(failure ? { error_type: 'rate_limit', error: `rate limited ${i + 1}` } : {}) });
    });
    const ends = readEvents(home).filter((e) => e.type === 'turn_end');
    assert.strictEqual(ends.length, want, `${order.join(' then ')}: ${want} turn end(s), got ${ends.length}`);
    if (order[0] === 'StopFailure') assert.deepStrictEqual(ends.map((e) => e.error), ['rate limited 1', 'rate limited 2'], 'each error kept');
    if (order[0] === 'StopFailure-bare') assert.strictEqual(ends[0].ended_by, 'stop_failure');
    rmrf(home);
    rmrf(work);
  }
});

it("FV (Fable's check of N6): an Auggie write with no cwd and a workspace root that is not a string is still recorded, against the hook's own folder", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['augment', phase], input: JSON.stringify(payload), env, cwd: work });
  fs.writeFileSync(path.join(work, 'z.js'), 'const z = 1;\n');
  const o = C('postTool', { hook_event_name: 'PostToolUse', conversation_id: 'AU9', workspace_roots: [42], tool_name: 'save-file', tool_input: { path: 'z.js', file_content: 'const z = 1;\n' }, tool_output: 'ok', tool_is_error: false });
  assert.deepStrictEqual([o.status, o.stdout], [0, '']);
  const w = readEvents(home).filter((e) => e.type === 'file_write');
  assert.deepStrictEqual(w.map((e) => [path.isAbsolute(e.path), path.basename(e.path)]), [[true, 'z.js']]);
  rmrf(home);
  rmrf(work);
});

// --- FV2: what Fable's check of C1 and FV found (2026-12-07) -----------------------------------------------------------

it("FV2 (Fable's check of FV): a relative or root folder in DEVIN_PROJECT_DIR names no project: a Claude Code hook anywhere records, with Devin's hooks installed globally", () => {
  const home = tmpHome();
  const R = tmpDir();
  const fakeHome = tmpDir();
  const base = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const claude = (extra, sid) => run('src/capture/claude-code/user-prompt-submit.js', { input: JSON.stringify({ session_id: sid, transcript_path: path.join(R, 'none.jsonl'), cwd: R, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), env: { ...base, ...extra }, cwd: R });
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'devin', '--global'], env: base, cwd: R }).status, 0);
  claude({ DEVIN_PROJECT_DIR: '.' }, 'R1');
  claude({ DEVIN_PROJECT_DIR: '..' }, 'R2');
  claude({ DEVIN_PROJECT_DIR: path.parse(R).root }, 'R3');
  assert.deepStrictEqual(readEvents(home).filter((e) => e.type === 'user_prompt').map((e) => e.session_id), ['R1', 'R2', 'R3']);
  rmrf(home);
  rmrf(R);
  rmrf(fakeHome);
});

it("FV2 (Fable's check of FV): after a Qoder Stop and the StopFailure that pairs with it, a further StopFailure is an ending of its own, with its error", () => {
  const home = tmpHome();
  const work = tmpDir();
  const env = { ORUNMILA_HOME: home };
  const C = (phase, payload) => run(CONNECTOR, { args: ['qoder', phase], input: JSON.stringify(payload), env, cwd: work });
  const common = (ev) => ({ session_id: 'QD8', transcript_path: path.join(work, 'none.jsonl'), cwd: work, hook_event_name: ev });
  C('prompt', { ...common('UserPromptSubmit'), prompt: 'run the tests' });
  C('stop', { ...common('Stop'), stop_hook_active: false, last_assistant_message: 'Done 2' });
  for (const n of [3, 4]) C('stop', { ...common('StopFailure'), last_assistant_message: 'Done 2', error_type: 'rate_limit', error: `rate limited ${n}` });
  const ends = readEvents(home).filter((e) => e.type === 'turn_end');
  assert.deepStrictEqual(ends.map((e) => [e.ended_by || null, e.error || null]), [[null, null], ['stop_failure', 'rate limited 4']]);
  rmrf(home);
  rmrf(work);
});

it("FV2 (Fable's check of FV) D2: a call whose callback is empty is not a declaration; a typed Python one-liner, a stub body with a trailing comment, an empty body holding a comment, and C#'s NotImplementedException are stubs", () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const grade = (body) => {
    const e = { type: 'file_write', source: 'hook', agent: 'antigravity', path: '/w/login.js', diff: unifiedDiff('', body, '/w/login.js'), before_unknown: true };
    const c = reconcileTurn({ promptText: '', claimText: 'I implemented login in login.js.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims[0];
    return [c.outcome, c.causeHints];
  };
  for (const body of ['const server = http.createServer(app).listen(3000, () => {\n});\n', 'server.listen(3000, () => {\n});\n', "process.on('SIGTERM', () => {\n});\n", "app.get('/', function (req, res) {\n});\n"]) {
    assert.deepStrictEqual(grade(body), ['verified', []], body);
  }
  for (const body of ['def handler(x: int): pass\n', 'def handler(x: int) -> None:\n    pass\n', 'function login() {\n  return null; // TODO: implement\n}\n', 'function login() { /* TODO */ }\n', 'public void Login() {\n  throw new NotImplementedException();\n}\n', 'module.exports = function login() {\n  return null;\n};\n']) {
    assert.deepStrictEqual(grade(body), ['partial', ['stub-before-unknown']], body);
  }
});

it("FV2 (Fable's check of C1): Copilot's install says the file names this machine's Orunmila folder; a file whose version is not 1 is left as it is, exit 1; disableAllHooks is named, exit 1", () => {
  const home = tmpHome();
  const work = tmpDir();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const p = path.join(work, '.github', 'hooks', 'orunmila.json');
  const install = () => run('bin/orunmila.js', { args: ['install', '--agent', 'copilot'], env, cwd: work });
  const r = install();
  assert.strictEqual(r.status, 0, r.stdout);
  assert.ok(/this machine's Orunmila folder/.test(r.stdout) && /out of the repository's commits/.test(r.stdout), r.stdout);
  // O (2026-12-07): no guessing what Copilot does when a hook fails. Its hooks reference (GitHub's docs source, read
  // whole by Fable's close-out check): a preToolUse command hook that crashes or exits non-zero denies the tool call; a
  // timeout lets it through. So install says so, and says to uninstall before removing Orunmila.
  assert.ok(/denies the tool call/.test(r.stdout) && /not yet known/.test(r.stdout) === false && /may stop/.test(r.stdout) === false && /uninstall --agent copilot/.test(r.stdout), r.stdout);
  for (const version of [2, '1']) {
    const theirs = JSON.stringify({ version, hooks: {} });
    fs.writeFileSync(p, theirs);
    const r2 = install();
    assert.strictEqual(r2.status, 1, r2.stdout);
    assert.ok(/rejects the whole file/.test(r2.stdout), r2.stdout);
    assert.strictEqual(fs.readFileSync(p, 'utf8'), theirs, 'left as it is');
  }
  fs.writeFileSync(p, JSON.stringify({ version: 1, disableAllHooks: true, hooks: {} }));
  const r3 = install();
  assert.strictEqual(r3.status, 1, r3.stdout);
  assert.ok(/disableAllHooks/.test(r3.stdout), r3.stdout);
  rmrf(home);
  rmrf(work);
  rmrf(fakeHome);
});

it("OWE1 (LD497, Fable's final check): install names the Closeout Gate once, never 'The The', with or without --with-gate", () => {
  const home = tmpHome();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  for (const extra of [[], ['--with-gate']]) {
    const work = tmpDir();
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'devin', ...extra], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stdout);
    assert.ok(/The Closeout Gate/.test(r.stdout), r.stdout);
    assert.ok(!/\bThe The\b/i.test(r.stdout), `doubled article with ${extra.join(' ') || 'a plain install'}:\n${r.stdout}`);
    rmrf(work);
  }
  rmrf(home);
  rmrf(fakeHome);
});

it("OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so", () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const run0 = (agent) => ({ type: 'command_run', source: 'hook', agent, command: 'npm test', exit_code: null, failed: false, stdout_excerpt: '' });
  const outcome = (id) => reconcileTurn({ promptText: '', claimText: 'All tests pass.', turnEvents: [run0(id)], sessionTargets: [], strictProof: false }).claims.map((c) => c.outcome);
  const hooked = agents.listAgents().map((a) => a.id).filter((id) => !agents.getAdapter(id).hookless);
  const code = hooked.filter((id) => agents.passSignalOf(id) === 'code');
  assert.ok(code.length > 0 && code.length < hooked.length, 'both kinds exist, so the sentence must be qualified');
  for (const id of hooked) assert.deepStrictEqual(outcome(id), [code.includes(id) ? 'unverifiable' : 'verified'], id);
  const PHRASE = 'where only an exit code shows a pass';
  const defs = {
    'README.md': (t) => t.split('\n').filter((l) => l.startsWith('| `unverifiable` |')),
    'docs/GUIDE.md': (t) => t.split('\n').filter((l) => l.startsWith('| `unverifiable` |')),
    'skills/orunmila/SKILL.md': (t) => t.split('\n').filter((l) => l.startsWith('| `unverifiable` |')),
    'SKILL.md': (t) => t.split('\n').filter((l) => l.startsWith('- `unverifiable` -') || l.includes('`run-proves-nothing`')),
    'src/render/terminal.js': (t) => t.split('\n').filter((l) => l.includes("label: 'unverifiable")),
    'src/render/trail-visual.js': (t) => t.split('\n').filter((l) => l.includes('The claim was too vague to check')),
  };
  for (const [file, pick] of Object.entries(defs)) {
    const lines = pick(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
    assert.ok(lines.length > 0, `${file}: its definition of unverifiable was not found`);
    for (const l of lines) assert.ok(!/no exit code/.test(l) || l.includes(PHRASE), `${file}: "no exit code" unqualified:\n${l}`);
  }
});

it("OWE3 (LD505): the upgrading note on test runs with no exit code names every agent whose success hook is its pass signal, as the code reads them", () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  const at = text.indexOf('\n## [1.2.0] — ');
  assert.ok(at > 0, 'the 1.2.0 section was not found');
  const bullets = text.slice(at, text.indexOf('\n## [', at + 1)).split('\n- ').filter((b) => b.startsWith('**A Codex, Gemini CLI'));
  assert.strictEqual(bullets.length, 1, 'the note on code-less test runs was not found once');
  const note = bullets[0].replace(/\s+/g, ' ');
  const hook = agents.listAgents().map((a) => a.id).filter((id) => agents.passSignalOf(id) === 'hook');
  assert.ok(hook.length >= 3, hook.join(', '));
  for (const id of hook) assert.ok(note.includes(agents.getAdapter(id).label), `${id} (${agents.getAdapter(id).label}): its code-less run passes, and the note does not say so`);
});

it("OWE1 (LD497): the docs ask for a first real run outside /tmp, the only temp folders Orunmila does not grade, not outside 'a temp folder'", () => {
  const { isInfrastructurePath } = require('../src/reconcile/matcher');
  assert.deepStrictEqual(['/tmp/a.js', '/private/tmp/a.js', '/var/tmp/a.js', '/var/folders/x/T/a.js', 'C:/Users/u/AppData/Local/Temp/a.js'].map(isInfrastructurePath), [true, true, false, false, false]);
  for (const file of ['docs/GUIDE.md', 'CHANGELOG.md']) {
    const t = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(!t.includes('a temp folder such as /tmp'), `${file} still says "a temp folder such as /tmp"`);
  }
});

it("Close-out sweep (2026-12-07): install for an agent the Closeout Gate does not run for says so, and never advises the Claude Code gate; Junie, which picks up hooks in open sessions, is not told to restart", () => {
  const home = tmpHome();
  const fakeHome = tmpDir();
  const env = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  for (const id of ['copilot', 'devin', 'junie']) {
    const work = tmpDir();
    const r = run('bin/orunmila.js', { args: ['install', '--agent', id], env, cwd: work });
    assert.strictEqual(r.status, 0, r.stdout);
    assert.ok(!/--agent claude-code --with-gate/.test(r.stdout), r.stdout);
    assert.ok(/runs for claude-code and cursor only/.test(r.stdout), r.stdout);
    if (id === 'junie') assert.ok(!/Restart Junie/.test(r.stdout) && /picks these up in open sessions/.test(r.stdout), r.stdout);
    rmrf(work);
  }
  const work = tmpDir();
  const c = run('bin/orunmila.js', { args: ['install', '--agent', 'cursor'], env, cwd: work });
  assert.ok(/--agent cursor --with-gate/.test(c.stdout), c.stdout);
  rmrf(work);
  rmrf(home);
  rmrf(fakeHome);
});

it("OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration", () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const grade = (body) => {
    const e = { type: 'file_write', source: 'hook', agent: 'antigravity', path: '/w/login.ts', diff: unifiedDiff('', body, '/w/login.ts'), before_unknown: true };
    const c = reconcileTurn({ promptText: '', claimText: 'I implemented login in login.ts.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims[0];
    return [c.outcome, c.causeHints];
  };
  const stubs = [
    'export default () => {\n};\n',
    'export default async (req, res) => {\n  return null;\n};\n',
    'export const handler = async (e: Event): Promise<void> => {\n};\n',
    'const f: Handler = async (e) => {\n};\n',
    'const f = <T>(x: T) => {\n};\n',
    'void Foo::bar() {\n}\n',
    'Foo::~Foo() {\n}\n',
  ];
  for (const body of stubs) assert.deepStrictEqual(grade(body), ['partial', ['stub-before-unknown']], body);
  const calls = ['server.listen(3000, () => {\n});\n', 'export default app.listen(3000, () => {\n});\n', "router.get('/', async (req, res) => {\n});\n"];
  for (const body of calls) assert.deepStrictEqual(grade(body), ['verified', []], body);
});

it("OWE2 (LD487, FV2's regressions): DEVIN_PROJECT_DIR spelled as the root ('//', '/.', '/..', a project followed by enough '..') names no project: a Claude Code hook records, with Devin's hooks installed globally", () => {
  const home = tmpHome();
  const R = fs.realpathSync(tmpDir());
  const fakeHome = tmpDir();
  const base = { ORUNMILA_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome };
  const claude = (extra, sid) => run('src/capture/claude-code/user-prompt-submit.js', { input: JSON.stringify({ session_id: sid, transcript_path: path.join(R, 'none.jsonl'), cwd: R, hook_event_name: 'UserPromptSubmit', prompt: 'hi' }), env: { ...base, ...extra }, cwd: R });
  assert.strictEqual(run('bin/orunmila.js', { args: ['install', '--agent', 'devin', '--global'], env: base, cwd: R }).status, 0);
  const root = path.parse(R).root;
  const up = [R, ...R.slice(root.length).split(path.sep).filter(Boolean).map(() => '..')].join(path.sep);
  const names = process.platform === 'win32' ? [root + '.', root + '..', up] : ['//', '/.', '/..', up];
  names.forEach((n, i) => claude({ DEVIN_PROJECT_DIR: n }, `S${i}`));
  assert.deepStrictEqual(readEvents(home).filter((e) => e.type === 'user_prompt').map((e) => e.session_id), names.map((_, i) => `S${i}`), names.join(' | '));
  rmrf(home);
  rmrf(R);
  rmrf(fakeHome);
});

it("FV3 (Fable's check of 1.2.0): D2 finds a C++ method with a namespaced return type or an operator name, and an arrow with a function-typed parameter or name; a call passing a callback stays no declaration", () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const grade = (body) => {
    const e = { type: 'file_write', source: 'hook', agent: 'antigravity', path: '/w/foo.cc', diff: unifiedDiff('', body, '/w/foo.cc'), before_unknown: true };
    const c = reconcileTurn({ promptText: '', claimText: 'I implemented Foo in foo.cc.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims[0];
    return [c.outcome, c.causeHints];
  };
  const stubs = [
    'std::string Foo::name() {\n}\n',
    'std::vector<int> Foo::items() {\n}\n',
    'bool Foo::operator==(const Foo& o) {\n}\n',
    'const f = (cb: () => void) => {\n};\n',
    'const f: (x: number) => void = (x) => {\n};\n',
    'export default (cb: () => void) => {\n};\n',
  ];
  for (const body of stubs) assert.deepStrictEqual(grade(body), ['partial', ['stub-before-unknown']], body);
  const calls = [
    'items.map((x: () => void) => {\n});\n',
    'const r: X = await run(async () => {\n});\n',
    'std::sort(v.begin(), v.end(), [](int a, int b) {\n});\n',
    "app.on('x', (cb: () => void) => {\n});\n",
  ];
  for (const body of calls) assert.deepStrictEqual(grade(body), ['verified', []], body);
});

it("FV3 (Fable's check of 1.2.0): 1.2.0's upgrading notes call every agent new in this release new wherever they name it, and name CASE16's change to what the joint lists hold", () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  const at = text.indexOf('\n### Upgrading from 1.1.x\n');
  assert.ok(at > 0, '1.2.0 upgrading notes not found');
  const notes = text.slice(at, text.indexOf('\n### Added\n', at)).replace(/\s+/g, ' ');
  const sentences = text.slice(at, text.indexOf('\n### Added\n', at)).split('\n- ').flatMap((b) => b.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z`(*])/));
  const inOneOneOne = ['claude-code', 'cursor', 'aider', 'codex', 'continue', 'antigravity', 'gemini-cli', 'generic'];
  const added = agents.listAgents().map((a) => a.id).filter((id) => !inOneOneOne.includes(id));
  assert.strictEqual(added.length, 8, added.join(', '));
  for (const id of added) {
    const name = agents.getAdapter(id).label.replace(/\s*\(.*\)$/, '');
    for (const s of sentences.filter((x) => x.includes(name))) assert.ok(s.includes('new in this release'), `${name} is new in 1.2.0, but this sentence reads as a change for an upgrader: ${s}`);
  }
  assert.ok(notes.includes('(CASE16') && notes.includes('joint.unexplained`'), 'the upgrading notes do not name CASE16 changing what the joint lists hold');
});

it("FV3 (Fable's check of 1.2.0): no help, README or guide line says install --intake sends every hook payload; the help says the recorder is a separate hook, not sent", () => {
  const help = run('bin/orunmila.js', { args: ['--help'] });
  assert.strictEqual(help.status, 0);
  const out = help.stdout.replace(/\s+/g, ' ');
  assert.ok(out.includes('the recorder is a separate hook, not sent'), 'the --intake help line does not say the recorder is not sent');
  const root = path.join(__dirname, '..');
  for (const [name, text] of [['--help', out], ...['README.md', 'docs/GUIDE.md', 'docs/START.md', 'skills/orunmila/SKILL.md'].map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8').replace(/\s+/g, ' ')])]) {
    assert.ok(!text.includes('every hook payload'), `${name} says --intake sends every hook payload`);
  }
});

runAll('agents');
