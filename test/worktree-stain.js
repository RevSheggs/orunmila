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

runAll('worktree-stain');
