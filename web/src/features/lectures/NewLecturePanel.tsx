import { useState, type DragEvent, type FormEvent } from "react";
import { useI18n, type MessageKey } from "../../shell/i18n";
import { readStored, writeStored } from "../../shell/storage";
import { useToasts } from "../../shell/toasts";
import { useCreateLecture, useTranscriptionModels, type Job, type NewLecture } from "./api";

type Source = "paste" | "file" | "youtube" | "upload";
const TEXT_FILE = /\.(txt|srt|vtt)$/i;
const LINK = /^(https?:\/\/|www\.|youtu\.be\/|(m\.)?youtube\.com\/)\S+$/i;

/** What was given, from the thing itself: a file by its ending, a single web address as a link, anything else as text. */
export function sourceOf(text: string, file: File | null): Source | null {
  if (file) return TEXT_FILE.test(file.name) ? "file" : "upload";
  const given = text.trim();
  if (!given) return null;
  return LINK.test(given) ? "youtube" : "paste";
}
const MODEL_KEY = "wahy.transcription-model";

/** F-016 to F-020, F-024: one place for a link, a text or a file; what it needs (title, model) shows once it is there.
 *  The fixed sample lecture starts with its own button. */
export function NewLecturePanel({ onStarted }: { onStarted: (job: Job | null) => void }) {
  const { t } = useI18n();
  const toasts = useToasts();
  const create = useCreateLecture();
  const models = useTranscriptionModels();

  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [model, setModel] = useState<string | null>(() => readStored(MODEL_KEY));
  const [fallback, setFallback] = useState(true);

  // the remembered model is only used while it is still available; otherwise the server's default
  const available = models.data?.filter((m) => m.available) ?? [];
  const chosen = available.find((m) => m.id === model)?.id ?? available.find((m) => m.default)?.id ?? null;
  const source = sourceOf(text, file);

  const asr = source === "youtube" || source === "upload";

  function start(lecture: NewLecture) {
    create.mutate(lecture, {
      onSuccess: ({ lecture, job }) => {
        toasts.success(t("lectures.created", { title: lecture.title }));
        onStarted(job);
        setText("");
        setFile(null);
        setTitle("");
      },
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (source === "paste") start({ kind: "paste", title, text });
    else if (source === "file") start({ kind: "file", title, file: file! });
    else if (source === "youtube") start({ kind: "youtube", title, url: text.trim(), model: chosen, fallback });
    else if (source === "upload") start({ kind: "upload", title, file: file!, model: chosen, fallback });
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);
  }

  return (
    <form className={`give${over ? " over" : ""}`} aria-label={t("lectures.new")} onSubmit={submit}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      {file ? (
        <div className="given" data-testid="given-file">
          <b>{file.name}</b>
          <button type="button" className="btn small ghost" onClick={() => setFile(null)}>{t("lectures.removeFile")}</button>
        </div>
      ) : (
        <textarea className="give-text" rows={source === "paste" ? 6 : 2} dir={text ? "auto" : undefined} value={text} aria-label={t("lectures.giveLabel")} placeholder={t("lectures.givePlaceholder")} onChange={(e) => setText(e.target.value)} />
      )}
      {source && (
        <div className="give-more" data-source={source}>
          <div className="field min-w-[220px] flex-1">
            <label className="label" htmlFor="lecture-title">{t("lectures.titleField")}</label>
            <input id="lecture-title" className="input" value={title} placeholder={t(source === "paste" ? "lectures.titleFromText" : "lectures.titleFromSource")} onChange={(e) => setTitle(e.target.value)} />
          </div>
        {asr && (
          <>
            <div className="field min-w-[220px] flex-1">
              <label className="label" htmlFor="asr-model">{t("lectures.model")}</label>
              <select
                id="asr-model"
                className="input"
                value={chosen ?? ""}
                onChange={(e) => {
                  setModel(e.target.value);
                  writeStored(MODEL_KEY, e.target.value);
                }}
              >
                {(models.data ?? []).map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.available}>
                    {m.label}
                    {m.available ? "" : ` — ${m.reason ?? ""}`}
                  </option>
                ))}
              </select>
            </div>
            <label className="switch h-9 self-end">
              <input type="checkbox" checked={fallback} onChange={(e) => setFallback(e.target.checked)} />
              {t("lectures.fallback")}
            </label>
          </>
        )}
        </div>
      )}

      <div className="give-bar">
        <label className="btn ghost give-file">
          {t("lectures.chooseFile")}
          <input type="file" className="sr-only" accept=".txt,.srt,.vtt,audio/*,video/*" data-testid="any-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
        </label>
        <button type="button" className="btn ghost" disabled={create.isPending} onClick={() => start({ kind: "sample" })} title={t("lectures.sampleText")}>
          {t("lectures.source.sample")}
        </button>
        <span className="flex-1" />
        {source && <span className="text-s text-ink-3">{t(`lectures.will.${source}` as MessageKey)}</span>}
        <button type="submit" className="btn primary big" disabled={!source || create.isPending}>
          {t(asr ? "lectures.start.asr" : "lectures.start.paste")}
        </button>
      </div>
    </form>
  );
}
