# Joining another tool's record with Orunmila's

This note is for anyone whose tool keeps its own record of an agent's session and wants to say which of its events
match Orunmila's. Examples are a tool that approves or refuses actions, a sandbox, or an audit log. It says what to join
on, how to keep the two records apart, and what a join can and cannot show. It adds no format: every field it names is
already in the schemas in this folder.

## Join on the file and its bytes

An odù is one real event Orunmila reconciled from its marks (`odu.schema.json`). For a file, the odù gives the following:

- `target.path`: the file's path relative to the project root. For a file outside the project it is the absolute
  real path, with `target.outside: true`.
- `net_change.before` and `net_change.after`: the file's fingerprint before and after the event. `absent` means no file
  was there; `null` means the state is unknown.
- `witness_status.sentinel.slots` and `witness_status.glove.slots`: each witness's own marks, with the `fingerprint`
  each one recorded.
- `conflicts`: one of kind `fingerprint_mismatch` says something other than the agent's own write changed the file in
  that window. Its `wrote` is what the agent's last write before that left, and `found` what was there afterwards. A
  record of the agent's own write then matches `wrote`, not `net_change.after`.

A fingerprint is `sha256:` followed by the 64 lowercase hex digits of the SHA-256 of the file's bytes. Anyone holding
the same bytes can compute the same value, so this is the strongest key a join has. A file on the redaction list (such
as `.env`) is fingerprinted `hmac-sha256:`, keyed with a secret only Orunmila holds. Another tool cannot compute that
value, and it should not try to get the key. Join such a file by path and time only.

Time narrows the candidates but cannot settle a match:

- `observed_at` is wall-clock time, and two machines' or two processes' clocks need not agree.
- `mono_ns` is the machine's monotonic clock in nanoseconds, written as a decimal string. It compares only within one
  boot, and only with another reading of the same clock.

No clock orders two records that never exchanged a message. Use a time window to find candidates, then the path and
the fingerprint to match them.

## Three answers, not two

A join of one outside event gives one of three answers:

- **Match:** one odù in the window has the same path, and its `net_change.after`, or the `wrote` of its
  `fingerprint_mismatch` conflict, is the outside record's fingerprint.
- **Possible:** a candidate exists, but the bytes cannot settle it. More than one odù in the window has the path; or the
  fingerprint is `null` or keyed; or the outside record has no fingerprint. Report it as possible, with every
  candidate. Never pick one.
- **No match:** no odù in the window has the path.

## Keep the two records apart

- Never write into Orunmila's logs. Every line is hash-chained (`hash-chain.md`), so a changed or added line fails
  `orunmila verify`. Its schemas define Orunmila's own fields and nothing else.
- Keep the link in your own record instead. Store Orunmila's `session_id`, the odù's `odu_id`, and the odù's `hash`.
  The hash lets a reader confirm later that the odù you joined is the one still in the log.
- `lease` is Orunmila's own field. Every odù has it from the start with `checked: false`, and Orunmila fills it later.
  Another tool does not write it.

## A join never changes Orunmila's verdict

Orunmila's session verdict is its own, and a join is reported beside it, never in place of it:

- Unproven replaces only Clean. A session whose Sentinel watch is not proven, in which the agent worked in a folder
  no watch covered, in which what the agent said as a turn ended was never read, or whose judge judged no record of it,
  reads Unproven instead of Clean; every other verdict is unchanged (`src/opon/watch/proof.js`, `provenVerdict`).
- Incomplete comes from a gap (R9), a silent law gate (R13) or a silent Glove (R14) (`src/babalawo/verdict/index.js`).

A join never upgrades either. An outside record that saw the write does not make an Unproven session proven or an
Incomplete one complete. Orunmila did not record it.

The witness statuses say what each witness recorded, nothing more:

- `saw`: the witness has marks in this odù.
- `saw_nothing`: it recorded nothing, and no recorded fact gives `out_of_scope` or `down`. This does not say the
  witness was healthy.
- `out_of_scope`: a recorded fact puts the event outside what it watches (`scope` names the fact).
- `down`: a gap mark, a heartbeat gap, a health finding, or a watch row saying the watch held no folder
  (`watchers: 0`) covers the window.

An outside record's account goes beside these, never into them.

## What a join cannot show

- **Which process wrote the file.** The Sentinel sees that bytes changed, never who changed them. A match says two
  records agree on the bytes, not who made them.
- **That a session was live.** `orunmila verify` shows that a record was not changed after it was written. It does not
  show that a live agent session wrote it. In the words of `hash-chain.md`: "Anyone can compute a new valid chain." A
  test built from a script is a fair test of the join, and should say it was scripted.
- **Which record is wrong when they disagree.** Two records that disagree show that something differs. Neither shows
  which one is wrong. Report the disagreement with both accounts.
