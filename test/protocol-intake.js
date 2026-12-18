// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/protocol-intake.js: Protocol 1.3.0, steps 2.2-2.4, through the real `orunmila intake run` (DF1's way, in
 * test/intake-defaults.js). The step suites build the router themselves, so they would pass with the intake never
 * handing it a switch; here the intake's own process runs, in a throwaway home, and one session's log is read. PI1: none
 * of the three variables set, each on by default and its start line saying so; a commit is a reflog move, a command in a
 * folder no watch covers is fingerprinted, a worktree a command adds is followed. PI2: each set to 0, each line says off
 * and none of the three is in the log. Hand-built payloads in Claude Code's shapes; real git in throwaway folders.
 */

const { spawn, spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, run, sleep, it, runAll, slash } = require('./helpers');
const { intakePaths, statusOf } = require('../src/opon/intake/server');
const { followWorktreesWords, commandStainWords, refStainWords } = require('../src/opon/intake/switches');

async function until(cond, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return true;
    await sleep(20);
  }
  return cond();
}

function send(sock, payload) {
  return new Promise((resolve, reject) => {
    const c = require('net').createConnection(sock);
    c.on('error', reject);
    c.on('close', () => resolve());
    c.on('connect', () => c.end(JSON.stringify({ op: 'payload', payload }) + '\n'));
  });
}

const records = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);

const gitIn = (cwd) => (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(cwd, '..', 'no-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

const STARTED = (as) => (m) => m.says === 'started' && m.detail && m.detail.watched_as === as;

/**
 * The real intake with `env`, in a home under `base`; one session commits in its project (a git repository), runs a
 * command in a scratch folder beside it, and adds a worktree. Returns the intake's printout and the session's records.
 */
async function protocolRun(base, env) {
  const home = path.join(base, 'h');
  const project = path.join(base, 'p');
  const scratch = path.join(base, 's');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(scratch, { recursive: true });
  fs.writeFileSync(path.join(project, 'a.js'), 'a\n');
  fs.writeFileSync(path.join(scratch, 'keep.txt'), 'keep\n');
  const git = gitIn(project);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'base');
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'intake', 'run'], {
    env: { ...process.env, ORUNMILA_INTAKE_PORT: '0', ...env, ORUNMILA_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  try {
    const at = intakePaths(home);
    assert.ok(await until(async () => (await statusOf(at.sock, 300)) !== null), 'the intake answers: ' + out);
    assert.ok(await until(() => out.includes('orunmila intake: git\'s own record')), 'its start lines: ' + out);
    const raw = path.join(home, 'sessions', 'ses_pi', 'raw.jsonl');
    const base0 = { session_id: 'ses_pi', transcript_path: path.join(base, 'no-transcript.jsonl'), cwd: project };
    const grown = async (p) => {
      const n = records(raw).length;
      await send(at.sock, p);
      await until(() => records(raw).length > n, 3000);
    };
    const ended = (id) => until(() => records(raw).some((m) => m.says === 'exited' && m.cause_hint === id));
    const command = async (id, text, cwd, act) => {
      const b = { ...base0, cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: text }, tool_use_id: id };
      await grown(b);
      act();
      await send(at.sock, { ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } });
      assert.ok(await ended(id), `${id} written: ` + JSON.stringify(records(raw).map((m) => m.says)));
    };
    await grown({ ...base0, hook_event_name: 'UserPromptSubmit', prompt: 'commit, build, then a worktree' });
    await command('pi_commit', 'git commit -am second', project, () => {
      fs.writeFileSync(path.join(project, 'a.js'), 'b\n');
      git('commit', '-q', '--no-verify', '-am', 'second');
    });
    await command('pi_build', 'node build.js', scratch, () => fs.writeFileSync(path.join(scratch, 'new.js'), 'new\n'));
    await command('pi_wt', 'git worktree add ../wt', project, () => git('worktree', 'add', '-q', path.join(base, 'wt')));
    if (env.ORUNMILA_FOLLOW_WORKTREES !== '0') await until(() => records(raw).some(STARTED('worktree')), 3000);
    const r = run('bin/orunmila.js', { args: ['intake', 'stop'], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.strictEqual(await exited, 0);
    return { out, all: records(raw), home };
  } catch (e) {
    child.kill('SIGKILL');
    await exited;
    throw e;
  }
}

const PROTOCOL = { ORUNMILA_FOLLOW_WORKTREES: '', ORUNMILA_COMMAND_STAIN: '', ORUNMILA_REF_STAIN: '' };
const moves = (all) => all.filter((m) => m.source === 'git' && m.detail && m.detail.reflog);
const stained = (all) => all.filter((m) => m.source === 'process' && m.says === 'fingerprinted');

it("PI1 (the intake hands the router each switch): with none of the three variables set, the intake's start lines say each is on by default, and one session's log holds a reflog move, a fingerprinted file and a followed worktree", async () => {
  const base = fs.realpathSync.native(tmpDir());
  try {
    const { out, all, home } = await protocolRun(base, PROTOCOL);
    const file = require('../src/opon/intake/switches').switchesFile(home);
    for (const words of [followWorktreesWords, commandStainWords, refStainWords]) assert.ok(out.includes(`orunmila intake: ${words({ on: true, from: 'default' }, file)}`), out);
    const head = moves(all).filter((m) => m.detail.reflog.message.startsWith('commit'));
    assert.ok(head.length >= 1, 'step 2.4, a reflog move: ' + JSON.stringify(moves(all)));
    assert.ok(stained(all).some((m) => m.target.path.endsWith('/new.js') && m.cause_hint === 'pi_build'), 'step 2.3, the file fingerprinted: ' + JSON.stringify(stained(all)));
    assert.ok(all.some((m) => STARTED('worktree')(m) && slash(m.detail.root).toLowerCase().endsWith('/wt')), 'step 2.2, the worktree followed: ' + JSON.stringify(all.filter((m) => m.says === 'started').map((m) => m.detail)));
  } finally {
    rmrf(base);
  }
});

it('PI2 (each set to 0): each start line says off, naming its variable, and none of the three is in the log', async () => {
  const base = fs.realpathSync.native(tmpDir());
  try {
    const env = { ORUNMILA_FOLLOW_WORKTREES: '0', ORUNMILA_COMMAND_STAIN: '0', ORUNMILA_REF_STAIN: '0' };
    const { out, all } = await protocolRun(base, env);
    for (const words of [followWorktreesWords, commandStainWords, refStainWords]) assert.ok(out.includes(`orunmila intake: ${words({ on: false, from: 'environment' }, '')}`), out);
    assert.deepStrictEqual([moves(all).length, stained(all).length, all.filter(STARTED('worktree')).length, all.filter(STARTED('command')).length], [0, 0, 0, 0]);
  } finally {
    rmrf(base);
  }
});

runAll('protocol-intake');
