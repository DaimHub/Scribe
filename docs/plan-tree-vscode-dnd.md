# Plan — replace the custom KB tree with @headless-tree (VS Code behavior)

> **EXECUTED 2026-07-24, with ONE deviation.** headless-tree's own DnD is
> HTML5-only and did **not** work in the Electron app (user confirmed "can't
> even drag"). So the shipped `components/scribe/kb-tree.tsx` keeps headless-tree
> for rendering / controlled expand+select state / keyboard nav / ARIA, but
> drives **drag with @dnd-kit pointer sensors** (DndContext + useDraggable/
> useDroppable + DragOverlay + MeasuringStrategy.Always), not `dragAndDropFeature`.
> Drop-through to a file's parent folder is done by walking `parentById` to the
> nearest droppable; spring-load is a 500 ms timer on the resolved hover target.
> Everything below about state/selection/expansion/keyboard held; only the
> "Phase 0 install + native HTML5 DnD" parts are superseded by the @dnd-kit
> layer. Browser-verified (`npm run dev:next`); real-app pointer drag pending.



**Decision (2026-07-24):** David chose the library migration over the
incremental fix. Target: `@headless-tree/core` + `@headless-tree/react`
(lukasbach, MIT, successor of react-complex-tree, zero runtime deps, headless —
we keep our DOM/styling). Caveat: the project self-describes as **beta,
"mostly stable and production ready"** → **pin exact versions** in
package.json and note the changelog URL below.

Executor notes:
- **Primary reference: <https://headless-tree.lukasbach.com/llms-full.txt>** —
  the full docs in one text file. Fetch it FIRST and consult it for every API
  detail below marked *(verify in docs)*; this plan was written from partial
  doc fetches, the llms-full.txt is authoritative. Changelog:
  <https://headless-tree.lukasbach.com/changelog/core/>.
- Renderer-only migration — **no IPC / electron/ changes**, `npm run dev`
  hot-reload covers everything.
- claude-mem clamps `Read` to 1 line on files it has observations for — read
  source files with `cat -n` via Bash.
- Never `npm run format`; hand style: semicolons, double quotes, 2-space
  indent. `npm run typecheck` after every step. No test suite — verify in the
  running app.
- React 19.2 / Next 16 here; npm will surface any peer-dep mismatch at install.

## What exists today (all verified)

- `components/ui/tree-view.tsx` (~410 lines) — custom tree (adapted
  shadcn-tree-view) + `@dnd-kit/core` drag. **Gets deleted at the end.**
  KEEP `@dnd-kit` itself: `tree/pinned-section.tsx` (sortable pins) and the
  tasks kanban use it.
- `lib/kb-tree-data.ts` — `buildKbTreeData()` builds nested `TreeDataItem[]` +
  a `meta: Map<id, KbItemMeta>` (kind: section/dir/file/meeting, paths,
  sections); `resolveKbDrop(source, target, meta)` turns a drop into a move;
  `kbSelectedTreeId()` maps app state → selected id. Ids are stable
  kind-prefixed strings (`"dir <abs>"`, `"mtg <id>"`…). **This layer survives**
  (reshaped, see 1.1).
- `lib/kb-dnd.ts` — `useKbMove()` executes moves over IPC. Unchanged.
- Consumers: sidebar `components/scribe/meeting-sections.tsx:510` (renderItem →
  `SidebarRow`, cross-section Perso↔Team confirm via `requestCross`, controlled
  selection "open doc/meeting wins, never last click") and versioning view
  `components/scribe/git-dashboard.tsx:193` (renderItem → `GitTreeRow`,
  `meetingsDraggable: false`, folders-with-uncommitted-changes start expanded
  via `shouldExpandFolder`).
- Sidebar scroll container: plain `overflow-y-auto` div (`sidebar.tsx:60`).

## Target behaviors (acceptance criteria — "VS Code-like")

1. Spring-loading: hovering a collapsed folder ~500ms during a drag expands it.
2. Folder-drop-only (tree is sorted; no reordering, no insertion lines).
3. No dead zones: dropping on a file/meeting row lands in its parent folder.
4. Invalid targets (own subtree, unconfigured section) refuse the drop.
5. Expansion state survives parent collapse AND app restart (sidebar).
6. Real keyboard nav: single tab stop, arrows/Home/End, ARIA tree semantics.
7. No-op drops (into current parent) do nothing silently.
8. Auto-scroll near viewport edges while dragging (native HTML5 drag gives
   this for free in Chromium).

## headless-tree facts (from docs; re-verify against llms-full.txt)

- `useTree<T>(config)` → instance; render `tree.getItems()` (FLAT list of item
  instances) inside a container spreading `tree.getContainerProps()`; each row
  spreads `item.getProps()`; indent via `item.getItemMeta().level`.
- Config: `rootItemId`, `getItemName(item)`, `isItemFolder(item)`,
  `dataLoader: { getItem(id), getChildren(id) }`, `indent` (required by DnD),
  `features: [...]`.
- Features (import from `@headless-tree/core`): `syncDataLoaderFeature`,
  `selectionFeature`, `dragAndDropFeature`, `hotkeysCoreFeature` (arrows/…),
  plus search/renaming/expand-all we do NOT enable now.
- DnD is **native HTML5 drag** (`setDragImage` customization,
  `canDropForeignDragObject` for external payloads). Options: `canReorder`
  (set **false** → drops target the hovered item, no in-between insertion),
  `canDrag(items)`, `canDrop(items, target)`, `onDrop(items, target)`,
  `isOrderedDragTarget(target)` helper, `tree.getDragLineStyle()` (unused —
  no reorder). *(verify exact signatures in docs)*
- State per-slice controlled or uncontrolled:
  `initialState: { expandedItems: [...] }` for seeds, or fully controlled
  `state: { expandedItems, selectedItems }` + `setExpandedItems`/
  `setSelectedItems` (React-useState-style setters). Item instances expose
  `isExpanded()/isSelected()/isFocused()/isFolder()` and expand/collapse
  methods *(verify names)*.
- **Spring-loading is NOT built in** — we implement it (1.4); trivial since we
  own the row DOM and HTML5 `dragenter/dragleave` fire on our rows. Native
  HTML5 hit-testing uses the live DOM, so the dnd-kit stale-rect problem
  disappears by construction.

## Phase 0 — install + read

```bash
npm i -E @headless-tree/core @headless-tree/react
```
Pin exact (`-E`). Fetch llms-full.txt; skim: getstarted, guides/state,
features/tree, dnd overview + customizability, hotkeys.

## Phase 1 — shared `KbTree` component + sidebar swap

**1.1 Reshape the adapter (`lib/kb-tree-data.ts`).** headless-tree wants
id-indexed data, not nested arrays. Replace the nested `TreeDataItem[]` output
with:

```ts
export type KbTreeItems = {
  byId: Map<string, KbNodePayload>;   // name, draggable, droppable, defaultExpanded
  childIds: Map<string, string[]>;    // ROOT_ID → [sec company, sec personal] → …
  meta: Map<string, KbItemMeta>;      // unchanged
};
export const KB_TREE_ROOT = "root";
```

Same single walk as today (meetings-before-folders ordering preserved; empty
dirs still get an empty child list so they render as folders). Move the payload
type here — `TreeDataItem` dies with tree-view.tsx. `resolveKbDrop` now takes
`(sourceId, targetId, meta)` and gains two changes: dropping ON a file/meeting
resolves to its **parent dir** instead of null (criterion 3 — parent = dirname
of `node.path` for files, containing folder/section for meetings), and
dropping into the **current parent** returns null (criterion 7: compare
file/dir dirname with destDir; for meetings compare target rel folder with
`meeting.kb_folder ?? null` and same section).

**1.2 New shared component `components/scribe/kb-tree.tsx`** (scribe-specific
now, not `ui/`). Props kept close to today's surface so both consumers stay
thin: `{ items: KbTreeItems, selectedItemId?: string, onActivate(meta),
onDropMove(resolution), renderRow(meta, itemState), canDragMeetings?,
initialExpandedIds?, persistKey? }`. Inside:

- `useTree` wired to `byId`/`childIds` via `syncDataLoaderFeature`;
  `isItemFolder` = meta kind section/dir; `indent: 15` (matches current
  15px/level); features: sync loader + selection + dnd + hotkeys.
- **Rendering:** flat `tree.getItems()` map; each row = `<div
  {...item.getProps()} style={{ paddingLeft: level * 15 }}>` + chevron
  (Solar `AltArrowRightIcon`, rotate when `item.isExpanded()`) + the
  consumer's `renderRow`. Port the row cva classes verbatim from
  tree-view.tsx:33-42 (`before:` hover/selected pseudo, primary ring
  drag-over). Indent guides: the nested `border-l` divs are gone (flat list) —
  draw guides with a `repeating-linear-gradient` background sized to the
  indent, or one absolutely-positioned border per level; visual parity with
  today is the bar (compare screenshots).
- **Click semantics (match today):** folder click toggles expansion only —
  selection highlight stays controlled by `selectedItemId`; leaf click calls
  `onActivate(meta)` (sidebar opens doc / selects meeting). Check llms-full.txt
  for the config that governs click-to-select/click-to-expand; if the built-in
  binding fights this, override `onClick` after spreading `getProps()`.
- **Selection controlled:** `state: { selectedItems: selectedItemId ? [id] :
  [] }` + no-op/routed `setSelectedItems` (assert: clicking folders must NOT
  highlight them — today's invariant).
- **DnD:** `canReorder: false`; `canDrag` → payload.draggable (and
  `canDragMeetings` for the git view); `canDrop(items, target)` → run
  `resolveKbDrop` on the candidate and return non-null (this alone gives
  criteria 2/3/4/7 — own-subtree and unconfigured sections refuse, leaves
  accept-and-redirect); `onDrop` → `onDropMove(resolution)` (consumer keeps its
  requestCross / useKbMove flow). Drag-over highlight: style the row whose
  resolved TARGET id matches — track the current resolved target (from
  `tree.getDragTarget()` *(verify)* or our own dragenter bookkeeping) so
  hovering a leaf highlights its **parent folder** row, VS Code-style. Fallback
  if that fights the lib: highlight the hovered leaf row itself — acceptable,
  drop still lands in the parent.
- **1.4 Spring-loading (~15 lines):** module-level per-tree ref
  `{ hoverId, timer }`; on row `onDragEnter` of a collapsed folder →
  `setTimeout(() => item.expand(), 500)` (const `SPRING_EXPAND_MS = 500`);
  clear on `onDragLeave`/drop/dragend, skip when the folder is (an ancestor
  of) the dragged item or has no children.
- **Expansion:** controlled `state.expandedItems` + `setExpandedItems`.
  Seed = `initialExpandedIds` (sections; git view adds changed folders). With
  `persistKey`: hydrate from localStorage `scribe:tree:<persistKey>`, save on
  change, prune ids absent from `byId` when the tree is non-empty (rename/
  delete hygiene). Reveal-on-select: when `selectedItemId` changes, union its
  ancestor chain (walk `childIds` inverse — build `parentById` in the adapter
  walk) into expandedItems.
- **Drag preview:** start with `setDragImage` on a small offscreen pill
  (name + icon, port the current DragOverlay look) — NOT the default ghost.
  History: the very first tree used native HTML5 drag and was reworked to
  dnd-kit because the default full-row ghost felt clunky; headless-tree brings
  HTML5 back, so the pill preview is the mitigation, not polish. VS Code
  itself uses a small native drag ghost — the mechanism is fine, the default
  visual isn't.
- **Row action buttons:** the meeting `⋯` dropdown / hover actions currently
  `stopPropagation` on `pointerDown` to avoid starting dnd-kit drags. Under
  HTML5 drag the equivalent is `draggable={false}` (or `onDragStart`
  stopPropagation+preventDefault) on the actions span — without it, grabbing
  the `⋯` button drags the row.

**1.3 Sidebar swap (`meeting-sections.tsx`).** Replace the `<TreeView>` block
(:510) with `<KbTree items={...} selectedItemId={selectedTreeId}
persistKey="sidebar-kb" ...>`; `SidebarRow` and the requestCross/move/
moveMeeting wiring move into `onActivate`/`onDropMove` unchanged.

## Phase 2 — git-dashboard swap + delete the old tree

- `git-dashboard.tsx:193` → `<KbTree>` with `canDragMeetings={false}`, no
  `persistKey`, `initialExpandedIds` = sections + folders where
  `git.folderHasChange(abs)` (compute in the existing useMemo; per-visit, like
  today).
- Delete `components/ui/tree-view.tsx`; `grep -rn "tree-view\|TreeDataItem"`
  must come back empty. Keep `@dnd-kit/*` deps (pinned section, kanban).

## Phase 3 — polish (each optional, ship-when-green)

- `setDragImage` pill preview.
- Focus ring style for keyboard nav (reuse the `before:` highlight on
  `item.isFocused()`).
- Type-ahead find: headless-tree's search feature — only if free; not required.

## Verification (in `npm run dev`)

1. Drag a file over a collapsed folder → opens after ~500ms; continue into the
   revealed subfolder and drop → lands there.
2. Drag a folder over itself/its descendants → refused (no highlight, no drop).
3. Drop onto a *file/meeting* row → moves into that row's folder.
4. Drop into current parent / meeting into its own folder → silent no-op, no
   error toast.
5. Sidebar: expand nested folders, collapse parent, reopen → nested state kept;
   restart the app → expansion restored; select a meeting from search → folder
   chain reveals.
6. Keyboard: one Tab stop for the tree; ArrowUp/Down/Left/Right/Home/End; Enter
   opens a doc/meeting. VoiceOver announces a tree (lib provides ARIA on the
   flat list).
7. Drag to sidebar top/bottom edge → auto-scrolls.
8. Regressions: git view still auto-opens changed folders; meetings not
   draggable there; Perso↔Team confirm still appears on cross-section drops;
   pinned-section reorder untouched; row visuals (hover/selected/drag-over,
   indent guides) match before-screenshots; dragging from the sidebar tree into
   the git view's tree (both mounted) does nothing.
9. `npm run typecheck` + `npm run lint` clean.

## Risks

- **Beta library**: pinned exact; if a blocker surfaces mid-migration, the old
  tree-view.tsx is one `git revert` away — don't half-land; each phase is
  atomic.
- Click/selection semantics config is the least-verified API area — read
  llms-full.txt before coding 1.2; the invariant is "folders never highlight as
  selected".
- Flat-list indent guides are the main visual-parity risk — screenshot compare.
- Two mounted trees (sidebar + git view): two independent `useTree` instances;
  verify no cross-instance HTML5 drop leakage (test 8).
- **Drag feel**: the codebase already tried native HTML5 drag once and
  reworked to dnd-kit over feel ("clunky" default ghost). If, with the
  setDragImage pill, the HTML5 drag still feels worse than today's dnd-kit
  overlay, STOP and report before continuing — that's a product call, not an
  implementation detail.
- Known accepted diff (pre-existing): the section root-drop target is the
  section header row, not the whole empty section body.
