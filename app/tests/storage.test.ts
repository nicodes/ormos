import assert from "node:assert/strict";
import { test } from "node:test";
import { readStorage, writeStorage, removeStorage } from "../src/storage.ts";
import { loadPreviewHistory, prunePreviewHistories, savePreviewHistory } from "../src/previewHistory.ts";

test("workspace storage is optional while saved-item writes report failures", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("Storage denied"); } });
    assert.equal(readStorage("state"), null);
    assert.equal(writeStorage("state", "value"), false);
    assert.equal(removeStorage("state"), false);
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { if (value.length > 8) throw new Error("Quota exceeded"); data.set(key, value); },
      removeItem: (key: string) => data.delete(key),
    }});
    assert.equal(writeStorage("state", "value"), true);
    assert.equal(readStorage("state"), "value");
    assert.equal(writeStorage("state", "larger than quota"), false);
    assert.equal(readStorage("state"), "value", "a failed save must not erase previous data");
    assert.equal(removeStorage("state"), true);
    assert.equal(readStorage("state"), null);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("each tab keeps its own preview history and adopts the earlier single preview once", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => data.delete(key),
  }});
  try {
    const workspace = new URL("https://box.example.ts.net:4242/");
    const earlier = { history: [{ port: 3000, path: "/" }, { port: 3000, path: "/about" }], index: 1 };
    data.set("ormos.previewHistory", JSON.stringify(earlier));
    assert.deepEqual(loadPreviewHistory("t_one", workspace), earlier);
    savePreviewHistory("t_one", earlier);
    assert.equal(data.has("ormos.previewHistory"), false, "the earlier preview belongs to one tab only");
    assert.deepEqual(loadPreviewHistory("t_two", workspace), { history: [], index: -1 });
    savePreviewHistory("t_two", { history: [{ port: 5173, path: "/" }], index: 0 });
    assert.deepEqual(loadPreviewHistory("t_one", workspace), earlier);
    assert.equal(loadPreviewHistory("t_two", workspace).history[0].port, 5173);
    prunePreviewHistories(new Set(["t_two"]));
    assert.deepEqual(loadPreviewHistory("t_one", workspace), { history: [], index: -1 }, "closed tabs leave nothing behind");
    assert.equal(loadPreviewHistory("t_two", workspace).index, 0);
    data.set("ormos.tabPreviews", JSON.stringify({ t_two: { history: [{ port: 4242, path: "/" }], index: 0 }, t_bad: "x" }));
    assert.deepEqual(loadPreviewHistory("t_two", workspace), { history: [], index: -1 }, "the workspace port is never a preview");
    assert.deepEqual(loadPreviewHistory("t_bad", workspace), { history: [], index: -1 });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
