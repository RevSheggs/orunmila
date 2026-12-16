// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/settings-scopes.js — step 1.7 of the 2026-12-16 plan (backlog item 2, T14): the Claude Code settings files that
 * apply to a folder, in Claude Code's order, and whether its sandbox is on and lets the intake's HTTP hooks through.
 * Throwaway folders; the managed folder is given (the OS's own is never read here).
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { scopesFor, readScopes, sandboxOf, managedFiles, MANAGED, hooksOffOf, httpHookUrlsOf, urlAllowed } = require('../src/capture/claude-code/settings-scopes');

const put = (file, v) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v));
};

it("item 2: the settings files in Claude Code's order: managed (its file, then its drop-ins by name), local, project, user (CLAUDE_CONFIG_DIR, else ~/.claude); --global: managed and user", () => {
  const base = tmpDir();
  try {
    const managed = path.join(base, 'managed');
    put(path.join(managed, 'managed-settings.d', 'b.json'), {});
    put(path.join(managed, 'managed-settings.d', 'a.json'), {});
    put(path.join(managed, 'managed-settings.d', 'note.txt'), 'x');
    const cwd = path.join(base, 'proj');
    const home = path.join(base, 'home');
    const s = scopesFor({ cwd, home, env: {}, platform: 'linux', managedRoot: managed });
    assert.deepStrictEqual(s, [
      { scope: 'managed', file: path.join(managed, 'managed-settings.json') },
      { scope: 'managed', file: path.join(managed, 'managed-settings.d', 'a.json') },
      { scope: 'managed', file: path.join(managed, 'managed-settings.d', 'b.json') },
      { scope: 'local', file: path.join(cwd, '.claude', 'settings.local.json') },
      { scope: 'project', file: path.join(cwd, '.claude', 'settings.json') },
      { scope: 'user', file: path.join(home, '.claude', 'settings.json') },
    ]);
    const g = scopesFor({ cwd, home, env: { CLAUDE_CONFIG_DIR: path.join(base, 'cfg') }, platform: 'linux', managedRoot: managed, global: true });
    assert.deepStrictEqual(g.map((x) => x.scope), ['managed', 'managed', 'managed', 'user']);
    assert.strictEqual(g[3].file, path.join(base, 'cfg', 'settings.json'));
    // Each OS's managed folder, as Claude Code's docs name it.
    assert.strictEqual(managedFiles('darwin', null)[0], '/Library/Application Support/ClaudeCode/managed-settings.json');
    assert.strictEqual(managedFiles('linux', null)[0], '/etc/claude-code/managed-settings.json');
    assert.strictEqual(managedFiles('win32', null)[0], 'C:\\Program Files\\ClaudeCode\\managed-settings.json');
    assert.deepStrictEqual(Object.keys(MANAGED).sort(), ['darwin', 'linux', 'win32']);
  } finally {
    rmrf(base);
  }
});

it('item 2: the sandbox is on as the first file by precedence that sets sandbox.enabled says; 127.0.0.1 in any allowedDomains lets the intake through; never on native Windows', () => {
  const base = tmpDir();
  try {
    const managed = path.join(base, 'managed');
    const cwd = path.join(base, 'proj');
    const home = path.join(base, 'home');
    const at = (scope) => scopesFor({ cwd, home, env: {}, platform: 'darwin', managedRoot: managed }).find((x) => x.scope === scope).file;
    const sb = (opts) => sandboxOf(readScopes(scopesFor({ cwd, home, env: {}, platform: 'darwin', managedRoot: managed })), { platform: 'darwin', port: 47390, ...opts });
    assert.deepStrictEqual(sb(), { on: false, file: null, allowsIntake: false, allowFile: null, unread: [], why: null }, 'no file: off');
    put(at('user'), { sandbox: { enabled: true } });
    assert.deepStrictEqual(sb(), { on: true, file: at('user'), allowsIntake: false, allowFile: null, unread: [], why: null });
    put(at('project'), { sandbox: { enabled: false } });
    assert.strictEqual(sb().on, false, 'the project outranks the user');
    put(at('local'), { sandbox: { enabled: true, network: { allowedDomains: ['example.com'] } } });
    assert.deepStrictEqual(sb(), { on: true, file: at('local'), allowsIntake: false, allowFile: null, unread: [], why: null });
    put(at('managed'), { sandbox: { enabled: false } });
    assert.strictEqual(sb().on, false, 'managed outranks every other');
    put(at('managed'), { sandbox: { network: { allowedDomains: ['127.0.0.1:47390'] } } });
    assert.deepStrictEqual(sb(), { on: true, file: at('local'), allowsIntake: true, allowFile: at('managed'), unread: [], why: null }, 'the lists merge: an entry in any file counts');
    assert.strictEqual(sb({ port: 1 }).allowsIntake, false, 'another port is not the intake');
    put(at('managed'), { sandbox: { network: { allowedDomains: [' 127.0.0.1 ', 7, null] } } });
    assert.strictEqual(sb().allowsIntake, true, 'a portless entry is every port');
    put(at('managed'), { sandbox: { network: { allowedDomains: ['localhost', '127.0.0.2', '*'] } } });
    assert.strictEqual(sb().allowsIntake, false, 'only 127.0.0.1 is the intake host');
    // F6 (Fable's 1.2.1 check): the entries not read that may let the intake through, from every file, each once.
    put(at('user'), { sandbox: { enabled: true, network: { allowedDomains: ['LocalHost:47390', '*', '*.internal', 'example.org'] } } });
    assert.deepStrictEqual(sb().unread, ['localhost', '*', 'LocalHost:47390', '*.internal']);
    put(at('project'), '{ not json');
    assert.strictEqual(readScopes([{ scope: 'project', file: at('project') }])[0].unreadable, true);
    assert.strictEqual(readScopes([{ scope: 'project', file: path.join(base, 'none.json') }])[0].unreadable, false);
    put(at('project'), '[1]');
    assert.deepStrictEqual(readScopes([{ scope: 'project', file: at('project') }])[0], { scope: 'project', file: at('project'), settings: null, unreadable: true });
    const win = sb({ platform: 'win32' });
    assert.deepStrictEqual([win.on, win.why], [false, 'native Windows has no Bash sandbox']);
  } finally {
    rmrf(base);
  }
});

// Step 1.7, slice d (LD529): settings that switch hooks off. Each case below that a real session can show was shown on
// one (eleven `claude -p` sessions, Claude Code 2.1.341, macOS, 2026-12-16); allowManagedHooksOnly is from the docs.
const asRead = (files) => files.map(([scope, settings]) => ({ scope, file: `${scope}.json`, settings, unreadable: false }));

it('1.7d: disableAllHooks is as the first file by precedence that sets it to true or false says; allowManagedHooksOnly counts in a managed file only', () => {
  assert.deepStrictEqual(hooksOffOf(asRead([])), { disabledBy: null, managedOnlyBy: null });
  assert.deepStrictEqual(hooksOffOf(asRead([['project', { disableAllHooks: true }]])), { disabledBy: 'project.json', managedOnlyBy: null });
  assert.strictEqual(hooksOffOf(asRead([['local', { disableAllHooks: false }], ['project', { disableAllHooks: true }]])).disabledBy, null, 'a false read first wins (a real session ran its hooks)');
  assert.strictEqual(hooksOffOf(asRead([['local', { disableAllHooks: 'true' }], ['user', { disableAllHooks: true }]])).disabledBy, 'user.json', 'a value that is not true or false is passed over');
  assert.strictEqual(hooksOffOf([{ scope: 'managed', file: 'm.json', settings: null, unreadable: true }, ...asRead([['user', { disableAllHooks: true }]])]).disabledBy, 'user.json');
  assert.strictEqual(hooksOffOf(asRead([['project', { allowManagedHooksOnly: true }], ['user', { allowManagedHooksOnly: true }]])).managedOnlyBy, null, 'only a managed file sets it');
  assert.deepStrictEqual(hooksOffOf(asRead([['managed', { allowManagedHooksOnly: true }]])), { disabledBy: null, managedOnlyBy: 'managed.json' });
  assert.strictEqual(hooksOffOf(asRead([['managed', { allowManagedHooksOnly: false }], ['managed', { allowManagedHooksOnly: true }]])).managedOnlyBy, null, 'the first managed file that sets it decides');
  assert.strictEqual(hooksOffOf(asRead([['managed', { allowManagedHooksOnly: 1 }], ['managed', { allowManagedHooksOnly: true }]])).managedOnlyBy, 'managed.json');
});

it("1.7d: allowedHttpHookUrls: unset lets every URL through; the lists merge; '*' is any run of characters, none too; the whole URL must match; scheme and host without case, the path with case", () => {
  assert.strictEqual(httpHookUrlsOf(asRead([['project', {}]])), null);
  assert.strictEqual(httpHookUrlsOf(asRead([['local', { allowedHttpHookUrls: 'http://127.0.0.1:*' }]])), null, 'not a list: not read');
  assert.deepStrictEqual(httpHookUrlsOf(asRead([['local', { allowedHttpHookUrls: [] }]])), { patterns: [], files: ['local.json'] });
  assert.deepStrictEqual(httpHookUrlsOf(asRead([['managed', { allowedHttpHookUrls: ['a'] }], ['project', {}], ['user', { allowedHttpHookUrls: ['b', 7, null] }]])), { patterns: ['a', 'b'], files: ['managed.json', 'user.json'] });
  const url = 'http://127.0.0.1:47390/hook';
  for (const p of [url, 'http://127.0.0.1:47390/*', 'http://127.0.0.1:*', 'http://127.0.0.1:47390/hook*', '*', 'HTTP://127.0.0.1:47390/hook', 'http://*:47390/hook']) assert.ok(urlAllowed(url, ['https://example.com/*', p]), p);
  for (const p of ['http://127.0.0.1:1/*', 'http://127.0.0.1:47390', 'http://localhost:*', 'http://127.0.0.1:47390/hoo', 'https://127.0.0.1:*', 'http://127.0.0.1:47390/HOOK', 'http://127.0.0.1:47390/hook/', '127.0.0.1:47390']) assert.ok(!urlAllowed(url, [p]), p);
  assert.ok(!urlAllowed(url, []), 'an empty list lets none through (a real session: both HTTP hooks dropped)');
  assert.ok(!urlAllowed('http://127x0x0x1:47390/hook', [url]), "a pattern's dots are dots");
  assert.ok(!urlAllowed('http://127.0.0.1:47390/hook', ['http://127.0.0.1:47390/hook(x)?']), 'other characters are themselves');
});

runAll('settings-scopes');
