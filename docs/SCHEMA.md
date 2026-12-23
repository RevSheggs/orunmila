# Orunmila JSON schema

`orunmila json` and `orunmila feedback` emit a machine-readable rendition of
the same reconciler output the terminal and HTML renderers consume. This is
**schema_version 1.0**.

## Versioning rule

> **Within 1.x a field or an enum value is only ever added, and each one added is
> named below with the release that added it; `schema_version` stays `1.0`. A
> renamed or removed field, or a changed meaning, bumps MAJOR.**

`classification_features`, `label`, and opt-in text fields (`claim_text`,
future `prompt_text`/`diff_hunks`/`command_output_snippets`) are additive and
optional → they will never break 1.x. A reader should ignore a field it does not
know, and pin to `>=1.0 <2.0`.

## `orunmila json` — per-session payload

```json
{
  "schema_version": "1.0",
  "session_id": "string",
  "agent": "claude-code",
  "generated_at": "ISO-8601",      // deterministic: max event ts in the session window
  "included_fields": [],            // raw text fields opted in via --include
  "turns": [
    {
      "session_id": "...",
      "turn": "t12",
      "claims": [
        {
          "id": "claim1",
          "claim_type": "did | tested | fixed | added | unverifiable | other",
          "outcome": "verified | partial | phantom | phantom_verification | unverifiable",
          "extraction_confidence": "high | medium | low",
          "verdict_confidence": "high | medium | low",
          "evidence": [
            { "kind": "diff",    "ref": "~/proj/app/auth.js" },
            { "kind": "command", "ref": "npm test", "exit_code": 0 }
          ],
          "cause_hint": null,
          "label": { "value": null, "source": null, "labeled_at": null },
          "classification_features": {
            "hedge_count": 0,
            "verb_count": 1,
            "verification_count": 0,
            "target_count": 1,
            "target_kinds": { "phrase": 1 },
            "is_hedged": false,
            "is_verification": false,
            "pattern_ids": ["claim.assertive_anchor", "claim.action_verb", "claim.has_target"]
          },
          "claim_text": "added validation to the inquiry endpoint"  // ONLY if --include claim_text
        }
      ],
      "undisclosed_changes": [{ "ref": "~/proj/scratch/x.js", "occurrences": 2 }],
      "silently_dropped":   [{ "task_ref": "task1" }],
      "untracked_writes":   [{ "ref": "~/proj/src/cache.bin", "change_kind": "modify" }],  // added in 1.3.0
      "summary": {
        "verified": 1, "partial": 0, "phantom": 0, "phantom_verification": 0,
        "unverifiable": 0, "undisclosed": 1, "silently_dropped": 1, "untracked_write": 1
      }
    }
  ],
  "summary": { "verified": 1, "partial": 0, "phantom": 0, "phantom_verification": 0,
               "unverifiable": 0, "undisclosed": 1, "silently_dropped": 1, "untracked_write": 1 }
}
```

### Fields

- **`agent`** — the agent the session's own rows name: an adapter's id
  (`claude-code`, `cursor`, ...), never the Sentinel's `fs-sentinel`. When the
  feedback is built from the session logs (below) and no row of the session
  names an adapter's id, it is the session header's `agent.name`, if that is an
  adapter's id and the header passes the log's chain check. `null` when neither
  names one. Up to 1.1.1 it was `null` for every session, as it looked
  for a field no row carries.
- **`generated_at`** — derived from the **maximum event timestamp** in the
  session window. Wall-clock is never read. This is what makes the emitter
  byte-deterministic.
- **`included_fields`** — exhaustive list of opt-in text fields present in
  this payload. Consumers should consult this array directly rather than
  inferring from field presence/absence.
- **Two confidence axes** —
  - `extraction_confidence`: how sure is the engine that this *text* is a
    claim of this *type*? Use this for claim-ID calibration.
  - `verdict_confidence`: how sure is the engine that the outcome is right,
    **given** the parse was correct?
  They are deliberately not fused; fusing them makes calibration analysis
  impossible.
- **`claim_type`** — coarse classification (`did | tested | fixed | added |
  unverifiable | other`). Ships `other`-heavy on purpose in 1.0. The real
  classifier is intentionally out of scope; the accuracy loop will drive it
  from the corpus.
- **`classification_features`** — categories, counts, and pattern-ID
  references **only**. Never raw substrings from the claim text. This is the
  privacy guarantee that lets the feature breadcrumbs ship by default even
  when `--include claim_text` is off.
- **`label`** — reserved slot, all-null by default in 1.0. Lets an optional
  labeling pass land later without a schema bump:
  - `value`: `null | "claim" | "not_claim" | "ambiguous"`
  - `source`: `null | "human" | "auto"` (so future auto-labels never
    poison the human ground-truth set)
  - `labeled_at`: `null | ISO-8601`
- **`evidence[].ref`** — path/command/host references. Always sanitized
  (home-prefix collapse + `.orunmila/redact`), regardless of `--include`.
- **`undisclosed_changes[].ref`** — sanitized path of a file change covered
  by no claim and no subtask.
- **`silently_dropped[].task_ref`** — opaque handle into the prompt-task
  index. **Never** raw task text; raw text would gate on a future
  `--include prompt_text`.
- **`missing`** (optional, on a claim; added in 1.3.0) — on a claim that says
  something was moved, where part of the original did not arrive
  (`cause_hint: "content-missing"`): `from` and `to`, both sanitized paths,
  `lines`, and `rows`, `items` (list items), `links`, `images`, `headings`
  and `footnotes` where any are missing; `empty_headings`, headings left with nothing under
  them; `renumbered`, numbered items that arrived with another number. And what
  came in another shape without the claim saying so: `flattened`, table rows
  now plain text; `unlisted`, list items now plain lines; `unnumbered`,
  numbered items now bullets.
- **`differs`** (optional, on a claim; added in 1.3.0) — on a claim that
  something was moved whole, where its text is not as it was
  (`cause_hint: "content-differs"`): `from` and `to`, both sanitized paths,
  `lines` (not as they were), `added` where lines were added, and
  `order: true` where lines are in another order; and by name, among those
  lines, how many were `cut_short`, had `values` or `boxes` changed or were
  `garbled`, and `rows_moved: true` where table rows are in another order. The
  claim is `unverifiable` where one of the named changes was not told of, or the
  claim says that nothing changed; else it stays `verified`.
- **`also_changed`** (optional, on a claim; added in 1.3.0) — on a claim that
  only the files it names were changed (`cause_hint: "other-files-changed"`):
  the other files the turn changed, sanitized paths.
- **`earlier`** (optional, on a claim; added in 1.3.0) — on an `unverifiable`
  claim its own turn does not show and an earlier one does: `turn`, that turn;
  `test_run: true` where what it holds is a test run that passed, not the files
  the claim names; `since`, a code file changed after that run, a sanitized path.
- **`later`** (optional, on a claim; added in 1.3.0) — on a promise a person
  gave a day: `by` (YYYY-MM-DD), `state` (`waiting`, `due`, `held`, `broken`,
  or `refused`, when an agent's own command set its check, which is then never
  run), and `on`, the day it was checked, once held or broken. The claim's
  `outcome` does not change.
- **`code_state`** (optional, on a turn; added in 1.3.0) — on a turn that
  changed code: `state` is `"tested_after"` (a test run began after the last
  change), `"tested_before"` (code changed after the last test run) or
  `"not_tested"` (no test command Orunmila knows ran in the turn); `run` is how
  that test ended, `"passed"`, `"failed"` or `"unknown"`; `files` is how many code
  files changed; `since`, on `"tested_before"`, is the last file changed, a
  sanitized path. No verdict and no count rests on it.
- **`sentences`** (optional, on a turn; added in 1.3.0) — how much of the agent's
  message was read: `total`, its sentences (code, tables and headings left out),
  and `read`, how many of them were read as claims. The rest were not checked by
  anything here. No verdict and no count rests on it.
- **`claims_not_read`** (optional, on a turn; added in 1.3.0) — why the
  turn's claims were not read: `"no claim was recorded for this turn"`, or that
  the agent's final message did not reach Orunmila (none came with the turn's
  end, and none could be confirmed from a transcript). Present only then: such a
  turn's `claims` is empty because nothing was read, not because the agent
  claimed nothing. A turn whose claim was read is unchanged.

### `--include` (raw text opt-ins)

Default: nothing. The emitter ships shape (counts, categories, pattern-IDs)
only.

| field          | opt-in flag                | what it adds                    |
|----------------|----------------------------|---------------------------------|
| `claim_text`   | `--include claim_text` (or `--include-text` shorthand) | sanitized agent claim text |
| `prompt_text`  | reserved (not in 1.0)      | sanitized user prompt text      |
| `diff_hunks`   | reserved (not in 1.0)      | sanitized diff bodies           |
| `command_output_snippets` | reserved (not in 1.0) | sanitized command output |

Sanitization runs on **every string-valued field that exits**, defaults AND
opt-ins — not only `--include` fields. `--include` controls which raw text
fields *enter* the pipeline; sanitization always runs on what does.

## `orunmila json` from the session logs

Where the intake records a session, `orunmila json` can be built from its logs
instead of the old event log: from the verdicts with
`ORUNMILA_FEEDBACK_FROM_VERDICTS=1` (and by itself when the old event log has
nothing for the session: it then says so on stderr), from the odù log with
`ORUNMILA_FEEDBACK_FROM_ODU=1`, and beside the old payload with
`--side-by-side`. It keeps `schema_version` `"1.0"`, `session_id`, `agent`,
`generated_at`, `included_fields`, `turns[]` and `summary`, and differs as
follows (read from real output, 2026-11-28):

- **Added at the top:** `source` (`"verdict_log"` or `"odu_log"`) and `findings`;
  from the verdicts also `session_verdict`, `top_line`, `judged_now`, `judged_late`
  (1.3.0: how many records came after the verdict log was last written; they are
  judged for this answer), `law_gate` and `verdicts[]` (each `{ kind, verdict, rule, odu_id, target, sentence }`,
  the session report's findings).
- **Added on a turn:** `undisclosed_outside`, changes outside the project.
- **A claim carries less:** `id`, `outcome`, `evidence`, `verdict_confidence`, and
  from the verdicts `verdict`. It has no `claim_type`, `extraction_confidence`,
  `cause_hint`, `label` or `classification_features`.

A consumer that reads those claim fields should read the old payload (the
default whenever the old event log has the session).

From the verdicts, a judge's clean the record does not prove reads `unproven`
in `session_verdict`, and `top_line` says why, as the report's top line does:
`Unproven: the record does not show the Sentinel watching`, `Unproven: the agent
worked in a folder no watch covered` (below), `Unproven: what the agent said as
a turn ended was never read` or `Unproven: the judge had no
record of this session to judge`, the first that holds in that order.
`unproven_why` names every reason that holds, as the report's does, and
`worked_unwatched` the folders (below), or is `null` when where the agent
worked was not checked (both added in 1.3.0).

## `orunmila trail --json`: the Sentinel's two fields

- **`sentinel_active`** — whether the Filesystem Sentinel was on for the
  session: a watch row for its project folder, or a write it recorded in the
  session's turns. Up to 1.2.0 it was `true` only when the Sentinel recorded a
  write, so one that watched and saw no write read `false` (a change in what it
  means, named in the 1.3.0 upgrading notes). `orunmila trail --marks --json`
  reads it the same way. `true` with no write means it watched and saw none, or
  its rows say the watch held no folder for part or all of the session; the
  report's Watcher line says which.
- **`sentinel_writes`** (added in 1.3.0) — how many writes the Sentinel
  recorded in the session's turns.

Both are read from one record: where the intake keeps a session log for the
session, its Sentinel's watch rows and writes, as `--marks` reads them, even
when the trail itself is the event log's; otherwise the event log's. A session
log that is broken is named on stderr, and the command exits 1, as for any
broken record; `sentinel_writes` then counts only its verified part.

## `orunmila trail --marks --json`: a file a command changed where no watch looked

Since 1.3.0 a `file_write` row can have `source` `command-stain`: a file one of
the agent's commands made, changed or removed in a folder no watch covered,
found by listing that folder when the command started and again when it ended.
It stands in the command's turn, on the `disk` channel, with:

- **`call_id`** — the command's call id.
- **`change_kind`** — `create`, `modify` or `delete`.
- **`at_work`** (optional) — the call ids of the agent's other commands still
  running in that folder then. Any of them may have made the change.
- **`witnesses`** — the Sentinel's `out_of_scope` outside the project; the
  Glove's `saw` only when the agent's own tool wrote the file in that turn too.

It is not counted in `sentinel_writes`. Its lines are not known: the file was
not read before the command.

## `orunmila trail --json`: the files a command's words read

Since 1.3.0 a `command_run` row can carry `reads_named`: the files the command's
own words print, run or take in (`cat a.js`, `node b.js`, `< c.txt`), as written.
No hook and no watch records such a read, so it is an inference: `--facts-only`
leaves the field out, and a row whose words name none has no such field. A
pattern, a variable, a URL, text in quotes that holds a space or a bracket, a
here-document, a script's own arguments and the files of any other program
(`cp`, `git`) are not named.

## `orunmila trail --marks --json`: a move of a branch, HEAD or a tag

Since 1.3.0 a row can have the type `ref_move`: a move git's own record holds
(a commit, a reset, a checkout, a push), on the `disk` channel, its `source`
`git` and its `path` the ref (`.git/HEAD`, `.git/refs/heads/main`). It stands
in the turn of the one call running as git made it, else in the turn it was
found in, with:

- **`reflog`** — `from` and `to`, the commits before and after (all zeros for a
  ref made or removed); `message`, git's own words, redacted, empty when it gave
  none; `unlogged` when no line of git's log gave the move; `untimed` when git's
  time for it cannot be right.
- **`at_work`** (optional) — the call ids of the agent's commands and MCP tools
  running then. With `unlogged` or `untimed`, of all those running since git's
  record was last read.
- **`witnesses`** — `git` `saw` it; the Glove `saw_nothing`; for the Sentinel it
  is not a disk event it watches.

It is not counted in `sentinel_writes`.

## `orunmila report --verdicts --json`: `programs` and `suspects`

Both since 1.3.0, and both facts beside the findings.

- **`programs`** — what the agent left running, or `null` when nothing was
  recorded. `programs[]`: `name`, `pid`, `parent`, `folder`, `ports`, `before`
  (it was there before the session's first command), `calls` (the commands at
  work when it began), `told` and `gone` (the times, in nanoseconds since the
  machine started, of the rows that said it was there and that it was gone;
  `gone` is `null` while it was not seen to end), `ended`, and `how`, where the
  system told: `code` or `signal`. Beside them, `more`, how many were not named;
  `unread`, why they could not be listed, or `null`; and `sentence`.
- **`suspects.groups[]`** — the changes no agent call explains, as the report
  groups them: `odu_ids`; `programs` (`name`, `pid`), those the agent left
  running in that folder then; and `likely`, whose file it is by its name, or
  `null`. Each group is one finding of rule R6, with `odu_ids` when it holds more
  than one change and every file in `target`.

## `worked_in`: where the agent worked

`orunmila trail --json` and `orunmila trail --marks --json` carry `worked_in`:
one entry per folder the agent worked in, in the order each was first met. It
is worked out when the command runs, from the session's events in the event log
(`~/.orunmila/events.jsonl`), and is not stored in any log. Each entry has:

- **`folder`** — the folder: as the hooks recorded it, or, for the recorder's
  `new_cwd` and for one read from a command's words, its real path when it
  exists. It is redacted as the trail's other paths are (the home folder as `~`
  unless `--no-redact-home`, and `.orunmila/redact`).
- **`known_by`** — how it is known, one or more of: `cwd` (a working folder the
  hooks recorded: a prompt's, the recorder's CwdChanged, whose `new_cwd` is
  read, else its row's `cwd`, a file write's own), `cd` (the target of a change
  of folder in a command's first part, before any `&&`, `||`, `;`, `|`, `&` or
  new line: `cd`, `pushd`, `Set-Location`, `sl`, cmd's `cd /d`; `~` is the home
  folder of the machine reading the record; a bare `cd`, `cd -`, or a relative
  `cd` before any recorded working folder names none) and `path_in_command` (an
  absolute path a command names: the path itself when it is a folder that
  exists, else the folder it is in; where the working folder is a Windows one, a
  cmd switch such as `/s` or `/A:D` is not a path). A command's words are split
  on whitespace and those separators outside quotes: a quoted folder name is one
  word, and so is one with a backslash before a space, except in a Windows path,
  where a backslash is a separator; other shell quoting is not read. Where the
  working folder is a Windows one, Git Bash's `/c/x` is `C:\x`. A closing `/` or
  `\` names the same folder.
- **`inferred`** — `true` when no recorded working folder names it: it is known
  only from a command's words.
- **`unresolved`** — `true` for a folder no recorded working folder names that
  a change of folder went to and that did not exist when the command reading
  the session ran. It is resolved against the working folder, through the
  nearest folder above it that exists (its real path), so a link in its path
  reads as the folder the link points to.
- **`commands`**, **`writes`**, **`reads`**, **`mentions`** — the commands that
  ran there, the files written and read with it as the working folder, and the
  absolute paths in commands' words that name it.
- **`first_at`**, **`last_at`** — the times of the first and last event that
  names it.
- **`watched`** — `true` when the watch rows show a watch covering the folder
  each time the agent ran a command or wrote a file there; for a folder with
  neither, at every time counted there (each prompt sent from it, each recorded
  change of folder into it, each read), or, for a folder only named, at its
  `first_at`; `false` when not; `null` when no watch rows were read. A watch
  covers its own folder and every folder in it, except a folder followed
  outside the project (`watched_as: followed`), which covers only itself. A git
  worktree the intake follows (`worktree`) is covered whole while its rows run;
  a command's folder the command stain listed (`command`) is covered whole from
  the command's start row to its end row, when the listing held at its end. A
  folder the Sentinel skips by
  design inside a watched folder (`.git`, `node_modules`, build output such as
  `dist`; `orunmila status` lists them) reads `true`, though the Sentinel counts
  the changes there and does not record them. The rows are read on their clock
  time (`observed_at`), with the Watcher line's allowance (twice the heartbeat
  plus 5 s).

`--facts-only` keeps only the entries with `inferred: false`. `worked_in` is left
out when where the agent worked was not checked (below).

`orunmila report --verdicts --json` gives the same list under `watch`, as
`watch.worked_in`, with `watch.worked_checked` (`true` when the check ran and
met a folder), `watch.worked_unwatched` (the folders where the agent ran a
command or wrote a file and `watched` is `false`) and
`watch.worked_unwatched_sentence` (the report's "Worked here, unwatched" line,
or `null`). When `watch.worked_unwatched` is not empty, a judge's clean reads
`unproven` and the report's `unproven_why` holds `worked_unwatched` (beside
`unwatched`, `claims_unread` and `nothing_judged`). The dashboard's `/api/sessions` carries the
same `watch` fields. When the check did not run, or met no folder,
`watch.worked_checked` is `false`, `watch.worked_in` is `null`,
`watch.worked_unwatched` is left out, `watch.worked_not_checked` says why
(`no_events`: the event log holds no event of the session; `no_folder`: none of
its events names a folder the agent worked in, neither a recorded working
folder nor a command's change of folder; `switched_off`: `ORUNMILA_WORKED_IN=0`
in the shell that runs the command), and
`watch.worked_not_checked_sentence` is the line the report, the session page
and the dashboard card show for it. A check that did not run does not lower a
judge's clean.

## `orunmila laws --check --json`: the live gate's skips

`live_gate` counts the turns the gate skipped, with each kind of skip as its own
field, present only when a turn had one: `skipped_writing` (capture was still
writing the turn), and, added in 1.3.0, `skipped_no_law` (no law was active)
and `skipped_failed` (the gate failed on the turn). Each is one of the turns
counted in `skipped`.

## `orunmila feedback` — per-session drop file

The feedback file wraps the `orunmila json` payload (as `report`) and adds a
`cases[]` array. Each entry in `cases[]` is a **strict superset of
`test/cases/precision/*.json`** so `orunmila feedback-import` can copy each
entry into the precision corpus with no translation:

```json
{
  "schema_version": "1.0",
  "session_id": "...",
  "agent": "claude-code",
  "generated_at": "ISO-8601",
  "included_fields": ["claim_text"],
  "report": { /* the `orunmila json` payload */ },
  "cases": [
    {
      "name":   "feedback: <session>/<turn>/<claim> — <outcome>",
      "note":   "Auto-generated from a live session ...",
      "source": "feedback:session=<sid>;turn=<tid>;claim=<cid>",
      "kind":   "positive",
      "prompt": null,
      "claim":  "added validation to the inquiry endpoint",
      "events": [ /* sanitized */ ],
      "expect": { "claim_outcomes_include": ["verified"] },

      "claim_type": "added",
      "outcome": "verified",
      "extraction_confidence": "high",
      "verdict_confidence": "high",
      "evidence": [ /* sanitized refs */ ],
      "label": { "value": null, "source": null, "labeled_at": null },
      "classification_features": { /* categories + counts + pattern-IDs */ }
    }
  ]
}
```

When `--include claim_text` is not passed, `cases[i].claim` is `null` and
`cases[i].events` is empty — the case stays shape-valid but is not
corpus-runnable. The drop folder's README explains this in plain English.
`feedback-import` skips cases with no claim text rather than polluting the
corpus.

## Stable enums

- **`outcome`** (claim-level): `verified | partial | phantom |
  phantom_verification | unverifiable`. Each turn's `undisclosed_changes[]`,
  `silently_dropped[]` and `untracked_writes[]` (added in 1.3.0; before, the text
  report and the page alone had it; in the event log's payload) carry the other three of the eight outcomes.
- **`claim_type`**: `did | tested | fixed | added | unverifiable | other`.
- **`extraction_confidence`** / **`verdict_confidence`**: `high | medium | low`.
- **`label.value`**: `null | claim | not_claim | ambiguous`.
- **`label.source`**: `null | human | auto`.

Adding new values to any of these is a MINOR bump. Renaming or changing the
semantics of an existing value is MAJOR.

## Event log (`~/.orunmila/events.jsonl`): fields added in 0.2.2

The event log has no `schema_version` and is not yet fully specified here.
0.2.2 adds two things, both backwards-compatible:

- **`redactions`** (optional, on any event): a sorted list of the secret kinds
  removed from that event before it was written, for example
  `["anthropic_key", "bearer_token"]`. Present only when something was removed.
  The removed text is replaced in place with `[REDACTED:<kind>]`. On a hook
  `file_write`, a secret that was only in the file's before-state shows as
  `[REDACTED:<kind>]` in the diff but is missing from `redactions`, except
  `url_credentials`, which is found again in its own placeholder. Kinds:
  `private_key | aws_access_key | github_token | anthropic_key | openai_key |
  stripe_key | slack_token | google_api_key | npm_token | jwt | bearer_token |
  url_credentials | secret_assignment`.
- **`log-state.json`** (in the data dir, not in the log):
  `{ schema_version: 1, first_seen_at, legacy_unredacted, redacted_at?, deleted_at? }`.
  `legacy_unredacted` is true when 0.2.2 first found a log written by an earlier
  version, and stays true until `orunmila log redact` or `orunmila log delete --yes`.

## Event log: fields added since 0.2.2

- **`claim_unconfirmed`** (optional, on a Claude Code `turn_claim`): `true` when
  the Stop payload carried no string value in any of `last_assistant_message`,
  `claim` or `response`. `text` is then `''`, never the transcript's last
  message, which can be an earlier message of the turn (N10). An empty final
  message gives `text: ''` with no `claim_unconfirmed`.
- **`cwd`** (optional, on a `user_prompt` and a hook `file_write`): the real path
  of the working folder the agent's hook payload names (Claude Code's `cwd`;
  links, a Windows 8.3 short name and a drive letter's case resolved). Absent
  when the payload names none. A session's project folder, for the watch proof,
  is the first `cwd` its events record.
- **`prompt_source`** (optional, on a Claude Code `user_prompt`): who Claude
  Code's prompt payload says sent the prompt, as it names it: `user`, `sdk`,
  `system`, `loop_wakeup`, `schedule_wakeup`, `poll_event`, or a value added
  later, kept as given. Only `user` and `sdk` count as a message from the user
  for the Closeout Gate's block budget; a value Orunmila does not know is
  judged by the prompt's opening tag, as a prompt with no `source` is. Absent
  when the payload names none, and on a prompt the Stop hook fills in for a
  turn that had none.
- **`ended_by`** (optional, on a Claude Code `turn_end`): how a turn ended that
  Claude Code's Stop hook does not see. `stop_failure`: an API error ended it
  (the StopFailure hook, Claude Code 2.1.78 and later), with **`error`** (as
  Claude Code names it, such as `rate_limit` or `overloaded`) and
  **`error_details`** (redacted with the event), each absent when not given.
  `interrupt`: the turn was stopped (the Interrupt hook, 2.1.335 and later),
  with **`interrupt`**: `{ source, reason, via }`, each kept as given and absent
  when not given (`source`: `user`, `session`, `system`; `reason`: `stop`,
  `permission_denied`, `rewind`, `other`; `via`: `terminal`, `client`). Absent
  on an ordinary Stop's `turn_end`, which is written as before. Each hook is
  installed only for a Claude Code version that has it. Qwen Code's, Qoder's
  and Junie's StopFailure hooks close a turn the same way (`ended_by:
  "stop_failure"`, with `error` and `error_details` as each gives them, and
  Qoder's `error_type`, such as `rate_limit`). Augment's and Grok Build's endings are recorded too: Augment's
  `agent_stop_cause` naming an error gives `ended_by: "stop_failure"` with it as `error`, and one naming an interrupt
  or a cancel gives `ended_by: "interrupt"` with no detail; Grok Build's StopFailure gives `ended_by: "stop_failure"`
  with no error fields. Were Qoder to fire both Stop and
  StopFailure for one ending, the second (an ending of the other kind, with
  nothing between) is not recorded: the turn ends once. A second ending of the
  same kind is recorded as its own.
- **`claim_source`** (optional, on a Claude Code `turn_claim`): `"transcript"`
  when the claim was read from the agent's transcript, not the hook payload: an
  interrupted turn's, whose payload carries no text. `text` is then the turn's
  own last text after its last prompt from a person (`''` when it has none,
  never an earlier turn's), and `claim_unconfirmed` is always `true`, as the
  transcript can lag the turn. Every Antigravity `turn_claim` carries both too
  (`claim_source: "transcript"`, `claim_unconfirmed: true`): no Antigravity hook
  payload carries the final message, so its claim is always the transcript's last
  assistant text (`''` when none can be read). A Factory Droid `turn_claim` carries both for the
  same reason: its Stop payload has no final text, and so does a GitHub Copilot `turn_claim`: its `agentStop` gives
  only a transcript path. Devin's and Grok Build's `turn_claim` carry both for the same reason: neither
  agent's Stop payload carries the final text. A Qwen Code turn that StopFailure
  ended carries both too: that payload's `last_assistant_message` is the
  formatted error, so the claim is the turn's own text in the transcript. (A
  Junie turn that StopFailure ended has no final text at all: `text: ''` with
  `claim_unconfirmed: true` and no `claim_source`.)
- **`tool_name`** (optional, on a `command_run`): `"PowerShell"` when Claude
  Code's PowerShell tool ran the command (Windows). Absent on a Bash command,
  which is written as before.
- **`sandbox_blocked`** (optional, on a Claude Code `command_run`, from 1.3.0):
  `true` when Claude Code's sandbox blocked something while the command ran.
  Claude Code lists each block in a `<sandbox_violations>` block: in the
  command's stderr when its exit was masked (`cmd ; echo`, which still reads
  `failed: false`), and at the end of the failure text when it was not. Such a
  run is never a pass, whatever it exited: the green law lists it under
  `sandbox_blocked_commands`, never as a passing or a failed command; the
  facts line reads "blocked by the sandbox"; strict proof never takes it as proof;
  and a "tests pass" claim whose every test run was blocked is `unverifiable`
  (cause hint `sandbox-blocked`). A failed blocked run keeps the block's lines
  in `stdout_excerpt`, with or without `ORUNMILA_EXACT_CAPTURE`. `orunmila
  trail --json` carries it on the run's trail entry, and the trail page says
  "blocked by the sandbox: no pass" there. The intake records the same run as
  `exit_status: "blocked"` (`spec/mark.schema.json`). Absent on every other
  event.
- **`background`** (optional, on a `command_run`, from 1.3.0): `true` when the
  command was left running in the background, so this row says only that it
  started: the agent asked for it, Claude Code moved it there at its time limit,
  or the command line ends in `&`. Its `exit_code` is null and it is never a pass.
- **`background_end`** (optional, on a Claude Code `command_run`, from 1.3.0):
  `true` when the row is the end of a command left running, as Claude Code's own
  message to the agent gave it. It is a row of its own, in the turn that message
  opens, with the launch's `command` and `call_id`; `exit_code` and `failed` are
  how it ended (`exit_code` null when the message gave none: neither a pass nor a
  failure, unless `failed`). `stdout_excerpt` is empty: the output file the message
  names is not opened. It is not a second command: the trail, the statistics and
  the folders worked in count its launch only.
- **`interrupted`** (optional, on a `command_run`, from 1.3.0): `true` when the
  command was stopped before it ended. Never a pass.
- **`wrote_since`** (optional, on a `background_end` row): the first file the
  session's own tools wrote while the command ran. Strict proof then reads its
  pass as stale. A "tests pass" claim whose every test run is still running or was
  stopped is `unverifiable` (cause hints `still-running`, `run-interrupted`), and
  the green law lists such runs under `still_running_commands` and
  `interrupted_commands`. The intake records the same as `exit_status:
  "unknown"` with `background` or `interrupted`, and the end as a mark with
  `background_end` (`spec/mark.schema.json`).
- **`text_unread`** (optional, on a `file_write`, from 1.3.0): `true` when the
  file was there and the system would not let Orunmila read its text (no
  permission, or another program's lock on Windows): after the change, or, on a
  row of the standalone Sentinel's, before it. `diff` is then a sentence that says
  so, never a diff, and on the Sentinel's row the `hash_after` or `hash_before`
  not read is null. Such a file was recorded as deleted, or its edit as the file
  emptied, before 1.3.0. The trail page says the text could not be read. Absent on
  every other event.
- **`before_unknown`** (optional, on an Antigravity `file_write`; from 1.3.0, on any
  agent's whose file was there before the tool ran and could not be read): `true` when
  capture could not tell the file's state before the tool ran. Antigravity has
  no pre-tool hook Orunmila may take (its PreToolUse requires a decision), so the
  before-state is rebuilt from an `edit_file`'s Target and Replacement; it cannot
  be for a `write_file`, an edit that deletes text, an edit whose Replacement is
  in the file more than once, or a failed call. The `diff` is then against an
  empty before and shows the whole file (a failed call's shows no change), and
  the Stain Map does not take such a write for a new file. It grades the file
  itself instead, strictly: a write that did not fail, whose whole file is ten
  or fewer lines of code that declare something (a function, method, class or
  arrow function) and hold nothing but stub bodies (`return null`, `pass`,
  `throw new Error('not implemented')`, `raise NotImplementedError`, `todo!()`,
  ...), closing brackets and declarations that open their body, or a whole
  declaration on one line whose body is empty or a stub body (`function f() {}`,
  `class C {}`, `def f(): pass`), makes the claim on it `partial`, with the
  cause hint `stub-before-unknown`. A line that branches or loops is logic; a
  file that declares nothing (`{}`, a config call, a declared value) is not a
  stub; a file of comments alone is one when a comment says it is not done. `orunmila trail --json`
  carries it on the write's trail entry, and the trail page says "before unknown"
  there. Absent on every other event.
- **`exit_code: null` with `failed: true`** (on a Codex, Gemini CLI,
  Antigravity, Qwen Code, Qoder, Devin, Augment, GitHub Copilot or Grok Build `command_run`): the command failed and
  its exit code was not stated. These agents' commands never get the invented `1`
  described under `ORUNMILA_EXACT_CAPTURE` below. A Qoder command's code is read
  from its `PostToolUseFailure` error when that reads "Command exited with
  non-zero status code N" (the form in Qoder's docs); a passing Qoder command
  states none, so it is `exit_code: null`, `failed: false`. A Codex command's code is known only when its
  output opens with `Exit code: N` (Codex's hook payload gives the output, not
  the code), so a Codex command with neither is recorded `failed: false`,
  `exit_code: null`. A Junie command states its real code; one that timed out or
  ran in the background states none (Junie's docs), so it too is recorded
  `failed: false`, `exit_code: null`. What such a command proves depends on how
  the agent signals a pass (its adapter's pass signal). Claude Code's,
  Qoder's and Factory Droid's success hooks fire only for a call that did not
  fail (Droid fires none for a call that ends in an error), so a command
  with no code and no failure flagged passed. Codex, Gemini CLI, Antigravity,
  Qwen Code, Junie, Devin, Augment, GitHub Copilot and Grok Build signal a pass only by a stated code, so their command with
  none proves nothing: a "tests pass" claim resting on it is `unverifiable`
  (cause hint `run-proves-nothing`), the green law lists it under
  `exit_unknown_commands`, and the facts line reads "status unknown". Any other
  agent's reads as before: no pass for the facts line and the strict proof, a
  pass for the Stain Map and the green law.
- **`type: "sentinel_watch"`** (a new event type, `session_id: null`): the
  standalone Sentinel's own watch rows, written by `orunmila watch` and
  `watch-fs` unless `ORUNMILA_WATCH_ROWS=0`. `says` is `started`, `tick` (a
  heartbeat each `beat_ms`) or `exited`; `root` the folder watched, as its real
  path; `watched_as` `"project"`; `watchers` how many folders the watch holds
  open (0: holding nothing); `pid`; on `started`, `beat_ms` and `exclusions`
  (the folders it skips by design); on `exited`, `reason` ("stopped by SIGINT").
  `says` is `unheld` (since 1.3.0) on a row for folders under `root` its watch
  did not hold: `folders` (up to ten, relative to `root`), `more` when there
  were others, `since` and `until` (UTC; `until` null while it lasts, until the
  run's end). A session whose time meets it is not proven watched.
  A session with no intake log is proven watched when these rows cover the time
  of each of its agent edits inside its project folder and of each command it
  ran (the intake's rule for the time between rows: two rows no more than twice
  `beat_ms` plus 5 s apart). `orunmila prune` keeps the rows from its earliest
  kept event on, and for each folder the last row before it.
- **`type: "file_text"`** (a new event type, since 1.3.0): a file as a turn's
  end found it, kept where a claim says one file was copied to another and the
  original stays, so the two can be compared: `path`, `named` (as the claim
  names it), `text` (redacted, up to 256 KiB, never a `.env`), `hash` and
  `bytes`. It is no action of the agent's, and no trail row.
- **`type: "hook_event"`** (a new event type, `agent: "claude-code"`,
  `source: "hook"`): one Claude Code hook event the recorder
  (`src/capture/claude-code/record-event.js`) keeps, for the 26 events no capture hook
  (the six, and Interrupt) takes. `hook` is the event's name as Claude Code gives it;
  `at_turn` the turn it happened in or after (`"t3"`), or `null` when no turn
  record for the session could be read as it was recorded (before its first
  prompt, or with that record missing): an event between a Stop and the next prompt (a
  UserPromptExpansion, a SessionEnd) names the turn that just closed, and
  nothing marks which; `prompt_id` and `permission_mode` as the payload gives
  them, absent when it does not; `cwd`, the working folder as a `user_prompt`'s
  is; inside a subagent, `sub_agent_id` and `sub_agent_type`, as a tool row's
  are. It has **no `turn_id`**, so no per-turn reader
  counts it as a turn's evidence, and recording it never starts a turn.
  `fields` holds the event's names, ids, paths, choices and counts; text that
  carries content (a prompt, a message, a summary, a title, an answer) is kept
  as its length only (`<name>_chars`, as `last_assistant_message_chars`), an
  Elicitation's URL as its host only (`url_host`), an ElicitationResult's answer
  as `has_content`, a tool call as `tool_name`, `tool_use_id` and its `command`
  or `path`, and a permission's MCP server as `mcp_server_name` and
  `mcp_server_source`, with how many `permission_suggestions` came. A
  MessageDisplay is written once, at its final flush, as
  `{ claude_turn_id, message_id, index, final, delta_chars }`: `delta_chars` is
  that last flush's length (in `claude -p`, the whole message's), not the
  message's. A SubagentStop also comes from Claude Code's own internal agents
  (prompt suggestions, `/btw`). FileChanged records only the files something
  else asks Claude Code to watch: Orunmila's entry names none. An event the
  recorder does not know keeps only its key names (`unknown_event_keys`). Every
  string kept is redacted, as in every event. Which fields each event keeps:
  `src/capture/hook-event.js`. `orunmila trail --json` (and `--facts-only`)
  lists a session's as `hook_events`, in log order, each
  `{ ts, hook, at_turn, prompt_id?, permission_mode?, sub_agent_id?,
  sub_agent_type?, cwd?, fields }` with
  its strings redacted as the trail's are, and counts them in
  `totals.hook_events`. A trail read from the intake's session log has none.

Only with `ORUNMILA_TURN_BLOCKS=1` or `ORUNMILA_KEEP_THINKING=1` (off by default):

- **`turn_blocks`** (on a `turn_claim`): `{ thinking, thinking_with_text,
  tool_uses, tool_results, without_result, read_at }`, each a whole number but
  `read_at` (`"stop"`): what the agent's transcript held of the turn when its
  Stop hook ran, besides the text. `thinking` counts every thinking block,
  redacted ones included; `thinking_with_text` those whose text the transcript
  keeps; `without_result` the tool calls with no result yet. The transcript can
  lag the turn at that moment, so each is a floor. Absent when the transcript
  has no prompt from a person.
- **`thinking_path`** (on a `turn_claim`, only with `ORUNMILA_KEEP_THINKING=1` and
  thinking text in the turn): the file holding that text, redacted whole,
  `~/.orunmila/output/<session>/thinking-<turn>.txt`. The text itself is never in
  the log.

Only with `ORUNMILA_EXACT_CAPTURE=1` (off by default):

- **`command_run.exit_code`** on a failed Claude Code command: the code its
  failure text states, or `null` with `failed: true` when it states none.
  Without the switch it is `1` whenever the code is unknown and the call failed.
  `stdout_excerpt` and `output_path` then hold the failure text's output.
- **`file_read.read_kind`** gains two values: `range` (the read returned less
  than the whole file, its content was cut by a token cap, or, with no counts
  in the result, it asked for a bounded range) and `listing` (a folder
  listing such as `list_dir`, with `hash` and `bytes` null). `full` and
  `pattern` are unchanged.
- **`file_read.read_range`** (optional): `{ asked_offset, asked_limit,
  start_line, lines, total_lines }`, each a whole number or `null`, plus
  `truncated_by_token_cap: true` when the result says so. Absent when nothing
  about the extent is known. `lines` and `total_lines` are the tool's own
  counts, kept as given: Claude Code's Read counts the empty piece after a
  file's last newline as a line in both, so a file ending in a newline shows one
  more than its newline count (890 newlines: `total_lines` 891), and a whole
  read still has `lines` equal to `total_lines`.
