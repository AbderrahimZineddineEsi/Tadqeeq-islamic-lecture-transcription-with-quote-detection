import type { MessageKey } from "../../shell/i18n";

/** The engine versions the server knows (the pattern in server/wahy/features/detection/schemas.py). The first two are
 *  the ones to choose from; the older ones stay for comparing (F-011). Version names are never translated. */
export const CURRENT_ENGINES: { id: string; name: MessageKey; help: MessageKey }[] = [
  { id: "v7", name: "engine.sure", help: "engine.sureHelp" },
  { id: "v7:loose", name: "engine.more", help: "engine.moreHelp" },
];
export const OLDER_ENGINES = ["v6", "v6:loose", "v5", "v5:loose", "v4", "v3"];
export const ENGINES = [...CURRENT_ENGINES.map((e) => e.id), ...OLDER_ENGINES];
