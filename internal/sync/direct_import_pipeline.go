package sync

import (
	"context"
	"fmt"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/pipeline"
)

type directImportPage struct {
	rows   []map[string]interface{}
	offset int
}

func (s *SyncEngine) applyRemainingDirectImportPages(
	config SyncConfig,
	res *SyncResult,
	tableIndex, totalTables int,
	tableName, applyTableName string,
	sourceDB db.Database,
	applier db.BatchApplier,
	targetColSet map[string]struct{},
	pkCols []string,
	opts TableOptions,
	sourceCols, resolvedTargetCols []connection.ColumnDefinition,
	sourceType string,
	plan SchemaMigrationPlan,
	pageSize int,
	firstRows []map[string]interface{},
	inserted *int,
) error {
	useKeyset := supportsPagedDiffKeysetSelect(sourceType)
	lastPK, hasLastPK := lastValidPKValues(firstRows, pkCols)
	runCtx := s.context()
	return pipeline.RunOrdered(runCtx, pipeline.OrderedOptions{
		Buffer: 1,
		Serial: !syncQuerySupportsCancellation(runCtx, sourceDB),
	}, func(ctx context.Context, emit func(directImportPage) error) error {
		for offset := pageSize; ; offset += pageSize {
			if err := ctx.Err(); err != nil {
				return err
			}
			query := buildDirectImportKeysetQuery(sourceType, plan.SourceQueryTable, sourceCols, pkCols, lastPK, useKeyset && hasLastPK, pageSize)
			if query == "" {
				query = buildDirectImportOffsetQuery(sourceType, plan.SourceQueryTable, sourceCols, pkCols, pageSize, offset)
			}
			rows, _, err := querySyncDatabaseContext(ctx, sourceDB, query)
			if err != nil {
				return fmt.Errorf("分页读取源表失败(offset=%d): %w", offset, err)
			}
			if len(rows) == 0 {
				return nil
			}
			if err := emit(directImportPage{rows: rows, offset: offset}); err != nil {
				return err
			}
			if len(rows) < pageSize {
				return nil
			}
			if nextLastPK, ok := lastValidPKValues(rows, pkCols); ok {
				lastPK, hasLastPK = nextLastPK, true
			} else {
				hasLastPK = false
			}
		}
	}, func(_ context.Context, page directImportPage) error {
		s.progress(config.JobID, tableIndex, totalTables, tableName, fmt.Sprintf("分页读取源表数据(%d+)", page.offset))
		applied, err := s.applyDirectImportPage(config, res, tableName, applyTableName, applier, targetColSet, pkCols, opts, page.rows, pageSize, page.offset, resolvedTargetCols...)
		*inserted += applied
		return err
	})
}
