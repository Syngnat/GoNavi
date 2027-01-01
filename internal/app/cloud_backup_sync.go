package app

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/appdata"
	"GoNavi-Wails/internal/cloudbackup"
	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/logger"
)

func (a *App) buildCloudBackupPayload(config CloudBackupConfig) ([]byte, error) {
	selected := make(map[string]struct{}, len(config.BackupCategories))
	for _, category := range normalizeCloudBackupCategories(config.BackupCategories) {
		selected[category] = struct{}{}
	}
	if len(selected) == 0 {
		return nil, errors.New("select at least one cloud backup category")
	}
	var connections connectionPackagePayload
	var connectionSidebarLayout *connection.ConnectionSidebarLayout
	var files []cloudBackupFile
	buildSnapshot := func(repo *savedConnectionRepository) error {
		if _, ok := selected[CloudBackupCategoryConnections]; ok {
			var err error
			connections, err = a.buildConnectionPackagePayloadUnlocked(repo, nil, nil)
			if err != nil {
				return err
			}
			layout, err := a.connectionSidebarLayoutRepository().loadUnlocked()
			if err != nil {
				return err
			}
			if layout.Initialized {
				connectionSidebarLayout = &layout
			}
		}
		var err error
		files, err = a.collectCloudBackupFiles(selected)
		return err
	}

	var err error
	if cloudBackupSelectionTouchesSavedConnectionState(selected) {
		repo := a.savedConnectionRepository()
		err = repo.withWriteLock(func() error {
			return buildSnapshot(repo)
		})
	} else {
		err = buildSnapshot(nil)
	}
	if err != nil {
		return nil, err
	}
	payload := cloudBackupPayload{
		SchemaVersion:           cloudBackupPayloadSchemaVersion,
		CreatedAt:               time.Now().UTC().Format(time.RFC3339),
		Connections:             connections,
		ConnectionSidebarLayout: connectionSidebarLayout,
		Files:                   files,
	}
	return json.Marshal(payload)
}

func cloudBackupSelectionTouchesSavedConnectionState(selected map[string]struct{}) bool {
	if _, ok := selected[CloudBackupCategoryConnections]; ok {
		return true
	}
	_, ok := selected[CloudBackupCategoryDailySecrets]
	return ok
}

func (a *App) collectCloudBackupFiles(selected map[string]struct{}) ([]cloudBackupFile, error) {
	root := strings.TrimSpace(a.configDir)
	if root == "" {
		root = resolveAppConfigDir()
	}
	paths := []string{"ai_config.json", "global_proxy.json", "daily_secrets.json", "saved_queries.json", "update_channel.json"}
	files := make([]cloudBackupFile, 0, len(paths))
	var total int64
	for _, name := range paths {
		category, categoryErr := cloudBackupRestoreCategoryForFile(name)
		if categoryErr != nil {
			return nil, categoryErr
		}
		if _, ok := selected[category]; !ok {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, err
		}
		total += int64(len(data))
		if total > cloudBackupMaxFileBytes {
			return nil, errors.New("cloud backup files exceed size limit")
		}
		files = append(files, cloudBackupFile{Path: name, Data: data})
	}
	if _, ok := selected[CloudBackupCategorySavedQueries]; !ok {
		return files, nil
	}
	savedQueryDir, err := appdata.ResolveSavedQueryDirectory(root)
	if err != nil {
		return nil, err
	}
	if err := filepath.WalkDir(savedQueryDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil || entry == nil || entry.IsDir() {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return readErr
		}
		total += int64(len(data))
		if total > cloudBackupMaxFileBytes {
			return errors.New("cloud backup files exceed size limit")
		}
		relative, relErr := filepath.Rel(savedQueryDir, path)
		if relErr != nil {
			return relErr
		}
		files = append(files, cloudBackupFile{Path: filepath.ToSlash(filepath.Join("saved_queries", relative)), Data: data})
		return nil
	}); err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	return files, nil
}

func cloudBackupRemoteConfigFromApp(config CloudBackupConfig) cloudbackup.RemoteConfig {
	remoteConfig := cloudbackup.RemoteConfig{
		Provider:          config.Provider,
		AllowInsecureHTTP: config.AllowInsecureHTTP,
	}
	if config.Provider == CloudBackupProviderS3 {
		remoteConfig.Endpoint = config.S3Endpoint
		remoteConfig.Bucket = config.S3Bucket
		remoteConfig.Region = config.S3Region
		remoteConfig.ObjectKey = config.S3ObjectKey
		remoteConfig.AddressingStyle = config.S3AddressingStyle
	} else {
		remoteConfig.Endpoint = config.WebDAVEndpoint
		remoteConfig.ObjectKey = config.WebDAVFilePath
	}
	return remoteConfig
}

var (
	sharedDirectCloudBackupTransportMu   sync.Mutex
	sharedDirectCloudBackupTransportInst *http.Transport
)

func sharedDirectCloudBackupTransport() *http.Transport {
	sharedDirectCloudBackupTransportMu.Lock()
	defer sharedDirectCloudBackupTransportMu.Unlock()
	if sharedDirectCloudBackupTransportInst != nil {
		return sharedDirectCloudBackupTransportInst
	}
	var transport *http.Transport
	if base, ok := http.DefaultTransport.(*http.Transport); ok && base != nil {
		transport = base.Clone()
	} else {
		transport = &http.Transport{}
	}
	transport.Proxy = nil
	transport.MaxIdleConns = 16
	transport.MaxIdleConnsPerHost = 4
	transport.IdleConnTimeout = 90 * time.Second
	transport.ForceAttemptHTTP2 = true
	transport.DialContext = (&net.Dialer{
		Timeout:   15 * time.Second,
		KeepAlive: 30 * time.Second,
	}).DialContext
	transport.TLSHandshakeTimeout = 15 * time.Second
	transport.ResponseHeaderTimeout = 45 * time.Second
	sharedDirectCloudBackupTransportInst = transport
	return sharedDirectCloudBackupTransportInst
}

func closeSharedDirectCloudBackupTransport() {
	sharedDirectCloudBackupTransportMu.Lock()
	transport := sharedDirectCloudBackupTransportInst
	sharedDirectCloudBackupTransportMu.Unlock()
	if transport != nil {
		transport.CloseIdleConnections()
	}
}

func newCloudBackupHTTPClient(proxyMode string, timeout time.Duration) (*http.Client, func()) {
	if timeout <= 0 {
		timeout = 120 * time.Second
	}
	if strings.EqualFold(strings.TrimSpace(proxyMode), CloudBackupProxyModeGlobal) {
		client := newHTTPClientWithGlobalProxy(timeout)
		return client, func() {
			if client != nil {
				client.CloseIdleConnections()
			}
		}
	}
	// Reuse pooled keep-alive transport in direct mode so repeated Test / Check /
	// Sync / Restore requests avoid cold TCP + TLS handshakes.
	client := &http.Client{
		Timeout:   timeout,
		Transport: sharedDirectCloudBackupTransport(),
	}
	return client, func() {}
}

func (a *App) cloudBackupRemote(config CloudBackupConfig, secrets cloudBackupSecrets) (cloudbackup.Remote, func(), error) {
	remoteConfig := cloudBackupRemoteConfigFromApp(config)
	credentials := cloudbackup.Credentials{}
	if config.Provider == CloudBackupProviderS3 {
		credentials.AccessKey = secrets.S3AccessKey
		credentials.SecretKey = secrets.S3SecretKey
	} else {
		credentials.Username = secrets.WebDAVUsername
		credentials.Password = secrets.WebDAVPassword
	}
	httpClient, cleanup := newCloudBackupHTTPClient(config.ProxyMode, 120*time.Second)
	remote, err := cloudbackup.NewRemote(remoteConfig, credentials, httpClient)
	if err != nil {
		cleanup()
		return nil, func() {}, err
	}
	return remote, cleanup, nil
}

func (a *App) CloudBackupSyncNow() (CloudBackupStatus, error) {
	ctx, done, err := a.beginCloudBackupOperation()
	if err != nil {
		return CloudBackupStatus{}, err
	}
	defer done()
	return a.cloudBackupSyncWithOptions(ctx, cloudBackupSyncOptions{
		primeSnapshotCache: true,
		bidirectionalPull:  true,
	})
}

func (a *App) acquireCloudBackupSyncLock(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if a.cloudBackupSyncMu.TryLock() {
		return nil
	}
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			if a.cloudBackupSyncMu.TryLock() {
				return nil
			}
		}
	}
}

func (a *App) cloudBackupSync(parent context.Context) (CloudBackupStatus, error) {
	return a.cloudBackupSyncWithOptions(parent, cloudBackupSyncOptions{})
}

func (a *App) cloudBackupSyncWithOptions(parent context.Context, opts cloudBackupSyncOptions) (CloudBackupStatus, error) {
	if parent == nil {
		parent = context.Background()
	}
	if err := a.acquireCloudBackupSyncLock(parent); err != nil {
		return CloudBackupStatus{}, err
	}
	defer a.cloudBackupSyncMu.Unlock()
	_, dirtyRevision := a.cloudBackupDirtyState()
	config, err := a.loadCloudBackupConfig()
	if err != nil {
		return CloudBackupStatus{}, err
	}
	secrets, err := a.loadCloudBackupProviderSecrets(config.Provider)
	if err != nil {
		return CloudBackupStatus{}, err
	}
	dirty, _ := a.cloudBackupDirtyState()
	status := a.cloudBackupStatusFromConfig(config, dirty)
	if !config.Enabled {
		return status, errors.New("cloud backup is disabled")
	}
	remote, closeRemote, err := a.cloudBackupRemote(config, secrets)
	if err != nil {
		return a.recordCloudBackupFailure(config, err)
	}
	defer closeRemote()

	ctx, cancel := context.WithTimeout(parent, 120*time.Second)
	defer cancel()

	var pulled cloudBackupBidirectionalSummary
	if opts.bidirectionalPull {
		remotePayload, hasRemote, fetchErr := a.fetchCloudBackupPayloadForSync(ctx, remote, config, secrets)
		if fetchErr != nil {
			logger.Error(fetchErr, "云端双向同步失败：场景=立即同步 | 操作=拉取远端备份 | 结果=失败 | 失败阶段=读取并解密远端快照 | 初步判断=远端不可达、权限不足或加密密码不匹配 | 建议=检查网络通道与加密密码后重试，本次未覆盖远端备份 | 服务=%s", config.Provider)
			return a.recordCloudBackupFailure(config, fetchErr)
		}
		if hasRemote {
			var mergeErr error
			pulled, mergeErr = a.mergeMissingCloudBackupPayload(config, remotePayload)
			if mergeErr != nil {
				logger.Error(mergeErr, "云端双向同步失败：场景=立即同步 | 操作=本地优先合并缺失项 | 结果=失败 | 失败阶段=合并远端独有项到本地 | 初步判断=本地存储读写失败或远端快照结构异常 | 建议=检查本地配置目录权限后重试，本次未覆盖远端备份 | 服务=%s", config.Provider)
				return a.recordCloudBackupFailure(config, mergeErr)
			}
			if pulled.pulledConnections > 0 {
				a.notifySavedConnectionsChanged()
			}
		}
	}

	payload, err := a.buildCloudBackupPayload(config)
	if err != nil {
		if pulled.hasPulled() {
			a.markCloudBackupDirty()
		}
		return a.recordCloudBackupFailure(config, err)
	}
	defer clear(payload)
	envelope, err := cloudbackup.Encrypt(payload, secrets.EncryptionPassword)
	if err != nil {
		if pulled.hasPulled() {
			a.markCloudBackupDirty()
		}
		return a.recordCloudBackupFailure(config, err)
	}
	metadata, err := remote.Put(ctx, envelope)
	if err != nil {
		if pulled.hasPulled() {
			a.markCloudBackupDirty()
		}
		logger.Error(err, "云端备份上传失败：场景=云端同步 | 操作=上传加密快照 | 结果=失败 | 失败阶段=写入远端对象 | 初步判断=网络中断或远端写入被拒绝 | 建议=检查远端目录写权限与网络连接后重试 | 服务=%s", config.Provider)
		return a.recordCloudBackupFailure(config, err)
	}
	a.clearCloudBackupPreviewCache()
	if opts.primeSnapshotCache {
		a.storeCloudBackupRemoteSnapshotCache(config, secrets.EncryptionPassword, metadata, envelope)
	} else {
		a.clearCloudBackupRemoteSnapshotCache()
	}
	stateUpdated := false
	updatedConfig, stateErr := a.updateCloudBackupState(func(current *CloudBackupConfig) error {
		if !cloudBackupDestinationMatches(*current, config) {
			return nil
		}
		current.setCloudBackupSyncSuccess(config.Provider, metadata)
		stateUpdated = true
		return nil
	})
	if stateErr != nil {
		return CloudBackupStatus{}, stateErr
	}
	if stateUpdated {
		a.clearCloudBackupDirty(dirtyRevision)
	}
	dirty, _ = a.cloudBackupDirtyState()
	result := a.cloudBackupStatusFromConfig(updatedConfig, dirty)
	result.PulledConnections = pulled.pulledConnections
	result.PulledQueries = pulled.pulledQueries
	result.PulledFiles = pulled.pulledFiles
	result.RestartRequired = pulled.restartRequired
	if opts.bidirectionalPull {
		logger.Infof("云端双向同步完成：场景=立即同步 | 操作=本地优先上传并补全缺失项 | 结果=成功 | 服务=%s 补全连接=%d 补全查询=%d 补全配置文件=%d 需重启=%v", config.Provider, pulled.pulledConnections, pulled.pulledQueries, pulled.pulledFiles, pulled.restartRequired)
	}
	return result, nil
}

func (a *App) recordCloudBackupFailure(config CloudBackupConfig, syncErr error) (CloudBackupStatus, error) {
	if updatedConfig, err := a.updateCloudBackupState(func(current *CloudBackupConfig) error {
		if cloudBackupDestinationMatches(*current, config) {
			current.setCloudBackupSyncFailure(config.Provider, syncErr)
		}
		return nil
	}); err == nil {
		config = updatedConfig
	}
	dirty, _ := a.cloudBackupDirtyState()
	return a.cloudBackupStatusFromConfig(config, dirty), syncErr
}

func (a *App) CloudBackupGetStatus() (CloudBackupStatus, error) {
	config, err := a.CloudBackupGetConfig()
	if err != nil {
		return CloudBackupStatus{}, err
	}
	dirty, _ := a.cloudBackupDirtyState()
	return a.cloudBackupStatusFromConfig(config, dirty), nil
}

func (a *App) cloudBackupStatusFromConfig(config CloudBackupConfig, dirty bool) CloudBackupStatus {
	endpoint := config.WebDAVEndpoint
	lastSyncAt, lastSyncSuccess, lastSyncError := config.WebDAVLastSyncAt, config.WebDAVLastSyncSuccess, config.WebDAVLastSyncError
	remoteAvailable, remoteUpdatedAt := config.WebDAVRemoteAvailable, config.WebDAVRemoteUpdatedAt
	if config.Provider == CloudBackupProviderS3 {
		endpoint = config.S3Endpoint
		lastSyncAt, lastSyncSuccess, lastSyncError = config.S3LastSyncAt, config.S3LastSyncSuccess, config.S3LastSyncError
		remoteAvailable, remoteUpdatedAt = config.S3RemoteAvailable, config.S3RemoteUpdatedAt
	}
	return CloudBackupStatus{Configured: strings.TrimSpace(endpoint) != "", Enabled: config.Enabled, Provider: config.Provider, LastSyncAt: lastSyncAt, LastSyncSuccess: lastSyncSuccess, LastSyncError: lastSyncError, RemoteAvailable: remoteAvailable, RemoteUpdatedAt: remoteUpdatedAt, Dirty: dirty}
}

func cloudBackupDestinationMatches(current, operation CloudBackupConfig) bool {
	if operation.Provider == CloudBackupProviderS3 {
		return current.S3Endpoint == operation.S3Endpoint && current.S3Bucket == operation.S3Bucket && current.S3Region == operation.S3Region && current.S3ObjectKey == operation.S3ObjectKey
	}
	return current.WebDAVEndpoint == operation.WebDAVEndpoint && current.WebDAVFilePath == operation.WebDAVFilePath
}

func (config *CloudBackupConfig) setCloudBackupSyncSuccess(provider string, metadata cloudbackup.ObjectMetadata) {
	now := time.Now().UTC().Format(time.RFC3339)
	if provider == CloudBackupProviderS3 {
		config.S3LastSyncAt, config.S3LastSyncSuccess, config.S3LastSyncError = now, true, ""
		config.S3RemoteAvailable, config.S3RemoteUpdatedAt = true, metadata.LastModified
		return
	}
	config.WebDAVLastSyncAt, config.WebDAVLastSyncSuccess, config.WebDAVLastSyncError = now, true, ""
	config.WebDAVRemoteAvailable, config.WebDAVRemoteUpdatedAt = true, metadata.LastModified
}

func (config *CloudBackupConfig) setCloudBackupSyncFailure(provider string, syncErr error) {
	now := time.Now().UTC().Format(time.RFC3339)
	if provider == CloudBackupProviderS3 {
		config.S3LastSyncAt, config.S3LastSyncSuccess, config.S3LastSyncError = now, false, syncErr.Error()
		return
	}
	config.WebDAVLastSyncAt, config.WebDAVLastSyncSuccess, config.WebDAVLastSyncError = now, false, syncErr.Error()
}

func (config *CloudBackupConfig) setCloudBackupRemoteAvailability(provider string, available bool, updatedAt string) {
	if provider == CloudBackupProviderS3 {
		config.S3RemoteAvailable, config.S3RemoteUpdatedAt = available, updatedAt
		return
	}
	config.WebDAVRemoteAvailable, config.WebDAVRemoteUpdatedAt = available, updatedAt
}

func (a *App) recordCloudBackupRemoteAvailability(operation CloudBackupConfig, available bool, updatedAt string) {
	_, _ = a.updateCloudBackupState(func(current *CloudBackupConfig) error {
		if cloudBackupDestinationMatches(*current, operation) {
			current.setCloudBackupRemoteAvailability(operation.Provider, available, updatedAt)
		}
		return nil
	})
}
