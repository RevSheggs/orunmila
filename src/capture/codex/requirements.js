// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/codex/requirements.js — step 1.7 of the 2026-12-16 plan, slice d (LD529): Codex's managed requirements
 * file, where top-level `allow_managed_hooks_only = true` makes Codex "ignore user, project, and session hook configs
 * while still allowing managed hooks from requirements and managed config layers" (its docs/config.md, read
 * 2026-12-16), so Orunmila's hooks in a project's or the user's .codex/hooks.json never run.
 *
 *   requirementsFile({ platform, env }) -> the file Codex reads (its source, codex-rs/config/src/loader/mod.rs at
 *     959f6a8, read 2026-12-16): `/etc/codex/requirements.toml` on macOS and Linux; on Windows
 *     `<ProgramData>\OpenAI\Codex\requirements.toml` (ProgramData, else `C:\ProgramData`). Not read: the Windows
 *     registry value that can name another file (HKLM\SOFTWARE\Policies\OpenAI\Codex, RequirementsPath), macOS's
 *     managed preferences, and a cloud bundle. ORUNMILA_CODEX_REQUIREMENTS names the file instead (tests).
 *   topLevel(text) -> { key: raw value } for each `key = value` before the first table header; a value over several
 *     lines (an array or inline table, or a ''' or """ string) is passed over to its end, and a comment outside a
 *     string is dropped. The first of a key twice is kept (TOML refuses the file).
 *   managedHooksOnly({ file }) -> { on, file, unreadable }: on only for a top-level `true`; unreadable for a file that
 *     is there and cannot be read (Codex then fails to load its configuration: its source, load_requirements_toml).
 */

const path = require('path');
const { readFileNow } = require('../../store/no-wait');

function requirementsFile({ platform = process.platform, env = process.env } = {}) {
  if (env.ORUNMILA_CODEX_REQUIREMENTS) return env.ORUNMILA_CODEX_REQUIREMENTS;
  if (platform === 'win32') return path.win32.join(env.ProgramData || env.PROGRAMDATA || 'C:\\ProgramData', 'OpenAI', 'Codex', 'requirements.toml');
  return '/etc/codex/requirements.toml';
}

/** Walks one line's text from a value on: strings, brackets and a comment. Returns where a comment cuts it. */
function scan(s, st) {
  let i = 0;
  while (i < s.length) {
    if (st.multi) {
      const j = s.indexOf(st.multi, i);
      if (j === -1) return s.length;
      st.multi = null;
      i = j + 3;
      continue;
    }
    const c = s[i];
    if (c === '#') return i;
    if (s.startsWith('"""', i) || s.startsWith("'''", i)) {
      st.multi = s.slice(i, i + 3);
      i += 3;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += c === '"' && s[j] === '\\' ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (c === '[' || c === '{') st.depth++;
    else if (c === ']' || c === '}') st.depth = Math.max(0, st.depth - 1);
    i++;
  }
  return s.length;
}

/** Where a line's key ends: its first `=` outside a quoted key, or -1. */
function keyEnd(t) {
  let q = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === q) q = null;
      else if (q === '"' && c === '\\') i++;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '=') return i;
  }
  return -1;
}

function topLevel(text) {
  const out = {};
  const st = { depth: 0, multi: null };
  for (const line of String(text).split(/\r?\n/)) {
    if (st.multi || st.depth > 0) {
      scan(line, st);
      continue;
    }
    const t = line.trim();
    if (!t || t[0] === '#') continue;
    if (t[0] === '[') break; // a table, or an array of tables: the top level ends
    const eq = keyEnd(t);
    if (eq <= 0) continue;
    const raw = t.slice(0, eq).trim();
    const key = /^"(.*)"$|^'(.*)'$/.test(raw) ? raw.slice(1, -1) : raw;
    const rest = t.slice(eq + 1);
    const cut = scan(rest, st);
    if (key && key !== '__proto__' && !Object.prototype.hasOwnProperty.call(out, key)) out[key] = rest.slice(0, cut).trim();
  }
  return out;
}

function managedHooksOnly({ file = requirementsFile() } = {}) {
  let text;
  try {
    text = readFileNow(file, 'utf8');
  } catch (e) {
    return { on: false, file, unreadable: e.code !== 'ENOENT' };
  }
  return { on: topLevel(text).allow_managed_hooks_only === 'true', file, unreadable: false };
}

module.exports = { requirementsFile, topLevel, managedHooksOnly };
