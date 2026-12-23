// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * facts.js — the facts line: what a turn's records show, read without the
 * agent's prose.
 *
 * The law gate reads words, and an agent can always find words no law lists.
 * The facts line does not read words at all. It says which test commands the
 * turn ran and what the record holds as their exit status, and which files the
 * turn changed, naming the test files among them. "All green on my end" with
 * no test run beside it reads "Test runs this turn: none" whatever the
 * sentence says. Pure: records in, one line out; no disk, no clock.
 *
 * A test run is recognised by its runner's name (isRunnerStep below). That list is
 * fixed and will miss a project's own test script under another name; the
 * line then says "none" for a turn that did test. Recognising the project's
 * own command is later work (plan item 10).
 */

const path = require('path');
const { passSignalOf } = require('../capture/agents');

// A command line's independent parts. A runner anywhere on the line counts, so
// `cd ../other && npm test` is a test run; the line is shown whole, cd and all.
// BG (1.3.0): so does a lone `&`, which leaves what is before it running; never a redirect's (`2>&1`, `&>`) or `|&`'s.
const SEPARATORS = /;|&&|\|\||\||\n|(?<![&|<>])&(?![&>])/;

// 1.3.0 (TR): the runners, each known by its program's name (its path and Windows' .cmd or .exe dropped) and, for some, by
// the word after it. Options are stepped over; VALUED are those whose next word is their value, not the command.
const DIRECT = new Set(['jest', 'vitest', 'mocha', 'pytest', 'py.test', 'rspec', 'phpunit', 'tox', 'nox', 'ctest']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const WITH_TEST = new Set(['go', 'cargo', 'deno', 'dotnet', 'mix', 'swift', 'playwright']);
const RUN_BY = new Set(['uv', 'poetry', 'pipenv', 'pdm', 'hatch', 'rye', 'bundle']); // `uv run X`, `bundle exec X`
const VALUED = {
  npm: ['--prefix', '-C', '--dir', '--cwd', '--filter', '-F', '--workspace', '-w'],
  go: ['-C'],
  cargo: ['--manifest-path', '--config', '-C'],
  python: ['-X', '-W'],
  make: ['-C', '-f', '-I', '-o', '-W'],
  gradle: ['-x', '--exclude-task', '-p', '--project-dir', '-b'],
  mvn: ['-f', '--file', '-pl', '-P', '-s'],
  caffeinate: ['-t', '-w'],
  nice: ['-n'],
  timeout: ['-k', '-s', '--signal', '--kill-after'],
  env: ['-u', '-C', '--unset', '--chdir'],
  npx: ['-p', '--package'],
};
const WRAPPERS = new Set(['caffeinate', 'nice', 'timeout', 'env', 'npx', 'time', 'nohup', 'command', 'exec']);
const SAME = { bunx: 'npx', uvx: 'npx', gtimeout: 'timeout', mvnw: 'mvn', gradlew: 'gradle', gmake: 'make' };
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const TEST_WORD = /^test\b/;

// A file is a test file by its folder or its name.
const TEST_DIR = /(?:^|\/)(?:tests?|__tests__|spec)\//;
const TEST_NAME = /(?:\.(?:test|spec)\.[^/]+|(?:^|\/)test_[^/]+\.py|_test\.(?:py|go))$/;

const MAX_RUNS = 5;
const MAX_COMMAND = 80;

// A heredoc's body, from the line after `<<DELIM` through the closing DELIM line.
// It is the command's input, not more command line: a commit message saying
// "npm test 17/17" is not a test run (NF59). An unclosed heredoc is left as it is.
const HEREDOC_BODY = /((?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_]\w*)\2[^\n]*)\n(?:[^\n]*\n)*?[ \t]*\3[ \t]*(?=\n|$)/g;
// Except where a shell or ssh is the command fed the heredoc: it runs the body,
// so there the body is the command (`bash <<EOF`, `ssh host <<EOF`).
const SHELL_FED = /(?:^|[;&|(\n])\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:bash|sh|zsh|dash|ksh|ssh)\b[^;&|(\n]*$/;

/**
 * Heredoc bodies dropped, then quoted spans blanked out, so a `|` or `;` inside
 * an argument splits nothing. Bodies go first: a quoted delimiter ('EOF') would
 * otherwise be blanked, and an apostrophe in the body paired with a later one.
 */
function unquoted(command) {
  return command
    .replace(HEREDOC_BODY, (body, opener, quote, delim, at, line) => (SHELL_FED.test(line.slice(0, at)) ? body : opener))
    .replace(/"[^"]*"/g, '""')
    .replace(/'[^']*'/g, "''");
}

function program(word) {
  const name = word.split(/[\\/]/).pop().replace(/\.(?:cmd|exe|bat|ps1)$/i, '');
  return SAME[name] || (/^python[\d.]*$/.test(name) ? 'python' : name);
}

/** Is this one part of a command line (no separators in it) a test runner? Its words are read once, left to right. */
function isRunnerStep(part) {
  const w = part.trim().split(/\s+/);
  let i = 0;
  // Past the options of `name`, their values included.
  const options = (name) => {
    for (; i < w.length && w[i].startsWith('-') && w[i] !== '--'; i++) if ((VALUED[name] || []).includes(w[i])) i++;
  };
  for (;;) {
    while (i < w.length && ASSIGNMENT.test(w[i])) i++;
    if (i >= w.length) return false;
    const name = program(w[i++]);
    if (DIRECT.has(name)) return true;
    if (WRAPPERS.has(name)) {
      options(name);
      if (name === 'timeout') i++; // how long
      continue;
    }
    if (RUN_BY.has(name)) {
      options(name);
      if (w[i] !== 'run' && w[i] !== 'exec') return false;
      i++;
      options(name);
      continue;
    }
    if (PACKAGE_MANAGERS.has(name)) {
      options('npm');
      if (name === 'npm' && w[i] === 't') return true;
      if (name === 'yarn' && w[i] === 'workspace') i += 2;
      if (w[i] === 'exec' || w[i] === 'dlx' || w[i] === 'x') {
        i++;
        options('npx');
        if (w[i] === '--') i++;
        continue;
      }
      if (w[i] === 'run' || w[i] === 'run-script') {
        i++;
        options('npm');
      }
      return i < w.length && (TEST_WORD.test(w[i]) || (name !== 'npm' && DIRECT.has(w[i])));
    }
    if (name === 'node') {
      for (; i < w.length && w[i].startsWith('-'); i++) {
        if (/^--test\b/.test(w[i])) return true;
        if (/^(?:-[cep]|--(?:check|eval|print)\b)/.test(w[i])) return false; // a look at the file's grammar, or other code
      }
      return i < w.length && /^(?:\.[\\/])?tests?[\\/]/.test(w[i]);
    }
    if (name === 'python') {
      for (; i < w.length && w[i].startsWith('-'); i++) {
        if (VALUED.python.includes(w[i])) i++;
        else if (/^-[A-Za-z]*c$/.test(w[i])) return false;
        else if (/^-[A-Za-z]*m$/.test(w[i])) return w[i + 1] === 'pytest' || w[i + 1] === 'unittest';
      }
      return false;
    }
    if (WITH_TEST.has(name)) {
      if (name === 'cargo' && w[i] && w[i].startsWith('+')) i++; // the toolchain
      options(name);
      return w[i] === 'test' || (name === 'cargo' && w[i] === 'nextest' && w[i + 1] === 'run');
    }
    if (name === 'make' || name === 'mvn' || name === 'gradle') {
      // Any of the goals named may be the tests'; an option that leaves them out says they did not run.
      const goal = name === 'make' ? /^(?:tests?|check)$/ : name === 'mvn' ? /^(?:test|verify|integration-test)$/ : /^(?:[\w:-]*:)?(?:test|check)$/;
      if (w.some((x) => /^-D(?:skipTests|maven\.test\.skip)(?:=true)?$/.test(x))) return false;
      for (; i < w.length; i++) {
        if (VALUED[name].includes(w[i])) i++;
        else if (goal.test(w[i])) return true;
      }
    }
    return false;
  }
}

function isTestRun(command) {
  return unquoted(command).split(SEPARATORS).some(isRunnerStep);
}

function isPiped(command) {
  return unquoted(command).replace(/\|\|/g, '').includes('|');
}

// A command line's operators, kept as the odd items of a split; a lone `&` as in SEPARATORS.
const OPERATOR = /(\|\||&&|\|&|;|\||\n|(?<![&|<>])&(?![&>]))/;

/** One line as steps, each with the operator before and after it. */
function steps(command) {
  const parts = unquoted(command).split(OPERATOR);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    out.push({ text: parts[i].trim(), before: i ? parts[i - 1] : null, after: i + 1 < parts.length ? parts[i + 1] : null });
  }
  return out;
}

/**
 * BG (1.3.0): does the line leave its last test run going behind the shell's own `&` (`npm test & echo started`)? Its
 * code is then a later step's. A `wait` after it means the tests ended; what their code then proves is strict proof's.
 */
function leavesTestsRunning(command) {
  if (typeof command !== 'string') return false;
  const list = steps(command);
  const last = list.map((st) => isRunnerStep(st.text)).lastIndexOf(true);
  if (last === -1) return false;
  let end = last; // the `&` takes the whole list before it: `npm test && echo ok &`
  while (['&&', '||', '|', '|&'].includes(list[end].after)) end += 1;
  return list[end].after === '&' && !list.slice(end + 1).some((st) => /^wait\b/.test(st.text));
}

/**
 * The exit status as the record holds it. A number is the code. A missing code
 * is a failure when capture flagged one; otherwise it is a pass only for an agent
 * whose success hook is its pass signal (Claude Code, whose hooks report a
 * passing command with no code, N7; Qoder, N2b; Factory Droid, N4), and unknown for every other.
 */
function status(e) {
  // 1.5 (D2b, LD513): a run the agent's sandbox blocked is never a pass. A failing code it states keeps it a failure;
  // otherwise its status is the block (strict proof reads that as unknown, proof.js).
  if (e.sandbox_blocked === true) {
    if (typeof e.exit_code === 'number' && e.exit_code !== 0) return `fail, exit ${e.exit_code}, blocked by the sandbox`;
    return e.failed === true ? 'fail, blocked by the sandbox' : 'blocked by the sandbox';
  }
  // BG (1.3.0): a launch says only that the command started, and one cut short never ended: no pass, whatever code it gave.
  if (e.background === true) return 'left running in the background';
  if (e.interrupted === true) return e.background_end === true ? 'stopped before it ended' : 'interrupted';
  if (typeof e.exit_code === 'number' && e.exit_code !== 0) return `fail, exit ${e.exit_code}`;
  if (e.failed === true && e.exit_code !== 0) return 'fail';
  if (leavesTestsRunning(e.command)) return 'left running in the background';
  if (e.exit_code === 0) return 'pass';
  if (e.background_end === true) return 'status unknown'; // its notice gave no code: never the success hook's pass
  return passSignalOf(e.agent) === 'hook' ? 'pass' : 'status unknown';
}

/**
 * BG (1.3.0): the events without each launch whose end is among them, so a command left running is read once, by its
 * end. Paired by call id only; a launch with no end here stays, and is never a pass (status, above).
 */
function withoutEndedLaunches(events) {
  const ended = new Set((events || []).filter((e) => e && e.background_end === true && e.call_id).map((e) => e.call_id));
  return ended.size ? events.filter((e) => !(e && e.background === true && ended.has(e.call_id))) : events || [];
}

/**
 * BG (1.3.0): why a run is no pass and no failure: 'still-running', 'run-interrupted' or 'unknown' (an end whose notice
 * gave no code); null for every other run.
 */
function unsettled(e) {
  if (e.background === true) return 'still-running';
  if (e.interrupted === true) return 'run-interrupted';
  if (e.failed !== true && !e.exit_code && leavesTestsRunning(e.command)) return 'still-running';
  return e.background_end === true && typeof e.exit_code !== 'number' && e.failed !== true ? 'unknown' : null;
}

// A path with `\` read as `/` and `.` and `..` resolved, so a Windows record and
// a POSIX one are compared and shown alike, whichever platform runs the gate.
const slashed = (p) => path.posix.normalize(String(p).replace(/\\/g, '/'));
const DRIVE = /^[A-Za-z]:\//;

/**
 * The part of `p` under `root`, written with `/`, or null when `p` is not
 * inside it. A root with a drive letter is matched without regard to case, as
 * Windows matches it; any other root, with case.
 */
function under(p, root) {
  if (!root) return null;
  const s = slashed(p);
  if (!s.startsWith('/') && !DRIVE.test(s)) return null;
  const r = slashed(root).replace(/\/+$/, '');
  const fold = DRIVE.test(r + '/') ? (x) => x.toLowerCase() : (x) => x;
  return fold(s).startsWith(fold(r) + '/') ? s.slice(r.length + 1) : null;
}

function shown(p, root) {
  const rel = under(p, root);
  return rel === null ? String(p) : rel;
}

function isTestFile(p) {
  const s = p.replace(/\\/g, '/');
  return TEST_DIR.test(s) || TEST_NAME.test(s);
}

/** TC (1.3.0): a package.json, whose scripts hold the project's test command; TL: composer.json and deno.json, written alike. */
const isScriptsFile = (p) => typeof p === 'string' && /(?:^|[\\/])(?:package\.json|composer\.json|deno\.jsonc?)$/.test(p);

function inside(p, root) {
  return under(p, root) !== null;
}

/** "none", or a count with the test files named. */
function changedFiles(files) {
  if (!files.length) return 'none';
  const tests = files.filter(isTestFile);
  return `${files.length} (test files: ${tests.length ? tests.join(', ') : 'none'})`;
}

/**
 * The facts line for one turn: the Glove's events, as readTurn returns them,
 * and the Sentinel's writes in the turn's window. Each witness's record is
 * shown on its own (brief line 197); a Sentinel write outside `root` belongs
 * to another watched folder and is not counted. `sentinelWrites: null` means
 * the Sentinel's record was not read, and the line says so. `root` also shows
 * paths inside it relative to it.
 */
function factsLine(turnEvents, { root, sentinelWrites = [] } = {}) {
  const runs = [];
  const gloveFiles = [];
  const launched = new Set((turnEvents || []).filter((e) => e && e.background === true).map((e) => e.call_id));
  for (const e of withoutEndedLaunches(turnEvents)) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'command_run' && typeof e.command === 'string' && isTestRun(e.command)) {
      const command = e.command.length > MAX_COMMAND ? e.command.slice(0, MAX_COMMAND - 1) + '…' : e.command;
      const earlier = e.background_end === true && !launched.has(e.call_id) ? ', started in an earlier turn' : '';
      runs.push(`${command} (${status(e)}${isPiped(e.command) ? ', piped' : ''}${earlier})`);
    } else if (e.type === 'file_write' && e.path) {
      const p = shown(e.path, root);
      if (!gloveFiles.includes(p)) gloveFiles.push(p);
    }
  }
  const diskFiles = [];
  for (const e of sentinelWrites || []) {
    if (!e || e.type !== 'file_write' || typeof e.path !== 'string') continue;
    if (root && !inside(e.path, root)) continue;
    const p = shown(e.path, root);
    if (!diskFiles.includes(p)) diskFiles.push(p);
  }

  let testRuns = runs.length ? runs.slice(0, MAX_RUNS).join('; ') : 'none';
  if (runs.length > MAX_RUNS) testRuns += `; and ${runs.length - MAX_RUNS} more`;

  return (
    `Test runs this turn: ${testRuns}. Sentinel: no record, commands are seen by the Glove only. ` +
    `Files changed this turn, Glove: ${changedFiles(gloveFiles)}; Sentinel: ${sentinelWrites === null ? 'not read' : changedFiles(diskFiles)}; Protocol: not read here (the session report has it).`
  );
}

module.exports = { factsLine, isTestRun, isRunnerStep, isTestFile, isScriptsFile, status, unquoted, steps, withoutEndedLaunches, unsettled };
