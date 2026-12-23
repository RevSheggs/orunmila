// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * agents.js — the agent adapter registry.
 *
 * orunmila's whole pipeline downstream of capture (reconcile, trail, render) is
 * already agent-agnostic: it reads one canonical events.jsonl and never cares
 * which agent produced an event. The ONLY agent-specific knowledge is at the
 * capture seam: where the agent's config lives, what its hook events are called,
 * how its hook payload names fields, and how it classifies a tool. This file is
 * the single place that knowledge lives, so adding a new agent is a data entry,
 * not a code fork.
 *
 * An adapter is a plain object:
 *   id          canonical `agent` value stamped on every event ('claude-code', 'cursor', ...)
 *   label       human name for CLI/output
 *   config      { dir, file } — where `install` writes hooks, relative to home or cwd
 *               (dir is the agent's config folder name; file is the settings file)
 *   events      map of orunmila lifecycle phase -> the agent's own hook event name(s):
 *                 prompt   (user message arrived; bump turn + log prompt)
 *                 preTool  (before a write; snapshot for diffing)
 *                 postTool (after a tool ran; the main capture point)
 *                 stop     (turn finished; reconcile)
 *               A value can be a string or an array of names (some agents fire
 *               both a success and a failure variant of the same phase).
 *   fields      payload field accessors — every agent names these differently.
 *               Each is a function (payload) => value, so a new agent only writes
 *               the few that differ from the defaults.
 *   classifyTool(toolName, input) -> one of:
 *               'write' | 'read' | 'pattern_read' | 'command' | 'network' | 'tool'
 *               This is what makes "Edit" (Claude) and "edit_file" (Cursor) and
 *               "apply_patch" (Codex) all become the same FILE_WRITE event.
 *   transcript  optional module with lastAssistantText/lastUserText for the stop
 *               phase. Defaults to the shared JSONL transcript reader.
 *   passSignal  N2b (D1a, AD11): how the agent's record shows a command passed when it states no exit code: 'hook'
 *               (its success hook fires only for a call that did not fail: Claude Code, Qoder), 'code' (only a
 *               stated code 0 is a pass; a run with none proves nothing), or absent (not stated: read as before).
 *
 * Defaults below are deliberately liberal: they already understand the common
 * Claude-Code field names AND a number of alternatives (toolName/tool, path/
 * file_path, exitCode/exit_code), so most agents need only override `id`,
 * `config`, `events`, and any genuinely different tool names.
 */

const path = require('path');

// --- shared tool classification --------------------------------------------
// Names are matched case-insensitively. The lists are unions across agents on
// purpose: over-recognizing a tool name from another agent is harmless (that
// agent never emits it), while a missing name silently drops a touch.

// H5a (1.2.0): NotebookEdit (Claude Code; its file is notebook_path) was a generic tool call: no path, no diff.
// AS2 (2026-12-07): Gemini CLI's tools (geminicli.com/docs/reference/tools/): replace, run_shell_command, list_directory,
// search_file_content (grep_search's old name) and google_web_search. Its read_many_files is classified by the adapter.
const WRITE_TOOLS = /^(write|edit|multiedit|notebookedit|create_file|edit_file|apply_patch|str_replace_editor|str_replace_based_edit_tool|write_file|insert_edit_into_file|replace_in_file|fsWrite|fsAppend|replace)$/i;
const READ_TOOLS = /^(read|read_file|view_file|cat_file|open_file|fsRead|readFile|list_dir|list_directory)$/i;
const PATTERN_READ_TOOLS = /^(glob|grep|search|codebase_search|file_search|grep_search|ripgrep|find|find_by_name|search_file_content)$/i;
// H4a (1.2.0): PowerShell is Claude Code's shell tool on Windows (the hooks reference: "a hook that matches only `Bash`
// never fires there"); before, its calls fell through to a generic tool call, with no exit code and no output.
const COMMAND_TOOLS = /^(bash|powershell|shell|run_command|run_terminal_cmd|execute_command|terminal|exec|executePwsh|run_in_terminal|run_shell_command)$/i;
const NETWORK_TOOLS = /^(webfetch|websearch|web_search|web_fetch|fetch|browser|navigate|http_request|read_url|open_url|google_web_search)$/i;
const NETWORK_MCP = /(fetch|navigate|web|http|browser|url)/i;

function defaultClassifyTool(toolName, input) {
  const name = String(toolName || '');
  if (WRITE_TOOLS.test(name)) return 'write';
  if (READ_TOOLS.test(name)) return 'read';
  if (PATTERN_READ_TOOLS.test(name)) return 'pattern_read';
  if (COMMAND_TOOLS.test(name)) return 'command';
  if (NETWORK_TOOLS.test(name)) return 'network';
  if (/^mcp__/i.test(name) && NETWORK_MCP.test(name)) return 'network';
  // Any tool carrying an explicit outbound url/uri input is network contact.
  if (input && (input.url || input.uri) && /^https?:/i.test(String(input.url || input.uri))) return 'network';
  return 'tool';
}

/**
 * BG (1.3.0): does a shell line end by leaving its last command running (`npm test &`)? Its success then says only that
 * it started. Read from the last line that holds anything: an `&` that ends it, and is not `&&`, a redirect's, escaped,
 * or behind a `#`; one inside quotes never ends the line, the closing quote does.
 */
function endsInBackground(command) {
  const last = String(command || '').trimEnd().split('\n').pop();
  return /(?:^|[^&|<>\\])&$/.test(last) && !/(?:^|\s)#/.test(last);
}

/**
 * BG (1.3.0): how each background task a Claude Code notice names ended: [{ call, status, code }], `status` pass, fail,
 * stopped or unknown. The notice is a prompt of its own that holds one whole `<task-notification>` (measured on 2.1.341,
 * macOS, 2026-12-22); anything else, or two of them, gives []. The task's own words come only inside the summary, in
 * quotes, so the call and status are read before the summary and the code after its last quote. No code is no pass.
 */
function claudeTaskEnds(p) {
  const text = String((p && p.prompt) || '').trim();
  const OPEN = '<task-notification>';
  const CLOSE = '</task-notification>';
  if (!text.startsWith(OPEN) || !text.endsWith(CLOSE) || text.split(OPEN).length !== 2 || text.split(CLOSE).length !== 2) return [];
  const at = text.indexOf('<summary>');
  const head = at === -1 ? text : text.slice(0, at);
  const field = (name) => (new RegExp(`<${name}>([^<]*)</${name}>`).exec(head) || [])[1];
  const call = field('tool-use-id');
  if (!call) return [];
  const said = at === -1 ? '' : text.slice(at).slice(text.slice(at).lastIndexOf('"') + 1);
  const stated = /\bexit code (\d{1,9})\b/.exec(said);
  const code = stated ? Number(stated[1]) : null;
  const status = field('status');
  if (status === 'completed') return [{ call, status: code === null ? 'unknown' : code === 0 ? 'pass' : 'fail', code }];
  if (status === 'failed') return [{ call, status: 'fail', code: code === 0 ? null : code }];
  if (status === 'killed' || status === 'stopped') return [{ call, status: 'stopped', code: null }];
  return [{ call, status: 'unknown', code: null }];
}

// --- shared payload field accessors ----------------------------------------
// Defaults read the Claude-Code names first, then common alternatives. A new
// agent overrides only the ones that genuinely differ.

const defaultFields = {
  sessionId: (p) => p.session_id || p.sessionId || p.conversation_id || 'unknown',
  toolName: (p) => p.tool_name || p.toolName || p.tool || '',
  toolInput: (p) => p.tool_input || p.toolInput || p.input || p.arguments || {},
  toolResponse: (p) => p.tool_response || p.tool_result || p.toolResponse || p.result || {},
  callId: (p) => p.tool_use_id || p.call_id || p.callId || p.id || null,
  // Sub-agent attribution: Claude Code's PostToolUse stdin carries agent_id +
  // agent_type ONLY when the hook fires inside a sub-agent (a Task/sidechain).
  // On the main thread these are absent, so the touch is the parent's. This is
  // what lets the glove tag *which* sub-agent actually made each touch.
  subAgentId: (p) => p.agent_id || p.agentId || p.sub_agent_id || null,
  subAgentType: (p) => p.agent_type || p.agentType || p.sub_agent_type || null,
  prompt: (p) => p.prompt || p.user_prompt || p.message || p.text || '',
  // Whether a prompt is a message from the user, as opposed to one the host
  // wrote itself. Only a user's message refills the gate's block budget (NF54).
  promptFromHuman: () => true,
  // Who the host says sent the prompt, as the host names it; null when its payload names no one (H6, 1.2.0).
  promptSource: () => null,
  // H1, H2 (1.2.0): how a turn ended when the stop phase's payload is not an ordinary stop: { fields, claimFromTranscript }
  // (fields go on the turn_end event; claimFromTranscript: the payload carries no final text, so the claim is the turn's own
  // text from the transcript). null for an ordinary stop, so its events stay as they were.
  turnEnding: () => null,
  // The turn's final text as the Stop payload itself carries it: Claude Code's
  // `last_assistant_message`, or `claim` / `response` where a host passes the
  // text. '' when the host says the turn ended with no text; null when the
  // payload carries none of them, so the text cannot be confirmed (N10).
  finalText: (p) => {
    const given = [p.claim, p.response, p.last_assistant_message].filter((v) => typeof v === 'string');
    if (!given.length) return null;
    return given.find((v) => v.trim()) || '';
  },
  transcriptPath: (p) => p.transcript_path || p.transcriptPath || p.transcript || null,
  filePath: (input) => input.file_path || input.path || input.filePath || input.target_file || input.notebook_path || null,
  command: (input) => input.command || input.cmd || input.script || '',
  pattern: (input) => input.pattern || input.query || input.regex || input.glob || null,
  url: (input) => input.url || input.uri || input.query || null,
  // failure detection: explicit flags first, then exit codes, then a failure hook
  exitCode: (response) => {
    if (typeof response.exit_code === 'number') return response.exit_code;
    if (typeof response.exitCode === 'number') return response.exitCode;
    if (typeof response.code === 'number') return response.code;
    if (typeof response.success === 'boolean') return response.success ? 0 : 1;
    return null;
  },
  stdout: (response) => String(response.stdout || response.output || response.stdoutText || ''),
  stderr: (response) => (response.stderr ? String(response.stderr) : ''),
  // Read only with ORUNMILA_EXACT_CAPTURE=1 (core.js). What a failure payload
  // itself says about a failed command, for a host whose failure hook carries
  // no tool_response: { code, output }, code null when not stated (NF22).
  // null here means the host's shape is not known, so capture keeps its old rule.
  failureExit: () => null,
  // 1.5 (D2b, LD513): what the agent's sandbox blocked while a command ran, as its outcome payload names it: one line
  // each. [] when the host names nothing, or its shape is not known.
  sandboxViolations: () => [],
  // BG (1.3.0): the command was left running, so its outcome says only that it started: the agent asked for the background
  // (Claude Code, Junie and Qwen Code name it run_in_background or is_background, Gemini CLI is_background), or the line's own `&` left it.
  leftRunning: (input) => Boolean(input) && (input.run_in_background === true || input.is_background === true || endsInBackground(defaultFields.command(input))),
  // BG: how each command left running ended, when the host says so in a prompt of its own; [] where none is known to.
  taskEnds: () => [],
  // How much of a file a read returned, from the tool's own result (LD94):
  // { start_line, lines, total_lines } (each null when not given). null when the
  // host's result shape is not known.
  readExtent: () => null,
  // The payload's working folder (Claude Code's `cwd`); null when the host gives none. The hooks record its real path
  // on a prompt and a file write, so the proof can tell the session's project folder (W-D3, 2026-12-03).
  cwd: (p) => (typeof p.cwd === 'string' && p.cwd ? p.cwd : null),
};

// The folder-listing tools among READ_TOOLS: a listing names entries, it shows
// no file's content (LD94). Used only with ORUNMILA_EXACT_CAPTURE=1.
const LISTING_TOOLS = /^(list_dir|list_directory)$/i;

function wholeNumber(v) {
  return Number.isInteger(v) && v >= 0 ? v : null;
}

// LD94: the range a read asked for and the range its result says it returned.
// A read is 'range' when it returned fewer lines than the file holds or its
// content was cut by a token cap; with no counts in the result, when it asked
// for a bounded range. null when nothing about the extent is known. Shared by
// capture (core.js, with ORUNMILA_EXACT_CAPTURE=1) and the mark adapters (LD121).
function readRange(input, extent) {
  const e = extent || {};
  const range = {
    asked_offset: wholeNumber(input && input.offset),
    asked_limit: wholeNumber(input && input.limit),
    start_line: e.start_line === undefined ? null : e.start_line,
    lines: e.lines === undefined ? null : e.lines,
    total_lines: e.total_lines === undefined ? null : e.total_lines,
  };
  const cut = e.truncated_by_token_cap === true;
  if (cut) range.truncated_by_token_cap = true;
  const counted = range.lines !== null && range.total_lines !== null;
  const asked = range.asked_offset !== null || range.asked_limit !== null;
  if (!counted && !asked && !cut && range.start_line === null) return null;
  const partial = counted ? (range.lines < range.total_lines || cut) : (asked || cut);
  return { range, kind: partial ? 'range' : 'full' };
}

// H6 (1.2.0): Claude Code's UserPromptSubmit `source` values, each with whether it is a person's message. A plain
// object with no prototype, so a value such as "constructor" is simply not in it.
const CLAUDE_PROMPT_SOURCES = Object.assign(Object.create(null), {
  user: true,
  sdk: true,
  system: false,
  loop_wakeup: false,
  schedule_wakeup: false,
  poll_event: false,
});

// H1 (1.2.0): the values Claude Code's Interrupt names for who stopped a turn, why and how (SDK 0.3.337, as turnEnding
// below says). Capture keeps any non-empty string; this list is what a shape-stripped fixture keeps as a word
// (src/opon/fixtures/strip.js). A value not on it is still recorded, and masked in a fixture.
const CLAUDE_INTERRUPT_VALUES = Object.freeze({
  source: Object.freeze(['user', 'session', 'system']),
  reason: Object.freeze(['stop', 'permission_denied', 'rewind', 'other']),
  via: Object.freeze(['terminal', 'client']),
});

/** The payload's `source` when it is a non-empty string; otherwise null. */
function promptSourceOf(p) {
  return p && typeof p.source === 'string' && p.source ? p.source : null;
}

/**
 * AS1: the files a patch in Codex's apply_patch format touches, in order, each once: the paths after `*** Add File:`,
 * `*** Update File:`, `*** Delete File:` and `*** Move to:` (a moved file's old and new names). [] for anything else.
 */
function patchPaths(text) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/.exec(line);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/**
 * N3 (Junie): the files a patch touches, for an agent whose docs name a patch tool but not its format. Codex's format
 * first (patchPaths); else a unified diff's headers: each `--- <old>` line directly followed by a `+++ <new>` line names
 * <new>, or <old> when <new> is /dev/null (a deletion), with git's a/ and b/ taken off and a tab-led timestamp dropped.
 * [] for anything else.
 */
function anyPatchPaths(text) {
  const codex = patchPaths(text);
  if (codex.length || typeof text !== 'string') return codex;
  const out = [];
  const lines = text.split(/\r?\n/);
  const name = (l) => l.slice(4).split('\t')[0].trim();
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].startsWith('--- ') || !lines[i + 1].startsWith('+++ ')) continue;
    const plus = name(lines[i + 1]);
    const pick = plus === '/dev/null' ? name(lines[i]) : plus;
    const f = pick && pick !== '/dev/null' ? pick.replace(/^[ab]\//, '') : null;
    if (f && !out.includes(f)) out.push(f);
    i++;
  }
  return out;
}

/**
 * AS1: a Codex tool_response as Orunmila reads one. Codex sends a local tool's "model-facing output", which for a
 * shell call is text; when that text opens with `Exit code: N`, N is the exit code and the text after `Output:` the
 * output. That opening is not documented (assumed, marked so in test/agent-sim/specs/codex.js): without it the code
 * stays unknown, never invented. An object (an MCP result) is kept as it is.
 */
function codexResponse(r) {
  if (typeof r !== 'string') return r && typeof r === 'object' ? r : {};
  const m = /^Exit code: (\d{1,9})\s*(?:\r?\n|$)/.exec(r);
  if (!m) return { output: r };
  const at = r.search(/^Output:\r?\n/m);
  return { exit_code: Number(m[1]), output: at === -1 ? r.slice(m[0].length) : r.slice(at).replace(/^Output:\r?\n/, '') };
}

/**
 * AS2: a Gemini CLI tool_response ({ llmContent, returnDisplay, error }) as Orunmila reads one: the output is the
 * model-facing text, and the exit code is the number on an `Exit Code: N` line of it. How run_shell_command gives its
 * code is not documented (assumed, marked so in test/agent-sim/specs/gemini-cli.js): with no such line, or `(none)`, the
 * code stays unknown, never invented. A tool's `error` is kept as stderr.
 */
function geminiResponse(r) {
  if (!r || typeof r !== 'object') return {};
  const text = typeof r.llmContent === 'string' ? r.llmContent : (typeof r.returnDisplay === 'string' ? r.returnDisplay : '');
  const out = { output: text };
  const m = /^Exit Code: (\d{1,9})\s*$/m.exec(text);
  if (m) out.exit_code = Number(m[1]);
  if (r.error) out.stderr = typeof r.error === 'string' ? r.error : (r.error.message || JSON.stringify(r.error));
  return out;
}

/**
 * AS3: an edit's before-state from the edit itself, for an agent whose pre-tool hook Orunmila cannot take (Antigravity's
 * PreToolUse requires a decision): the file after, with the one place the Replacement went put back to the Target. null
 * when that cannot be told: no Target or Replacement, or the Replacement not exactly once in the file after (assumed:
 * edit_file replaces Target once).
 */
function editBefore(input, after) {
  const target = input && input.Target;
  const repl = input && input.Replacement;
  if (typeof target !== 'string' || typeof repl !== 'string' || !repl || typeof after !== 'string') return null;
  const at = after.indexOf(repl);
  if (at === -1 || after.indexOf(repl, at + 1) !== -1) return null;
  return after.slice(0, at) + target + after.slice(at + repl.length);
}

/**
 * 1.9 (#38): an Antigravity run_command `result`, as its docs' example has it: "Command exited with code N." on the
 * first line, then "Command output:" and the output. The code only from that first line; the output is the text after
 * the label, or the whole result when it has no such opening (any other tool's text).
 */
function antigravityResult(text) {
  const t = String(text);
  const m = /^Command exited with code (\d+)\.?\r?\n/.exec(t + '\n');
  if (!m) return { code: null, output: t };
  const rest = t.slice(m[0].length).replace(/^\r?\n/, '');
  return { code: Number(m[1]), output: rest.replace(/^Command output:\r?\n/, '') };
}

/** AS2b: the first http(s) URL in a text, or null. */
function firstUrl(text) {
  if (typeof text !== 'string') return null;
  const m = /https?:\/\/[^\s"'<>)]+/i.exec(text);
  return m ? m[0] : null;
}

function withDefaults(adapter) {
  return Object.assign({}, adapter, {
    fields: Object.assign({}, defaultFields, adapter.fields || {}),
    classifyTool: adapter.classifyTool || defaultClassifyTool,
  });
}

// --- the registry ----------------------------------------------------------

const REGISTRY = {
  // Claude Code — the original target. Hook event names and config dir are its own.
  'claude-code': withDefaults({
    id: 'claude-code',
    label: 'Claude Code',
    config: { dir: '.claude', file: 'settings.json' },
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: ['PostToolUse', 'PostToolUseFailure'],
      stop: 'Stop',
    },
    // N2b (D1a): PostToolUse fires for a call that did not fail (PostToolUseFailure for one that did), so a passing
    // command with no code stated passed.
    passSignal: 'hook',
    // preTool matcher: which tools should be snapshotted before they run.
    // H5a: NotebookEdit too, so its before-snapshot is taken (install writes this matcher; an upgrade moves 1.1.x's).
    preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit',
    // Its Stop payload carries the turn's final text, so the transcript is never
    // read for the claim: when Stop fires, the transcript can still end on an
    // earlier block of the turn (N10). Other agents' payloads are not measured.
    stopCarriesFinalText: true,
    fields: {
      // Claude Code also fires UserPromptSubmit for prompts it writes itself: a
      // background task's notification and a sub-agent's hand-back, which open
      // with `<task-notification>` and `<agent-message from=…>`. Its payload has
      // no origin field (2.1.314); in one session the opening tag matched the
      // transcript's origin.kind on 7 prompts of 7 (NF54).
      // H6 (1.2.0): the payload now names who sent the prompt in `source` (SDK 0.3.337's UserPromptSubmitHookInput:
      // user, sdk, system, loop_wakeup, schedule_wakeup, poll_event; "may omit it while the field rolls out"). When it
      // is one of those, it decides: user and sdk (`-p` and Agent SDK programs, counted as today) are a person's message;
      // a wakeup, a scheduled task, the system (peer and channel messages, task notifications, auto-continuation) and a
      // poll event are not, though their text opens with no tag. Absent, or a value not in that list: the opening tags,
      // as before; capture records the value either way (`prompt_source`), so a new one is seen, not guessed.
      promptFromHuman: (p) => {
        const source = CLAUDE_PROMPT_SOURCES[promptSourceOf(p)];
        if (source !== undefined) return source;
        return !/^\s*<(?:task-notification|agent-message)[\s>]/.test(String(p.prompt || ''));
      },
      promptSource: (p) => promptSourceOf(p),
      // H1 (Claude Code 2.1.335 and later): Stop "does not run if the stoppage occurred due to a user interrupt" (hooks
      // reference); Interrupt does, with who stopped the turn (`source`: user, session, system), why (`reason`: stop,
      // permission_denied, rewind, other) and, where known, how (`via`: terminal, client), and no final text (SDK 0.3.337).
      // H2 (2.1.78 and later): "API errors fire StopFailure instead", with `error` (rate_limit, overloaded, ...),
      // `error_details` and `last_assistant_message`. Each is kept as given when it is a non-empty string.
      turnEnding: (p) => {
        const ev = p && p.hook_event_name;
        const given = (keys) => Object.fromEntries(keys.filter((k) => typeof p[k] === 'string' && p[k]).map((k) => [k, p[k]]));
        if (ev === 'Interrupt') return { fields: { ended_by: 'interrupt', interrupt: given(['source', 'reason', 'via']) }, claimFromTranscript: true };
        if (ev === 'StopFailure') return { fields: { ended_by: 'stop_failure', ...given(['error', 'error_details']) }, claimFromTranscript: false };
        return null;
      },
      // PostToolUseFailure has no tool_response: a Bash failure's code is the
      // first line of `error` ("Exit code N"; transcripts show "Error: Exit code
      // N"), its output the rest. Any other first line states no code (a
      // timeout, a refusal): the whole text is the output, the code null.
      failureExit: (p) => {
        if (typeof p.error !== 'string') return { code: null, output: '' };
        const nl = p.error.indexOf('\n');
        const first = nl === -1 ? p.error : p.error.slice(0, nl);
        const m = /^(?:Error: )?Exit code (\d{1,9})\s*$/.exec(first);
        if (!m) return { code: null, output: p.error };
        return { code: Number(m[1]), output: nl === -1 ? '' : p.error.slice(nl + 1) };
      },
      // 1.5 (D2b, LD513): Claude Code ends a sandboxed command's output with a `<sandbox_violations>` block, one line per
      // thing its sandbox denied ("deny network-outbound example.com:443 (user denied)"): in tool_response.stderr when
      // the call reports no failure, at the end of `error` when it does (probed on 2.1.341, macOS, 2026-12-16). Never
      // read from stdout, which is the command's own. A command can write the tag to stderr itself; that only ever makes
      // a run read blocked, never a pass.
      sandboxViolations: (p) => {
        const r = p && p.tool_response && typeof p.tool_response === 'object' ? p.tool_response : {};
        const out = [];
        for (const text of [r.stderr, p && p.error]) {
          if (typeof text !== 'string') continue;
          const open = text.lastIndexOf('<sandbox_violations>');
          const close = open === -1 ? -1 : text.indexOf('</sandbox_violations>', open);
          if (close === -1) continue;
          for (const line of text.slice(open + '<sandbox_violations>'.length, close).split('\n')) if (line.trim()) out.push(line.trim());
        }
        return out;
      },
      // BG (1.3.0): Claude Code also moves a command to the background itself, at its time limit: its response then names
      // the task (backgroundTaskId, with timedOutAfterMs), and the input asked for nothing.
      leftRunning: (input, response) => defaultFields.leftRunning(input) || Boolean(response && typeof response.backgroundTaskId === 'string' && response.backgroundTaskId),
      // A prompt a person sent (its `source` says so) is never a notice, whatever its text.
      taskEnds: (p) => (CLAUDE_PROMPT_SOURCES[promptSourceOf(p)] === true ? [] : claudeTaskEnds(p)),
      // Read's result: { type: 'text', file: { filePath, content, numLines,
      // startLine, totalLines, truncatedByTokenCap? } } in transcripts (1,254
      // of 1,254 in this worktree's); a flat object is read the same way.
      readExtent: (response) => {
        const r = response && typeof response === 'object' ? response : {};
        const f = r.file && typeof r.file === 'object' ? r.file : r;
        const ext = { start_line: wholeNumber(f.startLine), lines: wholeNumber(f.numLines), total_lines: wholeNumber(f.totalLines) };
        if (f.truncatedByTokenCap === true) ext.truncated_by_token_cap = true;
        return ext;
      },
    },
  }),

  // Cursor — hooks in .cursor/hooks.json as { version: 1, hooks: { <event>: [{ command }] } } (bin/orunmila.js
  // installCursor). CU1, measured 2026-11-28 on Cursor's command-line agent 2026.11.22-e9042b2, every hook's stdin
  // kept (test/cursor.js holds the shapes): preToolUse/postToolUse name the tool (Read, Write, Grep, Shell) with
  // `tool_input` an object and `tool_output` JSON text (Shell's: { output, exitCode }); afterFileEdit and
  // afterShellExecution repeat those calls with less (no tool name; no exit code), so they are not used. The final
  // text comes only in afterAgentResponse (`text`), so that closes the turn; `stop`, at the same moment, has none.
  // Print mode (`-p`) fires no prompt, stop or response hook: sessionEnd closes a turn nothing closed, from the
  // transcript. The "before" hooks print nothing: measured, an empty answer blocked nothing.
  cursor: withDefaults({
    id: 'cursor',
    label: 'Cursor',
    config: { dir: '.cursor', file: 'hooks.json' },
    events: {
      prompt: 'beforeSubmitPrompt',
      preTool: 'preToolUse',
      postTool: ['postToolUse', 'postToolUseFailure'],
      stop: 'afterAgentResponse',
      sessionEnd: 'sessionEnd',
    },
    stopCarriesFinalText: true,
    transcript: {
      lastAssistantText: (p) => require('./transcript').lastAssistantText(p),
      // Cursor wraps the ask: "<timestamp>...</timestamp>\n<user_query>\n...\n</user_query>".
      lastUserText: (p) => {
        const t = require('./transcript').lastUserText(p);
        const m = /<user_query>\n?([\s\S]*?)\n?<\/user_query>/.exec(t);
        return m ? m[1] : t;
      },
    },
    fields: {
      toolResponse: (p) => {
        const r = p.tool_output !== undefined ? p.tool_output : (p.tool_response || p.result || {});
        if (typeof r !== 'string') return r || {};
        try {
          const v = JSON.parse(r);
          return v && typeof v === 'object' ? v : { output: r };
        } catch {
          return { output: r };
        }
      },
      // afterAgentResponse's `text` is every text block of the turn joined with no space ("...the tests.Updated ..."),
      // which the claim reader cannot split. Measured: the transcript's last assistant message is that text's tail, so
      // the claim is that message, as Claude Code's is; when the transcript's last message is not exactly the tail (not
      // caught up, N10), the hook's own text stands.
      finalText: (p) => {
        if (typeof p.text !== 'string') return null;
        let last;
        try {
          last = require('./transcript').lastAssistantText(p.transcript_path || null);
        } catch {
          last = '';
        }
        return last && last !== p.text && p.text.endsWith(last) ? last : p.text;
      },
    },
  }),

  // Aider: no hook system (its docs describe none, the round's research of 2026-12-07). AS4: `install --agent aider`
  // writes nothing (the hooks file an earlier install wrote here was read by nothing) and names the Sentinel, which sees
  // its files change on disk. `config` stays so `uninstall --agent aider` takes an earlier install's entries out.
  aider: withDefaults({
    id: 'aider',
    label: 'Aider',
    config: { dir: '.aider', file: 'hooks.json' },
    hookless: 'Aider has no hook system',
    events: {},
  }),

  // Codex (OpenAI). AS1 (agent adapters round, 2026-12-07): its hooks as documented (learn.chatgpt.com/docs/hooks and the
  // generated input schemas in the codex repository, read 2026-12-07). The earlier entry named events Codex never had
  // (on_user_message, before_tool, ...) in a layout it does not read, so it recorded nothing (the imitation, test/agent-sim).
  // .codex/hooks.json holds { hooks: { <Event>: [{ matcher, hooks: [{ type: 'command', command, timeout }] }] } }; the
  // project's .codex layer runs once the user trusts it (/hooks in Codex). Shell calls are `Bash` (tool_input.command);
  // file edits are `apply_patch`. The docs say only that apply_patch "use[s] tool_input.command"; that the command is
  // the patch text is from Codex's source (codex-rs/core/src/tools/handlers/apply_patch.rs, read 2026-12-07 by the cold
  // verify), so its paths are read from the patch. A shell call's tool_response is its rendered output, with no exit
  // code (the source's context.rs, same reading), so a Codex command's code is unknown unless the text opens with one.
  // Two schema fields are honoured (AS1b): `review_only` (pre-tool-use: "observation hooks must not start write
  // receipts"; no PostToolUse follows) and `tool_target_is_remote` (both: "must skip local reads of the target"): no
  // snapshot and no local diff, the patch recorded as a tool call instead. Stop carries last_assistant_message. Every
  // hook prints nothing: Codex adds a prompt hook's plain stdout to the model's context and calls plain text on Stop
  // invalid (AD4).
  codex: withDefaults({
    id: 'codex',
    label: 'Codex',
    config: { dir: '.codex', file: 'hooks.json' },
    layout: 'groups',
    timeout: 30, // seconds (Codex's unit; its default is 600)
    silent: true,
    // AS3b: no code is invented. Codex's payload states none (above), so a Codex command is marked failed only when its
    // text opens with a non-zero code; otherwise its result is unknown, and the strict proof reads it so (facts.js).
    exitNeverInvented: true,
    passSignal: 'code', // N2b (D1a): PostToolUse fires for a failed command too, with no code: only a stated 0 passes
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: 'PostToolUse',
      stop: 'Stop',
    },
    // Codex matches apply_patch as apply_patch, Edit or Write; one name suffices.
    preToolMatcher: '^apply_patch$',
    stopCarriesFinalText: true,
    installNote: 'Codex runs a project\'s hooks only once you trust them: in Codex, run /hooks and trust Orunmila\'s (again after an Orunmila update changes them).',
    fields: {
      toolResponse: (p) => codexResponse(p.tool_response),
      filePaths: (input, payload) => {
        if (payload && (payload.review_only === true || payload.tool_target_is_remote === true)) return [];
        const cwd = payload && typeof payload.cwd === 'string' ? payload.cwd : process.cwd();
        return patchPaths(input && input.command).map((f) => path.resolve(cwd, f));
      },
    },
  }),

  // Continue (VS Code, JetBrains, CLI). AS4: no hooks in its docs; the earlier entry's events (onUserInput,
  // beforeToolCall, ...) were not Continue's. AS4b (Fable's check, 2026-12-07): its command-line tool `cn` has hooks in
  // Claude Code's shape in its source (continuedev/continue PR #11029, merged 2026-03-04; extensions/cli/src/hooks/
  // hookConfig.ts reads ~/.continue/settings.json, .continue/settings.json, .continue/settings.local.json and the three
  // .claude files), which docs.continue.dev does not describe. Not built on: an undocumented surface, and not yet run.
  // Install still writes nothing for `continue` and names the Sentinel; `config` stays for uninstall.
  continue: withDefaults({
    id: 'continue',
    label: 'Continue',
    config: { dir: '.continue', file: 'hooks.json' },
    hookless: 'Continue is no longer maintained (its repository, read 2026-12-23); its editor extensions have no hooks, and the hooks in its command-line tool (cn) are not in its docs',
    hooklessNote: 'Continue\'s command-line tool (cn) reads Claude Code\'s hook files too (its source, not its docs), so a plain `orunmila install` (Claude Code\'s hooks) may record cn sessions, stamped claude-code. Not yet run on a cn session.',
    events: {},
  }),

  // Google Antigravity (App, CLI and IDE). AS3 (agent adapters round, 2026-12-07): its hooks as documented
  // (antigravity.google/docs/hooks, read 2026-12-07). `.agents/hooks.json` (workspace) or ~/.gemini/config/hooks.json
  // (global) holds { "<hook name>": { "<Event>": [...] } }: PreToolUse and PostToolUse take [{ matcher, hooks }], the
  // other events a bare list of handlers (the earlier install wrapped those in groups too, so the prompt hook never ran).
  // Payloads are camelCase: conversationId, transcriptPath, lastUserInput, cwd, and toolCall { id, name, args }; tool
  // args are Path, Content, Target, Replacement, CommandLine. Four differences from Claude Code's hooks shape it:
  //   - PreInvocation, the only event before a model call, fires before EVERY model call, each carrying the turn's
  //     lastUserInput, so the ask is recorded once a turn (promptOncePerTurn).
  //   - PreToolUse requires a decision, which an observer must not give, so there is no pre-tool hook: an edit_file's
  //     before-state is its after-state with Replacement put back to Target (beforeFromInput), never for a failed call;
  //     any other's (write_file, a deletion, a failed edit) is unknown, and the event says so (`before_unknown`, AS3b).
  //   - PostToolUse carries `result`, the tool's text output (App 2.38.0, CLI 1.5.22 and later), and `toolCall.id`, which
  //     PreToolUse sends for the same call (docs read again 2026-12-16, step 1.9, #38: neither was read, so every
  //     call's id, output and code were null). The docs' run_command example opens its result "Command exited with code
  //     0.", then "Command output:" and the output: that first line alone gives the code, so a command's own output
  //     cannot state one; a result without it states none (null, as before). `error` when the tool failed: "failed",
  //     its code null (AS3b) even where `error` reads "exit status 1": that wording is not documented.
  //   - No payload carries the final message, so the claim is the transcript's and marked unconfirmed.
  // Answers are JSON (AD4 as Antigravity's docs ask): {} where nothing is decided, and on Stop, where a decision is
  // required, {"decision":"allow"}: only "continue" keeps the agent running.
  antigravity: withDefaults({
    id: 'antigravity',
    label: 'Antigravity',
    config: { dir: '.agents', file: 'hooks.json' },
    globalConfig: { dir: '.gemini/config', file: 'hooks.json' },
    events: {
      prompt: 'PreInvocation',
      postTool: 'PostToolUse',
      stop: 'Stop',
    },
    groupedEvents: ['PreToolUse', 'PostToolUse'],
    noPreTool: 'Antigravity\'s PreToolUse requires a decision, which an observer must not give',
    silent: true,
    exitNeverInvented: true,
    passSignal: 'code', // N2b (D1a): no result and no code in its payload: a run with no failure flagged proves nothing
    answers: { prompt: '{}', postTool: '{}', stop: '{"decision":"allow"}' },
    promptOncePerTurn: true,
    transcriptClaimUnconfirmed: true,
    fields: {
      sessionId: (p) => p.conversationId || p.session_id || p.sessionId || p.conversation_id || 'unknown',
      prompt: (p) => (typeof p.lastUserInput === 'string' ? p.lastUserInput : defaultFields.prompt(p)),
      toolName: (p) => (p.toolCall && p.toolCall.name) || p.tool_name || p.toolName || p.tool || '',
      toolInput: (p) => (p.toolCall && p.toolCall.args) || p.tool_input || p.toolInput || p.input || p.arguments || {},
      toolResponse: (p) => (p.toolCall && p.toolCall.result) || p.tool_response || p.tool_result || p.toolResponse || p.result || {},
      callId: (p) => (p.toolCall && typeof p.toolCall.id === 'string' && p.toolCall.id) || defaultFields.callId(p),
      exitCode: (r) => (typeof r === 'string' ? antigravityResult(r).code : defaultFields.exitCode(r)),
      stdout: (r) => (typeof r === 'string' ? antigravityResult(r).output : defaultFields.stdout(r)),
      transcriptPath: (p) => p.transcriptPath || p.transcript_path || p.transcript || null,
      filePath: (input) => input.Path || defaultFields.filePath(input),
      command: (input) => input.CommandLine || defaultFields.command(input),
      beforeFromInput: (input, after) => editBefore(input, after),
    },
  }),

  // Gemini CLI (@google/gemini-cli). AS2 (agent adapters round, 2026-12-07): its hooks as documented
  // (geminicli.com/docs/hooks/reference/ and /docs/hooks/, read 2026-12-07). The earlier entry took the prompt at
  // SessionStart and closed the turn at SessionEnd (one prompt and one claim a session), matched tools Gemini does not
  // have (edit_file), and wrote flat strings where Gemini reads lists of groups, under ~/.gemini/config/ where it reads
  // ~/.gemini/settings.json. A turn is BeforeAgent (`prompt`), BeforeTool, AfterTool (`tool_response` { llmContent,
  // returnDisplay, error }) and AfterAgent (`prompt_response`, the turn's final text). Timeouts are milliseconds. Every
  // hook prints nothing: Gemini parses stdout as JSON and shows any other text to the user as a system message (AD4).
  'gemini-cli': withDefaults({
    id: 'gemini-cli',
    label: 'Gemini CLI',
    config: { dir: '.gemini', file: 'settings.json' },
    layout: 'groups',
    timeout: 30000, // milliseconds (Gemini's unit; its default is 60000)
    hookName: true, // Gemini's /hooks enables and disables a hook by its name
    silent: true,
    exitNeverInvented: true, // AS3b: a failure with no Exit Code line (a timeout's "(none)") keeps its code unknown
    passSignal: 'code', // N2b (D1a): a code comes only from an Exit Code line
    events: {
      prompt: 'BeforeAgent',
      preTool: 'BeforeTool',
      postTool: 'AfterTool',
      stop: 'AfterAgent',
    },
    preToolMatcher: '^(write_file|replace)$',
    stopCarriesFinalText: true,
    installNote: 'Gemini CLI warns about a project\'s hooks the first time it sees them; /hooks in Gemini CLI lists Orunmila\'s.',
    fields: {
      toolResponse: (p) => geminiResponse(p.tool_response),
      // AS2b (the cold verify): a tool_response with `error` is a failed call, a write or a command alike.
      toolFailed: (p) => Boolean(p && p.tool_response && typeof p.tool_response === 'object' && p.tool_response.error),
      finalText: (p) => (typeof p.prompt_response === 'string' ? p.prompt_response : null),
      // AS2b: AfterAgent carries the turn's `prompt`, so a turn whose BeforeAgent never fired (a retry after another
      // hook denied the answer) takes its ask from there, not from a transcript this reader cannot parse.
      stopPrompt: (p) => (typeof p.prompt === 'string' ? p.prompt : null),
      // list_directory names its folder `dir_path`; read_many_files its globs `include` (a pattern read, below). AS3b
      // (Fable's check): grep_search and glob name a `dir_path` too, beside their `pattern`, so the folder is the path
      // only for a tool with no pattern; a pattern comes before read_many_files' `include` (no tool has both; grep_search's
      // file filter is `include_pattern`, which neither reads).
      filePath: (input) => defaultFields.filePath(input) || (defaultFields.pattern(input) ? null : input.dir_path) || null,
      pattern: (input) => defaultFields.pattern(input) || (Array.isArray(input.include) ? input.include.join(' ') : input.include) || null,
      // web_fetch takes a `prompt` holding its URLs: the first one is the target.
      url: (input) => input.url || firstUrl(input.prompt) || input.query || input.prompt || null,
    },
    // AS2b: read_many_files reads every file its globs match, with no one file's hash: a pattern read, the weaker receipt.
    classifyTool: (name, input) => (/^read_many_files$/i.test(String(name || '')) ? 'pattern_read' : defaultClassifyTool(name, input)),
  }),

  // Qwen Code (QwenLM/qwen-code). N1 (agent adapters round, 2026-12-07): its hooks as documented
  // (qwenlm.github.io/qwen-code-docs/en/users/features/hooks/ and its tools pages, each last updated 2026-11-13, read
  // 2026-12-07). Claude Code's shape: { hooks: { <Event>: [{ matcher, hooks: [{ type: 'command', command, name, timeout }]
  // }] } } in .qwen/settings.json, timeouts in seconds, `name` so /hooks can turn one off, Stop's last_assistant_message.
  // Tools are Gemini CLI's lineage with their own parameters: write_file, edit and notebook_edit (file_path,
  // notebook_path), run_shell_command, grep_search and glob (pattern, path), list_directory (path), read_many_files
  // (paths, include). The shell tool's result names an `Exit Code` (its tools page), but the hooks docs give no field for
  // it: a code is read only from an `Exit Code: N` line of the response, else it stays unknown, never invented. A plain
  // line a prompt hook prints is added to the model's context, so every hook prints nothing (AD4). Project hooks run once
  // approved in Qwen Code (installNote). N1b (Fable's check of N1): StopFailure "Runs instead of `Stop`" when an API error
  // or a loop_detected stop ends the turn, so it closes the turn too; its last_assistant_message is the formatted error,
  // so that turn's claim is read from the transcript, unconfirmed. The ask is `submitted_prompt`, the text the user typed,
  // when given (`prompt` "can include generated or expanded content").
  'qwen-code': withDefaults({
    id: 'qwen-code',
    label: 'Qwen Code',
    config: { dir: '.qwen', file: 'settings.json' },
    layout: 'groups',
    timeout: 30, // seconds (Qwen's unit; its default is 60; 1000 or more would be read as milliseconds)
    hookName: true,
    silent: true,
    exitNeverInvented: true,
    // N2b (D1a): PostToolUse fires only if the tool did not fail (Fable's reading of coreToolScheduler.ts), but whether a
    // command that exits non-zero is a failed tool is not stated, so only a stated code passes.
    passSignal: 'code',
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: ['PostToolUse', 'PostToolUseFailure'],
      stop: ['Stop', 'StopFailure'],
    },
    // Anchored, since an unanchored "edit" also matches any tool whose name holds it (Qwen's matcher rules).
    preToolMatcher: '^(write_file|edit|notebook_edit)$',
    stopCarriesFinalText: true,
    installNote: "Qwen Code asks you to approve a project's hooks before it runs them, and again after they change; a run with -p or --acp never asks, so it runs only hooks approved before. /hooks in Qwen Code lists Orunmila's.",
    fields: {
      prompt: (p) => (typeof p.submitted_prompt === 'string' && p.submitted_prompt ? p.submitted_prompt : defaultFields.prompt(p)),
      turnEnding: (p) => {
        if (!p || p.hook_event_name !== 'StopFailure') return null;
        const given = Object.fromEntries(['error', 'error_details'].filter((k) => typeof p[k] === 'string' && p[k]).map((k) => [k, p[k]]));
        return { fields: { ended_by: 'stop_failure', ...given }, claimFromTranscript: true };
      },
      // The response's keys are not documented (the hook gets "Record<string, unknown>"): its text is read as Gemini
      // CLI's is (llmContent, returnDisplay), or from result_display, the one text key the docs name (PostToolBatch's);
      // no code unless the text states one on a line of its own.
      toolResponse: (p) => {
        const r = p.tool_response;
        if (r && typeof r === 'object' && (typeof r.llmContent === 'string' || typeof r.returnDisplay === 'string')) return geminiResponse(r);
        if (r && typeof r === 'object' && typeof r.result_display === 'string') return geminiResponse({ llmContent: r.result_display, error: r.error });
        return r && typeof r === 'object' ? r : (typeof r === 'string' ? { output: r } : {});
      },
      // grep_search and glob name a folder `path` beside their `pattern`: the pattern is what they read by.
      filePath: (input) => (defaultFields.pattern(input) ? null : defaultFields.filePath(input)),
      pattern: (input) => defaultFields.pattern(input) || [].concat(input.paths || [], input.include || []).join(' ') || null,
    },
    classifyTool: (name, input) => {
      const n = String(name || '');
      if (/^read_many_files$/i.test(n)) return 'pattern_read';
      if (/^notebook_edit$/i.test(n)) return 'write'; // N1b: its notebook_path, as Claude Code's NotebookEdit
      return defaultClassifyTool(name, input);
    },
  }),

  // Qoder (qoder.com): its command-line tool and its IDE read the same files. N2 (agent adapters round, 2026-12-07): its
  // hooks as documented (docs.qoder.com/cli/hooks, /cli/hooks-reference, /cli/settings and /extensions/hooks, read
  // 2026-12-07). Claude Code's shape: { hooks: { <Event>: [{ matcher, hooks: [{ type: 'command', command, timeout }] }] } }
  // in .qoder/settings.json, timeouts in seconds, Claude's tool names (Write, Edit, Bash) and Stop's
  // last_assistant_message. A failed tool fires PostToolUseFailure with an `error` text, the one place a command's code is
  // given ("Command exited with non-zero status code 1" in the docs' example; reading it is assumed, so a text in another
  // form leaves the code unknown, never invented). The IDE sends tool_response as a string and its own tool names, each
  // matched by a Claude-style one (search_replace is Edit, grep_code Grep, search_file Glob). A plain line a prompt hook
  // prints joins the conversation, so every hook prints nothing (AD4). Project hooks run only in a trusted folder.
// N2b (Fable's check of N2): the IDE's edit_file and delete_file have no Claude-style name, so the matcher names them, and
// delete_file is a write; its search_web and fetch_content are network calls. StopFailure ("when the Agent stops
// unexpectedly due to an error", with error_type, error, error_details and last_assistant_message) closes its turn too;
// were both it and Stop to fire for one ending, the second, carrying the same final text, is skipped (repeatEndingOnce).
// A `success: true` in a tool's response is a flag, not an exit code. PostToolUse fires only for a call that succeeded,
// so a passing command with no code passed (passSignal 'hook', D1a).
  qoder: withDefaults({
    id: 'qoder',
    label: 'Qoder',
    config: { dir: '.qoder', file: 'settings.json' },
    layout: 'groups',
    timeout: 30, // seconds (Qoder's unit; the CLI's default is 600, the IDE's 30)
    silent: true,
    exitNeverInvented: true,
    passSignal: 'hook',
    repeatEndingOnce: true,
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: ['PostToolUse', 'PostToolUseFailure'],
      stop: ['Stop', 'StopFailure'],
    },
    preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit|edit_file|delete_file',
    stopCarriesFinalText: true,
    installNote: "Qoder runs a project's hooks only in a folder it trusts (it asks; security.folderTrust.enabled is on by default). Its IDE reads the same file and loads it at its next start. With QODER_CONFIG_DIR set, Qoder reads its user settings there, so --global (~/.qoder) would not reach it.",
    fields: {
      turnEnding: (p) => {
        if (!p || p.hook_event_name !== 'StopFailure') return null;
        const given = Object.fromEntries(['error_type', 'error', 'error_details'].filter((k) => typeof p[k] === 'string' && p[k]).map((k) => [k, p[k]]));
        return { fields: { ended_by: 'stop_failure', ...given }, claimFromTranscript: false };
      },
      // Numbers only: a response's `success: true` is not an exit code.
      exitCode: (response) => (typeof response.exit_code === 'number' ? response.exit_code : (typeof response.exitCode === 'number' ? response.exitCode : null)),
      toolResponse: (p) => {
        const r = p.tool_response;
        const out = r && typeof r === 'object' ? Object.assign({}, r) : (typeof r === 'string' ? { output: r } : {});
        if (typeof p.error === 'string' && p.error) {
          const m = /^Command exited with non-zero status code (\d{1,9})\s*$/.exec(p.error);
          if (m) out.exit_code = Number(m[1]);
          if (!out.stderr) out.stderr = p.error;
        }
        return out;
      },
    },
    classifyTool: (name, input) => {
      const n = String(name || '');
      if (/^(search_replace|delete_file)$/i.test(n)) return 'write';
      if (/^(grep_code|search_file)$/i.test(n)) return 'pattern_read';
      if (/^(search_web|fetch_content)$/i.test(n)) return 'network';
      return defaultClassifyTool(name, input);
    },
  }),

  // JetBrains Junie's command-line tool (early access). N3 (agent adapters round, 2026-12-07): its hooks as documented
  // (junie.jetbrains.com/docs/junie-cli-hooks.html and /junie-cli-configuration.html, read 2026-12-07). Claude Code's shape:
  // { hooks: { <Event>: [{ matcher, hooks: [{ type: 'command', command, timeout }] }] } }, timeouts in seconds, no `name`
  // key, Claude's tool names (Write, Edit, Bash, powershell) and Stop's last_assistant_message. Three differences shape it:
  //   - A project's .junie/config.json has its hooks "ignored by default for safety", so install writes the user file,
  //     ~/.junie/config.json (AD8), which Junie reloads in open sessions; its hooks then run in every Junie session.
  //   - Only the prompt's payload names the session: the docs' tool examples carry no session_id, and Stop "contains only"
  //     hook_event_name, stop_hook_active and last_assistant_message. The prompt's session is carried to them (core.js
  //     carrySession).
  //   - A command's code is given: tool_response.exit_code, "the real exit code once the command finishes" (absent after
  //     a timeout or in the background, so unknown there, never invented). A command that exits non-zero still fires
  //     PostToolUse; a tool call that fails fires none, so it is not seen by the hooks.
  // apply_patch's input is `patch`, "raw patch text" whose format is not stated: its files are read as Codex's patch
  // names them, else from a unified diff's headers (anyPatchPaths). StopFailure fires on an API failure, observability
  // only, with no session and no final text: it closes that turn, its claim unconfirmed. Every hook prints nothing: a
  // tool hook's plain stdout becomes context for the model (AD4).
  junie: withDefaults({
    id: 'junie',
    label: 'Junie',
    config: { dir: '.junie', file: 'config.json' },
    userConfig: true,
    layout: 'groups',
    timeout: 30, // seconds (Junie's unit; its defaults run from 2 to 600)
    silent: true,
    exitNeverInvented: true,
    passSignal: 'code', // N2b (D1a): a command's code is stated, so a run with none (timed out, in the background) proves nothing
    carrySession: true,
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: 'PostToolUse',
      stop: ['Stop', 'StopFailure'],
    },
    // Anchored: Junie's matcher is "a regular expression", its anchoring not stated.
    preToolMatcher: '^(Write|Edit|apply_patch)$',
    stopCarriesFinalText: true,
    installNote: "Junie ignores the hooks in a project's .junie/config.json unless told otherwise, so Orunmila's are in your user file, ~/.junie/config.json: they run in every Junie session, in every project, and Junie picks them up in open sessions. Take them out with: orunmila uninstall --agent junie",
    // Close-out sweep (2026-12-07): its docs say Junie picks up hook changes in open sessions, so install does not ask
    // for a restart.
    reloadsHooks: true,
    fields: {
      turnEnding: (p) => {
        if (!p || p.hook_event_name !== 'StopFailure') return null;
        const given = Object.fromEntries(['error', 'error_details'].filter((k) => typeof p[k] === 'string' && p[k]).map((k) => [k, p[k]]));
        return { fields: { ended_by: 'stop_failure', ...given }, claimFromTranscript: false };
      },
      filePaths: (input, payload) => {
        if (payload && /^apply_patch$/i.test(String(payload.tool_name || ''))) {
          const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
          return anyPatchPaths(input && input.patch).map((f) => path.resolve(cwd, f));
        }
        const one = defaultFields.filePath(input || {});
        return one ? [one] : [];
      },
    },
  }),

  // Factory's Droid (its command-line agent). N4 (agent adapters round, 2026-12-07): its hooks as documented
  // (docs.factory.com/reference/hooks-reference.md, read 2026-12-07). Claude Code's group shape under "hooks" in
  // .factory/settings.json, seconds, snake_case payloads, and Droid's own tool names: Execute (Claude's Bash), Create
  // (Write), Edit, ApplyPatch. Not .factory/hooks.json, though /hooks saves there: "An event defined in hooks.json
  // replaces the same event in that directory's settings.json", so Orunmila's hooks there would silently switch off a
  // user's own in settings.json (AD16). The other way round is said at install instead (shadowedBy). Two differences:
  //   - PostToolUse "does not fire" for a call "that ends in an error instead of a result" (`ls` on a missing folder is
  //     the docs' example), so a failing command is never seen by the hooks, and a command that is seen passed: a success
  //     hook is the pass signal (AD11). Assumed: a command that exits non-zero ends in an error (the docs' example).
  //   - Stop carries no final text, only transcript_path, whose format is not stated: the claim is the transcript's last
  //     assistant text, unconfirmed.
  // A plain line a prompt hook prints is added to the model's context: every hook prints nothing (AD4). Project hooks run
  // once the folder is trusted (the TUI asks; droid exec does not).
  factory: withDefaults({
    id: 'factory',
    label: 'Factory Droid',
    config: { dir: '.factory', file: 'settings.json' },
    shadowedBy: 'hooks.json',
    layout: 'groups',
    timeout: 30, // seconds (Factory's unit; its default is 60)
    silent: true,
    exitNeverInvented: true,
    passSignal: 'hook',
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: 'PostToolUse',
      stop: 'Stop',
    },
    // A matcher of names only is a list of exact names (Factory's rules), so this is exact.
    preToolMatcher: 'Create|Edit|ApplyPatch',
    transcriptClaimUnconfirmed: true,
    installNote: "Factory's Droid runs a project's hooks once you trust the folder (it asks in the terminal UI). A hook you add with /hooks goes in .factory/hooks.json, whose events replace the same events here: one for UserPromptSubmit, PreToolUse, PostToolUse or Stop there switches Orunmila's off, so add Orunmila's entries there too.",
    fields: {
      // tool_response's shape "depends on the tool" (not stated): a plain text is the output itself.
      stdout: (response) => (typeof response === 'string' ? response : defaultFields.stdout(response || {})),
      filePaths: (input, payload) => {
        if (payload && /^ApplyPatch$/i.test(String(payload.tool_name || ''))) {
          const cwd = payload && typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
          return anyPatchPaths(input && (input.patch || input.input || input.command)).map((f) => path.resolve(cwd, f));
        }
        const one = defaultFields.filePath(input || {});
        return one ? [one] : [];
      },
    },
    classifyTool: (name, input) => {
      const n = String(name || '');
      if (/^(create|applypatch)$/i.test(n)) return 'write';
      if (/^(execute)$/i.test(n)) return 'command';
      if (/^(ls)$/i.test(n)) return 'read';
      return defaultClassifyTool(name, input);
    },
  }),

  // Devin's command-line tool (Devin CLI; Windsurf's hooks page now points to it). N5 (agent adapters round, 2026-12-07):
  // its hooks as documented (docs.devin.ai/cli/extensibility/hooks/overview.md and lifecycle-hooks.md, read 2026-12-07).
  // Claude Code's group shape under "hooks" in .devin/config.json (its .devin/hooks.v1.json holds the same map with no
  // wrapper; config.json keeps a user's other settings beside it), seconds, lowercase tool names (exec, write, edit,
  // apply_patch, notebook_edit), and tool_response { success, output, error }: a failure is `success: false`, and no exit
  // code is given, so none is invented and a passing run states no code: only a stated code passes (AD11). No payload
  // carries a working folder, a transcript or the final text (Stop has stop_hook_active alone), so the claim is empty and
  // unconfirmed. Devin also reads .claude/settings.json's hooks by default: a project with Orunmila's Claude Code hooks
  // and Devin's both would record a Devin turn twice; the Claude Code hooks step aside when Devin runs them (C1).
  devin: withDefaults({
    id: 'devin',
    label: 'Devin',
    config: { dir: '.devin', file: 'config.json' },
    // DW (1.3.0): on Windows Devin reads %APPDATA%\\devin\\config.json (its docs, read 2026-12-23), never ~/.config.
    globalConfig: { dir: '.config/devin', file: 'config.json', appData: 'devin' },
    layout: 'groups',
    timeout: 30,
    silent: true,
    exitNeverInvented: true,
    passSignal: 'code',
    // Set in every hook Devin runs (its docs): Orunmila's Claude Code hooks step aside when it is set and Devin has
    // Orunmila's own hooks (core.js stepsAside).
    senderEnv: 'DEVIN_PROJECT_DIR',
    readsHooksOf: ['claude-code'], // FV: the hooks of other agents' files it runs (.claude/settings.json)
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: 'PostToolUse',
      stop: 'Stop',
    },
    // Anchored: Devin's matcher is an unanchored regular expression ("exec" matches any name holding it).
    preToolMatcher: '^(write|edit|apply_patch|notebook_edit)$',
    transcriptClaimUnconfirmed: true,
    installNote: "Devin also runs the hooks in this project's .claude/settings.json. Where Orunmila's Claude Code hooks are there too, they step aside while Devin runs them, so a Devin turn is recorded once, as Devin's. Orunmila's Closeout Gate and intake hooks there are not told apart yet (not run under Devin). In Devin Desktop, hooks do not run while a workspace is open in Restricted Mode: trust the folder.",
    fields: {
      toolFailed: (p) => Boolean(p && p.tool_response && typeof p.tool_response === 'object' && p.tool_response.success === false),
      exitCode: (response) => (typeof response.exit_code === 'number' ? response.exit_code : null),
      stderr: (response) => (response && response.error ? String(response.error) : ''),
      filePaths: (input, payload) => {
        if (payload && /^apply_patch$/i.test(String(payload.tool_name || ''))) {
          const cwd = process.env.DEVIN_PROJECT_DIR || process.cwd();
          return anyPatchPaths(input && (input.patch || input.input || input.command)).map((f) => path.resolve(cwd, f));
        }
        const one = defaultFields.filePath(input || {});
        return one ? [one] : [];
      },
    },
    classifyTool: (name, input) => (/^notebook_edit$/i.test(String(name || '')) ? 'write' : defaultClassifyTool(name, input)),
  }),

  // Augment's command-line agent, Auggie. N6 (agent adapters round, 2026-12-07): its hooks as documented
  // (docs.augmentcode.com/cli/hooks.md, read 2026-12-07). Claude Code's group shape under "hooks" in .augment/settings.json,
  // timeouts in milliseconds, a case-insensitive regular-expression matcher, conversation_id for the session, PromptSubmit
  // with `user_prompt`, and the tool's result at the payload's top level (tool_output, tool_error, tool_is_error). No exit
  // code is given: a failure is tool_is_error, and only a stated code passes (AD11). Stop carries the turn's final text,
  // conversation.agentTextResponse, only when its hook group's metadata asks for it (includeConversationData), which
  // install sets. Tool names are lowercase and changed across versions (1.x: write, edit, bash; earlier: save-file,
  // str-replace-editor, remove-files, launch-process), so both are read.
  augment: withDefaults({
    id: 'augment',
    label: 'Augment (Auggie)',
    config: { dir: '.augment', file: 'settings.json' },
    globalConfig: { dir: '.augment', file: 'settings.json' },
    layout: 'groups',
    timeout: 30000, // milliseconds (Augment's unit; its default is 60000)
    silent: true,
    exitNeverInvented: true,
    passSignal: 'code',
    groupExtra: { stop: { metadata: { includeConversationData: true } } },
    events: {
      prompt: 'PromptSubmit',
      preTool: 'PreToolUse',
      postTool: 'PostToolUse',
      stop: 'Stop',
    },
    // Anchored: the matcher is an unanchored, case-insensitive regular expression.
    preToolMatcher: '^(write|edit|save-file|str-replace-editor|remove-files)$',
    stopCarriesFinalText: true,
    fields: {
      toolResponse: (p) => {
        const out = {};
        const text = typeof p.tool_output === 'string' ? p.tool_output : (typeof p.tool_result === 'string' ? p.tool_result : '');
        if (text) out.output = text;
        if (typeof p.tool_error === 'string' && p.tool_error) out.stderr = p.tool_error;
        return out;
      },
      toolFailed: (p) => Boolean(p && p.tool_is_error === true),
      finalText: (p) => (p && p.conversation && typeof p.conversation.agentTextResponse === 'string' ? p.conversation.agentTextResponse : null),
      // agent_stop_cause: a turn that ended on an error or was interrupted says so; its final text, if any, is kept.
      turnEnding: (p) => {
        const cause = p && typeof p.agent_stop_cause === 'string' ? p.agent_stop_cause : '';
        if (/error/i.test(cause)) return { fields: { ended_by: 'stop_failure', error: cause } };
        if (/interrupt|cancel/i.test(cause)) return { fields: { ended_by: 'interrupt' } };
        return null;
      },
      // A tool's paths may be relative to the workspace (not stated): resolved here, where the payload's folder is known,
      // so a read, a write and its before-snapshot all name the same file.
      toolInput: (p) => {
        const raw = defaultFields.toolInput(p || {});
        const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
        // FV (Fable's check of N6): a workspace root that is not a string is no base (before, the write was dropped).
        const root = p && Array.isArray(p.workspace_roots) && typeof p.workspace_roots[0] === 'string' ? p.workspace_roots[0] : '';
        const base = p && typeof p.cwd === 'string' && p.cwd ? p.cwd : root || process.cwd();
        const abs = (f) => (typeof f === 'string' && f && !path.isAbsolute(f) ? path.resolve(base, f) : f);
        for (const k of ['path', 'file_path']) if (typeof input[k] === 'string') input[k] = abs(input[k]);
        if (Array.isArray(input.paths)) input.paths = input.paths.map(abs);
        return input;
      },
      filePaths: (input) => {
        const one = defaultFields.filePath(input || {});
        const list = one ? [one] : (Array.isArray(input && input.paths) ? input.paths : []);
        return list.filter((f) => typeof f === 'string' && f);
      },
    },
    classifyTool: (name, input) => {
      const n = String(name || '');
      if (/^(save-file|str-replace-editor|remove-files)$/i.test(n)) return 'write';
      if (/^(launch-process)$/i.test(n)) return 'command';
      if (/^(view)$/i.test(n)) return 'read';
      if (/^(web-search)$/i.test(n)) return 'network'; // web-fetch's url makes it one already
      return defaultClassifyTool(name, input);
    },
  }),

  // GitHub Copilot: its command-line tool, which reads a repository's .github/hooks/*.json. FV2 (Fable's check of C1):
  // the file names this machine's Orunmila folder, so Copilot's cloud coding agent (which reads only those files) and a
  // teammate's clone cannot run it; install says to keep it out of the repository's commits. C1 (agent adapters round, 2026-12-07): its hooks as documented
  // (docs.github.com/en/copilot/reference/hooks-reference, read 2026-12-07). Orunmila's own file, .github/hooks/orunmila.json
  // ({ version: 1, hooks: { <event>: [{ type, bash, powershell, timeoutSec, matcher }] } }: one entry per hook, no groups;
  // the user folder ~/.copilot/hooks/ with --global). camelCase events, so camelCase payloads: sessionId, prompt, toolName,
  // toolArgs (an object or a JSON string: not stated, both read), toolResult { resultType, textResultForLlm }, and
  // postToolUseFailure's `error`. No exit code is given, and whether a command that exits non-zero is a failure is not
  // stated: only a stated code signals a pass (AD11). agentStop has no final text, only transcriptPath: the claim is the
  // transcript's, unconfirmed (its format is not stated). Copilot also reads .claude/settings.json; it names no variable a
  // hook could tell it by, so Orunmila's Claude Code hooks cannot step aside for it (C1, named).
  copilot: withDefaults({
    id: 'copilot',
    label: 'GitHub Copilot',
    config: { dir: '.github/hooks', file: 'orunmila.json' },
    globalConfig: { dir: '.copilot/hooks', file: 'orunmila.json' },
    layout: 'entries',
    timeout: 30, // timeoutSec (its default)
    silent: true,
    exitNeverInvented: true,
    passSignal: 'code',
    events: {
      prompt: 'userPromptSubmitted',
      preTool: 'preToolUse',
      postTool: ['postToolUse', 'postToolUseFailure'],
      stop: 'agentStop',
    },
    // Copilot anchors a matcher itself (^(?:PATTERN)$) and tests it against toolName.
    preToolMatcher: 'edit|create',
    transcriptClaimUnconfirmed: true,
    installNote: "Copilot's command-line tool reads .github/hooks/orunmila.json in this repository. The file names this machine's Orunmila folder, so keep it out of the repository's commits: Copilot's cloud coding agent and a teammate's clone cannot run it (--global writes ~/.copilot/hooks/ instead). Copilot denies the tool call when a preToolUse command hook crashes or exits non-zero (a timeout lets it through), so a copy of this file where this folder does not exist would stop every edit and new file there. Before you remove Orunmila, run: orunmila uninstall --agent copilot. Copilot also runs the hooks in .claude/settings.json; Copilot names no variable to tell it by, so where Orunmila's Claude Code hooks are there too, a Copilot turn is recorded twice, once as Claude Code's.",
    fields: {
      toolInput: (p) => {
        const a = p && p.toolArgs !== undefined ? p.toolArgs : (p && p.tool_input) || {};
        if (typeof a === 'string') {
          try {
            const v = JSON.parse(a);
            return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
          } catch {
            return {};
          }
        }
        return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
      },
      toolResponse: (p) => {
        const r = p && p.toolResult && typeof p.toolResult === 'object' ? p.toolResult : {};
        const out = {};
        if (typeof r.textResultForLlm === 'string') out.output = r.textResultForLlm;
        if (p && typeof p.error === 'string' && p.error) out.stderr = p.error;
        return out;
      },
      toolFailed: (p) => Boolean(p && ((typeof p.error === 'string' && p.error) || (p.toolResult && typeof p.toolResult.resultType === 'string' && p.toolResult.resultType !== 'success'))),
      exitCode: () => null,
    },
    classifyTool: (name, input) => {
      const n = String(name || '');
      if (/^create$/i.test(n)) return 'write';
      if (/^view$/i.test(n)) return 'read';
      return defaultClassifyTool(name, input);
    },
  }),

  // Grok Build's terminal UI (Cursor is now named Grok Build; its editor's agent stays the `cursor` adapter). C1 (agent
  // adapters round, 2026-12-07): its hooks as documented (docs.grok.com/build/features/hooks, read 2026-12-07). Claude
  // Code's group shape under "hooks" in Orunmila's own file, .grok/hooks/orunmila.json (~/.grok/hooks/ with --global),
  // seconds, camelCase payloads (hookEventName, sessionId, cwd, workspaceRoot, toolName, toolInput). Neither the final
  // text, a transcript, nor an exit code is stated: the claim is empty and unconfirmed, and only a stated code signals a
  // pass (AD11). It reads .claude/settings.json and .cursor/hooks.json as well and sets GROK_WORKSPACE_ROOT in every hook,
  // so Orunmila's Claude Code and Cursor hooks step aside where it has Orunmila's own (core.js stepsAside). Project hooks
  // run once trusted (/hooks-trust).
  'grok-build': withDefaults({
    id: 'grok-build',
    label: 'Grok Build (terminal)',
    config: { dir: '.grok/hooks', file: 'orunmila.json' },
    globalConfig: { dir: '.grok/hooks', file: 'orunmila.json' },
    layout: 'groups',
    timeout: 30,
    silent: true,
    exitNeverInvented: true,
    passSignal: 'code',
    senderEnv: 'GROK_WORKSPACE_ROOT',
    readsHooksOf: ['claude-code', 'cursor'], // FV: .claude/settings.json and .cursor/hooks.json
    repeatEndingOnce: true,
    events: {
      prompt: 'UserPromptSubmit',
      preTool: 'PreToolUse',
      postTool: ['PostToolUse', 'PostToolUseFailure'],
      stop: ['Stop', 'StopFailure'],
    },
    // No matcher: Grok's own tool names are not stated (Claude's are mapped for matchers), so every tool is snapshotted.
    transcriptClaimUnconfirmed: true,
    installNote: "Grok Build's terminal UI runs a project's hooks once you trust the folder (/hooks-trust, or --trust). It also runs the hooks in .claude/settings.json and .cursor/hooks.json; where Orunmila's are there too, they step aside while Grok Build runs them, so its turn is recorded once.",
    fields: {
      // Assumed: the result as `toolOutput` (text or an object) and a failure's `error` (neither is stated).
      toolResponse: (p) => {
        const o = p && p.toolOutput;
        const out = typeof o === 'string' ? { output: o } : o && typeof o === 'object' && !Array.isArray(o) ? { ...o } : {};
        if (p && typeof p.error === 'string' && p.error) out.stderr = p.error;
        return out;
      },
      exitCode: (r) => (typeof r.exit_code === 'number' ? r.exit_code : typeof r.exitCode === 'number' ? r.exitCode : null),
      toolFailed: (p) => Boolean(p && (p.hookEventName === 'PostToolUseFailure' || (typeof p.error === 'string' && p.error))),
      turnEnding: (p) => (p && p.hookEventName === 'StopFailure' ? { fields: { ended_by: 'stop_failure' }, claimFromTranscript: false } : null),
      cwd: (p) => (p && typeof p.cwd === 'string' && p.cwd ? p.cwd : (p && typeof p.workspaceRoot === 'string' && p.workspaceRoot) || null),
    },
  }),

  // Generic — a fallback for any agent that can be configured to run a command
  // per lifecycle event with a JSON payload on stdin. Uses the most permissive
  // field defaults. This is the "no extra work" path the project promises: an
  // unknown agent that emits the canonical phases captures for free.
  generic: withDefaults({
    id: 'generic',
    label: 'Generic (stdin-JSON agent)',
    config: { dir: '.orunmila', file: 'agent-hooks.json' },
    events: {
      prompt: 'prompt',
      preTool: 'pre_tool',
      postTool: 'post_tool',
      stop: 'stop',
    },
    preToolMatcher: '*',
  }),
};

/**
 * N2b (D1a, AD11): the pass signal of the adapter a row names by its `agent`: 'hook', 'code', or null when the adapter
 * states none, the row names no adapter, or names one Orunmila does not know. Never getAdapter's Claude Code default.
 */
function passSignalOf(agentId) {
  if (typeof agentId !== 'string' || !Object.prototype.hasOwnProperty.call(REGISTRY, agentId)) return null;
  const signal = REGISTRY[agentId].passSignal;
  return signal === 'hook' || signal === 'code' ? signal : null;
}

function getAdapter(agentId) {
  const key = String(agentId || 'claude-code').toLowerCase();
  return Object.prototype.hasOwnProperty.call(REGISTRY, key) ? REGISTRY[key] : null; // DW: `constructor` is no agent
}

function listAgents() {
  return Object.values(REGISTRY).map((a) => ({ id: a.id, label: a.label }));
}

/**
 * F10 (Fable's round 3, item 3e): the agent a session's record names. Rows carry `agent` (never `agent_id`), and a
 * Sentinel row names the Sentinel (`fs-sentinel`), not the agent. So: the last of `events` (one session's rows) whose
 * `agent` is an adapter's id; else the session header's `agent.name` (the intake's log); else null.
 */
function agentOf(events, header = null) {
  const rows = Array.isArray(events) ? events : [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const a = rows[i] && rows[i].agent;
    if (typeof a === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, a)) return a;
  }
  // F13 (LD455): the header's name counts on the same terms as a row's: an adapter's id, never the Sentinel's or another.
  const named = header && header.agent && header.agent.name;
  return typeof named === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, named) ? named : null;
}

/** Resolve where `install` should write this agent's hook config. */
function configPath(adapter, { global, home, cwd, platform = process.platform, env = process.env }) {
  if (global && adapter.globalConfig) {
    if (platform === 'win32' && adapter.globalConfig.appData) {
      const roaming = env.APPDATA && path.isAbsolute(env.APPDATA) ? env.APPDATA : path.join(home, 'AppData', 'Roaming');
      return path.join(roaming, adapter.globalConfig.appData, adapter.globalConfig.file);
    }
    return path.join(home, adapter.globalConfig.dir, adapter.globalConfig.file);
  }
  // N3: an agent that takes its hooks from the user's file alone (Junie ignores a project's by default) is written there.
  const base = global || adapter.userConfig ? home : cwd;
  return path.join(base, adapter.config.dir, adapter.config.file);
}

/** DW (1.3.0): where an earlier version's global install wrote and the agent never read: uninstall clears it too. */
function earlierConfigPaths(adapter, { global, home, platform = process.platform }) {
  if (!global || platform !== 'win32' || !adapter.globalConfig || !adapter.globalConfig.appData) return [];
  return [path.join(home, adapter.globalConfig.dir, adapter.globalConfig.file)];
}

/** DW: an agent that goes by another name now: what to say when a user asks for the old one, or null. */
function renamedAgent(id) {
  return String(id || '').toLowerCase() === 'windsurf'
    ? "Windsurf is now Devin Desktop. Its local agent, Devin Local, runs the hooks of Devin's command-line tool (its docs, read 2026-12-23), so install it as Devin: orunmila install --agent devin. Not yet run on a real session. Its older agent, Cascade, has no adapter; orunmila watch-fs records its file changes."
    : null;
}

module.exports = {
  REGISTRY,
  getAdapter,
  listAgents,
  agentOf,
  earlierConfigPaths,
  renamedAgent,
  passSignalOf,
  configPath,
  defaultFields,
  defaultClassifyTool,
  withDefaults,
  LISTING_TOOLS,
  wholeNumber,
  readRange,
  patchPaths,
  anyPatchPaths,
  codexResponse,
  geminiResponse,
  editBefore,
  CLAUDE_PROMPT_SOURCES,
  CLAUDE_INTERRUPT_VALUES,
};
