---
name: orunmila
description: Use when the user wants to know what an AI coding agent actually did versus what it claimed - "audit this session", "did you really do that", "show me what changed vs what you said", "stain map", "dye trace my agent", "verify my agent's work", "catch phantom completions", "find undisclosed changes", "did it silently drop anything". Installs orunmila, captures the session, and opens a claim-vs-reality report.
license: Apache-2.0
---

# Audit what an agent actually did

Orunmila records each file write the agent's hooks report (with a real diff),
each command (with its exit code, where the agent reports one), and each tool call — then reconciles the agent's own account of
what it did against that evidence. Three witnesses make the record: the **Glove** (the
agent's own hooks), the **Sentinel** (a watcher of the disk) and, with the intake,
**Protocol** (from 1.3.0: it looks where those two cannot, such as worktrees the agent
makes and other folders its commands run in). Free, Apache 2.0, runs entirely locally, no API key.

## What the user gets

A report sorting every claim into one of these, each backed by evidence:

| Outcome | Meaning |
|---|---|
| `verified` | claimed, and the diff or command backs it up |
| `partial` | touched, but the diff is scaffolding only — stub, no real logic |
| `phantom` | claimed, zero matching tool call anywhere in the turn |
| `phantom_verification` | claimed a run passed ("tests pass", "it works") with no passing command behind it, or "verified" in a turn that looked at nothing |
| `unverifiable` | too vague to check ("added some basic validation"), or a promise about later ("the fix will hold in production"), or a count, a move, a commit or an "only changed X" the record does not show whole ("I moved all 8 rows", with one on record), or backed only by a run with no exit code, from an agent where only an exit code shows a pass, or by runs that Claude Code's sandbox blocked, that were still running in the background, or that were stopped before they ended |
| `undisclosed` | a file changed that no claim and no part of the ask covers |
| `silently_dropped` | part of the original ask has no evidence and was never mentioned again |
| `untracked_write` | a real disk change no tool call accounts for |

Every outcome but `verified` and `unverifiable` is a kind of claim-reality gap:
where what the agent claimed (or was asked) and what the record shows differ,
never why. It reconciles against **two** sources: the agent's claim (finds claims
with no record behind them) and the original prompt, independently (finds what the
agent stopped mentioning — the more common and harder-to-spot gap).

## Steps

1. Check Node: `node --version` — needs >= 18.
2. Install the Stain Map into the current project:
   ```bash
   npx orunmila install
   ```
   Add `--global` for every project instead of just this one. For a non-Claude
   agent, add `--agent <id>` — run `npx orunmila agents` to list them, each with
   how far it is supported. Cursor is tested on real sessions; Codex, Gemini CLI,
   Antigravity, Qwen Code, Qoder, Junie, Factory Droid, Devin, Augment, GitHub Copilot and Grok Build were built from their
   hook docs and tested against a simulation of them; Orunmila's own tests have run none on a real session
   (Antigravity's adapter was fixed from one user's report of a real session, #38), so say so (Junie's
   hooks go in the user's `~/.junie/config.json`, for every project); Aider and Continue have
   no hooks Orunmila installs into, and `npx orunmila watch-fs` records their file
   changes.
3. **Tell the user to start a new session.** Hooks load at session start, so a
   running session will not pick this up. Skipping this is the single most
   common reason someone reports "it isn't working".
4. Have them work normally for a few turns.
5. Open the report:
   ```bash
   npx orunmila trail
   ```
   Writes a self-contained HTML file: the recorded trail of everything its hooks saw touched,
   the read→write lineage, and the claim-vs-reality stains, in one page. The
   Report tab carries a copy-paste prompt that sends the agent back to fix every
   flagged item.
6. Run the independent disk observer alongside, in the project folder, which
   catches writes that never went through a tool call:
   ```bash
   npx orunmila watch
   ```
   It is worth a measured +4.9 points of detection accuracy, and its watch rows
   (start, a heartbeat each minute, stop) are what let a session read Clean.

## Want to show them before installing?

```bash
npx orunmila demo
```
Renders a sample report from a scripted session — one of everything, no setup,
nothing touched in their real log.

To show what an install would write in their project before it does:
```bash
npx orunmila install --dry-run
```
It writes nothing and lists each file it would change, with the hook commands
added and taken out, and what install would print.

## What to tell the user

- **It reports evidence, never intent.** A red stain means the receipt is
  missing, not that the agent lied. A green stain means the receipt checks out,
  not that the code is correct. It narrows where to look; it does not replace
  looking.
- **Nothing leaves their machine.** No telemetry, no account, no AI model; the
  event log is a local append-only `~/.orunmila/events.jsonl`, and no session
  content is ever transmitted. The one network call is `orunmila update`, which
  asks the npm registry for Orunmila's latest version, sending only its name;
  the install turns on a daily check that runs it in the background
  (`npx orunmila install --without-updates` turns that off). The HTML report loads nothing from the internet,
  so opening or sharing it reveals nothing to a third party.
- **Coverage is 100% of the agent's edits** recorded by both the Glove and the Sentinel, with the same content: 555 of
  555 on 1.3.0, 623 of 623 on 1.3.1, each measured by itself, with the intake, on seven scripted real sessions on one Mac (26 December
  2026). Give that scope with the figure.
- **Detection accuracy is 100% on a labelled set of 20 turns / 41 assertions**
  (`npm run accuracy` in a clone reproduces it). Say "100% on our labelled set",
  not "100% accurate" — the set is small, and saying so is the point.
- **Sharing a report is safe by default.** The rendered copy collapses their home
  directory to `~` so their OS username doesn't ride along, and a
  `.orunmila/redact` file hides any path they list.
- **A session reads Unproven, never Clean, unless the Sentinel's rows show it
  watching whenever the agent edited a file or ran a command** (or when the
  agent worked in a folder no watch covered, when what the agent said as a turn ended was never read, or the judge had no record of the
  session to judge): keep `npx orunmila watch` running in the project folder
  while the agent works. If the report says "Worked here, unwatched", the agent
  ran commands or wrote files in the folders it names while no watch covered
  them; a change there cannot be told from no change. Those rows sit in the event log,
  which keeps no chain; for a chained record: `npx orunmila install --intake`,
  then `npx orunmila intake start`.
- **"Something other than that write changed it"** (R28, in `npx orunmila report
  --verdicts`, with the judge on): a file held something else soon after the agent
  wrote it, and nothing the agent did accounts for it. Usually a formatter, the
  user's editor or another session. It says that something changed the file, not
  what did: read the file again before saying what is in it.
- **Turning it off:** `npx orunmila uninstall` takes out only Orunmila's own hooks
  and names each one it removed, from the agent's next session. The recorded data stays until
  `npx orunmila log delete`, which lists it first and deletes with `--yes`.
- If they want the agent **stopped** rather than reported on, that is the second
  lens — the Closeout Gate. See the `closeout-gate-setup` skill, or
  `npx orunmila install --with-gate`.

## Limits — say these if asked

- `exit 0` means a command ran and passed, not that it tested the right thing.
- Lineage (read→write) is a turn-scoped heuristic, stamped `inferred`, not proven
  data flow.
- Claim extraction is regex and keyword heuristics, not NLP.
- The standalone disk observer's writes (`watch`) carry no session id, so with
  two concurrent sessions on one tree each adopts the other's writes. Read its
  touch list as "what changed on this machine while I worked", never as
  authorship. The intake's record (`orunmila install --intake`) names the
  sessions that overlapped and credits a change only to the one that made it.
- The intake's Sentinel does not watch a folder too broad to watch (your home
  folder or one above it, the file system's root, the temporary folder itself, a
  system folder, or Orunmila's records folder), nor one past its watch budget
  (25,000 folders or 250,000 files unless raised): a gap in the record says so,
  and an edit there reads the Sentinel as down.
- Where the agent worked is read from the hooks' events: a working folder they
  record, or a change of folder that starts a command, before any `&&`, `;` or
  `|` (`cd`, `pushd`, `Set-Location`). A change later in a command, a `cd`
  inside a script or subshell, `git -C` and `npm --prefix` are not followed.
  `ORUNMILA_WORKED_IN=0` turns this check off.
- Known issues, open and closed, with status: [`review/ISSUES.md`](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) in the repo (as of 2026-10-28), and `CHANGELOG.md` for findings since.
