// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/trail-marks.js — `trail --json` from the intake's session logs, both
 * witnesses on every row (slice B7, LD149; brief v4 lines 747-749; tests 47,
 * 64; NF25). Sessions are written through the real router into throwaway
 * homes; made-up paths and contents only.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, run, slash } = require('./helpers');
const crypto = require('crypto');
const { createRouter } = require('../src/opon/intake/router');
const { nowMono } = require('../src/opon/intake/mono');
const { trailFromSessionFolder } = require('../src/trail/from-marks');
const { renderTrailJson } = require('../src/render/trail-json');

function session() {
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const outside = fs.realpathSync(tmpDir());
  let ms = 0;
  // A clock that moves 10 ms a call, so the record's order is its time order.
  const base = Date.now();
  const clock = () => {
    ms += 10;
    return { mono: String(BigInt(nowMono()) + BigInt(ms) * 1000000n), wall: new Date(base + ms).toISOString() };
  };
  const router = createRouter({ home, clock, checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: 't', installKey: crypto.randomBytes(32), hookSettingsFor: () => [] });
  const send = (p) => router.payload({ session_id: 'm1', cwd: root, ...p }, { channel: 'command' });
  return { home, root, outside, router, send, clock, done: () => (router.stop('over'), rmrf(home), rmrf(root), rmrf(outside)) };
}

function build() {
  const t = session();
  const a = path.join(t.root, 'src', 'a.js');
  const far = path.join(t.outside, 'notes.txt');
  fs.mkdirSync(path.dirname(a), { recursive: true });
  fs.writeFileSync(a, 'one\n');
  fs.writeFileSync(far, 'x\n');
  t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'edit a' });
  t.send({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: a }, tool_use_id: 'r1' });
  t.send({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: a }, tool_use_id: 'r1', tool_response: { type: 'text', file: { numLines: 2, startLine: 1, totalLines: 2 } } });
  t.send({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: a }, tool_use_id: 'e1' });
  fs.writeFileSync(a, 'one\ntwo\n');
  t.send({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: a }, tool_use_id: 'e1', tool_response: {} });
  t.send({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: far }, tool_use_id: 'w1' });
  fs.writeFileSync(far, 'y\n');
  t.send({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: far }, tool_use_id: 'w1', tool_response: {} });
  t.send({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: 'b1', tool_response: { stdout: 'ok', stderr: '' } });
  t.send({ hook_event_name: 'Stop', last_assistant_message: 'Edited src/a.js.' });
  return t;
}

/** Append Sentinel marks to the session log through the router's own path (an intake with sentinel: true would). */
function addSentinel(t, rel, extra = {}) {
  const log = require('../src/opon/ledger/session-log').openSessionLog(path.join(t.home, 'sessions', 'm1'));
  const now = t.clock();
  const r = log.append({ schema_version: 1, session_id: 'm1', source: 'sentinel', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'file', path: rel }, says: 'modified', detail: { root: t.root, size: 8, fingerprint_before: 'sha256:' + '1'.repeat(64), fingerprint: 'sha256:' + '2'.repeat(64), lines_added: 1, lines_removed: 0, ...extra }, cause_hint: null });
  assert.ok(r.ok, JSON.stringify(r));
}

it('test 64: a Glove write the Sentinel also saw shows both on its row; one outside the watched folder says the Sentinel is out of scope; no row is dropped', () => {
  const t = build();
  try {
    t.router.stop('written');
    addSentinel(t, 'src/a.js');
    const trail = trailFromSessionFolder(path.join(t.home, 'sessions', 'm1'));
    const rows = trail.turns.flatMap((x) => x.trail);
    const hookEdit = rows.find((r) => r.type === 'file_write' && r.source === 'hook' && r.path === 'src/a.js');
    const disk = rows.find((r) => r.source === 'fs-sentinel' && r.path === 'src/a.js');
    const far = rows.find((r) => r.type === 'file_write' && r.source === 'hook' && r.path === slash(path.join(t.outside, 'notes.txt'))); // recorded with `/` on every OS
    assert.ok(hookEdit && disk && far, JSON.stringify(rows.map((r) => [r.type, r.source, r.path])));
    assert.deepStrictEqual(hookEdit.witnesses, { glove: { status: 'saw' }, sentinel: { status: 'saw' } });
    assert.deepStrictEqual(disk.witnesses, { glove: { status: 'saw' }, sentinel: { status: 'saw' } });
    assert.deepStrictEqual(far.witnesses, { glove: { status: 'saw' }, sentinel: { status: 'out_of_scope', scope: 'outside_root' } });
    const cmd = rows.find((r) => r.type === 'command_run');
    assert.deepStrictEqual(cmd.witnesses, { glove: { status: 'saw' }, sentinel: { status: 'out_of_scope', scope: 'not_a_disk_event' } });
    assert.strictEqual(trail.sentinel_active, true);
  } finally {
    t.done();
  }
});

it("NF25: a Sentinel write after the turn's last hook event stays in that turn; a disk change nobody's hook made says the Glove saw nothing", () => {
  const t = build();
  try {
    t.router.stop('written');
    addSentinel(t, 'src/late.js'); // after the Stop: no hook event follows it
    const trail = trailFromSessionFolder(path.join(t.home, 'sessions', 'm1'));
    const rows = trail.turns.flatMap((x) => x.trail);
    const late = rows.find((r) => r.path === 'src/late.js');
    assert.ok(late, 'the late Sentinel row is kept');
    assert.deepStrictEqual(late.witnesses, { glove: { status: 'saw_nothing' }, sentinel: { status: 'saw' } });
  } finally {
    t.done();
  }
});

it('1.2.1 sweep (G3): a Glove write the Sentinel did not record is down while the rows say its watch held no folder or a gap covers it, out of scope in a folder skipped by design, and saw_nothing only otherwise, as the odù says', () => {
  const { makeLog, M, ns, wall } = require('./helpers-opon');
  const base = tmpDir();
  try {
    const log = makeLog(base, { exclusions: ['node_modules/'] });
    log.append(M.prompted(0));
    log.append(M.watchStarted(10, log.root, 3));
    log.append(M.started(100, 'e1', { kind: 'file', path: 'src/missed.ts' }));
    log.append(M.edited(200, 'e1', 'src/missed.ts'));
    log.append(M.started(300, 'e2', { kind: 'file', path: 'node_modules/p/i.js' }));
    log.append(M.edited(400, 'e2', 'node_modules/p/i.js'));
    // A folder skipped by design that the Sentinel follows from here (the agent wrote in it): watched, so not out of scope.
    const q = M.watchStarted(410, path.join(log.root, 'node_modules', 'q'), 1);
    log.append({ ...q, detail: { ...q.detail, watched_as: 'followed' } });
    log.append(M.started(420, 'e5', { kind: 'file', path: 'node_modules/q/j.js' }));
    log.append(M.edited(430, 'e5', 'node_modules/q/j.js'));
    log.append(M.started(450, 'e4', { kind: 'file', path: 'src/in-gap.ts' }));
    log.append(M.edited(500, 'e4', 'src/in-gap.ts'));
    const lost = 'every mark sent to intake while it was not running';
    log.append({ ...M.gap(600, lost), detail: { lost, since: { mono_ns: ns(480), observed_at: wall(480) }, until: { mono_ns: ns(590), observed_at: wall(590) }, sessions: ['ses_replay_test'] } });
    log.append(M.watchStarted(700, log.root, 0)); // from here the watch holds no folder (WB1)
    log.append(M.started(800, 'e3', { kind: 'file', path: 'src/blind.ts' }));
    log.append(M.edited(900, 'e3', 'src/blind.ts'));
    log.append(M.claimed(1000));
    log.append(M.turnEnded(1000));
    const rows = trailFromSessionFolder(log.dir).turns.flatMap((x) => x.trail);
    const sentinel = (p) => {
      const r = rows.find((x) => x.type === 'file_write' && x.path === p);
      assert.ok(r, JSON.stringify(rows.map((x) => [x.type, x.path])));
      return r.witnesses.sentinel;
    };
    assert.deepStrictEqual(sentinel('src/missed.ts'), { status: 'saw_nothing' }, 'watched, and no change recorded');
    assert.deepStrictEqual(sentinel('node_modules/p/i.js'), { status: 'out_of_scope', scope: 'excluded' });
    assert.deepStrictEqual(sentinel('node_modules/q/j.js'), { status: 'saw_nothing' }, 'a skipped folder followed then');
    assert.deepStrictEqual(sentinel('src/in-gap.ts'), { status: 'down' }, 'the intake was down then');
    assert.deepStrictEqual(sentinel('src/blind.ts'), { status: 'down' }, 'the rows say the watch held no folder');
    fs.rmSync(log.root, { recursive: true, force: true });
  } finally {
    rmrf(base);
  }
});

it("test 47: the trail from marks has today's shape: every key today's rows, turns, artifacts and totals carry", () => {
  const t = build();
  try {
    t.router.stop('written');
    addSentinel(t, 'src/a.js');
    const trail = JSON.parse(renderTrailJson(trailFromSessionFolder(path.join(t.home, 'sessions', 'm1')), { factsOnly: true }));
    // E4a (1.2.0): hook_events, the recorder's rows; the intake's log records none, so it is empty here. 1.4f (1.2.2):
    // sentinel_writes, a key added, none removed.
    assert.deepStrictEqual(Object.keys(trail).sort(), ['artifacts', 'facts_only', 'generated_at', 'hook_events', 'schema_version', 'sentinel_active', 'sentinel_writes', 'session_id', 'totals', 'turns']);
    assert.deepStrictEqual(trail.hook_events, []);
    assert.deepStrictEqual(Object.keys(trail.turns[0]).sort(), ['artifacts', 'prompt', 'trail', 'turn_id']);
    assert.strictEqual(trail.turns[0].prompt, 'edit a');
    for (const r of trail.turns[0].trail) for (const k of ['key', 'type', 'channel', 'ts', 'source', 'failed', 'call_id', 'witnesses']) assert.ok(k in r, `${k} in ${JSON.stringify(r)}`);
    const read = trail.turns[0].trail.find((r) => r.type === 'file_read');
    assert.strictEqual(read.channel, 'read');
    assert.ok(/^[0-9a-f]{64}$/.test(read.hash), 'the fingerprint as today: hex');
    const cmd = trail.turns[0].trail.find((r) => r.type === 'command_run');
    assert.strictEqual(cmd.command, 'npm test');
    assert.strictEqual(cmd.channel, 'command');
    assert.deepStrictEqual(Object.keys(trail.totals).sort(), ['artifacts', 'hook_events', 'touches', 'turns']);
    assert.strictEqual(trail.totals.hook_events, 0);
  } finally {
    t.done();
  }
});

it('B7 CLI: trail --json --marks --session reads the session folder from the intake', () => {
  const t = build();
  try {
    t.router.stop('written');
    const r = run('bin/orunmila.js', { args: ['trail', '--json', '--facts-only', '--marks', '--session', 'm1'], env: { ORUNMILA_HOME: t.home } });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.session_id, 'm1');
    assert.strictEqual(out.facts_only, true);
    assert.ok(out.turns[0].trail.every((x) => x.witnesses));
    const none = run('bin/orunmila.js', { args: ['trail', '--json', '--marks', '--session', 'nope'], env: { ORUNMILA_HOME: t.home } });
    assert.strictEqual(none.status, 1);
    assert.ok(/no session log/.test(none.stdout + none.stderr), none.stdout + none.stderr);
  } finally {
    t.done();
  }
});

it('F32 (brief v4 line 747): on a home with only the session log, the kept commands read it or name what does, never an empty answer', () => {
  const t = build();
  try {
    t.router.stop('written');
    const dir = path.join(t.home, 'sessions', 'm1');
    fs.writeFileSync(path.join(dir, 'odu.jsonl'), require('../src/opon/replay').replayFolder(dir).odu);
    // spawnSync, not run(): run() keeps no stderr when the command exits 0, and the notices on stderr are the point.
    const cli = (...args) => {
      const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), ...args], { cwd: t.root, env: { ...process.env, ORUNMILA_HOME: t.home }, encoding: 'utf8' });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    };
    // trail --json, with and without --session: the session log's rows, and a notice on stderr so stdout stays JSON.
    for (const args of [['trail', '--json', '--session', 'm1'], ['trail', '--json']]) {
      const r = cli(...args);
      assert.strictEqual(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout);
      assert.strictEqual(out.session_id, 'm1', args.join(' '));
      assert.ok(out.totals.touches > 0, `${args.join(' ')}: ${JSON.stringify(out.totals)}`);
      assert.ok(/Read from the session log/.test(r.stderr), r.stderr);
    }
    // The page and the old page: the session log's trail, with the same notice.
    for (const cmd of ['trail', 'html']) {
      const page = path.join(t.root, `${cmd}.html`);
      const r = cli(cmd, '--session', 'm1', '--out', page);
      assert.strictEqual(r.status, 0, r.stderr);
      assert.ok(/Read from the session log/.test(r.stdout), `${cmd}: ${r.stdout}`);
      assert.ok(fs.readFileSync(page, 'utf8').includes('src/a.js'), `${cmd}: the page shows the session's rows`);
    }
    // json: the verdicts' feedback, in the same 1.0 shape.
    const j = cli('json', '--session', 'm1');
    assert.strictEqual(j.status, 0, j.stderr);
    const fb = JSON.parse(j.stdout);
    assert.strictEqual(fb.schema_version, '1.0');
    // The old path never carries this source (test/feedback-verdicts.js, BB9); this session is never closed, so its
    // claims are not judged and its turns stay empty here (on a real closed session, 7d8fe95a, the fallback gave 5).
    assert.strictEqual(fb.source, 'verdict_log', 'from the verdicts, not the empty old path');
    assert.ok(/the verdicts' feedback/.test(j.stderr), j.stderr);
    // status counts the session logs.
    const s = cli('status');
    assert.ok(/Session logs \(the intake's\): 1 /.test(s.stdout), s.stdout);
    // The rest name the command that reads the session log.
    assert.ok(cli('report', '--session', 'm1').stdout.includes('orunmila report --verdicts --session m1'));
    assert.ok(cli('laws', '--check', '--session', 'm1').stdout.includes('orunmila report --verdicts --session m1'));
    assert.ok(/ORUNMILA_FEEDBACK_FROM_VERDICTS=1 orunmila json --session m1/.test(cli('feedback', '--session', 'm1', '--dir', path.join(t.root, 'fb')).stderr));
    assert.ok(/1 session log .* not counted here/.test(cli('stats').stdout));
  } finally {
    t.done();
  }
});


it('RN-F03: trail reads every valid continuation part after a torn line', () => {
  const { createSessionLog, openSessionLog } = require('../src/opon/ledger/session-log');
  const { verifySession } = require('../src/verify/session');
  const dir = tmpDir();
  const head = JSON.parse(JSON.stringify(require('./cases/spec/session-headers.json').good.header));
  for (const key of ['seq', 'prev_hash', 'hash']) delete head[key];
  try {
    let log = createSessionLog(dir, head);
    let seq = 0;
    const add = (says, target, detail) => {
      seq++;
      const r = log.append({ schema_version: 1, session_id: head.session_id, source: 'hook', agent: 'claude-code', turn: 't1', sub_agent: null,
        observed_at: new Date(1700000000000 + seq).toISOString(), mono_ns: String(BigInt(seq) * 1000000n), says, target, detail, cause_hint: says === 'prompted' ? null : 'call-' + seq });
      assert.ok(r.ok, JSON.stringify(r));
    };
    add('prompted', { kind: 'turn', id: 't1' }, { prompt: 'read files', from_human: true });
    add('read', { kind: 'file', path: 'one.txt' }, { tool: 'Read', exit_status: 'pass', read_kind: 'full' });
    for (const [part, name] of [[1, 'two.txt'], [2, 'three.txt']]) {
      fs.appendFileSync(path.join(dir, part === 1 ? 'raw.jsonl' : 'raw.' + part + '.jsonl'), '{"cut":');
      log = openSessionLog(dir);
      add('read', { kind: 'file', path: name }, { tool: 'Read', exit_status: 'pass', read_kind: 'full' });
    }
    add('read', { kind: 'file', path: 'CLAUDE.md' }, { tool: 'InstructionsLoaded', exit_status: 'unknown', read_kind: null, harness_load: 'compact' }); // HL: the harness's own load, no read of the agent's
    assert.ok(verifySession(dir).ok);
    assert.deepStrictEqual(trailFromSessionFolder(dir).turns.flatMap(t => t.trail).filter(r => r.path).map(r => r.path), ['one.txt', 'two.txt', 'three.txt']);
  } finally { rmrf(dir); }
});


it('RN-F03 integrity: later readable events stay outside the verified trail in JSON, HTML and terminal output', () => {
  const { spawnSync } = require('child_process');
  const { verifySession } = require('../src/verify/session');
  const t = build();
  try {
    t.router.stop('written');
    const dir = path.join(t.home, 'sessions', 'm1');
    const log = require('../src/opon/ledger/session-log').openSessionLog(dir);
    const now = t.clock();
    const tick = log.append({ schema_version: 1, session_id: 'm1', source: 'process', agent: null, turn: null, sub_agent: null,
      observed_at: now.wall, mono_ns: now.mono, target: null, says: 'tick', detail: {}, cause_hint: null });
    assert.ok(tick.ok);
    const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), ...args], {
      cwd: t.root,
      env: { ...process.env, ORUNMILA_HOME: t.home },
      encoding: 'utf8',
    });
    // O, 2026-12-06: a broken record makes the trail exit 1, as `verify` does; an intact one still exits 0.
    const intact = cli('trail', '--marks', '--json', '--session', 'm1');
    assert.strictEqual(intact.status, 0, `an intact record exits 0: ${intact.stderr}`);
    assert.strictEqual(JSON.parse(intact.stdout).raw_integrity, undefined);
    const raw = path.join(dir, 'raw.jsonl');
    const lines = fs.readFileSync(raw, 'utf8').trimEnd().split('\n');
    const broken = lines.findIndex((line) => JSON.parse(line).says === 'read');
    assert.ok(broken > 1);
    // A malformed fixture record sits between ordinary records written by the router.
    lines[broken] = '{missing record}';
    fs.writeFileSync(raw, lines.join('\n') + '\n');
    const verified = verifySession(dir);
    assert.strictEqual(verified.ok, false);
    assert.strictEqual(verified.raw.line, broken + 1);
    assert.strictEqual(verified.raw.reason, 'not canonical');

    const output = cli('trail', '--marks', '--json', '--facts-only', '--session', 'm1');
    assert.strictEqual(output.status, 1, `a broken record exits 1 (trail --marks --json): ${output.stderr}`);
    const trail = JSON.parse(output.stdout);
    assert.strictEqual(trail.facts_only, true);
    assert.strictEqual(trail.totals.touches, 0);
    assert.ok(trail.raw_integrity, 'incomplete raw chains must carry an integrity result');
    assert.strictEqual(trail.raw_integrity.status, 'incomplete');
    assert.strictEqual(trail.raw_integrity.part, 1);
    assert.strictEqual(trail.raw_integrity.line, broken + 1);
    assert.strictEqual(trail.raw_integrity.reason, 'not canonical');
    assert.ok(trail.raw_integrity.unverified_events.some((event) => event.path === 'src/a.js'));
    assert.ok(trail.raw_integrity.unverified_events.some((event) => event.says === 'tick' && event.target_kind === null));
    assert.ok(trail.raw_integrity.unverified_events.every((event) => event.line > broken + 1));
    assert.ok(output.stderr.includes(trail.raw_integrity.message), output.stderr);

    fs.mkdirSync(path.join(t.root, '.orunmila'), { recursive: true });
    fs.writeFileSync(path.join(t.root, '.orunmila', 'redact'), 'src/a.js\n');
    const json = cli('trail', '--json', '--session', 'm1');
    assert.strictEqual(json.status, 1, `a broken record exits 1 (trail --json): ${json.stderr}`);
    const events = JSON.parse(json.stdout).raw_integrity.unverified_events;
    assert.ok(events.some((event) => event.path === '[redacted]'));
    assert.ok(!events.some((event) => event.path === 'src/a.js'));

    const page = path.join(t.root, 'trail.html');
    const plain = cli('trail', '--session', 'm1', '--out', page);
    assert.strictEqual(plain.status, 1, `a broken record exits 1 (trail page): ${plain.stderr}`);
    assert.ok(fs.existsSync(page), 'the page is still written');
    assert.ok(plain.stdout.includes(trail.raw_integrity.message), plain.stdout);
    assert.ok(plain.stdout.includes('Later readable events (unverified)'));
    const html = fs.readFileSync(page, 'utf8');
    assert.ok(html.includes('Raw log incomplete.'));
    assert.ok(html.includes(trail.raw_integrity.message));
    assert.ok(html.includes('Later readable events (unverified)'));
    assert.ok(html.includes('[redacted]'));
    assert.ok(!html.includes('src/a.js'));
  } finally {
    t.done();
  }
});

// S6a (H1, H2; the 1.2.0 hook round): a turn closed by an interrupt or an API error says so in the trail, from the event
// log and from the intake's session log alike; an ordinary stop adds nothing, so its turns read as before.
it('S6a (H1, H2): each trail turn names how it ended when not an ordinary stop, from the event log and from the intake\'s log alike', () => {
  const { buildTrail } = require('../src/trail/index');
  const e = (turn, over) => ({ ts: '2026-12-06T10:00:00.000Z', session_id: 's', turn_id: turn, agent: 'claude-code', ...over });
  const fromEvents = buildTrail('s', [
    e('t1', { type: 'user_prompt', text: 'go' }),
    e('t1', { type: 'turn_claim', text: '', claim_unconfirmed: true, claim_source: 'transcript' }),
    e('t1', { type: 'turn_end', ended_by: 'interrupt', interrupt: { source: 'user', reason: 'stop' } }),
    e('t2', { type: 'user_prompt', text: 'continue' }),
    e('t2', { type: 'turn_claim', text: 'half' }),
    e('t2', { type: 'turn_end', ended_by: 'stop_failure', error: 'rate_limit', error_details: '429' }),
    e('t3', { type: 'user_prompt', text: 'again' }),
    e('t3', { type: 'turn_claim', text: 'done' }),
    e('t3', { type: 'turn_end' }),
  ], () => []);
  const ending = (turn) => ({ ended_by: turn.ended_by, error: turn.error, error_details: turn.error_details, interrupt: turn.interrupt });
  const want = [
    { ended_by: 'interrupt', error: undefined, error_details: undefined, interrupt: { source: 'user', reason: 'stop' } },
    { ended_by: 'stop_failure', error: 'rate_limit', error_details: '429', interrupt: undefined },
  ];
  assert.deepStrictEqual(fromEvents.turns.slice(0, 2).map(ending), want);
  assert.deepStrictEqual(Object.keys(fromEvents.turns[2]), ['turn_id', 'prompt', 'artifacts', 'edges', 'trail'], 'an ordinary stop: the turn as before');
  const t = session();
  try {
    t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    t.send({ hook_event_name: 'Interrupt', source: 'user', reason: 'stop' });
    t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'continue' });
    t.send({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429', last_assistant_message: 'half' });
    t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'again' });
    t.send({ hook_event_name: 'Stop', last_assistant_message: 'done' });
    t.router.stop('written');
    const fromMarks = trailFromSessionFolder(path.join(t.home, 'sessions', 'm1'));
    assert.deepStrictEqual(fromMarks.turns.slice(0, 2).map(ending), want);
    assert.strictEqual(fromMarks.turns.length, 3, fromMarks.turns.map((x) => x.turn_id).join(','));
    assert.ok(!('ended_by' in fromMarks.turns[2]), 'an ordinary stop names nothing');
    assert.ok(JSON.parse(renderTrailJson(fromMarks, { factsOnly: true })).turns[0].ended_by === 'interrupt', 'kept in --facts-only: a recording');
  } finally {
    t.done();
  }
});

runAll('trail-marks');
