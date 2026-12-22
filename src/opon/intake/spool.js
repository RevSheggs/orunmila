// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/spool.js — NL1, step 1.2 of the 2026-12-16 plan (no silent loss). While the intake was stalled, the
 * command-hook sender's one-second cut-off dropped payloads, and nothing named them. The sender
 * (src/capture/claude-code/intake-send.js) now leaves a note in <home>/intake/spool for each line it could not hand over:
 * one small JSON file, { at, why, bytes, session_id, event, tool, call_id }, never the payload. At most SPOOL_MAX notes;
 * past that, one file named `full`.
 *
 *   readSpool(dir) -> { notes: [{ name, at, why, bytes, session_id, event, tool, call_id }], full, unreadable: [name] }
 *       the notes in the order they were written (their names start with the time)
 *   wordsFor(notes, { full, id }) -> the text that names them: how many, from when to when, why, and which events
 *   drainSpool({ dir, held, gapIn, error, now, holdMs }) -> { named, logged, left }
 *       the intake's reading, at its start and every few seconds (server.js): the notes of a session it holds become
 *       one gap in that session's log (gapIn(id, words)); the notes of a session it does not hold wait, in case that
 *       session starts (the sender keeps notes while no intake runs), and after holdMs (24 h), or at once when the latest
 *       note's time cannot be read, go to the error log, as notes naming no session do at once; each note named is removed. A full spool is named once, then its marker goes.
 * A note cannot say what the payload held; the gap says which events are missing, so the record reads as incomplete.
 */

const fs = require('fs');
const path = require('path');
const { readFileNow } = require('../../store/no-wait');

const SPOOL_MAX = 1000; // keep in step with intake-send.js
const HOLD_MS = 24 * 60 * 60 * 1000;
const LIST_MAX = 20; // a gap names at most this many different events, then how many more, so a full spool makes no huge mark
const WHY = { no_intake: 'no intake was running', deadline: "the intake did not take the line within the sender's 1 s", closed: 'the intake closed the connection first', stdin: 'the hook could not read its payload' };

function readSpool(dir) {
  const out = { notes: [], full: false, unreadable: [] };
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return out; // no spool: nothing was lost
  }
  for (const name of names.sort()) {
    if (name === 'full') {
      out.full = true;
      continue;
    }
    if (!name.endsWith('.json')) continue;
    try {
      const n = JSON.parse(readFileNow(path.join(dir, name), 'utf8'));
      if (n === null || typeof n !== 'object' || typeof n.at !== 'string') throw new Error('not a note');
      out.notes.push({ name, at: n.at, why: String(n.why || 'unknown'), bytes: Number.isInteger(n.bytes) ? n.bytes : null, session_id: typeof n.session_id === 'string' ? n.session_id : null, event: typeof n.event === 'string' ? n.event : null, tool: typeof n.tool === 'string' ? n.tool : null, call_id: typeof n.call_id === 'string' ? n.call_id : null });
    } catch {
      out.unreadable.push(name); // a note half written, or not one: named in the error log, then removed
    }
  }
  return out;
}

function wordsFor(notes, { full = false, id = null } = {}) {
  const count = (xs) => {
    const m = new Map();
    for (const x of xs) m.set(x, (m.get(x) || 0) + 1);
    const all = [...m].map(([k, n]) => (n > 1 ? `${n} x ${k}` : k));
    return all.length > LIST_MAX ? `${all.slice(0, LIST_MAX).join(', ')}, and ${all.length - LIST_MAX} more` : all.join(', ');
  };
  const events = count(notes.map((n) => (n.tool ? `${n.event || 'an event'} (${n.tool}${n.call_id ? ` ${n.call_id}` : ''})` : n.event || 'a payload with no event name')));
  const whys = count(notes.map((n) => WHY[n.why] || n.why));
  const span = notes.length === 1 ? `at ${notes[0].at}` : `from ${notes[0].at} to ${notes[notes.length - 1].at}`;
  const of = id ? 'of this session' : notes[0].session_id ? `of session ${notes[0].session_id}` : 'naming no session';
  const more = full ? `; the spool was full (${SPOOL_MAX} notes), so later payloads, of this session or another, were lost and left no note` : '';
  return `${notes.length} hook payload${notes.length === 1 ? '' : 's'} ${of} never reached the intake, sent ${span} (${whys}): ${events}. Their marks are not in this record${more}`;
}

function drainSpool({ dir, held, gapIn, error, now = Date.now(), holdMs = HOLD_MS }) {
  const sp = readSpool(dir);
  const out = { named: 0, logged: 0, left: 0 };
  const take = [];
  for (const name of sp.unreadable) {
    error(`a note in the intake's spool (${name}) could not be read; a hook payload may have been lost unnamed`);
    take.push(name);
  }
  const bySession = new Map();
  for (const n of sp.notes) {
    const k = n.session_id || '';
    if (!bySession.has(k)) bySession.set(k, []);
    bySession.get(k).push(n);
  }
  const holding = new Set(held);
  let fullSaid = false;
  for (const [id, notes] of bySession) {
    const full = sp.full && !fullSaid;
    if (id && holding.has(id)) {
      gapIn(id, wordsFor(notes, { full, id }));
      out.named += notes.length;
    } else if (!id || !(now - Date.parse(notes[notes.length - 1].at) <= holdMs)) {
      // F7 (Fable's 1.2.1 check): a time that cannot be read is past the hold, or its notes would wait for ever
      error(wordsFor(notes, { full }));
      out.logged += notes.length;
    } else {
      out.left += notes.length;
      continue;
    }
    if (full) fullSaid = true;
    take.push(...notes.map((n) => n.name));
  }
  if (sp.full && !fullSaid && !out.left) {
    error(`the intake's spool was full (${SPOOL_MAX} notes), so later hook payloads were lost and left no note`);
    fullSaid = true;
  }
  if (fullSaid) take.push('full');
  for (const name of take) fs.rmSync(path.join(dir, name), { force: true });
  return out;
}

module.exports = { readSpool, wordsFor, drainSpool, SPOOL_MAX, HOLD_MS };
