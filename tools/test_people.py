#!/usr/bin/env python3
import pathlib, tempfile, unittest

import people


class Test(unittest.TestCase):
    def of(self, owners, known=()):
        return {p.pop("name"): p for p in people.people(owners, known)["people"]}

    def test_a_github_login_has_a_link_and_a_chosen_name_none(self):
        self.assertEqual(self.of({"shape": {"me": 27}, "circle": {"you": "den:2"}, "area": {"me": 27, "you": "den:2"}}), {
            "me": {"scutes": ["area", "shape"], "link": "https://github.com/me"}, "you": {"scutes": ["circle"]}})

    def test_the_same_name_can_be_two_people(self):
        said = people.people({"shape": {"me": 27}, "circle": {"me": "den:2"}}, [])["people"]
        self.assertEqual([(p["name"], p.get("link")) for p in said], [("me", None), ("me", "https://github.com/me")])

    def test_what_the_keeper_knows(self):
        known = [{"name": "me", "accounts": [27, "den:1"], "drops": ["ferry"], "voxies": ["tally"]}, {"name": "Rox", "link": "https://a.example/", "roxies": True},
                 {"name": "you", "accounts": ["den:2"], "hide": True}]
        self.assertEqual(self.of({"shape": {"me": 27}, "circle": {"me": "den:1"}, "area": {"you": "den:2"}}, known), {
            "me": {"scutes": ["circle", "shape"], "drops": ["ferry"], "voxies": ["tally"], "link": "https://github.com/me"},
            "Rox": {"scutes": [], "link": "https://a.example/", "roxies": True}})

    def test_this_den(self):
        with tempfile.TemporaryDirectory() as shelf:
            people.write(shelf)
            said = people.load(pathlib.Path(shelf) / "assets/people.json")["people"]
        names = [n for p in said for n in p["scutes"]]
        self.assertEqual(sorted(names), sorted(p.stem for p in (people.here / "owners").glob("*.json")))


if __name__ == "__main__":
    unittest.main()
