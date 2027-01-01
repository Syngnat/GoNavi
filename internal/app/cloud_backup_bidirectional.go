package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"GoNavi-Wails/internal/cloudbackup"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/dailysecret"
)

type cloudBackupSyncOptions struct {
	primeSnapshotCache bool
	bidirectionalPull  bool
}

type cloudBackupBidirectionalSummary struct {
	pulledConnections int
	pulledQueries     int
	pulledFiles       int
	restartRequired   bool
}

func (s cloudBackupBidirectionalSummary) hasPulled() bool {
	return s.pulledConnections > 0 || s.pulledQueries > 0 || s.pulledFiles > 0
}

type cloudBackupMergePlan struct {
	syncConnections   bool
	savedQueryFiles   []cloudBackupFile
	singletonFiles    []cloudBackupFile
	remoteSecrets     *dailysecret.File
	savedQueryPayload connection.SavedQueryImportPayload
}

func (a *App) fetchCloudBackupPayloadForSync(
	ctx context.Context,
	remote cloudbackup.Remote,
	config CloudBackupConfig,
	secrets cloudBackupSecrets,
) (cloudBackupPayload, bool, error) {
	cached, hasCached := a.loadCloudBackupRemoteSnapshotCache(config, secrets.EncryptionPassword)
	var (
		envelope []byte
		err      error
	)
	if hasCached && (cached.etag != "" || cached.lastModified != "") {
		if conditionalRemote, ok := remote.(cloudbackup.ConditionalGetter); ok {
			envelope, _, err = conditionalRemote.GetIfChanged(ctx, cached.etag, cached.lastModified)
			if errors.Is(err, cloudbackup.ErrRemoteNotModified) {
				payload, decodeErr := decodeCloudBackupPayloadEnvelope(cached.envelope, secrets.EncryptionPassword)
				if decodeErr != nil {
					return cloudBackupPayload{}, false, fmt.Errorf("decode cached cloud backup payload: %w", decodeErr)
				}
				return payload, true, nil
			}
		} else {
			envelope, _, err = remote.Get(ctx)
		}
	} else {
		envelope, _, err = remote.Get(ctx)
	}
	if err != nil {
		if errors.Is(err, cloudbackup.ErrRemoteObjectNotFound) {
			a.clearCloudBackupRemoteSnapshotCache()
			return cloudBackupPayload{}, false, nil
		}
		return cloudBackupPayload{}, false, fmt.Errorf("fetch remote cloud backup before sync: %w", err)
	}
	if len(envelope) == 0 {
		return cloudBackupPayload{}, false, nil
	}
	payload, err := decodeCloudBackupPayloadEnvelope(envelope, secrets.EncryptionPassword)
	if err != nil {
		return cloudBackupPayload{}, false, fmt.Errorf("decrypt remote cloud backup before sync: %w", err)
	}
	return payload, true, nil
}

func prepareCloudBackupMergePlan(
	config CloudBackupConfig,
	remotePayload cloudBackupPayload,
) (cloudBackupMergePlan, error) {
	selected := make(map[string]struct{}, len(config.BackupCategories))
	for _, category := range normalizeCloudBackupCategories(config.BackupCategories) {
		selected[category] = struct{}{}
	}
	if len(selected) == 0 {
		return cloudBackupMergePlan{}, nil
	}

	_, syncConnections := selected[CloudBackupCategoryConnections]
	plan := cloudBackupMergePlan{syncConnections: syncConnections}
	for _, file := range remotePayload.Files {
		category, err := cloudBackupRestoreCategoryForFile(file.Path)
		if err != nil {
			return cloudBackupMergePlan{}, err
		}
		if _, ok := selected[category]; !ok {
			continue
		}
		switch category {
		case CloudBackupCategorySavedQueries:
			plan.savedQueryFiles = append(plan.savedQueryFiles, file)
		case CloudBackupCategoryDailySecrets:
			if plan.remoteSecrets != nil {
				return cloudBackupMergePlan{}, fmt.Errorf("duplicate backup file: %s", file.Path)
			}
			var parsed dailysecret.File
			if err := json.Unmarshal(file.Data, &parsed); err != nil {
				return cloudBackupMergePlan{}, fmt.Errorf("decode remote daily secrets: %w", err)
			}
			plan.remoteSecrets = &parsed
		default:
			plan.singletonFiles = append(plan.singletonFiles, file)
		}
	}

	if len(plan.savedQueryFiles) > 0 {
		savedQueryPayload, err := buildCloudBackupSavedQueryImportPayload(plan.savedQueryFiles)
		if err != nil {
			return cloudBackupMergePlan{}, err
		}
		for _, item := range remotePayload.Connections.Connections {
			savedQueryPayload.LegacyConnections = append(
				savedQueryPayload.LegacyConnections,
				newSavedConnectionInputFromPackageItem(item),
			)
		}
		plan.savedQueryPayload = savedQueryPayload
	}
	return plan, nil
}

func (a *App) mergeMissingCloudBackupPayload(
	config CloudBackupConfig,
	remotePayload cloudBackupPayload,
) (cloudBackupBidirectionalSummary, error) {
	plan, err := prepareCloudBackupMergePlan(config, remotePayload)
	if err != nil {
		return cloudBackupBidirectionalSummary{}, err
	}
	if !plan.syncConnections && len(plan.singletonFiles) == 0 && plan.remoteSecrets == nil && len(plan.savedQueryFiles) == 0 {
		return cloudBackupBidirectionalSummary{}, nil
	}

	repo := a.savedConnectionRepository()
	touchesSavedConnections := plan.syncConnections || plan.remoteSecrets != nil
	var summary cloudBackupBidirectionalSummary
	runMerge := func() error {
		var mergeErr error
		summary, mergeErr = a.applyCloudBackupMergePlanUnlocked(repo, remotePayload, plan, touchesSavedConnections)
		return mergeErr
	}
	if touchesSavedConnections {
		err = repo.withWriteLock(runMerge)
	} else {
		err = runMerge()
	}
	if err != nil {
		return cloudBackupBidirectionalSummary{}, err
	}
	return summary, nil
}

func (a *App) applyCloudBackupMergePlanUnlocked(
	repo *savedConnectionRepository,
	remotePayload cloudBackupPayload,
	plan cloudBackupMergePlan,
	touchesSavedConnections bool,
) (cloudBackupBidirectionalSummary, error) {
	var (
		connectionSnapshot cloudBackupConnectionFilesSnapshot
		capturedSnapshot   bool
	)
	if touchesSavedConnections {
		var snapErr error
		connectionSnapshot, snapErr = captureCloudBackupConnectionFilesSnapshotUnlocked(repo)
		if snapErr != nil {
			return cloudBackupBidirectionalSummary{}, snapErr
		}
		capturedSnapshot = true
	}

	rollbackFiles := func() error { return nil }
	// Roll back in strict LIFO order: undo file writes first, then restore the
	// pre-sync connection & daily_secrets snapshot so an earlier daily_secrets
	// mutation from connection import is never written back by rollbackFiles.
	rollbackAll := func() error {
		rollbackErr := rollbackFiles()
		if capturedSnapshot {
			rollbackErr = errors.Join(rollbackErr, connectionSnapshot.restoreUnlocked(repo))
			invalidateSavedConnectionSnapshotCache(repo.configDir)
			invalidateConnectionSidebarLayoutCache(repo.configDir)
		}
		return rollbackErr
	}
	wrapRollback := func(action string, cause error) error {
		if rbErr := rollbackAll(); rbErr != nil {
			return fmt.Errorf("%s failed: %w (rollback failed: %v)", action, cause, rbErr)
		}
		return cause
	}

	var (
		summary   cloudBackupBidirectionalSummary
		pulledIDs map[string]struct{}
	)
	if plan.syncConnections {
		layoutRepo := a.connectionSidebarLayoutRepository()
		pulledCount, addedIDs, err := a.pullMissingConnectionsUnlocked(repo, layoutRepo, remotePayload)
		if err != nil {
			return cloudBackupBidirectionalSummary{}, wrapRollback("pull missing connections", err)
		}
		summary.pulledConnections = pulledCount
		pulledIDs = addedIDs
	}

	filesToWrite, dailySecretsChanged, err := a.collectMissingCloudBackupFilesUnlocked(repo, plan, pulledIDs)
	if err != nil {
		return cloudBackupBidirectionalSummary{}, wrapRollback("prepare missing cloud backup files", err)
	}
	if len(filesToWrite) > 0 {
		var writeErr error
		rollbackFiles, writeErr = a.restoreCloudBackupFilesUnlocked(filesToWrite)
		if writeErr != nil {
			return cloudBackupBidirectionalSummary{}, wrapRollback("write missing cloud backup files", writeErr)
		}
		summary.pulledFiles = len(filesToWrite)
		if cloudBackupRestoreRequiresRestart(filesToWrite) {
			summary.restartRequired = true
		}
		if dailySecretsChanged {
			invalidateSavedConnectionSnapshotCache(repo.configDir)
		}
	}

	if len(plan.savedQueryFiles) > 0 {
		currentConnections, listErr := repo.List()
		if listErr != nil {
			return cloudBackupBidirectionalSummary{}, wrapRollback("list connections for saved query merge", listErr)
		}
		addedQueries, importErr := a.savedQueryRepository().ImportMissing(plan.savedQueryPayload, currentConnections)
		if importErr != nil {
			return cloudBackupBidirectionalSummary{}, wrapRollback("merge missing saved queries", importErr)
		}
		summary.pulledQueries = addedQueries
	}
	return summary, nil
}

func (a *App) collectMissingCloudBackupFilesUnlocked(
	repo *savedConnectionRepository,
	plan cloudBackupMergePlan,
	pulledConnectionIDs map[string]struct{},
) ([]cloudBackupFile, bool, error) {
	root := strings.TrimSpace(a.configDir)
	if root == "" {
		root = resolveAppConfigDir()
	}
	filesToWrite := make([]cloudBackupFile, 0, len(plan.singletonFiles)+1)
	for _, file := range plan.singletonFiles {
		clean := filepath.Clean(filepath.FromSlash(file.Path))
		target := filepath.Join(root, clean)
		if _, statErr := os.Stat(target); statErr == nil {
			continue
		} else if !os.IsNotExist(statErr) {
			return nil, false, fmt.Errorf("stat local config %s: %w", file.Path, statErr)
		}
		filesToWrite = append(filesToWrite, file)
	}

	if plan.remoteSecrets == nil {
		return filesToWrite, false, nil
	}
	localSecrets, err := repo.dailySecrets().Load()
	if err != nil {
		return nil, false, fmt.Errorf("load local daily secrets: %w", err)
	}
	mergedSecrets, changed := mergeMissingDailySecrets(localSecrets, *plan.remoteSecrets, pulledConnectionIDs)
	if !changed {
		return filesToWrite, false, nil
	}
	encoded, err := json.MarshalIndent(mergedSecrets, "", "  ")
	if err != nil {
		return nil, false, fmt.Errorf("encode merged daily secrets: %w", err)
	}
	filesToWrite = append(filesToWrite, cloudBackupFile{Path: "daily_secrets.json", Data: encoded})
	return filesToWrite, true, nil
}

func (a *App) pullMissingConnectionsUnlocked(
	repo *savedConnectionRepository,
	layoutRepo *connectionSidebarLayoutRepository,
	remotePayload cloudBackupPayload,
) (int, map[string]struct{}, error) {
	localConnections, err := repo.load()
	if err != nil {
		return 0, nil, err
	}
	missingInputs, pulledIDs := filterMissingConnectionPackageItems(
		localConnections,
		remotePayload.Connections.Connections,
	)
	if len(missingInputs) > 0 {
		if _, err := a.importSavedConnectionsUnlocked(repo, missingInputs); err != nil {
			return 0, nil, err
		}
	}
	if remotePayload.ConnectionSidebarLayout != nil && remotePayload.ConnectionSidebarLayout.Initialized {
		localLayout, err := layoutRepo.loadUnlocked()
		if err != nil {
			return 0, nil, err
		}
		if mergedInput, shouldUpdate := mergeConnectionSidebarLayoutLocalFirst(
			localLayout,
			remotePayload.ConnectionSidebarLayout,
			pulledIDs,
		); shouldUpdate {
			if _, err := layoutRepo.replaceUnlocked(mergedInput); err != nil {
				return 0, nil, fmt.Errorf("merge connection sidebar layout: %w", err)
			}
		}
	}
	return len(missingInputs), pulledIDs, nil
}

func filterMissingConnectionPackageItems(
	existing []connection.SavedConnectionView,
	remote []connectionPackageItem,
) ([]connection.SavedConnectionInput, map[string]struct{}) {
	localIDs := make(map[string]struct{}, len(existing)+len(remote))
	for _, view := range existing {
		if id := strings.TrimSpace(view.ID); id != "" {
			localIDs[id] = struct{}{}
		}
	}
	missingInputs := make([]connection.SavedConnectionInput, 0)
	pulledIDs := make(map[string]struct{})
	for _, item := range remote {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			id = strings.TrimSpace(item.Config.ID)
		}
		if id == "" {
			continue
		}
		if _, exists := localIDs[id]; exists {
			continue
		}
		localIDs[id] = struct{}{}
		pulledIDs[id] = struct{}{}
		missingInputs = append(missingInputs, newSavedConnectionInputFromPackageItem(item))
	}
	return missingInputs, pulledIDs
}

func mergeConnectionSidebarLayoutLocalFirst(
	local connection.ConnectionSidebarLayout,
	remote *connection.ConnectionSidebarLayout,
	pulledIDs map[string]struct{},
) (connection.ConnectionSidebarLayoutInput, bool) {
	if remote == nil || !remote.Initialized {
		return connection.ConnectionSidebarLayoutInput{}, false
	}
	if !local.Initialized {
		return connection.ConnectionSidebarLayoutInput{
			ConnectionTags:         deepCloneConnectionSidebarLayout(remote).ConnectionTags,
			SidebarRootOrder:       slices.Clone(remote.SidebarRootOrder),
			RootSortMode:           remote.RootSortMode,
			RootConnectionSortMode: remote.RootConnectionSortMode,
		}, true
	}
	if len(pulledIDs) == 0 {
		return connection.ConnectionSidebarLayoutInput{}, false
	}

	tags, tagIndexByID := cloneSidebarTagsWithIndex(local.ConnectionTags, len(remote.ConnectionTags))
	rootOrder := slices.Clone(local.SidebarRootOrder)
	remoteTagByID, remoteOwnerByConnID := indexRemoteSidebarTags(remote.ConnectionTags, pulledIDs)

	var ensureTag func(tagID string, visiting map[string]struct{}) bool
	ensureTag = func(tagID string, visiting map[string]struct{}) bool {
		if _, exists := tagIndexByID[tagID]; exists {
			return true
		}
		remoteTag, exists := remoteTagByID[tagID]
		if !exists {
			return false
		}
		if _, seen := visiting[tagID]; seen {
			return false
		}
		visiting[tagID] = struct{}{}
		parentID := remoteTag.ParentTagID
		if parentID != "" && parentID != tagID {
			if !ensureTag(parentID, visiting) {
				parentID = ""
			}
		} else {
			parentID = ""
		}
		delete(visiting, tagID)

		created := connection.ConnectionTag{
			ID:                 tagID,
			Name:               remoteTag.Name,
			CreatedAt:          remoteTag.CreatedAt,
			ParentTagID:        parentID,
			ConnectionIDs:      []string{},
			ChildOrder:         []string{},
			SortMode:           remoteTag.SortMode,
			ConnectionSortMode: remoteTag.ConnectionSortMode,
		}
		tagIndexByID[tagID] = len(tags)
		tags = append(tags, created)
		tagToken := buildConnectionSidebarTagToken(tagID)
		if parentID != "" {
			if parentIdx, ok := tagIndexByID[parentID]; ok && !slices.Contains(tags[parentIdx].ChildOrder, tagToken) {
				tags[parentIdx].ChildOrder = append(tags[parentIdx].ChildOrder, tagToken)
			}
		} else if !slices.Contains(rootOrder, tagToken) {
			rootOrder = append(rootOrder, tagToken)
		}
		return true
	}

	for _, cid := range orderPulledSidebarConnections(remote, pulledIDs) {
		ownerID := remoteOwnerByConnID[cid]
		hostToken := buildConnectionSidebarHostToken(cid)
		if ownerID != "" && ensureTag(ownerID, make(map[string]struct{}, 4)) {
			ownerIdx := tagIndexByID[ownerID]
			if !slices.Contains(tags[ownerIdx].ConnectionIDs, cid) {
				tags[ownerIdx].ConnectionIDs = append(tags[ownerIdx].ConnectionIDs, cid)
			}
			if !slices.Contains(tags[ownerIdx].ChildOrder, hostToken) {
				tags[ownerIdx].ChildOrder = append(tags[ownerIdx].ChildOrder, hostToken)
			}
			continue
		}
		if !slices.Contains(rootOrder, hostToken) {
			rootOrder = append(rootOrder, hostToken)
		}
	}

	return connection.ConnectionSidebarLayoutInput{
		ConnectionTags:         tags,
		SidebarRootOrder:       rootOrder,
		RootSortMode:           local.RootSortMode,
		RootConnectionSortMode: local.RootConnectionSortMode,
	}, true
}

func cloneSidebarTagsWithIndex(
	localTags []connection.ConnectionTag,
	extraCap int,
) ([]connection.ConnectionTag, map[string]int) {
	tags := make([]connection.ConnectionTag, len(localTags), len(localTags)+extraCap)
	tagIndexByID := make(map[string]int, len(localTags)+extraCap)
	for i, tag := range localTags {
		copied := tag
		copied.ConnectionIDs = slices.Clone(tag.ConnectionIDs)
		copied.ChildOrder = slices.Clone(tag.ChildOrder)
		tags[i] = copied
		tagIndexByID[tag.ID] = i
	}
	return tags, tagIndexByID
}

func indexRemoteSidebarTags(
	remoteTags []connection.ConnectionTag,
	pulledIDs map[string]struct{},
) (map[string]connection.ConnectionTag, map[string]string) {
	remoteTagByID := make(map[string]connection.ConnectionTag, len(remoteTags))
	remoteOwnerByConnID := make(map[string]string, len(pulledIDs))
	for _, tag := range remoteTags {
		tagID := strings.TrimSpace(tag.ID)
		if tagID == "" {
			continue
		}
		tag.ID = tagID
		tag.ParentTagID = strings.TrimSpace(tag.ParentTagID)
		remoteTagByID[tagID] = tag
		for _, rawCID := range tag.ConnectionIDs {
			cid := strings.TrimSpace(rawCID)
			if _, isPulled := pulledIDs[cid]; isPulled {
				if _, mapped := remoteOwnerByConnID[cid]; !mapped {
					remoteOwnerByConnID[cid] = tagID
				}
			}
		}
	}
	return remoteTagByID, remoteOwnerByConnID
}

func orderPulledSidebarConnections(
	remote *connection.ConnectionSidebarLayout,
	pulledIDs map[string]struct{},
) []string {
	ordered := make([]string, 0, len(pulledIDs))
	seen := make(map[string]struct{}, len(pulledIDs))
	addIfPulled := func(rawCID string) {
		cid := strings.TrimSpace(rawCID)
		if _, ok := pulledIDs[cid]; !ok {
			return
		}
		if _, already := seen[cid]; already {
			return
		}
		seen[cid] = struct{}{}
		ordered = append(ordered, cid)
	}
	for _, tag := range remote.ConnectionTags {
		for _, rawCID := range tag.ConnectionIDs {
			addIfPulled(rawCID)
		}
	}
	for _, token := range remote.SidebarRootOrder {
		if kind, cid, ok := parseConnectionSidebarToken(token); ok && kind == "connection" {
			addIfPulled(cid)
		}
	}
	for cid := range pulledIDs {
		addIfPulled(cid)
	}
	return ordered
}

func dailySecretBaseConnectionID(secretKey string) string {
	trimmed := strings.TrimSpace(secretKey)
	if base, _, found := strings.Cut(trimmed, "::profile::"); found {
		return strings.TrimSpace(base)
	}
	return trimmed
}

func mergeMissingDailySecrets(
	local dailysecret.File,
	remote dailysecret.File,
	pulledConnectionIDs map[string]struct{},
) (dailysecret.File, bool) {
	merged := cloneDailySecretFile(local, remote.SchemaVersion)
	changed := false

	// Scope connection secret fallback strictly to connections pulled during this
	// sync so passwordless local connections, deleted profiles, or unselected
	// connection categories never receive stale remote credentials.
	if len(pulledConnectionIDs) > 0 {
		for key, bundle := range remote.Connections {
			if !bundle.HasAny() {
				continue
			}
			baseID := dailySecretBaseConnectionID(key)
			if _, isPulled := pulledConnectionIDs[baseID]; !isPulled {
				continue
			}
			if existing, exists := merged.Connections[key]; exists && existing.HasAny() {
				continue
			}
			if merged.Connections == nil {
				merged.Connections = make(map[string]dailysecret.ConnectionBundle, len(remote.Connections))
			}
			merged.Connections[key] = bundle
			changed = true
		}
	}

	for id, bundle := range remote.AIProviders {
		if !bundle.HasAny() {
			continue
		}
		if existing, exists := merged.AIProviders[id]; exists && existing.HasAny() {
			continue
		}
		if merged.AIProviders == nil {
			merged.AIProviders = make(map[string]dailysecret.ProviderBundle, len(remote.AIProviders))
		}
		merged.AIProviders[id] = cloneProviderBundle(bundle)
		changed = true
	}
	for id, bundle := range remote.MCPServers {
		if !bundle.HasAny() {
			continue
		}
		if existing, exists := merged.MCPServers[id]; exists && existing.HasAny() {
			continue
		}
		if merged.MCPServers == nil {
			merged.MCPServers = make(map[string]dailysecret.MCPServerBundle, len(remote.MCPServers))
		}
		merged.MCPServers[id] = cloneMCPServerBundle(bundle)
		changed = true
	}
	if (merged.GlobalProxy == nil || !merged.GlobalProxy.HasAny()) && remote.GlobalProxy != nil && remote.GlobalProxy.HasAny() {
		copied := *remote.GlobalProxy
		merged.GlobalProxy = &copied
		changed = true
	}
	if (merged.MCPHTTPServer == nil || !merged.MCPHTTPServer.HasAny()) && remote.MCPHTTPServer != nil && remote.MCPHTTPServer.HasAny() {
		copied := *remote.MCPHTTPServer
		merged.MCPHTTPServer = &copied
		changed = true
	}
	return merged, changed
}

func cloneDailySecretFile(local dailysecret.File, fallbackVersion int) dailysecret.File {
	merged := dailysecret.File{SchemaVersion: local.SchemaVersion}
	if merged.SchemaVersion == 0 {
		merged.SchemaVersion = fallbackVersion
	}
	if merged.SchemaVersion == 0 {
		merged.SchemaVersion = 1
	}
	if local.Connections != nil {
		merged.Connections = make(map[string]dailysecret.ConnectionBundle, len(local.Connections))
		maps.Copy(merged.Connections, local.Connections)
	}
	if local.AIProviders != nil {
		merged.AIProviders = make(map[string]dailysecret.ProviderBundle, len(local.AIProviders))
		for id, bundle := range local.AIProviders {
			merged.AIProviders[id] = cloneProviderBundle(bundle)
		}
	}
	if local.MCPServers != nil {
		merged.MCPServers = make(map[string]dailysecret.MCPServerBundle, len(local.MCPServers))
		for id, bundle := range local.MCPServers {
			merged.MCPServers[id] = cloneMCPServerBundle(bundle)
		}
	}
	if local.GlobalProxy != nil {
		copied := *local.GlobalProxy
		merged.GlobalProxy = &copied
	}
	if local.MCPHTTPServer != nil {
		copied := *local.MCPHTTPServer
		merged.MCPHTTPServer = &copied
	}
	return merged
}

func cloneProviderBundle(src dailysecret.ProviderBundle) dailysecret.ProviderBundle {
	out := dailysecret.ProviderBundle{APIKey: src.APIKey}
	if src.SensitiveHeaders != nil {
		out.SensitiveHeaders = make(map[string]string, len(src.SensitiveHeaders))
		maps.Copy(out.SensitiveHeaders, src.SensitiveHeaders)
	}
	if src.CLIEnv != nil {
		out.CLIEnv = make(map[string]string, len(src.CLIEnv))
		maps.Copy(out.CLIEnv, src.CLIEnv)
	}
	return out
}

func cloneMCPServerBundle(src dailysecret.MCPServerBundle) dailysecret.MCPServerBundle {
	out := dailysecret.MCPServerBundle{SecretURL: src.SecretURL}
	if src.Headers != nil {
		out.Headers = make(map[string]string, len(src.Headers))
		maps.Copy(out.Headers, src.Headers)
	}
	if src.SensitiveEnv != nil {
		out.SensitiveEnv = make(map[string]string, len(src.SensitiveEnv))
		maps.Copy(out.SensitiveEnv, src.SensitiveEnv)
	}
	return out
}
