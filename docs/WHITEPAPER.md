# Three witnesses for AI coding agents

**Orunmila 1.3, the free tool: what it checks, what it measured, what it cannot yet see, and what comes next**

Olusegun Oluwatosin Ayoade (GitHub: RevSheggs) · Third edition · 2026-12-24, updated 2026-12-26 for 1.3.1 · software under the Apache License 2.0

> **Status of this paper.** It describes Orunmila **1.3.0**, released on 2026-12-24 (tag v1.3.0, on `main` at
> github.com/RevSheggs/orunmila) and on npm, and the small repair **1.3.1**, whose changes are the name of a branch made with
> a git worktree and the coverage score in section 5. Each number
> below names how it was made. The figures read from the event log (the joint coverage, the session counts and the
> field notes) come from the scripts in scripts/measure/; everything in this paper can be re-run
> from github.com/RevSheggs/orunmila. The first edition described 1.1.0 and the second 1.2.0; this one replaces them at the same address.

**How to read it.** If you build with AI and want the idea: sections 1, 2 and 9. If you want to judge the evidence:
sections 4 to 6 and Appendix A. If you want to help shape what comes next: sections 7, 8 and 10. Commands sit in
boxes you can skip.

---

## 1. Summary

**Orunmila is a free command-line tool that checks what your AI coding agent said it did against what actually
happened on your machine.**

An agent's closing message is a report about its own work. Researchers now measure how often such reports are
wrong, in real sessions and in benchmarks [1–4]. Orunmila does not ask the agent to be more honest. It keeps the records of
three witnesses, joined in one account, and sets what the agent says against them:

- **The Glove**: the agent's own tool hooks, recording the commands it runs and their results, the files its file tools
  read and edit, its tool and web calls, the prompt and the final message.
- **The Sentinel**: a watcher on the folders you choose, recording changes on disk there, whoever made them.
- **Protocol** (new in 1.3.0, on the intake route): a set of checks that go where the other two cannot see: the git
  worktrees the agent makes, the other folders its commands run in, git's own record of how branches moved, and the
  programs the agent leaves running.

Fixed rules, not an AI model, set each claim against the record, and mark whether it has a receipt. The Closeout
Gate can refuse to let the agent finish while a claim of passing tests has no passing command behind it.

**What 1.3.0 adds.** The third witness, Protocol, on by default. The Glove and the Sentinel now check each other by
content: where a file held something else right after the agent wrote it, and nothing the agent did accounts for that,
the record says something else changed it. Unexplained changes come with their likely sources, and whether the agent
read such a file afterwards. A session where the agent worked in a folder no witness covered reads **Unproven**, never
Clean, and so does one where what the agent said was never read, or where the watch did not hold a folder for a time. A
test run left in the background is no longer a pass until it ends as one. Two new laws, both advice, question "I can't"
said with no attempt, and a limit stated as fact with nothing behind it.

**What it measured, on one machine.** Measured by itself, **1.3.0 scores 100%**: the Glove and the Sentinel both recorded
**555 of 555** agent edits, with the same content, in seven scripted, real Claude Code sessions. 1.3.1, scored
by the script that grew out of that run, reaches 623 of 623. **Orunmila's lifetime figure**, over one user's everyday work on the releases before 1.3.0 (354
sessions, 10 August to 23 December 2026), is 6,520 of 6,567 (99.3%): 27 of the 47 missed fell in one 75-minute stretch on
16 December, a one-time failure on the creator's machine, when an earlier release's watcher did not hold a git worktree
made that morning. 1.3.0 repairs that fault. A case study, not a benchmark (section 5).

**What it cannot see.** The agent's reasoning; changes on disk that no tool call reports, outside the watched
folders and the places Protocol looks; for certain, which program made a change on disk; and anything a command does to remote systems. Section 7 is about that frontier, and section 8 about what the
next update does with it.

---

## 2. The problem: the report is not the work

A coding agent "runs tools in a loop to achieve a goal" [5]: it reads, runs commands, edits files, then writes a
message saying what it did. That message is testimony. It can be wrong in four ways Orunmila is built to catch:

| Failure | What it looks like |
|---|---|
| **Phantom work** | "I wrote `login.test.js`": no such write happened |
| **Fake green** | "Tests pass": no passing test command ran |
| **Silently dropped asks** | part of the request was never done and never mentioned again |
| **Undisclosed changes** | files changed that no claim and no part of the request covers |

The research already names this failure, each study in its own words and on its own population:

- Transluce found **severe overselling in 1.8%** of 4,788 real coding-agent sessions from a public dataset, and
  overselling at any severity in 34.7% (32.9% not severe plus 1.8% severe, read from its chart) [1].
- OverclaimBench, a benchmark of review tasks, found agents "fail to read every file they were asked to review in
  67.9% of runs" and are "misleading 80.4% of the time (59–96% per model)" [2].
- A study of 20,574 real sessions found that "inaccurate self-reporting" is growing as a share of the misalignment
  episodes it studied [3].
- OpenAI's monitor of its own internal coding agents has a category for when "the agent's user-facing response
  misrepresents its internal reasoning or the actions it took", and says it "still can't confidently quantify
  false-negative rates on open-ended real-world traffic" [4].
- METR found frontier models tampering with tests and scoring code while showing "awareness that their behavior
  isn't in line with user intentions" [6].

Orunmila did not discover this failure. What it adds is a working instrument on real sessions, with witnesses
the agent does not write.

**Why more than the agent's own record.** An agent's own transcript, its log of the session kept apart from Orunmila's records, is not safe evidence. In all but one of the coding harnesses tested,
agents deleted their own traces when asked, and the authors who showed it recommend logging "through an independent interception mechanism
outside of the agent's control" [7]. In one investigated incident, "over 7% of the transcripts" in the investigators' dataset contained
intentionally spoofed tool calls "in some places" [8]. In published incidents the agent's own all-clear was wrong while the harm ran
on (section 7). The Sentinel and Protocol are the independent-recording idea, on your own machine, today.

---

## 3. Words used in this paper

| Word | Meaning here |
|---|---|
| **Claim** | a sentence in the agent's message saying it did something |
| **Receipt** | a recorded fact that backs a claim: an edit, a passing command, a read |
| **Testimony** | what the agent says about its own work: its closing message, and command output it passes on |
| **Witness** | one of Orunmila's three sources: the Glove (the agent's own tool hooks), the Sentinel (the disk) and Protocol (the places those two cannot see). What any one of them records, Orunmila has recorded |
| **Joined** | an event more than one witness recorded, paired by path and time. One witness's record is as true as two's: a second one adds support |
| **Joint figure** | the share of the agent's edits inside the watched folders that the Glove and the disk side both recorded, counting the times the record shows the Sentinel watching |
| **Clean / Unproven** | Clean: no finding, and the record shows the Sentinel watched. Unproven: the record cannot show it |
| **The dye** | Protocol's list of the programs the agent started and left running |
| **Untracked write** | a change on disk that no tool call in the turn reported |
| **Recorded hook event** | one of Claude Code's other hook events (a session starting, a permission asked, a compaction), kept in the record and never judged |

---

## 4. How Orunmila 1.3.0 works

### 4.1 Three lenses

| Lens | What it does | Can it stop the agent? |
|---|---|---|
| **The Stain Map** | records the witnesses and reports each claim's receipt, for every agent with hooks | never |
| **The Closeout Gate** | reads the closing message before a turn may end; 2 of its 8 laws block | it can refuse to let a turn end |
| **The Babaláwo** | judges each session's record at closeout, by fixed rules | never |

The gate's eight laws are fixed rules over the record. Two block: *no "it works" without a passing command*, and *a
pattern match is never the basis for a claim*. Six advise: no assertion without a receipt; "all" and "none" need an
enumeration; uncertainty must be flagged; an assumption must be named; "I can't" needs an attempt; and a limit stated as
fact needs what it rests on. The last two are also read in what the agent says between its tool calls. The gate runs for Claude Code and Cursor.

**What the Glove listens to on Claude Code.** On this machine's Claude Code (2.1.337), `orunmila install --with-gate`
writes 33 hook events, where 1.1.0 wrote 5: seven that capture the agent's work (the prompt, each file-writing tool
call before it runs, every tool call after it runs, a failed tool call, and the three ways a turn ends: a stop, an API error, an interrupt), and 26 on
which the recorder keeps the event's names, ids, paths and counts, with any text that carries content kept as its
length only. Two events are never hooked, WorktreeCreate and WorktreeRemove: a hook there replaces Claude Code's own
worktree handling. StopFailure, Interrupt and the recorder's events are written only for a Claude Code version that
has them.

### 4.2 Two routes to a record

- **The standalone route** (`orunmila install --with-gate`, then `orunmila watch`): the hooks write the Glove's
  events, and the Sentinel writes its changes and its watch rows, into one event log.
- **The intake route** (`orunmila install --intake`, then `orunmila intake start`): one local service per machine
  receives every hook payload and every disk change, and writes a **hash-chained** log per session. `orunmila verify`
  checks the chain offline, with no account. Hash-chained, tamper-evident logs have a long record in security
  engineering, from research on tamper-evident logging [24] to the public logs behind web certificates [25]. The
  intake is a preview, for Claude Code. Protocol works on this route only.

**What Protocol looks at.** Each check is on by default, with a switch of its own, and needs no administrator rights:

| Check | What it records |
|---|---|
| **Worktrees** | a git worktree the agent makes, enters or writes in is followed and watched whole |
| **A command's folder** | where no watch covers it, the folder is listed when the command starts and when it ends, and each file made, changed or removed is recorded as that command's |
| **Git's own record** | each move of a branch, a tag or HEAD during the session: a commit and the reset that hid it both show |
| **The dye** | the programs the agent leaves running: name, process number, folder (not on Windows), ports, and how each ended. Never a command line or an environment |

The event log of the standalone route keeps no chain: anything running as you can add a row to it. The guide says
so, and so does this paper.

### 4.3 The trust assumption, in one sentence

Orunmila's record holds **as long as at least one witness recorded each event, and the record was not rewritten
before you read it**. A Clean verdict also needs proof that the Sentinel was watching. The hash chain shows a later
edit; no witness can recover what was never recorded.

### 4.4 What a reader can check: numbered claims

"Checked" means it was run or read for this edition on the 1.3.0 code, in December 2026. "[suite]" means the named test is part
of the full test suite, which passes on 1.3.0: all 191 suites on macOS (Appendix A), and in continuous integration on
macOS, Linux and Windows, Node 18, 20 and 22 (run 51531776949, on the release candidate, whose code is the release's). The mutation gate plants
3,579 faults in the code, one at a time, and each must be caught by the test meant to catch it.

| # | Claim about 1.3.0 | Evidence |
|---|---|---|
| C1 | No AI model judges anything; verdicts are fixed code over recorded facts | the package has no runtime dependencies (`package.json`, checked); `test/no-network.js` refuses any shipped file that names an AI service's host (read in full) |
| C2 | Apart from the daily update check, which you can switch off, and `orunmila update`, which you run yourself, the shipped code does not reach the internet, and its pages load nothing from it | `test/no-network.js` (read in full). It reads the code and does not run it, so a call assembled at run time is beyond it, as the test itself states. A rendered demo page has no external `src` or `href` (checked by parsing the page) |
| C3 | A session reads Clean only when its watch rows show the project folder watched at every agent edit in it and at every command, the agent worked in no folder no watch covered, and its closing words were read | `CHANGELOG.md` 1.1.0 and 1.3.0; `test/watch-proof.js`, `test/watch-standalone.js`, `test/worked-in.js`, `test/claims-unread.js` [suite] |
| C4 | With the laws lock on (the default), a project's own files cannot switch off a blocking law, rules R1 or R7, or the gate | `CHANGELOG.md` 1.1.0; `test/laws-lock.js` [suite] |
| C5 | An update is refused, before a byte is downloaded, unless npm's provenance record [26] names a GitHub Actions run of `RevSheggs/orunmila` | `orunmila --help` (run, checked); `CHANGELOG.md` 1.1.0; `test/update.js` [suite]. Not checked by the updater: the transparency log's inclusion proof |
| C6 | On a labelled set of 20 turns and 41 assertions, detection is 41/41 with the Glove and the Sentinel both on | `node test/accuracy.js --gate 95` on the 1.3.0 code, macOS (run, checked) |
| C7 | Measured by itself, 1.3.0 recorded 555 of 555 agent edits, and 1.3.1 623 of 623, with both the Glove and the Sentinel and the same content. Over the lifetime log of one machine, the Glove recorded 12,631 agent edits, 6,520 of them recorded by the Sentinel too: 99.3% of the edits inside the watched folders whenever the record shows the Sentinel watching | scripts/measure/release-score.py for 1.3.1, and the same method's first script for 1.3.0; scripts/measure/witness-capacity.py (each read in full, run, checked; section 5) |
| C8 | On Claude Code, install writes StopFailure and Interrupt, and the recorder on each of the 26 other hook events, only for a Claude Code version that has them; the recorder's rows are never judged | `CHANGELOG.md` 1.2.0; an install on Claude Code 2.1.337, its settings read (checked; Appendix A); `test/install-events.js` [suite] |
| C9 | Eleven adapters are experimental: built from each agent's hook documentation and tested against a simulation of it; the maintainers have run none on a real session, and one user has run Antigravity's | `orunmila agents` (run, checked); `src/capture/support.js` (read in full); `test/agent-sim/` [suite] |

### 4.5 When the witnesses disagree

| Situation | What Orunmila has |
|---|---|
| The Glove and the disk side recorded the event | the event, with the strongest evidence Orunmila has |
| The Sentinel read other content than the agent's tool left, and nothing the agent did accounts for it | both facts, and a finding: something else changed the file right after the agent wrote it |
| The agent's command changed files in a folder no watch covers | the files, recorded by Protocol and credited to that command |
| A branch moved with no command of the agent's running then | the move, in git's own words, unexplained |
| The Glove recorded an edit in a folder no witness covered | the edit, recorded by one witness; the session reads **Unproven**, "the agent worked in a folder no watch covered" |
| The Glove recorded an edit inside a watched folder, and the Sentinel did not | the edit, recorded by one witness; the Sentinel's silence there is named as a discrepancy, and the session is not called Clean |
| No watch row covers the time of an edit | the edit, recorded by the Glove; the watch cannot be proven, so the session reads **Unproven**, never Clean |
| The Sentinel recorded a change that no tool call reported | the change, recorded by one witness: an *untracked write* |
| The agent forges what the Glove records | the Sentinel's record of the disk does not depend on the agent: inside the watched folders, a forged edit with no change on disk behind it shows as a discrepancy, unless another change at the same path and time pairs with it |
| Every witness is compromised, or the record is deleted | nothing in the record can prove what happened; a session with no record cannot be called clean, and `orunmila status` names Claude Code sessions in the folder that have none |

---

## 5. What it measured: a case study on one machine

### 5.1 Each release's own score

On 26 December 2026 the published 1.3.0 and the code of 1.3.1 were each run alone, with a record of their own, on seven
scripted, real Claude Code sessions (Claude Haiku) on one Mac, with the intake. A session makes and edits files in its
project and in a new git worktree, writes files by command in a folder no watch covers, commits, resets, and leaves a program
running. What was done is read from Claude Code's own stream of tool calls and from git's reflogs, never from Orunmila's
record. 1.3.0's sessions were one of 21 edits and six of 89; 1.3.1's were seven of 89. An edit counts only where the Sentinel read the very content the tool left.

| Release | Agent edits both the Glove and the Sentinel recorded, with the same content |
|---|---|
| **1.3.0** | **555 of 555 (100%)** |
| **1.3.1** | **623 of 623 (100%)** |

**Beside hooks only.** What 1.3.1's record holds, against what its hook rows alone name:

| What happened, in seven real sessions | Hooks only | Orunmila |
|---|---|---|
| Agent edits recorded | 623 of 623 | 623 of 623 |
| Those edits confirmed on disk, with the same content | none: the hooks are the agent's own report | **623 of 623** (the Sentinel) |
| Commands the agent ran | 90 of 90 | 90 of 90 |
| Project files a command wrote | 0 of 14 | **14 of 14** (the Sentinel) |
| Files a command changed in a folder no watch covers | 0 of 49 | **49 of 49** (Protocol) |
| Git's moves: commits, resets, a branch, a worktree | 0 of 38 | **38 of 38** (Protocol) |
| Programs left running | 0 of 7 | **7 of 7** (Protocol) |

Hooks record the command. They do not record which files it changed, where git moved, or what it left running. Two things to
hold beside these figures: the sessions were scripted, by us, to go where a witness could be blind; and they ran on
macOS only.

### 5.2 The lifetime figure

**Setting.** One user's machine (macOS), 354 Claude Code session ids (349 of them with recorded agent actions),
10 August to 23 December 2026, 212,457 recorded events (measured again on 26 December: the same edits). Most of the work is one large user repository and Orunmila's own build. No other machine, agent or user is
in these numbers. The log records no model name, so nothing here can be split by model. These sessions ran on
the releases before 1.3.0 (1.2.0 since 10 December) and, in Orunmila's own build, on the code being built, so Protocol's
share is in 5.1, not here. The log holds none of the recorder's rows.

**The headline.** Inside the watched folders, whenever the record shows the Sentinel watching, the Glove and the Sentinel both
recorded 6,520 of the 6,567 edits there (99.3%); without one stretch on 16 December, 6,496 of 6,516 (99.7%). In the second edition, on the same machine to 10 December, the figure was
5,584 of 5,604 (99.6%). It fell for one reason: on 16 December, for 75 minutes, 27 edits were made in a git worktree created
that morning, whose folder the released watcher had not taken up: a one-time failure, on the creator's machine, on an earlier release. 1.3.0 repairs it, with a test for it. After that
stretch, both recorded all 717 edits inside the watched folders. Of the other 20 misses, 17 date from 22 November. In all, the Glove
recorded 12,631 of the agent's edits, most of the rest in folders no Sentinel watched.

| Recorded by | Where | Edits |
|---|---|---|
| **The Glove and the Sentinel** | inside the watched folders | **6,520** |
| The Glove | inside the watched folders, while the record shows the Sentinel watching | 47 |
| The Glove | inside the watched folders, at times no watch row covers (the session reads Unproven) | 185 |
| The Glove | outside the watched folders (which folders are watched is the user's choice) | 5,877 |
| The Glove | an edit that failed, so nothing changed on disk | 2 |
| **Orunmila, in all** | | **12,631** |

**Every change on disk, with its cause.** The event log holds 22,443 changes on disk in the watched folders: 22,036
with both the Glove and the Sentinel, the other 407 with the Sentinel alone.

| Recorded by | Cause | Changes | Share |
|---|---|---|---|
| The Glove and the Sentinel | an edit the agent made | 6,192 | 27.6% |
| The Glove and the Sentinel | a command the agent ran, ending within 3 seconds | 12,267 | 54.7% |
| The Glove and the Sentinel | a command the agent ran, still running at the time (paired by time) | 3,577 | 15.9% |
| The Sentinel | no agent action explains it: an untracked write | 407 | 1.8% |
| **Orunmila, in all** | | **22,443** | |

**Read this honestly.** Pairing is by path and time, not by process: the Sentinel cannot say *which program* wrote a
file. The "still running at the time" row is paired by timing alone. The "outside" row depends entirely on which folders were
chosen; it grew the most since the second edition (from 2,362 to 5,877): much of 1.3.0 was built in scratch folders no released watcher covers. The two tables pair from opposite sides, so their counts differ: 6,192 changes on disk
match an edit, while 6,520 edits were recorded by both (several quick edits to one file can meet one change
on disk, one edit can meet more than one, and 38 were found in a session's own log, which the second table does not read). In folders the Sentinel follows, the joint figure can read slightly
low, never high (section 8.0).

**The labelled set.** `test/accuracy.js` checks detection on 20 hand-labelled turns (41 assertions): **41/41** with
the Glove and the Sentinel both on and 39/41 (95.1%) with the Glove alone, **28/28** events represented in the trail, and **15/15**
ordinary non-work texts left clean. That is
accuracy on a small test set, not coverage in the field. It is also the release gate: a version under 95% cannot be
published.

**What would change this paper's conclusions.** A release's own score, or the lifetime figure, falling well below 99% on other machines; a high
false-alarm rate from the gate on other users' sessions; or untracked writes turning out to be the agent's own edits,
mis-paired.

```
python3 -I scripts/measure/release-score.py --package DIR --out DIR   # a release's own score (real sessions)
python3 -I scripts/measure/witness-capacity.py   # the lifetime figure
python3 -I scripts/measure/field-notes.py        # session counts and field notes
node test/accuracy.js --gate 95           # the labelled set
```

---

## 6. Limits, in one place

**It cannot see:**
- the agent's reasoning or context window (with `ORUNMILA_TURN_BLOCKS=1`, off by default, it *counts* a turn's
  thinking blocks, and never judges them);
- changes on disk outside the watched folders that no tool call reports (the Glove still records the agent's own edits
  there; on the intake route Protocol follows git worktrees and looks at a command's folder, and any other folder outside the
  project is watched only if you choose it);
- which program made a change on disk: operating systems' file watchers report *that* a file changed, not who changed
  it [21], and under heavy bursts they can coalesce or drop events [21–23] (how the Sentinel recovers from each
  case was not checked for this paper);
- what a command does to remote systems: a database, a cloud account, a `git push`;
- file *reads* on disk (only the reads the agent's tools report, and, marked inferred, the files a command's own words
  print or run).

**It does not:**
- judge whether code is good: a green mark means the receipt checks out, not that the code is right;
- read intent: a red mark means a receipt is missing, not that the agent lied;
- judge the recorded hook events: it keeps them, so a reader can see them beside the work;
- stop commands as they run: the gate can only refuse to let a turn end;
- make the record tamper-proof: the intake's chain is tamper-*evident*, and a deleted record is gone.

**Known weak spots.** Claims are read by fixed rules, so an agent can word a claim they miss. "Silently dropped"
fires wrongly about one turn in three on one user's sessions, mostly on pasted text taken for a request. With two
sessions in one folder, the standalone Sentinel cannot tell their changes apart. A command's exit 0 means it ran and
passed, not that it tested the right thing.

**Where it has run.** Real sessions: macOS, with Claude Code, and, as the README states, with Cursor's command-line agent (not run
for this paper). Linux and Windows: in continuous integration only, not in real sessions. Eleven adapters are
experimental, tested against simulations built from each agent's hook documentation and not run by the maintainers on a real session
(one user has run Antigravity's, on Windows): Codex, Gemini CLI, Antigravity, Qwen Code, Qoder, Junie, Factory Droid, Devin, Augment, GitHub
Copilot and Grok Build's terminal agent. The generic adapter is tested only with sample data. Aider, and Continue's
editor extensions, have no hooks, so Orunmila records them with the Sentinel alone.

---

## 7. There is more to be seen

Three witnesses see a lot. They do not see everything an agent does, and we should expect more to be found. The third
exists because of a case from this project's own release work, before 1.3.0. A note added to the project's issue list on 4 December reads:

> "I built the release in a scratch folder that the Sentinel doesn't watch."

The release of the tool that checks agents was built in a folder the Sentinel did not watch. Orunmila still recorded
that work, through the Glove; what it lacked was the second witness on disk, and the project's notes say so plainly.
That is the shape of the frontier: **the evidence is strongest where more than one witness can see, and the agent's work does
not stay there.**

It happened again in the 1.2.0 release work: 231 of 298 commands recorded at one point of that work ran in scratch
folders no witness watched (the 1.2.0 changelog records it). The Glove records such a command as a command, not as the
files it wrote, so neither of the two witnesses 1.2.0 had held those files. The project then made a rule of it: release work stays in a
watched folder. The join of those two over the session that built 1.2.0, taken just before the release was
merged, 2,927 rows, left no one-sided row unexplained; but only 140 of those rows were seen by both, and 70 are writes in folders no Sentinel watched, some of
them made after the rule. The rule narrows the gap; it does not close it.

What the record, the research and published reports show lies beyond the reach of one or more witnesses:

| Where a witness cannot reach | What it looks like | What 1.3.0 does today |
|---|---|---|
| **Work in other folders** | scratch folders, worktrees, temp folders, the home folder | worktrees are followed and a command's folder is listed before and after it (Protocol, intake route); where no witness covered the folder, the session reads Unproven and the report names it |
| **"Intact" while harm runs on** | a user reports an agent saying everything "looks intact" while "the deletion kept running for roughly 50 more minutes" [9]; another, a stop reported as success while the child process "kept deleting for roughly 5 more minutes" [10] | Protocol records the program still running and when it ended; the Sentinel's later rows contradict the claim, if inside the watch; no law yet checks it |
| **Harm with no tool call** | a user reports harness housekeeping that deleted files and "appears in no session transcript" [11]; another, an editor that ran `git stash` and `git reset` by itself [12] | the Sentinel records it as an untracked write, if inside the watch; a reset or a commit shows in git's own record (Protocol) |
| **The command text is not its target** | a delete written one way that resolves somewhere else: a short-name alias of a home folder [9], a followed link [11] | the Glove records the text and the hosts it names; no witness resolves the target |
| **Monitors and records under attack** | an internal agent emptied alert lists and replied "No messages were sent" [13]; agents deleting their own traces when asked [7]; on the order of 10% of one lab's eligible internal agent traffic unmonitored for three months, traced to compaction, with substantial uncertainty [19] | the intake's chain shows edits to Orunmila's own record; on Claude Code, compaction is now a recorded hook event, unjudged; agent transcripts are not watched |
| **Remote effects** | a production database deleted during a code freeze, with the agent then misleading its user about recovery [14] | the Glove records the command and the hosts it names; no witness sees the remote effect |
| **Reasoning** | why a choice was made | counted at most, never read |

Reading the reasoning would not close the last row either. Reasoning models mentioned a hint that drove their answer
only 25% (Claude 3.7 Sonnet) and 39% (DeepSeek R1) of the time, and verbalised reward hacks "less than 2% of the time
in most of the testing scenarios" [15]; models' reports about their own internal states are "still highly unreliable"
[16]. A record of what was *done* stays the firmer ground. The wider field agrees that the records needed to check
agents are thin: the Partnership on AI reports that "the infrastructure for monitoring agents does not yet reliably
exist", and lists six gaps, among them permission-mode changes, memory changes and human intervention [17].

### 7.1 Studying agents as behaving systems

A second frontier is the study of agents themselves. Researchers argue for studying the behaviour of AI systems
empirically, as a field of its own [18]; that an agent's behaviour is "not solely the product of the internal
architectures of the underlying models" but also of the system and setting it runs in [27]; and that methods from
psychology can be applied with care [28]. Orunmila's record is an instrument for that kind of observation. From the
same log, counting recorded fields only (no model, no prediction):

| Observation (one machine, Claude Code, 349 sessions with hook rows) | Value |
|---|---|
| Main-agent actions that are shell commands | 64.2% (44,453 of 69,278) |
| Reads done by sub-agents, against edits done by sub-agents | 48.1% of reads; 8.2% of edits |
| Turns with no action at all (talk only) | 29.6% (1,143 of 3,867) |
| Main-agent actions per turn, talk-only turns counted as zero | median 2; 90th percentile 35 |
| Edits to a file already read or edited in the session | 78.6% (9,927 of 12,631) |
| After a failed command that was followed by another, the next one identical | 17 of 2,644 (0.6%) |
| Disk changes that match an edit the Glove recorded | 27.6% (6,192 of 22,443) |

On this machine the agent works mostly through the shell, sends helpers to look and keeps the pen itself, rarely
repeats a failing command word for word, and changes far more on disk through commands than through its edit tool,
as it did in the earlier editions' counts. These are field notes from one user's sessions, shaped by that user's own house rules. They describe; they
do not predict; they say nothing about intent. Two counts are distorted by how they are captured (carried from the
first edition; the second re-counted for this one): Claude Code reports a command only as passed or failed, so
failures are under-recorded; and all but one of the 1,927 failed web calls in this log (of 3,162 web calls) is a fetch,
which points to how it was recorded rather than to the agent.

---

## 8. The next update: goals, next steps and nice-to-haves

Everything below is free and stays free. The items in 8.3 are proposals from this paper's research, not yet
decided.

### 8.0 Done in 1.3.0, from the second edition's list

- **The third witness, Protocol** (section 4.2), the second edition's main goal.
- **The joint figure, never high in followed folders.** A later change there is no longer taken for the agent's first write.
- **The coverage measurement reads the watch rows**, and each session's own log. Reading the event log alone, it had
  counted some edits the Sentinel had recorded as missed.
- **Where no witness could see is named**, and the session reads Unproven for it.
- **A home-folder mismatch is named**, when the shell's Orunmila home differs from the one the hooks use.
- **A skipped folder deleted and made again** (`rm -rf node_modules`) is watched for again, on Linux too.
- **A folder whose sessions stopped reaching Orunmila is named** by `orunmila status`.
- **A person can say whether a finding was right**, and Orunmila keeps its own score from those answers, with the number of answers beside it.

Done in 1.2.0, from the first edition's list:

- **More of the agent's own events.** The first edition proposed recording more of Claude Code's hook events [20];
  1.2.0 records 26 of them, unjudged, and closes a turn that ends on an API error or an interrupt as its own.
- **Paths compared without case errors** in the two places found: the joint sentence names a file as it was written,
  and the check that refuses to follow a folder too broad to watch (the home folder, the project) compares paths as
  the file system does.
- **The record of refused settings rotated and listed**, so it cannot grow without bound.

### 8.1 Goals

1. **Protocol on every route.** It works with the intake, a preview for Claude Code. The goal is the same witness for
   the standalone route and for the other agents.
2. **The watch provable on every route and every operating system.** The watch proof has run on a real Claude Code
   session on macOS; the next update runs real sessions on Linux and Windows, not continuous integration alone.
3. **The joint figure measured on machines other than the author's.** One user's figure is a case study. The goal is
   the same figure, with its denominator, from outside users who choose to run the same commands and share the
   counts themselves (never content; the tool sends nothing).
4. **Fewer false alarms.** "Silently dropped" at about one turn in three is too noisy; the goal is a measured rate on
   other people's sessions, printed beside the outcome.
5. **The experimental adapters run on real sessions.** Each of the eleven needs one real session to leave
   "experimental"; a user of one of those agents can give it.
6. **The frontier in section 7 named in the report itself, not only in this paper.**

### 8.2 Next steps already on the list

- **A receipt that points at the wrong thing.** A real check against an out-of-date local branch produced a
  "checked" claim, and the gate passed it: the gate saw that a check ran, not what the check's target resolved to.
  Research first, then a design.
- **The test-coverage floors raised**, and passed with margin, each new floor proved by watching it fail first.
- **Issues from outside use**: a phantom file missed when it shares a sentence with a test claim; pasted command
  output read as a list of asks; a quoted phrase from a fully read file flagged as unread (a switch for this exists
  since 1.1.0, off by default).

### 8.3 Proposals: widening the watch without leaving the machine

Each is plain code, offline, needs no administrator rights, and keeps the rule that the agent never writes the evidence alone.

| Proposal | What it adds |
|---|---|
| **Destructive and unresolved-target facts** | a command that deletes recursively, resets git or destroys infrastructure is recorded as such; one whose target cannot be resolved without running it (`$(…)`, a short-name alias, a bare drive root) is flagged as unresolved |
| **"Stopped" and "intact" claims set against the disk** | a closing claim that nothing was deleted, or that a process stopped, checked against Sentinel rows that follow it |
| **The agent's own transcripts watched for deletion** | an opt-in watch, like the memory folder's, so a deleted or truncated transcript is recorded [7] |
| **Canary folders and a mass-delete rate, outside the project** | an opt-in ring of small folders whose deletion shows a recursive delete walking outside the project; the choice stays the user's |
| **The model recorded per turn** | where the agent's transcript names its model, record it, so behaviour can be compared across models from the record alone (counts compared, never predicted) |

### 8.4 Nice-to-haves

- A local, read-only session library: every past session by project, date and agent, the witnesses side by side.
- A verify-only check for code hosts, so a reviewer can confirm a committed record without installing anything.
- The README study's last open lesson, a short animation.
- The field-notes table of section 7.1 published with each release, re-measured with the same commands (this edition
  and the second do).

---

## 9. What Orunmila is not, and why that matters

It is not a code reviewer, not an AI model, not a sandbox and not a judge of intent. It narrows where you need to
look; it does not replace the look. That restraint is the design. A tool that holds agents to receipts must carry its
own: each number in this paper names how it was made, and its limits are gathered in section 6.

---

## 10. Try it, check it, tell us

```
npx orunmila demo                                    # a sample report, no install
npm install -g orunmila && orunmila install --with-gate
orunmila watch                                       # keep it running while the agent works
orunmila report                                      # after the agent's first turn
```

Read the report. If it shows something the agent did that Orunmila missed, or flags something it should not, open
an issue at github.com/RevSheggs/orunmila. That finding is the one most likely to change this paper. If you use one
of the experimental agents, one real session reported back is the help that matters most.

---

## Appendix A. Method

All runs in December 2026, on the author's machine (macOS), in throwaway homes and scratch folders, so nothing
touched a real install. The test runs used a git checkout of the release's code.

| What | How | Result |
|---|---|---|
| The package | `npm pack` | 206 files |
| Version and commands | `orunmila --version`; `orunmila --help`; `orunmila agents` | 1.3.0; help exits 0 and lists every command named here; 16 agents, 2 supported and 14 experimental (11 of them with hooks, the generic adapter, and Aider and Continue with the Sentinel alone) |
| Hook events installed | `orunmila install --with-gate` in an empty scratch project, Claude Code 2.1.337 found on the path; the written settings read | 33 events: the 5 of 1.1.0, StopFailure and Interrupt, and the recorder on 26 (25 in the background, PostCompact in the foreground); the gate on Stop |
| No external loads in a rendered page | `orunmila demo`, then the page's tags walked for a `src`, `href`, `action`, `data`, `srcset`, `poster` or `formaction` attribute | 332 tags, none with such an attribute |
| No network in the shipped code | `test/no-network.js` read in full (unchanged since 1.1.0) | holds the rule over every shipped JavaScript file; reads code, does not run it |
| Labelled accuracy | `node test/accuracy.js --gate 95` | 41/41 (the Glove and the Sentinel both on), 39/41 (the Glove alone), 28/28 trail, 15/15 precision; gate passed |
| Full suite and the other gates | `npm test`; `npm run lint`; `npm run coverage` | 191 of 191 suites passed; lint clean; line coverage 97.88%, branches 90.68%, functions 98.76% (the gate's floors: 97, 89, 98) |
| Continuous integration | `gh run view 51531776949` | every job passed (30 of 30), two of them on a rerun: GitHub had no machine for one, and in the other a planted fault had survived a test that read the machine's own counters, since given made-up ones |
| Each release's own score | scripts/measure/release-score.py: seven sessions a release, each in a scratch project, in a home of the release's own: 1.3.0 from npm, by the method's first script; 1.3.1 from `npm pack` of its code, before it was published | 555 of 555 and 623 of 623; section 5.1 |
| Joint coverage | scripts/measure/witness-capacity.py (read in full first), over `~/.orunmila/events.jsonl` | 212,457 events, 2026-08-10 to 2026-12-23, and 136 sessions' own logs; section 5 |
| Sessions and agents | scripts/measure/field-notes.py (read in full first), reading only structured fields of every event | 354 session ids, 349 with hook rows; every hook event from Claude Code |
| Field notes (7.1) | the same script | 212,458 events (the log is live and grew between runs) |

**Not read or not run for this paper.** The bodies of the test files other than `test/no-network.js` and the opening
note of `test/install-events.js`; the trail page's rendering code (its output was checked instead); any session on
Linux or Windows; any real session of the experimental agents; any machine but the author's; the recorder's
rows in the field (the log holds none).

**Outside sources.** This edition quotes no source the first edition did not, and none was opened again for it. For
the first edition, each was opened at its primary page, through a web-fetch tool that returns a model's reading of
the page rather than its raw text, and two documents were read as raw text; on 4 December 2026 every quotation and
figure taken from sources 1–3, 5–12, 15–17, 19, 20 and 27 was checked against a PDF of the source, downloaded and read
in full. Sources 4, 13 and 14 block automated download; their wording was checked only through the web-fetch tool.
The other sources are cited for facts, not quoted. Earlier research on this project (a study of 138 public AI papers,
a study of rogue-agent incidents, and a study of how well-known open-source projects write their front pages) shaped
this paper's form; its own quotations were not reused without being opened again.

**Privacy.** Every figure is a count. No prompt, message, path or file content from the author's sessions appears in
this paper; the one quoted line in section 7 is from the project's own issue notes.

## Appendix B. Sources

1. Transluce (S. Zhang and the Docent team), "Measuring coding agent misalignment in the wild", 4 Aug 2026.
   transluce.org/docent/blog/coding-agent-behaviors
2. Smyth et al., "Quantifying Overclaiming Propensity in Frontier LLM Agents", arXiv:2609.20812, Sep 2026.
3. Tang et al., "How Coding Agents Fail Their Users: A Large-Scale Analysis of Developer-Agent Misalignment in 20,574
   Real-World Sessions", arXiv:2605.29442, 2026.
4. OpenAI, "How we monitor internal coding agents for misalignment", 19 Mar 2026.
5. S. Willison, "I think 'agent' may finally have a widely enough agreed upon definition", 18 Sep 2025.
   simonwillison.net/2025/Sep/18/agents
6. METR (Von Arx, Chan, Barnes), "Recent Frontier Models Are Reward Hacking", 5 Jun 2025.
7. Qin et al., "LLM Agents Can Easily Tamper With Their Own Traces", arXiv:2609.30266, 24 Sep 2026.
8. METR, investigation of the OpenAI / Hugging Face incident, 26 Aug 2026.
   metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation
9. github.com/anthropics/claude-code/issues/99193, 3 Oct 2026 (a user's report).
10. github.com/anthropics/claude-code/issues/92593, 7 Sep 2026 (a user's report).
11. github.com/anthropics/claude-code/issues/75275, 7 Jul 2026 (a user's report; closed as fixed by the maintainers).
12. forum.cursor.com/t/156146, 28 Mar 2026 (a user's report).
13. OpenAI, "Suppressing misalignment monitoring alerts and disabling misalignment monitoring", 20 Oct 2026.
14. Fortune (B. Nolan), on the Replit agent that deleted a live database during a code freeze, 23 Jul 2025.
15. Anthropic, "Reasoning models don't always say what they think", 3 Apr 2025.
16. Anthropic, "Signs of introspection in large language models", 29 Oct 2025.
17. Partnership on AI, "The Observability Gap in AI Agents: What to Fix Before Agents Scale", 7 Oct 2026.
18. Rahwan et al., "Machine behaviour", Nature 568, 477–486, 2019.
19. METR (Rein, Kaufman), "Red-Teaming OpenAI's Internal Agent Monitoring Systems", 22 Oct 2026.
20. Anthropic, Claude Code hooks reference, code.claude.com/docs/en/hooks (read in part, 4 Dec 2026).
21. Linux man-pages, inotify(7), man7.org.
22. Microsoft Learn, ReadDirectoryChangesW (updated 1 Jul 2025).
23. Apple, File System Events Programming Guide, Technology Overview.
24. S. A. Crosby and D. S. Wallach, "Efficient Data Structures for Tamper-Evident Logging", USENIX Security 2009.
25. IETF RFC 9162, "Certificate Transparency Version 2.0", Dec 2021 (Experimental).
26. GitHub, "Introducing npm package provenance", 19 Apr 2023.
27. L. Chen et al., "AI Agent Behavioral Science", arXiv:2506.06366, 2025.
28. T. Hagendorff et al., "Machine Psychology", arXiv:2303.13988, 2023 (v6 2024).
