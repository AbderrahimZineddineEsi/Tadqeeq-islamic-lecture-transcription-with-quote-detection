import { useI18n, type MessageKey } from "../../shell/i18n";
import { CURRENT_ENGINES, OLDER_ENGINES } from "./engines";
import { useDetectionSettings, useUpdateDetectionSettings } from "../corpora/api";

// F-012: the old app's four choices (its values, which the engine reads)
const QIRAAT = ["AUTO", "hafs", "warsh", "qaloon"];

/** F-011, F-012, F-046: which engine the next detection uses, and whether it looks for adhkar too. */
export function EnginePanel() {
  const { t } = useI18n();
  const settings = useDetectionSettings();
  const update = useUpdateDetectionSettings();
  const s = settings.data;
  return (
    <section className="panel" aria-labelledby="engine-title">
      <div className="panel-h">
        <h3 id="engine-title" className="text-l font-semibold">{t("settings.engine")}</h3>
        <span className="text-xs text-ink-3">{t("settings.engineHelp")}</span>
      </div>
      <div className="panel-b">
        <div className="choices" role="group" aria-label={t("settings.engineVersion")}>
          {CURRENT_ENGINES.map((e) => (
            <button key={e.id} aria-pressed={s?.engine === e.id} disabled={!s} onClick={() => update.mutate({ engine: e.id })} data-testid={`engine-${e.id}`}>
              <b>{t(e.name)}</b> <span className="mono">{e.id}</span>
              <small>{t(e.help)}</small>
            </button>
          ))}
        </div>
        <details className="opts" open={OLDER_ENGINES.includes(s?.engine ?? "")}>
          <summary>{t("engine.older")}</summary>
          <div className="seg" role="group" aria-label={t("engine.older")}>
            {OLDER_ENGINES.map((e) => (
              <button key={e} aria-pressed={s?.engine === e} disabled={!s} onClick={() => update.mutate({ engine: e })} data-testid={`engine-${e}`}>
                {e}
              </button>
            ))}
          </div>
        </details>
        {/* only v3 reads this choice; the later engines know the words of the other readings by themselves */}
        {s?.engine === "v3" && (
          <div className="field">
            <span className="label">{t("settings.qiraat")}</span>
            <select
              className="input !h-8 w-auto"
              value={s?.qiraat ?? "AUTO"}
              disabled={!s}
              aria-label={t("settings.qiraat")}
              data-testid="qiraat"
              onChange={(e) => update.mutate({ qiraat: e.target.value })}
            >
              {QIRAAT.map((q) => (
                <option key={q} value={q}>
                  {t(`settings.qiraat.${q}` as MessageKey)}
                </option>
              ))}
            </select>
          </div>
        )}
        <label className="switch">
          <input type="checkbox" checked={s?.adhkar ?? true} disabled={!s} onChange={(e) => update.mutate({ adhkar: e.target.checked })} />
          {t("corp.adhkar.detect")}
        </label>
        <label className="switch">
          <input type="checkbox" checked={s?.laya ?? true} disabled={!s} onChange={(e) => update.mutate({ laya: e.target.checked })} data-testid="engine-laya" />
          <span>{t("engine.laya")}<small className="block text-ink-3">{t("engine.layaHelp")}</small></span>
        </label>
      </div>
    </section>
  );
}
