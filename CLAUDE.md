# CYBERSYN: working rules

The spec is `SPEC.md` (read §0 and §10 first). Read the existing code before changing it.

## This repo is public, and so is every session in it
- Entire records this session and publishes the transcript with each push. Write nothing into prompts, code, commits or logs that shouldn't be public.
- Read and write only inside this repo. Never read files outside it.
- Sample data only. No real people, companies or addresses.
- Keys come from the environment only: `source scripts/keys.sh` loads them from the macOS Keychain. Never print, echo, log or commit a key value; never put one in a prompt or a test.
- Never `git push` unless the owner says so in this session. Before any push, run `entire checkpoint explain <id> --full` on each new checkpoint and check it for anything private.
- Commit small and often (each commit gets its own checkpoint). Stage files by name, never `git add -A`. The message says why.

## Code
- Python with uv (`uv add`, `uv run`). Few dependencies, pinned in `uv.lock`; say why before adding one.
- Tests first for anything with logic (`uv run pytest`). Never report work done without running them.
- Snyk scores this repo: no `shell=True`, `eval`, `pickle`, SQL built from strings, `innerHTML` with event text, or servers bound beyond `127.0.0.1`. Resolve and confine every file path.
- Fail loudly; never fall back silently. Log every fallback by name.

## Decisions
When we drop an approach or change the design, say so in the commit message. Those checkpoints are the demo's decision story, so note the checkpoint ID in `DECISIONS.md`.
