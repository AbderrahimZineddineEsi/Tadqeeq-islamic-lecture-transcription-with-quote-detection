import { useEffect, useRef } from "react";
import { CopyButton } from "../../shell/fields";
import { useI18n } from "../../shell/i18n";
import { ayahRef, type Quote } from "./doc";

/** Everything known about one ayah or hadith: its full text from the book, how the sheikh's wording differs, the
 *  gradings with the scholar's name, and the other places it is found. Nothing here is written by a model. */
export function QuoteCard({ quote: q, onClose, onRefuse }: { quote: Quote; onClose: () => void; onRefuse: () => void }) {
  const { t } = useI18n();
  const card = useRef<HTMLElement>(null);
  // a card that opens near the bottom would hide behind the player: bring it into view (scroll-margin in study.css)
  useEffect(() => {
    card.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); // may return a promise: never from the effect
  }, []);
  const quran = q.type === "quran";
  const words = q.full.split(" ");
  const [from, to] = q.matn ?? [0, words.length];
  return (
    <aside ref={card} className={`study-card ${q.type}`} aria-label={q.ref}>
      <div className="row">
        <b>{quran ? ayahRef(q.ref) : q.ref}</b>
        <span className={`vchip ${q.differs.length ? "unsure" : "ok"}`}>{t(q.differs.length ? "study.cardDiffers" : "study.cardSame")}</span>
        {q.sahihayn && <span className="vchip ok">{t("study.sahihayn")}</span>}
        <span className="flex-1" />
        <CopyButton text={quran ? `﴿${q.full}﴾ [${ayahRef(q.ref)}]` : `${words.slice(from, to).join(" ")} (${q.ref})`} />
        <button className="btn small ghost" onClick={onRefuse} title={t("study.notQuoteHelp")}>{t("study.notQuote")}</button>
        <button className="btn small ghost" onClick={onClose}>{t("study.close")}</button>
      </div>
      <p className={quran ? "full quran" : "full"}>
        {from > 0 && <span className="text-ink-3">{words.slice(0, from).join(" ")} </span>}
        {words.slice(from, to).join(" ")}
        {to < words.length && <span className="text-ink-3"> {words.slice(to).join(" ")}</span>}
      </p>
      {q.differs.length > 0 && (
        <ul>
          {q.differs.map((d, n) => (
            <li key={n} dir="auto">{t(`study.diff.${d.kind}`, { heard: d.heard, book: d.book })}</li>
          ))}
        </ul>
      )}
      {q.type === "hadith" && !q.sahihayn && (
        <p className={q.weak ? "font-semibold text-bad" : undefined} dir="auto">
          {q.gradings.length ? q.gradings.map((g) => `${g.grade} (${g.by}، ${g.work} ${g.number})`).join("؛ ") : t("study.noGrading")}
        </p>
      )}
      {q.places.length > 0 && <p className="text-s text-ink-3" dir="auto">{t("study.places", { list: q.places.join("، ") })}</p>}
    </aside>
  );
}
