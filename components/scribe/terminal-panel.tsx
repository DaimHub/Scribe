"use client";

// Embedded interactive terminal — a right-side panel that mirrors the Claude
// desktop app's terminal. xterm.js renders in the renderer; a node-pty session
// lives in the main process (electron/services/terminal.ts) and streams over the
// `terminal:*` IPC channels. The xterm runtime is imported lazily inside the
// effect so Next's static-export prerender never touches `window`/DOM; only the
// side-effect-free stylesheet is a top-level import.
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import type { FitAddon as XFitAddon } from "@xterm/addon-fit";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  Refresh01Icon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";

export function TerminalPanel() {
  const t = useT();
  const closeTerminal = useScribe((s) => s.closeTerminal);
  const pendingCommand = useScribe((s) => s.pendingTerminalCommand);
  const clearPending = useScribe((s) => s.clearPendingTerminalCommand);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<XFitAddon | null>(null);
  const readyRef = useRef(false);
  const [exited, setExited] = useState(false);

  // Mount the xterm once and attach it to the (possibly reused) PTY session.
  useEffect(() => {
    let disposed = false;
    const offs: Array<() => void> = [];
    let ro: ResizeObserver | null = null;
    let raf = 0;

    void (async () => {
      const [{ Terminal }, { FitAddon }, links] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/addon-web-links"),
      ]);
      if (disposed || !hostRef.current) return;

      const term = new Terminal({
        convertEol: false,
        cursorBlink: true,
        fontSize: 12,
        fontFamily:
          'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
        theme: { background: "#0b0b0d", foreground: "#e4e4e7" },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      try {
        term.loadAddon(new links.WebLinksAddon());
      } catch {
        /* web-links is a nice-to-have; ignore if it fails to load */
      }
      term.open(hostRef.current);
      fit.fit();
      termRef.current = term;
      fitRef.current = fit;

      // main → renderer: PTY output and exit.
      offs.push(window.scribe.terminal.onData((d) => term.write(d)));
      offs.push(
        window.scribe.terminal.onExit(() => {
          readyRef.current = false;
          setExited(true);
          term.write("\r\n\x1b[2m[process exited]\x1b[0m\r\n");
        }),
      );
      // renderer → main: keystrokes.
      term.onData((d) => void window.scribe.terminal.input(d));

      // Consume any command queued before the PTY existed (runInTerminal while
      // the panel was closed) and pass it as the shell's startup command — baked
      // into the spawn so it can't race with the login shell's startup output,
      // and consumed once (survives React StrictMode's double-mount in dev).
      const queued = useScribe.getState().pendingTerminalCommand;
      if (queued) useScribe.getState().clearPendingTerminalCommand();

      // Create (or reattach to) the PTY at the fitted size.
      await window.scribe.terminal.create({
        cols: term.cols,
        rows: term.rows,
        initialCommand: queued || undefined,
      });
      if (disposed) return; // PTY is intentionally left alive for a remount to reuse
      readyRef.current = true;
      setExited(false);
      term.focus();

      // Keep PTY dimensions synced to the panel (window/sidebar resizes too).
      ro = new ResizeObserver(() => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const xt = termRef.current;
          const f = fitRef.current;
          if (!xt || !f) return;
          try {
            f.fit();
            void window.scribe.terminal.resize(xt.cols, xt.rows);
          } catch {
            /* pty may have exited between fit and resize */
          }
        });
      });
      ro.observe(hostRef.current);
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      offs.forEach((off) => off());
      termRef.current?.dispose();
      termRef.current = null;
      fitRef.current = null;
      readyRef.current = false;
      // The PTY is NOT killed here — it persists across panel toggles and is torn
      // down on window close / before-quit (electron/main.ts).
    };
  }, []);

  // Drain a command queued while the panel was already open and ready. Pre-fill
  // it at the prompt WITHOUT submitting (no trailing "\r") — the user reviews the
  // handoff command and presses Enter themselves.
  useEffect(() => {
    if (!pendingCommand || !readyRef.current) return;
    void window.scribe.terminal.input(pendingCommand);
    clearPending();
    termRef.current?.focus();
  }, [pendingCommand, clearPending]);

  function restart() {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    term.reset();
    fit.fit();
    void window.scribe.terminal
      .create({ cols: term.cols, rows: term.rows })
      .then(() => {
        readyRef.current = true;
        setExited(false);
        term.focus();
      });
  }

  return (
    <div className="flex h-full w-[480px] shrink-0 flex-col border-l bg-[#0b0b0d]">
      <div className="flex items-center justify-between border-b border-border/60 px-3 py-1.5">
        <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
          <HugeiconsIcon icon={TerminalIcon} className="size-3.5" />
          {t("terminal.title")}
        </span>
        <div className="flex items-center gap-0.5">
          {exited && (
            <Button
              size="icon-sm"
              variant="ghost"
              className="text-zinc-400 hover:text-zinc-100"
              onClick={restart}
              aria-label={t("terminal.restart")}
              title={t("terminal.restart")}
            >
              <HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-zinc-400 hover:text-zinc-100"
            onClick={() => closeTerminal()}
            aria-label={t("terminal.close")}
            title={t("terminal.close")}
          >
            <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
          </Button>
        </div>
      </div>
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden px-2 py-1" />
    </div>
  );
}
