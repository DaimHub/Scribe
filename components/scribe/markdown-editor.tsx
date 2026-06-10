"use client";

import { useEffect, useRef } from "react";
import {
  EditorState,
  StateEffect,
  StateField,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  keymap,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  HighlightStyle,
  bracketMatching,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";
import {
  findInFolded,
  foldText,
  notifyFindContentChanged,
  registerFindProvider,
  type FindQuery,
} from "@/lib/find";

/**
 * Obsidian-style "live preview" Markdown editor on CodeMirror 6.
 *
 * It edits the **raw** file text (front-matter included) — no re-serialization —
 * so the git-synced KB keeps clean diffs. A decoration layer renders formatting
 * inline (headings sized, bold/italic styled, inline code, task checkboxes) and
 * hides the Markdown markers, *except* on the line the cursor is on, where the
 * raw syntax is revealed for editing (Obsidian's behavior). The YAML
 * front-matter block is left as dimmed raw text.
 *
 * Controlled component: `value`/`onChange` mirror the editor's text; `onSave` is
 * bound to Cmd/Ctrl-S. Dark mode needs no branching — the theme references the
 * app's CSS custom properties, which flip with the `.dark` class.
 */

// --- Live-preview decorations ---------------------------------------------

/** Real checkbox for a GFM task item; clicking flips `[ ]` ⇄ `[x]` in the doc. */
class TaskWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly togglePos: number,
  ) {
    super();
  }
  eq(o: TaskWidget) {
    return o.checked === this.checked && o.togglePos === this.togglePos;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.className = "cm-task-checkbox";
    box.addEventListener("mousedown", (e) => {
      e.preventDefault(); // keep the editor's focus/selection
      view.dispatch({
        changes: {
          from: this.togglePos,
          to: this.togglePos + 1,
          insert: this.checked ? " " : "x",
        },
      });
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

const HIDE = Decoration.replace({});
const mark = (cls: string) => Decoration.mark({ class: cls });

function buildDecorations(view: EditorView): DecorationSet {
  const decos: Range<Decoration>[] = [];
  const { doc, selection } = view.state;

  // Front-matter region: a leading `---` … `---` block. Leave it as dimmed raw
  // text (don't hide markers — the grammar parses `---`/`key:` oddly).
  let fmEndLine = 0;
  if (doc.lines >= 2 && doc.line(1).text.trim() === "---") {
    for (let i = 2; i <= doc.lines; i++) {
      if (doc.line(i).text.trim() === "---") {
        fmEndLine = i;
        break;
      }
    }
  }
  const fmEndPos = fmEndLine ? doc.line(fmEndLine).to : 0;
  for (let i = 1; i <= fmEndLine; i++) {
    decos.push(Decoration.line({ class: "cm-frontmatter" }).range(doc.line(i).from));
  }

  // A marker is shown raw when the cursor/selection touches its line.
  const revealed = (from: number, to: number) => {
    const lineFrom = doc.lineAt(from).from;
    const lineTo = doc.lineAt(to).to;
    return selection.ranges.some((r) => r.from <= lineTo && r.to >= lineFrom);
  };
  // Hide a marker range when inactive; otherwise dim it (kept visible).
  const marker = (from: number, to: number) => {
    if (from >= to) return;
    decos.push((revealed(from, to) ? mark("cm-md-mark") : HIDE).range(from, to));
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.from < fmEndPos) return; // inside front-matter: leave raw
        const name = node.name;

        if (/^ATXHeading[1-6]$/.test(name)) {
          const level = Number(name.slice(-1));
          const lineStart = doc.lineAt(node.from).from;
          decos.push(
            Decoration.line({ class: `cm-h${level}` }).range(lineStart),
          );
          return;
        }
        if (name === "HeaderMark") {
          // Hide the `#`s plus the single following space, when inactive.
          const trailing =
            doc.sliceString(node.to, node.to + 1) === " " ? 1 : 0;
          marker(node.from, node.to + trailing);
          return;
        }
        if (name === "StrongEmphasis") return void decos.push(mark("cm-strong").range(node.from, node.to));
        if (name === "Emphasis") return void decos.push(mark("cm-em").range(node.from, node.to));
        if (name === "Strikethrough") return void decos.push(mark("cm-strike").range(node.from, node.to));
        if (name === "EmphasisMark" || name === "StrikethroughMark") {
          marker(node.from, node.to);
          return;
        }
        if (name === "InlineCode") return void decos.push(mark("cm-inline-code").range(node.from, node.to));
        if (name === "CodeMark" && node.matchContext(["InlineCode"])) {
          marker(node.from, node.to);
          return;
        }

        if (name === "TaskMarker") {
          // `[ ]` / `[x]` → a real checkbox (unless the line is being edited).
          if (!revealed(node.from, node.to)) {
            const checked = /x/i.test(doc.sliceString(node.from, node.to));
            decos.push(
              Decoration.replace({
                widget: new TaskWidget(checked, node.from + 1),
              }).range(node.from, node.to),
            );
          }
          return;
        }
        if (name === "ListMark") return void decos.push(mark("cm-list-mark").range(node.from, node.to));
        if (name === "QuoteMark") return void decos.push(mark("cm-quote-mark").range(node.from, node.to));

        if (name === "Link") return void decos.push(mark("cm-link").range(node.from, node.to));
        if (name === "LinkMark") {
          marker(node.from, node.to);
          return;
        }
        if (name === "URL" && node.matchContext(["Link"])) {
          marker(node.from, node.to);
          return;
        }

        if (name === "FencedCode") {
          const first = doc.lineAt(node.from).number;
          const last = doc.lineAt(Math.min(node.to, doc.length)).number;
          for (let i = first; i <= last; i++) {
            decos.push(
              Decoration.line({ class: "cm-code-line" }).range(doc.line(i).from),
            );
          }
          return;
        }
      },
    });
  }

  return Decoration.set(decos, true);
}

const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged) {
        this.decorations = buildDecorations(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// --- Theme & highlight (app CSS variables → light/dark for free) -----------

const scribeTheme = EditorView.theme({
  "&": {
    color: "var(--foreground)",
    backgroundColor: "transparent",
    fontSize: "15px",
  },
  "&.cm-editor": { fontFamily: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.7" },
  ".cm-content": {
    fontFamily: "inherit",
    caretColor: "var(--foreground)",
    padding: "4px 0",
    minHeight: "480px",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "color-mix(in oklch, var(--primary) 24%, transparent)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in oklch, var(--muted) 45%, transparent)",
  },
  ".cm-h1": { fontSize: "1.6em", fontWeight: "700", lineHeight: "1.25" },
  ".cm-h2": { fontSize: "1.35em", fontWeight: "700", lineHeight: "1.3" },
  ".cm-h3": { fontSize: "1.17em", fontWeight: "600" },
  ".cm-h4": { fontSize: "1.05em", fontWeight: "600" },
  ".cm-h5, .cm-h6": { fontWeight: "600" },
  ".cm-strong": { fontWeight: "700" },
  ".cm-em": { fontStyle: "italic" },
  ".cm-strike": { textDecoration: "line-through", opacity: "0.7" },
  ".cm-link": {
    color: "var(--primary)",
    textDecoration: "underline",
    textDecorationColor: "color-mix(in oklch, var(--primary) 40%, transparent)",
  },
  ".cm-inline-code": {
    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, monospace)",
    fontSize: "0.85em",
    backgroundColor: "var(--muted)",
    borderRadius: "4px",
    padding: "0.05em 0.3em",
  },
  ".cm-md-mark": { color: "var(--muted-foreground)", opacity: "0.55" },
  ".cm-list-mark": { color: "var(--muted-foreground)" },
  ".cm-quote-mark": { color: "var(--muted-foreground)", opacity: "0.7" },
  ".cm-frontmatter": {
    color: "var(--muted-foreground)",
    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, monospace)",
    fontSize: "0.85em",
  },
  ".cm-code-line": {
    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, monospace)",
    fontSize: "0.85em",
    backgroundColor: "color-mix(in oklch, var(--muted) 55%, transparent)",
  },
  ".cm-task-checkbox": {
    marginRight: "0.45em",
    verticalAlign: "middle",
    cursor: "pointer",
    accentColor: "var(--primary)",
  },
});

const scribeHighlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: [t.link, t.url], color: "var(--primary)" },
  { tag: [t.keyword, t.tagName], color: "var(--primary)" },
  { tag: [t.string, t.special(t.string)], color: "var(--chart-3)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--muted-foreground)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.atom], color: "var(--chart-3)" },
  { tag: t.meta, color: "var(--muted-foreground)" },
]);

// --- Find-in-page (Cmd+F) integration ---------------------------------------
//
// CodeMirror only materializes the viewport in the DOM, so the find engine's
// DOM scan can't see the whole document. The editor registers a FindProvider
// instead: matches come from the document text, and they're painted with mark
// decorations (styled in globals.css, same palette as ::highlight).

const setFindDecorations = StateEffect.define<{
  matches: { start: number; end: number }[];
  active: number | null;
}>();

const findMark = Decoration.mark({ class: "cm-scribe-find" });
const findActiveMark = Decoration.mark({ class: "cm-scribe-find-active" });

const findField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setFindDecorations)) {
        const { matches, active } = e.value;
        deco = Decoration.set(
          matches.map((m, i) =>
            (i === active ? findActiveMark : findMark).range(m.start, m.end),
          ),
          true,
        );
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// --- Component -------------------------------------------------------------

export function MarkdownEditor({
  value,
  onChange,
  onSave,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Keep callbacks fresh without re-instantiating the editor each render.
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;
  }, [onChange, onSave]);

  // Create the editor once.
  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        bracketMatching(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(scribeHighlight),
        livePreview,
        findField,
        scribeTheme,
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          indentWithTab,
          ...historyKeymap,
          ...defaultKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            onChangeRef.current(u.state.doc.toString());
            // Keep an open Cmd+F session's count in sync while typing.
            notifyFindContentChanged();
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;

    // Cmd+F provider: search the document, paint via decorations, navigate
    // with scrollIntoView. Registered for the editor's lifetime.
    const findMatches: { start: number; end: number }[] = [];
    const unregisterFind = registerFindProvider({
      el: () => hostRef.current,
      search: (q: FindQuery | null) => {
        findMatches.length = 0;
        const v = viewRef.current;
        if (!v) return 0;
        if (q) {
          const folded = foldText(v.state.doc.toString(), {
            matchCase: q.matchCase,
          });
          for (const m of findInFolded(folded, q.folded)) findMatches.push(m);
        }
        v.dispatch({
          effects: setFindDecorations.of({
            matches: [...findMatches],
            active: null,
          }),
        });
        return findMatches.length;
      },
      setActive: (local, opts) => {
        const v = viewRef.current;
        if (!v) return;
        const m = local != null ? findMatches[local] : undefined;
        v.dispatch({
          effects:
            m && opts.scroll
              ? [
                  setFindDecorations.of({
                    matches: [...findMatches],
                    active: local ?? null,
                  }),
                  EditorView.scrollIntoView(m.start, { y: "center" }),
                ]
              : setFindDecorations.of({
                  matches: [...findMatches],
                  active: m ? (local ?? null) : null,
                }),
        });
      },
    });

    return () => {
      unregisterFind();
      view.destroy();
      viewRef.current = null;
    };
    // Created once; `value` changes are reconciled by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconcile external `value` changes (e.g. Cancel reset, file reload) without
  // clobbering the cursor while the user types (the `!==` guard skips no-ops).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // data-find-exclude: the FindProvider registered above owns this subtree
  // (the DOM scan would only see the rendered viewport lines).
  return <div ref={hostRef} data-find-exclude="" className="scribe-cm" />;
}
