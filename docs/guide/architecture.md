# Architecture

## The parts

```
 browser                      server (one Python process)                     helpers
┌──────────────┐  HTTP/JSON  ┌───────────────────────────────────────┐
│ web/ (React) │ ──────────► │ features/<name>/router.py   HTTP only │
│              │ ◄────────── │ features/<name>/service.py  the rules │
│              │   polling   │        │                              │  JSON lines  ┌──────────────────┐
└──────┬───────┘             │ core/engine.py ───────────────────────┼────────────► │ engine/ (Node)   │
       │ imports captions,   │ core/jobs.py    long work, threads    │              │ books in memory  │
       │ export from engine/ │ core/gpu.py     one model at a time   │              └──────────────────┘
       ▼                     │ core/ai/        Gemini, Groq, Laya .. ┼────────────► the internet, or the GPU
  the same code draws the    │ core/db.py      SQLite                │
  preview and writes files   └───────────────────────────────────────┘
```

- **The server does all the work and keeps all the data.** The browser shows and sends actions.
- **The engine is one long-lived Node process.** Loading the books takes seconds and hundreds of MB, so it stays open and answers one
  request at a time. Only `core/engine.py` talks to it ([ADR 0002](../adr/0002-engine-stays-typescript-on-the-server.md)).
- **Long work is a job** (transcribing, detecting, checking, a written lesson): a thread with saved progress, that can be paused,
  resumed and cancelled ([ADR 0007](../adr/0007-one-persisted-job-runner.md)).
- **Every call to a model goes through `core/ai/`**, which waits for free limits, repeats, and saves each request
  ([ADR 0004](../adr/0004-one-ai-provider-layer.md)).
- **One model on the GPU at a time** (`core/gpu.py`); the owner's card has 3 GB ([ADR 0006](../adr/0006-one-gpu-owner.md)).

`server/wahy/main.py` builds all of it: read `create_app()` once, it is the wiring plan. Every service is made there and kept on
`app.state`; services receive the others they need as arguments, so tests can hand them stand-ins.

## Who may depend on whom

`core/` never imports a feature. Features may import `core/` and the **service** of a feature that is made before them in
`create_app()`. Lectures are at the bottom (nearly everyone needs them) and know nobody else. One link goes backwards on purpose:
detection has to start Laya's check, so `main.py` gives it `detection.laya_check = verification` after both exist.

## One lecture from link to subtitles

1. **Link pasted.** `POST /api/transcriptions/youtube` makes an empty lecture and a `transcribe` job
   (`features/transcription/service.py`): download → sound → speech recognition → save. Groq's Whisper when there is a key, else the
   local one; a failed recogniser falls back to the next.
2. **Words saved.** Rows of `words`: position, text, start, end. Everything later points at these positions.
3. **Detection starts.** For pasted text the page starts it at once; after a transcription `JobWatcher.tsx` sees the finished job and
   posts `/api/lectures/{id}/detect`. The `detect` job sends the words to the engine and saves its **findings**.
4. **Laya checks by herself**, if she is installed and the joint rule fits (see [laya.md](laya.md)): the engine is asked for its
   doubtful findings too (`v7:loose`), a `verify` job lets Laya judge all of them, and the engine's and Laya's certainty become one
   verdict: sure, "please check", or not a quote.
5. **Reading.** `LectureView` shows words, findings and the newest **verdict** of each. The screen's paragraphs, filters and captions
   are computed in the browser from these three.
6. **Correcting.** Each edit is one operation in the edit log (`features/editing`), so it can be undone, also after a reload. The
   engine computes what a finding looks like after an edit, because that needs the books.
7. **Exporting.** `engine/src/export.ts` writes SRT, VTT, ASS, Markdown, text, HTML and JSON. The browser's preview imports the same
   file, so the preview and the download are the same text.

The **written lesson** (Tafrigh, `/study`) is another road from the same lecture: it listens with Gemini and Whisper, compares, and
builds a page to read ([study.md](study.md)).

## Where data lives

| What | Where |
|---|---|
| lectures, words, findings, verdicts, edits, jobs, AI requests, settings | `data/wahy.db` (SQLite) |
| sound and video | `data/media/` |
| the Quran and the app's first hadith books | `data/corpus.json` (downloaded, checked by sha256) |
| the merged hadith books (51,949 texts) | `data/v6/hadiths.json` (downloaded; [sources](../engine-v7/HADITH-BOOKS.md)) |
| written lessons | `data/study/<lecture id>/` (files, no tables) |
| older sentence-by-sentence Tafrigh runs | `data/tafrigh_runs/` |
| Laya models kept on this computer | `data/laya/<name>/` |
| the engine's trained decisions | `engine/models/v6/`, `engine/models/v7/` (in git) |
| API keys | `.env` (git-ignored) |

## Two traps about positions

- **Words and tokens are different.** A *word* is a row of the transcript. The engine cuts text into *tokens* (a word can give 0, 1 or
  more). In a finding, `wordStartIdx` and `wordEndIdx` are words, **both included**; `segments` are tokens, **end not included**.
  `tokenWordMap` (`engine/src/captions.ts`) converts.
- **In the written lesson** every range is `[i, j)` in its own word list (`doc.words`), which is not the lecture's `words` table.
