// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/hook-event.js — what the recorder keeps of each Claude Code hook event (1.2.0, all 34 hooks, E2; LD438).
 * Loaded only by the recorder (src/capture/core.js, handleRecord), so no other hook loads it.
 *
 * The recorder writes one `hook_event` row per event, with these fields and no others: an event's names, ids, paths,
 * choices and counts are kept; text that carries content (a prompt, a message, a summary, an answer) is kept as its
 * length only (`<key>_chars`); an event it does not know keeps only its key names. Every kept string is then redacted by
 * the log writer, as every event is.
 *
 *   fieldsFor(event, payload)  -> { fields } or null (null: nothing is written, a MessageDisplay flush that is not final)
 *   SPECS                      event -> { keep: [...], chars: [...], more(payload) -> extra fields }
 */

const chars = (v) => (typeof v === 'string' ? v.length : null);
const count = (v) => (Array.isArray(v) ? v.length : null);

/** A tool call's target: its command, or the file it names. Never its content. */
function target(input) {
  const i = input && typeof input === 'object' ? input : {};
  if (typeof i.command === 'string') return { command: i.command };
  const p = i.file_path || i.path || i.notebook_path || i.filePath;
  return typeof p === 'string' ? { path: p } : {};
}

function hostOnly(url) {
  try {
    return new URL(String(url)).host || null;
  } catch {
    return null;
  }
}

/** F2 (Fable's D4): the MCP server a permission is for, by name and source, and how many suggestions came with it. */
function permission(p) {
  const out = target(p.tool_input);
  const s = p.mcp_server && typeof p.mcp_server === 'object' ? p.mcp_server : null;
  if (s && typeof s.name === 'string') out.mcp_server_name = s.name;
  if (s && typeof s.source === 'string') out.mcp_server_source = s.source;
  if (Array.isArray(p.permission_suggestions)) out.permission_suggestions = p.permission_suggestions.length;
  return out;
}
/** A flat object of plain values (a model switch's pricing), kept as it is; anything deeper is left out. */
const flat = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => x === null || ['string', 'number', 'boolean'].includes(typeof x));
const str = (v) => (typeof v === 'string' ? v : null);

const TOOL = { keep: ['tool_name', 'tool_use_id'], more: permission };
const TASK = { keep: ['task_id', 'teammate_name', 'team_name'], chars: ['task_subject', 'task_description'] };
const SWITCH = { keep: ['from_model', 'to_model', 'requested_model', 'source', 'context_tokens', 'prompt_cache_warm', 'cache_ttl', 'estimated_cache_write_usd', 'pricing'], more: (p) => (flat(p.pricing) ? { pricing: p.pricing } : {}) };

const SPECS = {
  SessionStart: { keep: ['source', 'model', 'agent_type', 'seconds_since_last_response', 'context_tokens', 'prompt_cache_likely_expired', 'estimated_cache_write_usd'], chars: ['session_title'] },
  Setup: { keep: ['trigger'] },
  UserPromptExpansion: { keep: ['expansion_type', 'command_name', 'command_source'], chars: ['command_args', 'prompt'] },
  PreSkillShellCommand: { keep: ['tool_name', 'tool_use_id', 'command_name', 'command_source', 'invoked_by'], more: (p) => target(p.tool_input) },
  PermissionRequest: TOOL,
  PermissionDenied: { keep: ['tool_name', 'tool_use_id', 'reason'], more: permission },
  PostToolBatch: {
    more: (p) => (Array.isArray(p.tool_calls)
      ? { tool_count: p.tool_calls.length, tool_calls: p.tool_calls.map((c) => ({ tool_name: str(c && c.tool_name), tool_use_id: str(c && c.tool_use_id) })) }
      : {}),
  },
  Notification: { keep: ['notification_type'], chars: ['message', 'title'] },
  MessageDisplay: {
    keep: ['message_id', 'index', 'final'],
    chars: ['delta'],
    more: (p) => (typeof p.turn_id === 'string' ? { claude_turn_id: p.turn_id } : {}),
  },
  SubagentStart: { keep: ['agent_id', 'agent_type'] },
  SubagentStop: {
    keep: ['stop_hook_active', 'agent_id', 'agent_type', 'agent_transcript_path'],
    chars: ['last_assistant_message'],
    more: (p) => {
      const out = {};
      if (count(p.background_tasks) !== null) out.background_tasks = count(p.background_tasks);
      if (count(p.session_crons) !== null) out.session_crons = count(p.session_crons);
      return out;
    },
  },
  TaskCreated: TASK,
  TaskCompleted: TASK,
  TeammateIdle: { keep: ['teammate_name', 'team_name'] },
  InstructionsLoaded: { keep: ['file_path', 'memory_type', 'load_reason', 'globs', 'trigger_file_path', 'parent_file_path'] },
  ConfigChange: { keep: ['source', 'file_path'] },
  CwdChanged: { keep: ['old_cwd', 'new_cwd'] },
  DirectoryAdded: { keep: ['directory', 'source'] },
  FileChanged: { keep: ['file_path', 'event'] },
  PreCompact: { keep: ['trigger'], chars: ['custom_instructions'] },
  PostCompact: { keep: ['trigger'], chars: ['compact_summary'] },
  PreModelSwitch: SWITCH,
  PostModelSwitch: SWITCH,
  Elicitation: {
    keep: ['mcp_server_name', 'mode', 'elicitation_id'],
    chars: ['message'],
    more: (p) => (p.url !== undefined && hostOnly(p.url) ? { url_host: hostOnly(p.url) } : {}),
  },
  ElicitationResult: {
    keep: ['mcp_server_name', 'elicitation_id', 'mode', 'action'],
    more: (p) => ('content' in p ? { has_content: p.content !== null && p.content !== undefined } : {}),
  },
  SessionEnd: { keep: ['reason'] },
};

/** A value kept as it is: a plain scalar, or a list of strings. Anything else (an object, a list of objects) is not. */
function plain(v) {
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) return true;
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function fieldsFor(event, payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  if (event === 'MessageDisplay' && p.final !== true) return null; // one row per message, at its final flush
  const spec = Object.prototype.hasOwnProperty.call(SPECS, event) ? SPECS[event] : null;
  if (!spec) return { fields: { unknown_event_keys: Object.keys(p).sort() } };
  const fields = {};
  for (const k of spec.keep || []) if (k in p && plain(p[k])) fields[k] = p[k];
  for (const k of spec.chars || []) if (chars(p[k]) !== null) fields[`${k}_chars`] = chars(p[k]);
  if (spec.more) Object.assign(fields, spec.more(p));
  return { fields };
}

module.exports = { fieldsFor, SPECS };
