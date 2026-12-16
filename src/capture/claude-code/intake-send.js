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
 * context. A payload that is not JSON is sent as a string, and the intake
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
      fs.writeFileSync(path.join(dir, 'full'), '', { flag: 'w', mode: 0o600 });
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
    if (!handed) spool(home, payload, why, bytes);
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
