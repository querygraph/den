#!/usr/bin/env python3
"""Tell the den's pages who sent what: people.py SHELF

It writes SHELF/assets/people.json, from which `rat den site` makes the strip of the latest submitters. Whose a scute is
comes from owners/. people.json here has the rest, by hand: which accounts are one person's, who sent the Blood packages
(drops) and the OCaml packages (voxies), who makes the roxies, and with "hide" who doesn't want to be shown.
"""
import json, pathlib, sys

here = pathlib.Path(__file__).resolve().parent.parent
load = lambda path: json.loads(path.read_text())


def people(owners, known):
    """`owners` has the accounts of each name: a GitHub login with its number, or a name chosen for the den with `den:N`."""
    out, whose = [], {}
    for one in known:
        person = {k: one[k] for k in ("name", "link", "drops", "voxies", "roxies") if k in one} | {"scutes": []}
        whose |= {account: person for account in one.get("accounts", [])}
        if not one.get("hide"):
            out.append(person)
    for name, accounts in sorted(owners.items()):
        # The first is who sent it. An owner can add others later.
        login, account = next(iter(accounts.items()))
        if account not in whose:
            whose[account] = {"name": login, "scutes": []}
            out.append(whose[account])
        person = whose[account]
        person["scutes"].append(name)
        # Only a GitHub login is checked against its number. A name chosen for the den could be somebody else's there.
        if type(account) is int:
            person.setdefault("link", f"https://github.com/{login}")
    return {"format": 1, "people": out}


def write(shelf, owners=here / "owners"):
    said = people({p.stem: load(p) for p in pathlib.Path(owners).glob("*.json")}, load(here / "people.json"))
    path = pathlib.Path(shelf) / "assets/people.json"
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(said, indent=1, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    if len(sys.argv) != 2 or not (pathlib.Path(sys.argv[1]) / "index").is_dir():
        sys.exit(__doc__)
    write(sys.argv[1])
