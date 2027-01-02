# The den

[den.rattle.fast](https://den.rattle.fast) is a registry for [Rattle](https://github.com/anthropics/rattle). Its packages are called scutes. You publish one with an account at [publish.rattle.fast](https://publish.rattle.fast), or by pull request here. You need [rat](https://github.com/querygraph/rat) 0.2.0 or newer, and Docker.

**New here?** [How to publish, step by step](https://github.com/querygraph/rat/blob/main/guide/5-publishing.md#the-public-den), also at [fp.ms/rat-publish](https://fp.ms/rat-publish). It's a chapter of [The Rat Guide](https://firstpair.org/books/rat/).

The den also has Rust crates. [Rox](https://github.com/querygraph/rox) checks those, and they aren't in this repository.

<a id="soundness-modules"></a>

## Moxies

We call a Soundness module in the den a **moxie**. The [Moxies shelf](soundness/index) holds two modules from the [Vacuous project](https://github.com/propensive/soundness/blob/0.88.0/build.tel#L4627-L4646). Each of these moxies carries the statement, scope and Lean proof of each claim. The JVM tests exercise the released JAR. The proofs cover hand-written models and establish no equivalence between those models and the bytecode.

| Moxie | What the model proves | JVM cases |
| --- | --- | ---: |
| [`soundness:vacuous-optional`](soundness/pkg/vacuous-optional/0.88.0) | When keep and clear both become `Unset`, no decoder can recover both outcomes for a present value. | 65,792 |
| [`soundness:vacuous-core`](soundness/pkg/vacuous-core/0.88.0) | For pure total functions and non-`Unset` payloads and mapped values, mapping with `let` then folding with `lay` gives the value of a single composed fold. | 65,792 |

The [0.88.0 JARs](https://github.com/propensive/soundness/releases/tag/0.88.0) and referenced Scala source files come unchanged from Jon Pretty and Propensive OÜ under Apache 2.0. Each folder adds a license, `Proof.lean`, `Check.scala` and `evidence.json` with the source link, tool versions, hashes, test domain and deliberate errors that the tests detected. These modules are native to Soundness. For a Scala conversion, use [Proof Lineage](https://querygraph.ai/proof-lineage/) to record the original behavior, each mapping, and the checks that survived or changed.

### Run a private copy

Use Python 3.10+, curl, a JDK with Java 17 support and Lean 4.37.1. From this repository, build [Rat with Soundness support](https://github.com/querygraph/rat/commit/db7a4b02511b81dfcb5ee478173ba96cfc6f2cbc) and give the demo a new directory outside the checkout.

```sh
cargo install --locked --git https://github.com/querygraph/rat --rev db7a4b02511b81dfcb5ee478173ba96cfc6f2cbc --root ../demo-rat
export PATH="$PWD/../demo-rat/bin:$PATH"
python3 tools/soundness.py --demo ../demo-den
export RAT_DEN="$PWD/../demo-den/registry"
export RAT_DEN_KEY="$(cat ../demo-den/den.pub)"
export RAT_CACHE="$PWD/../demo-den/client-cache"
rat search soundness:
rat info soundness:vacuous-core
rat soundness fetch soundness:vacuous-optional --version 0.88.0 --out ../optional
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$RAT_DEN"
```

Open [the local shelf](http://127.0.0.1:8765/soundness/index.html). The demo copies the scutes, checks both modules, admits them with Rat, generates the pages and signs with a disposable key. It then fetches both modules, repeats the checks on the retrieved files, records the rechecks and signs again. It deletes the temporary secret key and leaves the public key beside the registry.

### Check a release

Review [the worker](tools/soundness.py), its two pinned [reports](soundness/reports) and the [tool lock](tools/soundness.lock) before running it. The first run downloads missing dependencies into `~/.cache/den-soundness`. Use `--cache DIR` for a prefilled cache. The worker accepts only the reviewed files. Rat itself checks signatures and hashes without running the submitted code.

```sh
python3 tools/soundness.py                        # check the files in this checkout
python3 tools/soundness.py --input ../demo-den/fetched  # repeat on both Rat downloads
python3 tools/soundness.py --stage ../checked    # prepare both intake folders
```

Run the worker away from the signing key. After a successful run, use `rat den soundness SHELF ../checked/vacuous-optional` and `rat den soundness SHELF ../checked/vacuous-core` on a working copy of the current Den. Run `rat den check SHELF --base PREVIOUS` and `rat den site SHELF` before the normal keeper signing and upload. For an existing release use `rat den recount` after a fresh check. The scute intake job does not import this shelf.

## Publish a scute

1. Log in at [publish.rattle.fast](https://publish.rattle.fast) with GitHub or Google.
2. Make a token on your account's page, run `rat login`, and paste it.
3. In your package, run `rat publish`.

rat proves the package and sends it. For a workspace, it does that for each library that the den doesn't have yet. Your account's page says how far it is, and why if it's refused.

## Or by pull request

Fork this repository and clone it beside your package. Then, in your package:

```sh
rat publish --to ../den
```

rat proves the package and puts it in `pkg/` and `index/`.

If the name is new, say that it's yours. In the den's folder, for a package called `shape`:

```sh
gh api user -q '{(.login): .id}' > owners/shape.json
```

That writes your login and your account's number, such as `{"alexy": 27491}`. Commit all of it, and open a pull request.

A name that came by pull request belongs to that GitHub account. Log in with it at publish.rattle.fast, and you can publish the next release from there too. A name that was first published there gets its releases only from there.

## What happens then

1. The name has to be yours, nothing published may change, the version number has to fit the contracts, and the package needs a license. Then each new release is proved again, in a container without a network. GitHub does this for a pull request, and the keeper for an upload.
2. A keeper reads it, or it goes on by itself: see below.
3. The den's new list is signed and uploaded from a machine of the keeper's. What came by pull request is proved there again first. The key isn't on GitHub or at the publishing service, so nothing is in the den until this is done.

### What a keeper reads

An upload goes into the den without anybody reading it if it passes every check and its account already has something in the den. A keeper reads it first, and that can take some days, if:

- it's the first package of its account, or its name first came by pull request,
- it may do something that the release before it didn't: IO, foreign code or axioms. For a new package, that is any of these,
- its name is new and a single word, or close to somebody else's,
- its license or the license's text is missing,
- it needs a package that waits itself.

The den's front page shows who sent something lately: the GitHub login of a pull request, or the name that you chose at publish.rattle.fast. If you'd rather not be shown there, open an issue.

A keeper reads every pull request. The 72 hours that rat waits before it picks a new release begin when it's in the den.

If a pull request's package uses one of the den's Rust crates, GitHub can't prove it, since those aren't here. The check says so, and the keeper proves it.

## Rules

- **Only what is proved.** Each scute is proved with the Rattle that rat uses. If yours can't be yet, open an issue.
- **A name belongs to the account that first published it.** If it came by pull request, its owners can add others to `owners/NAME.json`. Take a name that says what the package does. A name that is very general, or that only keeps others from it, may be refused.
- **Your own work, or work that you may pass on.** The license has to allow everybody to copy, change and share it, and its text has to be in the package. If you publish somebody else's code, name them, and say what you changed.
- **A release never changes and never goes.** To keep new projects off a bad one, run `rat den yank . NAME VERSION "why"` here and open a pull request, or open an issue if you publish at publish.rattle.fast. The only exception is what the den may not hold by law, or what does harm.
- **Say what it may do.** rat lists by itself whether a package does IO, calls foreign code or assumes axioms. Don't hide it.

A proof says that the code keeps its contracts. It doesn't say that the contracts are what you want, or that a package means well. Being in the den isn't a recommendation.

If a package breaks these rules, or a name is yours by right, open an issue.

## For the keeper

Alexy Khrabrov is the public Den’s keeper. Public releases carry his signature, including releases prepared by his agents.

```sh
tools/keep.py run HOME        # what the job runs: publish what may go in by itself. With an ID, also that upload
tools/keep.py show HOME       # what waits for the keeper, and why
tools/prove.py HOME           # the nightly run: prove every scute again, publish the record, and say when a newer Blood is out. With --look it publishes nothing
tools/inbox.py pull SHELF     # by hand: check and prove the uploads that wait, then read and commit them
tools/admit.py SHELF          # take in what was merged: prove it, and date it today
tools/people.py SHELF         # write who sent what, for the front page. admit.py and the job do this too
rat den sign SHELF --key KEY  # KEY is never in this repository
```

Give the nightly check its own prover on a shared machine. For example, set
`RAT_WORKER=night` and `RAT_WORKER_CPUS=2` in the environment of `tools/prove.py`.
Install a rat that understands `rat setup --show --json` with this keeper. The
keeper asks for the exact name even when using the default worker. It stops if
it cannot confirm the name and settings. A `HOME/HOLD` directory or a turn in
`~/.bench-turn` puts off the run, or pauses only this worker until the turn is
over. Reserve its name for this job, since all processes on that worker pause
together.

A proof that fails at night goes on the package's page and stays in the record. Nothing is yanked for it: it says that there is no proof with the newest versions, and not that the code is wrong. The author can publish a release that is proved again.

Then upload SHELF, with `den.signed` last, commit what `admit.py` changed here, and run `tools/inbox.py published SHELF`. [service/](service) is the publishing service itself.

The tools here are under the [Apache License 2.0](LICENSE). Each package has a license of its own.
