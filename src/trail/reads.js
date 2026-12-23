// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/trail/reads.js: the files a command's own words say it read (Protocol 1.3.0, step 2.3's "reads by a command, to be
 * named as inferred"). No hook and no disk watch records a read a command makes, so this is an inference from its words
 * and is always shown as one: the command may have failed first, and a program reads many files it never names.
 *
 *   readsNamed(text, known) -> [path, ...] as written, `/` between its parts, less a leading ./ : what a printing program
 *     (cat, head, grep, jq ...) is given, the script a runtime (node, python, sh ...) or a path of its own runs, and what
 *     `<` takes in. A word counts as a file when its name has an ending, or `known` (a Set of the session's paths) holds it.
 *     Left out, never guessed: a pattern, a variable, a URL, code or text in quotes, a here-document, a script's own
 *     arguments, and any other program's files (cp, git, make)
 */

const SHOWS = new Set(['cat', 'bat', 'less', 'more', 'head', 'tail', 'nl', 'tac', 'wc', 'strings', 'diff', 'type', 'gc', 'get-content']);
const MATCHES = new Set(['sed', 'awk', 'jq', 'grep', 'egrep', 'rg']); // their first word is what to look for, not where
const RUNS = new Set(['.', 'source', 'sh', 'bash', 'zsh', 'dash', 'fish', 'pwsh', 'powershell', 'node', 'deno', 'bun', 'tsx', 'ts-node', 'python', 'python3', 'py', 'ruby', 'perl', 'php']);
const BEFORE = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec']);
const TEXT = '\0'; // stands for quoted code or text, and for an escaped space: still a word, never a file's name

/**
 * The command cut where a shell would: [{ words, takes, outs, texts }], one for each program it runs, `takes` what `<`
 * gives it, `outs` what `>` writes to, `texts` its quoted texts and here-documents. One pass
 * over the text, so a very long command costs no more than its length. A
 * here-document's lines are no command, and a quoted text with a space or a bracket in it is TEXT.
 */
function programsIn(text) {
  const out = [];
  const fresh = () => ({ words: [], takes: [], outs: [], texts: [] });
  let seg = fresh();
  let cur = '';
  let begun = false;
  let role = null; // what the next word is: 'out' of >, 'in' of <, 'here' the end word of <<
  const here = [];
  const push = () => {
    if (begun) {
      if (role === 'here') here.push({ stop: cur, seg });
      else if (role === 'out') seg.outs.push(cur);
      else if (role === 'in') seg.takes.push(cur);
      else if (role === null) seg.words.push(cur);
      role = null;
    }
    [cur, begun] = ['', false];
  };
  const cut = () => {
    push();
    if (seg.words.length || seg.takes.length || seg.outs.length) out.push(seg);
    [seg, role] = [fresh(), null];
  };
  const add = (t) => ([cur, begun] = [cur + t, true]);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== c) end += c === '"' && text[end] === '\\' ? 2 : 1;
      const inner = text.slice(i + 1, end);
      const isText = end >= text.length || /[\s(){};|&<>]/.test(inner);
      if (isText) seg.texts.push(inner);
      add(isText ? TEXT : inner);
      i = end;
    } else if (c === '\\' && /\s/.test(text[i + 1] || '')) {
      i += 1;
      if (text[i] === '\n') push();
      else add(TEXT);
    } else if (c === '\n') {
      cut();
      while (here.length && i < text.length) {
        const stop = text.indexOf('\n', i + 1);
        const line = text.slice(i + 1, stop < 0 ? text.length : stop);
        if (line.trim() === here[0].stop) here.shift();
        else here[0].seg.texts.push(line);
        i = stop < 0 ? text.length : stop;
      }
    } else if (c === ' ' || c === '\t' || c === '\r') push();
    else if (c === '&' && role === 'out' && !begun) add(c); // 2>&1
    else if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')') cut();
    else if (c === '>' || c === '<') {
      if (/^\d$/.test(cur)) [cur, begun] = ['', false]; // 2>
      push();
      let n = 1;
      while (n < 3 && text[i + n] === c) n += 1;
      i += n - 1;
      role = c === '>' || n === 3 ? 'out' : n === 2 ? 'here' : 'in';
      if (role === 'here' && text[i + 1] === '-') i += 1;
    } else add(c);
  }
  cut();
  return out;
}

const posix = (w) => w.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
const isPlain = (w) => w !== '' && w.length <= 1024 && !w.startsWith('-') && !/[\0$*?{}[\]<>=^`'"]|:\/\//.test(w);
const hasEnding = (w) => /^.+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(w.slice(w.lastIndexOf('/') + 1));

function readsNamed(text, known = new Set()) {
  const out = new Set();
  const take = (w) => {
    const p = posix(w);
    if (isPlain(p) && (hasEnding(p) || known.has(p))) out.add(p);
  };
  for (const { words, takes } of programsIn(String(text || ''))) {
    takes.forEach(take);
    const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w) && !BEFORE.has(w));
    if (at < 0) continue;
    const program = posix(words[at]).split('/').pop().toLowerCase().replace(/\.exe$/, '');
    const given = words.slice(at + 1).filter((x) => !x.startsWith('-'));
    if (SHOWS.has(program)) given.forEach(take);
    else if (MATCHES.has(program)) given.slice(1).forEach(take);
    else if (RUNS.has(program) || words[at] === '.') given.slice(0, 1).forEach(take);
    else if (/[\\/]/.test(words[at])) take(words[at]);
  }
  return [...out];
}

module.exports = { readsNamed, programsIn };
