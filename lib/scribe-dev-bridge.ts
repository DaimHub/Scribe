/**
 * Installs `window.scribe` when the renderer runs in a plain browser
 * (`npm run dev:next`), which has no Electron preload to provide it.
 *
 * Two transports, picked at boot:
 *   - REAL — if `npm run dev` is running, electron/services/dev-bridge.ts serves
 *     the actual IPC handlers over loopback HTTP. Real SQLite, real KB, real git.
 *   - FIXTURES — otherwise, lib/scribe-browser-mock.ts. A design surface.
 *
 * Imported for its side effect at the top of components/scribe/app-shell.tsx:
 * module init runs before any component effect, and an effect would be too late
 * (children's effects run before their parents').
 *
 * Dev-only, and dormant under Electron where preload already defined
 * `window.scribe`. The NODE_ENV guard lets bundlers drop the whole thing —
 * including the fixtures — from the packaged build.
 *
 * What the browser CANNOT do, bridge or not (verify these in `npm run dev`):
 *   - recording — system audio needs Electron's desktopCapturer + the macOS
 *     Screen Recording grant, and audio frames aren't streamed over the bridge
 *   - floating windows (mini-recorder) — those are BrowserWindows
 *   - OS integration — opening a note in Obsidian, native folder picker, zoom
 *   - the embedded terminal — denied by the bridge on purpose (node-pty is
 *     arbitrary command execution; see the security note in dev-bridge.ts)
 */

import { createMockTransport } from "./scribe-browser-mock";

/** Keep in sync with PORT in electron/services/dev-bridge.ts. */
const DEV_BRIDGE_PORT = 3131;
const BRIDGE = `http://127.0.0.1:${DEV_BRIDGE_PORT}`;

type Transport = {
  invoke: (path: string, args: unknown[]) => Promise<unknown>;
  subscribe: (path: string, cb: (...args: unknown[]) => void) => () => void;
};

/**
 * Push channels are the one thing NOT derivable from the API path — preload
 * listens on `tree:invalidated` for `tree.onInvalidated`, etc. Every other
 * channel is exactly `namespace:method` (verified against preload.cts).
 */
const EVENT_CHANNELS: Record<string, string> = {
  "voice.onPostProcess": "voice:postProcess",
  "voice.onLibraryChanged": "voice:libraryChanged",
  "tree.onInvalidated": "tree:invalidated",
  "whisperx.onInstallProgress": "whisperx:install-progress",
  "transcribe.onProgress": "transcribe:progress",
  "terminal.onData": "terminal:data",
  "terminal.onExit": "terminal:exit",
  "floating.onRecordingState": "floating:recordingState",
  "floating.onStopRequested": "floating:stopRequested",
  "floating.onNotification": "floating:notification",
  "floating.onStartScribeForEvent": "floating:startScribeForEvent",
};

/**
 * Namespaces preload implements ITSELF, with no IPC behind them — so the bridge
 * has nothing to call. Left undefined on purpose: the renderer's capability
 * guards (`window.scribe?.ui?.setZoomFactor(...)` in lib/appearance.ts) are
 * written to skip silently when absent, and a Proxy that answers to everything
 * would defeat them and reject instead.
 */
const PRELOAD_ONLY = new Set(["ui"]);

/**
 * Preload is an identity pass-through on arguments EXCEPT here: these two pack
 * their positional params into one object, so the bridge has to do the same or
 * the handler destructures a bare string and writes undefined.
 */
const ARG_ADAPTERS: Record<string, (args: unknown[]) => unknown[]> = {
  "templates.update": ([id, patch]) => [{ id, patch }],
  "templates.setMeetingTemplate": ([meetingId, templateId]) => [{ meetingId, templateId }],
};

const isSubscriber = (method: string) => /^on[A-Z]/.test(method);

/** "llm.listKbTree" -> "llm:listKbTree"; "ping" -> "scribe:ping". */
function channelFor(path: string): string {
  const event = EVENT_CHANNELS[path];
  if (event) return event;
  const [ns, method] = path.split(".");
  if (!method) return `scribe:${ns}`;
  // The lone invoke whose channel isn't ns:method. Unreachable anyway: it's an
  // ipcRenderer.send, and the bridge only dispatches ipcMain.handle channels.
  if (path === "audio.sendFrames") return "audio:frames";
  return `${ns}:${method}`;
}

function createBridgeTransport(token: string): Transport {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let events: EventSource | null = null;

  const ensureEvents = () => {
    if (events) return;
    events = new EventSource(`${BRIDGE}/events?token=${encodeURIComponent(token)}`);
    events.onmessage = (e) => {
      const { channel, args } = JSON.parse(e.data) as { channel: string; args: unknown[] };
      // Preload hands callbacks the payload without the IpcRendererEvent, so
      // the args land here already shaped the way call sites expect.
      for (const cb of listeners.get(channel) ?? []) cb(...args);
    };
  };

  return {
    async invoke(path, args) {
      const res = await fetch(`${BRIDGE}/invoke`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-scribe-dev-token": token },
        body: JSON.stringify({
          channel: channelFor(path),
          args: ARG_ADAPTERS[path] ? ARG_ADAPTERS[path](args) : args,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        result?: unknown;
        binary?: string;
        error?: string;
      };
      if (!data.ok) throw new Error(`scribe.${path}: ${data.error}`);
      // Binary results ride as base64 — JSON would turn a Uint8Array into a
      // numeric-keyed object and callers would silently get zero bytes.
      if (typeof data.binary === "string") {
        return Uint8Array.from(atob(data.binary), (c) => c.charCodeAt(0));
      }
      return data.result;
    },
    subscribe(path, cb) {
      ensureEvents();
      const channel = channelFor(path);
      const set = listeners.get(channel) ?? new Set();
      set.add(cb);
      listeners.set(channel, set);
      return () => set.delete(cb);
    },
  };
}

async function pickTransport(): Promise<Transport> {
  try {
    // A 300ms budget: the bridge is on loopback, so if it doesn't answer it
    // isn't there, and we shouldn't stall first paint waiting for it.
    const res = await fetch(`${BRIDGE}/token`, {
      signal: AbortSignal.timeout(300),
    });
    if (res.ok) {
      const { token } = (await res.json()) as { token: string };
      console.info(
        "%c[scribe] dev bridge connected",
        "color:#16a34a;font-weight:bold",
        "— real main process (real DB, KB and git). Recording, floating windows, terminal and OS integration stay unavailable in a browser.",
      );
      return createBridgeTransport(token);
    }
  } catch {
    /* no Electron running — fall through to fixtures */
  }
  console.info(
    "%c[scribe] fixtures active",
    "color:#7c3aed;font-weight:bold",
    "— no main process reachable, so window.scribe is faked: reads return fixtures, writes are no-ops. Run `npm run dev` alongside for real data.",
  );
  return createMockTransport();
}

function installBrowserScribe(): void {
  // window.scribe must exist synchronously at module init, but choosing the
  // transport is async — so calls made before the probe resolves queue on it.
  const ready = pickTransport();

  /**
   * Every node is callable AND traversable, covering both API shapes:
   * top-level functions (`scribe.ping()`) and namespaced ones
   * (`scribe.llm.listKbTree()`).
   */
  const node = (path: string): unknown => {
    const target = () => {};
    return new Proxy(target, {
      get(_t, prop) {
        // Never look thenable: `await scribe.x` must not recurse through .then.
        if (typeof prop === "symbol" || prop === "then") return undefined;
        // Report preload-only namespaces as absent so capability guards hold.
        if (!path && PRELOAD_ONLY.has(String(prop))) return undefined;
        return node(path ? `${path}.${prop}` : String(prop));
      },
      apply(_t, _this, args: unknown[]) {
        const method = path.split(".").pop() ?? "";
        if (!isSubscriber(method)) return ready.then((t) => t.invoke(path, args));
        // Subscribers must return their unsubscribe synchronously, so wire the
        // real one up once the transport lands.
        const cb = args[0] as (...a: unknown[]) => void;
        let off: (() => void) | null = null;
        let cancelled = false;
        void ready.then((t) => {
          if (!cancelled) off = t.subscribe(path, cb);
        });
        return () => {
          cancelled = true;
          off?.();
        };
      },
    });
  };

  window.scribe = node("") as Window["scribe"];
}

if (
  process.env.NODE_ENV !== "production" &&
  typeof window !== "undefined" &&
  !window.scribe
) {
  installBrowserScribe();
}
