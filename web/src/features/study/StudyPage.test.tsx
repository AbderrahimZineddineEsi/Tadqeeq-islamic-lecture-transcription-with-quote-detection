import { screen, waitFor, within } from "@testing-library/react";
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

test("tapping a time plays from it", async () => {
  server();
  renderApp("/study/5");
  await userEvent.click((await screen.findAllByRole("button", { name: "Play from 0:09" }))[0]!);
  expect(played).toEqual([9]);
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
  await userEvent.click(screen.getByRole("checkbox", { name: "Show stammers" }));
  expect(document.querySelector('[data-w="23"]')).not.toBeNull();
});

test("a link starts a tafrigh", async () => {
  const calls = server((method, path) => (method === "POST" && path === "/api/study/link" ? json({ study: page.study, job: { id: "j", kind: "study", status: "running", lecture_id: 5, params: {}, progress: {}, result: null, error: null, created_at: "", started_at: null, finished_at: null, updated_at: "" } }, 202) : undefined));
  renderApp("/study");
  const start = await screen.findByRole("button", { name: "Start" });
  expect(start).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Lesson link (YouTube)"), "https://youtu.be/abc");
  await userEvent.type(screen.getByLabelText("Sheikh"), "فلان");
  await userEvent.click(start);
  await waitFor(() => expect(calls.find((c) => c.path === "/api/study/link")?.body).toEqual({ url: "https://youtu.be/abc", title: null, sheikh: "فلان", whisper: "auto" }));
});
