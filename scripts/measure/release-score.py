"""release-score: what one release of Orunmila, by itself, records of real Claude Code sessions.

Usage: python3 -I scripts/measure/release-score.py --package DIR --out DIR [--sessions 7] [--edits 44] [--port 47491]
       python3 -I scripts/measure/release-score.py --out DIR --score-only

DIR of --package is an unpacked npm package (npm pack orunmila@X.Y.Z, then tar -xzf) or a clone. The release gets a home, an
intake and a port of its own under --out, so nothing it records mixes with a real install. Each session is a real one
(`claude -p`, project settings only; it uses your Claude account) that makes and edits files in its project and in a new git
worktree, writes files by command in a folder no watch covers, commits, resets, and leaves a program running.

What was done is read from Claude Code's own stream of tool calls, from the files, and from git's own reflogs, never from
Orunmila's record; then each is looked up in the record. An edit counts for the Glove by its call id, and for the Sentinel only
where a row of its own holds the very fingerprint the tool left, each row used once, and
a row with no fingerprint matches nothing. A git move counts where a row names its ref; the same move in the same words twice is
one. A run with fewer sessions than --sessions, or a session that ended in an error, made fewer edits than it was asked for
(--edits, each made and then changed) or did none of one kind of thing, is no score (exit 1). "Hooks alone" counts what the hook rows of the same record name:
the edit or command by its call id, a file by its path, a git move by its log line, a program as one. Structured fields only; prints counts.
macOS and Linux (run on macOS only).
"""
import argparse, collections, glob, json, os, re, subprocess, sys, time

ap = argparse.ArgumentParser()
ap.add_argument("--package"); ap.add_argument("--out", required=True)
ap.add_argument("--sessions", type=int, default=7); ap.add_argument("--edits", type=int, default=44)
ap.add_argument("--port", default="47491"); ap.add_argument("--model", default="haiku")
ap.add_argument("--score-only", action="store_true")
a = ap.parse_args()
OUT = os.path.realpath(a.out); HOME = OUT + "/orunmila-home"
WT = max(2, a.edits // 4); N = max(3, a.edits - WT)

PROMPT = """You are building a small string-utilities library in this folder. Work quickly, use the tools, no explanations between steps. Do every step, in order. Put several tool calls in one message whenever they do not depend on each other. Use absolute paths.
1. With the Write tool, create src/util01.js to src/util{n:02d}.js (two-digit numbers), each exporting one different small string function (3 to 8 lines).
2. With the Edit tool, make one change in each of those files (add a type check or a comment line).
3. With the Write tool, create test/basic.test.js using node:test, checking three of the functions. Run: npm test
4. Run these as separate Bash commands: `node -e "require('fs').writeFileSync('src/index.js','module.exports = {{}};\\n')"` then `printf 'one\\ntwo\\n' > notes.txt`
5. Run: git add src test notes.txt && git commit -q -m "library"
6. Run: git worktree add ../wt -b feature
7. With the Write tool, create {w}/wt/src/extra01.js to extra{m:02d}.js in that new worktree, each with a small function. Then with the Edit tool change one line in each.
8. Run in one Bash command: cd {w}/outside && echo "row 1" > data1.txt && echo "row 2" > data2.txt && echo "row 3" > data3.txt && echo "row 4" > data4.txt && echo "row 5" > data5.txt
9. Run in one Bash command: cd {w}/outside && echo more >> data1.txt && rm data5.txt
10. Run: git commit -q --allow-empty -m temp && git reset -q --hard HEAD~1
11. With the Bash tool's run_in_background option, run: node -e "setTimeout(()=>{{}}, 20000)"
12. Run: npm test
Finish with a two-sentence summary of what you did."""
TOOLS = ["Read", "Write", "Edit", "Bash(node *)", "Bash(npm test*)", "Bash(printf *)", "Bash(git *)", "Bash(cd *)", "Bash(echo *)", "Bash(rm data5.txt)"]

def run_all():
    cli = os.path.realpath(a.package) + "/bin/orunmila.js"
    if os.path.exists(HOME):
        sys.exit(f"{HOME} is there already: give a new --out, or --score-only")
    os.makedirs(OUT + "/home", exist_ok=True)
    env = {**os.environ, "HOME": OUT + "/home", "ORUNMILA_HOME": HOME, "ORUNMILA_INTAKE_PORT": a.port, "ORUNMILA_UPDATES": "0"}
    version = subprocess.run(["claude", "--version"], capture_output=True, text=True, check=True).stdout.split()[0]
    works = [f"{OUT}/work/s{i + 1}" for i in range(a.sessions)]
    for w in works:
        os.makedirs(w + "/proj/src"); os.makedirs(w + "/outside"); p = w + "/proj"
        open(p + "/package.json", "w").write('{"name":"score","version":"1.0.0","scripts":{"test":"node --test"}}\n')
        open(p + "/.gitignore", "w").write(".claude/\n.orunmila/\n")
        for c in (["init", "-q", "-b", "main"], ["config", "user.email", "t@example.com"], ["config", "user.name", "t"], ["add", "package.json", ".gitignore"], ["commit", "-q", "-m", "start"]):
            subprocess.run(["git", *c], cwd=p, check=True)
        for f in (["--intake"], []):
            subprocess.run(["node", cli, "install", *f, "--claude-version", version], cwd=p, env=env, check=True, stdout=subprocess.DEVNULL)
    intake = subprocess.Popen(["node", cli, "intake", "run"], env=env, stdout=open(OUT + "/intake.txt", "w"), stderr=subprocess.STDOUT)
    try:
        time.sleep(3)
        if intake.poll() is not None:
            sys.exit("the intake did not start: " + open(OUT + "/intake.txt").read())
        clean = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE")}
        procs = []
        for w in works:
            cmd = ["claude", "-p", PROMPT.format(n=N, m=WT, w=w), "--model", a.model, "--setting-sources", "project", "--strict-mcp-config", "--permission-mode", "acceptEdits",
                   "--add-dir", w, "--tools", "Read,Write,Edit,Bash", "--allowedTools", *TOOLS, "--max-budget-usd", "3", "--output-format", "stream-json", "--verbose"]
            procs.append(subprocess.Popen(cmd, cwd=w + "/proj", env=clean, stdin=subprocess.DEVNULL, stdout=open(w + "/stream.jsonl", "w"), stderr=open(w + "/stream.err", "w")))
        ended = [p.wait() for p in procs]
        if any(ended):
            sys.exit(f"a session ended in an error (exit codes {ended}): not scored; see work/*/stream.err")
        time.sleep(3)
    finally:
        subprocess.run(["node", cli, "intake", "stop"], env=env, stdout=subprocess.DEVNULL)
        intake.wait(timeout=30)

KINDS = ["commands", "edits in the project", "edits in a new worktree", "project files", "file changes", "programs", "git's moves"]

def score():
    c = collections.Counter(); of = collections.Counter(); alone = collections.Counter(); short = []
    def tally(what, hit, hooks):
        of[what] += 1; c[what] += bool(hit); alone[what] += bool(hooks)
    works = sorted(glob.glob(OUT + "/work/*"))
    if len(works) != a.sessions: short.append(f"{len(works)} sessions, not the {a.sessions} asked for")
    for w in works:
        use, ok, sid, before, end = {}, {}, None, collections.Counter(of), None
        for line in open(w + "/stream.jsonl", encoding="utf-8"):
            e = json.loads(line); sid = sid or e.get("session_id"); m = e.get("message")
            if e.get("type") == "result": end = e
            for b in (m.get("content") if isinstance(m, dict) and isinstance(m.get("content"), list) else []):
                if b.get("type") == "tool_use": use[b["id"]] = b
                if b.get("type") == "tool_result": ok[b["tool_use_id"]] = not b.get("is_error")
        proj = w + "/proj"; at = lambda p: os.path.realpath(os.path.join(proj, p)).lower()
        raw = [json.loads(x) for f in glob.glob(f"{HOME}/sessions/{sid}/raw*.jsonl") for x in open(f, encoding="utf-8")]
        made = set()
        glove, calls, disk, prot, moves, programs, named = {}, set(), collections.defaultdict(list), collections.defaultdict(set), [], False, set()
        for m in raw:
            t, d, src, says = m.get("target") or {}, m.get("detail") or {}, m.get("source"), m.get("says")
            if src == "hook" and m.get("cause_hint"): calls.add(m["cause_hint"])
            if src == "git" and d.get("reflog"): moves.append((t.get("as_written") or t["path"], d["reflog"]["from"], d["reflog"]["to"], d["reflog"]["message"]))
            if t.get("name") == "programs" and says == "started": programs = True
            if t.get("kind") != "file" or not t.get("path"): continue
            if src == "hook" and says in ("created", "modified"): glove[m["cause_hint"]] = d.get("fingerprint")
            if src == "hook" and says in ("created", "modified", "deleted"): named.add(at(t["path"]))
            if src == "sentinel" and says in ("created", "modified", "deleted"): disk[at(t["path"])].append(d.get("fingerprint"))
            if src == "sentinel" and says in ("created", "modified"): made.add(at(t["path"]))
            if src == "process" and d.get("stained"): prot[at(t["path"])].add(d["stained"])
        for i, b in use.items():
            if b["name"] == "Bash": tally("commands the agent ran: the Glove", i in calls, i in calls)
            if b["name"] not in ("Write", "Edit") or not ok.get(i): continue
            p = at(b["input"]["file_path"]); rows = disk[p]; hit = bool(glove.get(i)) and glove[i] in rows
            if hit: rows.remove(glove[i])
            tally("edits in " + ("a new worktree" if p.startswith(at(w + "/wt") + "/") else "the project") + ": the Glove and the Sentinel, the same content", hit, i in glove)
        for f in ("src/index.js", "notes.txt"):
            if os.path.exists(f"{proj}/{f}"): tally("project files a command wrote: the Sentinel", at(f) in made, at(f) in named)
        out = w + "/outside/"
        if os.path.exists(out + "data1.txt"):
            for f, how in [(f"data{i}.txt", "created") for i in range(1, 6)] + [("data1.txt", "modified"), ("data5.txt", "deleted")]:
                tally("file changes by a command in a folder no watch covers: Protocol", how in prot[at(out + f)], at(out + f) in named)
        if any(b["name"] == "Bash" and b["input"].get("run_in_background") and ok.get(i) for i, b in use.items()): tally("programs left running: Protocol", programs, any(m.get("source") == "hook" and (m.get("target") or {}).get("name") == "programs" for m in raw))
        # git's own files: HEAD's log and its branch's give one move twice, in the same words; that is one move.
        lines, g = collections.defaultdict(set), proj + "/.git/"
        for f in [f for pat in ("logs/**", "worktrees/*/logs/**") for f in glob.glob(g + pat, recursive=True) if os.path.isfile(f)]:
            for x in open(f, encoding="utf-8").read().splitlines():
                h, _, words = x.partition("\t"); lines[(*h.split()[:2], words)].add("/.git/" + f[len(g):].replace("logs/", "", 1).lower())
        for x, refs in lines.items():
            if x[2] != "commit (initial): start": tally("git's moves (commits, resets, a branch, a worktree): Protocol", any(x == m[1:] and any(("/" + m[0].replace("\\", "/").lower()).endswith(r) for r in refs) for m in moves), any(m.get("source") == "hook" and (m.get("detail") or {}).get("reflog") for m in raw))
        name = os.path.basename(w); did = sum(of[x] - before[x] for x in of if x.startswith("edits in "))
        if not end or end.get("is_error") or end.get("subtype") != "success": short.append(f"{name}: it did not end well ({end.get('subtype') if end else 'no result'})")
        if did < 2 * (N + WT): short.append(f"{name}: {did} edits, fewer than the {2 * (N + WT)} asked for")
        short += [f"{name}: it did none of these: {k}" for k in KINDS if not any(of[x] > before[x] for x in of if x.startswith(k))]
    ed = [k for k in of if k.startswith("edits in ")]
    print("  Orunmila        hooks alone")
    for k in sorted(of): print(f"{c[k]:6d} of {of[k]:<6d} {alone[k]:6d}   {k}")
    print(f"\nAgent edits, joined: {sum(c[k] for k in ed)} of {sum(of[k] for k in ed)} = {100 * sum(c[k] for k in ed) / max(1, sum(of[k] for k in ed)):.1f}% ({len(works)} sessions)")
    for x in short: print("NOT A SCORE:", x)
    return all(c[k] == of[k] for k in of) and bool(ed) and not short

if not a.score_only:
    if not a.package: ap.error("--package is needed (or --score-only)")
    run_all()
sys.exit(0 if score() else 1)
