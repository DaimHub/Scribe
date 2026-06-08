// Owns the single PTY-backed session behind the embedded terminal panel.
//
// node-pty is a prebuilt native addon. Its `index.js` reassigns
// `module.exports = requirePlatformSpecificPackage()`, which defeats the static
// named-export interop a NodeNext ESM `import { spawn }` relies on — so we load
// it through `createRequire` (the bulletproof CJS path) and keep only a type
// import for the compiler. This service stays electron-free (node-pty + node
// builtins only); the IPC layer owns the renderer wiring.
import { createRequire } from "node:module";
import os from "node:os";
import type { IPty } from "@lydell/node-pty";

const require = createRequire(import.meta.url);
const nodePty = require("@lydell/node-pty") as typeof import("@lydell/node-pty");

/** Carried back to the renderer when the shell process ends. */
export type TerminalExit = { exitCode: number; signal?: number };

/** Push callback the IPC layer wires to the owning window's webContents. */
type Emit = (channel: string, payload?: unknown) => void;

// Single session for v1: one panel ↔ one PTY. `emit` is the push callback for
// the currently-attached window; it's re-pointed on every createTerminal so a
// live session can be reused across panel remounts/toggles.
let term: IPty | null = null;
let emit: Emit | null = null;
// Rolling capture of recent PTY output, replayed when a window (re)attaches to a
// live session — so a re-mounted xterm (e.g. React StrictMode double-mounts the
// panel in dev) shows the current screen (prompt + recent output) instead of a
// blank panel until the next byte arrives.
let buffer = "";
const MAX_OUTPUT_BUFFER = 256 * 1024;

export function createTerminal(
  opts: { cols: number; rows: number; cwd?: string; initialCommand?: string },
  send: Emit,
): void {
  // Always (re)point output at the latest attached window.
  emit = send;

  // Reuse a live session so toggling the panel doesn't kill a running `claude`.
  // A fresh PTY is spawned only when there's none (first open, or after exit).
  if (term) {
    // Replay captured output so the freshly-mounted xterm shows the current
    // screen (prompt included) instead of staying blank until the next byte.
    if (buffer) send("terminal:data", buffer);
    resizeTerminal(opts.cols, opts.rows);
    // The shell is already at a prompt, so a queued command is pre-filled there
    // WITHOUT submitting (no trailing "\r") — the user reviews it and hits Enter.
    if (opts.initialCommand) term.write(opts.initialCommand);
    return;
  }

  // Fresh session: start a clean capture.
  buffer = "";

  // A login shell sources the user's profile so the full PATH (Homebrew, nvm,
  // ~/.local/bin) is present and `claude` resolves — mirrors the `/bin/sh -lc`
  // approach already used in python-sidecar.ts.
  const shell = process.env.SHELL || "/bin/zsh";
  // For a plain open, a login shell suffices. When opening WITH a queued handoff
  // command we spawn an interactive login shell and pre-fill the command at the
  // first prompt (see `prefill` below) rather than baking it into a `-c` startup
  // script — so it is typed but NOT auto-run; the user reviews it and hits Enter.
  const args = opts.initialCommand ? ["-l", "-i"] : ["-l"];
  term = nodePty.spawn(shell, args, {
    name: "xterm-256color",
    cols: Math.max(1, Math.floor(opts.cols) || 80),
    rows: Math.max(1, Math.floor(opts.rows) || 24),
    cwd: opts.cwd || os.homedir(),
    // No `encoding` override → node-pty defaults to utf8, so onData yields
    // strings (not Buffers) and they cross the IPC bridge cleanly.
    env: {
      ...process.env,
      TERM: "xterm-256color",
      LANG: process.env.LANG || "en_US.UTF-8",
    },
  });

  // Pre-fill the queued command once the shell reaches its first prompt. Writing
  // during the login/rc output burst would interleave with it and corrupt the
  // line editor, so we wait until output goes quiet (~settle) and then write the
  // whole command in one shot — typed, but NOT submitted (no trailing "\r").
  let prefill = opts.initialCommand || null;
  let settle: ReturnType<typeof setTimeout> | null = null;

  term.onData((data) => {
    buffer = (buffer + data).slice(-MAX_OUTPUT_BUFFER);
    emit?.("terminal:data", data);
    if (prefill) {
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => {
        const cmd = prefill;
        prefill = null;
        if (cmd && term) term.write(cmd);
      }, 300);
    }
  });
  term.onExit((e) => {
    emit?.("terminal:exit", { exitCode: e.exitCode, signal: e.signal });
    term = null;
  });
}

export function writeTerminal(data: string): void {
  term?.write(data);
}

export function resizeTerminal(cols: number, rows: number): void {
  if (!term) return;
  const c = Math.floor(cols);
  const r = Math.floor(rows);
  if (c <= 0 || r <= 0) return; // a hidden/zero-size panel reports garbage dims
  try {
    term.resize(c, r);
  } catch {
    // pty may have exited between the fit and this call — ignore
  }
}

export function killTerminal(): void {
  buffer = "";
  if (!term) return;
  try {
    term.kill();
  } catch {
    // already gone
  }
  term = null;
}
