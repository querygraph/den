#!/usr/bin/env python3
"""The nightly run against a den in a folder, with a rat that only pretends."""
import contextlib, io, json, os, pathlib, sys, tempfile, threading, time, unittest
from unittest import mock

import keep, prove

RAT = """#!/usr/bin/env python3
import json, os, pathlib, sys, time
if sys.argv[1] == "setup":
    assert sys.argv[2:] == ["--show", "--json"]
    worker = os.environ.get("RAT_WORKER")
    name = "rat-0123456789abcdef" + ("-" + worker if worker else "")
    count = os.environ.get("COUNT", os.environ.get("RAT_WORKER_CPUS"))
    print(json.dumps(dict(format=os.environ.get("SETUP_FORM", "rat-setup-1"),
                          container=os.environ.get("CONTAINER", name), worker=os.environ.get("NAME", worker), ready=None,
                          requested_cpus=int(count) if count else None)))
    sys.exit(0)
do, shelf = sys.argv[2], pathlib.Path(sys.argv[3])
log = pathlib.Path(os.environ["LOG"]); log.write_text((log.read_text() if log.exists() else "") + do + "\\n")
if do == "reprove":
    how = os.environ["HOW"]
    if how == "slow": time.sleep(8)
    if how == "down": sys.exit("Docker isn't running")
    result = {"version": "0.1.0", "result": "failed" if how == "bad" else "proved", "why": "error: x" if how == "bad" else ""}
    (shelf / "assets").mkdir(exist_ok=True)
    (shelf / "assets/proofs.json").write_text(json.dumps({"packages": {"a": [result]}}))
    if "MEANWHILE" in os.environ: pathlib.Path(os.environ["MEANWHILE"]).write_text("new")
    found, form = [{"name": "a", "check": result}], os.environ.get("FORM", "rat-reprove-1")
    print(json.dumps(found if form == "list" else {"format": form, "releases": found}))
if do == "sign": (shelf / "den.signed").write_text("signed " + str(time.time()))
"""


class Test(unittest.TestCase):
    def setUp(self):
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.home = home = pathlib.Path(place.name, "home").resolve()
        (home / "shelf-published/index").mkdir(parents=True)
        (home / "shelf-published/den.signed").write_text("old")
        (home / "rat").write_text(RAT)
        (home / "rat").chmod(0o755)
        for name in ("preflight", "upload"):
            (home / f"{name}.sh").write_text(f'echo {name} >> "$LOG"\n')
        # A docker that has a container of rat's and one of somebody else's.
        (home / "bin").mkdir()
        (home / "bin/docker").write_text('#!/bin/sh\n[ "$1" = ps ] && echo "rat-0123456789abcdef other rat-foundation rat-0123456789abcdef-cp rat-0123456789abcdef-cp-old rat-ffffffffffffffff-cp rat-1111111111111111" || echo "$*" >> "$LOG.docker"\n')
        (home / "bin/docker").chmod(0o755)
        self.log, self.told = home / "log", []
        env = {"RAT": str(home / "rat"), "LOG": str(self.log), "HOW": "good", "DEN_KEY": "k", "HOME": place.name, "PATH": f"{home}/bin:{os.environ['PATH']}"}
        for patch in (mock.patch.dict(os.environ, env), mock.patch.object(keep, "notify", self.told.extend)):
            patch.start()
            self.addCleanup(patch.stop)
        os.environ.pop("RAT_WORKER", None)
        os.environ.pop("RAT_WORKER_CPUS", None)
        self.blood = None
        self.is_online = lambda: keep.digest(home / "shelf-published/den.signed")

    def go(self, *how, **env):
        out = io.StringIO()
        with mock.patch.dict(os.environ, env), mock.patch.object(keep, "online", lambda: self.is_online()), mock.patch.object(
            prove, "newest_blood", lambda: self.blood
        ), mock.patch.object(
            sys, "argv", ["prove.py", str(self.home), *how]
        ), contextlib.redirect_stdout(out):
            try:
                prove.main()
                code = 0
            except SystemExit as end:
                code = end.code
        return code, out.getvalue()

    def did(self):
        return self.log.read_text().split() if self.log.exists() else []

    def record(self, shelf="shelf-published"):
        return json.loads((self.home / shelf / prove.RECORD).read_text())["packages"]["a"][0]["result"]

    def test_a_night(self):
        code, said = self.go()
        self.assertEqual((code, self.did()), (0, ["reprove", "site", "sign", "check", "preflight", "upload"]))
        self.assertIn("1 releases proved again", said)
        self.assertEqual(self.record(), "proved")
        # The same night again does nothing, and --now does.
        self.assertEqual(self.go(), (0, ""))
        self.assertEqual(len(self.did()), 6)
        self.go("--now")
        self.assertEqual(len(self.did()), 12)
        self.assertEqual(self.told, [])

    def test_the_form_of_the_answer(self):
        # An older rat gives a bare list. A form that nobody here knows is no result.
        self.assertEqual((self.go("--now", FORM="list")[0], self.record()), (0, "proved"))
        before = (self.home / "shelf-published/den.signed").read_text()
        code, said = self.go("--now", FORM="rat-reprove-2")
        self.assertEqual((code, self.did()[-1]), (1, "reprove"))
        self.assertIn("doesn't know: rat-reprove-2", said)
        self.assertEqual((self.home / "shelf-published/den.signed").read_text(), before)

    def test_a_failure_is_published_and_told_once(self):
        for _ in range(2):
            code, said = self.go("--now", HOW="bad")
            self.assertEqual((code, self.record()), (0, "failed"))
            self.assertIn("a 0.1.0: error: x", said)
        self.go("--now")
        self.assertEqual(self.told, ["a 0.1.0 isn't proved any more", "a 0.1.0 is proved again"])

    def test_no_prover_is_no_result(self):
        for _ in range(2):
            code, said = self.go(HOW="down")
            self.assertEqual((code, self.did()[-1]), (1, "reprove"))
        self.assertIn("Docker isn't running", said)
        self.assertEqual(len(self.told), 1)
        self.assertFalse((self.home / "shelf-published" / prove.RECORD).exists())
        self.assertEqual(self.go()[0], 0, "the next night tries again")

    def test_a_look_publishes_nothing(self):
        self.assertEqual(self.go("--look")[0], 0)
        self.assertNotIn("upload", self.did())
        self.assertEqual(self.record("look"), "proved")
        self.assertFalse((self.home / "shelf-published" / prove.RECORD).exists() or (self.home / "prove.json").exists())

    def test_others_have_the_machine(self):
        turn = self.home.parent / ".bench-turn"
        for place in (self.home / "HOLD", turn):
            place.mkdir()
            code, said = self.go("--now")
            self.assertEqual((code, self.did()), (0, []))
            self.assertIn("put off", said)
            place.rmdir()
        # In the middle of a run it stands still, and then goes on.
        docker = pathlib.Path(f"{self.log}.docker")
        docker.unlink(missing_ok=True)
        threading.Timer(1, turn.mkdir).start()
        threading.Timer(5, turn.rmdir).start()
        code, said = self.go("--now", HOW="slow")
        self.assertEqual((code, self.did()[-1]), (0, "upload"))
        # Whatever is paused when a run begins was left by one that was killed.
        self.assertEqual(docker.read_text().split("\n")[:3], [f"{do} rat-0123456789abcdef" for do in ("unpause", "pause", "unpause")])

    def test_only_the_named_worker_is_resumed(self):
        code, said = self.go("--look", RAT_WORKER="cp", RAT_WORKER_CPUS="2")
        self.assertEqual(code, 0, said)
        self.assertEqual(pathlib.Path(f"{self.log}.docker").read_text().splitlines(), ["unpause rat-0123456789abcdef-cp"])

    def test_unknown_and_inconsistent_setup_do_not_touch_any_container(self):
        for args in (dict(SETUP_FORM="rat-setup-2"), dict(NAME="other"), dict(COUNT="1"), dict(CONTAINER="rat-0123456789abcdef"),
                     dict(CONTAINER="rat-0123456789abcdef-cp-old"), dict(CONTAINER="unrelated")):
            with self.subTest(args=args):
                code, said = self.go("--look", RAT_WORKER="cp", **args)
                self.assertEqual(code, 1, said)
                self.assertEqual(self.did(), [])
                self.assertFalse(pathlib.Path(f"{self.log}.docker").exists())

    def test_turn_while_the_worker_starts(self):
        name = "rat-0123456789abcdef-cp"
        with mock.patch.object(prove, "worker", return_value=name), mock.patch.object(prove, "quiet", side_effect=[True, True, False]), (
            mock.patch.object(prove.subprocess, "Popen")
        ) as run, mock.patch.object(keep, "run", side_effect=["", "other", name, "", name, ""]) as docker, mock.patch.object(
            json, "load", return_value=[]
        ):
            process = run.return_value
            process.returncode = 0
            process.poll.side_effect = [None, None, None, 0, 0]
            self.assertEqual(prove.prove(self.home, self.home), [])
            actions = [call.args for call in docker.call_args_list if call.args[1] != "ps"]
            self.assertEqual(actions, [("docker", "pause", name), ("docker", "unpause", name)])

    def test_a_pause_error_ends_the_job(self):
        with mock.patch.object(prove, "worker", return_value="rat-0123456789abcdef-cp"), mock.patch.object(
            prove, "quiet", return_value=True
        ), mock.patch.object(prove.subprocess, "Popen") as run, mock.patch.object(
            prove, "still", side_effect=[False, keep.Stop("pause failed")]
        ):
            process = run.return_value
            process.poll.return_value = None
            with self.assertRaisesRegex(keep.Stop, "pause failed"):
                prove.prove(self.home, self.home)
            process.terminate.assert_called_once()
            process.wait.assert_called_once()

    def test_what_came_in_meanwhile_stays(self):
        self.go("--now", MEANWHILE=str(self.home / "shelf-published/index/new.json"))
        self.assertTrue((self.home / "shelf-published/index/new.json").exists())
        self.assertEqual(self.record(), "proved")

    def test_another_den_is_left_alone(self):
        self.is_online = lambda: "other"
        code, said = self.go("--now")
        self.assertEqual((code, self.did()), (1, ["reprove"]))
        self.assertIn("isn't the den that is online", said)
        self.assertEqual([p.name for p in self.home.iterdir() if p.name.startswith("tmp")], [], "nothing is left behind")

    def test_a_newer_blood_is_told_once(self):
        shelf = self.home / "shelf-published"
        for place, value in {
            "index/ferry": {"name": "ferry", "versions": [{"version": v, "report": "r", "yanked": y} for v, y in (("0.1.0", "old"), ("0.2.0", None))]},
            "reports/r": {"compiler": "blood 0.0.9 (x)"},
        }.items():
            keep.inbox.write(shelf / f"blood/{place}.json", value)
        self.assertEqual(self.go("--now")[0], 0, "no answer about Blood is no fault")
        self.blood = "0.0.9"
        self.assertNotIn("Blood", self.go("--now")[1])
        self.blood = "0.0.10"
        for _ in range(2):
            self.assertIn("Blood 0.0.10 is out, and 1 releases weren't counted with it: ferry 0.2.0", self.go("--now")[1])
        self.assertEqual(len(self.told), 1)
        count = lambda blood: {"version": "0.2.0", "compiler": f"blood {blood}"}
        (shelf / "assets/proofs.json").write_text(json.dumps({"packages": {}, "counts": {"ferry": [count("0.0.9"), count("0.0.10")]}}))
        self.assertEqual(prove.behind(shelf, "0.0.10"), [])
        self.assertEqual(prove.behind(shelf, "0.1.0"), ["ferry 0.2.0"])

    def test_somebody_elses_record(self):
        place = self.home / "shelf-published/assets"
        place.mkdir()
        code, said = self.go("--now", MEANWHILE=str(place / "proofs.json"))
        self.assertEqual((code, self.did()), (1, ["reprove"]))


if __name__ == "__main__":
    unittest.main()
