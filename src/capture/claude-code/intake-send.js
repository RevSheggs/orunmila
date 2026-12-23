#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * intake-send.js — Claude Code's hooks to the intake (Phase 1 slice B2, LD122,
 * LD133; design D-I 4.2(b)). Registered by `orunmila install --intake` for every
 * event the intake's router reads and every tool, beside today's capture hooks.
 *
 * Reads the hook payload from stdin and writes one line,
 * {"op":"payload","payload":...}, to <home>/intake/intake.sock (home:
 * ORUNMILA_HOME, else ~/.orunmila). Then it exits 0. It never blocks the agent
 * (test 85): with no intake, nothing is sent and the session has no record, as
 * the docs say; a listener that never takes the line is cut at DEADLINE_MS. It
 * prints nothing, because Claude Code adds some hooks' stdout to the agent's
 * context, with one exception (D12 c, LD523): a SessionStart it could not hand
 * over prints one JSON line whose systemMessage, which Claude Code shows to the
 * user, says the recorder is not taking this session and how to start it (#13:
 * with no intake, and a home the starter did not use, it names that home and
 * the one the hooks use). A payload that is not JSON is sent as a string, and the intake
 * records it in its error log (LD132).
 *
 * NL1 (step 1.2 of the 2026-12-16 plan, no silent loss: while the intake was
 * stalled, the cut-off above dropped payloads with no trace): a line it could
 * not hand over whole (no intake, an error, or the deadline before the line
 * left this process) leaves a note in <home>/intake/spool: one small file
 * naming the session, the event, the tool and its call id, the time, the size
 * and why. Never the payload, which can hold a file's text or a secret. At most
 * SPOOL_MAX notes; past that, one `full` file says more were lost. Nothing is
 * made where Orunmila's home does not exist. The intake names each note in a
 * gap in that session's log (src/opon/intake/spool.js). A line that left this
 * process is the intake's to read: if it stops first, its next start says so.
 *
 * Node's own modules only: this file must load no other repo file (LD122), so
 * it stays apart from the hook-loaded set that scripts/hook-reach.js guards.
 */

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DEADLINE_MS = 1000;
const SPOOL_MAX = 1000; // NL1: keep in step with src/opon/intake/spool.js (this file loads no repo file)

/**
 * W2a (LD298), W4b (LD343): the intake's address, by server.js sockFor's rule (this file loads no other repo file,
 * LD122): on Windows the pipe name the running intake published in <home>/intake/address, else the home's name.
 */
function sockPath(home, platform = process.platform) {
  if (platform !== 'win32') return path.join(home, 'intake', 'intake.sock');
  const base = `\\\\?\\pipe\\orunmila-intake-${crypto.createHash('sha256').update(path.resolve(home)).digest('hex').slice(0, 16)}`;
  try {
    const a = fs.readFileSync(path.join(home, 'intake', 'address'), 'utf8').trim();
    if (a.startsWith(base + '-') && /^[0-9a-f]{32}$/.test(a.slice(base.length + 1))) return a;
  } catch {
    /* none published */
  }
  return base;
}

/**
 * NL1: a note of a payload that never reached the intake, in <home>/intake/spool, never the payload itself. Placed with
 * `wx` under a name no other sender takes (the time, this pid, random bytes), so two hooks never write one file.
 */
function spool(home, payload, why, bytes) {
  try {
    if (!fs.statSync(home).isDirectory()) return;
    const dir = path.join(home, 'intake', 'spool');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (fs.readdirSync(dir).length >= SPOOL_MAX) {
      fs.writeFileSync(path.join(dir, 'full'), '', { flag: 'wx', mode: 0o600 }); // NP: one already there says the same, and is never opened
      return;
    }
    const p = payload !== null && typeof payload === 'object' ? payload : {};
    const s = (v) => (typeof v === 'string' && v ? v.slice(0, 200) : null);
    const note = { at: new Date().toISOString(), why, bytes, session_id: s(p.session_id), event: s(p.hook_event_name), tool: s(p.tool_name), call_id: s(p.tool_use_id) };
    fs.writeFileSync(path.join(dir, `${Date.now()}-${process.pid}-${crypto.randomBytes(4).toString('hex')}.json`), JSON.stringify(note) + '\n', { flag: 'wx', mode: 0o600 });
  } catch {
    /* no home, or the spool itself could not be written: nothing more can be kept */
  }
}

/**
 * D12 (c), LD523: the user is told, at the session's start, that the recorder is not taking it. Claude Code shows a
 * hook's systemMessage to the user; plain stdout from a SessionStart hook would go into the agent's context instead.
 */
const WHY_WORDS = {
  deadline: `it did not take it within ${DEADLINE_MS / 1000} second`,
  closed: 'it closed the connection before taking it',
};
/**
 * #13 (step 1.7 of the 2026-12-16 plan): the home the starter did not use, as it hands it over in ORUNMILA_HOME_REFUSED
 * ({ value, file }, src/runtime/orunmila-start.js), else null. The value is the environment's, so it is shown with each
 * control character as `?` and cut at 200 characters.
 */
const shown = (s) => Array.from(s, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? '?' : ch)).join('').slice(0, 200);
function refusedHome(v) {
  let o;
  try {
    o = JSON.parse(v);
  } catch {
    return null; // not the starter's
  }
  if (!o || typeof o.value !== 'string' || !o.value) return null;
  return { value: shown(o.value), file: typeof o.file === 'string' && o.file ? shown(o.file) : null };
}
function downNotice(why, home, refused) {
  const said = Object.prototype.hasOwnProperty.call(WHY_WORDS, why) ? WHY_WORDS[why] : String(why).replace(/^error /, 'an error: ');
  const words =
    why === 'no_intake'
      ? refused
        ? // F1 (Fable's 1.2.1 check): Claude Code's HTTP hooks post to one port whatever the home, so the other home's intake may take part of the session
          `Orunmila's recorder (the intake) is not running for the home this session's hooks use (${home}), so this session is not being recorded there. This session's environment names another home, "${refused.value}"${refused.file ? ` (set by ${refused.file})` : ''}, which the hooks do not use: an intake started with it never gets what these hooks send by command (this session's start and end, a failed tool call, a turn cut short, the instruction files loaded), but where Claude Code's HTTP hooks are installed it may take what they send (prompts, tool calls, turn ends: they go to one port, whatever the home), so this session's record would be split between two homes. Start the intake with ORUNMILA_HOME set to ${home}: orunmila intake start`
        : // G6 (1.2.2's grid sweep): the intake is not recording it; the capture hooks installed beside it still may.
          "Orunmila's recorder (the intake) is not running, so the intake is not recording this session. Start it with: orunmila intake start"
      : `Orunmila's recorder (the intake) did not take this session's start (${said}), so the session may not be recorded. Check it with: orunmila intake status`;
  try {
    fs.writeSync(1, JSON.stringify({ systemMessage: words }) + '\n');
  } catch {
    /* no stdout to write to: nothing more to do */
  }
}

function main() {
  const home = process.env.ORUNMILA_HOME || path.join(os.homedir(), '.orunmila');
  let payload = null;
  let bytes = null;
  let handed = false; // NL1: the whole line left this process
  let why = 'deadline';
  let ended = false;
  const done = () => {
    if (ended) return;
    ended = true;
    if (!handed) {
      spool(home, payload, why, bytes);
      if (payload !== null && typeof payload === 'object' && payload.hook_event_name === 'SessionStart') downNotice(why, home, refusedHome(process.env.ORUNMILA_HOME_REFUSED));
    }
    process.exit(0);
  };
  setTimeout(done, DEADLINE_MS).unref();
  const chunks = [];
  process.stdin.on('data', (d) => chunks.push(d));
  process.stdin.on('error', () => {
    why = 'stdin';
    done();
  });
  process.stdin.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
    const line = JSON.stringify({ op: 'payload', payload }) + '\n';
    bytes = Buffer.byteLength(line);
    const c = net.createConnection(sockPath(home));
    c.on('error', (e) => {
      why = e && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') ? 'no_intake' : `error ${(e && e.code) || 'unknown'}`;
      done(); // no intake: nothing to send to
    });
    c.on('close', () => {
      if (!handed) why = 'closed';
      done();
    });
    c.on('connect', () => c.end(line, () => (handed = true)));
  });
}

if (require.main === module) main();
module.exports = { sockPath, SPOOL_MAX };
