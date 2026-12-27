# The den

[den.rattle.fast](https://den.rattle.fast) is a registry for [Rattle](https://github.com/anthropics/rattle). Its packages are called scutes. You publish one with an account at [publish.rattle.fast](https://publish.rattle.fast), or by pull request here. You need [rat](https://github.com/querygraph/rat) 0.2.0 or newer, and Docker.

**New here?** [How to publish, step by step](https://github.com/querygraph/rat/blob/main/guide/5-publishing.md#the-public-den), also at [fp.ms/rat-publish](https://fp.ms/rat-publish). It's a chapter of [The Rat Guide](https://firstpair.org/books/rat/).

The den also has Rust crates. [Rox](https://github.com/querygraph/rox) checks those, and they aren't in this repository.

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
