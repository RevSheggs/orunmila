// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/programs.js: Protocol 1.3.0, step 2.5 (the dye): the programs the agent started, as an ordinary user
 * can read them, with no administrator rights.
 *
 * What is read is what O approved (22 Dec 2026) and no more: a program's name, its number, its parent's, its folder and
 * the ports it listens on. Never a command line, never an environment.
 *
 *   listPrograms()          -> Promise<{ rows, why }>: every program of this user: { pid, ppid, group, start, name }. `start`
 *                              is the system's own start time, as text: with the number it names one program, as numbers
 *                              are used again. rows null with `why` (`no_tool`, `timed_out`, `failed`) when it could not
 *                              be read: never an empty list
 *   familyOf(rows, agent, known, { ordered }) -> the rows of the programs the agent's process (its number) started, at any
 *                              depth, in the listing's order. `known` (a Map the caller keeps for the session) holds each one
 *                              met, so a program whose parent has ended is still known: by its number and start, or by its
 *                              group, when that group was begun by one of the family. `ordered`: start times are numbers,
 *                              and a program older than its parent is not its child (Windows keeps a dead parent's number)
 *   detailsOf(pids)         -> Promise<Map(pid -> { folder, ports })>: folder null when it cannot be read, ports the TCP
 *                              ports it listens on, or null when they could not be read
 *
 * By system: macOS, `ps` and `lsof`; Linux, /proc, with no program run; Windows, PowerShell's list of processes and
 * `netstat`, where no other program's folder can be read. Not seen on any: a program that starts and ends between two
 * listings, one that leaves the family by ending its parent and beginning a group of its own between two, and UDP ports.
 */

const fs = require('fs');
const path = require('path');
const { readFileNow } = require('../../store/no-wait');
const { execFile } = require('child_process');
const { lsofRows, netstatRows } = require('../intake/peer');

const LIMIT_MS = 5000;
const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');

/** A system tool's output: { out, why }. An exit code other than 0 with output still counts (lsof gives 1 when one of several matched nothing). */
function runTool(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: LIMIT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout) => {
      const why = !err ? null : err.killed ? 'timed_out' : err.code === 'ENOENT' ? 'no_tool' : typeof err.code === 'number' && stdout ? null : 'failed';
      resolve({ out: String(stdout || ''), why });
    });
  });
}

/** `ps -axo uid=,pid=,ppid=,pgid=,lstart=,ucomm=`: the rows of user `uid`. */
function psRows(text, uid) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.*\S)\s*$/.exec(line);
    if (m && Number(m[1]) === uid) rows.push({ pid: Number(m[2]), ppid: Number(m[3]), group: Number(m[4]), start: m[5].replace(/\s+/g, ' '), name: m[6] });
  }
  return rows;
}

/** One /proc/<pid>/stat: the name is what lies between the first ( and the last ), whatever it holds. */
function linuxRow(text) {
  const [a, b] = [text.indexOf('('), text.lastIndexOf(')')];
  if (a < 0 || b < a) return null;
  const f = text.slice(b + 1).trim().split(/\s+/); // from the state on: field 3 of proc(5)
  return { pid: parseInt(text, 10), ppid: Number(f[1]), group: Number(f[2]), start: f[19], name: text.slice(a + 1, b) };
}

/** The Windows listing below: number|parent|start|name. */
function cimRows(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^(\d+)\|(\d+)\|(\d+)\|(.+)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), group: null, start: m[3], name: m[4].replace(/\.exe$/i, '') });
  }
  return rows;
}
const CIM = "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name | Where-Object CreationDate | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.Ticks, $_.Name }";

/** /proc/net/tcp or tcp6: each listening socket, inode -> port. */
function listenersIn(text) {
  const out = new Map();
  for (const line of String(text).split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f[3] === '0A') out.set(f[9], parseInt(f[1].slice(f[1].lastIndexOf(':') + 1), 16));
  }
  return out;
}

const quiet = (f, or) => {
  try {
    return f();
  } catch {
    return or; // it ended meanwhile, or is not this user's
  }
};
const numbered = () => fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n));

async function listPrograms({ platform = process.platform, run = runTool, uid = process.getuid ? process.getuid() : null } = {}) {
  if (platform === 'linux') {
    const names = quiet(numbered, null);
    if (!names) return { rows: null, why: 'no_tool' };
    const rows = names.map((n) => quiet(() => (fs.statSync(`/proc/${n}`).uid === uid ? linuxRow(readFileNow(`/proc/${n}/stat`, 'utf8')) : null), null)).filter(Boolean);
    return rows.length ? { rows, why: null } : { rows: null, why: 'failed' };
  }
  let r;
  let rows;
  if (platform === 'darwin') {
    r = await run('/bin/ps', ['-axo', 'uid=,pid=,ppid=,pgid=,lstart=,ucomm=']);
    rows = psRows(r.out, uid);
  } else if (platform === 'win32') {
    r = await run(path.join(SYS32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', CIM]);
    rows = cimRows(r.out);
  } else return { rows: null, why: 'no_tool' };
  if (r.why) return { rows: null, why: r.why };
  return rows.length ? { rows, why: null } : { rows: null, why: 'failed' };
}

function familyOf(rows, agent, known, { ordered = false } = {}) {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const id = (r) => `${r.pid} ${r.start}`;
  const groups = new Set([...known.values()].map((k) => k.group).filter((g) => g !== null));
  const memo = new Map();
  const ours = (r) => {
    if (memo.has(r.pid)) return memo.get(r.pid);
    memo.set(r.pid, false); // a ring of parents ends here
    const parent = byPid.get(r.ppid);
    const child = Boolean(parent) && r.pid !== agent && !(ordered && BigInt(r.start) < BigInt(parent.start)) && (parent.pid === agent || ours(parent));
    const yes = r.pid !== agent && (known.has(id(r)) || child || groups.has(r.group));
    memo.set(r.pid, yes);
    return yes;
  };
  const family = rows.filter(ours);
  // A group counts as the family's only when one of the family began it (its number is that program's), so a job of the
  // user's that a member merely joined is never taken in whole.
  const begun = new Set([...known.values()].filter((k) => k.group === k.pid).map((k) => k.group));
  for (const r of family) if (r.group === r.pid) begun.add(r.group);
  for (const r of family) known.set(id(r), { pid: r.pid, group: begun.has(r.group) ? r.group : null });
  return family;
}

async function detailsOf(pids, { platform = process.platform, run = runTool } = {}) {
  const out = new Map(pids.map((p) => [p, { folder: null, ports: null }]));
  if (!pids.length) return out;
  if (platform === 'linux') {
    const open = new Map(['/proc/net/tcp', '/proc/net/tcp6'].flatMap((f) => [...listenersIn(quiet(() => readFileNow(f, 'utf8'), ''))]));
    for (const [pid, d] of out) {
      d.folder = quiet(() => fs.readlinkSync(`/proc/${pid}/cwd`), null);
      const fds = quiet(() => fs.readdirSync(`/proc/${pid}/fd`), null);
      if (!fds) continue;
      const held = fds.map((n) => /^socket:\[(\d+)\]$/.exec(quiet(() => fs.readlinkSync(`/proc/${pid}/fd/${n}`), ''))).filter(Boolean);
      d.ports = [...new Set(held.map((m) => open.get(m[1])).filter((p) => p !== undefined))].sort((a, b) => a - b);
    }
    return out;
  }
  const list = pids.join(',');
  if (platform === 'darwin') {
    const [dirs, ports] = await Promise.all([run('/usr/sbin/lsof', ['-w', '-a', '-d', 'cwd', '-p', list, '-Fpn']), run('/usr/sbin/lsof', ['-w', '-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', list, '-Fpn'])]);
    for (const r of lsofRows(dirs.out)) if (out.has(r.pid) && r.names[0] && r.names[0].startsWith('/')) out.get(r.pid).folder = r.names[0];
    if (ports.why && ports.why !== 'failed') return out; // `failed` with no row is lsof's own answer for "none"
    for (const d of out.values()) d.ports = [];
    for (const r of lsofRows(ports.out)) if (out.has(r.pid)) out.get(r.pid).ports = [...new Set(r.names.map((n) => Number(n.slice(n.lastIndexOf(':') + 1))))].sort((a, b) => a - b);
    return out;
  }
  if (platform === 'win32') {
    const r = await run(path.join(SYS32, 'netstat.exe'), ['-ano', '-p', 'TCP']);
    if (r.why) return out;
    for (const d of out.values()) d.ports = [];
    // A listening row is told by its foreign address, as Windows translates the state word (peer.js W3e).
    for (const x of netstatRows(r.out)) if (out.has(x.pid) && x.foreign === '0.0.0.0:0') out.get(x.pid).ports.push(Number(x.local.slice(x.local.lastIndexOf(':') + 1)));
    for (const d of out.values()) d.ports = [...new Set(d.ports)].sort((a, b) => a - b);
  }
  return out;
}

module.exports = { listPrograms, familyOf, detailsOf, psRows, linuxRow, cimRows, listenersIn };
