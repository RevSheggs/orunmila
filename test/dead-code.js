// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/dead-code.js — DC (1.3.0): what a file of the product offers, something in the product uses. Two checks had been
 * written, one with its tests, and never connected: nothing said so, and one of them was a thing Orunmila should have been
 * catching (a changed test command; now R27, test/weakened.js TC1). Read by the syntax tree (espree, eslint's own parser,
 * which `npm ci` installs), never by a search over text, so a name in a comment is no use of it.
 *
 * Not seen: a name some other file uses for a thing of its own counts as a use.
 */

const { assert, fs, path, ROOT, it, runAll } = require('./helpers');
const espree = require(require.resolve('espree', { paths: [path.dirname(require.resolve('eslint/package.json'))] }));

/** Used by tests alone, each on purpose. */
const FOR_TESTS = {
  'src/babalawo/interface.js register': 'how another judge is given to Orunmila (brief lines 127, 682); it ships with one',
  'src/laws/repo-env.js repoEnv': 'the names alone of what repoEnvFiles finds',
  'src/opon/intake/redact.js envValuesFrom': 'the values alone of what envEntriesFrom finds',
  'src/opon/intake/regular-file.js streamRegular': 'chunksNow, null where it throws',
  'src/opon/intake/router.js snapNow': "the closeout's own reading of a file",
  'src/opon/ledger/session-log.js verifySessionLog': 'verifySession, by the name the log\'s tests give it',
};

const filesOf = (top) => (fs.existsSync(path.join(ROOT, top)) ? fs.readdirSync(path.join(ROOT, top), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesOf(path.join(top, e.name)) : e.name.endsWith('.js') ? [path.join(top, e.name)] : [])) : []);

/** The names a source offers in `module.exports = { … }`, and every name and string it holds elsewhere, counted. */
function read(source) {
  const offers = [];
  const names = new Map();
  const saw = (n) => names.set(n, (names.get(n) || 0) + 1);
  const visit = (n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n.type !== 'string') return undefined;
    const l = n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && n.left.object.name === 'module' && n.left.property.name === 'exports' ? n.right : null;
    if (l && l.type === 'ObjectExpression') {
      for (const p of l.properties) {
        if (p.key) offers.push(p.key.name || String(p.key.value));
        if (!p.shorthand) visit(p.value || p.argument);
      }
      return undefined;
    }
    if (n.type === 'Identifier') saw(n.name);
    if (n.type === 'Literal' && typeof n.value === 'string') saw(n.value);
    for (const k of Object.keys(n)) if (k !== 'type') visit(n[k]);
    return undefined;
  };
  visit(espree.parse(source, { ecmaVersion: 'latest', sourceType: 'commonjs' }).body);
  return { offers, names };
}

/** [file, name] for each name a file offers that no other file of `files` holds, and that the file itself uses nowhere. */
function unused(files) {
  const all = Object.entries(files).map(([f, source]) => [f.split(path.sep).join('/'), read(source)]);
  return all.flatMap(([f, r]) => r.offers.filter((n) => (r.names.get(n) || 0) <= 1 && !all.some(([g, o]) => g !== f && o.names.has(n))).map((n) => `${f} ${n}`)).sort();
}

it('DC1: the reader tells a use from a comment, and from the line that offers the name', () => {
  const a = "// left is used\nfunction left() {}\nfunction right() {}\nfunction own() { return 1; }\nown();\nmodule.exports = { left, right, own, other: right };\n";
  assert.deepStrictEqual(unused({ 'a.js': a, 'b.js': "const { right } = require('./a'); right();" }), ['a.js left', 'a.js other']);
  assert.deepStrictEqual(unused({ 'a.js': a, 'b.js': "const x = require('./a'); x.left(); x['other'](); x.right();" }), []);
});

it('DC2: everything src/, bin/ and hooks/ offer is used by the product, or is named here with why it is for tests alone', () => {
  const files = ['src', 'bin', 'hooks', 'scripts'].flatMap(filesOf);
  assert.ok(files.length > 100, `${files.length} files read`);
  const found = unused(Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]))).filter((x) => !x.startsWith('scripts/'));
  assert.deepStrictEqual(found, Object.keys(FOR_TESTS).sort());
});

runAll('dead-code');
