// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/lags-1-10.js — step 1.10 (1.2.2): what a user meets that the 1.2.0 grid sweep's "next round" notes named and no
 * release fixed (O, 2026-12-09: a lag a user meets is fixed, not noted). Phase 0.8 checked each note against the
 * CHANGELOGs and the code (research/protocol-plan-2026-12-16/phase0-8-notes-shipped.md, items 4, 6 and 9 here).
 * Throwaway homes and project folders; made-up paths and contents only.
 */

const { assert, fs, path, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const crypto = require('crypto');

it('LG9 (note 9): prune names the log of the home it prunes, not ~/.orunmila, when ORUNMILA_HOME sets another', () => {
  const home = fs.realpathSync(tmpDir());
  try {
    const r = run('bin/orunmila.js', { args: ['prune'], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const first = r.stdout.split('\n')[0];
    assert.ok(first.includes(path.join(home, 'events.jsonl')), first);
    assert.ok(!first.includes('~/.orunmila'), first);
  } finally {
    rmrf(home);
  }
});

// G4 (1.2.2's grid sweep): prune's fault was in rescore and archives too: each named ~/.orunmila/archive/ whatever
// ORUNMILA_HOME said, while the archive went to that home.
it('LG9b (1.2.2 grid sweep): rescore and archives name the archive in the home they use, not ~/.orunmila, when ORUNMILA_HOME sets another', () => {
  const home = fs.realpathSync(tmpDir());
  const prev = process.env.ORUNMILA_HOME;
  try {
    process.env.ORUNMILA_HOME = home;
    require('../src/demo/seed').seedDemoSession();
    const r = run('bin/orunmila.js', { args: ['rescore'], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`Originals archived to: ${path.join(home, 'archive')}${path.sep}`), r.stdout);
    assert.ok(!r.stdout.includes('~/.orunmila'), r.stdout);
    const a = run('bin/orunmila.js', { args: ['archives'], env: { ORUNMILA_HOME: home } });
    assert.ok(a.stdout.includes(`Archived rescore snapshots (${path.join(home, 'archive')}${path.sep}):`), a.stdout);
    assert.ok(!a.stdout.includes('~/.orunmila'), a.stdout);
  } finally {
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    rmrf(home);
  }
});

/**
 * The router loaded afresh with its case probe answering true, so these tests hold the folded branch on every OS
 * (RN-CASE, as test/intake-router.js does: asked of the real file system, Linux counts case, the folded branch never
 * runs there, and a fault in it survives Linux's mutation gate).
 */
function routerFoldingCase() {
  const paths = require('../src/opon/intake/paths');
  const file = require.resolve('../src/opon/intake/router');
  const real = paths.isCaseInsensitive;
  const kept = require.cache[file];
  delete require.cache[file];
  paths.isCaseInsensitive = () => true;
  try {
    return require('../src/opon/intake/router').createRouter;
  } finally {
    paths.isCaseInsensitive = real;
    if (kept) require.cache[file] = kept;
    else delete require.cache[file];
  }
}

/** A session written through the real router, folding case, into a throwaway home (as test/trail-marks.js does). */
function session(opts = {}) {
  const createRouter = routerFoldingCase();
  const { nowMono } = require('../src/opon/intake/mono');
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  let ms = 0;
  const base = Date.now();
  const clock = () => {
    ms += 10;
    return { mono: String(BigInt(nowMono()) + BigInt(ms) * 1000000n), wall: new Date(base + ms).toISOString() };
  };
  const router = createRouter({ home, clock, checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: 't', installKey: crypto.randomBytes(32), hookSettingsFor: () => [], ...opts });
  const send = (p) => router.payload({ session_id: 'm1', cwd: root, ...p }, { channel: 'command' });
  const dir = path.join(home, 'sessions', 'm1');
  return { home, root, dir, router, send, clock, done: () => (router.stop('over'), rmrf(home), rmrf(root)) };
}

it("LG4 (note 4, CASE16): the trail from the intake's logs names a file as written (README.md), never by its folded key, and both witnesses still meet on it", () => {
  const { trailFromSessionFolder } = require('../src/trail/from-marks');
  const t = session();
  try {
    const file = path.join(t.root, 'README.md');
    fs.writeFileSync(file, 'one\n');
    // The agent spells the file with other case from its first call; where case is folded it is the same file, and the
    // name the Sentinel recorded on disk is the one shown.
    const asTyped = path.join(t.root, 'readme.MD');
    t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'edit the readme' });
    t.send({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: asTyped }, tool_use_id: 'r1' });
    t.send({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: asTyped }, tool_use_id: 'r1', tool_response: { type: 'text', file: { numLines: 1, startLine: 1, totalLines: 1 } } });
    t.send({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: asTyped }, tool_use_id: 'e1' });
    fs.writeFileSync(file, 'one\ntwo\n');
    t.send({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: asTyped }, tool_use_id: 'e1', tool_response: {} });
    t.send({ hook_event_name: 'Stop', last_assistant_message: 'Edited README.md.' });
    t.router.stop('written');
    // The Sentinel's mark, as the intake's normaliser writes it: the folded key, and the disk's own name beside it.
    const log = require('../src/opon/ledger/session-log').openSessionLog(t.dir);
    const now = t.clock();
    const target = { kind: 'file', path: 'readme.md', as_written: 'README.md' };
    const r = log.append({ schema_version: 1, session_id: 'm1', source: 'sentinel', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target, says: 'modified', detail: { root: t.root, size: 8, fingerprint_before: 'sha256:' + '1'.repeat(64), fingerprint: 'sha256:' + '2'.repeat(64), lines_added: 1, lines_removed: 0 }, cause_hint: null });
    assert.ok(r.ok, JSON.stringify(r));
    const trail = trailFromSessionFolder(t.dir);
    const rows = trail.turns.flatMap((x) => x.trail);
    const files = rows.filter((x) => x.path !== undefined);
    assert.ok(files.length >= 3, JSON.stringify(rows.map((x) => [x.type, x.source, x.path])));
    for (const x of files) assert.strictEqual(x.path, 'README.md', JSON.stringify([x.type, x.source, x.path]));
    const edit = files.find((x) => x.type === 'file_write' && x.source === 'hook');
    const disk = files.find((x) => x.source === 'fs-sentinel');
    assert.deepStrictEqual(edit.witnesses, { glove: { status: 'saw' }, sentinel: { status: 'saw' } });
    assert.deepStrictEqual(disk.witnesses, { glove: { status: 'saw' }, sentinel: { status: 'saw' } });
    assert.deepStrictEqual(trail.artifacts.filter((a) => a.path !== null).map((a) => [a.path, a.label]), [['README.md', 'README.md']]);
  } finally {
    t.done();
  }
});

it("LG4b (note 4): a file's spelling never changes what a witness is said to have seen: a Glove write in Node_Modules/ the Sentinel did not record reads as 1.2.1 read it", () => {
  const { trailFromSessionFolder } = require('../src/trail/from-marks');
  const t = session({ config: { exclusions: ['node_modules/'] } }); // as the intake's Sentinel records its ignore list
  try {
    const file = path.join(t.root, 'Node_Modules', 'pkg', 'x.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'write x' });
    t.send({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file }, tool_use_id: 'w1' });
    fs.writeFileSync(file, 'x\n');
    t.send({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file }, tool_use_id: 'w1', tool_response: {} });
    t.send({ hook_event_name: 'Stop', last_assistant_message: 'Wrote x.' });
    t.router.stop('written');
    const row = trailFromSessionFolder(t.dir).turns.flatMap((x) => x.trail).find((x) => x.type === 'file_write');
    assert.strictEqual(row.path, 'Node_Modules/pkg/x.js');
    // The key (node_modules/pkg/x.js) is in a folder skipped by design, as the settle engine reads it.
    assert.deepStrictEqual(row.witnesses.sentinel, { status: 'out_of_scope', scope: 'excluded' });
  } finally {
    t.done();
  }
});

it('LG6 (note 6): a file read twice, unchanged, then a write gives one lineage edge, not two alike', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const h = 'a'.repeat(64);
  const { edges, artifacts } = lineageForTurn([
    { ts: '2026-01-01T00:00:01.000Z', type: 'file_read', path: 'src/a.js', hash: h },
    { ts: '2026-01-01T00:00:02.000Z', type: 'file_read', path: 'src/a.js', hash: h },
    { ts: '2026-01-01T00:00:03.000Z', type: 'file_write', path: 'src/b.js' },
  ]);
  assert.deepStrictEqual(edges.map((e) => [e.from, e.to, e.from_hash, e.kind]), [['src/a.js', 'src/b.js', h, 'file_read->file_write']]);
  // Both reads are still touches of the file: the trail drops no event, only the repeated edge.
  assert.strictEqual(artifacts.find((a) => a.key === 'src/a.js').touch_count, 2);
});

it('LG6b (note 6): a file read, changed, then read again before a write gives an edge per state it was read in', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const { edges } = lineageForTurn([
    { ts: '2026-01-01T00:00:01.000Z', type: 'file_read', path: 'src/a.js', hash: 'a'.repeat(64) },
    { ts: '2026-01-01T00:00:02.000Z', type: 'file_read', path: 'src/a.js', hash: 'b'.repeat(64) },
    { ts: '2026-01-01T00:00:03.000Z', type: 'file_write', path: 'src/b.js' },
  ]);
  assert.deepStrictEqual(edges.map((e) => e.from_hash), ['a'.repeat(64), 'b'.repeat(64)]);
});

// G3, G4, G5 (1.2.2's grid sweep): with the Sentinel on, one write is two rows (the Glove's and the Sentinel's), and each
// took its own edge from every earlier source, so the demo page listed four edges twice, word for word.
it('LG6c (1.2.2 grid sweep): one write both witnesses recorded gives one lineage edge from each source, not two alike', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const h = 'a'.repeat(64);
  const { edges, trail } = lineageForTurn([
    { ts: '2026-01-01T00:00:01.000Z', type: 'file_read', path: 'src/config.js', hash: h },
    { ts: '2026-01-01T00:00:02.000Z', type: 'file_write', path: 'src/server.js' },
    { ts: '2026-01-01T00:00:02.100Z', type: 'file_write', path: 'src/server.js', source: 'fs-sentinel' },
  ]);
  assert.deepStrictEqual(edges.map((e) => [e.from, e.to, e.from_hash, e.kind]), [['src/config.js', 'src/server.js', h, 'file_read->file_write']]);
  assert.strictEqual(trail.length, 3, 'both rows of the write are still in the trail: only the repeated edge goes');
});

// B-1 (1.2.2's final review): LG6c's dedup scanned every edge made so far for each new one, so a turn of 200 reads and
// 200 writes both witnesses recorded took about 5 s, and 400 of each about 87 s, every time the trail was built.
it('LG6d (1.2.2 final review, B-1): a turn of 250 reads and 250 writes both witnesses recorded builds its 62,500 edges in under 3 s', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const n = 250;
  const events = [];
  const t = (i) => new Date(Date.UTC(2026, 0, 1) + i * 10).toISOString();
  for (let i = 0; i < n; i++) events.push({ ts: t(i), type: 'file_read', path: `src/r${i}.js`, hash: String(i).padStart(64, '0') });
  for (let j = 0; j < n; j++) {
    events.push({ ts: t(n + 2 * j), type: 'file_write', path: `out/w${j}.js` });
    events.push({ ts: t(n + 2 * j + 1), type: 'file_write', path: `out/w${j}.js`, source: 'fs-sentinel' });
  }
  const started = Date.now();
  const { edges, trail } = lineageForTurn(events);
  const ms = Date.now() - started;
  assert.strictEqual(edges.length, n * n, 'one edge per read and write: the Sentinel row of a write adds none');
  assert.deepStrictEqual([edges[0].from, edges[0].to], ['src/r0.js', 'out/w0.js'], 'edges keep the order they were made in');
  assert.deepStrictEqual([edges[n * n - 1].from, edges[n * n - 1].to], [`src/r${n - 1}.js`, `out/w${n - 1}.js`]);
  assert.strictEqual(trail.length, 3 * n);
  assert.ok(ms < 3000, `lineageForTurn took ${ms} ms for ${3 * n} events`);
});

// B-1, with LG6: since LG6c's edge check, a file read twice unchanged gives one edge whether or not it is one source, so
// LG6 cannot tell the "once per state" source check is there. What it still does is keep a long turn fast: without it,
// 3,000 reads of one file before 3,000 writes took 5.4 s on the machine that built 1.2.2, and 10 ms with it.
it('LG6e (1.2.2 final review, B-1): a file read 4,000 times unchanged, then 4,000 writes both witnesses recorded, builds in under 2 s, one source per state', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const n = 4000;
  const h = 'c'.repeat(64);
  const events = [];
  const t = (i) => new Date(Date.UTC(2026, 0, 1) + i * 10).toISOString();
  for (let i = 0; i < n; i++) events.push({ ts: t(i), type: 'file_read', path: 'src/a.js', hash: h });
  for (let j = 0; j < n; j++) {
    events.push({ ts: t(n + 2 * j), type: 'file_write', path: `out/w${j}.js` });
    events.push({ ts: t(n + 2 * j + 1), type: 'file_write', path: `out/w${j}.js`, source: 'fs-sentinel' });
  }
  const started = Date.now();
  const { edges } = lineageForTurn(events);
  const ms = Date.now() - started;
  assert.strictEqual(edges.length, n, 'one edge per write, from the one state src/a.js was read in');
  assert.ok(ms < 2000, `lineageForTurn took ${ms} ms for ${3 * n} events`);
});

it('LG14 (note 14): orunmila dashboard starts the dashboard that ships (bin/dashboard.js), on this machine only, and --help lists it', async () => {
  const http = require('http');
  const { spawn } = require('child_process');
  const { ROOT, sleep } = require('./helpers');
  const home = fs.realpathSync(tmpDir());
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'dashboard'], { env: { ...process.env, ORUNMILA_HOME: home, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:\d+/.test(out); i++) await sleep(50);
    const m = /Orunmila dashboard → http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
    assert.ok(m, out);
    const page = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: Number(m[1]), path: '/' }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject));
    assert.strictEqual(page.status, 200);
    assert.ok(page.body.includes('<title>Orunmila</title>') && page.body.includes('Work Sessions'), page.body.slice(0, 300));
  } finally {
    child.kill('SIGKILL');
    rmrf(home);
  }
  const help = run('bin/orunmila.js', { args: ['--help'] });
  assert.ok(help.stdout.split('\n').some((l) => l.startsWith('  orunmila dashboard ')), 'orunmila --help lists it');
});

runAll('lags-1-10');
