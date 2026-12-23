// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/worktree-stain.js: Protocol 1.3.0, step 2.2, "worktree stain" (research/protocol-plan-2026-12-16/
 * slice-2.2-plan.md). Written before the code (18 Dec) and seen red first.
 *
 * WT1-WT3, F9 (the plan's "Fixed first"): a folder followed only after the agent's write to it (the follow starts at the
 * write's PostToolUse, and its first walk takes the file as it is after the write) can have a later change of the same
 * file join the write's group within the quiet window, and the Sentinel's sighting of that later change was credited as
 * the write's witness. The rows say when the follow began; a group that began before it has no Sentinel witness there.
 * WT4, WT5: two engine readings following makes common (a followed tree past its budget; an exclusion read on a followed
 * tree's own path).
 * WT6-WT9: the reader of git's own worktree files and its guards. WT19 (OWE1): inside a worktree the Sentinel followed,
 * /tmp is not scratch to the matcher. WT13, WT23: the switch, on by default, and the launch agent's copy of it.
 *
 * Hand-built session logs (test/helpers-opon.js), made-up paths only; no session data. Every path here is POSIX-style
 * text the engine reads the same way on Windows, Linux and macOS.
 */

const { assert, it, runAll, tmpDir, rmrf } = require('./helpers');
const { makeLog, M, FP } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');

const row = (ms, root, as, watchers = 1, says = 'started') => ({ ...M.watchStarted(ms, root, watchers), says, detail: { root, watched_as: as, watchers, beat_ms: 60000 } });
const outside = (file) => ({ kind: 'file', path: file, outside: true });
const writeOut = (ms, call, file) => [M.started(ms, call, outside(file)), { ...M.edited(ms + 10, call, file), target: outside(file) }];
const sawOut = (ms, file, root) => ({ ...M.disk(ms, file, 'modified', { root, fingerprint_before: FP('b') }), target: outside(file) });

/** The Sentinel's reading of each odù's target, after a replay of the session folder. */
function sentinelOf(dir) {
  const r = replayFolder(dir);
  assert.strictEqual(r.ok, true, r.words);
  const odus = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
  return (p) => {
    const o = odus.find((x) => x.target && x.target.path === p);
    assert.ok(o, `an odù for ${p}`);
    return [o.witness_status.sentinel.status, o.witness_status.sentinel.scope];
  };
}

/** deepStrictEqual that says what it got. */
function same(got, want, why = '') {
  assert.deepStrictEqual(got, want, `${why ? why + ': ' : ''}got ${JSON.stringify(got)}`);
}

it("WT1 (F9): a later change seen in a folder followed only after the agent's write is not that write's witness", () => {
  const base = tmpDir();
  try {
    const s = makeLog(base, {});
    s.append(M.prompted(0));
    for (const m of writeOut(100, 'e1', '/made/up/notes/a.md')) s.append(m);
    s.append(row(200, '/made/up/notes', 'followed'));
    s.append(sawOut(900, '/made/up/notes/a.md', '/made/up/notes')); // inside the quiet window: it joins the write's group
    s.append(M.turnEnded(2000));
    s.append(M.tick(30000));
    same(sentinelOf(s.dir)('/made/up/notes/a.md'), ['out_of_scope', 'outside_root']);
  } finally {
    rmrf(base);
  }
});

it('WT2 (F9 holds no more than it should): a write after the follow began, and its Sentinel mark, is seen; so is a folder the rows never name', () => {
  const base = tmpDir();
  try {
    const s = makeLog(base, {});
    s.append(M.prompted(0));
    s.append(row(200, '/made/up/notes', 'followed'));
    for (const m of writeOut(300, 'e1', '/made/up/notes/b.md')) s.append(m);
    s.append(sawOut(320, '/made/up/notes/b.md', '/made/up/notes'));
    // A record from before the watch rows (no row names its folder): its Sentinel mark is read as it always was.
    for (const m of writeOut(400, 'e2', '/made/up/old/c.md')) s.append(m);
    s.append(sawOut(420, '/made/up/old/c.md', '/made/up/old'));
    s.append(M.turnEnded(2000));
    s.append(M.tick(30000));
    const ws = sentinelOf(s.dir);
    same(ws('/made/up/notes/b.md'), ['saw', undefined]);
    same(ws('/made/up/old/c.md'), ['saw', undefined], 'no row names the folder: unchanged');
  } finally {
    rmrf(base);
  }
});

it('WT3 (F9, inside the project): a later change seen in a folder skipped by design, followed after the write, is not its witness', () => {
  const base = tmpDir();
  try {
    const s = makeLog(base, { exclusions: ['dist'] });
    const { isIgnored } = require('../src/capture/fs-sentinel/ignore');
    assert.strictEqual(isIgnored('dist/a.js', ['dist']), true, 'the test reads dist as skipped by design');
    s.append(M.prompted(0));
    s.append(M.started(100, 'e1', { kind: 'file', path: 'dist/a.js' }));
    s.append(M.edited(110, 'e1', 'dist/a.js'));
    s.append(row(200, `${s.root.replace(/\\/g, '/')}/dist`, 'followed'));
    s.append(M.disk(900, 'dist/a.js', 'modified', { fingerprint_before: FP('b') }));
    s.append(M.turnEnded(2000));
    s.append(M.tick(30000));
    same(sentinelOf(s.dir)('dist/a.js'), ['out_of_scope', 'excluded']);
  } finally {
    rmrf(base);
  }
});

it("WT4: a followed tree whose rows say the watch held no folder (past its budget) reads the Sentinel down there, not 'saw nothing'", () => {
  const base = tmpDir();
  try {
    const s = makeLog(base, {});
    s.append(M.prompted(0));
    s.append(row(200, '/made/up/mem', 'memory', 5));
    s.append(row(300, '/made/up/mem', 'memory', 0, 'tick'));
    for (const m of writeOut(400, 'e1', '/made/up/mem/a.md')) s.append(m);
    s.append(M.turnEnded(2000));
    s.append(M.tick(30000));
    same(sentinelOf(s.dir)('/made/up/mem/a.md'), ['down', undefined]);
  } finally {
    rmrf(base);
  }
});

it("WT5: a followed tree is judged for exclusions by the path inside it, so a tree under a folder named like a skipped one (build) is watched", () => {
  const base = tmpDir();
  try {
    const s = makeLog(base, { exclusions: ['build', 'node_modules'] });
    s.append(M.prompted(0));
    s.append(row(50, '/made/up/build/wt', 'memory'));
    for (const m of writeOut(400, 'e1', '/made/up/build/wt/src/a.js')) s.append(m);
    for (const m of writeOut(500, 'e2', '/made/up/build/wt/node_modules/x/i.js')) s.append(m);
    s.append(M.turnEnded(2000));
    s.append(M.tick(30000));
    const ws = sentinelOf(s.dir);
    same(ws('/made/up/build/wt/src/a.js'), ['saw_nothing', undefined], 'build is above the tree, not in it');
    same(ws('/made/up/build/wt/node_modules/x/i.js'), ['out_of_scope', 'excluded'], 'skipped inside the tree');
  } finally {
    rmrf(base);
  }
});

// ---- The reader of git's own worktree files (plan, "What the slice builds" 3 and 5): no git program is started. ----
// WT6, WT7 write made-up layouts to a temporary folder (the files git keeps, written by the test); WT8 feeds Windows
// forms through a reader of its own, so it runs alike on every OS.

const fs = require('fs');
const path = require('path');

function layout(base, files) {
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(base, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (text !== null) fs.writeFileSync(p, text);
  }
}

it("WT6: the worktree list keeps an entry only when its folder's .git names it back; a folder gone is gone; a long or two-line gitdir is not read", () => {
  const { listWorktrees } = require('../src/opon/intake/worktrees');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const common = path.join(base, 'repo', '.git');
    const admin = (n) => path.join(common, 'worktrees', n);
    layout(base, {
      'repo/.git/HEAD': 'ref: refs/heads/main\n',
      'repo/.git/worktrees/a/gitdir': `${path.join(base, 'wt-a', '.git')}\n`,
      'wt-a/.git': `gitdir: ${admin('a')}\n`,
      'repo/.git/worktrees/b/gitdir': `${path.join(base, 'wt-b', '.git')}\n`, // its folder is gone
      'repo/.git/worktrees/c/gitdir': `${path.join(base, 'wt-c', '.git')}\n`,
      'wt-c/.git': `gitdir: ${admin('a')}\n`, // names another entry
      'repo/.git/worktrees/d/gitdir': `${path.join(base, 'wt-d', '.git')}${' '.repeat(5000)}\n`,
      'wt-d/.git': `gitdir: ${admin('d')}\n`,
      'repo/.git/worktrees/e/gitdir': `${path.join(base, 'wt-e', '.git')}\n${path.join(base, 'wt-a', '.git')}\n`,
      'wt-e/.git': `gitdir: ${admin('e')}\n`,
      // git's relative form (worktree.useRelativePaths): each side relative to the file's own folder.
      'repo/.git/worktrees/f/gitdir': `${path.relative(admin('f'), path.join(base, 'wt-f', '.git'))}\n`,
      'wt-f/.git': `gitdir: ${path.relative(path.join(base, 'wt-f'), admin('f'))}\n`,
    });
    const got = listWorktrees(common);
    same(got, [
      { name: 'a', folder: path.join(base, 'wt-a'), state: 'live' },
      { name: 'b', folder: path.join(base, 'wt-b'), state: 'gone' },
      { name: 'f', folder: path.join(base, 'wt-f'), state: 'live' },
    ]);
  } finally {
    rmrf(base);
  }
});

it("WT7: a folder's repository is found by walking up to its .git: a folder; a linked worktree's file through commondir; none; never at or above home", () => {
  const { commonDirOf } = require('../src/opon/intake/worktrees');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const common = path.join(base, 'home', 'repo', '.git');
    layout(base, {
      'home/repo/.git/HEAD': 'ref: refs/heads/main\n',
      'home/repo/sub/deeper/x.js': '',
      'home/repo/.git/worktrees/a/commondir': '../..\n',
      'home/repo/.git/worktrees/a/gitdir': `${path.join(base, 'home', 'wt-a', '.git')}\n`,
      'home/wt-a/.git': `gitdir: ${path.join(common, 'worktrees', 'a')}\n`,
      'home/wt-a/src/y.js': '',
      'home/plain/x/z.js': '',
      'home/.git/HEAD': 'ref: refs/heads/main\n', // a repository at home itself is never read
    });
    const home = path.join(base, 'home');
    same(commonDirOf(path.join(home, 'repo', 'sub', 'deeper'), { home }), { common, top: path.join(home, 'repo') });
    same(commonDirOf(path.join(home, 'wt-a', 'src'), { home }), { common, top: path.join(home, 'wt-a') });
    same(commonDirOf(path.join(home, 'plain', 'x'), { home }), null, 'no repository below home');
    same(commonDirOf(home, { home }), null, 'home itself');
  } finally {
    rmrf(base);
  }
});

it('WT8: Windows forms (a drive letter, either slash, another case) are read as Windows paths on every OS; case folds only where the session folds', () => {
  const { listWorktrees } = require('../src/opon/intake/worktrees');
  const W = path.win32;
  const files = new Map([
    ['c:\\users\\me\\repo\\.git\\worktrees\\x\\gitdir', 'C:/Users/me/AppData/Local/Temp/x/.git\n'],
    ['c:\\users\\me\\appdata\\local\\temp\\x\\.git', 'gitdir: c:/users/me/repo/.git/worktrees/x\n'],
  ]);
  const dirs = new Map([
    ['c:\\users\\me\\repo\\.git\\worktrees', ['x']],
    ['c:\\users\\me\\appdata\\local\\temp\\x', []],
  ]);
  const k = (p) => W.normalize(p).toLowerCase(); // NTFS as Windows has it by default: case ignored
  const io = {
    read: (p, max) => (files.has(k(p)) && files.get(k(p)).length <= max ? files.get(k(p)) : null),
    list: (p) => dirs.get(k(p)) || null,
    kind: (p) => (files.has(k(p)) ? 'file' : dirs.has(k(p)) ? 'dir' : null),
    real: (p) => (files.has(k(p)) || dirs.has(k(p)) ? W.normalize(p) : null),
  };
  same(listWorktrees('C:\\Users\\me\\repo\\.git', { io, caseFolds: true }), [{ name: 'x', folder: 'C:\\Users\\me\\AppData\\Local\\Temp\\x', state: 'live' }]);
  same(listWorktrees('C:\\Users\\me\\repo\\.git', { io, caseFolds: false }), [], 'the back-pointer differs in case: not the same entry where case counts');
});

// N7 (Fable's check of the 2.1 fix round): the reader's cap on entries was held by no test.
it('WT24: a repository with more than 1,000 worktree entries is read for its first 1,000 by name, no more', () => {
  const { listWorktrees, MAX_ENTRIES } = require('../src/opon/intake/worktrees');
  const P = path.posix;
  const common = '/made/up/repo/.git';
  const names = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => `e${String(i).padStart(4, '0')}`);
  const folder = (n) => P.join('/made/up/wt', n);
  const io = {
    read: (p) => {
      const n = P.basename(P.dirname(p));
      if (p.endsWith('/gitdir')) return `${folder(n)}/.git\n`;
      if (p.endsWith('/.git')) return `gitdir: ${P.join(common, 'worktrees', P.basename(P.dirname(p)))}\n`;
      return null;
    },
    list: (p) => (p === P.join(common, 'worktrees') ? [...names].reverse() : null),
    kind: (p) => (p.startsWith('/made/up/wt/') && !p.endsWith('.git') ? 'dir' : null),
    real: () => null,
  };
  const got = listWorktrees(common, { io });
  same([got.length, got[0].name, got[got.length - 1].name], [MAX_ENTRIES, 'e0000', 'e0999'], 'sorted by name, the first 1,000');
});

it("WT9: a worktree is followed only past every guard: step 1.1's refusals and the router's too broad, named; not inside the project (unless skipped by design) nor inside a followed tree", () => {
  const { followVerdict } = require('../src/opon/intake/worktrees');
  const { refusedRoot } = require('../src/opon/intake/root-guard');
  const { tooBroad } = require('../src/opon/intake/router');
  const P = path.posix;
  const home = '/made/up/home/me';
  const project = P.join(home, 'project');
  const ctx = {
    project,
    followed: [P.join(home, 'wt-big')],
    exclusions: ['node_modules', 'dist'],
    refused: (d) => refusedRoot(d, { home, tmp: [], orunmilaHome: P.join(home, '.orunmila'), platform: 'linux', caseInsensitive: false }),
    tooBroad: (d) => tooBroad(d, { root: project, home, caseInsensitive: false }),
    style: P,
  };
  const why = (d) => {
    const v = followVerdict(d, ctx);
    return v.follow ? 'follow' : v.why + (v.refusal ? `:${v.refusal.why}` : '');
  };
  same(why('/'), 'refused:root');
  same(why(home), 'refused:home');
  same(why('/made/up'), 'refused:above_home');
  same(why('/tmp'), 'refused:temp');
  same(why('/private/tmp'), 'refused:temp');
  same(why(P.join(home, '.orunmila')), 'refused:records');
  same(why('/usr'), 'refused:system');
  same(why(P.join(home, 'project')), 'too_broad', 'the project itself');
  same(why(P.join(project, 'sub', 'wt')), 'inside_project');
  same(why(P.join(project, 'dist', 'wt')), 'follow', 'inside the project, under a folder skipped by design');
  same(why(P.join(home, 'wt-big', 'nested')), 'inside_followed');
  same(why('/tmp/claude/scratchpad/rc'), 'follow', 'a worktree inside the temp folder');
});

// ---- OWE1 (plan, "What the slice builds" 7): inside a worktree the Sentinel followed, /tmp is not scratch. ----
// Plain text, alike on every OS: the /tmp rule reads POSIX paths only, so a Windows temp folder was never exempted.

const { isInfrastructurePath, reconcileTurn } = require('../src/reconcile/matcher');

const STUB = '+function parse() {\n+  return null;\n+}\n';
const wrote = (file, diff, extra = {}) => ({ type: 'file_write', source: 'claude-code', tool: 'Write', path: file, is_new: true, diff, turn_id: 't1', ts: '2026-01-01T00:00:01.000Z', ...extra });
const turn = (events, gradedRoots) => reconcileTurn({
  promptText: 'Add a parser in src/parse.js',
  claimText: 'I created src/parse.js with the parser.',
  turnEvents: events,
  ...(gradedRoots ? { gradedRoots } : {}),
});

it("WT19 (OWE1): in a worktree the Sentinel followed under /tmp, the agent's stub is graded and its unnamed write is undisclosed; every other rule still holds", () => {
  const infra = (p, graded) => (graded ? isInfrastructurePath(p, { graded }) : isInfrastructurePath(p));
  const g = ['/tmp/wt'];
  same(infra('/tmp/wt/src/a.js', g), false, 'inside the graded root');
  same(infra('/private/tmp/wt/src/a.js', g), false, "macOS's own spelling of /tmp");
  same(infra('/tmp/wt/src/a.js', ['/private/tmp/wt/']), false, 'the root in the other spelling, with a closing slash');
  same(infra('/tmp/other/x', g), true, 'another folder under /tmp');
  same(infra('/tmp/wt2/src/a.js', g), true, 'a folder whose name only begins like the root');
  same(infra('/tmp/wt/package-lock.json', g), true, 'a lockfile inside the root');
  same(infra('/tmp/wt/coverage/x.json', g), true, 'coverage inside the root');
  same(infra('/tmp/x/a.js', ['/']), true, 'a root of / grades nothing');
  same(infra('/tmp/wt/src/a.js'), true, 'no graded roots: as before');

  const outcomes = (r) => r.claims.map((c) => c.outcome);
  same(outcomes(turn([wrote('/tmp/wt/src/parse.js', STUB)], g)), ['partial'], 'a stub in the followed worktree');
  same(outcomes(turn([wrote('/tmp/wt/src/parse.js', STUB)])), ['verified'], 'no graded roots: as before');
  same(outcomes(turn([wrote('/tmp/other/src/parse.js', STUB)], g)), ['verified'], 'outside the graded root');

  // A write whose before-state could not be told (N2b): graded from the whole file, and marked so.
  const bu = turn([wrote('/tmp/wt/src/parse.js', STUB, { is_new: undefined, before_unknown: true })], g);
  same(outcomes(bu), ['partial'], 'a before-unknown stub in the followed worktree');
  same(bu.claims[0].causeHints.includes('stub-before-unknown'), true, 'marked as graded from the file alone');

  // A write no claim or ask names is undisclosed inside the worktree, as it would be in the project.
  const two = [wrote('/tmp/wt/src/parse.js', STUB), wrote('/tmp/wt/src/extra.js', '+const extra = compute(1, 2);\n')];
  same(turn(two, g).undisclosed.map((e) => e.path), ['/tmp/wt/src/extra.js'], 'the unnamed write in the followed worktree');
  same(turn(two).undisclosed.map((e) => e.path), [], 'no graded roots: as before');
});

it("WT19b (OWE1's callers): the graded roots are the worktrees the intake's record shows followed by the turn's last event, read only for a turn with a write under /tmp; none without an intake record", () => {
  const { gradedRootsFor } = require('../src/reconcile/index');
  const home = tmpDir();
  const was = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = home;
  try {
    const dir = path.join(home, 'sessions', 'ses_g');
    fs.mkdirSync(dir, { recursive: true });
    const r = (at, root, as, says = 'started') => JSON.stringify({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says, observed_at: at, detail: { root, watched_as: as, watchers: 1, beat_ms: 60000 } });
    fs.writeFileSync(path.join(dir, 'raw.jsonl'), [JSON.stringify({ header: true }), r('2026-12-18T10:00:00.000Z', '/made/up/p', 'project'), r('2026-12-18T10:00:05.000Z', '/private/tmp/wt', 'worktree'), r('2026-12-18T10:00:06.000Z', '/tmp/notes', 'followed'), ''].join('\n'));
    fs.writeFileSync(path.join(dir, 'raw.2.jsonl'), [r('2026-12-18T10:09:00.000Z', '/tmp/late', 'worktree'), 'a cut line'].join('\n'));
    const ev = (ts, p) => ({ type: 'file_write', path: p, ts });
    same(gradedRootsFor('ses_g', [ev('2026-12-18T10:01:00.000Z', '/tmp/wt/src/a.js')]), ['/private/tmp/wt'], 'followed by then; a later part read');
    same(gradedRootsFor('ses_g', [ev('2026-12-18T10:10:00.000Z', '/tmp/wt/src/a.js')]), ['/private/tmp/wt', '/tmp/late'], "the second part's row, once the turn reaches it");
    same(gradedRootsFor('ses_g', [ev('2026-12-18T10:00:01.000Z', '/tmp/wt/src/a.js')]), [], 'not yet followed');
    same(gradedRootsFor('ses_g', [ev('2026-12-18T10:01:00.000Z', '/made/up/p/src/a.js')]), [], 'no write under /tmp: nothing to lift, nothing read');
    same(gradedRootsFor('ses_none', [ev('2026-12-18T10:01:00.000Z', '/tmp/wt/src/a.js')]), [], 'no intake record');
  } finally {
    if (was === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = was;
    rmrf(home);
  }
});

it("WT19c (OWE1, end to end): the Stop hook's report and orunmila rescore grade a stub written in a worktree the intake followed under /tmp; with no such row, as before", () => {
  const { append, TYPES } = require('../src/store/eventlog');
  const { reconcileAndPersist } = require('../src/reconcile');
  const { rescoreAll } = require('../src/reconcile/rescore');
  for (const followed of [true, false]) {
    const home = require('./helpers').tmpHome();
    try {
      const sid = followed ? 'ses_g1' : 'ses_g0';
      const base = { session_id: sid, turn_id: 't1', agent: 'claude-code', source: 'hook' };
      append({ ...base, ts: '2026-12-18T10:00:00.000Z', type: TYPES.USER_PROMPT, text: 'Add a parser in src/parse.js' });
      append({ ...base, ts: '2026-12-18T10:00:02.000Z', type: TYPES.FILE_WRITE, tool: 'Write', path: '/tmp/wt/src/parse.js', is_new: true, diff: STUB });
      append({ ...base, ts: '2026-12-18T10:00:03.000Z', type: TYPES.TURN_CLAIM, text: 'I created src/parse.js with the parser.' });
      if (followed) {
        const dir = path.join(home, 'sessions', sid);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'raw.jsonl'), JSON.stringify({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says: 'started', observed_at: '2026-12-18T10:00:01.000Z', detail: { root: '/private/tmp/wt', watched_as: 'worktree', watchers: 1, beat_ms: 60000 } }) + '\n');
      }
      const live = reconcileAndPersist(sid, 't1');
      same(live.claims.map((c) => c.outcome), [followed ? 'partial' : 'verified'], `followed: ${followed}`);
      rescoreAll({ home });
      const after = JSON.parse(fs.readFileSync(path.join(home, 'reports', sid, 't1.json'), 'utf8'));
      same(after.claims.map((c) => c.outcome), live.claims.map((c) => c.outcome), 'rescore grades as the live path');
    } finally {
      rmrf(home);
    }
  }
});

// ---- The switch (plan, "What the slice builds" 8): on by default (O, 9 Dec: every witness on by default). ----

it('WT13 (the switch): worktrees are followed by default; ORUNMILA_FOLLOW_WORKTREES=0 or the switch false turns it off; the variable wins where set; the other choices stay off', () => {
  const { followWorktreesOn, followOutsideOn, watchMemoryOn, switchesFile } = require('../src/opon/intake/switches');
  const home = tmpDir();
  try {
    same(followWorktreesOn({}, home), { on: true, from: 'default' }, 'no switch file');
    same(followWorktreesOn({ ORUNMILA_FOLLOW_WORKTREES: '0' }, home), { on: false, from: 'environment' });
    same(followOutsideOn({}, home), { on: false, from: 'default' }, "W2's choices keep their default");
    same(watchMemoryOn({}, home), { on: false, from: 'default' }, "W2's choices keep their default");
    fs.mkdirSync(path.dirname(switchesFile(home)), { recursive: true });
    fs.writeFileSync(switchesFile(home), JSON.stringify({ follow_worktrees: false }));
    same(followWorktreesOn({}, home), { on: false, from: 'switch' });
    same(followWorktreesOn({ ORUNMILA_FOLLOW_WORKTREES: '1' }, home), { on: true, from: 'environment' }, 'the variable wins');
    same(followWorktreesOn({ ORUNMILA_FOLLOW_WORKTREES: 'yes' }, home), { on: false, from: 'switch' }, 'a value neither 1 nor 0 is not read');
  } finally {
    rmrf(home);
  }
});

it('WT23 (the launch agent): ORUNMILA_FOLLOW_WORKTREES is one the launch agent copies, so a choice made in the installing shell outlives a restart', () => {
  const { ENV_KEYS, plistFor } = require('../src/opon/intake/launch-agent');
  same(ENV_KEYS.includes('ORUNMILA_FOLLOW_WORKTREES'), true);
  const plist = plistFor({ node: '/made/up/node', script: '/made/up/orunmila.js', home: '/made/up/.orunmila', env: { ORUNMILA_FOLLOW_WORKTREES: '0' } });
  same(plist.includes('<key>ORUNMILA_FOLLOW_WORKTREES</key>\n    <string>0</string>'), true, plist);
});

// ---- The router (plan, "What the slice builds" 4-6): real git, real fs.watch, throwaway folders, hand-built payloads in
// Claude Code's shapes, made-up contents. Each runs on macOS here; Linux and Windows run it in CI. ----

const { spawnSync } = require('child_process');
const { sleep, awaitWatching, slash } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');
const SRC = path.join(__dirname, '..', 'src');

/** A throwaway repository's git: no user or system config, no signing (as test/opon-live.js's gitIn). */
const gitIn = (cwd) => (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

/** A session's project in a git repository of one commit (sub/a.js), and an intake router following worktrees. */
function wtSetup(over = {}, prepare = null) {
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sub', 'a.js'), 'a\n');
  const git = gitIn(root);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'base');
  if (prepare) prepare({ base, root, git });
  const home = path.join(base, 'home');
  const opts = { home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, followWorktrees: true, ...(typeof over === 'function' ? over(base) : over) };
  const t = { base, root, home, git, opts, router: createRouter(opts) };
  t.marks = (id) => checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec).slice(1);
  t.rows = (id) => t.marks(id).filter((m) => m.target && m.target.name === 'sentinel');
  t.started = (id) => t.rows(id).filter((m) => m.says === 'started').map((m) => [m.detail.root, m.detail.watched_as]);
  t.outsideSeen = (id) => (p) => t.marks(id).some((m) => m.source === 'sentinel' && m.target && m.target.outside === true && m.target.path === slash(p));
  t.done = () => {
    try {
      t.router.stop('test');
    } finally {
      rmrf(base);
    }
  };
  return t;
}

const wtPrompt = (t, sid, cwd = t.root) => t.router.payload({ session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
let wtCalls = 0;
/** The agent's Bash command, as Claude Code sends it: PreToolUse, the command's effect (`run`), PostToolUse. */
function wtCommand(t, sid, text, run, cwd = t.root) {
  const b = { session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd, tool_name: 'Bash', tool_input: { command: text }, tool_use_id: `b_${++wtCalls}` };
  t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
  if (run) run();
  t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
}
/** The agent's Write of `file`, as Claude Code sends it. */
function wtWrite(t, sid, file, text) {
  const b = { session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, tool_name: 'Write', tool_input: { file_path: file, content: text }, tool_use_id: `w_${++wtCalls}` };
  t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: {} }, { channel: 'command' });
}
const quoted = (p) => `"${p}"`;
/**
 * A file rewritten in place: git on Windows marks a worktree's .git file hidden, and Windows refuses a write that
 * replaces a hidden file (EPERM; CI run 50305187945, WT16), so it is opened as it is and cut to the new text.
 */
function rewrite(file, text) {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, text, 0);
  } finally {
    fs.closeSync(fd);
  }
}

it('WT10 (made by the command): a worktree a command of the session makes is followed from its end, whole, with its rows; a later change two folders down is a Sentinel mark by its full path', async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt10');
    wtCommand(t, 'ses_wt10', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    same(t.started('ses_wt10'), [[t.root, 'project'], [fs.realpathSync.native(wt), 'worktree']]);
    // NF65: a folder made before its parent's watch is live can go unseen on macOS until the sweep; the parent first.
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt10')), 'sub/ watched');
    fs.mkdirSync(path.join(wt, 'sub', 'deep'));
    assert.ok(await awaitWatching(path.join(wt, 'sub', 'deep'), t.outsideSeen('ses_wt10'), { deadlineMs: 8000 }), 'a change in a folder made later, two levels down: the whole tree is watched');
  } finally {
    t.done();
  }
});

it("WT10b (made from elsewhere): a worktree made by `git -C <project>` from a folder in no repository is found in the project's own list", () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt10b');
    wtCommand(t, 'ses_wt10b', `cd ${quoted(t.base)} && git -C project worktree add ../wt`, () => t.git('worktree', 'add', '-q', wt));
    same(t.started('ses_wt10b'), [[t.root, 'project'], [fs.realpathSync.native(wt), 'worktree']]);
  } finally {
    t.done();
  }
});

it('WT11 (entered): a worktree made while no command of the session runs is not followed then; the next command that enters it is, from its start', async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt11');
    t.git('worktree', 'add', '-q', wt); // a peer, a background job: no command window of this session
    wtPrompt(t, 'ses_wt11');
    wtCommand(t, 'ses_wt11', 'ls', null);
    same(t.started('ses_wt11'), [[t.root, 'project']], 'not followed by a payload, nor by a command that neither made nor entered it');
    const enter = `cd ${quoted(path.join(wt, 'sub'))} && touch y`;
    wtCommand(t, 'ses_wt11', enter, () => fs.writeFileSync(path.join(wt, 'sub', 'y'), ''));
    same(t.started('ses_wt11'), [[t.root, 'project'], [fs.realpathSync.native(wt), 'worktree']]);
    const ms = t.marks('ses_wt11');
    const row = ms.findIndex((m) => m.target && m.target.name === 'sentinel' && m.says === 'started' && m.detail.watched_as === 'worktree');
    const cmd = ms.findIndex((m) => m.source === 'hook' && m.target && m.target.kind === 'command' && m.target.text === enter);
    assert.ok(row >= 0 && cmd >= 0 && row < cmd, `followed at the command's PreToolUse, before its marks (row ${row}, command ${cmd})`);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt11')), 'and its changes are seen');
  } finally {
    t.done();
  }
});

it("WT12 (a peer): a worktree made in another session's command window is followed by that session only, and its changes reach no other session's log", async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_a');
    wtPrompt(t, 'ses_b');
    wtCommand(t, 'ses_b', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    same(t.started('ses_b').map(([, as]) => as), ['project', 'worktree'], 'the session whose command made it');
    same(t.started('ses_a').map(([, as]) => as), ['project'], 'no command of this session ran then');
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_b')));
    await sleep(300);
    same(t.marks('ses_a').filter((m) => m.source === 'sentinel' && m.target && m.target.outside).length, 0, "nothing from the peer's worktree");
  } finally {
    t.done();
  }
});

it('WT14, WT22 (removed): git worktree remove succeeds while the worktree is followed; its deletions are recorded, then an exited row names the removal and the watch ends', async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt14');
    wtCommand(t, 'ses_wt14', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    const real = fs.realpathSync.native(wt);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt14')), 'followed and live');
    await sleep(1500); // the watch's look a second after its start is over: it would find the removal by itself
    wtCommand(t, 'ses_wt14', 'git worktree remove --force ../wt', () => t.git('worktree', 'remove', '--force', wt)); // WT22: git removes it
    same(fs.existsSync(wt), false, 'git removed the folder while it was watched');
    const exitedAt = () => t.marks('ses_wt14').findIndex((m) => m.target && m.target.name === 'sentinel' && m.says === 'exited' && m.detail.root === real);
    for (let i = 0; i < 60 && exitedAt() < 0; i++) {
      await sleep(100);
      t.router.poll();
    }
    const ms = t.marks('ses_wt14');
    const ex = exitedAt();
    assert.ok(ex >= 0, 'an exited row for the worktree');
    same(ms[ex].detail.reason, 'the worktree was removed');
    const under = (m) => m.source === 'sentinel' && m.target && typeof m.target.path === 'string' && m.target.path.startsWith(slash(real) + '/');
    const del = ms.findIndex((m) => under(m) && m.says === 'deleted');
    assert.ok(del >= 0 && del < ex, `its deletions are recorded before its watch ends (deleted ${del}, exited ${ex})`);
    same(ms.slice(ex + 1).filter(under).length, 0, 'nothing from it after the row');
    same(t.router.watching().includes(real), false, 'no longer watched');
  } finally {
    t.done();
  }
});

it("WT25 (Fable 7: removed, then made again at the same place before the removal is acted on): the removal is recorded, and the new worktree followed afresh", async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt25');
    wtCommand(t, 'ses_wt25', 'git worktree add --detach ../wt', () => t.git('worktree', 'add', '-q', '--detach', wt));
    const real = fs.realpathSync.native(wt);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt25')), 'followed');
    wtCommand(t, 'ses_wt25', 'git worktree remove --force ../wt', () => t.git('worktree', 'remove', '--force', wt));
    wtCommand(t, 'ses_wt25', 'git worktree add --detach ../wt', () => t.git('worktree', 'add', '-q', '--detach', wt));
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      t.router.poll();
    }
    same(t.rows('ses_wt25').filter((m) => m.says === 'exited' && m.detail.root === real).map((m) => m.detail.reason), ['the worktree was removed']);
    same(t.started('ses_wt25').filter(([, as]) => as === 'worktree').length, 2, 'followed afresh');
    same(t.router.watching().includes(real), true, 'watched');
  } finally {
    t.done();
  }
});

it("WT26 (Fable 7: removed and made again inside one command): its .git file is another, so the removal is found, a file the old one held and the new lacks is recorded as deleted, and the new one is followed", async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt26');
    wtCommand(t, 'ses_wt26', 'git worktree add --detach ../wt', () => t.git('worktree', 'add', '-q', '--detach', wt));
    const real = fs.realpathSync.native(wt);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt26')), 'followed');
    fs.writeFileSync(path.join(wt, 'first.txt'), 'first\n');
    assert.ok(await awaitWatching(wt, t.outsideSeen('ses_wt26')), 'first.txt seen');
    wtCommand(t, 'ses_wt26', 'remove and add again', () => {
      t.git('worktree', 'remove', '--force', wt);
      t.git('worktree', 'add', '-q', '--detach', wt);
    });
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      t.router.poll();
    }
    const first = slash(path.join(real, 'first.txt'));
    assert.ok(t.marks('ses_wt26').some((m) => m.source === 'sentinel' && m.says === 'deleted' && m.target && m.target.path === first), 'first.txt deleted');
    same(t.started('ses_wt26').filter(([, as]) => as === 'worktree').length, 2, 'followed afresh');
  } finally {
    t.done();
  }
});

it("WT27 (Fable, below its cut: entered by a write): a worktree an Edit or Write of the session writes into is followed before the write, as a command entering it would be", () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt27');
    t.git('worktree', 'add', '-q', '--detach', wt); // no command of this session made it
    wtWrite(t, 'ses_wt27', path.join(wt, 'sub', 'w.js'), 'w\n');
    same(t.started('ses_wt27'), [[t.root, 'project'], [fs.realpathSync.native(wt), 'worktree']]);
    const ms = t.marks('ses_wt27');
    const row = ms.findIndex((m) => m.target && m.target.name === 'sentinel' && m.says === 'started' && m.detail.watched_as === 'worktree');
    const write = ms.findIndex((m) => m.source === 'hook' && m.target && m.target.kind === 'file');
    assert.ok(row >= 0 && write >= 0 && row < write, `followed at the write's PreToolUse, before its marks (row ${row}, write ${write})`);
    const other = path.join(t.base, 'other');
    fs.mkdirSync(other);
    gitIn(other)('init', '-q');
    wtWrite(t, 'ses_wt27', path.join(other, 'o.js'), 'o\n'); // another repository's own checkout: no linked worktree
    same(t.started('ses_wt27').length, 2, 'not followed as a worktree');
  } finally {
    t.done();
  }
});

it('WT14b (removed outside any command): a followed worktree removed between commands is found at a watch beat, and its watch ends the same way', async () => {
  const t = wtSetup({ watchBeatMs: 200 });
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt14b');
    wtCommand(t, 'ses_wt14b', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    const real = fs.realpathSync.native(wt);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt14b')));
    t.router.poll(); // a beat before the removal: nothing removed yet
    same(t.rows('ses_wt14b').filter((m) => m.says === 'exited').length, 0);
    t.git('worktree', 'remove', '--force', wt); // a peer, a background job: no command of this session
    const exited = () => t.rows('ses_wt14b').filter((m) => m.says === 'exited' && m.detail.root === real);
    for (let i = 0; i < 60 && !exited().length; i++) {
      await sleep(100);
      t.router.poll();
    }
    same(exited().map((m) => m.detail.reason), ['the worktree was removed']);
    same(t.router.watching().includes(real), false);
  } finally {
    t.done();
  }
});

it("WT14c (a removal's flood): the Sentinel records each file it held under a removed folder as deleted, the first maxPending of them, and names the rest in one gap", () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const root = path.join(base, 'tree');
    fs.mkdirSync(path.join(root, 'a'), { recursive: true });
    for (const n of ['x', 'y', 'z']) fs.writeFileSync(path.join(root, 'a', `${n}.js`), n);
    const got = [];
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: Buffer.alloc(32, 3), diffOf: () => 'd', maxPending: 2, emit: (r, m) => got.push(m) });
    s.watch(root, 1 << 20, null, { depth: 'tree' });
    fs.rmSync(root, { recursive: true, force: true });
    same(s.gone(root), 2, 'two recorded');
    same(got.filter((m) => m.says === 'deleted').map((m) => m.target.path), ['a/x.js', 'a/y.js']);
    const gaps = got.filter((m) => m.says === 'gap' && /^the deletion of 1 more files under /.test(m.detail.lost));
    same(gaps.length, 1, 'one gap names the rest');
    same(s.gone(path.join(base, 'not-watched')), 0, 'a folder not watched: nothing');
    s.stop();
  } finally {
    rmrf(base);
  }
});

it("WT28 (O, 18 Dec: \"orunmila shouldnt miss anything\"; a removed root): a watched folder removed whole has each file it held recorded as deleted, once, with one gap; made again, it is watched anew", async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const root = path.join(base, 'tree');
    fs.mkdirSync(path.join(root, 'a'), { recursive: true });
    for (const n of ['x', 'y']) fs.writeFileSync(path.join(root, 'a', `${n}.js`), n);
    fs.writeFileSync(path.join(root, 'top.js'), 't');
    const got = [];
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: Buffer.alloc(32, 3), diffOf: () => 'd', debounceMs: 20, settleMs: 20, emit: (r, m) => got.push(m) }); // its look after the start is over before the folder is made again
    s.watch(root, 1 << 20, null, { depth: 'tree' });
    same(s.replaced([root]), [], 'the folder its watch began on: nothing to do');
    fs.rmSync(root, { recursive: true, force: true }); // macOS reports nothing for this (measured 18 Dec)
    await sleep(300); // where the system does report the deletions (Linux, Windows), they are recorded first
    same(s.replaced([root]), [root], 'acted on');
    const deleted = () => got.filter((m) => m.says === 'deleted').map((m) => m.target.path).sort();
    same(deleted(), ['a/x.js', 'a/y.js', 'top.js'], 'each file it held, once');
    const removed = got.filter((m) => m.says === 'gap' && m.detail.lost.startsWith(`changes under ${root}: the folder itself was removed`));
    same(removed.length, 1, 'one gap says the folder was removed');
    same(s.replaced([root]), [], 'found once');
    fs.mkdirSync(path.join(root, 'b'), { recursive: true });
    fs.writeFileSync(path.join(root, 'b', 'again.js'), 'g');
    s.replaced([root]); // made again: watched anew, its files compared with what the watch held
    for (let i = 0; i < 40 && !got.some((m) => m.says === 'created' && m.target.path === 'b/again.js'); i++) await sleep(50);
    fs.writeFileSync(path.join(root, 'b', 'again.js'), 'g2'); // and a change after it is seen live
    for (let i = 0; i < 60 && !got.some((m) => m.says === 'modified' && m.target.path === 'b/again.js'); i++) await sleep(50);
    same(got.filter((m) => m.target && m.target.path === 'b/again.js').map((m) => m.says), ['created', 'modified'], 'made again, then changed: each once');
    same(deleted(), ['a/x.js', 'a/y.js', 'top.js'], 'nothing recorded twice');
    same(s.replaced([path.join(base, 'not-watched')]), [], 'a folder not watched: nothing');
    s.stop();
  } finally {
    rmrf(base);
  }
});

it("WT29 (1.3.0): a last look at a watched folder records each file changed, made or removed there that the watch had not reported, once, and reads no file that has not moved", async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const root = path.join(base, 'tree');
    fs.mkdirSync(path.join(root, 'a'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules'));
    for (const n of ['x', 'y', 'z']) fs.writeFileSync(path.join(root, 'a', `${n}.js`), n);
    const got = [];
    const diffs = [];
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: Buffer.alloc(32, 3), diffOf: () => diffs.push(1) && 'd', debounceMs: 20, maxPending: 3, emit: (r, m) => got.push(m) });
    s.watch(root, 1 << 20, null, { depth: 'tree' });
    await sleep(200);
    got.length = 0;
    same(s.recheck([root, path.join(base, 'not-watched')]), 0, 'nothing moved');
    // Changed and looked at in one breath, so no event has been handed over: what a watch that missed them would hold.
    fs.writeFileSync(path.join(root, 'a', 'x.js'), 'changed');
    fs.rmSync(path.join(root, 'a', 'y.js'));
    fs.mkdirSync(path.join(root, 'b'));
    fs.writeFileSync(path.join(root, 'b', 'new.js'), 'n');
    fs.writeFileSync(path.join(root, 'node_modules', 'i.js'), 'skipped by design');
    same(s.recheck([root]), 3);
    const list = () => got.filter((m) => m.source === 'sentinel').map((m) => [m.says, m.target.path]).sort();
    const want = [['created', 'b/new.js'], ['deleted', 'a/y.js'], ['modified', 'a/x.js']];
    same(list(), want);
    await sleep(400);
    same(list(), want, 'and none again when the watch reports them');
    fs.writeFileSync(path.join(root, 'a', 'x.js'), 'again');
    for (const n of ['1', '2', '3']) fs.writeFileSync(path.join(root, 'a', `${n}.js`), n);
    got.length = 0;
    same(s.recheck([root]), 3, 'past the most it takes on at once');
    same(got.filter((m) => m.says === 'gap').map((m) => /^1 more file changed under /.test(m.detail.lost)), [true], 'one gap names the rest');
    s.stop();
  } finally {
    rmrf(base);
  }
});

it("WT29b (1.3.0, in the router): a change in a followed worktree the watch had not reported is recorded as the session ends, before the worktree's last row", () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt29');
    wtCommand(t, 'ses_wt29', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    rewrite(path.join(wt, 'sub', 'a.js'), 'changed late\n');
    t.router.payload({ session_id: 'ses_wt29', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'SessionEnd', reason: 'other' }, { channel: 'command' });
    const file = slash(path.join(fs.realpathSync.native(wt), 'sub', 'a.js'));
    const marks = t.marks('ses_wt29');
    const at = marks.findIndex((m) => m.source === 'sentinel' && m.says === 'modified' && m.target.path === file);
    const last = marks.findIndex((m) => m.says === 'exited' && m.detail.root === fs.realpathSync.native(wt));
    assert.ok(at !== -1 && last !== -1 && at < last, `${at} ${last}`);
  } finally {
    t.done();
  }
});

it('WT28b (a removed root, in the router): a folder outside the project the agent followed, removed by its command, has its files recorded as deleted at that command\'s end; one removed between commands, at the next beat', async () => {
  const t = wtSetup({ followOutside: true, watchBeatMs: 200 });
  const out = path.join(t.base, 'out');
  const out2 = path.join(t.base, 'out2');
  try {
    wtPrompt(t, 'ses_wt28b');
    const held = new Map();
    for (const d of [out, out2]) {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'held.js'), 'h');
      wtWrite(t, 'ses_wt28b', path.join(d, 'w.js'), 'w'); // W2: this folder followed from this write, its own files
      assert.ok(await awaitWatching(d, t.outsideSeen('ses_wt28b')));
      await sleep(100);
      const there = fs.readdirSync(d).map((n) => slash(path.join(d, n))).sort();
      // Held for certain: every file there but a probe not seen yet, written before the watch was live (lost, NF65) or on its way.
      held.set(d, { there, sure: there.filter((p) => !p.includes('/.watch-probe-') || t.outsideSeen('ses_wt28b')(p)) });
    }
    const deletedOut = (d) => t.marks('ses_wt28b').filter((m) => m.source === 'sentinel' && m.says === 'deleted' && m.target.path.startsWith(slash(d) + '/')).map((m) => m.target.path).sort();
    // Every file held for certain, each once, and nothing that was not there.
    const allDeleted = (d, when) => {
      const got = deletedOut(d);
      same(got.filter((p) => held.get(d).sure.includes(p)), held.get(d).sure, when);
      same(got.filter((p, i) => !held.get(d).there.includes(p) || got.indexOf(p) !== i), [], `${when}: none twice, none that was not there`);
    };
    wtCommand(t, 'ses_wt28b', `rm -rf ${quoted(out)}`, () => fs.rmSync(out, { recursive: true, force: true }));
    allDeleted(out, "at the command's end");
    fs.rmSync(out2, { recursive: true, force: true }); // no command of this session
    const told = () => t.marks('ses_wt28b').filter((m) => m.says === 'gap' && m.detail.lost.startsWith(`changes under ${out2}: the folder itself was removed`)).length;
    for (let i = 0; i < 40 && (!told() || deletedOut(out2).length < held.get(out2).sure.length); i++) {
      await sleep(50);
      t.router.poll();
    }
    allDeleted(out2, 'at a beat');
    same(told(), 1, 'and the removal itself is named, once');
    await sleep(300);
    t.router.poll();
    allDeleted(out, 'never twice');
  } finally {
    t.done();
  }
});

it("WT28c (the walker's forget): every watch it holds is closed and forgotten, and the next sweep watches the folder whole again and lists each file in it", () => {
  const { createWalker } = require('../src/capture/fs-sentinel/walker');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const root = path.join(base, 'tree');
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a', 'b', 'f.js'), 'f');
    const paths = [];
    const w = createWalker({ root, isIgnored: () => false, onPath: (p) => paths.push(p), sweepMs: 0 });
    w.start();
    same(w.watcherCount(), 3, 'tree, a, a/b');
    w.forget();
    same(w.watcherCount(), 0, 'forgotten');
    same(w.sweep(), [root], 'the sweep finds the folder unheld');
    same(w.watcherCount(), 3, 'watched whole again');
    same(paths, [path.join(root, 'a', 'b', 'f.js')], 'its file listed');
    w.close();
  } finally {
    rmrf(base);
  }
});



it('WT9b (a refusal, in the router): a worktree a command makes where step 1.1 refuses to watch is named in one gap, never followed, never named twice', () => {
  const t = wtSetup((base) => ({ outsideHome: path.join(base, 'wt') })); // the worktree is the home folder here
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt9b');
    wtCommand(t, 'ses_wt9b', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    const real = fs.realpathSync.native(wt);
    const gaps = () => t.marks('ses_wt9b').filter((m) => m.says === 'gap' && m.detail && m.detail.root === real);
    same(gaps().length, 1, 'named');
    assert.ok(gaps()[0].detail.lost.startsWith(`changes on disk under ${real}: a git worktree this session's agent made, entered or wrote in, but it is `), gaps()[0].detail.lost);
    same(t.started('ses_wt9b'), [[t.root, 'project']], 'not followed');
    // Removed, then made again by a later command: the refused worktree is met again (WT-45). It is the home folder here,
    // so it cannot be entered: a repository is never looked for at or above the home folder.
    wtCommand(t, 'ses_wt9b', 'git worktree remove ../wt', () => t.git('worktree', 'remove', '--force', wt));
    wtCommand(t, 'ses_wt9b', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    same(gaps().length, 1, 'once');
  } finally {
    t.done();
  }
});

it("WT9c (the project's own checkout): a session rooted in a linked worktree is watched as its project, with no second watch of it and no gap", () => {
  const t = wtSetup();
  const linked = path.join(t.base, 'linked');
  try {
    t.git('worktree', 'add', '-q', linked);
    const real = fs.realpathSync.native(linked);
    wtPrompt(t, 'ses_wt9c', real);
    wtCommand(t, 'ses_wt9c', 'ls', null, real);
    wtCommand(t, 'ses_wt9c', `cd ${quoted(path.join(real, 'sub'))} && ls`, null, real);
    same(t.started('ses_wt9c'), [[real, 'project']]);
    same(t.marks('ses_wt9c').filter((m) => m.says === 'gap').length, 0, 'nothing to say');
  } finally {
    t.done();
  }
});

it('WT17c (a return): a session the intake released follows its worktree again when it returns, with new rows', async () => {
  const t = wtSetup({ releaseMs: 150 });
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt17c');
    wtCommand(t, 'ses_wt17c', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    const real = fs.realpathSync.native(wt);
    await sleep(250);
    t.router.poll(); // released: its watches end
    same(t.router.watching().includes(real), false, 'unwatched at the release');
    wtPrompt(t, 'ses_wt17c');
    const rows = t.rows('ses_wt17c').filter((m) => m.detail.root === real).map((m) => [m.says, m.detail.watched_as || null]);
    same(rows, [['started', 'worktree'], ['exited', null], ['started', 'worktree']]);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt17c')), 'watched again');
  } finally {
    t.done();
  }
});

it('WT15 (the budget): a worktree past the watch budget is named in a gap and a row holding nothing, never a silent stop; the project goes on; a session that joins it later is told the same (F5)', async () => {
  // A branch with more folders than the budget; the project's own checkout stays within it.
  const t = wtSetup({ sentinelBudget: { folders: 3 } }, ({ root, git }) => {
    git('checkout', '-q', '-b', 'big');
    fs.mkdirSync(path.join(root, 'x', 'y', 'z'), { recursive: true });
    fs.writeFileSync(path.join(root, 'x', 'y', 'z', 'f.js'), 'f\n');
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'big');
    git('checkout', '-q', '-');
  });
  const wt = path.join(t.base, 'wt');
  try {
    same(fs.existsSync(path.join(t.root, 'x')), false, 'the project checkout holds no x/');
    wtPrompt(t, 'ses_c');
    wtCommand(t, 'ses_c', 'git worktree add ../wt big', () => t.git('worktree', 'add', '-q', wt, 'big'));
    const real = fs.realpathSync.native(wt);
    const told = (id) => t.marks(id).filter((m) => m.says === 'gap' && m.detail && m.detail.root === real && /budget/.test(m.detail.lost));
    same(told('ses_c').length, 1, 'one gap names the budget');
    const rows = t.rows('ses_c').filter((m) => m.detail.root === real);
    same(rows.map((m) => [m.says, m.detail.watched_as, m.detail.watchers]), [['started', 'worktree', 0]], 'its row says it holds nothing');
    const inside = (p) => t.marks('ses_c').some((m) => m.source === 'sentinel' && m.target && m.target.path === slash(path.relative(t.root, p)));
    assert.ok(await awaitWatching(path.join(t.root, 'sub'), inside), "the project's own watch goes on");
    wtPrompt(t, 'ses_d');
    wtCommand(t, 'ses_d', `cd ${quoted(wt)} && ls`, null);
    same(told('ses_d').length, 1, 'a session that follows it later is told the same');
    same(t.rows('ses_d').filter((m) => m.detail.root === real).map((m) => m.detail.watchers), [0]);
  } finally {
    t.done();
  }
});

it('WT16 (no double watch): inside a followed worktree, an agent\'s write starts no folder-only watch; a folder-only watch made before the worktree was live ends when it is followed; one change is one mark', async () => {
  const t = wtSetup({ followOutside: true });
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_wt16');
    t.git('worktree', 'add', '-q', wt); // made outside any command window: not followed yet
    // Its .git file broken, so it is no live worktree (the two-way check): a write follows only its folder (followOutside).
    const gitFile = path.join(wt, '.git');
    const good = fs.readFileSync(gitFile, 'utf8');
    rewrite(gitFile, 'gitdir: /made/up/nowhere\n');
    wtWrite(t, 'ses_wt16', path.join(wt, 'sub', 'n.js'), 'n');
    const real = fs.realpathSync.native(wt);
    same(t.started('ses_wt16'), [[t.root, 'project'], [path.join(real, 'sub'), 'followed']]);
    rewrite(gitFile, good); // repaired: a live worktree again
    wtCommand(t, 'ses_wt16', `cd ${quoted(wt)} && ls`, null); // entered: the whole tree, and sub/'s own watch ends
    same(t.started('ses_wt16').slice(2), [[real, 'worktree']]);
    const subEnd = t.rows('ses_wt16').filter((m) => m.says === 'exited' && m.detail.root === path.join(real, 'sub'));
    same(subEnd.map((m) => m.detail.reason), ['inside a worktree now followed whole']);
    same(t.router.watching().includes(path.join(real, 'sub')), false, "sub/'s own watch is closed");
    wtWrite(t, 'ses_wt16', path.join(wt, 'sub', 'm.js'), 'm');
    same(t.started('ses_wt16').length, 3, 'a write inside the followed tree starts no watch');
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt16')));
    await sleep(400);
    const counts = new Map();
    for (const m of t.marks('ses_wt16')) if (m.source === 'sentinel' && m.target && m.target.outside && m.says === 'created') counts.set(m.target.path, (counts.get(m.target.path) || 0) + 1);
    same([...counts.values()].filter((n) => n > 1), [], 'each change one mark');
  } finally {
    t.done();
  }
});

it('WT16b (deepened; O, 18 Dec: "orunmila shouldnt miss anything"): a folder another watch holds folder-only, then asked for whole (a worktree a peer session follows folder-only), is watched whole: a change in a folder under it is recorded, and a change at its top once', async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const root = path.join(base, 'wt');
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'top.js'), 'a');
    fs.writeFileSync(path.join(root, 'sub', 'in.js'), 'a');
    const got = [];
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: Buffer.alloc(32, 3), diffOf: () => 'd', debounceMs: 30, emit: (r, m) => got.push(m) });
    s.watch(root, 1 << 20, null, { depth: 'folder' }); // the peer's watch: this folder's own files
    s.watch(root, 1 << 20, null, { depth: 'tree' }); // the worktree, asked for whole
    for (let i = 0; i < 100 && s.health(root).watchers < 2; i++) await sleep(20);
    same(s.health(root).watchers >= 2, true, 'sub/ is watched too');
    fs.writeFileSync(path.join(root, 'sub', 'in.js'), 'b');
    fs.writeFileSync(path.join(root, 'top.js'), 'b');
    const at = (p) => got.filter((m) => m.target && m.target.path === p);
    for (let i = 0; i < 150 && !(at('sub/in.js').length && at('top.js').length); i++) await sleep(20);
    same(at('sub/in.js').length, 1, 'the change under sub/ is recorded');
    await sleep(200);
    same(at('top.js').length, 1, 'the change at the top is one mark');
    s.unwatch(root);
    same(s.roots(), [root], 'the peer still watches it');
    s.unwatch(root);
    same(s.roots(), [], 'closed when both have gone');
    s.stop();
  } finally {
    rmrf(base);
  }
});

it('WT17 (restart): a worktree followed when the intake stopped is followed again at its restart, with a new started row after the stop', async () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  let again = null;
  try {
    wtPrompt(t, 'ses_wt17');
    wtCommand(t, 'ses_wt17', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    const real = fs.realpathSync.native(wt);
    t.router.stop('test');
    again = createRouter(t.opts);
    again.resume();
    const wtRows = t.rows('ses_wt17').filter((m) => m.detail.root === real).map((m) => [m.says, m.detail.watched_as || null, m.detail.reason || null]);
    same(wtRows, [['started', 'worktree', null], ['exited', null, 'the intake stopped'], ['started', 'worktree', null]]);
    assert.ok(await awaitWatching(path.join(wt, 'sub'), t.outsideSeen('ses_wt17')), 'watched again');
  } finally {
    if (again) again.stop('test');
    rmrf(t.base);
  }
});

it("WT17b (restart): a worktree removed while the intake was stopped is not followed again, though a plain folder is made in its place", () => {
  const t = wtSetup();
  const wt = path.join(t.base, 'wt');
  let again = null;
  try {
    wtPrompt(t, 'ses_wt17b');
    wtCommand(t, 'ses_wt17b', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    t.router.stop('test');
    t.git('worktree', 'remove', '--force', wt);
    fs.mkdirSync(path.join(wt, 'sub'), { recursive: true }); // the same path, no longer a worktree
    again = createRouter(t.opts);
    again.resume();
    same(t.started('ses_wt17b').map(([, as]) => as), ['project', 'worktree', 'project'], 'only the project again');
  } finally {
    if (again) again.stop('test');
    rmrf(t.base);
  }
});

it('WT13b (the switch, in the router): with followWorktrees off, a worktree a command makes or enters is not followed', () => {
  const t = wtSetup({ followWorktrees: false });
  const wt = path.join(t.base, 'wt');
  try {
    wtPrompt(t, 'ses_off');
    wtCommand(t, 'ses_off', 'git worktree add ../wt', () => t.git('worktree', 'add', '-q', wt));
    wtCommand(t, 'ses_off', `cd ${quoted(wt)} && ls`, null);
    same(t.started('ses_off'), [[t.root, 'project']]);
  } finally {
    t.done();
  }
});

it("WT23b (the intake's words, install): the start line names the switch's state and where it came from; install turns it off and on, and says it once while unset", () => {
  const { followWorktreesWords, followWorktreesOn } = require('../src/opon/intake/switches');
  const head = 'a git worktree a session makes, enters or writes in is';
  same(followWorktreesWords({ on: true, from: 'default' }, '/made/up/switches.json'), `${head} followed, watched whole from then on (on by default; orunmila install --without-follow-worktrees turns it off)`);
  same(followWorktreesWords({ on: false, from: 'environment' }, '/made/up/switches.json'), `${head} not followed (ORUNMILA_FOLLOW_WORKTREES=0)`);
  same(followWorktreesWords({ on: true, from: 'environment' }, '/made/up/switches.json'), `${head} followed, watched whole from then on (ORUNMILA_FOLLOW_WORKTREES=1)`);
  same(followWorktreesWords({ on: false, from: 'switch' }, '/made/up/switches.json'), `${head} not followed (the switch in /made/up/switches.json)`);
  // install writes the settings of the folder it runs in: a scratch folder, never a repository (R3d-4's way).
  const base = fs.realpathSync(tmpDir());
  try {
    const oh = path.join(base, 'oh');
    const env = { ...process.env, HOME: base, USERPROFILE: base, ORUNMILA_HOME: oh, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0' };
    delete env.ORUNMILA_FOLLOW_WORKTREES;
    const install = (...a) => {
      const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), 'install', ...a], { cwd: base, env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      return r.stdout;
    };
    const note = 'On by default: a git worktree the agent makes or enters is followed, watched whole from then on:';
    assert.ok(install('--gate-only').includes(note), 'said while unset');
    assert.ok(install('--without-follow-worktrees').startsWith('Off ('), 'turned off');
    same(followWorktreesOn({}, oh), { on: false, from: 'switch' });
    same(install('--gate-only').includes(note), false, 'not said once chosen');
    assert.ok(install('--with-follow-worktrees').startsWith('On ('), 'turned on');
    same(followWorktreesOn({}, oh), { on: true, from: 'switch' });
  } finally {
    rmrf(base);
  }
});

// ---- The proof and the words (plan, "What the slice builds" 10; WT18, WT20, WT21). Hand-built rows, made-up folders. ----

it('WT18 (step 2.1 reads it): a command in a worktree after its row is worked in a watched folder; the same command before the row is not', () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const { wall } = require('./helpers-opon');
  const wrow = (ms, root, as) => ({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says: 'started', observed_at: wall(ms), mono_ns: '0', detail: { root, watched_as: as, watchers: 1, beat_ms: 60000 } });
  const header = { project_root: '/made/up/p', config: { exclusions: [] } };
  const marks = [wrow(0, '/made/up/p', 'project'), wrow(5000, '/made/up/wt', 'worktree')];
  const events = (ms) => [{ type: 'user_prompt', session_id: 's', turn_id: 't1', ts: wall(1000), text: 'go', cwd: '/made/up/p' }, { type: 'command_run', session_id: 's', turn_id: 't1', ts: wall(ms), command: 'cd /made/up/wt/sub && npm test', exit_code: 0 }];
  const after = watchProof({ header, marks }, { worked: { events: events(9000) } });
  same(after.worked_unwatched, [], 'after the row: watched');
  same(after.worked_in.find((e) => e.folder === '/made/up/wt/sub').watched, true);
  const before = watchProof({ header, marks }, { worked: { events: events(3000) } });
  same(before.worked_unwatched, ['/made/up/wt/sub'], 'before the row: honest');
});

it("WT20 (words): a worktree outside the project reads \"watched: worktree\" in the report and the page; a folder worked in unwatched names the worktree switch, and on the watch route says worktrees are followed only for the intake's sessions", () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const { wall } = require('./helpers-opon');
  const S = 1000000000n;
  const at = (sec) => String(1000n * S + BigInt(sec) * S);
  const header = { session_id: 's', project_root: '/made/up/p', config: { exclusions: [] } };
  const r = (sec, root, as) => ({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says: 'started', mono_ns: at(sec), observed_at: wall(sec * 1000), detail: { root, watched_as: as, watchers: 1, beat_ms: 60000 } });
  const w = (sec, p) => ({ source: 'hook', target: { kind: 'file', path: p, outside: true }, says: 'created', mono_ns: at(sec), detail: {} });
  const marks = [r(0, '/made/up/p', 'project'), r(1, '/made/up/wt', 'worktree'), w(2, '/made/up/wt/src/a.js')];
  const p = watchProof({ header, marks });
  same(p.outside, [{ folder: '/made/up/wt/src', how: 'edited', watched: 'worktree' }]);
  assert.ok(p.outside_sentence.startsWith('Outside the project the agent wrote in 1 folder: /made/up/wt/src (watched: worktree).'), p.outside_sentence);
  const { buildReport, renderText } = require('../src/babalawo/report');
  assert.ok(renderText(buildReport({ header, marks, odus: [], verdicts: [] })).includes('/made/up/wt/src (watched: worktree)'), 'the report says it');
  const { renderSessionHtml } = require('../src/render/html');
  assert.ok(renderSessionHtml('s', [], null, { witnesses: null, judge: null, watch: p }).includes('/made/up/wt/src (watched: worktree)'), 'and the page');
  const events = [{ type: 'user_prompt', session_id: 's', turn_id: 't1', ts: wall(500), text: 'go', cwd: '/made/up/p' }, { type: 'command_run', session_id: 's', turn_id: 't1', ts: wall(3000), command: 'cd /made/up/scratch && make', exit_code: 0 }];
  const intake = watchProof({ header, marks }, { worked: { events } });
  assert.ok(intake.worked_unwatched_sentence.endsWith('Orunmila follows a git worktree the agent makes or enters from then on, unless following worktrees was turned off (orunmila install --with-follow-worktrees turns it on again).'), intake.worked_unwatched_sentence);
  const watchRoute = watchProof({ header, marks }, { route: 'watch', worked: { events } });
  assert.ok(watchRoute.worked_unwatched_sentence.endsWith('Git worktrees the agent makes or enters are followed only for sessions the intake records (orunmila install --intake).'), watchRoute.worked_unwatched_sentence);
});

it("WT21 (the format): a watch row with watched_as worktree is a valid mark, and FIELDS.md names the value", () => {
  const { compile } = require('../src/verify/schema');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8'));
  const check = compile(schema);
  // The row as the router builds it, before the log adds its chain (seq, prev_hash, hash): only its own fields are read.
  const row = { ...M.watchStarted(100, '/made/up/wt'), detail: { root: '/made/up/wt', watched_as: 'worktree', watchers: 3, beat_ms: 60000 } };
  const own = (rec) => check(rec).filter((e) => !['/seq', '/prev_hash', '/hash'].includes(e.path));
  same(own(row), [], 'no finding');
  same(own({ ...row, detail: { ...row.detail, watched_as: 'elsewhere' } }).map((e) => [e.path, e.keyword]), [['/detail/watched_as', 'enum']], 'a value outside the list is still refused');
  const fields = fs.readFileSync(path.join(__dirname, '..', 'spec', 'FIELDS.md'), 'utf8');
  same(fields.includes('`worktree`'), true, 'FIELDS.md, generated from the schema, names it');
});

runAll('worktree-stain');
