#!/usr/bin/env python3
"""Replay the two reviewed Vacuous modules, optionally through a private Den."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "tools/soundness.lock"
VERSION = "0.88.0"
# Review these reports and the tool lock before running. Never execute new registry inputs.
REPORTS = {
    "vacuous-optional": "2c0032a26145cb9b2d8312b0fe1e7ed6b02dc8e87bcd8e3ace1ccff3c4a541ba",
    "vacuous-core": "941436d7a8d8c76ae03d7c1eee0fb0f8b0869ee868bac9c48bbd4fb773e4cd59",
}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def inputs(source):
    """Accept only the reviewed payloads, from the checkout or a pair of rat fetches."""
    modules = {}
    for name, digest in REPORTS.items():
        if source is None:
            report = ROOT / "soundness/reports" / (digest + ".json")
            files = ROOT / "soundness/pkg" / name / VERSION
            index = json.loads((ROOT / "soundness/index" / (name + ".json")).read_text())
            check(any(r["version"] == VERSION and r["report"] == digest for r in index["versions"]),
                  f"No reviewed release of {name}")
        else:
            report = source / name / "report.json"
            files = source / name / "files"
        check(sha(report) == digest, f"Unreviewed report for {name}")
        meta = json.loads(report.read_text())
        check(set(meta["files"]) == {p.name for p in files.iterdir()}, f"Unexpected files in {files}")
        for key, want in meta["files"].items():
            path = files / key
            check(path.is_file() and not path.is_symlink() and sha(path) == want, f"Changed {path}")
        evidence = json.loads((files / "evidence.json").read_text())
        check(sha(LOCK) == evidence["tools_sha256"], "Changed tool lock")
        check(meta["claims"] == [{k: evidence[k] for k in ("name", "statement", "scope", "evidence")}]
              and meta["tests"] == evidence["tests"], "Report and evidence disagree")
        modules[name] = report, files, evidence
    return modules


def tools(cache, work, modules):
    libraries = {key: [] for key in ("shared", "proscala", "soundness")}
    supplied = {p.name: p for _, files, _ in modules.values() for p in files.glob("*.jar")}
    for row in LOCK.read_text().splitlines():
        group, digest, url = row.split()
        filename = url.split("/")[-1]
        path = supplied.get(filename, cache / filename)
        if not path.exists():
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as pending:
                download = Path(pending.name)
            try:
                subprocess.run(["curl", "-fsSL", "--retry", "2", url, "-o", download], check=True)
                check(sha(download) == digest, f"Digest mismatch for {filename}")
                download.replace(path)
            finally:
                download.unlink(missing_ok=True)
        check(sha(path) == digest, f"Digest mismatch for {filename}")
        if group == "proscala":
            with tarfile.open(path) as archive:
                for name in ("scala3-compiler", "scala3-interfaces", "tasty-core",
                             "scala-library", "scala3-library", "proscala-library"):
                    jar = work / (name + ".jar")
                    jar.write_bytes(archive.extractfile("lib/" + jar.name).read())
                    libraries[group].append(jar)
        else:
            libraries[group].append(path)
    return libraries


def replay(modules, cache):
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        jars = tools(cache, work, modules)
        runtime = [p for p in jars["proscala"] if "library" in p.name]

        def cp(paths):
            return os.pathsep.join(map(str, paths))

        def output(*args):
            return subprocess.check_output(args, text=True, cwd=work, stderr=subprocess.STDOUT).strip()

        scalac = ["java", "-cp", cp(jars["proscala"] + jars["shared"]), "dotty.tools.dotc.Main"]
        compiler = output(*scalac, "-version").split(" -- ")[0]
        lean = output("lean", "--version")
        check(lean.startswith("Lean (version 4.37.1,"), "Use Lean 4.37.1")
        for name, (_, files, evidence) in modules.items():
            check(compiler == evidence["compiler"], f"Unexpected compiler {compiler}")
            proof = output("lean", "-DwarningAsError=true", files / "Proof.lean")
            check(proof == evidence["lean_result"] == f"'{evidence['name']}' does not depend on any axioms", proof)
            paths = runtime + [p for p in jars["soundness"]
                               if name != "vacuous-optional" or not p.name.startswith("vacuous-core-")]
            classes = work / name
            classes.mkdir()
            subprocess.run(scalac + evidence["flags"] + ["-cp", cp(paths), "-d", classes, files / "Check.scala"],
                           cwd=work, check=True)
            result = output("java", "-cp", cp([classes] + paths), "Check")
            check(result == evidence["jvm_output"] == f"{evidence['tests']} {evidence['control']}",
                  f"Unexpected JVM results for {name}: {result}")
            print(f"{name}: {proof}. Passed {evidence['tests']:,} JVM cases, "
                  f"detected {evidence['control']:,} deliberate differences.", flush=True)


def stage(out, cache):
    """Leave only checked inputs for the keeper. No signing key or registry required."""
    out.mkdir(parents=True)
    for name, (report, files, _) in inputs(None).items():
        shutil.copytree(files, out / name / "files")
        shutil.copyfile(report, out / name / "report.json")
    replay(inputs(out), cache)


def demo(out, cache):
    out.mkdir(parents=True)
    registry = out / "registry"
    for folder in ("index", "pkg"):
        shutil.copytree(ROOT / folder, registry / folder)
    shutil.copyfile(ROOT / "people.json", registry / "people.json")
    env = dict(os.environ, RAT_DEN=str(registry), RAT_CACHE=str(out / "client-cache"))
    rat = shutil.which(env.get("RAT", "rat"))
    check(rat, "Set RAT to the path to a Soundness-capable rat executable")
    rat = Path(rat).resolve()

    def run(*args):
        result = subprocess.check_output([rat, *args], env=env, text=True, cwd=out)
        print(result, end="", flush=True)
        return result

    def sign():
        run("den", "check", registry)
        run("den", "site", registry)
        run("den", "sign", registry, "--key", key)

    stage(out / "checked", cache)
    for name in REPORTS:
        run("den", "soundness", registry, out / "checked" / name)

    with tempfile.TemporaryDirectory() as directory:
        key = Path(directory) / "demo.key"
        env["RAT_DEN_KEY"] = run("den", "keygen", key).strip()
        (out / "den.pub").write_text(env["RAT_DEN_KEY"] + "\n")
        sign()
        found = run("search", "soundness:")
        fetched = out / "fetched"
        for name in REPORTS:
            check("soundness:" + name in found, f"{name} missing in search")
            run("soundness", "fetch", "soundness:" + name, "--version", VERSION, "--out", fetched / name)
        replay(inputs(fetched), cache)
        run("den", "recount", registry, *(fetched / name for name in REPORTS))
        sign()
        for name in REPORTS:
            info = run("info", "soundness:" + name)
            check("Recheck " in info, f"Missing recheck of {name}")
    print(f"Private Den in {registry}. The temporary signing key has been removed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache/den-soundness")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--input", type=Path, help="Directory with a Rat fetch of each reviewed module")
    mode.add_argument("--stage", type=Path, help="Prepare both checked intake folders in a new directory")
    mode.add_argument("--demo", type=Path, help="Create and exercise a private Den in a new directory")
    args = parser.parse_args()
    cache = args.cache.resolve()
    cache.mkdir(exist_ok=True, parents=True)
    try:
        if args.stage:
            stage(args.stage.resolve(), cache)
        elif args.demo:
            demo(args.demo.resolve(), cache)
        else:
            replay(inputs(args.input.resolve() if args.input else None), cache)
    except subprocess.CalledProcessError as error:
        if error.output:
            print(error.output, file=sys.stderr)
        raise
