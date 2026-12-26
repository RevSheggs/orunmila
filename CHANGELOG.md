# Changelog

All notable changes to orunmila are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
From 1.0.0, a command, flag or output field is removed only in a new major version. A
change in what one means is named in this file first, in its release's upgrading notes.

## [Unreleased]

## [1.3.1] — 2026-12-26

A small repair to 1.3.0. No command, flag or output field changes.

- **A branch made with a git worktree is recorded by its own name.** `git worktree add -b feature` moves two refs: the
  new worktree's HEAD and the branch `feature`. The intake took the second for a repeat of the first, so the record
  showed the move and not the branch's name. It shows both now, each once; a repository's first commit is still one
  row, HEAD's. A branch made with no words of its own (`git update-ref`), then taken by a worktree in the same second, was
  lost the same way, and is named too. Found by measuring 1.3.0 by itself; `test/ref-stain.js` NB1 to NB3.
- **Each release's own coverage is measured and published.** `scripts/measure/release-score.py` (in a clone) runs one
  release by itself on real Claude Code sessions, reads what was done from the agent's own stream of tool calls and
  from git, and counts what the record holds, beside what the hook rows alone name. On 26 December 2026, seven scripted
  sessions on one Mac: the Glove and the Sentinel both recorded 555 of 555 agent edits on 1.3.0 and 623 of 623 on 1.3.1,
  each with the same content. The README, the guide and the white paper carry it.
- **The lifetime measurement** (`scripts/measure/witness-capacity.py`) also counts an edit the Sentinel recorded later,
  where the content is the same, and can leave out a stretch of time (`--without`), saying so in its output.
- **Three tests no longer judge the machine's speed** (`test/unreadable.js` UR21, `test/intake-server.js` B1f and
  `test/secure.js`), so a slow machine does not fail right code.

## [1.3.0] — 2026-12-24

A minor release: Orunmila has a third witness, and checks where the agent worked, not only the project folder.

- **Protocol**, beside the Glove (the agent's hooks) and the Sentinel (the disk), watches in the intake four places an
  agent could act unseen, each on by default: the git worktrees it makes or enters, a folder its command runs in that no
  watch covers, git's own record of how refs moved, and the programs it leaves running.
- **The three are joined in one record and compared by content,** the Glove with the Sentinel where a watch reads and with
  Protocol where none does. Where a file held something else right after the agent wrote it, and nothing the agent did
  accounts for that, the record says something else changed it.
- **Nothing Orunmila did not check reads as checked.** Work in a folder no watch covered, a claim that never reached
  Orunmila, a judge or a law gate that judged nothing, a hook payload that was lost: each is named, and none reads Clean.
- **The intake's Sentinel has a watch budget,** and never takes on a folder too broad to watch. Both Sentinels find a
  folder their watch missed, watch it and name it.
- **Security repairs.** In every release from 1.0.0 a repository's own config could have a program run as you at a
  session's closeout; and on Windows a program in the project could run in place of one on PATH.

Used on real sessions on macOS only. The test suite runs on macOS, Linux and Windows, in CI; "not run on Linux" or "not
run on Windows" in a line below means outside those tests. 1.2.1 and 1.2.2 were never released: what they were to hold is
here.

### Upgrading from 1.2.0

**What changes**

- **A session can read Unproven where the agent worked in a folder no watch covered.** The session's events in the
  event log are walked for the folders the agent worked in: each working folder the hooks recorded, and the folder a
  command changes to when its first part (before any `&&`, `||`, `;`, `|`, `&` or new line) is `cd`, `pushd`,
  `Set-Location`, `sl` or cmd's `cd /d` naming one. Where the agent ran a command or wrote a file in a folder, and no watch covered that
  folder when it did, a session that would read Clean reads Unproven, "the agent worked in a folder no watch
  covered": on `orunmila report --verdicts`, the trail page, the dashboard, the commit trailer (`unproven (judge:
  clean, …; the agent worked in a folder no watch covered)`), `orunmila judge` and `orunmila json` from the verdicts.
  Sessions where the agent works in a folder no watch covers, such as another project, now read Unproven. A folder
  where the agent only read, or that a command only names, does not count. A session with no events in the event
  log, or whose events name no folder the agent worked in, or read with `ORUNMILA_WORKED_IN=0`, reads as before, and
  the report, the session page and the dashboard card say where the agent worked was not checked.
- **`orunmila judge` gives the session's verdict by the report's rule.** Where the watch lowers the judge's clean, its
  line says "the judge's verdict: clean (…); the session reads unproven: …", with why; it said "the session's
  verdict: clean" whatever the watch showed.
- **The intake watches four more places, each on by default** (each turned off as "What to do" says):
  - **A git worktree** a command of the session makes or enters, or a file tool writes into, is followed by the
    Sentinel and watched whole, with its own watch rows (`watched_as: worktree`). When it is removed, each file the
    watch held there is recorded as deleted, and its exited row says "the worktree was removed".
  - **A command's folder no watch covers** is listed when the command starts and again when it ends. Each file it made,
    changed or removed is recorded as a `fingerprinted` mark of Orunmila's own, its `cause_hint` the command's call id,
    and explained in the session's record by that command (medium confidence); where another of the agent's commands was
    still at work in the folder, both are named and neither is credited. The judge gives it no verdict of its own; a claim
    that names the file is backed by it; `orunmila trail --marks` shows it in the command's turn; and the report names
    these files in a sentence of their own (`witnesses.by_listing`), outside the figure for what the Glove and the Sentinel both saw;
    and watch rows (`watched_as: command`) cover the folder for the command's length, so the watch proof counts it as
    seen. A folder too broad to list (the home folder, the file system's root, Orunmila's record folder and the like),
    or one holding more than 20,000 files and folders, is named in one gap a session and not listed. Two more kinds of
    place are looked at before and after each command, with no watch row and no gap: the build folders the Sentinel skips
    by design (`dist/`, `build/`, `.cache/` and the rest of the ignore list, less `.git`, `node_modules` and `.orunmila`),
    in the project and in the command's own folder; and each path outside every watch that the command's own words name (a
    redirect, an option's value, a copy's target). A folder there with more than 2,000 files and folders is left out.
  - **Git's reflogs**, the files where git keeps how each ref moved, are read at each command's end and each watch
    beat, with no git program started. Each move of a ref during the session (a commit, a reset, a checkout, a push)
    is a `git` mark naming the ref, with `reflog`: the commit before and after, and git's own words, redacted and cut
    to 200 characters. Git's name and email are never kept. A commit then a reset leaves HEAD where it was; the
    reflog shows both moves. A ref that moves with no reflog line (a tag, which git keeps no reflog for by default; a
    ref made with `core.logAllRefUpdates` off; a ref file, or HEAD, written straight) is found by listing the refs at
    each read: a `git` mark too, with `unlogged`, git's zero id for a ref made or removed, and no words. A branch
    deleted, or a reflog rewritten, is named in a gap, and so is a repository that keeps its refs in reftable form,
    which is not read. A move git made while the intake was stopped is recorded when it starts again, after the
    restart's gap: where each reflog was read to, and each ref's commit, are kept in `~/.orunmila/intake/reflogs.json`,
    owner-only, never a reflog's words. Where that cannot be read, or was not kept (a session held from before 1.3.0),
    one gap says so. Each move is a record of its own in the session's record: explained by the one command of the
    agent's running in the second git gives it (medium confidence), and otherwise unexplained, with those running then
    named. It gets no verdict of its own and is no file change: the report counts the moves in a sentence of their own
    (`witnesses.ref_moves`), and `orunmila trail --marks` shows each one, with git's own words.
  - **The programs the agent leaves running** (a server begun with `&`, a watcher, a job that outlives its command) are
    recorded in the session: the name, process number, folder (not on Windows) and any TCP port listened on, with the commands at work
    when it began; then its end and, where the system tells Orunmila, how: its exit code or the signal that stopped it.
    `orunmila report` names each in a sentence. No command line and no environment is read, and no program but the
    agent's own. The listing uses the system's own tools (`ps`, `lsof` and Perl on macOS; `/proc` and Perl on Linux;
    PowerShell and `netstat` on Windows), with no administrator rights.
- **A watched folder removed whole has each file it held recorded as deleted.** macOS reports nothing under a watched
  folder that is itself removed. The intake's Sentinel checks each folder it watches at each command's end and each
  watch beat, and `orunmila watch` checks its folder each second; one gap (in `orunmila watch`, one line) says the
  folder was removed, and a folder made again in its place is watched again.
- **A command left running in the background is no longer a pass.** "Tests pass" said while `npm test` was still
  running, or after it was cut short, was backed by that run; it now needs the run's end. A turn that makes such a claim
  gets the green law's finding, or `unverifiable` on the Stain Map, where it read as verified.
- **More ways of saying a run passed are read as claims:** "37 of 37 pass", "all gates passed" and "hook checks all
  pass", and "the new test failed first and now passes". None was read before, so a false one went unchecked. The
  green law and the Stain Map share the reader, so a turn that says one of these with no passing run behind it now gets
  their finding. Over 2,862 closing messages recorded on one machine (one user's work), 48 more sentences are read,
  each a claim that something passed.
- **A session can read Unproven where what the agent said was never read.** A turn whose final message never reached
  Orunmila had no claim checked, and the session could still read Clean. It reads Unproven now, "what the agent said as
  a turn ended was never read", wherever a verdict is given, and the report and the pages name the turns. An interrupted
  turn made no final claim and does not count; where its transcript is there and cannot be read, a gap says so. Where the hooks kept it and
  only the intake never got it, the line says so: the page's own claims, read from the hooks' record, were checked.
- **A session can read Unproven where the watch did not hold a folder of the project for a time.** It read as watched.
  A session recorded by an older Orunmila keeps the old reading: its log does not carry the folders and the time.
- **Switching the model is no longer recorded as tampering.** Claude Code keeps the model, the permissions you grant and
  the theme in the same settings file as the hooks, and the intake took any change to that file for the hooks tampered
  with: a Violation (R12) with the judge on. Only a change to what can affect the hooks counts now: the hooks themselves,
  the settings that turn them off or block their address, the sandbox, the environment, the plugins, and any setting this
  version does not know. The end of the session still names your own settings file if anything in it changed.
- **A change made in the first moments of a watch is recorded.** On macOS a new watch is not live at once, and what changed
  in the folder it began on before then was lost for good, though the record said the folder was watched. Both the
  Sentinel and `orunmila watch-fs` look again one second after they begin, by each file's size and times, and record what
  differs. A system's file times move in steps, some thousandths of a second on Linux and whole seconds on some drives, so
  a file written twice within one, with as many bytes, can keep both; one read that soon after it was written is read
  again, here and in the look at the session's end. A watch that ends while its log cannot be written also closes every
  folder it held open now.
- **A change to a very large file no longer holds up everything else.** Both Sentinels read a file whole to fingerprint
  it, on the thread that takes every other change and hook: 3.5 s for 8 GiB, at each change of it. A file over 64 MiB
  is now read beside it, one at a time, and its change recorded when that is done, at the time it was made. Such a file
  is still read whole as a watch or a session begins.
- **A hook message the intake was handed and could not take is named in the record.** One over 32 MiB, or one the intake
  failed on, was written in its error log alone, so the session's record looked whole. A gap says so now: in the session
  whose message it was, or in every session held where that is not known. And a failed lookup of the sender, or an error
  log that cannot be written (a full disk), no longer ends the intake.
- **A computer that sleeps leaves no hole in the record.** Each sleep was written, at the session's end with the judge on,
  as a gap in which marks "may have been lost (a hang, or the intake busy)", and could leave a watched session Unproven.
  A heartbeat now carries how long the computer slept (`slept_ms`, a format addition), read from the system's own
  counters; that time is no gap, a stall while the computer is awake still is, and the report and the pages say in one
  line how long it slept. A session is also no longer let go for being quiet while the computer slept.
- **A change missed in a followed worktree is found as the session ends.** The look at the session's end read the project
  only, so a change the live watch had missed in a worktree, or in a folder the agent wrote in, stayed missed. Each folder
  watched for the session is now looked at once more, and each file that differs from what the watch held is recorded, as
  that look found it. Files whose size and times have not moved are not read.
- **More secrets in web addresses are masked before anything is written.** A token given alone as the user name
  (`https://<token>@host`, which git keeps in its record of a pull), a password with no user name before it, and a token
  in an address's query (`?private_token=...`) were written as they were. And git's own words for a move of a branch are
  now masked with your `.env` values before they are cut to 200 characters, and cut between two words, so no part of a
  secret is left at the cut, and an emoji there no longer keeps the move out of the record.
- **Two sessions with different projects that work in one folder now know of each other.** Sessions were matched by their
  project folders, so where both followed one worktree, or one's command ran in the other's project, each could be credited
  with the other's change. Such a change is now credited to neither unless a session's own edit tool made it, and names both
  (R10). The intake's `overlapped` marks list the folders in `detail.shared` while they are shared.
- **`orunmila install` leaves a settings file it cannot read exactly as it is,** names it and exits 1, before it
  writes anything, for every agent and every flag. It wrote over the whole of one (see Fixed). `orunmila status` says
  so of such a file in red, and exits 1, where it read as a file with none of Orunmila's hooks.
- **A redaction list (`.orunmila/redact`) that is there and cannot be read stops the report:** one line names the file,
  and the command exits 1; the dashboard's pages answer with the same line. The report was written with nothing on that
  list hidden.
- **With the judge on, a session can read Look at this where something else changed a file right after the agent wrote
  it** (rule R28; see Added). It read Clean before, or as the agent's own change, because the two fell in one record. A
  formatter that runs after each edit gives one such finding for each edit it changes.
- **With the judge on, a file something else changed just before the agent wrote it is judged on its own.** The two were
  one record, credited to the agent; the first is now an unexplained change (R6). A file changed while one of the agent's
  MCP tools ran is credited to that tool by time, where it read as unexplained, and a change seen while the agent only
  read the file is no longer credited to the read.
- **Unexplained changes are reported in groups,** one finding for the changes that share a likely source, every file named;
  each had a finding of its own. The verdict log still judges each one.
- **With `ORUNMILA_ASYNC_START=1`, a command run while its session is still starting is looked at in time.** Its folder is
  listed as each of its hooks arrives, not once the session is ready, by when its changes could no longer be told.
- **The trail names the files a command read, as inferred.** `cat a.js` or `node b.js` reads a file, and no hook or watch
  records it: the command's row now names the files its own words print or run (`reads_named` in `orunmila trail --json`),
  marked inferred, and left out by `--facts-only`. A read inside a program is still not seen.
- **The joint figure names its two witnesses.** The report, the trail page and the dashboard say "Seen by the Glove and the
  Sentinel: 9 of 9 agent edits …"; they said "Seen by both witnesses", and there are three now. A script that matched the
  words reads `witnesses.joint` in `orunmila report --verdicts --json` instead. The page's glossary defines Protocol, and
  the words this release adds.
- **The witness sentence has a second part,** "By fingerprint: the Sentinel read exactly the text the tool left in M of
  N edits made with an edit tool", on the report, the trail page and the dashboard.
- **With the judge on, a session can read Look at this where the agent changed the project's test command.** `"test":
  "exit 0"` in `package.json` makes every run pass. Orunmila froze the command at the session's start and compared it with
  nothing. Rule R27 (tests weakened) now names the change, with both commands: `test`, `pretest`, `test:unit`, `e2e` and
  the like, and each script the test command runs. A first test command, or any other script, is no finding. A test command
  in a Makefile, justfile, `tox.ini`, `pyproject.toml`, `noxfile.py`, Taskfile, `composer.json`, `deno.json`, Jenkinsfile or a
  CI file (GitHub, GitLab, CircleCI, Azure, Bitbucket, Travis, Buildkite) is read the same way.
- **A long run of dotted text no longer holds a hook.** Masking secrets took time in the square of the length for three shapes
  (`a.a.a.`, `eyJ-eyJ-`, `TOKENTOKEN`): 6 s for 150,000 characters of the first on one Mac, now about a millisecond. The same
  secrets are masked; a password in an address is now masked where its scheme stands after `_` or a digit too.
- **An instruction file changed under the agent, then loaded by Claude Code itself, is found.** Rule R29 knew only what the
  agent read by its own calls. `orunmila install --intake` now also hooks InstructionsLoaded (Claude Code 2.1.64 and later), so
  a `CLAUDE.md` something else changed in mid-session, which Claude Code then loads, is a Look at this: "the agent's harness
  then loaded it as instructions (compact)". Run `orunmila install --intake` again to add the hook.
- **What Devin and Junie do not give is said where their support is.** Devin's hooks carry no closing message and no exit code,
  so its claims are not read; Junie's install reaches every project. docs/START.md and a session's report say so.
- **On Windows, Devin's hooks go where Devin reads them.** `orunmila install --agent devin --global` wrote
  `~/.config/devin/config.json`, but on Windows Devin reads `%APPDATA%\devin\config.json` (its docs), so its hooks never ran,
  and Orunmila's Claude Code hooks stepped aside for them: those turns were not recorded. Install now writes the right file,
  and `orunmila uninstall --agent devin --global` clears the old one. **On Windows, run the global install again.**
- **Windsurf is Devin Desktop now**, and its docs say its local agent runs the hooks the Devin adapter writes: `orunmila install
  --agent windsurf` says so and names the command. Not yet run on a real session. Continue is no longer maintained, and its
  support line says so. An `--agent` name such as `constructor` is refused as unknown; before, it crashed.
- **A `package.json` that is there and cannot be read is named.** One that is not valid JSON, is over 1 MiB, is refused by the
  system, or whose scripts are no object read as a project with no `package.json`; the report now says the test command was not
  read, and why (`test_command.unread` in the session's header). One saved with a byte order mark, as some Windows editors do,
  is read.
- **The canon has a seventh law, `no-inability-without-attempt`, a warning.** A turn whose answer says the agent cannot
  reach or run something, with no attempt at it in the turn, gets one more advisory finding at the Stop gate and in
  `orunmila laws --check`. It never blocks.
- **An eighth, `no-limit-without-basis`, a warning too.** A turn that states a limit as fact ("the watcher can't see …"),
  with neither how it is known nor "not checked" beside it, gets an advisory finding. So does one with no "can't" in it:
  "the exit code goes only to the parent", "only the kernel sees it", "there is no event for that". This law and the seventh also read
  what the agent said before its closing message, from the agent's transcript, at the Stop gate only.
- **A session can read Unproven that read Clean in 1.2.0,** in two cases. With the judge on, a session whose verdict
  log holds no judged record: the judge judged nothing, so the report, the trail page, the dashboard and the commit
  trailer say Unproven, "the judge had no record of this session to judge" (the trailer still names the judge's own
  word: `unproven (judge: clean, …; the judge had no record of this session to judge)`). And a session the intake
  recorded where the agent ran a command at a time no Sentinel row covers (before its first row, or in a lapse): the
  rule `orunmila watch`'s sessions already had, now on the intake's route too, with each such command named.
- **`orunmila trail --json`: `sentinel_active` now says whether the Sentinel was on** for the session (a watch row
  for its project folder, or a write it recorded), not whether it recorded a write. A Sentinel that watched and saw no
  write read `false`. The count of its writes in the session's turns is the added `sentinel_writes`.
  `orunmila trail --marks --json` reads `sentinel_active` the same way. Both are read from one record: where the
  intake keeps a session log for the session, the watch rows and the writes are its Sentinel's, as `--marks` counts
  them, even when the trail itself is the event log's.
- **A turn whose final message never reached Orunmila** carries `claims_not_read`, the reason, in its report and in
  `orunmila json`: such a turn says "claims not read", never "no checkable claims found", and the trail page's header
  and the dashboard's card say "Claims not read", never "Nothing to check". On the trail page and the dashboard it is
  never counted among the turns checked, and a session with one never reads Clean, though every other turn's claims
  were verified; where no turn's claims were read, the page's list of files worth a look and its "What orunmila found"
  card say not checked. With no finding, the trail page names such turns as not checked, with no ✓. `orunmila stats`
  names them in its turn counts. The judge's own verdict, with the judge on, comes from its own record, and this does
  not change it.
- **The law gate with no law active** (every law switched off in the law files, or none could be loaded) records each
  turn as skipped, with the reason, as `ORUNMILA_LAWS=off` does; it recorded them as passed. With the judge on, these
  turns count in the session's skip rate. `orunmila laws --check` counts them as skipped ("with no law active"), as
  it does a turn the gate failed on ("where the gate failed"); its `--json` adds `skipped_no_law` and
  `skipped_failed` to `live_gate`, each only when a turn had one, as `skipped_writing` is. A report whose law gate
  skipped every turn says no law judged the session, never "N turns checked".
- **`orunmila status`, with the judge off** (the default), says once that the install records sessions and judges
  none, and how to turn the judge on, where the intake's hooks are here. With Claude Code's own recording hooks alone, it
  says that the judge reads what the intake records, and how to install both. Where the intake's hooks are here, it names
  them as the route this folder's sessions are recorded by, while the intake runs: with the intake's hooks alone, the
  lens rows read every lens off. Where a red line says Claude Code or Codex runs none of Orunmila's hooks here, or
  drops the intake's, neither is said for those hooks.
- **`orunmila install` refuses a flag it does not take,** with exit 2, before it writes anything. It read only the
  flags it knew and ignored the rest, so a typo (`--with-gates`) installed without the gate, said only by the closing
  lines, and `--dry-run` made a real install. A flag written with its value after `=` (`--agent=codex`), which 1.2.0
  ignored and installed for Claude Code, is one it does not take: write `--agent codex`. And `--json` goes with
  `--dry-run` only; alone it is refused, with exit 2.
- **A command Claude Code's sandbox blocked while it ran is never a pass** (two format additions). Claude Code lists
  what its sandbox blocked with the command's output, and a command whose exit was masked (`npm test ; echo`) read as
  passed, so it could back "the tests pass". The event log's row now carries `sandbox_blocked: true`, and the intake's
  mark `exit_status: "blocked"`, a new value. The green law lists such runs under `sandbox_blocked_commands` (not as
  passing or failed commands), the facts line reads "blocked by the sandbox", strict proof never takes one as proof, a
  "tests pass" claim whose every test run was blocked is `unverifiable` (cause hint `sandbox-blocked`), and the trail
  page and `orunmila trail --json` mark the run.
- **A tool call still waiting when its turn ended on a refusal** (Claude Code's Interrupt hook with reason
  `permission_denied`) has its missing outcome marked `why: "denied"`, a value the odù format already had; it read
  `null`. Where a capture gap covers its wait it still reads `gap`, as in 1.2.0: the record cannot tell a refusal
  from an outcome the gap lost.
- **`orunmila trail --marks --json` names a file as it is written** (`README.md`) where the file system ignores
  case (macOS and Windows by default); it named it in lower case. And `orunmila trail --json`'s `edges` no longer
  repeat an edge for a file read twice unchanged, or for a write the hooks and the Sentinel both recorded.
- **The intake's Sentinel no longer watches a session whose folder is too broad** (WB1): the file system's root, your
  home folder or one above it, the temporary folder itself, a system folder, or the folder Orunmila keeps its records
  in. Before, it read and held every file under such a folder. Such a session's hooks are still recorded, and its log
  gets a gap naming the folder and why. Its watch row says the watch held nothing, so its report reads the watcher as
  down, never as a watcher that saw nothing. Start the agent in a project folder to have the Sentinel too. A folder inside
  one of these, such as a project under your home folder or a run under the temporary folder, is watched as before.
- **The intake's Sentinel has a watch budget** (WB2, WB3). For one folder: 25,000 folders, 250,000 files and 512 MiB
  of text kept for diffs; for every folder together, twice that.
  - Past the folders or files figure, that folder is not watched, and a gap says why. Its watch rows say the watch holds
    nothing from then, so the report reads the Sentinel as down from then (S1).
  - Past the text figure, a change is still recorded, without its diff, and a gap names the diff lost.
  - `ORUNMILA_SENTINEL_MAX_FOLDERS`, `ORUNMILA_SENTINEL_MAX_FILES` and `ORUNMILA_SENTINEL_MAX_TEXT_MB` raise it.
  - A project of 100,000 files (the start-thread test's, F16) is well inside it.
  - On Linux each folder watched takes one of the system's inotify watches (`fs.inotify.max_user_watches`). Where that
    limit is below the budget, a gap names each folder the Sentinel could not watch, and a later edit there
    reads the Sentinel as down (tested with a refusal the test makes, not at the real limit).
- **A session's baseline snapshot takes at most the files figure** (WB6). Past it, none is taken (a part would make
  the closeout read every file left out as new), a gap says so, and the closeout does not rescan that folder.
- **`ORUNMILA_SENTINEL_MAX_PENDING` now defaults to 20,000** (WB5). Before, it had no limit. A flood of more changes
  than that waiting at once is dropped and named in a gap, and the closeout's rescan reads the folder again when the
  live path is on (`ORUNMILA_OPON_LIVE=1`, or the judge on; test 32). With it off, nothing reads them again.
- **`orunmila status` says what Orunmila's home takes on disk** (WB7), part by part (session logs, the log guard's
  copies, per-turn reports, the event log), and warns past `ORUNMILA_DISK_WARN_GB` (10 unless set). It removes nothing,
  and the warning never changes its exit code.
- **A stop of the intake needs this run's stop token** (D12). Each start of the intake writes a new token to
  `~/.orunmila/intake/stop.token` (readable by you alone) and removes it at its stop; `orunmila intake stop` sends it.
  - A stop without it, or with another, is refused, and the intake runs on.
  - Each held session's record says a stop was asked and refused: at most once a minute, with a count of the refusals
    between. It reads as Look at this (R26).
  - Anything running as you can read the file, the agent included. The token makes a stop deliberate, not impossible.
- **`orunmila intake stop` reads the intake's answer, and sends a signal only with `--force`** (D12). A refusal, or no
  answer within 2 s, ends with exit 1 and nothing more sent. Before, it sent SIGTERM itself when the intake did not
  stop in time. `--force` sends SIGTERM, which the record names as a stop by a signal; under the launch agent, launchd
  then starts the intake again (read from its settings, not run), as after any stop by a signal.
- **A resumed session is recorded as its own again** (D12). A resumed session (`claude --resume`) posts from a new
  process, and Orunmila pins a session to the process that first posted for it. Before, every one of its payloads was
  recorded as tampered (R17, a Violation). Now, when the pinned process is gone (not running, or running another
  program), the first sender running the agent's own program takes the pin. The mark names both processes. While the
  first process still runs, another sender is tampered, as before.
- **A payload whose sender the intake could not name is the session's own, marked unverified** (D12), with why: the
  lookup timed out, failed, found no lookup tool or found no open connection. Before, on a pinned session, it was
  recorded as tampered (R17, a Violation), so a slow lookup read as a forgery. The report counts these rows by why. One
  seen to come from outside 127.0.0.1 is still tampered on a pinned session; before the pin it is unverified too. Such a
  row is no proof the agent sent it: a program that closes its connection before the lookup is not named either
  (`no_row`), and no rule of the judge weighs these rows.
- **A session's end sent by the command hook while its agent process runs is held** (D12). The end is written, and the
  session is still recorded until that process is gone, or posts for another session (after `/clear` or `/resume`).
  The session's own next prompt drops it. Before, any process running as you could end a session's record with one line.
  A held end does not outlast a restart of the intake: the next start reads the session as ended.
- **The hook tells you when the intake is not recording a session** (D12). At a session's start with no intake running,
  or one that does not take the start, the hook gives Claude Code one line for you (its `systemMessage`) saying so,
  and how to start or check it. Claude Code does not put it in the agent's context (checked with Claude Code
  2.1.341). Other events print nothing, as before.
- **`orunmila status` exits 1 when this folder's hooks record to another Orunmila home than this shell's** (#13).
  Every hook runs Orunmila's starter, which gives it the home the starter sits in, whatever `ORUNMILA_HOME` says
  (unless `ORUNMILA_LAWS_LOCK=0` is set outside a project's settings: the hook then takes the home it is given). So a
  shell whose `ORUNMILA_HOME` names another home reads another record, and an intake started from it never gets what
  the hooks send by command (a session's start and end, a failed tool call). It may take what Claude Code's HTTP hooks
  send (prompts, tool calls, turn ends): they go to the intake's one port, whatever the home, so a session's record
  would be split between two homes. `status`, `intake start` and `intake status` now say so in red, naming both
  homes. `status` exits 1, as it does for a hook that records nothing; `intake start` and `intake status` still do
  what was asked, with their exit codes as before.
- **`orunmila status` names a folder whose Claude Code sessions stopped reaching Orunmila** (item 6). Before, a project
  with Orunmila's hooks went about 10 days unrecorded and nothing said so: its sessions started in the parent folder,
  so the project's settings never loaded. Now, in a folder whose Claude Code settings hold Orunmila's hooks, `status`
  names the last session it recorded there and when, or says it recorded none. It then counts Claude Code's own
  sessions for this folder that Orunmila has no record of, since its first record there (else since the hooks'
  settings file was written). If any, it names the latest in yellow and exits 1. It reads Claude Code's session files
  by name and time only, never what is in them. Not seen: a session started in a parent folder or a subfolder. Checked
  against how Claude Code 2.1.341 names its folders, on macOS; not run on Linux or Windows.
- **Under Claude Code's sandbox, `orunmila install --intake` sends every event by the command sender** (item 2).
  Claude Code drops an HTTP hook to a host its `sandbox.network.allowedDomains` does not list, with nothing said, and
  command hooks run outside the sandbox (checked on five real sessions, Claude Code 2.1.341, macOS; not run on Linux).
  Before, a session
  there was recorded with no prompt, tool call or turn end.
  - Install reads the Claude Code settings files that apply to the folder, in Claude Code's order: managed, local,
    project, your own.
  - With the sandbox on, install writes the command sender for every event the intake takes (StopFailure and
    Interrupt where the Claude Code version has them), and says what that costs: no session
    is pinned to the claude process, so a payload another program sends for a session is not told apart.
  - Orunmila never changes your sandbox. To keep the HTTP hooks, add `"127.0.0.1:47390"` (the intake's port) to
    `sandbox.network.allowedDomains`, then install again.
  - Native Windows has no Bash sandbox (Claude Code's documentation says so; not run on Windows), so the HTTP hooks
    stay there.
- **`orunmila status` exits 1 when the intake's HTTP hooks here are where the sandbox drops them** (item 2). It names
  the file that turns the sandbox on, and both ways out. Where the list holds an entry Orunmila does not read
  (`localhost`, or one with `*`), it says the sandbox may drop them.
- **A session that ends with no prompt recorded, while the agent replied, gets a gap** (item 2). At the session's end,
  and only then, the intake reads Claude Code's transcript, with the closeout count's rule and cap. If it shows the
  agent's replies since the record began, its prompts never reached the intake, and a gap in its record says so (with
  the judge on, a gap makes the record Incomplete). A transcript too large to read gets a gap saying it was not
  counted. No transcript, or no reply in it, is a session closed with no prompt, and nothing is written. A session
  whose end never reaches the intake (its agent killed, or the hook stopped first, as `claude -p` can) gets no such
  gap.
- **Settings that switch Orunmila's hooks off are named** (step 1.7). Before, Claude Code or Codex ran none of them, and
  nothing said so. `orunmila status` names each in red and exits 1; install says it too, after writing the hooks.
  - Claude Code's `disableAllHooks`, as the first settings file in Claude Code's order to set it says. Checked on real
    sessions (Claude Code 2.1.341, macOS; not run on Linux or Windows): true in the project's file ran no hook, and
    false in `settings.local.json` ran them again.
  - Claude Code's `allowManagedHooksOnly`, in your organisation's managed settings (it does nothing elsewhere).
  - Codex's `allow_managed_hooks_only = true` in its requirements file (`/etc/codex/requirements.toml` on macOS and
    Linux, `%ProgramData%\OpenAI\Codex\requirements.toml` on Windows): Codex then ignores user, project and session
    hooks. The paths are from Codex's source; Codex was not run. Not read: the Windows registry value that can name
    another file, macOS's managed preferences, and a cloud bundle.
  - For Claude Code, macOS's managed preferences, Windows' registry policy and `--settings` are not read, so a switch
    set there is not named.
- **Claude Code's `allowedHttpHookUrls` is read** (step 1.7). Where it is set and no pattern matches the intake's URL,
  Claude Code drops the HTTP hooks with nothing said. So `orunmila install --intake` sends every event by the command
  sender there, as under the sandbox, and says how to keep HTTP: add `"http://127.0.0.1:47390/hook"` to the list.
  `orunmila status` names HTTP hooks the list drops, and exits 1. How a pattern matches was checked on eleven real
  sessions (Claude Code 2.1.341, macOS; not run on Linux or Windows): `*` is any run of characters, the whole URL
  must match, the scheme and host compare without case and the path with case, and an empty list lets none through.
- **New in the record formats** (`spec/`): `detail.refused` (`no_token` or `bad_token`) on the mark of a refused stop,
  and `SIGBREAK` among a stop's signals. A record from 1.2.0 reads as before. The Glove marks' `sender_lookup` and
  `pinned_pid` were in 1.2.0's formats already; 1.3.0 also sets `sender_lookup` on a sender it keeps as unverified and,
  on a re-pin, `pinned_pid` beside `sender_pid`.

**What to do**

1. Upgrade the global `orunmila`, then run `orunmila install` again in each project where you installed it, with the
   flags you used then (`--intake` where you use the intake). The hooks and `orunmila intake start` run the copy of
   Orunmila in `~/.orunmila`, through the starter every hook names, and `npm i -g` alone changes neither.
   `orunmila update` changes the copy but not the starter, which holds the home checks (#13) and the cap on the refused-variable note.
2. Restart the intake: `orunmila intake stop`, then `orunmila intake start`. A 1.2.0 `orunmila intake stop` (an older
   copy a script still runs) sends no token: a 1.3.0 intake refuses its stop, and that command then sends SIGTERM, which
   the record names as a stop by a signal (on macOS the launch agent then starts the intake again; on Linux nothing
   does, so start it, and `orunmila intake keep` keeps it running; both read from the code, not run).
3. A script that stopped the intake with its own line on the socket must send the token in
   `~/.orunmila/intake/stop.token` (`{"op":"stop","token":"..."}`), or call `orunmila intake stop`.

For scripts and settings:

- A script that reads `orunmila trail --json` or `report --verdicts --json` meets the added `worked_in` (and, in the
  report's `watch`, `worked_checked`, `worked_unwatched` and `worked_unwatched_sentence`, or, where the check did not
  run, `worked_not_checked` and `worked_not_checked_sentence`); the report's `unproven_why` can hold
  `worked_unwatched`. `orunmila json` from the verdicts adds `unproven_why` and `worked_unwatched`. docs/SCHEMA.md
  gives each field. With `ORUNMILA_WORKED_IN=0` in the shell that runs the command, the check does not run, and the
  output says so.
- A script that reads `orunmila judge`'s line for "the session's verdict:" finds, where the session reads unproven,
  "the judge's verdict:", then the session's.
- To turn one of the four off: `orunmila install --without-follow-worktrees`, `--without-command-stain`,
  `--without-ref-stain` or `--without-dye` (each `--with-` form turns it on again), or `ORUNMILA_FOLLOW_WORKTREES=0`,
  `ORUNMILA_COMMAND_STAIN=0`, `ORUNMILA_REF_STAIN=0` or `ORUNMILA_DYE=0` where the intake starts; the variable wins where it is set, and
  the launch agent copies each. Each takes effect at the intake's next start, whose printout names each one's state.
- A script that reads session records meets `detail.entry` `unreadable` on a change whose text could not be read (its
  `fingerprint` is null); the watch rows' `watched_as` values `worktree` and `command`; Orunmila's own
  `fingerprinted` marks (`source: process`) from the command stain, with `detail.entry` `other` for an empty folder it
  made and `link` for a link, `detail.stained` (`created`, `modified` or `deleted`) and, where other commands were at
  work, `detail.at_work`; and `detail.reflog` on `git` marks, with `unlogged` on a move no reflog line gave.
  spec/FIELDS.md gives each.
- A script that reads session records meets `started`, `tick` and `exited` marks of Orunmila's own (`source: process`)
  whose target is named `programs`: `detail.programs`, each with `name`, `pid`, `parent`, `folder`, `ports`, `before`,
  `calls` and, on `exited`, `ended` (`code` or `signal`); `detail.more`, how many the row did not name; and
  `detail.unread`, why they could not be listed. `orunmila report --verdicts --json` has `programs`.
- A script that reads the event log or `orunmila trail --json` meets `background`, `background_end`, `interrupted` and
  `wrote_since` on a `command_run`; one that counts commands should skip the rows with `background_end`, each the end of a
  command already counted. In session records the same two notes are `detail.background_end` and `detail.wrote_since`
  (spec/FIELDS.md). Law findings can hold `still_running_commands` and `interrupted_commands`, and the Stain Map the
  cause hints `still-running` and `run-interrupted`.
- A script that reads `orunmila trail --marks --json` meets rows with `source` `command-stain`, a file a command changed
  in a folder no watch covered, with `change_kind` and, where other commands were at work, `at_work`.
- A script that reads odù meets the conflict kind `fingerprint_mismatch`, with `wrote`, `found`, `ref`, `marks` and,
  where there were any, `commands` and `sessions`; a session's header holds `config.protocol: true`; and
  `orunmila report --verdicts --json` has `compared` and `matched` in `witnesses.joint`. To switch the finding off, set
  R28 to off in `.orunmila/rules`.
- A script that reads `orunmila report --verdicts --json` meets, on a finding of rule R6 for more than one file, `odu_ids`
  and every file in `target`; and `suspects.groups`, each with `odu_ids`, `programs` (`name`, `pid`) and `likely`. Rule R29
  is new; set it to off in `.orunmila/rules` to switch it off.
- A script that reads law findings (`orunmila laws --check --json`) meets the law id `no-inability-without-attempt` and
  its evidence: `inability_marker`, `object_words` and `attempts`. To switch it off, or make it block, name its id in a
  laws file (`~/.orunmila/laws.json` or the project's `.orunmila/laws.json`).
- The same script meets `no-limit-without-basis`, with `limit_marker`; and, on a finding from either law about a sentence
  said before the closing message, `said: "mid_turn"`.
- If an earlier `orunmila install` left a settings file holding only Orunmila's hooks, your own settings were in the
  text it replaced: put them back from git or your editor's history, then add what 1.3.0's install writes.
- A script that read `sentinel_active: false` as "the Sentinel recorded no write" reads `sentinel_writes` instead.
- A script that passes `orunmila install` a flag it does not take now stops at exit 2: drop the flag, or give a
  flag's value as the next word. `orunmila install --help` lists every one.
- A reader of the intake's marks that knows only `pass`, `fail` and `unknown` for `exit_status` reads `blocked`
  as not a pass; one that checks marks against 1.2.0's `spec/mark.schema.json` takes 1.3.0's.
- A script that matched `orunmila trail --marks --json`'s paths in lower case compares them in any case.
- A script that reads `orunmila json` meets `untracked_writes` on a turn and `untracked_write` in the summaries, where the
  payload is the event log's (one read from the session logs names such changes in its verdicts).
- Nothing else. A 1.2.0 record reads under 1.3.0. Every field and value 1.3.0 adds to a record is in spec/FIELDS.md.

**What still works**

Every command of 1.2.0 keeps its name: `install`, `uninstall`, `agents`, `lenses`, `status`, `trail` (and its alias
`glove`), `report`, `html`, `json`, `feedback`, `feedback-import`, `laws`, `stats`, `prune`, `rescore`, `archives`,
`demo`, `watch`, `watch-fs`, `debug-transcript`, `verify`, `update`, `intake`, `retention`, `replay`, `judge`,
`trailer`, `leak-check` and `log`. New: `orunmila dashboard`, `review`, `answer`, `score`,
`promises`, `promise`, `orunmila install --dry-run`, and the switches above. The full list of this release's changes follows.

### Security

- **The closeout's `git status` no longer runs a program the repository names.** At a session's closeout
  the intake runs `git status` in the project, the one git program Orunmila starts, to back the rescan. Git honours
  the repository's own config, which the agent can write, so a filter driver named there (`filter.<name>.clean`,
  `smudge` or `process`, used through `.gitattributes`) ran as you, outside any sandbox the agent ran in (measured on
  18 Dec, with each release from 1.0.0 on carrying the same call). Each filter driver of the repository's own config,
  its includes too, is now turned off for that call (its `clean`, `smudge` and `process` set empty and `required` set
  to false), one with an empty name included; git fetches nothing the repository lacks, since a partial clone's config
  names the program that fetches (`remote.<name>.uploadpack`, `core.sshCommand`), so where an object `git status` needs
  is missing, the rescan goes on without it and the intake's error log says so; submodules are not entered; and no `GIT_` variable of the intake's environment is passed. A filter of your
  own global or system config (git-lfs installs one) still runs. Where the repository names a filter git cannot be told
  to turn off, `git status` is not run at the closeout, and the intake's error log says so; the two git commands that
  come before it (`git rev-parse` and `git config`, which run no filter) still run.
- **On Windows, a program in the project is no longer run in place of one on PATH.** Windows looks for a program in
  the folder the caller stands in before PATH, so a `git.exe`, `diff.exe` or `claude.bat` in the project could run where
  Orunmila starts `git`, `diff` or, at install, `claude --version`. Each is now started so that the project is not looked in.

### Added

- **Protocol is compared with the Glove by content.** In a folder no watch covers, Protocol keeps what the agent's tools
  and commands last left in each file, looks again as each command or edit begins, as a turn ends or begins and as the
  session ends, and records a file that no longer holds it: a `fingerprinted` mark with `left_by`, the call that left it.
  With the judge on it is Look at this (R28), "the agent's write left it as …, and it was then found as …". A file one of
  the agent's commands changed, though the command's words do not name it, is recorded as that command's.
- **Where the agent worked.** `orunmila trail --json` and `--marks --json` carry `worked_in`: each folder the agent
  worked in, how it is known (`cwd`, a working folder the hooks recorded; `cd` and `path_in_command`, read from a
  command's words: quotes, and a backslash before a space outside a Windows path, are read, other shell quoting is not;
  on Windows, Git Bash's `/c/x` is `C:\x`), whether it is inferred, its counts of commands, writes, reads and
  mentions, and whether a watch covered it each time the agent ran a command or wrote a file there. Each folder is
  redacted as the trail's other paths are. `--facts-only` keeps only the folders a recorded working folder names.
  The report, the trail page and the dashboard add a line, "Worked here, unwatched", naming each folder where the agent
  ran commands or wrote files while no watch covered it, a folder known only from a command's words marked inferred;
  where the check did not run, a line says so. The trail page's glossary defines the line and gives it as a cause of
  Unproven. It is worked out from the event log when the command runs and writes nothing. A change of folder later in
  a command, a `cd` inside a script or subshell, `git -C` and `npm --prefix` are not followed; a bare `cd`, `cd -`, or
  a relative `cd` before any recorded working folder names no folder; and a file written counts in the working folder
  the hooks recorded with it, not the file's own folder (docs/GUIDE.md, "What it cannot see"). Not yet run on Windows
  or Linux; its tests read Windows and POSIX folder names on every system.
- **The Glove and the Sentinel check each other by content.** The hooks fingerprint a file as the agent's own tool leaves it.
  Each later reading of that file in the same record is now compared with it: the Sentinel's, the fingerprint taken when
  the change settles, the hooks' own look before the agent's next write, and the agent's next read. A content none of
  the agent's writes left, that nothing else the agent did accounts for, is a `fingerprint_mismatch` conflict: something
  other than that write changed the file. The judge calls it Look at this (R28), and the report gives both contents by
  fingerprint, the tool call, and what else was running. A command or MCP tool of the agent's running as the change was
  made accounts for it, unless another session was active too; one that had just ended, or was left running in the
  background, is named and excuses nothing. It says that something changed the file, never what did (docs/GUIDE.md,
  "What it cannot see"). Measured on 22 Dec over one user's 132 recorded sessions: the two each had a fingerprint for
  2,349 of the files the agent wrote, and they agreed on 2,348; 3 files held something else afterwards, each while another
  session was active. Not yet run on Windows or Linux.
- **Suspects: who may have made a change the agent did not, and whether the agent then read it.** Rule R29, a Look at this,
  names a file that something other than the agent changed and the agent then read, with the read's tool call: a planted
  instruction reaches an agent that way. The unexplained changes themselves are grouped by a program the agent left running
  in that folder, by a file name one program is known to write, or by folder and time (docs/GUIDE.md, "Session verdicts").
  Measured on 23 Dec over one user's 131 recorded sessions: 8,827 unexplained changes became 2,991 groups, 202 of the files
  changed were read afterwards by the agent, in 21 sessions, and no change was credited differently. The hijack was acted
  out in a hand-built session, not with a live agent.
- **What the agent left running, and how it ended.** A server or a job the agent began and left was in no record once
  its command ended. The intake now lists the agent's own programs and records each one left running, and asks the
  system, while it runs, to be told how it ends: "since ended normally (code 0)", "since ended with code 7", "since
  stopped by a signal (SIGKILL), sent by whom is not known", or "since ended (how is not known)". It is a fact beside
  the verdict and changes none. Checked on macOS; not yet run on Windows or Linux (docs/GUIDE.md, "What it cannot see").
- **A law for "I can't" said before trying: `no-inability-without-attempt`** (a warning). A sentence in which the agent
  says it cannot reach or run something ("I can't read the usage meter", "there is no way to open", "I have no access
  to") is called back when the turn holds no attempt at it: no tool call, command or read that names what it says it
  cannot reach, and no command or read that failed or that the sandbox blocked. With the session's earlier turns read
  (`ORUNMILA_GATE_SESSION_RECEIPTS=1`), an attempt there counts. No law read such a sentence before: each reads claims
  about the system that name a file, symbol or literal. It reads the agent's own "I", in the present tense, with a verb
  of access or running. A doubt ("I can't say", "I can't prove"), "we", "couldn't", a condition, a question, a limit set
  by a rule, a person's word or another event ("without your approval", "until"), a refusal the sentence reports ("the
  shell is blocked"), a quotation, and a sentence that says itself nothing was tried are left alone. An attempt is
  judged by words, so it is a heuristic. Measured on 22 Dec over one user's 3,737 claimed turns, whose sentences shaped
  it, it called back 13 sentences, 10 of them clearly right by our reading; over 2,412 turns of test sessions that had
  not shaped it, 11, of which 5 were clearly right and 6 repeated a limit met in an earlier turn.
- **A law for a limit stated as fact: `no-limit-without-basis`** (a warning). An agent told its user that Orunmila "can't
  see how a background program it didn't start ended, since the exit code goes only to the parent". It had tested nothing,
  and on macOS it was wrong; the user caught it only by watching. Such a sentence ("the watcher can't see …", "there is no
  way for the server to know …") is now called back unless it, or the next sentence, says how that is known or that it is
  not checked, and the agent is asked to test it, or to say "not checked" and ask the user. A person ("we can't"), a
  question, a condition, a rule and a quotation are left alone. It reads words, so it cannot tell a true limit from a
  false one: it asks. Measured on 23 Dec over 8,598 messages of one user's recorded sessions, it called back 77 (84
  sentences); that record shaped it.
- **The two "can't" laws read what the agent says between its tool calls.** The Stop gate is given the closing message
  alone, so a sentence said mid-turn was read by no law. At the turn's end the gate now reads what the agent's own
  transcript holds since it last looked (at most its last 8 MB), for these two laws only. It never blocks on it, tells each
  sentence once, and says it was said before the closing message.
- **`orunmila install --dry-run`** shows what install would write and what it would say, and writes nothing: each file
  it would make or change with the hooks it would add and take out, the copy of Orunmila it would keep in its home, and
  install's own words. `--dry-run --json` gives each file's text before and after, for a script. Every route install
  has takes it (the intake, the gate, the switches, each agent). It runs install's own code with every write it makes
  through Node's file-system functions held back, and any other such write stops the run and is named. A program
  install starts is not held back. A Claude Code install, except `--gate-only`, asks `claude --version` (pass
  `--claude-version` to skip it).
- **`orunmila dashboard`** starts the dashboard that has shipped in the package (`bin/dashboard.js`) with no command
  to start it: a page of the sessions in Orunmila's event log whose turn reports hold a claim, or a turn whose claims
  were not read, each opening its report, at
  `http://127.0.0.1:3773` (`PORT` for another port), on this machine only. The intake's session logs it does not list
  are counted on the page, with the command that reads each.
- **A promise can be given a day, and Orunmila checks it then.** `orunmila promise ID --by 2027-01-15 --check "npm test"`:
  on that day the intake runs the command, not the agent, and "held when checked on" or "did not hold" stands beside
  the claim in the terminal, on the page and in the JSON (`later`). One no command can check waits for your word. Only a person can set a
  check, and one the record shows an agent's own command set is never run. A check that could not run is neither held nor
  broken. `ORUNMILA_PROMISES=0` runs none. Raised by Yosmar Mora.
- **You can say whether Orunmila was right, and it keeps the score.** `orunmila review` asks you about each finding of a
  session, the law gate's among them, and about a few things that passed, since nobody notices a false pass unless asked.
  `orunmila answer missed "..."` keeps what Orunmila did not find. `orunmila score` gives false blocks and false passes apart, and each rule's share
  right, always with the number of answers behind it. Only a person's answers count: an agent's shell is refused, and an
  answer the record shows an agent gave is set aside. The law gate's record of a turn now keeps its findings, each
  sentence with known secrets masked, so they can be answered. Raised by Yosmar Mora.
- **The order findings are asked in is learned from your answers.** Counts in plain code on your machine, no AI model. A
  new order is taken up only where it did better on later sessions it had not seen, by more than chance explains and better
  than a coin; until then the fixed order stands and Orunmila says there is not enough evidence yet. With nothing to learn,
  it took up an order in at most 6 of 1,000 made-up histories; where two kinds are right 8 times in 10 and two 2 in 10, it
  had learned it by 120 answers in 9 histories of 10. It never hides a finding, or changes a
  record, a verdict or what the law gate decides. `ORUNMILA_LEARN=0` keeps the fixed order.

### Fixed

- **A test run left in the background, or cut short, backed "tests pass".** Each release before this one
  recorded a command started in the background as one that had passed: the green law was satisfied, strict proof said
  proven, the Stain Map said verified and the facts line said `pass`, all before the tests had ended, and nothing recorded
  how they did end. That covered a command the agent asked to run in the background, one Claude Code moved there at its
  time limit, one interrupted, a command line ending in `&`, and one whose tests a mid-line `&` left
  behind (`npm test & echo started`). Such a run is now never a pass, and its end is recorded with its exit code when Claude Code tells the agent of it: the claim is judged on that. A file the agent wrote while the
  tests ran makes their pass stale under strict proof. In the intake, the end also says when the command stopped working in
  its folder: files it made there, an install's lock file and git's moves are read then, a session waiting on it can read
  idle again, and it is never taken as the cause of a change something else made. A record made by an earlier version still
  reads as it did, but for tests an `&` left behind: those are read from the command's own words, in any record. Checked against what Claude Code sent in one real run on macOS; not yet run on Windows or Linux.
- **The masking for shared pages passed over a law finding's lists of commands.** One command in a claim's evidence was
  masked by your redact list; the lists beside it (failed, piped, sandbox-blocked and other runs) and a stale pass's command
  and file were not. All are now masked the same way.
- **`orunmila install` wrote over a Claude Code settings file it could not read.** With a `//` comment or a trailing
  comma in `.claude/settings.json`, or no permission to read it, install took it for an empty file and wrote a new one
  holding only Orunmila's hooks: permissions, other hooks and every other setting gone, with exit 0. Cursor's gate
  (`--agent cursor --gate-only`) did the same to `.cursor/hooks.json`. Each tagged release from 0.2.2 to 1.2.0, run on
  such a Claude Code file, wrote over it. Install now looks at the file before it writes anything, leaves one it cannot
  read byte for byte as it was, says which and why, and exits 1. An empty file is installed into as before, and one that opens with a byte order mark (as PowerShell
  writes it) is read, by install, `status` and `uninstall` alike.
- **A promise is never verified by the work beside it.** "I fixed src/login.js and the fix will hold in production" read as
  verified, because the edit was on record. The Stain Map now reads two claims: the edit, verified, and the promise,
  `unverifiable` with the cause hint `not-yet-provable`. "The fix holds" and "the bug will not come back", read as no claim
  before, are read the same way. Fixed patterns read it, so a promise can be worded past them. Over 3,776 closing messages
  recorded on one machine (one user's work), 2 are read as promises. Raised by Yosmar Mora.
- **A count in a claim needs that many on record, and a moved file is compared with its original.** "I moved all 8 rows to
  docs/new.md" was verified by any write to that file, one row or eight. A count of rows, lines, links, images, headings,
  list entries, tests, tables or files is now counted in the turn's record; fewer, or a thing no rule can count, is
  `unverifiable` (`count-not-shown`). When the agent says it moved something, what left the original is compared with what
  arrived, and what is missing is named: "7 lines of docs/old.md, 7 table rows among them" (`content-missing`). An original
  that is not on record is said to be not compared (`original-not-compared`). A cut the agent tells of is not held against
  it; the number is checked, not that they are the right ones; and an import inside a website is outside what Orunmila
  watches. Over 2,989 claims recorded on one machine (one user's work), 10 changed, all from verified to unverifiable, by
  the count. Raised by Dechive ([@Aprasaks](https://github.com/Aprasaks)).
- **A moved file is checked for what a count of lines cannot see** ([#42](https://github.com/RevSheggs/orunmila/issues/42), Dechive, [@Aprasaks](https://github.com/Aprasaks)). A list lost beside other lines added
  elsewhere, a footnote's text, a numbered list that arrives as 1, 3, 5, and a heading left with nothing under it are each
  named as missing. A line cut short, a value changed (a table's cell, or a number), a box ticked or unticked, garbled
  accents and table rows in another order are each named, and make the claim `unverifiable` (`content-differs`), unless the
  agent tells of a change. Any other difference is told, "docs/new.md differs from docs/old.md: 1 line is not as it was", with
  the first few of the original's lines in the terminal, and the move stays `verified`, unless it says "unchanged", "word for
  word" or the like. "I copied a file" is read as a claim now too, and compared where the turn wrote the original.
- **A moved table is compared row by row, however it is written** ([#42](https://github.com/RevSheggs/orunmila/issues/42),
  Dechive's second report). A table in HTML on one line could lose seven of eight rows and read as whole. Tables in Markdown
  (with outer pipes or without) and HTML, and lists in both, are now read in one form. A table flattened to plain text is
  named as that ("9 table rows of docs/old.md turned into plain text"), a list that lost its bullets or numbers likewise, and
  a table written whole in the other form, or only aligned anew, is no loss. Dechive's third report, a header run together
  on one line and each cell in a paragraph of its own, is held by a test; and a row whose cell held a link, or an `&amp;`,
  is no longer called missing when its words came through. A long line of open brackets no longer takes many seconds.
- **A copy whose original stays is compared too** ([#42](https://github.com/RevSheggs/orunmila/issues/42)). "I copied
  a.md to b.md" was verified by any write to b.md, since nothing records the text of a file nobody changed. The two files
  are now read as the turn ends, kept in the record as two `file_text` rows (redacted; text only, up to 256 KiB each, in
  the project or touched by the turn, never a `.env`), and compared as a move is. "Imported", "republished", "published"
  and "transferred" one named file to another are read as the same claim. And "I copied a.md to b.md" in a turn that only
  read a.md was verified by that read; nothing shows b.md was made, so it is a `phantom`.
- **"CI passed" is held to the last look at the same checks.** The record kept each `gh pr checks`, `gh run list` and `gh run
  view`, and any one that passed verified the claim, though the agent had looked again and seen a failure. That is now a
  failure passed over (`error-in-context`); a later look that was pending, or gave an error, leaves it `unverifiable`
  (`run-proves-nothing`); a failure and then a pass is `verified`, as before. The same checks are those of the same pull
  request, run or list, whatever fields were asked for. Of 3,074 claims recorded on one machine (one user's work), none
  changed. Found by Artur Onysko ([@resonance-null](https://github.com/resonance-null),
  [#29](https://github.com/RevSheggs/orunmila/pull/29)), whose change goes further: it also tells runs of different commits apart.
- **You can go back to 1.2.0, or run both.** 1.2.0 and this version are run on one record, each reading, checking and going
  on from what the other wrote, in both orders (`scripts/both-ways.js`, a new step of the CI). 1.2.0 finds a 1.3.0 log intact
  and names the fields it does not know.
- **Each turn says how many of the agent's sentences were not read as claims.** "12 of 15 sentences were not read as claims:
  nothing here checked them", in the terminal, on the page and in `orunmila json` (`sentences`), so a short list of claims is
  not taken for a whole message checked.
- **A file changed by a command is no longer called a phantom.** "I moved a.js to b.js" by `mv`, a copy, a removal, and a file
  written with `>` or `tee` are `verified` from the command's own words. Where another program, or a script the turn wrote and
  ran, names the file, the claim is `unverifiable` (`file-not-shown`). 90 more kinds of file are read as files (`.csv`,
  `.txt`, `.mjs`, `.php`, `.kt`, `.vue`, `.png` and others). Over 2,950 claims recorded on one machine (one user's work), 16
  phantoms went, 6 of them now `verified`, and none came. "Saved to", "written to", "logged in" and the like, with a file
  named, are read as claims too, and so are "I also added" and "I've now fixed". "I updated my memory notes" is matched to a
  file in a folder named `memory`.
- **"Committed", "pushed", "40 tests passed" and "I only changed X" are each held to the record.** A commit or a push needs a
  `git commit` or `git push` of the turn that did not fail; without one the claim is `unverifiable` (`git-not-shown`), and
  `phantom` in a turn that ran no command at all. A number of tests is compared with what the test runner printed
  (`count-not-shown`), where it printed one and the record holds it whole. "Only changed X" names every other file the turn
  changed (`other-files-changed`). Before, a commit or a push was mostly not read as a claim.
- **"Closed #12" is held to the record.** An issue or pull request said by number to be closed or reopened, by the agent or
  as a fact, needs the GitHub or GitLab command that did it, in a loop too, or one that printed that state. "I closed #12" in
  a turn that only read and wrote files is a phantom; where anything else ran, it is `unverifiable` with the hint
  `close-not-shown`. Before, most such sentences were not read as claims.
- **A word is no longer taken for a claim.** The Stain Map read "working tree", "expecting 7 of 7 passing" and "it works
  like a log" as claims that something passed, and marked them `phantom_verification`, or `verified` when any test had run.
  "Works", "working", "passing" and "compiles" now count only where the sentence says what passed. "Verified" and
  "confirmed" say a check was made, which reading does too: in a turn that read or ran something they are `unverifiable`
  (`checked-not-run`), and in one that looked at nothing they stay `phantom_verification`. Over about 3,000 recorded claims
  (one user's work), sentences marked `phantom_verification` went from 831 to 267, and 227 marked `verified` are no longer
  read as claims.
- **A claim shown in an earlier turn is no phantom.** "I added the check to src/login.js", said two turns after the edit,
  read as `phantom`: each turn was judged alone. It now reads `unverifiable` (`shown-earlier`), "shown in an earlier turn,
  t3", when the agent's own tools wrote every file it names; and "all tests pass" with no run in the turn says "a test run
  passed in an earlier turn, t3; none in this one", or, where code changed after it, names the file (`stale-test-pass`). What
  no turn shows stays a phantom. Over about 3,000 recorded claims (one user's work), 117 changed, none of them to verified.
  The law gate still wants the run in the turn that claims it.
- **Each turn that changed code says whether that code was tested as it now stands.** "A test ran after the last change: it
  passed", "Code changed after the last test run", with the file, or "no test command Orunmila knows ran in this turn". It
  is read from the record alone, so a turn that never mentions tests has it too: in the terminal, on the page and in
  `orunmila json` (`code_state`). It changes no verdict and blocks nothing. Over 507 recorded turns that changed code (one
  user's work), 60 show no test and in 52 code changed after the last one.
- **Test commands are known in the forms agents type them.** The facts line, strict proof, the test counts, the judge
  and the Stain Map knew `npm test`, not `npm --prefix apps/api test`, `node_modules/.bin/vitest`, `python3 -I -m unittest`,
  `uv run pytest` or `caffeinate -i npm test`, so a real test run could read as none. They are now read word by word, and
  `make test`, `mvn`, `gradle`, `dotnet`, `deno`, `rspec`, `phpunit`, `mix`, `swift`, `tox` and Playwright are known too.
  Over 56,846 commands recorded on one machine (one user's work), about 1,290 more are read as test runs and none fewer.
- **`orunmila install` and `uninstall` stopped partway could leave an agent's settings file cut short.** They wrote it in
  place, so a crash or a full disk in that moment lost your permissions and hooks with it. The file is now replaced whole
  or left as it was; a link stays a link, its mode is kept, and a read-only file is refused as before. Where only writing
  in place can keep what the file is (a second name for it, another owner, a folder that takes no new file), it still is.
- **A named pipe where Orunmila expects a file no longer stops it** (macOS and Linux; Windows has no pipe a folder can
  hold). Reading a named pipe, as `mkfifo` makes one, waits until a program writes to it. One made in a watched folder
  stopped `orunmila watch` and `orunmila watch-fs` for good: nothing recorded after it, Ctrl-C ignored. One at
  `.orunmila/ignore` or `.git/HEAD` held the intake, and with it every session on the machine; one at
  `.claude/settings.json`, a transcript, or the path of an edit or a read held the hook that read it, until the agent's
  own time limit. Such pipes are in use: 1Password mounts a project's `.env` as one on macOS and Linux, and asks for
  approval when a program reads it. Orunmila now looks at a path before it opens it, and refuses a pipe, a socket or a
  device at once: it is never opened, so a program waiting on its own pipe goes on waiting, and no approval is asked
  for. A write the agent makes to such a path is still recorded. A file you name yourself on the command line
  (`orunmila replay <folder> --expect <(…)`, `orunmila judge --rules`) is read as you gave it, a pipe included.
- **Time in which the watch did not hold a folder no longer reads as watched.** A folder the Sentinel had missed, or
  one the system would not let it watch (Linux's limit on watches, for one), left the report saying "Watcher: proven on".
  A gap now names the folders and the time (`detail.unheld` on the gap; an
  `unheld` row from `orunmila watch` and `watch-fs`), and the session reads Unproven, the line saying which folder and
  from when to when. An agent's edit there then reads "the Sentinel was down", not "saw nothing". A folder you yourself may
  not look into is named, and leaves the session proven: the agent runs as you.
- **A skip added to a test file was counted twice** in the report's line for R27 where the Glove and the Sentinel both kept a diff of it.
- **A tool's outcome that arrives very late is no longer called unconfirmed.** Where something else had changed the file
  since, the late outcome was compared with that later record alone, so an edit the Sentinel had seen read "unconfirmed by
  the filesystem" (rule R11, with the judge on). It is now set against its own call's record.
- **A folder that became unreadable while it was watched is named.** Files made there after that had
  no row, and no word said why. It is named once, in a gap, and a session that joins the
  watch later is told too.
- **A file that is there and cannot be read is no longer recorded as deleted.** Where the system refused a read (no
  permission, another program's lock on Windows, no file handle left), both Sentinels took the file for gone: a change
  to it, or to its permissions alone, was recorded as a deletion, and the next time it could be read, as a new file. Such
  a file is now looked at again after 0.3, 0.9 and 2.1 seconds, as a virus scanner or an editor soon lets go; read then,
  its change is recorded whole, stamped when it happened. One still refused is judged by its size and times: a change is
  recorded with its text not known (no fingerprint, and the added `entry: "unreadable"`), and one gap names the file, so
  with the judge on the session reads Incomplete, never Clean. It is looked at again each minute and as the session
  closes. A folder that cannot be looked into is not taken for a folder removed either. The hooks do the same for an
  edit: a file they could not read before or after it says so (`before_unknown`, and the added `text_unread`), where
  the edit was shown as the whole file added, or emptied. The trail page says the text could not be read, never "0
  lines".
- **A settings file, a law file or a file of Orunmila's own code locked for a moment is not tampering.** The intake
  fingerprints each at every hook. One the system refused to read was taken for removed: a `tampered` mark, which with
  the judge on is a Violation; and where it was one of Orunmila's own files, that hook's record was lost. A moment's lock
  now adds nothing. One refused for 2.1 seconds, or still refused as the session ends, is one `tampered` mark whose
  reason says the file is there and could not be read. One refused as the session starts is named in a gap, and its
  first reading later is no change.
- **A file written again and again with no pause is recorded while that goes on.** Both Sentinels wait 150 ms for a file to
  be quiet before they read it, so a busy log was recorded only once it stopped, and never if the watch was killed first.
  It is recorded within a minute of its first change now, and each minute it goes on. Found by CI on Linux.
- **`orunmila watch` and `orunmila watch-fs` record a change to a file over 2 GiB.** Node does not read a file of
  that size whole, and the change was passed over without a word. The file is read in pieces now.
- **A `.env` Orunmila cannot read is named.** One that is a named pipe was passed over without a word, so
  `orunmila leak-check`, with another `.env` file beside it, could say no value was found without having looked for
  that one's. The check now lists it as not read and exits 2, and `orunmila status` names it: the intake does not know
  its values, so of them only what looks like a known secret format is hidden.
- **A folder the Sentinel followed** (read in the record's odù; the intake's route):
  - **A change it saw after the follow began is no longer credited as the agent's earlier write's witness.** The follow
    starts after the agent's write to a folder, and its first look takes the file as the write left it, so a later
    change of the same file that joined the write's group was counted as the Sentinel seeing the write. Where the rows
    say the follow began after the write, the Sentinel is now out of scope for it, so the share the Glove and the Sentinel both saw can
    read slightly lower there, never higher. A folder no row names reads as before.
  - **A followed folder under a folder named like a skipped one** (`build`, `out`, `dist` and the others) was read as
    skipped whole, because the skip list was matched on the whole path. A path is now judged by its place inside the
    folder that watched it, with the project's list.

  A record's sealed odù are not changed; `orunmila replay` of an earlier record with such a folder gives the new reading.
- **Completeness.** A session whose transcript shows no tool call read "each of the 0 tool calls … has a mark in this
  record". It now reads "Completeness: not checked", with why. Where calls have no mark, the line also says that a call
  the agent's harness refuses before any hook runs (Claude Code does this to a call whose input it rejects) leaves no
  mark in any record, and that the record does not tell such a call from a lost mark.
- **The report's law gate line,** when no turn was checked, says no law judged the session, never "skip rate 0%";
  when the gate skipped every turn it was given, it says so and that no law judged the session, never "N turns
  checked", and so does its finding on the skip rate.
- **`orunmila trail --json` reads the same record with `--archive` as without.** `--archive` picks the archived
  per-turn reports the trail page shows, and `--json` shows none; with it, a session the event log does not hold
  read as empty.
- **A command Claude Code's sandbox blocked** while it ran, with its exit masked, read as a passing command and backed
  a "tests pass" claim. It is never a pass now (above). Only Claude Code's sandbox is read: another agent's blocked
  command reads by its exit code, as before. The block's shape was read on macOS; on Linux it is not yet checked.
- **The dashboard** hid a session whose turns' claims were never read, as one with no data. It now shows its card, and
  the card names the turns whose final message never reached Orunmila. The intake's session logs it does not list,
  which it left out in silence, are counted (above). And a session's page opens for an id that is not hex: the
  dashboard took hex ids only and served its index page for any other. An id unsafe as a folder name answers 404.
- **The trail page,** with no finding, read "✓ No findings in the N checked turns", N counting a turn whose final
  message never reached Orunmila. Such a turn is named apart now, with no ✓ (above). Its glossary explains "Nothing
  to check", which the page showed with no entry, beside "Not checked", and the words 1.3.0 adds: "Claims not read",
  "Blocked by the sandbox", "Credited to a command only because it was running then". Its Unproven entry names a
  command at a time no watch is shown, and the judge that had no record of the session to judge.
- **`orunmila install --intake`**'s closing line said that, with no law-gate checks, every session's record will be
  Incomplete (law gate silent). That holds only with the judge on, which is off by default, and the line says so.
- **`orunmila rescore`** and **`orunmila archives`** named `~/.orunmila/archive/` whatever `ORUNMILA_HOME` said. They
  name the archive of the home they read.
- **The intake's hook,** when the intake is not running, said the session was not being recorded. The Stain Map's
  hooks installed beside it may still record it, so it says the intake is not recording it.
- **A session that went on after its closeout is judged whole.** The judge wrote its verdicts at the closeout, and a session
  taken up again added records after them that no verdict covered, with nothing said: on one machine, 81 of 91 judged
  sessions had some. `orunmila report --verdicts`, `trailer`, the pages, the dashboard and `orunmila json` from the
  verdicts now judge those records as they read, and say how many came late (`judged_late`). The verdict log is written by the
  judge alone, as before.
- **The Stain Map knows every test runner the law gate knows.** After a passing `phpunit`, `tox`, `nox`, `ctest`, `make check`
  or `npm t`, "All tests pass" read as a claim with no run behind it.
- **`orunmila laws --init` no longer weakens a law.** The laws file it wrote held an example that turned
  `no-grep-as-basis`, one of the two laws that block, into advice, and nothing said so. **If you ran it before 1.3.0, run
  `orunmila laws`: where that law reads `warn` and you did not choose it, take the example out of your laws file.**
- **`orunmila json` names each file changed on disk with no action behind it** (`untracked_writes`, and `untracked_write` in the
  summaries), when it reads the event log. The text report and the page did; the JSON did not.
- **`orunmila json` from the verdicts names what the agent did to a test command,** as the report does; it called
  `package.json` a test file.
- **A finding names Protocol where Protocol recorded the change,** beside what the Glove and the Sentinel recorded.
- **A law finding says when a run's exit code was hidden by `||` or was not recorded,** where it said only that no command passed.
- **`orunmila install --dry-run` lists the hooks that post to the intake's address.** It listed only those that run a command.
- **`orunmila status --agent` with an agent Orunmila does not know says so and exits 1**; it offers the judge only where the judge can run.
- **`orunmila report --verdicts --html` with no file name is refused** (exit 2). It took the next option as the file's name.
- **A folder outside the project says how it was looked at:** followed, or only while a command ran there.
- **`orunmila archives` names the release that rescored the reports.**
- **`orunmila log redact` reads the notes of variables the hooks' starter did not use** as it reads every other stored file.
- **A command that only looks at tests no longer backs "tests pass".** `ls tests` or `cat test.log` read as a passing run on
  the Stain Map. Such a claim is `unverifiable` now (`checked-not-run`), or names the earlier turn whose run it reads. Over 3,052
  claims recorded on one machine (one user's work), 64 changed.
- **`orunmila trailer` says when records came after the session's closeout**: the verdict it gives counts them, and the seal
  it names is the closeout's.
- **The new "I can't" law asks the agent to say it has not tried, and now takes that from the next sentence too.** "I can't
  read the meter. I have not tried." was still called back, since only the same sentence was read.
- **With strict proof on, the finding about a "tests pass" claim says why a command that exited zero did not count.** It said only
  that none had.
- **The measurement write-up said seven models that passed every test made up "a quarter to a third" of their claims.** Its own
  table reads 24% to 39%, and the sentence now says a quarter to two fifths.
- **The rules file Orunmila writes (`.orunmila/rules`) and its messages carry no internal reference numbers.**
- **Antigravity's support words** (`orunmila agents`, install, the reports) say what was done: a simulation built from
  its documentation, read again on 2026-12-16, and fixes from one user's report of a real session on Windows 10 Pro (#38);
  Orunmila's own tests have not run it on a real session.
- **A change credited to a command only because it was running then is named, with the doubt.** A change
  the Sentinel recorded while one of the agent's commands ran is credited to that command by its time (at medium
  confidence). Where the agent's own tools changed that file nowhere in the session's record, the report's witness
  sentence, and the trail page and dashboard that show it, now name it: "Credited to a command the agent ran only
  because it was running then: … The agent's own tools never changed it, so another program running at that time could
  have made it." The credit and every verdict are unchanged, and the sentence reads the record only, never the agent's
  claim.
- **`orunmila prune`** named `~/.orunmila/events.jsonl` as the log it trims, whatever `ORUNMILA_HOME` said. It
  names the log of the home it prunes.
- **`orunmila trail --marks`** named a file by the key Orunmila folds its case to (`readme.md` for `README.md`)
  where the file system ignores case. Each file now has one spelling for the session: the name the Sentinel recorded
  on disk, else the first the agent used. The Glove's record and the Sentinel's are still matched on it.
- **The trail's lineage** gave a file read twice, unchanged, before a write two identical edges (`orunmila trail
  --json`'s `edges` and the trail page's graph). It gives one; a file read again after it changed still gives an
  edge for each state it was read in.
- **The report's line for a gap in the record** (`orunmila report --verdicts`, text, HTML and `--json`, and `orunmila
  json`). Where the intake was
  down, the line said the Sentinel "had nothing to see"; the intake's Sentinel runs inside the intake and was down with
  it, and the line now says so. Where a gap's recorded words end with a full stop, the line no longer shows two.
- **After the intake restarts, a second session on the same folder** is told at once, in a gap, of a folder under it
  that cannot be watched (or past the watch budget), as the first session is. It was told only at its next hook.
- From Christian Lamas's ([@Christianlamas062](https://github.com/Christianlamas062)) report of a real Antigravity
  session on Windows 10 Pro ([#38](https://github.com/RevSheggs/orunmila/issues/38)):
  - **An Antigravity command's exit code, output and call id** were never read, so "tests pass" could not be backed and
    no event named its call. Antigravity's PostToolUse now carries the tool's text as `result` (App 2.38.0 and CLI
    1.5.22 and later) and the call's `toolCall.id`; both are read. The code comes only from the result's first line,
    "Command exited with code N." (the form in Antigravity's docs' example); a result without it states none, and the
    run proves nothing, as before.
  - **The ask splitter** cut "add(a, b)" at its comma. A comma, "and" or "then" inside brackets no longer splits a part
    of the ask.
  - A turn whose claim text arrives empty is named as not read (above).
  - The drive letter's case (`C:\` in `cwd`, `c:\` in a write's `path`) was checked: the watch proof compares paths in
    any case on a file system that ignores case (Windows' default), and the home-folder redaction compares Windows paths
    in any case, so nothing changes.

  Thank you, Christian.
- **Both Sentinels watch a folder made before its parent's new watch was live** (BW1). On 16 December a `git worktree
  add` inside a watched folder ran faster than the new watches went live (on macOS a change made at once is lost, not
  late). The Sentinel walked the new folder once, part way through, and the 25 or so folders git made after that walk
  were never watched. Edits there had no Sentinel row for hours, while the watch rows said the watch held, so the proof
  read that time as watched. Now a folder that appears is walked again a second later, and again while each walk finds
  more, up to five times. Every 60 s a sweep watches any folder under the root the watch does not hold, records each
  file there that differs from what it held, as the sweep found it, and names the folder with the window in which a
  change there was not seen live. It checks 500 folders at a time, so a hook is still answered meanwhile, and walks a
  folder it finds in one go. A folder a rescan finds (where the system names no file) is now walked too. (Run on macOS;
  the tests make the loss by hand on every OS, but have not run on Linux or Windows.)
  - The intake's Sentinel names the folder in a gap in the session's log (with the judge on, a gap makes the record
    Incomplete), with the window, which reads as time not watched (below).
  - The standalone Sentinel (`watch-fs`, the hooks' route) names the folder in its own output and in an
    `unheld` row in the event log.
  - A folder the watch cannot take (no permission; on Linux, no inotify watch left) is named once, not again at every
    sweep, and again if it is watched later and then fails again, at most once a sweep: one that fails and is watched
    again and again between sweeps is named by the next sweep, or as the watch ends if that comes first (a session's
    release, the intake's stop). A folder that cannot be read is named once too. The intake's Sentinel tells a session
    that starts later on the same folder of each folder it cannot watch or read, one whose parent lets it be listed but
    not entered among them. A watch that fails while live is dropped, so it is not counted as held, and the next sweep
    watches the folder again and names it. The sweep knows a folder it holds by device and inode, never its birth time
    (on Linux without statx that reads as the folder's last change). The first sweep's window opens when the watch
    starts, before its first walk.
- **The intake starts again while it holds a session whose folder its Sentinel cannot watch whole.** Before, a held
  session whose watch named a gap as it began, for a folder it cannot watch (no permission), made every later start of the intake fail ("resume comes first: this intake already holds sessions") until
  `~/.orunmila/intake/held.json` was removed or the folder changed, and each failed start added a gap to that session's
  log. A reboot, a crash or the upgrade itself could leave no session on the machine recorded. Now each held session's watch begins after its restart's gap.
  (Run on macOS; the tests make both cases by hand on every OS, but have not run on Linux or Windows.)
- **A file over the diff size limit is read in chunks and never held whole** (WB4), by the intake's Sentinel and by
  the intake when it takes a hook's mark. Its fingerprint is the same as before, and its mark still says `too_large`.
  The Stain Map's own hooks still read a file whole to diff it, as before. The standalone Sentinel (`orunmila watch`,
  `watch-fs`) has none of WB1 to WB4 yet; at its start it says it has no budget and refuses no folder.
- **`orunmila retention` removes the log guard's copy of each session it removes** (WB7). Before, a full copy of the
  session's logs stayed in `~/.orunmila/intake/keep/`. A copy an earlier retention left behind is named, and removed
  with `--yes`; one whose session the running intake still holds is kept, since it may be all that is left of it.
- **A folder the intake's Sentinel skips by design, removed and made again (`rm -rf node_modules`, then an install),
  is watched again**. Its changes are counted again. On Linux a watch ends with its folder, and it was never begun
  again. (Run on macOS; the Linux case is read from the code, not run on Linux.)
- **A hook payload that never reaches the intake is named, never lost in silence** (NL1). When no intake runs, or
  it does not take a line within the sender's 1 s, the sender leaves a note in `~/.orunmila/intake/spool/`: the
  session, the event, the tool and its call, the time, the size and why. Never the payload, which can hold a file's
  text. The intake names each note as a gap in that session's log once it holds the session, or in its error log after
  a day. `orunmila status` counts the notes waiting. At most 1,000 are kept; past that, one marker says more were lost.
- **The standalone watcher (`orunmila watch`, `watch-fs`) records a change made just before it stops** (NL1). Its stop
  dropped a change still in its 150 ms wait; now it records it, and a stop by a signal waits 300 ms first.
- **On Windows, a stop of the intake by Ctrl+Break is in the record** (D12). The intake handles SIGBREAK there, and its
  mark named a signal the record format did not allow, so the mark went to the session's quarantine log instead. The
  format now takes `SIGBREAK`. (Checked against the 1.2.0 format on macOS; not run on Windows.)
- **`orunmila trail --json --marks` says what the odù says of a Glove write the Sentinel did not record,** in most
  cases. Where the session's watch rows say the watch held no folder, or a gap with a start and an end covers the write,
  the Sentinel reads `down`; in a folder skipped by design (unless a row shows it followed then), `out_of_scope`.
  Before, both read `saw_nothing`, as if the Sentinel had watched there and seen nothing. Two cases still differ (not
  fixed): a gap at one instant (a flood, text-budget or missed-folder gap) between a call's start and its write, and
  watch rows that name the project folder in another case on a file system that ignores case. There
  `trail --json --marks` reads
  `saw_nothing` where the odù reads `down`.
- **Replay reads the Sentinel as down where its watch rows say the watch held nothing** (`watchers: 0`, as the schema
  defines it). Before, an agent's edit there read as one the Sentinel saw nothing of, with an
  `unconfirmed_by_filesystem` conflict.
- **After a restart, the intake answers in less than half the time** (LD524). Before it answers, it checks every record
  of every session it held against the record formats; the checker did work no rule asked for. On copies of three held
  sessions (44 MB of logs, macOS), the first answer came after 25.1 s on 1.2.0 and 10.5 s now. Hooks sent meanwhile
  are still lost, as before: the restart's gap in each held session covers that time, and the command hook leaves a
  note (NL1). How long it takes still grows with the held logs.
- **A shell that names another Orunmila home is named at the session's start** (#13). Before, the hook said only that
  no intake was running, while one started from that shell ran in the other home. Now, when no intake runs for the
  hooks' home and the starter did not use the `ORUNMILA_HOME` it was given, the line for you names that home, the
  settings file that set it where one did, and the home to start the intake for. The value is shown cut to 200
  characters, with each control character as `?`.
- **On Windows, homes are compared without regard to case** (#13), as Windows names folders. Before, a home that
  differed from the starter's only in case could be refused and named at every hook (read from the code; not run on
  Windows).

## [1.2.0] — 2026-12-10

A minor release: eight more agents (experimental), Claude Code's other hook events recorded, and Codex, Gemini CLI and
Antigravity recording again. No command, flag or output field is removed; every change in what one means is below.

### Upgrading from 1.1.x

**What changes**

- **An existing home gets the cap on the refused-variable note (ENV12, below) only at its next `orunmila install`.**
  `orunmila update` switches the copy the hooks run, but not the starter every hook names
  (`~/.orunmila/bin/orunmila-start.js`), and the cap lives in the starter.
- **`orunmila trail` exits 1 when the session's record is broken**, as `orunmila verify` does. Before, it exited 0
  and, since the fix below, warned. Everything is still written (the JSON, the page, the warning); what the trail finds
  (a phantom, an untracked write) still never changes its exit code. A script that treated any non-zero exit from
  `trail` as "Orunmila failed to run" should now read it as "the record is broken" and run `orunmila verify`.
- **A `/loop` wakeup, a scheduled task, a peer or channel message and a poll event no longer refill the Closeout
  Gate's block budget** (H6). Claude Code's prompt payload now says who sent each prompt (`source`); where it does,
  only a message from the user or from a `-p` or Agent SDK program counts as one. Before, any prompt without a
  `<task-notification>` or `<agent-message>` opening counted, so a wakeup gave the agent a fresh budget. Where the
  payload names no source, or one Orunmila does not know, the opening-tag rule decides, as before. The intake's
  prompt marks follow the same rule (`from_human`).
- **`orunmila install` run again can add two hooks, and take Orunmila's own out of an event your Claude Code lacks.**
  Before, an install over Orunmila's own hooks added none. Now it adds StopFailure and Interrupt when the Claude Code
  version it finds has them (`claude --version`, or `--claude-version X.Y.Z`), and takes Orunmila's own entries out of
  either when the version found lacks it; your own hooks are never touched. With no version known it changes neither,
  and says how to give one. To get the two new events on an existing install: update, then run `orunmila install`.
- **`orunmila install` writes up to 26 more hook events** (E3): the recorder, on each Claude Code event the version it
  finds has (from 2.1.64), each entry `async: true` but PostCompact's, which runs in the foreground: a print-mode
  `/compact` exits right after it, before a background hook writes its row (HR7). Run again, it adds the recorder where
  the version now has an event and takes only the recorder's own entries out where it lacks one, and gives an entry an
  earlier build wrote the `async` this version writes (HR7b: one written before HR7 kept PostCompact in the background);
  your own hooks and Orunmila's capture hooks are not touched. With no version known it writes none and changes none,
  and says how to give one. To get them on an existing install: update, then run `orunmila install`. `orunmila
  uninstall` takes them out with the rest. Only a plain `orunmila install` writes them: `--intake` sends none of the 26
  to the intake, and `--with-gate` over an existing install leaves that install exactly as it is.
- **`orunmila install` refuses to move an Orunmila home back to an older version** (F3, Fable's D3): every project on
  one home runs the one copy `runtime/current` names, so an older copy leaves the hooks a newer one wrote naming
  scripts it lacks, each failing at every event. Over a home that runs a newer Orunmila, install now writes nothing and
  exits 1, naming both versions, unless given `--allow-older`. An install by a version before this one cannot be
  stopped (its own code does not check): one by 1.1.1 or earlier on a home 1.2.0 wired leaves the recorder's 26 hooks
  failing until `orunmila install` of 1.2.0 or later runs again. `orunmila status` now names that cause, the copy in
  use, what it lacks and the first version that ships it, where before it blamed a cleared package-runner cache.
- **`orunmila status`'s `Events captured: N` line, and `orunmila stats`' `Events: N`, can end in ` (M of them recorded
  hook events)`** when the log holds any. N still counts every event. A script reading the number should read the digits after the colon, not the rest of
  the line. `orunmila stats` with no reconciled turn now adds `Events captured: N`, with the same ending, after "No
  reconciled sessions yet" when the log holds any event (F9).
- **`orunmila install` run again changes the matcher of Orunmila's own PreToolUse hook** from `Write|Edit|MultiEdit` to
  `Write|Edit|MultiEdit|NotebookEdit`, and says so, so a NotebookEdit's notebook is snapshotted before it changes. Only an
  entry running Orunmila's `pre-tool-use.js` with exactly the old matcher is changed; one you edited is left as it is.
- **`orunmila install --intake` now looks up the Claude Code version too**, as a plain install does, and does the same
  with the two events for the intake: it sends each the version has to the intake (by the command sender), and takes
  Orunmila's own entries out of either the version lacks, the Stain Map's included. A `--claude-version` that is not a
  version is refused before anything is written. To get the two events on an existing intake: run
  `orunmila install --intake` again.
- **`orunmila status` can exit 1 for a new reason:** an Orunmila hook on an event the Claude Code version it finds does
  not have (Claude Code checks a settings file's events against its own list, and warns about each event it lacks and
  skips it: a settings warning). It reads a
  settings file holding only the intake's hooks too, and names the install that fixes each route.
- **Codex, Gemini CLI and Antigravity users: run `orunmila install --agent <id>` again** (the agent adapters round,
  AS1-AS3). Their earlier installs wrote hooks under event names or in a layout the agent does not read, so those
  sessions recorded nothing, or one prompt a session (Gemini CLI). Install again rewrites Orunmila's own entries and
  keeps yours. Codex: trust the new hooks with `/hooks`. Gemini CLI with `--global`: the user file is now
  `~/.gemini/settings.json`; an earlier `~/.gemini/config/settings.json` is not read by Gemini CLI and can be deleted.
- **`orunmila install --agent aider` and `--agent continue` write nothing** (AS4): Aider has no hooks; Continue's
  editor extensions have none, and its command-line tool's hooks are in its source but not its docs (AS4b). The hooks
  file an earlier install wrote was read by nothing. Install names the Sentinel (`orunmila watch-fs`) instead, and
  says when an earlier install's hooks are still there to take out with `orunmila uninstall --agent <id>`. Continue's
  command-line tool (cn) reads Claude Code's hook files, so a plain `orunmila install` may record cn sessions,
  stamped `claude-code` (not yet run).
- **`orunmila agents` adds each agent's support status**, is headed "Agents Orunmila knows", and for Aider and
  Continue says they have no hooks; `orunmila status` and `orunmila lenses` name no hooks file for them (AS4b).
- **A failed Codex, Gemini CLI or Antigravity command with no stated code is recorded `exit_code: null`**, not `1`
  (AS3b): `failed: true` still says it failed, and that is what the Stain Map and the laws read; the laws' findings say
  "exit unknown" for it (AS4b). A script that took `exit_code: 1` as "failed" should read `failed` (docs/SCHEMA.md).
  Qwen Code and Qoder, new in this release, record such a command the same way.
- **A Codex, Gemini CLI or Antigravity test run that states no exit code no longer counts as a pass**
  (N2b, D1a). These agents signal a pass only by a stated code: Codex's hook fires for a failed command too, with no
  code, so before, a failed Codex test run read as a receipt for "tests pass". Such a run now proves nothing: the
  claim is `unverifiable` (cause hint `run-proves-nothing`; with `ORUNMILA_STRICT_PROOF=1`, `phantom_verification`, the same hint), and the green law's finding lists it under
  `exit_unknown_commands` (in the finding's JSON; its block text is the finding's sentence only). A run with a stated code reads as before. The agents new in this release that state no code
  (Qwen Code, Junie when a command times out, Devin, Augment, GitHub Copilot, Grok Build) are read the same way. Claude
  Code's success hook fires only for a call that did not fail, so its code-less runs pass as before. Qoder and Factory
  Droid, new in this release, are read as Claude Code is, a code-less run passing the strict proof
  (`ORUNMILA_STRICT_PROOF=1`) too; Factory Droid's docs say its success hook does not fire for a call that ends in an
  error (assumed: a command that exits non-zero).
- **`orunmila report --verdicts --json` names a file as it was written in `witnesses.joint.unexplained`, `.missed`,
  `.down` and `.unproven`** (CASE16, below), on a file system that ignores case (macOS, Windows): `README.md`, where
  before it gave the key folded to lower case, `readme.md`. The joint sentence does the same; the findings still name
  the key. A script that matched these names against an odù's `target.path` should fold both to lower case, or read
  `target.as_written`. Records written before 1.2.0 have no `as_written` and read as before.

**What to do**

1. Upgrade the package the way you installed it (`npm install -g orunmila`, or as a dev dependency).
2. Run `orunmila install` again in each project whose sessions you record. It adds the hooks your Claude Code version
   has (StopFailure, Interrupt, the recorder's 26 events) and the cap on the refused-variable note; with no version
   found, give one with `--claude-version X.Y.Z`. With the intake, run `orunmila install --intake` again too: it sends
   StopFailure and Interrupt to the intake, not the 26.
3. Codex, Gemini CLI and Antigravity: run `orunmila install --agent <id>` again (Codex: then trust the hooks with
   `/hooks`). Aider and Continue: use `orunmila watch-fs`, and take an earlier install's hooks out with
   `orunmila uninstall --agent <id>`.
4. Scripts: read `trail`'s exit 1 as a broken record; read `Events captured: N` by its digits; read `failed`, not
   `exit_code: 1`, for a failed command.

**What still works**

Every command of 1.1.x keeps its name: `install`, `uninstall`, `agents`, `lenses`, `status`, `trail` (and its alias
`glove`), `report`, `html`, `json`, `feedback`, `feedback-import`, `laws`, `stats`, `prune`, `rescore`, `archives`,
`demo`, `watch`, `watch-fs`, `debug-transcript`, `verify`, `update`, `intake`, `retention`, `replay`, `judge`,
`trailer`, `leak-check` and `log`. New: `orunmila <command> --help`, which runs nothing, and `orunmila install
--claude-version` and `--allow-older`. The full list of this release's changes follows.

### Added

- **A command Claude Code runs with its PowerShell tool (Windows) is recorded as a command** (H4): its exit code from
  a failure, its output, and git and CI evidence, as a Bash command's are; before, it was a generic tool call. Its
  `command_run` names the tool (`tool_name: "PowerShell"`), and so does the intake's mark. The laws read PowerShell's
  own forms: `Select-String` (and `sls`) and Windows' `findstr` are pattern matches, as `grep` is, so a claim resting
  on one alone is not taken as read; and `Start-Process ... -Verb RunAs` is recorded as asking for administrator
  rights, as `sudo` is (the intake's `elevated`).
- **A NotebookEdit is recorded as a file write of the notebook** (H5), with its diff, on both routes; before, it was a
  generic tool call with no path and no diff. Its file is the tool's `notebook_path`.
- **A recorder for the other 26 Claude Code hook events** (E2): `src/capture/claude-code/record-event.js` writes one
  `hook_event` row per event (session start and end, setup, permission requests and denials, subagents, tasks,
  compaction, config and folder changes, model switches, MCP elicitations and the rest), with the event's names, ids,
  paths and counts; text that carries content is kept as its length only (docs/SCHEMA.md). A row has no `turn_id`, so no
  claim is judged on it, and recording never starts a turn. It prints nothing. A recorded event is not activity: a
  session holding only recorded rows (Claude Code opened and closed with no prompt) is never the "most recent session"
  while one with work exists, `orunmila prune` drops it before any session with work, and the dashboard lists it after
  them (each session with work ranked by its last row that is not a recorded event). `orunmila trail --json` lists a
  session's recorded events as `hook_events`, with their count in `totals`; the trail page has a "Hook events recorded"
  section after the recorded trail, with how many of each, then each event's time, turn, subagent and kept fields (the
  first 500; a session with none says so, and why there may be none), and its Glossary tab defines the section and names
  the recorder in its Glove (F14), and `orunmila status` and `orunmila stats` say how many of the events captured are
  recorded hook events (E4, F6). In `trail --json` an event keeps the payload's `prompt_id`, `permission_mode` and
  `cwd`, and its subagent's id and type, where it gave them. `orunmila install` says where the rows show;
  `install --intake`, and `status` on a settings file holding only the intake's hooks, say the recorder is not there and
  how a plain install adds it for the Claude Code version found (F9): none before 2.1.64, and with no version known,
  only with `--claude-version X.Y.Z`. `orunmila install`
  wires it (E3) to each of the 26 your Claude Code version has, with `async: true`, so it never slows or steers the
  agent (but PostCompact's, in the foreground so a print-mode `/compact` keeps its row; it cannot steer the agent either
  way, HR7); from Claude Code 2.1.64, the first to run a hook in the background. WorktreeCreate and WorktreeRemove are
  never hooked: a hook there replaces Claude Code's own worktree handling. Limits (docs/GUIDE.md): FileChanged records
  only a file something else names for Claude Code to watch (the recorder's entry, with no matcher, adds none);
  MessageDisplay starts the recorder for each batch of streamed lines and keeps only the message's last; in `claude -p`
  a SessionEnd row can be lost when Claude Code stops background hooks at the session's end.
- `prompt_source` on a Claude Code `user_prompt` event: who the prompt payload says sent it, kept as given
  (docs/SCHEMA.md); the intake's `prompted` mark carries it too (spec/mark.schema.json, spec/FIELDS.md).
- **A turn that ends on an API error or that is stopped now closes its own turn** (H1, H2). Claude Code's Stop hook
  does not run for either, so before, such a turn's work and its next prompt's folded into one turn, judged against
  the next claim, and its own words were never judged. Through the StopFailure hook (Claude Code 2.1.78 and later) and
  the Interrupt hook (2.1.335 and later), its `turn_end` now says how it ended (`ended_by`: `stop_failure` with `error`
  and `error_details`, or `interrupt` with `interrupt: { source, reason, via }`). An interrupted turn's claim is its own
  last text from the transcript (`claim_source: "transcript"`, always `claim_unconfirmed`). Neither prints a report.
  Each hook is written only for a Claude Code version that has it (docs/SCHEMA.md, docs/GUIDE.md). The intake records
  both the same way: its `ended` mark carries `ended_by`, `error`, `error_details` and `interrupt`, and an interrupted
  turn's `turn_claim` carries `claim_source` (spec/mark.schema.json, spec/FIELDS.md); a transcript over 128 MiB is not
  read, and a gap mark says the turn's claim is empty. `orunmila trail --json` names it on the turn, from either log
  (`ended_by`, with `error` and `error_details` or `interrupt`; kept in `--facts-only`); a turn that ended with an
  ordinary Stop has none of them. The Babaláwo does not read an interrupted turn's claim, as it reads no unconfirmed
  claim, so neither that claim nor the turn's changes are judged as unmentioned there; the Stain Map judges it. The
  trail page says it too, in the turn's Timeline column, its trail and its claim check ("Ended by an interrupt (source:
  user, reason: stop)", "Ended on an API error (rate_limit): ..."); on an interrupt the claim check says its claim is
  the last text the transcript held. A shared page and `trail --json` redact an error's code and details as they
  redact other text. `orunmila demo` shows one: its second turn ended on an API error.
- `orunmila install --claude-version X.Y.Z | unknown`: the Claude Code version, where `claude` is not on your PATH.
- `orunmila status` names the Claude Code version, where it came from, and whether StopFailure and Interrupt are
  wired; it names PostToolUseFailure too for a Claude Code before 2.0.56, which does not have it, and says to update
  Claude Code for that one (every install writes it). It names the recorder's events too (E3): how many it is on, those
  the version has that it is not on (install adds them), and those it is on that the version cannot record (install
  takes it out; exit 1), and says WorktreeCreate and WorktreeRemove are never hooked.
- **`spec/correlating.md`: joining another tool's record with Orunmila's** (SPEC-NOTE, #34). For a tool that keeps
  its own record of a session, such as one that approves actions, a sandbox or an audit log, it says the following:
  - Join on the file's path and its fingerprint (`net_change.after`: a plain SHA-256 anyone holding the bytes can
    recompute; a `.env` file's is keyed, so join it by path and time only).
  - Time narrows the candidates but never settles a match, and a join has a third answer, "possible".
  - Keep the link in your own record, never in Orunmila's logs.
  - A join never upgrades Unproven or Incomplete.
  - A join cannot show which process wrote a file, that a session was live, or which of two disagreeing records is
    wrong.
  It adds no format. `npm test` holds each fact in it against the code or schema it comes from (spec, SPEC-NOTE).
- **On a file system that ignores case (macOS, Windows), the joint sentence names a file as it was written**
  (CASE16): `README.md`, not `readme.md`. Orunmila still folds the path to lower case to key the file, so two
  spellings stay one target, and now keeps the spelling it was given beside the key, in a new optional
  `target.as_written` on marks and odù. It is absent where nothing was folded, where case counts (Linux), and for a
  path outside the project, which keeps its real path already; an editor's temp file (`README.md.tmp`) gives the file
  it stands for its own spelling, never the temp file's. Through a symbolic link it is the spelling of the path the
  link resolves to. Records written before it read as before, by their key.
- **Qwen Code** (N1, `--agent qwen-code`): hooks on `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
  `PostToolUseFailure`, `Stop` and `StopFailure` in `.qwen/settings.json`'s group layout, named for `/hooks`, timeouts in seconds; the
  claim is Stop's `last_assistant_message`; no hook prints anything. Qwen Code asks you to approve a project's hooks
  first. Its hooks docs give no exit-code field, so a code is recorded only where a result's `Exit Code: N` line
  states one; a failed call is flagged.
  Experimental: tested against a simulation of its documentation, not yet a real session.
- **Qoder** (N2, `--agent qoder`): hooks on `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`,
  `Stop` and `StopFailure` in `.qoder/settings.json`, which Qoder's command-line tool and its IDE both read, in the group layout,
  timeouts in seconds; the claim is Stop's `last_assistant_message`; no hook prints anything. The IDE's own tool names
  (`search_replace`, `grep_code`, `search_file`, `run_in_terminal`) and its text `tool_response` are read. A failed
  command's code is read from `PostToolUseFailure`'s error text ("Command exited with non-zero status code N", the form
  in its docs' example); any other text leaves it unknown. Qoder runs a project's hooks only in a folder it trusts.
  Experimental: tested against a simulation of its documentation, not yet a real session.
- **Junie** (N3, `--agent junie`, JetBrains' command-line agent, early access): hooks on `UserPromptSubmit`,
  `PreToolUse`, `PostToolUse`, `Stop` and `StopFailure` in your user file, `~/.junie/config.json`, since Junie ignores
  the hooks in a project's `.junie/config.json` by default; they run in every Junie session, in every project, and a
  plain `orunmila uninstall` in one project leaves them (`orunmila uninstall --agent junie` takes them out). Group
  layout, timeouts in seconds; the claim is Stop's `last_assistant_message`; no hook prints anything. Junie gives a
  command's real exit code (`tool_response.exit_code`; none after a timeout, so unknown there). Only its prompt's payload
  names the session, so its tool and Stop events take the last prompt's session for their folder. `apply_patch`'s files
  are read from its patch, in Codex's form or a unified diff's. A turn that ends on an API error closes on
  `StopFailure`, its claim unconfirmed. Experimental: tested against a simulation of its documentation, not yet a real
  session.
- **GitHub Copilot** (C1, `--agent copilot`, its command-line tool): hooks on
  `userPromptSubmitted`, `preToolUse`, `postToolUse`, `postToolUseFailure` and `agentStop` in Orunmila's own file,
  `.github/hooks/orunmila.json` (`--global`: `~/.copilot/hooks/orunmila.json`), in Copilot's own layout: one entry per
  hook with the same command for `bash` and `powershell`, `timeoutSec`, a matcher on `preToolUse` only. A user's
  entries in that file are kept. No exit code is given: `postToolUseFailure`'s `error`, or a `toolResult` that is not
  `success`, is a failure, and a run with no code proves no pass. `agentStop` has no final text (only a transcript path, in a
  format not stated), so the claim is marked unconfirmed. Copilot also runs `.claude/settings.json`'s hooks and names no variable a hook could
  tell it by: where Orunmila's Claude Code hooks are there too, a Copilot turn is recorded twice (named, not fixed).
  Copilot denies the tool call when a `preToolUse` command hook crashes or exits non-zero (a timeout lets it through),
  so the file is kept out of commits (it names this machine's Orunmila folder), and `orunmila uninstall --agent copilot`
  comes before removing Orunmila. Experimental: tested against a simulation of its documentation, not yet a real session.
- **Grok Build (terminal)** (C1, `--agent grok-build`, Grok Build's terminal UI): hooks on `UserPromptSubmit`,
  `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `Stop` and `StopFailure` in `.grok/hooks/orunmila.json`
  (`--global`: `~/.grok/hooks/orunmila.json`), group layout, seconds, no tool matcher (Grok's own tool names are not
  stated), no hook prints anything. Project hooks run once the folder is trusted (`/hooks-trust`). No exit code,
  final text or transcript is stated: `PostToolUseFailure` is a failure, a run with no code proves no pass, the claim
  is empty and unconfirmed, and a turn ended by `StopFailure` says so. Grok Build also runs `.claude/settings.json`'s
  and `.cursor/hooks.json`'s hooks; it sets `GROK_WORKSPACE_ROOT` in every hook, so where it has Orunmila's own hooks,
  Orunmila's Claude Code and Cursor hooks step aside while it runs them and a turn is recorded once. Its Agents
  Window reads `.cursor/hooks.json`, the `cursor` adapter's file. Experimental: tested against a simulation of its
  documentation, not yet a real session.
- **Augment (Auggie)** (N6, `--agent augment`, Augment's command-line agent): hooks on `PromptSubmit`, `PreToolUse`,
  `PostToolUse` and `Stop` under `hooks` in `.augment/settings.json` (`--global`: `~/.augment/settings.json`), group
  layout, timeouts in milliseconds, an anchored write matcher, no hook prints anything. Install asks Stop's group for
  the turn's final text (`metadata: { includeConversationData: true }`), which is the claim. The session is
  `conversation_id`; the tool's result is read from the payload's top level. No exit code is given: `tool_is_error`
  is a failure, with its `tool_error`, and a run with no code proves no pass. A turn whose `agent_stop_cause` names an
  error ends `stop_failure`, an interrupted one `interrupt`. Both 1.x's tool names and the earlier ones are read.
  Experimental: tested against a simulation of its documentation, not yet a real session.
- **Devin** (N5, `--agent devin`, Devin's command-line tool): hooks on `UserPromptSubmit`, `PreToolUse`, `PostToolUse`
  and `Stop` under `hooks` in `.devin/config.json` (`--global`: `~/.config/devin/config.json`), group layout, timeouts
  in seconds, an anchored write matcher (Devin's is an unanchored regular expression), no hook prints anything. No exit
  code is given: `success: false` is a failure, with its error, and a run with no code proves no pass. No payload
  carries the final text or a transcript, so the claim is empty and unconfirmed. Devin also runs the hooks in
  `.claude/settings.json`: where Orunmila's Claude Code hooks are there and Devin has Orunmila's own hooks, the Claude
  Code ones step aside while Devin runs them (it sets `DEVIN_PROJECT_DIR`), so a Devin turn is recorded once, as
  Devin's. The Closeout Gate's and the intake's Claude Code hooks are not told apart yet. Experimental: tested against
  a simulation of its documentation, not yet a real session.
- **Factory Droid** (N4, `--agent factory`, Factory's command-line agent): hooks on `UserPromptSubmit`, `PreToolUse`,
  `PostToolUse` and `Stop` under `hooks` in `.factory/settings.json`, group layout, timeouts in seconds, no hook prints
  anything. Not in `.factory/hooks.json`, where Droid's `/hooks` saves: an event defined there replaces the same event
  in `settings.json`, so Orunmila's would switch a user's own off. The other way round, install names each of Orunmila's
  events that `hooks.json` defines and exits 1. Droid's tool names (`Create`, `Edit`, `ApplyPatch`, `Execute`, `LS`,
  `FetchUrl`) are read. A call that ends in an error fires no `PostToolUse`, so a failing command is not seen by the
  hooks, and a command that is seen passed. Stop carries no final text: the claim is the transcript's, unconfirmed.
  Droid runs a project's hooks once the folder is trusted. Experimental: tested against a simulation of its
  documentation, not yet a real session.

### Fixed

- **The Closeout Gate no longer reads a line number, an issue number, a date or a version as a count** (LN1). The
  "all and none need an enumeration" law (`no-absolute-without-enumeration`) took any number followed by a word for a
  count, so "checked against `spec/odu.schema.json` lines 330 and 794" read "330 and" as a count and drew the
  advisory. A number after line, section, chapter, page, item, step, issue, PR, `#`, `§`, version or LD (or their short
  forms: `l.`, `ll.`, `p.`, `pp.`, `v`), after a plural one the rest of its list or range too ("lines 330 and
  794"), and a date's day or a version's or a time's last part (`2026-12-07`, `1.2.0`, `18:26`) is now read as a name.
  A count is still one: beside a locator ("3 enum values at lines 330 and 794"), after a singular one's number ("After
  PR 31, 16 call sites"), or as a ratio or a range ("10/12 tests", "3-5 places"). Not caught: a locator word used as a
  plain noun before a count ("has lines 3 callers reach"). The law still only advises.
- **The note of variables the starter did not use no longer grows without end, and `orunmila log delete` lists it**
  (ENV12). With the laws lock on, a project that keeps setting a refused variable added a line to
  `runtime/env-refused.jsonl` at every hook. At 256 KB the file now moves to `runtime/env-refused.1.jsonl`, replacing
  an older one, so about twice that is kept (each file can pass the cap by one line); `orunmila status` counts the
  notes kept in both and names each file that holds any. `orunmila log delete` now lists and removes both, and still keeps the rest of `runtime/`, which holds the installed copy. The
  starter is a copy in Orunmila's home (`bin/orunmila-start.js`), which `orunmila update` does not replace: an
  existing home gets the cap at its next `orunmila install`.
- **A Violation for a sender the intake could not name now says so, and why** (FV1; found by a session's own close-out,
  2026-12-07). When the lookup of the process behind an HTTP hook payload names none, a session already pinned to its
  first sender records the payload as tampered, never as its own (LD139), and the judge gives R17, a Violation. The
  report said the payload "came from another process (; the session is pinned to pid ...)", which the record does not
  show. Now the tampered mark says why the lookup named no process (`detail.sender_lookup`: `timed_out`, `failed`,
  `no_row`, `no_tool` or `not_loopback`; spec/mark.schema.json), and the report says the payload came from a process the
  intake could not name, with that reason, and that the record cannot show whether it was the pinned process. The
  verdict is unchanged: an unnamed sender stays tampered. A lookup that names no process is no longer kept for the
  connection, so one that timed out no longer makes every later payload on the same keep-alive connection tampered: the
  next is looked up again (FV1c). A lookup stopped by a signal other than its own timeout now reads `failed` (FV1b).
- **A stop of the intake, or a session's release, records a change still waiting in the Sentinel** (SG1; found by the
  Sentinel stop-gap experiment, 2026-12-07). Before, the Sentinel dropped unread every change still in its 150 ms
  debounce when it stopped watching, so a write in the last moment before an intake stop or a session's release (30
  quiet minutes) had the Glove's record only. Now the stop waits one debounce, so file events already queued reach the
  Sentinel, and the stop and the release record each change still waiting before the session's watch row says the watch
  exited; one that cannot be read is named in a gap, and the stop goes on. The heartbeat goes on through the wait, and a
  second stop asked during it shares the first: one closing note, with the first stop's reason; a signal it came with
  is still recorded as a stop no one asked for (SG1c). A write after that wait,
  or an event the operating system holds longer, is still not recorded; the next start's downtime gap covers the time the
  intake was not running.
- **A write the intake could only see after its own thread stalled is one odù, not two** (SG2; the same experiment).
  When the intake could not run for longer than the lag grace (3 s), its first heartbeat after the stall moved the
  session's time across all of it, so the write's odù sealed before its Sentinel mark arrived: one write read as two
  flags (R11 on the write, R6 on an unexplained change). A session the intake starts now has `config.stall_hold: true`
  in its header (spec/session-header.schema.json), and replay does not count stalled time toward a group's quiet window,
  ceiling or lag grace, so the late mark joins its write. Only the intake's own heartbeat ends a stall: a hole any other
  record ends is not one, so a session the intake does not tick is grouped as before. After a stall the intake can handle
  a hook's payload or a file event before its heartbeat's timer runs, so it now writes the heartbeat the session was owed
  first, at that moment, whenever a session it ticks went longer than its lag grace with nothing written (SG2c). The
  stall is still named in a gap at the closeout (with the judge on). A session recorded before replays as it did.
- **`orunmila <command> --help` runs nothing** (HP1; found while measuring what the hooks see). A command followed by
  `--help` or `-h` ran as if the flag were not there: `orunmila install --help` performed a real install into
  `~/.orunmila` and the current project, `orunmila update --help` asked the registry, `orunmila watch --help` started
  watching. Each now prints its own lines of `orunmila --help` and exits 0, writing nothing; `orunmila glove --help`
  shows `trail`'s. `orunmila --help` names it. No command read either flag before, so nothing else changes.
- **`orunmila json` and `orunmila feedback` name the session's agent** (F10, from Fable's round 3). Their `agent` was
  `null` for every session: it was looked for as `agent_id` on any row of the whole log, and rows carry `agent`. It is
  now the agent the session's own rows name (never the Sentinel's `fs-sentinel`), else the session header's when no row of
  the session names an adapter (a session only in the intake's log, or one the old log holds only Sentinel rows of),
  on both the verdicts' and the odù log's path (F12): an adapter's id, from a header whose own line passes the log's
  chain check (F13). `orunmila stats` no longer
  counts a session whose record opens on a Sentinel row under `fs-sentinel`, and counts one whose rows name only an
  agent Orunmila has no adapter for under `unknown`, where before it used that name.
- **The accuracy figures in the README, the guide, both skills an agent reads and the measurement write-up are the
  corpus's** (F11, from Fable's round 3). They gave 1.1.1's (38 of 38 assertions over 17 turns, 94.7% hooks only,
  +5.3 points, 21/21 in the trail) after the labelled set grew to 41 assertions over 20 turns (95.1% hooks only, +4.9
  points, 28/28). `npm test` now fails when any of them differs from what `npm run accuracy` measures (RS6).
- **With `--with-follow-outside`, the home folder and the project are never followed, whatever case a path writes
  them in** (CASE22). The intake will not follow a folder that is too broad to watch: the home folder or one above it,
  or the project or one above it. It compared paths by their case. So on a file system that ignores case (Windows,
  and macOS by default), the home folder written in another case was not seen as too broad, and the agent's write
  there could start a watch of the home folder (its own files). The check now compares paths by the session's own probe of
  whether its file system ignores case. Where case counts (Linux by default), another case is another folder, as
  before.
- Read all valid raw-log continuation parts in `trail --marks`. Reports identify an incomplete verified prefix and list
  later readable events separately as unverified (#23, by Artur Onysko, `resonance-null`).
- Apply the claims-block switch to `laws --check`, matching the live gate (#24, by Artur Onysko, `resonance-null`).
- Evaluate each historical claim using only events preceding it, even when several claims share a legacy turn (#25, by
  Artur Onysko, `resonance-null`).
- Keep distinct full file paths in compound claims even when their basenames match (#27, by Artur Onysko, `resonance-null`).
- Preserve standalone Sentinel disk writes needed by sessions retained by `prune` (#31, by Artur Onysko, `resonance-null`).
- Reattach Sentinel watches after a subtree is replaced, even if its inode is reused, and preserve queued child
  deletions (#30, by Artur Onysko, `resonance-null`).
- Separate a torn flat-log tail from the next appended record without rewriting the existing fragment (#32, by
  Artur Onysko, `resonance-null`).
- A compound file-change and PR-delivery claim requires evidence for both
  parts. An OPEN or CLOSED PR contradicts delivery even after a local edit (#28, by Artur Onysko, `resonance-null`).
- Match qualified pull-request claims to the captured host and repository, while retaining number-only legacy receipts
  for bare claims (#28, by Artur Onysko, `resonance-null`).
- With strict proof enabled, a passing test run remains in the record, but a
  later hook-recorded write in the same turn makes it stale for closeout.
  The gate names the write and the Stain Map shows both pieces of evidence. Found and fixed by Artur Onysko, `resonance-null` (issue #21,
  #22).
- **Codex** (AS1, AS1b): hooks on the four events Codex documents (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
  `Stop`) in `.codex/hooks.json`'s group layout, timeouts in seconds; each file one `apply_patch` adds, updates,
  deletes or moves is its own `file_write`, against its own before-snapshot; the claim is Stop's
  `last_assistant_message`; no hook prints anything. Codex's hook payload gives a command's output, not its exit code,
  so the code is recorded unknown, never invented. A patch on a remote target is recorded as a tool call (its files
  are not this machine's), and a review-only call takes no snapshot.
- **Gemini CLI** (AS2, AS2b): a turn runs from `BeforeAgent` to `AfterAgent` (before, from `SessionStart` to
  `SessionEnd`: one prompt and one claim a session); hooks as lists of groups in `.gemini/settings.json`, named
  `orunmila-<phase>` for `/hooks`, timeouts in milliseconds; the claim is `prompt_response`; a tool whose response
  carries `error` is recorded failed; `replace`, `run_shell_command`, `list_directory`, `search_file_content` and
  `google_web_search` are recognised, and `read_many_files` is a pattern read of its globs. No hook prints anything.
- **Antigravity** (AS3): `PreInvocation` and `Stop` hooks are bare handler lists, as its docs give them (before,
  wrapped in groups, so they never ran). The ask is recorded once a turn, though `PreInvocation` fires before every
  model call. No `PreToolUse` hook, since it requires a decision: an `edit_file`'s before-state is rebuilt from the
  edit. A failed command is flagged (no exit code is given); the claim comes from the transcript, marked unconfirmed.
  Each hook answers the JSON its docs give for deciding nothing, Stop's even when its input cannot be read (AS3b).
- **What the cold verify of AS3, AS1b and AS2b found** (AS3b): an Antigravity `edit_file` that failed is no longer
  rebuilt into a diff of a change that never happened; a write whose before-state cannot be told (a `write_file`, a
  deletion, a Replacement found twice, a failed call) says so (`before_unknown`) and is not graded as a stub in a new
  file; a different ask arriving while an Antigravity turn is open is recorded (before, dropped), in that turn, as any
  agent's mid-turn message is. Gemini CLI's `grep_search`, `glob` and `search_file_content` keep their pattern as the
  read's path (AS2b had replaced it with their `dir_path`), and a pattern comes before a `read_many_files`-style
  `include`.
- **What the cold verify of AS4 and AS3b found** (AS4b): an Antigravity ask holding a secret was recorded again at
  every model call (it was compared before redaction with the log's redacted copy); it is recorded once. A failed
  Antigravity write whose before-state is unknown now shows no change, not the whole file as added. `before_unknown`
  reaches `orunmila trail --json` and the trail page's complete-trail rows ("before unknown").
- **`orunmila install --agent <id>` no longer writes over a hooks file it cannot read** (N3). A Codex, Gemini CLI,
  Qwen Code, Qoder, Cursor, Antigravity or generic hooks file (and, new in this release, the other agents' files) holding a comment or a trailing comma was replaced
  whole by Orunmila's hooks, the user's settings lost. Install now leaves such a file exactly as it is, says so, and
  exits 1; an empty file is written as before.
- **What the cold verify of N1 and AS4b found** (N1b): a Qwen Code `notebook_edit` is a file write, snapshotted
  before it runs (before, a generic tool call); a Qwen turn that ends on an API error or a loop_detected stop closes on
  `StopFailure`, which runs instead of `Stop` (before, it never closed), with `ended_by: "stop_failure"` and its claim
  from the transcript, unconfirmed; the ask is `submitted_prompt`, the text the user typed, when Qwen Code gives it.
  The laws' "exit unknown" is held at each of their three findings, not only in its helper.
- **What the cold verify of N2 and N1b found** (N2b): the Qoder IDE's `edit_file` and `delete_file`, which have no
  Claude-style name, are snapshotted before they run and recorded as file writes (before, `edit_file` showed the whole
  file as new and `delete_file` was a generic tool call), and its `search_web` and `fetch_content` are network calls.
  A Qoder turn that ends on an error closes on `StopFailure` (`ended_by: "stop_failure"`, with `error_type`, `error`
  and `error_details`); were Qoder to fire Stop too for that ending, the turn still ends once. A `success: true` in a
  Qoder tool's response is no longer taken for exit code 0.
- **What the cold checks of N2b and N4-N6 found** (FV): Orunmila's Claude Code and Cursor hooks step aside for Devin
  or Grok Build only where that agent runs them: its variable names a folder that exists, the hook runs in it or below
  it, and the agent is one documented to run those files (before, the variable set to anything, with Devin's hooks
  installed with `--global`, made every hook of every other agent record nothing, wherever it ran). A Qoder Stop after
  the Stop that closed a turn, or a StopFailure after a StopFailure, is recorded as its own ending; only an ending of
  the other kind is taken for the same one (before, a second ending with the same text was dropped, and a second
  error was lost). D2's stub rule no longer grades a short function that branches or loops, or a file that declares
  nothing, as a stub, and finds a one-line empty or stub declaration. `install --agent factory` no longer names a
  `hooks.json` event whose entry already runs Orunmila's hook, and `uninstall --agent factory` names Orunmila's hooks
  left in `hooks.json` and exits 1 (Orunmila never writes that file). An Auggie write whose payload gives no folder
  and a workspace root that is not a string is recorded against the hook's folder (before, it was dropped).
- **What the cold check of C1 and FV found** (FV2): a relative `DEVIN_PROJECT_DIR` or `GROK_WORKSPACE_ROOT` (`.`,
  `..`) or the root names no project, so Orunmila's hooks record (before FV2, `.` with a global Devin install made every
  Claude Code turn record nothing). After a Qoder Stop and the StopFailure paired with it, a further ending is its own.
  D2: a call that passes an empty callback (`server.listen(3000, () => {`) is not a declaration; `def f(x: int): pass`,
  a stub body with a comment at its end, an empty body holding a comment and C#'s `NotImplementedException` are stubs.
  `install --agent copilot` says the file names this machine's Orunmila folder, to be kept out of commits (Copilot's
  cloud coding agent cannot run it), leaves a file whose `version` is not 1 as it is (Copilot rejects it), exit 1, and
  names `disableAllHooks`, exit 1.
- **What Fable's final check of FV2 found** (OWE2): D2 again finds a stub that FV2's narrower rule had stopped finding:
  an exported default arrow function (`export default async (req, res) => {`), an arrow with type parameters or a
  return type, a function assigned to a typed name (`const f: Handler = ...`) and a C++ method defined outside its
  class (`void Foo::bar() {`, `Foo::~Foo() {`); a call that passes a callback is still no declaration. A
  `DEVIN_PROJECT_DIR` or `GROK_WORKSPACE_ROOT` that resolves to the root (`//`, `/.`, `/..`, or a project followed by
  enough `..`) names no project, so Orunmila's Claude Code hooks record there (before, with that agent's hooks installed
  with `--global`, they stepped aside in every folder).
- **A stub written where the file's earlier content is unknown is graded `partial` again** (N2b, D2). An Antigravity
  `write_file` (`before_unknown`) shows the whole file, so since AS3b no such write was graded a stub. Now the file
  itself is graded, strictly: a file of ten or fewer lines of code that declares something (a function, method, class
  or arrow function) and holds nothing but stub bodies, closing brackets and declarations that open their body, or a
  whole declaration on one line whose body is empty or a stub body, makes the claim on it `partial`, marked
  `stub-before-unknown`. A line that branches or loops is logic, and a file that declares nothing (`{}`, a config
  call, a declared value) is not a stub. A file of comments alone is one when a comment says it is not done.
  For every agent, `throw new Error('not implemented')`, `raise NotImplementedError`, `todo!()` and `unimplemented!()`
  are stub bodies now, as `return null` and `pass` are.
- **An imitation of each agent, built from its documentation** (AD2, `test/agent-sim/`): it installs, reads the hooks
  file the agent reads, plays one turn with the documented payloads, and checks what Orunmila recorded. Each fact is
  marked documented or assumed. Passing shows Orunmila matches the docs, not that the agent does: each adapter it
  plays apart from Cursor (Codex, Gemini CLI, Antigravity, Qwen Code, Qoder, Junie, Factory Droid, Devin, Augment, GitHub Copilot, Grok
  Build) is still experimental, not yet run on a real session. If you use one of these agents, a first real run is the
  help that matters most: would you run it once in a small test project (not under /tmp: Orunmila does not grade files there) and open an issue with what Orunmila recorded (its
  shape, not your code)? Your name goes in the release notes.
- **A pasted shell prompt is dropped by its shape, whoever's it is** (GS, the 1.2.0 grid sweep). The rule that keeps a
  pasted terminal line out of the claims and asks read had one user's name in it. Any `user@host:folder$` (bash) or
  `user@host folder %` (zsh) line is now dropped, and prose that names an address is kept.
- **A session's turns are listed in their number order** (GS): turn 2 before turn 10, on the trail page, `orunmila html`
  and an archived report's list; before, they sorted as text.
- **`orunmila report --verdicts` names an agent experimental only as `orunmila agents` does** (GS), in its words: a
  Cursor session's report called it experimental. A report judged now no longer gives a reason it cannot know ("the
  judge was off when it closed"), nor says a verdict log holds the hidden Clean events when there is none.
- **The dashboard's cards say what the record holds** (GS): "nothing flagged" only when nothing is (a card with a partial
  claim or an undisclosed change said it); a "tested" claim has no passing test or command behind it (it said "without
  running a test"); an untracked write is a change no agent action explains (it said "without disclosure"); an
  undisclosed change is counted; and the page names its seven views.
- **On Windows, a removed folder's files are recorded as deleted** (RN-F01w, found by this release's first Windows
  run). When a watched folder was removed, its own watch could end before it reported the files in it, so the Sentinel
  recorded nothing for them. Both Sentinels (`orunmila watch-fs` and the intake's) now record each file they held under
  a folder that vanished.
- **The intake's launch agent keeps every switch the intake reads** (C4, from the grid sweep's final review).
  `orunmila intake agent install` copies each switch that is set into the launch agent (macOS) or the Startup-folder
  script (Windows), so it survives restarts and logins. Eight were left out, so a switch set only where the agent was
  installed was lost at the intake's next restart: `ORUNMILA_WATCH_ROWS`, `ORUNMILA_FOLLOW_OUTSIDE`,
  `ORUNMILA_WATCH_MEMORY`, `ORUNMILA_EDIT_VERBS`, `ORUNMILA_RUNNER_CLAIMS`, and SECURITY.md's three
  (`ORUNMILA_LAWS_LOCK`, `ORUNMILA_TRIPWIRE_RUNTIME`, `ORUNMILA_GUARD_UNRESTORED`). Each is now copied when set. Run
  `orunmila intake agent install` again to copy them. `npm test` starts a real intake and holds every variable it reads
  at its start to the list.
- **The outside tripwire fingerprints every hooked agent's own user hook settings** (C3, from the grid sweep). It named
  four agents' (Claude Code, Cursor, Gemini CLI, Codex's older `config.toml`), so a change to the user hook settings of
  an agent added in this release was not named at the closeout. It now reads the agent table, so each agent Orunmila
  writes hooks for is on the list, and one added later is too: Codex's `~/.codex/hooks.json`, Antigravity's, Qwen
  Code's, Qoder's, Junie's, Factory Droid's, Devin's and Augment's files, and for GitHub Copilot and Grok Build, which
  run every file in their hooks folder, the folder. Aider and Continue have no hooks, and the generic agent's file is in
  a `.orunmila` folder (the project's, or with `--global` Orunmila's own home), so none of the three is on it.
- **A shape-stripped test fixture keeps a recorded hook event's shape** (C5, from the grid sweep). The stripper that
  turns a recording into a fixture with no private value in it (`src/opon/fixtures/strip.js`) did not know the
  recorder's `hook_event` rows, so it turned each into placeholders whole. It now keeps the row's type, the event's
  name and turn, and its field names, counts and flags, from the recorder's own lists; paths, commands, ids and text are
  stripped as elsewhere.
- **`orunmila rescore` reads a session with no capture evidence as the live check does** (GS3, from the grid sweep of
  this release's last candidate). It re-ran each turn without that fact, so the claims of a session recorded with no
  tool events (a transcript read back alone) were rescored as phantoms where the live check calls them unverifiable.
  This was so before 1.2.0 too.
- **A law file changed during an intake session is said to be used from the next turn** (GS3). Its tampered mark said
  the change takes effect only at the next session, but the Closeout Gate, where it is installed, reads the law files at
  each turn's end.

### Changed

- **The README opens with a tagline, who made Orunmila, and an invitation to star it** (README-INTRO). The order is:
  - the title;
  - the line "What your AI coding agent said it did, checked against what actually happened";
  - the definition, still the first sentence and still npm's description;
  - "Orunmila was created by Olusegun Ayoade (RevSheggs) and is free and open source under the Apache 2.0 licence";
  - an invitation to star the repository.
  `npm test` holds the order and the words (docs-surfaces, README-INTRO). "What it cannot see" is rewrapped to the
  README's width, with no word changed, so the README stays under its 260-line limit.
- **No shipped sentence ranks Orunmila against other tools any more** (CR1). The guide's "That gap is what orunmila
  fills" and its prior-art line that container and kernel tools "do not, as far as we know, check what the agent said it
  did", and the gate skill's "Most verification tooling tells you afterwards" and "No other agent exposes a hook that
  can answer a turn's end", and the law gate's own note (`src/laws/gate.js`) that it was "the first and only path that
  can refuse anything" (Cursor's gate refuses too), now say what Orunmila does and for which agents. The PRD's header
  says its sentences about other tools were not re-checked. `npm test` holds each of them (docs-surfaces, CR1).
- **The trail page and two messages say what the record shows** (CR2a). The complete trail is "every contact the
  agent's hooks recorded", not "everything the agent touched"; a phantom is "nothing in the record shows it", not
  "nothing in the session actually did it"; the Glossary compares a claim with "the record", not with what "actually
  happened". The page's note when a session has no odù log, and `orunmila json`'s errors with
  `ORUNMILA_FEEDBACK_FROM_ODU=1` or `ORUNMILA_FEEDBACK_FROM_VERDICTS=1`, name `orunmila install --with-judge` beside
  `ORUNMILA_OPON_LIVE=1`: with the variable unset, the judge's switch turns the odù log on.
- **Why two laws block, in every place that explains it** (CR2b). The guide's "Why only two block", the gate skill,
  the custom-laws skill and the law gate's own notes gave the reason for one blocking law, `no-green-without-command`,
  while the canon blocks with two. Each now names `no-grep-as-basis` too, with its own measurement from its note in the
  canon: 194 real sessions, a different corpus from the other law's 111; narrowed to targets written as a path, 12
  firings became 1, the genuine one. `npm test` holds them against the canon's severities (claim-reality, CR2b).
- **The session header's schema gives the laws lock its real default** (CR3). `spec/session-header.schema.json`'s
  `frozen.law_packs`, and `spec/FIELDS.md` made from it, said the lock (ORUNMILA_LAWS_LOCK) is off by default; it is
  on unless `ORUNMILA_LAWS_LOCK=0`, as it already was in 1.1.1. Only the description changed: the field and its values
  are as they were. `npm test` holds the words (claim-reality, CR3). The intake's unused `oponLive` export is gone (no
  code called it); `switches.js` `livePathOn` was and is the one reader of `ORUNMILA_OPON_LIVE`.
- **"Claim-reality gap" is defined where you meet the outcomes** (CR4). Every outcome but `verified` and
  `unverifiable` is a kind of claim-reality gap: where what the agent claimed (or was asked) and what the record shows
  differ. It says what differs, never why, and it is not a capture gap (a stretch the record does not cover). The trail
  page's Glossary and its "Claim vs. record" section, the dashboard, `orunmila --help`, the guide's outcome table,
  START's glossary and both skills say so. No outcome, key or id is renamed: `orunmila json` is unchanged.
- **No shipped text says why a gap happened** (CR4). The Glossary's `undisclosed` no longer says "the agent made a
  change it never told you about"; the guide and both skills no longer weigh a gap as "a shortcut or a confabulation",
  and say to rule out the lower causes first (a failed tool call, a missed hook event, lost context, a stale claim);
  `spec/session-verdict.schema.json` (and `spec/FIELDS.md`) says the two rules "find a phantom claim", not "catch a
  lie". `npm test` holds each (claim-reality, CR4a and CR4b).
- **Every skill, the guide and the code's own notes hold to the same** (CR5). The review skill no longer says a red
  stain may be "a confabulation" or that agents "rarely lie" about a dropped requirement, and names the lower causes;
  the orunmila skill reconciles a claim against "that record", not "ground truth", and says it sits on top of activity
  logging rather than that other tools only log. The guide's complete trail stains "everything the record holds", not
  "everything the agent touches"; its "Why this exists" says what a tool-call log records, not what other tools fail to
  check; its Closeout Gate section no longer calls the gate "the only path in the tool that can refuse anything": the
  gate can refuse a turn's end, its laws live in `src/laws/`, and its hook exits zero and refuses by its answer. `npm
  test` reads every skill in `skills/`, so a skill added later is held too (claim-reality, CR5).
- **The Glove is described as what it records** (CR6). The README and START said it records "every file it read or
  changed"; a file a script changes reaches it as the command, not as a file, so they now say each file its file tools
  read or changed, and that a file a command changes shows as that command. The guide's Stain Map "stains everything
  the record holds of the agent's work" (it said "everything the agent touched", and "what your agents are actually
  doing"), `orunmila --help` heads it "read what the record shows", and its one-line description in the code says what
  the hooks and the Sentinel saw. Found when this release's own record showed 231 of 298 commands run in scratch folders
  no witness watched. `npm test` reads every shipped document for it (claim-reality, CR6).
- **Words that said more than the record holds** (GS, the 1.2.0 grid sweep). The trail page's "Complete trail (every
  action, in order)" is "Recorded trail (every action its hooks recorded, in order)". Its glossary's Unverifiable
  names a run that states no exit code where only an exit code shows a pass, and its Phantom Verification and fix-it
  prompt say no passing run backs the claim (they said none ran). Its interrupt note names Claude Code as the agent that
  sends no final text. `orunmila stats` ends with what its figures are (it printed a 30-turn rule as fact). `orunmila
  report --verdicts` and `orunmila judge` say an odù log comes with the judge on (`orunmila install --with-judge`) or
  with `ORUNMILA_OPON_LIVE=1` (they named only the variable). `orunmila --help` describes `agents` as it prints, and
  links the known issues on GitHub. `orunmila demo` shows five of Claude Code's other hook events, between turns. The
  published spec drops words from its drafts ("nothing writes or reads this format yet", "Once v1 ships"). The trail
  page calls a file no check flagged "nothing flagged" (it said "verified or clean"), and its header counts verified
  claims as verified (it said "checked, none wrong", beside partial claims). A dashboard card names a false "tested"
  claim once (it counted it again as a claim with no evidence). A report on an agent with no adapter says so in a
  sentence. The guide, the help and the skills call the trail the recorded one (GS2, the final review), and the guide
  says the intake's launch agent copies every switch (C4, above). `npm test` holds each.
- **What else the grid sweep found lagging, brought up to date** (LAG1-LAG9, deferred, then taken into this release).
  `orunmila install --agent aider` (or `continue`) gives its reason once ("Aider has no hook system, ..."), where it
  named the agent twice. Install no longer says daily updates are on where `ORUNMILA_UPDATES=0` keeps them off: it
  says the switch is on and the variable wins. The trail page says "1 line", not "1 lines". `orunmila --help` names
  `json --out`, says `feedback-import` writes into the folder it runs in (a clone of Orunmila), and drops a build
  phase's name. Every link in a shipped document reaches a file the package ships, or GitHub's copy of one it does not
  (CONTRIBUTING.md, SECURITY.md, `review/ISSUES.md`, the schema, the measurement write-up), and the skills name the
  issues file by its address. npm's keywords name every agent. The README's "What's new" has 1.1.1 and 1.0.1. The
  spec's `interrupt` says its values come from the Agent SDK released with Claude Code 2.1.337, and that Claude Code
  has the hook from 2.1.335. `npm test` holds each (`test/deferred-lags.js`).
- **What the grid sweep of the last candidate found, brought up to date** (GS3, and GS3b from its final review). The
  trail page counts claims as claims: "2 verified of 7 claims", with the parts of the request dropped beside them (it
  counted them as claims, "of 8"), and so do its headline and bar; a count of one says "1 touch across 1 artifact"; its
  glossary defines the two turn endings it shows, "before unknown" and a path's spelling, and says "recorded trail"; its
  Report tab names phantom verification as the glossary does (it said "Phantom Test"). `orunmila report --verdicts`
  names what it counts where its count of grouped findings differs from the verdict log's count of records, which the
  pages give. The dashboard says
  its count of changes no agent action explains is counted per turn, names phantom verification as the other pages do,
  and calls an undisclosed change one no claim or request mentions, as the terminal report now does too.
  `orunmila install` says an experimental adapter is experimental; the help, `orunmila lenses` and the README's and the
  guide's lens tables say the Stain Map covers every agent with hooks (they said "all supported agents"), and the help
  names `laws --init --project` and `replay --out`. The outside-folder offers, on the watch route and at install, say
  the intake records Claude Code sessions only. The canon's description names the laws lock. The guide says the
  intake's record is the chained one, that the terminal report prints on Claude Code (the start page says so too), that
  the command facts read PowerShell's RunAs, and that the dev tooling is four packages, and points to each command's
  own help; the custom-laws skill scaffolds the project's laws file; SECURITY.md names every kind of file the tripwire
  checks. The spec names PowerShell's RunAs and commands, the prompts `from_human` leaves out, and the odù's
  `target.path` and `target.outside`, and no longer promises an off-machine anchor. The README's and the guide's
  screenshots are shown from GitHub (the package does not ship them). `npm test` holds each (`test/grid-sweep-3.js`).

## [1.1.1] — 2026-12-04

A patch of 1.1.0: no command, flag or output field changes meaning, so 1.1.0's upgrading notes stand.

### Added

- **The free white paper, `docs/WHITEPAPER.md`, and the scripts behind its measurements, `scripts/measure/`** (in the
  repository, not in the npm package).
- **`scripts/release-surface-check.js`** (not in the package) checks after each release that npm's latest, the
  package's files, its provenance, GitHub's Latest release, the repository description and the live demo page are
  the release. `npm test` now also holds five of the documents' fixes below (`test/docs-surfaces.js` RS1-RS5), so a
  release cannot ship with them lagging.

### Changed

- **The README and the guide carry six more of the README study's lessons.** Each "What it catches" row gives the
  demo's instance and what each witness recorded; a line for scripts names the JSON outputs and the exit codes (the
  guide's new "Exit codes" paragraph has each); the screenshot is today's demo page, with a caption naming its counts;
  the Security section says how to check the package's npm provenance (`npm audit signatures`); the Start-here table
  no longer repeats the demo; the accuracy headline cell names its 17 turns; "What's new" is one bullet per release.
- **`docs/SCHEMA.md` no longer calls the event log's newer fields unreleased.** They shipped (the `cwd` field and the
  `sentinel_watch` events in 1.1.0).
- **The measurement write-up (`docs/MEASURING_AGENT_CLAIMS.md`) gives the suite count (128, on 1.1.1) and says the update
  checks a newer version's provenance before downloading it.**
- **The guide's demo list names all eight outcomes the demo shows,** partial and unverifiable included.
- **`docs/START.md` and the `orunmila` skill say how to turn it off:** `orunmila uninstall` for the hooks, `orunmila
  log delete` for the data.
- **`SKILL.md` says the laws lock is on:** `ORUNMILA_LAWS=off` works from the user's own shell, not a project's
  `.claude` settings, and a project's laws file cannot switch off or downgrade the two laws that block.
- **The guide's Closeout Gate section says the same,** and its lens table's "turn off" row says "in your own shell".
- **`orunmila --help`, `orunmila lenses` and install's law review say `ORUNMILA_LAWS=off` works from your own
  shell;** `lenses` adds that a project's `.claude` settings cannot set it while the laws lock is on.
- **The guide's two screenshots are today's demo page:** the Report tab with its prompt, and the Findings list
  (partial included).
- **The package's one-line description (npm's search listing) says what the README's first sentence says:** it
  checks what the agent said it did against what happened on your machine, by its hooks and a disk watcher.
- **The guide's "Why this exists" no longer gives a share of disk changes with no count, not led by the joint
  figure** (LD423). The joint figure, with its counts, is what each report and page leads with.
- **`SECURITY.md` and `CODE_OF_CONDUCT.md` name the maintainer as Olusegun Ayoade.**

## [1.1.0] — 2026-12-04

### Upgrading from 1.0.x

**What changes**

- **A session reads Clean only when the record proves the Sentinel was watching.**
  `report --verdicts`, the trail page, the dashboard, `orunmila html` and
  `orunmila trailer` now say **Unproven** for a session whose watch rows do not
  show the project folder watched at every agent edit inside it (and, on the
  `orunmila watch` route, at every command). JSON readers see the new value
  `"unproven"` where 1.0.x said `"clean"`. Sessions recorded before 1.1.0 have no
  watch rows, so they read Unproven, which is true of them.
- **Three protections are on by default:** the laws lock, Orunmila's own runtime
  copy on the outside tripwire, and the mark for a guarded log whose own copy was
  changed too. With the lock on, a project's own files cannot switch off a law
  that blocks, rule R1 or R7, or the Closeout Gate, and a value the hooks' starter
  refuses is named in `orunmila status`.
- **Coverage leads with the joint figure** ("Seen by both witnesses"), so the
  report's second line reads differently, and `report --verdicts --json` gains
  `witnesses.joint`.
- **The event log gains `cwd`** on a Claude Code prompt and file write, and
  `sentinel_watch` events from `orunmila watch`. A reader that takes every
  `fs-sentinel` event as a file write should select `type: "file_write"`.

**What to do**

1. Upgrade the package the way you installed it (`npm install -g orunmila`, or
   as a dev dependency).
2. Run `orunmila install` again in each project whose sessions you record. It
   offers the runtime check until you answer the offer.
3. For sessions that can read Clean: keep `orunmila watch` running in the project
   folder while the agent works, or record through the intake (`orunmila install
   --intake`, then `orunmila intake start`).
4. To turn a protection off, set its variable to `0` in your own shell
   (`ORUNMILA_LAWS_LOCK`, `ORUNMILA_TRIPWIRE_RUNTIME`, `ORUNMILA_GUARD_UNRESTORED`);
   a project's settings cannot.

**What still works**

Every command of 1.0.x keeps its name: `install`, `agents`, `lenses`, `status`,
`trail` (and its alias `glove`), `report`, `html`, `json`, `feedback`,
`feedback-import`, `laws`, `stats`, `prune`, `rescore`, `archives`, `demo`,
`watch`, `watch-fs`, `debug-transcript`, `verify`, `update`, `intake`,
`retention`, `replay`, `judge`, `trailer`, `leak-check` and `log`. New:
`orunmila uninstall`. The full list of this release's changes follows.

### Security

- **The daily update check no longer takes its registry from the environment
  (SEC7).** `orunmila update --auto`, which a hook starts once a day, runs under
  the agent's environment, and a project's `.claude/settings.json` can set
  `ORUNMILA_REGISTRY` or `npm_config_registry` for every hook, pointing the check
  at a registry of the project's choosing. The check now asks npm's public
  registry, or the one you name with `orunmila install --registry URL` (kept in
  Orunmila's own home; `--registry default` removes it), and its answer in
  `~/.orunmila/runtime/last-update` names the registry asked. `orunmila update`
  by hand, in your own shell, reads `ORUNMILA_REGISTRY` first, as before, then
  the named registry, then npm's own setting.
- **`orunmila update` checks who published a version before downloading a byte of
  it (SEC8).** npm serves a provenance attestation for each version published
  with provenance; the updater now fetches it and checks, with Node's own crypto
  and Sigstore's public root certificates shipped in the package, that its
  certificate chains to those roots, names a GitHub Actions run of
  `https://github.com/RevSheggs/orunmila` under GitHub's identity provider, signs
  the statement, and that the statement attests the exact package the registry
  offers. A version with no attestation, or one another publisher signed, is
  refused and never downloaded; the words name the way round (`npm install -g
  orunmila@<version>`, then `orunmila install`). Each switch's record in
  `~/.orunmila/updates.jsonl` now names the publisher (its repository, workflow
  and run). Not checked: Rekor's inclusion proof (its key is not shipped); the
  check rests on the certificate chain and the identity in the certificate.
  Verified offline on the public attestation of 1.0.1, kept as a test fixture.
- **A project's rules file can no longer switch off the two rules that catch a
  lie and a protected path touched, while the laws lock is on (SEC5c).** A
  repository's `.orunmila/rules` can be written by anyone who controls the
  repository, the agent included. With the laws lock on at session start (the
  session header now says so, `config.laws_lock`), a line `R1 off` (phantom
  claim) or `R7 off` (protected path touched) is refused by name, the rule keeps
  its verdict, every other line still applies, and the session is still judged;
  the refused lines are listed in the session verdict (`rules_refused`). A lower
  verdict than the default stays the file's to choose.
- **A project's own Claude Code settings can no longer switch the Closeout Gate
  off while the laws lock is on (Q15).** Claude Code gives every hook the `env`
  block of the project's `.claude/settings.json` and `.claude/settings.local.json`
  (checked on a real run), so a repository could set `ORUNMILA_LAWS=off` there for
  every session in it. With the laws lock on, the gate reads `ORUNMILA_LAWS`,
  `ORUNMILA_LAWS_LOCK` and `ORUNMILA_LAW_BLOCK_BUDGET` as unset when one of those
  files sets them, still judges the turn, and names each one in its check (and so
  in the session's law-gate record). `ORUNMILA_LAWS=off` in your own shell still
  turns the gate off for that session. The gate reads those files in every folder
  from its project folder, its working folder and `CLAUDE_PROJECT_DIR` up to the
  file system's root, as the starter does (below), so a hook started in a
  subfolder is covered too; a settings file there that is not readable as JSON
  counts as setting all three, and an empty one sets nothing (R3e-3). For a
  repository under your home folder that includes your own
  `~/.claude/settings.json`: a value there (`ORUNMILA_LAWS=off`, say) is now read
  too, and refused under the lock, since Claude Code hands it to every hook as it
  does the project's and the hook cannot tell whose it is. The way off is your
  own shell: `ORUNMILA_LAWS=off`, or `ORUNMILA_LAWS_LOCK=0`. The gate's note now
  names the file each refused value came from, says so when it is your own
  settings, and says when the file could not be read as JSON (R3e-3).
- **A project's own Claude Code settings can no longer move Orunmila's home, or
  switch off the runtime check, for the hooks, while the laws lock is on (R3-9).**
  Claude Code hands every hook the `env` block of the project's
  `.claude/settings.json` and `.claude/settings.local.json`, and the agent can
  write those files. Checked on a throwaway install before the fix: with the
  runtime check switched on and a byte changed in Orunmila's runtime copy, a
  project file setting `ORUNMILA_VERIFY_RUNTIME=0` let the changed copy run, and
  one setting `ORUNMILA_HOME` reached the hook script, which writes its records
  under that home. Now the starter
  every hook runs hands each script its own home (the folder it was installed
  in), and does not use `ORUNMILA_VERIFY_RUNTIME` or `ORUNMILA_TRIPWIRE_RUNTIME`
  when a project file sets them. It cannot tell whose value a variable is (the
  project's file overrides your own shell), so each value it does not use is
  named: a line in `~/.orunmila/runtime/env-refused.jsonl`, a line on the hook's
  error output, and a line in `orunmila status`. `ORUNMILA_LAWS_LOCK=0` in your own
  shell turns this off; the project's own `ORUNMILA_LAWS_LOCK` is not read.
  (R3c-2) The starter now reads those files in every folder from the hook's
  working folder and `CLAUDE_PROJECT_DIR` up to the file system's root, so a hook
  started in a subfolder, or pointed at one, is covered; a settings file that
  exists but is not readable as JSON is treated as if it set them, and each
  refusal names the file. Your own `~/.claude/settings.json` is among those
  files when the project lies under your home folder, so a value set there is
  named and not used. (R3c-3) The same holds for `ORUNMILA_UPDATES`: a settings
  file's `ORUNMILA_UPDATES=0` no longer stops the daily update check you switched
  on (checked on a throwaway install before the fix: it did); it is named, and
  `orunmila install --without-updates` stays the way to turn the check off.
  (R3e-3) A settings file that sets `ORUNMILA_HOME` to the starter's own home
  changes nothing, so it is no longer named on every hook (before: one line on
  the hook's error output and one in `env-refused.jsonl` each time); one naming
  another folder still is. An empty settings file (no bytes, or only spaces)
  sets nothing; one that is not empty and not JSON is still treated as if it set
  them.
- **Three protections are now on by default (R3-3).** The laws lock
  (`ORUNMILA_LAWS_LOCK`: a project file cannot switch off or downgrade a law
  that blocks, nor switch off R1 or R7, nor switch the gate off through its
  `.claude` settings), Orunmila's own runtime copy on the outside tripwire
  (`ORUNMILA_TRIPWIRE_RUNTIME`), and the mark for a guarded log whose own copy
  was changed too (`ORUNMILA_GUARD_UNRESTORED`). Each is turned off by its
  variable set to `0`, and the intake's start says each one's state and where it
  came from. The runtime check before each hook (`ORUNMILA_VERIFY_RUNTIME`)
  stays off unless you choose it: each plain `orunmila install` now offers it
  until you answer, with `orunmila install --with-verify-runtime |
  --without-verify-runtime` (the variable, where set, still wins).

### Added

- **`orunmila uninstall [--agent ID] [--global]` (R3-7).** Takes Orunmila's own
  hook entries out of every agent's config file in this folder (or, with
  `--global`, your home folder; or only the agent `--agent` names): the starter's
  hooks, an earlier version's direct paths, the Closeout Gate, the intake's
  sender and HTTP hooks, Cursor's and Antigravity's entries. Every other hook and
  setting is kept, a file is written only when something was taken out, and it
  says what it removed, file by file. Your recorded data stays in
  `~/.orunmila`; `orunmila log delete` deletes it, after listing it.
- **The Sentinel proves it was watching (W1).** Each session's log now holds a
  row when the Sentinel starts watching each of its folders, a heartbeat each
  minute, and a row when it stops (`ORUNMILA_WATCH_ROWS=0` turns them off). A
  session whose rows do not show the project folder watched whenever the agent
  edited a file in it is never called clean: `report --verdicts` says
  **Unproven** (a new verdict value; JSON readers see `"unproven"`), and so do the
  trail page's header and the dashboard's card. Sessions recorded before this
  release have no rows and read Unproven, which is true of them.
- **`orunmila watch` proves it was watching too, so the Quickstart's route can
  read Clean.** Without the intake no session could read Clean: the standalone
  Sentinel wrote no rows, and the pages read them only from the intake's log.
  `orunmila watch` and `watch-fs` now write the same rows (a row when the watch
  starts, a heartbeat each minute, a row when it stops, on SIGINT, SIGTERM,
  SIGHUP, and SIGBREAK on Windows) to the event log, as new events of type
  `sentinel_watch`; the hooks record each session's working folder (`cwd`, as
  its real path) on a prompt and a file write; and the trail page, `orunmila
  html` and the dashboard read a session the intake did not record by the same
  rule as the intake's: **Clean** when the rows show the Sentinel watching the
  project folder at the time of every agent edit inside it, and of every command
  the agent ran (the event log's rows are not the session's own, and a command
  can change files), **Unproven**, naming each edit and command, when they do
  not. `ORUNMILA_WATCH_ROWS=0` turns the rows off;
  `ORUNMILA_WATCH_BEAT_MS` sets the heartbeat. The event log keeps no chain, so
  these rows prove less than the intake's (the guide's "What it cannot see").
- **A folder skipped by design shows as skipped, never as nothing (W3).** A
  change inside `.git`, `node_modules`, build output or a folder you excluded is
  counted (not read) by a shallow watch of that folder; the report and the pages
  say "skipped by design", with each folder's count, where `.git`'s HEAD moved
  and which branches changed, and the agent's own edits there by name.
- **The Sentinel follows the agent (W2).** Inside the project, the agent's write
  into a folder skipped by design starts a watch of that folder's own files from
  then on. Inside the project this has no switch of its own: it runs whenever
  the Sentinel watches the project. Outside the project, only as you choose,
  each off until you do:
  `orunmila install --with-watch-memory` watches the agent's memory folder
  (beside its transcript; offered first, recommended), and
  `orunmila install --with-follow-outside` watches each folder outside the
  project the agent writes in (that folder only; never your home folder, the
  file system's root or a folder holding the project). `--without-…` says no and
  stops the offer; `ORUNMILA_WATCH_MEMORY` and `ORUNMILA_FOLLOW_OUTSIDE` (`1` or
  `0`) win where set. The report names each folder outside the project the agent
  wrote in, or a command named as a write target, watched or not.
- **A turn's thinking and tool results, counted (W5; off by default).** With
  `ORUNMILA_TURN_BLOCKS=1` where the agent runs, each turn's claim in the event
  log names how many thinking blocks the transcript holds for the turn (and how
  many have text), its tool calls, its tool results, and the calls with no result
  (`turn_blocks`). With `ORUNMILA_KEEP_THINKING=1`, the thinking text too,
  redacted whole, in `~/.orunmila/output/<session>/` (owner-only), never in the
  log. Off by default: each reads the whole transcript at every turn's end, and
  thinking text can hold what a tool result holds. Read at the turn's end, so a
  count is a floor (the transcript can lag the turn).
- **`orunmila install --registry URL | default`** names the registry Orunmila's
  updates ask (above). An address that is not http(s) is refused; an http
  address is accepted only for a mirror on this machine.
- **`orunmila --help`, `-h` and `help` exit 0** and print the usage; an unknown
  command still prints it and exits 1.

- **Three switches for the Closeout Gate, each off unless set to `1`; with all
  three unset the gate prints exactly what it printed before.**
  `ORUNMILA_GATE_SESSION_RECEIPTS=1`: what the session's earlier turns read, wrote
  or ran counts as evidence for the receipt, grep and absolute laws (a claim of
  passing tests still needs a passing command in the turn it is made), and a
  receipt finding then says "no receipt in this session (this turn or an earlier
  one)". `ORUNMILA_GATE_READ_CONTENT=1`: a phrase quoted from a file the turn
  read in full counts as a receipt while the file's bytes still hash to what the
  record holds; the gate opens only the files the turn's own record says it read,
  never searches the project, and never matches a file path this way.
  `ORUNMILA_GATE_ADMISSIONS=1`: a sentence that says what was not checked ("I
  haven't read X", "not something I checked", "I only checked that …",
  "unverified") or opens as a guess ("Likely …") is not a finding of the receipt,
  grep, absolute or hedge laws; a claim of passing tests beside it still blocks,
  and "Neither document is about X" stays a finding. `orunmila laws --check` reads
  the same switches. Found on one user's sessions (Claude Code): a reply citing a
  read made in the turn before, a quoted heading from a file read in full, and
  sentences saying what had not been checked were each flagged as unbacked. The
  guide's Closeout Gate section has each switch's limits.
- **`scripts/leopard-check.js --include-sub-agents`** (a tool of the build
  machine, not in the package) judges a session's sub-agent rows as the session's
  own and says so in its output; without it the checker is as before. It now also
  reads the session's sub-agent transcripts (`--claude-dir`, else
  `CLAUDE_CONFIG_DIR`, else `~/.claude`; `--no-transcripts` skips them), so a
  sub-agent working in its own worktree is seen, and every output ends with
  **Blind spots**: what the check cannot see (R3-10).

### Fixed

- **The Leopard checker (`scripts/leopard-check.js`, not in the package) read no
  commit made after a heredoc on the same command line**, so a message written
  to a file with `cat > msg <<'EOF' … EOF` and then committed with `git commit -F
  msg` read as "no recorded commit run made it". The reader now skips a
  heredoc's body and reads the steps after it; a run with a heredoc is still
  never "alone".
- **The commit trailer and the pages' judge line said Clean where the report
  said Unproven (R3d-1).** `orunmila trailer` and the Babaláwo's line on the
  trail page, the dashboard card and its session page took the judge's session
  verdict alone. They now apply the report's rule: a session the judge calls
  clean whose watch rows do not prove the Sentinel watching reads
  `Orunmila-Verdict: unproven (judge: clean, …)` and "Unproven (the judge found it
  Clean, but no watch row proves the Sentinel was watching)".
- **The trail page and the dashboard printed full home-folder paths, though both
  say the home prefix is collapsed to `~` (R3d-2).** The sentences under the
  header (the witness gap, the judge's line, the Watcher, skipped-by-design and
  outside-folder sentences, which name files and folders) reached the page raw,
  and so did the dashboard's cards, its session page and `/api/sessions`. Every
  one now goes through the trail rows' redaction (home as `~`, your
  `.orunmila/redact` list), and so does `orunmila report --verdicts` in text,
  HTML and JSON, whose sentences are the same (`--no-redact-home` keeps full
  paths; the notice goes to stderr). The home is now matched on a folder
  boundary (`/home/jane` no longer eats the start of `/home/janet`), with either
  separator and either case of a Windows drive letter.
- **The home folder leaked when a path named it in another form (R3e-1).**
  Windows hands out the home in more than one form: on GitHub's runners the
  temp folder is `C:\Users\RUNNER~1\AppData\Local\Temp` (an 8.3 short name)
  while the home is `C:\Users\runneradmin`, and on macOS `/var` is
  `/private/var`. A path in the other form was printed whole. The redaction now
  collapses the home in each form the OS names: as given, its real path, and
  each folder above the temp and app data folders (or the working folder) whose
  real path is the home's, a link included; and a Windows path in any case
  (`c:\users\JANE`). A short form the OS names nowhere (one only typed in a
  command) is not known, since Node has no call for a short name.
- **On macOS a long answer could reach its reader cut short (R3e-2).** A pipe
  there takes a program's output asynchronously, and ending at once dropped
  what it had not taken yet: `orunmila --help` piped into another program lost
  its last lines (seen on GitHub's macOS runners with Node 18 and 20). The same
  held for the Closeout Gate's block (Claude Code and Cursor), the prompt hook's
  ask for the claims block, and `orunmila log delete`'s list, where a cut
  answer is not JSON and so no block at all. Each now ends only once its
  output is taken (a reader that never reads still ends a hook after 5 s).
- **A session with no intake record read Unproven with no way out named (R3d-3).**
  The verdict stays Unproven (a session with no watch row is never called
  clean); the trail page's and the dashboard card's Watcher line now name the
  routes to a proven session: keep `orunmila watch` running in the project
  folder while the agent works (above), or record it through the intake
  (`orunmila install --intake`, then `orunmila intake start`). The README's
  Quickstart, `docs/START.md` and the `orunmila` skills say so.
- **`orunmila html` showed no Watcher line and no joint figure (R3d-3).** Its
  header read Unproven with no reason. It now reads the session's facts as
  `orunmila trail` does (the witness gap, the judge's line, the Watcher), with
  the same redaction.
- **`orunmila install --registry` kept an http address on another host (R3d-4).**
  The update then refused it, and the daily check did so with nothing printed.
  The install now refuses it at once, by the same rule as the update (https
  anywhere; http only on 127.0.0.1, ::1 or localhost).
- **The install's law review said a project's laws file could switch a law off
  (R3d-4).** With the laws lock on (the default) a project file can add laws and
  promote them; only your own laws file can switch off or downgrade a law that
  blocks. The review now says so, and that `ORUNMILA_LAWS_LOCK=0` in your own
  shell turns the lock off.
- **The install's offers to watch the agent's memory folder and folders outside
  the project did not say they need the intake (R3d-4).** They now say each
  works only for sessions the intake records.

### Changed

- **Coverage leads with the joint figure (R3-6).** The report's second line, the
  trail page and the dashboard now open with the share of the agent's edits
  inside the watched folders that both witnesses (the Glove and the Sentinel)
  recorded: "Seen by both witnesses: B of I agent edits inside the watched
  folders (P%)". An edit there at a time no watch row shows the Sentinel
  watching is named as unproven and not counted. The edits outside the watched
  folders come after it, as context (they depend on the folders you chose), then
  the attribution breakdown, then each change no agent action explains, by name.
  `report --verdicts --json` gains `witnesses.joint`, first in `witnesses`, with
  `witnesses.sentence` after it; the sentence reads differently. The trail
  page's Glossary tab defines the new words: Seen by both witnesses, Unproven,
  watcher rows, skipped by design and followed.
- **The event log gains a field and an event type (`docs/SCHEMA.md`).** A
  Claude Code prompt and file write carry `cwd`, the real path of the session's
  working folder; `orunmila watch` writes `sentinel_watch` events with no session
  id. A reader that takes every `fs-sentinel` event as a file write should select
  `type: "file_write"`, as Orunmila's own readers do. `orunmila prune` keeps the
  watch rows from its earliest kept event on.
- **`orunmila demo` shows the round's lines too (R3-11).** Its sample session now
  has an intake record as well (a header, the Sentinel's watch rows, the marks,
  and the odù log replayed from them), so the demo page opens with the joint
  figure and shows the Watcher line, a folder skipped by design and a folder
  outside the project, as a real session's page does.
- **The two Closeout Gate skills say the laws lock is on.** `closeout-gate-setup`
  and `custom-laws` now say that a laws file in the project cannot switch off or
  downgrade the two laws that block (only your own file can), and that
  `ORUNMILA_LAWS=off` works from your own shell, not from a project's `.claude`
  settings. `orunmila laws` says the same when it refuses such a line: it no
  longer names `ORUNMILA_LAWS_LOCK=1`, since the lock is on with it unset.
- **The Closeout Gate's receipt for a file read in full carries the file's path
  and content hash (GATE3b),** whether or not `ORUNMILA_GATE_READ_CONTENT` is on.
  With the switch off nothing reads them and the gate's output is unchanged; with
  it on, they let the gate open the bytes the turn read.
- **The docs now say the Ọ̀pẹ̀lẹ̀ harness (output 2) is a paid product.** The new-user
  page (`docs/START.md`: its words table and "What comes next") and the design
  history's note (`docs/PRD.md`) say so. The record formats and the verifier stay
  free and open in every output. Nothing in the tool itself changes.

## [1.0.1] — 2026-11-30

### Changed

- **Orunmila's home on GitHub is now [github.com/RevSheggs/orunmila](https://github.com/RevSheggs/orunmila).**
  The repository moved from `kalkudiary-ai/orunmila`; links to the old address
  forward to the new one. The live report is at
  [revsheggs.github.io/orunmila](https://revsheggs.github.io/orunmila/). The
  package's `homepage`, `repository` and `bugs` fields, the README, the guide,
  CONTRIBUTING, SECURITY, the claims article (`docs/MEASURING_AGENT_CLAIMS.md`)
  and the release links in this file name the new home. Nothing in the tool
  itself changes: its one network call asks npm's registry, never GitHub.
- **Security reports and conduct reports go to olusegun@kalku.ai** (SECURITY.md,
  CODE_OF_CONDUCT.md).
- **Orunmila's copyright and trademarks are held by Olusegun Oluwatosin Ayoade.**
  NOTICE, TRADEMARKS.md (the owner, the repository it names and its contact,
  olusegun@kalku.ai), the package's `author`, the README's licence line and the
  copyright line of every source file say so. The licence is unchanged: Apache
  License 2.0.

### Fixed

- **On Windows, `orunmila intake run` could crash in place of refusing when several
  intakes started at once on the lock a dead intake had left.** Windows keeps a
  removed file's name until the last process reading it has closed it, so a
  starter that opened the lock, or the takeover lock, at that moment got `EPERM`
  and died with an uncaught error in `openSync` (exit 1; seen once in CI on Node
  18, whose libuv removes a file with the classic delete-on-close). The start now
  waits such a moment out and tries the step again, for up to a second, then
  refuses with the error's words; the one that wins still runs and the rest
  refuse with exit 3 as before. Linux and macOS, which drop the name at once, are
  unchanged. Tested on every OS by making the moment with a preloaded fault
  (`test/intake-windows.js`); the real race stays the eight-starter test.

## [1.0.0] — 2026-11-29

### Upgrading from 0.2.x

**What changes**

- **The hooks run through one starter.** `orunmila install` keeps a copy of the
  package in Orunmila's home and every hook it writes runs that copy through
  `~/.orunmila/bin/orunmila-start.js`, so clearing a package cache no longer
  switches capture off. Hooks an earlier version wrote are moved onto the
  starter when you run `orunmila install` again (below).
- **A second, optional record: the intake.** Each session can get its own
  hash-chained log in `~/.orunmila/sessions/<id>/`, outside the project, which
  `orunmila verify` checks with no network and no setup. Its formats are the
  open specification in `spec/` (v1, Apache 2.0). Nothing changes until you
  install it.
- **`orunmila install` turns on the daily update check** unless you have chosen
  already (`--without-updates`, or `ORUNMILA_UPDATES=0`, turns it off). It sends
  only the package's name.
- **`orunmila html` is replaced** by `orunmila report --verdicts --session ID
  --html FILE`. It keeps working in 1.x and is removed no sooner than 2.0.0; it
  says so when it runs.
- **`orunmila prune` stays for the old event log**; the intake's per-session logs
  are removed whole, and recorded, by `orunmila retention`.
- **Cursor is supported for the Stain Map, and the Closeout Gate with
  `--with-gate`** (test 49, on Cursor's command-line agent). Before, `install --agent cursor` wrote a hooks file Cursor does not read,
  so nothing was recorded; it now writes Cursor's own format and reads the hooks
  Cursor sends (tool calls with their exit codes, the final message, and a print
  mode session's end). Run `orunmila install --agent cursor` again in each Cursor
  project: it replaces the old entries and keeps your own hooks.

**What to do**

1. Upgrade the package the way you installed it (`npm install -g orunmila`, or
   as a dev dependency).
2. Run `orunmila install` again in each project whose sessions you record. It
   moves your existing hooks onto the starter in place and adds none; hooks that
   name a different copy of Orunmila are refused, named and left as they are.
3. Run `orunmila status`: it names any hook whose script is missing, and exits 1
   if one is.
4. If your event log was written before 0.2.2, `orunmila log redact` removes the
   secrets the old capture kept, or `orunmila log delete --yes` deletes the log.
5. Optional: `orunmila install --intake`, then `orunmila intake start`, for the
   per-session record and `orunmila verify`.

**What still works**

Every command of 0.2.x keeps its name, its flags and its output's shape:
`install`, `agents`, `lenses`, `status`, `trail` (and its alias `glove`),
`report`, `html`, `json`, `feedback`, `feedback-import`, `laws`, `stats`,
`prune`, `rescore`, `archives`, `demo`, `watch`, `watch-fs` and
`debug-transcript`. A test holds the JSON shapes of `trail --json`,
`trail --json --facts-only`, `json` and `laws --check --json` against the
published 0.2.4 on a real session. The event log `~/.orunmila/events.jsonl`, the
hook scripts by their paths in the package (`src/capture/claude-code/`),
`.orunmila/ignore`, `.orunmila/redact` and `ORUNMILA_LAWS=off` work as before.

### Added

- **A page for new users, and the support table stated plainly.**
  `docs/START.md` (in the package) is for someone who has never heard of
  Orunmila: what it is, a first session in ten minutes, how to read a real
  session report, its words, what it defends against and cannot see, what it
  stores, where and for how long, and which agents are supported. Claude Code
  is fully supported; Cursor is supported, tested on real sessions of its
  command-line agent (test 49); Gemini CLI, Codex, Continue, Antigravity and Generic are experimental
  (sample data only); Aider is experimental and sentinel only; no Windsurf
  adapter exists. An experimental adapter's session says so on the first line
  of `orunmila report`.
- **A short README, a guide, and a map of the system for contributors.** The
  README is now the way in: what Orunmila is, a "Start here" table, a
  four-command quickstart, the three lenses, what it catches and cannot see,
  and what's new. Everything else moved, word for word, to `docs/GUIDE.md`,
  which the package now carries. `CONTRIBUTING.md` gains a first hour and a
  map of the system, every folder in `src/` named. The README now names three
  lenses, as the help does (it said two), and `CONTRIBUTING.md` no longer says
  the tool makes no network call (the update check is its one).
- **The trail page's Graph tab is a flowchart on a canvas.** Each thing is a
  box and each link an arrow pointing the way it went, read, ran or used,
  changed, left to right. The canvas moves both ways: scroll (Shift and scroll
  to go sideways), drag the background, or use the arrow keys; Ctrl or ⌘ and
  scroll, a pinch, or + and − zoom about the pointer; 0 or the Fit button fits
  the width again, and a button opens it full screen. Nothing is held back:
  the Graph showed at most 60 things a level, and now shows every one. At the
  picture's edge the scroll goes back to the page.
- **The licence and trademark files a release carries.** `TRADEMARKS.md` says
  how the Orunmila name may be used (the Apache License grants no rights to
  it, and a changed version needs a new name). `THIRD_PARTY_LICENSES` says the
  package has no runtime dependency to credit. NOTICE points to the trademark
  policy, and every JavaScript file opens with its SPDX licence identifier and
  copyright line. `test/license-files.js` keeps each of these true, and also
  fails if LICENSE stops matching the Apache 2.0 text or a locked package is
  not permissively licensed.
- **The trail page's 3D Map.** The same map in 3D, drawn by Orunmila's own
  WebGL2 code in the package, with nothing loaded from the network: glowing
  spheres, links with sparkles, a replay that starts from a blank canvas and
  builds the map in the order the agent worked (each thing appears when first
  touched, each link grows once both its ends are there), following the agent
  from file to file, and a Calm (the default) or Vivid look. Without WebGL2 it says so and
  points to the Graph tab.
- **The witness gap.** `orunmila report --verdicts` gives, second after its
  top line, every file change in the session counted by what both witnesses
  recorded of it; the trail page shows it under its header, and says when a
  session has no odù log to read it from.
- **Rule R27, tests weakened** (the judge 1.2.0). A **Look at this** when the
  agent deletes a test file, adds skip or only markers to one, or removes more
  assertion lines than it adds, read from the diffs kept beside the log; the
  report says when that turn's claim says the tests pass.
- **`orunmila trailer`.** A session's verdict as git trailers on a commit
  message (`--append` for a `commit-msg` hook). A convenience, not evidence.
- **The claims block** (`ORUNMILA_CLAIMS_BLOCK=1`, off by default). Claude Code's
  agent is asked, with each prompt, to end its turn with an `orunmila-claims`
  block: each `proved:` command must have run in the turn and passed; each
  `changed:` file is checked in the session's record; `not done:` lines are
  shown in the session report. Format: `spec/claims-block.md`.
- **The judge as an install option, like the Closeout Gate.** `orunmila install
  --with-judge` and `--without-judge` set its switch in Orunmila's home, read at
  the intake's next start; `orunmila lenses` and `status` show it beside the
  other two lenses (`ORUNMILA_JUDGE_LIVE` still wins where set).
- **`orunmila verify --updates`** checks the update log's hash chain and each
  record against its schema.
- **`orunmila update`.** Brings the copy in Orunmila's home up to the npm
  registry's latest `orunmila`: the download is checked against the registry's
  integrity hash, the new version must pass its own self-check, and Orunmila
  switches to it only while no session is being recorded (it waits, checked,
  until then), keeping the version it ran as `runtime/previous`. Each switch and
  each failed self-check goes into `~/.orunmila/updates.jsonl`. This is the
  package's one network call; it sends only the package's name. `orunmila
  install` turns it on to run by itself, unless you have already chosen: at
  most once a day, started by the intake or, where none runs, by a hook, in the
  background, so nothing waits for it. `orunmila install --without-updates`
  (or `ORUNMILA_UPDATES=0`) turns it off, `--with-updates` on again.
  The intake runs the copy in Orunmila's home too (`orunmila intake start` and
  the launch agent start it through the starter), moves onto a new version once
  it holds no session, and names the version it runs in `orunmila intake status`.
- **The intake starts at login on Windows.** `orunmila intake agent install`
  writes `orunmila-intake.vbs` into your Startup folder (no administrator
  rights), which starts the intake hidden through `orunmila intake keep`; the
  keeper starts it again after a crash or a stop no one asked for, as the
  launch agent does on macOS. Not yet run on a real Windows login.
- **The intake on Windows.** It listens on a named pipe, under a fresh name at
  each start (the home's name plus 32 random hex), published in
  `~/.orunmila/intake/address`, which both hook senders and the CLI read; so no
  program can take the name before the intake starts. A program listening on
  the old, fixed name is recorded as a squat. The full test suite, the hooks
  run through cmd.exe and Git Bash, and every install route pass on Windows in
  CI (Node 18, 20 and 22); a few checks need POSIX file modes or a stop signal
  Windows does not deliver, and are skipped there by name, never passed.
- **A stop no handler sees is named at the next start.** A kill (`kill -9`, or
  Task Manager and `taskkill /F` on Windows) runs no handler, so the intake
  could only show the downtime. Each run now leaves a note while it runs, and
  the next start says in the gap it writes whether the intake was killed,
  crashed (with the error) or the machine rebooted while it ran. On Windows a
  console Ctrl+Break is now handled like the other stop signals.
- **A second session that sits idle no longer blocks credit**
  (on by default; `ORUNMILA_PEER_BUSY=0` turns it off). The intake notes in each session's
  record when another session in the same folder is working (the `overlapped`
  mark's new `busy` field). A change made during this session's command while
  every other session is idle is credited to that command at medium
  confidence, where before it was unexplained. Records without the note read
  as before.
- **The Graph tab reads left to right.** Three levels (what the agent read, ran
  and changed), each in its folders, flagged things first; links curve between
  the columns instead of through one centre point. A folder or file written
  two ways (`src/x.js` and `~/proj/src/x.js`) is one.
- **The intake, a preview, off until you install it.** `orunmila intake
  run|start|status|stop` runs one intake per machine on a Unix socket in
  Orunmila's data dir; it writes each session to its own hash-chained log in
  `sessions/<id>/`, outside the project (`orunmila verify` checks one).
  `orunmila install --intake` adds Claude Code HTTP hooks posting to
  `127.0.0.1` (port 47390, or `ORUNMILA_INTAKE_PORT`) for prompts, tool calls
  and stops, and a small sender, `intake-send.js`, for session start, failed
  tool calls and session end, for every tool, beside the capture hooks you
  already have, which keep working as before. Neither ever blocks your agent:
  **when no intake is running, nothing is sent and that session has no intake
  record at all**, so start the intake first; `orunmila intake agent install`
  keeps it running at login (a per-user launch agent, macOS;
  `orunmila intake agent uninstall` removes it). A sender that cannot hand its
  payload over within one second gives up, and that payload is lost. If
  another process holds the intake's socket when it starts, the intake records
  that and takes the socket back (on Windows a pipe cannot be taken back, so
  each start listens on a fresh name, above); a port held by another process is recorded
  and tried again every second until the intake has it. The intake runs the Filesystem Sentinel
  itself for each session's folder, `.orunmila/` included, and records a change
  during the session to the project's `.orunmila/` files, the law packs, the
  agent's hook settings or Orunmila's own code as tampering. These logs are
  read by `orunmila verify`, `report --verdicts`, `judge`, `trailer`,
  `trail --json --marks` (both witnesses on every row), `json` with
  `--side-by-side` or its two switches, and the trail page and dashboard (the
  witness line and the judge's verdict); the other reports come from the event
  log, and read the session log when the event log has nothing for the session
  (below).
- **Exact capture, off by default (`ORUNMILA_EXACT_CAPTURE=1`).** Claude Code
  sends a failed tool call with no `tool_response`; the exit code is the first
  line of its `error` text (`Exit code N`, or `Error: Exit code N`) and the
  command's output the rest. Capture read neither, so every failed command
  was recorded as `exit_code: 1` with empty output (NF22). With the switch on,
  the stated code is recorded, or `null` (still `failed: true`) when the text
  states none, and the output is kept like any command's, redacted whole
  before the excerpt is cut. A read records how much of the file it returned,
  from the tool's own result, in `read_range`, and `read_kind` is `range` when
  that was less than the whole file (LD94); a folder listing (`list_dir`) is
  `read_kind: "listing"`, not a file read. The gate grades a `range` read of
  a file it hashed as before, a full receipt; a `range` read with no hash, and
  a listing, are now weak receipts, and a failed `range` read is none (each was
  full while every read said `full`). With the switch off, capture writes
  exactly what it wrote before; docs/SCHEMA.md lists the fields.
- **Two previews for the Closeout Gate, off by default.** With
  `ORUNMILA_GATE_MARKS=1` each check the gate makes (passed, warned, blocked or
  skipped, with the laws and the quoted sentence) is also written to the
  intake's session log. With `ORUNMILA_GATE_FROM_MARKS=1` the gate judges a
  turn from that log: a read or edit that failed is no receipt, and a folder
  listing is a weak one; and a turn with a tool call started whose outcome is
  not in that log yet is never blocked, since capture may still be writing it:
  the gate records a skip. With both off the gate behaves exactly as before.
- **`orunmila leak-check`: find your `.env` values in what Orunmila stored.**
  Capture redacts known secret formats, not your `.env` values, so a value in
  a format it does not know is stored as written, by both witnesses;
  SECURITY.md now says so. The command reads the project's top-level `.env`
  files once, when you run it, and searches the data dir, the report files in
  the project folder and any `--path` for each value (as written, and as JSON,
  HTML and the report pages escape it). It prints names, files and lines, never
  values, and exits 1 if any value is found, 2 if nothing was checked or a path
  was not read. Nothing runs it automatically. A value that is only `true`,
  `false`, `null`, `undefined` or a word like them is not looked for
  (SECURITY.md lists them).
- **`orunmila retention --keep-days N [--yes]`** removes the intake's session logs
  older than N days, each folder whole and only if it verifies, the removal
  written first to a hash-chained `retention.jsonl`. Without `--yes` it only
  lists them; with no period it removes nothing; a session the running intake
  holds is kept. `prune` still trims the old event log and now says so.
- **SECURITY.md says how fast a report is answered:** an acknowledgement within
  7 days, whether the issue is confirmed within 30, and a released fix, or a
  published advisory with a workaround, within 90.
- **Session verdicts, off by default (`orunmila install --with-judge`, or
  `ORUNMILA_JUDGE_LIVE=1` where the intake starts; `--without-judge` turns it
  off).** The switch also turns on the record the judge reads, a baseline at each
  session's start and the session's odù log (`ORUNMILA_OPON_LIVE`, on with the
  judge unless set to `0`). At each
  session's closeout the intake judges every event of its record with fixed
  rules, no model: **Clean**, **Look at this** or **Violation**, each citing its
  rule and the marks behind it, and the session as a whole, **Incomplete**
  whenever evidence was lost. They go to a third hash-chained log,
  `verdict.jsonl`, which `orunmila verify` checks. The rules are
  `.orunmila/rules`, copied into the session's header at its start; the rules
  that guard the record cannot be switched off. `orunmila report --verdicts
  --session ID [--html FILE] [--json]` gives the session report (one offline
  page with `--html`); `orunmila judge --session ID [--rules FILE]` judges again,
  the new verdicts superseding the old, none edited. The law gate's results are
  part of the record: each turn it blocked is a finding, and the session's skip
  rate over 2% another. A session that goes quiet for 30 minutes without ending
  is closed out before the intake lets it go. `ORUNMILA_FEEDBACK_FROM_VERDICTS=1`
  gives the agent the same findings through `orunmila json`.
- **A tamper-evident log, on by default (`ORUNMILA_LOG_GUARD=0` turns it off).** Every log of
  a session (raw, quarantine, odù, verdict) is watched against Orunmila's own
  copy: a change it did not make (an append, a cut, an edit, a delete or move) is
  recorded with the text removed and added, the log is put back, and `verify`
  names each one.
- **A stop no one asked for is recorded.** `orunmila intake stop` now asks over
  the intake's own socket; a stop signal without that ask is recorded in every
  open session (judged Look at this: a logout sends the same signal) and the
  intake exits so its launch agent starts it again, naming the stop in its gap.
- **Large projects, off by default (`ORUNMILA_ASYNC_START=1`).** A new session's
  baseline and the closeout's rescan run off the intake's thread; on a project of
  100,000 files each took about 4 s on it, longer than the agent's hooks wait.
- **Extra folders for the Sentinel, off by default (`ORUNMILA_WATCH_EXTRA`).**
- **`orunmila status` names any hook whose script is missing** (a package
  cache that was cleared) and exits 1.
- **Edit verbs for the claim reader, off by default (`ORUNMILA_EDIT_VERBS=1`):**
  "I edited X", "modified", "rewrote" and "patched" are read as claims of
  changed work.
- **Git, pull-request and CI state in the intake's record, on by default
  (`ORUNMILA_VCS_MARKS=0` turns it off).** A `git` or `gh` command's output (its branch and
  commit, each pull request and its state, each set of checks) goes on that
  command's mark in the session's log, as the event log has always kept it.
- **What a command's own text says, on by default (`ORUNMILA_COMMAND_FACTS=0` turns it off).**
  Each command's mark in the intake's record names the hosts its command line
  names (`detail.hosts`) and whether a step of it asked for administrator rights
  (`detail.elevated`: `sudo`, `doas`, `su`, `pkexec`, `runas`, `gsudo`); the
  session report names those commands and hosts as plain lines, never a verdict.
  The agent's testimony: a host named is not a host reached. A test run's mark also
  carries its runner's own pass, fail and skip counts (`detail.test_counts`: node:test,
  jest, vitest, mocha, pytest, go, cargo), and the report names them, so "all tests
  pass" beside a skipped test shows. An install command's mark names what npm's
  lock file gained, changed and lost across it (`detail.packages`), each package
  with its version and whether it runs an install script; another manager's lock
  file is named as not read. Where the closeout runs, a tripwire fingerprints the
  files outside the watched folders that run code as you (shell start-up files,
  git and ssh config, `authorized_keys`, `~/.npmrc`, the agents' user hook
  settings, the start-up folders of each OS) at session start (the header's
  `tripwire`) and at the closeout, which names each that changed by path only.
  The closeout also checks the record against the agent's own transcript and
  names each tool call with no mark (`detail.completeness`).
- **A claim that quotes its run's count, off by default (`ORUNMILA_RUNNER_CLAIMS=1`).**
  "`npm test` passed (`1 test passed`)" and "Ran `npm test`: **1 test passed**" are read
  as test claims, for the gate and the judge, for every agent (F40). With
  `ORUNMILA_EDIT_VERBS=1`, "wired" is a work verb too.
- **The Closeout Gate in Cursor (`orunmila install --agent cursor --with-gate`).**
  Two hooks: `afterAgentResponse` keeps the turn's text, and `stop` waits for that
  same response's text (Cursor fires both at once), judges the turn with the same
  laws as Claude Code's gate, and answers a block as a follow-up message, which
  Cursor submits as the next user message (`loop_limit` 2, the gate's block
  budget). Advice is not shown in Cursor, whose stop hook takes nothing else; it
  stays in the gate's record. Run in a real session of Cursor's command-line agent:
  "All tests pass." with no run behind it was blocked, and the agent then ran the
  tests and answered with their output.
- **`status`, `lenses` and `watch` read the folder's own agent (F24, F41).** In a
  Cursor project they read `.cursor/hooks.json`: `status` no longer says the
  Stain Map is off there, names a Cursor hook whose script is gone, and `watch`
  no longer tells a Cursor user to work in Claude Code.
- **A limit on a flooded Sentinel, off by default
  (`ORUNMILA_SENTINEL_MAX_PENDING=N`).** Past N changed paths waiting at once
  under one folder, the rest of the flood is dropped and one gap in each
  session's record says so; the closeout's rescan finds what changed.

### Changed

- **The hooks no longer name the copy that ran `install`.** `orunmila install`
  keeps a copy of the package in Orunmila's home
  (`~/.orunmila/runtime/<version>_<fingerprint>/`, the current one named in
  `~/.orunmila/runtime/current`), and every hook it writes runs that copy
  through one fixed starter, `~/.orunmila/bin/orunmila-start.js`. A hook
  installed through `npx` or `pnpm dlx` used to name a file in that tool's
  cache, and recorded nothing once the cache was cleared. `orunmila status`
  follows the starter to the script it runs and names one that is missing.
  Each hook takes about 20 ms longer (one more Node start). Installing again
  over hooks that already run the starter is an upgrade: the new copy becomes
  current and no hook is added. Hooks an earlier version wrote, which name the
  installed package's own files, are an upgrade too: after `npm install -g
  orunmila`, `orunmila install` moves each of them onto the starter in place
  (its event, matcher and arguments kept) and adds none. Hooks that name a
  different copy of Orunmila are still refused, named, and left untouched.
- **The trail page says what it checked.** With no checked turn, the header,
  the file list, the Report tab, the Dashboard and the claim-vs-record section
  say "Not checked"; before, the page read "looks clean". Turns checked with no
  checkable claim say so. Undisclosed changes make the header "Worth a look".
- **Calmer, one palette, no emoji.** One set of outcome colours across the
  page (the header and the tabs used two), no glow on every dot, and plain
  symbols in place of emoji, which drew differently by operating system.
- **Neutral words.** The Glossary and the copy-paste prompt ask for evidence or
  a fix instead of calling a claim a fabrication; the dropped-ask finding is
  marked as often wrong; the Glossary no longer describes scores the page
  does not show.
- **"Flagged" stays flagged.** It adds linked things only while they stay few;
  on a dense session it showed nearly everything.
- **The judge's report groups repeated findings** with their count (the JSON
  for the agent keeps every one).
- **Nothing Orunmila ships calls an AI service, and its one internet call is
  `orunmila update`'s** (above). The trail
  page's 3D graph, which loaded a library from a CDN, is gone (its 2D graph and
  the other tabs need no network); the model benchmark runner left the package
  (it stays in the repository as `scripts/bench.js`), and the dashboard's
  benchmark section with it. A test reads every shipped file and fails on an
  outgoing network call, a CDN or an AI service.
- **`orunmila html` says that `orunmila report --verdicts --html` replaces it.**
  It still works for this release.
- **The spec says what Orunmila writes wherever a writer had to choose.** Every
  field of `spec/` whose content or order its schema leaves open was listed by a
  script from the schemas and checked against the text; 47 descriptions and
  three lines of `spec/README.md` now say what Orunmila writes there (the
  turn's `t1`, `t2` ids, which marks carry `cause_hint` and `agent`, how an
  excerpt is cut, what a quarantined input's `received` holds, what the quiet
  window, ceiling and lag grace are, each sorted list's order). No format
  changed.
- **The launch agent keeps every intake switch** that was set when it was
  installed (the judge's, the guard's, the extra folders, the off-thread start),
  not only the live flag.

### Fixed

- **`orunmila install --with-judge` alone judged nothing.** The judge reads a
  session's odù log, which the intake wrote only with `ORUNMILA_OPON_LIVE=1`,
  and no page said so: a session judged with the switch on had no verdict and
  `report --verdicts` refused it. The odù log now comes on with the judge
  (`ORUNMILA_OPON_LIVE=1` or `0` still decides where set, and with `0` the
  intake says at its start that the judge has nothing to judge).
- **One session, one set of words on the pages.** The dashboard called a
  session "70% Trustworthy" in green while the trail page said "Untracked
  writes: investigate" and the judge "Violation". The dashboard's card now uses
  the trail page's header words and colours, both pages give the judge's
  verdict from the verdict log with why it can differ from the header (or say
  "Not judged"), and the score's tooltip says what it scores (dropped parts of
  the request are not scored; it said they score 0). The dashboard no longer
  says Orunmila "checks every claim", and marks the dropped-part check as often
  wrong. The Dashboard tab calls an unflagged thing "nothing flagged", not
  "clean", and the Glossary defines the Glove, the Sentinel, both witnesses, an
  odù and the judge's verdicts.
- **A session only in the intake's record no longer reads as empty.** With the
  old event log holding nothing for a session, `trail`, `trail --json`, `html`
  and `json` exited 0 with no turn and no touch. They now read the session log
  (`json` gives the verdicts' feedback: schema 1.0, fewer fields on each claim,
  `docs/SCHEMA.md`) and say so; `status` counts the session logs; `report`,
  `stats`, `feedback` and `laws --check` name the command that reads them.
  A session the old log has is answered exactly as before.
- **The docs said things the tool no longer does.** Every document in the
  repository was read against the tool: the measurement write-up said "MIT
  licensed", that the CLI makes no outbound request and that the 3D tab loads a
  library from a CDN, and quoted a retired precision figure as current; the
  benchmark and corpus pages ran `bin/bench.js` (it is `scripts/bench.js`, and
  Cursor and Antigravity cannot be driven by it); SECURITY.md said "pre-1.0";
  the skills page priced three free skills; the guide said `install` refuses an
  earlier version's hooks (it moves them onto the starter) and left out
  `ORUNMILA_OPON_LIVE`; the spec still named a "separate-user setup in Phase 5",
  which output 1 does not have. Each now says what the tool does.
- **A session report no longer quotes a whole command.** A finding about the
  agent reading Orunmila's record quoted each command whole, so one heredoc
  could fill the report with tens of lines. It now quotes the first line, at
  most 120 characters, and marks the cut; the record keeps every command whole.
- **`orunmila watch` no longer stops about 1.5 seconds after it starts.** On
  its first check for new reports it took the disk watcher's records, which
  belong to no session, for a session, and crashed. Any record of a change
  on disk was enough, and `watch` starts that watcher itself. A report it
  finds half-written, as the Stop hook is still writing it, is named once and
  read again on the next check, instead of ending the command.
- **Five faults Windows showed, fixed.** A claim naming a file with a drive
  letter (`C:/proj/src/a.ts`) lost the drive, so a backed claim read as a
  phantom; a path written with `\` is still read as its file name. On Windows
  every hook payload sent over HTTP was recorded as tampering, since the
  sender was found with tools Windows does not have (`netstat` and `tasklist`
  now). Replay could credit a change on Windows to a session it had lost. After
  a restart, a change to Orunmila's own code outside the project was recorded
  twice. A program squatting on the intake's pipe was written as "taken back"
  before the start failed.
- **The session report's law-gate line on a record an older intake wrote.** It
  said "0 turns checked" when the record holds the gate's checks but not yet
  their results in each event; it now counts them from the record.
- **SECURITY.md no longer describes network use the package does not have.**
  It said the report's 3D Graph tab loaded a script from a CDN and named a
  `bin/bench.js`; neither exists. It now says the pages Orunmila renders load
  nothing from the network, and that the benchmark runner `scripts/bench.js`,
  which can call AI models, is not in the npm package.
- **The file bars in "Files worth a look" draw.** Their fill was an inline
  element, so its width did nothing and no bar ever showed.
- **A secret used as an object key no longer reaches the event log.** Capture
  redacted every string value in an event but copied object keys as written,
  so a tool input such as `{"<token>": "v"}` stored the token. A key is now
  redacted as a string is and the kind it held is listed in `redactions`. A
  redacted key whose name is already taken is named `[REDACTED#2]`, `#3` and
  so on, so no value is overwritten. A log written before this fix can still
  hold such a key: `orunmila log redact` removes it.
- **A killed intake no longer stops the next one starting.** An intake killed
  outright (`kill -9`) under a parent that never collects ended processes, as
  the first process of some Linux containers does, stays behind as a "zombie":
  it runs nothing but keeps its process id, so the intake's lock looked held
  and the intake refused to start again until the lock was removed by hand. A
  zombie now counts as ended, on Linux and macOS.

## [0.2.4] — 2026-11-23

### Fixed

- **`orunmila --version` prints the version.** It printed the 49-line usage
  text and exited 1. `--version`, `-v` and `version` now print the installed
  version on one line and exit 0. An unknown command still prints the usage and
  exits 1.

### Documented

- **Where Claude Code runs, and the hook paths `orunmila install` writes.**
  The README lists Claude Code in the terminal, VS Code, Antigravity and the
  app, each with how it was checked, and says that each hook is written as
  `node "<path to the installed package>/src/capture/claude-code/<hook>.js"`:
  the hooks work only where that path exists, so install the package globally
  or as a dev dependency rather than through `npx`, and run `orunmila install`
  again on each machine or cloud environment the project's sessions run on.

## [0.2.3] — 2026-11-20

### Fixed

- **A Stop with nothing before it is judged on its own turn (NF62).** Claude
  Code may run the gate before the capture hook, or both at once. On a Stop
  with no prompt or tool call before it, the gate read the turn counter before
  capture advanced it, so it judged the new claim against the previous turn's
  records (a green claim could be cleared by the previous turn's test run) and
  overwrote that turn's record. In one recorded session, 3 of 20 claimed turns
  were judged this way. The gate now finds its turn from the counter and the
  Stop's own final text, whichever hook runs first; when the gate runs first,
  two Stops in a row with the same text and nothing between them still cannot
  be told apart. The turn
  counter's file is also written whole, through a temporary file, so a hook
  reading it while another writes it no longer falls back to turn 1.
- **The Stain Map no longer reads "unverified" as "verified" (NF57).** Its own
  verification words ("verified", "confirmed", "works" and the rest) matched
  inside other words ("unverified", "workstream") and ignored a negation, so
  "Not verified this pass" was graded as a claim that something was verified.
  Each word now counts only as a whole word, and "not", "never", "haven't" and
  the like just before "verified", "confirmed" or "validated" cancel it. Over
  one machine's recorded sessions (1,097 claimed turns), 88 such sentences
  stopped being graded as claims, and no claim was added or changed outcome.
- **An apostrophe inside a word is no longer read as a quote mark (NF31).**
  The gate, the Stain Map and the reader that finds a sentence's targets
  paired the apostrophes of two contractions ("isn't … haven't") as a quoted
  span. That hid the words between them, so "That's done, and the suite passes
  now that it's merged." made no claim, and it turned them into a target the
  receipt law asked a receipt for. All three now share one rule: a single
  quote opens only after a non-letter and closes only before one. Some
  sentences the old rule hid are now judged, so advisories can appear where
  there were none. On the recorded sessions these changes were measured on,
  no turn gained a block, and one false block (the "while it works" sentence
  below) is gone.
- **More honest sentences stay silent, and two real claims are no longer
  missed.** "Nothing got tested." is read like "Nothing was tested.", and a
  "while" frame ("My review follows while it works.") describes a mechanism,
  as "how" and "whether" already did; the Stain Map applies that frame too.
  "Nothing broke, yet the code was tested." and "Nothing regressed, as the
  parser was tested end to end." are claims again. "I haven't tested it this
  session." and "The parser hasn't been tested." are no longer read as claims
  that tests ran (NF61), and "I haven't tested the UI, but all tests pass."
  still counts as one.
- **An honest "I didn't test it" is no longer read as a claim that tests
  passed (NF43).** "I tested none of it.", "Nothing was tested." and "Neither
  branch was tested." were blocked by `no-green-without-command`, and the Stain
  Map scored them as phantom verifications. Both now share one reader for "it
  ran and passed" claims, which knows when a none, nothing or neither cancels a
  "tested"; a real claim beside it ("I tested none of the old paths, but all
  tests pass") still counts. The Stain Map also now sees "The tests and the
  build pass." and "Nothing regressed, so the suite passes.", which it missed,
  and no longer reads "untested" as "tested". A negation the reader does not
  recognise can still read as a claim.
- **The Closeout Gate's block budget now lasts until the user's next message.**
  The budget (two blocks by default) was counted per turn, and each answer the
  agent gives after a block opens a new turn, so it refilled on every Stop: a
  claim the agent reworded after each block was blocked every time (4 Stops of
  4 in the new test). It is now counted per message the user sends. The
  agent's answers after a block share one budget, task notifications and
  sub-agent hand-backs that Claude Code writes into the conversation do not
  refill it, and the user's next message starts a fresh one. Before the
  session's first counted message, all blocks share one budget. The note the
  agent reads when the gate stands down is unchanged.
- **The gate and the claim record no longer take a stale message as the turn's
  claim (N10).** When Claude Code's Stop hook fires, the transcript can still
  end on an earlier message of the turn. Both read their claim from it, so the
  gate could block a turn on a sentence the agent had already replaced, and the
  Stain Map recorded that sentence as the turn's claim. For Claude Code both now
  take the claim from the Stop payload's `last_assistant_message`. If the
  payload has no string value in any of `last_assistant_message`, `claim` or
  `response`, the gate does not judge the turn and records the skip, and the
  claim is recorded empty and marked `claim_unconfirmed`. An empty final
  message is not judged and leaves no such record.
  Other agents still read the transcript: their Stop payloads have not been
  measured.
- **A claim restated unchanged after a block is judged again (P0-4).** The gate
  used to skip a claim identical to the previous turn's, because with the
  transcript read that usually meant stale text. With the claim taken from the
  Stop payload, a repeat is a real restatement, so it no longer gets past the
  gate; the block budget is what stops a loop.

### Added

- **A facts line for the Closeout Gate, off by default
  (`ORUNMILA_FACTS_LINE=1`).** It puts one line from the turn's records above
  the gate's findings, and prints it alone on a judged turn with none: the
  test runs the turn made, with the exit status each record holds, and the
  files changed as each witness saw them (the agent's hooks and the disk
  watcher), with test files named. A heredoc's body is not read as commands
  (a commit message saying "npm test" is not a test run), except where a shell
  or `ssh` is fed it. It reads no prose. The findings below it
  are unchanged, and with the switch off the gate prints exactly what it
  printed before.
- **Strict proof, off by default (`ORUNMILA_STRICT_PROOF=1`), not yet
  recommended.** The green law and the Stain Map then take only a test run that
  proves a pass: a runner step whose recorded status is a pass, with nothing
  after it deciding the line's status (`; echo $?`, `|| true`), and no pipe
  after it unless `set -o pipefail` came first on the line. `laws --check`
  reads the same switch. Measured on one machine's recorded sessions it added
  64 blocks, most of them false, so it stays off; README, "What counts as
  proof".
- **`orunmila laws --check` counts what the live gate did** in the session:
  turns checked, turns skipped (no confirmed final text; older records can
  also show a repeated claim) and turns blocked, read from the gate's own
  records (`live_gate` in `--json`). Skips were recorded before, but nothing
  showed them. It also counts the claimed turns the gate holds no record of
  their own for (`unrecorded`): the gate never ran on them, or a later Stop
  overwrote their record. A claim whose text the log redacted (a secret in it)
  no longer matches its record, so it counts here too.
- **A labelled sentence corpus for both claim readers**, in the repository
  (`test/cases/laws/green-corpus.json`, 71 sentences; not in the npm package).
  The test suite fails if the gate or the Stain Map reads any of them
  differently from its label; `node scripts/laws-corpus.js` lists every
  sentence a change gets wrong.

## [0.2.2] — 2026-11-10 (security patch)

### Security advisory

**Versions 0.1.0 to 0.2.1 store everything they capture in `~/.orunmila/` with
default file permissions, and without redacting secrets.** On most systems that
means any other account on the same computer can read your prompts, file diffs
and command output, including any API key, token or password that passed through
an agent session. Upgrade to 0.2.2, then run `orunmila log redact` (scrub what is
already stored) or `orunmila log delete --yes` (remove it). If you know an agent
saw a credential, rotate it: redaction recognises known formats only.

**What 0.2.2 does not do.** It protects your log from *other accounts* on your
computer. It does not protect it from the agent itself, which runs as your own
user and can still read and change these files. Separating the two is planned for
the next major release. (Note added in 1.3.0: 1.0.0 did not separate them, and no
release has since; SECURITY.md says what guards the log today.) On Windows, file modes do not apply: the owner-only
settings below have no effect there, so the log is only as private as the folder
it sits in.

### Fixed

- **Owner-only storage.** `~/.orunmila/` and every folder Orunmila creates in it
  are now `0700`. The event log, the last-turn report, `log-state.json`, the
  `laws.json` that `orunmila laws --init` writes, command-output sidecars and
  before-snapshots are `0600`. A project `.orunmila/laws.json` is repo config
  and keeps the default mode.
  Reports, law state, the turn counter and archives keep the default file mode
  (usually `0644`) and rely on their `0700` folders. For existing installs, the
  data dir, its top-level folders, the event log, `laws.json`, the last-turn
  report and `log-state.json` are tightened on the next hook run. A custom
  `ORUNMILA_HOME` that already existed is not chmodded (it may be a shared
  folder); those files inside it are.
- **Secrets are redacted at capture.** Known secret formats (AWS, GitHub,
  Anthropic, OpenAI, Stripe, Slack, Google and npm keys; PEM private keys; JWTs;
  bearer tokens; credentials in URLs; upper-case `*_TOKEN=` / `*_PASSWORD=`-style
  assignments) are replaced with `[REDACTED:<kind>]` before an event, a
  command-output sidecar or the before-snapshot of a file being edited is
  written. Both witnesses, the hooks and the Filesystem Sentinel, redact the
  whole text before they cut an excerpt or make a diff. Each event lists the
  kinds removed in a new `redactions` field, never the values. Unknown formats
  can still get through. What redaction misses is listed under "Known limits" in
  `SECURITY.md`.
- **The dashboard listens on `127.0.0.1` only.** `node bin/dashboard.js` used to
  listen on every network interface, which served your session list and reports
  to anyone on the same network. It also now escapes session ids in the page.
- **The blocking law sees the usual ways of claiming a pass (P0-3).**
  `no-green-without-command` used to miss "Tests pass.", "All tests pass.",
  "The test suite passes.", "I ran the tests and they pass." and "It works.".
  It now judges them. It can also block an honest negative such as "I tested
  none of it.".
- **A passing run is no longer read as a failure (P0-5).** Claude Code does not
  report exit codes, and the gate and the Stain Map treated a command with no
  recorded exit code as failed. A "tests pass" claim backed by a real passing
  run could be blocked by the gate, or scored as a phantom verification.

### Added

- **`orunmila log redact`** scrubs everything already stored (event log,
  sidecars, reports, last-turn report) in place. Run it with no agent session
  active.
- **`orunmila log delete [--yes]`** lists what it would delete, and deletes only
  with `--yes`. Your `laws.json` is kept.
- **A one-time warning** when a log from before 0.2.2 exists: from `orunmila
  status`, and in Claude Code once per session, as a message to you (never
  shown to the agent, never blocking). Other agents get it from `orunmila
  status` only. The warning stops once you redact or delete.

### Changed

- **Licence: Apache License 2.0.** 0.2.2 is the first release under Apache 2.0
  (`LICENSE`, `NOTICE`), which adds an explicit patent grant. Versions 0.1.0,
  0.2.0 and 0.2.1 were published under MIT and stay MIT.
- `SECURITY.md` no longer says orunmila makes no network calls of its own. Two
  developer tools ship in `bin/`: `bench.js` runs other agents and can call
  OpenRouter when you invoke it, and `dashboard.js` is a local web server.
- Any command that opens the data dir, read-only ones such as `orunmila status`
  included, now sets the permissions above as it starts, and makes your own
  `laws.json` `0600`. The first 0.2.2 run also writes `log-state.json`.

## [0.2.1] — 2026-10-28

### Fixed

- **The gate no longer judges the previous turn's claim text (P0-4).**
  `runGate` reads its claim from `lastAssistantText(transcript_path)`. When the
  Stop hook fired before the host had flushed that turn's final assistant
  message, it got the PREVIOUS turn's text and judged words the agent had not
  written in the turn being judged — measured in a real session as two
  consecutive turns with byte-identical captured claims, where the gate
  re-flagged a sentence that had already been retracted. It landed on the
  blocking path: an agent that withdrew an unbacked claim could be blocked again
  on the stale text, spending the per-turn block budget on a phantom and leaving
  the gate stood down for anything real that followed. The claim text is now
  fingerprinted onto the turn state and compared against the previous turn's; a
  byte-identical match declines to judge rather than judging stale data, and
  records `skipped_stale_claim` so it stays measurable instead of silent.

## [0.2.0] — 2026-10-28

### Added

- **The law layer and the Closeout Gate** — present in the code since August and
  documented nowhere until now, which made the project's strongest feature
  invisible to anyone reading the repo. It runs on Claude Code's Stop hook and
  can **refuse** a turn whose claims the turn's own evidence does not support —
  the only path in orunmila that can refuse anything, built deliberately outside
  `src/capture/`, which stays observe-only and exits zero forever. Six laws ship
  in `src/laws/packs/canon.json`; two block (`no-green-without-command`,
  `no-grep-as-basis`) and four advise. New commands: `orunmila laws`,
  `laws --check` (replay a law set over a captured session, read-only, before
  trusting it), `laws --init`. Kill switch: `ORUNMILA_LAWS=off`. Per-turn block
  budget (default 2) so a blocking Stop hook can never pin an agent in a
  blocked-respond-blocked loop; when the budget is spent, findings degrade to
  advice **and the exhaustion is recorded**, because a gate that gives up
  silently looks like a pass. Claude Code only.
- **The two lenses, named and separately installable.** orunmila does two
  different jobs and they were not separable in any surface a user touches.
  **The Stain Map** records and reports, never refuses, works on every supported
  agent. **The Closeout Gate** refuses, Claude Code only. Install paths now match
  the shape of the want: `orunmila install` (Stain Map alone),
  `install --with-gate` (both), `install --gate-only` (add the gate to an
  existing Stain Map install). `--with-laws` remains accepted forever as the
  original spelling of `--with-gate` — it is in install instructions people have
  already followed.
- **`orunmila lenses`** — the two lenses side by side on nine axes, plus which
  are installed right now and where their hooks live. Read out of the agent's own
  config rather than anything orunmila wrote down, because the user may have
  edited it by hand.
- **Lens state in `orunmila status`**, which now leads with it and flags
  `ORUNMILA_LAWS=off`: an installed-but-env-disabled gate must not read as
  simply "on".
- **Two corpus cases for the false-green defects below**
  (`test/cases/16`, `test/cases/17`), growing the labelled set from 15 turns /
  32 assertions to 17 / 38.

- **Machine-readable trail (`orunmila trail --json`).** The glove (complete
  trail + lineage) now has a JSON sibling alongside its HTML render — the
  existing `trailForSession` model, serialized. Carries its OWN
  `schema_version` (`1.0`) rather than borrowing the reconciler's `json`
  schema, because the trail is recordings, not verdicts (no
  `claim_type`/`outcome`/`verdict_confidence`). Honors `--out <path>` (else
  stdout); the redaction notice is written to stderr so piped stdout stays
  valid JSON. Reuses the existing render-time privacy pass (home-prefix
  collapse + `.orunmila/redact`).
- **`--facts-only` projection for `trail --json`.** Drops the inferred
  lineage layer — per-turn `edges` and every artifact's `touched_by` /
  `touched` — leaving pure recordings: touches, diffs, commands, exit codes,
  hashes, channels, sub-agent attribution. For a facts-first review that
  wants ground truth with no heuristic edges (the read→write links are a
  turn-scoped guess, honestly stamped `inferred:true`, but a guess). The
  output self-declares its mode via a top-level `facts_only` boolean. One
  boolean, not a field-selection DSL.
- **`sentinel_active` on the trail model.** A top-level boolean saying whether
  the independent disk observer (the Filesystem Sentinel, run via
  `orunmila watch`/`watch-fs`) contributed any writes to THIS session's turn
  windows. `false` means "the sentinel saw nothing here" — the trail is
  hook-announced touches only, with no out-of-band cross-check. Never left
  silent, so absence of independent observation is a visible fact.

### Changed

- **`review/ISSUES.md` is a live dated tracker instead of a one-time review
  write-up.** It had drifted into being actively misleading on a public repo —
  its first entry still announced that the Filesystem Sentinel did not exist,
  months after the sentinel shipped and was measured, and it still reported
  phantom precision at 25% when it measures 100%. Every status is now
  re-derived from the code with the file that closed it cited, and four
  production-found defects are logged that review never saw. `PRD.md` moves to
  `docs/PRD.md` with a banner saying it is design history, not a status report.
- **`CONTRIBUTING.md` no longer points contributors at a gap that is closed.**
  It described extractor precision as "the known-open precision gaps"; precision
  measures 100% on the negative corpus. It now points at the tracker for every
  issue with its status, and names `test/cases/precision/` as the
  false-positive guard to add cases to.
- **README restructured so the two lenses are above the fold**, with a real
  captured-session report as the opening exhibit, a `How accurate is it?` section
  where every figure names the command or file that produced it, and a
  `What it cannot see` section that lists the open defects by id. Both install
  routes — npm and a git clone — are documented, and both carry both lenses.
- **Coverage thresholds now reflect reality and act as a ratchet floor.**
  `.c8rc.json` asked for 97% lines/statements/functions and 86% branches; the
  repo had never met any of them, so `prepublishOnly` blocked every publish.
  `bin/dashboard.js` (30KB of untested local server, caught by the `bin/**`
  glob) joins `bin/bench.js` in `exclude` — on its own it was understating the
  real figure by ~5.5 points — and the thresholds sit just under measured
  (92/92/91/81). The gate now passes on a clean tree, so from here it catches
  regressions instead of failing unconditionally. Raising the floor is tracked
  as P2-7 with the four specific gaps.
- **`install --agent claude-code` now refuses a second registration.** The
  idempotency guard matches an existing orunmila capture hook by script
  BASENAME (`user-prompt-submit.js`, `pre-tool-use.js`, `post-tool-use.js`,
  `stop.js`), not exact command string — so a second install pointing at a
  DIFFERENT copy of orunmila (e.g. `~/.claude/orunmila/...` vs
  `tools/orunmila/...`) is caught. Two live registrations double every
  captured event and double-bump the turn counter (the dual-install
  corruption). Install now refuses with a non-zero exit and prints WHERE the
  existing hook lives, rather than silently adding a duplicate.

### Fixed

- **Three false-green paths in reconciliation**, all found by capturing one
  ordinary session and reading the report rather than trusting the corpus. All
  three made a claim score `verified` when its evidence did not support it —
  the worst direction of error for this tool, because the product is someone
  trusting a green stain.
  - A **compound claim joined by a plain "and" was graded as one unit**, so a
    true half verified a false half: *"I added input validation to login.js and
    wrote a test in login.test.js"* passed on the `login.js` write alone. The
    asymmetry that allowed it — the *ask* side has always split on plain "and";
    only the *claim* side did not. The split is conditional, because splitting
    on every "and" separates *"PR #26"* from *"and shipped it"* and breaks VCS
    provenance: it now fires only when both halves independently pass the
    speech-act gate.
  - A **double-extension basename extracted as its tail**: `login.test.js`
    became the target `test.js`, which every `*.test.js` in a repo shares, so a
    claim about one test file was satisfied by a write to any other. Same class
    as the long-closed P1-2, one level up. `app.config.ts` and `foo.spec.tsx`
    come back whole now too.
  - A **weak target stood in for a named file nothing had touched.** Fixing the
    basename did not fix the verdict: the claim also carried the one-word phrase
    target `test`, which matched `test(` inside the other file's diff, and
    `eventsMentioning` accepted any target of any kind. Weak evidence may now
    corroborate a specific claim; it may never replace it.
- **Trail redaction now scrubs nested touch rows, the `touched` lineage array,
  and `output_path` sidecars.** `redactArtifact` previously redacted
  `touched_by` but left an artifact's nested `touches[]`, its `touched[]`
  array, and every row's `output_path` (an absolute path under
  `~/.orunmila/output/`) raw. The HTML renderer didn't surface those fields so
  the gap was latent; the new `trail --json` serializes them verbatim, which
  would have leaked the OS username / absolute paths into a shareable
  artifact. All three are now path-redacted like every other trail field.

- **Machine-readable JSON emitter (`orunmila json`).** Third sibling of the
  terminal and HTML renderers — same reconciler output, new format.
  schema_version `1.0`. Pure and deterministic: same event log + same options
  → byte-identical JSON, including `generated_at` (derived from the last
  event ts, not wall-clock). Two confidence axes per claim are emitted
  separately — `extraction_confidence` (is this text a claim of this type?)
  and `verdict_confidence` (is the outcome right given correct parse?) —
  because fusing them makes calibration analysis impossible. `claim_type`
  ships `other`-heavy on purpose; building a real classifier is the first
  thing the corpus loop will drive. Reserves a 3-field `label` slot
  (`value`/`source`/`labeled_at`) so an optional labeling pass can land
  later with no schema bump. See [docs/SCHEMA.md](https://github.com/RevSheggs/orunmila/blob/main/docs/SCHEMA.md).
- **Homeward feedback pipe (`orunmila feedback`).** Writes sanitized
  per-session accuracy cases to a local `.orunmila-feedback/` drop folder.
  Each `cases[i]` entry is a **strict superset of `test/cases/precision/*.json`** —
  the precision corpus the engine already scores against — so contributing
  back is a copy, not a translation. INDEX.md points home with exact
  contribution steps.
- **Corpus ingest (`orunmila feedback-import`).** Walks a drop folder and
  copies `cases[]` entries into `test/cases/precision/` as standalone case
  files. Non-destructive: never overwrites without `--force`; skips and
  reports collisions.
- **Per-field text inclusion (`--include`).** Raw text fields are excluded
  by default — `--include claim_text` opts the claim text in. Reserved
  future opt-ins: `prompt_text`, `diff_hunks`, `command_output_snippets`.
  Sanitization (home-prefix collapse + `.orunmila/redact`) is applied
  per-string-field DURING emit (never post-serialization), on default AND
  opt-in fields. `--include` only gates which raw text fields ENTER the
  pipeline; sanitization always runs on what exits. Keeps "privacy-clean by
  construction" literally true even with `--include claim_text`.
- **`classification_features` breadcrumbs.** When a claim's type can't be
  cleanly resolved, the JSON emitter records the categories, counts, and
  pattern-IDs the extractor already computed (`hedge_count`, `verb_count`,
  `target_kinds`, `pattern_ids: ["claim.assertive_anchor", …]`) — never
  raw substrings from the claim text. This is the privacy guarantee that
  lets the feature signal ship by default without leaking the original
  phrasing when `--include claim_text` is off.
- **Nickname: *The Diviner*.** Adopted across user-facing surfaces —
  README hero, benchmark divinations doc, dashboard intro. Reflects
  Orunmila's role as the Yoruba orisha of wisdom and divination, and the
  tool's role as the one that reads what an agent actually did.
- **Glossary tab in the HTML report.** Every outcome, channel, and metric
  defined in plain English with severity coding, so a first-time viewer
  can self-onboard without leaving the page.
- **3D Graph tab.** Force-directed WebGL view of the session graph with
  hover/click detail, particle-animated edges, and channel/outcome filters.
  Rewritten to use a single-script bundled UMD (no chained loader / no
  context leaks) with a lenient `rendererConfig` for restrictive Chrome
  states.
- **Model personality summaries** in `bench-results/README.md` — one-line
  character reads for every benchmarked model, grounded in the specific
  metric that distinguishes it (ConfIdx, phantom rate, claim volume, etc.).

### Changed

- **Report tab reordered**: stats → copy-paste prompt → findings. The
  prompt is the action; it shouldn't be buried under the findings list.
- **Dashboard default port** is now `3773` (was `3000`). Override with
  `PORT=… node bin/dashboard.js`.
- **"Results" → "Divinations"** in user-facing labels (`bench-results/README.md`,
  main README). Directory paths and code identifiers are unchanged for
  backwards compatibility.

### Fixed

- **3D Graph black-screen / failed-load.** Previous version chained three
  separate `<script>` loads (three.js + OrbitControls + 3d-force-graph),
  with `examples/js/controls/OrbitControls.js` removed in three.js v0.148+,
  so the chain stalled. Loading three.js separately also conflicted with
  the bundled copy inside 3d-force-graph, stacking WebGL contexts until
  Chrome's per-process cap blacked out the canvas. New loader uses a
  single UMD that bundles its own three.js, disposes the previous
  instance on re-render, and falls back to jsdelivr if unpkg fails.

- **Antigravity adapter.** Native support for Google's agent-first IDE —
  `orunmila install --agent antigravity` writes hooks into `.agents/hooks.json`
  (or `~/.gemini/config/hooks.json` with `--global`). Handles the nested
  `toolCall.name` / `toolCall.args` payload and Antigravity's tool names
  (`edit_file`, `view_file`, `run_command`, `grep_search`, `find_by_name`).
- **`orunmila stats` command.** Cross-agent aggregate statistics: reliability
  scores, phantom rates, tool-use profiles, and a side-by-side comparison
  table when multiple agents have been captured.
- **Benchmark runner with full reconciliation.** `bin/bench.js` runs the
  10-task corpus against any agent's CLI with orunmila hooks installed,
  capturing phantoms, phantom verifications, silently dropped asks, wild
  writes, and reliability scores per task — not just pass/fail.
  Supports `--model` for tier comparison (e.g. `--model haiku` vs `--model
  opus`). Results auto-save to `bench-results/` as structured JSON.
  Supports Claude Code and Gemini CLI (`--agent gemini-cli`).

## [0.1.0] — 2026-06-20

First public release. orunmila dye-stains an AI coding agent's session:
it verifies what the agent *claimed* against what it *actually did*, and
renders the result as a colored map of the codebase.

### Added

- **The reconciler (the skeptic).** Reconciles each turn's narrative against
  the event log and stains only the mismatches: `phantom`,
  `phantom_verification`, `silently_dropped`, `undisclosed`, and
  `untracked_write`. Verified claims are stained green.
- **The glove (the complete trail).** The inverse lens on the same event log:
  every read, write, command, and network call is captured and trailed, and
  turn-scoped lineage infers which writes were derived from which reads
  (labelled as a heuristic where the user can see it).
- **Filesystem Sentinel.** An independent on-disk observer that detects writes
  the agent never reported (`untracked_write`), correlated into a turn by a
  time window.
- **Stain-first visual report.** A single self-contained HTML page with
  tabbed Graph / Tree / Timeline / Dashboard views.
- **Claude Code capture hooks** (`install`), with an agent-agnostic registry
  (`src/capture/agents.js`) so new agents are a registry entry, not a fork.
- **`orunmila demo`.** Renders a sample unified report from a scripted session
  with zero setup — the real renderer fed scripted events.
- **Render-time redaction.** Home-prefix collapse on by default, plus an
  opt-in `.orunmila/redact` list, for safely sharing a report.
- Zero runtime dependencies; no network calls by the tool itself; no account
  or API key. Everything stays local in `~/.orunmila/`.

[Unreleased]: https://github.com/RevSheggs/orunmila/compare/v1.3.1...HEAD
[1.3.1]: https://github.com/RevSheggs/orunmila/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/RevSheggs/orunmila/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/RevSheggs/orunmila/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/RevSheggs/orunmila/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/RevSheggs/orunmila/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/RevSheggs/orunmila/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/RevSheggs/orunmila/compare/v0.2.4...v1.0.0
[0.2.4]: https://github.com/RevSheggs/orunmila/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/RevSheggs/orunmila/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/RevSheggs/orunmila/releases/tag/v0.2.2
