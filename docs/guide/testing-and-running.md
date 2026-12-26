# Running, testing, publishing, traps

## Install and start

Needed: Node 22.18 or newer, [uv](https://docs.astral.sh/uv/) (brings Python 3.12), `ffmpeg`. `./run.sh` does the rest: packages, web build, the
books (about 170 MB, once), start on port 8000.

| Wish | Command |
|---|---|
| the product | `./run.sh` |
| the studio (research screens) | `WAHY_EDITION=studio ./run.sh` |
| with local Laya / local Whisper | `WAHY_EXTRAS="laya" ./run.sh`, `WAHY_EXTRAS="local-asr laya" ./run.sh`; needed once |
| another port, no browser window | `PORT=9000 NO_BROWSER=1 ./run.sh` |
| coding with hot reload | `scripts/dev.sh` → http://127.0.0.1:5173 |
| a try without touching the real data | see below |

```bash
# its own empty data folder and keys file, the real books; from server/, after `npm run build --workspace web` in the root
WAHY_DATA_DIR=/some/empty/folder WAHY_ENV_FILE=/some/empty/folder/.env WAHY_CORPUS_PATH=$PWD/../data/corpus.json \
  uv run uvicorn wahy.main:app --port 8130
# v7's own hadith books belong to the data folder: link data/v6/hadiths.json to <folder>/v6/hadiths.json, else the smaller set is used
```

## Settings from the environment (`server/wahy/core/settings.py`)

| Name | For |
|---|---|
| `WAHY_DATA_DIR` | everything the app stores (default `data/`) |
| `WAHY_DB_PATH`, `WAHY_CORPUS_PATH`, `WAHY_MEDIA_DIR`, `WAHY_TAFRIGH_RUNS_DIR` | one of them somewhere else |
| `WAHY_ENV_FILE` | the file with the keys (default `.env` in the root) |
| `WAHY_EDITION` | `studio` or `tadqeeq` |
| `WAHY_NODE`, `WAHY_ENGINE_MAX_HEAP_MB`, `WAHY_ENGINE_TIMEOUT_S` | the engine's process |
| `WAHY_ACCESS_TOKEN` | a public link (Colab): every request must carry it (`core/access.py`) |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `JEV_API_KEY` | keys; also saved from the Settings screen |

There is no login: the server listens on this computer only. Keep it so, or use the access token.

## Tests

| Suite | Command | About |
|---|---|---|
| server | `cd server && uv run pytest -q` | each test has its own data folder; keys are removed from the environment; no network. `--live` runs the real services (needs keys, can cost: ask) |
| engine | `cd engine && npx vitest run` | the golden tests need `data/corpus.json` and are left out without it, with a message |
| web | `cd web && npx vitest run` | jsdom, a fake server |
| browser | `cd web && npx playwright test` | real server (port 8121) and web (5174) with their own data folder, and an installed Chromium. `WAHY_E2E_LIVE=1`, `WAHY_E2E_PERF=1` for the slow ones |
| all | `scripts/test.sh` | one after the other |

One test: `uv run pytest -q tests/test_editing.py -k undo`, `npx vitest run src/v6.test.ts -t "whole"`, `npx playwright test e2e/editor.spec.ts`.
**A skipped test is not a passed one**: read the last line. On 26 December 2026 all suites were green (server 612, engine 305, web 177, browser 41).

Stand-ins to use: `server/tests/fakes.py` (`FakeAsr`, `FakeYoutube`, `FakeEngine`), `ai_helpers.py`, the verifier `fake`, `web/src/test/render.tsx`.

## The two editions

**This is the only repo that is kept** (the owner's decision, 26 December 2026). People install the app from here, and `./run.sh` starts the
product edition. An older copy without the research, `AbderrahimZineddineEsi/tadqeeq`, was made with `scripts/export_tadqeeq.sh`; it is
private now and no longer updated. Don't export or push to it unless the owner asks ([editions.md](../editions.md)).

- New research files: list their path in `packaging/tadqeeq/exclude.txt`. `docs/`, `AGENTS.md` and `CLAUDE.md` are listed.
- The product's README and pictures are in `packaging/tadqeeq/`.
- If an export is wanted again: `--push` sends it to that repo. Before that, start the export once with its own `./run.sh` in a fresh folder: a
  missing file only shows there.

Big files are releases of this repo, each checked by its sha256: `corpus-v1` (`scripts/fetch_corpus.sh`) and `hadiths-v1`
(`scripts/fetch_hadiths.sh`). New content = a new release name and a new sum in the script; never replace a published file.
HadeethEnc's texts may be passed on only unchanged and with its name and version ([sources](../engine-v7/HADITH-BOOKS.md)).

## Traps

| Trap | What happens, and what to do |
|---|---|
| Memory | the loaded engine takes 1.5 to 3 GB, training and Laya more. On the owner's laptop (15 GB, GTX 1050 with 3 GB): one heavy thing at a time, Node with `--max-old-space-size=3500` or less |
| `uv sync` by hand without `--extra laya` | removes Laya and torch again. `./run.sh` keeps what is installed (`scripts/wanted_extras.sh`); `WAHY_EXTRAS=none ./run.sh` takes it out on purpose |
| A git worktree whose `node_modules` is a link to the main folder | `npm ci` and `./run.sh` would work inside the other folder. Use `npx`, or start uvicorn yourself |
| `data/` is empty in a new clone or worktree | `scripts/fetch_corpus.sh`, `scripts/fetch_hadiths.sh` |
| Changed `web/src`, but the page at 8000 is old | `run.sh` serves `web/dist`: build again. In development use 5173 |
| API changed, `test_openapi.py` fails | `npm run api:generate` in `web/` |
| Table added, `test_db.py` fails | the list `TABLES` in it, `wahy/tables.py`, the migration |
| Engine code changed, answers stay the same | the running server holds the old Node process: start the server again |
| A trial server has API keys although its `.env` is empty | they come from your shell: start it with `GEMINI_API_KEY= GROQ_API_KEY= OPENROUTER_API_KEY= JEV_API_KEY=` in front, or it may spend money |
| `detect()` called without `engine` | means v5, not v7 |
| `segments` used as word numbers | they are tokens; see [architecture.md](architecture.md) |
| `cmd \| tail` in a script | hides a failure: the exit code is tail's. Use `set -o pipefail` |
| YouTube refuses a download | it waits and tries again (`features/lectures/media.py`); update `yt-dlp` first when it stays broken |
| The product export fails on a research word | a new research file isn't in `exclude.txt` |
| Several AI sessions in one repo | each in its own worktree and branch; never a bare `git stash`; add files by name |
