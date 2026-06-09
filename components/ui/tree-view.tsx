"use client";

// Adapted from shadcn-tree-view (https://github.com/mrlightful/shadcn-tree-view).
// Reworked to fit Scribe's stack: no `@radix-ui/react-accordion` (plain
// `useState` collapsible like the rest of the app) and no `lucide-react` (the
// chevron is a HugeIcons glyph). Drag-and-drop is pointer-based via `@dnd-kit`
// (a smooth in-app drag with a floating overlay) rather than native HTML5 drag.
// The public API is preserved — `TreeDataItem`, `renderItem`,
// `onDocumentDrag(source, target)`, per-item `draggable`/`droppable` — so
// callers drive all visuals through `renderItem` and all moves through
// `onDocumentDrag`.

import * as React from "react";
import { cva } from "class-variance-authority";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { cn } from "@/lib/utils";

// Full-width row background that lights up on hover / selection / drag-over. The
// `before:` pseudo paints behind the row content (-z-10) so nested indent guides
// stay visible.
const treeVariants = cva(
  "group/row relative before:absolute before:left-0 before:-z-10 before:h-[1.85rem] before:w-full before:rounded-md before:bg-accent/60 before:opacity-0 hover:before:opacity-100",
);
const selectedTreeVariants = cva("before:bg-accent/70 before:opacity-100");
// Drop target: a bold primary box drawn on the row itself (not the -z-10 pseudo,
// so the ring is never hidden behind content) + a primary-tinted label, so it's
// obvious which folder/section a drop will land in.
const dragOverVariants = cva(
  "rounded-md text-primary ring-2 ring-inset ring-primary before:bg-primary/10 before:opacity-100",
);

export interface TreeDataItem {
  id: string;
  name: string;
  icon?: React.ComponentType<{ className?: string }>;
  selectedIcon?: React.ComponentType<{ className?: string }>;
  openIcon?: React.ComponentType<{ className?: string }>;
  children?: TreeDataItem[];
  actions?: React.ReactNode;
  onClick?: () => void;
  draggable?: boolean;
  droppable?: boolean;
  disabled?: boolean;
  /** Open this node on first mount (e.g. top-level sections). */
  defaultExpanded?: boolean;
  className?: string;
}

export type TreeRenderItemParams = {
  item: TreeDataItem;
  level: number;
  isLeaf: boolean;
  isSelected: boolean;
  isOpen: boolean;
  hasChildren: boolean;
};

type TreeProps = React.HTMLAttributes<HTMLDivElement> & {
  data: TreeDataItem[] | TreeDataItem;
  initialSelectedItemId?: string;
  /** Controlled selection — when set, the highlighted row tracks this id
   *  (driven by app state) instead of the last click. */
  selectedItemId?: string;
  onSelectChange?: (item: TreeDataItem | undefined) => void;
  expandAll?: boolean;
  defaultNodeIcon?: React.ComponentType<{ className?: string }>;
  defaultLeafIcon?: React.ComponentType<{ className?: string }>;
  /** Fired on a successful drop of a draggable item onto a droppable one. */
  onDocumentDrag?: (sourceItem: TreeDataItem, targetItem: TreeDataItem) => void;
  /** Render the full content of a row (icon + label + actions, after the
   *  chevron/indent). When provided the component renders no default chrome. */
  renderItem?: (params: TreeRenderItemParams) => React.ReactNode;
};

const TreeView = React.forwardRef<HTMLDivElement, TreeProps>(
  (
    {
      data,
      initialSelectedItemId,
      selectedItemId: controlledSelectedItemId,
      onSelectChange,
      expandAll,
      defaultLeafIcon,
      defaultNodeIcon,
      className,
      onDocumentDrag,
      renderItem,
      ...props
    },
    ref,
  ) => {
    const [internalSelectedId, setInternalSelectedId] = React.useState<
      string | undefined
    >(initialSelectedItemId);
    const selectedItemId = controlledSelectedItemId ?? internalSelectedId;
    const [activeItem, setActiveItem] = React.useState<TreeDataItem | null>(
      null,
    );

    const handleSelectChange = React.useCallback(
      (item: TreeDataItem | undefined) => {
        setInternalSelectedId(item?.id);
        onSelectChange?.(item);
      },
      [onSelectChange],
    );

    // A few px of travel before a drag begins, so plain clicks (open a doc,
    // toggle a folder) still register and don't get swallowed as drags.
    const sensors = useSensors(
      useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    );

    // Ids on the path to the initially-selected item, so it's revealed on mount.
    const expandedItemIds = React.useMemo(() => {
      if (!initialSelectedItemId) return [] as string[];
      const ids: string[] = [];
      function walk(items: TreeDataItem[] | TreeDataItem, target: string) {
        if (Array.isArray(items)) {
          for (const it of items) {
            ids.push(it.id);
            if (walk(it, target) && !expandAll) return true;
            if (!expandAll) ids.pop();
          }
        } else if (!expandAll && items.id === target) {
          return true;
        } else if (items.children) {
          return walk(items.children, target);
        }
        return false;
      }
      walk(data, initialSelectedItemId);
      return ids;
    }, [data, expandAll, initialSelectedItemId]);

    const onDragStart = (e: DragStartEvent) =>
      setActiveItem((e.active.data.current?.item as TreeDataItem) ?? null);
    const onDragEnd = (e: DragEndEvent) => {
      const src = e.active.data.current?.item as TreeDataItem | undefined;
      const tgt = e.over?.data.current?.item as TreeDataItem | undefined;
      if (src && tgt && src.id !== tgt.id) onDocumentDrag?.(src, tgt);
      setActiveItem(null);
    };

    return (
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveItem(null)}
      >
        <div className={cn("relative", className)} {...props}>
          <TreeNodeList
            ref={ref}
            data={data}
            selectedItemId={selectedItemId}
            handleSelectChange={handleSelectChange}
            expandedItemIds={expandedItemIds}
            expandAll={expandAll}
            defaultLeafIcon={defaultLeafIcon}
            defaultNodeIcon={defaultNodeIcon}
            renderItem={renderItem}
            level={0}
          />
        </div>
        {/* Floating preview of the dragged row (smooth, follows the pointer). */}
        <DragOverlay dropAnimation={null}>
          {activeItem ? (
            <div className="pointer-events-none flex max-w-[280px] items-center gap-1 rounded-md border bg-popover px-2 py-1 text-sm shadow-lg">
              {renderItem ? (
                renderItem({
                  item: activeItem,
                  level: 0,
                  isLeaf: !activeItem.children,
                  isSelected: false,
                  isOpen: false,
                  hasChildren: !!activeItem.children?.length,
                })
              ) : (
                <span className="truncate">{activeItem.name}</span>
              )}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    );
  },
);
TreeView.displayName = "TreeView";

type SharedProps = {
  selectedItemId?: string;
  handleSelectChange: (item: TreeDataItem | undefined) => void;
  expandedItemIds: string[];
  expandAll?: boolean;
  defaultNodeIcon?: React.ComponentType<{ className?: string }>;
  defaultLeafIcon?: React.ComponentType<{ className?: string }>;
  renderItem?: (params: TreeRenderItemParams) => React.ReactNode;
  level: number;
};

const TreeNodeList = React.forwardRef<
  HTMLDivElement,
  SharedProps & {
    data: TreeDataItem[] | TreeDataItem;
    role?: string;
    className?: string;
  }
>(({ data, role, className, level, ...shared }, ref) => {
  const items = Array.isArray(data) ? data : [data];
  return (
    <div ref={ref} role={role ?? "tree"} className={className}>
      <ul role="none" className="flex flex-col">
        {items.map((item) => (
          <li key={item.id} role="none">
            {item.children ? (
              <TreeBranch item={item} level={level} {...shared} />
            ) : (
              <TreeRow item={item} level={level} isLeaf {...shared} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
});
TreeNodeList.displayName = "TreeNodeList";

function TreeBranch({
  item,
  level,
  expandedItemIds,
  expandAll,
  ...shared
}: SharedProps & { item: TreeDataItem }) {
  // Open state lives per node. It persists across data refetches (e.g. the KB
  // `tree:invalidated` broadcast rebuilds the whole TreeDataItem array) because
  // ids are stable: React reconciles each <li key={item.id}> to the same fiber,
  // so this useState is not re-initialized. New prop objects do NOT remount —
  // only a changed key/type does. (The original hand-rolled tree relied on the
  // same mechanism for folder open-state.)
  const [open, setOpen] = React.useState(
    !!item.defaultExpanded || !!expandAll || expandedItemIds.includes(item.id),
  );
  return (
    <>
      <TreeRow
        item={item}
        level={level}
        isLeaf={false}
        isOpen={open}
        toggle={() => setOpen((v) => !v)}
        expandedItemIds={expandedItemIds}
        expandAll={expandAll}
        {...shared}
      />
      {open && item.children && (
        // Indent guide: a left border per nesting level (the "proper tree" look).
        <div className="ml-[15px] border-l border-border/60 pl-1.5">
          <TreeNodeList
            data={item.children}
            level={level + 1}
            expandedItemIds={expandedItemIds}
            expandAll={expandAll}
            role="group"
            {...shared}
          />
        </div>
      )}
    </>
  );
}

function TreeRow({
  item,
  level,
  isLeaf,
  isOpen = false,
  toggle,
  selectedItemId,
  handleSelectChange,
  defaultNodeIcon,
  defaultLeafIcon,
  renderItem,
}: SharedProps & {
  item: TreeDataItem;
  isLeaf: boolean;
  isOpen?: boolean;
  toggle?: () => void;
}) {
  const isSelected = selectedItemId === item.id;
  const hasChildren = !!item.children?.length;

  const drag = useDraggable({
    id: item.id,
    data: { item },
    disabled: !item.draggable || !!item.disabled,
  });
  const drop = useDroppable({
    id: item.id,
    data: { item },
    disabled: item.droppable === false || !!item.disabled,
  });
  // dnd-kit's setNodeRef fns are stable across renders, so keying on them (not
  // the whole drag/drop objects) is correct and avoids re-registering each render.
  const setNodeRef = React.useCallback(
    (node: HTMLElement | null) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drag.setNodeRef, drop.setNodeRef],
  );

  const activate = () => {
    if (item.disabled) return;
    if (!isLeaf) toggle?.();
    handleSelectChange(item);
    item.onClick?.();
  };

  return (
    <div
      ref={setNodeRef}
      role="treeitem"
      aria-selected={isSelected}
      tabIndex={item.disabled ? -1 : 0}
      aria-expanded={isLeaf ? undefined : isOpen}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      }}
      {...drag.listeners}
      className={cn(
        "flex touch-none items-center gap-1 py-1 pr-1 text-sm select-none",
        item.draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        treeVariants(),
        isSelected && selectedTreeVariants(),
        drop.isOver && dragOverVariants(),
        drag.isDragging && "opacity-40",
        item.disabled && "pointer-events-none opacity-50",
        item.className,
      )}
    >
      {/* Chevron for branches, equal-width spacer for leaves so labels align. */}
      {isLeaf ? (
        <span className="w-[15px] shrink-0" />
      ) : (
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-90",
          )}
        />
      )}
      {renderItem ? (
        renderItem({ item, level, isLeaf, isSelected, isOpen, hasChildren })
      ) : (
        <>
          <TreeIcon
            item={item}
            isOpen={isOpen}
            isSelected={isSelected}
            fallback={isLeaf ? defaultLeafIcon : defaultNodeIcon}
          />
          <span className="flex-1 truncate">{item.name}</span>
          {item.actions && (
            <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
              {item.actions}
            </span>
          )}
        </>
      )}
    </div>
  );
}

function TreeIcon({
  item,
  isOpen,
  isSelected,
  fallback,
}: {
  item: TreeDataItem;
  isOpen?: boolean;
  isSelected?: boolean;
  fallback?: React.ComponentType<{ className?: string }>;
}) {
  let Icon = fallback;
  if (isSelected && item.selectedIcon) Icon = item.selectedIcon;
  else if (isOpen && item.openIcon) Icon = item.openIcon;
  else if (item.icon) Icon = item.icon;
  return Icon ? <Icon className="size-4 shrink-0" /> : null;
}

export { TreeView };
