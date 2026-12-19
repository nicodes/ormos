type Box = { width: number; height: number };

// Never enlarge a smaller grid: its text is already at the reading size.
export function terminalMirrorScale(grid: Box, room: Box) {
  if (!(grid.width > 0 && grid.height > 0 && room.width > 0 && room.height > 0)) return 1;
  return Math.min(1, room.width / grid.width, room.height / grid.height);
}

// Another device sized the PTY. Show its whole grid, shrunk when it is larger
// than this pane, instead of clipping the prompt and the right-hand columns.
export function bindTerminalMirror(container: HTMLElement, element: HTMLElement) {
  const screen = element.querySelector<HTMLElement>(".xterm-screen");
  let active = false;
  const layout = () => {
    if (!active || !screen) return;
    const style = getComputedStyle(container);
    const grid = { width: screen.offsetWidth, height: screen.offsetHeight };
    const scale = terminalMirrorScale(grid, {
      width: container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      height: container.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
    });
    container.style.setProperty("--mirror-width", `${grid.width}px`);
    container.style.setProperty("--mirror-height", `${grid.height}px`);
    container.style.setProperty("--mirror-scale", String(scale));
    container.dataset.mirror = scale < 1 ? "scaled" : "exact";
  };
  // The renderer may apply a new grid after a paused or hidden frame.
  const observer = new ResizeObserver(layout);
  if (screen) observer.observe(screen);
  observer.observe(container);
  return {
    set(next: boolean) {
      active = next;
      if (active) { layout(); return; }
      delete container.dataset.mirror;
      for (const property of ["--mirror-width", "--mirror-height", "--mirror-scale"]) container.style.removeProperty(property);
    },
    dispose() { observer.disconnect(); },
  };
}
