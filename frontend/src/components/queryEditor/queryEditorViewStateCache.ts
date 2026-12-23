// Bounded per-tab Monaco viewState memory kept in a leaf module with zero
// store imports so both tab cleanup and query editor lifecycle can share it
// without introducing circular dependencies.

const MAX_NOTED_VIEW_STATES = 64;
const notedViewStates = new Map<string, unknown>();

export const noteQueryEditorViewState = (tabId: string, state: unknown): void => {
  const id = String(tabId || '').trim();
  if (!id || state == null) return;
  if (notedViewStates.has(id)) {
    notedViewStates.delete(id);
  }
  notedViewStates.set(id, state);
  while (notedViewStates.size > MAX_NOTED_VIEW_STATES) {
    const oldestKey = notedViewStates.keys().next().value;
    if (oldestKey === undefined) break;
    notedViewStates.delete(oldestKey);
  }
};

export const peekNotedQueryEditorViewState = (tabId: string): unknown => {
  const id = String(tabId || '').trim();
  return id ? notedViewStates.get(id) : undefined;
};

export const takeNotedQueryEditorViewState = (tabId: string): unknown => {
  const id = String(tabId || '').trim();
  if (!id) return undefined;
  const noted = notedViewStates.get(id);
  notedViewStates.delete(id);
  return noted;
};

export const clearNotedQueryEditorViewState = (tabId: string): void => {
  const id = String(tabId || '').trim();
  if (!id) return;
  notedViewStates.delete(id);
};

export const getNotedQueryEditorViewStateCountForTests = (): number => notedViewStates.size;
