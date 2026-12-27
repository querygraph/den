#!/usr/bin/env python3
"""Take what was merged here into the den's folder, prove it there, and date it today: admit.py SHELF

Run it on a clean and pulled main, on a machine that you trust. Give it a copy of the den, since a proof that fails leaves
the folder half done. It doesn't sign or upload. What it changes in the shelf's
index it writes back here, to be committed.
"""
import json, pathlib, shutil, subprocess, sys, time

import people

here, shelf = pathlib.Path(__file__).resolve().parent.parent, pathlib.Path(sys.argv[1]).resolve()
if not (shelf / "index").is_dir():
    sys.exit(f"{shelf} isn't a den")
if subprocess.run(["git", "status", "--porcelain"], cwd=here, capture_output=True, text=True, check=True).stdout:
    sys.exit("commit or put away what changed here first")


def rat(*words):
    subprocess.run(["rat", *map(str, words)], check=True)


def index(den, name):
    path = den / "index" / f"{name}.json"
    return json.loads(path.read_text()) if path.exists() else {"name": name, "versions": []}


new = []
for path in sorted((here / "index").glob("*.json")):
    name = path.stem
    ours, theirs = index(here, name), index(shelf, name)
    known = {r["version"]: r for r in theirs["versions"]}
    for release in ours["versions"]:
        version = release["version"]
        if version in known:
            if release["yanked"] and not known[version]["yanked"]:
                known[version]["yanked"] = release["yanked"]
                print(f"yanked {name} {version}: {release['yanked']}")
            if release != known[version]:
                sys.exit(f"{name} {version} here differs from the one in the den")
            continue
        release["published"] = int(time.time())
        to = shelf / "pkg" / name / f"{version}.tar.gz"
        to.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(here / "pkg" / name / f"{version}.tar.gz", to)
        known[version] = release
        new.append((name, version))
    merged = {"name": name, "versions": [known[r["version"]] for r in ours["versions"]]}
    (shelf / "index" / f"{name}.json").write_text(json.dumps(merged, indent=2, ensure_ascii=False) + "\n")
rat("den", "check", shelf)
for name, version in new:
    rat("den", "prove", shelf, name, version)
people.write(shelf)
rat("den", "site", shelf)
for path in (shelf / "index").glob("*.json"):
    shutil.copyfile(path, here / "index" / path.name)
print(f"took in {len(new)}. Now sign the shelf, upload it, and commit what changed here.")
