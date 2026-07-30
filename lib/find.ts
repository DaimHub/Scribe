/**
 * Custom find-in-page engine (Cmd+F).
 *
 * Electron's native `webContents.findInPage` only sees the *rendered* DOM,
 * which breaks badly in Scribe: the transcript list is virtualized (only the
 * visible rows exist), the scratchpad / summary-edit are `<textarea>`s (whose
 * values native find never searches), and the doc editor is CodeMirror (which
 * also virtualizes long documents). It also searched the whole window — the
 * sidebar, the top bar — and its highlight colors can't be themed.
 *
 * This engine replaces it entirely, renderer-side:
 *
 * - The DOM under every `[data-find-root]` container is scanned with a
 *   TreeWalker (skipping hidden subtrees, `[data-find-exclude]`, svg, inputs)
 *   and matches are painted with the CSS Custom Highlight API — no DOM
 *   mutation, themed via `::highlight(scribe-find)` in globals.css.
 * - Views whose content is NOT fully in the DOM register a {@link FindProvider}
 *   (transcript → searches segment data and drives the virtualizer; CodeMirror
 *   → searches the document and paints its own decorations). Provider matches
 *   are spliced into the global match list at the provider's DOM position so
 *   next/previous walks the page in document order.
 * - Visible `<textarea>`s are searched by value; navigating to such a match
 *   scrolls the textarea into view and flashes it (we can't paint inside a
 *   native textarea).
 *
 * Matching is accent-insensitive (NFD fold + ligatures), curly-quote- and
 * dash-insensitive, and collapses whitespace runs — "l'equipe" finds
 * "l’Équipe". The Aa toggle only controls letter case.
 *
 * The engine is a module-level singleton (same pattern as lib/audio-playback):
 * the find bar subscribes via `subscribeFind`/`getFindSnapshot`, views register
 * providers, and everything is cleared when the bar closes.
 */

// ---------------------------------------------------------------------------
// Text folding
// ---------------------------------------------------------------------------

/** Folded text plus a map from folded index → original string index. The map
 *  has one extra trailing entry (the original length) so `map[end]` is always
 *  a valid exclusive end offset. */
export interface Folded {
  text: string;
  map: number[];
}

export interface FindQuery {
  raw: string;
  folded: Folded;
  matchCase: boolean;
}

/** Unmatchable separator inserted between unrelated text runs (queries are
 *  typed in a single-line input, so they can never contain NUL). */
const BOUNDARY = "\u0000";

const LIGATURES: Record<string, string> = {
  "œ": "oe", // œ
  "Œ": "OE", // Œ
  "æ": "ae", // æ
  "Æ": "AE", // Æ
  "ß": "ss", // ß
  "ẞ": "SS", // ẞ
};

const QUOTES: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "″": '"',
};

const DASHES = new Set([
  "‐",
  "‑",
  "‒",
  "–",
  "—",
  "−",
]);

// Soft hyphen + zero-width characters disappear entirely from the fold.
const ZERO_WIDTH = new Set(["\u00AD", "\u200B", "\u200C", "\u200D", "\uFEFF"]);

const COMBINING_MARKS = /[\u0300-\u036f]/g;

// Per-character fold results are memoized — real-world text repeats the same
// few dozen non-ASCII characters over and over.
const foldCharCache = new Map<string, string>();

function foldChar(ch: string): string {
  const cached = foldCharCache.get(ch);
  if (cached !== undefined) return cached;
  let out: string;
  if (LIGATURES[ch] !== undefined) out = LIGATURES[ch];
  else if (QUOTES[ch] !== undefined) out = QUOTES[ch];
  else if (DASHES.has(ch)) out = "-";
  else {
    out = ch.normalize("NFD").replace(COMBINING_MARKS, "");
    // NFD can surface a base char that is itself a ligature (Ǽ → Æ).
    if (out.length === 1 && LIGATURES[out] !== undefined) out = LIGATURES[out];
  }
  foldCharCache.set(ch, out);
  return out;
}

function isCollapsibleSpace(code: number, ch: string): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0b ||
    code === 0x0c ||
    code === 0x0d ||
    code === 0xa0 ||
    ch === "\u2007" || // figure space
    ch === "\u202F" // narrow no-break space
  );
}

/**
 * Fold a string for matching. Lowercases (unless matchCase), strips
 * diacritics, normalizes typographic quotes/dashes, collapses whitespace runs
 * to a single space and drops zero-width characters — while keeping an offset
 * map back into the original string so highlight Ranges land exactly on the
 * source text. `\u0000` is preserved verbatim: the engine uses it as an
 * unmatchable block separator between unrelated text nodes.
 */
export function foldText(raw: string, opts: { matchCase: boolean }): Folded {
  const out: string[] = [];
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === BOUNDARY) {
      out.push(ch);
      map.push(i);
      prevSpace = true;
      continue;
    }
    const code = raw.charCodeAt(i);
    if (isCollapsibleSpace(code, ch)) {
      if (!prevSpace) {
        out.push(" ");
        map.push(i);
        prevSpace = true;
      }
      continue;
    }
    if (ZERO_WIDTH.has(ch)) continue;
    prevSpace = false;
    if (code < 128) {
      // Fast ASCII path.
      out.push(opts.matchCase ? ch : ch.toLowerCase());
      map.push(i);
      continue;
    }
    // Keep surrogate pairs (emoji…) intact through normalize().
    let unit = ch;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < raw.length) {
      unit = ch + raw[i + 1];
    }
    let folded = foldChar(unit);
    if (!opts.matchCase) folded = folded.toLowerCase();
    for (let k = 0; k < folded.length; k++) {
      out.push(folded[k]);
      map.push(i);
    }
    if (unit.length === 2) i += 1;
  }
  map.push(raw.length);
  return { text: out.join(""), map };
}

/** All non-overlapping occurrences of `needle` in `hay`, as offsets into the
 *  ORIGINAL (unfolded) string. */
export function findInFolded(
  hay: Folded,
  needle: Folded,
  max = Infinity,
): { start: number; end: number }[] {
  const res: { start: number; end: number }[] = [];
  const n = needle.text;
  if (!n) return res;
  let i = 0;
  while (res.length < max && (i = hay.text.indexOf(n, i)) !== -1) {
    res.push({ start: hay.map[i], end: hay.map[i + n.length] });
    i += n.length;
  }
  return res;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export interface FindProviderRanges {
  ranges: Range[];
  active: Range | null;
}

/**
 * A view that owns content the DOM scan can't see (virtualized list,
 * CodeMirror). Its container element must carry `data-find-exclude` so the
 * DOM scan skips it; the engine splices the provider's matches into the
 * global list at the container's document position.
 */
export interface FindProvider {
  /** The container element (also the splice anchor). */
  el(): HTMLElement | null;
  /** Run/clear a search. `null` clears all provider state. Returns count. */
  search(q: FindQuery | null): number;
  /** Make match `localIdx` current: style it (if the provider paints itself,
   *  like CodeMirror) and, when `opts.scroll`, bring it into view. Silent
   *  re-runs (content changed under an open session) pass `scroll: false` so
   *  they never yank the user's scroll position. `null` = no longer current. */
  setActive(localIdx: number | null, opts: { scroll: boolean }): void;
  /** Where match `localIdx` currently is on screen, or `null` when it isn't
   *  rendered (virtualized row not mounted). Used to pick the Chrome-like
   *  "first match on screen" when a search starts. */
  matchRect?(localIdx: number): DOMRect | null;
  /** For providers highlighted by the engine (transcript): the Ranges of the
   *  matches currently present in the DOM. Re-queried on every repaint, so
   *  virtualized rows that just (un)mounted resolve correctly. */
  getVisibleRanges?(activeLocal: number | null): FindProviderRanges;
}

const providers = new Set<FindProvider>();

export function registerFindProvider(p: FindProvider): () => void {
  providers.add(p);
  if (sessionActive && raw) scheduleRun(0, true);
  return () => {
    providers.delete(p);
    if (lastProv === p) lastProv = null;
    if (sessionActive && raw) scheduleRun(0, true);
  };
}

// ---------------------------------------------------------------------------
// Engine state
// ---------------------------------------------------------------------------

type EngineMatch =
  | { kind: "dom"; range: Range }
  | { kind: "area"; el: HTMLTextAreaElement }
  | { kind: "prov"; p: FindProvider; local: number };

const HL_ALL = "scribe-find";
const HL_CURRENT = "scribe-find-active";
const MAX_MATCHES = 10_000;
// How far we scan for the "first match on screen" before giving up and using
// match 0 — each probe forces a getBoundingClientRect.
const MAX_VIEWPORT_PROBES = 400;

let raw = "";
let matchCase = false;
let sessionActive = false;
let matches: EngineMatch[] = [];
let current = -1;
let lastProv: FindProvider | null = null;
/** Foldable callouts this session expanded to show a match, each mapped to
 *  the open state we last wrote. A `toggle` reporting anything else is the
 *  user taking the disclosure over, which drops our claim — see
 *  {@link claimAndOpen}. */
const autoOpened = new Map<HTMLDetailsElement, boolean>();
/** Disclosures already carrying our `toggle` listener (weak: never keeps a
 *  detached element alive). */
const toggleWatched = new WeakSet<HTMLDetailsElement>();

let snapshot: { total: number; current: number } = { total: 0, current: 0 };
const listeners = new Set<() => void>();

let debounceTimer: number | null = null;
let pendingPreserve: boolean | null = null;
let repaintRaf = 0;
let observer: MutationObserver | null = null;

function emit(): void {
  const next = {
    total: matches.length,
    current: current >= 0 ? current + 1 : 0,
  };
  if (next.total === snapshot.total && next.current === snapshot.current) {
    return;
  }
  snapshot = next;
  listeners.forEach((l) => l());
}

export function subscribeFind(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getFindSnapshot(): { total: number; current: number } {
  return snapshot;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Query (or match-case) changed. Debounced — typing stays smooth even on a
 *  2-hour transcript. An empty query clears immediately. */
export function updateFind(
  nextRaw: string,
  opts: { matchCase: boolean },
): void {
  if (typeof window === "undefined") return;
  sessionActive = true;
  raw = nextRaw;
  matchCase = opts.matchCase;
  if (!nextRaw) {
    cancelScheduledRun();
    resetMatches();
    emit();
    return;
  }
  scheduleRun(80, false);
}

/** The visible view changed (section/tab/meeting switch) — re-run against the
 *  fresh DOM so the count never describes a view that's gone. */
export function researchFind(): void {
  if (!sessionActive || !raw) return;
  scheduleRun(0, false);
}

/** A provider's underlying content changed (e.g. CodeMirror edits). */
export function notifyFindContentChanged(): void {
  if (!sessionActive || !raw) return;
  scheduleRun(250, true);
}

/** A view re-rendered (virtualized rows mounted/unmounted) — re-resolve the
 *  visible highlight Ranges. rAF-batched; no-op while idle. */
export function notifyFindRepaint(): void {
  if (!sessionActive || !matches.length) return;
  requestRepaint();
}

export function findNext(): void {
  nav(1);
}

export function findPrev(): void {
  nav(-1);
}

/** Close the session: drop matches, clear every highlight and provider. */
export function clearFind(): void {
  if (typeof window === "undefined") return;
  sessionActive = false;
  cancelScheduledRun();
  resetMatches();
  emit();
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

function scheduleRun(delay: number, preserve: boolean): void {
  pendingPreserve =
    pendingPreserve === null ? preserve : pendingPreserve && preserve;
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    const preserveRun = pendingPreserve ?? false;
    pendingPreserve = null;
    run(preserveRun);
  }, delay);
}

function cancelScheduledRun(): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  pendingPreserve = null;
}

/** Runs any queued search now. Returns "fresh" when the run computed results
 *  the user had not seen yet (typing/view change → the caller should land on
 *  the initial pick instead of stepping past it), "preserved" when it was a
 *  silent content refresh, "none" when nothing was queued. */
function flushScheduledRun(): "none" | "fresh" | "preserved" {
  if (debounceTimer === null) return "none";
  window.clearTimeout(debounceTimer);
  debounceTimer = null;
  const preserveRun = pendingPreserve ?? false;
  pendingPreserve = null;
  run(preserveRun);
  return preserveRun ? "preserved" : "fresh";
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** Re-fold every disclosure this session expanded and still owns. Called on
 *  each fresh run (so typing reveals at most the current match, instead of
 *  popping callouts open one per keystroke) and when the session ends. */
function refoldAuto(): void {
  autoOpened.forEach((_expected, d) => {
    d.open = false;
  });
  autoOpened.clear();
}

function resetMatches(): void {
  matches = [];
  current = -1;
  refoldAuto();
  providers.forEach((p) => p.search(null));
  if (lastProv) lastProv.setActive(null, { scroll: false });
  lastProv = null;
  stopObserver();
  clearHighlights();
}

function run(preserve: boolean): void {
  if (typeof document === "undefined") return;
  const prevIndex = current;
  matches = [];
  current = -1;

  const query: FindQuery | null = raw
    ? { raw, folded: foldText(raw, { matchCase }), matchCase }
    : null;

  const participating = new Set<FindProvider>();
  if (query && query.folded.text.length) {
    const provByEl = new Map<HTMLElement, FindProvider>();
    providers.forEach((p) => {
      const el = p.el();
      if (el) provByEl.set(el, p);
    });
    const roots = Array.from(
      document.querySelectorAll<HTMLElement>("[data-find-root]"),
    );
    for (const root of roots) {
      walkRoot(root, query, provByEl, participating, matches);
      if (matches.length >= MAX_MATCHES) break;
    }
  }
  // Providers that didn't participate this round (hidden tab…) must not keep
  // stale matches or decorations.
  providers.forEach((p) => {
    if (!participating.has(p)) p.search(null);
  });

  // A fresh run re-picks from scratch: drop the previous query's reveals so
  // the pick sees their matches as off-screen again (and the reader isn't
  // left with a trail of callouts this session sprang open).
  if (!preserve) refoldAuto();

  if (!matches.length) {
    current = -1;
    if (lastProv) lastProv.setActive(null, { scroll: false });
    lastProv = null;
  } else if (preserve && prevIndex >= 0) {
    current = Math.min(prevIndex, matches.length - 1);
  } else {
    current = pickInitialIndex();
  }
  applyActive(!preserve);
  startObserver(Boolean(query));
  emit();
}

const INLINE_TAGS = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "BDO",
  "CITE",
  "CODE",
  "DATA",
  "DFN",
  "EM",
  "I",
  "KBD",
  "LABEL",
  "MARK",
  "Q",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "U",
  "VAR",
  "WBR",
]);

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "IFRAME",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "SELECT",
  "INPUT",
]);

/** Nearest non-inline ancestor — two text nodes only form one searchable run
 *  when they share it (so "bon**jour**" matches but text can't leak across
 *  paragraph/row boundaries). */
function closestBlock(t: Text): Element | null {
  let e: Element | null = t.parentElement;
  while (e && INLINE_TAGS.has(e.tagName)) e = e.parentElement;
  return e;
}

/** Innermost → outermost closed `<details>` ancestors of `el` (self included). */
function closedDetailsChain(el: Element | null): HTMLDetailsElement[] {
  const chain: HTMLDetailsElement[] = [];
  for (
    let d = el?.closest("details:not([open])") ?? null;
    d;
    d = d.parentElement?.closest("details:not([open])") ?? null
  ) {
    chain.push(d as HTMLDetailsElement);
  }
  return chain;
}

/**
 * True when `el` fails checkVisibility ONLY because a closed `<details>`
 * collapses it — foldable callouts in Markdown previews. Their text is in the
 * DOM, so it stays searchable (native find does the same via
 * `hidden=until-found`); navigating to such a match opens the disclosure.
 * The outermost closed ancestor is the one probed: if it is itself rendered,
 * nothing but the `<details>` chain is hiding the content.
 */
function hiddenOnlyByDetails(el: Element): boolean {
  const chain = closedDetailsChain(el);
  return chain.length > 0 && chain[chain.length - 1].checkVisibility();
}

/**
 * Scan one root: concatenate its visible text nodes (with `\u0000` separators
 * between unrelated blocks), fold once, match, and emit `dom` matches as live
 * Ranges — interleaved, in document order, with the matches of textareas and
 * registered providers encountered along the way.
 */
function walkRoot(
  root: HTMLElement,
  query: FindQuery,
  provByEl: Map<HTMLElement, FindProvider>,
  participating: Set<FindProvider>,
  out: EngineMatch[],
): void {
  const parts: string[] = [];
  let bufLen = 0;
  const spans: { start: number; end: number; node: Text }[] = [];
  const anchors: { pos: number; items: EngineMatch[] }[] = [];
  let prevBlock: Element | null = null;

  const pushBoundary = () => {
    if (bufLen > 0 && parts[parts.length - 1] !== BOUNDARY) {
      parts.push(BOUNDARY);
      bufLen += 1;
    }
    prevBlock = null;
  };

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(n) {
        if (n.nodeType === Node.TEXT_NODE) {
          return (n as Text).data.length > 0
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        }
        const el = n as Element;
        if (!(el instanceof HTMLElement)) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
        if (el.getAttribute("aria-hidden") === "true") {
          return NodeFilter.FILTER_REJECT;
        }
        if (el.classList.contains("sr-only")) return NodeFilter.FILTER_REJECT;
        if (!el.checkVisibility() && !hiddenOnlyByDetails(el)) {
          return NodeFilter.FILTER_REJECT;
        }
        if (el instanceof HTMLTextAreaElement) {
          // Searched by value; navigation scrolls + flashes the element.
          const folded = foldText(el.value, { matchCase: query.matchCase });
          const count = findInFolded(folded, query.folded, MAX_MATCHES).length;
          if (count > 0) {
            pushBoundary();
            anchors.push({
              pos: bufLen,
              items: Array.from({ length: count }, () => ({
                kind: "area" as const,
                el,
              })),
            });
          }
          return NodeFilter.FILTER_REJECT;
        }
        if (el.dataset.findExclude !== undefined) {
          const provider = provByEl.get(el);
          if (provider) {
            participating.add(provider);
            const count = provider.search(query);
            if (count > 0) {
              pushBoundary();
              anchors.push({
                pos: bufLen,
                items: Array.from({ length: count }, (_, k) => ({
                  kind: "prov" as const,
                  p: provider,
                  local: k,
                })),
              });
            }
          }
          return NodeFilter.FILTER_REJECT;
        }
        // Visit children; the element itself carries no text.
        return NodeFilter.FILTER_SKIP;
      },
    },
  );

  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    const block = closestBlock(text);
    if (block !== prevBlock) pushBoundary();
    prevBlock = block;
    spans.push({ start: bufLen, end: bufLen + text.data.length, node: text });
    parts.push(text.data);
    bufLen += text.data.length;
  }

  const buffer = parts.join("");
  const folded = foldText(buffer, { matchCase: query.matchCase });
  const hits = findInFolded(folded, query.folded, MAX_MATCHES - out.length);

  // Merge text hits and anchor groups by buffer position (both are already
  // sorted — the walk is document-ordered).
  let ai = 0;
  const flushAnchorsUpTo = (pos: number) => {
    while (ai < anchors.length && anchors[ai].pos <= pos) {
      out.push(...anchors[ai].items);
      ai++;
    }
  };
  for (const hit of hits) {
    flushAnchorsUpTo(hit.start);
    const range = rangeFromBuffer(spans, hit.start, hit.end);
    if (range) out.push({ kind: "dom", range });
  }
  flushAnchorsUpTo(Infinity);
}

function rangeFromBuffer(
  spans: { start: number; end: number; node: Text }[],
  start: number,
  end: number,
): Range | null {
  const startSpan = spanAt(spans, start);
  const endSpan = spanAt(spans, Math.max(start, end - 1));
  if (!startSpan || !endSpan) return null;
  const range = document.createRange();
  range.setStart(startSpan.node, start - startSpan.start);
  range.setEnd(endSpan.node, Math.min(end - endSpan.start, endSpan.node.data.length));
  return range;
}

function spanAt(
  spans: { start: number; end: number; node: Text }[],
  pos: number,
): { start: number; end: number; node: Text } | null {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid];
    if (pos < s.start) hi = mid - 1;
    else if (pos >= s.end) lo = mid + 1;
    else return s;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Current match + navigation
// ---------------------------------------------------------------------------

function matchRect(m: EngineMatch): DOMRect | null {
  if (m.kind === "dom") return m.range.getBoundingClientRect();
  if (m.kind === "area") return m.el.getBoundingClientRect();
  // Provider matches only have a measurable position while their row is
  // mounted — unmounted ones are simply "not on screen" for the picker.
  return m.p.matchRect?.(m.local) ?? null;
}

/** Chrome-like initial pick: the first match visible on screen, else the
 *  first one below the viewport, else the very first. */
function pickInitialIndex(): number {
  const vh = window.innerHeight;
  let below = -1;
  const probes = Math.min(matches.length, MAX_VIEWPORT_PROBES);
  for (let i = 0; i < probes; i++) {
    const r = matchRect(matches[i]);
    if (!r || (r.width === 0 && r.height === 0)) continue;
    if (r.bottom >= 48 && r.top <= vh) return i;
    if (below === -1 && r.top > vh) below = i;
  }
  return below !== -1 ? below : 0;
}

function nav(dir: 1 | -1): void {
  if (typeof window === "undefined") return;
  // Enter right after typing (inside the debounce window): run the search now
  // and land on its initial pick instead of stepping past a match the user
  // never saw.
  const flushed = flushScheduledRun();
  if (!matches.length) return;
  if (flushed !== "fresh") {
    current = (current + dir + matches.length) % matches.length;
  }
  applyActive(true);
  emit();
}

function applyActive(scroll: boolean): void {
  const m = current >= 0 ? matches[current] : null;
  const nowProv = m && m.kind === "prov" ? m.p : null;
  if (lastProv && lastProv !== nowProv) {
    lastProv.setActive(null, { scroll: false });
  }
  lastProv = nowProv;
  if (m?.kind === "prov") {
    m.p.setActive(m.local, { scroll });
  } else if (m?.kind === "dom" && scroll) {
    revealInDetails(m.range.startContainer);
    scrollRangeIntoView(m.range);
  } else if (m?.kind === "area" && scroll) {
    m.el.scrollIntoView({ block: "center" });
    flash(m.el);
  }
  requestRepaint();
}

/** Expand the closed `<details>` hiding this match so the highlight is on
 *  screen (and measurable — `scrollRangeIntoView` reads the range's rect
 *  right after). Outermost first, so inner ones are laid out once revealed. */
function revealInDetails(node: Node): void {
  const el = node instanceof Element ? node : node.parentElement;
  for (const d of closedDetailsChain(el).reverse()) claimAndOpen(d);
}

/**
 * Open a disclosure and claim it, so {@link refoldAuto} may fold it back.
 * `toggle` is fired asynchronously, so a flag set around the write below
 * would already be down by the time it lands — the listener compares the
 * reported state against the one we recorded instead. A mismatch means the
 * user worked the disclosure themselves; from then on it is theirs and we
 * leave it as we found it.
 */
function claimAndOpen(d: HTMLDetailsElement): void {
  if (!toggleWatched.has(d)) {
    toggleWatched.add(d);
    d.addEventListener("toggle", () => {
      if (autoOpened.get(d) !== d.open) autoOpened.delete(d);
    });
  }
  autoOpened.set(d, true);
  d.open = true;
}

function isScrollable(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight) return false;
  const overflowY = getComputedStyle(el).overflowY;
  return overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
}

function scrollRangeIntoView(range: Range): void {
  const start = range.startContainer;
  const el =
    start instanceof Element ? start : (start.parentElement ?? null);
  if (!el) return;
  let scroller: Element | null = el;
  while (scroller && !isScrollable(scroller)) scroller = scroller.parentElement;
  const rect = range.getBoundingClientRect();
  if (scroller) {
    const sr = scroller.getBoundingClientRect();
    // Only move when the match is outside the comfortable band.
    if (rect.top < sr.top + 56 || rect.bottom > sr.bottom - 32) {
      scroller.scrollTop += rect.top - (sr.top + sr.height / 2);
    }
  } else {
    el.scrollIntoView({ block: "center" });
  }
}

function flash(el: HTMLElement): void {
  el.classList.remove("scribe-find-flash");
  // Restart the animation when navigating to the same textarea again.
  void el.offsetWidth;
  el.classList.add("scribe-find-flash");
  const done = () => el.classList.remove("scribe-find-flash");
  el.addEventListener("animationend", done, { once: true });
  window.setTimeout(done, 1000);
}

// ---------------------------------------------------------------------------
// Painting (CSS Custom Highlight API)
// ---------------------------------------------------------------------------

function highlightsRegistry(): HighlightRegistry | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  return CSS.highlights;
}

// The ::highlight() rules live in a runtime-injected tag because the
// build-time CSS pipeline (lightningcss) rejects the pseudo-element as
// unknown. Colors still come from the theme's CSS variables, so palettes,
// accents and dark mode apply as usual.
const STYLE_ID = "scribe-find-highlight-style";

function ensureHighlightStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = [
    `::highlight(${HL_ALL}) {`,
    `  background-color: color-mix(in oklab, var(--primary) 28%, transparent);`,
    `}`,
    `::highlight(${HL_CURRENT}) {`,
    `  background-color: var(--primary);`,
    `  color: var(--primary-foreground);`,
    `}`,
  ].join("\n");
  document.head.appendChild(style);
}

function clearHighlights(): void {
  const reg = highlightsRegistry();
  if (!reg) return;
  reg.delete(HL_ALL);
  reg.delete(HL_CURRENT);
}

function requestRepaint(): void {
  if (typeof window === "undefined" || repaintRaf) return;
  repaintRaf = window.requestAnimationFrame(() => {
    repaintRaf = 0;
    paint();
  });
}

function paint(): void {
  const reg = highlightsRegistry();
  if (!reg) return;
  if (!matches.length) {
    clearHighlights();
    return;
  }
  ensureHighlightStyles();
  const all: Range[] = [];
  let active: Range | null = null;
  matches.forEach((m, i) => {
    if (m.kind !== "dom" || !m.range.startContainer.isConnected) return;
    all.push(m.range);
    if (i === current) active = m.range;
  });

  const cur = current >= 0 ? matches[current] : null;
  providers.forEach((p) => {
    if (!p.getVisibleRanges) return;
    const el = p.el();
    if (!el || !el.isConnected) return;
    const activeLocal =
      cur && cur.kind === "prov" && cur.p === p ? cur.local : null;
    const vis = p.getVisibleRanges(activeLocal);
    all.push(...vis.ranges);
    if (vis.active) active = vis.active;
  });

  if (all.length) {
    const h = new Highlight(...all);
    h.priority = 1;
    reg.set(HL_ALL, h);
  } else {
    reg.delete(HL_ALL);
  }
  if (active) {
    const h = new Highlight(active);
    h.priority = 2;
    reg.set(HL_CURRENT, h);
  } else {
    reg.delete(HL_CURRENT);
  }
}

// ---------------------------------------------------------------------------
// Content-change tracking
// ---------------------------------------------------------------------------

function startObserver(active: boolean): void {
  stopObserver();
  if (!active || typeof document === "undefined") return;
  observer = new MutationObserver((records) => {
    // Excluded subtrees manage themselves (virtualizer scroll churn would
    // otherwise re-run the search constantly; CodeMirror notifies explicitly).
    const relevant = records.some((rec) => {
      const t = rec.target;
      const el = t.nodeType === Node.TEXT_NODE ? t.parentElement : (t as Element);
      return el ? !el.closest("[data-find-exclude]") : true;
    });
    if (relevant) scheduleRun(250, true);
  });
  document
    .querySelectorAll<HTMLElement>("[data-find-root]")
    .forEach((root) =>
      observer?.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
      }),
    );
}

function stopObserver(): void {
  observer?.disconnect();
  observer = null;
}
