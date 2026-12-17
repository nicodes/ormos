import type { Terminal } from "@xterm/xterm";

// A saved PTY stream contains cursor edits and grid changes. Parse them all,
// but keep the renderer out of view until it paints the reconstructed screen.
export function bindTerminalReplay(container: HTMLElement, terminal: Terminal, onReveal: () => void) {
  let render: ReturnType<Terminal["onRender"]> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let following = true;
  let restoring = false;

  function cancel() {
    render?.dispose();
    render = undefined;
    clearTimeout(timer);
  }
  function reveal() {
    cancel();
    restoring = false;
    onReveal();
    container.removeAttribute("aria-busy");
    container.removeAttribute("data-restoring");
    container.removeAttribute("data-replay");
  }
  function begin(reset: boolean) {
    cancel();
    const buffer = terminal.buffer.active;
    if (reset) following = true;
    else if (!restoring) following = buffer.viewportY === buffer.baseY;
    restoring = true;
    container.setAttribute("aria-busy", "true");
    container.dataset.replay = "parsing";
    timer = setTimeout(() => { container.dataset.restoring = ""; }, 250);
  }
  function ready() {
    if (!restoring) return;
    if (following) terminal.scrollToBottom();
    // Resume xterm's IntersectionObserver before waiting for its paint. A
    // hidden tab can stay here until it becomes visible and actually renders.
    container.dataset.replay = "painting";
    render?.dispose();
    render = terminal.onRender(reveal);
    terminal.refresh(0, terminal.rows - 1);
  }
  return { begin, ready, dispose: cancel };
}
