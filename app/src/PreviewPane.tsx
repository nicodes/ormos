import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";

import { Portal } from "solid-js/web";
import { readStorage, writeStorage } from "./storage";
import BrowserMenu from "./BrowserMenu";
import { APIError, request } from "./api";
import { parsePreviewAddress, previewURL, type PreviewTarget } from "./preview";
import { loadPreviewHistory, savePreviewHistory, validPreviewHistory } from "./previewHistory";

const addressFor = (target?: PreviewTarget) => target ? `${target.port}${target.path}` : "";
const same = (a?: PreviewTarget, b?: PreviewTarget) => a?.port === b?.port && a?.path === b?.path;
const uniqueRecent = (rows: PreviewTarget[]) => {
  const seen = new Set<string>();
  return rows.filter(item => { const key = addressFor(item); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 50);
};
// Every tab's address bar suggests the same recent visits.
let recentStore: ReturnType<typeof createSignal<PreviewTarget[]>> | undefined;

export default function PreviewPane(props: {
  id: string; onError: (error: string) => void; header: HTMLDivElement; visible: boolean;
  // The address every device shows for this tab, and how to change it.
  shared: PreviewTarget | undefined; share: (target: PreviewTarget, ifUnset?: boolean) => void;
}) {
  const workspace = new URL(location.href);
  const parseAddress = (raw: string, currentPort?: number) => parsePreviewAddress(raw, workspace, currentPort);
  const [current, setCurrent] = createSignal(loadPreviewHistory(props.id, workspace));
  if (!recentStore) {
    let rows: PreviewTarget[] | undefined;
    try {
      const saved = JSON.parse(readStorage("ormos.previewRecent") ?? "null");
      if (validPreviewHistory({ history: saved, index: -1 }, workspace)) rows = saved;
    } catch { /* seed recent visits from existing navigation history */ }
    recentStore = createSignal(uniqueRecent(rows ?? [...current().history].reverse()));
  }
  const [recent, setRecent] = recentStore;
  const remember = (item?: PreviewTarget) => {
    if (!item) return;
    setRecent(rows => uniqueRecent([item, ...rows]));
    writeStorage("ormos.previewRecent", JSON.stringify(recent()));
  };
  const target = () => current().history[current().index];
  const [address, setAddress] = createSignal(addressFor(target()));
  const [navigation, setNavigation] = createSignal(0);
  let addressInput!: HTMLInputElement;
  let historyPanel: HTMLDivElement | undefined;
  const [addressFocused, setAddressFocused] = createSignal(false);
  const [historyDismissed, setHistoryDismissed] = createSignal(false);
  const [historyIndex, setHistoryIndex] = createSignal(-1);
  const [activePorts, setActivePorts] = createSignal<Set<number> | null>(null);
  const historyShown = () => props.visible && addressFocused() && !historyDismissed();
  const filteredRecent = createMemo(() => {
    const query = address().trim().toLowerCase();
    return recent().filter(item => [addressFor(item), `http://localhost:${addressFor(item)}`, `http://127.0.0.1:${addressFor(item)}`, `http://${location.hostname}:${addressFor(item)}`].some(value => value.toLowerCase().includes(query)));
  });
  const [historyPosition, setHistoryPosition] = createSignal({ top: "0px", left: "0px", width: "200px", "max-height": "240px" });
  const placeHistory = () => {
    const rect = addressInput.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    setHistoryPosition({ top: `${rect.bottom + 4}px`, left: `${rect.left}px`, width: `${rect.width}px`, "max-height": `${Math.max(40, Math.min(240, height - rect.bottom - 12))}px` });
  };
  createEffect(on(historyShown, shown => {
    if (!shown) return;
    placeHistory(); setActivePorts(null);
    let live = true;
    let timer: number | undefined;
    const controller = new AbortController();
    const refreshPorts = async () => {
      try {
        const data = await request<{ ports: { port: number }[] }>("/api/ports", undefined, controller.signal);
        if (live) setActivePorts(new Set(data.ports.map(row => row.port)));
      } catch { if (live) setActivePorts(null); }
      finally { if (live) timer = window.setTimeout(() => void refreshPorts(), 3000); }
    };
    void refreshPorts();
    onCleanup(() => { live = false; window.clearTimeout(timer); controller.abort(); });
  }));
  const persist = () => savePreviewHistory(props.id, current());
  const record = (next: PreviewTarget) => {
    remember(next);
    if (same(target(), next)) { setAddress(addressFor(next)); return; }
    setCurrent(row => {
      const history = [...row.history.slice(0, row.index + 1), next].slice(-200);
      return { history, index: history.length - 1 };
    });
    persist(); setAddress(addressFor(next));
  };
  const navigate = () => {
    try {
      const next = parseAddress(address(), target()?.port);
      props.onError(""); record(next); props.share(next); setNavigation(n => n + 1); setHistoryDismissed(true);
    } catch (e) { props.onError(String(e)); }
  };
  const move = (offset: number) => {
    const tab = current(); const index = tab.index + offset;
    if (index < 0 || index >= tab.history.length) return;
    setCurrent(row => ({ ...row, index })); remember(target()); persist(); setAddress(addressFor(target())); props.share(tab.history[index]); setNavigation(n => n + 1);
  };
  const visitRecent = (item: PreviewTarget) => { setAddress(addressFor(item)); navigate(); setHistoryDismissed(true); addressInput.blur(); };
  const historyKey = (event: KeyboardEvent) => {
    if (!historyShown()) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setHistoryDismissed(true); }
    else if (["ArrowDown", "ArrowUp"].includes(event.key) && filteredRecent().length) {
      event.preventDefault();
      setHistoryIndex(index => (index + (event.key === "ArrowDown" ? 1 : index < 0 ? 0 : -1) + filteredRecent().length) % filteredRecent().length);
      historyPanel?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && historyIndex() >= 0) { event.preventDefault(); visitRecent(filteredRecent()[historyIndex()]); }
  };
  const [frameTarget, setFrameTarget] = createSignal<{ url: string }>();
  const [unavailableMessage, setUnavailableMessage] = createSignal("Start your app in the terminal, then refresh.");
  const [availability, setAvailability] = createSignal<"empty" | "checking" | "ready" | "unavailable">("empty");
  createEffect(on(navigation, () => {
    const item = target();
    setFrameTarget(undefined);
    if (!item) { setAvailability("empty"); return; }
    setAvailability("checking");
    const controller = new AbortController();
    let live = true;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    void (async () => {
      const exposed = await request<{ port: number }>("/api/preview", { port: item.port, scheme: workspace.protocol.slice(0, -1) }, controller.signal);
      const url = previewURL({ ...item, port: exposed.port }, workspace);
      await fetch(url, { method: "HEAD", mode: "no-cors", credentials: "omit", cache: "no-store", signal: controller.signal });
      if (live) { setFrameTarget({ url }); setAvailability("ready"); }
    })()
      .catch(error => { if (live) { setUnavailableMessage(error instanceof APIError ? error.message : "This app is not reachable yet. Check Tailscale access, then refresh."); setAvailability("unavailable"); } })
      .finally(() => window.clearTimeout(timeout));
    onCleanup(() => { live = false; window.clearTimeout(timeout); controller.abort(); });
  }));
  // Another device opened a different address in this tab: follow it.
  createEffect(on(() => props.shared, next => {
    if (!next || same(next, target())) return;
    try { previewURL(next, workspace); } catch { return; }
    record(next); setNavigation(n => n + 1);
  }, { defer: true }));
  onMount(() => {
    const initial = target();
    if (props.shared && !same(props.shared, initial)) {
      try { previewURL(props.shared, workspace); record(props.shared); setNavigation(n => n + 1); } catch { /* keep this browser's address */ }
    } else if (initial && !props.shared) props.share(initial, true);
    persist();
    const resize = () => { if (historyShown()) placeHistory(); };
    window.addEventListener("resize", resize); window.visualViewport?.addEventListener("resize", resize);
    onCleanup(() => { window.removeEventListener("resize", resize); window.visualViewport?.removeEventListener("resize", resize); });
  });
  return (
    <>
      <Portal mount={props.header} ref={element => { element.className = "preview-toolbar"; }}>
      <form class="browserbar" hidden={!props.visible} onSubmit={e => { e.preventDefault(); navigate(); }}>
        <input ref={addressInput} role="combobox" aria-expanded={historyShown()} aria-controls="preview-history-list" aria-activedescendant={historyShown() && historyIndex() >= 0 ? `preview-history-${historyIndex()}` : undefined} aria-autocomplete="none" aria-label="Preview address" placeholder="Port or localhost URL" enterkeyhint="go" autocomplete="off" autocapitalize="none" spellcheck={false} value={address()} onFocus={() => { setHistoryDismissed(false); setHistoryIndex(-1); setAddressFocused(true); }} onBlur={() => setAddressFocused(false)} onKeyDown={historyKey} onInput={e => { setAddress(e.currentTarget.value); setHistoryDismissed(false); setHistoryIndex(-1); }} />
        <BrowserMenu visible={props.visible} canGoBack={current().index > 0} canGoForward={current().index < current().history.length - 1} canRefresh={!!target()} back={() => move(-1)} forward={() => move(1)} refresh={() => { remember(target()); setNavigation(n => n + 1); }} openURL={frameTarget()?.url ?? ""} />
      </form>
      </Portal>
      <Show when={historyShown()}><Portal>
        <div ref={historyPanel} class="preview-history" style={historyPosition()} onPointerDown={event => event.preventDefault()}>
          <div id="preview-history-list" role="listbox" aria-label="Recent previews">
          <Show when={filteredRecent().length} fallback={<div class="empty-message history-empty" role="status"><strong>{address().trim() ? "No matching history" : "Enter a port"}</strong><p>{address().trim() ? "Press Enter to open a new address." : "Your recent previews will appear here."}</p></div>}>
            <For each={filteredRecent()}>{(item, index) => <button id={`preview-history-${index()}`} type="button" role="option" aria-selected={historyIndex() === index()} onClick={() => visitRecent(item)}>
              <span class="status-dot" classList={{ online: activePorts()?.has(item.port) === true }} role="img" aria-label={activePorts() === null ? "Port status unavailable" : activePorts()!.has(item.port) ? "Port active" : "Port inactive"} title={activePorts() === null ? "Port status unavailable" : activePorts()!.has(item.port) ? "Port active" : "Port inactive"} /><span>{addressFor(item)}</span>
            </button>}</For>
          </Show></div>
        </div>
      </Portal></Show>
      <div class="pane-content">
      <Show keyed when={frameTarget()} fallback={<div class="empty"><div class="preview-empty-content" role="status">
        <h1>{availability() === "unavailable" ? "App unavailable" : availability() === "checking" ? "Opening app" : address().trim() ? "Ready to preview" : "Enter a port"}</h1>
        <p>{availability() === "unavailable" ? unavailableMessage() : availability() === "checking" ? "Connecting to this port." : address().trim() ? "Press Enter to open your address." : "Open a local app, right here."}</p>
      </div></div>}>
        {item => <iframe title="Local app preview" src={item.url} sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups" referrerpolicy="no-referrer" allow="" />}
      </Show>
      </div>
    </>
  );
}
