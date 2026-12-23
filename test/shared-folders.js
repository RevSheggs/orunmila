// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/shared-folders.js: Protocol 1.3.0, the first of step 2.2's two open questions: two sessions with different projects
 * that work in one folder (a worktree both follow; a folder one's command runs in that is the other's project). They were
 * matched by project folder only, so neither knew of the other. Written before the code (23 Dec 2026), seen red first.
 *
 *   SF1  a change in the shared folder while a peer was active there is credited to no command, and names the peer; one in
 *        the session's own project is credited as before
 *   SF2  a file the agent wrote there and something else changed: the finding names the peer
 *   SF3  what the listings found in a folder a peer works in is credited to no command, and names the peer
 *   SF4  the router: two sessions that follow one worktree are named to each other once, with the folder, and told of the end
 *   SF5  the router: a command that runs in another session's project names the two to each other while it runs
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, ROOT, slash } = require('./helpers');
const { makeLog, M, FP, SID } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');
const { spawnSync } = require('child_process');
const { compile, closed } = require('../src/verify/schema');
const checkMark = compile(closed(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'mark.schema.json'), 'utf8'))));

const WT = '/made/up/wt';
const out = (p) => ({ kind: 'file', path: p, outside: true });
const cmd = (text) => ({ kind: 'command', text });
const peer = (ms, over = {}) => ({ ...M.tick(ms), target: { kind: 'process', name: 'intake' }, says: 'overlapped', detail: { session: 'ses_b', root: '/made/up/other', from: '0', ended: false, shared: [WT], busy: true, ...over } });
const sawAt = (ms, p, before = 'a', after = 'e') => ({ ...M.disk(ms, p), target: out(p), detail: { root: WT, size: 4, fingerprint_before: FP(before), fingerprint: FP(after), lines_added: null, lines_removed: null } });
const stained = (ms, call, p) => ({ ...M.fingerprinted(ms, p, FP('e')), target: out(p), cause_hint: call, detail: { exists: true, size: 4, fingerprint: FP('e'), stained: 'created' } });

/** Quiet window 1,500 ms, lag grace 3,000 ms: a peer counts as at work for one grace after it went idle. The odùs of one hand-built session, by their target's path. */
function odus(marks) {
  const base = tmpDir();
  try {
    const log = makeLog(base, { protocol: true });
    for (const m of [...marks, M.turnEnded(9000), M.tick(30000)]) log.append(m);
    const r = replayFolder(log.dir);
    assert.ok(r.ok, r.words);
    const list = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
    return (p) => list.find((o) => o.target && o.target.kind === 'file' && o.target.path === p);
  } finally {
    rmrf(base);
  }
}
const kinds = (o) => o.conflicts.map((c) => [c.kind, c.sessions]);
const BOTH = [['concurrent_sessions', ['ses_b', SID].sort()]];

it("SF1: a change in the shared folder while the peer was at work is nobody's, and names it; the session's own project, and a peer gone or idle, are as before", () => {
  const run = (note, p = `${WT}/x.js`) => odus([note, M.started(5000, 'c1', cmd('make'), 'Bash'), sawAt(6000, p), M.disk(6100, 'src/own.js'), M.exited(7000, 'c1', 'make')]);
  const shared = run(peer(100));
  assert.deepStrictEqual([shared(`${WT}/x.js`).attribution, kinds(shared(`${WT}/x.js`))], ['unexplained', BOTH]);
  assert.deepStrictEqual([shared('src/own.js').cause, kinds(shared('src/own.js'))], [{ kind: 'agent_command', ref: 'c1' }, []]);
  for (const note of [peer(100, { shared: undefined }), peer(100, { busy: false }), peer(100, { ended: true, to: '1' }), peer(100, { shared: ['/made/up/w'] })]) {
    assert.deepStrictEqual(run(note)(`${WT}/x.js`).cause, { kind: 'agent_command', ref: 'c1' }, JSON.stringify(note.detail));
  }
  const left = odus([peer(100), peer(1000, { shared: undefined }), M.started(5000, 'c1', cmd('make'), 'Bash'), sawAt(6000, `${WT}/x.js`), M.exited(7000, 'c1', 'make')]);
  assert.deepStrictEqual(left(`${WT}/x.js`).cause, { kind: 'agent_command', ref: 'c1' }, 'a peer at work that shares the folder no longer');
  assert.deepStrictEqual(kinds(run(peer(100, { shared: undefined, root: WT }))(`${WT}/x.js`)), BOTH, "the folder is the peer's own project");
});

it('SF2: a file the agent wrote there, then found changed: the finding names the peer', () => {
  const p = `${WT}/x.js`;
  const by = odus([peer(100), M.started(1000, 'e1', out(p)), { ...M.edited(1100, 'e1', p), target: out(p) }, sawAt(1200, p, 'b', 'e')]);
  const c = by(p).conflicts.find((x) => x.kind === 'fingerprint_mismatch');
  assert.deepStrictEqual(c.sessions, ['ses_b', SID].sort());
});

it('SF3: a file the listings found in a folder the peer works in is credited to no command, and names the peer', () => {
  const p = `${WT}/x.js`;
  const run = (...note) => odus([...note, M.started(5000, 'c1', cmd('make'), 'Bash'), M.exited(8900, 'c1', 'make'), stained(8901, 'c1', p)])(p);
  assert.deepStrictEqual([run(peer(100)).attribution, kinds(run(peer(100)))], ['unexplained', BOTH]);
  assert.deepStrictEqual(run(peer(100, { busy: false })).cause, { kind: 'agent_command', ref: 'c1' });
  assert.deepStrictEqual(run().cause, { kind: 'agent_command', ref: 'c1' });
  // At work when the command began, idle by the time it ended: it may still have made it.
  assert.strictEqual(run(peer(100), peer(5500, { busy: false })).attribution, 'unexplained');
});

/** Two projects in one folder, the first a git repository with a worktree beside it; an intake with its live engine. */
function setup() {
  const base = fs.realpathSync.native(tmpDir());
  const [a, b, wt] = ['a', 'b', 'wt'].map((x) => path.join(base, x));
  for (const d of [a, b]) {
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'f.js'), 'f\n');
  }
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: a, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  git('init', '-q');
  git('add', 'f.js');
  git('commit', '-q', '--no-verify', '-m', 'base');
  git('worktree', 'add', '-q', wt);
  const home = path.join(base, 'home');
  const t = { base, a, b, wt, n: 0 };
  t.router = createRouter({ home, outsideHome: path.join(base, 'userhome'), clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, followWorktrees: true, commandStain: true, baseline: true, peerBusy: true });
  const send = (sid, cwd, body) => t.router.payload({ session_id: sid, transcript_path: path.join(base, 'none.jsonl'), cwd, ...body }, { channel: 'command' });
  t.prompt = (sid, cwd) => send(sid, cwd, { hook_event_name: 'UserPromptSubmit', prompt: 'go' });
  t.begin = (sid, cwd, text) => {
    const c = { tool_name: 'Bash', tool_input: { command: text }, tool_use_id: `c${++t.n}` };
    send(sid, cwd, { hook_event_name: 'PreToolUse', ...c });
    return () => send(sid, cwd, { hook_event_name: 'PostToolUse', ...c, tool_response: { stdout: '', stderr: '', interrupted: false } });
  };
  t.run = (sid, cwd, text) => t.begin(sid, cwd, text)();
  t.end = (sid, cwd) => send(sid, cwd, { hook_event_name: 'SessionEnd', reason: 'other' });
  t.marks = (sid) => checkLog(path.join(home, 'sessions', sid), 'raw').records.map((r) => r.rec).slice(1);
  t.notes = (sid) => t.marks(sid).filter((m) => m.says === 'overlapped').map((m) => [m.detail.session, slash(m.detail.root) === slash(a) ? 'a' : 'b', (m.detail.shared || []).map((x) => path.basename(x)), m.detail.ended]);
  t.done = () => {
    try {
      t.router.stop('test');
    } finally {
      rmrf(base);
    }
  };
  return t;
}

it('SF4: two sessions with different projects that follow one worktree are named to each other, once, with the folder, and told when the other ends', () => {
  const t = setup();
  try {
    t.prompt('ses_1', t.a);
    t.prompt('ses_2', t.b);
    t.run('ses_1', t.a, `cd "${t.wt}" && ls`);
    assert.deepStrictEqual([t.notes('ses_1'), t.notes('ses_2')], [[], []], 'one alone there');
    t.run('ses_2', t.b, `cd "${t.wt}" && ls`);
    t.run('ses_2', t.b, `cd "${t.wt}" && ls`);
    t.run('ses_1', t.a, `cd "${t.wt}" && ls`);
    assert.deepStrictEqual([t.notes('ses_1'), t.notes('ses_2')], [[['ses_2', 'b', ['wt'], false]], [['ses_1', 'a', ['wt'], false]]]);
    for (const m of t.marks('ses_1').filter((x) => x.says === 'overlapped')) assert.deepStrictEqual(checkMark(m), []);
    t.end('ses_2', t.b);
    assert.deepStrictEqual(t.notes('ses_1').pop(), ['ses_2', 'b', ['wt'], true]);
  } finally {
    t.done();
  }
});

it("SF5: a command that runs in another session's project names the two to each other while it runs, whichever began first, and no longer", () => {
  for (const first of [true, false]) {
    const t = setup();
    try {
      if (first) t.prompt('ses_2', t.b);
      t.prompt('ses_1', t.a);
      const done = t.begin('ses_1', t.a, `cd "${t.b}" && make`);
      if (!first) t.prompt('ses_2', t.b);
      const [one, two] = [['ses_2', 'b', ['b'], false], ['ses_1', 'a', ['b'], false]];
      assert.deepStrictEqual([t.notes('ses_1').pop(), t.notes('ses_2').pop()], [one, two], `${first}`);
      done();
      assert.deepStrictEqual([t.notes('ses_1').pop(), t.notes('ses_2').pop()], [['ses_2', 'b', [], false], ['ses_1', 'a', [], false]]);
      const n = t.notes('ses_2').length;
      t.run('ses_1', t.a, 'ls');
      t.prompt('ses_1', t.a);
      assert.strictEqual(t.notes('ses_2').length, n, 'no more news of it');
    } finally {
      t.done();
    }
  }
});

runAll('shared-folders');
