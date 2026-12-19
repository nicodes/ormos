import { onCleanup, onMount } from "solid-js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { request, type TerminalRow } from "./api";
import { shiftTerminalKey } from "./shiftKey";
import { createTerminalResize } from "./terminalResize";
import { createTerminalInput } from "./terminalInput";
import { openTerminalScreen } from "./terminalScreen";
import { bindTerminalReplay } from "./terminalReplay";
import { createTerminalOutput } from "./terminalOutput";
import { bindTerminalEdits } from "./terminalEdits";
import { bindTerminalTouch } from "./terminalTouch";
import { bindTerminalPixelScroll } from "./terminalPixelScroll";
import { bindTerminalMirror } from "./terminalMirror";

export type TerminalControls = { focus: () => void; keyboard: () => void; type: (data: string) => void; paste: (data: string) => void; scrollToBottom: () => void };
export default function TerminalPane(props: {
  id: string; liveScreens: boolean; onError: (message: string) => void; onStatus: (status: string) => void;
  register: (id: string, controls?: TerminalControls) => void;
  shifted: () => boolean; clearShift: () => void;
}) {
  let container!: HTMLDivElement;
  onMount(() => {
    let disposed = false;
    let generation = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined;
    let discovery: AbortController | undefined;
    let replaying = true;
    const options = {
      cursorBlink: true, cursorStyle: "bar" as const, fontSize: 14, scrollback: 100000,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      theme: { background: "#0b0f19", foreground: "#d1d5db", cursor: "#d1d5db", selectionBackground: "#374151" },
    };
    const terminal = new Terminal(options);
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.open(container);
    let screen: ReturnType<typeof openTerminalScreen> | undefined;
    const closeScreen = () => { screen?.dispose(); screen = undefined; };
    const replay = bindTerminalReplay(container, terminal, closeScreen);
    const mirror = bindTerminalMirror(container, terminal.element!);
    // The grid this device last gave the PTY. Any other grid, live or replayed
    // after a reconnect, means a different device is driving the terminal.
    let mine: { cols: number; rows: number } | undefined;
    let foreign = false, attached = false;
    const output = createTerminalOutput((data, parsed) => terminal.write(data, parsed), () => terminal.reset(), queueMicrotask, {
      resize: size => {
        foreign = mine?.cols !== size.cols || mine.rows !== size.rows;
        terminal.resize(size.cols, size.rows);
        resize.observed(size);
        mirror.set(foreign && !replaying);
      },
      ready: () => {
        replaying = false;
        // Opening a terminal is using it. A dropped connection that returns
        // on an idle device must not take the grid from the device in use.
        if (!attached || !foreign) resize.reconnect();
        attached = true;
        mirror.set(foreign);
        replay.ready();
      },
    });
    const textarea = terminal.textarea!;
    const touchKeyboard = () => window.matchMedia("(pointer: coarse)").matches;
    const dismissKeyboard = () => {
      textarea.inputMode = "none";
      textarea.readOnly = touchKeyboard();
    };
    dismissKeyboard();
    const focus = () => { touchScroll.stop(); dismissKeyboard(); terminal.focus(); };
    const keyboard = () => {
      touchScroll.stop();
      // A fresh focus inside the button's user gesture opens mobile keyboards.
      textarea.blur(); textarea.readOnly = false; textarea.inputMode = "text";
      terminal.focus();
    };
    const touchPointer = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      terminal.blur(); textarea.inputMode = "none"; textarea.readOnly = true;
    };
    textarea.addEventListener("blur", dismissKeyboard);
    container.addEventListener("pointerdown", touchPointer, true);
    const touchScroll = bindTerminalTouch(container, terminal, bindTerminalPixelScroll(terminal));
    const send = (message: object) => {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(message));
      return true;
    };
    const transportInput = createTerminalInput(() => socket?.readyState === WebSocket.OPEN ? socket : undefined, props.onError);
    let pasting = false;
    const type = (data: string) => {
      if (!pasting && props.shifted()) {
        const shifted = shiftTerminalKey(data);
        if (shifted !== undefined) { data = shifted; props.clearShift(); }
      }
      transportInput.send(data);
    };
    const resize = createTerminalResize(() => {
      if (replaying || document.hidden || container.closest("[hidden],[inert]") || !container.clientWidth || !container.clientHeight) return;
      foreign = false; mirror.set(false);
      fit.fit();
      const size = { cols: terminal.cols, rows: terminal.rows };
      // An unsent grid is not the PTY's: the next connection settles ownership.
      if (socket?.readyState === WebSocket.OPEN) mine = size;
      return size;
    }, size => { touchScroll.stop(); return send({ type: "resize", ...size }); });
    let handoff: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      clearTimeout(retry);
      const current = ++generation;
      replaying = true;
      socket?.close(); props.onStatus("Connecting");
      const url = new URL(`/api/terminal/${props.id}/ws`, location.href);
      url.searchParams.set("flow", "1");
      url.searchParams.set("input", "1");
      url.searchParams.set("geometry", "1");
      const offset = output.offset();
      if (offset !== undefined) url.searchParams.set("since", String(offset));
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      closeScreen();
      if (props.liveScreens && terminal.buffer.active.viewportY === terminal.buffer.active.baseY) {
        const feed = new URL(url);
        feed.pathname = `/api/terminal/${props.id}/screen`;
        feed.search = "";
        screen = openTerminalScreen(container, feed, options, offset);
      }
      const ws = new WebSocket(url); socket = ws; ws.binaryType = "arraybuffer";
      const started = performance.now();
      let replayStarted = false;
      let resumePending = false, target = 0;
      const finish = () => {
        clearTimeout(handoff);
        target = 0;
        output.complete();
      };
      ws.onmessage = event => {
        if (disposed || current !== generation) return;
        try {
          if (typeof event.data === "string") {
            const message = JSON.parse(event.data);
            if (message.type === "replay") {
              if (replayStarted) throw new Error("Duplicate terminal replay");
              replayStarted = true; touchScroll.stop();
              // A reconnect with no missed bytes needs no visual transition.
              if (!message.size) closeScreen();
              resumePending = !!message.size && !message.reset;
              if (message.size && message.reset) { replay.begin(true); screen?.enable(); }
              output.begin(message, bytes => {
                if (!disposed && current === generation && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ack", bytes }));
              });
              transportInput.begin(message.inputWindow);
              props.onStatus("Connected");
            } else if (message.type === "size") output.resize(message);
            else if (message.type === "replay-end") {
              if (resumePending) closeScreen();
              resumePending = false;
              // The live screen may already include output generated during
              // replay. Don't step backwards when handing over to history.
              target = screen?.freeze() ?? 0;
              if (target <= (output.offset() ?? 0)) finish();
              else handoff = setTimeout(finish, 1500);
            } else if (message.type === "input-ack") transportInput.ack(message.bytes);
          } else if (event.data instanceof ArrayBuffer) {
            if (resumePending) { resumePending = false; replay.begin(false); screen?.enable(); }
            output.receive(new Uint8Array(event.data));
            if (target && (output.offset() ?? 0) >= target) finish();
          }
        } catch {
          ws.close(1002, "Invalid terminal stream");
        }
      };
      ws.onclose = () => {
        if (disposed || current !== generation) return;
        touchScroll.stop(); transportInput.disconnect();
        clearTimeout(handoff); closeScreen(); output.disconnect();
        replaying = true;
        props.onStatus("Disconnected");
        // Retry a previously stable connection immediately on phone wake.
        // Keep the backoff for failed handshakes and repeated disconnects.
        const stable = replayStarted && performance.now() - started > 5000;
        retry = setTimeout(async () => {
          const controller = new AbortController(); discovery = controller;
          try {
            const rows = (await request<{ terminals: TerminalRow[] }>("/api/terminals", undefined, controller.signal)).terminals;
            if (disposed || current !== generation) return;
            if (rows.some(row => row.id === props.id && row.alive)) connect();
            else { props.onStatus("Exited"); output.complete(); }
          } catch { if (!disposed && current === generation) connect(); }
          finally { if (discovery === controller) discovery = undefined; }
        }, stable ? 0 : 1500);
      };
    };
    const input = terminal.onData(type);
    const observer = new ResizeObserver(resize.request); observer.observe(container);
    const reclaim = () => {
      if (!document.hidden && !container.closest("[hidden],[inert]")) resize.request();
    };
    const interact = () => { if (foreign) reclaim(); };
    window.addEventListener("focus", reclaim);
    document.addEventListener("visibilitychange", reclaim);
    document.addEventListener("pointerdown", interact, true);
    document.addEventListener("keydown", interact, true);
    textarea.addEventListener("beforeinput", interact);
    const paste = (data: string) => {
      pasting = true;
      try { terminal.paste(data); } finally { pasting = false; }
    };
    const unbindEdits = bindTerminalEdits(container, textarea, type, paste);
    props.register(props.id, { focus, keyboard, type, paste, scrollToBottom: () => { touchScroll.stop(); terminal.scrollToBottom(); } });
    connect();
    onCleanup(() => {
      disposed = true; generation++; clearTimeout(retry); discovery?.abort(); observer.disconnect(); resize.dispose(); output.dispose(); transportInput.dispose(); socket?.close();
      clearTimeout(handoff); closeScreen(); replay.dispose(); touchScroll.dispose(); mirror.dispose();
      window.removeEventListener("focus", reclaim);
      document.removeEventListener("visibilitychange", reclaim);
      document.removeEventListener("pointerdown", interact, true);
      document.removeEventListener("keydown", interact, true);
      textarea.removeEventListener("beforeinput", interact);
      textarea.removeEventListener("blur", dismissKeyboard);
      container.removeEventListener("pointerdown", touchPointer, true);
      unbindEdits(); input.dispose(); terminal.dispose(); props.register(props.id);
    });
  });
  return <div class="terminal-container" ref={container} />;
}
