# Adding a feature, step by step

The example is small but goes through every layer: **bookmarks**. The user marks a second of a lecture with a note and jumps back
to it. It was built and tested in this repo on 26 December 2026 (server and web tests, ruff, types, eslint), then taken out again, because
it is an example and not a wish of the owner. The whole change is in [example-feature.patch](example-feature.patch): read it beside this
page, or try it (`git apply docs/guide/example-feature.patch`, then `npm run api:generate` in `web/`).

A second example, a new action on something that exists: `git show 91da336` ("Not a quote" on a written lesson).

## 0. Before writing

- Say in one sentence what the user can do afterwards. Look into [features.md](../rewrite/features.md) and [history.md](history.md): perhaps it was
  there, or was tried and dropped for a reason.
- Read the first comment of the service you will touch, and the words in [GLOSSARY.md](../../GLOSSARY.md).
- Go through these questions. They decide most of the design:

| Question | Answer in this repo |
|---|---|
| Is it a new thing or an action on an old one? | New: its own `features/<name>/`. Else: a method in the existing service |
| Does it need to be remembered? | One choice: `SettingsStore`. Rows: a table and a migration. A big document: a file under `data/` |
| Does it take longer than 2 seconds? | A job, answered with 202 |
| Does it change words or findings? | Through `EditingService`, so that undo stays right |
| Does it need the text of a verse or hadith? | `engine.units([...])`, never typed in and never from a model |
| Does it ask a model? | Through `core/ai`. The model may mark or propose; a person decides. Free by default, and tell the owner about any cost |
| Does it point at a finding? | Findings are replaced when the lecture is detected again. Better point at word numbers or a time |
| Is it for research only? | `useStudio()` in the web app, `settings.edition == "studio"` in `main.py` |
| Does it touch a religious matter (images, sound, rulings, gradings)? | Follow the rules in [AGENTS.md](../../AGENTS.md); when unsure, ask the owner |

## 1. Server

1. **Table**: `features/bookmarks/models.py` (a class on `Base`; the lecture's id with `ondelete="CASCADE"` and an index).
2. **Make it known**: import it in `wahy/tables.py`, and add its name to `TABLES` in `tests/test_db.py` (that test compares the full list).
3. **Migration**: `uv run alembic revision --autogenerate --rev-id 0007 -m "bookmarks"` in `server/` (take the next free number). It compares
   your classes with the database at `WAHY_DATA_DIR`, by default the real `data/wahy.db`, which must be up to date. If it isn't, use an
   empty one: first migrate it (`WAHY_DATA_DIR=/tmp/x uv run alembic upgrade head`), then make the revision with the same variable.
   **Read the file it wrote.** Never change a migration that others already ran.
4. **Schemas**: `BookmarkIn` with limits (`Field(ge=0)`, `max_length=500`), `BookmarkOut` with `from_attributes=True`.
5. **Service**: the rules. First comment with a use example; its own error `BookmarkNotFound`; `self.lectures.list_one(id)` raises
   `LectureNotFound` for a wrong lecture. `s.flush()` gives a new row its id before the session ends.
6. **Router**: one thin function for each action; errors become 404 or 409. Its first line of text shows up in `/docs`.
7. **Wire it** in `wahy/main.py`: the import, `app.state.bookmarks = BookmarkService(db, app.state.lectures)` after what it needs, and
   `app.include_router(...)`. Every address starts with `/api/`; anything else belongs to the web app.
8. **Test** `tests/test_bookmarks.py` through the whole API with the `client` fixture (its own empty data folder): the normal way, what isn't
   there (404), wrong input (422), and what happens when the lecture is deleted.

```bash
cd server && uv run pytest -q tests/test_bookmarks.py tests/test_db.py tests/test_openapi.py && uv run ruff check .
```

`test_openapi.py` fails until the next step is done. That is its purpose.

**If it is a job**: register it in the service's constructor, return `JobSnapshot` with status 202, call `ctx.check()` in every loop
([server.md](server.md)). `features/corpora/service.py` has the smallest one (`run_prepare_job`).
Tests wait with `client.app.state.jobs.wait(job_id, timeout=10)`; `tests/fakes.py` has stand-ins for speech recognition, YouTube and the engine.

## 2. The bridge

```bash
cd web && npm run api:generate      # writes openapi.json and schema.d.ts; commit both
```

From now on TypeScript knows the addresses and fields, and complains wherever the web code doesn't fit.

## 3. Web

1. **`features/bookmarks/api.ts`**: `useBookmarks(lectureId)` and `useChangeBookmarks(lectureId)`, which makes the list old after a change.
2. **`features/bookmarks/BookmarksMenu.tsx`**: built from what exists (`Menu`, `btn small`, `input`, `clockText`). It gets `now` and `onGo` as
   arguments and knows nothing about the player, so it can be tested alone.
3. **Its place**: one line in `LectureView.tsx`. It passes `() => controls.clock.get().t`, which reads the time only when the button is pressed.
4. **Texts** in `ar.ts` and `en.ts`.
5. **Test** `BookmarksMenu.test.tsx` with `fakeServer`: press, look at what was sent, look at what is shown.

```bash
cd web && npx vitest run src/features/bookmarks src/shell/i18n && npm run typecheck && npm run lint
```

## 4. Look at it

Tests don't see a broken page. Start `scripts/dev.sh` (or a built server on a free port with its own `WAHY_DATA_DIR`, see
[testing-and-running.md](testing-and-running.md)), open the sample lecture, and use the feature: Arabic and English, light and dark, a phone's
width, with the keyboard, with an empty list, with a long note, after a reload. If it is a main way through the app, add a browser test in `web/e2e/`.

## 5. Finish

- Run the whole suite of every part you touched; run the others too if you changed something shared (`core/`, `shell/`, `engine/`).
- New words into `GLOSSARY.md`; a decision that is hard to reverse as `docs/adr/00NN-….md` (what, why, what else was possible).
- A line about it on the page of this guide that describes the part.
- A new file that is only for research: a path listed in `packaging/tadqeeq/exclude.txt`, so that an export of the product (paused now) stays without it.
- The commit says what the user can do now. No AI attribution.
- Tell the owner what was checked, what wasn't, and what you'd do next. Push only when they said so.
