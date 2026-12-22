#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/runtime/orunmila-start.js — the one fixed starter every hook names (PM2b, LD331; Phase 5 plan section 6, Q33).
 * `orunmila install` copies it to `<home>/bin/orunmila-start.js` (`<home>` is Orunmila's home, `~/.orunmila` by
 * default) and writes each hook as `node "<home>/bin/orunmila-start.js" <script> [args]`. It reads the version folder
 * named in `<home>/runtime/current` (a text file, not a link: Windows restricts links) and runs that version's copy of
 * the script, so a hook never names a package runner's cache, and an update (PM2c) only rewrites `current`.
 *
 *   node orunmila-start.js <script> [args...]
 *     <script> one of Orunmila's own (SCRIPTS below), written with `/`; anything else is refused
 *     the script runs as its own process, with the same Node, environment, folder, input and arguments; its output
 *     and exit code are the starter's. (Run in this process, a script that starts only as the main module would do
 *     nothing, and a hook that does nothing records nothing: test 85's case.)
 *
 * Fails loud: no current version, a `current` that is not a plain folder name, or a version without the script, is
 * one line on stderr naming what to do, and exit 1. It loads Node's own modules only, so a damaged version folder
 * cannot stop it from saying so. The home is the folder above its own, never the environment, so a hook run with
 * another ORUNMILA_HOME still runs the version this install named.
 *
 * SEC4 (LD415; the red team's A4), with ORUNMILA_VERIFY_RUNTIME=1, or the install's switch (`orunmila install
 * --with-verify-runtime`, R3-3; off by default, offered at install): before running anything, the
 * version folder's files are fingerprinted as `install` fingerprints them (src/runtime/install.js: package.json and
 * every file under each entry of its `files` list, sorted, each as its path, length and bytes under SHA-256), and the
 * first 12 hex must be what the folder's name carries after its version. A copy whose bytes were changed, or a folder
 * whose name carries no fingerprint, is refused with exit 1, naming what to do: the hooks never run a copy that is not
 * the one `install` made. With the flag off, nothing is fingerprinted and the start is as before, byte for byte.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SCRIPTS = new Set([
  'src/capture/claude-code/user-prompt-submit.js',
  'src/capture/claude-code/pre-tool-use.js',
  'src/capture/claude-code/post-tool-use.js',
  'src/capture/claude-code/stop.js',
  'src/capture/claude-code/law-gate.js',
  'src/capture/claude-code/intake-send.js',
  'src/capture/claude-code/record-event.js', // E3a (1.2.0): the recorder for the other 26 hook events
  'src/capture/connector.js',
  'src/capture/cursor/law-gate.js', // CG1 (LD394): the Closeout Gate's Cursor hooks
  'bin/orunmila.js',
]);
const NAME = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/; // a folder name: no separator, never `.` or `..`

/**
 * NP (1.3.0): a file's text, never waited for: as src/store/no-wait.js readFileNow and appendFileNow, kept here because this
 * file loads no other file of the repo. Every hook starts through this file, so a named pipe at .claude/settings.json
 * would otherwise hold every hook of the project.
 */
const C = fs.constants;
const irregular = (p) => Object.assign(new Error(`ENOTREG: not a regular file, open '${p}'`), { code: 'ENOTREG' });
function openFor(p, flags, mode) {
  const fd = fs.openSync(p, flags | (C.O_NONBLOCK || 0), mode);
  if (fs.fstatSync(fd).isFile()) return fd;
  fs.closeSync(fd);
  throw irregular(p);
}
function textNow(p, encoding = 'utf8') {
  const st = fs.statSync(p); // a pipe is never opened: that would wake a program that waits to write to it
  if (!st.isFile() && !st.isDirectory()) throw irregular(p);
  const fd = openFor(p, C.O_RDONLY);
  try {
    return fs.readFileSync(fd, encoding);
  } finally {
    fs.closeSync(fd);
  }
}
function appendNow(p, text, mode) {
  const fd = openFor(p, C.O_WRONLY | C.O_CREAT | C.O_APPEND, mode);
  try {
    fs.appendFileSync(fd, text);
  } finally {
    fs.closeSync(fd);
  }
}

function fail(words) {
  process.stderr.write(`orunmila: ${words}\n`);
  process.exit(1);
}

/**
 * SEC4 (LD415): the first 12 hex of a version folder's fingerprint, exactly as src/runtime/install.js names the folder
 * (shippedFiles, then fingerprintOf): package.json and every regular file under each of its `files` entries, `/`-separated
 * and sorted, each hashed as its path, a NUL, its length, a NUL, then its bytes, all under one SHA-256. Kept here in
 * Node's own modules only, as the rest of this file, so install.js is never loaded by a hook; test/starter.js holds the
 * two equal.
 */
function fingerprintOf(dir) {
  const pkg = JSON.parse(textNow(path.join(dir, 'package.json')));
  const files = new Set(['package.json']);
  const walk = (rel) => {
    const abs = path.join(dir, ...rel.split('/'));
    const st = fs.lstatSync(abs);
    if (st.isDirectory()) for (const name of fs.readdirSync(abs)) walk(`${rel}/${name}`);
    else if (st.isFile()) files.add(rel);
  };
  for (const entry of Array.isArray(pkg.files) ? pkg.files : []) {
    const rel = String(entry).replace(/\\/g, '/').replace(/\/+$/, '');
    if (fs.existsSync(path.join(dir, ...rel.split('/')))) walk(rel);
  }
  const h = crypto.createHash('sha256');
  for (const rel of [...files].sort()) {
    const buf = textNow(path.join(dir, ...rel.split('/')), null);
    h.update(`${rel}\0${buf.length}\0`);
    h.update(buf);
  }
  return h.digest('hex').slice(0, 12);
}

/**
 * PM2c2 (LD333): the daily update check where no intake runs. With the updates switch on (ORUNMILA_UPDATES=1, or
 * `"updates": true` in <home>/intake/switches.json, the environment winning), and the last check (runtime/last-check)
 * a day old or more, the check is marked and `orunmila update --auto` started through this starter, detached: the
 * hook never waits for it, and never fails for it (any error here is dropped). As src/runtime/daily.js does.
 * R3c-3 (F8): `env` is the environment starterEnv gives, so under the laws lock a settings file's ORUNMILA_UPDATES is not
 * read here (the switch file is), and the check's own start gets that environment too.
 */
function dailyCheck(home, env = process.env) {
  try {
    const v = env.ORUNMILA_UPDATES;
    let on = v === '1' ? true : v === '0' ? false : null;
    if (on === null) on = JSON.parse(textNow(path.join(home, 'intake', 'switches.json'))).updates === true;
    if (!on) return;
    const mark = path.join(home, 'runtime', 'last-check');
    let last = 0;
    try {
      last = Date.parse(textNow(mark).trim()) || 0;
    } catch {
      last = 0;
    }
    if (Date.now() - last < 24 * 60 * 60 * 1000) return;
    fs.writeFileSync(`${mark}.${process.pid}.tmp`, new Date().toISOString() + '\n', { mode: 0o600 });
    fs.renameSync(`${mark}.${process.pid}.tmp`, mark);
    require('child_process').spawn(process.execPath, [__filename, 'bin/orunmila.js', 'update', '--auto'], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
  } catch {
    /* the daily check is a convenience: a hook never fails for it */
  }
}

/**
 * R3-3 (R3-D7): the SEC4 check is asked at install: ORUNMILA_VERIFY_RUNTIME=1 or 0 where set, else the switch
 * `"verify_runtime": true` in <home>/intake/switches.json (`orunmila install --with-verify-runtime`), else off.
 */
function verifyRuntime(home, env = process.env) {
  const v = env.ORUNMILA_VERIFY_RUNTIME;
  if (v === '1' || v === '0') return v === '1';
  try {
    return JSON.parse(textNow(path.join(home, 'intake', 'switches.json'))).verify_runtime === true;
  } catch {
    return false; // no switch file, or not JSON: off, as before the switch
  }
}

/**
 * R3-9 (Q1; O's ruling, 2026-12-03): Claude Code hands every hook the `env` block of the project's `.claude/settings.json`
 * and `.claude/settings.local.json`, and the project is the agent's to write. With the laws lock on (ORUNMILA_LAWS_LOCK
 * unless 0, and never the project's own value of it), the starter:
 *   - hands the script its own home as ORUNMILA_HOME (the folder above its own), whatever the environment says;
 *   - drops ORUNMILA_VERIFY_RUNTIME and ORUNMILA_TRIPWIRE_RUNTIME when the project's files set them, so a planted 0 cannot
 *     switch the runtime check off (it reads the switch file instead, as with no variable); R3c-3 (F8): and
 *     ORUNMILA_UPDATES, so a planted 0 cannot stop the daily update check the user switched on (the way off is the
 *     user's own: orunmila install --without-updates, or the variable in the user's shell with no settings file setting it);
 *   - writes a named mark for each value it dropped or replaced: one JSON line in <home>/runtime/env-refused.jsonl (when,
 *     the script, the folder, each variable, why and the settings file that set it) and one line on stderr. It cannot
 *     tell whose value it was (the project's block overrides the user's own shell), so it is never silent about it;
 *     `orunmila status` names the file.
 * With the lock off (ORUNMILA_LAWS_LOCK=0 in the user's shell), the environment passes through as before.
 * R3c-2: the folders read are every folder from the working folder up to the file system's root, and every folder from
 * CLAUDE_PROJECT_DIR (when absolute) up to the root, each by its real path, so a hook started in a subfolder of the
 * project, or pointed at one, still reads the project's files (and, for a project under the home folder, the user's own
 * ~/.claude/settings.json, whose value is refused and named by its file too: R3-D30). A settings file that exists but
 * cannot be read as JSON cannot be told from one that sets these variables, so it counts as setting the switches and
 * the lock, and is named (R3-D31); an empty one (no bytes, or only whitespace) sets nothing (R3e-3). An ORUNMILA_HOME
 * that names the starter's own home changes nothing, so it is never named, whoever set it (R3e-3).
 * Stated limits: a value the user's own shell set is lost when a settings file sets the same variable; a settings file
 * on neither folder's way up (Claude Code started in one folder, the hook run in another, CLAUDE_PROJECT_DIR set to a
 * third) is not read; an ORUNMILA_HOME naming another folder is replaced whoever set it, with its mark. A settings env
 * block cannot set CLAUDE_PROJECT_DIR for the hooks: Claude Code's own value wins (checked with Claude Code 2.1.341 on
 * macOS, a control variable in the same block arriving, LD527). `orunmila status` names a folder whose Claude Code
 * sessions stopped reaching Orunmila (item 6), which is how a settings file the session never loaded shows.
 */
const STARTER_ENV = ['ORUNMILA_HOME', 'ORUNMILA_VERIFY_RUNTIME', 'ORUNMILA_TRIPWIRE_RUNTIME'];
// The switches a settings file may not set under the lock (R3-9; R3c-3 adds the daily update check's).
const SWITCHES = ['ORUNMILA_VERIFY_RUNTIME', 'ORUNMILA_TRIPWIRE_RUNTIME', 'ORUNMILA_UPDATES'];

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

/**
 * R3c-2: the settings files that set the starter's variables, from the working folder and CLAUDE_PROJECT_DIR up to the
 * root. `named` maps each variable to the files that set it; `unsure` lists each file that exists but could not be read
 * as JSON (whether it sets one cannot be told). On Windows the walk ends at the drive (C:\) or the share (\\server\share\).
 */
function projectEnvFiles(env) {
  const starts = [process.cwd()];
  if (typeof env.CLAUDE_PROJECT_DIR === 'string' && path.isAbsolute(env.CLAUDE_PROJECT_DIR)) starts.push(env.CLAUDE_PROJECT_DIR);
  const seen = new Set();
  const named = new Map();
  const unsure = [];
  for (const start of starts) {
    for (let d = real(start); ; d = path.dirname(d)) {
      if (seen.has(d)) break; // the rest of the way up was read from the other start
      seen.add(d);
      for (const name of ['settings.json', 'settings.local.json']) {
        const file = path.join(d, '.claude', name);
        let obj;
        try {
          const text = textNow(file);
          if (!text.trim()) continue; // R3e-3: an empty file sets nothing
          obj = JSON.parse(text);
        } catch (e) {
          if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') unsure.push(file); // there, but not readable as JSON
          continue;
        }
        const block = obj && typeof obj.env === 'object' && obj.env !== null && !Array.isArray(obj.env) ? obj.env : {};
        for (const k of [...STARTER_ENV, 'ORUNMILA_UPDATES', 'ORUNMILA_LAWS_LOCK']) {
          if (Object.prototype.hasOwnProperty.call(block, k)) named.set(k, [...(named.get(k) || []), file]);
        }
      }
      if (path.dirname(d) === d) break;
    }
  }
  return { named, unsure };
}

/**
 * #13 (step 1.7 of the 2026-12-16 plan): two folders are one home when their real paths are equal; on Windows, which
 * names a folder without regard to case, when they are equal but for case (real() keeps the case of a path that does
 * not exist, and of a drive letter as given).
 */
const same = (a, b, platform = process.platform) => {
  const x = real(a);
  const y = real(b);
  return platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/**
 * #13: a home the starter did not use is handed to the script as ORUNMILA_HOME_REFUSED, one JSON object { value, file }
 * (file: the settings file that set it, or null when whose it is cannot be told), so the sender's notice that no intake
 * took the session can name the home the shell named. Only the starter sets it: a value the environment brings for it
 * is dropped, the lock on or off.
 */
const REFUSED_HOME = 'ORUNMILA_HOME_REFUSED';

function starterEnv(home, env, platform = process.platform) {
  const { named, unsure } = projectEnvFiles(env);
  // A file that cannot be read may set the switches or the lock: it counts as setting them.
  const fromProject = new Set([...named.keys(), ...(unsure.length ? [...SWITCHES, 'ORUNMILA_LAWS_LOCK'] : [])]);
  const lockVar = fromProject.has('ORUNMILA_LAWS_LOCK') ? undefined : env.ORUNMILA_LAWS_LOCK;
  const out = { ...env };
  delete out[REFUSED_HOME];
  if (lockVar === '0') return { env: out, refused: [] };
  const refused = [];
  const whose = (k) => (named.has(k) ? { why: `set by ${named.get(k)[0]}`, file: named.get(k)[0] } : { why: `cannot be told: ${unsure[0]} exists but could not be read as JSON, and it may set it`, file: unsure[0] });
  for (const k of SWITCHES) {
    if (fromProject.has(k) && out[k] !== undefined) {
      refused.push({ name: k, value: String(out[k]), ...whose(k) });
      delete out[k];
    }
  }
  const given = out.ORUNMILA_HOME;
  // R3e-3: the starter's own home, whoever set it, changes nothing, so it is not named.
  if (given !== undefined && given !== '' && !same(given, home, platform)) {
    const r = { name: 'ORUNMILA_HOME', value: String(given), ...(fromProject.has('ORUNMILA_HOME') ? whose('ORUNMILA_HOME') : { why: "names another folder than this starter's home; whose value it is cannot be told" }) };
    refused.push(r);
    out[REFUSED_HOME] = JSON.stringify({ value: r.value, file: r.file || null });
  }
  out.ORUNMILA_HOME = home;
  return { env: out, refused };
}

// #12: a project that keeps setting a refused variable adds a line at every hook; at this many bytes the file moves to
// env-refused.1.jsonl (replacing an older one), so at most twice this is kept. `orunmila status` counts both files.
const REFUSED_CAP = 256 * 1024;

function markRefused(home, rel, refused) {
  if (!refused.length) return;
  const line = { at: new Date().toISOString(), script: rel, folder: process.cwd(), refused };
  try {
    fs.mkdirSync(path.join(home, 'runtime'), { recursive: true, mode: 0o700 });
    const file = path.join(home, 'runtime', 'env-refused.jsonl');
    try {
      if (fs.statSync(file).size >= REFUSED_CAP) fs.renameSync(file, path.join(home, 'runtime', 'env-refused.1.jsonl'));
    } catch {
      /* no file yet, or another hook moved it first: append below either way */
    }
    appendNow(file, JSON.stringify(line) + '\n', 0o600);
  } catch {
    /* the stderr line below still says it */
  }
  process.stderr.write(`orunmila: the laws lock is on, so the starter did not use ${refused.map((r) => `${r.name}=${r.value}`).join(', ')} (${[...new Set(refused.map((r) => r.why))].join('; ')}); noted in ${path.join(home, 'runtime', 'env-refused.jsonl')}\n`);
}

function main() {
  const home = path.resolve(__dirname, '..');
  const rel = process.argv[2];
  if (!SCRIPTS.has(rel)) fail(`the starter runs only Orunmila's own scripts, and "${rel}" is not one of them`);
  const file = path.join(home, 'runtime', 'current');
  let version = null;
  try {
    version = textNow(file).trim();
  } catch (e) {
    fail(`no current version is named (${file}: ${e.code || e.message}); run orunmila install again`);
  }
  if (!NAME.test(version)) fail(`${file} says "${version}", which is not a version folder's name; run orunmila install again`);
  const script = path.join(home, 'runtime', version, ...rel.split('/'));
  if (!fs.existsSync(script)) fail(`version ${version} has no ${rel} (${script}); run orunmila install again`);
  // R3-9 (Q1): the environment the script gets, with what the project's settings set refused under the laws lock.
  const { env, refused } = starterEnv(home, process.env);
  markRefused(home, rel, refused);
  if (verifyRuntime(home, env)) {
    // SEC4 (LD415): the copy's bytes against the fingerprint its folder's name carries, before anything in it runs.
    const at = version.indexOf('_');
    const named = at === -1 ? null : version.slice(at + 1);
    let actual = null;
    try {
      actual = fingerprintOf(path.join(home, 'runtime', version));
    } catch (e) {
      fail(`version ${version} could not be fingerprinted (${e.code || e.message}), so its files are not known to be the ones orunmila install made (ORUNMILA_VERIFY_RUNTIME=1); run orunmila install again`);
    }
    if (named === null || actual !== named) {
      fail(`version ${version}'s files do not match the fingerprint its name carries (${named === null ? 'none' : named}; the files give ${actual}): the copy was changed, or is not one orunmila install made (ORUNMILA_VERIFY_RUNTIME=1); run orunmila install again`);
    }
  }
  if (rel.startsWith('src/capture/')) dailyCheck(home, env); // a hook: the place to check where no intake runs
  const r = spawnSync(process.execPath, [script, ...process.argv.slice(3)], { stdio: 'inherit', env });
  if (r.error) fail(`${rel} could not be run (${r.error.code || r.error.message})`);
  process.exit(r.status === null ? 1 : r.status);
}

if (require.main === module) main();
module.exports = { SCRIPTS, fingerprintOf, starterEnv, markRefused, same, REFUSED_CAP, STARTER_ENV }; // the one list: install.js and the updater's self-check read it from here; SEC4's fingerprint, for the test that holds it equal to install.js's
