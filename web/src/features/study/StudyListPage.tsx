import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useI18n, type MessageKey } from "../../shell/i18n";
import { isUnfinished, useJobAction, useJobStream, type Job } from "../lectures/api";
import { useCreateStudy, useDeleteStudy, useStudies, useWorkOnStudy, type Study } from "./api";
import { clock } from "./doc";
import { MoreIcon } from "../../shell/icons";
import { Menu } from "../../shell/Menu";

/** Every study tafrigh, and the one form that makes a new one: a link or a file, nothing else to choose. */
export function StudyListPage() {
  const { t } = useI18n();
  const studies = useStudies();
  return (
    <>
      <div>
        <h1 className="text-xl font-semibold">{t("study.title")}</h1>
        <p className="m-0 max-w-[70ch] text-ink-2">{t("study.intro")}</p>
      </div>
      <NewStudyForm />
      <section className="panel" aria-labelledby="study-saved">
        <div className="panel-h">
          <h2 id="study-saved" className="text-l font-semibold">{t("study.saved")}</h2>
        </div>
        {studies.data?.length === 0 && <p className="panel-b m-0 text-ink-2">{t("study.empty")}</p>}
        <ul className="m-0 list-none p-0">
          {(studies.data ?? []).map((study) => (
            <StudyRow key={study.lecture_id} study={study} />
          ))}
        </ul>
      </section>
    </>
  );
}

function NewStudyForm() {
  const { t } = useI18n();
  const create = useCreateStudy();
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [sheikh, setSheikh] = useState("");
  const ready = file !== null || /^https?:\/\/\S+/.test(url.trim());

  function submit(e: React.FormEvent) {
    e.preventDefault();
    create.mutate({ url, file, title, sheikh }, { onSuccess: () => (setUrl(""), setFile(null), setTitle(""), setSheikh("")) });
  }

  return (
    <form className="panel" onSubmit={submit} aria-label={t("study.new")}>
      <div className="panel-b">
        <div className="row items-end">
          <div className="field min-w-[260px] flex-[3]">
            <label className="label" htmlFor="study-url">{t("study.link")}</label>
            <input id="study-url" className="input mono" dir="ltr" type="url" value={file ? "" : url} disabled={file !== null} placeholder="https://www.youtube.com/watch?v=…" onChange={(e) => setUrl(e.target.value)} />
          </div>
          <label className="btn cursor-pointer">
            {file ? file.name : t("study.orFile")}
            <input type="file" className="sr-only" accept="audio/*,video/*,.mp3,.mp4,.m4a,.wav" aria-label={t("study.orFile")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          {file && <button type="button" className="btn ghost" onClick={() => setFile(null)}>{t("study.noFile")}</button>}
        </div>
        {ready && (
            <div className="row items-end">
              <div className="field min-w-[200px] flex-1">
                <label className="label" htmlFor="study-title">{t("study.lessonTitle")}</label>
                <input id="study-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="field min-w-[200px] flex-1">
                <label className="label" htmlFor="study-sheikh">{t("study.sheikh")}</label>
                <input id="study-sheikh" className="input" value={sheikh} onChange={(e) => setSheikh(e.target.value)} />
              </div>
              <button type="submit" className="btn primary" disabled={create.isPending}>{t("study.start")}</button>
            </div>
        )}
        <p className="m-0 text-s text-ink-3">{t("study.privacy")}</p>
      </div>
    </form>
  );
}

function StudyRow({ study }: { study: Study }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const remove = useDeleteStudy();
  const work = useWorkOnStudy();
  const [sure, setSure] = useState(false);
  const counts = study.counts as Record<string, number>;
  const busy = study.job !== null && isUnfinished(study.job);
  return (
    <li className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0" data-testid="study-row">
      <div className="row">
        <div className="min-w-0 flex-1">
          {study.ready ? <Link to={`/study/${study.lecture_id}`} className="font-semibold hover:underline">{study.title}</Link> : <b className="font-semibold">{study.title}</b>}
          <div className="text-s text-ink-3">
            {[study.sheikh, study.duration_s ? clock(study.duration_s) : "", study.ready ? t("study.rowCounts", { quran: counts.quran ?? 0, hadith: counts.hadith ?? 0, doubts: counts.doubts ?? 0 }) : ""].filter(Boolean).join("، ")}
          </div>
        </div>
        {study.ready && <button className="btn small" onClick={() => navigate(`/study/${study.lecture_id}`)}>{t("study.open")}</button>}
        {!busy && !study.ready && <button className="btn small" disabled={work.isPending} onClick={() => work.mutate({ id: study.lecture_id })}>{t("study.continue")}</button>}
        {!busy && (
          <Menu label={<MoreIcon />} name={t("study.rowOptions")} className="iconbtn">
            <button className="btn small ghost danger" onBlur={() => setSure(false)} onClick={() => (sure ? remove.mutate(study.lecture_id) : setSure(true))}>
              {t(sure ? "study.deleteSure" : "study.delete")}
            </button>
          </Menu>
        )}
      </div>
      {study.job && (busy || study.job.status !== "done") && <StudyProgress job={study.job} />}
    </li>
  );
}

const WAIT_WORTH_SAYING = 5;

function StudyProgress({ job: initial }: { job: Job }) {
  const { t } = useI18n();
  const job = useJobStream(initial);
  const act = { pause: useJobAction("pause"), resume: useJobAction("resume"), cancel: useJobAction("cancel") };
  const stages = (job.progress.stages as string[] | undefined) ?? [];
  const current = stages.indexOf(String(job.progress.stage ?? ""));
  const percent = typeof job.progress.percent === "number" ? Math.round(job.progress.percent) : null;
  const wait = job.progress.wait as { seconds: number } | null | undefined;
  const running = isUnfinished(job);
  if (job.status === "done") return null;
  if (!running) {
    return <p className="m-0 text-s text-bad">{job.status === "failed" ? t("study.failed", { why: job.error ?? "" }) : t("study.stopped")}</p>;
  }
  return (
    <div className="flex flex-col gap-2" data-testid="study-progress">
      <div className="stages" role="list">
        {stages.map((stage, i) => {
          const state = i < current ? "done" : i === current ? "on" : "";
          return (
            <div key={stage} role="listitem" className={state} data-state={state || "todo"} style={state === "on" && percent !== null ? ({ "--pct": `${percent}%` } as React.CSSProperties) : undefined}>
              <i />
              {t(`study.stage.${stage}` as MessageKey)}
              {state === "on" && percent !== null ? ` ${percent}%` : ""}
            </div>
          );
        })}
      </div>
      <div className="row text-s text-ink-3">
        {wait && wait.seconds >= WAIT_WORTH_SAYING && <span>{t("study.waiting", { n: wait.seconds })}</span>}
        <span className="flex-1" />
        {job.status === "running" && <button className="btn small ghost" onClick={() => act.pause.mutate(job.id)}>{t("job.pause")}</button>}
        {job.status === "paused" && <button className="btn small" onClick={() => act.resume.mutate(job.id)}>{t("job.resume")}</button>}
        <button className="btn small ghost danger" onClick={() => act.cancel.mutate(job.id)}>{t("job.cancel")}</button>
      </div>
    </div>
  );
}
