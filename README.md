# Orunmila

### What your AI coding agent said it did, checked against what actually happened

**Orunmila is a free command-line tool that checks what your AI coding agent said it did against what actually
happened on your machine.** It records the agent's own actions, watches your project folder on disk, and shows, claim
by claim, which claims have a receipt and which don't. No AI model judges anything, and it all runs on your machine.

Orunmila was created by Olusegun Ayoade (RevSheggs) and is free and open source under the Apache 2.0 licence.

Please star ⭐ the repo if you want us to keep developing and improving Orunmila!

[![CI](https://github.com/RevSheggs/orunmila/actions/workflows/ci.yml/badge.svg)](https://github.com/RevSheggs/orunmila/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/orunmila.svg)](https://www.npmjs.com/package/orunmila)
[![node](https://img.shields.io/node/v/orunmila.svg)](https://www.npmjs.com/package/orunmila)
[![license: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

[Try it](#try-it-without-installing) · [Quickstart](#quickstart) · [What it catches](#what-it-catches) ·
[What it cannot see](#what-it-cannot-see) · [What leaves your machine](#what-leaves-your-machine) ·
[New here](docs/START.md) · [Guide](docs/GUIDE.md)

```
$ orunmila report

=== orunmila: session demo1 / turn t1 ===

Claims:
  ✅ verified
     "I added input validation to login.js"
  ❌ phantom - claimed, no evidence
     "wrote a test in login.test.js."
     evidence signals: high-specificity-mismatch (inference, not a verdict)
  🔥 phantom verification - claimed tested/works, no passing run
     "Tests pass."
     evidence signals: no-verification-attempted (inference, not a verdict)

The code as it now stands:
  1 code file changed; no test command Orunmila knows ran in this turn

Original ask, checked independently of what was claimed:
  ✅ addressed - "Add input validation to login.js"
  ℹ️  acknowledged as incomplete - "write a test for it."

Summary: 1 verified, 0 partial, 1 phantom, 1 phantom-verification,
         0 unverifiable, 0 silently dropped, 0 undisclosed changes, 0 untracked writes
```

*The agent said it added validation, wrote a test, and that the tests pass. The record backs the first. It holds no
write to the test file and no test run.*

**What it is not.** It is not a code reviewer: a green mark means the receipt checks out, not that the code is right.
It is not an AI model: fixed rules read the record. It is not a sandbox: it can refuse to let a turn end, but it does
not stop commands as they run. A red mark means a receipt is missing, not that the agent lied.

**How it knows.** Three witnesses, joined in one record.
- The **Glove** is the agent's own hooks: each file its file tools read or changed, each command and its exit code
  (where the agent reports one), each tool and web call; a file a command changes shows as that command.
  On Claude Code (2.1.64 and later) it also records the session's other hook events (not judged).
- The **Sentinel** watches your project folder on disk, whoever changes it, so a change the agent never mentioned shows.
- **Protocol** (from 1.3.0, with the intake) looks where those two cannot: worktrees the agent makes, other folders
  its commands run in, git's own record of commits and resets, and programs left running.

*(The name: Orunmila is the Yoruba orisha of wisdom and divination.)*

## Try it without installing

```bash
npx orunmila demo
```

This makes a sample report from a scripted session, on your machine. Or [see the live report](https://revsheggs.github.io/orunmila/).
Below, its page: 2 of 7 claims verified, 2 partial or unverifiable, 1 phantom, 2 phantom verifications; 1 dropped part of the ask, 1 undisclosed change, 1 untracked write.

![The demo's page: 2 of 7 claims verified, the Glove and Sentinel joint figure, and the untracked write ranked first](https://raw.githubusercontent.com/RevSheggs/orunmila/main/docs/images/stain-map.png)

## Start here

| You want to | Go to |
|---|---|
| Start from nothing: what it is, ten minutes to a first report, what it stores, what it cannot see | [docs/START.md](docs/START.md) |
| Use it on your own agent | [Quickstart](#quickstart), below |
| Know what it can and cannot tell you | [What it catches](#what-it-catches) and [What it cannot see](#what-it-cannot-see) |
| Look up a command, a law, a switch or a number | [The guide](docs/GUIDE.md) |
| Change the code | [CONTRIBUTING.md](https://github.com/RevSheggs/orunmila/blob/main/CONTRIBUTING.md): a map of the system and your first hour |

## Quickstart

Needs Node.js 18 or later and nothing else: no dependencies, no account, no API key. Used on real sessions on macOS;
on Linux and Windows, tested in CI only.

```bash
npm install -g orunmila && orunmila install --with-gate
```

**Upgrading?** Run `orunmila install` again in each project: what changes
[from 1.2.0](CHANGELOG.md#upgrading-from-120),
[from 1.1.x](CHANGELOG.md#upgrading-from-11x), [from 1.0.x](CHANGELOG.md#upgrading-from-10x).

Then **start a new session** of your agent in that folder (hooks are read when a session starts). After its first turn:

```bash
orunmila report
```

Then:
- `orunmila watch` runs the Sentinel while you work; it has no watch budget yet. Keep it running in the project folder: its watch rows (one at the start, a heartbeat
  each minute, one at the stop) are what let a session read **Clean**. A session whose record does not show the Sentinel watching every agent edit and command reads
  **Unproven**, never Clean; so does one where the agent worked in a folder no watch covered.
- `orunmila trail` makes one offline page for a session; `orunmila dashboard` lists the event log's sessions at 127.0.0.1:3773.
- For a chained record anyone can verify: `orunmila install --intake`, then `orunmila intake start`.

**What install writes.** To see it first, writing nothing: `orunmila install --dry-run`.
- Hooks in your agent's settings for this project (Junie's: your user file). `orunmila agents` shows where.
- A copy of Orunmila in `~/.orunmila/`, which the hooks run.

**Turning it off.**
- `orunmila uninstall` takes Orunmila's own hooks out of this folder's agent settings and says what it removed. Your
  other hooks and settings stay.
- `ORUNMILA_LAWS=off`, in your own shell, switches the Closeout Gate off for one session.
- `orunmila log delete` deletes the stored data. It lists everything first.

**If no report appears.**
- Start a new session: the hooks load at session start.
- Run `orunmila lenses` to see what is installed.
- Run `orunmila status` to see what is live.

**For scripts.** `orunmila json`, `trail --json` and `report --verdicts --json` print JSON. The reports exit 0
whatever they find, so read the JSON, not the exit code; `verify` and `trail` exit 1 on a broken record, `leak-check`
on a found value: [exit codes](docs/GUIDE.md#machine-readable-output--feedback-loop).

Claude Code is fully supported. Cursor is supported. Other agents are experimental:

| Agent | Support |
|---|---|
| Claude Code | Fully supported, tested on real sessions. |
| Cursor | Supported, tested on real sessions in Cursor's command-line agent: the Stain Map, and the Closeout Gate, whose block arrives as an automatic follow-up message (advice is not shown). The editor's agent reads the same hooks file; not yet run there. Cursor is now named Grok Build; its hooks page (read 2026-12-07) describes the same file. |
| Codex, Gemini CLI, Antigravity, Qwen Code, Qoder, Junie, Factory Droid, Devin, Augment (Auggie), GitHub Copilot, Grok Build (terminal) | Experimental: tested against a simulation built from each one's hook documentation (read 2026-12-07; Antigravity's read again 2026-12-16); not yet run on a real session by the maintainers. One user ran Antigravity on a real session on Windows 10 Pro (1.2.0, [#38](https://github.com/RevSheggs/orunmila/issues/38)); 1.3.0 fixes what that run found. Devin, GitHub Copilot and Grok Build give their hooks no closing message, so for them the record is kept and no claim is read. |
| Generic | Experimental: built, tested only with sample data; results may be wrong. |
| Aider, Continue | Experimental, sentinel only: `orunmila install` writes nothing for them, and `orunmila watch-fs` records their file changes. Aider has no hooks. Continue is no longer maintained (its repository, read 2026-12-23): its editor extensions have no hooks; its command-line tool (cn) has hooks in its source, not its docs, and reads Claude Code's hook files, so a plain `orunmila install` may record cn sessions (not yet run). |
| Windsurf | Now named Devin Desktop. Its local agent, Devin Local, runs the hooks of Devin's command-line tool (its docs, read 2026-12-23): `orunmila install --agent devin`, not yet run on a real session. Its older agent, Cascade, has no adapter; `orunmila watch-fs` records its file changes. |

Other routes and what an install leaves in `~/.orunmila/`: [Quickstart: every route](docs/GUIDE.md#quickstart-every-route).

## What leaves your machine

- **The record and the reports:** nothing. Reports load nothing from the network, so opening or sharing one reveals
  nothing to a third party.
- **The update check:** at most once a day, a request to the npm registry naming only the package (and, when there is a newer one,
  its version). `orunmila install --without-updates` turns it off. Before a newer version is downloaded, its provenance record is
  fetched from the same registry, and any version not built by Orunmila's own GitHub workflow is refused.
- **No telemetry, no account.**

## Security

Report a vulnerability privately: [SECURITY.md](https://github.com/RevSheggs/orunmila/blob/main/SECURITY.md). The only official sources are github.com/RevSheggs/orunmila and the `orunmila` npm package. Releases from 1.0.0 carry npm provenance, a signed record of the commit and workflow run that built them: `npm audit signatures`, run in a project that installs `orunmila`, checks it. On a version before 0.2.2, upgrade, then run `orunmila log redact`: those versions stored the log readable by other accounts and did not redact secrets ([0.2.2 advisory](CHANGELOG.md#022--2026-11-10-security-patch)).

## The three lenses

|  | **The Stain Map** | **The Closeout Gate** | **The Babaláwo** |
|---|---|---|---|
| what it does | records + reports | **refuses** | judges each session's record |
| when | after each turn | before a turn is allowed to end | at each session's closeout |
| can it stop the agent? | never | yes — 2 of its 8 laws block | never |
| agents | every agent with hooks | `claude-code` and `cursor` | `claude-code`, through the intake (a preview) |
| install | `orunmila install` | `orunmila install --with-gate` | `orunmila install --intake`, then `orunmila install --with-judge` |
| read it | `orunmila trail` | `orunmila laws` | `orunmila report --verdicts` |

The Closeout Gate judges what the Stain Map records, so it needs the Stain Map underneath it. `orunmila lenses` shows
which you have. [The three lenses](docs/GUIDE.md#the-three-lenses) in the guide has the rest.

## What it catches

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

Every finding is evidence, never a verdict on intent: a red stain means the receipt is missing, not that the agent lied. The Report tab of `orunmila trail` turns the findings into a message you paste back to the agent, asking for the evidence or a fix on each.

## What it cannot see

**Orunmila reports evidence, never intent.** A green stain means the receipt checks out, not that the code is correct. It narrows where you need to
look; it does not replace the look. The edges to know first:

- The Closeout Gate runs for Claude Code and Cursor; in Cursor a block arrives as a follow-up message and advice is not shown. Other hooked agents get
  the Stain Map; Aider and Continue's editor extensions, the Sentinel.
- Claims are read by fixed rules over the agent's words, not by a model, so an agent can word a claim the rules miss.
- The Glove is the agent's own tools reporting on themselves. The Sentinel sees that bytes changed, never who changed them, and nothing outside the
  folders it watches (with the intake, the git worktrees the agent makes or enters are followed too, and a folder a command runs in is looked at
  before and after it; any other folder outside the project only if you choose it: `orunmila install --with-watch-memory`, `--with-follow-outside`).
  The intake's Sentinel does not watch your home folder or one above it, the root, the temporary folder itself, a system folder, Orunmila's own folder
  or a folder past its watch budget: start the agent in a project folder. A session whose record does not show the Sentinel watching, or where the
  agent ran commands or wrote files in a folder no watch covered, reads Unproven, never Clean. The event log `orunmila watch` writes its rows to keeps
  no chain: anything running as you can add a row there. The intake's record is chained.
- With two agent sessions in one folder, the standalone Sentinel cannot tell their changes apart; the intake's record can.
- A command's exit 0 means it ran and passed, not that it tested the right thing.

Every limit, and the known defects with their status: [What it cannot see](docs/GUIDE.md#what-it-cannot-see) in the
guide, [`review/ISSUES.md`](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) (as of 2026-10-28), and
the [changelog](CHANGELOG.md) for findings since.

## How accurate is it?

**Coverage: 100%**, with the intake, in seven scripted real sessions on one Mac. The Glove and the Sentinel both recorded every agent edit, with the same content: 555 of 555 on 1.3.0, 623 of 623 on 1.3.1.

| What happened, in seven real sessions | Hooks only | Orunmila |
|---|---|---|
| Agent edits recorded | 623 of 623 | 623 of 623 |
| Those edits confirmed on disk, with the same content | none: the hooks are the agent's own report | **623 of 623** (the Sentinel) |
| Commands the agent ran | 82 of 82 | 82 of 82 |
| Project files a command wrote | 0 of 14 | **14 of 14** (the Sentinel) |
| Files a command changed in a folder no watch covers | 0 of 49 | **49 of 49** (Protocol) |
| Git's moves: commits, resets, a branch, a worktree | 0 of 38 | **38 of 38** (Protocol) |
| Programs left running | 0 of 7 | **7 of 7** (Protocol) |

Each release was measured by itself on Claude Code (26 December 2026); the table is 1.3.1's. "Hooks only" is what the hook rows of the same record name: the command, not the files it changed. [How it was measured, and the lifetime figure](docs/GUIDE.md#coverage-orunmila-beside-hooks-only).

**Detection,** on a labelled set:

| Measure | Result | Source |
|---|---|---|
| Detection accuracy, sentinel ON | **100%** (41 of 41 assertions over 20 turns) | `npm run accuracy` |
| Detection accuracy, hooks only | 95.1% (39/41) | `npm run accuracy` |
| **What the sentinel is worth** | **+4.9 percentage points** | the delta between those two |
| Trail completeness (the glove) | 100% (28/28 events in the trail) | `npm run accuracy` |
| False alarms on ordinary non-work text | 0 — 15/15 cases stayed clean | `test/cases/precision/` |

**Read that honestly: the labelled set is 20 turns and 41 assertions.** That is small. "100% on our labelled set" is the claim; "100% accurate" is not. The test suite fails when these figures differ from what `npm run accuracy` measures; CI runs it on Windows, Linux and macOS. How each figure was made, and the three false-green defects real sessions found in Orunmila itself: [How accurate is it?](docs/GUIDE.md#how-accurate-is-it) in the guide, and [**I measured how often AI coding agents claim work they didn't do**](https://github.com/RevSheggs/orunmila/blob/main/docs/MEASURING_AGENT_CLAIMS.md).

## What's new

- **1.3.1 (2026-12-26):** a branch made with a git worktree is recorded by its own name, and each release's own coverage score is published, beside what hooks alone record. [Changelog](CHANGELOG.md#131--2026-12-26).
- **1.3.0 (2026-12-24):** a third witness, Protocol, watches worktrees, the other folders a command runs in, git's own record and the programs left running; the witnesses are compared by content; work in a folder no watch covered reads Unproven; the intake's Sentinel has a watch budget; you can say whether a finding was right (`orunmila review`, `orunmila score`) and give an agent's promise a day to be checked (`orunmila promise`); and a repository can no longer have a program of its own run at the closeout. [Upgrading from 1.2.0](CHANGELOG.md#upgrading-from-120).
- **1.2.0 (2026-12-10):** eight more agents (experimental), Claude Code's other 26 hook events recorded (not judged), and Codex, Gemini CLI and Antigravity recording again. [Upgrading from 1.1.x](CHANGELOG.md#upgrading-from-11x).
- **1.1.1 (2026-12-04):** documents: the free white paper, and the README and the guide brought up to date.
- **1.1.0 (2026-12-04):** a session reads Clean only when the record proves the Sentinel was watching, the laws lock is on by default, and `orunmila uninstall` is new. [Upgrading from 1.0.x](CHANGELOG.md#upgrading-from-10x).
- **1.0.1 (2026-11-30):** Orunmila's home moved to github.com/RevSheggs/orunmila, and a Windows intake start was fixed.
- **1.0.0 (2026-11-29):** each session recorded in a log anyone can check, against an open v1 specification ([`spec/`](spec/README.md)), with `orunmila verify`. [Changelog](CHANGELOG.md#100--2026-11-29).

## The guide

Everything else is in [docs/GUIDE.md](docs/GUIDE.md), one section per subject: every install route; the trail page and its tabs; the Closeout Gate's eight laws, its block budget, the facts line, the claims block and what counts as proof; session verdicts and the intake's switches; the supported agents; every limit and known defect; JSON output, exit codes and the feedback loop; cross-agent comparison; the architecture; sharing a report safely; and prior art.

## Contributing

[CONTRIBUTING.md](https://github.com/RevSheggs/orunmila/blob/main/CONTRIBUTING.md) has a map of the system, how to run it from a clone, and the gates a change must pass. The most valuable contributions are sharper claim reading without paid API calls, a new agent's adapter, and `orunmila feedback` cases from your own sessions.

## License

Apache License 2.0 ([`LICENSE`](LICENSE)), copyright Olusegun Oluwatosin Ayoade ([`NOTICE`](NOTICE)); versions up to 0.2.1 stay MIT. It grants no rights to the Orunmila name or logo: see [`TRADEMARKS.md`](TRADEMARKS.md). Third-party licences: [`THIRD_PARTY_LICENSES`](THIRD_PARTY_LICENSES).
