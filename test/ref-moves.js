// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/ref-moves.js: Protocol 1.3.0, step 2.4's other half: the git moves the ref stain records are read back. Written
 * before the code (23 Dec 2026) and seen red first.
 *
 *   RM1  a move made while one command ran is explained by that command, a record of its own
 *   RM2  more than one command at work, none, a move git did not log, or another session active: never credited
 *   RM3  no verdict of its own, no count among the files changed; a session from before 1.3.0 replays as it did
 *   RM4  the trail, the page, and a page made to be shared
 *   RM5  the router names the commands at work in the second git gives a move
 *
 *   RM6  a time git cannot have made the move at is not gone by
 *   RM7  a session in another worktree of the repository, at work then, is named and the move not credited
 *
 * RM1 to RM4: hand-built logs, labelled so (brief line 761). RM5 to RM7: the router, real git.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, ROOT } = require('./helpers');
const { spawnSync } = require('child_process');
const { makeLog, M, SID, as } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');
const { compile } = require('../src/verify/schema');

const schemaOf = (f) => compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', f), 'utf8')));
const checkOdu = schemaOf('odu.schema.json');
const checkMark = schemaOf('mark.schema.json');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const cmd = (text) => ({ kind: 'command', text });
const move = (ms, atWork, over = {}, ref = '.git/HEAD') => ({ ...M.tick(ms), source: 'git', target: { kind: 'file', path: ref }, says: 'modified', detail: { reflog: { from: A, to: B, message: 'commit: two', ...over }, ...(atWork ? { at_work: atWork } : {}) } });
const ran = (from, to, call) => [M.started(from, call, cmd('git commit -am two'), 'Bash'), M.exited(to, call, 'git commit -am two')];

function replay(marks, { config = { protocol: true }, peer = null } = {}) {
  const base = tmpDir();
  try {
    const log = makeLog(base, config);
    for (const m of [M.prompted(0), ...marks, M.turnEnded(9000), M.tick(20000)]) log.append(m);
    if (peer) {
      const b = makeLog(base, config, { sessionId: 'ses_b', root: log.root });
      for (const m of peer) b.append(as('ses_b', m));
    }
    const r = replayFolder(log.dir);
    assert.strictEqual(r.ok, true, r.words);
    const list = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
    for (const o of list) assert.deepStrictEqual(checkOdu(o), [], JSON.stringify(o));
    return { list, verdicts: r.verdict.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
  } finally {
    rmrf(base);
  }
}
const moves = (r) => r.list.filter((o) => o.target && String(o.target.path).startsWith('.git/'));
const short = (o) => [o.target.path, o.action, o.attribution, o.cause, o.confidence, (o.not_credited || []).map((x) => x.ref)];

it('RM1: a move made while one command ran is explained by it; two moves of one ref are two records', () => {
  const got = moves(replay([...ran(100, 500, 'c1'), move(501, ['c1']), ...ran(600, 700, 'c2'), move(701, ['c2'], { from: B, to: A, message: 'reset: moving to HEAD~1' })]));
  assert.deepStrictEqual(got.map(short), [['.git/HEAD', 'modified', 'explained', { kind: 'agent_command', ref: 'c1' }, 'medium', []], ['.git/HEAD', 'modified', 'explained', { kind: 'agent_command', ref: 'c2' }, 'medium', []]]);
  assert.deepStrictEqual(got[0].witness_status.git.status, 'saw');
  assert.deepStrictEqual([got[0].witness_status.sentinel.status, got[0].witness_status.sentinel.scope], ['out_of_scope', 'not_a_disk_event']);
});

it('RM2: with more commands at work, none, no time from git, or another session active, no command is credited; those at work are named', () => {
  const one = (marks, o) => short(moves(replay(marks, o))[0]).slice(2);
  assert.deepStrictEqual(one([...ran(100, 500, 'c1'), move(501, ['c1', 'c2'])]), ['unexplained', null, 'high', ['c1', 'c2']]);
  assert.deepStrictEqual(one([move(501, null)]), ['unexplained', null, 'high', []]);
  assert.deepStrictEqual(one([...ran(100, 500, 'c1'), move(501, ['c1'], { unlogged: true, message: '' })]), ['unexplained', null, 'high', ['c1']]);
  assert.deepStrictEqual(one([...ran(100, 500, 'c1'), move(501, ['c1'], { untimed: true })]), ['unexplained', null, 'high', ['c1']]);
  const mcp = { kind: 'tool', name: 'mcp__git__commit' };
  assert.deepStrictEqual(one([M.started(100, 'c9', mcp, 'mcp__git__commit'), move(501, ['c9'])]), ['unexplained', null, 'high', ['c9']]);
  const other = move(501, ['c1']);
  assert.deepStrictEqual(one([...ran(100, 500, 'c1'), { ...other, detail: { ...other.detail, sessions: ['ses_b'] } }]), ['unexplained', null, 'high', ['c1']]);
  assert.deepStrictEqual(one([...ran(100, 500, 'c1'), move(501, ['c1'])], { peer: [M.prompted(10), M.tick(20000)] }), ['unexplained', null, 'high', ['c1']]);
});

it('RM3: a move gets no verdict of its own and is counted apart from the files changed; with no Protocol in the header it makes no record, as before', () => {
  const { witnessGap } = require('../src/babalawo/report');
  const marks = [...ran(100, 500, 'c1'), move(501, ['c1']), move(700, null, {}, '.git/refs/heads/x')];
  const r = replay(marks);
  for (const o of moves(r)) assert.strictEqual(r.verdicts.find((v) => v.odu_id === o.odu_id).verdict, 'clean');
  const gap = witnessGap(r.list);
  assert.deepStrictEqual([gap.changes, gap.joint.inside, gap.joint.unexplained, gap.ref_moves], [0, 0, [], 2]);
  assert.strictEqual(gap.sentence, "What changed on disk: neither witness recorded a change to a file in this session. Git's own record holds 2 moves of a branch, HEAD, a tag or the like; 1 of them while one of the agent's commands ran, and no command is credited with the other 1.");
  assert.strictEqual('ref_moves' in witnessGap(replay(ran(100, 500, 'c1')).list), false);
  assert.deepStrictEqual(moves(replay(marks, { config: {} })), []);
});

it("RM4: the trail has a row for each move, in its command's turn or the turn it fell in; the page gives git's words; a shared page masks them", () => {
  const { trailFromSessionFolder } = require('../src/trail/from-marks');
  const { renderTrailEntry } = require('../src/render/html');
  const { redactTrail } = require('../src/render/redact');
  const base = tmpDir();
  try {
    const log = makeLog(base, { protocol: true });
    for (const m of [M.prompted(0), ...ran(100, 500, 'c1'), M.turnEnded(600), M.prompted(3000, 't2'), move(3100, ['c1']), move(3200, null, { message: 'checkout: secret-name' }, '.git/refs/heads/x'), M.turnEnded(4000, 't2')]) log.append(m);
    const trail = trailFromSessionFolder(log.dir);
    const rows = trail.turns.map((t) => t.trail.filter((r) => r.type === 'ref_move'));
    assert.deepStrictEqual(rows.map((x) => x.map((r) => [r.path, r.source, r.channel, r.reflog.message, r.at_work])), [[['.git/HEAD', 'git', 'disk', 'commit: two', ['c1']]], [['.git/refs/heads/x', 'git', 'disk', 'checkout: secret-name', undefined]]]);
    assert.deepStrictEqual(rows[0][0].witnesses, { glove: { status: 'saw_nothing' }, sentinel: { status: 'out_of_scope', scope: 'not_a_disk_event' }, git: { status: 'saw' } });
    assert.strictEqual(trail.sentinel_writes, 0);
    assert.ok(renderTrailEntry(rows[0][0]).includes('git moved it from aaaaaaa to bbbbbbb: commit: two'), renderTrailEntry(rows[0][0]));
    const R = { path: (p) => p, text: (x) => String(x).split('secret-name').join('MASKED'), redactList: [] };
    assert.ok(!JSON.stringify(redactTrail(trail, R)).includes('secret-name'));
  } finally {
    rmrf(base);
  }
});

const kindsOf = {}; // the kinds masked in the last move read

/** The router over a real repository, its clock and git's moved together by later(). */
function bench(fn, { env = null } = {}) {
  const { createRouter } = require('../src/opon/intake/router');
  const { checkLog } = require('../src/verify/session');
  const { nowMono } = require('../src/opon/intake/mono');
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(root);
  if (env) {
    fs.writeFileSync(path.join(root, '.env'), env);
    fs.mkdirSync(path.join(root, '.orunmila'));
    fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'project bluebird/\nBluebird Launch Plan\n');
  }
  let shift = 0;
  const git = (cwd, args, back = 0) => {
    const when = `${Math.floor((Date.now() + shift) / 1000) - back} +0000`;
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'base']);
  fs.mkdirSync(path.join(base, 'userhome'));
  const router = createRouter({ home: path.join(base, 'home'), outsideHome: path.join(base, 'userhome'), clock: () => ({ mono: String(BigInt(nowMono()) + BigInt(shift) * 1000000n), wall: new Date(Date.now() + shift).toISOString() }), checkSender: () => true, codeRoot: path.join(ROOT, 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, refStain: true, protocol: true });
  const session = (id, cwd) => {
    const common = { session_id: id, transcript_path: path.join(base, 'none.jsonl'), cwd };
    const send = (p) => router.payload({ ...common, ...p }, { channel: 'command' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'go' });
    const call = (ev, extra = {}) => (call_) => send({ tool_name: 'Bash', tool_input: { command: 'x' }, tool_use_id: call_, hook_event_name: ev, ...extra });
    return {
      begin: call('PreToolUse'),
      tool: (ev, id_) => call(ev, { tool_name: 'mcp__x__y', tool_input: {}, ...(ev === 'PostToolUse' ? { tool_response: {} } : {}) })(id_),
      end: call('PostToolUse', { tool_response: { stdout: '', stderr: '', interrupted: false } }),
      moves: () => {
        const got = checkLog(path.join(base, 'home', 'sessions', id), 'raw').records.map((r) => r.rec).filter((m) => m.source === 'git' && m.detail.reflog);
        for (const m of got) assert.deepStrictEqual(checkMark(m), [], JSON.stringify(m));
        kindsOf.last = got.length ? got[got.length - 1].detail.redactions : undefined;
        return got.map((m) => [m.detail.reflog.message, m.detail.at_work, m.detail.reflog.untimed, m.detail.sessions]);
      },
    };
  };
  try {
    fn({ base, root, git, session, commit: (m, cwd = root, back = 0) => git(cwd, ['commit', '-q', '--allow-empty', '-m', m], back), later: () => (shift += 10000) });
  } finally {
    router.stop('test');
    rmrf(base);
  }
}

it('RM5: the router names on each move the commands running in the second git gives it, whichever command its reading came after', () => bench(({ root, session, commit, later }) => {
  const s = session(SID, root);
  s.begin('c1'); later(); commit('one'); later(); s.end('c1');
  later(); commit('by hand'); later(); // no command runs: read at c2's end
  s.begin('c2'); later(); s.begin('c3'); later(); commit('either'); later(); s.end('c3'); later(); s.end('c2');
  // An MCP tool's end reads no reflog, so its own end time is what keeps it off a later move.
  later(); s.begin('c4'); later(); s.tool('PreToolUse', 'm1'); later(); s.tool('PostToolUse', 'm1'); later(); commit('after the tool'); later(); s.end('c4');
  assert.deepStrictEqual(s.moves(), [['commit: one', ['c1'], undefined, undefined], ['commit: by hand', undefined, undefined, undefined], ['commit: either', ['c2', 'c3'], undefined, undefined], ['commit: after the tool', ['c4'], undefined, undefined]]);
}));

it('RM6: a move whose time git was given by hand names every command at work since the last read, and says its time is not gone by', () => bench(({ root, session, commit, later }) => {
  const s = session(SID, root);
  later(); s.begin('c1'); later(); commit('old date', root, 86400); later(); s.end('c1');
  later(); s.begin('c2'); later(); commit('date ahead', root, -86400); later(); s.end('c2');
  assert.deepStrictEqual(s.moves(), [['commit: old date', ['c1'], true, undefined], ['commit: date ahead', ['c2'], true, undefined]]);
}));

it("RM7: a branch two worktrees share: a session in the other one, with a command at work then, is named; one idle is not, and its checkout's HEAD is its own", () => bench(({ base, root, git, session, commit, later }) => {
  const other = path.join(base, 'other');
  git(root, ['branch', 'shared']);
  git(root, ['worktree', 'add', '-q', '-b', 'side', other]);
  const a = session(SID, root);
  const b = session('ses_b', other);
  later(); a.begin('a1'); later(); git(root, ['branch', '-f', 'shared', 'HEAD~0']); commit('alone'); later(); a.end('a1');
  later(); b.begin('b1'); later(); a.begin('a2'); later(); commit('head is mine'); git(root, ['branch', '-f', 'shared', 'main']); later(); a.end('a2'); later(); b.end('b1');
  const got = a.moves();
  const of = (words) => got.filter(([m]) => m === words).map((x) => x.slice(1));
  assert.deepStrictEqual(of('commit: alone'), [[['a1'], undefined, undefined]]);
  assert.deepStrictEqual(of('commit: head is mine'), [[['a2'], undefined, undefined]]);
  assert.deepStrictEqual(of('branch: Reset to main'), [[['a2'], undefined, ['ses_b']]], JSON.stringify(got));
}));

it("RM8: git's words are masked with the project's own secrets before they are cut, and cut between two words: no part of a secret, a listed name or a character is left at the cut", () => bench(({ root, session, commit, later }) => {
  const s = session(SID, root);
  const subject = (n, tail) => `${'x'.repeat(n - 'commit: '.length - 1)} ${tail}`;
  const said = (tail) => {
    later(); s.begin('c'); later(); commit(subject(185, tail)); later(); s.end('c');
    return s.moves().pop()[0];
  };
  const head = `commit: ${subject(185, '')}`.trimEnd();
  assert.strictEqual(said('correct-horse-battery staple'), `${head} …`);
  assert.strictEqual(said('/Users/jane/secretproj/file'), `${head} …`);
  assert.strictEqual(said('fourteen-chars \u{1F600} more'), `${head} …`);
  assert.strictEqual(said(`fourteen-chars${'\u{1F600}'.repeat(9)}`), `${head} …`, 'and the move is still recorded');
  assert.strictEqual(said('stable lamp orchid'), `${head} …`, 'a secret with spaces in it, cut before it is masked, would be left in part');
  assert.strictEqual(said('Project Bluebird launch'), `${head} …`, 'a listed name with a space in it is not left in part');
  // Wherever the cut falls beside or inside a listed name, it is left whole or not at all.
  for (let n = 165; n <= 195; n++) {
    later(); s.begin('e'); later(); commit(subject(n, 'at Project Bluebird Launch Plan now')); later(); s.end('e');
    const got = s.moves().pop()[0];
    assert.ok(got.length <= 200 && /^commit: x+(?: at(?: Project Bluebird(?: Launch Plan(?: now)?)?)?)?(?: …)?$/.test(got) && !/Bluebird(?: Launch)? …$/.test(got), `${n}: ${got.slice(150)}`);
  }
  later(); s.begin('d'); later(); commit('uses correct-horse-battery'); later(); s.end('d');
  assert.strictEqual(s.moves().pop()[0], 'commit: uses [REDACTED:env_value]');
  assert.deepStrictEqual(kindsOf.last, ['env_value']);
}, { env: 'PASSPHRASE=correct-horse-battery\nSECOND_PASSPHRASE="stable lamp orchid"\n' }));

it('RM9: where the folder the program was started in is gone, the forms of the home folder are still found, so what they and the redaction list hide stays hidden', () => {
  const at = require.resolve('../src/render/redact');
  const held = require.cache[at];
  delete require.cache[at]; // the forms are kept once found: a fresh copy looks again
  const { cwd } = process;
  process.cwd = () => { throw Object.assign(new Error('ENOENT: uv_cwd'), { code: 'ENOENT' }); };
  const home = fs.realpathSync.native(tmpDir());
  try {
    assert.ok(require('../src/render/redact').homeForms(home).includes(home));
  } finally {
    process.cwd = cwd;
    require.cache[at] = held;
    fs.rmdirSync(home);
  }
});

runAll();
