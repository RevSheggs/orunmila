// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/protocol-compare.js — PC (Protocol 1.3.0; O, 23 Dec 2026: "will protocol be compared?"). The three witnesses are
 * compared by content, not two. Where a watch covers a file, the Sentinel's reading is set against what the agent's tool
 * left (2.6). Where none does, Protocol's is: it keeps what the agent last left in each file there, looks again as each
 * command or edit begins, as a turn ends and as the session ends, and a file that no longer holds it, with no work of the
 * agent's own that accounts for it, is a finding (R28). Before this, Protocol took what it found as a command began for
 * the starting point, and said nothing.
 *
 * The router, real files, hand-built payloads in Claude Code's shapes, made-up contents. macOS, Linux and Windows alike.
 */

const { assert, fs, path, tmpDir, rmrf, slash, it, runAll } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { replayFolder } = require('../src/opon/replay');
const { nowMono } = require('../src/opon/intake/mono');

let later = 0n; // the intake's clock, moved on by t.wait
const clock = () => ({ mono: String(BigInt(nowMono()) + later), wall: new Date(Date.now() + Number(later / 1000000n)).toISOString() });

function setup(over = {}) {
  const base = fs.realpathSync.native(tmpDir('protocol-compare'));
  const [root, scratch, home, user] = ['project', 'scratch', 'home', 'user'].map((n) => path.join(base, n));
  for (const d of [root, scratch, user]) fs.mkdirSync(d);
  const file = path.join(scratch, 'a.js');
  fs.writeFileSync(file, 'one\n');
  const opts = { home, outsideHome: user, clock, checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, commandStain: true, ...over };
  const t = { base, root, scratch, file, home, router: createRouter(opts), n: 0 };
  const send = (ev, more = {}, sid = 's') => t.router.payload({ session_id: sid, transcript_path: path.join(base, 'none.jsonl'), cwd: root, hook_event_name: ev, ...more }, { channel: 'command' });
  t.send = send;
  // Moved on in steps with the intake's beat in each: one jump would read as the computer having stalled (SG2).
  t.wait = (ms) => {
    for (let i = 0; i < ms; i += 500) {
      later += 500000000n;
      t.router.poll();
    }
  };
  t.edit = (f, text, during = null) => {
    const b = { tool_name: 'Write', tool_input: { file_path: f, content: text }, tool_use_id: `w${++t.n}` };
    send('PreToolUse', b);
    fs.writeFileSync(f, text);
    if (during) during();
    send('PostToolUse', { ...b, tool_response: { filePath: f, success: true } });
    return b.tool_use_id;
  };
  t.begin = (text, cwd = root) => {
    const b = { cwd, tool_name: 'Bash', tool_input: { command: text }, tool_use_id: `c${++t.n}` };
    send('PreToolUse', b);
    return b;
  };
  t.end = (b) => send('PostToolUse', { ...b, tool_response: { stdout: '', stderr: '', interrupted: false } });
  t.run = (text, cwd, does) => { const b = t.begin(text, cwd); if (does) does(); t.end(b); return b.tool_use_id; };
  t.marks = (sid = 's') => checkLog(path.join(home, 'sessions', sid), 'raw').records.map((r) => r.rec).slice(1);
  t.found = () => t.marks().filter((m) => m.says === 'fingerprinted' && m.detail.left_by).map((m) => [m.target.path, m.detail.left_by, m.detail.stained, m.cause_hint]);
  t.odus = () => {
    t.send('Stop', { stop_hook_active: false, last_assistant_message: 'done' });
    for (let i = 0; i < 2; i++) {
      t.wait(10000); // the turn over and past every window, so each record is sealed
      t.send('UserPromptSubmit', { prompt: 'next' });
    }
    t.router.stop('test');
    const r = replayFolder(path.join(home, 'sessions', 's'));
    assert.strictEqual(r.ok, true, r.words);
    return r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l));
  };
  t.mismatch = () => t.odus().flatMap((o) => (o.conflicts || []).filter((c) => c.kind === 'fingerprint_mismatch').map((c) => ({ path: o.target.path, attribution: o.attribution, ...c })));
  send('UserPromptSubmit', { prompt: 'go' });
  return t;
}
const pc = (name, fn, over) => it(name, () => {
  const t = setup(over);
  try {
    fn(t);
  } finally {
    t.router.stop('test');
    rmrf(t.base);
  }
});
const same = (got, want) => assert.deepStrictEqual(got, want, JSON.stringify(got));

for (const [when, ms] of [['at once', 0], ['ten seconds later', 10000]]) pc(`PC1: a file outside every watch, changed ${when} after the agent wrote it, is found as the next command begins, wherever that command runs, and is a finding naming the write`, (t) => {
  const w = t.edit(t.file, 'the agent\n');
  t.wait(ms);
  fs.writeFileSync(t.file, 'someone else\n');
  t.run('ls', t.root);
  same(t.found(), [[slash(t.file), w, 'modified', null]]);
  t.wait(ms);
  t.run('ls', t.root);
  same(t.found().length, 1);
  const [c, ...rest] = t.mismatch();
  same(rest, []);
  same([c.path, c.ref, c.attribution, c.sources.includes('process'), 'commands' in c], [slash(t.file), w, ms ? 'unexplained' : 'explained', true, false]);
  assert.notStrictEqual(c.wrote, c.found);
  const marks = t.marks();
  const said = c.marks.map((n) => marks.find((m) => m.seq === n));
  same([said[0].source, said[said.length - 1].detail.left_by], ['hook', w]);
});

pc('PC2: found too as the agent next edits any file, as the turn ends, at the next prompt, and as the session ends', (t) => {
  const other = path.join(t.scratch, 'b.js');
  const spoil = () => fs.appendFileSync(t.file, 'x\n');
  const looks = [() => t.edit(other, 'b\n'), () => t.send('Stop', { stop_hook_active: false, last_assistant_message: 'done' }), () => t.send('UserPromptSubmit', { prompt: 'again' }), () => t.send('SessionEnd', { reason: 'other' })];
  const refs = [];
  for (const look of looks) {
    refs.push(t.edit(t.file, `turn ${refs.length}\n`));
    spoil();
    look();
    same(t.found().map((f) => f[1]), refs);
  }
});

for (const ms of [0, 10000]) {
  pc(`PC3: a file removed is found gone (${ms} ms on)`, (t) => {
    const w = t.edit(t.file, 'the agent\n');
    t.wait(ms);
    fs.rmSync(t.file);
    t.run('ls', t.root);
    same(t.found(), [[slash(t.file), w, 'deleted', null]]);
    same(t.mismatch().map((c) => [c.ref, c.found]), [[w, 'absent']]);
  });
}

pc('PC3b: a file the agent removed that is back', (t) => {
  const rm = t.run('rm a.js', t.scratch, () => fs.rmSync(t.file));
  t.wait(10000);
  fs.writeFileSync(t.file, 'back\n');
  t.run('ls', t.root);
  same(t.found(), [[slash(t.file), rm, 'created', null]]);
  same(t.mismatch().map((c) => [c.ref, c.wrote]), [[rm, 'absent']]);
});

pc("PC4: what one of the agent's commands left is kept the same way", (t) => {
  const c = t.run('node gen.js', t.scratch, () => fs.writeFileSync(t.file, 'by the command\n'));
  t.wait(10000);
  fs.writeFileSync(t.file, 'someone else\n');
  t.run('ls', t.root);
  same(t.found(), [[slash(t.file), c, 'modified', null]]);
  same(t.mismatch().map((x) => x.ref), [c]);
});

pc("PC5: nothing is said where nothing changed, where the bytes are the same again, or where the agent's own work accounts for it", (t) => {
  t.edit(t.file, 'the agent\n');
  t.run('ls', t.root);
  fs.writeFileSync(t.file, 'the agent\n');
  t.run('ls', t.root);
  t.edit(t.file, 'the agent again\n');
  // a command elsewhere whose words do not name the file
  const c = t.run('node gen.js', t.root, () => fs.writeFileSync(t.file, 'by the command\n'));
  same(t.marks().filter((m) => m.says === 'fingerprinted' && m.detail.stained).map((m) => [m.target.path, m.cause_hint]), [[slash(t.file), c]]);
  t.run('ls', t.root);
  same([t.found(), t.mismatch()], [[], []]);
});

pc("PC6: an edit still under way is not taken for another's, nor for a command's that ran beside it", (t) => {
  t.edit(t.file, 'first\n');
  const long = t.begin('node long.js');
  t.edit(t.file, 'second, longer\n', () => t.run('ls', t.root));
  t.end(long);
  same(t.found(), []);
  same(t.marks().filter((m) => m.says === 'fingerprinted' && m.detail.stained), []);
  same(t.mismatch(), []);
});

pc('PC7: a file a watch covers is the Sentinel\'s to compare: Protocol keeps none of it', (t) => {
  const f = path.join(t.root, 'in.js');
  t.edit(f, 'the agent\n');
  fs.writeFileSync(f, 'someone else\n');
  t.run('ls', t.root);
  same(t.found(), []);
});

pc('PC8: at most the last files kept, and with the command stain off none', (t) => {
  for (const n of ['1', '2', '3']) t.edit(path.join(t.scratch, n), n);
  for (const n of ['1', '2', '3']) fs.writeFileSync(path.join(t.scratch, n), 'changed');
  t.run('ls', t.root);
  same(t.found().map((f) => path.basename(f[0])), ['2', '3']);
}, { leftMax: 2 });
pc('PC8b: with the command stain off, nothing is looked at', (t) => {
  t.edit(t.file, 'the agent\n');
  fs.writeFileSync(t.file, 'someone else\n');
  t.run('ls', t.root);
  same(t.found(), []);
}, { commandStain: false });

it('PC9: after the intake starts again, what the agent left before is still known', () => {
  const t = setup();
  try {
    const w = t.edit(t.file, 'the agent\n');
    t.router.stop('test');
    fs.writeFileSync(t.file, 'someone else\n');
    t.router = createRouter({ home: t.home, outsideHome: path.join(t.base, 'user'), clock, checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, commandStain: true });
    t.router.resume({});
    t.run('ls', t.root);
    same(t.found(), [[slash(t.file), w, 'modified', null]]);
    same(t.mismatch().map((c) => c.ref), [w]);
  } finally {
    t.router.stop('test');
    rmrf(t.base);
  }
});

pc('PC10: the judge gives it Look at this (R28), and the report names the write and the file, not as a doubt between commands', (t) => {
  t.edit(t.file, 'the agent\n');
  t.wait(10000);
  fs.writeFileSync(t.file, 'someone else\n');
  t.run('ls', t.root);
  const odus = t.odus();
  const r = replayFolder(path.join(t.home, 'sessions', 's'));
  assert.ok(r.verdict, r.verdict_words);
  const v = r.verdict.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.rule === 'R28');
  same(v.map((x) => x.verdict), ['look_at_this']);
  const { sentence } = require('../src/babalawo/report').witnessGap(odus);
  assert.ok(sentence.includes('1 of them no longer held what the agent had left there'), sentence);
  assert.ok(!sentence.includes('more than one command'), sentence);
});

runAll('protocol-compare');
