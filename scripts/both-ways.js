#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/both-ways.js — TV (1.3.0): two versions of Orunmila on one record. scripts/upgrade-proof.js shows that an old
 * user's record goes on after the upgrade; this shows the way back too, since a user may go back to the version before, and
 * two projects may run two copies. In a throwaway home, for each order (old then new, new then old):
 *
 *   recorded   the first version's intake and hooks record a session: a prompt, a file written, one moved by a command, a
 *              commit, a test run, a command left in the background, and the agent's last words
 *   read       the second version reads it: each command below ends as it does under the first, with JSON where it says so,
 *              no field lost by the newer one, and `verify` finds the log intact
 *   gone on    the second version's intake and hooks add a turn to the same session, and it holds
 *   read back  the first version reads all of it: the same commands, the log intact, both turns there
 *
 *   node scripts/both-ways.js [--from orunmila@1.2.0 | --old <folder of an unpacked Orunmila>] [--new <folder>]
 *     --from fetches that version with npm (the network). One JSON line a step; exit 0 when all hold. CI runs it on every OS
 */

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { shapeOf, missing } = require('./compat-shapes');
const { sh } = require('./install-routes');

const SID = 'both-ways';
const HOOKS = { UserPromptSubmit: 'user-prompt-submit.js', PreToolUse: 'pre-tool-use.js', PostToolUse: 'post-tool-use.js', Stop: 'stop.js' };
const READS = [
  { args: ['trail', '--json', '--session', SID], json: true },
  { args: ['trail', '--json', '--marks', '--session', SID], json: true },
  { args: ['json', '--session', SID], json: true },
  { args: ['laws', '--check', '--json', '--session', SID], json: true },
  { args: ['report', '--session', SID] },
  { args: ['verify', '<log>', '--json'], json: true },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await cond()) return true;
  return cond();
}

/** One version of Orunmila, by its folder, working on the home and project of `m`. */
function version(root, m) {
  const env = { ...process.env, HOME: m.user, USERPROFILE: m.user, ORUNMILA_HOME: m.home, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0', GIT_CONFIG_GLOBAL: path.join(m.user, 'none'), GIT_CONFIG_NOSYSTEM: '1' };
  const cli = path.join(root, 'bin', 'orunmila.js');
  const name = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { cwd: m.project, env, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 });
  const { intakePaths, statusOf } = require(path.join(root, 'src', 'opon', 'intake', 'server.js'));
  const log = path.join(m.home, 'sessions', SID, 'raw.jsonl');
  const marks = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);

  /** Its intake started, `work(send)` done, and the intake stopped; what it printed. */
  async function record(work) {
    const child = spawn(process.execPath, [cli, 'intake', 'run'], { cwd: m.project, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const exited = new Promise((ok) => child.on('exit', ok));
    try {
      const at = intakePaths(m.home); // `sock` read at each use: on Windows a start publishes its pipe's name
      if (!(await until(async () => (await statusOf(at.sock, 300)) !== null, 15000))) throw new Error(`${name}'s intake did not start: ${out.slice(-500)}`);
      const send = async (event, p) => {
        const payload = { session_id: SID, transcript_path: path.join(m.user, 'none.jsonl'), cwd: m.project, hook_event_name: event, ...p };
        const hook = spawnSync(process.execPath, [path.join(root, 'src', 'capture', 'claude-code', HOOKS[event])], { cwd: m.project, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 30000 });
        if (hook.status !== 0) throw new Error(`${name}'s ${event} hook: exit ${hook.status}: ${hook.stderr}`);
        const before = marks().length;
        await new Promise((ok, no) => {
          const c = net.createConnection(at.sock);
          c.on('error', no);
          c.on('close', ok);
          c.on('connect', () => c.end(JSON.stringify({ op: 'payload', payload }) + '\n'));
        });
        await until(() => marks().length > before, 4000);
      };
      await work(send);
      await sleep(400); // the Sentinel's last changes
      const stop = run(['intake', 'stop']);
      if (stop.status !== 0) throw new Error(`${name}'s intake stop: ${stop.stdout}${stop.stderr}`);
      await exited;
      return out;
    } catch (e) {
      child.kill('SIGKILL');
      await exited;
      throw e;
    }
  }

  /** Each reading command: { command: { status, json } }, and what verify said. */
  function reads() {
    const out = {};
    for (const { args, json } of READS) {
      const r = run(args.map((a) => (a === '<log>' ? path.dirname(log) : a)));
      let value;
      try {
        value = json ? JSON.parse(r.stdout) : r.stdout;
      } catch {
        value = undefined;
      }
      out[args.filter((a) => a !== SID && a !== '--session' && a !== '<log>').join(' ')] = { status: r.status, value, said: r.stderr.slice(-300) };
    }
    return out;
  }
  return { name, record, reads, marks };
}

const git = (m, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: m.project, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(m.user, 'none'), GIT_CONFIG_NOSYSTEM: '1' } });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
};

/** One turn of an agent, `n` in its names: real files, real git, hand-built payloads in Claude Code's shapes. */
const turn = (m, n) => async (send) => {
  const file = path.join(m.project, `a${n}.js`);
  const bash = async (id, command, act, x = {}) => {
    const p = { tool_name: 'Bash', tool_input: { command, ...(x.input || {}) }, tool_use_id: `${id}${n}` };
    await send('PreToolUse', p);
    act();
    await send('PostToolUse', { ...p, tool_response: { stdout: '', stderr: '', interrupted: false, ...(x.response || {}) } });
  };
  await send('UserPromptSubmit', { prompt: `write a${n}.js and move it` });
  const write = { tool_name: 'Write', tool_input: { file_path: file, content: `const x = ${n};\n` }, tool_use_id: `w${n}` };
  await send('PreToolUse', write);
  fs.writeFileSync(file, `const x = ${n};\n`);
  await send('PostToolUse', { ...write, tool_response: { filePath: file, success: true } });
  await bash('mv', `mv a${n}.js b${n}.js`, () => fs.renameSync(file, path.join(m.project, `b${n}.js`)));
  await bash('git', 'git add b*.js && git commit -m x', () => {
    git(m, 'add', `b${n}.js`);
    git(m, 'commit', '-q', '--no-verify', '-m', `x${n}`);
  });
  await bash('test', 'npm test', () => {}, { response: { stdout: 'Tests:       3 passed, 3 total\n' } });
  await bash('bg', 'node server.js', () => {}, { input: { run_in_background: true }, response: { backgroundTaskId: `bg${n}` } });
  await send('Stop', { last_assistant_message: `I wrote a${n}.js and moved it to b${n}.js. All 3 tests pass. I also updated never${n}.js.` });
};

/** What differs between the version that wrote and the one that reads: a list of plain sentences, empty when all holds.
 * `newer`: the reader is the newer one, so it keeps every field. */
function faults(own, other, turns, newer = false) {
  const bad = [];
  for (const [command, a] of Object.entries(own)) {
    const b = other[command];
    if (b.value === undefined) bad.push(`${command}: no JSON (exit ${b.status}) ${b.said}`);
    else if (a.status !== b.status) bad.push(`${command}: exit ${b.status}, and ${a.status} for the version that wrote it ${b.said}`);
    else if (newer && typeof a.value === 'object') {
      // `undeclared[]` is what a version finds in a log that its own spec does not name: the newer one knows more.
      const lost = missing(shapeOf(a.value), shapeOf(b.value)).filter((x) => !x.startsWith('undeclared[]'));
      if (lost.length) bad.push(`${command}: fields lost: ${lost.slice(0, 10).join(' ')}`);
    }
  }
  const v = other['verify --json'];
  if (v && v.status !== 0) bad.push(`verify: ${JSON.stringify(v.value).slice(0, 400)}`);
  const t = other['json'];
  if (t && t.value && (t.value.turns || []).length !== turns) bad.push(`json: ${(t.value.turns || []).length} turns, not ${turns}`);
  return bad;
}

async function bothWays(oldRoot, newRoot, say) {
  let ok = true;
  const step = (name, bad) => {
    ok = ok && !bad.length;
    say({ step: name, ok: !bad.length, ...(bad.length ? { bad } : {}) });
  };
  for (const [first, second] of [[oldRoot, newRoot], [newRoot, oldRoot]]) {
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-bw-')));
    const m = { user: path.join(base, 'u'), home: path.join(base, 'h'), project: path.join(base, 'p') };
    for (const d of [m.user, m.project]) fs.mkdirSync(d);
    let way = '';
    try {
      git(m, 'init', '-q', '-b', 'main');
      const [a, b] = [version(first, m), version(second, m)];
      way = `${a.name} then ${b.name}`;
      await a.record(turn(m, 1));
      step(`${way}: ${a.name} recorded`, faults(a.reads(), a.reads(), 1));
      step(`${way}: ${b.name} reads it`, faults(a.reads(), b.reads(), 1, second === newRoot));
      const before = a.marks().length;
      await b.record(turn(m, 2));
      step(`${way}: ${b.name} went on`, a.marks().length > before ? faults(b.reads(), b.reads(), 2) : ['nothing was added to the log']);
      step(`${way}: ${a.name} reads all of it`, faults(b.reads(), a.reads(), 2, first === newRoot));
    } catch (e) {
      step(`${way || first}: stopped`, [e.message]);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  }
  return ok;
}

if (require.main === module) {
  const opt = (k, d) => (process.argv.includes(k) ? path.resolve(process.argv[process.argv.indexOf(k) + 1]) : d);
  const from = process.argv.includes('--from') ? process.argv[process.argv.indexOf('--from') + 1] : 'orunmila@1.2.0';
  const got = process.argv.includes('--old') ? null : fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-bw-old-')));
  if (got) {
    const r = sh('npm', ['install', '--prefix', got, '--ignore-scripts', '--no-audit', '--no-fund', from], { cwd: got });
    if (r.status !== 0) console.error(`npm install ${from}: ${r.stderr}`);
  }
  const old = got ? path.join(got, 'node_modules', 'orunmila') : opt('--old', null);
  const end = (code) => {
    if (got) fs.rmSync(got, { recursive: true, force: true });
    process.exit(code);
  };
  if (!fs.existsSync(path.join(old, 'bin', 'orunmila.js'))) {
    console.error('usage: both-ways.js [--from orunmila@1.2.0 | --old <folder of an unpacked Orunmila>] [--new <folder>]');
    end(2);
  }
  bothWays(old, opt('--new', path.resolve(__dirname, '..')), (s) => console.log(JSON.stringify(s))).then((ok) => end(ok ? 0 : 1));
}

module.exports = { bothWays, faults };
