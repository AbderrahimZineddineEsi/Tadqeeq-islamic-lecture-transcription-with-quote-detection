import { expect, test } from "@playwright/test";

// The words of a verse must stand in the order they are said, also when the app speaks English: from right to left.
test("in English too, the lecture's words run from right to left, in the transcript and on the word board", async ({ page, request }) => {
  const lecture = await (await request.post("/api/lectures/sample")).json();
  await page.addInitScript(() => localStorage.setItem("wahy.lang", "en"));
  for (const [path, place] of [["", ".transcript"], ["/edit", ".board"]]) {
    await page.goto(`/lectures/${lecture.id}${path}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    const words = page.locator(`${place} [data-i]`);
    await expect(words.nth(1)).toBeVisible();
    const [first, second] = [(await words.nth(0).boundingBox())!, (await words.nth(1).boundingBox())!];
    expect(Math.abs(first.y - second.y), "both words are on the first line").toBeLessThan(10);
    expect(second.x + second.width).toBeLessThanOrEqual(first.x + 4);
  }
});
