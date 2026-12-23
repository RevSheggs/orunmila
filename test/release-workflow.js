// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/release-workflow.js — R2 (Phase 7, LD361, LD363; brief v4 line 741): the npm release runs from GitHub
 * Actions, started by hand by O, with npm trusted publishing, so the package carries provenance (a signed link to
 * the exact source it was built from) and no npm token is stored anywhere. The workflow is read as text, a line at a
 * time, by its YAML structure (key at an indent), never by a search of its words.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');

const FILE = path.join(ROOT, '.github', 'workflows', 'release.yml');
const text = () => fs.readFileSync(FILE, 'utf8');
const lines = () => text().split('\n');
const indentOf = (l) => l.length - l.trimStart().length;

/** The block under a top-level or nested key: every following line indented deeper than the key, as text lines. */
function block(key, at = 0, from = lines()) {
  const i = from.findIndex((l) => indentOf(l) === at && l.trim() === `${key}:`);
  if (i < 0) return null;
  const out = [];
  for (const l of from.slice(i + 1)) {
    if (l.trim() === '' || l.trim().startsWith('#')) continue;
    if (indentOf(l) <= at) break;
    out.push(l);
  }
  return out;
}
const keysAt = (b, at) => b.filter((l) => indentOf(l) === at && !l.trim().startsWith('-')).map((l) => l.trim().split(':')[0]);
/** Every `run:` command in the file, multi-line blocks joined, as the shell would get them. */
function runs() {
  const ls = lines();
  const out = [];
  for (let i = 0; i < ls.length; i++) {
    const t = ls[i].trim().replace(/^- /, '');
    if (!t.startsWith('run:')) continue;
    const rest = t.slice(4).trim();
    if (rest !== '|') {
      out.push(rest);
      continue;
    }
    const at = indentOf(ls[i]);
    const body = [];
    for (let j = i + 1; j < ls.length && (ls[j].trim() === '' || indentOf(ls[j]) > at); j++) body.push(ls[j].trim());
    out.push(body.join('\n'));
  }
  return out;
}

it('R2: the release workflow exists and is started only by hand (workflow_dispatch), never by a push, a tag or a schedule', () => {
  assert.ok(fs.existsSync(FILE), '.github/workflows/release.yml');
  const on = block('on');
  assert.ok(on, 'an on: block');
  assert.deepStrictEqual(keysAt(on, 2), ['workflow_dispatch']);
});

it('R2: O types the version to release, and the workflow refuses one that is not package.json\'s', () => {
  const inputs = block('inputs', 4, block('on'));
  assert.ok(inputs && keysAt(inputs, 6).includes('version'), 'a version input');
  // The typed text reaches the shell only through the environment, never pasted into a script (script injection).
  assert.ok(lines().some((l) => l.trim() === 'TYPED: ${{ inputs.version }}'), 'TYPED from inputs.version, as an env value');
  assert.ok(runs().every((r) => !r.includes('${{')), 'no run step interpolates an expression into its script');
  const guard = runs().find((r) => r.includes('"$TYPED"') && r.includes('package.json'));
  assert.ok(guard && guard.includes('exit 1'), 'a step comparing the typed version with package.json and exiting 1');
});

it('R2: it publishes only from main, and refuses a version npm already has', () => {
  const all = runs();
  assert.ok(all.some((r) => r.includes('refs/heads/main') && r.includes('GITHUB_REF') && r.includes('exit 1')), 'a main-only guard');
  // npm 11 exits 1 for a missing version and for a network failure alike, so only npm naming the version refuses.
  assert.ok(all.some((r) => r.includes('npm view') && r.includes('= "$PKG"') && r.includes('exit 1')), 'a guard against a version already published');
});

it('R2: the workflow may only read the code; the OIDC token (id-token: write) is the publish job\'s alone', () => {
  assert.deepStrictEqual(block('permissions').map((l) => l.trim()), ['contents: read']);
  const publish = block('publish', 2, block('jobs'));
  assert.deepStrictEqual(block('permissions', 4, publish).map((l) => l.trim()).sort(), ['contents: read', 'id-token: write']);
  assert.strictEqual(block('permissions', 4, block('test', 2, block('jobs'))), null, 'the test job asks for no permissions of its own');
});

it('R2: the publish job runs in the environment "npm", the one O registers on npmjs.com, after the tests pass on every OS', () => {
  const jobs = block('jobs');
  const names = keysAt(jobs, 2);
  assert.deepStrictEqual(names.sort(), ['faults', 'publish', 'ready', 'test']);
  const publish = block('publish', 2, jobs);
  assert.ok(publish.some((l) => l.trim() === 'environment: npm'), 'environment: npm');
  assert.ok(publish.some((l) => l.trim() === 'needs: [test, faults]'), 'needs: [test, faults]');
  // MQ3: a job GitHub cancels for want of a machine leaves the others running, so it alone is run again.
  assert.ok(block('test', 2, jobs).some((l) => l.trim() === 'fail-fast: false'), 'fail-fast: false');
  // RF5: the same nine machines a CI run tests on, so one Apple-chip Mac is asked for (MQ3).
  const machines = (ls) => block('include', 8, block('matrix', 6, block('strategy', 4, block('test', 2, block('jobs', 0, ls)))) || []) || [];
  const mine = machines(lines()).map((l) => l.trim());
  assert.deepStrictEqual(mine, machines(ciLines()).map((l) => l.trim()));
  for (const os of ['ubuntu', 'macos', 'windows']) for (const node of [18, 20, 22]) assert.ok(mine.some((l) => l.startsWith(`- { os: ${os}-`) && l.endsWith(`node: ${node} }`)), `${os}, Node ${node}`);
});

it('R2: npm is new enough for trusted publishing (11.5.1 or later), pinned exactly, and no token is read anywhere', () => {
  const pin = runs().find((r) => /npm install -g npm@\d+\.\d+\.\d+/.test(r));
  assert.ok(pin, 'npm pinned to an exact version');
  const [maj, min, pat] = pin.match(/npm@(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number);
  assert.ok(maj > 11 || (maj === 11 && (min > 5 || (min === 5 && pat >= 1))), `npm ${maj}.${min}.${pat}`);
  const t = text();
  for (const forbidden of ['secrets.', 'NODE_AUTH_TOKEN', 'NPM_TOKEN', '_authToken']) assert.ok(!t.includes(forbidden), forbidden);
  assert.ok(runs().some((r) => r.split('\n').some((l) => l.startsWith('npm publish'))), 'an npm publish step');
});

it('R2: the publish job runs the gates first, and package.json asks npm for provenance', () => {
  const steps = runs();
  for (const gate of ['npm ci', 'npm test', 'npm run lint', 'npm run accuracy:gate', 'npm run coverage']) assert.ok(steps.some((r) => r.split('\n').includes(gate)), gate);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.deepStrictEqual(pkg.publishConfig, { provenance: true, access: 'public' });
});

// RF (2026-12-23): inside npm publish the 1,908 planted faults of 1.2.0 took 3 h 42 min on GitHub (run 48462420548); the
// 3,541 of 1.3.0 would take about 7 h, and GitHub stops a job at 6. So they run in parts, side by side, before publish.
it('RF1: the planted faults run in parts, each in its own job, and every part is run', () => {
  for (const [name, ls] of [['release.yml', lines()], ['ci.yml', ciLines()]]) {
    const job = block('faults', 2, block('jobs', 0, ls));
    assert.ok(job, `${name}: a faults job`);
    const parts = flowList(job.find((l) => l.trim().startsWith('part:')).trim().slice('part:'.length).trim()).map(Number);
    assert.ok(parts.length >= 8, `${name}: ${parts.length} parts`);
    assert.deepStrictEqual(parts, parts.map((_, i) => i + 1), name);
    assert.ok(job.some((l) => l.trim() === `- run: node scripts/mutation-gate.js --part "$PART/${parts.length}"`) && job.some((l) => l.trim() === 'PART: ${{ matrix.part }}'), `${name}: the parts it lists are all there are`);
    assert.ok(job.some((l) => l.trim() === 'fail-fast: false'), `${name}: a part that fails hides no other`);
  }
  assert.ok(runs().some((r) => r.split('\n').includes('npm publish --ignore-scripts')), 'publish does not run them all again');
});

it('RF2: the parts of the planted faults together are every fault, each once', () => {
  const { MUTANTS, partOf } = require('../scripts/mutation-gate.js');
  for (const n of [1, 7, 10]) {
    const all = Array.from({ length: n }, (_, i) => partOf(MUTANTS, `${i + 1}/${n}`));
    assert.strictEqual(all.reduce((a, p) => a + p.length, 0), MUTANTS.length);
    assert.strictEqual(new Set(all.flat()).size, MUTANTS.length);
    assert.ok(all.every((p) => Math.abs(p.length - MUTANTS.length / n) < 1), all.map((p) => p.length).join(' '));
  }
  for (const bad of ['0/10', '11/10', '3', '', 'a/b', '1/0', undefined]) assert.throws(() => partOf(MUTANTS, bad), /--part/);
});

it('RF3: what prepublishOnly checks, the workflow checks itself, since its publish skips the package\'s scripts', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const did = runs().flatMap((r) => r.split('\n'));
  for (const c of scripts.prepublishOnly.split(' && ')) {
    if (c !== 'npm run mutation:gate') assert.ok(did.includes(c), c);
  }
  for (const k of ['prepublish', 'prepare', 'prepack', 'postpack', 'publish', 'postpublish']) assert.strictEqual(scripts[k], undefined, `${k} would be skipped`);
  const needs = (id) => block(id, 2, block('jobs')).some((l) => l.trim() === 'needs: ready');
  assert.ok(needs('test') && needs('faults'), 'nothing long starts before the quick checks pass');
});

it('RF4: a release whose documents still hold a blank is refused, naming each one', () => {
  const script = path.join(ROOT, 'scripts', 'no-blanks.js');
  const dir = tmpDir();
  const run = () => spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8' });
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'README.md'), 'a [[link]] and `[[ -f x ]]`\n');
  fs.writeFileSync(path.join(dir, 'docs', 'P.md'), 'fine\n');
  assert.strictEqual(run().status, 0, run().stderr);
  fs.writeFileSync(path.join(dir, 'docs', 'P.md'), 'one\nout on [[DATE]], [[LINES]]\n');
  const r = run();
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes(`${path.join('docs', 'P.md')}:2: [[DATE]]`) && r.stderr.includes('[[LINES]]'), r.stderr);
  assert.strictEqual(spawnSync(process.execPath, [script, '--root', path.join(dir, 'none')]).status, 1, 'a folder with no document is no pass');
  rmrf(dir);
});

// MQ (O, 2026-12-10: "If GitHub keeps cancelling macOS Node 18... can you actually investigate and fix this?"): every
// cancelled macOS job of the 1.2.0 runs (48329070580, 48340715439, 48340731814, 48359750794) ran no step, and GitHub's
// annotation said "The job was not acquired by Runner of type hosted even after multiple attempts", with a notice of
// limited macOS arm64 capacity. A Free plan runs at most 5 macOS jobs at once (docs.github.com/en/actions/reference/limits);
// one CI run asked for 7, and a push with an open pull request ran the same commit twice, 14. So one run asks for at most
// 5, and a second run of the same commit cancels the first.
const CI = path.join(ROOT, '.github', 'workflows', 'ci.yml');
const ciLines = () => fs.readFileSync(CI, 'utf8').split('\n');
/** `[a, b]` as a list of its words. */
const flowList = (v) => v.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);

/** The macOS jobs a workflow's run asks for: each job's matrix expanded (its axes, or its include list), its runs-on resolved. */
function macJobs(ls, prefix = 'macos') {
  const jobs = block('jobs', 0, ls);
  const out = [];
  for (const id of keysAt(jobs, 2)) {
    const job = block(id, 2, jobs);
    const runsOn = job.find((l) => indentOf(l) === 4 && l.trim().startsWith('runs-on:')).trim().slice('runs-on:'.length).trim();
    const strategy = block('strategy', 4, job);
    const matrix = strategy ? block('matrix', 6, strategy) : null;
    let combos = [{}];
    if (matrix) {
      const include = block('include', 8, matrix);
      if (include) {
        combos = include.map((l) => Object.fromEntries(l.trim().replace(/^- \{|\}$/g, '').split(',').map((kv) => kv.split(':').map((x) => x.trim()))));
      } else {
        for (const l of matrix.filter((x) => indentOf(x) === 8)) {
          const [k, v] = [l.trim().split(':')[0], l.trim().slice(l.trim().indexOf(':') + 1).trim()];
          combos = combos.flatMap((c) => flowList(v).map((x) => ({ ...c, [k]: x })));
        }
      }
    }
    for (const c of combos) {
      const os = runsOn === '${{ matrix.os }}' ? c.os : runsOn;
      if (String(os).startsWith(prefix)) out.push(`${id} ${JSON.stringify(c)}`);
    }
  }
  return out;
}

it('MQ: one CI run asks for at most 5 macOS jobs, the most a Free plan runs at once, and every macOS check is still run', () => {
  const mac = macJobs(ciLines());
  assert.ok(mac.length <= 5, `${mac.length} macOS jobs: ${mac.join('; ')}`);
  const runs = ciLines().map((l) => l.trim().replace(/^- /, '')).filter((t) => t.startsWith('run:')).map((t) => t.slice(4).trim());
  for (const script of ['node scripts/smoke-hooks.js', 'node scripts/install-routes.js', 'node scripts/upgrade-proof.js --from orunmila@0.2.4', 'node scripts/both-ways.js --from orunmila@1.2.0']) assert.ok(runs.includes(script), `${script} still runs`);
  const install = block('install-proofs-macos', 2, block('jobs', 0, ciLines()));
  assert.ok(install && install.some((l) => l.trim() === 'runs-on: macos-15-intel'), 'the four install proofs run on macOS in one job');
  for (const script of ['node scripts/smoke-hooks.js', 'node scripts/install-routes.js', 'node scripts/upgrade-proof.js --from orunmila@0.2.4', 'node scripts/both-ways.js --from orunmila@1.2.0']) assert.ok(install.some((l) => l.trim() === `run: ${script}`), `${script} on macOS`);
  assert.strictEqual(install.filter((l) => l.trim() === 'if: success() || failure()').length, 3, 'each proof after the first runs even when one before it failed');
});

// 23 Dec 2026: 80 of the 100 macOS jobs cancelled since 3 December carried GitHub's note that macOS arm64 capacity was
// short, and five were asked for by each run. An Intel Mac took each of three trial jobs within 12 seconds (run
// 51217186314). So a run asks for two Apple-chip jobs, and the rest run on Intel; both chips are tested.
// MQ3: on 23 December one of the two found no Mac in 17 minutes (run 51428510340), so a run asks for one.
it('MQ2, MQ3: a CI run asks for one Apple-chip macOS job, and tests on both an Apple chip and an Intel one', () => {
  const all = macJobs(ciLines());
  const intel = all.filter((j) => macJobs(ciLines(), 'macos-15-intel').includes(j));
  assert.strictEqual(all.length - intel.length, 1, all.join('; '));
  for (const list of [intel, all.filter((j) => !intel.includes(j))]) assert.ok(list.some((j) => j.startsWith('test ')), all.join('; '));
  assert.strictEqual(all.length, 5, all.join('; '));
});

it('MQ: a second CI run of the same commit (a push and its pull request) cancels the first', () => {
  const c = block('concurrency', 0, ciLines());
  assert.ok(c, 'a workflow-level concurrency block');
  assert.deepStrictEqual(c.map((l) => l.trim()), ['group: ci-${{ github.event.pull_request.head.sha || github.sha }}', 'cancel-in-progress: true']);
});

it('MQ: the count reads a matrix as GitHub expands it (axes multiplied, an include list one job per entry)', () => {
  const y = ['jobs:', '  a:', '    runs-on: ${{ matrix.os }}', '    strategy:', '      matrix:', '        os: [ubuntu-latest, macos-latest]', '        node: [18, 20, 22]', '    steps:', '      - run: x', '  b:', '    runs-on: ${{ matrix.os }}', '    strategy:', '      matrix:', '        include:', '          - { os: macos-latest, shell: sh }', '          - { os: windows-latest, shell: cmd }', '  c:', '    runs-on: macos-latest', '    steps:', '      - run: y'];
  assert.deepStrictEqual(macJobs(y), ['a {"os":"macos-latest","node":"18"}', 'a {"os":"macos-latest","node":"20"}', 'a {"os":"macos-latest","node":"22"}', 'b {"os":"macos-latest","shell":"sh"}', 'c {}']);
});

// RS (O, 2026-12-04: "make these fixes required for every version update"): scripts/release-surface-check.js, run after
// every release, compares what the public meets with the release. Its network parts are run by hand; the parts that
// decide PASS or FAIL are held here.
it('RS: the release surface check reads a page as its visible text, finds the first difference, and matches the description', () => {
  const { visibleText, firstDifference, descriptionMatches } = require('../scripts/release-surface-check');
  assert.deepStrictEqual(visibleText('<p>a  b</p><script>var x = "<b>no</b>";</script><style>p{}</style>\n<b> c </b>'), ['a b', 'c']);
  assert.strictEqual(firstDifference(['a', 'b'], ['a', 'b']), null);
  assert.deepStrictEqual(firstDifference(['a', 'b'], ['a', 'c']), { at: 1, live: 'b', release: 'c' });
  assert.deepStrictEqual(firstDifference(['a'], ['a', 'extra']), { at: 1, live: undefined, release: 'extra' });
  assert.ok(descriptionMatches('Checks what  your agent did. Claude Code supported.', 'checks what your agent did.'));
  assert.ok(!descriptionMatches('Checks what your agent did.', 'Dye-stains an agent session.'), 'the old pitch against the new one');
  assert.ok(!descriptionMatches('anything', ''), 'an empty package description never matches');
});

runAll('release-workflow');
