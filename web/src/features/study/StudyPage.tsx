import "./study.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useI18n, type MessageKey } from "../../shell/i18n";
import { readStored, writeStored } from "../../shell/storage";
import { EXPORTS, exportUrl, useChangeStudy, useStudyPage, type StudyPageData } from "./api";
import { BlockView, type BlockContext } from "./Blocks";
import { shownWords, wordAt, type Block, type Doc, type Doubt } from "./doc";
import { Player, type PlayerHandle } from "./Player";
import { SelectionBar } from "./SelectionBar";
import { ContentsPanel, DoubtsPanel, MatnPanel, QuotesPanel } from "./SidePanels";

const TABS = ["contents", "doubts", "quotes", "matn"] as const;
type Tab = (typeof TABS)[number];
const FOLLOW_KEY = "wahy.study-follow";
const LITERAL_KEY = "wahy.study-literal";
const BEFORE_DOUBT_S = 4;                    // start a little before the word, to hear it in its sentence

export function StudyPage() {
  const { t } = useI18n();
  const id = Number(useParams().id);
  const page = useStudyPage(id);
  if (page.isPending) return <p className="text-ink-2">{t("study.loading")}</p>;
  if (page.isError) return <p>{t("study.notReady")} <Link className="text-accent underline" to="/study">{t("study.back")}</Link></p>;
  return <Reader key={id} id={id} page={page.data} />;
}

function Reader({ id, page }: { id: number; page: StudyPageData }) {
  const { t } = useI18n();
  const { doc, study } = page;
  const change = useChangeStudy(id);
  const player = useRef<PlayerHandle | null>(null);
  const text = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>("contents");
  const [openQuote, setOpenQuote] = useState<string | null>(null);
  const [doubt, setDoubt] = useState<Doubt | null>(null);
  const [follow, setFollow] = useState(() => readStored(FOLLOW_KEY) !== "no");
  const [literal, setLiteral] = useState(() => readStored(LITERAL_KEY) === "yes");
  const followRef = useRef(follow);
  followRef.current = follow;

  const shown = useMemo(() => shownWords(doc), [doc]);
  const doubts = useMemo(() => new Map(doc.doubts.filter((d) => d.state === "open" && d.kind !== "skipped").map((d) => [d.i, d])), [doc]);
  const play = useCallback((seconds: number) => player.current?.playFrom(seconds), []);
  const hearDoubt = useCallback((d: Doubt) => {
    setDoubt(d);
    setTab("doubts");
    player.current?.playFrom(d.t - BEFORE_DOUBT_S);
  }, []);
  const toggleQuote = useCallback((q: string) => setOpenQuote((old) => (old === q ? null : q)), []);
  const changeAsync = change.mutate;
  const retitle = useCallback(
    (block: Block) => {
      const title = window.prompt(t("study.titlePrompt"), block.title);
      if (title !== null) changeAsync({ kind: "title", i: Number(block.id.slice(1)), title: title.trim() || null });
    },
    [changeAsync, t],
  );
  const ctx = useMemo<BlockContext>(
    () => ({ doc, shown, doubts, literal, openQuote, onQuote: toggleQuote, onPlay: play, onDoubt: hearDoubt, onTitle: retitle }),
    [doc, shown, doubts, literal, openQuote, toggleQuote, play, hearDoubt, retitle],
  );

  // The highlight moves by hand, outside React: the page has thousands of words and this runs four times a second.
  const lit = useRef<{ word: Element | null; block: Element | null }>({ word: null, block: null });
  const onTime = useCallback((seconds: number) => {
    const root = text.current;
    if (!root) return;
    const k = wordAt(doc.words, seconds);
    const block = [...root.querySelectorAll<HTMLElement>("[data-from]")].find((b) => Number(b.dataset.from) <= k && k < Number(b.dataset.to)) ?? null;
    const word = block?.querySelector(`[data-w="${k}"]`) ?? null;
    if (word !== lit.current.word) {
      lit.current.word?.classList.remove("now");
      word?.classList.add("now");
      lit.current.word = word;
    }
    if (block === lit.current.block) return;
    lit.current.block?.classList.remove("now");
    block?.classList.add("now");
    lit.current.block = block;
    if (followRef.current) block?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [doc]);

  function goTo(elementId: string) {
    document.getElementById(elementId)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  function goToWord(k: number) {
    const block = doc.blocks.find((b) => b.i <= k && k < b.j);
    if (block) document.getElementById(block.id)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).closest("input, textarea, select, button, summary")) return;
      e.preventDefault();
      player.current?.toggle();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);

  return (
    <div className="study">
      <header className="study-head">
        <div className="row">
          <Link className="text-s text-accent hover:underline" to="/study">{t("study.back")}</Link>
          <span className="flex-1" />
          <label className="switch">
            <input type="checkbox" checked={literal} onChange={(e) => (setLiteral(e.target.checked), writeStored(LITERAL_KEY, e.target.checked ? "yes" : "no"))} />
            {t("study.literal")}
          </label>
          <a className="btn small" href={exportUrl(id, "print")} target="_blank" rel="noreferrer">{t("study.print")}</a>
          {EXPORTS.map((form) => (
            <a key={form} className="btn small" href={exportUrl(id, form)} download>{t(`study.export.${form}`)}</a>
          ))}
        </div>
        <h1>{study.title}</h1>
        {study.sheikh && <p className="m-0 text-center text-l">{study.sheikh}</p>}
        <p className="study-notice"><b>{t("study.noticeTitle")}</b> {t("study.notice")}</p>
        {doc.info.quotes_stale && (
          <p className="row m-0 text-s text-ink-2">
            {t("study.stale")}
            <button className="btn small" disabled={change.isPending} onClick={() => change.mutate({ kind: "quotes" })}>{t("study.recheck")}</button>
          </p>
        )}
      </header>

      <div className="study-text" ref={text}>
        {doc.blocks.map((block) => (
          <BlockView key={block.id} block={block} ctx={ctxFor(block, ctx)} />
        ))}
      </div>

      <aside className="study-side" aria-label={t("study.side")}>
        <div className="seg" role="group" aria-label={t("study.side")}>
          {TABS.map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              {t(`study.tab.${name}` as MessageKey)}
              {name === "doubts" && doc.counts.doubts > 0 ? ` ${doc.counts.doubts}` : ""}
            </button>
          ))}
        </div>
        {tab === "contents" && <ContentsPanel doc={doc} onGo={goTo} onPlay={play} />}
        {tab === "doubts" && <DoubtsPanel doc={doc} shown={shown} chosen={doubt} busy={change.isPending} onHear={(d) => (goToWord(d.i), hearDoubt(d))} onChange={change.mutate} />}
        {tab === "quotes" && <QuotesPanel doc={doc} onGo={(q) => (setOpenQuote(q.id), goToWord(q.i))} />}
        {tab === "matn" && <MatnPanel id={id} busy={change.isPending} onSave={(matn) => change.mutate({ kind: "matn", text: matn })} />}
      </aside>

      <SelectionBar root={text} doc={doc} shown={shown} onPlay={play} onFix={(i, j, words) => change.mutate({ kind: "fix", i, j, text: words })} />
      <Player id={id} hasVideo={study.has_video} duration={doc.info.duration ?? 0} handle={player} onTime={onTime} follow={follow} onFollow={(on) => (setFollow(on), writeStored(FOLLOW_KEY, on ? "yes" : "no"))} />
    </div>
  );
}

const QUIET_CONTEXT = new WeakMap<BlockContext, BlockContext>();

/** Opening a quote changes only the blocks that hold it: the others get the same context object as before, so React
 *  skips them. */
function ctxFor(block: Block, ctx: BlockContext): BlockContext {
  if (ctx.openQuote === null || block.spans.some((s) => s.ref === ctx.openQuote)) return ctx;
  let quiet = QUIET_CONTEXT.get(ctx);
  if (!quiet) QUIET_CONTEXT.set(ctx, (quiet = { ...ctx, openQuote: null }));
  return quiet;
}

export type { Doc };
