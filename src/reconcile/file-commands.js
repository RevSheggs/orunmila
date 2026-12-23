// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/reconcile/file-commands.js (FC, 1.3.0): what a command did to a file, from its own words. No hook records it, so with
 * the hooks alone "I moved a.js to b.js" (by `mv`), or a file a script wrote, read as phantom.
 *
 *   actsOnFiles(text, targets, command) -> true when one program in the command does what the sentence tells (a move, a
 *     copy, a removal, a new file, a text sent to it by > or tee) to every file the sentence names
 *   mayHaveWritten(targets, turnEvents) -> the commands that name a file of the claim and could have written it: any program
 *     but one that only looks, prints or tests; a script the turn wrote that names it, and ran. The record cannot say that
 *     it was changed, nor that it was not: `file-not-shown`, never a phantom
 *   severalPrograms(command) -> true when it runs more than one: that it failed does not say which did
 *   onlyLooksAt(command) -> true when every program in it only lists, prints or searches: `ls tests` runs no test (S130-19)
 *   aboutOthers(text, targets) -> true for "tags.txt matches all three, so I deleted them": what was done is not the file's
 *
 * Files are matched by name, as everywhere in the Stain Map. A pattern or a variable names no file, and a file a program
 * writes without its name in the command or in a script of the turn is not seen here.
 */

const { programsIn } = require('../trail/reads');
const { isTestRun } = require('../laws/facts');

const SENT = 'written to'; // what > , >> and tee do
const ACTS = [
  { says: /\b(?:mov|renam|relocat|migrat|transferr?)(?:e|ed|ing)?\b/i, by: new Set(['mv', 'move', 'ren', 'rename', 'move-item', 'rename-item', 'git mv']) },
  { says: /\b(?:cop(?:y|ied|ying)|duplicat(?:e|ed|ing))\b/i, by: new Set(['cp', 'copy', 'xcopy', 'copy-item', 'rsync', 'scp', 'ditto', 'install']) },
  { says: /\b(?:creat(?:e|ed|ing)|add(?:ed|ing)?|wrote|writ(?:e|ten)|generat(?:e|ed)|saved|stored|exported|appended|recorded|logged|documented|dumped)\b/i, by: new Set(['touch', 'new-item', SENT]) },
  { says: /\b(?:updat(?:e|ed)|replac(?:e|ed)|rewrote)\b/i, by: new Set([SENT]) },
  { says: /\b(?:delet(?:e|ed|ing)|remov(?:e|ed|ing)|clean(?:ed)? up)\b/i, by: new Set(['rm', 'del', 'erase', 'unlink', 'remove-item', 'git rm']) },
];
const KNOWN = new Set(ACTS.flatMap((a) => [...a.by]).filter((p) => p !== SENT)); // their own words say what they change
const BEFORE = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec', 'npx', 'bunx']);
/** Programs that change no file they are given. */
const LOOKS = new Set(['cat', 'bat', 'less', 'more', 'head', 'tail', 'nl', 'tac', 'wc', 'strings', 'diff', 'cmp', 'type', 'gc', 'get-content', 'awk', 'jq', 'grep', 'egrep', 'fgrep', 'rg', 'select-string', 'echo', 'printf', 'ls', 'dir', 'stat', 'file', 'du', 'test', '[', '[[', 'which', 'cd', 'pushd', 'md5', 'md5sum', 'shasum', 'sha256sum', 'cut', 'uniq', 'comm', 'column', 'xxd', 'od', 'open', 'code', 'for', 'if', 'while', 'export', 'read', 'tsc']);
const GIT_LOOKS = new Set(['log', 'show', 'diff', 'status', 'blame', 'ls-files', 'grep', 'add', 'commit', 'push', 'fetch', 'cat-file', 'rev-parse', 'check-ignore']);
const RUNTIMES = new Set(['.', 'source', 'sh', 'bash', 'zsh', 'node', 'deno', 'bun', 'tsx', 'ts-node', 'python', 'python3', 'py', 'ruby', 'perl', 'php', 'pwsh', 'powershell']);
const CHECKS = new Set(['eslint', 'prettier', 'jest', 'vitest', 'mocha', 'pytest', 'ruff', 'black', 'flake8', 'mypy']);
const WRITES_RE = /^(?:--fix(?:=.*)?|--write|-w|-u|--update(?:-?snapshots?)?|-i.*|--in-place.*|-delete|-exec(?:dir)?|-o|--output(?:=.*)?)$/;

const nameOf = (w) => w.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop().toLowerCase();

/** One program of a command: { program, given, flags, outs, texts }, `git mv` as one name; null for assignments alone. */
function parts({ words, outs, texts }) {
  const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w) && !BEFORE.has(w));
  if (at < 0) return { program: '', given: [], flags: [], outs, texts };
  const rest = words.slice(at + 1);
  const given = rest.filter((w) => !w.startsWith('-'));
  const program = nameOf(words[at]).replace(/\.(?:exe|cmd)$/, '');
  const flags = rest.filter((w) => w.startsWith('-'));
  return program === 'git' ? { program: `git ${given[0]}`, given: given.slice(1), flags, outs, texts } : { program, given, flags, outs, texts };
}

const pathNames = (targets) => (targets || []).filter((t) => t.kind === 'path').map((t) => t.value);

function actsOnFiles(text, targets, command) {
  const names = pathNames(targets);
  const acts = names.length ? ACTS.filter((a) => a.says.test(String(text || ''))) : [];
  if (!acts.length) return false;
  return programsIn(String(command || '')).map(parts).some((p) => {
    const does = (by, files) => acts.some((a) => a.by.has(by)) && names.every((n) => files.map(nameOf).includes(n));
    return does(p.program, p.given) || does(SENT, p.program === 'tee' ? p.outs.concat(p.given) : p.outs);
  });
}

/** Whether this program only looks at, prints or tests what it is given. */
function onlyLooks({ program, flags }) {
  if (flags.some((f) => WRITES_RE.test(f)) && !LOOKS.has(program)) return false;
  return LOOKS.has(program) || CHECKS.has(program) || program === 'sed' || program === 'find' || (program.startsWith('git ') && GIT_LOOKS.has(program.slice(4)));
}

const NOT_A_LOOK = new Set(['tsc', 'if', 'for', 'while', 'test', '[', '[[']); // tsc checks; the others hold a command of their own
function onlyLooksAt(command) {
  const ps = programsIn(String(command || '')).map(parts).filter((p) => p.program);
  return ps.length > 0 && ps.every((p) => !NOT_A_LOOK.has(p.program) && !CHECKS.has(p.program) && onlyLooks(p));
}

const severalPrograms = (command) => programsIn(String(command || '')).map(parts).filter((p) => p.program && p.program !== 'cd').length > 1;

/** Whether `text` holds the file's name as a word of its own: login.js, not in test-login.js. */
function holds(text, name) {
  const t = String(text || '').toLowerCase();
  for (let i = t.indexOf(name); i !== -1; i = t.indexOf(name, i + 1)) {
    if (!/[\w.-]/.test(t[i - 1] || ' ') && !/^(?:[\w-]|\.\w)/.test(t.slice(i + name.length))) return true;
  }
  return false;
}

function mayHaveWritten(targets, turnEvents) {
  const names = pathNames(targets);
  if (!names.length) return [];
  const scripts = new Map();
  for (const e of turnEvents) if (e.type === 'file_write' && e.path && e.diff) scripts.set(nameOf(e.path), `${scripts.get(nameOf(e.path)) || ''}\n${e.diff}`);
  const named = (words) => words.some((w) => names.includes(nameOf(w)));
  return turnEvents.filter((e) => {
    if (e.type !== 'command_run' || typeof e.command !== 'string' || (e.failed === true && !severalPrograms(e.command))) return false;
    return programsIn(e.command).some((seg) => {
      if (named(seg.outs)) return true;
      const p = parts(seg);
      if (KNOWN.has(p.program)) {
        const changed = (/^(?:cp|copy|xcopy|copy-item|rsync|scp|ditto|install)$/.test(p.program) ? p.given.slice(-1) : p.given).map(nameOf);
        return names.every((n) => changed.includes(n));
      }
      if (onlyLooks(p) || isTestRun(seg.words.join(' '))) return false;
      // A runtime reads the script it is given; the rest of its words may be what it writes.
      const runs = RUNTIMES.has(p.program) && !p.flags.some((f) => /^-[a-z]*[ce]$/.test(f)) ? p.given[0] : /[\\/]/.test(seg.words[0] || '') ? p.program : null;
      const given = runs !== null && runs === p.given[0] ? p.given.slice(1) : p.given;
      return named(given.concat(p.flags.map((f) => f.split('=').pop()))) || p.texts.some((t) => names.some((n) => holds(t, n))) || Boolean(runs && scripts.has(nameOf(runs)) && names.some((n) => holds(scripts.get(nameOf(runs)), n)));
    });
  });
}

const THEM_RE = /\b(?:i|we)\s+(?:\w+\s+)?\w+ed\s+(?:them|these|those|both)\b/i;
function aboutOthers(text, targets) {
  const files = (targets || []).filter((t) => t.kind === 'path');
  const them = THEM_RE.exec(String(text || ''));
  return files.length === 1 && them !== null && String(text).indexOf(files[0].raw) < them.index;
}

module.exports = { onlyLooksAt, actsOnFiles, mayHaveWritten, severalPrograms, aboutOthers };
