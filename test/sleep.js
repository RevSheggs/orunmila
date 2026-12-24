// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/sleep.js — a computer that sleeps leaves no hole in the record (1.3.0). A heartbeat missing because the computer
 * slept is told from one missing because the intake stalled, by the system's own counters (src/capture/sleep-meter.js),
 * in the intake's log, on the standalone Sentinel's rows, in the proof the report reads, and in what it says.
 *
 * Every OS: the counters are given to the meter as each system keeps them, so each system's way is tested on all. Whether
 * a real sleep moves them so was measured on macOS alone (23 Dec: 69 hours of sleep in the clock and in no processor);
 * for Linux and Windows it is from their documentation. The real counters are read here once, awake, on every OS.
 */

const { spawn } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, sleep, it, runAll } = require('./helpers');
const { createSleepMeter, sleptDetail, sleptWords } = require('../src/capture/sleep-meter');
const { createRouter } = require('../src/opon/intake/router');
const { watchProof } = require('../src/opon/watch/proof');
const { watchFromEvents } = require('../src/opon/watch/from-events');
const { compile } = require('../src/verify/schema');

const checkMark = compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8')));

const MS = 1000000n;
const MIN = 60000;

/** A made-up computer: `awake(ms)` and `asleep(ms)` move its counters as `platform` keeps them. */
function computer(platform, { clockRunsOn = platform !== 'linux', processors = 2 } = {}) {
  let [clock, up, ran] = [1000, 1000, Array(processors).fill(500)];
  const meter = createSleepMeter({ platform, uptime: () => (platform === 'linux' ? up / 1000 : Math.floor(up / 1000)), cpus: () => ran.map((x) => ({ times: { user: 1, nice: 0, sys: 2, idle: x - 3, irq: 0 } })) });
  return {
    awake: (ms, stopped = []) => { clock += ms; up += ms; ran = ran.map((x, i) => (stopped.includes(i) ? x : x + ms)); },
    asleep: (ms) => { if (clockRunsOn) clock += ms; up += ms; },
    look: () => meter.look(BigInt(Math.floor(clock)) * MS),
  };
}

it('SL1: a sleep is measured on each system, by the clock that ran on through it or the one that stopped; a stall of any length awake is none', () => {
  for (const [platform, clockRunsOn] of [['darwin', true], ['darwin', false], ['win32', true], ['linux', false]]) {
    const c = computer(platform, { clockRunsOn });
    const name = `${platform}, the clock ${clockRunsOn ? 'runs on' : 'stops'}`;
    c.look();
    for (let i = 0; i < 100; i++) { c.awake(100); c.look(); }
    assert.deepStrictEqual(c.look(), { ms: 0, clockMs: 0 }, name);
    c.awake(10 * MIN); // the program is stopped, the computer is not
    assert.deepStrictEqual(c.look(), { ms: 0, clockMs: 0 }, `${name}: a stall`);
    c.awake(50); c.asleep(180 * MIN); c.awake(50);
    const { ms, clockMs } = c.look();
    assert.ok(Math.abs(ms - 180 * MIN) <= 1100, `${name}: ${ms}`);
    assert.strictEqual(clockMs, clockRunsOn ? ms : 0, name);
    c.awake(100);
    assert.strictEqual(c.look().ms, ms, `${name}: counted once`);
  }
  const c = computer('darwin');
  c.look(); c.awake(30000, [0]);
  assert.strictEqual(c.look().ms, 0, 'a processor switched off for a while is no sleep');
  c.awake(30000); c.asleep(600); // counters move in steps, so awake too the clock can run a little past every processor's
  assert.deepStrictEqual(c.look(), { ms: 0, clockMs: 0 }, 'under a second no processor counted is no sleep');
});

it('SL1b: the real counters, awake: no sleep; counters the system does not give: none, and no throw', () => {
  const real = createSleepMeter();
  real.look(process.hrtime.bigint());
  const end = Date.now() + 2500;
  while (Date.now() < end); // the program busy for 2.5 s
  assert.deepStrictEqual(real.look(process.hrtime.bigint()), { ms: 0, clockMs: 0 });
  const no = () => { throw new Error('not given'); };
  const none = createSleepMeter({ platform: 'darwin', cpus: no, uptime: no });
  none.look(1n);
  assert.deepStrictEqual(none.look(10n ** 13n), { ms: 0, clockMs: 0 });
  assert.deepStrictEqual(sleptDetail({ ms: 999, clockMs: 999 }, { ms: 0, clockMs: 0 }), {});
});

const read = (home, id) => fs.readFileSync(path.join(home, 'sessions', id, 'raw.jsonl'), 'utf8').split('\n').slice(1, -1).map((l) => JSON.parse(l));

/** A session on the intake, one hour lost in it (`lost`: slept, or stalled), then ended and closed out. */
function hour(slept, over = {}) {
  const base = fs.realpathSync(tmpDir());
  const project = path.join(base, 'project');
  fs.mkdirSync(project);
  const home = path.join(base, 'home');
  let [mono, total] = [5000n * MS, 0];
  const router = createRouter({ home, clock: () => ({ mono: (mono += MS).toString(), wall: new Date(Date.UTC(2026, 11, 2, 9) + Number(mono / MS)).toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [], sentinel: true, watchRows: true, baseline: true, judge: true, sleepMeter: { look: () => ({ ms: total, clockMs: total }) }, ...over });
  const send = (p) => router.payload({ session_id: 'ses_sl', transcript_path: path.join(base, 'none.jsonl'), cwd: project, ...p }, { channel: 'command' });
  const polls = (ms) => { for (let t = 0; t < ms; t += 500) { mono += 500n * MS; router.poll(); } };
  try {
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    polls(2000);
    mono += BigInt(60 * MIN) * MS;
    if (slept) total += 60 * MIN;
    polls(2000);
    const held = fs.readFileSync(path.join(home, 'intake', 'held.json'), 'utf8');
    send({ hook_event_name: 'SessionEnd', reason: 'exit' });
    polls(60000);
    const recs = read(home, 'ses_sl');
    for (const m of recs) assert.deepStrictEqual(checkMark(m), [], JSON.stringify(m));
    return { recs, held, project };
  } finally {
    router.stop('test');
    rmrf(base);
  }
}
const holes = (recs) => recs.filter((m) => m.says === 'gap' && String(m.detail.lost).startsWith('no record for '));

it('SL2: an hour asleep: the heartbeat says so, no gap is written, and the watch is proven through it; an hour stalled is a gap, as before', () => {
  const asleep = hour(true, { releaseMs: 10 * 60 * MIN });
  assert.deepStrictEqual(asleep.recs.filter((m) => m.says === 'tick' && m.detail.slept_ms).map((m) => [m.target ? m.target.name : null, m.detail.slept_ms, m.detail.slept_on_clock]), [[null, 60 * MIN, true], ['sentinel', 60 * MIN, true]]);
  assert.deepStrictEqual(holes(asleep.recs), []);
  const awake = hour(false, { releaseMs: 10 * 60 * MIN });
  assert.strictEqual(holes(awake.recs).length, 1);
  assert.ok(awake.recs.every((m) => !('slept_ms' in m.detail)));
});

it('SL3: a session is not let go for being quiet while the computer slept', () => {
  const exits = (r) => r.recs.filter((m) => m.says === 'exited' && m.target.name === 'intake').length;
  assert.strictEqual(exits(hour(false, { releaseMs: 30 * MIN })) > 0, true, 'an hour awake with no payload: released, as before');
  const asleep = hour(true, { releaseMs: 30 * MIN });
  assert.ok(JSON.parse(asleep.held).includes('ses_sl'), 'held through the sleep');
  assert.strictEqual(asleep.recs.filter((m) => m.says === 'exited' && /^released/.test(m.detail.reason || '')).length, 0);
});

const PROJECT = '/made/up/project';
const S = 1000 * Number(MS);
const wall = (s) => new Date(Date.UTC(2026, 11, 2, 9) + s * 1000).toISOString();
const row = (s, says, detail) => ({ seq: 0, source: 'process', target: { kind: 'process', name: 'sentinel' }, says, mono_ns: String(BigInt(s) * BigInt(S)), observed_at: wall(s), detail: { root: PROJECT, watchers: 3, ...detail } });
const edit = (s) => ({ seq: 0, source: 'hook', target: { kind: 'file', path: 'a.js' }, says: 'modified', mono_ns: String(BigInt(s) * BigInt(S)), observed_at: wall(s), detail: {} });
const header = { session_id: 'ses_sl', project_root: PROJECT, config: { exclusions: [] } };

it('SL4: the proof takes a sleep out of the time between two heartbeats, where the clock counted it, and says once how long it was', () => {
  const marks = (detail) => [row(0, 'started', { watched_as: 'project', beat_ms: MIN }), edit(30), row(7260, 'tick', detail), edit(7270), row(7300, 'exited', { exit_status: 'pass', reason: 'x' })];
  const slept = watchProof({ header, marks: marks({ slept_ms: 7200000, slept_on_clock: true }) });
  assert.strictEqual(slept.proven, true, slept.sentence);
  assert.strictEqual(slept.slept_sentence, 'The computer slept for 2 h during this session. Nothing runs while it sleeps, so that time is no gap in the watch.');
  assert.strictEqual(slept.slept_ms, 7200000);
  for (const detail of [{}, { slept_ms: 60000, slept_on_clock: true }, { slept_ms: 7200000, slept_on_clock: false }]) assert.strictEqual(watchProof({ header, marks: marks(detail) }).proven, false, JSON.stringify(detail));
  assert.ok(!('slept_sentence' in watchProof({ header, marks: marks({}) })));
  assert.deepStrictEqual([30000, 90 * 1000, 61 * MIN].map((ms) => sleptWords(ms).split(' during')[0]), ['The computer slept for 1 min', 'The computer slept for 2 min', 'The computer slept for 1 h 1 min']);
  assert.ok(sleptWords(5000).startsWith('The computer slept for under a minute '));
});

it("SL5: on the hooks' route the rows' own time is the wall's, which a sleep never stops: taken out whichever clock the row names, and only this session's sleep is told", () => {
  const root = fs.realpathSync.native(tmpDir());
  const ev = (s, e) => ({ ts: wall(s), session_id: 'ses_sl', cwd: root, ...e });
  const w = (s, says, e = {}) => ({ ts: wall(s), session_id: null, type: 'sentinel_watch', says, root, watched_as: 'project', watchers: 3, ...e });
  const events = (d) => [
    w(-90000, 'started', { beat_ms: MIN }), w(-50000, 'tick', { slept_ms: 39900000, slept_on_clock: false }), w(-49000, 'exited'),
    w(0, 'started', { beat_ms: MIN }), ev(5, { type: 'user_prompt', prompt: 'go' }), ev(10, { type: 'command_run', command: 'ls' }), w(7260, 'tick', d), ev(7270, { type: 'command_run', command: 'ls' }), w(7280, 'tick'),
  ];
  try {
    const slept = watchFromEvents(events({ slept_ms: 7200000, slept_on_clock: false }), 'ses_sl');
    assert.strictEqual(slept.proven, true, slept.sentence);
    assert.strictEqual(slept.slept_ms, 7200000, "not the day before's");
    assert.deepStrictEqual(slept.worked_unwatched, []);
    assert.strictEqual(watchFromEvents(events({}), 'ses_sl').proven, false);
  } finally {
    fs.rmdirSync(root);
  }
});

it('SL6: the report and the session page say it', () => {
  const marks = [row(0, 'started', { watched_as: 'project', beat_ms: MIN }), row(7260, 'tick', { slept_ms: 7200000, slept_on_clock: true })];
  const watch = watchProof({ header, marks });
  const { buildReport, renderText } = require('../src/babalawo/report');
  assert.ok(renderText(buildReport({ header, marks, odus: [], verdicts: [] })).includes(watch.slept_sentence));
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: {}, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  assert.ok(renderSessionHtml('ses_sl', reports, null, { witnesses: null, judge: null, watch }).includes(watch.slept_sentence));
});

it("SL7: the standalone Sentinel's heartbeat says the computer slept", async () => {
  const at = require.resolve('../src/capture/sleep-meter');
  const mod = require('../src/capture/sleep-meter');
  const kept = mod.createSleepMeter;
  const base = fs.realpathSync.native(tmpDir());
  const home = path.join(base, 'home');
  const prev = process.env.ORUNMILA_HOME;
  let total = 0;
  process.env.ORUNMILA_HOME = home;
  for (const m of ['../src/store/eventlog', '../src/capture/fs-sentinel']) delete require.cache[require.resolve(m)];
  require.cache[at].exports.createSleepMeter = () => ({ look: () => ({ ms: total, clockMs: 0 }) });
  let s = null;
  try {
    const project = path.join(base, 'project');
    fs.mkdirSync(project);
    s = require('../src/capture/fs-sentinel').startSentinel({ root: project, log: () => {}, rows: { beatMs: 60 } });
    total = 7200000;
    await new Promise((r) => setTimeout(r, 400));
    s.stop('x');
    s = null;
    const rows = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === 'sentinel_watch');
    assert.deepStrictEqual(rows.filter((r) => 'slept_ms' in r).map((r) => [r.says, r.slept_ms, r.slept_on_clock]), [['tick', 7200000, false]], 'once');
  } finally {
    if (s) s.stop('x');
    mod.createSleepMeter = kept;
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    for (const m of ['../src/store/eventlog', '../src/capture/fs-sentinel']) delete require.cache[require.resolve(m)];
    rmrf(base);
  }
});

it('SL8: the real `orunmila intake run` measures it: the time since the system started leaps by two hours, and the heartbeat says so', async () => {
  const base = tmpDir();
  const home = path.join(base, 'h');
  const { intakePaths, statusOf } = require('../src/opon/intake/server');
  const leap = path.join(base, 'leap.js');
  fs.writeFileSync(leap, "const os = require('os'); const up = os.uptime; os.uptime = () => up() + (require('fs').existsSync(process.env.SL_LEAP) ? 7200 : 0);\n");
  const now = path.join(base, 'now');
  const child = spawn(process.execPath, ['--require', leap, path.join(ROOT, 'bin', 'orunmila.js'), 'intake', 'run'], { env: { ...process.env, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_HOME: home, SL_LEAP: now }, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const until = async (cond, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await cond()) return true;
    return cond();
  };
  try {
    const at = intakePaths(home);
    assert.ok(await until(async () => (await statusOf(at.sock, 300)) !== null), 'the intake answers');
    const project = path.join(base, 'p');
    fs.mkdirSync(project);
    await new Promise((resolve, reject) => {
      const c = require('net').createConnection(at.sock);
      c.on('error', reject);
      c.on('close', resolve);
      c.on('connect', () => c.end(JSON.stringify({ op: 'payload', payload: { session_id: 'ses_sl', transcript_path: path.join(base, 'none.jsonl'), cwd: project, hook_event_name: 'UserPromptSubmit', prompt: 'go' } }) + '\n'));
    });
    const ticks = () => (fs.existsSync(path.join(home, 'sessions', 'ses_sl', 'raw.jsonl')) ? read(home, 'ses_sl').filter((m) => m.says === 'tick') : []);
    assert.ok(await until(() => ticks().length >= 2), 'heartbeats');
    assert.ok(ticks().every((m) => !('slept_ms' in m.detail)), 'awake');
    fs.writeFileSync(now, '');
    assert.ok(await until(() => ticks().some((m) => m.detail.slept_ms)), 'the sleep is told');
    const [m] = ticks().filter((x) => x.detail.slept_ms);
    assert.ok(Math.abs(m.detail.slept_ms - 7200000) <= 2000, String(m.detail.slept_ms));
    assert.strictEqual(m.detail.slept_on_clock, false, 'the monotonic clock did not leap');
  } finally {
    child.kill('SIGKILL'); // by the handle this test began it with
    await exited;
    rmrf(base);
  }
});

runAll('sleep');
