import type { TabData } from '../types';
import { clearQueryTabDraft } from '../utils/sqlFileTabDrafts';
import { clearQueryEditorResultSession } from '../utils/queryEditorResultSessionCache';
import { clearQueryEditorTabSplitRatio } from '../utils/queryEditorSplitLayout';
import { clearLocatorMetaCacheByConnection } from '../utils/queryLocatorMetaCache';
import { clearViewerFilterSnapshot } from '../components/dataViewer/dataViewerFilterSnapshots';
import { clearNotedQueryEditorViewState } from '../components/queryEditor/queryEditorViewStateCache';
import { setQueryEditorPendingResultChanges } from '../components/queryEditor/queryEditorPendingResultChanges';
import { setQueryEditorTabExecutionAppearance } from '../components/queryEditor/queryEditorTabExecutionState';
import { clearAIEditorSelection } from '../components/ai/aiEditorSelectionContext';
import { invalidateQueryEditorSessionMetadata } from '../components/queryEditor/metadata/queryEditorSessionMetadataStore';
import { invalidateQueryEditorMetadataCaches } from '../components/queryEditor/queryEditorMetadataCaches';
import { invalidateQueryEditorHoverDdlCacheForConnection } from '../components/queryEditor/queryEditorHoverDdl';
import { invalidateSharedLazyTablesCache } from '../components/queryEditor/queryEditorLazyTablesCache';
import { clearDatabaseServerVersion } from '../components/queryEditor/queryEditorServerVersion';

// Release all module-level caches associated with closed tabs so repeated
// open/close workflows cannot leak view states, filter snapshots, selections,
// or cached result sets.
export const cleanupClosedTabCaches = (
  closedTabs: readonly Pick<TabData, 'id' | 'type'>[],
): void => {
  for (const tab of closedTabs) {
    if (!tab?.id) continue;
    clearViewerFilterSnapshot(tab.id);
    clearAIEditorSelection(tab.id);
    if (tab.type === 'query') {
      clearQueryTabDraft(tab.id);
      clearQueryEditorResultSession(tab.id);
      clearNotedQueryEditorViewState(tab.id);
      clearQueryEditorTabSplitRatio(tab.id);
      setQueryEditorPendingResultChanges(tab.id, false);
      setQueryEditorTabExecutionAppearance(tab.id, 'idle');
    }
  }
};

// Release connection-scoped frontend metadata caches once all tabs belonging to
// a closed/disconnected connection have been closed.
export const cleanupClosedConnectionCaches = (
  connectionId: string,
  remainingTabs: readonly Pick<TabData, 'connectionId'>[],
): void => {
  const normalizedId = String(connectionId || '').trim();
  if (!normalizedId) return;
  const stillReferenced = remainingTabs.some(
    (tab) => String(tab.connectionId || '').trim() === normalizedId,
  );
  if (stillReferenced) return;
  invalidateQueryEditorSessionMetadata(normalizedId);
  invalidateQueryEditorMetadataCaches(normalizedId);
  invalidateQueryEditorHoverDdlCacheForConnection(normalizedId);
  invalidateSharedLazyTablesCache(normalizedId);
  clearLocatorMetaCacheByConnection(normalizedId);
  clearDatabaseServerVersion(normalizedId);
};
