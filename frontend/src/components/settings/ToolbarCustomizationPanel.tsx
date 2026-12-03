import { type CSSProperties, type ReactNode, useMemo } from 'react';
import { Button, Switch } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, HolderOutlined } from '@ant-design/icons';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useOptionalI18n } from '../../i18n/provider';
import { t as defaultTranslate } from '../../i18n';
import {
  DEFAULT_TOOLBAR_CUSTOMIZATION,
  hasToolbarCustomizationChanges,
  isToolbarItemVisible,
  reorderToolbarItems,
  resolveOrderedToolbarIds,
  toggleToolbarItemVisibility,
  type ToolbarCustomization,
} from '../../utils/toolbarButtonConfig';
import './ToolbarCustomizationPanel.css';

export type ToolbarCustomizationBadgeTone = 'locked' | 'scope' | 'plugin';

export interface ToolbarCustomizationItem {
  id: string;
  label: string;
  icon?: ReactNode;
  locked?: boolean;
  badge?: string;
  badgeTone?: ToolbarCustomizationBadgeTone;
  groupLabel?: string;
  muted?: boolean;
}

export interface ToolbarCustomizationPanelProps {
  items: readonly ToolbarCustomizationItem[];
  customization: ToolbarCustomization;
  lockedIds?: readonly string[];
  onChange: (next: ToolbarCustomization) => void;
  testId?: string;
}

interface SortableToolbarRowProps {
  item: ToolbarCustomizationItem;
  visible: boolean;
  locked: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  dragHandleLabel: string;
  moveUpLabel: string;
  moveDownLabel: string;
  onToggle: (visible: boolean) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}

function SortableToolbarRow({
  item,
  visible,
  locked,
  canMoveUp,
  canMoveDown,
  dragHandleLabel,
  moveUpLabel,
  moveDownLabel,
  onToggle,
  onMoveUp,
  onMoveDown,
}: SortableToolbarRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled: locked });

  const rowStyle: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={rowStyle}
      data-toolbar-custom-item={item.id}
      data-toolbar-custom-visible={visible ? 'true' : 'false'}
      data-toolbar-custom-locked={locked ? 'true' : 'false'}
      className={[
        'gn-toolbar-custom-row',
        isDragging ? 'is-dragging' : '',
        !visible ? 'is-hidden' : '',
        item.muted ? 'is-muted' : '',
        locked ? 'is-locked' : '',
      ].filter(Boolean).join(' ')}
    >
      <div className="gn-toolbar-custom-row-main">
        <button
          type="button"
          className="gn-toolbar-custom-drag-handle"
          aria-label={dragHandleLabel}
          title={dragHandleLabel}
          disabled={locked}
          {...attributes}
          {...(locked ? {} : listeners)}
        >
          <HolderOutlined />
        </button>
        {item.icon ? <span className="gn-toolbar-custom-item-icon" aria-hidden>{item.icon}</span> : null}
        <span className="gn-toolbar-custom-item-label">{item.label}</span>
        {item.groupLabel ? (
          <span className="gn-toolbar-custom-group-tag">{item.groupLabel}</span>
        ) : null}
        {item.badge ? (
          <span
            className="gn-toolbar-custom-badge"
            data-badge-tone={item.badgeTone ?? 'scope'}
          >
            {item.badge}
          </span>
        ) : null}
      </div>
      <div className="gn-toolbar-custom-row-controls">
        <button
          type="button"
          className="gn-toolbar-custom-move-btn"
          aria-label={`${item.label} - ${moveUpLabel}`}
          title={moveUpLabel}
          disabled={!canMoveUp}
          data-toolbar-move-up={item.id}
          onClick={onMoveUp}
        >
          <ArrowUpOutlined />
        </button>
        <button
          type="button"
          className="gn-toolbar-custom-move-btn"
          aria-label={`${item.label} - ${moveDownLabel}`}
          title={moveDownLabel}
          disabled={!canMoveDown}
          data-toolbar-move-down={item.id}
          onClick={onMoveDown}
        >
          <ArrowDownOutlined />
        </button>
        <Switch
          size="small"
          aria-label={item.label}
          checked={visible}
          disabled={locked}
          onChange={onToggle}
        />
      </div>
    </div>
  );
}

export default function ToolbarCustomizationPanel({
  items,
  customization,
  lockedIds = [],
  onChange,
  testId,
}: ToolbarCustomizationPanelProps) {
  const t = useOptionalI18n()?.t ?? defaultTranslate;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const lockedSet = useMemo(() => {
    const set = new Set<string>(lockedIds);
    for (const item of items) {
      if (item.locked) set.add(item.id);
    }
    return set;
  }, [items, lockedIds]);

  const effectiveLockedIds = useMemo(() => Array.from(lockedSet), [lockedSet]);
  const availableIds = useMemo(() => items.map((item) => item.id), [items]);
  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const orderedIds = useMemo(
    () => resolveOrderedToolbarIds(availableIds, customization, effectiveLockedIds),
    [availableIds, customization, effectiveLockedIds],
  );

  const orderedItems = useMemo(
    () => orderedIds
      .map((id) => itemMap.get(id))
      .filter((item): item is ToolbarCustomizationItem => Boolean(item)),
    [orderedIds, itemMap],
  );

  const totalCount = orderedItems.length;
  const visibleCount = orderedItems.filter((item) => (
    isToolbarItemVisible(item.id, customization, effectiveLockedIds)
  )).length;
  const hasHidden = customization.hidden.length > 0;
  const hasChanges = hasToolbarCustomizationChanges(customization);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const next = reorderToolbarItems(
      customization,
      orderedIds,
      String(active.id),
      String(over.id),
      effectiveLockedIds,
    );
    if (next !== customization) {
      onChange(next);
    }
  };

  const handleMove = (id: string, delta: -1 | 1) => {
    const index = orderedIds.indexOf(id);
    const targetIndex = index + delta;
    if (index < 0 || targetIndex < 0 || targetIndex >= orderedIds.length) return;
    const targetId = orderedIds[targetIndex];
    if (lockedSet.has(targetId)) return;
    const next = reorderToolbarItems(customization, orderedIds, id, targetId, effectiveLockedIds);
    if (next !== customization) {
      onChange(next);
    }
  };

  const handleShowAll = () => {
    if (!hasHidden) return;
    onChange({ ...customization, hidden: [] });
  };

  const handleReset = () => {
    if (!hasChanges) return;
    onChange({
      hidden: [...DEFAULT_TOOLBAR_CUSTOMIZATION.hidden],
      order: [...DEFAULT_TOOLBAR_CUSTOMIZATION.order],
    });
  };

  const dragHandleLabel = t('settings.toolbar_customization.action.drag_handle');
  const moveUpLabel = t('settings.toolbar_customization.action.move_up');
  const moveDownLabel = t('settings.toolbar_customization.action.move_down');

  return (
    <div className="gn-toolbar-custom-panel" data-testid={testId}>
      <div className="gn-toolbar-custom-header">
        <span className="gn-toolbar-custom-summary">
          {t('settings.toolbar_customization.summary', { visible: visibleCount, total: totalCount })}
        </span>
        <div className="gn-toolbar-custom-header-actions">
          <Button
            size="small"
            disabled={!hasHidden}
            data-toolbar-action="show-all"
            onClick={handleShowAll}
          >
            {t('settings.toolbar_customization.action.show_all')}
          </Button>
          <Button
            size="small"
            disabled={!hasChanges}
            data-toolbar-action="reset"
            onClick={handleReset}
          >
            {t('settings.toolbar_customization.action.reset')}
          </Button>
        </div>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={orderedIds} strategy={verticalListSortingStrategy}>
          <div className="gn-toolbar-custom-list" role="list">
            {orderedItems.map((item, index) => {
              const locked = lockedSet.has(item.id);
              const visible = isToolbarItemVisible(item.id, customization, effectiveLockedIds);
              const canMoveUp = !locked && index > 0 && !lockedSet.has(orderedIds[index - 1]);
              const canMoveDown = !locked && index < orderedIds.length - 1 && !lockedSet.has(orderedIds[index + 1]);
              return (
                <SortableToolbarRow
                  key={item.id}
                  item={item}
                  visible={visible}
                  locked={locked}
                  canMoveUp={canMoveUp}
                  canMoveDown={canMoveDown}
                  dragHandleLabel={dragHandleLabel}
                  moveUpLabel={moveUpLabel}
                  moveDownLabel={moveDownLabel}
                  onToggle={(nextVisible) => onChange(
                    toggleToolbarItemVisibility(customization, item.id, nextVisible, effectiveLockedIds),
                  )}
                  onMoveUp={() => handleMove(item.id, -1)}
                  onMoveDown={() => handleMove(item.id, 1)}
                />
              );
            })}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}
