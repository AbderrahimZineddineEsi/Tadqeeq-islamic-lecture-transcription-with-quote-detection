import "./study.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router-dom";
import { useI18n, type MessageKey } from "../../shell/i18n";
import { Menu } from "../../shell/Menu";
import { readStored, writeStored } from "../../shell/storage";
import { EXPORTS, exportUrl, useChangeStudy, useStudyPage, type StudyPageData } from "./api";
import { BlockView, type BlockContext } from "./Blocks";
import { shownWords, type Block, type Doc, type Doubt, type Quote } from "./doc";
import { useFollow } from "./follow";
import { Player, type PlayerHandle } from "./Player";
import { SelectionBar } from "./SelectionBar";
import { ContentsPanel, DoubtsPanel, MatnPanel, QuotesPanel } from "./SidePanels";

const TABS = ["contents", "doubts", "quotes", "matn"] as const;
type Tab = (typeof TABS)[number];
const FOLLOW_KEY = "wahy.study-follow";
const LITERAL_KEY = "wahy.study-literal";
const WATCH_KEY = "wahy.study-watch";
const SIZE_KEY = "wahy.study-size";
const SIZES = [0.9, 1, 1.15, 1.3, 1.5, 1.75];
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
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [watch, setWatch] = useState(() => readStored(WATCH_KEY) === "yes");
  const [video, setVideo] = useState(() => watch && study.has_video);
  const [tools, setTools] = useState(false);
  const [size, setSize] = useState(() => (SIZES.includes(Number(readStored(SIZE_KEY))) ? Number(readStored(SIZE_KEY)) : 1));
  const { onTime, away, back, leave } = useFollow(text, doc, follow);

  const shown = useMemo(() => shownWords(doc), [doc]);
  const doubts = useMemo(() => new Map(doc.doubts.filter((d) => d.state === "open" && d.kind !== "skipped").map((d) => [d.i, d])), [doc]);
  const play = useCallback((seconds: number) => {
    player.current?.playFrom(seconds);
    back();
  }, [back]);
  const hearDoubt = useCallback((d: Doubt) => {
    setDoubt(d);
    setTab("doubts");
    play(d.t - BEFORE_DOUBT_S);
  }, [play]);
  const toggleQuote = useCallback((q: string) => {
    setOpenQuote((old) => (old === q ? null : q));
    leave(); // the card is there to be read: the page stays with it, not with the sound
  }, [leave]);
  const changeAsync = change.mutate;
  const refuse = useCallback((q: Quote) => {
    setOpenQuote(null);
    changeAsync({ kind: "refuse", i: q.i, j: q.j, right: false });
  }, [changeAsync]);
  const retitle = useCallback(
    (block: Block) => {
      const title = window.prompt(t("study.titlePrompt"), block.title);
      if (title !== null) changeAsync({ kind: "title", i: Number(block.id.slice(1)), title: title.trim() || null });
    },
    [changeAsync, t],
  );
  const ctx = useMemo<BlockContext>(
    () => ({ doc, shown, doubts, literal, openQuote, onQuote: toggleQuote, onRefuse: refuse, onPlay: play, onDoubt: hearDoubt, onTitle: retitle }),
    [doc, shown, doubts, literal, openQuote, toggleQuote, refuse, play, hearDoubt, retitle],
  );

  // following along: the app's own header goes away, the video stays on top and the text runs under it
  useEffect(() => {
    document.body.classList.toggle("study-watching", watch);
    return () => document.body.classList.remove("study-watching");
  }, [watch]);
  function resize(step: number) {
    const next = SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(size) + step))]!;
    setSize(next);
    writeStored(SIZE_KEY, String(next));
  }

  function goTo(elementId: string) {
    setTools(false);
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
    <div className={`study${watch ? " watch" : ""}${tools ? " tools" : ""}`} style={{ "--study-size": size } as CSSProperties}>
      <div className="study-stage" ref={setStage} />
      <header className="study-head">
        <div className="row">
          <Link className="text-s text-accent hover:underline" to="/study">{t("study.back")}</Link>
          <span className="flex-1" />
          <Menu label={t("view.show")}>
            <label className="switch">
              <input type="checkbox" checked={literal} onChange={(e) => (setLiteral(e.target.checked), writeStored(LITERAL_KEY, e.target.checked ? "yes" : "no"))} />
              {t("study.literal")}
            </label>
            <div className="row">
              <span className="label flex-1">{t("study.size")}</span>
              <button className="btn small" disabled={size === SIZES[0]} aria-label={t("study.smaller")} title={t("study.smaller")} onClick={() => resize(-1)}>ا−</button>
              <button className="btn small" disabled={size === SIZES.at(-1)} aria-label={t("study.larger")} title={t("study.larger")} onClick={() => resize(1)}>ا+</button>
            </div>
          </Menu>
          <Menu label={t("study.download")} testid="study-download">
            <a className="btn small ghost" href={exportUrl(id, "print")} target="_blank" rel="noreferrer">{t("study.print")}</a>
            {EXPORTS.map((form) => (
              <a key={form} className="btn small ghost" href={exportUrl(id, form)} download>{t(`study.export.${form}`)}</a>
            ))}
          </Menu>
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
        {tab === "quotes" && <QuotesPanel doc={doc} onChange={change.mutate} onGo={(q) => (setOpenQuote(q.id), goToWord(q.i))} />}
        {tab === "matn" && <MatnPanel id={id} busy={change.isPending} onSave={(matn) => change.mutate({ kind: "matn", text: matn })} />}
      </aside>

      <SelectionBar root={text} doc={doc} shown={shown} onPlay={play} onFix={(i, j, words) => change.mutate({ kind: "fix", i, j, text: words })} />
      {away && <button className="btn primary study-back" onClick={back}>{t("study.backToSheikh")}</button>}
      <Player id={id} hasVideo={study.has_video} duration={doc.info.duration ?? 0} handle={player} onTime={onTime} follow={follow} onFollow={(on) => (setFollow(on), writeStored(FOLLOW_KEY, on ? "yes" : "no"))}
        stage={stage} watch={watch} onWatch={(on) => (setWatch(on), setTools(false), writeStored(WATCH_KEY, on ? "yes" : "no"))} video={video} onVideo={setVideo} onTools={() => setTools(!tools)} />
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
