# The server (`server/wahy/`)

Python 3.12, FastAPI, SQLAlchemy 2 on SQLite, managed with `uv`. While the app runs, every route with its fields is at
`http://127.0.0.1:8000/docs` (8120 with `scripts/dev.sh`). The same list is committed as `web/src/api/openapi.json`.

## The shape of a feature

```
features/<name>/
  router.py    HTTP only: reads the request, calls one service method, turns its errors into status codes
  service.py   the rules; its first comment shows how to call it
  schemas.py   what the API sends and receives (pydantic)
  models.py    its tables, if it has any (then also listed in wahy/tables.py)
```

- Handlers are plain `def`, not `async def`: FastAPI runs them in threads, and the services may block.
- A router gets its service with `Annotated[XService, Depends(get_x)]`, where `get_x` reads `request.app.state.x`.
- Services raise their own errors (`LectureNotFound`, `StudyError`); the router maps them: 404 not there, 409 not possible now,
  422 wrong input (pydantic does that alone).
- Ruff: 110 characters a line, sorted imports. Older moved code (`features/tafrigh`, `wahy/laya`) has softer rules in `pyproject.toml`.

## The shared machines (`core/`)

### Database: `core/db.py`

```python
with self.db.session() as s:        # commits at the end, rolls back on an error
    row = s.get(Lecture, lecture_id)
```

SQLite in WAL mode with foreign keys on. A child row names what happens when its parent goes: `ForeignKey("lectures.id",
ondelete="CASCADE")`. The schema is made by the migrations in `server/migrations/versions/`, which run by themselves at each start.
Files (media, books, lessons, models) are not in the database ([ADR 0005](../adr/0005-sqlite-for-app-data.md)).
Small choices that the user makes once go into one key/value table: `SettingsStore(db).get("detection", {})`
(`features/settings/store.py`). It needs no migration.

### Jobs: `core/jobs.py`

Anything longer than a second or two is a job:

```python
jobs.register("count", self.run_job, resumable=True)          # in the service's __init__, once
job = jobs.submit("count", {"step": 5}, lecture_id=3)         # returns at once; the route answers 202 with the job

def run_job(self, ctx: JobContext) -> dict:
    state = ctx.checkpoint or {"done": 0}                     # where it stopped before a restart
    for i in range(state["done"], total):
        ctx.check()                                           # waits here while paused, raises when cancelled
        ...
        ctx.save_checkpoint({"done": i + 1})
        ctx.progress(stage="count", done=i + 1, total=total)
    return {"count": total}                                   # saved as the job's result
```

Statuses: `queued → running → done | failed | cancelled`, with `pausing/paused`, `cancelling`, and `interrupted` when the server
stopped. A resumable job can go on from `interrupted`. An exception fails the job, and its text is what the user reads, so write it
for them. Follow a job at `/api/jobs/{id}` or as a stream at `/api/jobs/{id}/events`.

| Kind | Feature | Resumable |
|---|---|---|
| `transcribe` | transcription | no |
| `detect` | detection | no |
| `verify` | verification (also Laya's automatic check) | yes |
| `study` | study (the written lesson) | yes |
| `tafrigh` | tafrigh (older) | no |
| `corpus_prepare` | corpora | no |

### The engine: `core/engine.py`

`EngineClient` starts the Node worker on first use, sends one JSON line, reads one back, and starts it again after a crash. Methods:
`detect, envelopes, expand, edit, captions, export, rule_boundary, search, browse, suggest, units, info, use_hadiths`. A new command
is a handler in `engine/src/worker.ts` plus a method here; a one-off can use `engine.call("name", **args)`. Calls wait for each other:
a long detection makes a search wait. Always take the options from `detection.engine_options()`, so the user's engine, adhkar and own
quotes are used.

### The GPU: `core/gpu.py`

`with gpu.use("laya:<checkpoint>", should_stop=ctx.check) as model:` waits for its turn, puts the other model out and gives you yours.
Never load a model onto the GPU in any other way.

### Models over the internet: `core/ai/`

| File | Holds |
|---|---|
| `layer.py` | `AiLayer`: one object with `.gemini`, `.openrouter`, `.jev`, `.groq`, `.laya`, `.fake`, and `verify(name, items, call=...)` |
| `types.py` | `Call` (who asks, for which job and lecture), `Item` (one thing to judge), `Answer`, `AiError` (`fatal` = the next one would fail too) |
| `gemini.py`, `openrouter.py`, `groq.py`, `laya_local.py` | one provider each |
| `fake.py` | a verifier without a model, for tests and for trying screens |
| `http.py`, `pacer.py` | repeating after 429 and network errors; staying inside a free limit |
| `log.py`, `models.py` | every request is saved in `ai_requests` (the studio's request log), with keys removed |

To ask Gemini for text in a feature: `ai.gemini.write(prompt=..., call=Call(purpose=..., job_id=ctx.job_id, check=ctx.check))`; the
study feature is the example (`features/study/models.py` also moves to the next model when a free limit is used up). A key is read only
through `settings.key("gemini")`. Test with a stand-in, never with a real call.

### Settings: `core/settings.py`

All paths, keys and environment names in one class. Never build a path from the current folder: use `settings.data_dir`,
`settings.corpus_path`, `settings.media_dir`. The table of variables is in [testing-and-running.md](testing-and-running.md).

## The features

| Feature | What it does | Routes (short) | Its data |
|---|---|---|---|
| `lectures` | make, open, rename, delete a lecture; its media; saved versions | `/api/lectures…`, `/import`, `/sample`, `/{id}/media`, `/{id}/versions` | `lectures`, `words`, `lecture_versions`, `data/media` |
| `transcription` | link or file → timed words, with fallback between four recognisers | `/api/transcriptions/youtube`, `/upload`, `/api/lectures/{id}/transcribe`, `/api/transcription/models` | writes `words` |
| `corpora` | the hadith books in use, the adhkar list, the user's own quotes, reading the books | `/api/corpora/…` | `adhkar`, `custom_quotes`, `data/corpora` |
| `detection` | runs the engine, saves findings, searches the books | `/api/lectures/{id}/detect`, `/findings`, `/api/detection/settings`, `/api/corpus/search`, `/suggest`, `/units` | `findings` |
| `verification` | models judge findings; the user's verdict; growing a cut quote | `/api/lectures/{id}/verification…`, `/api/findings/{id}/verdict`, `/expand` | `verdicts`, `joint.json` |
| `editing` | every change of words, findings and captions, with undo | `/api/lectures/{id}/edits…`, `/words/{idx}`, `/api/findings/{id}/edit` | `edit_ops`, `caption_edits` |
| `export` | subtitle and text files, bracket style | `/api/lectures/{id}/export/{fmt}`, `/captions`, `/api/export/style` | none |
| `study` | the written lesson | `/api/study…` | `data/study/<id>/` ([study.md](study.md)) |
| `tafrigh` | the older Tafrigh: classifies sentence by sentence; a tab of the lecture | `/api/tafrigh…`, `/api/lectures/{id}/tafrigh…` | `data/tafrigh_runs` |
| `jobs` | list, follow, pause, resume, cancel | `/api/jobs…` | `jobs` |
| `settings` | health, API keys, Laya on and off, model lists | `/api/health`, `/api/settings…` | `settings`, `.env` |
| `telemetry` | the AI request log (**studio only**) | `/api/telemetry…` | reads `ai_requests` |
| `training` | the rows Laya learns from (**studio only**) | `/api/training…` | `labels` |

### Tables worth knowing

- **`findings`**: the columns are for sorting; `data` is the engine's whole finding. `deleted` marks a finding taken away in the editor
  (the row stays for undo), so **every query of findings filters `deleted`**: use `detection.findings(lecture_id)`.
- **`verdicts`**: many per finding, the **newest one counts**. `verdict` is `CORRECT | FALSE | NOT_SURE`; `boundary` is `COMPLETE |
  MISSING_START | MISSING_END | MISSING_BOTH | EXTRA_START | EXTRA_END`; `verifier` is `human`, `laya`, `gemini`, ...
- **`edit_ops`**: each edit with what is needed to take it back.
- **`labels`**: the user's verdicts kept as training truth.

### Rules hidden in the features

- **Detecting again replaces the findings** and starts the edit log and the caption edits again; the old findings are first saved as a
  lecture version. Something of yours that points at a finding id will lose it: point at words instead, or accept it.
- **Changing words goes through `EditingService`**, because the findings behind the change must move with it and undo must stay right.
  Never write to `words` of a lecture with findings yourself.
- **A finding the engine was sure of is never removed by a machine.** Only findings that the engine itself doubted (`needsCheck`) are
  dropped when the joint rule rejects them (`VerificationService._drop_rejected`).
- **Switching the hadith books restarts the engine**: the next call takes seconds.
- Changing `joint.json` or the prompts changes results: see [laya.md](laya.md).

## The research side: `server/wahy/laya/`

The code that made Laya's first three data sets (`python -m wahy.laya`). It isn't used by the app and isn't exported to the product.
The newest data and training live in `scripts/laya_v4/`.
