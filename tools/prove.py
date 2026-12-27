#!/usr/bin/env python3
"""Continuous proving: prove the den's scutes again from nothing, and publish the record of what came out.

    prove.py HOME          the nightly run. It does nothing if a run went through in the last 18 hours
    prove.py HOME --now    a run at once
    prove.py HOME --look   a run at once that leaves the new den in HOME/look and publishes nothing

HOME is the same folder that keep.py has, with the same settings. The proving works on a copy, so uploads go on meanwhile. Only the
publishing at the end holds the den's lock. While HOME/HOLD or ~/.bench-turn exists, somebody needs the machine: then this doesn't
begin, and a run that has begun stands still, with the prover's container paused, until that is gone.

It also says once when a newer Blood is out than the one that the den's Blood packages were counted with. It doesn't fetch that Blood.

A proof that fails is a result, and goes on the package's page. What keeps the prover from working is none, and changes nothing.
"""
import fcntl, json, os, pathlib, re, shutil, subprocess, sys, tempfile, time, urllib.request

import inbox, keep
from keep import Stop

RECORD = "assets/proofs.json"
BLOOD = "https://api.github.com/repos/anomalyco/blood/releases/latest"
LONGEST = 4 * 3600


def quiet(home):
    """What says that somebody else needs the machine, if anything does."""
    return next((place for place in (home / "HOLD", pathlib.Path.home() / ".bench-turn") if place.exists()), None)


def worker():
    """Ask this rat which prover it will use. It can say even while that prover is paused."""
    setup = json.loads(keep.run(os.environ.get("RAT", "rat"), "setup", "--show", "--json"))
    if not isinstance(setup, dict) or setup.get("format") != "rat-setup-1":
        raise Stop("unknown answer to rat setup --show")
    suffix, limit = os.environ.get("RAT_WORKER"), os.environ.get("RAT_WORKER_CPUS")
    if suffix is not None and not re.fullmatch("[a-z0-9-]{1,24}", suffix):
        raise Stop("invalid RAT_WORKER")
    if limit is not None and (suffix is None or not re.fullmatch("[0-9]+", limit) or not 0 < int(limit) <= 4294967295):
        raise Stop("invalid RAT_WORKER_CPUS")
    name = setup.get("container")
    pattern = "rat-[0-9a-f]{16}" + ("-" + suffix if suffix else "")
    if not isinstance(name, str) or not re.fullmatch(pattern, name) or setup["worker"] != suffix:
        raise Stop("rat setup named a different worker")
    count = setup["requested_cpus"]
    if (count is not None and type(count) is not int) or count != (int(limit) if limit else None) or setup["ready"] is not None:
        raise Stop("rat setup didn't confirm the worker settings")
    return name


def still(on, name):
    """Pause or resume just the prover for this run. It may still be starting."""
    state, do = ("running", "pause") if on else ("paused", "unpause")
    names = keep.run("docker", "ps", "--filter", f"status={state}", "--format", "{{.Names}}")
    if name in names.split():
        keep.run("docker", do, name)
        return True
    return False


def copy(shelf, to):
    # A clone takes no time and no room, where the disk can do that.
    if sys.platform != "darwin" or subprocess.run(["cp", "-Rc", shelf, to], capture_output=True).returncode:
        shutil.rmtree(to, ignore_errors=True)
        shutil.copytree(shelf, to)


def releases(said):
    """The releases in what `rat den reprove --json` says. Up to 0.3.0 it said a bare list."""
    if isinstance(said, list):
        return said
    if said.get("format") != "rat-reprove-1":
        raise Stop(f"rat den reprove answers in a form that this job doesn't know: {said.get('format')}")
    return said["releases"]


def prove(home, shelf):
    """What the prover said about each release: a list of names and checks."""
    name = worker()
    # A run that was killed may have left this worker paused.
    still(False, name)
    with tempfile.TemporaryFile("w+") as out, tempfile.TemporaryFile("w+") as err:
        going = subprocess.Popen([os.environ.get("RAT", "rat"), "den", "reprove", str(shelf), "--json"], stdout=out, stderr=err)
        end, paused = time.time() + LONGEST, False
        try:
            while going.poll() is None:
                if time.time() > end:
                    raise Stop(f"it took more than {LONGEST // 3600} hours")
                hold = bool(quiet(home))
                if hold != paused:
                    changed = still(hold, name)
                    # If the worker wasn't running, try again on the next poll.
                    paused = hold and changed
                try:
                    going.wait(2)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            try:
                if paused:
                    still(False, name)
            finally:
                # rat ends what it started in the container when it ends itself.
                if going.poll() is None:
                    going.terminate()
                    going.wait()
        out.seek(0), err.seek(0)
        if going.returncode:
            raise Stop(f"rat den reprove failed: {err.read().strip()[-1500:]}")
        return releases(json.load(out))


def job(home, look):
    shelf = home / "shelf-published"
    with tempfile.TemporaryDirectory(dir=home) as place:
        work, ready = pathlib.Path(place, "work"), pathlib.Path(place, "shelf")
        copy(shelf, work)
        before = inbox.load(work / RECORD)
        found = prove(home, work)
        if not found:
            raise Stop("the den has nothing to prove")
        with open(home / "publishing.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if keep.online() != keep.digest(shelf / "den.signed"):
                raise Stop("shelf-published isn't the den that is online")
            # Something may have come in meanwhile. It stays, and only the record is new.
            if inbox.load(shelf / RECORD) != before:
                raise Stop("somebody else wrote in the record while this ran")
            copy(shelf, ready)
            (ready / RECORD).parent.mkdir(exist_ok=True)
            shutil.copyfile(work / RECORD, ready / RECORD)
            keep.seal(home, shelf, ready)
            if look:
                shutil.rmtree(home / "look", ignore_errors=True)
                ready.rename(home / "look")
                return found
            keep.send(home, shelf, ready)
            keep.arrived(shelf)
    return found


def newest_blood():
    """The version of the newest Blood, or None when nobody answers."""
    try:
        with urllib.request.urlopen(urllib.request.Request(BLOOD, headers={"User-Agent": "den-keeper"}), timeout=30) as answer:
            tag = str(json.loads(answer.read(1 << 20))["tag_name"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return tag[1:] if re.fullmatch(r"v\d{1,5}\.\d{1,5}\.\d{1,5}", tag) else None


def behind(shelf, newest):
    """The Blood releases that were last counted with an older Blood than this one."""
    number = lambda version: tuple(map(int, version.split(".")))
    counts, late = (inbox.load(shelf / RECORD) or {}).get("counts", {}), []
    for place in sorted((shelf / "blood/index").glob("*.json")):
        index = inbox.load(place)
        for release in index["versions"]:
            if release["yanked"]:
                continue
            with_ = [c["compiler"] for c in counts.get(index["name"], []) if c["version"] == release["version"]]
            said = with_[-1] if with_ else inbox.load(shelf / f"blood/reports/{release['report']}.json")["compiler"]
            found = re.match(r"blood (\d+\.\d+\.\d+)", said)
            if not found or number(found[1]) < number(newest):
                late.append(f"{index['name']} {release['version']}")
    return late


def bad(found):
    return {f"{f['name']} {f['check']['version']}": f["check"]["why"] for f in found if f["check"]["result"] != "proved"}


def main():
    match sys.argv[1:]:
        case [home, *how] if how in ([], ["--now"], ["--look"]):
            home = pathlib.Path(home).resolve()
        case _:
            sys.exit(__doc__)
    now, place = int(time.time()), home / "prove.json"
    state = inbox.load(place) or {"at": 0, "bad": {}, "stopped": None}
    say = lambda *words: print(time.strftime("%F %T"), *words, flush=True)
    if not how and now - state["at"] < 18 * 3600:
        return
    with open(home / "proving.lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return say("another run is on")
        if place_ := quiet(home):
            return say(f"put off: {place_} is there, so somebody needs the machine")
        try:
            found = job(home, how == ["--look"])
        except (Stop, SystemExit, Exception) as error:
            why = str(error) or repr(error)
            say("stopped:", why)
            if why != state["stopped"]:
                keep.notify(["Proving the den again stopped: " + why[:150]])
            if how != ["--look"]:
                inbox.write(place, {**state, "stopped": why})
            sys.exit(1)
        now_bad = bad(found)
        say(f"{len(found)} releases proved again in {(int(time.time()) - now) // 60} min, {len(found) - len(now_bad)} passed")
        for at, why in now_bad.items():
            say(f"  {at}: {why}")
        newest = newest_blood()
        late = behind(home / "shelf-published", newest) if newest else []
        if late:
            say(f"Blood {newest} is out, and {len(late)} releases weren't counted with it: {', '.join(late)}")
        if how != ["--look"]:
            if late and state.get("blood") != newest:
                keep.notify([f"Blood {newest} is out. {len(late)} releases in the den wait to be counted again"])
            keep.notify([f"{at} isn't proved any more" for at in now_bad if at not in state["bad"]] + [f"{at} is proved again" for at in state["bad"] if at not in now_bad])
            inbox.write(place, {"at": now, "bad": now_bad, "stopped": None, "blood": newest or state.get("blood")})


if __name__ == "__main__":
    main()
