// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/retention.js — src/opon/ledger/retention.js: old sessions are removed
 * only whole, each removal written first to a hash-chained retention log
 * (brief v4 line 348; test 45; N4, NF7; Phase 1 slice B6, pure part; LD66).
 * Wired as `orunmila retention` (slice B6w, LD165). Fixtures are synthetic.
 */

const { assert, fs, path, ROOT, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const { createSessionLog } = require('../src/opon/ledger/session-log');
const { verifySession } = require('../src/verify/session');
const { verifyText } = require('../src/verify/chain');
const { compile } = require('../src/verify/schema');
const { retire, plan, readRetentionLog } = require('../src/opon/ledger/retention');

const schemaOf = (f) => compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', f), 'utf8')));

const SPEC = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases', 'spec', 'marks.json'), 'utf8'));
const HEADERS = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases', 'spec', 'session-headers.json'), 'utf8'));
const NOW = '2026-11-18T12:00:00.000Z';

const strip = (r) => {
  const o = JSON.parse(JSON.stringify(r));
  delete o.seq;
  delete o.prev_hash;
  delete o.hash;
  return o;
};

/** A session folder in `sessions`: its header at `start`, then one mark at `last` (when given). */
function makeSession(sessions, id, start, last) {
  const dir = path.join(sessions, id);
  const log = createSessionLog(dir, { ...strip(HEADERS.good.header), session_id: id, observed_at: start });
  if (last) {
    const r = log.append({ ...strip(SPEC.good.tick), session_id: id, observed_at: last });
    assert.strictEqual(r.ok, true, 'the fixture mark is written');
  }
  return dir;
}

function withHome(fn) {
  return () => {
    const base = tmpDir();
    try {
      const sessions = path.join(base, 'sessions');
      fs.mkdirSync(sessions);
      fn({ base, sessions, logFile: path.join(base, 'retention.jsonl') });
    } finally {
      rmrf(base);
    }
  };
}

const lastLine = (dir, name) => {
  const lines = fs.readFileSync(path.join(dir, `${name}.jsonl`), 'utf8').split('\n').slice(0, -1);
  return JSON.parse(lines[lines.length - 1]);
};

it(
  'retire removes the whole session folder and records it first: its id, final hashes and counts (test 45)',
  withHome(({ sessions, logFile }) => {
    const dir = makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    const raw = lastLine(dir, 'raw');
    const q = lastLine(dir, 'quarantine');
    const r = retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'older than 30 days', now: NOW });
    assert.deepStrictEqual(r, { ok: true, seq: 1 });
    assert.strictEqual(fs.existsSync(dir), false, 'the whole folder is gone');
    const text = fs.readFileSync(logFile, 'utf8');
    assert.deepStrictEqual(verifyText(text), { ok: true, lines: 2 });
    const recs = text.split('\n').slice(0, -1).map((l) => JSON.parse(l));
    assert.strictEqual(recs[0].record, 'retention_header');
    const rec = recs[1];
    assert.strictEqual(rec.record, 'removed');
    assert.strictEqual(rec.session_id, 'ses_a');
    assert.strictEqual(rec.removed_at, NOW);
    assert.strictEqual(rec.reason, 'older than 30 days');
    assert.deepStrictEqual(rec.raw, { seq: raw.seq, hash: raw.hash });
    assert.deepStrictEqual(rec.quarantine, { seq: q.seq, hash: q.hash });
    assert.deepStrictEqual(rec.counts, { marks: 1, quarantined: 0, kept_files: 0 });
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(logFile).mode & 0o777, 0o600);
  }),
);

it(
  'retire leaves every other session intact, and a second removal extends the same chain (test 45)',
  withHome(({ sessions, logFile }) => {
    makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z');
    const b = makeSession(sessions, 'ses_b', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:01.000Z');
    makeSession(sessions, 'ses_c', '2026-01-03T00:00:00.000Z');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW }), { ok: true, seq: 1 });
    assert.strictEqual(verifySession(b).ok, true, 'ses_b still verifies');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_c', logFile, reason: 'r', now: NOW }), { ok: true, seq: 2 });
    assert.deepStrictEqual(fs.readdirSync(sessions), ['ses_b']);
    assert.strictEqual(verifySession(b).ok, true);
    const log = readRetentionLog(logFile);
    assert.strictEqual(log.ok, true);
    assert.deepStrictEqual(log.removed.map((x) => x.session_id), ['ses_a', 'ses_c']);
  }),
);

it(
  'a session that does not verify is never removed, and nothing is recorded',
  withHome(({ sessions, logFile }) => {
    const dir = makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    const raw = path.join(dir, 'raw.jsonl');
    fs.writeFileSync(raw, fs.readFileSync(raw, 'utf8').replace('2026-01-01T01:00:00.000Z', '2026-01-01T01:00:00.001Z'));
    const r = retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW });
    assert.strictEqual(r.ok, false);
    assert.match(r.reason, /Record broken/);
    assert.strictEqual(fs.existsSync(raw), true, 'the broken record is kept as evidence');
    assert.strictEqual(fs.existsSync(logFile), false, 'no removal recorded');
  }),
);

it(
  'a removal cut short after its record is finished by the next call, with no second record',
  withHome(({ sessions, logFile }) => {
    const dir = makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    const crash = () => {
      fs.rmSync(path.join(dir, 'raw.jsonl')); // part of the folder goes, then the process dies
      throw new Error('crashed mid-removal');
    };
    assert.throws(() => retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW, remove: crash }), /crashed mid-removal/);
    assert.deepStrictEqual(readRetentionLog(logFile).removed.map((x) => x.session_id), ['ses_a'], 'recorded before anything was removed');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW }), { ok: true, seq: 1, finished: true });
    assert.strictEqual(fs.existsSync(dir), false);
    assert.strictEqual(readRetentionLog(logFile).removed.length, 1);
  }),
);

it(
  'a later removal cut short is recorded first too (the log already exists)',
  withHome(({ sessions, logFile }) => {
    makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z');
    const b = makeSession(sessions, 'ses_b', '2026-01-02T00:00:00.000Z');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW }), { ok: true, seq: 1 });
    const crash = () => {
      throw new Error('crashed mid-removal');
    };
    assert.throws(() => retire({ sessionsDir: sessions, id: 'ses_b', logFile, reason: 'r', now: NOW, remove: crash }), /crashed mid-removal/);
    assert.deepStrictEqual(readRetentionLog(logFile).removed.map((x) => x.session_id), ['ses_a', 'ses_b'], 'recorded before anything was removed');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_b', logFile, reason: 'r', now: NOW }), { ok: true, seq: 2, finished: true });
    assert.strictEqual(fs.existsSync(b), false);
    assert.strictEqual(readRetentionLog(logFile).removed.length, 2, 'the finish wrote no second record');
  }),
);

it(
  'every line retire writes is valid by its schema in spec/: the log header, then each removal (LD77)',
  withHome(({ sessions, logFile }) => {
    makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    makeSession(sessions, 'ses_b', '2026-01-02T00:00:00.000Z');
    for (const id of ['ses_a', 'ses_b']) assert.strictEqual(retire({ sessionsDir: sessions, id, logFile, reason: 'older than 30 days', now: NOW }).ok, true);
    const recs = fs.readFileSync(logFile, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l));
    assert.deepStrictEqual(recs.map((r) => r.record), ['retention_header', 'removed', 'removed']);
    const header = schemaOf('retention-header.schema.json');
    const removal = schemaOf('retention-removal.schema.json');
    recs.forEach((r, i) => assert.deepStrictEqual((i === 0 ? header : removal)(r), [], `line ${i + 1}`));
  }),
);

it(
  'a new session under an id removed before is not taken for a cut-short removal',
  withHome(({ sessions, logFile }) => {
    makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW }), { ok: true, seq: 1 });
    const again = makeSession(sessions, 'ses_a', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:01.000Z');
    const raw = path.join(again, 'raw.jsonl');
    const text = fs.readFileSync(raw, 'utf8');
    fs.writeFileSync(raw, text.replace('2026-02-01T00:00:01.000Z', '2026-02-01T00:00:01.001Z'));
    const r = retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW });
    assert.strictEqual(r.ok, false, 'a broken folder that is not the recorded session is refused, not finished');
    assert.match(r.reason, /Record broken/);
    assert.strictEqual(fs.existsSync(raw), true);
    fs.writeFileSync(raw, text);
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW }), { ok: true, seq: 2 }, 'intact, it gets its own record');
    const log = readRetentionLog(logFile);
    assert.notStrictEqual(log.removed[0].header, log.removed[1].header);
    assert.strictEqual(fs.existsSync(again), false);
  }),
);

it(
  'retire refuses an unsafe id, a missing session and a symlinked folder, and records nothing',
  withHome(({ base, sessions, logFile }) => {
    const elsewhere = makeSession(base, 'ses_x', '2026-01-01T00:00:00.000Z');
    fs.symlinkSync(elsewhere, path.join(sessions, 'ses_link'));
    assert.throws(() => retire({ sessionsDir: sessions, id: '../ses_x', logFile, reason: 'r', now: NOW }), /unsafe session id/);
    const missing = retire({ sessionsDir: sessions, id: 'ses_none', logFile, reason: 'r', now: NOW });
    assert.strictEqual(missing.ok, false);
    assert.match(missing.reason, /no session folder/);
    const link = retire({ sessionsDir: sessions, id: 'ses_link', logFile, reason: 'r', now: NOW });
    assert.strictEqual(link.ok, false);
    assert.match(link.reason, /symbolic link/);
    assert.strictEqual(verifySession(elsewhere).ok, true, 'the target of the link is untouched');
    assert.strictEqual(fs.existsSync(logFile), false);
  }),
);

it(
  'a retention log whose chain is broken is never extended',
  withHome(({ sessions, logFile }) => {
    makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z');
    makeSession(sessions, 'ses_b', '2026-01-01T00:00:00.000Z');
    retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW });
    fs.writeFileSync(logFile, fs.readFileSync(logFile, 'utf8').replace('ses_a', 'ses_z'));
    assert.strictEqual(readRetentionLog(logFile).ok, false);
    assert.throws(() => retire({ sessionsDir: sessions, id: 'ses_b', logFile, reason: 'r', now: NOW }), /retention log .* broken/);
    assert.strictEqual(fs.existsSync(path.join(sessions, 'ses_b')), true);
  }),
);

it(
  'plan names, sorted, the sessions whose last record is older than the setting; never a newer one',
  withHome(({ sessions }) => {
    makeSession(sessions, 'ses_old', '2026-09-01T00:00:00.000Z', '2026-10-18T11:59:59.999Z');
    makeSession(sessions, 'ses_edge', '2026-10-18T12:00:00.000Z');
    makeSession(sessions, 'ses_new', '2026-09-01T00:00:00.000Z', '2026-11-17T00:00:00.000Z');
    makeSession(sessions, 'ses_aold', '2026-01-01T00:00:00.000Z');
    fs.mkdirSync(path.join(sessions, 'not_a_session'));
    assert.deepStrictEqual(plan({ sessionsDir: sessions, keepDays: 31, now: NOW }), ['ses_aold', 'ses_old']);
  }),
);

it('plan refuses a setting that is not a whole number of days, at least 1', () => {
  for (const keepDays of [0, -1, 1.5, '30', undefined]) {
    assert.throws(() => plan({ sessionsDir: '/nowhere', keepDays, now: NOW }), /keepDays/);
  }
});

it(
  'B6w: orunmila retention lists old session logs, removes them only with --yes, records each first, and keeps what the intake holds (test 45, LD165)',
  withHome(({ base, sessions }) => {
    makeSession(sessions, 'ses_old', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    makeSession(sessions, 'ses_held', '2026-01-01T00:00:00.000Z');
    const fresh = makeSession(sessions, 'ses_new', new Date().toISOString());
    fs.mkdirSync(path.join(base, 'intake'));
    fs.writeFileSync(path.join(base, 'intake', 'held.json'), JSON.stringify(['ses_held']));
    const cli = (...args) => run('bin/orunmila.js', { args: ['retention', ...args], env: { ORUNMILA_HOME: base, ORUNMILA_RETENTION_DAYS: '' } });
    const none = cli();
    assert.strictEqual(none.status, 2, 'no period: nothing is removed');
    assert.deepStrictEqual(fs.readdirSync(sessions).sort(), ['ses_held', 'ses_new', 'ses_old']);
    const dry = cli('--keep-days', '30');
    assert.strictEqual(dry.status, 1, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /ses_old/);
    assert.match(dry.stdout, /Kept ses_held: the running intake holds it/);
    assert.deepStrictEqual(fs.readdirSync(sessions).sort(), ['ses_held', 'ses_new', 'ses_old'], 'nothing removed without --yes');
    const done = cli('--keep-days', '30', '--yes');
    assert.strictEqual(done.status, 0, done.stdout + done.stderr);
    assert.deepStrictEqual(fs.readdirSync(sessions).sort(), ['ses_held', 'ses_new']);
    const log = readRetentionLog(path.join(base, 'retention.jsonl'));
    assert.strictEqual(log.ok, true);
    assert.deepStrictEqual(log.removed.map((r) => [r.session_id, r.reason]), [['ses_old', 'older than 30 day(s)']]);
    assert.strictEqual(verifySession(fresh).ok, true, 'the other sessions verify intact');
    const env = run('bin/orunmila.js', { args: ['retention'], env: { ORUNMILA_HOME: base, ORUNMILA_RETENTION_DAYS: '30' } });
    assert.strictEqual(env.status, 0, 'the setting from the environment; nothing left to remove');
  }),
);

it('B6w: orunmila prune names retention as what replaces it for the session logs (Ship item 5)', () => {
  const home = tmpDir();
  try {
    const r = run('bin/orunmila.js', { args: ['prune'], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /orunmila retention/);
  } finally {
    rmrf(home);
  }
});

// WB7 (1.2.1, step 1.1 of the 2026-12-16 plan, the record's growth budget): the log guard keeps a copy of each session's
// logs in <home>/intake/keep/<id> (router.js guardFor); retention removed the session's folder and left that copy whole.
const shadowOf = (base, id) => {
  const d = path.join(base, 'intake', 'keep', id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'raw.jsonl'), '{"made":"up"}\n');
  return d;
};

it(
  "WB7: retire removes the log guard's copy of the session with its folder, after it, and a cut-short removal's copy when it finishes",
  withHome(({ base, sessions, logFile }) => {
    const shadowDir = path.join(base, 'intake', 'keep');
    makeSession(sessions, 'ses_a', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    const copyA = shadowOf(base, 'ses_a');
    const copyB = shadowOf(base, 'ses_b');
    makeSession(sessions, 'ses_b', '2026-01-01T00:00:00.000Z');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_a', logFile, reason: 'r', now: NOW, shadowDir }), { ok: true, seq: 1 });
    assert.strictEqual(fs.existsSync(copyA), false, "the guard's copy went with the session");
    assert.strictEqual(fs.existsSync(copyB), true, "another session's copy stays");
    const dirC = makeSession(sessions, 'ses_c', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    const copyC = shadowOf(base, 'ses_c');
    const crash = () => {
      fs.rmSync(path.join(dirC, 'raw.jsonl'));
      throw new Error('crashed mid-removal');
    };
    assert.throws(() => retire({ sessionsDir: sessions, id: 'ses_c', logFile, reason: 'r', now: NOW, remove: crash, shadowDir }), /crashed mid-removal/);
    assert.strictEqual(fs.existsSync(copyC), true, 'the folder first: its copy is still there when the removal is cut short');
    assert.deepStrictEqual(retire({ sessionsDir: sessions, id: 'ses_c', logFile, reason: 'r', now: NOW, shadowDir }), { ok: true, seq: 2, finished: true });
    assert.strictEqual(fs.existsSync(copyC), false, 'and goes when the removal is finished');
  }),
);

it(
  "WB7: orunmila retention removes the guard's copies with their sessions, names then removes a copy an earlier retention left behind, and keeps a copy a held session or a session made again under that id still has",
  withHome(({ base, sessions, logFile }) => {
    const cli = (...args) => run('bin/orunmila.js', { args: ['retention', '--keep-days', '30', ...args], env: { ORUNMILA_HOME: base, ORUNMILA_RETENTION_DAYS: '' } });
    makeSession(sessions, 'ses_old', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    const copyOld = shadowOf(base, 'ses_old');
    // an earlier retention (before 1.2.1) removed ses_gone and ses_again, and left their copies; ses_again was made again since
    makeSession(sessions, 'ses_gone', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    makeSession(sessions, 'ses_again', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    makeSession(sessions, 'ses_held', '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z');
    for (const id of ['ses_gone', 'ses_again', 'ses_held']) assert.strictEqual(retire({ sessionsDir: sessions, id, logFile, reason: 'r', now: NOW }).ok, true);
    const copyGone = shadowOf(base, 'ses_gone');
    const copyAgain = shadowOf(base, 'ses_again');
    const copyHeld = shadowOf(base, 'ses_held');
    makeSession(sessions, 'ses_again', new Date().toISOString());
    fs.writeFileSync(path.join(base, 'intake', 'held.json'), JSON.stringify(['ses_held']));
    const dry = cli();
    assert.strictEqual(dry.status, 1, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /The log guard's copy of ses_gone was left behind by an earlier retention \(its removal is retention record 1\); --yes removes it\./);
    assert.match(dry.stdout, /Kept the log guard's copy of ses_held: the running intake holds that session/);
    assert.ok(fs.existsSync(copyGone) && fs.existsSync(copyOld), 'nothing removed without --yes');
    const done = cli('--yes');
    assert.strictEqual(done.status, 0, done.stdout + done.stderr);
    assert.match(done.stdout, /Removed the log guard's copy of ses_gone, which an earlier retention left behind/);
    assert.deepStrictEqual([copyOld, copyGone, copyAgain, copyHeld].map((d) => fs.existsSync(d)), [false, false, true, true], 'removed: the old session\'s and the left-behind one; kept: the session made again, the held one');
    assert.ok(!done.stdout.includes('ses_again'), done.stdout);
  }),
);

it("WB7: orunmila status says what Orunmila's home takes on disk, part by part, and warns past ORUNMILA_DISK_WARN_GB, removing nothing and leaving its exit code as it was", () => {
  const home = tmpDir();
  try {
    const put = (rel, bytes) => {
      fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      fs.writeFileSync(path.join(home, rel), Buffer.alloc(bytes, 'x'));
    };
    put('sessions/ses_a/raw.jsonl', 3000);
    put('intake/keep/ses_a/raw.jsonl', 2000);
    put('reports/ses_a/t1.json', 5000);
    fs.writeFileSync(path.join(home, 'events.jsonl'), '{"pad":"' + 'x'.repeat(989) + '"}\n'); // one valid line, 1,000 bytes
    const plain = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home, ORUNMILA_DISK_WARN_GB: '' } });
    const line = plain.stdout.split('\n').find((l) => l.startsWith("Orunmila's home on disk: "));
    assert.ok(line, plain.stdout);
    assert.ok(line.includes("(session logs 3 KB, the log guard's copies 2 KB, per-turn reports 5 KB, the event log 1 KB, other "), line);
    assert.ok(!plain.stdout.includes('ORUNMILA_DISK_WARN_GB'), 'under 10 GB: no warning');
    const over = run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home, ORUNMILA_DISK_WARN_GB: '0.000005' } });
    assert.match(over.stdout, /Over 0\.000005 GB.*\(ORUNMILA_DISK_WARN_GB\): nothing is removed for you\. orunmila retention --keep-days N removes old session logs whole, with the log guard's copies/);
    assert.strictEqual(over.status, plain.status, 'the warning never changes the exit code');
    assert.deepStrictEqual(fs.readdirSync(path.join(home, 'reports', 'ses_a')), ['t1.json'], 'nothing removed');
  } finally {
    rmrf(home);
  }
});

it('D12 (LD523): on Linux, where the intake has run, orunmila status says nothing starts it again by itself and names orunmila intake keep; on macOS and Windows, and where no intake has run, it says nothing of it', () => {
  const home = tmpDir();
  try {
    const say = (platform) => run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home, ORUNMILA_AGENT_PLATFORM: platform } }).stdout;
    const LINE = 'Intake keeper: none on Linux. After a stop by a signal, or a crash, the intake stays down until it is started again; orunmila intake keep runs it, and starts it again after either.';
    assert.ok(!say('linux').includes('Intake keeper'), 'no intake has run here: nothing said');
    fs.mkdirSync(path.join(home, 'intake'), { recursive: true });
    fs.writeFileSync(path.join(home, 'intake', 'held.json'), '[]\n');
    assert.ok(say('linux').split('\n').includes(LINE), say('linux'));
    for (const p of ['darwin', 'win32']) assert.ok(!say(p).includes('Intake keeper'), p);
  } finally {
    rmrf(home);
  }
});

runAll('retention');
