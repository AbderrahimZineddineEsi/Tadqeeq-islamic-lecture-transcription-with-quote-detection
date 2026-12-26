import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../shell/i18n";
import { readStored, writeStored } from "../../shell/storage";
import { audioUrl, videoUrl } from "./api";
import { clock } from "./doc";

const SPEEDS = [1, 1.25, 1.5, 1.75, 2];
const SPEED_KEY = "wahy.study-speed";

export type PlayerHandle = { playFrom: (seconds: number) => void; toggle: () => void };

/** The lesson's sound, kept at the bottom of the page; its video shows in `stage`. `onTime` hears about the position a few times a
 *  second; the page moves its own highlight, so playing never re-renders the text. */
export function Player({ id, hasVideo, duration, handle, onTime, follow, onFollow, stage, watch, onWatch, video, onVideo, onTools }: {
  id: number; hasVideo: boolean; duration: number; handle: React.MutableRefObject<PlayerHandle | null>;
  onTime: (seconds: number) => void; follow: boolean; onFollow: (on: boolean) => void;
  stage: HTMLElement | null; watch: boolean; onWatch: (on: boolean) => void; video: boolean; onVideo: (on: boolean) => void; onTools: () => void;
}) {
  const { t } = useI18n();
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [speed, setSpeed] = useState(() => Number(readStored(SPEED_KEY)) || 1);
  const resume = useRef<{ at: number; play: boolean } | null>(null);

  useEffect(() => {
    if (media.current) media.current.playbackRate = speed;
    writeStored(SPEED_KEY, String(speed));
  }, [speed, video]);

  function go(seconds: number, play: boolean) {
    const el = media.current;
    if (!el) return;
    el.currentTime = Math.max(0, seconds);
    setNow(seconds);
    onTime(seconds);
    if (play) void el.play();
  }
  handle.current = {
    playFrom: (seconds) => go(seconds, true),
    toggle: () => (media.current?.paused ? void media.current.play() : media.current?.pause()),
  };

  /** Sound and video are two elements: the other one goes on from the same place. */
  function show(on: boolean) {
    if (on === video) return;
    const el = media.current;
    resume.current = { at: el?.currentTime ?? 0, play: el ? !el.paused : false };
    onVideo(on);
  }

  const shared = {
    ref: media,
    preload: "metadata",
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onTimeUpdate: () => {
      const at = media.current?.currentTime ?? 0;
      setNow(at);
      onTime(at);
    },
    onLoadedMetadata: () => {
      const el = media.current;
      if (!el) return;
      el.playbackRate = speed;
      if (!resume.current) return;
      el.currentTime = resume.current.at;
      if (resume.current.play) void el.play();
      resume.current = null;
    },
  };
  return (
    <div className="study-player" role="group" aria-label={t("study.player")}>
      {video ? stage && createPortal(<video key="video" {...shared} src={videoUrl(id)} className="study-video" playsInline onClick={() => handle.current?.toggle()} />, stage) : <audio key="audio" {...shared} src={audioUrl(id)} />}
      <button className="btn primary !w-[92px]" onClick={() => handle.current?.toggle()}>{t(playing ? "study.pause" : "study.play")}</button>
      <button className="iconbtn mono" aria-label={t("study.back10")} title={t("study.back10")} onClick={() => go(now - 10, playing)}><span dir="ltr">−10</span></button>
      <span className="mono text-s" dir="ltr">{clock(now)}{!watch && ` / ${clock(duration)}`}</span>
      <input className="min-w-[80px] flex-1 accent-(--wahy-accent)" type="range" min={0} max={Math.max(1, Math.floor(duration))} step={1} value={Math.min(now, duration)} aria-label={t("study.position")} onChange={(e) => go(Number(e.target.value), playing)} />
      <select className="input !w-[76px]" aria-label={t("study.speed")} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
        {SPEEDS.map((s) => (
          <option key={s} value={s}>×{s}</option>
        ))}
      </select>
      <label className="switch"><input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} />{t("study.follow")}</label>
      {hasVideo && <label className="switch"><input type="checkbox" checked={video} onChange={() => show(!video)} />{t("study.video")}</label>}
      <label className="switch"><input type="checkbox" checked={watch} onChange={(e) => (hasVideo && e.target.checked && show(true), onWatch(e.target.checked))} />{t("study.watch")}</label>
      {watch && <button className="btn small" onClick={onTools}>{t("study.tab.contents")}</button>}
    </div>
  );
}
