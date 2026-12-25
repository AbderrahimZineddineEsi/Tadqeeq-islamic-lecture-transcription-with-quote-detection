import { useI18n } from "../../../shell/i18n";
import { isLayaCheck, isUnfinished, useJobStream, useJobs, type Job } from "../api";

/** After a detection Laya judges what the engine found (server: DetectionService.run_job). This line shows how far it
 *  is; when it ends, the quotes on screen are read again (useJobStream). Nothing is shown once it is done. */
export function LayaCheck({ lectureId }: { lectureId: number }) {
  const job = useJobs().data?.find((j) => j.lecture_id === lectureId && isLayaCheck(j)); // the newest one
  return job && (isUnfinished(job) || job.status === "failed") ? <Line key={job.id} initial={job} /> : null;
}

function Line({ initial }: { initial: Job }) {
  const { t } = useI18n();
  const job = useJobStream(initial);
  if (job.status === "failed") return <span role="status" className="text-s text-bad" title={job.error ?? undefined}>{t("lecture.layaFailed")}</span>;
  if (!isUnfinished(job)) return null;
  return <span role="status" className="text-s text-ink-2" data-testid="laya-check">{t("lecture.layaRunning", { n: Math.round(Number(job.progress.percent ?? 0)) })}</span>;
}
