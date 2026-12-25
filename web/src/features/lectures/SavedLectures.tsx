import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n, type MessageKey } from "../../shell/i18n";
import { MoreIcon } from "../../shell/icons";
import { Menu } from "../../shell/Menu";
import { useToasts } from "../../shell/toasts";
import { useStudies } from "../study/api";
import { useDeleteAllLectures, useDeleteLecture, useLectures, useRenameLecture, type Lecture } from "./api";
import { formatDate } from "./format";
import { clockText } from "./view/sync";

/** F-027: every lecture, with open, rename, delete and delete all. */
export function SavedLectures() {
  const { t } = useI18n();
  const lectures = useLectures();
  const deleteAll = useDeleteAllLectures();
  const toasts = useToasts();
  const [query, setQuery] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);

  const rows = (lectures.data ?? []).filter((l) => l.title.toLowerCase().includes(query.trim().toLowerCase()));
  // a lecture made as a tafrigh has its own page: opening it as a lecture would show no words
  const studies = new Set(useStudies().data?.map((s) => s.lecture_id));
  const some = (lectures.data?.length ?? 0) > 0;
  if (lectures.data && !some) return <p className="empty">{t("lectures.empty")}</p>;
  return (
    <section className="lectures" aria-labelledby="saved-title">
      <div className="lectures-h">
        <h2 id="saved-title">{t("lectures.saved")}</h2>
        <span className="flex-1" />
        <input className="input" type="search" aria-label={t("lectures.search")} placeholder={t("lectures.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        {some && (
          <Menu label={<MoreIcon />} name={t("lectures.listOptions")} className="iconbtn">
            <button
              className="btn small danger"
              onClick={() => {
                if (!confirmAll) return setConfirmAll(true);
                deleteAll.mutate(undefined, { onSuccess: () => toasts.success(t("lectures.deleted")) });
                setConfirmAll(false);
              }}
              onBlur={() => setConfirmAll(false)}
            >
              {confirmAll ? t("lectures.deleteAllConfirm") : t("lectures.deleteAll")}
            </button>
          </Menu>
        )}
      </div>
      <ul className="lecrows">
        {rows.map((lecture) => (
          <Row key={lecture.id} lecture={lecture} study={studies.has(lecture.id)} />
        ))}
      </ul>
    </section>
  );
}

function Row({ lecture, study }: { lecture: Lecture; study: boolean }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const rename = useRenameLecture();
  const remove = useDeleteLecture();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(lecture.title);
  const [confirm, setConfirm] = useState(false);

  const open = () => navigate(`/${study ? "study" : "lectures"}/${lecture.id}`);
  const kind = `lectures.kind.${lecture.source_kind}` as MessageKey;

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (title.trim() && title.trim() !== lecture.title) rename.mutate({ id: lecture.id, title: title.trim() });
    setEditing(false);
  }

  return (
    <li className="lecrow" data-testid="lecture-row" onClick={(e) => !(e.target as HTMLElement).closest("button, form, .menu") && open()}>
      {editing ? (
        <form className="row flex-1" onSubmit={save}>
          <input autoFocus className="input !w-auto flex-1" aria-label={t("lectures.renameLabel")} value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="btn small primary" type="submit">{t("lectures.renameSave")}</button>
          <button className="btn small ghost" type="button" onClick={() => { setEditing(false); setTitle(lecture.title); }}>{t("lectures.renameCancel")}</button>
        </form>
      ) : (
        <button className="lecname" onClick={open}>{lecture.title}</button>
      )}
      <span className="lecfact">{t(study ? "study.title" : kind)}</span>
      <span className="lecfact">{lecture.duration_s ? clockText(lecture.duration_s) : study ? "" : t("lectures.words", { n: lecture.word_count })}</span>
      <span className="lecfact wide">{formatDate(lecture.updated_at, lang)}</span>
      <Menu label={<MoreIcon />} name={t("lectures.options")} className="iconbtn">
        {(close) => (
          <>
            <p className="menu-note">{t("lectures.facts", { words: lecture.word_count, versions: lecture.version_count })}</p>
            <button className="btn small ghost" onClick={() => { setEditing(true); close(); }}>{t("lectures.rename")}</button>
            <button className="btn small ghost danger" onClick={() => (confirm ? remove.mutate(lecture.id) : setConfirm(true))} onBlur={() => setConfirm(false)}>
              {confirm ? t("lectures.deleteConfirm") : t("lectures.delete")}
            </button>
          </>
        )}
      </Menu>
    </li>
  );
}
