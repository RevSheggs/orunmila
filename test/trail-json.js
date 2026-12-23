// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/trail-json.js
 *
 * Covers the machine-readable trail surface (the glove as JSON):
 *   - render/trail-json.js: valid parseable JSON, own schema_version, and the
 *     --facts-only projection that drops the inferred lineage layer while
 *     keeping every recording;
 *   - src/trail sentinel_active: the honest signal that says whether the
 *     independent disk observer contributed anything to the session.
 *
 * Same dependency-free harness as the rest of the suite (assert + tmpHome).
 * Run: node test/trail-json.js
 */

const { assert, it, runAll, tmpHome, rmrf } = require('./helpers');
const { renderTrailJson, SCHEMA_VERSION } = require('../src/render/trail-json');
const eventlog = require('../src/store/eventlog');
const { trailForSession } = require('../src/trail');

// A synthetic trail model carrying BOTH recordings and the inferred lineage
// layer (edges + touched_by/touched), so the facts-only projection has
// something to strip and the recordings have something to preserve.
function sampleTrail() {
  return {
    session_id: 's1',
    generated_at: '2026-01-01T00:00:00Z',
    sentinel_active: false,
    turns: [
      {
        turn_id: 't1',
        prompt: 'add a helper',
        trail: [
          { key: 'src/a.js', type: 'file_write', channel: 'write', diff_volume: 3, ts: '2026-01-01T00:00:02Z' },
        ],
        edges: [{ from: 'src/r.js', to: 'src/a.js', kind: 'file_read->file_write', inferred: true }],
        artifacts: [
          {
            key: 'src/a.js',
            label: 'a.js',
            path: 'src/a.js',
            channels: ['write'],
            touch_count: 1,
            touches: [{ key: 'src/a.js', type: 'file_write', channel: 'write', diff_volume: 3 }],
            touched_by: ['src/r.js'],
            touched: [],
            sub_agents: [],
            any_failed: false,
          },
        ],
      },
    ],
    artifacts: [
      {
        key: 'src/a.js',
        label: 'a.js',
        path: 'src/a.js',
        channels: ['write'],
        touch_count: 1,
        touched_by: ['src/r.js'],
        sub_agents: [],
        turn_count: 1,
        any_failed: false,
      },
    ],
    totals: { turns: 1, artifacts: 1, touches: 1 },
  };
}

it('trail --json emits valid parseable JSON with a schema_version', () => {
  const out = renderTrailJson(sampleTrail(), {});
  const parsed = JSON.parse(out); // throws if not valid JSON — that's the assertion
  assert.strictEqual(parsed.schema_version, SCHEMA_VERSION, 'carries its own schema_version');
  assert.strictEqual(parsed.facts_only, false, 'default mode reports facts_only:false');
  assert.ok(Array.isArray(parsed.turns), 'turns array present');
  assert.ok(Array.isArray(parsed.artifacts), 'session artifacts array present');
  // full mode keeps the inferred layer intact
  assert.ok(Array.isArray(parsed.turns[0].edges), 'full mode keeps per-turn edges');
  assert.deepStrictEqual(parsed.turns[0].artifacts[0].touched_by, ['src/r.js'], 'full mode keeps artifact touched_by');
  assert.deepStrictEqual(parsed.artifacts[0].touched_by, ['src/r.js'], 'full mode keeps session touched_by');
});

it('--facts-only removes edges/touched_by/touched and keeps the recordings', () => {
  const out = renderTrailJson(sampleTrail(), { factsOnly: true });
  const parsed = JSON.parse(out);
  assert.strictEqual(parsed.facts_only, true, 'facts_only mode is self-declared');

  const turn = parsed.turns[0];
  assert.ok(!('edges' in turn), 'facts-only drops per-turn edges');
  const art = turn.artifacts[0];
  assert.ok(!('touched_by' in art), 'facts-only drops per-turn artifact touched_by');
  assert.ok(!('touched' in art), 'facts-only drops per-turn artifact touched');
  assert.ok(!('touched_by' in parsed.artifacts[0]), 'facts-only drops session artifact touched_by');

  // recordings are all preserved — nothing observed is thrown away
  assert.ok(Array.isArray(art.touches), 'touches[] kept');
  assert.strictEqual(art.touches[0].diff_volume, 3, 'diff_volume kept');
  assert.deepStrictEqual(art.channels, ['write'], 'channels kept');
  assert.strictEqual(art.touch_count, 1, 'touch_count kept');
  assert.strictEqual(art.any_failed, false, 'any_failed kept');
  assert.ok(Array.isArray(turn.trail), 'chronological trail[] rows kept (already pure recordings)');
  assert.strictEqual(parsed.artifacts[0].touch_count, 1, 'session recordings kept');
});

it('sentinel_active is false when no independent disk write falls in the session', () => {
  const home = tmpHome();
  const sid = 'sess-no-sentinel';
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', ts: '2026-01-01T00:00:01.000Z' });
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'file_write', path: 'src/a.js', diff: '+1\n', ts: '2026-01-01T00:00:02.000Z' });
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', type: 'turn_end', ts: '2026-01-01T00:00:03.000Z' });

  const trail = trailForSession(sid);
  assert.strictEqual(trail.sentinel_active, false, 'no sentinel writes → the signal is explicitly false, not silent');
  rmrf(home);
});

it('sentinel_active is true when a sentinel-observed write lands in a turn window', () => {
  const home = tmpHome();
  const sid = 'sess-with-sentinel';
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', ts: '2026-01-01T00:00:01.000Z' });
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', source: 'hook', type: 'file_write', path: 'src/a.js', diff: '+1\n', ts: '2026-01-01T00:00:02.000Z' });
  // Independently-observed disk write: turn_id null (the sentinel can't see turn
  // ids), ts inside the turn's [first, last] hook-event window [01, 03].
  eventlog.append({ session_id: sid, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: 'file_write', path: 'src/sneaky.js', diff: '+2\n', ts: '2026-01-01T00:00:02.500Z' });
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', type: 'turn_end', ts: '2026-01-01T00:00:03.000Z' });

  const trail = trailForSession(sid);
  assert.strictEqual(trail.sentinel_active, true, 'a sentinel write in the window flips the signal true');
  rmrf(home);
});

it('1.4f (the 1.2.0 grid sweep note): sentinel_active is true when the watch rows show the Sentinel watching the session, a write or not; sentinel_writes counts its writes', () => {
  const { withWatch } = require('../src/trail');
  const { fs, path, tmpDir, run } = require('./helpers');
  const quiet = { sentinel_active: false, sentinel_writes: 0 };
  assert.deepStrictEqual([withWatch(quiet, { why: null }).sentinel_active, withWatch(quiet, { why: 'edits_outside_watch' }).sentinel_active], [true, true], 'rows show it watching');
  assert.strictEqual(withWatch(quiet, { why: 'no_rows' }).sentinel_active, false, 'no row: not shown active');
  assert.strictEqual(withWatch(quiet, null).sentinel_active, false, 'no watch read: as before');
  assert.strictEqual(withWatch({ sentinel_active: true, sentinel_writes: 2 }, { why: 'no_rows' }).sentinel_active, true, 'a write it recorded still shows it active');
  const home = tmpHome();
  const sid = 'sess-count';
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', ts: '2026-01-01T00:00:01.000Z' });
  eventlog.append({ session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: 'file_write', path: 'src/x.js', diff: '+2\n', ts: '2026-01-01T00:00:01.500Z' });
  eventlog.append({ session_id: sid, turn_id: 't1', agent: 'claude-code', type: 'turn_end', ts: '2026-01-01T00:00:02.000Z' });
  assert.strictEqual(trailForSession(sid).sentinel_writes, 1);
  rmrf(home);
  // The command: an intake session watched, with no write, reads active through `orunmila trail --json`.
  const { makeLog, M } = require('./helpers-opon');
  const base = tmpDir();
  try {
    const s = makeLog(path.join(base, 'sessions'));
    s.append(M.watchStarted(0, s.root));
    s.append(M.prompted(10));
    s.append(M.turnEnded(900));
    s.append(M.tick(20000));
    const out = run('bin/orunmila.js', { args: ['trail', '--json', '--session', 'ses_replay_test'], env: { ORUNMILA_HOME: base } });
    assert.strictEqual(out.status, 0, out.stdout + out.stderr);
    const t = JSON.parse(out.stdout);
    assert.deepStrictEqual([t.sentinel_active, t.sentinel_writes], [true, 0], out.stdout.slice(0, 400));
    assert.ok(fs.existsSync(s.dir));
    const marks = run('bin/orunmila.js', { args: ['trail', '--marks', '--json', '--session', 'ses_replay_test'], env: { ORUNMILA_HOME: base } });
    assert.strictEqual(marks.status, 0, marks.stdout + marks.stderr);
    assert.strictEqual(JSON.parse(marks.stdout).sentinel_active, true, 'trail --marks --json reads the watch rows too');
  } finally {
    rmrf(base);
  }
});

// G5 (1.2.2's grid sweep): a session both the hooks' event log and the intake recorded. `trail --json` builds its trail
// from the event log, but read sentinel_active from the intake log's watch rows and sentinel_writes from the event log:
// "watched, and saw no write" for a session whose intake Sentinel recorded 722 writes.
it('G5 (1.2.2 grid sweep): trail --json reads sentinel_active and sentinel_writes from one record: the intake log its watch rows come from, as --marks counts them', () => {
  const { makeLog, M } = require('./helpers-opon');
  const { fs, path, tmpDir, run } = require('./helpers');
  const base = tmpDir();
  try {
    const s = makeLog(path.join(base, 'sessions'));
    s.append(M.watchStarted(0, s.root));
    s.append(M.prompted(10));
    s.append(M.disk(100, 'src/a.ts'));
    s.append(M.turnEnded(900));
    s.append(M.tick(20000));
    // The hooks' event log holds the same session's Glove touch, so `trail --json` builds its trail from that log.
    const rows = [
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', ts: '2026-01-01T00:00:01.000Z' },
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'file_write', path: 'src/a.ts', ts: '2026-01-01T00:00:01.500Z' },
    ];
    fs.writeFileSync(path.join(base, 'events.jsonl'), rows.map((e) => JSON.stringify(e) + '\n').join(''));
    const env = { ORUNMILA_HOME: base };
    const marks = JSON.parse(run('bin/orunmila.js', { args: ['trail', '--marks', '--json', '--session', 'ses_replay_test'], env }).stdout);
    assert.ok(marks.sentinel_writes > 0, 'the intake Sentinel recorded the write');
    const out = run('bin/orunmila.js', { args: ['trail', '--json', '--session', 'ses_replay_test'], env });
    assert.strictEqual(out.status, 0, out.stdout + out.stderr);
    const t = JSON.parse(out.stdout);
    assert.ok(t.totals.touches > 0, 'the trail is the event log one');
    assert.deepStrictEqual([t.sentinel_active, t.sentinel_writes], [true, marks.sentinel_writes], out.stdout.slice(0, 400));
  } finally {
    rmrf(base);
  }
});

// S-7 (1.2.2's final review): G5 reads the Sentinel's writes from a second record, the intake's session log, and did not
// say when that log was broken (keptTrail does, and exits 1, as verify does); and with --archive, which only the page
// reads (archived per-turn reports), --json read another record than without it.
it('G5 (1.2.2 final review, S-7): trail --json names a broken session log its sentinel_writes is read from, and exits 1; --archive does not change what --json reads', () => {
  const { makeLog, M } = require('./helpers-opon');
  const { fs, path, tmpDir, run } = require('./helpers');
  const base = tmpDir();
  try {
    const s = makeLog(path.join(base, 'sessions'));
    s.append(M.watchStarted(0, s.root));
    s.append(M.prompted(10));
    s.append(M.disk(100, 'src/a.ts'));
    s.append(M.disk(200, 'src/b.ts'));
    s.append(M.turnEnded(900));
    s.append(M.tick(20000));
    const rows = [
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', ts: '2026-01-01T00:00:01.000Z' },
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'file_write', path: 'src/a.ts', ts: '2026-01-01T00:00:01.500Z' },
    ];
    const env = { ORUNMILA_HOME: base };
    const trailOf = (more = []) => run('bin/orunmila.js', { args: ['trail', '--json', '--session', 'ses_replay_test', ...more], env });
    const body = (r) => ({ ...JSON.parse(r.stdout), generated_at: null });
    // The event log with no touch of the session: the trail is the session log's, with --archive too.
    const logOnly = trailOf();
    assert.strictEqual(logOnly.status, 0, logOnly.stdout + logOnly.stderr);
    assert.ok(JSON.parse(logOnly.stdout).totals.touches > 0, 'the trail is the session log one');
    // run() keeps stderr only when the exit is not 0, and this notice comes with exit 0.
    const { ROOT } = require('./helpers');
    const logOnlyArchived = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'trail', '--json', '--session', 'ses_replay_test', '--archive', '20260101-000000'], { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.strictEqual(logOnlyArchived.status, 0, logOnlyArchived.stderr);
    assert.deepStrictEqual(body(logOnlyArchived), body(logOnly), '--archive does not change what --json reads');
    assert.ok(logOnlyArchived.stderr.includes('--archive reads archived per-turn reports, which trail --json does not show'), logOnlyArchived.stderr);
    fs.writeFileSync(path.join(base, 'events.jsonl'), rows.map((e) => JSON.stringify(e) + '\n').join(''));
    const whole = trailOf();
    assert.strictEqual(whole.status, 0, whole.stdout + whole.stderr);
    assert.deepStrictEqual(body(trailOf(['--archive', '20260101-000000'])), body(whole), '--archive does not change what --json reads');
    // Break the raw log at the second write: the record whose target is src/b.ts gets another path, so its chain fails.
    const raw = path.join(s.dir, 'raw.jsonl');
    const lines = fs.readFileSync(raw, 'utf8').split('\n');
    const at = lines.findIndex((l) => l && (JSON.parse(l).target || {}).path === 'src/b.ts');
    assert.ok(at > 0, 'the second write is in the raw log');
    const rec = JSON.parse(lines[at]);
    rec.target.path = 'src/c.ts';
    lines[at] = JSON.stringify(rec);
    fs.writeFileSync(raw, lines.join('\n'));
    const out = run('bin/orunmila.js', { args: ['trail', '--json', '--session', 'ses_replay_test'], env });
    assert.strictEqual(out.status, 1, 'a broken record exits 1: ' + out.stderr);
    assert.ok(out.stderr.includes('Raw log incomplete.') && out.stderr.includes('sentinel_writes is read from the session log, so it counts only the verified raw-log prefix'), out.stderr);
    const t = JSON.parse(out.stdout);
    assert.strictEqual(t.sentinel_writes, JSON.parse(whole.stdout).sentinel_writes - 1, 'the write after the break is not counted');
  } finally {
    rmrf(base);
  }
});

// NR (Protocol 2.3's own row in the plan: "reads by a command, to be named as inferred"). A command that prints or runs a
// file reads it, and only its words say so: no hook and no disk watch records a read.
it('NR1: the files a command\'s words print, run or take in are named, as written; words that are no file never are', () => {
  const { readsNamed } = require('../src/trail/reads');
  const yes = [
    ['cat src/a.js', ['src/a.js']],
    ['head -n 5 ./docs/plan.md | sort', ['docs/plan.md']],
    ['cd app && node scripts/seed.js out.json', ['scripts/seed.js']],
    ['sed -n 1,20p README.md && cat README.md package.json', ['README.md', 'package.json']],
    ['grep -n "a b" src/a.js src/b.ts', ['src/a.js', 'src/b.ts']],
    ['jq .version package.json', ['package.json']],
    ['./run.sh --fast', ['run.sh']],
    ['wc -l < notes.txt', ['notes.txt']],
    ['npm test 2>&1 | tail -5; cat log.txt 2>/dev/null', ['log.txt']],
    ["cat <<'E' > x.js\ncat secret.js\nE\ncat after.js", ['after.js']],
    ['FOO=1 python3 -I tools/x.py', ['tools/x.py']],
    ['type C:\\p\\a.txt', ['C:/p/a.txt']],
    ["cat 'src/a.js'", ['src/a.js']],
  ];
  for (const [text, want] of yes) assert.deepStrictEqual(readsNamed(text), want, text);
  const no = ['npm test', 'echo hello.js', 'node -e "console.log(require(\'./x.js\').y)"', 'cat > out.txt', 'cat *.js', 'cat $FILE.js', 'rm src/a.js', 'curl https://a.example/x.js', 'git add src/a.js', '/usr/bin/true', "cat <<'E' > x.js\ncat secret.js\nE", 'grep foo.bar', 'cat my\\ notes.txt', ''];
  for (const text of no) assert.deepStrictEqual(readsNamed(text), [], text);
  assert.deepStrictEqual(readsNamed('cat Makefile', new Set(['Makefile'])), ['Makefile'], 'a name with no ending counts when the session holds that file');
  assert.deepStrictEqual(readsNamed('cat Makefile'), [], 'and is left out when nothing says it is a file');
  const t0 = Date.now();
  for (const long of ['"'.repeat(50001), "cat <<E\n".repeat(20000), 'a\\ '.repeat(50000), '<'.repeat(100000), 'a.'.repeat(50000), '\\'.repeat(100000), 'x '.repeat(50000), `cat ${'a/'.repeat(50000)}b.js`]) readsNamed(long);
  assert.ok(Date.now() - t0 < 3000, `a very long command takes no time to speak of: ${Date.now() - t0} ms`);
});

it('NR2: a command\'s row in the trail names them as inferred, a facts-only trail leaves them out, and redaction covers them', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const { buildRedactor, redactTrail } = require('../src/render/redact');
  const { artifacts, trail } = lineageForTurn([
    { type: 'command_run', command: 'cat /made/up/home/p/a.js secret/k.js', ts: '1', turn_id: 't', exit_code: 0 },
    { type: 'command_run', command: 'npm test', ts: '2', turn_id: 't', exit_code: 0 },
  ]);
  assert.deepStrictEqual(trail[0].reads_named, ['/made/up/home/p/a.js', 'secret/k.js']);
  assert.ok(!('reads_named' in trail[1]), 'a command that names none has no such field');
  const model = { session_id: 's', turns: [{ turn_id: 't', trail, edges: [], artifacts }], artifacts: [] };
  const facts = renderTrailJson(model, { factsOnly: true });
  assert.ok(!facts.includes('reads_named'), 'known from words alone: no recording');
  assert.ok(renderTrailJson(model).includes('reads_named'));
  const root = tmpHome();
  try {
    const { fs, path } = require('./helpers');
    fs.mkdirSync(path.join(root, '.orunmila'));
    fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'secret/\n');
    const safe = redactTrail(model, buildRedactor({ root, homeDir: '/made/up/home' }));
    assert.deepStrictEqual(safe.turns[0].trail[0].reads_named, ['~/p/a.js', '[redacted]']);
    assert.deepStrictEqual(safe.turns[0].artifacts[0].touches[0].reads_named, ['~/p/a.js', '[redacted]']);
  } finally {
    rmrf(root);
  }
});

it('NR3: the page shows them on the command\'s row, worded as inferred, a long list cut and counted', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const row = { key: 'cmd:cat', type: 'command_run', channel: 'command', command: 'cat a.js b.js c.js d.js e.js f.js', reads_named: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js'] };
  const page = renderSessionHtml('s', [], { session_id: 's', turns: [{ turn_id: 't', prompt: '', trail: [row], edges: [], artifacts: [] }], artifacts: [], totals: {}, hook_events: [] });
  assert.ok(page.includes('its words read a.js, b.js, c.js, d.js and 2 more: inferred'), 'the row');
});

runAll('trail-json');