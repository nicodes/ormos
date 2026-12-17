import type { IBufferCell, Terminal } from "@xterm/xterm";

// xterm redraws the entire viewport on a whole-row scroll. Move its existing
// rows with the finger and draw only the exposed edge. Rebase periodically
// and at rest so xterm still owns the scrollbar, selection and live position.
export function bindTerminalPixelScroll(terminal: Terminal) {
  const screen = terminal.element?.querySelector<HTMLElement>(".xterm-screen");
  const rows = screen?.querySelector<HTMLElement>(".xterm-rows");
  const edge = new Map<number, HTMLElement>();
  let position: number | undefined, height = 0, width = 0;
  let renderedRow = terminal.buffer.active.viewportY;
  let anchor = renderedRow;
  const clear = () => {
    for (const element of edge.values()) element.remove();
    edge.clear();
    screen?.style.removeProperty("transform");
  };
  const reset = () => {
    position = undefined;
    clear();
  };
  const paint = () => {
    if (!screen || !rows || position === undefined) return;
    const buffer = terminal.buffer.active;
    if (buffer.type !== "normal" || terminal.modes.mouseTrackingMode !== "none") { reset(); return; }
    const offset = position - renderedRow * height;
    if (Math.abs(offset) < 0.001) { clear(); return; }
    // A very large drag will be rendered by xterm on its next frame. Never
    // manufacture a screenful of spans to cover a single skipped frame.
    if (Math.abs(offset) > 12 * height) return;
    const template = rows.firstElementChild as HTMLElement | null;
    if (!template) return;
    const start = renderedRow + (offset < 0 ? Math.floor(offset / height) : terminal.rows);
    const end = renderedRow + (offset < 0 ? 0 : terminal.rows + Math.ceil(offset / height));
    for (const [index, element] of edge) {
      if (index < start || index >= end) { element.remove(); edge.delete(index); }
    }
    for (let index = start; index < end; index++) {
      if (edge.has(index)) continue;
      const line = buffer.getLine(index);
      if (!line) continue;
      const extra = template.cloneNode(false) as HTMLElement;
      extra.classList.add("terminal-overscan-row");
      extra.setAttribute("aria-hidden", "true");
      extra.style.position = "absolute";
      extra.style.top = `${(index - renderedRow) * height}px`;
      const scratch = buffer.getNullCell();
      let plain = "";
      const flush = () => {
        if (!plain) return;
        const span = document.createElement("span");
        span.textContent = plain;
        span.style.width = `${plain.length * width}px`;
        extra.append(span);
        plain = "";
      };
      for (let column = 0; column < terminal.cols; column++) {
        const cell = line.getCell(column, scratch);
        if (!cell || !cell.getWidth()) continue;
        const text = cell.isInvisible() ? " " : cell.getChars() || " ";
        if (cell.isAttributeDefault() && cell.getWidth() === 1 && text.length === 1 && text.charCodeAt(0) < 128) {
          plain += text;
          continue;
        }
        flush();
        const span = document.createElement("span");
        span.textContent = text;
        span.style.width = `${cell.getWidth() * width}px`;
        if (cell.isBold()) span.classList.add("xterm-bold");
        if (cell.isItalic()) span.classList.add("xterm-italic");
        if (cell.isDim()) span.classList.add("xterm-dim");
        const decorations = [cell.isUnderline() && "underline", cell.isOverline() && "overline", cell.isStrikethrough() && "line-through"].filter(Boolean);
        if (decorations.length) span.style.textDecorationLine = decorations.join(" ");
        color(span, cell, "fg", !!cell.isInverse(), terminal);
        color(span, cell, "bg", !!cell.isInverse(), terminal);
        extra.append(span);
      }
      flush();
      rows.append(extra);
      edge.set(index, extra);
    }
    screen.style.transform = `translate3d(0, ${-offset}px, 0)`;
  };
  const commit = () => {
    if (position === undefined) return;
    const target = Math.floor(position / height + 1e-9);
    if (terminal.buffer.active.viewportY === target) return;
    anchor = target;
    terminal.scrollToLine(target);
  };
  const render = terminal.onRender(() => {
    renderedRow = terminal.buffer.active.viewportY;
    if (position === undefined) return;
    clear();
    paint();
  });
  const resize = terminal.onResize(reset);
  const change = terminal.onScroll(row => { if (row !== anchor) reset(); });
  return {
    scroll(pixels: number, lineHeight: number) {
      if (!screen || !rows || !lineHeight) return false;
      const buffer = terminal.buffer.active;
      if (position === undefined || height !== lineHeight) {
        height = lineHeight;
        anchor = buffer.viewportY;
        position = anchor * height;
        width = parseFloat(screen.style.width) / terminal.cols;
      }
      const bottom = buffer.baseY * height;
      const next = Math.max(0, Math.min(bottom, position + pixels));
      const moved = next !== position;
      position = next;
      // Leave follow mode immediately so incoming output cannot move the
      // history under a finger. At the bottom, resume following immediately.
      if (buffer.viewportY === buffer.baseY || next === bottom || next === 0 ||
          Math.abs(next - buffer.viewportY * height) >= 6 * height) commit();
      paint();
      return moved;
    },
    commit,
    reset() { commit(); reset(); },
    dispose() { reset(); render.dispose(); resize.dispose(); change.dispose(); },
  };
}

function color(span: HTMLElement, cell: IBufferCell, target: "fg" | "bg", inverse: boolean, terminal: Terminal) {
  const foreground = (target === "fg") !== inverse;
  const value = foreground ? cell.getFgColor() : cell.getBgColor();
  const rgb = foreground ? cell.isFgRGB() : cell.isBgRGB();
  const palette = foreground ? cell.isFgPalette() : cell.isBgPalette();
  const property = target === "fg" ? "color" : "backgroundColor";
  if (rgb) span.style[property] = target === "fg" && cell.isDim()
    ? `rgba(${value >> 16},${value >> 8 & 255},${value & 255},0.5)`
    : `#${value.toString(16).padStart(6, "0")}`;
  else if (palette) {
    const bright = foreground && cell.isBold() && terminal.options.drawBoldTextInBrightColors && value < 8;
    span.classList.add(`xterm-${target}-${bright ? value + 8 : value}`);
  } else if (inverse) {
    span.style[property] = foreground ? terminal.options.theme?.foreground ?? "#ffffff" : terminal.options.theme?.background ?? "#000000";
  }
}
