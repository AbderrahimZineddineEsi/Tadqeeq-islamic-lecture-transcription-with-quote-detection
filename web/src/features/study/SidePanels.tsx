import { useEffect, useState } from "react";
import { useI18n } from "../../shell/i18n";
import { useMatn, type Change } from "./api";
import { ayahRef, clock, textOf, type Doc, type Doubt, type Quote, type Shown } from "./doc";

export function ContentsPanel({ doc, onGo, onPlay }: { doc: Doc; onGo: (id: string) => void; onPlay: (seconds: number) => void }) {
  const { t } = useI18n();
  const c = doc.counts;
  return (
    <>
      <p className="m-0 text-s text-ink-3">{t("study.counts", { quran: c.quran, hadith: c.hadith, differs: c.differs, weak: c.weak, unmatched: c.unmatched })}</p>
      <ol className="study-toc">
        {doc.toc.map((x) => (
          <li key={x.id} className={`l${x.level} ${x.kind}`}>
            <button className="title" onClick={() => onGo(x.id)}>{x.kind === "matn" ? `[${x.title}]` : x.title}</button>
            <button className="study-time" dir="ltr" onClick={() => onPlay(x.t)} aria-label={t("study.playFrom", { time: clock(x.t) })}>{clock(x.t)}</button>
          </li>
        ))}
      </ol>
    </>
  );
}

/** The places worth hearing again, worst first. One tap plays the place; then the owner says it is right, or writes
 *  what was said. */
export function DoubtsPanel({ doc, shown, chosen, busy, onHear, onChange }: {
  doc: Doc; shown: (Shown | null)[]; chosen: Doubt | null; busy: boolean; onHear: (d: Doubt) => void; onChange: (change: Change) => void;
}) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const open = doc.doubts.filter((d) => d.state === "open");
  const first = open.slice(0, all ? open.length : 20);
  return (
    <>
      <p className="m-0 text-s text-ink-3">{t("study.doubtsHelp")}</p>
      {open.length === 0 && <p className="m-0">{t("study.noDoubts")}</p>}
      <ol className="study-doubts">
        {first.map((d) => (
          <DoubtRow key={`${d.kind}${d.i}`} doubt={d} shown={shown} open={chosen?.i === d.i && chosen.kind === d.kind} busy={busy} onHear={onHear} onChange={onChange} />
        ))}
      </ol>
      {!all && open.length > first.length && <button className="btn small" onClick={() => setAll(true)}>{t("study.moreDoubts", { n: open.length - first.length })}</button>}
    </>
  );
}

function DoubtRow({ doubt: d, shown, open, busy, onHear, onChange }: {
  doubt: Doubt; shown: (Shown | null)[]; open: boolean; busy: boolean; onHear: (d: Doubt) => void; onChange: (change: Change) => void;
}) {
  const { t } = useI18n();
  const word = shown[d.i]?.text ?? "";
  const [text, setText] = useState(word);
  useEffect(() => setText(word), [word]);
  const skipped = d.kind === "skipped";
  const others = [...new Set(d.others.filter(Boolean))].filter((o) => o !== word);
  return (
    <li data-open={open}>
      <button className="place" onClick={() => onHear(d)}>
        <span className="mono" dir="ltr">{clock(d.t)}</span>
        <span>… {textOf(shown, Math.max(0, d.i - 4), d.i)} <mark>{word}</mark> {textOf(shown, d.i + 1, Math.min(shown.length, d.i + 5))} …</span>
      </button>
      <span className="text-s text-ink-3">{d.why ? t("study.machineGuess", { why: d.why }) : t(`study.doubt.${d.kind}`)}</span>
      {open && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            // speech that was skipped is written after the word it follows
            onChange({ kind: "fix", i: d.i, j: d.i + 1, text: text.trim() });
          }}
        >
          {others.length > 0 && (
            <div className="row">
              <span className="text-s">{t("study.othersHeard")}</span>
              {others.map((o) => (
                <button key={o} type="button" className="btn small" onClick={() => setText(skipped ? `${word} ${o}` : o)}>{o}</button>
              ))}
            </div>
          )}
          <input className="input" dir="rtl" value={text} aria-label={t("study.correctWord")} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <button type="button" className="btn small" disabled={busy} onClick={() => onChange({ kind: "checked", i: d.i, right: true })}>{t("study.isRight")}</button>
            <button type="submit" className="btn small primary" disabled={busy || !text.trim() || text.trim() === word}>{t("study.saveFix")}</button>
          </div>
        </form>
      )}
    </li>
  );
}

export function QuotesPanel({ doc, onGo, onChange }: { doc: Doc; onGo: (q: Quote) => void; onChange: (change: Change) => void }) {
  const { t } = useI18n();
  const quotes = Object.values(doc.quotes).sort((a, b) => a.i - b.i);
  return (
    <>
      {quotes.length === 0 && <p className="m-0">{t("study.noQuotes")}</p>}
      <ol className="study-quotes">
        {quotes.map((q) => (
          <li key={q.id}>
            <button className={`place ${q.type}`} onClick={() => onGo(q)}>
              <span className="mono" dir="ltr">{clock(doc.words[q.i]?.[1] ?? 0)}</span>
              <span>
                <b>{q.type === "quran" ? ayahRef(q.ref) : q.ref}</b> {q.said.split(" ").slice(0, 8).join(" ")} …
                {q.weak && <span className="vchip bad ms-1">{t("study.weak")}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {(doc.refused ?? []).length > 0 && (
        <details>
          <summary>{t("study.refused", { n: doc.refused!.length })}</summary>
          <ul className="m-0 list-none p-0 text-s">
            {doc.refused!.map((r) => (
              <li key={r.i} className="flex items-center gap-2 py-1">
                <span className="mono" dir="ltr">{clock(doc.words[r.i]?.[1] ?? 0)}</span>
                <span className="flex-1" dir="rtl">{doc.words.slice(r.i, r.j).map((w) => w[0]).join(" ")} <span className="text-ink-3">({r.ref.replace(/[[\]]/g, "")})</span></span>
                <button className="btn small ghost" onClick={() => onChange({ kind: "refuse", i: r.i, j: r.j, right: true })}>{t("study.putBack")}</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {doc.maybe.length > 0 && (
        <details>
          <summary>{t("study.maybe", { n: doc.maybe.length })}</summary>
          <p className="m-0 text-s text-ink-3">{t("study.maybeHelp")}</p>
          <ul className="ps-4 text-s">
            {doc.maybe.map((m) => (
              <li key={m.i}><span className="mono" dir="ltr">{clock(doc.words[m.i]?.[1] ?? 0)}</span> {m.said} <span className="text-ink-3">({m.ref})</span></li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function MatnPanel({ id, busy, onSave }: { id: number; busy: boolean; onSave: (text: string) => void }) {
  const { t } = useI18n();
  const saved = useMatn(id, true);
  const [text, setText] = useState<string | null>(null);
  const value = text ?? saved.data?.text ?? "";
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => (e.preventDefault(), onSave(value))}>
      <p className="m-0 text-s text-ink-3">{t("study.matnHelp")}</p>
      <textarea className="input font-read !h-auto py-2" dir="rtl" rows={14} aria-label={t("study.tab.matn")} value={value} onChange={(e) => setText(e.target.value)} />
      <button className="btn primary small self-start" disabled={busy || text === null}>{t("study.matnSave")}</button>
    </form>
  );
}
