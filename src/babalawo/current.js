// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/babalawo/current.js: a session's verdicts as its odù log now stands (S130-11, 1.3.0; found by the release's sweep).
 *
 * The verdict log is written at a closeout. A session that goes on after one (it was resumed, or a late mark came) seals
 * more records, and where it is then let go with no second closeout nothing judges them: the report, the pages and the
 * trailer gave the closeout's verdict as the whole record's. Every reader comes through here, and the records no verdict
 * names are judged as it reads, by the rules the session began with, as a session with no verdict log is. Nothing is
 * written: `orunmila judge --session ID` writes them.
 *
 *   currentVerdicts({ header, oduText, verdicts, diffs }) -> { ok: true, records, late } | { ok: false, words }
 *     verdicts  the verdict log's records, its chain checked by the caller
 *     records   the same, and what judging the rest adds
 *     late      how many sealed records came after the last session verdict; 0 when it judged them all
 *   lateWords(late, where)   the sentence a reader is given; '' for none
 */

const iface = require('./interface');

function currentVerdicts({ header, oduText, verdicts, diffs = {} }) {
  const last = verdicts.filter((r) => r.record === 'session_verdict').pop();
  const upTo = last && last.judged && Number.isInteger(last.judged.seq) ? last.judged.seq : -1;
  const late = oduText.split('\n').slice(0, -1).map((l) => JSON.parse(l)).filter((o) => o.record === 'odu' && o.state === 'sealed' && o.seq > upTo).length;
  if (!late) return { ok: true, records: verdicts, late: 0 };
  const name = verdicts[0] && verdicts[0].judge && verdicts[0].judge.name;
  const chosen = iface.get(name || iface.DEFAULT);
  if (!chosen) return { ok: false, words: `Not judged: ${late} records came after the verdict log's last verdict, and no judge named "${name}" is here to judge them.` };
  const j = chosen.judge({ header, oduText, prior: verdicts, diffs });
  return j.ok ? { ok: true, records: j.records, late } : j;
}

const lateWords = (late, where) => (late ? `${late} ${late === 1 ? 'record' : 'records'} of this session came after its verdict log was last written (the session went on after it was closed out): judged now, by the rules the session began with, for this ${where} only; orunmila judge --session ID writes the ${late === 1 ? 'verdict' : 'verdicts'}.` : '');

module.exports = { currentVerdicts, lateWords };
