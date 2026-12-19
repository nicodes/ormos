import { batch, createEffect, createSignal, ErrorBoundary, lazy, For, onCleanup, onMount, Show } from "solid-js";
import type { TerminalControls } from "./TerminalPane";
import { readStorage, writeStorage } from "./storage";
import { bindAppViewport } from "./viewport";
import PreviewPane from "./PreviewPane";
import TerminalQuickControls from "./TerminalQuickControls";
import UploadButton from "./UploadButton";
import TerminalMenu from "./TerminalMenu";
import { APIError, request, type TerminalRow } from "./api";
import type { PreviewTarget } from "./preview";
import { prunePreviewHistories } from "./previewHistory";

const TerminalPane = lazy(() => import("./TerminalPane"));
const preloadTerminal = () => void TerminalPane.preload().catch(() => { /* handled by the pane boundary */ });

type TerminalTab = { id: string; label: string };
function savedTerminals(): TerminalTab[] {
  try {
    const rows = JSON.parse(readStorage("ormos.terminalTabs") ?? "null");
    if (Array.isArray(rows) && rows.every(row => row && typeof row.id === "string" && typeof row.label === "string")) return [...new Map<string, TerminalTab>(rows.map(row => [row.id, { id: row.id, label: row.label.slice(0, 24) }])).values()];
  } catch { /* the server still knows which shells are live */ }
  const old = readStorage("ormos.terminal");
  return old ? [{ id: old, label: "Terminal 1" }] : [];
}

export default function App() {
  const [tabs, setTabs] = createSignal<TerminalTab[]>([]);
  const [active, setActive] = createSignal("");
  let tabbar: HTMLDivElement | undefined;
  const [editing, setEditing] = createSignal("");
  const [draftName, setDraftName] = createSignal("");
  const [statuses, setStatuses] = createSignal<Record<string, string>>({});
  const [shifted, setShifted] = createSignal(false);
  const [visited, setVisited] = createSignal<Set<string>>(new Set());
  // Each tab is one session: a shell and the app it serves. Either half
  // loads the first time its tab is shown in that view, then stays loaded.
  const [previewed, setPreviewed] = createSignal<Set<string>>(new Set());
  const [previews, setPreviews] = createSignal<Record<string, PreviewTarget>>({});
  const visit = (id: string) => {
    if (id) (view() === "terminal" ? setVisited : setPreviewed)(previous => previous.has(id) ? previous : new Set([...previous, id]));
  };
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(true);
  const [view, setView] = createSignal<"terminal" | "preview">(readStorage("ormos.view") === "preview" ? "preview" : "terminal");
  const [headerMount, setHeaderMount] = createSignal<HTMLDivElement>();
  createEffect(() => {
    if (view() === "terminal" && active()) {
      queueMicrotask(() => tabbar?.querySelector(".selected")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    }
  });
  const switchView = () => {
    saveName();
    setShifted(false);
    setView(previous => previous === "terminal" ? "preview" : "terminal");
    if (view() === "terminal") preloadTerminal();
    visit(active());
    void refresh(!active());
    writeStorage("ormos.view", view());
  };
  const controls = new Map<string, TerminalControls>();
  let liveScreens = false;
  const existing = new Set<string>();
  let sharedTabs = false;
  let sharedPreviews = false;
  let initialized = false;
  let revision = 0;
  let pending = 0;
  let discovery: AbortController | undefined;
  const legacy = new Map(savedTerminals().map(tab => [tab.id, tab.label]));
  let disposed = false;
  const persist = () => {
    writeStorage("ormos.terminalTabs", JSON.stringify(tabs()));
    writeStorage("ormos.activeTerminal", active());
  };
  const rename = (tab: TerminalTab) => {
    setDraftName(tab.label); setEditing(tab.id);
  };
  // Ignore a list request started before a local mutation, and never let
  // a background refresh replace the input in the middle of a rename.
  const shareName = async (id: string, label: string, ifUnset = false) => {
    revision++; pending++;
    try {
      const row = await request<{ label: string }>("/api/terminal-label", { id, label, ifUnset });
      if (!disposed && !editing() && tabs().some(tab => tab.id === id && tab.label === label && label !== row.label)) {
        setTabs(rows => rows.map(tab => tab.id === id ? { id, label: row.label } : tab));
        persist();
      }
    } catch (e) {
      if (!disposed && !(e instanceof APIError && [404, 410].includes(e.status))) setError(String(e));
    } finally { pending--; }
  };
  const sharePreview = async (id: string, target: PreviewTarget, ifUnset = false) => {
    if (!sharedPreviews) return;
    revision++; pending++;
    if (!ifUnset) setPreviews(rows => ({ ...rows, [id]: target }));
    try {
      const row = await request<{ preview: PreviewTarget }>("/api/terminal-preview", { id, port: target.port, path: target.path, ifUnset });
      // Only an address that was already set elsewhere replaces the local one.
      if (!disposed && ifUnset) setPreviews(rows => ({ ...rows, [id]: row.preview }));
    } catch (e) {
      if (!disposed && !(e instanceof APIError && [404, 410].includes(e.status))) setError(String(e));
    } finally { pending--; }
  };
  const saveName = () => {
    const id = editing(); if (!id) return;
    const label = draftName().trim().slice(0, 24); setEditing("");
    if (!label || tabs().find(tab => tab.id === id)?.label === label) return;
    setTabs(rows => rows.map(tab => tab.id === id ? { id, label } : tab));
    persist();
    if (sharedTabs) void shareName(id, label);
  };
  const select = (id: string) => { saveName(); setShifted(false); visit(id); setActive(id); persist(); };
  const addTerminal = async (automatic = false) => {
    if (busy()) return;
    revision++; setBusy(true); setError("");
    try {
      // Omit cwd: the server opens new tabs in the user's home by default.
      const row = await request<TerminalRow>("/api/action", {
        action: "open", ...(automatic && sharedTabs ? { ifEmpty: true } : {}),
      });
      if (disposed) return;
      const label = row.label || `Terminal ${row.number ?? tabs().length + 1}`;
      setTabs(rows => [...rows, { id: row.id, label }]); select(row.id);
    } catch (e) { if (!disposed) setError(String(e)); }
    finally { if (!disposed) setBusy(false); }
  };
  const closeTerminal = async (id: string) => {
    if (busy()) return;
    saveName(); revision++; setBusy(true);
    try {
      await request("/api/action", { action: "kill", id });
    } catch (e) {
      if (!(e instanceof APIError && e.status === 404)) { setError(String(e)); return; }
    } finally { setBusy(false); }
    if (disposed) return;
    const rows = tabs(); const index = rows.findIndex(tab => tab.id === id);
    setTabs(rows.filter(tab => tab.id !== id));
    setVisited(previous => new Set([...previous].filter(value => value !== id)));
    setPreviewed(previous => new Set([...previous].filter(value => value !== id)));
    if (active() === id) select(tabs()[Math.max(0, index - 1)]?.id ?? "");
    setStatuses(previous => { const next = { ...previous }; delete next[id]; return next; });
    persist();
    if (!tabs().length) await refresh(true);
  };
  const setStatus = (id: string, status: string) => {
    setStatuses(previous => ({ ...previous, [id]: status }));
    if (id === active() && status !== "Connected") setShifted(false);
  };
  const refresh = async (ensureTab = false) => {
    if (disposed || (initialized && (busy() || (!ensureTab && (pending || editing()))))) return;
    if (discovery && !ensureTab) return;
    discovery?.abort();
    const controller = new AbortController();
    discovery = controller;
    const atStart = revision;
    try {
      const result = await request<{ terminals: TerminalRow[]; sharedTabs?: boolean; sharedPreviews?: boolean }>("/api/terminals", undefined, controller.signal, headers => {
        liveScreens = headers.get("X-Ormos-Screens") === "1";
      });
      if (disposed || controller.signal.aborted || revision !== atStart || editing()) return;
      sharedTabs = !!result.sharedTabs;
      sharedPreviews = !!result.sharedPreviews;
      const addresses = Object.fromEntries(result.terminals.filter(row => row.alive && row.preview).map(row => [row.id, row.preview!]));
      if (JSON.stringify(addresses) !== JSON.stringify(previews())) setPreviews(addresses);
      const previous = tabs();
      const names = new Map<string, string>();
      const rows = result.terminals.filter(row => row.alive).map((row, index) => {
        const old = previous.find(tab => tab.id === row.id);
        const saved = legacy.get(row.id);
        const local = !sharedTabs ? old?.label ?? saved : undefined;
        // Only import custom names from the pre-sharing UI. Two devices may
        // race here, so the server handles first-write-only atomically.
        if (!initialized && sharedTabs && !row.label && saved && !/^Terminal [0-9]+$/.test(saved)) {
          names.set(row.id, saved);
        }
        const label = row.label || names.get(row.id) || local || `Terminal ${row.number ?? index + 1}`;
        if (!old) existing.add(row.id);
        return old?.label === label ? old : { id: row.id, label };
      });
      if (initialized && rows.length === previous.length && rows.every((row, i) => row === previous[i]) && !ensureTab) return;
      const preferred = initialized ? active() : readStorage("ormos.activeTerminal");
      const next = rows.find(tab => tab.id === preferred)?.id ?? rows.at(-1)?.id ?? "";
      const live = new Set(rows.map(tab => tab.id));
      for (const id of existing) if (!live.has(id)) existing.delete(id);
      prunePreviewHistories(live);
      const open = !initialized || ensureTab;
      initialized = true;
      batch(() => {
        setTabs(rows);
        if (next !== active()) setShifted(false);
        setActive(next);
        setVisited(previous => {
          const retained = new Set([...previous].filter(id => live.has(id)));
          if (view() === "terminal" && next) retained.add(next);
          return retained;
        });
        setPreviewed(previous => {
          const retained = new Set([...previous].filter(id => live.has(id)));
          if (view() === "preview" && next) retained.add(next);
          return retained;
        });
        setStatuses(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => live.has(id))));
        setBusy(false);
      });
      persist();
      for (const [id, label] of names) void shareName(id, label, true);
      // A preview-only visit never starts a shell by itself: + adds a tab.
      if (open && !next && view() === "terminal") await addTerminal(true);
    } catch (e) {
      if (!disposed && !controller.signal.aborted && (!initialized || ensureTab)) {
        setError(String(e)); setBusy(false);
      }
    } finally { if (discovery === controller) discovery = undefined; }
  };
  onMount(() => {
    if (view() === "terminal") preloadTerminal();
    const unbindViewport = bindAppViewport();
    const sync = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = setInterval(sync, 3000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    onCleanup(() => {
      disposed = true; discovery?.abort(); unbindViewport(); clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
    });
  });
  return (
    <main class="app">
      <Show when={error()}><div class="error" role="alert">{error()}<button aria-label="Dismiss error" onClick={() => setError("")}>×</button></div></Show>
      <div class="workspace">
        <header class="pane-header" aria-label="Workspace controls">
          <button class="header-icon" type="button" aria-label={view() === "terminal" ? "Show preview" : "Show terminal"} title={view() === "terminal" ? "Show preview" : "Show terminal"} aria-controls={view() === "terminal" ? "preview-content" : "terminal-content"} onClick={switchView}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <Show when={view() === "terminal"} fallback={<path d="m7 8 4 4-4 4m6 0h4" />}><path d="M3 9h18M6 6.5h.01M9 6.5h.01" /></Show>
            </svg>
          </button>
          <div class="header-controls">
          <div class="terminal-toolbar">
          <div ref={tabbar} class="tabbar" role="tablist" aria-label="Terminal tabs">
            <For each={tabs()}>{tab => <div class="tab" classList={{ selected: active() === tab.id }} role={active() === tab.id ? "tab" : undefined} aria-selected={active() === tab.id ? true : undefined}>
              <Show when={active() === tab.id} fallback={<button class="tab-title" role="tab" aria-selected={false} title={statuses()[tab.id] ?? "Connecting"} onClick={() => select(tab.id)}>
                <i class="status-dot" classList={{ online: statuses()[tab.id] === "Connected", exited: statuses()[tab.id] === "Exited" }} />{tab.label}
                <Show when={view() === "preview" && previews()[tab.id]}>{target => <span class="tab-port">{target().port}</span>}</Show>
              </button>}>
                <div class="tab-title">
                  <i class="status-dot" classList={{ online: statuses()[tab.id] === "Connected", exited: statuses()[tab.id] === "Exited" }} />
                  <span class="tab-name-wrap"><span class="tab-name-size" aria-hidden="true">{editing() === tab.id ? draftName() || " " : tab.label}</span>
                    <input class="tab-name" aria-label="Terminal tab name" maxlength={24} value={editing() === tab.id ? draftName() : tab.label} onFocus={() => rename(tab)} onInput={event => setDraftName(event.currentTarget.value)} onBlur={saveName} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); saveName(); controls.get(active())?.focus(); } else if (event.key === "Escape") { event.preventDefault(); setEditing(""); controls.get(active())?.focus(); } }} />
                  </span>
                  <Show when={view() === "preview" && previews()[tab.id]}>{target => <span class="tab-port">{target().port}</span>}</Show>
                </div>
              </Show>
              <button class="header-icon tab-close" classList={{ "inactive-close": active() !== tab.id }} aria-hidden={active() !== tab.id} tabindex={active() === tab.id ? 0 : -1} disabled={active() !== tab.id} title="End this shell on all devices" aria-label={`Close ${tab.label}`} onClick={() => void closeTerminal(tab.id)}>×</button>
            </div>}</For>
            <button class="header-icon tab-add" aria-label="New terminal tab" disabled={busy()} onClick={() => void addTerminal()}>+</button>
          </div>
          <Show when={view() === "terminal"}>
          <UploadButton />
          <TerminalMenu enabled={!!active()} keyboard={() => controls.get(active())?.keyboard()} focus={() => controls.get(active())?.focus()} type={data => controls.get(active())?.type(data)} paste={data => controls.get(active())?.paste(data)} />
          </Show>
          </div>
          </div>
        </header>
        <div class="workspace-body">
          <section class="pane preview-pane" aria-label="App preview" aria-hidden={view() !== "preview"} inert={view() !== "preview"}>
            {/* Inside the pane: the terminal keeps its size, and its shell its grid, in both views. */}
            <div class="pane-header preview-header" aria-label="Preview controls" ref={setHeaderMount} />
            <div id="preview-content" class="preview-stack">
            <Show when={!busy() && !tabs().length}>
              <div class="empty-message" style={{ height: "100%" }}>No live tabs. Tap + to start one.</div>
            </Show>
            <Show when={headerMount()}>{mount => <For each={tabs().map(tab => tab.id)}>{id => <div class="preview-session" hidden={active() !== id}>
              <Show when={previewed().has(id)}>
                <PreviewPane id={id} onError={setError} header={mount()} visible={view() === "preview" && active() === id} shared={previews()[id]} share={(target, ifUnset) => void sharePreview(id, target, ifUnset)} />
              </Show>
            </div>}</For>}</Show>
            </div>
          </section>
          <section class="pane terminal-pane" aria-label="Terminal" aria-hidden={view() !== "terminal"} inert={view() !== "terminal"}>
          <div id="terminal-content" class="pane-content">
          <div class="terminal-stack">
            <Show when={!busy() && !tabs().length}>
              <div class="empty-message" style={{ height: "100%" }}>No live terminals. Tap + to start one.</div>
            </Show>
            <For each={tabs().map(tab => tab.id)}>{id => <div class="terminal-session" hidden={active() !== id}>
              <Show when={visited().has(id)}>
                <ErrorBoundary fallback={<div class="empty-message" style={{ height: "100%" }} role="alert"><strong>Terminal unavailable</strong><p>Refresh the page to load the current terminal UI.</p></div>}>
                <TerminalPane id={id} liveScreens={liveScreens && existing.has(id)} onError={setError} shifted={() => active() === id && shifted()} clearShift={() => setShifted(false)} onStatus={status => setStatus(id, status)} register={(id, value) => value ? controls.set(id, value) : controls.delete(id)} />
                </ErrorBoundary>
              </Show>
            </div>}</For>
          </div>
          <TerminalQuickControls enabled={statuses()[active()] === "Connected"} shifted={shifted()} shift={() => setShifted(previous => !previous)} keyboard={() => controls.get(active())?.keyboard()} type={data => controls.get(active())?.type(data)} scrollToBottom={() => controls.get(active())?.scrollToBottom()} />
          </div>
          </section>
        </div>
      </div>
    </main>
  );
}
