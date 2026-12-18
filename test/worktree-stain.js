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

runAll('worktree-stain');
