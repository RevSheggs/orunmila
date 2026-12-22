// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/handshake.js: Protocol 1.3.0, step 2.6, the fingerprint handshake (PLAN.md Phase 2; the kind `fingerprint_mismatch`
 * approved by O on 2026-12-16, D2a, LD513). Written before the code (22 Dec 2026) and seen red first.
 *
 * Each write the agent's own tool made is compared with what was found in the file after it, in that write's own window:
 * by the Sentinel, by the fingerprint taken when the change settled, and by the hook's own look before the agent's next
 * write. A content none of the agent's writes left, found with no work of the agent's own running that could have made
 * it, is a finding: something else changed the file.
 *
 *   HS1-HS2    the two witnesses agree: nothing to say, and the report says it matched by fingerprint
 *   HS3-HS6    they do not: another content, the old content back, the file gone, at once or later in the window
 *   HS7-HS8    the agent's own command, its MCP tool and its own call at work account for it; with another session active a
 *              command does not, and one beside the change (just ended, begun before the file was read, or left running in the
 *              background) is named and accounts for nothing
 *   HS9-HS10   found by the settling fingerprint alone, by the hook's own look before the next write, or by the agent's read
 *   HS11-HS15  what is never compared: an unknown content, a change before the write, a call that overlapped another, a
 *              temp file, a state another record judges
 *   HS16-HS17  the judge (R28), the report, the feedback, the format; a session from before 1.3.0 replays as it did
 *   HS18       the whole route, live: a real program rewrites the file after the agent's edit
 *
 * Hand-built logs, labelled so (brief line 761): made-up paths. Quiet window 1,500 ms, lag grace 3,000 ms.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, sleep, awaitWatching, ROOT } = require('./helpers');
const { makeLog, M, FP, SID, as } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');
const { compile } = require('../src/verify/schema');

const schemaOf = (f) => compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', f), 'utf8')));
const checkOdu = schemaOf('odu.schema.json');
const ON = { protocol: true }; // what a 1.3.0 intake writes in the header
const F = 'src/a.ts';

/** The agent's edit of `file`: `before` and `after` as its hook read them; null for a content it could not read. */
const edit = (ms, call, before, after, file = F, over = {}) => ({ ...M.edited(ms, call, file, before === 'absent' ? 'created' : after === 'absent' ? 'deleted' : 'modified'), detail: { tool: 'Edit', exit_status: 'pass', size: 4, ...(before === 'absent' ? {} : { fingerprint_before: before && FP(before) }), fingerprint: after === 'absent' || after === null ? null : FP(after), lines_added: null, lines_removed: null }, ...over });
const begun = (ms, call, file = F, over = {}) => ({ ...M.started(ms, call, { kind: 'file', path: file }), ...over });
/** The Sentinel's sighting of it. */
const saw = (ms, before, after, file = F, over = {}) => ({ ...M.disk(ms, file, before === 'absent' ? 'created' : after === 'absent' ? 'deleted' : 'modified'), detail: { root: '/r', size: 4, ...(before === 'absent' ? {} : { fingerprint_before: before && FP(before) }), fingerprint: after === 'absent' || after === null ? null : FP(after), lines_added: null, lines_removed: null }, ...over });
const settled = (ms, state, file = F) => M.fingerprinted(ms, file, state === 'absent' ? 'absent' : FP(state));
const cmd = (text) => ({ kind: 'command', text });

/** The odùs of one session's marks, each valid; `peer` builds a second session's log in the same folder. */
function odus(marks, { config = ON, peer = null, whole = false } = {}) {
  const base = tmpDir();
  try {
    const log = makeLog(base, config);
    for (const m of marks) log.append(m);
    if (peer) {
      const b = makeLog(base, config, { sessionId: 'ses_b', root: log.root, startMs: 0 });
      for (const m of peer) b.append(as('ses_b', m));
    }
    const r = replayFolder(log.dir);
    assert.strictEqual(r.ok, true, r.words);
    const list = r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
    for (const o of list) assert.deepStrictEqual(checkOdu(o), [], JSON.stringify(o));
    return whole ? { list, r, log, marks: fs.readFileSync(path.join(log.dir, 'raw.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) } : list;
  } finally {
    rmrf(base);
  }
}
const mismatches = (list) => list.flatMap((o) => (o.conflicts || []).filter((c) => c.kind === 'fingerprint_mismatch').map((c) => ({ path: o.target.path, ...c })));
/** The one finding of a session's marks, its fields in short. */
function found(marks, opts) {
  const m = mismatches(odus([...marks, M.turnEnded(9000), M.tick(20000)], opts));
  assert.ok(m.length <= 1, JSON.stringify(m));
  return m.length ? { ref: m[0].ref, wrote: m[0].wrote, found: m[0].found, by: m[0].sources, marks: m[0].marks, ...(m[0].commands ? { commands: m[0].commands } : {}), ...(m[0].sessions ? { sessions: m[0].sessions } : {}) } : null;
}

it('HS1: the Sentinel read the content the agent\'s tool left: nothing to say; so it is when it read a half-written file first', () => {
  assert.strictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), settled(1600, 'b')]), null);
  assert.strictEqual(found([begun(0, 'e1'), saw(50, 'a', 'e'), edit(80, 'e1', 'a', 'b'), saw(90, 'e', 'b'), settled(1700, 'b')]), null, 'read while the tool was still writing');
});

it('HS2: two fast edits the Sentinel saw as one: the first is matched through the second, which began from what it left', () => {
  assert.strictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), begun(100, 'e2'), edit(180, 'e2', 'b', 'c'), saw(170, 'a', 'c'), settled(1700, 'c')]), null);
});

it('HS3: another program changed the file before the Sentinel read it: the Sentinel never saw what the agent wrote; the finding names both contents, the call and the marks', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', 'e'), settled(1700, 'e')]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook', 'process', 'sentinel'], marks: [2, 3, 4] });
});

it('HS4: the same, once the Sentinel had read what the agent wrote: one finding, whichever way the reads fell', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'e'), settled(2300, 'e')]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook', 'process', 'sentinel'], marks: [3, 4, 5] });
});

it('HS5: the old content put back over the agent\'s change (an editor saving what it had open) is a finding', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'a'), settled(2300, 'a')]).found, FP('a'));
});

it('HS6: the file gone after the agent wrote it is a finding; gone in the Sentinel\'s account from the start, it is the contradiction it was before, and said once', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'absent'), settled(2300, 'absent')]), { ref: 'e1', wrote: FP('b'), found: 'absent', by: ['hook', 'process', 'sentinel'], marks: [3, 4, 5] });
  const list = odus([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', 'absent'), settled(1700, 'absent'), M.turnEnded(9000), M.tick(20000)]);
  assert.deepStrictEqual(list.filter((o) => o.target.path === F).flatMap((o) => o.conflicts.map((c) => c.kind)), ['contradiction']);
});

it('HS7: the agent\'s own command was running: its work, no finding; with another session active then, it cannot be told, and the finding names the command and the sessions', () => {
  const marks = [begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(300, 'c1', cmd('npm run format'), 'Bash'), saw(700, 'b', 'e'), M.exited(900, 'c1', 'npm run format'), settled(2400, 'e')];
  assert.strictEqual(found(marks), null);
  const f = found(marks, { peer: [M.prompted(10), M.tick(20000)] });
  assert.deepStrictEqual([f.found, f.commands, f.sessions], [FP('e'), ['c1'], ['ses_b', SID].sort()]);
  // Read only when it settled: a command that ran at any time since the write accounts for it.
  assert.strictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(300, 'c1', cmd('x'), 'Bash'), M.exited(400, 'c1', 'e'), settled(1700, 'e')]), null);
});

it('HS7b: a command that had ended before the change does not account for it', () => {
  assert.deepStrictEqual(found([M.started(0, 'c1', cmd('e'), 'Bash'), M.exited(100, 'c1', 'e'), begun(200, 'e1'), saw(250, 'a', 'b'), edit(280, 'e1', 'a', 'b'), saw(900, 'b', 'e'), settled(2500, 'e')]).found, FP('e'));
});

it('HS7d: a command left running in the background does not account for a later change, or one dev server would hide every one; it is named, as it cannot be told, and so is a Monitor', () => {
  const after = (...at) => {
    // An edit elsewhere in the window keeps nothing open: the file's own marks do, each within a quiet window of the last.
    const f = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), ...at, M.read(1400, 'r1', F), saw(2700, 'b', 'e'), settled(4300, 'e')].map((m) => (m.says === 'read' ? { ...m, detail: { ...m.detail, fingerprint: FP('b') } } : m)));
    return [f.found, f.commands];
  };
  const bash = (extra) => [M.started(300, 'c1', cmd('npm run dev'), 'Bash'), { ...M.exited(320, 'c1', 'npm run dev', 'unknown'), detail: { tool: 'Bash', exit_status: 'unknown', output_excerpt: '', ...extra } }];
  assert.deepStrictEqual(after(...bash({ background: true })), [FP('e'), ['c1']]);
  assert.deepStrictEqual(after(...bash({})), [FP('e'), undefined], 'one that ended over a quiet window before is not beside it');
  assert.deepStrictEqual(after(M.started(300, 'm1', { kind: 'tool', name: 'Monitor' }, 'Monitor'), M.called(320, 'm1', 'Monitor')), [FP('e'), ['m1']]);
});

it('BG (1.3.0): a background command is named beside a change up to its real end and one quiet window past it, never after; and it never accounts for the change, even once its end is known', () => {
  const run = (endAt) => {
    const bg = [M.started(300, 'c1', cmd('npm run dev'), 'Bash'), { ...M.exited(320, 'c1', 'npm run dev', 'unknown'), detail: { tool: 'Bash', exit_status: 'unknown', output_excerpt: '', background: true } }];
    const over = { ...M.exited(endAt, 'c1', 'npm run dev'), detail: { tool: 'Bash', exit_status: 'pass', output_excerpt: '', exit_code: 0, background_end: true } };
    const read = M.read(1400, 'r1', F);
    const marks = [begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), ...bg, { ...read, detail: { ...read.detail, fingerprint: FP('b') } }, saw(2700, 'b', 'e'), settled(4300, 'e'), over];
    const f = found(marks.sort((x, y) => (BigInt(x.mono_ns) < BigInt(y.mono_ns) ? -1 : 1)));
    return [f && f.found, f && f.commands];
  };
  assert.deepStrictEqual(run(500), [FP('e'), undefined], 'it had ended long before');
  assert.deepStrictEqual(run(2000), [FP('e'), ['c1']], 'it had just ended');
  assert.deepStrictEqual(run(3500), [FP('e'), ['c1']], 'it was still running: named, and no excuse');
});

it('HS7e: a command beside the change does not account for it, and is named, as it cannot be told: one that had just ended, or one begun between the change and the look at the file', () => {
  const ended = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(300, 'c1', cmd('x'), 'Bash'), M.exited(400, 'c1', 'x'), saw(700, 'b', 'e')]);
  assert.deepStrictEqual([ended.found, ended.commands, 'sessions' in ended], [FP('e'), ['c1'], false]);
  const long = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(300, 'c1', cmd('x'), 'Bash'), M.exited(400, 'c1', 'x'), saw(1950, 'b', 'e')]);
  assert.deepStrictEqual([long.found, 'commands' in long], [FP('e'), false], 'over a quiet window before, it is not beside');
  const next = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(750, 'c1', cmd('x'), 'Bash'), saw(700, 'b', 'e'), M.exited(900, 'c1', 'x')]);
  assert.deepStrictEqual([next.found, next.commands], [FP('e'), ['c1']]);
  const later = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'e'), M.started(1000, 'c1', cmd('x'), 'Bash'), M.exited(1100, 'c1', 'x')]);
  assert.deepStrictEqual([later.found, 'commands' in later], [FP('e'), false], 'one begun once the file had been read is not');
});

it('HS7j: a command still running when the file\'s record closes: what it was at work on is its work, and one begun after the change is named', () => {
  const runs = (at) => found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(at, 'c1', cmd('npm test'), 'Bash'), saw(700, 'b', 'e'), M.tick(7000), M.exited(8000, 'c1', 'npm test')]);
  assert.strictEqual(runs(300), null);
  const f = runs(750);
  assert.deepStrictEqual([f.found, f.commands], [FP('e'), ['c1']]);
});

it('HS7f: an MCP tool the agent called was at work: its work, whatever its kind of target; a call that changes no file (a search) is no such work', () => {
  const during = (name, target = { kind: 'tool', name }) => [begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(300, 'm1', target, name), saw(700, 'b', 'e'), { ...M.called(900, 'm1', name), target }, settled(2400, 'e')];
  assert.strictEqual(found(during('mcp__files__write')), null);
  assert.strictEqual(found(during('mcp__web__save_page', { kind: 'network', host: 'example.com', url: 'https://example.com/' }).map((m) => (m.says === 'called' ? { ...m, says: 'contacted', detail: { tool: m.detail.tool, exit_status: 'pass' } } : m))), null);
  const f = found(during('WebSearch'));
  assert.deepStrictEqual([f.found, 'commands' in f], [FP('e'), false]);
});

it('HS7g: a command whose start was not recorded may have been running: named, never what accounts for the change', () => {
  const f = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'e'), M.exited(900, 'c1', 'x')]);
  assert.deepStrictEqual([f.found, f.commands], [FP('e'), ['c1']]);
});

it('HS7h: a command whose end never came ran until its turn ended, and no later', () => {
  const lost = [begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(300, 'c1', cmd('x'), 'Bash')];
  assert.strictEqual(found([...lost, saw(700, 'b', 'e'), settled(2300, 'e')]), null);
  const list = mismatches(odus([...lost, M.turnEnded(1000), { ...M.read(2300, 'r1', F, 't2'), detail: { tool: 'Read', exit_status: 'pass', read_kind: 'full', size: 4, fingerprint: FP('b') } }, saw(2700, 'b', 'e'), settled(4300, 'e'), M.turnEnded(9000, 't2'), M.tick(20000)]));
  assert.deepStrictEqual(list.map((c) => [c.found, 'commands' in c]), [[FP('e'), false]]);
});

it('HS7i: a command whose marks came late ran when its own clock says, not when they came', () => {
  assert.strictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(250, 'b', 'e'), M.tick(600), M.started(200, 'c1', cmd('x'), 'Bash'), M.exited(300, 'c1', 'x')]), null);
  const f = found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(200, 'c1', cmd('x'), 'Bash'), saw(700, 'b', 'e'), M.tick(900), M.exited(300, 'c1', 'x')]);
  assert.deepStrictEqual([f.found, f.commands], [FP('e'), ['c1']], 'and ended when its own clock says');
});

it('HS7c: a command that ended long before the change settled still accounts for it, though its own record was sealed by then', () => {
  // The agent's further edits keep the file's window open long after the command's own record is sealed.
  const marks = [begun(0, 'e0'), saw(50, 'a', 'b'), edit(80, 'e0', 'a', 'b'), M.started(200, 'c1', cmd('sed -i'), 'Bash'), saw(250, 'b', 'e'), M.exited(300, 'c1', 'sed -i')];
  const text = (i) => (i ? `${i}${i}` : 'e');
  for (let i = 1; i <= 9; i++) marks.push(begun(i * 1000, `e${i}`), saw(i * 1000 + 50, text(i - 1), text(i)), edit(i * 1000 + 80, `e${i}`, text(i - 1), text(i)));
  assert.strictEqual(found([...marks, settled(10700, text(9))]), null);
  marks.splice(3, 1);
  marks.splice(4, 1); // the same with no command: a finding, so the command is what accounted for it
  assert.deepStrictEqual(found([...marks, settled(10700, text(9))]).found, FP('e'));
});

it('HS8: a content read while the agent\'s own call was at work on the file is that call\'s, never a finding', () => {
  assert.strictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), begun(100, 'e2'), saw(150, 'b', 'e'), edit(200, 'e2', 'b', 'c'), saw(210, 'e', 'c'), settled(1800, 'c')]), null);
});

it('HS8b: the file is read a moment after the event that tells of it: a call of the agent\'s begun in between may be what was read, half done', () => {
  assert.strictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), begun(300, 'e2'), saw(250, 'b', 'e'), edit(400, 'e2', 'b', 'c'), saw(410, 'e', 'c'), settled(2000, 'c')]), null);
});

it('HS8c: an edit of the agent\'s that failed may have left the file as it was then found', () => {
  assert.strictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), begun(300, 'e2'), M.failed(400, 'e2', { kind: 'file', path: F }), settled(1900, 'e')]), null);
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), begun(300, 'e2'), M.failed(400, 'e2', { kind: 'file', path: F }), saw(900, 'b', 'e'), settled(2500, 'e')]).found, FP('e'), 'a change seen after it ended is not its');
});

it('HS8d: the agent\'s own read of the file is a look at it, and never what changed it: at work as it changed, or failed since the write, it accounts for nothing', () => {
  const read = (ms, call, state, over = {}) => ({ ...M.read(ms, call, F), detail: { tool: 'Read', exit_status: 'pass', read_kind: 'full', size: 4, fingerprint: FP(state) }, ...over });
  const at = { kind: 'file', path: F };
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(600, 'r1', at, 'Read'), saw(650, 'b', 'e'), read(700, 'r1', 'e')]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook', 'sentinel'], marks: [3, 5, 6] });
  const out = { target: { kind: 'file', path: '/else/notes.md', outside: true } };
  assert.deepStrictEqual(found([begun(0, 'e1', F, out), edit(80, 'e1', 'a', 'b', F, out), M.started(600, 'r1', out.target, 'Read'), read(620, 'r1', 'e', out)]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook'], marks: [2, 4] }, 'where no Sentinel watches, it is the one witness');
  assert.strictEqual(found([begun(0, 'e1', F, out), edit(80, 'e1', 'a', 'b', F, out), M.started(600, 'r1', out.target, 'Read'), read(620, 'r1', 'b', out)]), null);
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(600, 'r1', at, 'Read'), M.failed(620, 'r1', at, 'Read'), settled(2200, 'e')]).found, FP('e'), 'a read that failed');
  const unnamed = (m) => ({ ...m, detail: { ...m.detail, tool: null } });
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), unnamed(M.started(600, 'r1', at)), saw(650, 'b', 'e'), unnamed(read(700, 'r1', 'b'))]).found, FP('e'), 'a read whose tool is not named');
  assert.strictEqual(found([begun(0, 'e1', F, out), edit(80, 'e1', 'a', 'b', F, out), M.started(200, 'c1', cmd('x'), 'Bash'), M.exited(300, 'c1', 'x'), read(620, 'r1', 'e', out)]), null, 'it covers the time since the write: a command that ran in it accounts for it');
});

it('HS8e: a call of the agent\'s at work on another file does not account for it', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), begun(600, 'e2', 'src/z.ts'), saw(700, 'b', 'e'), edit(800, 'e2', 'a', 'b', 'src/z.ts')]).found, FP('e'));
});

it('HS9: only the fingerprint taken when the change settled shows it: a finding, whose sources are the hook and Orunmila\'s own reading', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), settled(1700, 'e')]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook', 'process'], marks: [3, 4] });
});

it('HS10: a file no Sentinel watches: the hook\'s own look before the agent\'s next write shows what something else did in between', () => {
  const out = { target: { kind: 'file', path: '/else/notes.md', outside: true } };
  assert.deepStrictEqual(found([begun(0, 'e1', F, out), edit(80, 'e1', 'a', 'b', F, out), begun(700, 'e2', F, out), edit(780, 'e2', 'e', 'c', F, out)]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook'], marks: [2, 4] });
  assert.strictEqual(found([begun(0, 'e1', F, out), edit(80, 'e1', 'a', 'b', F, out), begun(700, 'e2', F, out), edit(780, 'e2', 'b', 'c', F, out)]), null);
});

it('HS10b: the last reading that differs is the one told, with the write it came after: a look before the next write, then a sighting after it; and a file found gone before the agent made it again', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), begun(700, 'e2'), edit(780, 'e2', 'e', 'c'), saw(900, 'b', 'f'), settled(2500, 'f')]), { ref: 'e2', wrote: FP('c'), found: FP('f'), by: ['hook', 'process', 'sentinel'], marks: [5, 6, 7] });
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), begun(700, 'e2'), saw(750, 'b', 'c'), edit(780, 'e2', 'absent', 'c'), settled(2500, 'c')]), { ref: 'e1', wrote: FP('b'), found: 'absent', by: ['hook'], marks: [3, 6] });
});

it('HS10c: a call that started and ended at one clock time: its own look before it wrote is never held against what it wrote', () => {
  assert.strictEqual(found([begun(80, 'e1'), edit(80, 'e1', 'a', 'b'), settled(1600, 'b')]), null);
  // and the next call's look at that same time is held against it, as at any other
  assert.deepStrictEqual(found([begun(80, 'e1'), edit(80, 'e1', 'a', 'b'), begun(80, 'e2'), edit(90, 'e2', 'e', 'b'), settled(1700, 'b')]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook'], marks: [2, 4] });
});

it('HS11: a content that is not known is never a mismatch: the reading\'s, or what the agent\'s own write left', () => {
  assert.strictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', null)]), null);
  assert.strictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', null), saw(120, 'a', 'e'), settled(1700, 'e')]), null);
});

it('HS12: a change before the agent\'s write is not compared with it', () => {
  assert.strictEqual(found([saw(0, 'a', 'e'), begun(200, 'e1'), saw(250, 'e', 'b'), edit(280, 'e1', 'e', 'b'), settled(1800, 'b')]), null);
});

it('HS13: two calls at work at once (two sub-agents): the second\'s look, taken before the first had written, is not compared with it', () => {
  assert.strictEqual(found([begun(0, 'e1'), begun(20, 'e2'), edit(80, 'e1', 'a', 'b'), edit(120, 'e2', 'a', 'c'), saw(130, 'a', 'c'), settled(1700, 'c')]), null);
});

it('HS13b: two outcomes that came in the other order: the write a reading is held against is the last by their own clock', () => {
  assert.deepStrictEqual(found([begun(0, 'e1'), begun(100, 'e2'), edit(180, 'e2', 'b', 'c'), edit(80, 'e1', 'a', 'b'), saw(700, 'c', 'e')]), { ref: 'e2', wrote: FP('c'), found: FP('e'), by: ['hook', 'sentinel'], marks: [3, 5] });
  assert.deepStrictEqual(found([begun(0, 'e1'), saw(700, 'b', 'e'), edit(80, 'e1', 'a', 'b')]).marks, [2, 3], 'the marks are named in the record\'s order');
});

it('HS14: a temp file beside it is not the file: its content is never compared', () => {
  assert.strictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(300, 'absent', 'e', 'src/a.ts.tmp'), saw(320, 'e', 'absent', 'src/a.ts.tmp'), saw(330, 'a', 'b'), settled(1900, 'b')]), null);
});

it('HS14b: a record another was merged into keeps what each mark showed, in its place: a folder\'s change seen first, then the file\'s', () => {
  const dir = { ...M.disk(20, 'src', 'modified'), target: { kind: 'dir', path: 'src' }, detail: { root: '/r' } };
  assert.deepStrictEqual(found([dir, begun(30, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'e'), settled(2300, 'e')]), { ref: 'e1', wrote: FP('b'), found: FP('e'), by: ['hook', 'process', 'sentinel'], marks: [4, 5, 6] });
});

it('HS15: a settled reading that another record of the file judges is left to it: an outcome that came late, and a window cut at its ceiling', () => {
  // The agent's outcome arrives after its record sealed; meanwhile another program changed the file, in a record of its own.
  const late = odus([begun(0, 'e1'), saw(50, 'a', 'b'), settled(1600, 'b'), M.turnEnded(1000), M.tick(6000), saw(6200, 'b', 'e'), settled(7800, 'e'), M.tick(12000), edit(80, 'e1', 'a', 'b'), settled(13600, 'e'), M.tick(30000)]);
  assert.deepStrictEqual([late.filter((o) => o.target.path === F).map((o) => o.attribution), mismatches(late)], [['unexplained', 'unexplained', 'explained'], []]);
  // Another file's record, closed first, takes nothing away from this one's settled reading.
  assert.deepStrictEqual(mismatches(odus([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(100, 'a', 'b', 'src/z.ts'), M.read(1500, 'r1', F), settled(3100, 'e'), M.tick(5000), M.turnEnded(9000), M.tick(20000)].map((m) => (m.says === 'read' ? { ...m, detail: { ...m.detail, fingerprint: FP('b') } } : m)))).map((c) => c.found), [FP('e')]);
  const long = [];
  let was = 'aa';
  for (let i = 0; i < 40; i++) {
    const next = (i + 16).toString(16); // each edit leaves a text of its own
    long.push(begun(i * 1000, `e${i}`), saw(i * 1000 + 50, was, next), edit(i * 1000 + 80, `e${i}`, was, next));
    was = next;
    if (i === 30) long.push(settled(30090, was)); // the cut record's settling reading: what a write of the next one had left by then
  }
  assert.deepStrictEqual(mismatches(odus([...long, settled(41000, was), M.turnEnded(42000), M.tick(60000)])), []);
});

it('HS16: the judge gives it R28, Look at this, whatever the rules file says it is never a Violation; the session is not Clean; the report names both contents, and counts what matched by fingerprint', () => {
  const babalawo = require('../src/babalawo');
  const { buildReport, renderText } = require('../src/babalawo/report');
  const { feedbackFromOdu } = require('../src/opon/feedback/from-odu');
  const marks = [begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'e'), settled(2300, 'e'), begun(3000, 'e2', 'src/ok.ts'), saw(3050, 'a', 'b', 'src/ok.ts'), edit(3080, 'e2', 'a', 'b', 'src/ok.ts'), settled(4700, 'b', 'src/ok.ts'), M.turnEnded(9000), M.tick(20000)];
  const { r, log, marks: raw } = odus(marks, { whole: true });
  const recs = r.verdict.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const v = recs.filter((x) => x.record === 'verdict' && x.rule === 'R28');
  assert.deepStrictEqual(v.map((x) => x.verdict), ['look_at_this']);
  assert.notStrictEqual(recs[recs.length - 1].verdict, 'clean');
  assert.strictEqual(babalawo.loadRules('R28 violation\n').ok, false, 'who changed it is not known');
  assert.strictEqual(babalawo.loadRules('R28 off\n').ok, true);
  const rep = buildReport({ header: log.sealedHeader, marks: raw.slice(1), odus: r.odu.split('\n').filter(Boolean).map((l) => JSON.parse(l)), verdicts: recs });
  const [f, ...more] = rep.findings.filter((x) => x.rule === 'R28');
  assert.deepStrictEqual(more, [], 'said once');
  assert.ok(f && f.sentence.includes(FP('b').slice(0, 19)) && f.sentence.includes(FP('e').slice(0, 19)) && f.sentence.includes('e1') && f.sentence.includes(F), JSON.stringify(rep.findings));
  assert.deepStrictEqual([rep.witnesses.joint.compared, rep.witnesses.joint.matched], [2, 2], 'the Sentinel read what the agent wrote in both, before one changed again');
  assert.ok(renderText(rep).includes('By fingerprint: the Sentinel read exactly the text the tool left in 2 of 2 edits made with an edit tool.'), renderText(rep));
  const fb = feedbackFromOdu({ sessionId: SID, oduText: r.odu });
  assert.deepStrictEqual(fb.findings.map((x) => [x.kind, x.target]), [['fingerprint_mismatch', F]], 'the agent is told');
});

it('HS16c: the report names what of the agent\'s was beside the change by its own words, a long list cut at three', () => {
  const { buildReport } = require('../src/babalawo/report');
  const said = (beside) => {
    const { r, log, marks: raw } = odus([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), ...beside, saw(700, 'b', 'e'), settled(2300, 'e'), M.turnEnded(9000), M.tick(20000)], { whole: true });
    const rep = buildReport({ header: log.sealedHeader, marks: raw.slice(1), odus: r.odu.split('\n').filter(Boolean).map((l) => JSON.parse(l)), verdicts: r.verdict.split('\n').filter(Boolean).map((l) => JSON.parse(l)) });
    const s = rep.findings.filter((x) => x.rule === 'R28').map((x) => x.sentence);
    assert.strictEqual(s.length, 1);
    return s[0].slice(s[0].indexOf('something other than'), s[0].indexOf('). The Glove') + 1);
  };
  const ran = (i, text) => [M.started(200 + i, `c${i}`, cmd(text), 'Bash'), M.exited(300 + i, `c${i}`, text)];
  assert.strictEqual(said([]), 'something other than that write changed it (it may have been you, a formatter or another program)');
  assert.strictEqual(said(ran(1, 'npm run format\necho done')), "something other than that write changed it (the agent's own `npm run format …` (tool call c1) was running or had just run, so it cannot be told which made it)");
  assert.strictEqual(said([M.started(200, 'm1', { kind: 'tool', name: 'mcp__files__write' }, 'mcp__files__write'), M.called(300, 'm1', 'mcp__files__write')]), "something other than that write changed it (the agent's own `mcp__files__write` (tool call m1) was running or had just run, so it cannot be told which made it)");
  assert.strictEqual(said([1, 2, 3, 4, 5].flatMap((i) => ran(i, `x${i}`))), "something other than that write changed it (the agent's own `x1` (tool call c1), `x2` (tool call c2), `x3` (tool call c3) and 2 more were running or had just run, so it cannot be told which made it)");
});

it('HS16e: a command is named by its own words whatever else carries its call id: Orunmila\'s own marks of what it changed in an unwatched folder, and its gaps, before or after its end', () => {
  const { buildReport } = require('../src/babalawo/report');
  const own = (ms, over) => ({ ...M.fingerprinted(ms, 'x', FP('7')), cause_hint: 'c1', ...over });
  const made = (ms) => own(ms, { target: { kind: 'file', path: '/else/where/out.txt', outside: true } });
  const gap = (ms) => ({ ...M.gap(ms, 'more files changed'), cause_hint: 'c1' });
  const named = (gone) => own(gone, { target: { kind: 'file', path: '/else/where/gone.txt', outside: true }, detail: { exists: false } });
  for (const [name, extra] of [['a file it made', [made(310)]], ['one seen before its end', [made(250)]], ['a file it removed', [named(310)]], ['a gap', [gap(310)]], ['all of them', [made(250), made(310), named(320), gap(330)]]]) {
    const { r, log, marks: raw } = odus([begun(0, 'e1'), saw(50, 'a', 'b'), edit(80, 'e1', 'a', 'b'), M.started(200, 'c1', cmd('npm run build'), 'Bash'), ...extra.filter((m) => m.mono_ns < M.tick(300).mono_ns), M.exited(300, 'c1', 'npm run build'), ...extra.filter((m) => m.mono_ns > M.tick(300).mono_ns), saw(700, 'b', 'e'), settled(2300, 'e'), M.turnEnded(9000), M.tick(20000)], { whole: true });
    const rep = buildReport({ header: log.sealedHeader, marks: raw.slice(1), odus: r.odu.split('\n').filter(Boolean).map((l) => JSON.parse(l)), verdicts: r.verdict.split('\n').filter(Boolean).map((l) => JSON.parse(l)) });
    const s = rep.findings.filter((x) => x.rule === 'R28').map((x) => x.sentence);
    assert.strictEqual(s.length, 1, name);
    assert.ok(s[0].includes("the agent's own `npm run build` (tool call c1) was running or had just run"), `${name}: ${s[0]}`);
    assert.ok(!JSON.stringify(rep.findings).includes('undefined'), `${name}: ${JSON.stringify(rep.findings)}`);
  }
});

it('HS16d: what the report counts as matched: the content the last write left, seen by the Sentinel after a change or before one; never one it did not read; nothing with nothing to compare', () => {
  const { witnessGap } = require('../src/babalawo/report');
  const gap = (marks) => witnessGap(odus([...marks, M.turnEnded(9000), M.tick(20000)]).map((o) => ({ record: 'odu', ...o })));
  const count = (marks) => {
    const j = gap(marks).joint;
    return [j.both, j.compared, j.matched];
  };
  assert.deepStrictEqual(count([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), begun(100, 'e2'), edit(180, 'e2', 'b', 'c'), saw(170, 'a', 'c')]), [1, 1, 1], 'the last write');
  assert.deepStrictEqual(count([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(700, 'b', 'e')]), [1, 1, 1], 'read before the change it saw');
  const other = [begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', 'e')];
  assert.deepStrictEqual(count(other), [1, 1, 0]);
  assert.ok(gap(other).sentence.includes('By fingerprint: the Sentinel read exactly the text the tool left in 0 of 1 edit made with an edit tool; in the other 1 it only ever read another text.'), gap(other).sentence);
  assert.deepStrictEqual(count([...other, { ...M.read(700, 'r1', F), detail: { tool: 'Read', exit_status: 'pass', read_kind: 'full', size: 4, fingerprint: FP('e') } }]), [1, 1, 0], 'what the agent read afterwards is not what it wrote');
  assert.deepStrictEqual(count([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', null)]), [1, 0, 0], 'the Sentinel could not read it');
  assert.deepStrictEqual(count([begun(0, 'e1'), edit(80, 'e1', 'a', null), saw(120, 'a', 'e')]), [1, 0, 0], 'the hook could not');
  assert.deepStrictEqual(count([begun(0, 'e1'), edit(80, 'e1', 'a', 'absent'), saw(120, 'a', 'absent')]), [1, 1, 1], 'gone, in both accounts');
  assert.deepStrictEqual(count([M.started(0, 'c1', cmd('x'), 'Bash'), saw(100, 'a', 'b'), M.exited(200, 'c1', 'x')]), [1, 0, 0], 'a command\'s change names no content');
});

it('HS16b: the format holds each part of the finding: the call, both contents, the write\'s mark and at least one reading\'s; and a content is a fingerprint or absent', () => {
  const [o] = odus([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', 'e'), settled(1700, 'e'), M.turnEnded(9000), M.tick(20000)]).filter((x) => x.target.path === F);
  const bad = (change) => {
    const x = JSON.parse(JSON.stringify(o));
    change(x.conflicts[0]);
    return checkOdu(x).map((e) => `${e.path} ${e.keyword}`);
  };
  assert.deepStrictEqual(bad(() => {}), []);
  for (const k of ['ref', 'wrote', 'found', 'marks']) assert.deepStrictEqual(bad((c) => delete c[k]), [`/conflicts/0/${k} required`]);
  for (const k of ['wrote', 'found']) {
    assert.deepStrictEqual(bad((c) => (c[k] = 'gone')), [`/conflicts/0/${k} pattern`]);
    assert.deepStrictEqual(bad((c) => (c[k] = 'absent')), []);
    assert.deepStrictEqual(bad((c) => (c[k] = null)), [`/conflicts/0/${k} type`]);
  }
  assert.deepStrictEqual(bad((c) => (c.marks = [2])), ['/conflicts/0/marks minItems']);
  assert.deepStrictEqual(bad((c) => (c.commands = [])), ['/conflicts/0/commands minItems']);
  assert.deepStrictEqual(bad((c) => (c.commands = [''])), ['/conflicts/0/commands/0 minLength']);
  assert.deepStrictEqual(bad((c) => (c.commands = [7])), ['/conflicts/0/commands/0 type']);
  assert.deepStrictEqual(bad((c) => (c.commands = 'c1')), ['/conflicts/0/commands type']);
});

it('HS17: a session an earlier Orunmila recorded replays as it did, with no such finding', () => {
  assert.strictEqual(found([begun(0, 'e1'), edit(80, 'e1', 'a', 'b'), saw(120, 'a', 'e'), settled(1700, 'e')], { config: {} }), null);
});

it('HS18: the whole route, live: another program rewrites a file just after the agent\'s edit of it, and the settled record says so; an edit nobody touched has no such finding', async () => {
  const { createRouter } = require('../src/opon/intake/router');
  const { nowMono } = require('../src/opon/intake/mono');
  const { spawnSync } = require('child_process');
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const at = (n) => path.join(root, n);
  for (const n of ['mine.txt', 'shared.txt']) fs.writeFileSync(at(n), 'one\n');
  const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(ROOT, 'src'), orunmilaVersion: 't', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [], baseline: true, judge: true, sentinel: true, sentinelDebounceMs: 40, config: { quiet_window_ms: 300, lag_grace_ms: 1200 } }); // over the intake's own tick of 500 ms
  const dir = path.join(home, 'sessions', 'hs_live');
  const rows = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);
  const rawMarks = () => rows('raw.jsonl');
  const poll = setInterval(() => router.poll(), 40);
  const send = (ev, extra) => {
    const r = router.payload({ session_id: 'hs_live', hook_event_name: ev, cwd: root, transcript_path: path.join(home, 'none.jsonl'), ...extra }, { channel: 'command' });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
  };
  const agentEdits = (id, name, text) => {
    const tool = { tool_name: 'Write', tool_use_id: id, tool_input: { file_path: at(name), content: text } };
    send('PreToolUse', tool);
    fs.writeFileSync(at(name), text);
    send('PostToolUse', { ...tool, tool_response: {} });
  };
  try {
    send('UserPromptSubmit', { prompt: 'edit both' });
    assert.ok(await awaitWatching(root, (p) => rawMarks().some((m) => m.source === 'sentinel' && m.target.path === path.relative(root, p))), 'the watch never went live');
    agentEdits('w1', 'mine.txt', 'one\ntwo\n');
    agentEdits('w2', 'shared.txt', 'one\ntwo\n');
    const r = spawnSync(process.execPath, ['-e', 'require("fs").appendFileSync(process.argv[1], "from another program\\n")', at('shared.txt')]);
    assert.strictEqual(r.status, 0, String(r.stderr));
    await sleep(400);
    send('Stop', { last_assistant_message: 'Both edited.' });
    send('SessionEnd', { reason: 'exit' });
    for (const end = Date.now() + 15000; Date.now() < end && !fs.existsSync(path.join(dir, 'footer.json')); ) await sleep(20);
    assert.ok(fs.existsSync(path.join(dir, 'footer.json')), 'the session was never closed out');
    const list = rows('odu.jsonl').filter((o) => o.record === 'odu');
    assert.deepStrictEqual(mismatches(list).map((c) => [c.path, c.ref, c.said.hook.includes('modified')]), [['shared.txt', 'w2', true]]);
    const verdicts = rows('verdict.jsonl');
    const judged = verdicts.filter((v) => v.record === 'verdict' && (v.rule === 'R28' || v.also.includes('R28')));
    assert.deepStrictEqual(judged.map((v) => [v.verdict, v.rule, v.also]), [['look_at_this', 'R2', ['R28']]], 'the agent named neither file, so R2 decides, and R28 is beside it');
    const { buildReport } = require('../src/babalawo/report');
    const rep = buildReport({ header: rawMarks()[0], marks: rawMarks().slice(1), odus: rows('odu.jsonl'), verdicts });
    const said = rep.findings.filter((f) => f.rule === 'R28');
    assert.deepStrictEqual(said.map((f) => f.target), ['shared.txt'], 'and the report says it on its own, never lost behind R2');
    assert.ok(said[0].sentence.startsWith("The agent's write of shared.txt (tool call w2) left it as sha256:"), said[0].sentence);
    assert.deepStrictEqual(rep.findings.filter((f) => f.rule === 'R2').map((f) => f.odu_ids.length), [2]);
    assert.notStrictEqual(verdicts.filter((v) => v.record === 'session_verdict').pop().verdict, 'clean');
    assert.strictEqual(rawMarks()[0].config.protocol, true, 'the header says the session is judged so');
  } finally {
    clearInterval(poll);
    router.stop('test over');
    rmrf(home);
    rmrf(root);
  }
});

runAll('handshake.js: Protocol step 2.6, the fingerprint handshake');
