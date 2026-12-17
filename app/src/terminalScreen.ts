import { Terminal, type ITerminalOptions } from "@xterm/xterm";

// This short-lived renderer is display only. Never feed serialized screen
// contents to the real parser, or count them toward its byte credits.
export function openTerminalScreen(container: HTMLElement, url: URL, options: ITerminalOptions, since = 0) {
  const view = document.createElement("div");
  view.className = "terminal-live-screen";
  view.inert = true;
  view.style.visibility = "hidden";
  let screen: Terminal | undefined;
  let offset = 0, enabled = false, frozen = false, painted = false;
  const ws = new WebSocket(url);
  ws.onclose = () => { if (!frozen) dispose(); };
  ws.onmessage = event => {
    if (frozen) return;
    try {
      const frame = JSON.parse(event.data);
      const { cols, rows, data } = frame;
      if (![cols, rows].every(n => Number.isInteger(n) && n >= 2 && n <= 1000) ||
          cols * rows > 100000 || typeof data !== "string" || data.length > 262144 ||
          !Number.isSafeInteger(frame.offset) || frame.offset < offset) throw Error();
      if (frame.offset < since) return;
      offset = frame.offset;
      if (!screen) {
        screen = new Terminal({ ...options, cols, rows, scrollback: 0, disableStdin: true, cursorBlink: false });
        container.append(view);
        screen.open(view);
      }
      screen.resize(cols, rows);
      if (painted) {
        screen.write("\x1bc" + data);
        return;
      }
      screen.write("\x1bc" + data, () => {
        if (!screen || painted) return;
        const listener = screen.onRender(() => {
          listener.dispose();
          painted = true;
          if (enabled) show();
        });
        screen.refresh(0, screen.rows - 1);
      });
    } catch { dispose(); }
  };
  function show() {
    view.style.visibility = "";
    container.dataset.liveScreen = "";
  }
  function freeze() {
    frozen = true;
    if (ws.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close();
    else ws.close();
    return offset;
  }
  function dispose() {
    enabled = false;
    freeze();
    screen?.dispose();
    screen = undefined;
    view.remove();
    delete container.dataset.liveScreen;
  }
  return {
    enable() { enabled = true; if (painted) show(); },
    freeze, dispose,
  };
}
