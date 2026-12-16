// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/spool.js — NL1, step 1.2 of the 2026-12-16 plan (no silent loss): how the intake reads the notes the hook sender
 * leaves for payloads it could not hand over (src/opon/intake/spool.js). The sender's side, and the intake naming them
 * in a real session log, are in test/intake-send.js. Every note here is made up; nothing reads recorded data.
 */

const { assert, fs, path, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const { readSpool, wordsFor, drainSpool, SPOOL_MAX, HOLD_MS } = require('../src/opon/intake/spool');

const T0 = Date.parse('2026-12-16T01:00:00.000Z');
const at = (ms) => new Date(T0 + ms).toISOString();

function withSpool(fn) {
  return () => {
    const base = tmpDir();
    const dir = path.join(base, 'spool');
    fs.mkdirSync(dir, { recursive: true });
    let n = 0;
    const put = (note, name = `${T0 + n}-1-${String(n++).padStart(8, '0')}.json`) => {
      fs.writeFileSync(path.join(dir, name), typeof note === 'string' ? note : JSON.stringify(note) + '\n');
      return name;
    };
    const drain = (held, more = {}) => {
      const gaps = [];
      const errors = [];
      const r = drainSpool({ dir, held, gapIn: (id, words) => gaps.push([id, words]), error: (words) => errors.push(words), now: T0 + 60000, ...more });
      return { r, gaps, errors };
    };
    try {
      fn({ dir, put, drain });
    } finally {
      rmrf(base);
    }
  };
}
const note = (more) => ({ at: at(0), why: 'deadline', bytes: 2048, session_id: 'ses_a', event: 'PostToolUse', tool: 'Write', call_id: 'toolu_1', ...more });

it('NL1: no spool is no loss: nothing read, nothing named', () => {
  const base = tmpDir();
  try {
    assert.deepStrictEqual(readSpool(path.join(base, 'none')), { notes: [], full: false, unreadable: [] });
    const said = [];
    assert.deepStrictEqual(drainSpool({ dir: path.join(base, 'none'), held: ['ses_a'], gapIn: (...a) => said.push(a), error: (w) => said.push(w) }), { named: 0, logged: 0, left: 0 });
    assert.deepStrictEqual(said, []);
  } finally {
    rmrf(base);
  }
});

it(
  "NL1: a held session's notes become one gap in its log, naming how many, when, why and which events, and they go",
  withSpool(({ dir, put, drain }) => {
    put(note({ at: at(0) }));
    put(note({ at: at(1500), why: 'no_intake', event: 'UserPromptSubmit', tool: null, call_id: null }));
    put(note({ at: at(3000), call_id: 'toolu_1' }));
    const { r, gaps, errors } = drain(['ses_a']);
    assert.deepStrictEqual(r, { named: 3, logged: 0, left: 0 });
    assert.deepStrictEqual(errors, []);
    assert.deepStrictEqual(gaps, [
      [
        'ses_a',
        `3 hook payloads of this session never reached the intake, sent from ${at(0)} to ${at(3000)} (2 x the intake did not take the line within the sender's 1 s, no intake was running): 2 x PostToolUse (Write toolu_1), UserPromptSubmit. Their marks are not in this record`,
      ],
    ]);
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'each note named is removed');
  }),
);

it(
  "NL1: a session the intake does not hold keeps its notes, in case it starts, up to a day; then they go to the error log",
  withSpool(({ dir, put, drain }) => {
    put(note({ session_id: 'ses_b' }));
    const early = drain(['ses_a'], { now: T0 + HOLD_MS });
    assert.deepStrictEqual([early.r, early.gaps, early.errors], [{ named: 0, logged: 0, left: 1 }, [], []]);
    assert.strictEqual(fs.readdirSync(dir).length, 1, 'kept');
    const late = drain(['ses_a'], { now: T0 + HOLD_MS + 1 });
    assert.deepStrictEqual([late.r, late.gaps], [{ named: 0, logged: 1, left: 0 }, []]);
    assert.deepStrictEqual(late.errors, [`1 hook payload of session ses_b never reached the intake, sent at ${at(0)} (the intake did not take the line within the sender's 1 s): PostToolUse (Write toolu_1). Their marks are not in this record`]);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  }),
);

it(
  "F7 (Fable's 1.2.1 check): a note of a session not held whose time cannot be read goes to the error log, never waits for ever",
  withSpool(({ dir, put, drain }) => {
    put(note({ session_id: 'ses_b', at: 'not a time' }));
    const { r, gaps, errors } = drain(['ses_a']);
    assert.deepStrictEqual([r, gaps], [{ named: 0, logged: 1, left: 0 }, []]);
    assert.deepStrictEqual(errors, ["1 hook payload of session ses_b never reached the intake, sent at not a time (the intake did not take the line within the sender's 1 s): PostToolUse (Write toolu_1). Their marks are not in this record"]);
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'it goes, so it never counts toward the spool limit for ever');
    const later = put(note({ session_id: 'ses_b', at: new Date(T0 + HOLD_MS + 120000).toISOString() }));
    assert.deepStrictEqual(drain(['ses_a']).r, { named: 0, logged: 0, left: 1 }, 'a time ahead of the clock still waits, as a readable one does');
    assert.deepStrictEqual(fs.readdirSync(dir), [later]);
  }),
);

it(
  'NL1: a note naming no session (a payload that was not JSON, or a hook that could not read its stdin) goes to the error log at once',
  withSpool(({ dir, put, drain }) => {
    put(note({ session_id: null, event: null, tool: null, call_id: null, why: 'stdin' }));
    const { r, gaps, errors } = drain(['ses_a']);
    assert.deepStrictEqual([r, gaps], [{ named: 0, logged: 1, left: 0 }, []]);
    assert.deepStrictEqual(errors, [`1 hook payload naming no session never reached the intake, sent at ${at(0)} (the hook could not read its payload): a payload with no event name. Their marks are not in this record`]);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  }),
);

it(
  'NL1: a note that cannot be read is named in the error log and removed, never skipped in silence; other files are left',
  withSpool(({ dir, put, drain }) => {
    const bad = put('{"at": "half a no');
    const notNote = put('[1,2]');
    put('left alone', 'README');
    put(note({}));
    const { r, gaps, errors } = drain(['ses_a']);
    assert.deepStrictEqual(r, { named: 1, logged: 0, left: 0 });
    assert.strictEqual(gaps.length, 1);
    assert.deepStrictEqual(errors, [bad, notNote].map((n) => `a note in the intake's spool (${n}) could not be read; a hook payload may have been lost unnamed`));
    assert.deepStrictEqual(fs.readdirSync(dir), ['README']);
  }),
);

it(
  'NL1: a full spool is named once, with the first notes named, and its marker goes; while notes still wait, it waits with them',
  withSpool(({ dir, put, drain }) => {
    put(note({ session_id: 'ses_b' }));
    put('', 'full');
    const waiting = drain(['ses_a']);
    assert.deepStrictEqual([waiting.r, waiting.errors], [{ named: 0, logged: 0, left: 1 }, []]);
    assert.ok(fs.readdirSync(dir).includes('full'), 'the marker waits with the notes');
    const named = drain(['ses_b']);
    assert.deepStrictEqual(named.r, { named: 1, logged: 0, left: 0 });
    assert.ok(named.gaps[0][1].endsWith(`; the spool was full (${SPOOL_MAX} notes), so later payloads, of this session or another, were lost and left no note`), named.gaps[0][1]);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
  }),
);

it(
  'NL1: a full spool with no note left is named in the error log, once',
  withSpool(({ dir, put, drain }) => {
    put('', 'full');
    const { r, gaps, errors } = drain([]);
    assert.deepStrictEqual([r, gaps], [{ named: 0, logged: 0, left: 0 }, []]);
    assert.deepStrictEqual(errors, [`the intake's spool was full (${SPOOL_MAX} notes), so later hook payloads were lost and left no note`]);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    assert.deepStrictEqual(drain([]).errors, [], 'named once');
  }),
);

it(
  'NL1: a gap names at most 20 different events, then how many more, so a full spool never makes a huge mark',
  withSpool(({ put, drain }) => {
    for (let i = 0; i < 25; i++) put(note({ call_id: `toolu_${i}` }));
    const { gaps } = drain(['ses_a']);
    const words = gaps[0][1];
    assert.ok(words.includes('PostToolUse (Write toolu_19), and 5 more. Their marks'), words);
    assert.ok(!words.includes('toolu_20'), words);
  }),
);

it('NL1: the spool limit is the sender\'s (the sender loads no repo file, so the two are kept in step by this test)', () => {
  assert.strictEqual(SPOOL_MAX, require('../src/capture/claude-code/intake-send').SPOOL_MAX);
  assert.strictEqual(wordsFor([note({})], { id: 'ses_a' }).startsWith('1 hook payload of this session'), true);
});

it("NL1: orunmila status names the payloads waiting in the spool, the latest one's time and a full spool, and leaves its exit code as it was", () => {
  const home = tmpDir();
  try {
    const status = () => run('bin/orunmila.js', { args: ['status'], env: { ORUNMILA_HOME: home } });
    const quiet = status();
    assert.ok(!quiet.stdout.includes('never reached the intake'), 'nothing said with no spool');
    const dir = path.join(home, 'intake', 'spool');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '1-1-a.json'), JSON.stringify(note({ at: at(0) })));
    fs.writeFileSync(path.join(dir, '2-1-b.json'), JSON.stringify(note({ at: at(5000) })));
    const two = status();
    assert.ok(two.stdout.includes(`Hook payloads that never reached the intake: 2 noted, the latest sent at ${at(5000)}\x1b[0m, in ${dir}.`), two.stdout);
    assert.strictEqual(two.status, quiet.status, 'said, never a change of the exit code');
    fs.writeFileSync(path.join(dir, 'full'), '');
    assert.ok(status().stdout.includes(`2 noted, the latest sent at ${at(5000)}, and more that left no note (the spool holds ${SPOOL_MAX})`));
    assert.strictEqual(fs.readdirSync(dir).length, 3, 'status removes nothing');
  } finally {
    rmrf(home);
  }
});

runAll('spool');
