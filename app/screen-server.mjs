// Optional loopback companion for long-lived terminals. A passive viewer per
// shell maintains only a screen in RAM. The regular socket owns all input,
// PTY resizing, history and reconnect offsets.
import { createServer } from 'node:http';
import xterm from '@xterm/headless';
import serialize from '@xterm/addon-serialize';
import WebSocket, { WebSocketServer } from 'ws';

const [publicOrigin, port, upstreamPort] = process.argv.slice(2);
if (!/^https?:$/.test(new URL(publicOrigin).protocol) || new URL(publicOrigin).origin !== publicOrigin ||
    ![port, upstreamPort].every(v => /^\d+$/.test(v) && Number(v) > 0 && Number(v) <= 65535)) {
  throw Error('Expected the workspace origin and two loopback ports');
}
const upstream = '127.0.0.1:' + upstreamPort;
const mirrors = new Map();
const validId = /^t_[a-f0-9]{16}$/;
const open = ws => ws.readyState === WebSocket.OPEN;

function mirror(id) {
  const source = new WebSocket('ws://' + upstream + '/api/terminal/' + id + '/ws?flow=1&geometry=1', {
    origin: 'http://' + upstream, handshakeTimeout: 5000, maxPayload: 262144,
  });
  const term = new xterm.Terminal({ allowProposedApi: true, scrollback: 0 });
  const snapshot = new serialize.SerializeAddon();
  term.loadAddon(snapshot);
  const clients = new Set();
  let ready = false, offset = 0, pending;
  function publish() {
    pending = undefined;
    if (!ready || !clients.size || !open(source)) return;
    try {
      const frame = JSON.stringify({ cols: term.cols, rows: term.rows, offset, data: snapshot.serialize({ scrollback: 0 }) });
      const oversized = Buffer.byteLength(frame) > 262144;
      for (const ws of clients) {
        if (ws.bufferedAmount > 262144 || oversized) ws.terminate();
        else if (open(ws)) ws.send(frame);
      }
    } catch { source.terminate(); }
  }
  function changed() {
    if (ready && clients.size && !pending) pending = setTimeout(publish, 50);
  }
  function resize({ cols, rows }) {
    if (cols * rows > 100000) return source.terminate();
    term.resize(cols, rows);
    changed();
  }
  source.on('message', (data, binary) => {
    if (binary) {
      term.write(new Uint8Array(data), () => {
        if (!open(source)) return;
        offset += data.length;
        source.send(JSON.stringify({ type: 'ack', bytes: data.length }));
        changed();
      });
      return;
    }
    const message = JSON.parse(data.toString());
    if (message.type === 'replay') {
      if (!message.size) return source.terminate();
      offset = message.offset;
      resize(message.size);
    } else if (message.type === 'size') {
      term.write('', () => resize(message));
    } else if (message.type === 'replay-end') {
      term.write('', () => { ready = true; publish(); });
    }
  });
  source.on('error', () => source.terminate());
  source.on('close', () => {
    clearTimeout(pending);
    mirrors.delete(id);
    for (const ws of clients) ws.terminate();
    term.dispose();
  });
  return {
    source,
    attach(ws) {
      if (clients.size >= 8) return ws.terminate();
      clients.add(ws);
      ws.on('error', () => ws.terminate());
      ws.on('message', () => ws.terminate());
      const deadline = setTimeout(() => ws.terminate(), 120000);
      ws.on('close', () => { clearTimeout(deadline); clients.delete(ws); });
      if (!pending) publish();
    },
  };
}

async function discover() {
  try {
    const response = await fetch('http://' + upstream + '/api/terminals', { signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (!response.ok) throw Error();
    const rows = (await response.json()).terminals;
    const live = new Set(rows.filter(row => row.alive && validId.test(row.id)).map(row => row.id).slice(0, 8));
    for (const [id, item] of mirrors) if (!live.has(id)) item.source.terminate();
    for (const id of live) if (!mirrors.has(id)) mirrors.set(id, mirror(id));
  } catch {
    for (const item of mirrors.values()) item.source.terminate();
  } finally { setTimeout(discover, 5000); }
}

const server = createServer((_, res) => res.writeHead(404).end());
server.maxConnections = 80;
const viewers = new WebSocketServer({ noServer: true, maxPayload: 256 });
server.on('upgrade', (req, socket, head) => {
  const id = /^\/api\/terminal\/(t_[a-f0-9]{16})\/screen$/.exec(req.url)?.[1];
  const item = mirrors.get(id);
  if (!item || req.headers.host !== new URL(publicOrigin).host || req.headers.origin !== publicOrigin) {
    socket.destroy();
    return;
  }
  viewers.handleUpgrade(req, socket, head, ws => item.attach(ws));
});
server.listen(Number(port), '127.0.0.1', discover);
