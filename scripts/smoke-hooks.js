#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/smoke-hooks.js — the hooks as a user's machine runs them (Phase 5 plan section 7, slice W1, LD297; O:
 * "windows is yes, confirm that it'll work for windows").
 *
 * This repository is packed and installed globally into a throwaway prefix whose path holds a space (as
 * C:\Users\Jane Doe\... does), and that copy's `orunmila install` writes the hooks of a throwaway project. Each hook
 * command is then run exactly as the settings file holds it, through the platform's shell (cmd.exe on Windows,
 * /bin/sh elsewhere) or, with --bash, through Git Bash's `bash -c`, with a recorded payload of the shape Claude Code
 * sends; and the events are read back with that copy's `orunmila trail --json`. Nothing touches the user's own
 * settings or data: HOME, USERPROFILE and ORUNMILA_HOME point into the throwaway folder.
 *
 *   node scripts/smoke-hooks.js [--bash]
 *     prints one JSON line: { ok, shell, hooks: [{ event, status }], trail: { events, prompt, write }, ends,
 *     recorder: [{ event, status }], recorded: { <event>: rows } }
 *     exit 0 only when every hook command exited 0, the trail holds the prompt and the write, the event log's turn
 *     ends are a Stop's, a StopFailure's and an Interrupt's in that order (S4e: the install names Claude Code 2.1.335,
 *     so it writes both events, and each is run as installed, through cmd.exe and Git Bash on Windows too), and each
 *     recorder hook install wrote (E3c: all 26 at 2.1.335) exited 0 and wrote one hook_event row, and no other
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const win = process.platform === 'win32';
const npm = win ? 'npm.cmd' : 'npm';

/** CI2 (LD341): through cmd.exe each argument is quoted, so a path with a space stays one argument (Node joins them as they are). */
const quoted = (a) => (/[\s"&|<>^()]/.test(a) ? `"${String(a).replace(/"/g, '""')}"` : a);
function run(cmd, args, opts = {}) {
  const shell = win && cmd.endsWith('.cmd');
  return spawnSync(cmd, shell ? args.map(quoted) : args, { encoding: 'utf8', shell, ...opts });
}

function main() {
  const bash = process.argv.includes('--bash');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila smoke ')));
  const prefix = path.join(base, 'global prefix');
  const home = path.join(base, 'home');
  const data = path.join(base, 'orunmila home');
  const project = path.join(base, 'a project');
  for (const d of [prefix, home, data, project]) fs.mkdirSync(d, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: data, npm_config_prefix: prefix, npm_config_cache: path.join(base, 'npm-cache'), npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };
  const out = { ok: false, shell: bash ? 'bash' : win ? 'cmd' : 'sh', hooks: [], trail: null };
  try {
    const pack = run(npm, ['pack', '--pack-destination', base, ROOT], { env, cwd: ROOT });
    if (pack.status !== 0) throw new Error(`npm pack failed: ${pack.stderr}`);
    const tarball = path.join(base, pack.stdout.trim().split('\n').pop());
    const inst = run(npm, ['install', '-g', tarball], { env, cwd: base });
    if (inst.status !== 0) throw new Error(`npm install -g failed: ${inst.stderr}`);
    const pkg = win ? path.join(prefix, 'node_modules', 'orunmila') : path.join(prefix, 'lib', 'node_modules', 'orunmila');
    const cli = path.join(pkg, 'bin', 'orunmila.js');
    const install = run(process.execPath, [cli, 'install', '--claude-version', '2.1.335'], { env, cwd: project });
    if (install.status !== 0) throw new Error(`orunmila install failed: ${install.stdout}${install.stderr}`);
    const settings = JSON.parse(fs.readFileSync(path.join(project, '.claude', 'settings.json'), 'utf8'));
    const transcript = path.join(base, 'transcript.jsonl');
    fs.writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'I wrote a.txt.' }] } }) + '\n');
    const file = path.join(project, 'a.txt');
    const common = { session_id: 'smoke-session', transcript_path: transcript, cwd: project };
    const payloads = {
      UserPromptSubmit: { ...common, hook_event_name: 'UserPromptSubmit', prompt: 'write a.txt' },
      PreToolUse: { ...common, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file, content: 'a\n' }, tool_use_id: 'w1' },
      PostToolUse: { ...common, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file, content: 'a\n' }, tool_response: {}, tool_use_id: 'w1' },
      Stop: { ...common, hook_event_name: 'Stop', last_assistant_message: 'I wrote a.txt.' },
      // S4e: the shapes of SDK 0.3.337 (StopFailureHookInput, InterruptHookInput), with made-up values.
      StopFailure: { ...common, hook_event_name: 'StopFailure', error: 'rate_limit', last_assistant_message: 'I was writing b.txt and' },
      Interrupt: { ...common, hook_event_name: 'Interrupt', source: 'user', reason: 'stop' },
    };
    const steps = [
      ['UserPromptSubmit', payloads.UserPromptSubmit], ['PreToolUse', payloads.PreToolUse], ['PostToolUse', payloads.PostToolUse], ['Stop', payloads.Stop],
      ['UserPromptSubmit', { ...payloads.UserPromptSubmit, prompt: 'write b.txt' }], ['StopFailure', payloads.StopFailure],
      ['UserPromptSubmit', { ...payloads.UserPromptSubmit, prompt: 'write c.txt' }], ['Interrupt', payloads.Interrupt],
    ];
    for (const [event, payload] of steps) {
      if (event === 'PostToolUse') fs.writeFileSync(file, 'a\n'); // the Write itself, between its two hooks
      for (const entry of settings.hooks[event] || []) {
        for (const h of entry.hooks || []) {
          if (h.type !== 'command') continue;
          const opts = { env, cwd: project, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 };
          const r = bash ? spawnSync('bash', ['-c', h.command], opts) : spawnSync(h.command, { ...opts, shell: true });
          out.hooks.push({ event, status: r.status, ...(r.status !== 0 ? { stderr: String(r.stderr || r.error || '').slice(0, 500) } : {}) });
        }
      }
    }
    // E3c (1.2.0): each recorder hook install wrote for the version, run as written with a payload of its event's
    // shape (MessageDisplay's last batch, as the recorder keeps only that); each must exit 0 and write one row.
    out.recorder = [];
    for (const [event, entries] of Object.entries(settings.hooks || {})) {
      for (const entry of entries || []) {
        for (const h of entry.hooks || []) {
          if (!h || h.type !== 'command' || !String(h.command).trim().endsWith('record-event.js')) continue;
          const payload = { ...common, hook_event_name: event, ...(event === 'MessageDisplay' ? { turn_id: 'smoke-turn', message_id: 'smoke-message', index: 0, final: true, delta: 'done\n' } : {}) };
          const opts = { env, cwd: project, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000 };
          const r = bash ? spawnSync('bash', ['-c', h.command], opts) : spawnSync(h.command, { ...opts, shell: true });
          out.recorder.push({ event, status: r.status, ...(r.status !== 0 ? { stderr: String(r.stderr || r.error || '').slice(0, 500) } : {}) });
        }
      }
    }
    // PM2b (LD331): the global copy removed (as a package runner's cache is cleared), the prompt hook runs again as
    // written, through the starter and the copy `install` kept in Orunmila's home; the trail is read through it too.
    fs.rmSync(pkg, { recursive: true, force: true });
    for (const entry of settings.hooks.UserPromptSubmit || []) {
      for (const h of entry.hooks || []) {
        if (h.type !== 'command') continue;
        const opts = { env, cwd: project, input: JSON.stringify({ ...payloads.UserPromptSubmit, prompt: 'after removal' }), encoding: 'utf8', timeout: 60000 };
        const r = bash ? spawnSync('bash', ['-c', h.command], opts) : spawnSync(h.command, { ...opts, shell: true });
        out.hooks.push({ event: 'UserPromptSubmit', removed: true, status: r.status, ...(r.status !== 0 ? { stderr: String(r.stderr || r.error || '').slice(0, 500) } : {}) });
      }
    }
    const starter = path.join(data, 'bin', 'orunmila-start.js');
    const trail = run(process.execPath, [starter, 'bin/orunmila.js', 'trail', '--json', '--session', 'smoke-session'], { env, cwd: project });
    let turns = [];
    try {
      turns = JSON.parse(trail.stdout).turns || []; // trail --json: each turn's prompt and its trail of events
    } catch {
      turns = [];
    }
    const events = turns.flatMap((t) => t.trail || []);
    out.trail = { events: events.length, prompt: turns.some((t) => t.prompt === 'write a.txt'), write: events.some((e) => e.type === 'file_write'), afterRemoval: turns.some((t) => t.prompt === 'after removal') };
    // S4e: how each turn ended, from the event log's turn ends (a Stop's carries no ended_by).
    let log = [];
    try {
      log = fs.readFileSync(path.join(data, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      log = [];
    }
    out.ends = log.filter((e) => e.type === 'turn_end').map((e) => e.ended_by || 'stop');
    out.recorded = {}; // E3c: the hook_event rows, by event
    for (const e of log) if (e.type === 'hook_event') out.recorded[e.hook] = (out.recorded[e.hook] || 0) + 1;
    const recorderOk = out.recorder.length > 0 && out.recorder.every((h) => h.status === 0 && out.recorded[h.event] === 1) && Object.keys(out.recorded).length === out.recorder.length;
    out.ok = out.hooks.length >= 5 && out.hooks.every((h) => h.status === 0) && out.trail.prompt && out.trail.write && out.trail.afterRemoval && out.ends.join() === 'stop,stop_failure,interrupt' && recorderOk;
  } catch (e) {
    out.error = e.message;
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
  process.stdout.write(JSON.stringify(out) + '\n');
  return out.ok ? 0 : 1;
}

if (require.main === module) process.exit(main());
module.exports = { main };
