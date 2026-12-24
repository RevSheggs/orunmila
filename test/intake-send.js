// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/intake-send.js — the hooks' sender (Phase 1 slice B2, LD133; LD122; test
 * 85; NF17; NL1, the spool of lines it could not hand over). The sender is run
 * as Claude Code runs a command hook: a child process with the payload on stdin.
 * The intake, when there is one, is a real server on a throwaway home. Nothing
 * here reads recorded data.
 */

const net = require('net');
const { spawn } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, run, sleep, it, runAll } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { createServer, intakePaths } = require('../src/opon/intake/server');
const { nowMono } = require('../src/opon/intake/mono');
const { SPOOL_MAX } = require('../src/capture/claude-code/intake-send');

const SENDER = path.join(ROOT, 'src', 'capture', 'claude-code', 'intake-send.js');
const SRC = path.join(ROOT, 'src');
const clock = () => ({ mono: nowMono(), wall: new Date().toISOString() });

/** Run the sender with `input` on stdin; resolves { code, stdout, stderr, ms, reach }. */
function send(home, input, { reach = false, env: more = {} } = {}) {
  return new Promise((resolve) => {
    const out = reach ? path.join(home, '..', `reach-${Date.now()}-${Math.random()}.json`) : null;
    const argv = reach ? ['-r', path.join(ROOT, 'scripts', 'hook-reach-preload.js'), SENDER] : [SENDER];
    const env = { ...process.env, ORUNMILA_HOME: home, ...more, ...(reach ? { HOOK_REACH_ROOT: ROOT, HOOK_REACH_OUT: out } : {}) };
    const t0 = Date.now();
    const c = spawn(process.execPath, argv, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    c.stdout.on('data', (d) => (stdout += d));
    c.stderr.on('data', (d) => (stderr += d));
    // A sender that outlives 5 s is killed and reported as code null, so a hang fails its test, never the run.
    const guard = setTimeout(() => c.kill('SIGKILL'), 5000);
    c.on('close', (code) => {
      clearTimeout(guard);
      resolve({ code, stdout, stderr, ms: Date.now() - t0, reach: out && fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null });
    });
    c.stdin.on('error', () => {}); // a sender that exits before reading it all: its exit code is the evidence
    c.stdin.end(input);
  });
}

function withHome(fn) {
  return async () => {
    const base = tmpDir();
    const home = path.join(base, 'h');
    const project = path.join(base, 'p');
    fs.mkdirSync(project, { recursive: true });
    const servers = [];
    const serve = async (more = {}) => {
      const router = createRouter({ home, clock, checkSender: () => false, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [] });
      const s = createServer({ home, router, pollMs: 10, ...more });
      servers.push(s);
      const r = await s.start();
      assert.strictEqual(r.ok, true, JSON.stringify(r));
      return s;
    };
    try {
      await fn({ base, home, project, serve, p: intakePaths(home) });
    } finally {
      for (const s of servers) await s.stop('test over');
      rmrf(base);
    }
  };
}

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);
async function until(cond, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(10);
  }
  return cond();
}
/** The sender returned within a second: `r`, or one of two more, so one slow start of a loaded machine is not the sender's. */
async function quick(r, home, input) {
  let { ms } = r;
  for (let i = 0; i < 2 && ms >= 1000; i++) ms = Math.min(ms, (await send(home, input)).ms);
  assert.ok(ms < 1000, `returned in ${ms} ms at best`);
}
const payload = (project, more) => JSON.stringify({ session_id: 'ses_b2', transcript_path: '/tmp/t.jsonl', cwd: project, ...more });
const notes = (p) => (fs.existsSync(p.spool) ? fs.readdirSync(p.spool).sort() : []);
const noteOf = (p, name) => JSON.parse(fs.readFileSync(path.join(p.spool, name), 'utf8'));

it(
  'test 85: with no intake running the sender returns at once, exit 0, prints nothing, and writes nothing',
  withHome(async ({ home, project }) => {
    const input = payload(project, { hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
    const r = await send(home, input);
    assert.deepStrictEqual([r.code, r.stdout, r.stderr], [0, '', '']);
    assert.ok(!fs.existsSync(path.join(home, 'sessions')), 'no session log without an intake');
    assert.ok(!fs.existsSync(home), 'NL1: no spool, nor anything else, where Orunmila has no home');
    await quick(r, home, input);
  }),
);

it(
  "NL1: with no intake running, the sender leaves one note in Orunmila's spool: the session, event, tool, call, size and why, never the payload",
  withHome(async ({ home, project, p }) => {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const text = 'the text of a file, or a secret, ' + 'z'.repeat(64);
    const input = payload(project, { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_use_id: 'toolu_nl1', tool_input: { file_path: 'a-file.txt', content: text } });
    const r = await send(home, input);
    assert.deepStrictEqual([r.code, r.stdout, r.stderr], [0, '', '']);
    assert.ok(!fs.existsSync(path.join(home, 'sessions')), 'no session log without an intake');
    const names = notes(p);
    assert.strictEqual(names.length, 1, names.join());
    const raw = fs.readFileSync(path.join(p.spool, names[0]), 'utf8');
    for (const s of [text, 'a-file.txt', project]) assert.ok(!raw.includes(s), `the note holds no part of the payload (${s.slice(0, 20)})`);
    const n = noteOf(p, names[0]);
    assert.ok(Number.isFinite(Date.parse(n.at)), n.at);
    assert.deepStrictEqual({ ...n, at: null }, { at: null, why: 'no_intake', bytes: Buffer.byteLength(JSON.stringify({ op: 'payload', payload: JSON.parse(input) }) + '\n'), session_id: 'ses_b2', event: 'PostToolUse', tool: 'Write', call_id: 'toolu_nl1' });
    if (process.platform !== 'win32') {
      assert.strictEqual(fs.statSync(path.join(p.spool, names[0])).mode & 0o777, 0o600, 'the note is the user\'s alone');
      assert.strictEqual(fs.statSync(p.spool).mode & 0o777, 0o700, 'so is the spool');
    }
    const again = await send(home, input);
    assert.strictEqual(again.code, 0);
    assert.strictEqual(notes(p).length, 2, 'two senders, two notes: no name is taken twice');
    await quick(r, home, input);
  }),
);

it(
  `NL1: a spool at its limit (${SPOOL_MAX} notes) takes no more; one marker says more were lost`,
  withHome(async ({ home, project, p }) => {
    fs.mkdirSync(p.spool, { recursive: true, mode: 0o700 });
    for (let i = 0; i < SPOOL_MAX; i++) fs.writeFileSync(path.join(p.spool, `${i}.json`), '{}');
    const r = await send(home, payload(project, { hook_event_name: 'Stop' }));
    assert.deepStrictEqual([r.code, r.stdout, r.stderr], [0, '', '']);
    const names = notes(p);
    assert.strictEqual(names.length, SPOOL_MAX + 1);
    assert.ok(names.includes('full'), 'the marker');
    assert.strictEqual(fs.readFileSync(path.join(p.spool, 'full'), 'utf8'), '');
  }),
);

it(
  'B2: with an intake running, the sender\'s payloads reach the session log on channel command, and it prints nothing',
  withHome(async ({ home, project, serve }) => {
    await serve();
    const a = await send(home, payload(project, { hook_event_name: 'SessionStart', source: 'startup' }));
    const b = await send(home, payload(project, { hook_event_name: 'UserPromptSubmit', prompt: 'through the sender' }));
    for (const r of [a, b]) assert.deepStrictEqual([r.code, r.stdout, r.stderr], [0, '', '']);
    const raw = path.join(home, 'sessions', 'ses_b2', 'raw.jsonl');
    assert.ok(await until(() => lines(raw).length === 2));
    const mark = lines(raw)[1];
    assert.deepStrictEqual([mark.says, mark.detail.channel, mark.detail.prompt], ['prompted', 'command', 'through the sender']);
  }),
);

it(
  'test 85: a listener that never takes the line does not block the sender past its deadline',
  withHome(async ({ base, home, project, p }) => {
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    const held = [];
    // W121 (the 1.2.1 CI run on Windows, run 49795345486): under Node 18 and 20 a connection paused in its handler still
    // took the whole line there, so no note was left; the stand-in now pauses each connection before its first read, on
    // every OS, so it never takes the line anywhere.
    const stuck = net.createServer({ pauseOnConnect: true }, (c) => {
      held.push(c); // never reads
    });
    await new Promise((res) => stuck.listen(p.sock, res));
    try {
      const big = payload(project, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'x' }, tool_response: { stdout: 'y'.repeat(8 * 1024 * 1024) } });
      const r = await send(home, big);
      assert.strictEqual(r.code, 0);
      assert.ok(r.ms < 2500, `returned in ${r.ms} ms`);
      // NL1: the line never left the sender whole, so it is noted, as on 10 Dec it was not.
      const names = notes(p);
      assert.strictEqual(names.length, 1, names.join());
      assert.deepStrictEqual([noteOf(p, names[0]).why, noteOf(p, names[0]).event, noteOf(p, names[0]).tool], ['deadline', 'PostToolUse', 'Bash']);
    } finally {
      for (const c of held) c.destroy();
      stuck.close();
    }
    void base;
  }),
);

// D12 (c), LD523, C7: the user learns at the session's start that the recorder is not taking it. Claude Code shows a
// hook's systemMessage to the user; any other stdout of a SessionStart hook would go into the agent's context.
const SESSION_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd'];
it(
  'D12 C7 (LD523): with no intake, a SessionStart prints one line, a systemMessage for the user that the recorder is not running and how to start it, exit 0 within 1 s; every other event prints nothing',
  withHome(async ({ home, project }) => {
    const input = payload(project, { hook_event_name: 'SessionStart', source: 'startup' });
    const r = await send(home, input);
    assert.deepStrictEqual([r.code, r.stderr], [0, '']);
    const out = r.stdout.split('\n');
    assert.deepStrictEqual(out.slice(1), [''], `one line: ${JSON.stringify(r.stdout)}`);
    // S14 (1.2.2's grid sweep, G6): the intake is not recording the session; the Stain Map's hooks beside it still may.
    assert.deepStrictEqual(JSON.parse(out[0]), { systemMessage: "Orunmila's recorder (the intake) is not running, so the intake is not recording this session. Start it with: orunmila intake start" });
    for (const ev of SESSION_EVENTS) {
      const o = await send(home, payload(project, { hook_event_name: ev }));
      assert.deepStrictEqual([o.code, o.stdout, o.stderr], [0, '', ''], ev);
    }
    await quick(r, home, input);
  }),
);

it(
  'D12 C7 (LD523): a SessionStart a listener never takes prints the same kind of line, naming the cause in words (not a code) and how to check the intake',
  withHome(async ({ home, project, p }) => {
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    const held = [];
    // W121 (the 1.2.1 CI run on Windows, run 49795345486): under Node 18 and 20 a connection paused in its handler still
    // took the whole line there, so no note was left; the stand-in now pauses each connection before its first read, on
    // every OS, so it never takes the line anywhere.
    const stuck = net.createServer({ pauseOnConnect: true }, (c) => {
      held.push(c); // never reads
    });
    await new Promise((res) => stuck.listen(p.sock, res));
    try {
      const r = await send(home, payload(project, { hook_event_name: 'SessionStart', source: 'startup', pad: 'y'.repeat(8 * 1024 * 1024) }));
      assert.deepStrictEqual([r.code, r.stderr], [0, '']);
      assert.ok(r.ms < 2500, `returned in ${r.ms} ms`);
      const out = r.stdout.split('\n');
      assert.deepStrictEqual(out.slice(1), [''], `one line: ${JSON.stringify(r.stdout.slice(0, 400))}`);
      assert.deepStrictEqual(JSON.parse(out[0]), { systemMessage: "Orunmila's recorder (the intake) did not take this session's start (it did not take it within 1 second), so the session may not be recorded. Check it with: orunmila intake status" });
    } finally {
      for (const c of held) c.destroy();
      stuck.close();
    }
  }),
);

// #13 (step 1.7 of the 2026-12-16 plan): the starter gives every hook its own home, so a shell that names another home
// starts its intake where these hooks never send. The starter tells the sender which home it did not use
// (ORUNMILA_HOME_REFUSED), and the notice names it; the value is the environment's, so it is shown cut and with no
// control characters.
it(
  "#13: with no intake, a SessionStart whose starter did not use another home names it, who set it, the home the hooks use and how to start the intake there; a value not in the starter's shape is left out",
  withHome(async ({ home, project }) => {
    const value = path.join(project, 'somewhere else');
    const file = path.join(project, '.claude', 'settings.json');
    const said = async (v) => {
      const r = await send(home, payload(project, { hook_event_name: 'SessionStart', source: 'startup' }), { env: { ORUNMILA_HOME_REFUSED: v } });
      assert.deepStrictEqual([r.code, r.stderr], [0, '']);
      return JSON.parse(r.stdout.split('\n')[0]).systemMessage;
    };
    assert.strictEqual(
      await said(JSON.stringify({ value, file })),
      // F1 (Fable's 1.2.1 check): Claude Code's HTTP hooks post to one port whatever the home, so the other home's intake
      // may take part of this session; never "never gets this session".
      `Orunmila's recorder (the intake) is not running for the home this session's hooks use (${home}), so this session is not being recorded there. This session's environment names another home, "${value}" (set by ${file}), which the hooks do not use: an intake started with it never gets what these hooks send by command (this session's start and end, a failed tool call, a turn cut short, the instruction files loaded), but where Claude Code's HTTP hooks are installed it may take what they send (prompts, tool calls, turn ends: they go to one port, whatever the home), so this session's record would be split between two homes. Start the intake with ORUNMILA_HOME set to ${home}: orunmila intake start`,
    );
    assert.ok((await said(JSON.stringify({ value, file: null }))).includes(`another home, "${value}", which the hooks do not use`), 'no file: whose value it is is not said');
    const long = await said(JSON.stringify({ value: `/x\n\u007f${'y'.repeat(400)}`, file: null }));
    assert.ok(long.includes(`"/x??${'y'.repeat(196)}"`), long);
    const plain = "Orunmila's recorder (the intake) is not running, so the intake is not recording this session. Start it with: orunmila intake start"; // S14
    for (const v of ['planted', '{"value":3}', '{"value":""}', 'null', '']) assert.strictEqual(await said(v), plain, `not the starter's: ${v}`);
  }),
);

it(
  "NL1: a lost payload's note becomes a gap in its session's log once the intake holds that session, naming no other, and the note goes",
  withHome(async ({ home, project, serve, p }) => {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    assert.strictEqual((await send(home, payload(project, { hook_event_name: 'UserPromptSubmit', prompt: 'lost' }))).code, 0);
    assert.strictEqual(notes(p).length, 1);
    await serve({ spoolMs: 20 });
    await sleep(150);
    assert.strictEqual(notes(p).length, 1, 'kept while no intake holds its session');
    // A session is held from its first mark (a prompt's; a SessionStart writes the log's header alone).
    const other = path.join(home, 'sessions', 'ses_other', 'raw.jsonl');
    assert.strictEqual((await send(home, payload(project, { session_id: 'ses_other', hook_event_name: 'UserPromptSubmit', prompt: 'another' }))).code, 0);
    assert.ok(await until(() => lines(other).some((m) => m.says === 'prompted')), 'another session, held first');
    await sleep(100);
    assert.strictEqual(notes(p).length, 1, 'still kept: its own session is not held');
    assert.strictEqual((await send(home, payload(project, { hook_event_name: 'UserPromptSubmit', prompt: 'found' }))).code, 0);
    const raw = path.join(home, 'sessions', 'ses_b2', 'raw.jsonl');
    assert.ok(await until(() => lines(raw).some((m) => m.says === 'gap')), 'a gap in the session log');
    const g = lines(raw).find((m) => m.says === 'gap');
    assert.match(g.detail.lost, /^1 hook payload of this session never reached the intake, sent at \S+ \(no intake was running\): UserPromptSubmit\. Their marks are not in this record$/);
    assert.deepStrictEqual(Object.keys(g.detail).sort(), ['lost', 'stamped_by'], `names no other session: ${JSON.stringify(g.detail)}`);
    assert.ok(!lines(other).some((m) => m.says === 'gap'), "no gap in the other session's log");
    assert.deepStrictEqual(notes(p), [], 'named, then removed');
    assert.deepStrictEqual(lines(p.errors), [], 'nothing for the error log');
  }),
);

it(
  "NL1: the intake reads the spool when it starts, so a payload lost while it was stopped is named in the session it resumes",
  withHome(async ({ home, project, serve, p }) => {
    const first = await serve();
    assert.strictEqual((await send(home, payload(project, { hook_event_name: 'UserPromptSubmit', prompt: 'held' }))).code, 0);
    const raw = path.join(home, 'sessions', 'ses_b2', 'raw.jsonl');
    assert.ok(await until(() => lines(raw).some((m) => m.says === 'prompted')), 'held from its first mark');
    await first.stop('test: stopped');
    assert.strictEqual((await send(home, payload(project, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_use_id: 'toolu_x' }))).code, 0);
    assert.strictEqual(notes(p).length, 1);
    await serve({ spoolMs: 1e9 }); // the start's read alone: the poll's would wait a million seconds
    const said = lines(raw).filter((m) => m.says === 'gap').map((m) => m.detail.lost);
    assert.strictEqual(said.length, 2, said.join(' | ')); // the restart's own gap, then the spool's
    assert.match(said[1], /^1 hook payload of this session never reached the intake, sent at \S+ \(no intake was running\): PostToolUse \(Edit toolu_x\)\./);
    assert.deepStrictEqual(notes(p), []);
  }),
);

it(
  'B2: a payload that is not JSON still reaches the intake, which records it in its error log, never dropped',
  withHome(async ({ home, serve, p }) => {
    await serve();
    const r = await send(home, 'this is not json');
    assert.strictEqual(r.code, 0);
    assert.ok(await until(() => lines(p.errors).length === 1), 'one error row');
    // B2-2 (1.2.2's full mutation run, 18 Dec): a sender that dropped the text still left one error row (its spool note's),
    // so the row must hold the text itself: it reached the intake.
    const row = lines(p.errors)[0];
    assert.ok(String(row.payload).includes('this is not json'), 'the text itself reached the intake: ' + JSON.stringify(row));
  }),
);

it(
  "LD122, LD133: the sender loads no repo file but itself, so today's 30 hook-loaded files stay apart from it",
  withHome(async ({ home, project }) => {
    const r = await send(home, payload(project, { hook_event_name: 'Stop' }), { reach: true });
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(r.reach, ['src/capture/claude-code/intake-send.js']);
  }),
);

it('H2 CLI: install --intake registers HTTP hooks for UserPromptSubmit, PreToolUse, PostToolUse and Stop, the sender for SessionStart, PostToolUseFailure and SessionEnd; an old all-command install moves over; a second run adds nothing', () => {
  const base = tmpDir();
  try {
    const work = path.join(base, 'w');
    fs.mkdirSync(path.join(work, '.claude'), { recursive: true });
    const cfg = path.join(work, '.claude', 'settings.json');
    const sender = `node "${path.join(__dirname, '..', 'src', 'capture', 'claude-code', 'intake-send.js')}"`;
    const old = { hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }] } };
    for (const ev of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionEnd']) {
      old.hooks[ev] = [...(old.hooks[ev] || []), { matcher: '*', hooks: [{ type: 'command', command: sender }] }]; // what B2 installed
    }
    fs.writeFileSync(cfg, JSON.stringify(old));
    const env = { ORUNMILA_HOME: path.join(base, 'h'), ORUNMILA_INTAKE_PORT: '47999' };
    const first = run('bin/orunmila.js', { args: ['install', '--intake'], env, cwd: work });
    assert.strictEqual(first.status, 0, first.stdout + first.stderr);
    assert.ok(first.stdout.includes('orunmila intake start'), 'says the intake must be started');
    const after = JSON.parse(fs.readFileSync(cfg, 'utf8'));
    const hooksOf = (ev) => (after.hooks[ev] || []).flatMap((e) => e.hooks.map((h) => ({ matcher: e.matcher, ...h })));
    const isSender = (h) => h.type === 'command' && String(h.command).includes('intake-send.js');
    for (const ev of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']) {
      const hs = hooksOf(ev);
      assert.deepStrictEqual(hs.filter((h) => h.type === 'http'), [{ matcher: '*', type: 'http', url: 'http://127.0.0.1:47999/hook', timeout: 2 }], `${ev}: one HTTP hook to the intake`);
      assert.strictEqual(hs.filter(isSender).length, 0, `${ev}: the command sender is gone (one channel per event)`);
    }
    for (const ev of ['SessionStart', 'PostToolUseFailure', 'SessionEnd']) {
      const hs = hooksOf(ev);
      assert.strictEqual(hs.filter(isSender).length, 1, `${ev}: one sender`);
      assert.strictEqual(hs.filter((h) => h.type === 'http').length, 0, `${ev}: no HTTP hook`);
      assert.strictEqual(hs.find(isSender).matcher, '*');
    }
    assert.ok(after.hooks.Stop.some((e) => e.hooks.some((h) => h.command === 'echo mine')), 'existing hooks kept');
    assert.ok(!JSON.stringify(after).includes('post-tool-use.js'), 'the old capture hooks are not added by --intake');
    const second = run('bin/orunmila.js', { args: ['install', '--intake'], env, cwd: work });
    assert.strictEqual(second.status, 0, second.stdout + second.stderr);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(cfg, 'utf8')), after, 'nothing added twice');
  } finally {
    rmrf(base);
  }
});

it('OW1: the help no longer says capture does not write the session logs (the intake does, B4/H2)', () => {
  const r = run('bin/orunmila.js', { args: [] });
  assert.strictEqual(r.status, 0);
  assert.ok(!r.stdout.includes('capture does not write it yet'), 'stale help text');
  assert.ok(r.stdout.includes('the per-session logs the intake writes'), r.stdout);
});

it("OW2: orunmila --version prints the package's version, as SECURITY.md asks reporters to give it", () => {
  const r = run('bin/orunmila.js', { args: ['--version'] });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(r.stdout.trim(), require('../package.json').version);
});

runAll('intake-send');
