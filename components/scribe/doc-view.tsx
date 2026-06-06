"use client";

import { useEffect, useRef, useState } from "react";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Markdown } from "./markdown";
import { MarkdownEditor } from "./markdown-editor";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  Copy01Icon,
  Delete02Icon,
  Edit02Icon,
  FloppyDiskIcon,
  FolderLibraryIcon,
  LinkSquare02Icon,
} from "@hugeicons/core-free-icons";
import type { KbFile } from "@/lib/scribe-global";
import { GitStateBadge, useKbGitStatusCtx } from "@/lib/kb-git-status";

function tabLabel(p: string): string {
  return p.split("/").pop()?.replace(/\.(md|markdown)$/i, "") ?? p;
}

function fmValue(v: unknown): string {
  if (Array.isArray(v)) return v.map(fmValue).join(", ");
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/**
 * In-app viewer/editor for KB Markdown docs (section "doc"), with Obsidian-like
 * tabs: several docs open at once, click a tab to switch, ✕ to close. The body
 * is rendered with the front-matter stripped (shown as a properties block);
 * editing operates on the raw file (front-matter preserved).
 */
export function DocView() {
  const openDocs = useScribe((s) => s.openDocs);
  const activeDocPath = useScribe((s) => s.activeDocPath);
  const openDoc = useScribe((s) => s.openDoc);
  const closeDoc = useScribe((s) => s.closeDoc);
  const reportError = useScribe((s) => s.reportError);
  const git = useKbGitStatusCtx();
  const t = useT();

  const [file, setFile] = useState<KbFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  // Mirror `editing` into a ref so the invalidation listener (bound once per
  // doc) never reloads over an in-progress edit. Written in an effect, never
  // during render.
  const editingRef = useRef(false);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    setEditing(false);
    if (!activeDocPath) {
      setFile(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    const load = () =>
      void window.scribe.llm
        .readKbFile(activeDocPath)
        .then((f) => {
          if (!alive) return;
          setFile(f);
          setLoading(false);
        })
        .catch(() => alive && setLoading(false));
    load();
    const off = window.scribe.tree.onInvalidated(() => {
      if (!editingRef.current) load();
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [activeDocPath]);

  async function save() {
    if (!file) return;
    setSaving(true);
    try {
      await window.scribe.llm.writeKbFile(file.path, draft);
      const fresh = await window.scribe.llm.readKbFile(file.path);
      if (fresh) setFile(fresh);
      setEditing(false);
    } catch {
      reportError(t("common.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function copyText() {
    if (!file) return;
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      reportError(t("common.copyFailed"));
    }
  }

  function remove() {
    if (!file) return;
    if (!window.confirm(t("kb.deleteConfirm", { name: file.name }))) return;
    const target = file.path;
    void window.scribe.llm
      .deleteKbEntry(target)
      .then(() => closeDoc(target))
      .catch(() => reportError(t("common.saveFailed")));
  }

  const props = file ? Object.entries(file.frontMatter) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Tab bar */}
      <div className="flex shrink-0 items-center gap-px overflow-x-auto border-b px-2">
        {openDocs.map((p) => {
          const active = p === activeDocPath;
          return (
            <div
              key={p}
              role="button"
              tabIndex={0}
              onClick={() => openDoc(p)}
              className={cn(
                "group/tab flex max-w-[220px] shrink-0 cursor-default items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] transition-colors",
                active
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="truncate">{tabLabel(p)}</span>
              <button
                type="button"
                aria-label={t("common.cancel")}
                onClick={(e) => {
                  e.stopPropagation();
                  closeDoc(p);
                }}
                className={cn(
                  "inline-flex size-4 shrink-0 items-center justify-center rounded transition-opacity hover:bg-accent",
                  active ? "opacity-70" : "opacity-0 group-hover/tab:opacity-100",
                )}
              >
                <HugeiconsIcon icon={Cancel01Icon} className="size-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-8 py-6 pb-16">
          {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              …
            </div>
          ) : !file ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              {t("kb.docNotFound")}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                {/* Breadcrumb (left) + actions (right) — keeps the title full
                    width below so it never wraps under the toolbar. */}
                <div className="flex items-center justify-between gap-3">
                  {file.breadcrumb.length > 0 ? (
                    <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-xs text-muted-foreground">
                      <HugeiconsIcon
                        icon={FolderLibraryIcon}
                        className="size-3 shrink-0"
                      />
                      {file.breadcrumb.map((seg, i) => (
                        <span
                          key={i}
                          className="flex min-w-0 items-center gap-1"
                        >
                          {i > 0 && <span className="opacity-40">/</span>}
                          <span className="truncate">{seg}</span>
                        </span>
                      ))}
                    </nav>
                  ) : (
                    <span className="min-w-0 flex-1" />
                  )}
                  <div className="flex shrink-0 items-center gap-1">
                    {!editing ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void copyText()}
                          className="gap-1.5 text-muted-foreground hover:text-foreground"
                        >
                          <HugeiconsIcon icon={Copy01Icon} className="size-3.5" />
                          {copied ? t("kb.copied") : t("kb.copy")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDraft(file.content);
                            setEditing(true);
                          }}
                          className="gap-1.5 text-muted-foreground hover:text-foreground"
                        >
                          <HugeiconsIcon icon={Edit02Icon} className="size-3.5" />
                          {t("common.edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            void window.scribe.llm.openKbFile(file.path)
                          }
                          className="gap-1.5 text-muted-foreground hover:text-foreground"
                        >
                          <HugeiconsIcon
                            icon={LinkSquare02Icon}
                            className="size-3.5"
                          />
                          {t("kb.openExternal")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={remove}
                          aria-label={t("common.delete")}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <HugeiconsIcon
                            icon={Delete02Icon}
                            className="size-3.5"
                          />
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          onClick={() => void save()}
                          disabled={saving}
                          className="gap-1.5"
                        >
                          <HugeiconsIcon
                            icon={FloppyDiskIcon}
                            className="size-3.5"
                          />
                          {t("common.save")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditing(false)}
                          disabled={saving}
                        >
                          {t("common.cancel")}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-bold tracking-tight">
                    {file.name}
                  </h1>
                  <GitStateBadge state={git.fileState(file.path)} />
                </div>
              </div>
              {editing ? (
                <MarkdownEditor
                  value={draft}
                  onChange={setDraft}
                  onSave={() => void save()}
                />
              ) : (
                <>
                  {props.length > 0 && (
                    <dl className="flex flex-col gap-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                      {props.map(([k, v]) => (
                        <div key={k} className="flex gap-2">
                          <dt className="w-32 shrink-0 truncate font-medium text-muted-foreground">
                            {k}
                          </dt>
                          <dd className="min-w-0 flex-1 text-foreground/80">
                            {fmValue(v)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <Markdown
                    variant="document"
                    className="text-[15px] leading-relaxed text-foreground/95"
                  >
                    {file.body || ""}
                  </Markdown>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
