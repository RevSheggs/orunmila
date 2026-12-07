// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Factory's Droid (its command-line agent). Docs: https://docs.factory.com/reference/hooks-reference.md
 * (docs.factory.ai/reference/hooks-reference.md 308-redirects there), read 2026-12-07. Claude Code's group shape, keyed
 * directly by event in .factory/hooks.json (no "hooks" wrapper there; settings.json wraps the same map), snake_case JSON
 * on stdin, Droid's own tool names (Execute, Create, Edit, ApplyPatch), seconds. Two differences: PostToolUse "does not
 * fire" for "a call that ends in an error instead of a result" (so a failing command is not seen), and Stop carries no
 * final text, only transcript_path.
 */

const path = require('path');
const { readJson, groupHandlers, emptyOrJson } = require('../sim');

const REF = 'https://docs.factory.com/reference/hooks-reference.md';

// doc: the "Hook events" table.
const EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Notification', 'Stop', 'SubagentStop', 'PreCompact', 'SessionStart', 'SessionEnd'];
// doc: "UserPromptSubmit, Stop, and SubagentStop ignore string matchers".
const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop', 'SubagentStop']);
// doc: Claude Code aliases accepted in exact-name matchers.
const ALIASES = { Bash: 'Execute', Write: 'Create', WebFetch: 'FetchUrl', Agent: 'Task' };

/**
 * doc: "*", "" or omitted match everything; only letters, digits, _, -, spaces, | and , is a list of exact names (trimmed,
 * Claude aliases mapped); anything else "A case-sensitive JavaScript regular expression, not anchored".
 */
function factoryMatch(matcher, names) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  const m = String(matcher);
  if (/^[A-Za-z0-9_\- |,]+$/.test(m)) {
    const list = m.split(/[|,]/).map((s) => s.trim()).filter(Boolean).map((s) => ALIASES[s] || s);
    return names.some((n) => list.includes(n));
  }
  try {
    const re = new RegExp(m);
    return names.some((n) => re.test(String(n)));
  } catch {
    return false;
  }
}

/**
 * doc: per settings folder, settings.local.json (`hooks` key), hooks.json (keyed directly by event), settings.json
 * (`hooks` key); "An event defined in hooks.json replaces the same event in that directory's settings.json." The project
 * folder is `.factory/` at the git root (or the working folder outside git); the user's `~/.factory/`.
 */
function readFactoryHooks(w) {
  const handlers = [];
  const errors = [];
  const files = [];
  for (const dir of [path.join(w.project, '.factory'), path.join(w.user, '.factory')]) {
    const byEvent = new Map(); // the hooks.json events replace settings.json's
    const flat = readJson(path.join(dir, 'hooks.json'));
    const settings = readJson(path.join(dir, 'settings.json'));
    const local = readJson(path.join(dir, 'settings.local.json'));
    files.push(path.join(dir, 'hooks.json'), path.join(dir, 'settings.json'), path.join(dir, 'settings.local.json'));
    const fromSettings = settings ? groupHandlers(settings, 'hooks') : [];
    const fromFlat = flat ? groupHandlers(flat, null) : [];
    const flatEvents = new Set(fromFlat.map((h) => h.event));
    for (const h of fromSettings) if (!flatEvents.has(h.event)) byEvent.set(h.event, (byEvent.get(h.event) || []).concat([h]));
    for (const h of fromFlat) byEvent.set(h.event, (byEvent.get(h.event) || []).concat([h]));
    for (const h of local ? groupHandlers(local, 'hooks') : []) byEvent.set(h.event, (byEvent.get(h.event) || []).concat([h]));
    for (const list of byEvent.values()) {
      for (const h of list) {
        if (h.hook && h.hook.type !== 'command') errors.push(`${h.event}: type must be "command"`);
        // doc: whole seconds, 1 to 2147483; default 60.
        if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout >= 1 && h.hook.timeout <= 2147483)) errors.push(`${h.event}: timeout is whole seconds (got ${h.hook.timeout})`);
        handlers.push(h);
      }
    }
  }
  return { handlers, errors, files };
}

module.exports = {
  adapter: 'factory',
  product: "Factory's Droid",
  docs: [{ url: REF, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  readHooks: readFactoryHooks,
  matches(h, names, event) {
    if (NO_MATCHER.has(event)) return true;
    return factoryMatch(h.matcher, names);
  },
  // doc: "Hooks execute from Droid's current working directory".
  hookCwd: (w) => w.project,
  // doc: exit 0's plain stdout is context for UserPromptSubmit and SessionStart, and "visible in transcript views"
  // otherwise; exit 2 blocks. An observer prints nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc: session_id, transcript_path, cwd, permission_mode, hook_event_name (message_id optional).
    common: (ctx, event) => ({ session_id: ctx.session, transcript_path: path.join(ctx.project, '.no-transcript.jsonl'), cwd: ctx.project, permission_mode: 'off', hook_event_name: event }),
    // doc: prompt ("as typed"), has_images.
    prompt(ctx, text) {
      return { ...this.common(ctx, 'UserPromptSubmit'), prompt: text, has_images: false };
    },
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), tool_name: t.name, tool_input: t.input };
    },
    // doc: PostToolUse adds tool_response, whose shape "depends on the tool".
    postTool(ctx, t) {
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_input: t.input, tool_response: t.response };
    },
    // doc: Stop: stop_hook_active, tool_execution_count, elapsed_time; no final text.
    stop(ctx) {
      return { ...this.common(ctx, 'Stop'), stop_hook_active: false, tool_execution_count: 3, elapsed_time: 1200 };
    },
  },
  tools: {
    // doc (its example): Create { file_path, content }. assumed: its response.
    edit: (ctx, file, _before, after) => ({ name: 'Create', names: ['Create'], input: { file_path: file, content: after }, response: { success: true } }),
    // doc: Execute's tool_input.command. A command that fails "ends in an error instead of a result" and fires no
    // PostToolUse ("`ls` on a missing directory, for example, does not fire the hook"): the failing command is not played.
    // assumed: a passing Execute's response is its output text.
    shell: (ctx, command, code, output) => (code ? { name: 'Execute', names: ['Execute'], input: { command }, skip: true } : { name: 'Execute', names: ['Execute'], input: { command }, response: output }),
  },
  // No final text in any payload; no code stated; a failing command fires no PostToolUse, so a passing one is a pass.
  expect: { finalText: false, exitCode: false, beforeSnapshot: true, promptText: true, failedCommand: 'unseen' },
  assumed: [
    'the folder is trusted (the TUI asks before it runs any hook; droid exec does not ask)',
    "Create's and Execute's tool_response shapes (the docs say only that they depend on the tool)",
    "a command that exits non-zero is a call that ends in an error, so it fires no PostToolUse (the docs' example is `ls` on a missing directory)",
    'the transcript at transcript_path is not read by this simulation (its format is not stated); the claim is unconfirmed',
  ],
};
