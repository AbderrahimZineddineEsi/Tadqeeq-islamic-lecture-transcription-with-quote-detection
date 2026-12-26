import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeServer, json, renderApp } from "../../test/render";
import { page } from "./fixtures";

const played: number[] = [];

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("wahy.lang", "en");
  played.length = 0;
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollBy = vi.fn() as typeof window.scrollBy;
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
    played.push(this.currentTime);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function server(over: (method: string, path: string, body: unknown) => Response | undefined = () => undefined) {
  return fakeServer(({ method, path, body }) => {
    const answer = over(method, path, body);
    if (answer) return answer;
    if (path === "/api/jobs") return json([]);
    if (path === "/api/lectures") return json([]);
    if (path === "/api/study" && method === "GET") return json([page.study]);
    if (path === "/api/study/5" && method === "GET") return json(page);
    if (path === "/api/study/5/checked") return json({ ...page, doc: { ...page.doc, doubts: [{ ...page.doc.doubts[0], state: "done" }], counts: { ...page.doc.counts, doubts: 0 } } });
    if (path === "/api/study/5/fix") return json({ ...page, doc: { ...page.doc, fixes: [{ i: 22, j: 23, text: (body as { text: string }).text, old: "يجوز", at: "" }], doubts: [] } });
    return undefined;
  });
}

test("the page says it is machine-made, and headings are tagged as the machine's", async () => {
  server();
  renderApp("/study/5");
  expect(await screen.findByText("Machine-made, not reviewed by a person.")).toBeInTheDocument();
  const heading = screen.getByRole("heading", { name: /وجوب الصوم/ });
  expect(within(heading).getByText("machine")).toBeInTheDocument();
  expect(screen.getByText("The matn as read, not compared with a printed copy")).toBeInTheDocument();
});

test("an ayah shows the book's text; a hadith keeps the sheikh's words and opens the book's beside them", async () => {
  server();
  renderApp("/study/5");
  expect(await screen.findByText("﴿كُتِبَ عَلَيْكُمُ ٱلصِّيَامُ﴾")).toBeInTheDocument();
  expect(screen.getByText("الصوم", { selector: '[data-w="18"]' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "سنن أبي داود (2407) · weak، worded differently" }));
  const card = screen.getByRole("complementary", { name: "سنن أبي داود (2407)" });
  expect(within(card).getByText("Heard “الصوم”, the book has “الصيام”")).toBeInTheDocument();
  expect(within(card).getByText("ضعيف (الألباني، سنن أبي داود 2407)")).toBeInTheDocument();
  expect(within(card).getByText("ليس من البر الصيام في السفر")).toBeInTheDocument();
});

test("a quote that is none is taken back from its card and can be put back", async () => {
  const sent: unknown[] = [];
  const { q2, ...rest } = page.doc.quotes;
  server((_method, path, body) => {
    if (path !== "/api/study/5/refuse") return undefined;
    sent.push(body);
    return (body as { right: boolean }).right ? json(page) : json({ ...page, doc: { ...page.doc, quotes: rest, refused: [{ i: q2!.i, j: q2!.j, ref: q2!.ref }], blocks: page.doc.blocks.map((b) => ({ ...b, spans: b.spans.filter((s) => s.ref !== "q2") })) } });
  });
  renderApp("/study/5");
  await userEvent.click(await screen.findByRole("button", { name: "سنن أبي داود (2407) · weak، worded differently" }));
  await userEvent.click(screen.getByRole("button", { name: "Not a quote" }));
  await waitFor(() => expect(screen.queryByRole("complementary", { name: "سنن أبي داود (2407)" })).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: /^Quotes/ }));
  await userEvent.click(await screen.findByText("Taken back by you (1)"));
  await userEvent.click(screen.getByRole("button", { name: "Put back" }));
  await waitFor(() => expect(sent).toEqual([{ i: 15, j: 21, right: false }, { i: 15, j: 21, right: true }]));
});

test("tapping a time plays from it", async () => {
  server();
  renderApp("/study/5");
  await userEvent.click((await screen.findAllByRole("button", { name: "Play from 0:09" }))[0]!);
  expect(played).toEqual([9]);
});

test("a source card opens and closes in a browser whose scrollIntoView returns a promise", async () => {
  const scroll = vi.fn(() => Promise.resolve());
  Element.prototype.scrollIntoView = scroll as never;
  server();
  renderApp("/study/5");
  const label = await screen.findByRole("button", { name: /سنن أبي داود \(2407\)/ });
  await userEvent.click(label);
  expect(screen.getByRole("complementary", { name: "سنن أبي داود (2407)" })).toBeInTheDocument();
  expect(scroll).toHaveBeenCalled();
  await userEvent.click(label);
  expect(screen.queryByRole("complementary", { name: "سنن أبي داود (2407)" })).toBeNull();
});

test("a doubtful word plays a little before it, and can be called right", async () => {
  const calls = server();
  renderApp("/study/5");
  await userEvent.click(await screen.findByRole("button", { name: "يجوز" }));
  expect(played).toEqual([18]);
  await userEvent.click(screen.getByRole("button", { name: "It is right" }));
  expect(await screen.findByText("No marked place is left.")).toBeInTheDocument();
  expect(calls.find((c) => c.path === "/api/study/5/checked")?.body).toEqual({ i: 22, right: true });
});

test("a doubtful word can be replaced by what another listener heard", async () => {
  const calls = server();
  renderApp("/study/5");
  await userEvent.click(await screen.findByRole("button", { name: "يجوز" }));
  await userEvent.click(screen.getByRole("button", { name: "يكره" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(document.querySelector(".study-fix")?.textContent).toBe("يكره"));
  expect(calls.find((c) => c.path === "/api/study/5/fix")?.body).toEqual({ i: 22, j: 23, text: "يكره" });
});

test("stammers are hidden until asked for", async () => {
  server();
  renderApp("/study/5");
  await screen.findByText("﴿كُتِبَ عَلَيْكُمُ ٱلصِّيَامُ﴾");
  expect(document.querySelector('[data-w="23"]')).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "View" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Show stammers" }));
  expect(document.querySelector('[data-w="23"]')).not.toBeNull();
});

test("a link starts a tafrigh", async () => {
  const calls = server((method, path) => (method === "POST" && path === "/api/study/link" ? json({ study: page.study, job: { id: "j", kind: "study", status: "running", lecture_id: 5, params: {}, progress: {}, result: null, error: null, created_at: "", started_at: null, finished_at: null, updated_at: "" } }, 202) : undefined));
  renderApp("/study");
  await userEvent.type(await screen.findByLabelText("Lesson link (YouTube)"), "not a link");
  expect(screen.queryByRole("button", { name: "Start" })).toBeNull(); // nothing to start yet
  await userEvent.clear(screen.getByLabelText("Lesson link (YouTube)"));
  await userEvent.type(screen.getByLabelText("Lesson link (YouTube)"), "https://youtu.be/abc");
  const start = screen.getByRole("button", { name: "Start" });
  await userEvent.type(screen.getByLabelText("Sheikh"), "فلان");
  await userEvent.click(start);
  await waitFor(() => expect(calls.find((c) => c.path === "/api/study/link")?.body).toEqual({ url: "https://youtu.be/abc", title: null, sheikh: "فلان", whisper: "auto" }));
});

test("the text follows the sound, stops when the reader scrolls away, and comes back on request", async () => {
  server();
  renderApp("/study/5");
  await userEvent.click((await screen.findAllByRole("button", { name: "Play from 0:09" }))[0]!);
  const back = { name: "Back to where the sheikh is" };
  expect(document.querySelector("[data-w].now")?.getAttribute("data-w")).toBe("9");
  expect(screen.queryByRole("button", back)).toBeNull();
  fireEvent.wheel(document.querySelector(".study-text")!);
  vi.mocked(window.scrollBy).mockClear();
  const audio = document.querySelector("audio")!;
  audio.currentTime = 15;
  fireEvent.timeUpdate(audio);
  expect(document.querySelector("[data-w].now")?.getAttribute("data-w")).toBe("15");
  expect(window.scrollBy).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", back));
  expect(window.scrollBy).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", back)).toBeNull();
});

test("opening a source card while the lesson plays keeps the page at the card", async () => {
  server();
  renderApp("/study/5");
  await userEvent.click((await screen.findAllByRole("button", { name: "Play from 0:09" }))[0]!);
  await userEvent.click(screen.getByRole("button", { name: /سنن أبي داود \(2407\)/ }));
  vi.mocked(window.scrollBy).mockClear();
  const audio = document.querySelector("audio")!;
  audio.currentTime = 15;
  fireEvent.timeUpdate(audio);
  expect(window.scrollBy).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Back to where the sheikh is" })).toBeInTheDocument();
});

test("following along puts the video on top, at the same place", async () => {
  server((method, path) => (method === "GET" && path === "/api/study/5" ? json({ ...page, study: { ...page.study, has_video: true } }) : undefined));
  renderApp("/study/5");
  await screen.findByRole("checkbox", { name: "Follow along" });
  document.querySelector("audio")!.currentTime = 12;
  await userEvent.click(screen.getByRole("checkbox", { name: "Follow along" }));
  const video = document.querySelector<HTMLVideoElement>(".study.watch .study-stage video")!;
  fireEvent.loadedMetadata(video);
  expect(video.currentTime).toBe(12);
  expect(document.body).toHaveClass("study-watching");
  await userEvent.click(screen.getByRole("checkbox", { name: "Follow along" }));
  expect(document.body).not.toHaveClass("study-watching");
});
