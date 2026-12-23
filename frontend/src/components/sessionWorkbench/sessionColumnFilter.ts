import type { DataGridColumnFilterDraft } from '../DataGridColumnTitle';
import {
  sortGridColumnValueCounts,
  type DataGridColumnValueCount,
} from '../../utils/dataGridClientFilter';
import { parseListValues, type FilterValueSelection } from '../../utils/sql';
import { displaySessionState } from './sessionStateLabel';
import {
  formatSessionDuration,
  type DatabaseSession,
  type SessionTranslate,
} from './sessionWorkbenchModel';

export type SessionColumnKey =
  | 'databaseOrTenant'
  | 'sessionId'
  | 'queryId'
  | 'statement'
  | 'state'
  | 'detailState'
  | 'durationMs'
  | 'user'
  | 'clientHost';

export interface SessionColumnFilterCondition {
  column: SessionColumnKey;
  op: string;
  value: string;
  value2?: string;
  valueSelection?: FilterValueSelection;
}

const SESSION_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  '': 1_000,
  ms: 1,
  msec: 1,
  msecs: 1,
  s: 1_000,
  sec: 1_000,
  secs: 1_000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
};

const DURATION_PATTERN = /^(\d+(?:\.\d+)?)\s*(ms|msec|msecs|s|sec|secs|m|min|mins|h|hr|hrs|d|day|days)?$/i;

const text = (value: unknown): string => String(value ?? '').trim();

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

export const isNoValueSessionFilterOp = (op: string): boolean => (
  op === 'IS_NULL' || op === 'IS_NOT_NULL' || op === 'IS_EMPTY' || op === 'IS_NOT_EMPTY'
);

export const isBetweenSessionFilterOp = (op: string): boolean => (
  op === 'BETWEEN' || op === 'NOT_BETWEEN'
);

export const isListSessionFilterOp = (op: string): boolean => (
  op === 'IN' || op === 'NOT_IN'
);

export const defaultSessionColumnFilterOperator = (column: SessionColumnKey): string => {
  if (column === 'durationMs') return '>=';
  if (column === 'sessionId') return '=';
  return 'CONTAINS';
};

export const buildSessionColumnFilterOperators = (
  translate: SessionTranslate,
): Array<{ value: string; label: string }> => ([
  { value: '=', label: '=' },
  { value: '!=', label: '!=' },
  { value: '<', label: '<' },
  { value: '<=', label: '<=' },
  { value: '>', label: '>' },
  { value: '>=', label: '>=' },
  { value: 'CONTAINS', label: translate('data_grid.filter.op.contains') },
  { value: 'NOT_CONTAINS', label: translate('data_grid.filter.op.not_contains') },
  { value: 'STARTS_WITH', label: translate('data_grid.filter.op.starts_with') },
  { value: 'NOT_STARTS_WITH', label: translate('data_grid.filter.op.not_starts_with') },
  { value: 'ENDS_WITH', label: translate('data_grid.filter.op.ends_with') },
  { value: 'NOT_ENDS_WITH', label: translate('data_grid.filter.op.not_ends_with') },
  { value: 'IS_NULL', label: translate('data_grid.filter.op.is_null') },
  { value: 'IS_NOT_NULL', label: translate('data_grid.filter.op.is_not_null') },
  { value: 'IS_EMPTY', label: translate('data_grid.filter.op.is_empty') },
  { value: 'IS_NOT_EMPTY', label: translate('data_grid.filter.op.is_not_empty') },
  { value: 'BETWEEN', label: translate('data_grid.filter.op.between') },
  { value: 'NOT_BETWEEN', label: translate('data_grid.filter.op.not_between') },
  { value: 'IN', label: translate('data_grid.filter.op.in_list') },
  { value: 'NOT_IN', label: translate('data_grid.filter.op.not_in_list') },
]);

export const parseSessionDurationFilterMs = (raw: string): number | null => {
  const normalized = text(raw);
  if (!normalized) return null;
  const match = normalized.match(DURATION_PATTERN);
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric)) return null;
  const unit = (match[2] || '').toLowerCase();
  const multiplier = DURATION_UNITS_MS[unit];
  if (multiplier === undefined) return null;
  return numeric * multiplier;
};

export const formatSessionStateFilterValue = (
  state: string | undefined,
  translate: SessionTranslate,
): string | undefined => {
  const raw = text(state);
  if (!raw) return undefined;
  const localized = text(displaySessionState(raw, translate));
  if (!localized || localized.toLowerCase() === raw.toLowerCase()) {
    return localized || raw;
  }
  return `${localized} (${raw})`;
};

export const sessionColumnFilterDisplayValue = (
  session: DatabaseSession,
  column: SessionColumnKey,
  translate: SessionTranslate,
): string | undefined => {
  if (column === 'durationMs') {
    if (session.durationMs === undefined || !Number.isFinite(session.durationMs) || session.durationMs < 0) {
      return undefined;
    }
    return formatSessionDuration(session.durationMs, translate);
  }
  if (column === 'state') {
    return formatSessionStateFilterValue(session.state, translate);
  }
  const value = text(session[column]);
  return value || undefined;
};

export const normalizeSessionColumnFilterDraft = (
  column: SessionColumnKey,
  draft: DataGridColumnFilterDraft,
): SessionColumnFilterCondition | null => {
  const op = text(draft.op) || defaultSessionColumnFilterOperator(column);
  const valueSelection = draft.valueSelection ? {
    values: Array.from(new Set((draft.valueSelection.values || []).map((item) => String(item)))),
    ...(draft.valueSelection.includeNull ? { includeNull: true } : {}),
    ...(draft.valueSelection.includeEmpty ? { includeEmpty: true } : {}),
  } : undefined;
  const condition: SessionColumnFilterCondition = {
    column,
    op,
    value: isNoValueSessionFilterOp(op) ? '' : String(draft.value ?? ''),
    value2: isNoValueSessionFilterOp(op) || !isBetweenSessionFilterOp(op) ? '' : String(draft.value2 ?? ''),
    valueSelection,
  };
  return isSessionColumnFilterActive(condition) ? condition : null;
};

export const isSessionColumnFilterActive = (
  condition: SessionColumnFilterCondition | undefined | null,
): boolean => {
  if (!condition) return false;
  if (condition.valueSelection) {
    return condition.valueSelection.values.length > 0
      || Boolean(condition.valueSelection.includeNull)
      || Boolean(condition.valueSelection.includeEmpty);
  }
  if (isNoValueSessionFilterOp(condition.op)) return true;
  if (isBetweenSessionFilterOp(condition.op)) {
    return text(condition.value) !== '' && text(condition.value2) !== '';
  }
  if (isListSessionFilterOp(condition.op)) {
    return parseListValues(condition.value).length > 0;
  }
  return text(condition.value) !== '';
};

export const upsertSessionColumnFilter = (
  conditions: readonly SessionColumnFilterCondition[],
  column: SessionColumnKey,
  draft: DataGridColumnFilterDraft,
): SessionColumnFilterCondition[] => {
  const nextCondition = normalizeSessionColumnFilterDraft(column, draft);
  const withoutColumn = conditions.filter((item) => item.column !== column);
  return nextCondition ? [...withoutColumn, nextCondition] : withoutColumn;
};

export const removeSessionColumnFilter = (
  conditions: readonly SessionColumnFilterCondition[],
  column: SessionColumnKey,
): SessionColumnFilterCondition[] => conditions.filter((item) => item.column !== column);

export const countSessionColumnValues = (
  sessions: readonly DatabaseSession[],
  column: SessionColumnKey,
  translate: SessionTranslate,
): DataGridColumnValueCount[] => {
  const counts = new Map<string, DataGridColumnValueCount>();
  for (const session of sessions) {
    const value = sessionColumnFilterDisplayValue(session, column, translate);
    const key = value === undefined ? 'nullish' : `string:${value}`;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else if (value === undefined) {
      counts.set(key, { key, display: '', kind: 'nullish', count: 1 });
    } else {
      counts.set(key, { key, display: value, kind: 'value', count: 1 });
    }
  }
  return sortGridColumnValueCounts(Array.from(counts.values()), 'descend');
};

const compareScalarText = (left: string, right: string): number => {
  const leftNum = Number(left);
  const rightNum = Number(right);
  if (left !== '' && right !== '' && Number.isFinite(leftNum) && Number.isFinite(rightNum)) {
    if (leftNum === rightNum) return 0;
    return leftNum > rightNum ? 1 : -1;
  }
  return SESSION_COLLATOR.compare(left, right);
};

const candidateTextsForColumn = (
  session: DatabaseSession,
  column: SessionColumnKey,
  translate: SessionTranslate,
): string[] => {
  const primary = sessionColumnFilterDisplayValue(session, column, translate);
  if (primary === undefined) return [''];
  if (column === 'statement') {
    const collapsed = collapseWhitespace(primary);
    return collapsed !== primary ? [primary, collapsed] : [primary];
  }
  if (column === 'state') {
    const raw = text(session.state);
    const localized = text(displaySessionState(raw, translate));
    return Array.from(new Set([primary, raw, localized].filter(Boolean)));
  }
  return [primary];
};

const matchDurationScalarOp = (
  durationMs: number | undefined,
  op: string,
  value: string,
  value2: string,
): boolean | null => {
  if (op === 'BETWEEN' || op === 'NOT_BETWEEN') {
    const lower = parseSessionDurationFilterMs(value);
    const upper = parseSessionDurationFilterMs(value2);
    if (lower === null || upper === null) return null;
    if (durationMs === undefined || !Number.isFinite(durationMs)) return op === 'NOT_BETWEEN';
    const inRange = durationMs >= lower && durationMs <= upper;
    return op === 'BETWEEN' ? inRange : !inRange;
  }
  if (!['=', '!=', '<', '<=', '>', '>='].includes(op)) return null;
  const target = parseSessionDurationFilterMs(value);
  if (target === null) return null;
  if (durationMs === undefined || !Number.isFinite(durationMs)) return op === '!=';
  switch (op) {
    case '=':
      return durationMs === target;
    case '!=':
      return durationMs !== target;
    case '<':
      return durationMs < target;
    case '<=':
      return durationMs <= target;
    case '>':
      return durationMs > target;
    case '>=':
      return durationMs >= target;
    default:
      return null;
  }
};

export const matchSessionColumnCondition = (
  session: DatabaseSession,
  condition: SessionColumnFilterCondition,
  translate: SessionTranslate,
): boolean => {
  if (!isSessionColumnFilterActive(condition)) return true;

  const displayValue = sessionColumnFilterDisplayValue(session, condition.column, translate);
  const isNull = displayValue === undefined;
  const op = condition.op;

  if (condition.valueSelection) {
    const selection = condition.valueSelection;
    const matched = (!isNull && selection.values.includes(displayValue))
      || (Boolean(selection.includeNull) && isNull)
      || (Boolean(selection.includeEmpty) && !isNull && displayValue === '');
    return op === 'NOT_IN' ? !matched : matched;
  }

  switch (op) {
    case 'IS_NULL':
      return isNull;
    case 'IS_NOT_NULL':
      return !isNull;
    case 'IS_EMPTY':
      return isNull || displayValue === '';
    case 'IS_NOT_EMPTY':
      return !isNull && displayValue !== '';
    default:
      break;
  }

  if (condition.column === 'durationMs') {
    const durationResult = matchDurationScalarOp(
      session.durationMs,
      op,
      condition.value,
      condition.value2 || '',
    );
    if (durationResult !== null) return durationResult;
  }

  const candidates = candidateTextsForColumn(session, condition.column, translate);
  const primaryText = displayValue ?? '';
  const expected = text(condition.value);
  const expectedLower = expected.toLowerCase();
  const expectedCollapsedLower = collapseWhitespace(expectedLower);

  switch (op) {
    case 'CONTAINS':
      return candidates.some((item) => item.toLowerCase().includes(expectedLower)
        || collapseWhitespace(item.toLowerCase()).includes(expectedCollapsedLower));
    case 'NOT_CONTAINS':
      return candidates.every((item) => !item.toLowerCase().includes(expectedLower)
        && !collapseWhitespace(item.toLowerCase()).includes(expectedCollapsedLower));
    case 'STARTS_WITH':
      return candidates.some((item) => item.toLowerCase().startsWith(expectedLower));
    case 'NOT_STARTS_WITH':
      return candidates.every((item) => !item.toLowerCase().startsWith(expectedLower));
    case 'ENDS_WITH':
      return candidates.some((item) => item.toLowerCase().endsWith(expectedLower));
    case 'NOT_ENDS_WITH':
      return candidates.every((item) => !item.toLowerCase().endsWith(expectedLower));
    case 'IN': {
      const items = parseListValues(condition.value).map((item) => item.toLowerCase());
      return candidates.some((item) => items.includes(item.toLowerCase()));
    }
    case 'NOT_IN': {
      const items = parseListValues(condition.value).map((item) => item.toLowerCase());
      return candidates.every((item) => !items.includes(item.toLowerCase()));
    }
    case 'BETWEEN': {
      const v2 = text(condition.value2);
      return !isNull
        && compareScalarText(primaryText, expected) >= 0
        && compareScalarText(primaryText, v2) <= 0;
    }
    case 'NOT_BETWEEN': {
      const v2 = text(condition.value2);
      if (isNull) return true;
      return !(compareScalarText(primaryText, expected) >= 0 && compareScalarText(primaryText, v2) <= 0);
    }
    case '=':
      return !isNull && candidates.some((item) => compareScalarText(item, expected) === 0);
    case '!=':
      return isNull || candidates.every((item) => compareScalarText(item, expected) !== 0);
    case '<':
      return !isNull && compareScalarText(primaryText, expected) < 0;
    case '<=':
      return !isNull && compareScalarText(primaryText, expected) <= 0;
    case '>':
      return !isNull && compareScalarText(primaryText, expected) > 0;
    case '>=':
      return !isNull && compareScalarText(primaryText, expected) >= 0;
    default:
      return !isNull && compareScalarText(primaryText, expected) === 0;
  }
};

export const filterSessionsByColumnConditions = (
  sessions: readonly DatabaseSession[],
  conditions: readonly SessionColumnFilterCondition[],
  translate: SessionTranslate,
): DatabaseSession[] => {
  const active = conditions.filter(isSessionColumnFilterActive);
  if (active.length === 0) return [...sessions];
  return sessions.filter((session) => (
    active.every((condition) => matchSessionColumnCondition(session, condition, translate))
  ));
};

export const compareSessionColumnValues = (
  left: DatabaseSession,
  right: DatabaseSession,
  column: SessionColumnKey,
  translate: SessionTranslate,
): number => {
  if (column === 'durationMs') {
    const leftValue = left.durationMs !== undefined && Number.isFinite(left.durationMs)
      ? left.durationMs
      : -1;
    const rightValue = right.durationMs !== undefined && Number.isFinite(right.durationMs)
      ? right.durationMs
      : -1;
    return leftValue - rightValue;
  }
  const leftText = column === 'state'
    ? text(displaySessionState(left.state, translate))
    : text(left[column]);
  const rightText = column === 'state'
    ? text(displaySessionState(right.state, translate))
    : text(right[column]);
  return SESSION_COLLATOR.compare(leftText, rightText);
};

const truncateChipText = (value: string, maxLength = 28): string => (
  value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 1))}…`
);

export const describeSessionColumnFilter = (
  condition: SessionColumnFilterCondition,
  columnLabel: string,
  translate: SessionTranslate,
): string => {
  if (condition.valueSelection) {
    const selection = condition.valueSelection;
    const items: string[] = [];
    if (selection.includeNull) items.push(translate('data_grid.filter.value_counts.nullish'));
    if (selection.includeEmpty) items.push(translate('data_grid.filter.value_counts.empty'));
    items.push(...selection.values);
    const isExclude = condition.op === 'NOT_IN';
    if (items.length === 1) {
      const modeLabel = translate(
        isExclude
          ? 'data_grid.filter.value_counts.mode_exclude'
          : 'data_grid.filter.value_counts.mode_include',
      );
      return `${columnLabel}: ${modeLabel} ${truncateChipText(items[0])}`;
    }
    const summary = translate(
      isExclude
        ? 'session_workbench.filter.chip.selected_exclude'
        : 'session_workbench.filter.chip.selected_include',
      { count: items.length },
    );
    return `${columnLabel}: ${summary}`;
  }
  const opLabel = buildSessionColumnFilterOperators(translate)
    .find((option) => option.value === condition.op)?.label || condition.op;
  if (isNoValueSessionFilterOp(condition.op)) {
    return `${columnLabel}: ${opLabel}`;
  }
  if (isBetweenSessionFilterOp(condition.op)) {
    return `${columnLabel}: ${opLabel} ${truncateChipText(text(condition.value), 16)} ~ ${truncateChipText(text(condition.value2), 16)}`;
  }
  return `${columnLabel}: ${opLabel} ${truncateChipText(text(condition.value))}`;
};
