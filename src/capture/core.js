// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * core.js — agent-agnostic capture engine.
 *
 * The four lifecycle handlers below contain ALL the capture logic that used to
 * live inside src/capture/claude-code/*.js. Each takes a parsed hook payload and
 * an agent adapter (from agents.js) and writes canonical events. The per-agent
 * hook scripts are now tiny: read stdin JSON, pick the adapter, call the matching
 * handler. Adding an agent never re-implements diffing, hashing, sidecars, turn
 * counting, or reconciliation — only the adapter's field/tool mapping changes.
 *
 * Same contract as before: every handler is observe-only and must never throw or
 * block the agent. Callers wrap in try/catch and always exit 0.
 */

const fs = require('fs');
const path = require('path');
const { append, readTurn, readSession, TYPES, dataDir } = require('../store/eventlog');
const { unifiedDiff } = require('../reconcile/difftool');
const { sha256 } = require('./fs-sentinel/hasher');
const { redactString } = require('../store/secrets');
const legacy = require('../store/legacy');
const { bumpTurn, writeTurnId, closeTurn, stopKey, isTurnOpen, closedEnding, closedStopKey, turnId, peekTurnId } = require('./turnstate');
const { reconcileAndPersist } = require('../reconcile');
const { renderTurn } = require('../render/terminal');
const { deriveVcsEvents } = require('./vcs-evidence');
const defaultTranscript = require('./transcript');
const { LISTING_TOOLS, readRange } = require('./agents'); // readRange: LD94, shared with the mark adapters (LD121)
const os = require('os');
const { readFileNow, writeFileNow, saysGone, goneNow } = require('../store/no-wait');

// OFF BY DEFAULT: ORUNMILA_EXACT_CAPTURE=1 records a failed command's real exit
// code and output (NF22) and how much of a file a read returned (LD94). Off,
// capture writes exactly what it wrote before.
function exactCapture() {
  return process.env.ORUNMILA_EXACT_CAPTURE === '1';
}

// --- shared fs helpers (moved verbatim from the claude-code hooks) ----------

function cacheSlot(sessionId, filePath) {
  return path.join(dataDir(), 'cache', sessionId || 'unknown', encodeURIComponent(filePath) + '.before');
}

function ensureCacheSlot(sessionId, filePath) {
  const dir = path.join(dataDir(), 'cache', sessionId || 'unknown');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return path.join(dir, encodeURIComponent(filePath) + '.before');
}

/**
 * UR (1.3.0): beside the snapshot's place, the note that the file was there before the edit and could not be read (no
 * permission, another program's lock): it is no empty file and no new one, so the event says its text before is unknown.
 */
const unreadNote = (slot) => slot.replace(/\.before$/, '.unread');

// Real file reads become provenance SOURCES: hash + size so lineage can say "B
// was written in a turn that read A (sha …)". Pattern reads carry no single hash.
function readProvenance(filePath) {
  try {
    const buf = readFileNow(filePath);
    return { hash: sha256(buf), bytes: buf.length };
  } catch {
    return { hash: null, bytes: null };
  }
}

// Full command output is kept verbatim in a local sidecar (never leaves the
// machine); only an excerpt + pointer go in the JSONL so the log stays small.
function writeOutputSidecar(sessionId, callId, full) {
  if (!full) return null;
  try {
    const dir = path.join(dataDir(), 'output', sessionId || 'unknown');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const slot = path.join(dir, (callId || `cmd-${Date.now()}`) + '.txt');
    writeFileNow(slot, redactString(full).text, { mode: 0o600 });
    return slot;
  } catch {
    return null;
  }
}

function hostOf(rawUrl) {
  if (!rawUrl) return null;
  try {
    return new URL(String(rawUrl)).host;
  } catch {
    return null; // a search query rather than a URL — keep the raw target instead
  }
}

// Failure detection is adapter-aware: ask the adapter for an exit code, then
// fall back to the universal hook-name/error signals.
function isFailure(payload, adapter, response) {
  const code = adapter.fields.exitCode(response || {});
  // AS2b: an adapter that reads a failure from its tool's response (Gemini CLI's tool_response.error) says so here.
  if (typeof adapter.fields.toolFailed === 'function' && adapter.fields.toolFailed(payload)) return true;
  const hookName = payload.hook_event_name || payload.event || '';
  if (/fail|error/i.test(String(hookName))) return true;
  if (payload.error) return true;
  if (code === null) return false;
  return code !== 0;
}

/**
 * W-D3 (2026-12-03): the payload's working folder as its real path (fs.realpathSync.native: macOS's /var link, a
 * Windows 8.3 short form and a drive letter's case come out as the standalone Sentinel's watch rows name them), or
 * its resolved path when it cannot be resolved; null when the host gives none. Never throws.
 */
function realCwd(payload, adapter) {
  try {
    const c = typeof adapter.fields.cwd === 'function' ? adapter.fields.cwd(payload) : null;
    if (!c) return null;
    try {
      return fs.realpathSync.native(c);
    } catch {
      return path.resolve(c);
    }
  } catch {
    return null;
  }
}

/**
 * AS1 (agent adapters round, 2026-12-07): every file a write tool touches. One tool call can touch several (Codex's
 * apply_patch adds, updates, deletes and moves files in one patch), so an adapter that names `filePaths` gives them all;
 * every other adapter gives its one `filePath`, so its events are as before. Never throws.
 */
function writePaths(adapter, input, payload) {
  try {
    if (typeof adapter.fields.filePaths === 'function') {
      const list = adapter.fields.filePaths(input, payload);
      return Array.isArray(list) ? list.filter((f) => typeof f === 'string' && f) : [];
    }
    const one = adapter.fields.filePath(input);
    return one ? [one] : [];
  } catch {
    return [];
  }
}

// --- lifecycle handlers -----------------------------------------------------

/**
 * prompt phase: a user message arrived. Bump the turn counter and log the
 * instruction so the task-extractor can later check the diff against what was
 * actually asked (not just against what the agent claims it did).
 */
function handlePrompt(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  // AS3: an agent whose only before-the-model event fires before every model call (Antigravity's PreInvocation) gives
  // the turn's ask each time; it is recorded once, while the turn it opened is still open. AS3b (Fable's check): only the
  // SAME ask is skipped; a different one while the turn is open is recorded, and stays with the turn it interrupted, as
  // any agent's mid-turn message does (turnstate.js bumpTurn).
  if (adapter.promptOncePerTurn && isTurnOpen(sessionId)) {
    // AS4b (Fable's check): compared as the log stores it, redacted, so an ask holding a secret still matches itself.
    const text = redactString(String(adapter.fields.prompt(payload) || '')).text;
    if (readTurn(sessionId, turnId(sessionId)).some((e) => e.type === TYPES.USER_PROMPT && e.text === text)) return;
  }
  const promptTurn = `t${bumpTurn(sessionId, { countPrompt: adapter.fields.promptFromHuman(payload) })}`;
  const event = {
    session_id: sessionId,
    turn_id: promptTurn,
    agent: adapter.id,
    type: TYPES.USER_PROMPT,
    text: adapter.fields.prompt(payload),
  };
  const cwd = realCwd(payload, adapter);
  if (cwd) event.cwd = cwd; // W-D3: absent when the host gives none, so its events are as before
  // H6 (1.2.0): who the host says sent the prompt; absent when it names no one, so older payloads' events are as before.
  const source = adapter.fields.promptSource(payload);
  if (source) event.prompt_source = source;
  append(event);
  const ends = adapter.fields.taskEnds(payload);
  if (ends.length) taskEnded(sessionId, promptTurn, ends);
}

/**
 * BG (1.3.0): the end of a command this session left running, as the host's own notice gives it: a command_run row of its
 * own (`background_end`), in the turn the notice opens, with the launch's command and call. Only for a launch the log
 * holds, and once. `wrote_since`: the first file the session's own tools wrote while it ran, so a pass is not read as
 * one of the files as they are now. The notice's output file is never opened: it is a path from a prompt.
 */
function taskEnded(sessionId, turn, ends) {
  const events = readSession(sessionId);
  for (const { call, status, code } of ends) {
    const own = (e) => e.type === TYPES.COMMAND_RUN && e.call_id === call;
    const at = events.findIndex((e) => own(e) && e.background === true);
    if (at === -1 || events.some((e) => own(e) && e.background_end === true)) continue;
    const launch = events[at];
    const row = {
      session_id: sessionId,
      turn_id: turn,
      agent: launch.agent,
      source: 'hook',
      failed: status === 'fail',
      call_id: call,
      ...(launch.sub_agent_id ? { sub_agent_id: launch.sub_agent_id, sub_agent_type: launch.sub_agent_type } : {}),
      type: TYPES.COMMAND_RUN,
      command: launch.command,
      exit_code: code,
      stdout_excerpt: '',
      output_path: null,
      ...(launch.tool_name ? { tool_name: launch.tool_name } : {}),
      background_end: true,
    };
    if (status === 'stopped') row.interrupted = true;
    if (launch.sandbox_blocked === true) row.sandbox_blocked = true;
    const wrote = events.slice(at + 1).find((e) => e.type === TYPES.FILE_WRITE && e.source === 'hook' && e.failed !== true && e.path);
    if (wrote) row.wrote_since = wrote.path;
    append(row);
  }
}

/**
 * preTool phase: before a write happens, snapshot the file's current content so
 * postTool can compute a real before/after diff. No-op for non-write tools.
 */
function handlePreTool(payload, adapter) {
  const toolName = adapter.fields.toolName(payload);
  const input = adapter.fields.toolInput(payload);
  const sessionId = adapter.fields.sessionId(payload);
  if (adapter.classifyTool(toolName, input) !== 'write') return;
  for (const filePath of writePaths(adapter, input, payload)) {
    let before;
    try {
      before = readFileNow(filePath, 'utf8');
    } catch (e) {
      before = saysGone(e) ? '' : null; // file doesn't exist yet — a legit "before" state too; UR: refused is not
    }
    try {
      if (before === null) {
        const slot = ensureCacheSlot(sessionId, filePath);
        fs.rmSync(slot, { force: true }); // an older edit's, if its end never came
        writeFileNow(unreadNote(slot), '', { mode: 0o600 });
        continue;
      }
      // Redacted before it touches disk: the snapshot is a copy of the file, so
      // it would otherwise keep every secret the file holds until postTool runs.
      writeFileNow(ensureCacheSlot(sessionId, filePath), redactString(before).text, { mode: 0o600 });
    } catch {
      /* cache failure must never block the agent's tool call */
    }
  }
}

/**
 * postTool phase: the main capture point, what the hooks record. Classifies the tool via
 * the adapter and writes the matching canonical event (write/read/command/
 * network/tool). Fires for both success and failure tool results.
 */
function handlePostTool(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  const turn = writeTurnId(sessionId);
  const toolName = adapter.fields.toolName(payload);
  const input = adapter.fields.toolInput(payload);
  const response = adapter.fields.toolResponse(payload);
  const callId = adapter.fields.callId(payload);
  const failed = isFailure(payload, adapter, response);
  const kind = adapter.classifyTool(toolName, input);

  const base = { session_id: sessionId, turn_id: turn, agent: adapter.id, source: 'hook', failed, call_id: callId };
  // Attribute the touch to a sub-agent when the hook fired inside one. Absent on
  // the main thread, so main-thread events stay byte-for-byte as before — only a
  // sub-agent's tool calls carry these, letting the glove show who did what.
  const subAgentId = adapter.fields.subAgentId(payload);
  if (subAgentId) {
    base.sub_agent_id = subAgentId;
    base.sub_agent_type = adapter.fields.subAgentType(payload);
  }

  // One file_write per file the tool touched (AS1: writePaths), each diffed against its own snapshot.
  const writeEvent = (filePath) => {
    let before;
    try {
      before = readFileNow(cacheSlot(sessionId, filePath), 'utf8');
    } catch {
      before = null;
    }
    let after;
    let refused = null; // UR: why its text after could not be read, when it is there
    try {
      after = readFileNow(filePath, 'utf8');
    } catch (e) {
      after = ''; // file was deleted as part of this action
      if (!saysGone(e)) refused = e.code || 'an error';
    }
    // AS3: no snapshot, and an adapter that can tell the before-state from the edit itself (Antigravity, which has no
    // pre-tool hook Orunmila may take): that; otherwise '', as before. AS3b (Fable's check): never for a failed call,
    // whose edit may not have happened, so rebuilding from it would show a change that was never made.
    if (before === null && !failed && typeof adapter.fields.beforeFromInput === 'function') {
      try {
        before = adapter.fields.beforeFromInput(input, after);
      } catch {
        before = null;
      }
    }
    // AS3b: an agent with no pre-tool snapshot whose before-state cannot be told (a write_file, a deletion, a Replacement
    // found more than once, a failed call) has the event say so; its diff is against '' and shows the whole file, except
    // a failed call's, which shows no change (AS4b, below).
    // UR: so has one whose file the snapshot was refused.
    const beforeUnknown = typeof before !== 'string' && (Boolean(adapter.noPreTool) || !goneNow(unreadNote(cacheSlot(sessionId, filePath))));
    // AS4b (Fable's check): a failed call whose before-state is unknown shows no change at all, not the whole file as
    // added: nothing says it changed anything.
    if (beforeUnknown && failed) before = after;
    if (typeof before !== 'string') before = '';
    // Both sides are redacted before diffing. The snapshot already was, so a
    // raw `after` would show every untouched secret line as changed; and the
    // diff tool copies both sides to temp files. The kinds go on the event
    // because append() can no longer find them in an already-redacted diff.
    const b = redactString(before);
    const a = redactString(after);
    const event = Object.assign({}, base, {
      type: TYPES.FILE_WRITE,
      path: filePath,
      diff: refused === null ? unifiedDiff(b.text, a.text, filePath) : `${filePath}: it is there and could not be read (${refused}) after this edit, so what changed in it is not known.`,
    });
    if (refused !== null) event.text_unread = true; // UR: its diff is these words, never the file shown as emptied
    const kinds = [...new Set(b.kinds.concat(a.kinds))];
    if (kinds.length) event.redactions = kinds;
    if (beforeUnknown) event.before_unknown = true;
    const cwd = realCwd(payload, adapter);
    if (cwd) event.cwd = cwd; // W-D3
    append(event);
    try {
      fs.rmSync(cacheSlot(sessionId, filePath), { force: true });
      fs.rmSync(unreadNote(cacheSlot(sessionId, filePath)), { force: true });
    } catch {
      /* best effort */
    }
  };

  if (kind === 'write') {
    const paths = writePaths(adapter, input, payload);
    for (const filePath of paths) writeEvent(filePath);
    // AS1b: an adapter that names a write's files, and names none here (Codex: a patch on a remote target, whose files
    // are not this machine's to read), still has the call recorded, as a tool call: never dropped in silence.
    if (!paths.length && typeof adapter.fields.filePaths === 'function') append(Object.assign({}, base, { type: TYPES.TOOL_CALL, tool_name: toolName, input }));
  } else if (kind === 'read' || kind === 'pattern_read') {
    const exact = exactCapture();
    const listing = exact && kind === 'read' && LISTING_TOOLS.test(String(toolName));
    const filePath = adapter.fields.filePath(input) || adapter.fields.pattern(input) || null;
    const prov = kind === 'read' && !listing && adapter.fields.filePath(input)
      ? readProvenance(adapter.fields.filePath(input))
      : { hash: null, bytes: null };
    const event = Object.assign({}, base, {
      type: TYPES.FILE_READ,
      path: filePath,
      hash: prov.hash,
      bytes: prov.bytes,
      // Whether the agent READ the file or merely PATTERN-MATCHED it. Both have
      // always been recorded as file_read, and the pattern_read classification
      // was computed here and then thrown away — so nothing downstream could
      // tell "I read debit.ts" from "I grepped for debit". They are not the same
      // evidence: a pattern match proves a string occurs, a read shows what the
      // code does. Additive and backwards-compatible; events captured before
      // this field simply lack it, and readers fall back to the hash proxy.
      read_kind: kind === 'pattern_read' ? 'pattern' : 'full',
    });
    if (listing) {
      event.read_kind = 'listing';
    } else if (exact && kind === 'read') {
      const r = readRange(input, adapter.fields.readExtent(response));
      if (r) {
        event.read_kind = r.kind;
        event.read_range = r.range;
      }
    }
    append(event);
  } else if (kind === 'command') {
    let full = adapter.fields.stdout(response) + (adapter.fields.stderr(response) ? '\n' + adapter.fields.stderr(response) : '');
    // Exit code from the response if present; otherwise, if the payload itself
    // signalled failure (top-level error / a failure hook), record a non-zero
    // exit rather than null — a known failure shouldn't read as "unknown".
    // With ORUNMILA_EXACT_CAPTURE=1, a host that states the code in its failure
    // payload gives that code, or null when it states none, and its output
    // (NF22): no code is invented.
    const code = adapter.fields.exitCode(response);
    // AS3b (Fable's check): an adapter marked `exitNeverInvented` keeps an unstated code null even on a failure; the
    // event's `failed` still says it failed, which is what the reconciler and the facts line read (provenance.js,
    // facts.js status).
    let exitCode = code === null && failed && !adapter.exitNeverInvented ? 1 : code;
    if (code === null && failed && exactCapture()) {
      const stated = adapter.fields.failureExit(payload);
      if (stated) {
        exitCode = stated.code;
        if (!full) full = String(stated.output || '');
      }
    }
    // 1.5 (D2b, LD513): the agent's sandbox blocked something while the command ran (Claude Code names each block in a
    // <sandbox_violations> list, in stderr when the exit was masked, at the end of `error` when it was not). The run
    // is never a pass, whatever it exited. The failure route keeps no output unless exact capture is on, so the
    // block's own lines are kept there, as the reason a reader can see.
    const sandboxBlocks = adapter.fields.sandboxViolations(payload);
    if (sandboxBlocks.length && !full) full = ['<sandbox_violations>', ...sandboxBlocks, '</sandbox_violations>'].join('\n');
    // Redact the whole output before anything cuts it. Cutting first would
    // split a complete key at the 2000-char mark, and a key with no END line
    // can only be removed by guessing where it stops.
    const clean = redactString(full);
    const outputPath = full.length > 2000 ? writeOutputSidecar(sessionId, callId, full) : null;
    const command = adapter.fields.command(input);
    const run = Object.assign({}, base, {
      type: TYPES.COMMAND_RUN,
      command,
      exit_code: exitCode,
      stdout_excerpt: clean.text.slice(0, 2000),
      output_path: outputPath,
    });
    // H4a (1.2.0): a PowerShell call says so, since a reader would otherwise take a command for Bash (events-v0 does);
    // every other row is as it was.
    if (/^powershell$/i.test(String(toolName))) run.tool_name = toolName;
    // 1.5: only on a blocked run, so every other row is as it was.
    if (sandboxBlocks.length) run.sandbox_blocked = true;
    // BG (1.3.0): left running, or cut short: it has not passed. Only then, so every other row is as it was.
    if (!failed && adapter.fields.leftRunning(input, response)) run.background = true;
    else if (!failed && response && response.interrupted === true) run.interrupted = true;
    // append() cannot find these kinds again in already-redacted text.
    if (clean.kinds.length) run.redactions = clean.kinds;
    append(run);
    // A gh/git command's output is durable VCS/CI evidence (merge state, check
    // conclusions, HEAD). Derive typed events from the FULL output so merge and
    // CI state become first-class receipts, not lossy transcript prose. Only on
    // success — a failed command asserts nothing about the world.
    if (!failed) {
      for (const ev of deriveVcsEvents(command, full)) {
        append(Object.assign({}, base, ev));
      }
    }
  } else if (kind === 'network') {
    const target = adapter.fields.url(input);
    append(Object.assign({}, base, {
      type: TYPES.NETWORK_CALL,
      channel: 'network',
      tool_name: toolName,
      host: hostOf(target),
      target: String(target || ''),
    }));
  } else {
    // Generic catch-all — MCP tools, plan tools, anything the agent ships next.
    // Better to log loosely than drop silently.
    const event = {
      type: TYPES.TOOL_CALL,
      tool_name: toolName,
      input,
    };

    // A tool's RESULT is where its evidence lives. A claim answered by an MCP
    // database query has its proof in the returned rows, and recording only the
    // tool name and its input means that claim reads as unevidenced downstream.
    //
    // OFF BY DEFAULT, AND DELIBERATELY SO. events.jsonl is plaintext and
    // unencrypted on disk; since 0.2.2 known secret formats are redacted before
    // it is written, but personal data and unknown formats are not. Tool results
    // are exactly the payloads most likely to carry other
    // people's personal data and live credentials — database rows, user records,
    // a platform's variable listing. Turning this on converts the event log into
    // a store of that data. That is a decision for the person whose machine it
    // is, made knowingly, not a default someone discovers after the fact.
    //
    // Enable with ORUNMILA_CAPTURE_TOOL_RESULTS=1, and read SECURITY.md first.
    if (process.env.ORUNMILA_CAPTURE_TOOL_RESULTS === '1') {
      let text;
      try {
        text = typeof response === 'string' ? response : JSON.stringify(response);
      } catch {
        text = ''; // circular or un-serialisable result — the tool call still counts
      }
      // Bounded hard: enough to name what came back, never a bulk dump. Redacted
      // whole before the cut, for the same reason as command output.
      const clean = redactString(String(text || ''));
      event.result_excerpt = clean.text.slice(0, 2000);
      event.result_bytes = String(text || '').length;
      if (clean.kinds.length) event.redactions = clean.kinds;
    }

    append(Object.assign({}, base, event));
  }
}

/**
 * W5 (fix round 3, R3-D23), OFF BY DEFAULT: with ORUNMILA_TURN_BLOCKS=1 the claim names what the transcript holds of
 * the turn besides its text (`turn_blocks`: thinking blocks, those with text, tool calls, tool results, calls with no
 * result yet; `read_at: 'stop'`, since at the Stop hook the transcript can still lag the turn, N10, so each count is a
 * floor). With ORUNMILA_KEEP_THINKING=1 the counts too, and the thinking text, redacted whole, kept beside the log in the
 * session's owner-only output folder (`thinking_path` names the file); never in the log itself. Off, the claim is as
 * before and the transcript is not read here. Off because both read the whole transcript at every Stop (Claude Code's
 * Stop never reads it otherwise), and thinking text can hold what tool results hold (SECURITY.md).
 */
function turnBlocksOnto(claim, sessionId, turn, transcriptPath, transcript) {
  const keep = process.env.ORUNMILA_KEEP_THINKING === '1';
  if (!keep && process.env.ORUNMILA_TURN_BLOCKS !== '1') return;
  try {
    const read = typeof transcript.turnBlocks === 'function' ? transcript.turnBlocks : defaultTranscript.turnBlocks;
    const b = read(transcriptPath);
    if (!b) return;
    claim.turn_blocks = { thinking: b.thinking, thinking_with_text: b.thinking_with_text, tool_uses: b.tool_uses, tool_results: b.tool_results, without_result: b.without_result.length, read_at: 'stop' };
    if (keep && b.thinking_texts.length) {
      const dir = path.join(dataDir(), 'output', sessionId || 'unknown');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const slot = path.join(dir, `thinking-${encodeURIComponent(turn)}.txt`);
      writeFileNow(slot, redactString(b.thinking_texts.join('\n\n---\n\n')).text + '\n', { mode: 0o600 });
      claim.thinking_path = slot;
    }
  } catch {
    /* observe-only: the claim is still written without them */
  }
}

/**
 * stop phase: the turn is finished, so the agent's claim text exists for the
 * first time. Log the claim, backfill the prompt if the prompt hook never fired,
 * mark the turn end, reconcile, and return the rendered report for the caller to
 * print (so the user sees it in their terminal immediately).
 */
function handleStop(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  // N2b (Fable's check of N2): an agent that may fire two endings for one stop (Qoder's Stop and StopFailure) has the
  // second skipped when nothing came between them: the turn is closed once. FV (Fable's check of N2b): only an ending
  // of the other kind is skipped (a Stop after the StopFailure that closed the turn, or the reverse), whatever its text,
  // so a second Stop, or a second StopFailure with its own error, is still recorded, as its own turn.
  const endingKind = (p) => (adapter.fields.turnEnding(p) ? 'failure' : 'stop');
  const closedBy = adapter.repeatEndingOnce ? closedEnding(sessionId) : null;
  if (closedBy && closedBy !== 'paired' && closedBy !== endingKind(payload)) {
    // FV2: the pair is complete; a further ending, of either kind, is its own (before, every later one of this kind was skipped).
    closeTurn(sessionId, { stop: closedStopKey(sessionId), ending: 'paired' });
    return null;
  }
  const turn = writeTurnId(sessionId);
  const transcriptPath = adapter.fields.transcriptPath(payload);
  const transcript = adapter.transcript || defaultTranscript;

  // NF23: the claim mark has the gate's N10 flaw unless it reads the same text.
  // An agent whose Stop payload carries the final text never has its claim
  // taken from the transcript, which can still end on an earlier block of the
  // turn; with no string value in any of those fields the mark records none and
  // says it is unconfirmed (an empty final message is recorded '', unmarked).
  const claim = { session_id: sessionId, turn_id: turn, agent: adapter.id, type: TYPES.TURN_CLAIM };
  // H1, H2 (1.2.0): a turn that ended by an interrupt or an API error, not an ordinary stop; null otherwise.
  const ending = adapter.fields.turnEnding(payload);
  if (ending && ending.claimFromTranscript) {
    // The payload carries no final text: the claim is the turn's own last text in the transcript, never an earlier
    // turn's, and unconfirmed, since the transcript can still lag the turn (N10). None in the turn: ''.
    const read = typeof transcript.turnAssistantText === 'function' ? transcript.turnAssistantText : defaultTranscript.turnAssistantText;
    const text = read(transcriptPath);
    claim.text = typeof text === 'string' ? text : '';
    claim.claim_unconfirmed = true;
    claim.claim_source = 'transcript';
  } else if (adapter.stopCarriesFinalText) {
    const finalText = adapter.fields.finalText(payload);
    claim.text = finalText === null ? '' : finalText;
    if (finalText === null) claim.claim_unconfirmed = true;
  } else {
    claim.text = payload.claim || payload.response || transcript.lastAssistantText(transcriptPath);
    // AS3: an agent that documents no final text in any payload (Antigravity): the transcript's text cannot be confirmed
    // as this turn's (N10), so the claim says so. Other adapters' claims are as before.
    if (adapter.transcriptClaimUnconfirmed) {
      if (typeof claim.text !== 'string') claim.text = '';
      claim.claim_unconfirmed = true;
      claim.claim_source = 'transcript';
    }
  }
  turnBlocksOnto(claim, sessionId, turn, transcriptPath, transcript);
  append(claim);

  const existingPrompt = readTurn(sessionId, turn).find((e) => e.type === TYPES.USER_PROMPT);
  if (!existingPrompt) {
    append({
      session_id: sessionId,
      turn_id: turn,
      agent: adapter.id,
      type: TYPES.USER_PROMPT,
      // AS2b: an adapter whose stop payload carries the turn's ask (Gemini CLI's AfterAgent `prompt`) gives it here.
      text: (typeof adapter.fields.stopPrompt === 'function' && adapter.fields.stopPrompt(payload)) || transcript.lastUserText(transcriptPath),
    });
  }

  append(Object.assign({ session_id: sessionId, turn_id: turn, agent: adapter.id, type: TYPES.TURN_END }, ending ? ending.fields : {}));

  let report = reconcileAndPersist(sessionId, turn);
  // CPY (1.3.0): a copy whose original stays where it is: both files are read now, and the turn judged with them.
  if (report.claims.some((c) => c.causeHints.includes('original-not-compared'))) {
    try {
      const kept = require('./originals').keepOriginals({ report, events: readTurn(sessionId, turn), cwd: realCwd(payload, adapter), base: { session_id: sessionId, turn_id: turn, agent: adapter.id } });
      if (kept) report = reconcileAndPersist(sessionId, turn);
    } catch {
      /* observe-only: the report stands, and says the original was not compared */
    }
  }

  // Mark the turn finished WITHOUT advancing the counter. The law gate is a
  // second Stop hook, run before or after this one (NF62), and it resolves its
  // turn by reading this state and the Stop's key. An eager bump here would hand
  // it a brand-new empty turn, and it would judge nothing while appearing to
  // work. The counter moves on the next write instead, so a continuation with no
  // user prompt still gets a turn of its own rather than folding into this one.
  closeTurn(sessionId, { stop: stopKey(adapter.fields.finalText(payload)), ending: adapter.repeatEndingOnce ? endingKind(payload) : null });

  return renderTurn(report);
}

/**
 * sessionEnd phase (CU1, an agent whose adapter names it): the session is over. A turn that is still open, because no
 * stop hook fired (Cursor's print mode fires none), is closed here, its claim the transcript's last assistant text,
 * or none and unconfirmed. A turn a stop already closed, or a session with no record, gets nothing.
 */
function handleSessionEnd(payload, adapter) {
  const sessionId = adapter.fields.sessionId(payload);
  if (!isTurnOpen(sessionId) || !readTurn(sessionId, turnId(sessionId)).length) return null;
  const transcript = adapter.transcript || defaultTranscript;
  const text = transcript.lastAssistantText(adapter.fields.transcriptPath(payload));
  const p = Object.assign({}, payload);
  delete p.text;
  if (text) p.text = text;
  return handleStop(p, adapter);
}

/**
 * record phase (E2, 1.2.0; LD438): any of the 26 Claude Code events the recorder is wired to. One `hook_event` row with
 * the event's kept fields (src/capture/hook-event.js), loaded here only, so no other hook loads it. Observe-only and
 * installed async: it prints nothing, decides nothing, and never moves the turn counter (peekTurnId reads only).
 */
function handleRecord(payload, adapter) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const hook = typeof p.hook_event_name === 'string' ? p.hook_event_name : null;
  const kept = require('./hook-event').fieldsFor(hook, p);
  if (!kept) return null;
  const sessionId = adapter.fields.sessionId(p);
  const row = { session_id: sessionId, agent: adapter.id, source: 'hook', type: TYPES.HOOK_EVENT, hook, at_turn: peekTurnId(sessionId) };
  if (typeof p.prompt_id === 'string') row.prompt_id = p.prompt_id;
  if (typeof p.permission_mode === 'string') row.permission_mode = p.permission_mode;
  // F2 (Fable's D4): which subagent, as a tool row says it (never a top-level agent_id, which names the agent itself),
  // and the working folder, as W-D3 gives it.
  if (typeof p.agent_id === 'string' && p.agent_id) {
    row.sub_agent_id = p.agent_id;
    if (typeof p.agent_type === 'string') row.sub_agent_type = p.agent_type;
  }
  const cwd = realCwd(p, adapter);
  if (cwd) row.cwd = cwd;
  row.fields = kept.fields;
  append(row);
  return null;
}

// --- generic stdin runner ---------------------------------------------------
// Each per-agent hook script is one line: `runHook('postTool', adapter)`. This
// reads stdin, parses JSON, dispatches to the handler, and ALWAYS exits 0. The
// stop handler's rendered report is written to the last-turn file and stdout.

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function lastTurnReportPath() {
  return path.join(dataDir(), 'last-turn-report.txt');
}

/**
 * N3 (agent adapters round, 2026-12-07): an agent whose tool and stop payloads name no session (Junie: its docs' tool
 * examples carry no session_id, and its Stop "contains only" three fields; its prompt's does) has the session carried
 * from its prompt. The prompt hook keeps its session_id under the payload's folders (project_path and cwd, as real paths)
 * and as the agent's last; a later payload with none takes the one kept for the hook's own working folder, else the last.
 * A payload that names its session keeps it. Two sessions of one such agent in one folder at once cannot be told apart:
 * the later prompt's session takes both's tools. Kept in carried/<agent>.json in Orunmila's home. Never throws.
 */
function carrySession(phase, payload, adapter) {
  if (!adapter || !adapter.carrySession || !payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  try {
    const file = path.join(dataDir(), 'carried', `${adapter.id}.json`);
    let kept = {};
    try {
      kept = JSON.parse(readFileNow(file, 'utf8')) || {};
    } catch {
      kept = {};
    }
    const folders = kept.folders && typeof kept.folders === 'object' && !Array.isArray(kept.folders) ? kept.folders : {};
    const real = (d) => {
      try {
        return fs.realpathSync.native(d);
      } catch {
        return path.resolve(d);
      }
    };
    const given = typeof payload.session_id === 'string' && payload.session_id ? payload.session_id : null;
    if (given) {
      if (phase !== 'prompt') return;
      for (const d of [payload.project_path, payload.cwd]) {
        if (typeof d !== 'string' || !d) continue;
        const k = real(d);
        delete folders[k]; // re-added last, so the oldest folders are the first dropped
        folders[k] = given;
      }
      const names = Object.keys(folders);
      for (const k of names.slice(0, Math.max(0, names.length - 200))) delete folders[k];
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ last: given, folders }), { mode: 0o600 });
      fs.renameSync(tmp, file);
      return;
    }
    const sid = folders[real(process.cwd())] || kept.last;
    if (typeof sid === 'string' && sid) payload.session_id = sid;
  } catch {
    /* observe-only: with nothing carried, the session reads as before */
  }
}

/**
 * N5 (agent adapters round, 2026-12-07): an agent that reads another agent's hook files runs Orunmila's hooks for that
 * agent too (Devin reads .claude/settings.json by default). Where it also has Orunmila's own hooks, the other agent's
 * hook steps aside, so the turn is recorded once, by its own adapter. Told by the variable the agent sets in every hook,
 * naming its project folder (an adapter's senderEnv: Devin's DEVIN_PROJECT_DIR), and by that agent's hooks file, in
 * that folder or the user's own, holding a hook that runs Orunmila's connector for it. Never throws: on doubt, it records.
 * FV (Fable's check of N4-N6): only a hook of an agent whose files the other is documented to run steps aside (its
 * readsHooksOf: Devin runs Claude Code's, Grok Build Claude Code's and Cursor's), and only when the variable names a
 * folder that exists and the hook runs in it or below it. Before, a variable set to anything, with that agent's hooks
 * installed globally, made every hook of every other agent step aside, wherever it ran. Still stepping aside wrongly: a
 * session of the agent itself started from the other's shell in that folder, if that shell carries the variable (Devin
 * states it for hooks only).
 */
function connectorFor(text, id) {
  let found = false;
  const walk = (v) => {
    if (found || !v || typeof v !== 'object') return;
    if (typeof v.command === 'string') {
      const words = v.command.split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ''));
      const at = words.findIndex((w) => path.basename(w) === 'connector.js');
      if (at >= 0 && words[at + 1] === id) found = true;
    }
    for (const k of Object.keys(v)) walk(v[k]);
  };
  try {
    walk(JSON.parse(text));
  } catch {
    return false;
  }
  return found;
}
function stepsAside(adapter) {
  if (!adapter) return false;
  try {
    const { REGISTRY, configPath } = require('./agents');
    let here = null;
    for (const other of Object.values(REGISTRY)) {
      // An agent's own hooks always record: no agent names itself in readsHooksOf.
      if (!other.senderEnv || !Array.isArray(other.readsHooksOf) || !other.readsHooksOf.includes(adapter.id)) continue;
      const named = process.env[other.senderEnv];
      // FV2: a relative name ('.', '..') or the root names no project folder (Devin's and Grok Build's are absolute).
      // OWE2 (LD487): the root is found after the name is resolved to a real path, so '//', '/.', '/..', a project
      // followed by enough '..', or a link to the root names no project either.
      if (!named || !path.isAbsolute(named)) continue;
      let dir;
      try {
        dir = fs.realpathSync.native(named); // a real path, as the hook's own folder is read
      } catch {
        continue; // a folder that does not exist names no project
      }
      if (path.dirname(dir) === dir) continue;
      if (here === null) here = fs.realpathSync.native(process.cwd());
      const rel = path.relative(dir, here);
      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue; // the hook runs elsewhere
      const files = [configPath(other, { global: false, home: os.homedir(), cwd: dir })];
      if (other.globalConfig) files.push(configPath(other, { global: true, home: os.homedir(), cwd: dir }));
      for (const f of files) {
        let text;
        try {
          text = readFileNow(f, 'utf8');
        } catch {
          continue;
        }
        if (connectorFor(text, other.id)) return true;
      }
    }
  } catch {
    /* on any doubt, record */
  }
  return false;
}

const HANDLERS = {
  prompt: handlePrompt,
  preTool: handlePreTool,
  postTool: handlePostTool,
  stop: handleStop,
  sessionEnd: handleSessionEnd,
  record: handleRecord,
};

// R3e-2 (CI on macOS, run 47121080354): end only once stdout has taken what was written. On macOS a pipe takes stdout
// asynchronously, and process.exit drops what it has not taken: a long answer reached its reader cut short (not JSON, so
// no block, no follow-up, no ask at all). An empty write's callback runs after every write before it; a reader that never
// reads still ends the hook after 5 s, and one that closed its end at once.
function exitAfterOutput(code) {
  if (!process.stdout.writableLength) process.exit(code);
  setTimeout(() => process.exit(code), 5000).unref();
  process.stdout.on('error', () => process.exit(code)); // a reader that closed its end: nothing more to wait for
  process.stdout.write('', () => process.exit(code));
}

function runHook(phase, adapter) {
  if (stepsAside(adapter)) {
    exitAfterOutput(0); // N5: the agent running this hook records the turn through its own
    return;
  }
  const raw = readStdin();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    // Never block the agent over a parse hiccup. AS3b (Fable's check): an agent that requires an answer (Antigravity's
    // Stop) still gets the one that decides nothing.
    if (adapter && adapter.answers && typeof adapter.answers[phase] === 'string') {
      process.stdout.write(adapter.answers[phase] + '\n');
      exitAfterOutput(0);
      return;
    }
    process.exit(0);
  }
  try {
    carrySession(phase, payload, adapter); // N3: a no-op for every adapter but one that names `carrySession`
    const handler = HANDLERS[phase];
    const out = handler(payload, adapter);
    // 0.2.2: a log written by an older version may hold unredacted secrets.
    // Hooks cannot ask, so tell the user once per session. Claude Code shows
    // a hook's JSON `systemMessage` to the user without blocking or feeding
    // it to the agent; other agents read hook stdout differently (Cursor
    // treats some of it as a decision), so they get the warning from
    // `orunmila status` only.
    if (phase === 'prompt' && adapter.id === 'claude-code') {
      const answer = {};
      if (legacy.isLegacy(dataDir()) && legacy.firstWarningForSession(dataDir(), adapter.fields.sessionId(payload))) answer.systemMessage = legacy.WARNING;
      // MR1b1 (LD339): with ORUNMILA_CLAIMS_BLOCK=1, the agent is asked for the claims block (brief line 443), as context
      // Claude Code gives it with the prompt. The block's module loads only with the switch on (hook reach unchanged).
      if (process.env.ORUNMILA_CLAIMS_BLOCK === '1') answer.hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: require('../reconcile/claims-block').ASK };
      if (Object.keys(answer).length) process.stdout.write(JSON.stringify(answer) + '\n');
    }
    if ((phase === 'stop' || phase === 'sessionEnd') && typeof out === 'string') {
      try {
        writeFileNow(lastTurnReportPath(), out + '\n', { mode: 0o600 });
      } catch {
        /* best effort */
      }
      // H1, H2: an interrupt's and an API error's report goes to the file only. Claude Code ignores StopFailure's output,
      // and its hooks reference does not describe Interrupt's, so nothing is printed where it could be misread.
      // AD4 (agent adapters round, 2026-12-07): an adapter marked `silent` prints nothing at all, since its agent reads a
      // hook's stdout as a decision, as context for the model, or as invalid (Codex calls plain text on Stop invalid).
      if (!adapter.silent && !(phase === 'stop' && adapter.fields.turnEnding(payload))) process.stdout.write(out + '\n');
    }
  } catch {
    /* observe-only: a capture error must never surface to the agent */
  }
  // AS3: an agent that reads every hook's stdout as JSON (Antigravity) gets the answer its docs give for deciding nothing,
  // whatever capture did: {} where nothing is asked, {"decision":"allow"} where its Stop requires a decision.
  if (adapter && adapter.answers && typeof adapter.answers[phase] === 'string') process.stdout.write(adapter.answers[phase] + '\n');
  exitAfterOutput(0);
}

module.exports = {
  handlePrompt,
  handlePreTool,
  handlePostTool,
  handleStop,
  handleSessionEnd,
  handleRecord,
  runHook,
  // exported for tests / reuse
  cacheSlot,
  readProvenance,
  writeOutputSidecar,
  hostOf,
  isFailure,
  carrySession,
  stepsAside,
};
