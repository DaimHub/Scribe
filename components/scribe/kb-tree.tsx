"use client";

// Shared KB file tree for the RÉUNIONS sidebar and the Git/versioning view,
// built on @headless-tree (VS Code-like: spring-loaded folders on drag hover,
// drop-through onto files → their parent folder, persisted expansion, full
// keyboard navigation + ARIA). Structure + drop resolution live in
// `lib/kb-tree-data.ts`; each view supplies its own row chrome via `renderRow`.
//
// Drag is @dnd-kit (pointer-based) rather than headless-tree's own HTML5 DnD:
// native HTML5 drag misbehaves inside this Electron app (a prior in-app tree was
// migrated off it for the same reason), and pointer-drag gives the smooth
// floating overlay we want. headless-tree still owns rendering, controlled
// expand/select state, keyboard navigation and ARIA; @dnd-kit only drives the
// drag gesture, and drops are applied to headless-tree via `item.expand()` /
// the resolved move. Notable wiring:
// - Every row is a drop target; the effective target is the nearest droppable
//   ancestor (a folder / configured section), so dropping on a file or meeting
//   lands in its parent folder (no dead zones), VS Code-style.
// - Selection is CONTROLLED to mirror app state (open doc / active meeting) via
//   `selectedItems`, with a no-op `setSelectedItems` — clicking a folder only
//   toggles it, never highlights it. Activation routes through `onPrimaryAction`.
// - Expansion is controlled + optionally persisted to localStorage (sidebar),
//   survives parent-collapse and app restart, and reveals the selected node's
//   ancestor chain.
// - Spring-loading (hover a collapsed folder mid-drag → it opens) is not built
//   into headless-tree — implemented here off the @dnd-kit hover target.
// - `MeasuringStrategy.Always` keeps droppable rects fresh as folders spring
//   open mid-drag (rows below shift), so hit-testing stays correct.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  hotkeysCoreFeature,
  selectionFeature,
  syncDataLoaderFeature,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Icon, AltArrowRightIcon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  resolveKbDrop,
  type KbDropResolution,
  type KbItemMeta,
  type KbNodePayload,
  type KbTreeItems,
} from "@/lib/kb-tree-data";

type Updater<T> = T | ((old: T) => T);
type TreeInstance = ReturnType<typeof useTree<KbNodePayload>>;
type ItemInstance = ReturnType<TreeInstance["getItems"]>[number];

/** Row state a view might need beyond `meta` (the folder icon can react to it). */
export type KbTreeRowState = { isExpanded: boolean };

const SPRING_EXPAND_MS = 500;
const MISSING: KbNodePayload = { name: "", isFolder: false, draggable: false };

const EXPAND_PREFIX = "scribe:tree:";
function loadExpanded(key: string): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(EXPAND_PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as string[]) : null;
  } catch {
    return null;
  }
}
function saveExpanded(key: string, ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(EXPAND_PREFIX + key, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}

/** Add every id in `b` missing from `a`, returning `a` unchanged if nothing is
 *  added (stable ref, so a controlled setter doesn't churn). */
function union(a: string[], b: string[]): string[] {
  let out: string[] | null = null;
  for (const x of b) if (!a.includes(x)) (out ??= [...a]).push(x);
  return out ?? a;
}

function assignRef<T>(
  ref: ((n: T | null) => void) | React.MutableRefObject<T | null> | undefined,
  node: T | null,
): void {
  if (typeof ref === "function") ref(node);
  else if (ref) ref.current = node;
}

export function KbTree({
  items,
  selectedItemId,
  onActivate,
  onDropMove,
  renderRow,
  persistKey,
  className,
}: {
  items: KbTreeItems;
  /** App-state selection to mirror (open doc / active meeting), or undefined. */
  selectedItemId?: string;
  /** Primary action on a row (open a doc / select a meeting); dirs/sections are
   *  typically ignored by the view. */
  onActivate: (meta: KbItemMeta) => void;
  /** A resolved drop → the view executes the move (with its cross-section gate). */
  onDropMove: (r: NonNullable<KbDropResolution>) => void;
  renderRow: (meta: KbItemMeta, state: KbTreeRowState) => React.ReactNode;
  /** localStorage key to persist expansion (sidebar); omit for per-visit trees
   *  (the Git view, which auto-expands changed folders each refresh instead). */
  persistKey?: string;
  className?: string;
}) {
  const [expanded, setExpanded] = useState<string[]>(() => {
    const saved = persistKey ? loadExpanded(persistKey) : null;
    return saved ?? items.initialExpandedIds;
  });

  const applyExpanded = useCallback(
    (updater: Updater<string[]>) => {
      setExpanded((old) => {
        const next =
          typeof updater === "function"
            ? (updater as (o: string[]) => string[])(old)
            : updater;
        if (persistKey) {
          saveExpanded(
            persistKey,
            next.filter((id) => items.byId.has(id)),
          );
        }
        return next;
      });
    },
    [persistKey, items],
  );

  const selectedItems = useMemo(
    () => (selectedItemId ? [selectedItemId] : []),
    [selectedItemId],
  );

  const tree = useTree<KbNodePayload>({
    rootItemId: items.root,
    getItemName: (item) => item.getItemData()?.name ?? "",
    isItemFolder: (item) => item.getItemData()?.isFolder ?? false,
    dataLoader: {
      getItem: (id) => items.byId.get(id) ?? MISSING,
      getChildren: (id) => items.childIds.get(id) ?? [],
    },
    state: { expandedItems: expanded, selectedItems },
    setExpandedItems: applyExpanded,
    // Selection mirrors app state only — never let a click self-select (folders
    // must never highlight; the open doc / active meeting drives the highlight).
    setSelectedItems: () => {},
    onPrimaryAction: (item) => {
      const m = items.meta.get(item.getId());
      if (m) onActivate(m);
    },
    features: [syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature],
  });

  // The sync data loader reads fresh each render, but the flattened structure is
  // cached — rebuild it when the data snapshot changes (tree:invalidated).
  useEffect(() => {
    tree.rebuildTree();
  }, [items, tree]);

  // Per-visit trees (no persistKey) auto-open folders the build flagged
  // (Git view: folders with an uncommitted change) on every refresh. Persisted
  // trees respect the user's saved open/closed state instead.
  useEffect(() => {
    if (persistKey) return;
    applyExpanded((old) => union(old, items.initialExpandedIds));
  }, [items, persistKey, applyExpanded]);

  // Reveal the selected node: open its ancestor chain (VS Code "reveal active").
  useEffect(() => {
    if (!selectedItemId) return;
    const chain: string[] = [];
    let p = items.parentById.get(selectedItemId);
    while (p && p !== items.root) {
      chain.push(p);
      p = items.parentById.get(p);
    }
    if (chain.length) applyExpanded((old) => union(old, chain));
  }, [selectedItemId, items, applyExpanded]);

  // ---- Drag (pointer-based, @dnd-kit) ------------------------------------
  const [activeId, setActiveId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const springRef = useRef<number | null>(null);

  // A few px of travel before a drag begins, so plain clicks (open a doc, toggle
  // a folder) still register and aren't swallowed as drags.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  // The effective drop container for a hovered row: itself if it's a folder /
  // configured section, else its nearest such ancestor (drop-through).
  const effectiveTarget = useCallback(
    (overId: string | null): string | null => {
      let id: string | undefined = overId ?? undefined;
      while (id) {
        const m = items.meta.get(id);
        if (m && (m.kind === "dir" || (m.kind === "section" && m.root)))
          return id;
        id = items.parentById.get(id);
      }
      return null;
    },
    [items],
  );

  // Only highlight the target when the drop would actually move something.
  const validTarget =
    activeId && targetId && resolveKbDrop(activeId, targetId, items)
      ? targetId
      : null;

  const clearSpring = () => {
    if (springRef.current != null) {
      window.clearTimeout(springRef.current);
      springRef.current = null;
    }
  };

  // Spring-load: hovering a collapsed folder mid-drag opens it after a beat.
  useEffect(() => {
    clearSpring();
    if (!activeId || !validTarget) return;
    const inst = tree.getItemInstance(validTarget);
    if (!inst || !inst.isFolder() || inst.isExpanded()) return;
    springRef.current = window.setTimeout(
      () => inst.expand(),
      SPRING_EXPAND_MS,
    );
    return clearSpring;
  }, [validTarget, activeId, tree]);

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragOver = (e: DragOverEvent) =>
    setTargetId(effectiveTarget(e.over ? String(e.over.id) : null));
  const endDrag = () => {
    clearSpring();
    setActiveId(null);
    setTargetId(null);
  };
  const onDragEnd = (e: DragEndEvent) => {
    const over = e.over ? String(e.over.id) : null;
    const src = String(e.active.id);
    const dest = effectiveTarget(over);
    const r = dest ? resolveKbDrop(src, dest, items) : null;
    if (r) onDropMove(r);
    endDrag();
  };

  const activeMeta = activeId ? items.meta.get(activeId) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={endDrag}
    >
      <div {...tree.getContainerProps()} className={cn(className)}>
        {tree.getItems().map((item) => {
          const m = items.meta.get(item.getId());
          if (!m) return null;
          return (
            <KbTreeRow
              key={item.getId()}
              item={item}
              meta={m}
              draggable={items.byId.get(item.getId())?.draggable ?? false}
              isTarget={validTarget === item.getId()}
              renderRow={renderRow}
            />
          );
        })}
      </div>
      {/* Smooth floating preview of the dragged row. */}
      <DragOverlay dropAnimation={null}>
        {activeMeta ? (
          <div className="pointer-events-none flex max-w-[280px] items-center gap-1 rounded-md border bg-popover px-2 py-1 text-sm shadow-lg">
            {renderRow(activeMeta, { isExpanded: false })}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function KbTreeRow({
  item,
  meta,
  draggable,
  isTarget,
  renderRow,
}: {
  item: ItemInstance;
  meta: KbItemMeta;
  draggable: boolean;
  isTarget: boolean;
  renderRow: (meta: KbItemMeta, state: KbTreeRowState) => React.ReactNode;
}) {
  const level = item.getItemMeta().level;
  const isFolder = item.isFolder();
  const isExpanded = item.isExpanded();
  const isSelected = item.isSelected();

  const drag = useDraggable({ id: item.getId(), disabled: !draggable });
  const drop = useDroppable({ id: item.getId() });

  // headless-tree registers the row element via a ref in getProps(); compose it
  // with @dnd-kit's draggable + droppable refs on the same node.
  const { ref: htRef, ...htProps } = item.getProps() as {
    ref?:
      | ((n: HTMLElement | null) => void)
      | React.MutableRefObject<HTMLElement | null>;
  } & React.HTMLAttributes<HTMLDivElement>;
  const setRef = (node: HTMLDivElement | null) => {
    assignRef(htRef, node);
    drag.setNodeRef(node);
    drop.setNodeRef(node);
  };

  return (
    <div
      {...htProps}
      {...drag.listeners}
      ref={setRef}
      className={cn(
        "group/row relative flex items-center gap-1 py-1 pr-1 text-sm outline-none select-none",
        draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        "before:absolute before:left-0 before:-z-10 before:h-[1.85rem] before:w-full before:rounded-md before:bg-accent/60 before:opacity-0 hover:before:opacity-100 focus-visible:before:opacity-100",
        isSelected && "before:bg-accent/70 before:opacity-100",
        isTarget &&
          "rounded-md text-primary ring-2 ring-inset ring-primary before:bg-primary/10 before:opacity-100",
        drag.isDragging && "opacity-40",
      )}
    >
      {/* One indent guide per nesting level (the "proper tree" look). */}
      {Array.from({ length: level }).map((_, i) => (
        <span
          key={i}
          className="w-[15px] shrink-0 self-stretch border-l border-border/60"
        />
      ))}
      {/* Chevron for folders; equal-width spacer for leaves so labels align. */}
      {isFolder ? (
        <Icon
          icon={AltArrowRightIcon}
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            isExpanded && "rotate-90",
          )}
        />
      ) : (
        <span className="w-[15px] shrink-0" />
      )}
      {renderRow(meta, { isExpanded })}
    </div>
  );
}
