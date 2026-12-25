#!/usr/bin/env python3
import unittest
from unittest import mock

import keep
from keep import choose, why_ask

OWNERS = {"shape": {"me": "den:1"}, "shape_draw": {"me": "den:1"}, "zlib_codec": {"you": 27}}
DEN = {"shape": [{"version": "1.0.0", "caps": []}], "shape_draw": [{"version": "1.0.0", "caps": ["io"]}], "zlib_codec": [{"version": "0.1.0", "caps": []}]}


def upload(name, account=1, caps=(), version="1.1.0", needs=(), license="MIT"):
    return {"id": f"{name}-{version}", "name": name, "version": version, "account": account, "handle": "me", "state": "waiting",
            "meta": {"version": version, "caps": list(caps), "license": license, "dependencies": {n: "^1" for n in needs}}}


class Test(unittest.TestCase):
    def goes(self, *a, **k):
        self.assertEqual(why_ask(upload(*a, **k), DEN, OWNERS), [])

    def asks(self, why, *a, **k):
        self.assertRegex("; ".join(why_ask(upload(*a, **k), DEN, OWNERS)), why)

    def test_by_itself(self):
        self.goes("shape")
        self.goes("shape_draw", caps=["io"])
        self.goes("shape_text")
        self.goes("polygon_area")

    def test_new_author(self):
        self.asks("nothing of this account", "polygon_area", account=2)
        self.asks("nothing of this account", "shape", account=2)
        # 1 isn't 11, and a GitHub number isn't an account here.
        self.asks("nothing of this account", "polygon_area", account=11)
        self.asks("nothing of this account", "polygon_area", account=27)

    def test_what_it_may_do(self):
        self.asks("newly use: foreign", "shape_draw", caps=["foreign", "io"])
        self.asks("newly use: io", "shape", caps=["io"])
        self.asks("newly use: axioms", "polygon_area", caps=["axioms"])

    def test_names(self):
        self.asks("single word", "polygon")
        self.asks("close to `zlib_codec`", "zlib_fast")
        self.asks("close to `zlib_codec`", "zlip_codec")
        self.asks("pull request", "zlib_codec")

    def test_license(self):
        self.asks("no license", "shape", license=" ")

    def test_what_waits_holds_others(self):
        one, two, three = upload("polygon", version="1.0.0"), upload("shape_text", needs=["polygon"]), upload("shape")
        go, wait = choose([one, two, three], set(), DEN, OWNERS)
        self.assertEqual([u["name"] for u in go], ["shape"])
        self.assertRegex(wait["shape_text-1.1.0"]["why"][0], "needs polygon")
        go, wait = choose([one, two, three], {"polygon-1.0.0"}, DEN, OWNERS)
        self.assertEqual((len(go), wait), (3, {}))

    def test_says_why_once(self):
        there, said = {**upload("polygon"), "why": None}, []

        def ask(path, say=None):
            if say is None:
                return [there]
            said.append((path, say))
            there["why"] = say["why"]

        wait = {there["id"]: {"why": ["one", "two"]}, "gone": {"why": ["x"]}}
        with mock.patch.object(keep.inbox, "ask", ask):
            keep.held(wait)
            keep.held(wait)
            keep.held({})
        self.assertEqual(said, [("releases/polygon-1.1.0", {"state": "waiting", "why": "one; two"})])


if __name__ == "__main__":
    unittest.main()
