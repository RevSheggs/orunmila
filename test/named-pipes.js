// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/named-pipes.js — NP (1.3.0; found 22 Dec 2026 while building it): a named pipe where Orunmila expects a file never
 * holds it. Reading a named pipe waits until some program writes to it, and so does opening one. Before 1.3.0, one
 * `mkfifo` in a watched folder froze `orunmila watch` and `orunmila watch-fs` for good (nothing recorded after it, Ctrl-C
 * ignored); one at .orunmila/ignore or .git/HEAD held the intake's thread, so every session on the machine; and one at
 * .claude/settings.json, a transcript or the path of an edit held the hook that read it.
 *
 * Each reader runs in a child process with a time limit, so a reader that waits fails its test and never hangs the suite.
 * Windows has no named pipe a folder can hold: those checks do not run there and say so.
 */

const { spawn, spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll, sleep, notOnWindows, awaitWatching } = require('./helpers');

const LIMIT_MS = Number(process.env.ORUNMILA_NP_LIMIT_MS) || 20000;
const src = (p) => require(path.join(ROOT, 'src', p));
const mkfifo = (...p) => {
  const f = path.join(...p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const r = spawnSync('mkfifo', [f]);
  if (r.status !== 0) throw new Error(`mkfifo ${f}: ${r.stderr}`);
  return f;
};

// --- the readers, each run in a child (ORUNMILA_NP_CASE names it), which prints what came back ------------------------

const CASES = {
  ignore: ({ root, other }) => {
    mkfifo(root, '.orunmila', 'ignore');
    const { effectiveIgnore } = src('capture/fs-sentinel/ignore');
    return { same: JSON.stringify(effectiveIgnore(root)) === JSON.stringify(effectiveIgnore(other)) };
  },
  gitHead: ({ root }) => {
    mkfifo(root, '.git', 'HEAD');
    const { createSentinels } = src('opon/intake/sentinel');
    const s = createSentinels({ clock: () => ({ mono: '0', wall: new Date().toISOString() }), key: Buffer.alloc(32, 1), diffOf: () => 'x', emit: () => {} });
    s.watch(root, 65536);
    const git = s.summary(root).git;
    s.stop();
    return { git };
  },
  redactList: ({ root }) => {
    mkfifo(root, '.orunmila', 'redact');
    try {
      src('render/redact').buildRedactor({ root });
      return { said: null };
    } catch (e) {
      return { said: e.message };
    }
  },
  laws: ({ root }) => {
    mkfifo(root, '.orunmila', 'laws.json');
    const r = src('laws/load').loadLaws({ root });
    return { laws: r.laws.length > 0, errors: r.errors };
  },
  repoEnv: ({ root }) => {
    const f = mkfifo(root, '.claude', 'settings.json');
    return { unsure: src('laws/repo-env').repoEnvFiles(root, {}, root).unsure.includes(fs.realpathSync(path.dirname(f)) + path.sep + 'settings.json') };
  },
  starterEnv: ({ root, home }) => {
    mkfifo(root, '.claude', 'settings.json');
    process.chdir(root);
    return { back: Boolean(src('runtime/orunmila-start').starterEnv(home, { ...process.env, ORUNMILA_HOME: home }).env) };
  },
  starterNote: ({ root, home }) => {
    // The starter as install lays it out: its home's bin/, a version folder, and runtime/current naming it.
    const rel = 'src/capture/claude-code/record-event.js';
    fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'src', 'runtime', 'orunmila-start.js'), path.join(home, 'bin', 'orunmila-start.js'));
    fs.mkdirSync(path.dirname(path.join(home, 'runtime', '0.0.0_x', rel)), { recursive: true });
    fs.writeFileSync(path.join(home, 'runtime', '0.0.0_x', rel), "process.stdout.write('the hook ran');\n");
    fs.writeFileSync(path.join(home, 'runtime', 'current'), '0.0.0_x\n');
    mkfifo(home, 'runtime', 'env-refused.jsonl');
    const r = spawnSync(process.execPath, [path.join(home, 'bin', 'orunmila-start.js'), rel], { cwd: root, encoding: 'utf8', input: '', timeout: LIMIT_MS, killSignal: 'SIGKILL', env: { ...process.env, ORUNMILA_HOME: root } });
    return { out: r.stdout, waited: Boolean(r.error), said: r.stderr.includes(`did not use ORUNMILA_HOME=${root}`) };
  },
  settingsScopes: ({ root, home }) => {
    mkfifo(root, '.claude', 'settings.json');
    const { scopesFor, readScopes } = src('capture/claude-code/settings-scopes');
    return { unreadable: readScopes(scopesFor({ cwd: root, home, env: {}, managedRoot: path.join(home, 'none') })).filter((s) => s.unreadable).map((s) => s.scope) };
  },
  hookPre: ({ root }) => {
    const f = mkfifo(root, 'a.txt');
    src('capture/core').handlePreTool({ session_id: 's', tool_name: 'Write', tool_input: { file_path: f, content: 'x' } }, src('capture/agents').getAdapter('claude-code'));
    return { back: true };
  },
  hookPost: ({ root }) => {
    const f = mkfifo(root, 'a.txt');
    src('capture/core').handlePostTool({ session_id: 's', tool_name: 'Write', tool_input: { file_path: f, content: 'x' }, tool_response: {} }, src('capture/agents').getAdapter('claude-code'));
    return { writes: src('store/eventlog').readAll().filter((e) => e.type === 'file_write').length };
  },
  hookRead: ({ root }) => {
    const f = mkfifo(root, 'a.txt');
    src('capture/core').handlePostTool({ session_id: 's', tool_name: 'Read', tool_input: { file_path: f }, tool_response: {} }, src('capture/agents').getAdapter('claude-code'));
    const e = src('store/eventlog').readAll().find((x) => x.type === 'file_read');
    return { hash: e.hash, bytes: e.bytes };
  },
  env: ({ root }) => {
    const f = mkfifo(root, '.env');
    const r = src('opon/intake/leak-check').readEnvEntries(root);
    return { entries: r.entries.length, unreadable: r.unreadable.includes(f) };
  },
  runtimeCurrent: ({ home }) => {
    mkfifo(home, 'runtime', 'current');
    return { paths: src('capture/outside-tripwire').tripwirePaths(home, process.platform, { ...process.env, ORUNMILA_HOME: home }).length > 0 };
  },
  tripwire: ({ home }) => {
    const f = mkfifo(home, '.zshrc');
    return { named: typeof src('capture/outside-tripwire').tripwireFingerprints([f], Buffer.alloc(32, 1))[f] === 'string' };
  },
  transcript: ({ home }) => ({ lines: src('capture/transcript').readLines(mkfifo(home, 't.jsonl')).length }),
  codexRequirements: ({ home }) => ({ unreadable: src('capture/codex/requirements').managedHooksOnly({ file: mkfifo(home, 'requirements.toml') }).unreadable }),
  baseline: ({ root }) => {
    mkfifo(root, 'a.pipe');
    fs.writeFileSync(path.join(root, 'b.txt'), 'b\n');
    return { kinds: src('opon/net/baseline').snapshot(root, {}).entries.map((e) => [e.path, e.kind || 'file']) };
  },
  eventLog: ({ home }) => {
    // The event log itself replaced by a pipe: the append says it could not be kept, and never waits on it.
    mkfifo(home, 'events.jsonl');
    try {
      src('store/eventlog').append({ type: 'tool_call' });
      return { said: null };
    } catch (e) {
      return { said: e.code };
    }
  },
  append: ({ home }) => {
    const { appendFileNow } = src('store/no-wait');
    try {
      appendFileNow(mkfifo(home, 'x.jsonl'), 'a line\n');
      return { said: null };
    } catch (e) {
      return { said: e.code };
    }
  },
  write: ({ home }) => {
    const { writeFileNow } = src('store/no-wait');
    try {
      writeFileNow(mkfifo(home, 'x.json'), '{}');
      return { said: null };
    } catch (e) {
      return { said: e.code };
    }
  },
  verifier: ({ root }) => {
    // One whole session, then each of its files in turn replaced by a pipe and put back.
    const { makeLog, M } = require('./helpers-opon');
    const s = makeLog(root);
    s.append(M.prompted(0));
    s.append(M.started(10, 'e1', { kind: 'file', path: 'src/a.ts' }));
    s.append(M.edited(100, 'e1', 'src/a.ts'));
    s.append(M.disk(300, 'src/a.ts'));
    s.append(M.turnEnded(900));
    s.append(M.tick(10000));
    const r = src('opon/replay').replayFolder(s.dir);
    fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
    fs.writeFileSync(path.join(s.dir, 'verdict.jsonl'), r.verdict);
    const { verifySession } = src('verify/session');
    const out = { whole: verifySession(s.dir).ok };
    for (const f of ['raw.jsonl', 'quarantine.jsonl', 'odu.jsonl', 'verdict.jsonl', 'footer.json']) {
      const p = path.join(s.dir, f);
      const was = fs.existsSync(p) ? fs.readFileSync(p) : null;
      fs.rmSync(p, { force: true });
      mkfifo(p);
      const v = verifySession(s.dir);
      out[f] = v.ok ? 'intact' : v.words;
      fs.rmSync(p);
      if (was) fs.writeFileSync(p, was, { mode: 0o600 });
    }
    return out;
  },
  swapped: ({ root }) => {
    // A pipe put there after it was looked at: the look says a regular file, the open file says a pipe.
    const f = mkfifo(root, 'swapped');
    const plain = path.join(root, 'plain');
    fs.writeFileSync(plain, 'x');
    const real = fs.statSync;
    fs.statSync = (p, ...rest) => real.call(fs, String(p) === f ? plain : p, ...rest);
    const { readFileNow } = src('store/no-wait');
    try {
      readFileNow(f);
      return { said: null };
    } catch (e) {
      return { said: e.code };
    }
  },
};

if (process.env.ORUNMILA_NP_CASE) {
  const at = JSON.parse(process.env.ORUNMILA_NP_AT);
  process.stdout.write(JSON.stringify(CASES[process.env.ORUNMILA_NP_CASE](at)));
  process.exit(0);
}

/** Runs one case in a child of its own; what it printed, or null when it was still waiting at the limit and was stopped. */
function came(name) {
  const base = fs.realpathSync(tmpDir());
  try {
    const at = { root: path.join(base, 'root'), other: path.join(base, 'other'), home: path.join(base, 'home') };
    for (const d of Object.values(at)) fs.mkdirSync(d);
    const r = spawnSync(process.execPath, [__filename], { encoding: 'utf8', input: '', timeout: LIMIT_MS, killSignal: 'SIGKILL', env: { ...process.env, ORUNMILA_NP_CASE: name, ORUNMILA_NP_AT: JSON.stringify(at), ORUNMILA_HOME: at.home } });
    if (r.error && r.error.code === 'ETIMEDOUT') return null;
    assert.strictEqual(r.status, 0, `${name}: ${r.stderr}`);
    return JSON.parse(r.stdout);
  } finally {
    rmrf(base);
  }
}

const reader = (title, name, check) =>
  it(title, () => {
    if (notOnWindows(title)) return;
    const got = came(name);
    assert.notStrictEqual(got, null, `it was still waiting on the pipe after ${LIMIT_MS / 1000} s and was stopped`);
    check(got);
  });

// --- the shared reader -------------------------------------------------------------------------------------------------

it('NP1: readFileNow gives what fs.readFileSync gives, bytes or text, and fails with the same codes: no file, a folder, one it may not read', () => {
  const { readFileNow } = src('store/no-wait');
  const dir = tmpDir();
  try {
    const f = path.join(dir, 'a.txt');
    fs.writeFileSync(f, 'one\nẹni\n');
    assert.deepStrictEqual(readFileNow(f), fs.readFileSync(f));
    assert.strictEqual(readFileNow(f, 'utf8'), fs.readFileSync(f, 'utf8'));
    assert.strictEqual(readFileNow(f, { encoding: 'latin1' }), fs.readFileSync(f, { encoding: 'latin1' }));
    const said = (fn) => {
      try {
        fn();
      } catch (e) {
        return e.code;
      }
      return null;
    };
    for (const p of [path.join(dir, 'absent'), dir, path.join(f, 'under-a-file')]) {
      assert.ok(said(() => fs.readFileSync(p)), `fs refuses ${p}`);
      assert.strictEqual(said(() => readFileNow(p)), said(() => fs.readFileSync(p)), p);
    }
    if (process.platform !== 'win32' && process.getuid() !== 0) {
      fs.chmodSync(f, 0);
      assert.strictEqual(said(() => readFileNow(f)), 'EACCES');
      fs.chmodSync(f, 0o600);
    }
  } finally {
    rmrf(dir);
  }
});

it('NP2: what is there but is no regular file is refused at once, saying what it is: a named pipe, a device', () => {
  if (notOnWindows('NP2: a named pipe and a device refused at once')) return;
  const dir = tmpDir();
  try {
    const pipe = mkfifo(dir, 'pipe');
    // In a child, so a reader that waits fails here and does not hang the suite.
    const code = `const { readFileNow } = require(${JSON.stringify(path.join(ROOT, 'src', 'store', 'no-wait'))}); for (const p of ${JSON.stringify([pipe, '/dev/zero'])}) { try { readFileNow(p); console.log('read'); } catch (e) { console.log(e.code + '|' + e.message); } }`;
    const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: LIMIT_MS, killSignal: 'SIGKILL' });
    assert.ok(!r.error, `it did not come back: ${r.error && r.error.code}`);
    assert.deepStrictEqual(r.stdout.trim().split('\n'), [`ENOTREG|ENOTREG: a named pipe, not a regular file, open '${pipe}'`, "ENOTREG|ENOTREG: a device, not a regular file, open '/dev/zero'"]);
  } finally {
    rmrf(dir);
  }
});

it('NP3: a pipe is never opened, so a program waiting to write to it goes on waiting, as if Orunmila were not there', async () => {
  if (notOnWindows('NP3: a program waiting on a pipe is not woken')) return;
  const dir = tmpDir();
  let writer = null;
  try {
    const pipe = mkfifo(dir, 'pipe');
    // The program waits in its open of the pipe until a reader opens the other end.
    writer = spawn('/bin/sh', ['-c', 'echo x > "$1"', 'sh', pipe], { stdio: 'ignore' });
    let ended = false;
    writer.on('exit', () => {
      ended = true;
    });
    await sleep(500);
    assert.strictEqual(ended, false, 'the program waits');
    const { readFileNow } = src('store/no-wait');
    const { readRegular, readRange, streamRegular } = src('opon/intake/regular-file');
    assert.throws(() => readFileNow(pipe), { code: 'ENOTREG' });
    assert.strictEqual(readRegular(pipe), null);
    assert.strictEqual(readRange(pipe, 0, 10), null);
    assert.strictEqual(streamRegular(pipe, () => {}), null);
    await sleep(500);
    assert.strictEqual(ended, false, 'and goes on waiting: nothing opened its pipe');
    // The control: a reader that opens the pipe and closes it again ends that program's write.
    fs.closeSync(fs.openSync(pipe, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK));
    for (let i = 0; i < 100 && !ended; i++) await sleep(50);
    assert.strictEqual(ended, true, 'opening the pipe is what ends its wait');
  } finally {
    if (writer) writer.kill('SIGKILL');
    rmrf(dir);
  }
});

reader('NP4: a pipe put in a file\'s place between the look and the open is not waited for, and never read', 'swapped', (got) => assert.deepStrictEqual(got, { said: 'ENOTREG' }));

// --- every reader, with a pipe where its file should be ----------------------------------------------------------------

reader('NP5: a pipe at .orunmila/ignore: the default list holds, as for a file that is not there', 'ignore', (got) => assert.deepStrictEqual(got, { same: true }));
reader('NP6: a pipe at .git/HEAD: the intake\'s Sentinel watches the folder and says nothing of a head', 'gitHead', (got) => assert.deepStrictEqual(got, { git: null }));
reader('NP7: a pipe at .orunmila/redact: a report is refused, saying the list could not be read, never written with nothing hidden', 'redactList', (got) => assert.ok(/redact.*could not be read/.test(got.said || ''), JSON.stringify(got)));
reader('NP8: a pipe at .orunmila/laws.json: the canon holds, and the laws say the file could not be read', 'laws', (got) => {
  assert.strictEqual(got.laws, true);
  assert.strictEqual(got.errors.length, 1);
  assert.ok(/laws\.json: could not be read \(ENOTREG/.test(got.errors[0]), got.errors[0]);
});
reader('NP9: a pipe at .claude/settings.json: the law gate treats it as a file it cannot tell about', 'repoEnv', (got) => assert.deepStrictEqual(got, { unsure: true }));
reader('NP10: a pipe at .claude/settings.json: the starter every hook goes through starts the hook', 'starterEnv', (got) => assert.deepStrictEqual(got, { back: true }));
reader('NP33: a pipe at the starter\'s own note of a variable it did not use: the hook runs, and the notice on stderr still says it', 'starterNote', (got) => assert.deepStrictEqual(got, { out: 'the hook ran', waited: false, said: true }));
reader('NP11: a pipe at .claude/settings.json: status and install name it as a file that could not be read', 'settingsScopes', (got) => assert.deepStrictEqual(got, { unreadable: ['project'] }));
reader('NP12: a pipe at the path of a write: the hook before the tool comes back', 'hookPre', (got) => assert.deepStrictEqual(got, { back: true }));
reader('NP13: a pipe at the path of a write: the hook after the tool comes back, and the write is recorded', 'hookPost', (got) => assert.deepStrictEqual(got, { writes: 1 }));
reader('NP14: a pipe at the path of a read: the read is recorded with no hash, never one of nothing', 'hookRead', (got) => assert.deepStrictEqual(got, { hash: null, bytes: null }));
reader('NP15: a .env that is a pipe is named as not read, so nobody takes its values as hidden', 'env', (got) => assert.deepStrictEqual(got, { entries: 0, unreadable: true }));
reader('NP16: a pipe at runtime/current: the tripwire\'s list is still made', 'runtimeCurrent', (got) => assert.deepStrictEqual(got, { paths: true }));
reader('NP17: a pipe where the tripwire looks: fingerprinted as what it is, never read', 'tripwire', (got) => assert.deepStrictEqual(got, { named: true }));
reader('NP18: a transcript that is a pipe: no line, at once', 'transcript', (got) => assert.deepStrictEqual(got, { lines: 0 }));
reader('NP19: a pipe at Codex\'s requirements file: said to be unreadable', 'codexRequirements', (got) => assert.deepStrictEqual(got, { unreadable: true }));
reader('NP20: a pipe in the project at a session\'s start: an entry of the baseline, not read, the file beside it read', 'baseline', (got) => assert.deepStrictEqual(got, { kinds: [['a.pipe', 'other'], ['b.txt', 'file']] }));
reader('NP21: the event log replaced by a pipe: an event that cannot be kept is said, never sent into the pipe', 'eventLog', (got) => assert.deepStrictEqual(got, { said: 'ENOTREG' }));
reader('NP22: appendFileNow on a pipe comes back at once with ENOTREG', 'append', (got) => assert.deepStrictEqual(got, { said: 'ENOTREG' }));
reader('NP23: writeFileNow on a pipe comes back at once with ENOTREG', 'write', (got) => assert.deepStrictEqual(got, { said: 'ENOTREG' }));

reader('NP28: `orunmila verify` with a pipe in the place of each of a session\'s files: the record is broken, and says where', 'verifier', (got) =>
  assert.deepStrictEqual(got, {
    whole: true,
    'raw.jsonl': 'Record broken at line 1 of the raw log: the raw log is missing or empty.',
    'quarantine.jsonl': 'Record broken at line 1 of the quarantine log: the quarantine log is missing or empty.',
    'odu.jsonl': 'Record broken at line 1 of the odù log: the odù log is missing or empty.',
    'verdict.jsonl': 'Record broken at line 1 of the verdict log: the verdict log is missing or empty.',
    'footer.json': 'Record broken: the session footer is not JSON.',
  }),
);

it('NP24: appendFileNow and writeFileNow write what fs would write, with the same mode, and make a file that is not there', () => {
  const { appendFileNow, writeFileNow } = src('store/no-wait');
  const dir = tmpDir();
  try {
    const f = path.join(dir, 'a.jsonl');
    appendFileNow(f, 'one\n', { mode: 0o600 });
    appendFileNow(f, 'ẹjì\n', { mode: 0o600 });
    assert.strictEqual(fs.readFileSync(f, 'utf8'), 'one\nẹjì\n');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
    writeFileNow(f, 'short');
    assert.strictEqual(fs.readFileSync(f, 'utf8'), 'short', 'the old text is gone, whole');
    writeFileNow(path.join(dir, 'b'), Buffer.from([0, 1, 2]), { mode: 0o600 });
    assert.deepStrictEqual(fs.readFileSync(path.join(dir, 'b')), Buffer.from([0, 1, 2]));
    assert.throws(() => appendFileNow(path.join(dir, 'no-such-folder', 'x'), 'y'), { code: 'ENOENT' });
  } finally {
    rmrf(dir);
  }
});

// --- the watchers and the hooks, whole ---------------------------------------------------------------------------------

for (const cmd of ['watch-fs', 'watch']) {
  it(`NP25: \`orunmila ${cmd}\`: a pipe made in the folder it watches does not stop it: the next write is recorded, and Ctrl-C ends it`, async () => {
    if (notOnWindows(`NP25: orunmila ${cmd} and a pipe`)) return;
    const base = fs.realpathSync(tmpDir());
    const root = path.join(base, 'root');
    const home = path.join(base, 'home');
    fs.mkdirSync(root);
    fs.mkdirSync(home);
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), cmd, ...(cmd === 'watch-fs' ? [root] : [])], { cwd: root, env: { ...process.env, ORUNMILA_HOME: home }, stdio: 'ignore' });
    const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
    const log = path.join(home, 'events.jsonl');
    const seen = (p) => {
      let t;
      try {
        t = fs.readFileSync(log, 'utf8');
      } catch {
        return false;
      }
      return t.split('\n').filter(Boolean).map((l) => JSON.parse(l)).some((e) => e.type === 'file_write' && path.basename(e.path) === path.basename(p));
    };
    try {
      assert.ok(await awaitWatching(root, seen, { deadlineMs: 15000 }), 'it watches');
      mkfifo(root, 'pipe');
      await sleep(800); // past its debounce, so it has looked at the pipe
      fs.writeFileSync(path.join(root, 'after.txt'), 'after\n');
      for (let i = 0; i < 100 && !seen('after.txt'); i++) await sleep(100);
      assert.ok(seen('after.txt'), 'the write after the pipe is recorded');
      child.kill('SIGINT');
      const how = await Promise.race([ended, sleep(10000).then(() => null)]);
      assert.notStrictEqual(how, null, 'Ctrl-C ends it');
    } finally {
      child.kill('SIGKILL');
      rmrf(base);
    }
  });
}

it('NP26: every file the hooks keep in Orunmila\'s home replaced by a pipe at once: each hook still comes back', () => {
  if (notOnWindows('NP26: the hooks with pipes in Orunmila\'s home')) return;
  const base = fs.realpathSync(tmpDir());
  try {
    const cwd = path.join(base, 'cwd');
    const home = path.join(base, 'home');
    fs.mkdirSync(cwd);
    fs.mkdirSync(home);
    const file = path.join(cwd, 'a.js');
    fs.writeFileSync(file, 'one\n');
    const p = (hook_event_name, more) => ({ session_id: 'np26', transcript_path: '', cwd, hook_event_name, ...more });
    const hooks = [
      ['user-prompt-submit.js', p('UserPromptSubmit', { prompt: 'go' })],
      ['pre-tool-use.js', p('PreToolUse', { tool_name: 'Write', tool_input: { file_path: file, content: 'two\n' } })],
      ['post-tool-use.js', p('PostToolUse', { tool_name: 'Write', tool_input: { file_path: file, content: 'two\n' }, tool_response: {} })],
      ['post-tool-use.js', p('PostToolUse', { tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'npm test' }, tool_response: { stdout: 'ok', stderr: '', interrupted: false } })],
      ['stop.js', p('Stop', { stop_hook_active: false, last_assistant_message: 'Done.' })],
      ['law-gate.js', p('Stop', { stop_hook_active: false, last_assistant_message: 'All tests pass.' })],
      ['record-event.js', p('SessionStart', { source: 'startup' })],
    ];
    const once = ([entry, payload]) => spawnSync(process.execPath, [path.join(ROOT, 'src', 'capture', 'claude-code', entry)], { cwd, input: JSON.stringify(payload), encoding: 'utf8', timeout: LIMIT_MS, killSignal: 'SIGKILL', env: { ...process.env, ORUNMILA_HOME: home } });
    for (const h of hooks) assert.ok(!once(h).error, `${h[0]} runs`);
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name));
        else if (e.isFile()) files.push(path.join(d, e.name));
      }
    };
    walk(home);
    assert.ok(files.length >= 4, `the hooks keep files there: ${files.map((f) => path.relative(home, f)).join(', ')}`);
    for (const f of files) {
      fs.rmSync(f);
      mkfifo(f);
    }
    for (const h of hooks) {
      const r = once(h);
      assert.ok(!r.error, `${h[0]} was still waiting after ${LIMIT_MS / 1000} s and was stopped (pipes at ${files.map((f) => path.relative(home, f)).join(', ')})`);
    }
  } finally {
    rmrf(base);
  }
});

// --- what a person sees -------------------------------------------------------------------------------------------------

/** The command line run in `root` over a throwaway home, with the time limit; its exit code and what it printed. */
function cli(args, { root, home }) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), ...args], { cwd: root, encoding: 'utf8', input: '', timeout: LIMIT_MS, killSignal: 'SIGKILL', env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ORUNMILA_CLAUDE_MANAGED_DIR: path.join(home, 'managed'), ORUNMILA_HOME: path.join(home, '.orunmila') } });
  assert.ok(!r.error, `orunmila ${args.join(' ')} was still waiting after ${LIMIT_MS / 1000} s and was stopped`);
  return r;
}
/** A project folder and a home, both throwaway. */
function place(fn) {
  const base = fs.realpathSync(tmpDir());
  const at = { root: path.join(base, 'root'), home: path.join(base, 'home') };
  for (const d of [at.root, path.join(at.home, '.orunmila')]) fs.mkdirSync(d, { recursive: true });
  try {
    return fn(at);
  } finally {
    rmrf(base);
  }
}

it('NP29: `orunmila status` names a .env that is a pipe, or that it may not read, and says what is not hidden; one it can read, nothing', () => {
  if (notOnWindows('NP29: status and a .env that is a pipe')) return;
  place(({ root, home }) => {
    fs.writeFileSync(path.join(root, '.env'), 'TOKEN=a-made-up-value\n');
    assert.ok(!cli(['status'], { root, home }).stdout.includes('Not read:'), 'a .env it can read');
    fs.rmSync(path.join(root, '.env'));
    const pipe = mkfifo(root, '.env');
    const locked = path.join(root, '.env.local');
    fs.writeFileSync(locked, 'x');
    fs.chmodSync(locked, 0);
    const r = cli(['status'], { root, home });
    assert.ok(r.stdout.includes(`Not read: ${process.getuid() === 0 ? pipe : `${pipe}, ${locked}`}\x1b[0m (a named pipe, or no permission to read it).`), r.stdout);
    assert.ok(r.stdout.includes('only what looks like a known secret format is hidden'), r.stdout);
  });
});

it('NP30: a redaction list that cannot be read stops a report in one line that names it, exit 1, with nothing of the session shown', () => {
  if (notOnWindows('NP30: a report and a redaction list that is a pipe')) return;
  place(({ root, home }) => {
    fs.writeFileSync(path.join(home, '.orunmila', 'events.jsonl'), JSON.stringify({ session_id: 's1', turn_id: 't1', type: 'user_prompt', ts: '2026-12-22T10:00:00.000Z', text: 'the hidden-project plan', agent: 'claude-code' }) + '\n');
    const list = mkfifo(root, '.orunmila', 'redact');
    for (const args of [['trail', '--json', '--session', 's1'], ['json', '--session', 's1']]) {
      const r = cli(args, { root, home });
      const said = `${args.join(' ')}: ${r.stdout}${r.stderr}`;
      assert.strictEqual(r.status, 1, said);
      assert.strictEqual(r.stderr.trim(), `orunmila ${args[0]}: the redaction list ${list} could not be read (ENOTREG: a named pipe, not a regular file, open '${list}'), so what it hides is not known and nothing is shown; make it readable, or remove it`);
      assert.ok(!said.includes('hidden-project'), said);
    }
  });
});

it('NP31: the dashboard answers a page it cannot make with what went wrong, and stays up', async () => {
  if (notOnWindows('NP31: the dashboard and a redaction list that is a pipe')) return;
  const http = require('http');
  const base = fs.realpathSync(tmpDir());
  const root = path.join(base, 'root');
  const home = path.join(base, 'home');
  fs.mkdirSync(root);
  fs.mkdirSync(home);
  const list = mkfifo(root, '.orunmila', 'redact');
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { cwd: root, env: { ...process.env, ORUNMILA_HOME: home, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 200 && !/127\.0\.0\.1:\d+/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const get = (p) =>
      new Promise((resolve, reject) => {
        const q = http.get({ host: '127.0.0.1', port, path: p, timeout: LIMIT_MS }, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        q.on('error', reject);
        q.on('timeout', () => q.destroy(new Error(`no answer after ${LIMIT_MS / 1000} s`)));
      });
    for (const p of ['/', '/api/sessions', '/']) {
      const r = await get(p);
      assert.strictEqual(r.status, 500, r.body);
      assert.ok(r.body.startsWith(`Error: the redaction list ${list} could not be read`), r.body);
    }
    fs.rmSync(list);
    assert.strictEqual((await get('/')).status, 200, 'and serves its page again once the list is gone');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it('NP32: a pipe the user hands over themselves is read, as they asked: `orunmila replay <folder> --expect <(…)`', () => {
  if (notOnWindows('NP32: a pipe named on the command line')) return;
  place(({ root, home }) => {
    const { makeLog, M } = require('./helpers-opon');
    const s = makeLog(root);
    for (const m of [M.prompted(0), M.edited(100, 'e1', 'src/a.ts'), M.disk(300, 'src/a.ts'), M.turnEnded(900), M.tick(10000)]) s.append(m);
    const want = cli(['replay', s.dir], { root, home });
    assert.strictEqual(want.status, 0, want.stdout + want.stderr);
    const file = path.join(root, 'want.txt');
    cli(['replay', s.dir, '--out', file], { root, home });
    const pipe = mkfifo(root, 'theirs');
    const writer = spawn('/bin/sh', ['-c', 'cat "$1" > "$2"', 'sh', file, pipe], { stdio: 'ignore' });
    try {
      const r = cli(['replay', s.dir, '--expect', pipe], { root, home });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    } finally {
      writer.kill('SIGKILL');
    }
  });
});

it('NP27: no file the package ships reads, appends to or opens a file by its path, nor writes one at a fixed name in src/, but through src/store/no-wait.js, or is named here with how many times and why', () => {
  // Read from the code, as test/no-network.js reads it: the calls that open a path themselves, by name.
  const CALLS = /\bfs\s*\.\s*(readFileSync|openSync|appendFileSync|createReadStream|createWriteStream|readFile|open|appendFile|writeFile|writeFileSync)\s*\(\s*([^,)]*)([^;]*)/g;
  const WHY = {
    'src/store/no-wait.js': [2, 'the one place that opens a path'],
    'src/verify/session.js': [1, 'the verifier loads nothing outside src/verify (brief line 699): it keeps its own copy of the look-then-open'],
    'bin/orunmila.js': [1, 'reads a file the user names on the command line as they gave it: `--expect <(…)` hands over a pipe'],
    'src/runtime/dry-run.js': [2, "install --dry-run stands in for fs itself (it calls the real one it keeps); these two are the words of what it refuses"],
    'src/runtime/orunmila-start.js': [1, "the hooks' starter loads no other file of the repo (LD122): it keeps its own copy of the look-then-open"],
    'src/capture/claude-code/intake-send.js': [1, 'reads the published address on Windows only, which has no such pipes (LD122: it loads no other file)'],
    'src/capture/claude-code/gate-send.js': [1, 'reads the published address on Windows only, which has no such pipes (LD133)'],
    'src/reconcile/difftool.js': [2, 'writes the two sides of a diff into a folder it has just made'],
    'src/runtime/update.js': [1, "writes a new version's files into a folder it has just made"],
    'src/demo/seed.js': [1, "writes the demo's record into a folder it has just made"],
  };
  // On an open descriptor nothing waits on a path; an exclusive create (wx) fails at once on what is there; and a file
  // written beside its place and renamed over it (.tmp, .restore) is new each time, named by the process that makes it.
  const never = (call, arg, rest) => /^(fd|0)$/.test(arg.trim()) || rest.includes("'wx'") || (call === 'writeFileSync' && /^(tmp|`[^`]*\.tmp`)$/.test(arg.trim()));
  const files = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${rel}/${e.name}`);
      else if (e.name.endsWith('.js')) files.push(`${rel}/${e.name}`);
    }
  };
  walk('src');
  walk('bin');
  assert.ok(files.length > 100, `read ${files.length} files`);
  const found = {};
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')); // no comment is a call
    for (const m of text.matchAll(CALLS)) {
      if (never(m[1], m[2], m[3])) continue;
      // The command line writes its reports where the user says, which may be a device (/dev/stdout) or a pipe of theirs.
      if (f.startsWith('bin/') && m[1] === 'writeFileSync') continue;
      (found[f] = found[f] || []).push(`${f}:${text.slice(0, m.index).split('\n').length} fs.${m[1]}(${m[2].trim()}`);
    }
  }
  assert.deepStrictEqual(Object.fromEntries(Object.entries(found).map(([f, at]) => [f, at.length])), Object.fromEntries(Object.entries(WHY).map(([f, [n]]) => [f, n])), Object.values(found).flat().join('\n'));
});

runAll('named pipes: what is no regular file never holds Orunmila (NP, 1.3.0)');
