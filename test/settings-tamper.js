// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/settings-tamper.js: a change to the agent's settings file is tampering when it can change the hooks, and not when
 * it cannot (1.3.0). Switching the model, or answering "don't ask again", writes the same file the hooks are in, and was
 * recorded as tampering, a Violation with the judge on, as if the hooks had been taken out (found 22 Dec 2026).
 *
 * What is compared leaves out a list of keys known to have no bearing on a hook; every other key counts, one Claude Code
 * adds later too. Made-up settings only; the same on Windows, Linux and macOS (JSON text, no path in it).
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, ROOT } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');
const { compile } = require('../src/verify/schema');

const HOOKS = { Stop: [{ hooks: [{ type: 'command', command: 'orunmila hook' }] }] };
const FIRST = { model: 'model-a', hooks: HOOKS, env: { A: '1' }, permissions: { allow: [] } };

function bench(fn, { first = FIRST } = {}) {
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  const file = path.join(base, 'settings.json');
  fs.mkdirSync(root);
  const put = (v) => (v === null ? fs.rmSync(file, { force: true }) : fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v, null, 2)));
  put(first);
  let shift = 0n;
  const opts = { home: path.join(base, 'home'), outsideHome: base, clock: () => ({ mono: String(BigInt(nowMono()) + shift), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(ROOT, 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [file], sentinel: false, protocol: true };
  let router = createRouter(opts);
  const send = (event) => {
    shift += 5000000000n;
    router.payload({ session_id: 'ses_t', transcript_path: path.join(base, 'none.jsonl'), cwd: root, hook_event_name: event, ...(event === 'UserPromptSubmit' ? { prompt: 'go' } : {}) }, { channel: 'command' });
  };
  const records = () => checkLog(path.join(base, 'home', 'sessions', 'ses_t'), 'raw').records.map((r) => r.rec);
  try {
    send('UserPromptSubmit');
    fn({
      put,
      header: () => records()[0],
      restart: () => {
        router.stop('test');
        router = createRouter(opts);
        router.resume();
      },
      /** The settings become `v`; how many tampered marks the next event brings. */
      after: (v) => {
        const n = records().filter((m) => m.says === 'tampered').length;
        put(v);
        send('UserPromptSubmit');
        return records().filter((m) => m.says === 'tampered').length - n;
      },
    });
  } finally {
    router.stop('test');
    rmrf(base);
  }
}

it('ST1: the model, a permission or the look of the screen changed is no tampering; each thing that can change the hooks is, once', () => bench((t) => {
  let now = FIRST;
  const change = (over) => t.after((now = { ...now, ...over }));
  assert.strictEqual(change({ model: 'model-b' }), 0, 'the model');
  assert.strictEqual(change({ permissions: { allow: ['Bash(ls:*)'] }, theme: 'dark', outputStyle: 'x', statusLine: { type: 'command', command: 'x' } }), 0, 'a permission and the look');
  assert.strictEqual(t.after(JSON.stringify(now)), 0, 'the same, written another way');
  for (const [name, over] of Object.entries({
    hooks: { hooks: {} },
    disableAllHooks: { disableAllHooks: true },
    allowManagedHooksOnly: { allowManagedHooksOnly: true },
    allowedHttpHookUrls: { allowedHttpHookUrls: [] },
    sandbox: { sandbox: { enabled: true, network: { allowedDomains: [] } } },
    env: { env: { A: '1', ORUNMILA_OPON_LIVE: '0' } },
    'a key not known': { someNewKey: true },
  })) {
    assert.strictEqual(change(over), 1, name);
    assert.strictEqual(change({ model: `after ${name}` }), 0, `then the model, after ${name}`);
  }
  assert.strictEqual(change({ hooks: HOOKS }), 1, 'the hooks put back are a change too');
}));

it('ST2: after a restart of the intake the same is known: a model changed while it was stopped is none, the hooks taken out are', () => bench((t) => {
  t.put({ ...FIRST, model: 'model-b' });
  t.restart();
  assert.strictEqual(t.after({ ...FIRST, model: 'model-c' }), 0);
  t.put({ ...FIRST, hooks: {} });
  t.restart();
  assert.strictEqual(t.after({ ...FIRST, hooks: {} }), 1);
  t.restart();
  assert.strictEqual(t.after({ ...FIRST, hooks: {} }), 0, 'said once');
  assert.strictEqual(t.after({ ...FIRST, hooks: {}, model: 'model-d' }), 0, 'and what is there now is what is compared with');
}));

it('ST5: the hooks taken out, then put back while the intake was stopped: that is a change too, though the file is as it was at the start', () => bench((t) => {
  assert.strictEqual(t.after({ ...FIRST, hooks: {} }), 1);
  t.put(FIRST);
  t.restart();
  assert.strictEqual(t.after(FIRST), 1);
}));

it('ST3: a file made with a permission in it is none; one removed with the hooks in it is; one that is not JSON is', () => {
  bench((t) => {
    assert.strictEqual(t.after({ permissions: { allow: ['Bash(ls:*)'] } }), 0, 'made by "don\'t ask again"');
    assert.strictEqual(t.after(null), 0, 'and removed');
    assert.strictEqual(t.after({ hooks: HOOKS }), 1, 'made with hooks in it');
    assert.strictEqual(t.after(null), 1, 'removed with the hooks');
  }, { first: null });
  bench((t) => {
    assert.strictEqual(t.after('{ "hooks": '), 1, 'cut short');
    assert.strictEqual(t.after('{ "hooks": {'), 1, 'and changed again: what it says is not known');
  });
});

it("ST4: the header holds a fingerprint of what can change the hooks for each settings file, and it is in the format's rules", () => bench((t) => {
  const h = t.header();
  const files = Object.keys(h.frozen.hook_settings);
  assert.deepStrictEqual(Object.keys(h.frozen.hook_parts), files);
  assert.match(h.frozen.hook_parts[files[0]], /^sha256:[0-9a-f]{64}$/);
  assert.notStrictEqual(h.frozen.hook_parts[files[0]], h.frozen.hook_settings[files[0]]);
  assert.deepStrictEqual(compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'session-header.schema.json'), 'utf8')))(h), []);
}));

runAll();
