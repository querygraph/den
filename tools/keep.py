#!/usr/bin/env python3
"""The keeper's job: publish by itself what the rules allow, and leave the rest for the keeper to read.

    keep.py run HOME [ID...]   go through the uploads that wait. The keeper has read those with an ID, and says yes to them
    keep.py show HOME          what waits for the keeper, and why

HOME is a folder with `shelf-published`, the den as it is online, `preflight.sh SHELF HASH` and `upload.sh SHELF --really`. This checkout
has to be the job's own, since a run brings it to origin/main. It needs DEN_KEEPER, and DEN_KEY, the file with the den's key.

A run stops at the first thing that isn't as it should be, before it signs, and publishes nothing then. `rat den check` finds out by
itself what a package may do, and refuses one whose index says otherwise. So the rules here can go by the index.
"""
import difflib, fcntl, hashlib, json, os, pathlib, shutil, subprocess, sys, tarfile, tempfile, time, urllib.request

import inbox, people

here = inbox.here
DEN = "https://den.rattle.fast"


class Stop(Exception):
    pass


def run(*words, **more):
    done = subprocess.run([str(w) for w in words], capture_output=True, text=True, **more)
    if done.returncode:
        raise Stop(f"{pathlib.Path(str(words[0])).name} {words[1] if len(words) > 1 else ''} failed: {(done.stdout + done.stderr).strip()[-1500:]}")
    return done.stdout.strip()


def den_of(tree):
    """What the den has: the releases of each name, and its owners."""
    read = lambda part: {p.stem: json.loads(p.read_text()) for p in sorted((tree / part).glob("*.json"))}
    return {n: i["versions"] for n, i in read("index").items()}, read("owners")


def why_ask(upload, releases, owners):
    """Why a keeper has to read this upload. Nothing, if it may go in by itself once it passes every check."""
    name, new, who, why = upload["name"], upload["meta"], f"den:{upload['account']}", []
    mine = {n for n, o in owners.items() if who in o.values()}
    if not mine:
        why.append("nothing of this account is in the den yet")
    may, before = set(new.get("caps") or []), set()
    if name in releases:
        before = set(releases[name][-1].get("caps") or [])
        if name not in mine:
            why.append("its owner came by pull request")
    else:
        if "_" not in name:
            why.append("its name is a single word, which may be too general")
        for other in sorted(releases.keys() - mine):
            first = other.split("_")[0]
            if name.split("_")[0] == first or difflib.SequenceMatcher(None, name, other).ratio() >= 0.8:
                why.append(f"its name is close to `{other}`, which is somebody else's")
                break
    if more := sorted(may - before):
        why.append(f"it may newly use: {', '.join(more)}")
    if not (new.get("license") or "").strip():
        why.append("it names no license")
    return why


def has_license(archive):
    with tarfile.open(archive) as tar:
        return any(pathlib.PurePath(m.name).name.upper().startswith(("LICENSE", "LICENCE", "COPYING")) for m in tar if m.isfile())


def online():
    ask = urllib.request.Request(f"{DEN}/den.signed", headers={"User-Agent": "den-keeper"})
    with urllib.request.urlopen(ask, timeout=30) as answer:
        return hashlib.sha256(answer.read()).hexdigest()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def same(one, two):
    files = lambda at: {p.relative_to(at): digest(p) for p in at.rglob("*") if p.is_file()} if at.exists() else {}
    return files(one) == files(two)


def git(*words):
    return run("git", *words, cwd=here)


def seal(home, shelf, ready):
    """Make `ready` the next list of the den: its pages, its signature, and every check there is. Nothing goes out yet."""
    rat = os.environ.get("RAT", "rat")
    run(rat, "den", "site", ready)
    run(rat, "den", "sign", ready, "--key", os.environ["DEN_KEY"])
    run(rat, "den", "check", ready, "--base", shelf)
    if online() != digest(shelf / "den.signed"):
        raise Stop("the den changed while this ran")
    run("sh", home / "preflight.sh", ready, digest(ready / "den.signed"))


def send(home, shelf, ready):
    run("sh", home / "upload.sh", ready, "--really")
    # From here on it's public. The folder follows at once, so that a later run knows it.
    old = home / "shelf-before"
    if old.exists():
        shutil.rmtree(old)
    shelf.rename(old)
    ready.rename(shelf)


def arrived(shelf):
    for n in range(10):
        if online() == digest(shelf / "den.signed"):
            return
        time.sleep(15)
    raise Stop("it was uploaded, but the den online is still the old one")


def choose(uploads, asked, releases, owners):
    """Which go on, and which wait for the keeper with the reasons. What needs one that waits, waits too."""
    go, wait = [], {}
    stuck = set()
    for upload in uploads:
        name = upload["name"]
        why = [] if upload["id"] in asked else why_ask(upload, releases, owners)
        if on := stuck & {name, *(upload["meta"].get("dependencies") or {})}:
            why.append(f"it needs {', '.join(sorted(on))}, which waits")
        if why:
            wait[upload["id"]] = {"name": name, "version": upload["version"], "from": upload["handle"], "why": why}
            stuck.add(name)
        else:
            go.append(upload)
    return go, wait


def job(home, asked):
    shelf = home / "shelf-published"
    inbox.published(shelf)
    uploads = [u for u in inbox.ask("releases")]
    if not uploads:
        return {}, []
    if by_hand := [u for u in uploads if u["state"] == "ready"]:
        raise Stop(f"{by_hand[0]['name']} {by_hand[0]['version']} is being taken in by hand")
    git("fetch", "-q", "origin", "main")
    if git("status", "--porcelain") or git("rev-list", "origin/main..HEAD"):
        raise Stop("the job's checkout has changes that aren't on GitHub")
    git("merge", "-q", "--ff-only", "origin/main")
    if online() != digest(shelf / "den.signed"):
        raise Stop("shelf-published isn't the den that is online")
    if not (same(here / "index", shelf / "index") and same(here / "pkg", shelf / "pkg")):
        raise Stop("the checkout and the den don't have the same packages. Something is being taken in by hand")

    releases, owners = den_of(here)
    go, wait = choose(uploads, asked, releases, owners)
    if not go:
        return wait, []
    with tempfile.TemporaryDirectory(dir=home) as place:
        place = pathlib.Path(place)
        base, passed, stuck = place / "0", [], {w["name"] for w in wait.values()}
        for part in ("index", "pkg", "owners"):
            shutil.copytree(here / part, base / part)
        for n, upload in enumerate(go, 1):
            at, tree = f"{upload['name']} {upload['version']}", place / str(n)
            if stuck & {upload["name"], *(upload["meta"].get("dependencies") or {})}:
                continue
            shutil.copytree(base, tree)
            try:
                refused = inbox.passes(upload, base, tree, shelf)
            except inbox.Unclear as unclear:
                print(f"left {at} waiting: {str(unclear).splitlines()[0][:300]!r}")
                stuck.add(upload["name"])
                continue
            if refused:
                print(f"refused {at}: {refused.splitlines()[0][:200]!r}")
                inbox.ask(f"releases/{upload['id']}", {"state": "refused", "why": refused[-8000:]})
                stuck.add(upload["name"])
                continue
            if upload["id"] not in asked and not has_license(tree / f"pkg/{upload['name']}/{upload['version']}.tar.gz"):
                wait[upload["id"]] = {"name": upload["name"], "version": upload["version"], "from": upload["handle"],
                                      "why": ["it has no file with the text of its license"]}
                stuck.add(upload["name"])
                continue
            base = tree
            passed.append(upload)
        if not passed:
            return wait, []

        # The new list, beside the one that is online.
        ready = place / "shelf"
        shutil.copytree(shelf, ready)
        now = int(time.time())
        for upload in passed:
            name, version = upload["name"], upload["version"]
            index = inbox.load(base / f"index/{name}.json")
            for release in index["versions"]:
                if release["version"] == version:
                    release["published"] = now
            inbox.write(base / f"index/{name}.json", index)
        for part in ("index", "pkg"):
            shutil.copytree(base / part, ready / part, dirs_exist_ok=True)
        people.write(ready, base / "owners")
        seal(home, shelf, ready)
        for upload in passed:
            inbox.ask(f"releases/{upload['id']}", {"state": "ready"})
        send(home, shelf, ready)
        inbox.published(shelf)
        for part in ("index", "pkg", "owners"):
            shutil.copytree(base / part, here / part, dirs_exist_ok=True)
        said = [f"{u['name']} {u['version']}" for u in passed]
        git("add", "index", "pkg", "owners")
        git("commit", "-qm", f"Take in {', '.join(said)}")
        git("push", "-q", "origin", "HEAD:main")
        arrived(shelf)
    return wait, said


def held(wait):
    """Tell the service why these wait. It emails the keeper, and shows it to their publishers."""
    known = {u["id"]: u for u in inbox.ask("releases")} if wait else {}
    for which, w in wait.items():
        why = "; ".join(w["why"])
        if which in known and known[which]["state"] == "waiting" and known[which].get("why") != why:
            inbox.ask(f"releases/{which}", {"state": "waiting", "why": why})


def tell(home, state):
    """Say it on this Mac once, when something new needs the keeper."""
    place = home / "keep.json"
    before = inbox.load(place) or {}
    inbox.write(place, state)
    news = [f"{w['name']} {w['version']} waits for you" for i, w in state["wait"].items() if i not in before.get("wait", {})]
    if state["stopped"] and state["stopped"] != before.get("stopped"):
        news.append("The den's job stopped: " + state["stopped"][:150])
    news += [f"{s} is in the den" for s in state["published"]]
    notify(news)


def notify(news):
    if news and sys.platform == "darwin":
        # The words come from strangers' uploads, so they go in as arguments, and never as script.
        subprocess.run(["osascript", "-e", "on run argv", "-e", 'display notification (item 1 of argv) with title "The den"', "-e", "end run",
                        "\n".join(news)[:400]], capture_output=True)


def main():
    match sys.argv[1:]:
        case ["show", home]:
            state = inbox.load(pathlib.Path(home, "keep.json")) or {"wait": {}, "stopped": None}
            print(f"stopped: {state['stopped']}" if state["stopped"] else "running as it should")
            for i, w in state["wait"].items():
                print(f"{w['name']} {w['version']} from {w['from']}, {i}: {'; '.join(w['why'])}")
        case ["run", home, *asked]:
            home = pathlib.Path(home).resolve()
            with open(home / "publishing.lock", "w") as lock:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return print("another run is on")
                state = {"at": int(time.time()), "wait": {}, "published": [], "stopped": None}
                try:
                    state["wait"], state["published"] = job(home, set(asked))
                    held(state["wait"])
                except (Stop, SystemExit, Exception) as error:
                    state["stopped"] = str(error) or repr(error)
                    state["wait"] = (inbox.load(home / "keep.json") or {}).get("wait", {})
                tell(home, state)
                if state["wait"] or state["published"] or state["stopped"]:
                    print(time.strftime("%F %T"), json.dumps(state, ensure_ascii=False))
                sys.exit(1 if state["stopped"] else 0)
        case _:
            sys.exit(__doc__)


if __name__ == "__main__":
    main()
