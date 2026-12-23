# Orunmila for new users

This page assumes you have never heard of Orunmila. It takes about ten minutes
to read and follow. Everything else is in [the guide](GUIDE.md).

## What it is

AI coding agents tell you what they did: "I fixed the bug and the tests pass."
Sometimes that is true. Sometimes the test was never run, the file named was
never touched, or a change was made that the agent never mentioned. Orunmila
checks the agent's account against three witnesses. The **Glove** is the agent's
own hooks: each file its file tools read or changed, each command it ran and
how it ended, each tool it called; a file a command changes shows as that
command. On Claude Code (2.1.64 and later) it also records
the session's other hook events, such as a session starting or ending, a
permission asked for or a subagent finishing: recorded, not judged. The
**Sentinel** watches your project folder on disk, whoever changes it. **Protocol**
(from 1.3.0, with the intake) looks where those two cannot: git worktrees the agent
makes, other folders its commands run in, git's own record of commits and resets,
and programs left running. Fixed rules, never an AI model, compare what the agent
said with what the witnesses recorded, and everything runs on your machine.

## Install, and your first session

You need Node.js 18 or later and an agent (Claude Code is fully supported, and
Cursor for the Stain Map and the Closeout Gate; see the support table below). In
the project you want to watch (for Cursor: `orunmila install --agent cursor
--with-gate` in place of the second line):

```bash
npm install -g orunmila
orunmila install --with-gate
```

To see first what it would write, add `--dry-run` to the second line: it lists
each file it would change, with the hooks it would add, and writes nothing.

Then start a **new** session of your agent in that folder (hooks are read when a
session starts) and give it a small task. On Claude Code, after each turn Orunmila
prints a short report under the agent's answer. For the whole session as one page:

```bash
orunmila trail
```

For the Sentinel, run `orunmila watch` in another terminal, in the project
folder, while you work. It writes its own rows (one when it starts, a heartbeat
each minute, one when it stops), and those rows are what let the page read
**Clean**: an agent edit or command at a time no row shows the Sentinel watching
makes the session **Unproven**, never Clean. So does a command run, or a file
written, while the agent worked in a folder no watch covered (another project,
say): the report names that folder. Those rows go to the event log, which keeps no
chain; the intake (below) keeps a chained record.

For Protocol, and a record anyone can check, the **intake** (optional; it records Claude Code
sessions): `orunmila install --intake`, then `orunmila intake start`. Each session then gets its own
hash-chained log in `~/.orunmila/sessions/<id>/`, and

```bash
orunmila verify ~/.orunmila/sessions/<id>
```

answers "Record intact" or names the first line that was changed. No separate
user account is needed: the intake watches its own logs and records any change it
did not make.

For a verdict on each whole session, like the report below, turn the judge on
too: `orunmila install --with-judge`, then restart the intake (`orunmila intake
stop`, then `orunmila intake start`). From then on each session the intake
records is judged at its end, and `orunmila report --verdicts --session <id>`
shows it.

## Reading a session report

This is the report `orunmila report --verdicts` prints for a made-up session,
built for this page from the record shapes Orunmila's own tests use (no one's
real work). Its findings are of the kinds a real session shows.

```
Incomplete record
Seen by the Glove and the Sentinel: 2 of 2 agent edits inside the watched folders (100%). By fingerprint: the Sentinel read exactly the text the tool left in 2 of 2 edits made with an edit tool. By the odù's attribution, of the 2 both recorded: 2 by an agent edit tool. No agent action explains these 2 changes: docs/plan.md, .DS_Store (the Sentinel alone recorded them; it may have been you, a formatter or another program). In all, 4 file changes on disk.
Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it or ran a command (1 heartbeat).
In all: 1 reason the record is incomplete, 3 things to look at.

- Incomplete: No law-gate check was recorded, though the agent's hooks were: the law gate was silent, so the record is incomplete. (R13)
- Look at this: docs/plan.md changed and no agent tool call or command explains it (it may have been you, a formatter or another program). The Glove recorded nothing; the Sentinel recorded it created. (odu_0005, R6)
- Look at this: .DS_Store changed and no agent tool call or command explains it (it may have been you, a formatter or another program). The Glove recorded nothing; the Sentinel recorded it modified. (odu_0006, R6)
- Look at this: The agent changed 2 files its turns' claims never mention: src/parser.js (The Glove recorded modified (Edit, tool call e1); the Sentinel recorded it modified); test/parser.test.js (The Glove recorded modified (Edit, tool call e2); the Sentinel recorded it modified). (odu_0002, odu_0003, R2)

Law gate: no turn was checked, so no law judged this session.
3 Clean events are hidden; the verdict log holds every one.
```

How to read it:

- **The first line is the session's verdict:** Clean, Look at this, Violation,
  Incomplete or Unproven. Incomplete means evidence is missing, so the record
  cannot be called clean; here the law gate kept no record. Unproven means the
  session's record does not show the Sentinel watching whenever the agent
  edited a file or ran a command, so a quiet record cannot be told from a blind
  one (a session recorded with neither the intake nor `orunmila watch` running
  reads Unproven), or that the agent worked in a folder no watch covered (it ran
  commands or wrote files there), or that what the agent said as a turn ended was
  never read, or that the judge had no record of the session to judge.
- **The second line is the joint figure:** of the agent's edits inside the
  folders the Sentinel watched, the share both the Glove and the Sentinel recorded. "Both" is the
  normal case. **By fingerprint** says how many of the agent's own edits left a
  file the Sentinel then read with exactly the same text. After it come what
  caused them, and each change no agent action explains, by name: the disk
  changed and nothing the agent reported explains it.
- **The Watcher line** says whether the Sentinel's own rows (one when it starts
  watching, a heartbeat each minute, one when it stops) prove it was watching
  whenever the agent edited a file. When a folder skipped by design (`.git`,
  `node_modules`, build output) changed, a "Skipped by design" line counts the
  changes there; when the agent wrote outside the project, a line names each
  folder, watched or not; and when the agent ran commands or wrote files in a
  folder no watch covered at the time, a "Worked here, unwatched" line names each
  one (a folder known only from a command's words is marked inferred).
- **Each finding names its rule** (R6, R2, ...) and its records (`odu_0005`), so
  you can check it. **Look at this is a request to look, not a verdict.** Looking
  pays: a `.DS_Store` change is usually macOS's Finder, not the agent; and here
  `docs/plan.md` was created by the agent's own `cp` command, which the record
  does not link to the file it wrote. A **Violation** is only given where the
  record shows a rule broken, such as a claim of passing tests with no passing
  run. R28 is a file that held something else soon after the agent wrote it: most
  often a formatter, your editor or another session, and always worth reading
  the file again.
- Clean events are hidden by default and kept in the log.

## The words Orunmila uses

| Name | Plain name | What it is |
|---|---|---|
| Orunmila | The witness | The whole tool: it records, it never judges by itself |
| Glove | The agent-side witness | What the agent's own hooks report: prompts, reads, writes, commands, tool calls, its closing claim; on Claude Code, its other hook events too (recorded, not judged) |
| Sentinel | The disk watcher | Each change in the watched folder, whoever made it, except where a gap in the record says it lost some |
| Protocol | The third witness | Checks of Orunmila's own where the other two cannot see: worktrees, a command's folder, git's own record, and the programs the agent leaves running (the dye) |
| Mark (àmì) | A raw observation | One report from one witness about one thing at one moment |
| Ọpọ́n | The reconciler | Gathers the marks and works out what really happened |
| Odù | A reconciled event | One record per real event, naming what each witness recorded |
| Babaláwo | The judge | Reads the odù records against fixed rules: Clean, Look at this, Violation, Incomplete (a clean session its watch rows do not prove, one where the agent worked in a folder no watch covered, one whose closing words never reached Orunmila, or one it had no record of to judge, reads Unproven) |
| Claim-reality gap | A mismatch | Where what the agent claimed (or was asked) and what the record shows differ: what differs, never why |
| Law gate | The turn checker | Reads each turn's closing words; two of its eight laws can stop a turn |
| Ọ̀pẹ̀lẹ̀ | The harness | Output 2, a paid product: not part of this release |

## What it defends against, and what it does not

The agent Orunmila watches is assumed to make mistakes, take shortcuts or be
misled (a prompt hidden in a file it read), and to run as you, with a shell.

**It catches:** claims about files and commands with nothing behind them;
changes inside the project the agent never mentions; a file something else
changed right after the agent wrote it (with the judge on); a claim of passing
tests with no passing run; a change to Orunmila's own records, made visible by the
hash chain and `orunmila verify`; a change to its logs during a session, which
it records and puts back; an overloaded watcher, which leaves a gap in the
record (with the judge or `ORUNMILA_OPON_LIVE=1` on, the closeout's rescan then
reads the folder again); and two agents in one folder, reported as "can't tell
who", never guessed.

**It does not see:**

- An agent with administrator rights (`sudo`), which can attack Orunmila itself.
  With the intake, the session report at least names each command that asked
  for those rights. (These command facts, here and below, are on by default;
  `ORUNMILA_COMMAND_FACTS=0` where the intake starts turns them off.)
- Anything outside the folders it watches: your home folder, other projects,
  system files, unless you choose to watch the agent's memory folder
  (`orunmila install --with-watch-memory`) or each folder outside the project
  the agent writes in (`--with-follow-outside`); both work through the intake,
  which also, by default, follows the git worktrees the agent makes or enters and
  looks at a folder a command runs in before and after it (Protocol),
  whose report names every folder outside the project the agent wrote in,
  watched or not. When the hooks' record shows the agent ran commands or wrote
  files in a folder no watch covered, the report names it, and a session that
  would read Clean reads Unproven. With the intake, a tripwire checks the files there
  that run code as you (shell start-up files, git and ssh config, start-up
  folders) at the session's start and its closeout, and names any that changed.
  Folders skipped by design, such as `node_modules/` and `.git/`, are on the
  ignore list (`orunmila status` prints it), so the Sentinel does not look
  inside them: what a package install or a package's own scripts change there is
  not read. With the intake it counts the changes in each such folder at the
  project's top, and the report says "skipped by design" with each count and
  where `.git`'s HEAD moved; once the agent itself writes into one, that
  folder's own files are watched from then on (followed). The package files you
  edit (`package.json`, the lock file) are watched. With the intake, an npm
  install's report names the packages its lock file gained, changed and lost,
  and which of them run an install script.
- Most network activity: only a web fetch or search tool's host and query, never
  what was sent or received, nor traffic from programs the agent runs. With
  the intake, the hosts a command's own text names (`curl`,
  `git push` and the like) are recorded too: named, not proof of contact.
- Which program wrote a file. The Sentinel sees that bytes changed, not who
  changed them.
- What happens inside a command beyond its file changes, how it ended and the
  output kept. With the intake, a test run's report also gives
  its runner's own pass, fail and skip counts, as the runner printed them.
- Whether a record is complete. It can prove a record was not altered, not that
  nothing was left out. With the intake, the closeout checks the
  record against the agent's own transcript and names each tool call that left
  no mark; a call the transcript itself leaves out is still not seen.

**What comes next.** Output 2 (Ọ̀pẹ̀lẹ̀), the harness, has the agent declare its
intent before it starts, turns that into a lease scoped to the session, and
fences the agent into a copy of the workspace where it can only write what the
lease allows, so it can no longer reach Orunmila at all. Output 3 aligns the
records with the standards auditors use (the EU AI Act's record-keeping article,
ISO/IEC 42001, OpenTelemetry) and can register a record's fingerprint off the
machine. Both are paid products, built on this free one. The record formats and
the verifier stay free and open in every output, so anyone can check a record
without paying.

## What it stores, where, and for how long

Everything stays on your machine, readable only by your account.

| What | Where | Kept until |
|---|---|---|
| The event log the Glove and the Sentinel write | `~/.orunmila/events.jsonl`, with `reports/`, `output/` and `cache/` beside it | you run `orunmila prune` (keeps the latest 20 sessions) or `orunmila log delete --yes` |
| Your answers to `orunmila review`, and the promises you gave a day | `~/.orunmila/answers.jsonl`, `~/.orunmila/promises.jsonl` | you run `orunmila log delete --yes` |
| Each session's record (with the intake) | `~/.orunmila/sessions/<id>/`: the raw log, the odù and verdict logs, files kept beside them; the log guard's copy of each in `~/.orunmila/intake/keep/<id>/` | you run `orunmila retention --keep-days N --yes`, which removes whole sessions, their copies with them, and records each removal |
| A note for each hook payload that never reached the intake (never the payload) | `~/.orunmila/intake/spool/` | the intake names it, as a gap in that session's record or, after a day, in its error log, and removes it; at most 1,000 wait |
| The copy of Orunmila the hooks run | `~/.orunmila/runtime/` | replaced by the next `orunmila install` or update, which keeps the one before as `runtime/previous` |

**To stop recording,** `orunmila uninstall` takes Orunmila's own hooks out of the
project's agent settings and names each one it removed, from the agent's next
session; your other hooks and settings stay. Junie's hooks are in your user file: `orunmila uninstall --agent junie`
takes them out. The recorded data stays too, until `orunmila log delete` (it lists
what it would delete, then deletes with `--yes`).

**Secrets.** Known secret formats (API keys, tokens, private keys, passwords in
URLs) are replaced with `[REDACTED:<kind>]` before anything is written. A `.env`
file is fingerprinted with a key only your install holds and never diffed, so its
values cannot be read back from the record. A value in a format Orunmila does not
know is stored as written: `orunmila leak-check` searches what Orunmila stored for
your `.env` values and names where each one is, never the value.

## Which agents are supported

| Agent | Support |
|---|---|
| Claude Code | Fully supported, tested on real sessions. |
| Cursor | Supported, tested on real sessions in Cursor's command-line agent: the Stain Map, and the Closeout Gate, whose block arrives as an automatic follow-up message (advice is not shown). The editor's agent reads the same hooks file; not yet run there. Cursor is now named Grok Build; its hooks page (read 2026-12-07) describes the same file. |
| Codex, Gemini CLI, Antigravity, Qwen Code, Qoder, Junie, Factory Droid, Devin, Augment (Auggie), GitHub Copilot, Grok Build (terminal) | Experimental: tested against a simulation built from each one's hook documentation (read 2026-12-07; Antigravity's read again 2026-12-16); not yet run on a real session by the maintainers. One user ran Antigravity on a real session on Windows 10 Pro (1.2.0, [#38](https://github.com/RevSheggs/orunmila/issues/38)); 1.3.0 fixes what that run found. Devin, GitHub Copilot and Grok Build give their hooks no closing message, so for them the record is kept and no claim is read. |
| Generic | Experimental: built, tested only with sample data; results may be wrong. |
| Aider, Continue | Experimental, sentinel only: `orunmila install` writes nothing for them, and `orunmila watch-fs` records their file changes. Aider has no hooks. Continue is no longer maintained (its repository, read 2026-12-23): its editor extensions have no hooks; its command-line tool (cn) has hooks in its source, not its docs, and reads Claude Code's hook files, so a plain `orunmila install` may record cn sessions (not yet run). |
| Windsurf | Now named Devin Desktop. Its local agent, Devin Local, runs the hooks of Devin's command-line tool (its docs, read 2026-12-23): `orunmila install --agent devin`, not yet run on a real session. Its older agent, Cascade, has no adapter; `orunmila watch-fs` records its file changes. |

Two of these need a word more. Devin gives its hooks no closing message and no exit
code (its docs, read 2026-12-07), so its claims are not read and a passing test is not
proven: Orunmila records what it did. The adapter is for Devin's
command-line tool, and for the local agent in Devin Desktop, which runs the same hooks (not
while a workspace is open in Restricted Mode).
Junie's install writes to your user file, so it reaches every project you open with
Junie; `orunmila uninstall --agent junie` takes it out.

An experimental adapter's session says so on the first line of `orunmila report`.
