import { useEffect, useState, type RefObject } from "react";
import { useI18n } from "../../shell/i18n";
import { citation, textOf, type Doc, type Shown } from "./doc";

/** The browser's clipboard needs https; a tablet on the home network opens the app without it. */
function copyText(text: string) {
  if (navigator.clipboard) return void navigator.clipboard.writeText(text);
  const area = document.createElement("textarea");
  area.value = text;
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

type Chosen = { i: number; j: number; x: number; y: number };
const MOST_WORDS_TO_FIX = 60;

/** Select words with the mouse or a finger: play them, copy them with their source for your notes, or correct them. */
export function SelectionBar({ root, doc, shown, onPlay, onFix }: {
  root: RefObject<HTMLElement>; doc: Doc; shown: (Shown | null)[]; onPlay: (seconds: number) => void; onFix: (i: number, j: number, text: string) => void;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    const look = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !root.current || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!root.current.contains(range.commonAncestorContainer)) return;
      const picked = [...root.current.querySelectorAll<HTMLElement>("[data-w]")].filter((el) => range.intersectsNode(el)).map((el) => Number(el.dataset.w));
      if (picked.length === 0) return;
      const last = Math.max(...picked);
      const quote = Object.values(doc.quotes).find((q) => q.as_book && q.i === last);
      const box = range.getBoundingClientRect();
      setDraft(null);
      setChosen({ i: Math.min(...picked), j: quote ? quote.j : (shown[last]?.fix?.j ?? last + 1), x: box.left + box.width / 2, y: box.top });
    };
    const away = (e: Event) => {
      if (!(e.target as HTMLElement).closest?.(".study-pick")) setChosen(null);
    };
    document.addEventListener("pointerup", look);
    document.addEventListener("pointerdown", away);
    window.addEventListener("scroll", away, { passive: true });
    return () => {
      document.removeEventListener("pointerup", look);
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("scroll", away);
    };
  }, [root, doc, shown]);

  if (!chosen) return null;
  const { i, j } = chosen;
  const close = () => (setChosen(null), window.getSelection()?.removeAllRanges());
  return (
    <div className="study-pick" style={{ left: chosen.x, top: chosen.y }} role="toolbar" aria-label={t("study.selection")}>
      {draft === null ? (
        <>
          <button className="btn small ghost" onClick={() => (onPlay(doc.words[i]?.[1] ?? 0), close())}>{t("study.playHere")}</button>
          <button className="btn small ghost" onClick={() => (copyText(citation(doc, shown, i, j)), close())}>{t("study.copySource")}</button>
          {j - i <= MOST_WORDS_TO_FIX && <button className="btn small ghost" onClick={() => setDraft(textOf(shown, i, j))}>{t("study.correct")}</button>}
        </>
      ) : (
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), onFix(i, j, draft.trim()), close())}>
          <input className="input !w-[min(60vw,420px)]" dir="rtl" autoFocus value={draft} aria-label={t("study.correctWord")} onChange={(e) => setDraft(e.target.value)} />
          <button className="btn small primary" disabled={!draft.trim()}>{t("study.saveFix")}</button>
        </form>
      )}
    </div>
  );
}
