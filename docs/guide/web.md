# The web app (`web/src/`)

React 18, TypeScript, Vite, Tailwind 4, TanStack Query, React Router. The server's API is the only source of data.

## Map

| Place | Holds |
|---|---|
| `App.tsx` | all routes; the research screens are wrapped in `StudioOnly` |
| `shell/` | the frame: `Layout`, `Providers`, `Menu`, `Modal`, `toasts`, `fields` (`CommitInput`, `CopyButton`), `icons`, `theme`, `storage`, `edition`, `tokens.css`, `i18n/` |
| `api/client.ts` | `api.GET/POST/…` with the server's types, and `data()`; every failure is an `ApiError` |
| `api/schema.d.ts`, `api/openapi.json` | **generated**, never edit: `npm run api:generate` |
| `features/<name>/` | same names as on the server; `api.ts` holds the queries, `.tsx` the screens, plain `.ts` the logic without React |
| `index.css` | the shared classes (`panel`, `btn`, `input`, `seg`, `menu`, `badge` …) |

| Address | Screen | Files |
|---|---|---|
| `/lectures` | new lecture, saved lectures, running jobs | `features/lectures/LecturesPage.tsx` |
| `/lectures/:id` | read: text, player, quotes | `features/lectures/view/LectureView.tsx`, `Transcript.tsx`, `FindingCard.tsx`, `Player.tsx` |
| `/lectures/:id/edit` | correct words, quotes, caption times | `features/editing/` |
| `/lectures/:id/verify` | check with a model | `features/verification/` |
| `/lectures/:id/tafrigh` | the older sentence-by-sentence Tafrigh | `features/tafrigh/` |
| `/lectures/:id/export` | files | `features/export/` |
| `/study`, `/study/:id` | written lessons | `features/study/` ([study.md](study.md)) |
| `/corpora` | sources: books, adhkar, own quotes | `features/corpora/` |
| `/settings` | keys, engine, Laya | `features/settings/` |
| `/training`, `/requests` | studio only | `features/training/`, `features/telemetry/` |

A new tab of the lecture: its name in `TABS` (`view/LectureHeader.tsx`), its page in `LecturePage.tsx`, the text `tab.<name>`.

## Data from the server

```ts
export const useBookmarks = (id: number) =>
  useQuery({ queryKey: ["bookmarks", id], queryFn: () => data(api.GET("/api/lectures/{lecture_id}/bookmarks", { params: { path: { lecture_id: id } } })) });
```

- **Keys**: `["thing", lectureId, ...]`. After a change, `invalidateQueries` the keys that are now old. An edit of a lecture makes several
  things old at once (words, findings, edit log, caption edits, captions, the export text): call `refreshLecture(queryClient, lectureId)` from
  `features/editing/api.ts`, not your own list.
- **Errors** become a message by themselves (`Providers.tsx`). Say `meta: { silent: true }` for a poll.
- **Jobs**: `useJobs()` asks again every 2 s while something runs, else every 10 s. The study page follows its own job the same way.
- `JobWatcher` starts the detection after a transcription. It lives in the layout, so it works on every screen.

## Texts

Every text is a key in `shell/i18n/ar.ts` **and** `en.ts`: `t("study.refused", { n: 3 })`. TypeScript and `i18n.test.ts` fail when one is missing
or the `{slots}` differ. `tadqeeq.ts` holds words that only the product says another way. Write what the user gets, in plain words, and
the same word for the same thing everywhere.

## Arabic, right to left

- The page turns with the language, but **the words of a lecture and of the books are always Arabic**: put `dir="rtl"` on their box, also in the English
  app; use `dir="auto"` for text of an unknown language (titles, notes) and `dir="ltr"` for times. A test in the browser
  (`e2e/direction.spec.ts`) guards this: once a verse stood in reverse order in the English app.
- Use sides without a direction: `ms-2`, `pe-4`, `start-0`, `text-start`, never `ml-2` or `left-0`.

## Look

Colours and fonts are tokens in `shell/tokens.css`, used as `bg-paper text-ink-2 text-quran`. A colour means one of three things: the kind of quote
(verse blue, hadith brown, dhikr violet), a verdict (sure, please check, not a quote), or the word being spoken. All else is neutral with one
accent. Don't write colour values in components, and look at each new screen in **light, dark, Arabic, English and phone width**.
The design is calm on purpose: one clear action on a screen; tools for now and then go into a `Menu`; expert options are folded away.
No drawings of living beings, also not in icons or empty screens.

## The reading screen

- `view/model.ts` turns the server's rows into what is drawn (kinds, verdict, paragraphs, filters, search) without React; test there.
- **The time is not React state.** `view/clock.ts` changes up to 60 times a second; a part of the screen listens with
  `useClock(clock, (s) => Math.floor(s.t))` and is drawn again only when that value changes. The mark on the spoken word is moved by
  hand (`useTranscriptMarks`). Putting `currentTime` into state would redraw 20,000 words a second at a time.
- `view/sync.ts` finds the word at a time by halving, not by searching all.
- Captions come from `@wahy/engine/captions`, the code that also writes the files.

## Tests

`src/test/render.tsx` gives `fakeServer(handler)` (answers `fetch`, records the calls) and `renderApp("/lectures/1")` (the whole app at an address).
Find things as a user does: `screen.findByRole("button", { name: "Not a quote" })`. The app starts in Arabic; a test of English texts first does
`window.localStorage.setItem("wahy.lang", "en")`. An address your fake doesn't answer gives 404, so an error message can appear in a test
of another screen that now also shows your part.
