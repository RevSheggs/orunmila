// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * JetBrains Junie's command-line tool (early access). Docs: https://junie.jetbrains.com/docs/junie-cli-hooks.html and
 * https://junie.jetbrains.com/docs/junie-cli-configuration.html, read 2026-12-07 (each page's footer: "07 December 2026").
 * Its hooks take Claude Code's shape under "hooks" in config.json, one line of snake_case JSON on stdin, and Stop carries
 * last_assistant_message. Two things differ from every other agent played here: a project's own .junie/config.json has
 * its hooks "ignored by default for safety", so the hooks go in the user file; and only the prompt's payload names the
 * session (the docs' tool and Stop examples carry no session_id, and Stop "contains only" three fields).
 */

const path = require('path');
const { readJson, groupHandlers, regexMatch, emptyOrJson } = require('../sim');

const HOOKS = 'https://junie.jetbrains.com/docs/junie-cli-hooks.html';
const CONFIG = 'https://junie.jetbrains.com/docs/junie-cli-configuration.html';

// doc: the nine events.
const EVENTS = ['SessionStart', 'ModelResolve', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'StopFailure', 'PermissionRequest', 'SessionEnd'];
// doc: "UserPromptSubmit and Stop do not support matchers".
const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop']);

/**
 * doc: ~/.junie/config.json is read; <project>/.junie/config.json's hooks "are ignored by default for safety" (only an
 * explicit --config-location file, or a project trusted under the configuration page's rules, adds them). The simulator
 * plays the default, so only the user file counts. Entry: { type: "command", command, timeout (seconds), ... }.
 */
function readJunieHooks(w) {
  const files = [path.join(w.user, '.junie', 'config.json')];
  const handlers = [];
  const errors = [];
  for (const f of files) {
    const cfg = readJson(f);
    if (!cfg) continue;
    if (cfg.hooks && (typeof cfg.hooks !== 'object' || Array.isArray(cfg.hooks))) errors.push(`${f}: hooks is not an object`);
    for (const h of groupHandlers(cfg, 'hooks')) {
      if (h.hook && h.hook.type !== 'command') errors.push(`${h.event}: type must be "command"`);
      // doc: seconds (defaults 2 to 600). A larger value is a unit mistake (milliseconds).
      if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout > 0 && h.hook.timeout <= 600)) errors.push(`${h.event}: timeout is seconds (got ${h.hook.timeout})`);
      if (NO_MATCHER.has(h.event) && h.matcher !== undefined) errors.push(`${h.event}: Junie takes no matcher here`);
      handlers.push(h);
    }
  }
  return { handlers, errors, files };
}

module.exports = {
  adapter: 'junie',
  product: "JetBrains Junie's command-line tool",
  docs: [{ url: HOOKS, read: '2026-12-07' }, { url: CONFIG, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  readHooks: readJunieHooks,
  matches(h, names, event) {
    if (NO_MATCHER.has(event)) return true;
    // doc: "a regular expression matched against the event-specific value" (the tool name); omitted runs for every value.
    // assumed: unanchored and case-sensitive (neither is stated), the stricter reading for an anchored matcher.
    return regexMatch(h.matcher, names);
  },
  // not stated: the hook's working folder. assumed: the project folder.
  hookCwd: (w) => w.project,
  // doc: exit 2 blocks (PreToolUse, Stop); a PreToolUse or PostToolUse hook's non-JSON stdout "is treated as
  // additionalContext"; an empty stdout is valid. An observer prints nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc: UserPromptSubmit: hook_event_name, session_id, cwd, project_path, prompt.
    prompt(ctx, text) {
      return { hook_event_name: 'UserPromptSubmit', session_id: ctx.session, cwd: ctx.project, project_path: ctx.project, prompt: text };
    },
    // doc (its example): hook_event_name, tool_name, tool_input; no session_id or cwd ("more fields may be present").
    preTool(ctx, t) {
      return { hook_event_name: 'PreToolUse', tool_name: t.name, tool_input: t.input };
    },
    // doc (its example): adds tool_response, tool_use_id, duration_ms; no session_id or cwd.
    postTool(ctx, t) {
      return { hook_event_name: 'PostToolUse', tool_name: t.name, tool_input: t.input, tool_response: t.response, tool_use_id: t.id, duration_ms: 12 };
    },
    // doc: Stop "contains only" hook_event_name, stop_hook_active and last_assistant_message.
    stop(ctx, text) {
      return { hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: text };
    },
  },
  tools: {
    // doc (PostToolUse's example): Write { file_path, content }, its response { output, filePath }.
    edit: (ctx, file, _before, after) => ({ name: 'Write', names: ['Write'], id: `call_${++ctx.seq}`, input: { file_path: file, content: after }, response: { output: 'File written', filePath: file } }),
    // doc: Bash { command, run_in_background, timeout }; its response has stdout (stdout and stderr merged), stderr (always
    // empty), interrupted, isImage, output, and exit_code, "the real exit code once the command finishes". A command that
    // exits non-zero is not a failed call: PostToolUse fires with its code.
    shell: (ctx, command, code, output) => ({
      name: 'Bash',
      names: ['Bash'],
      id: `call_${++ctx.seq}`,
      input: { command, run_in_background: false, timeout: 30 },
      response: { output, stdout: output, stderr: '', interrupted: false, isImage: false, exit_code: code },
    }),
  },
  expect: { finalText: true, exitCode: true, beforeSnapshot: true, promptText: true },
  assumed: [
    "the user file ~/.junie/config.json is read in every session (the project file's hooks are ignored by default)",
    'a matcher is unanchored and case-sensitive (neither is stated; Orunmila anchors its own, so either reading takes it)',
    'the hook runs in the project folder, through sh -c (cmd /c on Windows), with node on its PATH',
    "tool and Stop payloads carry no session_id (the docs' examples carry none), so the session is the last prompt's for that folder",
    'Stop does not also fire for a turn StopFailure ends (Stop fires before "a successful submission"; StopFailure on an API failure)',
  ],
  readJunieHooks,
};
