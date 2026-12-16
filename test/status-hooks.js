// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/status-hooks.js — `orunmila status` names every hook whose script is missing (Phase 5 plan section 6, slice PM3,
 * LD291). An install made through a package runner's cache (npx, pnpm dlx) writes hooks that name files inside that
 * cache; when the cache is cleared they name files that are gone, and the agent's hooks then capture nothing. Status
 * says so, per hook, and exits 1. A throwaway project and home; made-up paths.
 */

const { spawn } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, run, it, runAll } = require('./helpers');

it('PM3 (LD291): status names each hook whose script is missing, with its event and path, and exits 1; with every script there it names none and exits 0', () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  try {
    const here = path.join(project, 'kept', 'src', 'capture', 'claude-code');
    fs.mkdirSync(here, { recursive: true });
    fs.writeFileSync(path.join(here, 'stop.js'), '// a script that is there\n');
    const gone = path.join(project, '.npm', '_npx', 'abc123', 'node_modules', 'orunmila', 'src', 'capture', 'claude-code', 'post-tool-use.js');
    const settings = {
      hooks: {
        PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${gone}"` }] }],
        Stop: [
          { matcher: '*', hooks: [{ type: 'command', command: `node "${path.join(here, 'stop.js')}"` }] },
          { matcher: '*', hooks: [{ type: 'command', command: `node ${path.join(here, 'law-gate.js')} --marks` }] },
        ],
        UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'http', url: 'http://127.0.0.1:47390/' }] }],
      },
    };
    fs.mkdirSync(path.join(project, '.claude'));
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify(settings));
    const r = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`[PostToolUse] ${gone}`), r.stdout);
    assert.ok(r.stdout.includes(`[Stop] ${path.join(here, 'law-gate.js')}`), r.stdout);
    assert.ok(!r.stdout.includes(`[Stop] ${path.join(here, 'stop.js')}`), 'a script that is there is not named');
    assert.ok(/2 hooks name a script that is not there/.test(r.stdout), r.stdout);
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: settings.hooks.Stop.slice(0, 1) } }));
    const ok = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    assert.ok(!/not there/.test(ok.stdout), ok.stdout);
  } finally {
    rmrf(project);
    rmrf(home);
  }
});

it("F24: in a Cursor project, status and lenses read Cursor's hooks file: the Stain Map on, for Cursor; a Cursor hook whose script is gone is named; a folder with no agent's hooks reads as before", () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  try {
    const here = path.join(project, 'kept', 'src', 'capture');
    fs.mkdirSync(here, { recursive: true });
    fs.writeFileSync(path.join(here, 'connector.js'), '// there\n');
    const cmd = (p, phase) => `node "${p}" cursor ${phase}`;
    fs.mkdirSync(path.join(project, '.cursor'));
    fs.writeFileSync(path.join(project, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { postToolUse: [{ command: cmd(path.join(here, 'connector.js'), 'postTool') }], afterAgentResponse: [{ command: cmd(path.join(project, 'gone', 'connector.js'), 'stop') }] } }));
    const st = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(st.stdout.includes('Lenses (Cursor): Stain Map \x1b[32mon\x1b[0m'), st.stdout);
    assert.ok(!st.stdout.includes('Lenses: Stain Map'), 'no Claude Code line for a folder with only Cursor hooks');
    assert.ok(st.stdout.includes(`[afterAgentResponse] ${path.join(project, 'gone', 'connector.js')}`), st.stdout);
    assert.strictEqual(st.status, 1, 'a hook naming a missing script exits 1');
    const ln = run('bin/orunmila.js', { args: ['lenses'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(ln.stdout.includes(path.join(project, '.cursor', 'hooks.json')), ln.stdout);
    assert.ok(/The Stain Map\s+.\[32m✓ installed/.test(ln.stdout), ln.stdout); // . is the colour code's escape character
    const asked = run('bin/orunmila.js', { args: ['status', '--agent', 'claude-code'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(asked.stdout.includes('Lenses: Stain Map \x1b[2moff\x1b[0m'), '--agent still names the one asked for: ' + asked.stdout);
    const empty = fs.realpathSync(tmpDir());
    try {
      const none = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: empty });
      assert.ok(none.stdout.includes('Lenses: Stain Map \x1b[2moff\x1b[0m'), none.stdout);
    } finally {
      rmrf(empty);
    }
  } finally {
    rmrf(project);
    rmrf(home);
  }
});

it("F42: status counts sessions by their ids only: the Sentinel's rows, which name no session, are not a session", () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  try {
    const ev = (o) => JSON.stringify({ ts: '2026-11-28T09:00:00.000Z', ...o });
    fs.writeFileSync(path.join(home, 'events.jsonl'), [ev({ session_id: 's-one', turn_id: 't1', type: 'user_prompt', text: 'go' }), ev({ session_id: null, source: 'fs-sentinel', type: 'file_write', path: '/p/a.js' }), ev({ session_id: null, source: 'fs-sentinel', type: 'file_write', path: '/p/b.js' })].join('\n') + '\n');
    fs.writeFileSync(path.join(home, 'log-state.json'), JSON.stringify({ schema: 2 }));
    const st = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(st.stdout.includes('Sessions seen: 1\n'), st.stdout);
  } finally {
    rmrf(project);
    rmrf(home);
  }
});

it('SEC2 (LD415): status names each session the intake holds (intake/held.json) whose log is not on disk, and exits 1; with every held log there it names none', () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  try {
    fs.mkdirSync(path.join(home, 'intake'), { recursive: true });
    fs.mkdirSync(path.join(home, 'sessions', 'ses_here'), { recursive: true });
    fs.writeFileSync(path.join(home, 'sessions', 'ses_here', 'raw.jsonl'), '{"not":"checked here"}\n');
    fs.writeFileSync(path.join(home, 'intake', 'held.json'), JSON.stringify(['ses_gone', 'ses_here']));
    const r = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('Sessions the intake holds: 2; 1 of them has no log on disk: ses_gone'), r.stdout);
    fs.writeFileSync(path.join(home, 'intake', 'held.json'), JSON.stringify(['ses_here']));
    const ok = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    assert.ok(ok.stdout.includes('Sessions the intake holds: 1\n') && !ok.stdout.includes('no log on disk'), ok.stdout);
  } finally {
    rmrf(project);
    rmrf(home);
  }
});

/** The CLI as a child that does not block this process, so an intake served here can answer it. */
function runAsync(args, env, cwd) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), ...args], { env: { ...process.env, ...env }, cwd });
    let stdout = '';
    let stderr = '';
    c.stdout.on('data', (d) => (stdout += d));
    c.stderr.on('data', (d) => (stderr += d));
    c.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

// #13 (step 1.7 of the 2026-12-16 plan): the starter gives every hook the home it sits in, whatever the shell says
// (R3-9), so a shell whose ORUNMILA_HOME names another home starts, and reads, an intake these hooks never reach.
it("#13: status, intake start and intake status name a shell home that is not the one this folder's hooks record to, and status exits 1; the hooks' own home names nothing", async () => {
  const project = fs.realpathSync(tmpDir());
  const base = tmpDir(); // as given, not its real path: a Unix socket's address holds at most 103 bytes (macOS)
  let server = null;
  try {
    const theirs = path.join(base, 'hooks');
    const mine = path.join(base, 'mine');
    // The hooks' home as install leaves it: the starter, and a current version holding the sender.
    fs.mkdirSync(path.join(theirs, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(theirs, 'bin', 'orunmila-start.js'), '// the starter\n');
    fs.mkdirSync(path.join(theirs, 'runtime', 'v1', 'src', 'capture', 'claude-code'), { recursive: true });
    fs.writeFileSync(path.join(theirs, 'runtime', 'v1', 'src', 'capture', 'claude-code', 'intake-send.js'), '// the sender\n');
    fs.writeFileSync(path.join(theirs, 'runtime', 'v1', 'src', 'capture', 'connector.js'), '// the connector\n');
    fs.writeFileSync(path.join(theirs, 'runtime', 'current'), 'v1\n');
    const file = path.join(project, '.claude', 'settings.json');
    fs.mkdirSync(path.join(project, '.claude'));
    // An earlier install's hook naming its script directly, and a starter named by a relative path: no home is read from
    // either. The same home named by two hooks is named once.
    const direct = path.join(project, 'kept', 'src', 'capture', 'claude-code', 'stop.js');
    fs.mkdirSync(path.dirname(direct), { recursive: true });
    fs.writeFileSync(direct, '// a script that is there\n');
    const sender = { type: 'command', command: `node "${path.join(theirs, 'bin', 'orunmila-start.js')}" src/capture/claude-code/intake-send.js` };
    fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ matcher: '*', hooks: [sender] }], SessionEnd: [{ matcher: '*', hooks: [sender] }], Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${direct}"` }, { type: 'command', command: 'node bin/orunmila-start.js src/capture/claude-code/intake-send.js' }] }] } }));
    const line = `This shell's Orunmila home is ${mine}, but the hooks in ${file} record to ${theirs}`;
    const fix = `Set ORUNMILA_HOME to ${theirs} in this shell`;
    const st = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: mine }, cwd: project });
    assert.strictEqual(st.status, 1, st.stdout + st.stderr);
    assert.ok(st.stdout.includes(line) && st.stdout.includes(fix), st.stdout);
    assert.strictEqual(st.stdout.split("This shell's Orunmila home").length, 2, `named once: ${st.stdout}`);
    const down = run('bin/orunmila.js', { args: ['intake', 'status'], env: { ORUNMILA_HOME: mine }, cwd: project });
    assert.ok(down.stdout.includes(line) && down.stdout.includes('not running'), down.stdout);
    // An intake already running in the shell's home: start names the mismatch, then says it runs, and starts nothing.
    const { createRouter } = require('../src/opon/intake/router');
    const { createServer } = require('../src/opon/intake/server');
    const { nowMono } = require('../src/opon/intake/mono');
    const router = createRouter({ home: mine, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => false, codeRoot: path.join(ROOT, 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [] });
    server = createServer({ home: mine, router, pollMs: 10 });
    const up0 = await server.start();
    assert.strictEqual(up0.ok, true, JSON.stringify(up0));
    const start = await runAsync(['intake', 'start'], { ORUNMILA_HOME: mine }, project);
    assert.ok(start.stdout.includes(line) && start.stdout.includes('already running'), start.stdout + start.stderr);
    const up = await runAsync(['intake', 'status'], { ORUNMILA_HOME: mine }, project);
    assert.ok(up.stdout.includes(line) && up.stdout.includes('running (pid'), up.stdout + up.stderr);
    const same = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: theirs }, cwd: project });
    assert.strictEqual(same.status, 0, same.stdout + same.stderr);
    assert.ok(!same.stdout.includes("This shell's Orunmila home"), same.stdout);
    // Cursor lists each hook's command on its own entry; its hooks are read the same way.
    const cursor = path.join(project, 'cursor');
    fs.mkdirSync(path.join(cursor, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(cursor, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { postToolUse: [{ command: `node "${path.join(theirs, 'bin', 'orunmila-start.js')}" src/capture/connector.js cursor postTool` }] } }));
    const cu = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: mine }, cwd: cursor });
    assert.strictEqual(cu.status, 1, cu.stdout + cu.stderr);
    assert.ok(cu.stdout.includes(`the hooks in ${path.join(cursor, '.cursor', 'hooks.json')} record to ${theirs}`), cu.stdout);
  } finally {
    if (server) await server.stop('test over');
    rmrf(project);
    rmrf(base);
  }
});

runAll('status-hooks');
