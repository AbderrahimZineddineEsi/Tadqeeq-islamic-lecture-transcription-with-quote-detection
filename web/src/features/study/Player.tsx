import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../shell/i18n";
import { readStored, writeStored } from "../../shell/storage";
import { audioUrl, videoUrl } from "./api";
import { clock } from "./doc";

const SPEEDS = [1, 1.25, 1.5, 1.75, 2];
const SPEED_KEY = "wahy.study-speed";

export type PlayerHandle = { playFrom: (seconds: number) => void; toggle: () => void };

/** The lesson's sound (or its video), kept at the bottom of the page. `onTime` hears about the position a few times a
 *  second; the page moves its own highlight, so playing never re-renders the text. */
export function Player({ id, hasVideo, duration, handle, onTime, follow, onFollow }: {
  id: number; hasVideo: boolean; duration: number; handle: React.MutableRefObject<PlayerHandle | null>;
  onTime: (seconds: number) => void; follow: boolean; onFollow: (on: boolean) => void;
}) {
  const { t } = useI18n();
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [video, setVideo] = useState(false);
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

  function swap() {
    const el = media.current;
    resume.current = { at: el?.currentTime ?? 0, play: el ? !el.paused : false };
    setVideo(!video);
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
      {video ? <video key="video" {...shared} src={videoUrl(id)} className="study-video" playsInline /> : <audio key="audio" {...shared} src={audioUrl(id)} />}
      <button className="btn primary !w-[92px]" onClick={() => handle.current?.toggle()}>{t(playing ? "study.pause" : "study.play")}</button>
      <button className="iconbtn mono" aria-label={t("study.back10")} title={t("study.back10")} onClick={() => go(now - 10, playing)}>10−</button>
      <span className="mono text-s" dir="ltr">{clock(now)} / {clock(duration)}</span>
      <input className="min-w-[80px] flex-1 accent-(--wahy-accent)" type="range" dir="ltr" min={0} max={Math.max(1, Math.floor(duration))} step={1} value={Math.min(now, duration)} aria-label={t("study.position")} onChange={(e) => go(Number(e.target.value), playing)} />
      <select className="input !w-[76px]" aria-label={t("study.speed")} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
        {SPEEDS.map((s) => (
          <option key={s} value={s}>×{s}</option>
        ))}
      </select>
      <label className="switch"><input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} />{t("study.follow")}</label>
      {hasVideo && <label className="switch"><input type="checkbox" checked={video} onChange={swap} />{t("study.video")}</label>}
    </div>
  );
}
