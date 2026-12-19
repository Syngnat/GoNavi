package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/logger"
)

// OpenReusableDatabase opens a single dedicated driver connection intended to be
// owned by one sync worker and reused sequentially across multiple tables.
func OpenReusableDatabase(ctx context.Context, cfg connection.ConnectionConfig, databaseName string) (db.Database, error) {
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
	}
	if dbName := strings.TrimSpace(databaseName); dbName != "" {
		cfg.Database = dbName
	}
	database, err := newSyncDatabase(cfg.Type)
	if err != nil {
		return nil, fmt.Errorf("初始化数据库驱动失败(%s): %w", cfg.Type, err)
	}
	if err := database.Connect(cfg); err != nil {
		_ = database.Close()
		return nil, err
	}
	return database, nil
}

func (s *SyncEngine) acquireSyncDatabases(
	config SyncConfig,
	res *SyncResult,
	totalTables int,
) (db.Database, db.Database, func(), string) {
	sourceDB := config.ReusableSourceDB
	closeSource := func() {}
	if sourceDB == nil {
		opened, err := newSyncDatabase(config.SourceConfig.Type)
		if err != nil {
			logger.Error(err, "初始化源数据库驱动失败：类型=%s", config.SourceConfig.Type)
			return nil, nil, func() {}, localizedSyncBackendDetailText("data_sync.backend.error.init_source_driver_failed", err)
		}
		sourceDB = opened
	}
	targetDB := config.ReusableTargetDB
	closeTarget := func() {}
	if targetDB == nil {
		opened, err := newSyncDatabase(config.TargetConfig.Type)
		if err != nil {
			logger.Error(err, "初始化目标数据库驱动失败：类型=%s", config.TargetConfig.Type)
			return nil, nil, func() {}, localizedSyncBackendDetailText("data_sync.backend.error.init_target_driver_failed", err)
		}
		targetDB = opened
	}

	if config.ReusableSourceDB == nil {
		s.appendLog(config.JobID, res, "info", fmt.Sprintf("正在连接源数据库: %s...", config.SourceConfig.Host))
		s.progress(config.JobID, 0, totalTables, "", localizedSyncBackendText("data_sync.progress.stage.connecting_source", nil))
		if err := s.contextError(); err != nil {
			return nil, nil, func() {}, err.Error()
		}
		if err := sourceDB.Connect(config.SourceConfig); err != nil {
			logger.Error(err, "源数据库连接失败：%s", formatConnSummaryForSync(config.SourceConfig))
			return nil, nil, func() {}, localizedSyncBackendDetailText("data_sync.backend.error.connect_source_failed", err)
		}
		closeSource = func() { _ = sourceDB.Close() }
	}
	if err := s.contextError(); err != nil {
		closeSource()
		return nil, nil, func() {}, err.Error()
	}

	if config.ReusableTargetDB == nil {
		s.appendLog(config.JobID, res, "info", fmt.Sprintf("正在连接目标数据库: %s...", config.TargetConfig.Host))
		s.progress(config.JobID, 0, totalTables, "", localizedSyncBackendText("data_sync.progress.stage.connecting_target", nil))
		if err := s.contextError(); err != nil {
			closeSource()
			return nil, nil, func() {}, err.Error()
		}
		if err := targetDB.Connect(config.TargetConfig); err != nil {
			closeSource()
			logger.Error(err, "目标数据库连接失败：%s", formatConnSummaryForSync(config.TargetConfig))
			return nil, nil, func() {}, localizedSyncBackendDetailText("data_sync.backend.error.connect_target_failed", err)
		}
		closeTarget = func() { _ = targetDB.Close() }
	}
	if err := s.contextError(); err != nil {
		closeTarget()
		closeSource()
		return nil, nil, func() {}, err.Error()
	}

	return sourceDB, targetDB, func() {
		closeTarget()
		closeSource()
	}, ""
}
