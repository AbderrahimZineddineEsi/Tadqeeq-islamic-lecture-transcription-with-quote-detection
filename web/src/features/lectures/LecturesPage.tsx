import { useState } from "react";
import { useI18n } from "../../shell/i18n";
import type { Job } from "./api";
import { JobsPanel } from "./JobsPanel";
import { NewLecturePanel } from "./NewLecturePanel";
import { SavedLectures } from "./SavedLectures";

export function LecturesPage() {
  const { t } = useI18n();
  const [started, setStarted] = useState<Job | null>(null);
  return (
    <div className="home">
      <h1>{t("lectures.ask")}</h1>
      <NewLecturePanel onStarted={setStarted} />
      <JobsPanel extra={started} />
      <SavedLectures />
    </div>
  );
}
