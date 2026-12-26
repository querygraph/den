#!/usr/bin/env python3
"""Continuous proving: prove the den's scutes again from nothing, and publish the record of what came out.

    prove.py HOME          the nightly run. It does nothing if a run went through in the last 18 hours
    prove.py HOME --now    a run at once
    prove.py HOME --look   a run at once that leaves the new den in HOME/look and publishes nothing

HOME is the same folder that keep.py has, with the same settings. The proving works on a copy, so uploads go on meanwhile. Only the
publishing at the end holds the den's lock. While HOME/HOLD or ~/.bench-turn exists, somebody needs the machine: then this doesn't
begin, and a run that has begun stands still, with the prover's container paused, until that is gone.

A proof that fails is a result, and goes on the package's page. What keeps the prover from working is none, and changes nothing.
"""
import fcntl, json, os, pathlib, re, shutil, subprocess, sys, tempfile, time

import inbox, keep
from keep import Stop

RECORD = "assets/proofs.json"
LONGEST = 4 * 3600


def quiet(home):
    """What says that somebody else needs the machine, if anything does."""
    return next((place for place in (home / "HOLD", pathlib.Path.home() / ".bench-turn") if place.exists()), None)


def still(on):
    """Pause rat's own containers, or let them go on."""
    state, do = ("running", "pause") if on else ("paused", "unpause")
    said = subprocess.run(["docker", "ps", "--filter", f"status={state}", "--format", "{{.Names}}"], capture_output=True, text=True).stdout
    for name in said.split():
        if re.fullmatch("rat-[0-9a-f]{16}", name):
            subprocess.run(["docker", do, name], capture_output=True)


def copy(shelf, to):
    # A clone takes no time and no room, where the disk can do that.
    if sys.platform != "darwin" or subprocess.run(["cp", "-Rc", shelf, to], capture_output=True).returncode:
        shutil.rmtree(to, ignore_errors=True)
        shutil.copytree(shelf, to)


def prove(home, shelf):
    """What the prover said about each release: a list of names and checks."""
    with tempfile.TemporaryFile("w+") as out, tempfile.TemporaryFile("w+") as err:
        going = subprocess.Popen([os.environ.get("RAT", "rat"), "den", "reprove", str(shelf), "--json"], stdout=out, stderr=err)
        end, paused = time.time() + LONGEST, False
        try:
            while going.poll() is None:
                if time.time() > end:
                    raise Stop(f"it took more than {LONGEST // 3600} hours")
                if paused != bool(quiet(home)):
                    paused = not paused
                    still(paused)
                try:
                    going.wait(2)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if paused:
                still(False)
            # rat ends what it started in the container when it ends itself.
            if going.poll() is None:
                going.terminate()
                going.wait()
        out.seek(0), err.seek(0)
        if going.returncode:
            raise Stop(f"rat den reprove failed: {err.read().strip()[-1500:]}")
        return json.load(out)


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
        # A run that was killed may have left it so.
        still(False)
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
        if how != ["--look"]:
            keep.notify([f"{at} isn't proved any more" for at in now_bad if at not in state["bad"]] + [f"{at} is proved again" for at in state["bad"] if at not in now_bad])
            inbox.write(place, {"at": now, "bad": now_bad, "stopped": None})


if __name__ == "__main__":
    main()
