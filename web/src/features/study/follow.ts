import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { wordAt, type Doc } from "./doc";

/** The part of the screen where the text shows: under the video or the header bar, above the player. */
function reading(): { top: number; height: number } {
  const bottomOf = (selector: string) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && box.height > 0 && box.top <= 1 ? box.bottom : 0;
  };
  const top = Math.max(0, bottomOf(".appbar"), bottomOf(".study.watch .study-stage"));
  const bottom = document.querySelector(".study-player")?.getBoundingClientRect().top || window.innerHeight;
  return { top, height: Math.max(1, bottom - top) };
}

/** Moves the page only when the line being said leaves the comfortable part, and puts it back near the top, so the
 *  coming lines are visible. */
function bringIntoView(el: Element, always: boolean) {
  const { top, height } = reading();
  const at = (el.getBoundingClientRect().top - top) / height;
  if (always || at < 0.08 || at > 0.62) window.scrollBy({ top: (at - 0.25) * height, behavior: "smooth" });
}

/** The text follows the sound. When the reader scrolls (to write down something that passed) or opens something to read
 *  (`leave()`), it stops following and `away` turns true, until `back()` or a new place is played. */
export function useFollow(root: RefObject<HTMLElement>, doc: Doc, on: boolean) {
  const lit = useRef<{ word: Element | null; block: Element | null }>({ word: null, block: null });
  const [away, setAway] = useState(false);
  const state = useRef({ on, away });
  state.current = { on, away };

  // The highlight moves by hand, outside React: the page has thousands of words and this runs four times a second.
  const onTime = useCallback(
    (seconds: number) => {
      if (!root.current) return;
      const k = wordAt(doc.words, seconds);
      const block = [...root.current.querySelectorAll<HTMLElement>("[data-from]")].find((b) => Number(b.dataset.from) <= k && k < Number(b.dataset.to)) ?? null;
      // an ayah is one piece, and stammers are hidden: then the last piece that has started is the one being said
      const word = block ? ([...block.querySelectorAll<HTMLElement>("[data-w]")].filter((w) => Number(w.dataset.w) <= k).pop() ?? null) : null;
      for (const [name, el] of [["word", word], ["block", block]] as const) {
        if (el === lit.current[name]) continue;
        lit.current[name]?.classList.remove("now");
        el?.classList.add("now");
        lit.current[name] = el;
      }
      const line = word ?? block;
      if (line && state.current.on && !state.current.away) bringIntoView(line, false);
    },
    [root, doc],
  );

  const leave = useCallback(() => {
    if (state.current.on && lit.current.block) setAway(true);
  }, []);

  const back = useCallback(() => {
    setAway(false);
    const line = lit.current.word ?? lit.current.block;
    if (line) bringIntoView(line, true);
  }, []);

  useEffect(() => {
    const moved = (e: Event) => {
      if (e instanceof KeyboardEvent && !["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
      if ((e.target as Element | null)?.closest?.(".study-side, .study-player, input, textarea, select")) return;
      leave();
    };
    const names = ["wheel", "touchmove", "keydown"] as const;
    names.forEach((name) => window.addEventListener(name, moved, { passive: true }));
    return () => names.forEach((name) => window.removeEventListener(name, moved));
  }, [leave]);

  return { onTime, away: on && away, back, leave };
}
