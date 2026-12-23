// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/unheld.js — UH (1.3.0): what a gap of the Sentinel's says its watch did not hold, and when, read once for
 * the proof (proof.js), the odù (src/opon/settle/engine.js) and the trail (src/trail/from-marks.js). Plain code over the mark.
 *
 *   readUnheld(mark)  { root, folders (relative, `/`), more, since, until, sinceMs, untilMs } or null when it says none, or
 *                     is not well formed. `until` null: it was not held yet as the gap was written.
 *   unheldAt(mark, { caseFolds })  { from, to, covers(abs) }: the same on the mark's own clock (ns; `to` null while it lasts),
 *                     its wall times set against the mark's two; covers() takes an absolute path. When there were more
 *                     folders than it names, it covers all of `root`: any of them could be one.
 */

const NS_PER_MS = 1000000n;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const slash = (p) => String(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');

function readUnheld(m) {
  const d = m && m.source === 'process' && m.says === 'gap' && isObject(m.detail) ? m.detail : {};
  const u = isObject(d.unheld) ? d.unheld : {};
  const sinceMs = Date.parse(u.since);
  const untilMs = u.until === null ? null : Date.parse(u.until);
  if (typeof d.root !== 'string' || !Array.isArray(u.folders) || !u.folders.length || !Number.isFinite(sinceMs) || (untilMs !== null && !Number.isFinite(untilMs))) return null;
  return { root: d.root, folders: u.folders.map(String), more: Number.isInteger(u.more) ? u.more : 0, since: u.since, until: u.until, sinceMs, untilMs };
}

function unheldAt(m, { caseFolds = false } = {}) {
  const u = readUnheld(m);
  const wall = u && Date.parse(m.observed_at);
  if (!u || !Number.isFinite(wall)) return null;
  const mono = (ms) => BigInt(m.mono_ns) + BigInt(Math.trunc(ms - wall)) * NS_PER_MS;
  const key = (p) => (caseFolds ? slash(p).toLowerCase() : slash(p));
  const at = u.more > 0 ? [key(u.root)] : u.folders.map((f) => key(f === '.' ? u.root : `${slash(u.root)}/${f}`));
  return { from: mono(u.sinceMs), to: u.untilMs === null ? null : mono(u.untilMs), covers: (abs) => at.some((r) => key(abs) === r || key(abs).startsWith(r.endsWith('/') ? r : r + '/')) };
}

module.exports = { readUnheld, unheldAt };
