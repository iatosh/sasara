# Contributing

How work is tracked and shipped in this repository. The design is described in [docs/](docs/).

## Issues

Every issue carries exactly one `type:` label and at least one `area:` label, and every Task and Bug one `priority:` label. Nothing else classifies an issue.

| Mechanism | Use |
|---|---|
| Type | Set by the issue form. `type:feature`: a group of new functionality, the parent of Tasks. `type:task`: one piece of work ending in one pull request; research and decisions are Tasks closed by recording the answer. `type:bug`: something the project does wrong. |
| Area | Set in the sidebar. The `area:` labels and their scope are the [labels page](../../labels); each label's description says what it covers. Add an area with `gh label create area:<name> --description "<scope>" --color 1d76db`. |
| Priority | Set in the sidebar. `priority:urgent`: stops other work. `priority:high`: taken next among ready issues. `priority:medium`: the default. `priority:low`: waits until nothing else is ready. Blockers decide order first; Priority chooses among issues that are ready. |
| Sub-issue | Tasks sit under their Feature. |
| Relationships | Dependencies are set as **Blocked by** in the sidebar, never written in the body. |
| Close reason | completed, not planned, or duplicate. |

Use the issue forms. Links to design documents are full URLs to `main`.

## Branches and pull requests

- One Task = one branch = one pull request. Branch name: `issue-<number>-<slug>`. A tool that opens pull requests may put its own prefix in front (`pullfrog/issue-<number>-<slug>`); the check looks only at how the name ends.
- Branch from `main` only, never from a branch that is not merged yet; starting a Task only once its blockers are closed makes this the normal case.
- Features have no branch: each Task branches from `main` and merges into `main`.
- The pull request title is a Conventional Commit summary; it becomes the commit on `main`.
- The pull request body starts with `Closes #<number>`, one line per issue it closes. The branch's issue must be one of them.
- Squash-merge by default. Use a merge commit only when every commit stands alone (a Conventional Commit message, and the code works at that commit); say so in the pull request body.
- Anything outside the Task's scope goes into a new issue, not into the same pull request.
- A design change is recorded in `docs/` in the same pull request. English and Japanese documents (`*.md` and `*.ja.md`) change together.

CI checks the title, the `Closes` lines, the branch name, that no commit carries a generated trailer, and that a changed `*.md` and its `*.ja.md` change together (`pr-check`), and runs type checking, the build, and tests (`ci`). The tests also fail when `bench/baseline.json` does not describe the current `model/model.json`, or when a corpus or a `.env` file is tracked by git. The `main` ruleset requires both to pass and blocks direct pushes.

## Releases

- A release has no pull request of its own. The pull request that completes it sets the new version in `package.json` and `package-lock.json` (`npm version <version> --no-git-tag-version`).
- After the merge, the merge commit gets the annotated tag `v<version>` and a GitHub release, and the package is published to npm.

## Commits

- [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`. Summary in lowercase imperative, no trailing period. Breaking changes: `feat!:` or a `BREAKING CHANGE:` footer.
- No generated trailers such as `Co-Authored-By`.

## Development

```bash
npm ci
npm run typecheck
npm run build
npm test
```

Training and evaluation scripts live in `train/` and run with `npx tsx train/<script>.ts`. Corpora are downloaded into `train/data/`, which git ignores.

## Benchmark results

A change to the chunker, features, decoder, training, or model is an experiment, and its numbers are recorded in one place:

- Run `npm run bench -- --compare bench/baseline.json`. It prints the table described in [docs/evaluation.md](docs/evaluation.md#benchmark).
- An adopted change pastes that table into the Benchmark section of its pull request, and updates `bench/baseline.json` in the same pull request.
- A dropped experiment posts the table in its issue with a short paragraph on why, and the issue is closed as not planned. The code is not merged; the comment names the branch.
