import { previewURL, type PreviewTarget } from "./preview.ts";
import { readStorage, removeStorage, writeStorage } from "./storage.ts";

export type PreviewHistory = { history: PreviewTarget[]; index: number };
const key = "ormos.tabPreviews";

export function validPreviewHistory(value: unknown, workspace: URL): value is PreviewHistory {
  if (!value || typeof value !== "object") return false;
  const row = value as PreviewHistory;
  return Array.isArray(row.history) && Number.isInteger(row.index) && row.index >= -1 && row.index < row.history.length &&
    row.history.every(item => {
      try { return !!item && typeof item.path === "string" && !!previewURL(item, workspace); }
      catch { return false; }
    });
}
function saved(): Record<string, unknown> {
  try {
    const rows = JSON.parse(readStorage(key) ?? "null");
    if (rows && typeof rows === "object" && !Array.isArray(rows)) return rows;
  } catch { /* invalid saved state starts with empty previews */ }
  return {};
}
// Back and Forward stay in this browser, one history for each terminal tab.
// The preview saved before tabs had previews moves to the first tab opened.
export function loadPreviewHistory(id: string, workspace: URL): PreviewHistory {
  const own = saved()[id];
  if (validPreviewHistory(own, workspace)) return own;
  try {
    const legacy = JSON.parse(readStorage("ormos.previewHistory") ?? "null");
    if (validPreviewHistory(legacy, workspace)) return legacy;
  } catch { /* ignore an invalid earlier preview */ }
  return { history: [], index: -1 };
}
export function savePreviewHistory(id: string, history: PreviewHistory) {
  if (!writeStorage(key, JSON.stringify({ ...saved(), [id]: history }))) return;
  for (const old of ["ormos.previewHistory", "ormos.previewTabs", "ormos.activePreview", "ormos.previewPort"]) removeStorage(old);
}
export function prunePreviewHistories(live: Set<string>) {
  const rows = saved();
  const kept = Object.fromEntries(Object.entries(rows).filter(([id]) => live.has(id)));
  if (Object.keys(kept).length !== Object.keys(rows).length) writeStorage(key, JSON.stringify(kept));
}
