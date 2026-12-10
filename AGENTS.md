# AGENTS.md

Instructions for agents developing this repository. Rules for issues, branches, and commits are in [CONTRIBUTING.md](CONTRIBUTING.md). Add a rule here only after a real failure shows it is needed.

## Starting an issue

1. Read the issue and its parent. Check that every issue it is Blocked by is closed; if not, stop and say which.
2. Read the design references the issue links to.
3. If the issue changes the design (algorithm, model format, public API, anything expensive to reverse), present the design and get the user's agreement before writing code.
4. Work on branch `issue-<number>-<slug>` from `main`.

## While working

- Stay inside the issue's Done when and Out of scope. Something else that needs fixing becomes a proposed new issue in your report, not a change.
- Run tools through the npm scripts in `package.json`.
- Report accuracy and speed with the commands in `docs/evaluation.md`, on the same datasets, so numbers stay comparable.

## Finishing

1. Run `npm run typecheck`, `npm run build`, and `npm test`.
2. Check every Done when item and report each one with its result.
3. Record design changes in `docs/` in the same pull request, in both English and Japanese.
4. Before every commit, propose the message and let the user choose it. Add no trailers such as `Co-Authored-By`.
5. Open the pull request from the template, with `Closes #<number>` as the first line of the body.

## Never

- Commit secrets or `.env`.
- Commit corpora, raw text, or generated training data. They stay under `train/data/`.
- Ship a model trained on text whose license has not been checked.
- Change anything on GitHub (push, open or merge a pull request, create or edit an issue, change labels or settings) without the user's explicit approval of that specific action.
