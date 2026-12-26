import { memo, type ReactNode } from "react";
import { useI18n } from "../../shell/i18n";
import { ayahRef, clock, runsOf, type Block, type Doc, type Doubt, type Quote, type Run, type Shown } from "./doc";
import { QuoteCard } from "./QuoteCard";

export type BlockContext = {
  doc: Doc;
  shown: (Shown | null)[];
  doubts: Map<number, Doubt>;
  literal: boolean;                         // show the stammers too
  openQuote: string | null;
  onQuote: (id: string) => void;
  onRefuse: (q: Quote) => void;
  onPlay: (seconds: number) => void;
  onDoubt: (doubt: Doubt) => void;
  onTitle: (block: Block) => void;
};

/** One block of the page. Every word is a <span data-w="its number">: the player finds the word being said by that
 *  number, and a selection knows which words it holds. */
export const BlockView = memo(function BlockView({ block, ctx }: { block: Block; ctx: BlockContext }) {
  const { t } = useI18n();
  const start = ctx.doc.words[block.i]?.[1] ?? 0;
  if (block.type === "heading") return <Heading block={block} ctx={ctx} />;

  const time = (
    <button className="study-time" onClick={() => ctx.onPlay(start)} aria-label={t("study.playFrom", { time: clock(start) })} dir="ltr">
      {clock(start)}
    </button>
  );
  const quotes = block.spans.flatMap((s) => (s.kind === "quote" && s.ref === ctx.openQuote && ctx.doc.quotes[s.ref!]?.i === s.i ? [ctx.doc.quotes[s.ref!]!] : []));
  const cards = quotes.map((q) => <QuoteCard key={q.id} quote={q} onClose={() => ctx.onQuote(q.id)} onRefuse={() => ctx.onRefuse(q)} />);

  if (block.type === "matn") return <MatnBlock block={block} ctx={ctx} time={time} cards={cards} />;
  const label = block.type === "question" ? t("study.question") : block.type === "answer" ? t("study.answer") : null;
  return (
    <div className={`study-block ${block.type}`} id={block.id} data-from={block.i} data-to={block.j}>
      {time}
      <p className={block.verse ? "verse" : undefined}>
        {label && <span className="study-label">{label}</span>}
        <Runs block={block} ctx={ctx} />
      </p>
      {cards}
    </div>
  );
});

function Heading({ block, ctx }: { block: Block; ctx: BlockContext }) {
  const { t } = useI18n();
  const Tag = (["h2", "h3", "h4"] as const)[Math.min(2, (block.level ?? 1) - 1)]!;
  return (
    <Tag className={`study-heading l${block.level ?? 1} ${block.kind ?? ""}`} id={block.id}>
      {block.kind === "matn" ? `[${block.title}]` : block.title}
      {" " /* else the last Arabic letter joins the label's first one */}
      {block.basis !== "owner" && <span className="study-auto" title={t("study.autoHelp")}>{t("study.auto")}</span>}
      <button className="study-edit" onClick={() => ctx.onTitle(block)}>{t("study.editTitle")}</button>
    </Tag>
  );
}

function MatnBlock({ block, ctx, time, cards }: { block: Block; ctx: BlockContext; time: ReactNode; cards: ReactNode }) {
  const { t } = useI18n();
  const heard = <Runs block={block} ctx={ctx} plain />;
  return (
    <div className="study-block matn" id={block.id} data-from={block.i} data-to={block.j}>
      {time}
      {block.printed ? (
        <div>
          {block.printed.lines.map((line, n) => (
            <p key={n} className={line.length === 2 ? "verse" : undefined}>{line.length === 2 ? line.map((half, k) => <span key={k}>{half}</span>) : line[0]}</p>
          ))}
          {(block.printed.differs.length > 0 || ctx.literal) && <details>
            <summary>{t(block.printed.differs.length ? "study.matnHeardDiffers" : "study.matnHeard", { n: block.printed.differs.length })}</summary>
            <p className="heard">{heard}</p>
          </details>}
        </div>
      ) : (
        <div>
          <p>{heard}</p>
          {block.last && <small>{t("study.matnUnchecked")}</small>}
        </div>
      )}
      {cards}
    </div>
  );
}

/** The words of a block, quotes and marks included. `plain`: inside a matn block, matn phrases need no brackets. */
function Runs({ block, ctx, plain = false }: { block: Block; ctx: BlockContext; plain?: boolean }) {
  const halves = new Set(block.spans.filter((s) => s.kind === "half").map((s) => s.i));
  return (
    <>
      {runsOf(block).map((run) => (
        <RunView key={run.i} run={run} ctx={ctx} plain={plain} halves={halves} />
      ))}
    </>
  );
}

function RunView({ run, ctx, plain, halves }: { run: Run; ctx: BlockContext; plain: boolean; halves: Set<number> }) {
  const { t } = useI18n();
  const { span } = run;
  const mark = ctx.doc.words[run.j - 1]?.[2] ?? "";
  const words = (dropMark: boolean) => <Words from={run.i} to={run.j} ctx={ctx} dropMark={dropMark} halves={halves} />;
  if (!span || (plain && span.kind === "matn")) return <>{words(false)} </>;
  if (span.kind === "quote") {
    const q = ctx.doc.quotes[span.ref!]!;
    if (q.as_book && run.i !== q.i) return null; // it was written whole where it began
    const open = ctx.openQuote === q.id;
    return (
      <>
        <span className={`study-quote ${q.type}`} data-open={open}>
          {q.as_book ? <span className="ayah" data-w={q.i}>﴿{q.book}﴾</span> : <>«{words(true)}»</>}
          {mark}
          <button className="study-ref" aria-expanded={open} onClick={() => ctx.onQuote(q.id)}>{badge(q, t)}</button>
        </span>{" "}
      </>
    );
  }
  if (span.kind === "unmatched") {
    return <><span className="study-unmatched" title={t("study.unmatchedHelp")}>«{words(true)}»<sup>{t("study.unmatched")}</sup></span>{mark} </>;
  }
  if (span.kind === "matn") return <><span className="study-matn" data-confirmed={span.confirmed}>({words(true)})</span>{mark} </>;
  return <><b>{words(false)}</b> </>;
}

function badge(q: Quote, t: ReturnType<typeof useI18n>["t"]): string {
  const place = q.type === "quran" ? ayahRef(q.ref) : q.ref;
  const extra = [q.weak ? t("study.weak") : "", q.differs.length ? t("study.differs") : ""].filter(Boolean).join("، ");
  return extra ? `${place} · ${extra}` : place;
}

function Words({ from, to, ctx, dropMark, halves }: { from: number; to: number; ctx: BlockContext; dropMark: boolean; halves: Set<number> }) {
  const out: ReactNode[] = [];
  for (let k = from; k < to; k++) {
    const w = ctx.shown[k];
    if (!w || (w.quiet && !ctx.literal)) continue;
    const end = w.fix ? w.fix.j : k + 1;
    const doubt = ctx.doubts.get(k);
    const text = w.text + (dropMark && end >= to ? "" : w.mark);
    if (halves.has(k)) out.push(<span key={`h${k}`} className="study-half" aria-hidden="true">✽</span>);
    out.push(
      doubt ? (
        <button key={k} data-w={k} className={`study-doubt ${doubt.kind}`} onClick={() => ctx.onDoubt(doubt)}>{text}</button>
      ) : (
        <span key={k} data-w={k} className={w.fix ? "study-fix" : w.quiet ? "study-quiet" : undefined} title={w.fix ? `${w.fix.old}` : undefined}>{text}</span>
      ),
      " ",
    );
  }
  if (out.length) out.pop();
  return <>{out}</>;
}
