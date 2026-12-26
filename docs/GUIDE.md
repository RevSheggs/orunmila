# The Orunmila guide

The [README](../README.md) is the way in. This is the reference: every install route, every lens, law and switch,
the commands you use most, how each number was measured, and every known limit; `orunmila <command> --help` gives each command's own. Each section stands on its own.

Every measurement here comes from one user's machine, mostly Claude Code: a case study, not a benchmark.

## Contents

- [The three lenses](#the-three-lenses)
- [Quickstart: every route](#quickstart-every-route)
- [See it first (zero setup)](#see-it-first-zero-setup)
- [The trail page, and other recent changes](#the-trail-page-and-other-recent-changes)
- [How accurate is it?](#how-accurate-is-it)
- [Why this exists](#why-this-exists)
- [The Stain Map: what it catches](#the-stain-map-what-it-catches)
- [The Closeout Gate](#the-closeout-gate)
- [Session verdicts (Babaláwo, the judge; off by default)](#session-verdicts-babaláwo-the-judge-off-by-default)
- [Supported agents](#supported-agents)
- [What it cannot see](#what-it-cannot-see)
- [Machine-readable output + feedback loop](#machine-readable-output--feedback-loop)
- [Cross-agent comparison](#cross-agent-comparison)
- [Architecture: how agent-agnostic works](#architecture-how-agent-agnostic-works)
- [No AI judges the agent](#no-ai-judges-the-agent)
- [Honesty about v0 (implementation notes)](#honesty-about-v0-implementation-notes)
- [Sharing a report (privacy)](#sharing-a-report-privacy)
- [Prior art / what this isn't](#prior-art--what-this-isnt)
- [Further reading](#further-reading)

## The three lenses

Orunmila does three different jobs. They install separately, because which one you want is genuinely not
predictable: some people want the record, some want the refusal, some want a verdict on each whole session,
and the ones who want more than one want to switch them on independently.

|  | **The Stain Map** | **The Closeout Gate** | **The Babaláwo** |
|---|---|---|---|
| what it does | records + reports | **refuses** | judges each session's record |
| when | after each turn | before a turn is allowed to end | at each session's closeout |
| can it stop the agent? | never | yes — 2 of its 8 laws block | never |
| agents | every agent with hooks | `claude-code` and `cursor` | `claude-code`, through the intake (a preview) |
| install | `orunmila install` | `orunmila install --with-gate` | `orunmila install --intake`, then `orunmila install --with-judge` |
| add to an existing install | — | `orunmila install --gate-only` | `orunmila install --with-judge` |
| turn off | — | `ORUNMILA_LAWS=off` in your own shell (one session) | `orunmila install --without-judge` |
| read it | `orunmila trail` | `orunmila laws` | `orunmila report --verdicts` |

```bash
orunmila lenses        # the three side by side, and which you have installed right now
```

**The Stain Map** is the retrospective lens: it stains everything the record
holds of the agent's work, reconciles each claim against that record, and hands
you a colour-coded map of where to look. It never refuses anything. Use it when
you want to know what your agents did, as far as the record shows.

**The Closeout Gate** is the preventive lens: it runs on the Stop hook (Cursor's
stop hook too) and can refuse to let a turn end on a claim the turn's own evidence
doesn't support. Use
it when you want the agent to fix its own story before it hands work back.

**The Babaláwo** is the judge. At each session's closeout it reads the intake's sealed record and gives every
event, and the session as a whole, a verdict: **Clean**, **Look at this** or **Violation**, each naming what
the witnesses recorded (the session **Incomplete** when evidence was lost, and **Unproven** in the report and on
the pages when its log does not show the Sentinel watching, or when the agent worked in a folder no watch covered).
It never refuses anything, and no AI model is involved: its rules are fixed code over
the record. It needs the intake, a preview in this release:
`orunmila install --intake`, then `orunmila intake start`. `orunmila install --with-judge` turns it on from the
intake's next start, and with it the record it reads (a baseline at each session's start and the session's odù
log). Session verdicts, below, has the rest.

One dependency between them, stated plainly: the gate judges the events the
Stain Map records, so the gate needs the Stain Map underneath it. The Stain Map
is useful entirely on its own. `--gate-only` will tell you if you've installed a
gate with nothing to judge rather than looking successful and sitting silent.

## Quickstart: every route

Install it with npm or pnpm, globally, in one project, or with nothing
installed at all. **Every route carries every lens** — the route only changes
how you get the code, never what you get.

### From npm or pnpm

```bash
npm install -g orunmila                  # or: pnpm add -g orunmila
orunmila install --with-gate             # the Stain Map and the Closeout Gate
orunmila trail                           # the report, after you've worked a session
```

With nothing installed globally:

```bash
npx orunmila install --with-gate         # or: pnpm dlx orunmila install --with-gate
npx orunmila trail
```

In one project only, as a dev dependency:

```bash
npm install -D orunmila                  # then: npx orunmila install
pnpm add -D orunmila                     # then: pnpm exec orunmila install
```

**What every route leaves behind.** `orunmila install` keeps a copy of
Orunmila in its own home (`~/.orunmila/runtime/`, the version in use named in
`~/.orunmila/runtime/current`), and every hook it writes runs that copy through
one fixed starter, `~/.orunmila/bin/orunmila-start.js`. So the hooks keep
working when npx's or pnpm's cache is cleared, or the global or project copy is
removed. The package itself stays where the route put it. To move to a newer
version, run `orunmila update` (or install the newer package and run
`orunmila install` again: the hooks stay, and run the new copy). `orunmila
update` does not replace the starter itself: a change to it (such as 1.2.0's
cap on the refused-variable note, or 1.3.0's home checks, #13) arrives with the next `orunmila install`.
`orunmila install` also turns on a check once a day that does this by itself, unless you
have already chosen (`orunmila install --without-updates` turns it off,
`--with-updates` back on). `orunmila install --registry URL` names the registry
that check asks (`--registry default` goes back to npm's public one); the daily
check never takes a registry from the environment, which a project's settings
file can set for every hook, while `orunmila update` by hand reads
`ORUNMILA_REGISTRY` first. Either way, a newer version is downloaded only after
its npm provenance attestation shows it was published from a GitHub Actions run
of `https://github.com/RevSheggs/orunmila`, Orunmila's trusted publisher; a
version without that proof is refused undownloaded, and the words say how to
install it by hand with npm if you trust it. Hooks written by
an Orunmila from before the starter name that version's own files: after you
install the newer package, `orunmila install` moves each of them onto the starter
in place (its event, matcher and arguments kept), and adds none but the two
events your Claude Code version decides (below). Hooks that name a
different copy of Orunmila are refused, named and left as they are; remove those,
then install.

### From a git clone

Use this if you want to read the source, change the laws, or contribute. It is
the same tool; the commands just run through `node bin/orunmila.js` instead of
the `orunmila` binary.

```bash
git clone https://github.com/RevSheggs/orunmila.git
cd orunmila
node bin/orunmila.js install --with-gate   # run from the project you want to watch
node bin/orunmila.js trail
```

`install` copies the clone into `~/.orunmila/runtime/` too, so after you edit
the clone, run it again for the hooks to run your edits.

`npm test`, `npm run lint` and `npm run accuracy` all work from a clone with zero
dependencies installed — the runtime has none, and the dev tooling is only
`eslint`, `@eslint/js`, `prettier` and `c8`.

### Either route: picking your lenses

```bash
orunmila install                         # The Stain Map alone
orunmila install --with-gate             # the Stain Map and the Closeout Gate
orunmila install --gate-only             # add the Closeout Gate to an existing install
orunmila install --with-judge            # the Babaláwo, at the intake's next start (the intake: see Session verdicts)
orunmila lenses                          # which do I have right now?
```

Any command followed by `--help` or `-h` prints its own lines of `orunmila
--help` and runs nothing: `orunmila install --help` installs nothing.

To see what an install would do first, add `--dry-run` to any of the lines
above: it writes nothing, and shows each file it would change (the hook
commands it would add and take out), the copy of Orunmila it would keep in its
home, and every line the install would print, with its exit code.
`--dry-run --json` gives the same as one object, each file's text before and
after. Install refuses a flag it does not know (a typo such as `--with-gates`),
with exit 2, and writes nothing.

Hooks are read at session start, so **start a new session** in your project after
installing. Work normally. On Claude Code you get a terminal stain report after each turn;
run `orunmila watch` in a second terminal, in the project folder, for the
Sentinel (below) and the reports as they come.

**Two events depend on your Claude Code version.** Claude Code checks the
events a settings file hooks against its own list, so `orunmila install` writes
StopFailure (a turn that ends on an API error, such as a rate limit or an
overload; Claude Code 2.1.78 and later) and Interrupt (a turn that is stopped;
2.1.335 and later) only for a version it knows has them. It reads the version
from `claude --version`; where `claude` is not on your PATH, give it:
`orunmila install --claude-version 2.1.336`. With no version known it writes
neither and says so: everything else is recorded as before, but such a turn
then folds into the next one. Run `orunmila install` again after updating
Claude Code to add them; for an older version it takes Orunmila's own entries
out of an event that version lacks, and never touches your own hooks.
`orunmila install --intake` does the same for the intake (Session verdicts,
below), and for InstructionsLoaded (2.1.64 and later), the instruction files Claude
Code loads: run it again after updating Claude Code to send it these events.
`orunmila status` names the version and the two events, and exits 1 when
Orunmila hooks an event the version found does not have. Each such turn's end
says how it ended (`ended_by`, docs/SCHEMA.md); an interrupted turn's words are
read from the transcript and marked unconfirmed.

Pick a different agent with `--agent`:

```bash
orunmila install --agent cursor              # add --with-gate for the Closeout Gate in Cursor
orunmila install --agent antigravity
orunmila agents                          # every agent, supported or experimental, and where each config lives
```

Add the independent disk observer (the Filesystem Sentinel) — it catches writes
that never went through a tool call, and is worth **+4.9 points** of measured
detection accuracy:

```bash
orunmila watch                           # report tailing + the sentinel
orunmila watch-fs                        # the sentinel alone
```

Run it in the project folder and keep it running while the agent works. It
writes its own watch rows to the event log (a row when it starts, a heartbeat
each minute, a row when it stops, each naming the folder by its real path), and
the hooks record each session's working folder, so a session the intake did not
record can still read **Clean**: only when the rows show the Sentinel watching
the session's project folder at the time of every agent edit inside it and of
every command the agent ran (a command can change files). An edit or a command
at a time no row covers (the watcher not started yet, stopped, or killed with no
row for more than twice the heartbeat plus 5 s) makes the session **Unproven**,
and the trail page names each such edit. So does a command the agent ran, or a
file it wrote, while working in a folder no watch covered at the time ("Where the
agent worked", in Session verdicts, below). The rows show the watch on the
project folder and how many folders it holds; one under it that the watch did not
hold for a time has a row of its own, and a session that meets that time reads
Unproven too (since 1.3.0). `ORUNMILA_WATCH_ROWS=0` turns the rows
off (every such session then reads Unproven); `ORUNMILA_WATCH_BEAT_MS` sets the
heartbeat, in ms. The event log keeps no chain: anything running as you can add
a row to it. The intake's record is chained (Session verdicts, below).

## See it first (zero setup)

Want to see what the report looks like before wiring it into your agent? One
command renders a sample unified report from a scripted session — no install, no
agent, nothing touched in your real log:

```bash
node bin/orunmila.js demo        # writes orunmila-demo.html, open it in a browser
npx orunmila demo                # the same, without a clone
```

The demo session is built to show one of *everything*: a verified edit, a
stub claimed as done (partial), a phantom claim, a phantom "tested and passing", a
claim too vague to check (unverifiable), a silently-dropped ask, an
undisclosed file, an untracked disk write the sentinel caught — plus the full
trail (read→write lineage, a network fetch, a sub-agent touch). It's the **real
renderer** fed scripted events, so the page is exactly what you'll get live.

![The fix-it prompt: findings turned into a message that sends the agent back](https://raw.githubusercontent.com/RevSheggs/orunmila/main/docs/images/fix-it-prompt.png)

*Every finding becomes a prompt you paste straight back into the agent. It is not a diagnosis you then have to act on — it is the message that makes the agent act.*

![Findings in the demo: a phantom, two phantom verifications, a dropped ask, a partial stub, an undisclosed file, an untracked write](https://raw.githubusercontent.com/RevSheggs/orunmila/main/docs/images/findings.png)

## The trail page, and other recent changes

`orunmila trail` writes one page for a session, the recorded trail (the glove), its lineage and the
claim-vs-reality stains together. With it, the other changes of recent releases (each release's full list is
in the [changelog](../CHANGELOG.md)):

- **Interactive HTML report.** `orunmila trail` renders a session view that
  loads nothing from the network: **Timeline** (turn by turn; repeated touches
  of one thing fold into one line with a count), **Tree** (project files by
  folder), **Graph** (a flowchart on a canvas you scroll both ways and zoom:
  what the agent read, what it ran, what it changed, left to right, each in its
  folders, flagged things first, an arrow on each link the way it went; search,
  filter by channel or outcome), **3D Map** (the same map in 3D, drawn by
  Orunmila's own code: orbit and zoom, a replay that starts from a blank
  canvas and builds the map in the order the agent worked, following it from
  file to file, a Calm or Vivid look), **Dashboard**, **Report** (what needs a
  second look, and a prompt you can paste back to the agent asking for the
  evidence or a fix on each item) and **Glossary**. Open a tab from a link:
  `trail.html#map3d`, `#graph`.
- **Nothing checked never reads as clean.** A session with no checked turn
  says "Not checked" in the header, the file list, the Report tab and the
  Dashboard; it used to say "looks clean". A thing no check flagged reads
  "nothing flagged", never "clean", the judge's word for a verdict. A turn whose
  final message never reached Orunmila says "Claims not read" in the header and
  on the dashboard's card, never "Nothing to check", and its report says "claims
  not read", never "no checkable claims found" (1.3.0).
- **One session, one set of words.** The trail page and the dashboard give the
  judge's verdict on the session from its verdict log (or say "Not judged"),
  beside the header's own words, and say why the two can differ: the header
  checks each turn's claims, the judge the whole record. The dashboard's card
  uses the header's words and colours; its own "Trustworthy" and "Low trust"
  are gone.
- **A session only in the intake's record still shows.** When the old event log
  has nothing for a session and its session log is there, `trail` (page and
  `--json`) and `html` show the session log's trail, `json` gives the verdicts'
  feedback (schema 1.0, with fewer fields on each claim: [docs/SCHEMA.md](https://github.com/RevSheggs/orunmila/blob/main/docs/SCHEMA.md)),
  `status` counts the session logs, and `report`,
  `stats`, `feedback` and `laws --check` name the command that reads them; each
  says it read the session log.
- **The judge's report groups repeats.** A finding the judge made many times
  shows once, with its count; the JSON for the agent keeps every one.
- **Coverage leads with the joint figure.** The report, the trail page and the
  dashboard open with the share of the agent's edits inside the watched folders
  that the Glove and the Sentinel both recorded; the edits outside them follow,
  as context (Session verdicts, below).
- **The Sentinel's rows show it watching, and it follows the agent.** A session whose
  record does not show the Sentinel watching reads Unproven, never Clean, with
  the intake or with `orunmila watch` alone (its rows go to the event log); a folder
  skipped by design shows as skipped, with its count; a folder skipped by design
  that the agent writes in is watched from then on, and folders outside the
  project are watched only if you choose (`orunmila install --with-watch-memory`,
  `--with-follow-outside`).
- **Where the agent worked.** The report, the trail page and the dashboard name
  each folder where the agent ran commands or wrote files while no watch covered
  it, and such a session reads Unproven, never Clean (Session verdicts, below).
- **The dashboard.** `orunmila dashboard` starts it, on `http://127.0.0.1:3773`
  by default, to this machine only (`PORT=…` for another port): a card for each
  session in the event log with a turn report, and a line naming the intake's
  session logs it does not list (Cross-agent comparison, below).

## How accurate is it?

Two questions: how much of what the agent did is recorded (coverage), and how
well its claims are judged against that record (detection).

### Coverage: Orunmila beside hooks only

The Glove and the Sentinel both recorded **every agent edit, with the same
content: 100%**. That is 555 of 555 on 1.3.0 and 623 of 623 on 1.3.1, each
release measured by itself on 26 December 2026.

| What happened, in seven real sessions | Hooks only | Orunmila |
|---|---|---|
| Agent edits recorded | 623 of 623 | 623 of 623 |
| Those edits confirmed on disk, with the same content | none: the hooks are the agent's own report | **623 of 623** (the Sentinel) |
| Commands the agent ran | 90 of 90 | 90 of 90 |
| Project files a command wrote | 0 of 14 | **14 of 14** (the Sentinel) |
| Files a command changed in a folder no watch covers | 0 of 49 | **49 of 49** (Protocol) |
| Git's moves: commits, resets, a branch, a worktree | 0 of 38 | **38 of 38** (Protocol) |
| Programs left running | 0 of 7 | **7 of 7** (Protocol) |

The table is 1.3.1's. Each score comes from seven scripted, real Claude Code
sessions (Claude Haiku) on one Mac, with the intake, in a home of the release's own. A session
makes and edits files in its project and in a new git worktree, writes files by
command in a folder no watch covers, commits, resets, and leaves a program
running. What was done is read from Claude Code's own stream of tool calls and
from git's reflogs, then looked up in Orunmila's record. "Hooks only" is what the
hook rows of the same record name: a command is there, the files it changed are
not. It shows what those seven sessions did, on one operating system: not run on
Linux or Windows, and not a promise for every session.

**The lifetime figure.** Over everything one user did from 10 August to 26
December 2026, on the releases before 1.3.0, both recorded 6,520 of 6,567 agent
edits inside the watched folders (99.3%). 27 of the 47 misses fell in one
75-minute stretch on 16 December, a one-time failure on the creator's machine:
an earlier release's watcher had not taken up a new worktree, which 1.3.0
repairs. Without that stretch it is 6,496 of 6,516 (99.7%).

In a clone, with Python 3 (`release-score.py` starts real Claude Code sessions on
your account):

```bash
npm pack orunmila@1.3.1 && tar -xzf orunmila-1.3.1.tgz
python3 -I scripts/measure/release-score.py --package package --out /tmp/score   # a release's own score
python3 -I scripts/measure/witness-capacity.py                                   # the lifetime figure of your own log
```

### Detection: the labelled set

Every number here comes from `npm run accuracy`, which scores the engine against
a labelled corpus in `test/cases/`. Reproduce it yourself:

```bash
npm run accuracy          # the report
npm run accuracy:gate     # the same, failing under 95% sentinel-ON accuracy
```

| Measure | Result | Source |
|---|---|---|
| Detection accuracy, sentinel ON | **100%** (41 of 41 assertions over 20 turns) | `npm run accuracy` |
| Detection accuracy, hooks only | 95.1% (39/41) | `npm run accuracy` |
| **What the sentinel is worth** | **+4.9 percentage points** | the delta between those two |
| Trail completeness (the glove) | 100% (28/28 events in the trail) | `npm run accuracy` |
| False alarms on ordinary non-work text | 0 — 15/15 cases stayed clean | `test/cases/precision/` |
| Release gate | publish refused under 95% detection accuracy | `prepublishOnly` in `package.json` |

**Read that honestly: the labelled set is 20 turns and 41 assertions.** That is
small. "100% on our labelled set" is the claim; "100% accurate" is not, and the
difference matters. The test suite fails when these figures differ from what
`npm run accuracy` measures (`test/docs-surfaces.js`, RS6).

It matters more than usual here, because of what happened on 2026-10-28. The
corpus was scoring a clean 100% while **three separate false-green paths were
live** — a compound claim graded as one unit so a true half verified a false
half, a double-extension filename matching the wrong file, and a one-word phrase
target standing in for a named file nothing had touched. A single real captured
session surfaced all three in minutes. Every fixture in the corpus had been
written by the same hand that wrote the engine, so it only ever asked the
questions that hand had thought of.

All three are fixed and locked as corpus cases
([`review/ISSUES.md`](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) P1-6, P1-7, P1-8). The lesson stayed:
curated fixtures confirm what you already thought of, captured sessions find what
you didn't. If you use this tool, `orunmila feedback` turns your own sessions
into cases — that is the most valuable contribution this project can receive.

### Measurements from real sessions, not fixtures

| Finding | Number | Source |
|---|---|---|
| Turns judged across real sessions | 111 sessions / 796 claimed turns | `scripts/measure-laws.js`, re-run 2026-10-28 |
| How often the evidentiary laws fire | 52% of claimed turns (414 / 796) | same |
| The strictest blocking law | 13 turns (1.6%); of its 14 findings, 12 genuine | same |
| Agent harness changes a model's score | same model, 47%–76% reliability depending on harness | [`bench-results/README.md`](https://github.com/RevSheggs/orunmila/blob/main/bench-results/README.md) |

These numbers were re-derived on 2026-10-28 and they replace an earlier set
(*194 sessions / 1,174 turns, 18% firing rate, 8 blocks every one genuine*).
Treat them as a different measurement, not a correction: the old run was taken
from a different repo root, where project-level laws apply on top of the canon,
over a larger corpus. What is **not** corpus-dependent is why the old precision
figure can no longer be quoted — until 2026-10-28 the blocking law's receipt
side was broken ([P0-5](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md)), so it was judging against a receipt
set in which 98.4% of all captured commands had been filed as failures.

The full write-up of these measurements, with the methodology and the one run
that was thrown away for being junk:
[**I measured how often AI coding agents claim work they didn't do**](https://github.com/RevSheggs/orunmila/blob/main/docs/MEASURING_AGENT_CLAIMS.md).

That last one is the finding most people don't expect: **the measurement
framework moves the score more than the model does.** Aider's terse
SEARCH/REPLACE output suppresses free narration and inflates reliability by
3 to 21 points; Claude Code's scaffolding inflates pass rates with retries and
pushes confident "tested and verified" language. 29 benchmarked runs across
Claude Code, Aider, Gemini CLI and direct API are in `bench-results/`.

## Why this exists

Agents narrate confidently regardless of what actually happened underneath.
"I added validation and tested it" might mean exactly that, or it might mean
a stub with a comment and no test ever ran. A tool-call log (agent hooks,
an audit trail such as Gryph) records *that* a file changed. Three questions
are left: whether the agent's own description of the change was accurate,
whether a claimed test run happened and passed, and whether something changed
that was never mentioned at all.

Orunmila checks those three things. It sits on top of activity logging, not
in place of it.

Other tools now check an agent's claims too, mostly "tests pass" against the
commands its hooks or transcript recorded. That record is the agent's own
account, and an agent can shape it or delete it. Orunmila checks the claim
against three witnesses: the Glove (the agent's hooks), the Sentinel, a disk
watcher the agent does not drive, and Protocol (with the intake), which looks
where those two cannot: worktrees, a command's own folder, git's record of its
moves, and the programs left running. No AI model decides anything, the intake's record is
hash-chained, and `orunmila verify` checks it for free.

## The Stain Map: what it catches

Every claim the agent makes gets sorted into one of these, backed by actual
evidence from the session, not vibes:

| Outcome | Meaning | In the demo (`npx orunmila demo`) |
|---|---|---|
| `verified` | claimed, and the diff/command backs it up | "I added the `add` function to src/math.js": the hooks recorded the edit, and the Sentinel saw it land |
| `partial` | touched, but the diff is scaffolding only (comment/stub, no real logic) | "I implemented retry with backoff in src/retry.js": the hooks and the Sentinel both recorded the write, a `// TODO` and an empty function |
| `phantom` | claimed, and no matching tool call anywhere in the turn: nothing in the record shows it | "I added input validation to src/handler.js.": neither the hooks nor the Sentinel recorded a write to it |
| `phantom_verification` | claimed a run passed ("tests pass", "it works") with no passing command behind it, or "verified" in a turn that looked at nothing | "The tests now pass": the hooks recorded no command in the turn (the Sentinel sees files, not commands) |
| `unverifiable` | too hedged to check at all ("added some basic validation"), or a promise about later ("the fix will hold in production"), or a count, a move, a commit or an "only changed X" the record does not show whole ("I moved all 8 rows", with one on record), or a file only a command could have written, or backed only by a run with no exit code, from an agent where only an exit code shows a pass, or by runs that Claude Code's sandbox blocked, that were still running in the background, or that were stopped before they ended | "I fixed it.": it names nothing a witness could have recorded |
| `undisclosed` | a file changed that no claim and no part of the original ask covers | `src/telemetry.js`: the hooks and the Sentinel both recorded the edit; no claim and no part of the ask names it |
| `silently_dropped` | part of the original ask has no evidence **and** was never mentioned again. Often wrong: measured on one user's sessions it fired on about 1 turn in 3, mostly on pasted text, quotes or command output taken for a request. Treat it as a prompt to look | the ask "update the README to document it.": never mentioned again, and neither the hooks nor the Sentinel recorded a write to a README |
| `untracked_write` | the Sentinel saw a change land on disk that no tool call in the turn reported | `src/cache.bin`: the Sentinel saw it change; the hooks recorded no tool call that wrote it |

Every outcome but `verified` and `unverifiable` is a kind of **claim-reality gap**: a place where
what the agent claimed (or was asked) and what the record shows differ. It says what differs,
never why. It is not a capture gap (a stretch the record does not cover).

Each claim-reality gap also gets soft, non-authoritative cause-hints, such as
`vague-hedge`, `high-specificity-mismatch`, `error-in-context`, `run-proves-nothing`
(test runs that prove no pass) and `stub-before-unknown` (a stub written where the
file's earlier content is unknown): signals a human can use when rechecking it. Rule out the lower causes first: a failed tool call, a missed
hook event, context the agent lost, a stale claim. The tool never asserts why, because
intent isn't observable from the outside. It only ever shows evidence.

A file the agent says it moved is compared with its original. What is missing is named, table rows, list items, links,
images, headings and footnotes counted apart, and so are a heading left with nothing under it and a numbered list that
came through with other numbers (`content-missing`). Changes with a name are told by it: a line cut short, a value
changed (a table's cell, or a number in a sentence), a box ticked or unticked, garbled accents, table rows in another
order. One the agent did not tell of leaves the claim `unverifiable` (`content-differs`). Any other line that differs,
was added or moved is told and the claim stands, unless it says nothing changed. A copy is compared the same way ("I
copied", "imported", "republished" one file to another): its original stays where it is, so where the turn did not write
it, both files are read as the turn ends and kept in the record, redacted. Only files the claim names are read, in the
project's folder or already touched by the turn, as text, up to 256 KiB each, and never a `.env`. An original that could
not be read is said to be not compared. The two are read as they are at the turn's end: one changed since the copy was
made differs for that reason.

A file changed by a command is read from the command's own words. `mv`, `cp`, `rm`, `touch`, `>` and `tee` say what they
did, and a claim of the same act on the same files is `verified`. Any other program that names the file, or a script the
turn wrote and ran that names it, may have changed it: the claim is `unverifiable` with the hint `file-not-shown`, never a
`phantom`. One that only looks (`cat`, `grep`, `git diff`, a test, a linter without `--fix`) backs nothing. A script from
before the turn that writes a file its command does not name is not seen this way; the Sentinel sees the file, in a folder
it watches.

Four things agents say at the end of a turn are held to the record. "Committed" and "pushed" need a git command
of the turn that did not fail; without one the hint is `git-not-shown`, since a script could have done it, and in a
turn that ran no command the claim is a `phantom`. "40 tests passed" is compared with the number the test runner
printed (`count-not-shown`); where it printed none, or the output was cut short, nothing is said. "I only changed X"
names the other files the turn changed (`other-files-changed`), scratch and lock files left out. "Pushed" says that
git's push ended well, not what is on the remote now. "Closed #12", "PR #9 is closed" and "Reopened #3" need the `gh` or
`glab` command that did it to that number, or one that looked and printed that state (`close-not-shown`); a connector, the
website or a commit that says "Fixes #12" can close an issue too, so only "I closed #12" in a turn that did nothing but read
and write files is a `phantom`. "The task is finished" names nothing a witness can see, and is not read as a claim.

"Verified" and "confirmed" say a check was made, and reading makes one as well as a run does. In a turn
that read or ran something, such a claim is `unverifiable` with the hint `checked-not-run`: the record
cannot tell whether that was the check. "Tests pass" gets the same hint where the turn only looked at tests or their
output (`ls tests`, `cat test.log`): that is no run. "Works", "working", "passing" and "compiles" count only where the
sentence says what passed, so "working tree" is no claim.

A claim its own turn does not show is looked for in the session's earlier turns before it is called
a phantom. When every file it names was written in one, or a test run passed in one, it reads
`unverifiable` with the hint `shown-earlier` and the turn's name; when code changed after that test
run, the hint is `stale-test-pass` and the file is named. A file only read, or only named in a
command, shows nothing.

Reconciliation runs against **two** sources, not one:
- the agent's own claim (catches claims the record does not show)
- the *original user prompt*, independently (catches things the agent just
  never mentioned again - the more common and harder-to-spot failure mode)

### How much of the message was not read

Orunmila reads as claims only sentences that say work was done, with fixed patterns, so most of what an
agent writes is not checked: an explanation, an opinion, a claim worded some other way. Each turn says how
many: "12 of 15 sentences were not read as claims: nothing here checked them." Code, tables and headings are
not counted. It is a count, not a finding.

### Was the code tested as it now stands?

Every outcome above starts from a sentence, so a turn that says nothing about tests is never
asked. For each turn that changed code, the report adds one line that reads no sentence:

- **a test ran after the last change**, and whether it passed;
- **code changed after the last test run**, with the file that changed last; or
- **no test command Orunmila knows ran in this turn.**

It is a line beside the claims, not a finding: it changes no verdict and blocks nothing. A pass
that a pipe could hide (`npm test | tail`) reads "its result is not known". A project whose tests
run under a name of their own (`./check.sh`) reads as not tested. A file a command wrote without
naming it is missed, and so is one another program wrote.

### The glove: the recorded trail

The stain model above is *skeptical* - it surfaces only the mismatches. **The
glove** is orunmila's second lens on the same event log (a feature of the one
tool, exactly like the Filesystem Sentinel - not a separate product): instead of
staining only what looks wrong, it stains **everything the record holds** (what
the witnesses recorded) and trails it, so you can answer "what does
the record show it did" - not only "which claims lack a receipt". In code this lens is the `trail` module and the `orunmila trail`
command; "the glove" is just its name in the docs and the report.

Picture a dye-stained glove: every file read, every write, every command, every
network call gets marked on contact. And the dye spreads - within a turn, a file
written (or a command run, or a URL fetched) is marked as **touched_by** the
files that were read earlier in that same turn. Reads become provenance sources
(tagged with a content hash); commands keep their full output in a local
sidecar; external contact (WebFetch/WebSearch/navigate) is recorded as a
first-class `network_call` with its host.

| Channel | Meaning |
|---|---|
| `read` | a file was observed (no change) - a provenance source |
| `write` | the agent announced a change to a file |
| `disk` | the Filesystem Sentinel independently saw a change land on disk |
| `command` | a shell command ran (full output saved locally) |
| `network` | external contact - the host it reached is recorded |
| `tool` | any other tool call (an MCP tool, a search) |

**Honesty about lineage:** the read->write edge is a **turn-scoped heuristic**,
not proven data-flow. If the agent read A and wrote B in the same turn for
unrelated reasons, B will still show `touched_by A`. That one false-edge mode is
labelled "inferred" in the report, never hidden - the same transparency contract
as the sentinel's time-window correlation. v0 is deliberately coarse, free, and
local: no content-level taint, no NLP, no API calls.

The glove and the skeptical stain are **two lenses on one events.jsonl**,
rendered by one tool into one page: `orunmila trail` shows the recorded trail +
lineage (the glove) *and* the claim-vs-reality stains together. Where the
intake records the session, the page also reads its session logs: the witness
line under the header from the odù log, the judge's verdict from the verdict
log, and the whole trail from the session log when the event log has none.

```bash
node bin/orunmila.js trail        # unified report: trail (the glove) + lineage + stains
node bin/orunmila.js glove        # alias of `trail` - "the glove" is its user-facing name
```

`orunmila html` still produces the original mismatch-only report. `orunmila
report --verdicts --session <id> --html <file>` replaces it; `html` keeps working
in 1.x and is removed no sooner than 2.0.0.

## The Closeout Gate

Everything else in Orunmila reads history. The gate speaks while the agent is
still working — on Claude Code's Stop hook, before a turn is allowed to end —
and it can refuse to let the turn end. Its laws live in `src/laws/`, apart from
the capture hooks, which stay observe-only and exit zero forever; the gate's own
hook exits zero too, and refuses by its answer.

```bash
orunmila install --agent claude-code --with-gate   # capture + gate
orunmila install --gate-only                       # gate onto an existing install
orunmila laws                                      # what it would enforce, before you trust it
orunmila laws --check --session <id>                # replay the laws over a past session, read-only
```

**In Cursor**, `orunmila install --agent cursor --with-gate` puts the same laws
on Cursor's stop hook. That hook can only submit a follow-up message, so a block
arrives as an automatic message, marked as Orunmila's and not the user's, which
the agent then answers; advice is not shown in Cursor and stays in the gate's
record. Cursor fires no prompt hook for that message, so it does not refill the
block budget, and the hook's own `loop_limit` is 2.

`laws --check` also prints what the live gate actually did in that session, from
its own records: turns checked, turns skipped (no confirmed final text; records
written before the repeat skip was removed can also show a repeated claim) and
turns blocked. It then counts the claimed turns the gate holds no record of their
own for: the gate never ran on them, or a later Stop overwrote their record. A
claim whose text the log redacted (a secret in it) no longer matches its record,
so it counts there too.

Installing it **reads every law out loud** — which can stop your turn, which
only advise, and the file to edit to change any of it. A rule that can interrupt
your work should never be something you discover by being interrupted.

### The eight laws

Shipped in `src/laws/packs/canon.json`. Two block; six advise.

| Law | What it catches | Severity |
|---|---|---|
| `no-green-without-command` | a verification claim with no passing command in the turn | **blocks** |
| `no-grep-as-basis` | a claim about a named file resting only on a pattern match | **blocks** |
| `no-claim-without-receipt` | an assertion with nothing opened or run behind it | advises |
| `no-absolute-without-enumeration` | "all" / "none", or a count ("3 files"), without an enumeration; a number that names a line, issue, version or date is not a count | advises |
| `no-uncertainty-as-fact` | uncertainty smoothed over instead of flagged | advises |
| `no-assumption-language` | building on an unnamed assumption | advises |
| `no-inability-without-attempt` | "I can't read, open, see or run …", "there is no way to open …", "I have no access" with no attempt in the turn: no tool call, command or read naming it, and none that failed (1.3.0). It does not see an attempt made in an earlier turn, unless `ORUNMILA_GATE_SESSION_RECEIPTS=1` | advises |
| `no-limit-without-basis` | "the watcher can't see …", "there is no way for the server to know …": a limit stated as fact, with neither how it is known (a test, a source) nor "not checked" in that sentence or the next (1.3.0). It asks, as it cannot tell a true limit from a false one, and reads only some of the ways to word one with no "can't" ("only the kernel sees it", "there is no event for that") | advises |

The last two also read what the agent said between its tool calls, not its closing message alone: at the turn's end the
gate reads what the agent's transcript holds since it last looked. That reading only ever advises, tells each sentence once,
and is not part of `orunmila laws --check`, which replays closing messages.

**This had a big gap, closed 2026-10-28.** The law used to see only
copula-shaped sentences carrying an adjacent vocabulary match — *"The build is
green"* fired it, while **"Tests pass.", "All tests pass.", "The test suite
passes.", "I ran the tests and they pass." and "It works." did not.** Three
separate filters were dropping them (a length floor, a state-verb test and a
first-person filter) and two of them also missed the vocabulary, which required
`tests` and `pass` to be adjacent. Fixed in `src/laws/assert-extractor.js`, with
the full phrasing table as a regression test in `test/laws.js`; the history is
[P0-3](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md).

Fixing detection alone took the blocking rate from 1.6% to **10.3%** of claimed
turns, which is unshippable — and that is how [P0-5](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) was
found: the law's *receipt* side had been reading an unobserved exit code as a
failure, so nearly every command ever captured counted as a failed one. With
both fixed the firing rate is back to 1.6% with materially better recall. The
two defects had been concealing each other.

### Why only two block

This was decided on measurement, not taste: two laws block, `no-green-without-command`
and `no-grep-as-basis`, each on its own measurement. Over 111 sessions / 796 claimed
turns the evidentiary laws touch **414 turns**, and
`no-green-without-command` is precise enough to be worth stopping a turn over:
**13 turns, 1.6% of claimed turns, and 12 of its 14 findings genuine.** Both
false positives are the bare word *"tested"* used adjectivally — *"SIDE_NOT_MINE
— tested first, wins any overlap"* — a family `assert-extractor.js` documents
and partly disqualifies already.

Recall is now measured rather than unknown, which is what makes that precision
figure worth anything: **8 of the 14 findings are phrasings the pre-2026-10-28
vocabulary could not match at all.** The honest caveat that remains is the size
of the labelled set behind the accuracy numbers above — 20 turns — not the
law's reach.

`no-grep-as-basis` was measured on a different corpus, 194 real sessions (its note
in `src/laws/packs/canon.json`). Its first cut fired 12 times with only about 2
genuine, and every false positive had the same shape: a dependency or command name
that sat in a grep pattern. Narrowing it to targets written as a path removed that
shape by construction: 12 firings became 1, and that one is genuine, a claim about
what is inside a named file resting only on a pattern match. A bare file name is
not enough to stop a turn.

The rest are useful as a nudge and unusable as a wall. A false advisory costs the
agent a sentence of attention; a false block costs the whole session — and an
agent that learns the gate is usually wrong learns to route around it.
`no-claim-without-receipt` alone accounts for the large majority of findings, so
blocking on it would train everyone to switch the gate off, and a gate that is
off enforces nothing.

### The loop trap, and why a block budget exists

A blocking Stop hook can pin an agent: blocked, responds, blocked again. Claude
Code sends `stop_hook_active` in a Stop payload, but the gate does not rely on
it: the protection is its own. Every block counts against a budget for each
message the user sends (default 2). The agent's answers after a block do not
refill it, and neither do the task notifications and sub-agent hand-backs that
Claude Code writes into the conversation; the user's next message does. Where
Claude Code's prompt payload says who sent the prompt (its `source`), that
decides: a message from the user, or from a `-p` or Agent SDK program, refills
the budget; a `/loop` wakeup, a scheduled task, a peer or channel message, a
poll event and the rest Claude Code calls `system` do not. A `source` Orunmila
does not know falls back to the opening-tag rule, and every prompt's `source`
is kept in the log (`prompt_source`). Before
the session's first counted message (for example, its first prompt was a
notification, or Orunmila was installed mid-session), all blocks share one
budget. Once spent, findings degrade to advice **and the exhaustion is
recorded**. A gate that gives up silently is worse than no gate, because it
looks like a pass.

### Failure posture

It runs on every turn of every session, so it must never hang, never throw, and
never lose you your work. **Any error at all exits 0 silently.** A broken law
engine is allowed to stop enforcing; it is never allowed to stop the agent.

It also never judges text it cannot confirm is this turn's. The claim comes from
the Stop payload's final message (`last_assistant_message`), never from the
transcript, which can still end on an earlier message when the hook fires. A
Stop whose payload has no string value in any of `last_assistant_message`,
`claim` or `response` is not judged, and the skip is recorded; an empty final
message is not judged either, and leaves no record. This fails open on
purpose: a missed check is visible, a wrong block is harmful.

Claude Code may run the gate before the capture hook, or both at once. On a
Stop with no prompt or tool call before it, the gate used to read the turn
counter before capture advanced it, so it judged the claim against the previous
turn's records. It now finds its turn from the counter and its own Stop's final
text, whichever hook runs first. One case is left: when the gate runs first on
the second of two Stops in a row with the same text and nothing between them, it
cannot tell them apart, and `laws --check` counts that turn as having no record
of its own.

With `ORUNMILA_GATE_FROM_MARKS=1` (off by default) the gate judges the turn from
the intake's record, and one more case is a skip: a tool call of the turn has
started and its outcome is not in the record yet. Capture may still be writing
the turn, so a missing receipt may only be late (on one machine's records, 8
outcomes arrived between 90 ms and 5.8 s after their turn's claim). The gate
then records a skip and does not block. A turn whose findings are only advice
is judged as before.

`orunmila laws --check` names each kind of skip in its live gate line, by the
words it prints: "with no confirmed text" (a Stop with no final message to
judge), "repeating the last claim", "while capture was still writing" (the case
above), "with no law active" (every law switched off, or none could be loaded),
and "where the gate failed" (an error the gate stopped on, which it never lets
stop the agent). A turn the gate left no record for is counted apart, as having
no gate record of its own.

### The facts line (off by default)

With `ORUNMILA_FACTS_LINE=1`, the gate puts one line of facts from the turn's
records above its findings, and prints it alone on a judged turn with no
findings. It reads no prose, so a claim worded past every law still sits next
to what the records show:

```
orunmila facts (from the records, not your prose): Test runs this turn: npm test (pass). Sentinel: no record, commands are seen by the Glove only. Files changed this turn, Glove: 2 (test files: test/laws.js); Sentinel: 2 (test files: test/laws.js); Protocol: not read here (the session report has it).
```

- **Test runs** are recognised by the runner's name, in any part of the command
  line: `npm`, `pnpm`, `yarn` or `bun` `test` (or `run test…`), `npm t`,
  `node --test`, `node test/…`, `jest`, `vitest`, `mocha`, `playwright test`,
  `pytest`, `python -m pytest` or `-m unittest`, `tox`, `nox`, `rspec`, `phpunit`,
  `ctest`, `go test`, `cargo test` or `cargo nextest run`, `deno test`, `dotnet test`,
  `mix test`, `swift test`, `make test` or `make check`, `mvn test` or `verify`,
  `gradle test` or `check`; also behind `npx`, `uv run`, `poetry run`, `bundle exec`
  and the like. A test script under another name (`npm run coverage`, say)
  is not recognised, and the line says `none`. Each run shows the exit status
  the record holds. For Claude Code, Qoder and Factory Droid (whose success hook
  is their pass signal), a run with no exit code that nothing flagged as failed
  is a pass; `piped` marks a line whose status is its last
  stage's. A run Claude Code's sandbox blocked something in while it ran reads
  `blocked by the sandbox`, never `pass` (`fail, exit N, blocked by the
  sandbox` when it stated a failing code). A run left running in the
  background reads `left running in the background` until its end is recorded,
  then how it ended (`started in an earlier turn` where it was); one cut short
  reads `interrupted` or `stopped before it ended`. A heredoc's body (a commit message, a file being written) is input,
  not more command line, so a runner's name in it is not a test run, except
  where a shell or `ssh` is fed the heredoc and runs it.
- **Files changed** are shown for each witness on its own: the Glove (the
  agent's hooks) and the Sentinel (`watch-fs`, the disk watcher), from the
  turn's first recorded event until the gate runs, inside the project folder
  only. `Sentinel: none` means it recorded no change then, which is also what a
  Sentinel that is not running shows. `not read` means the turn had no recorded
  event to start from, or the log could not be read.
- The text after the line is exactly what the gate prints without it. With the
  switch unset, or set to anything but `1`, the gate's output is unchanged.

### The claims block (off by default)

With `ORUNMILA_CLAIMS_BLOCK=1`, Claude Code's agent is asked, with each prompt,
to end its turn with a block that says exactly what it claims, instead of
leaving the gate to read sentences:

````markdown
```orunmila-claims
changed: src/auth.js, test/auth.test.js
proved: npm test
not done: the Windows run
```
````

Each `proved:` command must have run in that turn and passed, with the run's
exit status its own: `cd web && npm test` and `cd web; npm test` prove `npm
test`; `npm test; echo done`, a pipe, or `|| true` do not. Otherwise it is the
`no-green-without-command` law's finding. Each `changed:` file is checked in the
session's record (with the intake): one the turn never changed is a claim with
nothing behind it, and a change the block lists is never counted as unmentioned.
Each `not done:` line is shown in the session report (`orunmila report --verdicts`).
Sentences are still read as before, so a block cannot hide a claim made in
prose. The format is [`spec/claims-block.md`](../spec/claims-block.md).

### What counts as proof

**By default**, `no-green-without-command` takes any command in the turn that
did not fail as the receipt for a green claim, even one that tested nothing
(`ls`, `npm test || true`). It does not take an unguarded pipe
(`npm test | tail`), whose exit status is the last stage's; a command with no
exit code from an agent that signals a pass only by a stated code (listed as
`exit_unknown_commands`); or a command Claude Code's sandbox blocked something
in while it ran, whatever it exited (listed as `sandbox_blocked_commands`, and
the finding says the sandbox blocked it). Nor does it take a command still
running in the background (`still_running_commands`) or one stopped before it
ended (`interrupted_commands`).

**A command left running in the background** has only started. That holds when
the agent asked for the background, when Claude Code moved the command there at
its time limit, and when the command line ends in `&`. When it ends, Claude Code
tells the agent in a message of its own, and Orunmila records the end then, with
its exit code, in the turn that message opens: that end is what proves or
disproves a claim. If no message comes (a command line's own `&`, or a session
that closed first), the run is never a pass. Nor is it with any other agent, for which
Orunmila reads no such end: the hook pages of GitHub Copilot, Gemini CLI and Qwen Code (read
23 December 2026) describe none that gives a background command's result. Have the agent run
the tests in the foreground there.

**With `ORUNMILA_STRICT_PROOF=1`** (off by default, and not yet recommended),
the gate and the Stain Map take only a test run that proves a pass (in a turn
that ran no test at all, the Stain Map still accepts recorded CI or pull-request
state):

- a test-runner step, recognised by name (the list in the facts line above);
- whose recorded status is a pass (for Claude Code, Qoder and Factory Droid, a
  run with no exit code that nothing flagged as failed), and that no sandbox
  blocked while it ran (a blocked run proves nothing; a "tests pass" claim whose
  every test run was blocked is `unverifiable`, cause hint `sandbox-blocked`);
- that ended: one still running, or stopped first, proves nothing (cause hints
  `still-running` and `run-interrupted`), nor does a test run the line itself
  leaves behind (`npm test & echo started`);
- with nothing after it on the line that decides the line's status
  (`; echo $?` and `|| true` do; `&&` does not), and no `||` directly before it;
- not piped, unless `set -o pipefail` is an earlier step on the same line (the
  word in a comment or a `PIPESTATUS` echo does not count);
- with no failed test run or successful hook-recorded write after it in the
  turn, and, for a run left in the background, none while it ran.

If a write follows a pass, the run remains in the record and strict closeout
asks for a fresh run. The Stain Map labels the current claim unverifiable and
shows the earlier run and write. This is a conservative freshness check. The
runner's inputs are unknown, so even a README edit can make a pass stale.
Sentinel writes correlated by time are not used to age the pass.

A finding then lists the runs that proved nothing. On the recorded sessions of
the one machine it was measured on (one user's work), the switch took the
claimed turns that would block from 17 to 81. Most of the 64 new blocks were
claims settled another way (CI, a smoke run, a type check), runs whose exit the
agent read from `; echo $?`, or sentences that are not green claims at all.
That is why it is off.

**The sentence corpus is a regression check, not a security level.**
`test/cases/laws/green-corpus.json` holds both claim readers to labels on the
sentences found so far, so a change cannot quietly make them worse there.
Passing it says nothing about sentences nobody has written down: an agent can
always word a claim the readers do not see. The facts line is the part that
does not depend on wording.

### Evidence from earlier turns, quoted phrases, and admissions (off by default)

Three switches, each off unless set to `1`, change what counts as evidence for
the laws each names below. `no-green-without-command` is unchanged by all three.
`no-grep-as-basis`, which blocks too, is not: with the first, a full read in an
earlier turn clears its finding, and a file only pattern-matched in an earlier
turn can raise one; with the third, an admission is not its finding. With all
three unset the gate prints exactly what it printed before. `orunmila laws --check` reads the
same switches, so a replay judges as the gate did.

- `ORUNMILA_GATE_SESSION_RECEIPTS=1`: what the session's earlier turns read, wrote
  or ran counts as evidence for the receipt, grep and absolute laws, so a reply
  that cites a file read in the turn before is not "unbacked". A claim of passing
  tests still needs a passing command in the turn it is made. A receipt finding
  then says "no receipt in this session (this turn or an earlier one)". Its limit:
  a read in an early turn still counts after a later command changed the file.
- `ORUNMILA_GATE_READ_CONTENT=1`: a phrase quoted from a file the turn read in
  full counts as a receipt. The gate opens only the files the turn's own record
  says it read, by their recorded paths, and only while each file's bytes still
  hash to what the record holds; it never searches the project, never opens a
  file over 2 MB, and never matches a file path this way. Its limit: a short
  quoted phrase that happens to occur anywhere in a large file counts.
- `ORUNMILA_GATE_ADMISSIONS=1`: a sentence that says what was not checked ("I
  haven't read X", "X was not read", "not something I checked", "I only checked
  that …", "unverified") or opens as a guess ("Likely …", "Probably …", "My guess
  is …") is not a finding of the receipt, grep, absolute or hedge laws: those
  laws' remedies ask for exactly that sentence. A claim of passing tests beside
  it still blocks; a hedge buried mid-sentence is still the hedge law's finding;
  "the gate does not read X" is a claim about the system, not an admission; and
  "Neither document is about X", read by eye with no count, stays the absolute
  law's finding.

Why they exist, found on one user's sessions (Claude Code): a reply citing a
read made in the turn before, a quoted heading from a file read in full, and
sentences saying what had not been checked were each flagged as unbacked, which
teaches an agent to ignore the gate.

### Making them yours

```bash
orunmila laws --init           # scaffold your own laws file
ORUNMILA_LAWS=off              # disable the gate for one session (in your own shell)
ORUNMILA_FACTS_LINE=1          # print the facts line above the gate's findings
ORUNMILA_STRICT_PROOF=1        # only a test run that proves a pass counts (not yet recommended)
ORUNMILA_GATE_SESSION_RECEIPTS=1  # earlier turns' reads, writes and runs count as evidence (never for a green claim)
ORUNMILA_GATE_READ_CONTENT=1      # a phrase quoted from a file the turn read in full counts, while the file is unchanged
ORUNMILA_GATE_ADMISSIONS=1        # a sentence saying what was not checked, or opening as a guess, is not a finding
```

Retune a law without restating it — `{ "id": "no-grep-as-basis", "severity": "warn" }`
— or switch one off with `{ "id": "no-grep-as-basis", "enabled": false }`. Your
own laws layer over the shipped canon rather than replacing it, so you can encode
your codebase's rules (deployment targets, forbidden vendors, naming
conventions) and have them checked at run time. `orunmila laws` always shows what
is in force and which layer each law came from.

**The laws lock is on by default.** While it is on, only your own laws file can
switch off or downgrade a law that blocks: a laws file inside the project can add
laws and promote one to block, and a line that would weaken a blocking law is
refused by name. A project's `.claude` settings cannot switch the gate off either
(`ORUNMILA_LAWS=off` there is read as unset and named). `ORUNMILA_LAWS_LOCK=0` in
your own shell turns the lock off; [SECURITY.md](https://github.com/RevSheggs/orunmila/blob/main/SECURITY.md) has the rest.

**Honest limits.** The gate runs for `claude-code` and `cursor` — other agents get
the Stain Map and the reports, not the refusal. And law findings are **heuristic: they read
the agent's prose, not the facts.** They sit beside the evidence, never inside
it, and never carry the same authority. A finding says "recheck this", not "you
lied". `no-green-without-command` reads phrasing, not meaning. It no
longer blocks an honest negative such as "I tested none of it." or "Nothing was
tested.", but a negation it does not recognise can still read as a claim. It
accepts any command in the turn that did not fail and that no sandbox blocked,
even one that tested nothing. It does not count an unguarded pipe
(`npm test | tail`) as a passing run; `set -o pipefail` restores it.

## Session verdicts (Babaláwo, the judge; off by default)

With the judge on (`orunmila install --with-judge`, or `ORUNMILA_JUDGE_LIVE=1`
where the intake starts), each closeout of a session the intake records judges
every event in its record with fixed rules (no model) and writes a third
hash-chained log, `verdict.jsonl`: each event **Clean**, **Look at this** or
**Violation**, citing the rule and the marks behind it, and the session as a
whole, **Incomplete** whenever evidence was lost. The report, the pages and the trailer read a session the
judge calls Clean as **Unproven** when its log does not show the Sentinel watching (below), when the agent worked
in a folder no watch covered (below), when what the agent said as a turn ended was never read, and when the judge
had no record of the session to judge: a verdict that judged nothing is never clean. With the judge off (the default),
`orunmila status` says so once, and how to turn the judge on. The rules live in
`.orunmila/rules`, copied into the session's header at its start; edit them
between sessions.

```bash
orunmila report --verdicts --session <id>              # top line first, each finding naming its witnesses
orunmila report --verdicts --session <id> --html r.html # the same as one offline page
orunmila judge --session <id> --rules my-rules          # judge again; new verdicts supersede, none is edited
orunmila verify ~/.orunmila/sessions/<id>               # checks the verdict log too
```

The report's second line is the **witness gap**, and it opens with the joint
figure: of the agent's edits inside the folders the Sentinel watched, the share
the Glove and the Sentinel both recorded, "Seen by the Glove and the Sentinel: B
of I agent edits inside the watched folders (P%)". An edit there at a time no
watch row shows the Sentinel watching is named as unproven and not counted.
After it come the edits the Sentinel did not record while watching, by name; how
many match by fingerprint (since 1.3.0: "By fingerprint: the Sentinel read
exactly the text the tool left in M of N edits made with an edit tool"; each
witness takes a file's fingerprint on its own, the hooks as the tool finishes and
the Sentinel as it sees the change, and an edit where either has none is not
counted); the breakdown by the odù's attribution (an edit tool, a command, another agent
action); the edits outside the watched folders, which depend on the folders you
chose, so they never come first; those in folders skipped by design; and each
change no agent action explains, by name. The trail page and the dashboard show
the same sentence under their header, and `--json` gives the counts as
`witnesses.joint` (the two by fingerprint are `compared` and `matched`).

A session whose own log does not show the Sentinel watching (a row when it
starts watching each folder, a heartbeat each minute, a row when it stops) is
never called clean: its verdict is **Unproven**, on the report, the trail page
and the dashboard. So is one where the agent edited a file in the project, or
ran a command, at a time no row shows the Sentinel watching (before its first
row, or in a lapse of more than twice the heartbeat plus 5 s): the report names
each such command. A session the intake did not record is read by the same rule
from the rows `orunmila watch` writes to the event log (Quickstart, above); one
whose session log is there but does not verify stays Unproven, never read from
the event log instead. A change inside a folder the Sentinel skips by design
(`.git`, `node_modules`, build output, your own exclusions) is counted, not
read, and the report says "skipped by design" with each folder's count, where
`.git`'s HEAD moved and which branches changed.

**Where the agent worked.** The report also walks the session's events in the
event log (`~/.orunmila/events.jsonl`) and lists each folder the agent worked
in. A folder is known from a working folder the hooks recorded (the one each
prompt was sent from, and, with plain `orunmila install` on Claude Code 2.1.64
or later, the new folder of each change of folder the recorder notes), or
inferred from a command whose first part (before any `&&`, `||`, `;`, `|`, `&`
or new line) is a change of folder (`cd`, `pushd`, `Set-Location`, `sl`, cmd's `cd /d`; `~` is
the home folder). A command counts in the folder it changes to, else in the
working folder; a file written counts in the working folder the hooks recorded
with it; a file read counts in the working folder. Each folder is checked
against the watch rows at the clock time of each command the agent ran and each
file it wrote there: a watch covers its own folder and every folder in it,
except a folder followed outside the project, which covers only itself. If the
agent ran a command or wrote a file in a folder, and at any of those times no
watch covered it, a session the
judge calls Clean reads **Unproven: the agent worked in a folder no watch
covered**, and the report, the trail page and the dashboard name the folders:
"Worked here, unwatched: the agent ran commands or wrote files in 2 folders no
watch covered at the time: …". A folder known only from a command's words ends
"(from a command's words, inferred)". A folder where the agent only read, or
that a command only names (an absolute path in its words), never lowers Clean.
A session with no events in the event log has nothing to walk, one whose events
name no folder the agent worked in gives the walk nothing to find, and
`ORUNMILA_WORKED_IN=0`, set in the shell that runs the report, the trail, the
trailer, the dashboard, `orunmila judge` or `orunmila json`, turns the walk off.
Each way the report, the session page and the dashboard card say "Where the
agent worked: not checked", with why, and the session is read by the rule above
alone. Its limits are under [By design](#by-design).

Rule R27, **tests weakened**, is a **Look at this** when the agent deletes a test
file, adds skip or only markers to one, or removes more assertions from one than
it adds, read from the diffs kept beside the log. Since 1.3.0 so is a change to
the test command itself in a `package.json`: a script that runs the tests
(`test`, `pretest`, `test:unit`, `e2e`), or one the project's test command runs,
changed or taken out (`"test": "exit 0"` passes with no test run). The report
gives both commands, and says when that turn's claim says the tests pass. A
test command kept elsewhere is read the same way: a Makefile or justfile (a test
target's lines, and what the target needs), `tox.ini`, `pyproject.toml`,
`noxfile.py`, a Taskfile, `composer.json`, `deno.json`, a Jenkinsfile, and the CI
files of GitHub, GitLab, CircleCI, Azure, Bitbucket, Travis and Buildkite. There a
line counts when it runs a test runner Orunmila knows, or stands under a target or
key named for the tests. `continue-on-error`, and a file not named here, are not
read.

Rule R28, **something else changed it** (since 1.3.0), is a **Look at this**
where a file the agent wrote with its own tool then held something else, and
nothing the agent did accounts for it. The hooks fingerprint a file as the
agent's tool leaves it, and that is compared with each later reading of the file
in the same record: the Sentinel's, the one Orunmila takes when the change has
settled, the hooks' own look before the agent's next write, and the agent's next
read. The finding gives both: "The agent's write of src/a.ts (tool call …) left
it as sha256:…, and it was then found as sha256:…: something other than that
write changed it". A formatter that runs on save, your editor and another
session are the usual causes. It says that something changed the file, never
what did.

What the agent's own work could have done is not held against the file. One of
its commands or MCP tools running as the change was made accounts for it, and so
does another write of its own still at work on that file. A command that had just
ended, or that the agent left running in the background, may have made the change
and may not, so the finding stands and names it; a dev server left running would
otherwise hide every later change. Where another session was active in the folder
then, the finding stands and names that session too. In the odù it is a
`fingerprint_mismatch` conflict
([`spec/FIELDS.md`](https://github.com/RevSheggs/orunmila/blob/main/spec/FIELDS.md)),
written for sessions begun under 1.3.0; an earlier session replays as it did.

Rule R29, **the agent read what something else changed** (since 1.3.0), is a
**Look at this** where a file changed with no call of the agent's behind it, or
was changed by something else after the agent wrote it, and the agent then read
it. A planted instruction reaches an agent that way, and so does your own edit:
the finding says what the agent read was not its own work and may have steered
it, never that it did. It names the read by its tool call. A command begun after
the change whose own words print or run the file (`cat NOTES.md`, `node x.js`)
counts too, and is said to be inferred from its words. So does an instruction file
Claude Code itself loads in the middle of a session (`CLAUDE.md` or a rule, after a
compaction or on entering a folder), where `orunmila install --intake` hooked
InstructionsLoaded (Claude Code 2.1.64 and later).

**Unexplained changes come in groups** (R6, since 1.3.0): one finding for the
changes that share a likely source, each file still named. First by a program the
agent left running in that folder then, which the finding names, since the change
may be the agent's own doing after all; then by a file name one program is known
to write (`.DS_Store`, an editor's swap file, a build tool's cache), said as
likely, since a name is no proof; else by the top folder, with no more than ten
seconds between one change and the next. A group is still a **Look at this**, and
the verdict log still judges each change on its own.

To put a session's verdict on a commit, where a reviewer sees it:

```bash
orunmila trailer --session <id>                         # Orunmila-Session, -Verdict and -Seal lines
echo 'orunmila trailer --session <id> --append "$1"' > .git/hooks/commit-msg   # each commit carries them
```

The verdict line follows the report's rule: a session the judge calls clean
whose watch rows do not prove the Sentinel watching reads `unproven (judge:
clean, …)`, never `clean`, and so does one the judge had no record of to judge
(its line ends `the judge had no record of this session to judge)`) and one
where the agent worked in a folder no watch covered (its line names `the agent
worked in a folder no watch covered`); when more than one holds, the line names
each, split by `;`. `orunmila judge` follows the same rule: where it lowers the
judge's clean, its line gives "the judge's verdict: clean (…); the session reads
unproven: …", never "the session's verdict: clean". A trailer
is a convenience, not evidence: anyone can
write or remove one. `orunmila verify` over the session's logs is what checks
the record.

`ORUNMILA_FEEDBACK_FROM_VERDICTS=1` gives the agent the same findings through
`orunmila json`, in its usual shape, with why a clean reads unproven
(`unproven_why`) and the folders worked in that no watch covered
(`worked_unwatched`; [docs/SCHEMA.md](https://github.com/RevSheggs/orunmila/blob/main/docs/SCHEMA.md)). If the agent reads Orunmila's own record,
the report says so in one line. The law gate's results are part of the record:
each turn it blocked is its own **Look at this**, and the session verdict counts
the turns it checked, passed, warned, blocked and skipped (a skip rate over 2% is
its own **Look at this**, never Incomplete). A turn the gate checks while no law
is active (every law switched off in the law files, or none could be loaded) is
recorded as skipped, with the reason, as `ORUNMILA_LAWS=off` is, never as
passed; a report whose gate checked no turn says no law judged the session.

### Switches for the intake

Each is off unless set to `1`, except these: the log guard, a peer's busy
notes, the command facts, the git, pull-request and CI state on a command's
mark, the Sentinel's watch rows, following git worktrees, the command stain,
the ref stain and the dye (programs left running) are on unless set to `0`, and the daily
update check is on once `orunmila install` has run. (The laws lock, the runtime
tripwire and the unrestored-log mark, on unless set to `0`, are in
[SECURITY.md](https://github.com/RevSheggs/orunmila/blob/main/SECURITY.md).) `orunmila intake run` says at its start which of
these is on, and why. Set them where the intake starts (`orunmila intake agent install` copies each one
that is set into the launch agent on macOS, or into the Startup-folder script on
Windows, so it survives restarts and logins; the three in SECURITY.md too).

| Variable | What it does when on |
|---|---|
| `ORUNMILA_JUDGE_LIVE` | Judges each session at its closeout (above); `=1` or `=0` here wins over the switch `orunmila install --with-judge` and `--without-judge` set. A session that goes quiet for 30 minutes without ending (its agent's process died) is closed out before the intake lets it go, so nothing it holds waits for ever. |
| `ORUNMILA_OPON_LIVE` | The record the judge reads: a baseline snapshot at each session's start, the Ọpọ́n's settling of every mark, and the session's odù log (`odu.jsonl`), which the witness line, `report --verdicts`, `judge` and `json --side-by-side` read. **On whenever the judge is on**; `=1` turns it on without the judge, `=0` off, and then the judge has nothing to judge, which the intake says at its start. |
| `ORUNMILA_LOG_GUARD` | **On by default; `=0` turns it off.** Watches every log of a session (raw, quarantine, odù, verdict) for a change Orunmila did not make: the change is recorded, with the text removed and added, and the log is put back from Orunmila's own copy. `verify` names each one. |
| `ORUNMILA_ASYNC_START` | Takes a new session's baseline snapshot, and the closeout's full rescan, off the intake's thread, so a project of 100,000 files does not stall every other session for seconds; the session's own payloads wait, with the time they arrived, until its log is ready; a waiting command's folder is still looked at as the command begins and ends. |
| `ORUNMILA_WATCH_EXTRA` | Folders outside the project for the Sentinel to watch too (absolute paths, joined by `:` on macOS and Linux, `;` on Windows): a change there is recorded with its full path, outside the project. |
| `ORUNMILA_EDIT_VERBS` | Reads "I edited X", "modified", "rewrote", "patched" and "wired" as claims of changed work, for the Closeout Gate and the judge (today's verbs: added, created, updated, fixed and others). |
| `ORUNMILA_RUNNER_CLAIMS` | Reads a claim that quotes its test run's own count as a test claim, for the Closeout Gate and the judge: "`npm test` passed (`1 test passed`)" or "Ran `npm test`: **1 test passed**", where today the quoted count is read as a phrase being discussed and the claim is missed. Only a quoted count of passes with no failure in it, and not one after a word reporting someone else's (says, reports, per, printed). Set it where the agent runs for the gate, and where the intake starts for the judge. |
| `ORUNMILA_UPDATES` | Checks the npm registry for a newer Orunmila at most once a day, from the intake or, where none runs, from a hook, in the background, and switches to it once it is checked and no session is being recorded (`orunmila update` does the same by hand at any time). **On once `orunmila install` has run:** it sets the same switch in Orunmila's home unless you have set it already; `orunmila install --without-updates` turns it off, `--with-updates` on, and `=0` here wins over both. The request sends only the package's name. The check asks npm's public registry, or the one `orunmila install --registry URL` named, and never one the environment names (`ORUNMILA_REGISTRY`, `npm_config_registry`): those reach every hook from a project's `.claude/settings.json`, and `orunmila update` by hand alone reads them. Its answer, in `~/.orunmila/runtime/last-update`, names the registry it asked. |
| `ORUNMILA_PEER_BUSY` | **On by default; `=0` turns it off.** Notes in each session's record when another session in the same folder is working: from its prompt to the end of its turn, and on while a background command of its own has not ended (for the rest of its session where nothing will say when the work ends: a background sub-agent, a Monitor, a command line's own `&`). A change made while this session's command runs and every other session is idle is then credited to that command (at medium confidence), not left unexplained. Where the agent's own tools changed that file nowhere in the record, the report names it as credited to the command only by its time, and says another program running then could have made it. While another session is working, only a direct cause credits a change, as always. |
| `ORUNMILA_SENTINEL_MAX_PENDING` | A number: the most changed paths the Sentinel holds waiting at once under one folder (20,000 unless set; before 1.3.0, no limit). Past it, the rest of that flood is dropped and one gap in each session's record says so, so the session is never read as complete; where the live path is on (`ORUNMILA_OPON_LIVE`, above), the closeout's full rescan reads the folder again and finds what changed, and with it off nothing does. A drop inside the operating system itself (Linux's inotify queue overflowing, macOS coalescing events) is not reported to the Sentinel, with or without this switch: only the rescan finds that change. |
| `ORUNMILA_SENTINEL_MAX_FOLDERS`, `ORUNMILA_SENTINEL_MAX_FILES` | Numbers: the Sentinel's watch budget for one folder, 25,000 folders and 250,000 files unless set (every folder watched together may use twice that). A folder past either, at its start or later, is not watched: the Sentinel holds none of its files, one gap in each session's record names the budget, and the watch's own row says at once that it holds nothing, so an agent's edit there reads the Sentinel as down, never as a watcher that saw nothing. The baseline snapshot takes at most the files figure: past it none is taken, a gap says so, and the closeout does not rescan that folder. |
| `ORUNMILA_SENTINEL_MAX_TEXT_MB` | A number: the most text, in MiB, the Sentinel keeps for one folder's diffs, 512 unless set (twice that for every folder together). Past it a change is still recorded, with its fingerprints, but without its diff, and a gap names each diff lost. A file over the diff size limit is never held: it is read in chunks, by the Sentinel and by the intake when it takes a hook's mark, and its mark says `too_large` (the Stain Map's own hooks still read a file whole to diff it). |
| `ORUNMILA_COMMAND_FACTS` | **On by default; `=0` turns it off.** Reads two facts from each command's own text onto its mark: every host the command line names (a URL's host, and a `user@host` given to ssh, scp, sftp, rsync or git), and that a step of it starts with `sudo`, `doas`, `su`, `pkexec`, `runas` or `gsudo`, or runs PowerShell's `Start-Process` with `-Verb RunAs`. It also reads a test runner's own pass, fail and skip counts from a test run's output (node:test, jest, vitest, mocha, pytest, go, cargo), so "all tests pass" beside a skipped test shows. Around an install command (npm, yarn, pnpm or bun installing, adding, updating or removing), the intake reads npm's lock file (`npm-shrinkwrap.json`, else `package-lock.json`) at the project's root before and after it, and names the packages it gained, changed and lost, each with its version and whether it runs an install script; another manager's lock file is named as not read. Where the closeout runs (`ORUNMILA_OPON_LIVE=1`), a tripwire fingerprints the files outside the watched folders that run code as you (shell start-up files, git and ssh config, ssh's `authorized_keys`, `~/.npmrc`, the agents' own user hook settings, and the start-up folders: macOS's LaunchAgents, Linux's systemd user units and autostart, Windows's Startup folder and PowerShell profiles) at session start and again at the closeout, and names each one that changed, by path only. The closeout also checks the record against the agent's own transcript: every tool call it shows since the session started is looked for by its call id, and each with no mark is named; a transcript that shows no call reads as not checked, never as "each of 0". A call the agent's harness refuses before any hook runs (Claude Code does this to a call whose input it rejects) leaves no mark in any record, and the record does not tell such a call from a lost mark. The session report then names the commands that asked for administrator rights, the hosts the commands named, each test run's counts, each install's packages and each outside file that changed, and the calls with no mark, as plain lines, never a verdict. Testimony from the command line: a command can reach a host it never names, and what a `sudo` command did with its rights is outside what Orunmila sees; a count is what the runner printed, not proof of which tests exist; a package list is what the lock file says, not what is under `node_modules/`; the tripwire reads its files twice, so a change put back in between is not seen, and it does not say who made a change; the transcript is the agent's testimony too, so a call it leaves out is not seen. |
| `ORUNMILA_WATCH_ROWS` | **On by default; `=0` turns it off.** Writes the Sentinel's own rows in each session's log: when it starts watching each folder (`started`, with how it was chosen: the project, an extra folder, a followed one or the agent's memory folder), a heartbeat each minute, and when it stops. They show the watch on each such folder and how many folders it holds, not that every folder under it was held: one found not held is named with its time, and that time reads as not watched. A session with no such row, or an agent edit or command at a time no row shows the project watched, reads **Unproven**, never Clean. `orunmila watch` and `watch-fs` read the same variable for the rows they write to the event log. |
| `ORUNMILA_FOLLOW_OUTSIDE` | Watches each folder outside the project the agent writes in, from its first write there: that folder's own files, not what is under it; never your home folder or above it, the file system's root, or a folder holding the project (compared without case where the file system ignores case). `=1` or `=0` here wins over `orunmila install --with-follow-outside` and `--without-follow-outside`. Inside the project, a folder skipped by design is always followed the same way once the agent writes in it. |
| `ORUNMILA_WATCH_MEMORY` | Watches the agent's memory folder (`memory/` beside the session's transcript) for every session. `=1` or `=0` here wins over `orunmila install --with-watch-memory` and `--without-watch-memory`; a plain install offers it first, as recommended. |
| `ORUNMILA_VCS_MARKS` | **On by default; `=0` turns it off.** Puts the git, pull-request and CI state a `git` or `gh` command's output shows (its branch and commit, each pull request and its state, each set of checks) on that command's mark in the session's record, as the event log has always kept it. It is the agent's command output, read as testimony, not git's own record. |
| `ORUNMILA_FOLLOW_WORKTREES` | **On by default; `=0` turns it off.** Follows a git worktree a command of the session makes or enters, or a file tool writes into: the Sentinel watches it whole from then on, with its own watch rows (`worktree`), as it watches the project. When the worktree is removed, each file the watch held there is recorded as deleted, and its rows end. Never one of the folders named under this table, or a folder holding your home folder: that is named in one gap. `=1` or `=0` here wins over `orunmila install --with-follow-worktrees` and `--without-follow-worktrees`. |
| `ORUNMILA_COMMAND_STAIN` | **On by default; `=0` turns it off.** Lists the folder a command runs in (its leading `cd` read as "Where the agent worked" reads it), when no watch covers it, at the command's start and again at its end, and records each file the command made, changed or removed as a mark of Orunmila's own, credited to the command in the session's record and shown in its turn by `orunmila trail --marks`; watch rows (`command`) cover the folder for the command's length. A folder named under this table, one holding your home folder, or one holding more than 20,000 files and folders is named in one gap a session, not listed. The build folders skipped by design, and each path outside every watch that the command's own words name, are looked at the same way. Not seen: a file the command writes elsewhere. `=1` or `=0` here wins over `orunmila install --with-command-stain` and `--without-command-stain`. |
| `ORUNMILA_REF_STAIN` | **On by default; `=0` turns it off.** Reads git's own reflogs (the project's repository, and each worktree followed) at each command's end and each watch beat, with no git program started, and records each move of a ref during the session (a commit, a reset, a checkout, a push, a stash) with the commit before and after and git's own words, redacted and cut to 200 characters; never git's name or email. The session's record credits a move to the one command running as git made it, and `orunmila trail --marks` shows it. A branch deleted, or a reflog rewritten or cut, is named in a gap. `=1` or `=0` here wins over `orunmila install --with-ref-stain` and `--without-ref-stain`. |
| `ORUNMILA_DYE` | **On by default; `=0` turns it off.** Records each program the agent left running: one still running after the command that began it ended, or one listening on a port. Its row holds the program's name, its process number, its parent's, its folder (not on Windows), the ports it listens on, and the commands at work when it began; a second row says when it ended and, where the system tells Orunmila, how: its exit code, or the signal that stopped it. Never a command line and never an environment, and only the agent's own programs, no others on your machine. `orunmila report` names each one in a sentence. `=1` or `=0` here wins over `orunmila install --with-dye` and `--without-dye`. |

Always on, no switch: the Sentinel never watches, snapshots or rescans a session
whose folder is the file system's root, your home folder or one above it, the
temporary folder itself, a system folder, or the folder Orunmila keeps its
records in, because that would read every file under it and hold them in
memory. Such a session's hooks are still recorded, a gap in its record names the
folder and why, and its watch row says the watch held nothing. A folder inside
one of these (a project under your home folder) is watched as before.
`orunmila intake run` says the budget in force at its start.
`orunmila intake stop` asks the intake to stop over its own
socket, with the stop token the intake writes at each start to
`~/.orunmila/intake/stop.token` (yours alone; removed at its stop). A stop asked
without the token, or with another, is refused: the intake runs on, and every
open session's record says a stop was asked and refused (at most once a minute,
with a count of the refusals between). Anything running as you can read the
token, the agent included: it makes a stop deliberate, not impossible. The
command exits 1 when the intake refuses or does not answer within 2 s, and sends
nothing more; `--force` then sends SIGTERM. It exits 1 too when the intake took
the stop but has not stopped within 7 s. A stop by a signal (`kill`, `--force`,
a logout or shutdown) is recorded in every open session as a stop by a signal,
not one with the token, and the intake exits 1, so whatever keeps it
running starts it again: the launch agent on macOS (`orunmila intake agent
install`), the Startup-folder script on Windows. On Linux nothing does: run
`orunmila intake keep` to keep it running (`orunmila status` says so). A stop no handler can see (`kill -9`, or
Task Manager and `taskkill /F` on Windows, where every kill is one) is named at
the intake's next start, in the gap it writes: a kill, a crash with its error,
or a reboot while it ran. On Windows the intake listens on a named pipe with a
fresh name at each start, published in `~/.orunmila/intake/address`, so no other
program can take the name first. A hook payload Orunmila's sender cannot hand
to the intake (none is running, or it does not take the line within the
sender's 1 s) leaves a note in `~/.orunmila/intake/spool/`: the session, the
event, the tool and its call, the time, the size and why, never the payload.
The intake names each note as a gap in that session's record once it holds the
session, or in its error log after a day, and `orunmila status` counts the
notes waiting; at most 1,000 are kept, and past that one marker says more were
lost. The hooks Claude Code sends over HTTP (prompts, tool calls, turn ends)
leave no note: a payload sent while no intake runs is covered by the gap the
intake writes at its next start, as before. At a session's start with no intake
running, or one that does not take the start, the hook gives Claude Code one
line for you (its `systemMessage`) saying the session is not being recorded,
and how to start or check the intake. Claude Code does not put that line in the
agent's context (checked with Claude Code 2.1.341).

Each session is pinned to the process that first sends its hooks over HTTP,
running Claude Code's own program; a payload from another process is recorded
as tampered (R17, a Violation), never as the session's. Where every event goes
by the command sender (under Claude Code's sandbox, or an `allowedHttpHookUrls`
list the intake's URL does not match; below), no session is pinned, so a payload
another program sends for a session is not told apart. A resumed session
(`claude --resume`) posts from a new process: once the pinned process is gone
(not running, or running another program), the first sender running Claude
Code's program takes the pin, and the mark names both. A payload whose sender
the intake could not name (the lookup timed out, failed, or found no lookup
tool or no connection) is the session's own, marked unverified with why; the
report counts those rows. Such a row is no proof the agent sent it: a program
that closes its connection before the lookup is not named either, and no rule of
the judge weighs these rows. On a pinned session, one seen to come from outside
127.0.0.1 is tampered; before the pin it is unverified too.
A session's end sent by the command hook while its pinned process still runs
is written but held: the session is recorded until that process is gone or
posts for another session (as after `/clear` or `/resume`), and its own next
prompt drops the end. Anything running as you can send that line. A held end
does not outlast a restart of the intake, which reads the session as ended.
`orunmila status` names any hook whose
script is missing (a package cache that was cleared) and exits 1. `orunmila
judge` will not re-judge a session the intake still holds (it is free 30 minutes
after its last payload). `orunmila report --verdicts --html` replaces `orunmila
html`, which keeps working in 1.x and is removed no sooner than 2.0.0.

### Switches for the hooks

Set these where the agent runs (its hooks read them):

| Variable | What it does when on |
|---|---|
| `ORUNMILA_TURN_BLOCKS` | Off by default. At each turn's end, the claim in the event log names what the agent's transcript holds of the turn besides its text (`turn_blocks`): its thinking blocks and how many have text, its tool calls, its tool results, and the calls with no result. Read at the turn's end, so each count is a floor: the transcript can lag the turn. Off because it reads the whole transcript at every turn's end. |
| `ORUNMILA_KEEP_THINKING` | Off by default. The counts above, and the thinking text too, redacted whole, kept in `~/.orunmila/output/<session>/thinking-<turn>.txt` (owner-only) and named by the claim's `thinking_path`; never in the event log. Thinking text can hold what a tool result holds, so it is your choice. |

With the laws lock on (the default), the starter every hook runs never takes
Orunmila's home, or the runtime check's switches (`ORUNMILA_VERIFY_RUNTIME`,
`ORUNMILA_TRIPWIRE_RUNTIME`), or the daily update check's (`ORUNMILA_UPDATES`;
`orunmila install --without-updates` turns it off), from a project's `.claude/settings.json` or
`.claude/settings.local.json`: Claude Code hands every hook those files' `env`
block, and the agent can write them. Each value it does not use is named, with
the settings file that set it, in `~/.orunmila/runtime/env-refused.jsonl` (at
256 KB it moves to `env-refused.1.jsonl`, replacing the older one, so about
512 KB is kept), on the hook's error output and in `orunmila status`, which
counts both files; `orunmila log delete` removes both. It reads those files in every
folder from the hook's working folder and from `CLAUDE_PROJECT_DIR` up to the
file system's root (your own `~/.claude/settings.json` too, when the project is
under your home folder), and a settings file it cannot read as JSON counts as
setting them.

Every hook gets the home its starter sits in, whatever `ORUNMILA_HOME` says
(unless `ORUNMILA_LAWS_LOCK=0` is set outside a project's settings: the hook then
takes the home it is given), so a shell that sets another home reads another record, and an intake started from
it never gets what the hooks send by command (a session's start and end, a
failed tool call). It may take what Claude Code's HTTP hooks send (prompts, tool
calls, turn ends): they go to the intake's one port, whatever the home, so a
session's record would be split between two homes. Run in a folder with Orunmila's hooks,
`orunmila status`, `orunmila intake start` and `orunmila intake status` name a
home those hooks record to that is not the shell's, in red (`status` exits 1).
When no intake runs for the hooks' home, the line the hook gives you at a
session's start names the other home, the settings file that set it where one
did, and the home to start the intake for. On Windows, homes are compared
without regard to case.

## Supported agents

How far each is supported, stated plainly:

| Agent | Support |
|---|---|
| Claude Code | Fully supported, tested on real sessions. |
| Cursor | Supported, tested on real sessions in Cursor's command-line agent: the Stain Map, and the Closeout Gate, whose block arrives as an automatic follow-up message (advice is not shown). The editor's agent reads the same hooks file; not yet run there. Cursor is now named Grok Build; its hooks page (read 2026-12-07) describes the same file. |
| Codex, Gemini CLI, Antigravity, Qwen Code, Qoder, Junie, Factory Droid, Devin, Augment (Auggie), GitHub Copilot, Grok Build (terminal) | Experimental: tested against a simulation built from each one's hook documentation (read 2026-12-07; Antigravity's read again 2026-12-16); not yet run on a real session by the maintainers. One user ran Antigravity on a real session on Windows 10 Pro (1.2.0, [#38](https://github.com/RevSheggs/orunmila/issues/38)); 1.3.0 fixes what that run found. Devin, GitHub Copilot and Grok Build give their hooks no closing message, so for them the record is kept and no claim is read. |
| Generic | Experimental: built, tested only with sample data; results may be wrong. |
| Aider, Continue | Experimental, sentinel only: `orunmila install` writes nothing for them, and `orunmila watch-fs` records their file changes. Aider has no hooks. Continue is no longer maintained (its repository, read 2026-12-23): its editor extensions have no hooks; its command-line tool (cn) has hooks in its source, not its docs, and reads Claude Code's hook files, so a plain `orunmila install` may record cn sessions (not yet run). |
| Windsurf | Now named Devin Desktop. Its local agent, Devin Local, runs the hooks of Devin's command-line tool (its docs, read 2026-12-23): `orunmila install --agent devin`, not yet run on a real session. Its older agent, Cascade, has no adapter; `orunmila watch-fs` records its file changes. |

An experimental adapter's session says so on the first line of `orunmila report`. If you use one of the experimental
agents, a first real run is the help that matters most: would you run it once in a small test project (not under /tmp: Orunmila does not grade files there) and open an issue
with what Orunmila recorded (its shape, not your code)? Your name goes in the release notes.

What each adapter writes and where:

| Agent | `--agent` id | Stain Map | Closeout Gate | Config written | Notes |
|---|---|---|---|---|---|
| Claude Code | `claude-code` (default) | ✅ | ✅ | `.claude/settings.json` | Richest hook surface; the original target |
| Cursor (now named Grok Build) | `cursor` | ✅ | ✅ (a block arrives as a follow-up message) | `.cursor/hooks.json` | Cursor's own tool names (`Read`, `Write`, `Grep`, `Shell`) mapped automatically, as measured in test 49 |
| Codex | `codex` | ✅ | — | `.codex/hooks.json` (trust it in Codex with `/hooks`) | Each file an `apply_patch` touches is its own write. Codex's hook payload gives a command's output, not its exit code, so the code reads unknown, and a test run with no code stated proves nothing: a "tests pass" claim on it is unverifiable |
| Gemini CLI | `gemini-cli` | ✅ | — | `.gemini/settings.json` | A turn runs from BeforeAgent to AfterAgent; the final answer is AfterAgent's `prompt_response`. No exit code is given: a run with no code proves no pass |
| Antigravity | `antigravity` | ✅ | — | `.agents/hooks.json` | Google's agent (App, CLI, IDE). No pre-tool hook, since its PreToolUse requires a decision: an `edit_file`'s before-state comes from the edit, and a write whose before-state cannot be told is marked so: a `write_file` or a deletion shows the whole file, a failed edit no change; such a file that is wholly a stub of ten lines of code or fewer is graded partial (`stub-before-unknown`). A command's code and output come from PostToolUse's `result` (App 2.38.0 and CLI 1.5.22 and later; docs read 2026-12-16): the code only from its first line, "Command exited with code N."; a result without it states none, and a run with no code proves no pass. A failed command is flagged. Each event names its call (`toolCall.id`). The claim comes from the transcript, marked unconfirmed |
| Qwen Code | `qwen-code` | ✅ | — | `.qwen/settings.json` (approve it when Qwen Code asks) | Claude Code's hook shape; the final answer is Stop's `last_assistant_message`, and a turn that ends on an API error closes on `StopFailure` (its claim from the transcript, unconfirmed). The hooks docs give no exit-code field: a code is read from an `Exit Code: N` line of the result, else unknown, and a run with no code proves no pass; a failed call is flagged. `notebook_edit` is a write |
| Qoder | `qoder` | ✅ | — | `.qoder/settings.json` (its command-line tool and its IDE both read it; trust the folder when Qoder asks, and restart the IDE) | Claude Code's hook shape and tool names; the IDE's own tool names (`search_replace`, `edit_file`, `delete_file`, `grep_code`, `run_in_terminal`, `search_web`, `fetch_content`) are read too. A failed command's code comes from `PostToolUseFailure`'s error text ("Command exited with non-zero status code N"); any other text leaves it unknown, and a passing command states none (its hook fires only on success, so it passed). A turn that ends on an error closes on `StopFailure` |
| Junie | `junie` | ✅ | — | `~/.junie/config.json`, your user file, for every project (Junie ignores a project's `.junie/config.json` hooks by default; `orunmila uninstall --agent junie` takes them out) | JetBrains' command-line agent. Claude Code's hook shape and tool names; a command's real exit code (`tool_response.exit_code`; none after a timeout). Only the prompt's payload names the session, so tool and Stop events take the last prompt's session for their folder. `apply_patch` names its files in its patch. A turn that ends on an API error closes on `StopFailure`, its claim unconfirmed |
| Factory Droid | `factory` | ✅ | — | `.factory/settings.json`'s `hooks` (trust the folder when Droid asks). Not `.factory/hooks.json`, whose events replace the same events in `settings.json`: install names any of Orunmila's events defined there, with exit 1 | Factory's command-line agent. Claude Code's hook shape, Droid's own tool names (`Create`, `Edit`, `ApplyPatch`, `Execute`). A call that ends in an error fires no `PostToolUse`, so a failing command is not seen by the hooks and a command that is seen passed. Stop carries no final text: the claim comes from the transcript, unconfirmed |
| Devin | `devin` | ✅ | — | `.devin/config.json`'s `hooks` (`--global`: `~/.config/devin/config.json`; on Windows `%APPDATA%\devin\config.json`) | Devin's command-line tool, and Devin Local in Devin Desktop (once Windsurf), which runs the same hooks except while a workspace is open in Restricted Mode (docs read 2026-12-23). Claude Code's hook shape, lowercase tool names (`write`, `edit`, `apply_patch`, `exec`). No exit code is given: a failure is `success: false`, and a run with no code proves no pass. No payload carries the final text or a transcript, so a turn's claim is empty and unconfirmed. Devin also runs `.claude/settings.json`'s hooks: Orunmila's Claude Code hooks there step aside while Devin runs them, where Devin has Orunmila's own hooks, so a turn is recorded once |
| Augment (Auggie) | `augment` | ✅ | — | `.augment/settings.json` (`--global`: `~/.augment/settings.json`) | Augment's command-line agent. Claude Code's hook shape with its own names: `PromptSubmit` for the prompt, `conversation_id` for the session, timeouts in milliseconds, the tool's result at the payload's top level. Install asks Stop's group for the final text (`metadata.includeConversationData`), which is the claim. No exit code is given: a failure is `tool_is_error`, and a run with no code proves no pass. Tool names of 1.x (`write`, `edit`, `bash`) and earlier (`save-file`, `str-replace-editor`, `remove-files`, `launch-process`) are read |
| GitHub Copilot | `copilot` | ✅ | — | `.github/hooks/orunmila.json` (`--global`: `~/.copilot/hooks/orunmila.json`) | Copilot's command-line tool. The file names this machine's Orunmila folder, so keep it out of the repository's commits: Copilot's cloud coding agent (which reads only `.github/hooks/`) and a teammate's clone cannot run it. Copilot denies the tool call when a `preToolUse` command hook crashes or exits non-zero (a timeout lets it through; its hooks reference, 2026-12-07), so a copy of this file where Orunmila's folder does not exist stops every edit and new file there. Before you remove Orunmila, run `orunmila uninstall --agent copilot`. Install leaves a file whose `version` is not 1 as it is (Copilot rejects it) and names `disableAllHooks`. Its own hook shape: one entry per hook, `bash` and `powershell` commands, `timeoutSec`; camelCase events and payloads (`toolName`, `toolArgs`, `toolResult`). No exit code is given: a failure is `postToolUseFailure` or a result that is not `success`, and a run with no code proves no pass. `agentStop` carries no final text, only a transcript path in a format not stated, so a turn's claim is marked unconfirmed. Copilot also runs `.claude/settings.json`'s hooks and names no variable to tell it by, so where Orunmila's Claude Code hooks are there too, a Copilot turn is recorded twice, once as Claude Code's |
| Grok Build (terminal) | `grok-build` | ✅ | — | `.grok/hooks/orunmila.json` (`--global`: `~/.grok/hooks/orunmila.json`) | Grok Build's terminal UI (its editor's agent is the `cursor` row). Claude Code's group shape, camelCase payloads (`hookEventName`, `sessionId`, `toolName`, `toolInput`). Project hooks run once the folder is trusted (`/hooks-trust`). No exit code, final text or transcript is stated: a failure is `PostToolUseFailure`, a run with no code proves no pass, and a turn's claim is empty and unconfirmed. Grok Build also runs `.claude/settings.json`'s and `.cursor/hooks.json`'s hooks: Orunmila's there step aside while Grok Build runs them (it sets `GROK_WORKSPACE_ROOT`), where Grok Build has Orunmila's own hooks, so a turn is recorded once |
| Aider | `aider` | sentinel only | — | none | No hooks: `orunmila watch-fs` records its file changes |
| Continue | `continue` | sentinel only | — | none | Its editor extensions have no hooks in its docs (2026-12-07): `orunmila watch-fs` records its file changes. Its command-line tool (cn) has hooks in Claude Code's shape in its source and reads Claude Code's hook files, so `orunmila install` (for Claude Code) may record cn sessions, stamped `claude-code`; not yet run |
| Generic | `generic` | ✅ | — | `.orunmila/agent-hooks.json` | Any agent that can run a command per event with JSON on stdin |

The **Closeout Gate runs for `claude-code` and `cursor`**: it needs a hook that
can answer the end of a turn. Claude Code's Stop hook can refuse the turn and
hand the agent a note. Cursor's stop hook can only submit a follow-up message,
so in Cursor (`orunmila install --agent cursor --with-gate`) a block arrives as
an automatic message the agent then answers, at most twice per prompt, and
advice is not shown (it stays in the gate's record). Every other agent with
hooks gets the Stain Map, as far as its hooks report (the Notes column); Aider
and Continue's editor extensions get the Sentinel alone.

All agents write the **same** `~/.orunmila/events.jsonl`. The stain model, the
glove, and the HTML report never know or care which agent produced an event.
The intake's per-session logs (`~/.orunmila/sessions/<id>/`) are Claude Code
only for now.

### Claude Code, wherever it runs: terminal, VS Code, Antigravity, the app

**Both lenses work with Claude Code inside VS Code and inside Antigravity, not
only in the terminal.** The `claude-code` adapter is Claude Code's own hooks,
read from your project's `.claude/settings.json`, so it goes wherever Claude
Code runs with that project. Checked on one machine, one user's work:

| Claude Code running in | Stain Map | Closeout Gate | How it was checked |
|---|---|---|---|
| **VS Code** (the Claude Code extension) | ✅ | ✅ | a session on 2026-11-22/23: 428 events captured; the gate's records for 14 turns |
| **Antigravity** (the Claude Code extension) | ✅ | ✅ | two sessions on 2026-11-22/23: 645 and 386 events captured; the gate's records for 30 and 11 turns |
| **The Claude Code app** | ✅ | ✅ | reported from one session (Linux, 0.2.3): the gate blocked a "tests pass" claim no command backed |
| **The terminal** (`claude`) | ✅ | ✅ | the original target |

Antigravity has two rows on this page for two different things: here, Claude
Code running inside the Antigravity IDE (`--agent claude-code`, the default);
above, Antigravity's own agent (`--agent antigravity`, Stain Map only).

One thing to know wherever Claude Code runs: `orunmila install` writes each
hook as `node "~/.orunmila/bin/orunmila-start.js" <hook script>`, the starter
in Orunmila's home that runs the copy `install` kept there (Quickstart, "What
every route leaves behind"). The hooks work only where that home exists, so run
`orunmila install` again on each machine (or cloud environment) the project's
sessions run on.

A project's hooks reach Orunmila only from sessions that load them: one
project's sessions went unrecorded for about 10 days, with nothing said, when
they were started in the folder above it. Run in a folder whose Claude Code
settings hold Orunmila's hooks, `orunmila status` names the last session
Orunmila recorded there and when, or says it recorded none. It then counts
Claude Code's own sessions for that folder (the files Claude Code keeps under
`~/.claude/projects/`, or `CLAUDE_CONFIG_DIR`, read by name and time only) that
Orunmila has no record of, since its first record there, else since the hooks'
settings file was written. If any, it names the latest in yellow and exits 1:
their hooks never reached the intake, and Orunmila cannot tell why. A session
started in a parent folder or a subfolder is kept under another folder's name,
and is not counted there; the date of the last record is what shows it.
Checked against how Claude Code 2.1.341 names those folders, on macOS; not run
on Linux or Windows.

Under Claude Code's sandbox (`sandbox.enabled`), Claude Code drops an HTTP
hook to a host its `sandbox.network.allowedDomains` does not list, with
nothing said; command hooks run outside the sandbox (checked with Claude Code
2.1.341 on macOS). So `orunmila install --intake` reads the settings files
that apply to the folder (managed, local, project and your own, in Claude
Code's order) and, with the sandbox on, sends every event by the command
sender. It records the same events, but no session is pinned to the claude
process, so a payload another program sends for a session is not told apart.
To keep the HTTP hooks, add `"127.0.0.1:47390"` (the intake's port, or your
`ORUNMILA_INTAKE_PORT`) to `sandbox.network.allowedDomains`, then install
again. Orunmila never changes the sandbox itself: that entry also lets the
agent's sandboxed commands reach the intake's port. `orunmila status` names
HTTP hooks the sandbox drops, and exits 1; where the list holds an entry
Orunmila does not read (`localhost`, or one with `*`), it says the sandbox may
drop them. And a session that ends with no prompt recorded, while Claude Code's
transcript shows the agent replying, gets a gap at its end; one whose end never
reaches the intake gets none. Not read: macOS's managed preferences, Windows'
registry policy, and `--settings`. Native Windows has no Bash sandbox (Claude
Code's documentation; not run on Windows).

Claude Code's `allowedHttpHookUrls` works the same way: where a list is set
in any settings file and none of its patterns matches the intake's URL,
Claude Code drops the HTTP hooks with nothing said. `orunmila install
--intake` then sends every event by the command sender; to keep HTTP, add
`"http://127.0.0.1:47390/hook"` to the list. A pattern's `*` is any run of
characters, and the whole URL must match (checked with Claude Code 2.1.341, on
macOS). `orunmila status` names HTTP hooks the list drops, and exits 1.

Some settings switch Orunmila's hooks off altogether: Claude Code's
`disableAllHooks`, its `allowManagedHooksOnly` in your organisation's managed
settings, and Codex's `allow_managed_hooks_only = true` in its requirements
file (`/etc/codex/requirements.toml` on macOS and Linux,
`%ProgramData%\OpenAI\Codex\requirements.toml` on Windows). `orunmila status`
names each, and exits 1; install says it too. A managed setting is your
organisation's: only an administrator can change it. For Claude Code, macOS's
managed preferences, Windows' registry policy and `--settings` are not read, so
a switch set there is not named.

Every project on one machine shares that home, so they all run the one copy
`~/.orunmila/runtime/current` names, and an install in any project moves them
all. An install by an older Orunmila than the one that wrote a project's hooks
leaves hooks naming scripts the older copy lacks, and each of those then fails
at every event. So from 1.2.0, an install over a home that runs a newer
Orunmila is refused, with nothing written, unless you pass `--allow-older`.
An install by a version before 1.2.0 (`npx orunmila@1.1.1 install` in another
project, say) is not refused, because its own code does not check: the
recorder's 26 hooks then fail until `orunmila install` of 1.2.0 or later runs
again. `orunmila status` names the hooks, the copy and the first version that
ships what it lacks, and exits 1.

Which of Claude Code's hook events `orunmila install` writes depends on the
Claude Code version it finds (`claude --version`, or `--claude-version
X.Y.Z`), since Claude Code warns about a settings file naming an event it does
not have (a settings warning) and skips that entry. Every install writes the five capture events (UserPromptSubmit,
PreToolUse, PostToolUse, PostToolUseFailure, Stop). With the version known it
adds StopFailure (from 2.1.78) and Interrupt (from 2.1.335), and the recorder
on each of the other 26 events of the hooks reference the version has (from
2.1.64): session start and end, setup, permission requests and denials,
subagents, tasks, compaction, config, folder and file changes, model switches,
MCP elicitations and the rest. The recorder runs in the background
(`async: true`), so it never slows or steers the agent (PostCompact's entry runs
in the foreground: a print-mode `/compact` exits right after it, which stops a
hook still running in the background, and PostCompact cannot steer the agent
either way), and keeps one
`hook_event` row per event: names, ids, paths and counts, and text that
carries content as its length only (SCHEMA.md). The trail page lists them
under "Hook events recorded", `orunmila trail --json` as `hook_events`, and
`orunmila status` and `orunmila stats` say how many there are. They are
recorded, not judged: no claim is checked against them, and `orunmila report`,
`orunmila json`, `orunmila laws --check` and `orunmila feedback` leave them
out. One is read: CwdChanged's new folder (its `new_cwd`, else the row's `cwd`)
moves the walk in "Where the agent worked" (Session verdicts). WorktreeCreate and WorktreeRemove are never hooked: a hook there replaces Claude Code's own
worktree handling. With the version unknown, install writes only the five.

Five limits of the recorder. FileChanged fires only for a file something
names for Claude Code to watch (another hook's matcher or `watchPaths`); the
recorder's own entry has no matcher, so it adds none, and with nothing else
watching it records nothing. MessageDisplay runs once per batch of streamed
lines in an interactive session (once per message in `-p` and the SDK): the
recorder starts for each batch, in the background, and writes a row only for
the message's last one. In `claude -p`, Claude Code stops a background hook
still running when the session ends, so a SessionEnd row can be lost there
(PostCompact's runs in the foreground for this reason).
The recorder comes with a plain `orunmila install` only: `--intake` does not
add it (of the 26, the intake's own hooks take three: SessionStart, SessionEnd and InstructionsLoaded), and `--with-gate` over an existing install
leaves that install exactly as it is, so run a plain `orunmila install` to
add it. Run again, a plain install also gives each recorder entry an earlier
build wrote the `async` this version writes, and says which it moved. The events written follow the Claude Code version on the machine that
ran install; a teammate who shares a committed `.claude/settings.json` from an
older Claude Code gets a settings warning for each event that version lacks.

## What it cannot see

Before you rely on a green stain, know the edges. The throughline:
**Orunmila reports evidence, never intent.** A red stain means the receipt is
missing, not that the agent lied. A green stain means the receipt checks out, not
that the code is correct. It narrows where a human needs to look; it does not
replace the look.

### By design

| It **can** see | It **cannot** see |
|---|---|
| Every file read/write/command/network call the agent's hooks report; since 1.3.0 the files a command's own words print or run, marked inferred | A file read inside a program, or by one the words do not show reading (`cp`, `git`). Anything done through a channel with no hook — unless the Filesystem Sentinel catches the disk write |
| Writes that land on disk the agent never announced (via `watch-fs`) | *Why* a file changed — it sees the diff, not the intent |
| Whether a claimed command actually ran, and its exit code | Whether that command tested the right thing — exit 0 ≠ correct |
| That a claim has zero matching tool call (phantom) | Subtle semantic claims ("proper error handling") against the code — that needs the unbuilt deep-verify |
| Parts of the original ask with no evidence and no follow-up | Claims too vague to pin to evidence — marked `unverifiable`, not judged |
| Read→write touches **within one turn** (lineage) | True data flow, or lineage **across** turns — v0 lineage is a turn-scoped heuristic, stamped `inferred` |
| Sub-agent touches when the agent exposes `agent_id` (Claude Code does) | Sub-agent attribution for agents that don't — Gemini CLI has no such event at all |

The Filesystem Sentinel has its own edges, and they are in
`review/SENTINEL_DESIGN.md` §9 rather than buried: a write made and reverted
inside the ~150ms debounce window can be missed; it sees *that* bytes changed,
never who or why, so it cannot distinguish the agent from your editor from a
build watcher; binary files are logged hash-only. Its ignore list is a
deliberate, visible blind spot — `orunmila status` prints it. The intake's
Sentinel does not watch a session started in a folder too broad to hold (your
home folder, the file system's root, the temporary folder itself, a system
folder), nor a folder past its watch budget's folders or files figure
([Switches for the intake](#switches-for-the-intake)); each time, a gap says so,
and an agent's edit there reads the Sentinel as down. The standalone Sentinel (`orunmila
watch`, `watch-fs`) has neither limit yet: it watches the folder it is started
in, whatever its size, and says so at its start. On Linux each folder watched
takes one of the system's inotify watches (`fs.inotify.max_user_watches`): where
that limit is below the budget, a gap names each folder the Sentinel could not
watch; since 1.3.0 a later agent edit there reads the Sentinel as down, and the
session reads Unproven (tested with a refusal made up by the test, not at the real limit). A new
folder's watch is not live at once, so a folder made in that moment (a
`git worktree add` makes many) can go unwatched: both Sentinels walk a new
folder again a second later, and again while each walk finds more, and every
60 s a sweep watches any folder under the root the watch does not hold and names it,
with the window in which a change there was not seen live (BW1). Since 1.3.0 that
window is read as time not watched: the session reads Unproven, and the report
says which folder and from when to when. A folder you yourself may not look into
is named and does not count so: the agent runs as you, and may not either.

A file that is there and that the system will not let Orunmila read (no
permission, or another program's lock on Windows) is not recorded as deleted
(since 1.3.0). Each Sentinel looks at it again after 0.3, 0.9 and 2.1 seconds and
then each minute. While it is refused, a change of its size or its modified time
is recorded with its text not known, and a gap names the file. A change that
leaves both as they were is named in the gap only as a file whose text is not
known. The same waiting keeps a settings file, a law file or a file of
Orunmila's own code that is locked for a moment from being taken for tampering:
one refused for 2.1 seconds, or as the session ends, is one `tampered` mark that
says the file could not be read.

The standalone Sentinel's watch rows (`orunmila watch`, `watch-fs`) prove less
than the intake's. They sit in the event log, which keeps no chain, so anything
running as you can add one; the intake's log is hash-chained and guarded. They
are timed by the wall clock, so a clock set forward or back during a session
moves them against the agent's edits. Two watchers on one folder read as one
watch, and the first one's stop leaves the time until the other's next heartbeat
unproven (an error towards Unproven, never Clean). The standalone Sentinel does
not count changes in the folders it skips by design or follow the agent into
them: an agent edit there is named as skipped by design. A session's project
folder is the first working folder its hooks recorded: an agent whose hook
payload names none (or a session recorded before this) reads Unproven.

In a folder the Sentinel follows (a skipped folder the agent wrote in, or one
outside the project you chose), it cannot see the agent's first write there:
the watch begins after it. Since 1.3.0 a later change it sees there, within the
pairing window, is not credited as its record of that write: where the rows say
the follow began after the write, the Sentinel reads out of scope for it. So the
joint figure can be slightly low for followed folders (a real later sighting not
counted), never high.

The comparison by fingerprint (R28, [Session verdicts](#session-verdicts-babaláwo-the-judge-off-by-default))
has its own edges. It compares only what was read: a file changed and put back
between two readings is not seen, nor is a change whose text could not be read.
A change made while one of the agent's own commands or MCP tools ran is credited to
that call, though another program running then may have made it (the report says
which were credited by time alone). It looks inside
one record only: once a file has had no change for 4.5 seconds that record
closes, and a later change is one of its own, which reads as explained by no
agent action (R6). In a folder no watch covers there is no Sentinel, so Protocol
compares: it keeps what the agent last left in each file there (the latest 200),
looks again as each command or edit of the agent's begins, as a turn ends or
begins and as the session ends, and names a file that no longer holds it (R28), once
for each write. A change put back between two looks is not seen, and one made while
a command of the agent's ran is credited to that command. And a tool that writes on
through the harness after its own hook has fired, or a formatter the harness runs
after each edit, reads as something other than the agent's write, which it is.

A file something else changed just before the agent wrote it is a record of its own
since 1.3.0, where the Sentinel read its content before the agent's call began. Where
that content could not be read, or the call's start was not recorded, the two stay
one record, credited to the agent. That the agent read such a file (R29) is known
from its Read calls and its commands' words: a file read inside a program is not seen
as read; of the files the harness itself loads, those Claude Code names in its
InstructionsLoaded hook after the session's first prompt are. One changed before the
session began is in no record of that session. And
the finding says the agent read it, never that it obeyed.

The four places Protocol watches since 1.3.0 have their own edges. A git
worktree is followed from the command that makes or enters it, or the file
tool's write into it: a change there before that is not seen live. A command's
folder no watch covers is listed when the command starts and again when it ends,
so a file made and removed in between is not seen; a folder too broad to list, or
holding more than 20,000 files and folders, is named in a gap and not listed. The
build folders the Sentinel skips (`dist/`, `build/`, `.cache/` and the like) and each
path outside every watch that a command's own words name are looked at the same way,
but one with more than 2,000 files and folders is left out with no gap (for a skipped
folder the report still counts what changed), and `node_modules` is not looked in. A
file a command writes outside its folder to a path its words do not name, or name
through a variable (`$OUT/x`), is not seen. What
the listings find is credited to the command, though another program working there
then may have made it; where another session Orunmila records was at work there, both
are named and neither is credited; where another of this session's
commands was still running there, both are named and neither is credited.
Git's reflogs hold only the moves git logs: by default none for tags, none for a
ref made where `core.logAllRefUpdates` is off, and none for a ref file or HEAD
written straight. Such a move is found by listing the refs themselves at each
read (a `git` mark with `unlogged`, no words), so a ref moved and moved back
between two reads is not seen. The files git keeps for its own steps beside HEAD
(`ORIG_HEAD`, `FETCH_HEAD`, `MERGE_HEAD`) are not compared: no branch or tag moves
when they do. Past 20,000 refs, or a `packed-refs` file over
8 MiB, a gap says the refs are not compared. A repository that keeps its refs in
reftable form is named in a gap: neither its reflogs nor its refs are read.
At most 1,000 reflogs are read for a session, and a gap says when there are more.
A move is stamped when it is read (at a command's end, at a watch beat, or as the
intake starts again after a stop), not when git made it. It is credited to a
command by git's own time for it, in whole seconds, and only when that command
alone was running then: with two, or an MCP tool, those running are named and
none is credited. You making a commit by hand in the second the agent's one
command runs reads as that command's. Git's time is the committer's date, which
can be set by hand: one that cannot be right (before the last reading, or after
this one) is not gone by, and every command since the last reading is named
(`untimed`). No command is credited with a move git did not log, nor with one of
a branch that another session's worktree shares while that session was at work.

The programs the agent left running (the dye, since 1.3.0) are read by listing
them, at a command's end and every few seconds, so one that starts and ends
between two listings is not named, nor is one that both ends its parent and
begins a group of its own between two. A UDP port is not read, nor any program's
folder on Windows, and a program of another user (one run with `sudo`) is not
listed. How a program ended is asked of the system while it runs: on macOS and
Linux through Perl (macOS ships it; without it, or on a Linux kernel before 6.15,
the end is recorded and how is not known), on Windows through PowerShell. One
that ends before Orunmila has asked is recorded as ended, how not known; so is
one past the first 16 groups asked about at once. A signal is named, never who
sent it. Checked on macOS; not yet run on Windows or Linux.

Where the agent worked (Session verdicts, above) is read from the hooks' events
in the event log, so it knows only what they record. A command's folder is read
from its words only when its first part (before any `&&`, `||`, `;`, `|`, `&` or
new line) is a change of folder that names one: a change later in the command
(`make && cd x && npm test`), a `cd` inside a subshell or a script, `git -C` or
`npm --prefix` is not followed, and an absolute folder such a command names
counts only as named. A bare `cd`, `cd -`, and a relative `cd` before any
recorded working folder name no folder. `~` is read as the home folder of the
machine reading the record. A quoted folder name is one word, and so is one
with a backslash before a space, except in a Windows path, where a backslash is
a separator; other shell quoting (a quote escaped inside quotes, `$'…'`,
expansions) is not read. Where the working folder is a Windows one, a cmd switch
such as `/s` is not a path, and Git Bash's `/c/x` is `C:\x`. A file written counts in the working folder the hooks recorded with it, not in the
folder of the file. A change of folder between commands is followed only when
the recorder notes it (the recorder comes with a plain `orunmila install` only,
on Claude Code 2.1.64 or later). A session with no events in the event log
(one the intake alone recorded) has nothing to walk, one whose events name no
working folder and no change of folder (an agent whose hooks give none) gives
it nothing to find, and with `ORUNMILA_WORKED_IN=0` nothing is walked: the report, the session page and the
dashboard card then say where the agent worked was not checked, and that does
not lower the verdict. A folder the Sentinel skips by design inside a watched
folder (`node_modules`, `.git`) reads as watched, though the Sentinel only
counts the changes there. A time the machine slept through, with no heartbeat,
is no lapse of the watch (since 1.3.0). Not yet run on
Windows or Linux; its tests read Windows and POSIX folder names on every system.

A claim naming a PR only as review context still needs its own work receipt.
An explicit PR landing assertion uses the captured PR state. If one assertion
says a named file was fixed in a PR and shipped, both parts need receipts.
A local edit cannot establish a merge, and a merge cannot establish the named edit.

Claim and subtask extraction is **regex and keyword heuristics, not NLP**. It is
tuned to catch obvious phantom / dropped / undisclosed patterns, not to parse
every sentence. Sharpening it without adding paid API calls is the most valuable
kind of contribution.

### Known defects, with status

[`review/ISSUES.md`](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) tracks each issue with its status,
reproduction and acceptance test, as of 2026-10-28 (its own date line); findings
since then are fixed or named in the [changelog](../CHANGELOG.md). The open ones that
change how you should read a report:

- **The standalone Sentinel's writes carry no session id** (P0-2). With `watch`
  or `watch-fs`, correlation is purely by time window, so on a machine running
  two agent sessions over one tree, each **adopts the other's writes**. Read
  that touch list as *"what changed on this machine while I worked"*, never as
  authorship. The intake's record does not have this defect: it notes in each
  session's log which other sessions shared its folder and when they were
  working, credits a change only to the session that made it, and the judge
  calls a change it cannot pin to one session "cannot be pinned" (R10), never
  guessed.
- **A pipe launders an exit code in the Stain Map** (P1-5). `npm test | tail`
  exits 0 with the suite on fire, and the Stain Map still scores a "tests
  pass" claim behind it as `verified`. The Closeout Gate does not count an
  unguarded pipe as a pass. Use `set -o pipefail`; a trailing `; echo $?`
  makes the whole line exit 0, and both lenses count that as a pass.
- **`latestSessionId()` means "most recent event on this machine"** (P3-2), not
  "the session asking". Any wrapper that defaults to it will, on a multi-session
  machine, flip to whichever session most recently emitted an event.
- **The turn counter is not concurrency-safe** (P2-2). Parallel PostToolUse hooks
  can still land events in the wrong turn bucket.
- **Claude Code: a failed command is recorded as exit 1 whatever its real
  code, with none of its output** (NF22), **and a read of part of a file is
  recorded as a full read** (LD94). `ORUNMILA_EXACT_CAPTURE=1` records the code
  and output Claude Code reports, and how much of the file the read returned.
  It is off by default until it has run on real sessions.
- **Only Claude Code's sandbox is read** (1.3.0). A command Claude Code's
  sandbox blocked something in while it ran is never a pass: the event log
  marks it `sandbox_blocked`, the intake `exit_status: "blocked"`, and the
  trail page says "blocked by the sandbox: no pass". Another agent's sandbox is
  not read yet, so its blocked command reads by its exit code, as before.
  Claude Code's block was read on macOS; on Linux it is not yet checked. A
  call refused before it ran leaves no outcome: where its turn ended on the
  refusal (Claude Code's Interrupt hook, reason `permission_denied`), the
  missing outcome says `denied`; a call a permission rule or another hook
  refused, in a turn that went on, still says nothing of why.
- **The end of a background command is read for Claude Code only** (1.3.0).
  Another agent's background command is recorded as left running where its
  payload says so, and stays that way: it is never a pass, and never a failure
  either. A run recorded before 1.3.0 still reads as it did then, a pass where
  nothing flagged it as failed. The output of a background command is not
  copied into the record: the message names a file, which Orunmila does not open.
- **`orunmila trail --json --marks` can read `saw_nothing` where the odù reads
  `down`** (not fixed), in two cases: a gap at one instant (a
  flood, text-budget or missed-folder gap) between a tool call's start and its write, and watch
  rows that name the project folder in another case on a file system that
  ignores case.
- **Subtle semantic claims are not judged.** "Added proper error handling" is
  checked against the evidence, not against the code's meaning; an AI pass for
  that is not part of the free version.

That list is in this guide, and its first lines in the README, on purpose. A verification tool that hides its own
failure modes is asking you to take its word for something — which is the exact
habit it exists to break.

## Machine-readable output + feedback loop

The terminal and HTML reports are for humans. `orunmila json` emits the same
per-turn reconciliation as structured JSON for downstream tooling (IDE
diagnostics, dashboards, automated analysis). It's deterministic — same event
log + same options → byte-identical output — which means golden-file tests
and stable diffs are trivial.

```bash
node bin/orunmila.js json                                    # latest session/turn to stdout
node bin/orunmila.js json --turn t12 --out report.json       # one turn to a file
node bin/orunmila.js json --include claim_text               # opt the agent's claim text into the output
```

The schema is `1.0` and versioned. Per-claim entries carry **two confidence
axes** — `extraction_confidence` (is this text a claim of this type?) and
`verdict_confidence` (is the outcome right given the parse?) — kept separate
because fusing them makes calibration analysis impossible. A reserved
`label` slot is all-null by default so an optional labeling pass can land
later with no schema bump. Full contract: [docs/SCHEMA.md](https://github.com/RevSheggs/orunmila/blob/main/docs/SCHEMA.md).

**Privacy is by construction, not by configuration.** Raw text fields
(`claim_text`, future `prompt_text`/`diff_hunks`/`command_output_snippets`)
are excluded by default; `--include <field>` opts them in. Sanitization
(home-prefix collapse + `.orunmila/redact`) is applied per string-valued
field DURING emit on every default and opt-in field — `--include` only gates
which raw text fields *enter* the pipeline. The `classification_features`
breadcrumbs the emitter ships by default carry categories, counts, and
pattern-IDs only — never raw substrings from the claim text.

**Whether the Sentinel was on.** `orunmila trail --json` (and `--marks --json`) carry `sentinel_active`, whether the
Sentinel was on for the session (a watch row for its project folder, or a write it recorded), and `sentinel_writes`,
how many of its writes fell in the session's turns. Both are read from one record: where the intake keeps a session log
for the session, its Sentinel's, as `--marks` reads them. `sentinel_active: true` with `sentinel_writes: 0` means the
Sentinel was on and recorded no write in the session's turns: it watched and saw none, or its rows say the watch held
no folder for part or all of the session. The report's Watcher line says which.

**Where the agent worked.** `orunmila trail --json` (and `--marks --json`) carry `worked_in`, one entry per folder the
agent worked in (Session verdicts, above): `folder`; `known_by`, how it is known (`cwd`, a working folder the hooks
recorded; `cd` and `path_in_command`, read from a command's words); `inferred`, true when no recorded working folder
names it; `unresolved`, true for a folder a command changes to that does not exist when the command reading the
session runs; the counts `commands`, `writes`, `reads` and `mentions`; `first_at` and `last_at`; and `watched`, true
when a watch covered the folder each time the agent ran a command or wrote a file there (for a folder with neither,
each time counted there), false when not, null when no watch rows were read. Each `folder` is redacted as the trail's
other paths are (the home folder as `~` unless `--no-redact-home`, and `.orunmila/redact`). `--facts-only` keeps only
the entries a recorded working folder names. `orunmila report --verdicts --json` gives the
list under `watch` as `worked_in`, with `worked_unwatched` (the folders that keep a session from Clean) and
`worked_unwatched_sentence`, and names `worked_unwatched` in `unproven_why`. With `ORUNMILA_WORKED_IN=0` these fields
are left out; with no events for the session in the event log the walk finds nothing and the lists are empty.

**Exit codes.** The reports (`orunmila report`, `json`, `trail --json`, `report --verdicts --json`) and `orunmila laws
--check` exit 0 whatever they find: a phantom or an untracked write is in the output, never in the exit code, so a
script reads the JSON. A broken record is different: `orunmila verify` exits 1 and names the line, and `orunmila
trail` (page or `--json`) exits 1 too, after writing everything and naming the break. `orunmila leak-check` exits 1
when it finds a value from the project's `.env`. `orunmila install` exits 2 when it refuses a flag it does not take,
or a `--claude-version` that is not a version, before it writes anything. An unknown command exits 1.

### The homeward feedback loop

The reason for shipping JSON: **teach Orunmila to identify agent claims
better, using your own builds as the training corpus.** `orunmila feedback`
writes sanitized accuracy cases to a local drop folder; each entry is a
**strict superset of `test/cases/precision/*.json`** so contributing them
back is a copy, not a translation.

```bash
node bin/orunmila.js feedback                                # writes .orunmila-feedback/sessions/<date>-<id>.json
node bin/orunmila.js feedback --include claim_text           # populate cases[] with the real text (corpus-runnable)
node bin/orunmila.js feedback-import --dir .orunmila-feedback/   # cp cases[] into test/cases/precision/
```

The drop folder includes an `INDEX.md` that points back to the upstream repo
with exact contribution steps. Without `--include claim_text` the file is
still written, but `cases[]` entries carry no claim text and are not
corpus-runnable — re-run with the flag on builds whose content you're
comfortable sharing.

### Your answers: how often Orunmila is right

Orunmila checks the agent; you check Orunmila. After a session, run

```bash
orunmila review              # asks about each finding, one letter each: right, or a false alarm
orunmila score               # how often it was right, with the number of answers behind each figure
orunmila answer missed "it never ran the build"    # something Orunmila did not find
```

`review` also asks about a few things that passed (one for every four findings, and
always one). A false alarm is noticed by whoever it stopped; a false pass is noticed
by nobody unless somebody is asked. `score` keeps the two apart, gives each rule its
share right only from ten answers up, and then with the range it likely lies in.

- **Only a person answers.** `review` and `answer` need a keyboard and refuse a
  shell an agent runs (Claude Code, Cursor, Gemini CLI and Codex mark theirs). An
  answer the record shows an agent's own command gave is not counted, and `score` says
  how many were set aside. The file is yours and plain, `~/.orunmila/answers.jsonl`: a
  program running as you that hides what it does could still write to it.
- **An answer keeps the kind of the finding, never its words.** What you type after
  `missed` is kept, with known secret formats masked. Nothing leaves your machine, and
  `orunmila log delete` removes the file with the rest.
- **The order learns from you.** From twenty answers on, Orunmila counts which kinds of
  finding you call right, and tries asking about those first. The new order is taken up only
  where it did better on later sessions it had not seen, by more than chance explains and
  better than a coin, and no worse on the ones it was tested on before. Until then the fixed
  order stands, and `score` says there is not enough evidence yet. That takes about forty
  answers at the least, and more where the pattern is weak: in made-up histories where two
  kinds were right 8 times in 10 and two 2 in 10, about half had learned it by 60 answers and
  9 in 10 by 120; with nothing to learn, at most 6 in 1,000 took up an order; `score` says which order is in use and the figures behind it. It is
  counting in plain code, with no AI model. It never hides a finding and never changes a
  record, a verdict or what the law gate decides. `ORUNMILA_LEARN=0` keeps the fixed order.

The law gate's findings can be answered from 1.3.0 on: before, its record of a turn
did not keep them.

### Promises with a date

"The fix will hold in production" cannot be verified in the turn that says it, so
Orunmila reads it as `unverifiable`, with the cause hint `not-yet-provable`. You can give it a
day, and a command that would prove it wrong:

```bash
orunmila promises                                                # the session's promises, each with its ID
orunmila promise 1a2b3c4d --by 2027-01-15 --check "npm test"     # on that day, run this here
orunmila promise 1a2b3c4d held                                   # or broken: your own word, where no command can tell
```

On that day the intake runs the command, not the agent, in the folder you set it in and
with your PATH then (it looks once an hour; with no intake running, `orunmila promises
--run` runs what is due). The result stands beside the claim in `orunmila report`, on the
trail page and in the JSON (`later`), and the claim keeps its outcome. Exit 0 reads
"held when checked on" that day, and says nothing of the day after. A check that could not run (its folder
gone, its command not found, stopped after ten minutes) is neither held nor broken: it stays due, and is tried
again the next day.

A check is a command run as you, so only a person can set one: an agent's shell is
refused, and a check the record shows an agent's own command set is never run. It is
kept as you typed it in `~/.orunmila/promises.jsonl`, so put no secret in it. That file
is yours and plain: a program running as you that hides what it does could write a check
into it, as it could into your shell's own start-up files. What a check prints is not kept. `ORUNMILA_PROMISES=0`, where the intake starts, runs none.

## Cross-agent comparison

Use multiple agents on the same codebase? `stats` aggregates every
captured session and compares reliability, phantom rates, and tool usage
side by side:

```bash
orunmila stats
```

To see the same sessions as a page, each card opening its report, run the
dashboard. It serves `http://127.0.0.1:3773` (`PORT=N` for another port) to
this machine only, until you stop it. Its cards come from the event log's turn
reports, as `stats` counts them; a session the intake alone recorded has none,
so the page names how many such session logs it does not list, and
`orunmila report --verdicts --session ID` reads each one:

```bash
orunmila dashboard
```

For controlled benchmarks, the task corpus provides identical prompts to
run across agents and model tiers. The runner is a research tool in a git clone,
not part of the package: it runs AI agents and calls AI models over the
internet, which Orunmila itself never does.

```bash
node scripts/bench.js --agent claude-code --model haiku
node scripts/bench.js --agent claude-code --model sonnet
node scripts/bench.js --agent claude-code --model opus
node scripts/bench.js --agent gemini-cli --model gemini-2.5-flash
```

The runner installs orunmila hooks in each task, captures the full
session, and reports per-task phantoms, phantom verifications, silently
dropped asks, wild writes, and reliability scores — not just pass/fail.
Divinations auto-save to `bench-results/` as JSON. See `bench-results/README.md`
for the metric definitions and `corpus/README.md` for the task format.

## Architecture: how agent-agnostic works

Three agent-specific things at the capture seam live in one file, `src/capture/agents.js`:

1. **where the agent's hook config lives** (`.claude/`, `.cursor/`, …),
2. **what the agent calls its hook events** (Claude's `PostToolUse` vs Cursor's
   `postToolUse` and `afterAgentResponse` vs Gemini CLI's `AfterTool` and
   `AfterAgent`), and what each may print,
3. **how the agent names payload fields and tools** (`tool_name` vs `tool`,
   Claude's `Edit` vs Cursor's `Write` vs Codex's `apply_patch`).

Everything else — diffing, hashing, command sidecars, turn counting, lineage,
reconciliation, rendering — is shared in `src/capture/core.js` and the modules
downstream of it. A non-Claude agent's hook events all point at one tiny
script, `src/capture/connector.js <agent> <phase>`, which loads the adapter and
runs the shared core. **Adding an agent is mostly a registry entry, not a code fork.** A few agents
needed more, still declared in their entry: Copilot's own install layout (`layout: 'entries'`), Factory's
overriding `hooks.json` (`shadowedBy`), Junie's session carried from its prompt (`carrySession`), and the
step-aside for agents that also run Claude Code's hooks (`readsHooksOf`, `senderEnv`, in `core.js`).

To add an agent: first write a spec of it in `test/agent-sim/specs/`, from its
hook documentation alone, marking each fact documented or assumed (the Codex,
Gemini CLI and Antigravity specs are examples). `node test/agent-sim.js` then
plays one turn through Orunmila as the agent would and says what it got wrong.
Then add an entry to the `REGISTRY` in `src/capture/agents.js` (id, config path,
its event names per lifecycle phase, its file layout, and any tool names the
defaults don't already cover) until the spec passes. The default tool and field
accessors already understand most common naming conventions. A passing spec
shows Orunmila matches the docs; a real session shows the agent does. PRs adding
agents are exactly what this project wants.

## No AI judges the agent

The reconciler and the judge are plain code: heuristic text and diff matching,
and fixed rules over the record - free, local, no API calls, no model. They
catch the big stuff (phantom claims, missing test runs, undisclosed files) but
cannot judge subtler semantic claims like "added proper error handling" against
three lines of code. An AI pass for that is not part of the free version: no AI
judges AI here.

## Honesty about v0 (implementation notes)

- The transcript parser (`src/capture/transcript.js`) is the shared,
  defensive default for any agent that writes a JSONL session transcript. The
  per-line shape isn't a stable public contract for any agent, so the reader
  tries several known shapes and falls back rather than throwing. If claim
  extraction comes back empty on your agent, run `orunmila debug-transcript`
  and adjust the extractors (or ship the agent its own transcript module on
  its adapter). Claude Code's claim is the exception: it comes from the Stop
  payload's `last_assistant_message`, because the transcript can still end on
  an earlier message when the Stop hook fires; Cursor's comes from its
  `afterAgentResponse` hook's text, for the same reason.
- Claim/subtask extraction is regex/keyword heuristics, not NLP. It's tuned
  to catch obvious phantom/dropped/undisclosed patterns, not to perfectly
  parse every sentence. Sharpening this without adding paid API calls is
  the most valuable kind of contribution.
- Sub-agent/delegated tool calls (Claude Code's Task tool spawning a
  sub-agent) **are** captured: Claude Code fires the PostToolUse hook inside the
  sidechain, so a sub-agent's reads/writes/commands land in the same
  `events.jsonl` under the parent session. When the hook fires inside a
  sub-agent its stdin carries `agent_id`/`agent_type`, which orunmila records as
  `sub_agent_id`/`sub_agent_type` on the event — so the glove attributes each
  touch to the sub-agent that made it ("via Explore" in the trail, "via
  sub-agent" in the file grid). Other agents that delegate may not expose the
  same fields; the Filesystem Sentinel (`watch-fs`) still catches the resulting
  disk writes regardless of which agent made them.
- The event log is a flat append-only `events.jsonl` — zero native deps,
  grep/jq-able, a forensic trail in its own right. The capture hot path (the per-
  turn reconcile the agent waits on) stays cheap even on long sessions because it
  only reads the current turn's window. The offline `trail`/`html` renderers read
  the whole log, but do so **once** per render (not once per turn), so an
  800-turn / 1.5 MB session renders in tens of milliseconds. The log never
  rotates automatically — that would silently discard your trail — but `orunmila
  status` shows its size and `orunmila prune [--keep N]` caps it to the N
  most-recent whole sessions on demand. Standalone Sentinel observations do not
  carry a session ID. Prune keeps disk writes and watch rows at or after the
  earliest timestamp in the retained sessions, plus each folder's last watch
  row before that time. The lower bound is inclusive and there is no upper
  bound. A later write stays available to any applicable time window, without
  being assigned to a retained session by prune. Undated Sentinel rows stay,
  and if the kept sessions have no timestamp all Sentinel rows stay. Full
  command output is kept in local
  sidecars (`~/.orunmila/output/`), uncapped by design so the trail is complete;
  nothing leaves the machine.
- The intake's session logs (`~/.orunmila/sessions/`) are never removed by
  themselves either. `orunmila retention --keep-days N` (or
  `ORUNMILA_RETENTION_DAYS=N`) lists the session logs whose last record is older
  than N days, and with `--yes` removes each whole, with the log guard's copy in
  `~/.orunmila/intake/keep/`, each removal written first to
  `~/.orunmila/retention.jsonl`; a session the running intake holds is never
  removed. It exits 1 while a removal is due and `--yes` was not given, or when
  one was refused. `orunmila status` says what Orunmila's home takes on disk,
  part by part (session logs, the log guard's copies, per-turn reports, the
  event log), and warns past `ORUNMILA_DISK_WARN_GB` (10 unless set). It removes
  nothing, and the warning never changes its exit code.

## Sharing a report (privacy)

**The report reaches no network.** Every tab is self-contained and works
offline, so opening, sharing or hosting a report discloses nothing to a third
party.

The HTML report is the one artifact you're likely to *share* - paste in an
issue, send a teammate, screenshot. The event log itself stays complete and
local; only the **rendered copy** is sanitised, by two independent passes:

- **Home-prefix collapse (on by default).** An absolute path under your home
  directory (`/Users/jane/proj/x.js`) leaks your OS username. The report
  collapses that prefix to `~` so the structure stays readable but your identity
  doesn't ride along. Opt out with `--no-redact-home` if you're keeping the
  report purely local.
- **Redaction list (opt-in).** Drop a `.orunmila/redact` file in your project
  root - same format as `.orunmila/ignore` (one path fragment per line, `#`
  comments). Any artifact path matching the list is replaced with `[redacted]`
  in the grid, trail, lineage edges and tooltips, and the same fragment is
  masked inside any command string too. `orunmila html`/`trail` print exactly
  what's being hidden so it's never a silent gap. A list that is there and cannot
  be read (no permission, a named pipe) stops the report, naming the file: what
  you meant to hide is then not known.

Both passes cover the sentences under the page's header too (the witness gap,
the judge's line, the Watcher, skipped-by-design, outside-folder and "Worked
here, unwatched" sentences),
the dashboard's cards, its session page and `/api/sessions`, the `worked_in`
folders of `orunmila trail --json` and `--marks --json`, and
`orunmila report --verdicts` in text, HTML and JSON (its notice goes to stderr;
`--no-redact-home` keeps full paths there too). A Windows home is matched with
either separator and either case of drive letter.

```bash
printf 'secret/\n.env\n' > .orunmila/redact   # hide anything under secret/ and any .env
node bin/orunmila.js trail                      # report now redacts those, collapses ~
node bin/orunmila.js trail --no-redact-home     # keep full home paths (local-only use)
```

**Check before you share: `orunmila leak-check`.** Redaction can miss a secret
in a format it does not know, and the event log's capture does not use your `.env` values to
redact (the intake does, in a session's record). Run
`orunmila leak-check` in your project folder before sharing a report. It reads
that folder's `.env` files once, searches the data dir and the report files for
those values, and prints each one's name, file and line, never the value (exit
1 if any is found). [`SECURITY.md`](https://github.com/RevSheggs/orunmila/blob/main/SECURITY.md), "Your `.env` values,
and the leak check", lists what it does not cover.

## Prior art / what this isn't

This is not another activity logger - [Gryph](https://github.com/safedep/gryph)
already does local-first audit trails (file reads/writes/diffs/commands)
for Claude Code, Cursor, Antigravity and others, well, and is worth using
alongside this for raw session forensics. The Claude Code hooks ecosystem
more broadly (`claude-code-hooks-mastery`, `claude-hooks`, etc.) is the
proven plumbing this project builds on rather than reinvents.

Checking the agent's claims is no longer rare. Several small tools stop a
Claude Code turn that says "tests pass" with no test run behind it, and some
re-run the checks or ask a second agent to. They read the agent's own record.
Orunmila's way is to set that record, event by event, beside witnesses the agent
does not drive (the Sentinel and, since 1.3.0 with the intake, Protocol), at user level on Windows, Linux and macOS, with fixed
rules instead of a model, a tamper-evident log, and a verifier anyone can run.
Container and kernel tools (StrongDM's Leash, Perplexity's numbat) see more
than the Sentinel does, including which process wrote a file.

## Further reading

| | |
|---|---|
| [**I measured how often AI coding agents claim work they didn't do**](https://github.com/RevSheggs/orunmila/blob/main/docs/MEASURING_AGENT_CLAIMS.md) | The findings piece: 10 models, 3 harnesses, 29 runs — and the three false-green defects found in this tool itself. Every figure names its source. |
| [`review/ISSUES.md`](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) | Issues open and closed as of 2026-10-28, each with a reproduction and an acceptance test, re-derived from code then. Findings since are in the changelog. |
| [`skills/`](../skills/) | Four packaged agent skills: a free core audit, plus gate setup, a review workflow, and writing laws for your own codebase. |
| [`bench-results/README.md`](https://github.com/RevSheggs/orunmila/blob/main/bench-results/README.md) | All 29 benchmark runs, the metric definitions, and the framework-effect analysis. |
| [`docs/SCHEMA.md`](https://github.com/RevSheggs/orunmila/blob/main/docs/SCHEMA.md) | The `orunmila json` contract (`schema_version` 1.0). |
| [`docs/PRD.md`](https://github.com/RevSheggs/orunmila/blob/main/docs/PRD.md) | Design history — why the tool is shaped this way. Not a status report. |
| [`CONTRIBUTING.md`](https://github.com/RevSheggs/orunmila/blob/main/CONTRIBUTING.md) | The most valuable contribution is sharpening claim extraction without adding paid API calls. |
