<div align="center">

# تدقيق · Tadqeeq

**Give it an Islamic lecture. It finds the Quran verses and hadiths the speaker quotes, checks them, and names the source.**

[Start it](#start-it) · [What it does](#what-it-does) · [How well it works](#how-well-it-works) · [Free keys](#keys-optional-and-free)

<a href="packaging/tadqeeq/screenshots/tadqeeq.mp4"><img src="packaging/tadqeeq/screenshots/film.webp" alt="Tadqeeq in one minute" width="100%"></a>

</div>

## What it does

### 1. Bring a lecture in

Paste a YouTube link or text, or drop a recording or a subtitle file (`.txt`, `.srt`, `.vtt`) into the one field on the first page. An 18-minute sermon was written down, searched and checked in under two minutes on an ordinary laptop (the clip is sped up).

<img src="packaging/tadqeeq/screenshots/clip-link.webp" alt="A YouTube link is pasted, the app works, and the finished lecture opens" width="100%">

### 2. Read it like a printed page

Verses are blue, hadiths are brown, and each source stands in the margin on the line where the quote ends. Click a word to hear it. The line of marks under the video shows where the quotes are in the lecture.

<img src="packaging/tadqeeq/screenshots/clip-read.webp" alt="The recording plays, the spoken word is marked, and a click on a hadith opens its source" width="100%">

Every quote opens a card: the text of the book, its number there and, for hadiths, the gradings that the books give. The texts and gradings come from the books, never from an AI. When the app isn't sure, it says so with "please check".

### 3. Let it be checked

An AI model can look at each quote again and tell real quotes from the speaker's own words. The app shows the number of requests and the cost before anything is sent. A machine can cast doubt on a verse, but only you can remove it.

<img src="packaging/tadqeeq/screenshots/clip-verify.webp" alt="Quotes are sent to Gemini and come back with a verdict" width="100%">

### 4. Correct anything by hand

Click the first and the last word of a quote the app missed, and it offers the matching sources. Move the edges of a quote, change its source, correct a word. Every change can be undone.

<img src="packaging/tadqeeq/screenshots/clip-edit.webp" alt="Three words are selected, the matching hadith is offered and inserted, then undone" width="100%">

### 5. Get a written lesson (Tafrigh)

A finished page to read and print: contents, headings, paragraphs, the verses in the script of the mushaf, the hadiths beside the wording of the book. The speaker's own wording is kept, and words that need a second listening are dotted. Download it as PDF, Word, web page or text.

<img src="packaging/tadqeeq/screenshots/clip-lesson.webp" alt="The written lesson follows the sound; a click on a source opens the book's text and grading" width="100%">

### 6. Export captions and text

`SRT`, `VTT` or `ASS` captions with the source in brackets, or the whole lecture as HTML, Markdown, text or JSON. The preview shows exactly the file you download.

<img src="packaging/tadqeeq/screenshots/clip-export.webp" alt="The export page switches between caption and text formats" width="100%">

### Also there

<table>
<tr><td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="packaging/tadqeeq/screenshots/sources-dark.webp">
  <img src="packaging/tadqeeq/screenshots/sources-light.webp" alt="The sources page with a search in the hadith books" width="100%">
</picture><br><sub><b>Sources:</b> search all 6,236 verses and 51,949 hadith texts, or add your own quotes and adhkar</sub></td>
<td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="packaging/tadqeeq/screenshots/settings-dark.webp">
  <img src="packaging/tadqeeq/screenshots/settings-light.webp" alt="The settings page" width="100%">
</picture><br><sub><b>Settings:</b> engine, language, theme and keys on one page</sub></td></tr>
<tr><td><picture>
  <source media="(prefers-color-scheme: dark)" srcset="packaging/tadqeeq/screenshots/lectures-dark.webp">
  <img src="packaging/tadqeeq/screenshots/lectures-light.webp" alt="The lectures page with one field and the saved lectures" width="100%">
</picture><br><sub><b>Lectures:</b> everything you brought in, saved on your computer</sub></td>
<td><picture>
  <source media="(prefers-color-scheme: dark)" srcset="packaging/tadqeeq/screenshots/phone-dark.webp">
  <img src="packaging/tadqeeq/screenshots/phone-light.webp" alt="Three pages of the app on a phone" width="100%">
</picture><br><sub><b>On a phone:</b> every page fits a small screen</sub></td></tr>
</table>

The app speaks Arabic and English and has a light and a dark theme. The pictures here follow the theme of your GitHub.

## How well it works

The current engine, v7, was tested once on eight lectures (13,560 words) that it had never seen. Two AI readers, who did not see the engine's answers, marked every quote for it; no person has checked all their marks:

| | v5, before | v7 with Laya, now | the same, with the "please check" list |
|---|---|---|---|
| Verses found | 70% | **87%** | **93%** |
| Hadiths found | 45% | **80%** | **83%** |
| Shown verses that are real quotes | 93% | 78% | 66% |
| Shown hadiths that are real quotes | 89% | 81% | 68% |

**Laya is optional.** It is our small model that checks every quote on your own computer. A plain install works without it: the verses are the same, and 73% instead of 81% of the shown hadiths are real quotes. To add it (a few GB, once), start with `WAHY_EXTRAS="laya" ./run.sh`.

Given the whole Quran as plain text, it names 6,233 of the 6,236 ayat correctly. A real recording, with misheard words, is harder.

It is built to miss as little as possible, so it also shows some places that are not quotes. The checking step and the editor are there for those. It knows words that differ in other Qira'at (such as «ملك يوم الدين»), and it recognises quotes that were heard or spelled wrongly. Hadiths told only by their meaning are not marked. [The full result and how it was made](docs/engine-v7/CHANGES.md).

**Please read this as a helper, not as a scholar.** A transcript made by a machine can hold mistakes. Check a verse or a hadith in the book before you publish it.

## Start it

You need three free tools. Install them once:

| Tool | Why | Get it |
|---|---|---|
| **Node.js** 22.18 or newer | builds the app's screens | [nodejs.org](https://nodejs.org) (the LTS version) |
| **ffmpeg** | reads audio and video | Ubuntu/Debian: `sudo apt install ffmpeg` · macOS: `brew install ffmpeg` |
| **uv** | installs Python for the app | `run.sh` offers to install it for you |

Then download the app and start it:

```bash
git clone https://github.com/AbderrahimZineddineEsi/Tadqeeq-islamic-lecture-transcription-with-quote-detection.git tadqeeq
cd tadqeeq
./run.sh
```

The first start takes a few minutes: it installs everything and downloads the Quran and the hadith books. After that it starts in seconds. Your browser opens **http://127.0.0.1:8000** on its own. Press `Ctrl+C` in the terminal to stop the app.

**On Windows**, install [WSL](https://learn.microsoft.com/windows/wsl/install) (Ubuntu), open the Ubuntu terminal and follow the same steps.

## Your first lecture in one minute

1. On the **Lectures** page, click **Sample lecture**, then **Open the lecture** when it is ready (a few seconds). Its verses and hadiths are marked.
2. Click a marked quote to see where it comes from. Open **Edit** to change it, or **Export** to download captions.
3. For your own lecture, paste a link or a text into the same field, or drop a file on it.

## Keys (optional and free)

Pasted text and subtitle files work with no key at all. Keys unlock the cloud features. Paste them on the **Settings** screen; they are saved only on your computer, in the `.env` file.

| Key | What it unlocks | Where to get it |
|---|---|---|
| **Groq** | Transcribing audio, video and YouTube links (fast, free tier) | [console.groq.com/keys](https://console.groq.com/keys) |
| **Gemini** | AI checking of quotes and Tafrigh (free tier) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| **OpenRouter** | Use any of hundreds of other AI models instead (paid per use) | [openrouter.ai/keys](https://openrouter.ai/keys) |

Before any AI run, the app shows how many requests it will send and what they will cost, so nothing is spent by surprise.

**No internet key for transcription?** If you have an NVIDIA graphics card (3 GB is enough), you can transcribe on your own computer instead: start the app with `WAHY_EXTRAS="local-asr" ./run.sh`.

## More options

| Want | Do |
|---|---|
| another port | `PORT=9000 ./run.sh` |
| open it from your phone or another computer on the same network | `HOST=0.0.0.0 ./run.sh`, then open `http://<this computer's IP>:8000` |
| don't open the browser | `NO_BROWSER=1 ./run.sh` |
| where your data is | the `data/` folder (lectures, database, downloaded media). Back it up to keep your work. |

## For developers

```bash
scripts/dev.sh     # hot reload: server on :8120, web app on :5173
scripts/test.sh    # every test: server (pytest, ruff), engine (vitest), web (vitest, tsc, eslint, Playwright)
```

| Folder | What it is |
|---|---|
| `engine/` | finds the quotes and builds the captions (TypeScript, run by Node) |
| `server/` | the backend (FastAPI, Python 3.12) |
| `web/` | the app you see (React) |
| `scripts/engine_v6/`, `scripts/laya_v4/` | training and measuring the engine and Laya, our own checking model |
| `docs/` | reports, decisions and guides ([index](docs/README.md)) |

With the app running, the API documents itself at http://127.0.0.1:8000/docs.

**The developer version (studio).** The same app plus the research tools: the Training data and Request log screens, local Laya and "Save for Laya". Start it with `WAHY_EDITION=studio ./run.sh`. [docs/studio.md](docs/studio.md) covers it, along with Laya fine-tuning and running on Colab.

**Laya.** A small model that judges every finding beside the text of the book, on your own computer (about 1.2 GB of graphics memory). Engine and Laya decide together. [The model](https://huggingface.co/ZenoAbderrahim/laya-wahy-r7-r2_base).

**Tadqeeq × Daleel.** Tadqeeq also prepares the data of [Daleel](https://github.com/AbderrahimZineddineEsi/daleel), our search engine for fatwas: raw transcripts go in, checked and dated quotes come out. [The use case with real examples](docs/daleel.md).

**Fatwa Farm (`youtube_fatwas/`).** The pipeline between the two, for whole playlists on Kaggle. See [youtube_fatwas/README.md](youtube_fatwas/README.md) and [youtube_fatwas/platform/README.md](youtube_fatwas/platform/README.md).

## Problems?

- **"Node.js is too old"**: install the LTS version from [nodejs.org](https://nodejs.org) and run `./run.sh` again.
- **Audio or YouTube fails**: check that `ffmpeg` is installed (`ffmpeg -version`) and that a Groq key is set in **Settings**.
- **The app shows an error**: open its **Error report** and press **Copy**, then paste it into a [new issue](https://github.com/AbderrahimZineddineEsi/Tadqeeq-islamic-lecture-transcription-with-quote-detection/issues).

## Credits

Built on [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [Groq](https://groq.com), [FastAPI](https://fastapi.tiangolo.com), [React](https://react.dev) and [yt-dlp](https://github.com/yt-dlp/yt-dlp), with the corpus from the Wahy-Finder project.
