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

it('1.4g (T21, Z-L3): status says plainly that with the Babaláwo off, as it is by default, sessions are recorded and none is judged; with the judge on, it does not', () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  try {
    const here = path.join(project, 'kept', 'src', 'capture', 'claude-code');
    fs.mkdirSync(here, { recursive: true });
    fs.writeFileSync(path.join(here, 'stop.js'), '// a script that is there\n');
    fs.mkdirSync(path.join(project, '.claude'));
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${path.join(here, 'stop.js')}"` }] }] } }));
    const line = 'The Babaláwo, the judge, is off, as it is by default. To have sessions judged, it judges the sessions the intake records: orunmila install --intake, then orunmila install --with-judge, then orunmila intake start.'; // S130-9: this install has no intake
    const off = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(off.stdout.includes(line), off.stdout);
    require('../src/opon/intake/switches').setJudge(home, true);
    const on = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(!on.stdout.includes('the judge, is off'), on.stdout);
    require('../src/opon/intake/switches').setJudge(home, false);
    const env = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home, ORUNMILA_JUDGE_LIVE: '1' }, cwd: project });
    assert.ok(!env.stdout.includes('the judge, is off'), 'ORUNMILA_JUDGE_LIVE=1 in this shell turns it on for an intake started here: ' + env.stdout);
  } finally {
    rmrf(project);
    rmrf(home);
  }
});

// G4 (1.2.2's grid sweep): status said "this install records sessions" in a folder where nothing was installed, and after
// `install --intake` alone its lens row read every lens off and never named the intake route the sessions go by.
it('1.4g (1.2.2 grid sweep): status says an install records sessions only where hooks here record them, and names the intake route when only its hooks are here', () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  try {
    const none = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(!none.stdout.includes('judges none') && !none.stdout.includes('records sessions'), 'nothing installed here: ' + none.stdout);
    fs.mkdirSync(path.join(project, '.claude'));
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'http', url: 'http://127.0.0.1:47390/hook' }] }] } }));
    const intake = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home }, cwd: project });
    assert.ok(intake.stdout.includes("The intake's hooks are here: sessions in this folder are recorded by the intake, while it runs (orunmila intake status says whether it does)."), intake.stdout);
    assert.ok(intake.stdout.includes('judges none'), 'the intake records sessions here, so the judge line is said: ' + intake.stdout);
  } finally {
    rmrf(project);
    rmrf(home);
  }
});

// S-1 (1.2.2's final review): with the intake's HTTP hook and disableAllHooks true, status said "sessions in this folder
// are recorded by the intake", then in red that Claude Code runs none of Orunmila's hooks, then "this install records
// sessions". Where a red line says the hooks here do not run or do not reach the intake, neither line is said.
it('1.4g (1.2.2 final review, S-1): where a red line says Claude Code runs none of the hooks or drops the intake\'s, status never says the intake records here or that this install records sessions', () => {
  const project = fs.realpathSync(tmpDir());
  const home = tmpDir();
  const config = tmpDir();
  const managed = tmpDir();
  const env = { ORUNMILA_HOME: home, CLAUDE_CONFIG_DIR: config, ORUNMILA_CLAUDE_MANAGED_DIR: managed };
  const RECORDED = "The intake's hooks are here: sessions in this folder are recorded by the intake";
  const http = { UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'http', url: 'http://127.0.0.1:47390/hook' }] }] };
  const settings = (s) => fs.writeFileSync(path.join(project, '.claude', 'settings.json'), JSON.stringify(s));
  const status = () => run('bin/orunmila.js', { args: ['status'], env, cwd: project });
  try {
    fs.mkdirSync(path.join(project, '.claude'));
    settings({ disableAllHooks: true, hooks: http });
    const off = status();
    assert.strictEqual(off.status, 1, off.stdout + off.stderr);
    assert.ok(off.stdout.includes("Claude Code runs none of Orunmila's hooks in"), off.stdout);
    assert.ok(!off.stdout.includes(RECORDED) && !off.stdout.includes('records sessions'), 'disableAllHooks: ' + off.stdout);
    settings({ allowedHttpHookUrls: ['http://example.com/*'], hooks: http });
    const urls = status();
    assert.strictEqual(urls.status, 1, urls.stdout + urls.stderr);
    assert.ok(urls.stdout.includes('allowedHttpHookUrls (in '), urls.stdout);
    assert.ok(!urls.stdout.includes(RECORDED) && !urls.stdout.includes('records sessions'), 'allowedHttpHookUrls: ' + urls.stdout);
    // Claude Code's sandbox runs on macOS, Linux and WSL2, never on native Windows (settings-scopes.js sandboxOf).
    if (process.platform !== 'win32') {
      settings({ sandbox: { enabled: true }, hooks: http });
      const box = status();
      assert.strictEqual(box.status, 1, box.stdout + box.stderr);
      assert.ok(box.stdout.includes("Claude Code's sandbox is on here"), box.stdout);
      assert.ok(!box.stdout.includes(RECORDED) && !box.stdout.includes('records sessions'), 'sandbox: ' + box.stdout);
      // A command hook runs outside the sandbox, so with one here the install still records, by that hook.
      const here = path.join(project, 'kept', 'src', 'capture', 'claude-code');
      fs.mkdirSync(here, { recursive: true });
      fs.writeFileSync(path.join(here, 'stop.js'), '// a script that is there\n');
      settings({ sandbox: { enabled: true }, hooks: { ...http, Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${path.join(here, 'stop.js')}"` }] }] } });
      const both = status();
      assert.ok(!both.stdout.includes(RECORDED), both.stdout);
      assert.ok(both.stdout.includes('this install records sessions and judges none'), 'the Stop hook still records: ' + both.stdout);
    }
    // N-2 (1.2.2's final review): the intake reached by its command sender, not HTTP, is its route too; no red line here.
    settings({ hooks: { UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${path.join(project, 'kept', 'src', 'capture', 'claude-code', 'intake-send.js')}" UserPromptSubmit` }] }] } });
    const sender = status();
    assert.ok(sender.stdout.includes(RECORDED), sender.stdout);
    assert.ok(sender.stdout.includes('this install records sessions and judges none'), sender.stdout);
  } finally {
    rmrf(project);
    rmrf(home);
    rmrf(config);
    rmrf(managed);
  }
});

it("1.4g (1.2.2 final review, S-1): where Codex's requirements switch its hooks off, status never says this install records sessions", () => {
  const home = tmpDir();
  const work = fs.realpathSync(tmpDir());
  const reqDir = tmpDir();
  const req = path.join(reqDir, 'requirements.toml');
  const env = { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0', ORUNMILA_CODEX_REQUIREMENTS: req };
  try {
    const i = run('bin/orunmila.js', { args: ['install', '--agent', 'codex'], env, cwd: work });
    assert.strictEqual(i.status, 0, i.stdout + i.stderr);
    const status = () => run('bin/orunmila.js', { args: ['status', '--agent', 'codex'], env, cwd: work });
    const on = status();
    assert.ok(!on.stdout.includes('records sessions') && !on.stdout.includes('--with-judge'), 'S130-9: the judge cannot judge a Codex session, so none is offered: ' + on.stdout);
    fs.writeFileSync(req, 'allow_managed_hooks_only = true\n');
    const off = status();
    assert.strictEqual(off.status, 1, off.stdout + off.stderr);
    assert.ok(off.stdout.includes("Codex runs none of Orunmila's hooks in"), off.stdout);
    assert.ok(!off.stdout.includes('records sessions'), off.stdout);
    // Claude Code's hooks switched off in its settings: the judge is not offered for sessions nothing records.
    assert.strictEqual(run('bin/orunmila.js', { args: ['install'], env, cwd: work }).status, 0);
    const claude = () => run('bin/orunmila.js', { args: ['status', '--agent', 'claude-code'], env, cwd: work }).stdout;
    assert.ok(claude().includes('The Babaláwo, the judge, is off'), claude());
    const file = path.join(work, '.claude', 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), disableAllHooks: true }));
    assert.ok(!claude().includes('The Babaláwo, the judge, is off'), claude());
  } finally {
    rmrf(home);
    rmrf(work);
    rmrf(reqDir);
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
    // F1 (Fable's 1.2.1 check): command hooks reach their own home's socket alone; Claude Code's HTTP hooks post to one
    // port whatever the home, so where the file holds them the line names the split, never "never gets".
    assert.ok(st.stdout.includes('an intake started from this shell never gets their payloads'), st.stdout);
    const withHttp = JSON.parse(fs.readFileSync(file, 'utf8'));
    withHttp.hooks.UserPromptSubmit = [{ matcher: '*', hooks: [{ type: 'http', url: 'http://127.0.0.1:47390/hook', timeout: 2 }] }];
    fs.writeFileSync(file, JSON.stringify(withHttp));
    const split = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: mine }, cwd: project });
    assert.ok(split.stdout.includes("an intake started from this shell gets none of what they send by command (a session's start and end, a failed tool call), but may take what Claude Code's HTTP hooks here send (prompts, tool calls, turn ends: they go to one port, whatever the home), so a session's record would be split between two homes, and the commands run here read another record") && !split.stdout.includes('never gets their payloads'), split.stdout);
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

/** A session log as the intake leaves it: a header naming its root and start, then one mark; the file's time set. */
function sessionLog(home, id, root, when, more = {}) {
  const dir = path.join(home, 'sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'raw.jsonl');
  fs.writeFileSync(file, JSON.stringify({ record: 'header', session_id: id, project_root: root, observed_at: when.toISOString(), ...more }) + '\n{"seq":1}\n');
  fs.utimesSync(file, when, when);
}
/** A Claude Code session file as Claude Code 2.1.341 names it: <config>/projects/<the folder's real path, each character but a letter or digit as ->/<id>.jsonl. */
function transcript(config, folder, id, when) {
  const dir = path.join(config, 'projects', fs.realpathSync.native(folder).replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, '{"not":"read"}\n');
  fs.utimesSync(file, when, when);
}
/** A folder whose .claude/settings.json holds one of Orunmila's hooks (a script that is there), its time set. */
function hooked(project, when) {
  const here = path.join(project, 'kept', 'src', 'capture', 'claude-code');
  fs.mkdirSync(here, { recursive: true });
  fs.writeFileSync(path.join(here, 'stop.js'), '// there\n');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  const file = path.join(project, '.claude', 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${path.join(here, 'stop.js')}"` }] }] } }));
  if (when) fs.utimesSync(file, when, when);
}

// Item 6 of the 4 Dec issue list (step 1.7 of the 2026-12-16 plan): a project with Orunmila's hooks whose sessions
// stopped being recorded (there, for 10 days: the session started in the parent folder) said nothing. Status now says
// when this folder was last recorded, and which of Claude Code's own sessions here Orunmila has no record of.
it("item 6: in a folder with Orunmila's hooks, status names the last session recorded here and each Claude Code session here since Orunmila's first record that has none, and exits 1; one retention removed or the event log holds is recorded", () => {
  const above = tmpDir();
  // W121: reached through a link, as macOS's /var or a Windows short name is; made here, so every OS tests it (W121-1).
  fs.mkdirSync(path.join(above, 'real'));
  fs.symlinkSync(path.join(above, 'real'), path.join(above, 'link'), 'junction');
  const asGiven = path.join(above, 'link', 'my_app v2.0'); // characters Claude Code's folder name replaces, on every OS (I6-12)
  fs.mkdirSync(asGiven);
  const project = fs.realpathSync(asGiven);
  const home = tmpDir();
  const config = tmpDir();
  const fresh = fs.realpathSync(tmpDir());
  const plain = fs.realpathSync(tmpDir());
  try {
    hooked(project);
    const day = 24 * 60 * 60 * 1000;
    const now = Math.floor(Date.now() / 1000) * 1000; // whole seconds: a file time set from a Date's milliseconds can read back one less
    const at = (days) => new Date(now - days * day);
    sessionLog(home, 'ses_old_here', project, at(12));
    sessionLog(home, 'ses_last_here', path.join(asGiven, 'sub'), at(10), { pad: 'x'.repeat(70 * 1024) }); // a header past one 64 KiB read; W121: a folder no longer there, under the path as given
    sessionLog(home, 'ses_elsewhere', path.join(home, 'other'), at(1));
    transcript(config, project, 'ses_last_here', at(10)); // recorded
    transcript(config, project, 'ses_before', at(30)); // before Orunmila's first record here: not counted
    transcript(config, project, 'ses_missed_1', at(11)); // after the first record here, before the last
    transcript(config, project, 'ses_missed_2', at(2));
    const env = { ORUNMILA_HOME: home, CLAUDE_CONFIG_DIR: config };
    const st = run('bin/orunmila.js', { args: ['status'], env, cwd: project });
    assert.strictEqual(st.status, 1, st.stdout + st.stderr);
    assert.ok(st.stdout.includes(`Last session recorded in this folder: ses_last_here, last written ${at(10).toISOString()} (10 days ago)`), st.stdout);
    assert.ok(st.stdout.includes('2 Claude Code sessions in this folder since Orunmila first recorded here have no record in Orunmila') && st.stdout.includes(`(the latest ses_missed_2, last written ${at(2).toISOString()})`), st.stdout);
    // A session retention removed is recorded: its removal is in the retention log.
    const { seal } = require('../src/verify/chain');
    const { canonicalize } = require('../src/verify/canonical');
    const head = seal({ schema_version: 1, record: 'retention_header', seq: 0, created_at: new Date(now).toISOString() }, null);
    const gone = seal({ schema_version: 1, record: 'removed', seq: 1, session_id: 'ses_missed_1', removed_at: new Date(now).toISOString(), reason: 'test', header: null, raw: { seq: 1, hash: null }, quarantine: { seq: 0, hash: null }, counts: {} }, head.hash);
    fs.writeFileSync(path.join(home, 'retention.jsonl'), canonicalize(head) + '\n' + canonicalize(gone) + '\n');
    const one = run('bin/orunmila.js', { args: ['status'], env, cwd: project });
    assert.strictEqual(one.status, 1, one.stdout + one.stderr);
    assert.ok(one.stdout.includes('1 Claude Code session in this folder since Orunmila first recorded here has no record in Orunmila'), one.stdout);
    // One the event log holds is recorded too.
    fs.writeFileSync(path.join(home, 'events.jsonl'), JSON.stringify({ ts: new Date().toISOString(), session_id: 'ses_missed_2', turn_id: 't1', type: 'user_prompt', text: 'go' }) + '\n');
    fs.writeFileSync(path.join(home, 'log-state.json'), JSON.stringify({ schema: 2 }));
    const ok = run('bin/orunmila.js', { args: ['status'], env, cwd: project });
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    assert.ok(!ok.stdout.includes('no record in Orunmila') && ok.stdout.includes('Last session recorded in this folder: ses_last_here'), ok.stdout);
    // A folder Orunmila never recorded: counted from when its hooks file was written.
    hooked(fresh, at(5));
    transcript(config, fresh, 'ses_fresh_before', at(8));
    transcript(config, fresh, 'ses_fresh_missed', at(3));
    const fr = run('bin/orunmila.js', { args: ['status'], env, cwd: fresh });
    assert.strictEqual(fr.status, 1, fr.stdout + fr.stderr);
    assert.ok(fr.stdout.includes(`No session recorded in this folder (${path.join(home, 'sessions')} holds 3)`), fr.stdout);
    assert.ok(fr.stdout.includes(`1 Claude Code session in this folder since its hooks were written has no record in Orunmila\x1b[0m (ses_fresh_missed, last written ${at(3).toISOString()})`), fr.stdout);
    // No session files of Claude Code's for a folder: said, and nothing counted.
    const none = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home, CLAUDE_CONFIG_DIR: path.join(config, 'nothing') }, cwd: fresh });
    assert.strictEqual(none.status, 0, none.stdout + none.stderr);
    assert.ok(none.stdout.includes(`Claude Code's sessions for this folder: none found in ${path.join(config, 'nothing', 'projects')}`), none.stdout);
    // A folder whose settings hold another tool's hook and none of Orunmila's: nothing said.
    fs.mkdirSync(path.join(plain, '.claude'));
    fs.writeFileSync(path.join(plain, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo done' }] }] } }));
    transcript(config, plain, 'ses_plain', at(1));
    const bare = run('bin/orunmila.js', { args: ['status'], env, cwd: plain });
    assert.ok(!bare.stdout.includes('recorded in this folder') && !bare.stdout.includes("Claude Code's sessions"), bare.stdout);
  } finally {
    for (const d of [above, home, config, fresh, plain]) rmrf(d);
  }
});

runAll('status-hooks');
