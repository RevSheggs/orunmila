// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/laws/test-commands.js — TL (1.3.0): the test commands a project keeps outside a package.json, read from the changed
 * lines of a kept diff, for R27 (src/babalawo/weakened.js). Each file by its own shape:
 *
 *   make   Makefile, GNUmakefile, *.mk, justfile: a recipe line, what a test target needs (`test: unit e2e`), a variable
 *   ini    tox.ini: the lines under `commands`
 *   toml   pyproject.toml: `test = "pytest"`, `test = { cmd = "pytest" }`
 *   yaml   Taskfile.yml and the CI files (GitHub, GitLab, CircleCI, Azure, Bitbucket, Travis, Buildkite): `run:`,
 *          `script:`, `cmd:` and the like, and the lines under them
 *   code   noxfile.py (`session.run("pytest")`), Jenkinsfile (`sh 'npm test'`)
 *
 * A line counts when it runs a test runner the facts line knows (facts.js isTestRun), or stands in a target or key named for
 * the tests. A line only moved, or silenced with make's `@`, is no change. Pure: text in, a list out.
 *
 * Not read (stated limits): a target's name further than the diff's three lines of context (the command is then known only by
 * its runner), a command spread over lines with `\`, `continue-on-error`, a step taken out of a CI file by a condition, and any
 * file not named above.
 *
 *   kindOf(path)                 -> 'make' | 'ini' | 'toml' | 'yaml' | 'code' | null
 *   commandsChanged(path, diffs) -> [{ name (null: not known), before, after (null: taken out) }], from the command before the
 *                                   first diff to the one after the last
 */

const { isTestRun } = require('./facts');

const KINDS = [
  ['make', /^(?:GNU)?makefile$|\.mk$|^\.?justfile$/i],
  ['ini', /^tox\.ini$/],
  ['toml', /^pyproject\.toml$/],
  ['yaml', /^taskfile\.ya?ml$|^\.gitlab-ci\.ya?ml$|^azure-pipelines\.ya?ml$|^bitbucket-pipelines\.ya?ml$|^\.travis\.ya?ml$/i],
  ['code', /^noxfile\.py$|^Jenkinsfile$/],
];
const CI_FOLDER = /(?:^|\/)(?:\.github\/workflows|\.circleci|\.buildkite)\/[^/]+\.ya?ml$/;

function kindOf(p) {
  if (typeof p !== 'string') return null;
  const s = p.replace(/\\/g, '/');
  if (CI_FOLDER.test(s)) return 'yaml';
  const hit = KINDS.find(([, re]) => re.test(s.split('/').pop()));
  return hit ? hit[0] : null;
}

const TESTS = /^(?:tests?|check|unit|e2e|integration)(?:[:_-].*)?$/;
const YAML_KEY = /^(run|script|cmds?|commands?|sh|bash|pwsh|powershell)\s*:\s*(.*)$/;

const bare = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2');
/** `$(PYTHON) -m pytest`, `{envpython} -m pytest` and make's leading `-`, as the line the runner list reads. */
const runs = (c) => isTestRun(c.replace(/^-/, '').replace(/\$[({](\w+)[)}]/g, (m, v) => v.toLowerCase()).replace(/\{envpython\}/g, 'python'));

/** One line of the file -> { name, command, test } or null; `at` holds the target or key the line stands under. */
const READ = {
  make(line, at) {
    const recipe = /^\s/.test(line);
    if (recipe) {
      const command = line.trim().replace(/^[@+-]+/, (x) => (x.includes('-') ? '-' : ''));
      return { name: at.name || null, command, test: TESTS.test(at.name || '') || runs(command) };
    }
    const set = /^(?:export\s+)?([\w.-]+)\s*(?:::|[:?+!])?=\s*(.*)$/.exec(line);
    if (set) return { name: set[1], command: set[2].trim(), test: runs(set[2]) };
    const target = /^([\w./-]+)[^:=#]*::?\s*(.*)$/.exec(line);
    if (!target) return null;
    at.name = target[1];
    const command = target[2].replace(/^;\s*/, '').trim();
    return command ? { name: at.name, command, test: TESTS.test(at.name) || runs(command) } : null;
  },
  ini(line, at) {
    if (/^\[/.test(line)) {
      at.name = null;
      return null;
    }
    const key = /^([\w.-]+)\s*=\s*(.*)$/.exec(line);
    if (key) at.name = key[1];
    const command = (key ? key[2] : line).trim();
    // under no key the diff shows, one word alone may be a package's name in `deps`
    if (!command || (at.name ? !/^commands/.test(at.name) : !/\s/.test(command))) return null;
    return { name: null, command, test: runs(command) };
  },
  toml(line) {
    const m = /^\s*["']?([\w.:-]+)["']?\s*=\s*(?:\{.*?\b(?:cmd|shell|command)\s*=\s*)?(["'])(.*?)\2/.exec(line);
    return m ? { name: TESTS.test(m[1]) ? m[1] : null, command: m[3], test: TESTS.test(m[1]) || runs(m[3]) } : null;
  },
  yaml(line) {
    const t = line.trim().replace(/^-\s+/, '');
    const key = YAML_KEY.exec(t);
    if (!key && /^["']?[\w. -]+["']?\s*:(?:\s|$)/.test(t)) return null;
    const command = bare(key ? key[2] : t);
    return command && !/^[|>][+-]?\d*$/.test(command) ? { name: null, command, test: runs(command) } : null;
  },
  code(line) {
    const nox = /\bsession\.run(?:_always)?\((.*)$/.exec(line);
    const sh = /\b(?:sh|bat|powershell)\b\s*\(?\s*(["'])(.*?)\1/.exec(line);
    if (!nox && !sh) return null;
    const command = nox ? [...nox[1].matchAll(/(["'])(.*?)\1/g)].map((m) => m[2]).join(' ') : sh[2];
    return command ? { name: null, command, test: runs(command) } : null;
  },
};

const same = (a, b) => a.command === b.command && a.name === b.name;

/** One diff -> its blocks of lines out and lines in, each read under the target it stands in on its own side. */
function blocksOf(kind, text) {
  const blocks = [];
  let was = {};
  let is = {};
  let open = null;
  let inside = false;
  const read = (line, at) => (/^\s*(?:#|\/\/)/.test(line) ? null : READ[kind](line, at));
  for (const l of String(text).split('\n')) {
    if (l.startsWith('@@')) {
      [was, is, open, inside] = [{}, {}, null, true];
    } else if (!inside || l.startsWith('\\')) {
      continue; // the two file lines, or "No newline at end of file"
    } else if (l.startsWith('-') || l.startsWith('+')) {
      if (!open) blocks.push((open = { out: [], put: [] }));
      const got = read(l.slice(1).replace(/\r$/, ''), l[0] === '-' ? was : is);
      if (got) open[l[0] === '-' ? 'out' : 'put'].push(got);
    } else {
      open = null;
      const line = l.slice(1).replace(/\r$/, '');
      read(line, was);
      read(line, is);
    }
  }
  return blocks;
}

function commandsChanged(p, diffs) {
  const kind = kindOf(p);
  if (!kind) return [];
  const seen = [];
  for (const text of diffs) {
    const blocks = blocksOf(kind, text);
    const outs = blocks.flatMap((b) => b.out);
    const puts = blocks.flatMap((b) => b.put);
    for (const b of blocks) {
      const out = b.out.filter((x) => !puts.some((y) => same(x, y))); // a line only moved is no change
      const put = b.put.filter((x) => !outs.some((y) => same(x, y)));
      out.forEach((x, i) => {
        const to = put[i] && put[i].name === x.name ? put[i] : put.find((y) => x.name !== null && y.name === x.name);
        const after = to ? to.command : null;
        const earlier = seen.find((e) => e.after === x.command && e.name === x.name);
        if (earlier) earlier.after = after;
        else if (x.test) seen.push({ name: x.name, before: x.command, after });
      });
      for (const y of put) {
        const back = seen.find((e) => e.after === null && e.before === y.command && e.name === y.name);
        if (back) back.after = y.command;
      }
    }
  }
  return seen.filter((e) => e.before !== e.after);
}

module.exports = { kindOf, commandsChanged };
