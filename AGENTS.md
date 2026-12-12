# AGENTS.md

Instructions for agents developing this repository. Conventions for issues, branches, pull requests, and commits are in [CONTRIBUTING.md](CONTRIBUTING.md); CI enforces the ones a script can check, and its error messages say what to change. This file holds only what a check cannot catch. Add a rule here only after a real failure shows it is needed and it cannot be made a check.

## Starting an issue

1. Read the issue and its parent. Check that every issue it is Blocked by is closed; if not, stop and say which.
2. Read the design references the issue links to.
3. If the issue changes the design (algorithm, model format, public API, anything expensive to reverse), present the design and get the user's agreement before writing code.

## While working

- Stay inside the issue's Done when and Out of scope. Something else that needs fixing becomes a proposed new issue in your report, not a change.

## Finishing

1. Check every Done when item and report each one with its result.
2. Before every commit, propose the message and let the user choose it. Add no trailers such as `Co-Authored-By`.

## Never

- Commit secrets.
- Keep corpora, raw text, or generated training data anywhere but `train/data/`, which git ignores.
- Stage a whole directory (`git add -A <dir>`); name the files.
- Ship a model trained on text whose license has not been checked.
- Change anything on GitHub (push, open or merge a pull request, create or edit an issue, change labels or settings) without the user's explicit approval of that specific action.
