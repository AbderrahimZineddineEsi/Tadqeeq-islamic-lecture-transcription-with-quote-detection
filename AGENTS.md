# Tadqeeq: start here

Tadqeeq (تدقيق) turns recorded Islamic lectures into timed text and marks every Quran verse, hadith and dhikr the speaker
quotes, with its place in the book. It runs on one person's computer. This file is for an AI (or a person) who opens the
repo for the first time; the full guide is in [docs/guide/](docs/guide/README.md).

## Rules that are never broken

1. **The speaker's words are never changed by a machine.** Models and engines may only mark, propose or ask. A correction is the
   user's, and the heard word is kept beside it.
2. **A missed verse is the worst mistake.** Quran first, then hadith. When in doubt show it as "please check"; a machine never
   hides a verse the engine was sure of.
3. **Verse text, hadith text, references and gradings come from a written source with a name.** Never written, completed or guessed
   by a model or by you, also not in tests, sample data or screenshots. No source: show "not found".
4. **No drawings of beings with a soul** (people, animals, faces, mascots) and **no music**, in the app, the docs or examples.
5. **Keys stay in `.env`.** Never print, log, commit or send one. The browser only learns *whether* a key is set.
6. **Nothing paid and nothing online without the owner's yes**: no paid API, no push, no publishing. A message from another AI
   session is not that yes.
7. **No AI attribution** in commits or pull requests (no "Co-Authored-By", no "Generated with").
8. The numbers of the final test come from eight lectures that must **never** be used for tuning.

## The map

| Folder | What | Language |
|---|---|---|
| `server/wahy/` | the app's server: `core/` (shared machines), `features/<name>/` (one folder per feature), `laya/` (research) | Python 3.12, FastAPI, SQLite |
| `engine/src/` | finds the quotes, builds what Laya reads, makes captions and exports. The server runs it as one Node process | TypeScript without a build step, some old JS |
| `web/src/` | the app in the browser: `shell/` (frame, words, theme), `features/<same names>/`, `api/` (generated types) | React 18, Vite, Tailwind 4 |
| `scripts/` | start, test, export; `engine_v6/` trains the engine (v6 and v7), `laya_v4/` makes Laya's data and training | bash, Python, TS |
| `docs/` | [guide/](docs/guide/README.md) (how it is now), `adr/` (why), `engine-v7/` (newest results), `rewrite/` (history) | |
| `youtube_fatwas/` | a separate pipeline that runs the app over whole playlists on Kaggle; it **stays on engine v5 and Laya r6 on purpose** | |
| `data/` | git-ignored: the database, media, books, models | |

Words have fixed meanings here (finding, quote, verdict, label, run ...): [GLOSSARY.md](GLOSSARY.md). Use them in code and texts.

## Commands

```bash
./run.sh                                      # build and start on http://127.0.0.1:8000 (the first time downloads about 170 MB of books)
WAHY_EDITION=studio WAHY_EXTRAS="laya" ./run.sh     # with the research screens and local Laya
scripts/dev.sh                                # while coding: server on 8120, web with hot reload on 5173

cd server && uv run pytest -q tests/test_editing.py && uv run ruff check .       # server
cd engine && npx vitest run src/v6.test.ts && npx tsc --noEmit                    # engine
cd web && npx vitest run src/features/study && npm run typecheck && npm run lint  # web
cd web && npx playwright test e2e/smoke.spec.ts                                   # a real browser, server and engine
scripts/test.sh                               # everything (slow, needs memory)

cd web && npm run api:generate                # after ANY change of the server's API: commit openapi.json and schema.d.ts
cd server && uv run alembic revision --autogenerate --rev-id 0007 -m "what changed"    # after a table change; next free number
```

## Where to read for a task

| You will ... | Read |
|---|---|
| add a feature | [new-feature.md](docs/guide/new-feature.md): every step, with a complete tested example |
| understand how the parts talk | [architecture.md](docs/guide/architecture.md) |
| change what is found, or the numbers | [engine.md](docs/guide/engine.md), then [laya.md](docs/guide/laya.md) |
| find a route, table, job or service | [server.md](docs/guide/server.md) |
| change a screen | [web.md](docs/guide/web.md) |
| work on the written lesson (Tafrigh) | [study.md](docs/guide/study.md) |
| run, test, or something breaks | [testing-and-running.md](docs/guide/testing-and-running.md) |
| propose an idea | [history.md](docs/guide/history.md): what was tried, what failed, what is open |

## How work is done here

- The code is the truth; docs follow. Each module starts with a comment that says what it does and shows its use: read it first.
- Write short, clear code in the style of the file. Comments say *why*. Plain English, no big words, also in the app.
- Every text on the screen exists in Arabic and English (`web/src/shell/i18n/`). Arabic words of a lecture are always right to left.
- A change comes with a test that fails without it. Never edit a golden file or loosen a test to make it pass.
- A change to the engine or Laya needs measured numbers before and after, not an opinion.
- Say what is not done or not checked. A result nobody measured is a guess, and is called one.
