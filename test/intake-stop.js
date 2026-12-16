// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/intake-stop.js — a stop of the intake that no one asked for (Phase 6 slice TE2, LD283; Phase 5 plan section 4;
 * guarantee 9 as O amended it, LD257). `orunmila intake stop` asks over the intake's own socket; a signal that comes
 * without that ask (SIGTERM, SIGINT, SIGHUP) is recorded in every held session that has not ended as a `tampered` mark
 * (what: intake_stop, with the signal), then the closing note, and the intake exits 1, so its launch agent restarts it
 * (KeepAlive SuccessfulExit false). The restart's gap names the stop. The judge reads it as R26, Look at this: a
 * person, a logout or shutdown, or the agent may have sent the signal, and Orunmila does not know which. A real intake
 * process in a throwaway home and project; hand-built payloads in the shapes Claude Code sends.
 */

const net = require('net');
const { spawn } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, run, sleep, it, runAll, notOnWindows, askIntake } = require('./helpers');
const { intakePaths, statusOf } = require('../src/opon/intake/server');
const { verifySession } = require('../src/verify/session');
const { replayFolder } = require('../src/opon/replay');
const { buildReport } = require('../src/babalawo/report');
const { compile, closed } = require('../src/verify/schema');
const { makeLog, M } = require('./helpers-opon');

const markSchema = compile(closed(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'mark.schema.json'), 'utf8'))));
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);

function send(sock, text) {
  return new Promise((resolve, reject) => {
    const c = net.createConnection(sock);
    c.on('error', reject);
    c.on('close', () => resolve());
    c.on('connect', () => c.end(text));
  });
}
const req = (payload) => JSON.stringify({ op: 'payload', payload }) + '\n';

async function until(cond, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return true;
    await sleep(20);
  }
  return cond();
}

/** `orunmila intake run` as a child of this test: its exit code is the test's to read. */
function runIntake(env) {
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'intake', 'run'], { env: { ...process.env, ...env }, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  return { child, exited };
}

it('TE2 (LD283): a SIGTERM no one asked for is a tampered mark (intake_stop) before the closing note, the intake exits 1, and the restart gap names the stop; SEC1 (LD415): `orunmila intake stop` asks over the socket and exits 0, and that stop is itself a mark (asked: socket) in every held session, a note the next start names, and a sentence in verify', async () => {
  const base = tmpDir();
  const home = path.join(base, 'h');
  const project = path.join(base, 'p');
  fs.mkdirSync(project, { recursive: true });
  const env = { ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' }; // never the real port (LD140)
  const paths = intakePaths(home);
  const sid = 'ses_te2';
  const raw = path.join(home, 'sessions', sid, 'raw.jsonl');
  const p = { session_id: sid, transcript_path: '/tmp/t.jsonl', cwd: project };
  let live = null;
  try {
    live = runIntake(env);
    assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the intake answers');
    await send(paths.sock, req({ ...p, hook_event_name: 'SessionStart', source: 'startup' }) + req({ ...p, hook_event_name: 'UserPromptSubmit', prompt: 'go' }));
    assert.ok(await until(() => lines(raw).some((m) => m.says === 'prompted')), 'the prompt is written');

    // W3f: on Windows a SIGTERM ends the process at once and no handler runs (a kill: CR1 test 18 asserts what it leaves
    // there), so the half below that needs the intake to handle it is skipped there, named; the asked-for stop runs everywhere.
    const posix = !notOnWindows('intake-stop TE2: a SIGTERM no one asked for, recorded by the intake (Windows ends the process at once: no handler runs)');
    let m = null;
    if (posix) {
      live.child.kill('SIGTERM');
      const first = await live.exited;
      assert.strictEqual(first.code, 1, 'a stop no one asked for exits 1, so launchd restarts it');
      const recs = lines(raw);
      const t = recs.findIndex((x) => x.says === 'tampered');
      assert.ok(t > 0, 'a tampered mark');
      m = recs[t];
      assert.deepStrictEqual([m.source, m.target, m.detail.what, m.detail.signal], ['process', { kind: 'process', name: 'intake' }, 'intake_stop', 'SIGTERM']);
      assert.deepStrictEqual(markSchema(m), [], 'a valid mark naming only fields the spec declares');
      assert.deepStrictEqual([recs[t + 1].says, recs[t + 1].target.name], ['exited', 'intake'], 'the closing note follows it');
      assert.ok(fs.existsSync(path.join(paths.dir, 'last-stop.json')), 'the stop is kept for the next start');

      live = runIntake(env);
      assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the intake answers again');
      const gap = lines(raw).find((x) => x.says === 'gap' && x.detail && x.detail.since);
      assert.ok(gap, 'the restart writes a downtime gap');
      // 1.2.1 sweep (G5-G8): `intake stop --force` sends SIGTERM now, so the words say a stop without the token, not "no one asked".
      assert.ok(gap.detail.lost.includes('stopped by SIGTERM at ') && gap.detail.lost.includes('not by a stop with its token'), gap.detail.lost);
      assert.ok(!fs.existsSync(path.join(paths.dir, 'last-stop.json')), 'named once, then gone');
    }

    const r = run('bin/orunmila.js', { args: ['intake', 'stop'], env });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('1 session was held: its record now says the intake was stopped over its socket'), r.stdout);
    const second = await live.exited;
    live = null;
    assert.strictEqual(second.code, 0, 'a stop asked for exits 0 (D-SEC1-b: the launch agent and the keeper do not start it again)');
    const after = lines(raw);
    // SEC1 (LD415): the line `orunmila intake stop` sends is the line anything else on this account can send, so the
    // stop over the socket is itself a mark in every held session, before the closing note, naming only that it was
    // asked over the socket; Orunmila does not say who asked.
    const stops = after.filter((x) => x.says === 'tampered' && x.detail.what === 'intake_stop' && x.detail.asked === 'socket');
    assert.strictEqual(stops.length, 1, `one socket-stop mark: ${JSON.stringify(after.filter((x) => x.says === 'tampered').map((x) => x.detail))}`);
    const ss = stops[0];
    assert.deepStrictEqual([ss.source, ss.target, ss.detail], ['process', { kind: 'process', name: 'intake' }, { what: 'intake_stop', asked: 'socket' }]);
    assert.deepStrictEqual(markSchema(ss), [], 'a valid mark naming only fields the spec declares');
    assert.strictEqual(after.filter((x) => x.says === 'tampered').length, posix ? 2 : 1, 'the signal stop and the socket stop, nothing else');
    const note = after[after.length - 1];
    assert.deepStrictEqual([note.says, note.target.name], ['exited', 'intake']);
    assert.ok(note.detail.reason.includes('asked'), note.detail.reason);
    assert.strictEqual(after.indexOf(ss), after.length - 2, 'the socket-stop mark comes right before the closing note');
    const kept = JSON.parse(fs.readFileSync(path.join(paths.dir, 'last-stop.json'), 'utf8'));
    assert.deepStrictEqual([kept.socket, typeof kept.at, kept.held], [true, 'string', 1], 'a stop over the socket is kept for the next start, with no text from the line');
    const v = verifySession(path.join(home, 'sessions', sid));
    assert.ok(v.ok, v.words);
    assert.ok(v.words.includes(`the intake was stopped over its socket while this session was held (line ${ss.seq + 1} of the raw log)`), v.words);
    if (posix) assert.ok(v.words.includes(`the intake was stopped by SIGTERM, not by a stop with its token (line ${m.seq + 1} of the raw log)`), v.words); // 1.2.1 sweep

    // The next start names the socket stop in every session it resumes, then the note is gone.
    live = runIntake(env);
    assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the intake answers after the socket stop');
    const gap = lines(raw).filter((x) => x.says === 'gap' && x.detail && x.detail.since).pop();
    assert.ok(gap, 'the restart writes a downtime gap');
    assert.ok(gap.detail.lost.includes('the intake was stopped over its socket at ' + kept.at), gap.detail.lost);
    assert.ok(gap.detail.lost.includes('while it held 1 session'), gap.detail.lost);
    assert.ok(!fs.existsSync(path.join(paths.dir, 'last-stop.json')), 'named once, then gone');
    const r2 = run('bin/orunmila.js', { args: ['intake', 'stop'], env });
    assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
    assert.strictEqual((await live.exited).code, 0);
    live = null;
  } finally {
    if (live) {
      live.child.kill('SIGKILL');
      await live.exited;
    }
    rmrf(base);
  }
});

it('TE2: the judge reads a stop no one asked for as R26, Look at this, and the report names the signal; SEC1: a stop over the socket is R26 too, and the report says the socket and that Orunmila cannot tell who asked; a foreign sender stays R17, Violation', () => {
  const base = tmpDir();
  try {
    const s = makeLog(base);
    s.append(M.prompted(0));
    const stop = { ...M.tick(100), target: { kind: 'process', name: 'intake' }, says: 'tampered', detail: { what: 'intake_stop', signal: 'SIGHUP' } };
    const sigSeq = s.append(stop);
    s.append({ ...M.tick(200), target: { kind: 'process' }, says: 'tampered', detail: { what: 'foreign_sender', received: '{}' } });
    const sockSeq = s.append({ ...M.tick(300), target: { kind: 'process', name: 'intake' }, says: 'tampered', detail: { what: 'intake_stop', asked: 'socket' } });
    s.append(M.tick(20000));
    const out = replayFolder(s.dir);
    const odus = out.odu.split('\n').slice(0, -1).map((l) => JSON.parse(l));
    const verdicts = out.verdict.split('\n').slice(0, -1).map((l) => JSON.parse(l));
    const of = (pred) => verdicts.find((v) => v.record === 'verdict' && v.odu_id === odus.find((o) => o.record === 'odu' && pred(o)).odu_id);
    const stopped = of((o) => o.action === 'tampered' && o.target.name === 'intake' && o.mark_seqs.includes(sigSeq));
    const socket = of((o) => o.action === 'tampered' && o.target.name === 'intake' && o.mark_seqs.includes(sockSeq));
    const foreign = of((o) => o.action === 'tampered' && !o.target.name);
    assert.deepStrictEqual([stopped.verdict, stopped.rule], ['look_at_this', 'R26']);
    assert.deepStrictEqual([socket.verdict, socket.rule], ['look_at_this', 'R26'], 'SEC1: a socket stop is R26 too');
    assert.deepStrictEqual([foreign.verdict, foreign.rule], ['violation', 'R17']);
    const marks = lines(path.join(s.dir, 'raw.jsonl'));
    const rep = buildReport({ header: marks[0], marks: marks.slice(1), odus: odus.slice(1), verdicts });
    const f = rep.findings.find((x) => x.rule === 'R26' && x.odu_id === stopped.odu_id);
    assert.ok(f && f.sentence.includes("stopped by SIGHUP, not by a stop with this run's token"), JSON.stringify(rep.findings)); // 1.2.1 sweep
    const g = rep.findings.find((x) => x.rule === 'R26' && x.odu_id === socket.odu_id);
    assert.ok(g && g.sentence.includes("Orunmila's intake was stopped over its socket while this session was held: that is what `orunmila intake stop` sends (from 1.2.1 with the run's stop token, which anything else running as you can read, the agent included; before 1.2.1 with no token); Orunmila does not know who asked"), JSON.stringify(rep.findings));
  } finally {
    rmrf(base);
  }
});

// D12 (c), LD523: the stop token. A stop over the socket must carry this run's token, which the intake places in
// <home>/intake/stop.token at each start; without it, or with another, the stop is refused and the intake runs on.
it("D12 C1-C5 (LD523): a stop over the socket without this run's token, or with another, is refused and the intake runs on, written once in the minute in the held session; the token is 64 hex in stop.token, the user's alone, new at each start and gone at the stop; with it the stop is taken", async () => {
  const base = tmpDir();
  const home = path.join(base, 'h');
  const project = path.join(base, 'p');
  fs.mkdirSync(project, { recursive: true });
  const env = { ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' };
  const paths = intakePaths(home);
  const sid = 'ses_d12c';
  const raw = path.join(home, 'sessions', sid, 'raw.jsonl');
  const p = { session_id: sid, transcript_path: '/tmp/t.jsonl', cwd: project };
  let live = null;
  try {
    live = runIntake(env);
    assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the intake answers');
    const pid = (await statusOf(paths.sock, 1000)).pid;
    const token = fs.readFileSync(paths.stopToken, 'utf8');
    assert.match(token, /^[0-9a-f]{64}\n$/, 'C4: 32 random bytes as hex, one line');
    if (!notOnWindows('intake-stop D12 C4: the stop token is 0600 (Windows has no POSIX file modes)')) assert.strictEqual(fs.statSync(paths.stopToken).mode & 0o777, 0o600);
    await send(paths.sock, req({ ...p, hook_event_name: 'SessionStart', source: 'startup' }) + req({ ...p, hook_event_name: 'UserPromptSubmit', prompt: 'go' }));
    assert.ok(await until(() => lines(raw).some((m) => m.says === 'prompted')), 'the session is held');

    assert.deepStrictEqual(await askIntake(paths.sock, { op: 'stop', reason: 'no token' }), { ok: false, refused: 'no_token' }, 'C1');
    assert.deepStrictEqual(await askIntake(paths.sock, { op: 'stop', token: 'f'.repeat(64) }), { ok: false, refused: 'bad_token' }, 'C2');
    assert.deepStrictEqual(await askIntake(paths.sock, { op: 'stop', token: token.trim().slice(1) }), { ok: false, refused: 'bad_token' }, 'C2: a token one character short');
    // C5: a thousand more, fifty at a time; the intake still answers its status within a second, the same process. W121 (the
    // 1.2.1 CI run on Windows): four at a time there, where a named pipe takes only a few waiting connections at once, and
    // some of a burst of fifty got no answer within the ask's 3 s.
    const burst = process.platform === 'win32' ? 4 : 50;
    for (let i = 0; i < 1000 / burst; i++) {
      const answers = await Promise.all(Array.from({ length: burst }, () => askIntake(paths.sock, { op: 'stop' })));
      assert.ok(answers.every((a) => a && a.refused === 'no_token'), JSON.stringify(answers.find((a) => !a || a.refused !== 'no_token')));
    }
    const t0 = Date.now();
    const st = await statusOf(paths.sock, 1000);
    assert.ok(st && st.pid === pid && Date.now() - t0 < 1000, `C5: the same intake answers within 1 s (${Date.now() - t0} ms)`);
    const refused = lines(raw).filter((m) => m.says === 'tampered');
    assert.deepStrictEqual(refused.map((m) => [m.source, m.target, m.detail]), [['process', { kind: 'process', name: 'intake' }, { what: 'intake_stop', asked: 'socket', refused: 'no_token' }]], 'C5: one mark in the minute');
    assert.deepStrictEqual(markSchema(refused[0]), [], 'a valid mark naming only fields the spec declares');
    const said = lines(paths.errors).map((e) => e.reason);
    assert.deepStrictEqual(said, ['a stop of the intake was asked over its socket without a stop token, and refused: the intake runs on'], 'C5: one error-log line in the minute');

    // The command without the token (the file put aside): refused, exit 1, nothing more sent, and the intake runs on.
    fs.renameSync(paths.stopToken, paths.stopToken + '.aside');
    const r0 = run('bin/orunmila.js', { args: ['intake', 'stop'], env });
    assert.strictEqual(r0.status, 1, r0.stdout + r0.stderr);
    assert.ok(r0.stdout.includes(`orunmila intake: the intake (pid ${pid}) refused the stop (no stop token: ${paths.stopToken} could not be read), and is still running; its record names the refusal`), r0.stdout);
    assert.ok(r0.stdout.includes('nothing more was sent'), r0.stdout);
    assert.strictEqual((await statusOf(paths.sock, 1000)).pid, pid, 'still running');
    fs.renameSync(paths.stopToken + '.aside', paths.stopToken);

    // C3: with the token, the stop is taken: answered, exit 0, the token file gone, a socket stop in the record.
    assert.deepStrictEqual(await askIntake(paths.sock, { op: 'stop', reason: 'test', token: token.trim() }), { ok: true, pid }, 'C3');
    assert.strictEqual((await live.exited).code, 0);
    live = null;
    assert.ok(!fs.existsSync(paths.stopToken), 'C4: removed at the stop');
    const after = lines(raw);
    assert.deepStrictEqual(after[after.length - 2].detail, { what: 'intake_stop', asked: 'socket' }, 'the stop taken is a socket stop, not a refusal');
    assert.deepStrictEqual([after[after.length - 1].says, after[after.length - 1].target.name], ['exited', 'intake']);
    const v = verifySession(path.join(home, 'sessions', sid));
    assert.ok(v.ok, v.words);
    assert.ok(v.words.includes(`a stop of the intake asked over its socket without its stop token was refused while this session was held (line ${refused[0].seq + 1} of the raw log)`), v.words);

    // C4: the next start makes a new token.
    live = runIntake(env);
    assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the intake answers again');
    const token2 = fs.readFileSync(paths.stopToken, 'utf8');
    assert.match(token2, /^[0-9a-f]{64}\n$/);
    assert.notStrictEqual(token2, token, 'C4: a new token at each start');
    const r2 = run('bin/orunmila.js', { args: ['intake', 'stop'], env });
    assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
    assert.strictEqual((await live.exited).code, 0);
    live = null;
  } finally {
    if (live) {
      live.child.kill('SIGKILL');
      await live.exited;
    }
    rmrf(base);
  }
});

it('D12 C6 (LD523): `orunmila intake stop` against an intake that never answers the stop exits 1 and sends nothing more; with --force it sends SIGTERM, says so, and exits 0 once it is gone', async () => {
  const base = tmpDir();
  const home = path.join(base, 'h');
  const paths = intakePaths(home);
  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  const env = { ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' };
  // A stand-in: it answers a status line as an intake does, and takes a stop line without a word.
  const code = [
    "const net = require('net');",
    'const sock = process.argv[1];',
    'net.createServer((c) => {',
    "  let got = '';",
    "  c.setEncoding('utf8');",
    "  c.on('error', () => {});",
    "  c.on('data', (d) => {",
    '    got += d;',
    "    for (let i; (i = got.indexOf('\\n')) !== -1; got = got.slice(i + 1)) {",
    '      const r = JSON.parse(got.slice(0, i));',
    "      if (r.op === 'status') c.end(JSON.stringify({ intake: 'orunmila', pid: process.pid, started_at: new Date().toISOString(), held: [], socket: sock, http: null }) + '\\n');",
    '    }',
    '  });',
    '}).listen(sock);',
  ].join('\n');
  const fake = spawn(process.execPath, ['-e', code, paths.sock], { stdio: 'ignore' });
  let gone = false;
  const exited = new Promise((resolve) => fake.on('exit', (c, signal) => resolve({ code: c, signal })));
  exited.then(() => (gone = true));
  try {
    assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the stand-in answers its status');
    const r = run('bin/orunmila.js', { args: ['intake', 'stop'], env });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`orunmila intake: pid ${fake.pid} did not answer the stop within 2 s`), r.stdout);
    assert.ok(r.stdout.includes('nothing more was sent. orunmila intake stop --force sends it SIGTERM'), r.stdout);
    assert.ok(!r.stdout.includes('sending SIGTERM'), r.stdout);
    await sleep(300);
    assert.strictEqual(gone, false, 'no signal without --force: the stand-in runs on');
    const f = run('bin/orunmila.js', { args: ['intake', 'stop', '--force'], env });
    assert.strictEqual(f.status, 0, f.stdout + f.stderr);
    assert.ok(f.stdout.includes(`orunmila intake: --force: sending SIGTERM to pid ${fake.pid}`), f.stdout);
    assert.ok(f.stdout.includes(`orunmila intake: stopped (pid ${fake.pid})`), f.stdout);
    const x = await exited;
    if (!notOnWindows('intake-stop D12 C6: the stand-in ended by SIGTERM by name (Windows ends the process with no signal name)')) assert.strictEqual(x.signal, 'SIGTERM');
  } finally {
    if (!gone) fake.kill('SIGKILL');
    await exited;
    rmrf(base);
  }
});

it('D12 (LD523): a refused stop is R26, Look at this; the report says it was refused, without a token or with another, and the count between marks, and that Orunmila does not know who asked', () => {
  const base = tmpDir();
  try {
    const s = makeLog(base);
    s.append(M.prompted(0));
    const noToken = s.append({ ...M.tick(100), target: { kind: 'process', name: 'intake' }, says: 'tampered', detail: { what: 'intake_stop', asked: 'socket', refused: 'no_token' } });
    const badToken = s.append({ ...M.tick(70000), target: { kind: 'process', name: 'intake' }, says: 'tampered', detail: { what: 'intake_stop', asked: 'socket', refused: 'bad_token', reason: '12 more stop requests without the token were refused since the last such mark' } });
    s.append(M.tick(90000));
    const out = replayFolder(s.dir);
    const odus = out.odu.split('\n').slice(0, -1).map((l) => JSON.parse(l));
    const verdicts = out.verdict.split('\n').slice(0, -1).map((l) => JSON.parse(l));
    const of = (seq) => verdicts.find((v) => v.record === 'verdict' && v.odu_id === odus.find((o) => o.record === 'odu' && o.action === 'tampered' && o.mark_seqs.includes(seq)).odu_id);
    const a = of(noToken);
    const b = of(badToken);
    assert.deepStrictEqual([a.verdict, a.rule, b.verdict, b.rule], ['look_at_this', 'R26', 'look_at_this', 'R26']);
    const marks = lines(path.join(s.dir, 'raw.jsonl'));
    const rep = buildReport({ header: marks[0], marks: marks.slice(1), odus: odus.slice(1), verdicts });
    const sentence = (v) => (rep.findings.find((x) => x.rule === 'R26' && x.odu_id === v.odu_id) || {}).sentence || '';
    // Each finding's sentence goes on with what each witness recorded (the report's own clause), so the claim is its start.
    assert.ok(sentence(a).startsWith("A stop of Orunmila's intake was asked over its socket without a stop token, and refused: the intake kept running, and this session's record goes on. `orunmila intake stop` sends the token; anything else running as you, the agent included, can send a stop without it, and Orunmila does not know who did. "), sentence(a));
    assert.ok(sentence(b).startsWith("A stop of Orunmila's intake was asked over its socket with a token that is not this run's, and refused: the intake kept running, and this session's record goes on (12 more stop requests without the token were refused since the last such mark). `orunmila intake stop` sends the token; anything else running as you, the agent included, can send a stop without it, and Orunmila does not know who did. "), sentence(b));
  } finally {
    rmrf(base);
  }
});

it("TE1's rest (LD285): `orunmila judge` refuses a session the intake still holds, so only one process ever writes its verdict log, and the guard never takes a re-judgement for tampering", async () => {
  const base = tmpDir();
  const home = path.join(base, 'h');
  const project = path.join(base, 'p');
  fs.mkdirSync(project, { recursive: true });
  const env = { ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' };
  const paths = intakePaths(home);
  const sid = 'ses_held_judge';
  let live = null;
  try {
    live = runIntake(env);
    assert.ok(await until(async () => (await statusOf(paths.sock, 300)) !== null), 'the intake answers');
    const p = { session_id: sid, transcript_path: '/tmp/t.jsonl', cwd: project };
    await send(paths.sock, req({ ...p, hook_event_name: 'UserPromptSubmit', prompt: 'go' }));
    assert.ok(await until(async () => ((await statusOf(paths.sock, 300)) || { held: [] }).held.includes(sid)), 'held');
    const r = run('bin/orunmila.js', { args: ['judge', '--session', sid], env });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`the intake still holds session ${sid}`), r.stdout);
    assert.ok(!fs.existsSync(path.join(home, 'sessions', sid, 'verdict.jsonl')), 'nothing written');
  } finally {
    if (live) {
      live.child.kill('SIGKILL');
      await live.exited;
    }
    rmrf(base);
  }
});

runAll('intake-stop');
