// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/stain-credit.js: Protocol 1.3.0, step 2.3's other half: what the command stain records is read back. Written before
 * the code (23 Dec 2026) and seen red first.
 *
 *   SC1  a file a command made, changed or removed where no watch looked is explained by that command
 *   SC2  two commands at work in the folder: both named, neither credited
 *   SC3  the agent's own tool wrote it: the tool call, as before; a read of it by the agent takes no credit for it
 *   SC4  a claim naming such a file is backed by the command's change
 *   SC5  no verdict changes, and a session from before 1.3.0 replays as it did
 *   SC8  the report counts it on its own, never as an edit a witness recorded
 *   SC7  the trail shows it, in its command's turn, and says how it was found
 *   SC6  the whole route: the router says what changed and who else was at work there, in a valid mark
 *
 * SC1 to SC5: hand-built logs, labelled so (brief line 761), made-up paths. SC6: the router and real files.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, slash, ROOT } = require('./helpers');
const { makeLog, M, FP } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');
const { compile } = require('../src/verify/schema');

const schemaOf = (f) => compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', f), 'utf8')));
const checkOdu = schemaOf('odu.schema.json');
const checkMark = schemaOf('mark.schema.json');
const X = '/elsewhere/out.js';
const cmd = (text) => ({ kind: 'command', text });
/** The stain's mark of `file` at a command's end, as the router writes it. */
const stained = (ms, call, change, over = {}, file = X) => ({ ...M.fingerprinted(ms, file, change === 'deleted' ? 'absent' : FP('e')), target: { kind: 'file', path: file, outside: true }, detail: { ...(change === 'deleted' ? { exists: false } : { exists: true, size: 4, fingerprint: FP('e') }), stained: change, ...over }, cause_hint: call });
const ran = (from, to, call) => [M.started(from, call, cmd('node build.js'), 'Bash'), M.exited(to, call, 'node build.js')];

function replay(marks, config = { protocol: true }) {
  const base = tmpDir();
  try {
    const log = makeLog(base, config);
    for (const m of [M.prompted(0), ...marks, M.turnEnded(9000), M.tick(20000)]) log.append(m);
    const r = replayFolder(log.dir);
    assert.strictEqual(r.ok, true, r.words);
    const list = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
    for (const o of list) assert.deepStrictEqual(checkOdu(o), [], JSON.stringify(o));
    return { list, all: r.lines.slice(1).map((l) => JSON.parse(l)), verdicts: r.verdict.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
  } finally {
    rmrf(base);
  }
}
const of = (list, file = X) => list.filter((o) => o.target && o.target.path === file);
const short = (o) => [o.action, o.attribution, o.cause, o.confidence];

it('SC1: a file a command made, changed or removed where no watch looked is explained by that command, and says what happened to it', () => {
  for (const change of ['created', 'modified', 'deleted']) {
    const got = of(replay([...ran(100, 500, 'c1'), stained(501, 'c1', change)]).list);
    assert.deepStrictEqual(got.map(short), [[change, 'explained', { kind: 'agent_command', ref: 'c1' }, 'medium']]);
  }
  const twice = of(replay([...ran(100, 500, 'c1'), stained(501, 'c1', 'created'), ...ran(600, 900, 'c2'), stained(901, 'c2', 'modified')]).list);
  assert.deepStrictEqual(twice.map(short), [['created', 'explained', { kind: 'agent_command', ref: 'c1', also: ['c2'] }, 'medium']], 'two commands, one after the other');
});

it('SC2: another command at work in the folder too: both are named, and neither is credited', () => {
  const [o] = of(replay([M.started(100, 'c1', cmd('node a.js'), 'Bash'), M.started(150, 'c2', cmd('node b.js'), 'Bash'), M.exited(500, 'c1', 'node a.js'), stained(501, 'c1', 'modified', { at_work: ['c2'] }), M.exited(800, 'c2', 'node b.js')]).list);
  assert.deepStrictEqual(short(o), ['modified', 'unexplained', null, 'high']);
  assert.deepStrictEqual(o.not_credited, [{ kind: 'agent_command', ref: 'c1', seen: 'while_running' }, { kind: 'agent_command', ref: 'c2', seen: 'while_running' }]);
});

it("SC3: a file the agent's own tool wrote keeps its tool call; the agent's read of a file a command made takes no credit for it", () => {
  const out = { kind: 'file', path: X, outside: true };
  const wrote = of(replay([{ ...M.edited(50, 'e1', X, 'created'), target: out }, ...ran(100, 500, 'c1'), stained(501, 'c1', 'modified')]).list);
  assert.deepStrictEqual(wrote.map((o) => o.cause), [{ kind: 'agent_tool_call', ref: 'e1' }]);
  const read = of(replay([...ran(100, 500, 'c1'), stained(501, 'c1', 'created'), { ...M.read(700, 'r1', X), target: out }]).list);
  assert.deepStrictEqual(read.map(short), [['created', 'explained', { kind: 'agent_command', ref: 'c1' }, 'medium']]);
});

it('SC4: a claim that names a file a command made there is backed by it; the same claim with no such change is not', () => {
  const claim = { ...M.claimed(8000), detail: { text: `I created ${X}.` } };
  const phantoms = (marks) => replay([...marks, claim]).all.flatMap((o) => (o.conflicts || []).filter((c) => c.kind === 'phantom_claim'));
  assert.strictEqual(phantoms(ran(100, 500, 'c1')).length, 1, 'nothing made it');
  assert.deepStrictEqual(phantoms([...ran(100, 500, 'c1'), stained(501, 'c1', 'created')]), []);
});

it('SC5: the judge says of it what it said before; a session whose header has no Protocol replays as it did', () => {
  const marks = [...ran(100, 500, 'c1'), stained(501, 'c1', 'modified'), M.started(600, 'c2', cmd('a'), 'Bash'), M.exited(700, 'c2', 'a'), stained(701, 'c2', 'modified', { at_work: ['c3'] }, '/elsewhere/two.js')];
  const on = replay(marks);
  for (const file of [X, '/elsewhere/two.js']) {
    const [o] = of(on.list, file);
    assert.strictEqual(on.verdicts.find((v) => v.odu_id === o.odu_id).verdict, 'clean');
  }
  assert.deepStrictEqual(of(replay(marks, {}).list).map((o) => [o.action, o.attribution, o.cause]), [['fingerprinted', 'unexplained', null]]);
});

it('SC6: the router says on each mark what happened to the file, and which other commands were still at work in its folder', () => {
  const { createRouter } = require('../src/opon/intake/router');
  const { checkLog } = require('../src/verify/session');
  const { nowMono } = require('../src/opon/intake/mono');
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  const scratch = path.join(base, 'scratch');
  const home = path.join(base, 'home');
  for (const d of [root, scratch, path.join(scratch, 'sub'), path.join(base, 'other'), path.join(base, 'userhome')]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(scratch, 'edit.js'), 'one\n');
  fs.writeFileSync(path.join(scratch, 'gone.js'), 'gone\n');
  const router = createRouter({ home, outsideHome: path.join(base, 'userhome'), clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(ROOT, 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, commandStain: true, protocol: true });
  const send = (id, cwd, ev, over = {}) => router.payload({ session_id: 'ses_sc6', transcript_path: path.join(base, 'none.jsonl'), cwd, tool_name: 'Bash', tool_input: { command: 'node build.js' }, tool_use_id: id, hook_event_name: ev, ...over }, { channel: 'command' });
  const done = { tool_response: { stdout: '', stderr: '', interrupted: false } };
  try {
    router.payload({ session_id: 'ses_sc6', transcript_path: path.join(base, 'none.jsonl'), cwd: root, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
    send('c1', scratch, 'PreToolUse');
    fs.writeFileSync(path.join(scratch, 'new.js'), 'new\n');
    fs.writeFileSync(path.join(scratch, 'edit.js'), 'one two\n');
    fs.rmSync(path.join(scratch, 'gone.js'));
    send('c1', scratch, 'PostToolUse', done);
    send('c2', scratch, 'PreToolUse');
    send('c3', path.join(scratch, 'sub'), 'PreToolUse');
    send('c4', path.join(base, 'other'), 'PreToolUse');
    fs.writeFileSync(path.join(scratch, 'sub', 'both.js'), 'x\n');
    fs.writeFileSync(path.join(scratch, 'top.js'), 'x\n');
    send('c2', scratch, 'PostToolUse', done);
    send('c3', path.join(scratch, 'sub'), 'PostToolUse', done);
    send('c4', path.join(base, 'other'), 'PostToolUse', done);
    const marks = checkLog(path.join(home, 'sessions', 'ses_sc6'), 'raw').records.map((r) => r.rec).filter((m) => m.says === 'fingerprinted');
    for (const m of marks) assert.deepStrictEqual(checkMark(m), [], JSON.stringify(m));
    const rel = (m) => m.target.path.slice(slash(scratch).length + 1);
    assert.deepStrictEqual(marks.map((m) => [m.cause_hint, rel(m), m.detail.stained, m.detail.at_work]), [
      ['c1', 'edit.js', 'modified', undefined],
      ['c1', 'gone.js', 'deleted', undefined],
      ['c1', 'new.js', 'created', undefined],
      ['c2', 'sub/both.js', 'created', ['c3']],
      ['c2', 'top.js', 'created', undefined],
    ]);
  } finally {
    router.stop('test');
    rmrf(base);
  }
});

it('SC7: the trail has a row for each file a command changed there, in that command\'s turn, saying neither witness saw it and how it was found; the page says it too', () => {
  const { trailFromSessionFolder } = require('../src/trail/from-marks');
  const { renderTrailEntry } = require('../src/render/html');
  const base = tmpDir();
  try {
    const log = makeLog(base, { protocol: true });
    const out = { kind: 'file', path: '/elsewhere/own.js', outside: true };
    const settled = { ...M.fingerprinted(1700, 'src/a.ts', FP('b')) }; // a settling fingerprint is no row, as before
    for (const m of [M.prompted(0), M.started(100, 'c1', cmd('node build.js'), 'Bash'), { ...M.edited(200, 'e1', out.path, 'created'), target: out }, M.exited(500, 'c1', 'node build.js'), stained(501, 'c1', 'created'), stained(502, 'c1', 'deleted', {}, '/elsewhere/gone.js'), stained(503, 'c1', 'modified', { at_work: ['c9'] }, out.path), settled, M.turnEnded(2000), M.prompted(3000, 't2'), M.tick(9000)]) log.append(m);
    const trail = trailFromSessionFolder(log.dir);
    const rows = trail.turns[0].trail.filter((r) => r.source === 'command-stain');
    assert.deepStrictEqual(rows.map((r) => [r.path, r.change_kind, r.channel, r.call_id, r.at_work]), [[X, 'create', 'disk', 'c1', undefined], ['/elsewhere/gone.js', 'delete', 'disk', 'c1', undefined], [out.path, 'modify', 'disk', 'c1', ['c9']]]);
    const away = { status: 'out_of_scope', scope: 'outside_root' };
    assert.deepStrictEqual(rows.map((r) => r.witnesses), [{ glove: { status: 'saw_nothing' }, sentinel: away }, { glove: { status: 'saw_nothing' }, sentinel: away }, { glove: { status: 'saw' }, sentinel: away }]);
    assert.strictEqual(trail.turns.flatMap((x) => x.trail).filter((r) => r.path === 'src/a.ts').length, 0);
    assert.strictEqual(trail.sentinel_writes, 0, 'not counted as the disk watcher\'s');
    assert.ok(trail.turns[0].edges.some((e) => e.to === X && e.from === 'cmd:node'), 'the command leads to its file');
    assert.ok(renderTrailEntry(rows[0]).includes('made by a command, in a folder no watch covered'), renderTrailEntry(rows[0]));
    assert.ok(renderTrailEntry(rows[1]).includes('removed by a command, in a folder no watch covered'));
    assert.ok(renderTrailEntry(rows[2]).includes('changed while 2 commands ran, in a folder no watch covered'));
  } finally {
    rmrf(base);
  }
});

it('SC8: the report counts these files on their own, never among the edits the Glove or the Sentinel recorded, and names them', () => {
  const { witnessGap } = require('../src/babalawo/report');
  const both = [M.started(20, 'e1', { kind: 'file', path: 'src/a.ts' }), M.disk(40, 'src/a.ts'), M.edited(60, 'e1', 'src/a.ts')];
  const base = witnessGap(replay(both).list);
  const read = { ...M.read(700, 'r1', X), target: { kind: 'file', path: X, outside: true } };
  const inside = { ...stained(503, 'c1', 'modified', {}, 'src/b.ts'), target: { kind: 'file', path: 'src/b.ts' } }; // the project, its Sentinel off
  const gap = witnessGap(replay([...both, ...ran(100, 500, 'c1'), stained(501, 'c1', 'created'), inside, read, ...ran(600, 900, 'c2'), stained(901, 'c2', 'modified', { at_work: ['c3'] }, '/elsewhere/two.js')]).list);
  assert.deepStrictEqual(gap.joint, base.joint, 'the joint figure is the same');
  for (const k of ['changes', 'neither', 'glove_only_outside', 'glove_only_inside', 'both_command']) assert.strictEqual(gap[k], base[k], k);
  assert.strictEqual('by_listing' in base, false);
  assert.strictEqual(gap.by_listing, 3);
  assert.ok(gap.sentence.includes('In folders no watch covered, listing them before and after the agent\'s commands found 3 changed files: src/b.ts, /elsewhere/out.js, /elsewhere/two.js. For 1 of them more than one command was at work, so none is credited.'), gap.sentence);
  assert.ok(gap.sentence.endsWith('In all, 4 file changes on disk.'), gap.sentence);
  const only = witnessGap(replay([...ran(100, 500, 'c1'), stained(501, 'c1', 'created')]).list);
  assert.ok(only.sentence.endsWith('In all, 1 file change on disk.'), only.sentence);
});

runAll();
