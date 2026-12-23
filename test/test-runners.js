// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/test-runners.js — TR (1.3.0): a test command is known in the forms agents type it (a folder given by an option, the
 * runner's full path, a wrapper before it), and what only looks like one is not. One list, read by strict proof, the
 * facts line, the test counts and the state of changed code.
 */

const { assert, it, runAll } = require('./helpers');
const { isTestRun, status, unsettled } = require('../src/laws/facts');
const { proofOfPass } = require('../src/laws/proof');

const YES = {
  'a folder or a workspace given by an option': ['npm --prefix apps/api test', 'npm --prefix=apps/api test -- a.test.ts', 'npm -C apps/api run test', 'npm run --silent test', 'npm --silent test', 'pnpm --filter api test', 'pnpm -C apps/api test', 'npm -w api run test', 'yarn --cwd apps/web test', 'npm run test:unit'],
  'the runner by its path': ['apps/api/node_modules/.bin/vitest run --root apps/api a.test.ts', './node_modules/.bin/jest', '/usr/local/bin/pytest -q', 'node_modules\\.bin\\vitest.cmd run', '.venv\\Scripts\\pytest.exe', '/opt/node/bin/node --test'],
  'python with flags of its own': ['python3 -I -B -m unittest discover', 'python3.12 -m pytest', 'python -X dev -m pytest', 'python3 -Im unittest'],
  'something before it': ['caffeinate -i npm test', 'caffeinate -t 600 npm test', 'time npm test', 'timeout 600 npm test', 'timeout -k 5 10m pytest', 'nice -n 10 cargo test', 'env CI=1 npm test', 'CI=1 time npm test', 'uv run pytest -q', 'poetry run pytest', 'bundle exec rspec', 'npx --yes vitest run', 'npm exec -- jest', 'yarn run jest'],
  'other languages': ['deno test', 'dotnet test', 'mvn -q test', './mvnw verify', './gradlew test', 'gradle :app:test', 'rspec', 'vendor/bin/phpunit', 'mix test', 'swift test', 'tox', 'make test', 'make -C api check', 'cargo nextest run', 'npx playwright test', 'node --no-warnings --test'],
  'as before': ['npm test', 'npm t', 'yarn test', 'bun test', 'node test/a.js', 'node ./tests/a.js', 'npx jest', 'pytest', 'python -m pytest', 'go test ./...', 'cargo test', 'cd ../other && npm test'],
};
for (const [what, commands] of Object.entries(YES)) it(`TR1 ${what}`, () => assert.deepStrictEqual(commands.filter((c) => !isTestRun(c)), []));

it('TR2: what only names a test is no test run', () => {
  const NO = ['npm --prefix apps/api run build', 'npm --prefix test run build', 'npm install --prefix test', 'npm --prefix apps/test ci', 'ls test/', 'cat test/a.js', 'git add test/a.js', 'python3 -c "import pytest"', 'python3 -m json.tool test.json', 'python3 -m pytest_helper_docs', 'test -f a.js', '/bin/test -f a.js', 'echo npm test', 'caffeinate -i node server.js', 'timeout 5 cat pytest.ini', 'make', 'make build', 'make testdata', 'mvn package', 'gradle build', 'npm view jest', 'npm install vitest', 'which pytest', 'node scripts/test-data.js', 'uv pip install pytest', 'dotnet build', 'tox.ini', 'node --check test/a.js', 'node -c test/a.js', 'node -e 1 test/a.js', 'mvn verify -DskipTests', 'gradle build -x test', 'cat <<EOF\nnpm --prefix a test\nEOF'];
  assert.deepStrictEqual(NO.filter(isTestRun), []);
});
it('TR3: strict proof takes such a run as a receipt, and holds it to the same rules', () => {
  const e = (command, x = {}) => ({ type: 'command_run', agent: 'claude-code', command, exit_code: null, failed: false, ...x });
  assert.strictEqual(proofOfPass([e('npm --prefix apps/api test > out.txt')]).proven, true);
  assert.strictEqual(proofOfPass([e('npm --prefix apps/api test | tail')]).proven, false);
  assert.strictEqual(proofOfPass([e('npm --prefix apps/api test; echo done')]).proven, false);
  assert.strictEqual(proofOfPass([e('python3 -I -m unittest', { exit_code: 1, failed: true })]).proven, false);
  assert.strictEqual(status(e('npm --prefix apps/api test &')), 'left running in the background');
  assert.strictEqual(unsettled(e('npm --prefix apps/api test &')), 'still-running');
});
it('TR4: a very long command line is read in no time', () => {
  const t = Date.now();
  for (const c of [`npm ${'--prefix a '.repeat(20000)}x`, `python3 ${'-I '.repeat(50000)}x`, `caffeinate ${'-i '.repeat(50000)}x`, `${'time '.repeat(20000)}x`, `node ${'--a '.repeat(50000)}x`, `${'A=1 '.repeat(50000)}x`, `mvn ${'-q '.repeat(50000)}x`]) assert.strictEqual(isTestRun(c), false);
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
});

runAll('test commands known (TR)');
