// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/test-command.js — the project's test command, frozen at session start
 * (slice B8; brief v4 lines 283, 349 and 245's `frozen_config`; decision LD70).
 * Projects are built here in throwaway folders; no real data. The tokens below
 * are made-up strings of a secret's shape, not real keys.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const crypto = require('crypto');
const { testCommandFrom } = require('../src/opon/intake/test-command');
const { canonicalize } = require('../src/verify/canonical');
const { buildReport, renderText, renderHtml } = require('../src/babalawo/report');

const FAKE_GH = 'ghp_' + 'a1B2c3D4e5'.repeat(4).slice(0, 36);
const sha = (s) => 'sha256:' + crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

const withRoot = (fn) => () => {
  const root = fs.realpathSync(tmpDir());
  try {
    fn(root);
  } finally {
    rmrf(root);
  }
};
const writePkg = (root, pkg) => fs.writeFileSync(path.join(root, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg, null, 2));
const PKG = { name: 'p', version: '1.0.0', scripts: { test: 'node test/all.js', unit: 'node test/unit.js' }, dependencies: {} };

it(
  "the test command is package.json's scripts.test, with where it came from and a fingerprint of the scripts block",
  withRoot((root) => {
    writePkg(root, PKG);
    assert.deepStrictEqual(testCommandFrom(root), {
      text: 'node test/all.js',
      source: { path: 'package.json', key: 'scripts.test' },
      scripts_fingerprint: sha(canonicalize(PKG.scripts)),
    });
  }),
);

it(
  'no package.json, one that is not JSON, or one whose scripts is not an object: every value is null (unknown)',
  withRoot((root) => {
    const none = { text: null, source: null, scripts_fingerprint: null };
    assert.deepStrictEqual(testCommandFrom(root), none, 'no file');
    writePkg(root, '{ not json');
    assert.deepStrictEqual(testCommandFrom(root), { ...none, unread: 'not_json' }, 'not JSON');
    writePkg(root, { scripts: ['node x'] });
    assert.deepStrictEqual(testCommandFrom(root), { ...none, unread: 'malformed' }, 'scripts is an array');
    writePkg(root, 'null');
    assert.deepStrictEqual(testCommandFrom(root), { ...none, unread: 'malformed' }, 'the file is JSON null');
    writePkg(root, { name: 'p' });
    assert.deepStrictEqual(testCommandFrom(root), none, 'no scripts at all: read whole, and there is none');
    writePkg(root, '{"scripts":{"test":"node t.js","x":"\\ud800"}}');
    assert.deepStrictEqual(testCommandFrom(root), { ...none, unread: 'malformed' }, 'a block the canonical form cannot hold (a lone surrogate) is unknown, so it cannot break the header');
  }),
);

it(
  'a scripts block with no test script: no command, but the block is still frozen',
  withRoot((root) => {
    writePkg(root, { scripts: { build: 'tsc' } });
    assert.deepStrictEqual(testCommandFrom(root), { text: null, source: null, scripts_fingerprint: sha(canonicalize({ build: 'tsc' })) });
    writePkg(root, { scripts: { test: 7 } });
    assert.strictEqual(testCommandFrom(root).text, null, 'a test script that is not a string is no command');
  }),
);

it(
  'the fingerprint holds through a change outside the scripts block, another key order or other spacing, and moves with any script, one named __proto__ too',
  withRoot((root) => {
    const print = (pkg) => {
      writePkg(root, pkg);
      return testCommandFrom(root).scripts_fingerprint;
    };
    const was = print(PKG);
    for (const same of [{ ...PKG, version: '1.0.1', dependencies: { lodash: '^4.17.21' } }, JSON.stringify(PKG), { ...PKG, scripts: { unit: PKG.scripts.unit, test: PKG.scripts.test } }]) assert.strictEqual(print(same), was);
    assert.notStrictEqual(print({ ...PKG, scripts: { ...PKG.scripts, unit: 'true' } }), was);
    assert.notStrictEqual(print('{"scripts":{"test":"t","__proto__":"a"}}'), print('{"scripts":{"test":"t","__proto__":"b"}}'));
  }),
);

it(
  'a secret in a script never reaches the header, in the text or behind the fingerprint',
  withRoot((root) => {
    writePkg(root, { scripts: { test: `GH=${FAKE_GH} node test/all.js` } });
    const t = testCommandFrom(root);
    assert.ok(!JSON.stringify(t).includes(FAKE_GH), 'the token is gone');
    assert.strictEqual(t.text, 'GH=[REDACTED:github_token] node test/all.js');
    assert.strictEqual(t.scripts_fingerprint, sha(canonicalize({ test: 'GH=[REDACTED:github_token] node test/all.js' })), 'the fingerprint is of the redacted block');
    const env = 'a-long-env-value-1234';
    writePkg(root, { scripts: { test: `TOKEN=${env} jest` } });
    assert.strictEqual(testCommandFrom(root, [env]).text, 'TOKEN=[REDACTED:env_value] jest', '.env values are redacted too');
  }),
);

it(
  'only a regular file of at most 1 MiB is read: a huge file cannot fill the header, and a folder is not read (LD71; the FIFO cases run in a child, below)',
  withRoot((root) => {
    const none = { text: null, source: null, scripts_fingerprint: null };
    writePkg(root, JSON.stringify({ scripts: { test: 'x'.repeat(1024 * 1024) } }));
    assert.deepStrictEqual(testCommandFrom(root), { ...none, unread: 'too_large' }, 'over 1 MiB');
    fs.rmSync(path.join(root, 'package.json'));
    fs.mkdirSync(path.join(root, 'package.json'));
    assert.deepStrictEqual(testCommandFrom(root), { ...none, unread: 'not_a_file' }, 'a folder');
    fs.rmdirSync(path.join(root, 'package.json'));
  }),
);

// testCommandFrom in a child with a deadline, so a read that blocks fails the
// test instead of hanging the suite. With a FIFO path given, the first call of
// `after` (statSync, the look before the open, NP; fstatSync, the look at the
// open file) renames that FIFO over package.json just after it returns: the
// file swapped in after the check (NF84).
const TC = path.join(__dirname, '..', 'src', 'opon', 'intake', 'test-command.js');
const CHILD = `
const fs = require('fs');
const [mod, root, fifo, after] = process.argv.slice(1);
const { testCommandFrom } = require(mod);
let swapped = !fifo;
if (fifo) {
  const real = fs[after];
  fs[after] = function (...a) {
    const r = real.apply(this, a);
    if (!swapped) { swapped = true; fs.renameSync(fifo, root + '/package.json'); }
    return r;
  };
}
const out = testCommandFrom(root);
if (!swapped) throw new Error('never swapped: ' + after + ' was not called');
process.stdout.write(JSON.stringify(out));
`;
const inChild = (root, fifo, after) => {
  const r = require('child_process').spawnSync(process.execPath, ['-e', CHILD, TC, root, ...(fifo ? [fifo, after] : [])], { encoding: 'utf8', timeout: 10000 });
  assert.strictEqual(r.signal, null, `testCommandFrom did not return within 10 s (killed by ${r.signal})`);
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

it(
  'NF84: package.json is judged and read through one descriptor: a FIFO there, or one swapped in after the check, never stalls the session start',
  withRoot((root) => {
    if (process.platform === 'win32') return; // no mkfifo on Windows
    const mkfifo = (p) => require('child_process').execFileSync('mkfifo', [p]);
    mkfifo(path.join(root, 'package.json'));
    const none = { text: null, source: null, scripts_fingerprint: null };
    assert.deepStrictEqual(inChild(root), { ...none, unread: 'not_a_file' }, 'a FIFO from the start');
    fs.rmSync(path.join(root, 'package.json'));
    writePkg(root, PKG);
    const fifo = path.join(root, 'swap.fifo');
    mkfifo(fifo);
    const want = { text: 'node test/all.js', source: { path: 'package.json', key: 'scripts.test' }, scripts_fingerprint: sha(canonicalize(PKG.scripts)) };
    assert.deepStrictEqual(inChild(root, fifo, 'fstatSync'), want, 'the file checked is the file read');
    fs.rmSync(path.join(root, 'package.json'));
    writePkg(root, PKG);
    mkfifo(fifo);
    assert.deepStrictEqual(inChild(root, fifo, 'statSync'), { ...none, unread: 'not_a_file' }, 'swapped in before the open: not waited for, and never read');
  }),
);

it(
  'NF84: a package.json that grows past 1 MiB after the check is still refused',
  withRoot((root) => {
    writePkg(root, JSON.stringify({ scripts: { test: 'x'.repeat(1024 * 1024) } }));
    const real = fs.fstatSync;
    fs.fstatSync = function (...a) {
      const st = real.apply(this, a);
      return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { size: 10 }); // the check sees the small file it was
    };
    try {
      assert.deepStrictEqual(testCommandFrom(root), { text: null, source: null, scripts_fingerprint: null, unread: 'too_large' });
    } finally {
      fs.fstatSync = real;
    }
  }),
);

it(
  'PJ1: a package.json saved with a byte order mark, as Windows editors do and npm reads, is read',
  withRoot((root) => {
    writePkg(root, '\ufeff' + JSON.stringify(PKG));
    assert.strictEqual(testCommandFrom(root).text, 'node test/all.js');
  }),
);

it(
  'PJ2: a package.json the system refuses is named as refused, never taken for one that is not there',
  withRoot((root) => {
    writePkg(root, PKG);
    const real = fs.openSync; // chmod cannot refuse a read on Windows, nor to root
    fs.openSync = function (p, ...a) {
      if (String(p).endsWith('package.json')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return real.call(this, p, ...a);
    };
    try {
      assert.deepStrictEqual(testCommandFrom(root), { text: null, source: null, scripts_fingerprint: null, unread: 'refused' });
      let looks = 0;
      const read = (f) => {
        looks++;
        if (looks === 1) fs.openSync = real; // a lock that is let go
        return f();
      };
      assert.strictEqual(testCommandFrom(root, [], { read }).text, 'node test/all.js', 'read the way the header reads its other files');
    } finally {
      fs.openSync = real;
    }
  }),
);

it('PJ3: the report says the test command was not read, with why, in text and in JSON; read or absent, it says nothing', () => {
  const rep = (test_command) => buildReport({ header: { session_id: 's', agent: { name: 'claude-code' }, test_command }, marks: [], odus: [], verdicts: [] });
  for (const [unread, words] of [['not_json', 'it is not valid JSON'], ['too_large', 'it is over 1 MiB'], ['not_a_file', 'it is not a regular file'], ['malformed', 'its scripts could not be read'], ['refused', 'the system refused the read']]) {
    const r = rep({ text: null, source: null, scripts_fingerprint: null, unread });
    assert.strictEqual(r.test_command_unread, unread);
    const line = `The project's test command was not read when the session began: package.json is there, but ${words}. A script it runs under another name could be changed and not named here.`;
    assert.ok(renderText(r).includes(line), renderText(r));
    assert.ok(renderHtml(r).includes('package.json is there, but'));
  }
  for (const t of [undefined, null, { text: null, source: null, scripts_fingerprint: null }, { text: 'jest' }]) {
    assert.strictEqual(rep(t).test_command_unread, null);
    assert.ok(!renderText(rep(t)).includes('test command was not read'));
  }
});

runAll('test-command');
