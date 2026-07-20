/**
 * DEV-ONLY bridge that exposes the IPC surface over loopback HTTP, so the
 * renderer can run in an ordinary browser (`npm run dev:next`) against the REAL
 * main process — real SQLite, real KB files, real git — instead of the fixtures
 * in lib/scribe-browser-mock.ts.
 *
 * `window.scribe` is normally an IPC tunnel that only exists inside Electron.
 * This serves the same handlers over:
 *   GET  /token           -> the shared secret (readable only by an allowed origin)
 *   POST /invoke          -> { channel, args } dispatched to the ipcMain handler
 *   GET  /events?token=   -> SSE mirror of every webContents.send to the main window
 *
 * ─── SECURITY ───────────────────────────────────────────────────────────────
 * This hands the app's whole API to anything that can reach the port, so it is
 * fenced in four ways. Do not loosen any of them:
 *   1. Never starts unless `!app.isPackaged` — it cannot exist in a shipped build.
 *   2. Binds 127.0.0.1 only, so nothing off-machine can reach it.
 *   3. Strict Origin allow-list — the load-bearing control. Browsers set Origin
 *      themselves and a page cannot forge it, which is what stops a random
 *      website you have open from driving your local Scribe (it also defeats DNS
 *      rebinding: the rebound page still sends its own origin). CORS separately
 *      keeps /token's response unreadable cross-origin.
 *   4. A per-run token on /invoke and /events. Defense in depth only — be honest
 *      about its limit: /token is itself gated just by Origin, which a
 *      NON-browser local client can forge, so it does not withstand a local
 *      attacker. Anything already running code on this machine is outside the
 *      threat model (it could read the DB directly anyway).
 * `terminal:*` is denied outright: it spawns a node-pty, i.e. arbitrary command
 * execution, and is the one thing not worth exposing for a design surface.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

/** Keep in sync with DEV_BRIDGE_PORT in lib/scribe-dev-bridge.ts. */
const PORT = 3131;

const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

/** node-pty = arbitrary command execution. Never reachable over the bridge. */
const DENIED = /^terminal:/;

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const handlers = new Map<string, Handler>();
const sseClients = new Set<ServerResponse>();
let token = "";

/**
 * Record every ipcMain.handle registration so the bridge can dispatch to the
 * same functions the real renderer uses.
 *
 * Patching ipcMain rather than refactoring all of electron/ipc/* keeps ONE
 * source of truth: whatever is actually registered is what the bridge serves,
 * with no second table to drift out of sync (see the 5-layer IPC invariant in
 * CLAUDE.md). Must be called before any register*Ipc().
 */
export function captureIpcHandlers(): void {
  const original = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = ((channel: string, listener: Handler) => {
    handlers.set(channel, listener);
    return original(channel, listener as Parameters<typeof original>[1]);
  }) as typeof ipcMain.handle;
}

function reject(res: ServerResponse, code: number, msg: string): void {
  res.writeHead(code, { "content-type": "text/plain" });
  res.end(msg);
}

/** Applies the Origin allow-list. Returns false when the request is refused. */
function cors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    reject(res, 403, "forbidden origin");
    return false;
  }
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "origin");
  res.setHeader("access-control-allow-headers", "content-type, x-scribe-dev-token");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  return true;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject_) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 5_000_000) req.destroy();
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject_);
  });
}

async function handleInvoke(
  req: IncomingMessage,
  res: ServerResponse,
  sender: BrowserWindow,
): Promise<void> {
  if (req.headers["x-scribe-dev-token"] !== token) return reject(res, 401, "bad token");

  const { channel, args } = JSON.parse(await readBody(req)) as {
    channel: string;
    args: unknown[];
  };

  res.setHeader("content-type", "application/json");
  if (DENIED.test(channel)) {
    res.writeHead(403);
    res.end(JSON.stringify({ ok: false, error: `${channel} is not available over the dev bridge` }));
    return;
  }
  const handler = handlers.get(channel);
  if (!handler) {
    res.writeHead(404);
    res.end(JSON.stringify({ ok: false, error: `no handler for ${channel}` }));
    return;
  }

  try {
    // Only terminal:* (denied above) reads the event, so a sender-shaped stub
    // standing in for the main window is enough for every reachable handler.
    const event = { sender: sender.webContents } as IpcMainInvokeEvent;
    const result = await handler(event, ...(args ?? []));
    res.writeHead(200);
    // This is JSON, not IPC's structured clone, so anything JSON can't express
    // degrades: a Uint8Array would stringify to {"0":82,…} and callers would
    // read zero bytes with no error. Binary rides as base64 instead
    // (voice:readSampleClip is the only such handler today). Map/Set/Date would
    // degrade the same way — none are returned today; this is where to handle it.
    if (result instanceof Uint8Array) {
      res.end(JSON.stringify({ ok: true, binary: Buffer.from(result).toString("base64") }));
      return;
    }
    res.end(JSON.stringify({ ok: true, result: result ?? null }));
  } catch (err) {
    res.writeHead(200);
    res.end(JSON.stringify({ ok: false, error: (err as Error)?.message ?? String(err) }));
  }
}

function handleEvents(req: IncomingMessage, res: ServerResponse): void {
  // EventSource can't set headers, so the token rides in the query string. It
  // never leaves the loopback interface.
  const url = new URL(req.url ?? "", "http://127.0.0.1");
  if (url.searchParams.get("token") !== token) return reject(res, 401, "bad token");

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "access-control-allow-origin": req.headers.origin ?? "",
  });
  res.write(": connected\n\n");
  sseClients.add(res);
  req.on("close", () => sseClients.delete(res));
}

/**
 * Start the bridge and mirror main→renderer pushes to it. Call once, after the
 * main window exists, and only in dev.
 */
export function startDevBridge(win: BrowserWindow): void {
  token = randomBytes(24).toString("hex");

  // Every push (broadcast(), whisper progress, floating state...) funnels
  // through the main window's webContents.send, so wrapping that one object
  // mirrors them all without enumerating channels.
  const wc = win.webContents;
  const originalSend = wc.send.bind(wc);
  wc.send = ((channel: string, ...args: unknown[]) => {
    if (sseClients.size > 0) {
      const frame = `data: ${JSON.stringify({ channel, args })}\n\n`;
      for (const client of sseClients) client.write(frame);
    }
    return originalSend(channel, ...args);
  }) as typeof wc.send;

  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (!cors(req, res)) return;
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        const path = (req.url ?? "").split("?")[0];
        if (path === "/token") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ token }));
        } else if (path === "/invoke" && req.method === "POST") {
          await handleInvoke(req, res, win);
        } else if (path === "/events") {
          handleEvents(req, res);
        } else {
          reject(res, 404, "not found");
        }
      } catch (err) {
        reject(res, 500, (err as Error)?.message ?? "error");
      }
    })();
  });

  server.on("error", (err) => {
    console.warn(`[dev-bridge] not listening: ${err.message}`);
  });
  server.listen(PORT, "127.0.0.1", () => {
    console.log(
      `[dev-bridge] http://127.0.0.1:${PORT} — ${handlers.size} channels for http://localhost:3000 (dev only)`,
    );
  });

  win.on("closed", () => {
    for (const client of sseClients) client.end();
    sseClients.clear();
    server.close();
  });
}
