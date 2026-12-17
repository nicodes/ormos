import { createSignal, onCleanup, Show } from "solid-js";

export default function UploadButton() {
  let picker!: HTMLInputElement;
  let current: XMLHttpRequest | undefined;
  let dismiss: ReturnType<typeof setTimeout> | undefined;
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const [failed, setFailed] = createSignal(false);
  onCleanup(() => { clearTimeout(dismiss); current?.abort(); });

  function send(file: File, label: string) {
    return new Promise<string>((resolve, reject) => {
      if (file.size > 100 * 1024 * 1024) return reject(new Error("100 MiB limit per file."));
      const xhr = current = new XMLHttpRequest();
      xhr.open("POST", "/api/upload?name=" + encodeURIComponent(file.name));
      xhr.responseType = "json";
      xhr.timeout = 610000;
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total) setMessage(label + " · " + Math.floor(100 * event.loaded / event.total) + "%");
      };
      xhr.onload = () => {
        if (xhr.status === 200 && typeof xhr.response?.name === "string") resolve(xhr.response.name);
        else reject(new Error(xhr.response?.error?.message || "Upload failed."));
      };
      xhr.onerror = () => reject(new Error("Connection lost. Check ~/Uploads."));
      xhr.ontimeout = () => reject(new Error("Upload timed out. Check ~/Uploads."));
      xhr.onabort = () => reject(new Error("Upload cancelled."));
      xhr.send(file);
    });
  }

  async function upload() {
    const files = Array.from(picker.files ?? []);
    picker.value = "";
    if (!files.length || busy()) return;
    clearTimeout(dismiss);
    setBusy(true);
    setFailed(false);
    const saved: string[] = [];
    const errors: string[] = [];
    for (const [index, file] of files.entries()) {
      const label = `Uploading ${index + 1}/${files.length} · ${file.name}`;
      setMessage(label);
      try { saved.push(await send(file, label)); }
      catch (error) {
        if (current?.readyState === XMLHttpRequest.UNSENT) break;
        errors.push(file.name + " · " + (error instanceof Error ? error.message : "Upload failed."));
      }
      current = undefined;
    }
    setBusy(false);
    setFailed(errors.length > 0);
    const summary = saved.length === 1 ? "Saved to ~/Uploads/" + saved[0] : `${saved.length} files saved to ~/Uploads`;
    setMessage([...(saved.length ? [summary] : []), ...errors].join("\n"));
    if (!errors.length) dismiss = setTimeout(() => setMessage(""), 6000);
  }

  return <>
    <input hidden multiple type="file" ref={picker} onChange={upload} />
    <button class="header-icon" type="button" aria-label="Upload files" title="Upload files to ~/Uploads" disabled={busy()} onClick={() => picker.click()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
      </svg>
    </button>
    <Show when={message()}>
      <div class="upload-status" classList={{ failed: failed() }}>
        <span role="status">{message()}</span>
        <Show when={!busy()}><button type="button" aria-label="Dismiss upload" onClick={() => setMessage("")}>×</button></Show>
      </div>
    </Show>
  </>;
}
