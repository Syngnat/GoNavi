package sync

import (
	"context"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/pipeline"
)

type sourceQueryPage struct {
	rows   []map[string]interface{}
	offset int
}

func (s *SyncEngine) applyRemainingSourceQueryPages(
	sourceType, sourceQuery, pkColumn string,
	pageSize int,
	sourceDB db.Database,
	apply func(rows []map[string]interface{}, offset int) error,
) error {
	runCtx := s.context()
	return pipeline.RunOrdered(runCtx, pipeline.OrderedOptions{
		Buffer: 1,
		Serial: !syncQuerySupportsCancellation(runCtx, sourceDB),
	}, func(workCtx context.Context, emit func(sourceQueryPage) error) error {
		for offset := pageSize; ; offset += pageSize {
			if err := workCtx.Err(); err != nil {
				return err
			}
			query := buildSourceQueryPageSQL(sourceType, sourceQuery, pkColumn, pageSize, offset)
			rows, _, err := querySyncDatabaseContext(workCtx, sourceDB, query)
			if err != nil {
				return fmt.Errorf("分页读取源查询失败(offset=%d): %w", offset, err)
			}
			if len(rows) == 0 {
				return nil
			}
			if err := emit(sourceQueryPage{rows: rows, offset: offset}); err != nil {
				return err
			}
			if len(rows) < pageSize {
				return nil
			}
		}
	}, func(_ context.Context, page sourceQueryPage) error {
		return apply(page.rows, page.offset)
	})
}

func (s *SyncEngine) applySourceQueryDiffPages(
	config SyncConfig,
	res *SyncResult,
	tableName, applyTableName string,
	sourceDB, targetDB db.Database,
	ctx sourceQuerySyncContext,
	opts TableOptions,
	sourceType string,
	applier db.BatchApplier,
	writableColSet map[string]struct{},
	pageSize int,
) (bool, pagedDiffCounts, error) {
	counts := pagedDiffCounts{}
	handled, _, err := scanSourceQueryDiffInPagesContextWithBatchSize(s.context(), sourceDB, targetDB, sourceType, ctx.TargetType, strings.TrimSpace(config.SourceQuery), ctx.TargetQueryTable, ctx.TargetCols, ctx.PKColumn, opts.Delete, pageSize, func(page pagedDiffPage) error {
		changeSet := connection.ChangeSet{
			Inserts: filterRowsByPKSelection(ctx.PKColumn, page.Inserts, opts.Insert, opts.SelectedInsertPKs),
			Updates: filterPagedUpdatesByPKSelection(ctx.PKColumn, page.Updates, opts.Update, opts.SelectedUpdatePKs),
			Deletes: filterRowsByPKSelection(ctx.PKColumn, page.Deletes, opts.Delete, opts.SelectedDeletePKs),
		}
		changeSet.Inserts = filterInsertRows(changeSet.Inserts, writableColSet)
		changeSet.Updates = filterUpdateRows(changeSet.Updates, writableColSet)
		if len(changeSet.Inserts) == 0 && len(changeSet.Updates) == 0 && len(changeSet.Deletes) == 0 {
			return nil
		}
		committed, err := s.applySnapshotChanges(config, res, tableName, applyTableName, applier, changeSet, page.SourceOffset)
		counts.Inserts += committed.Inserts
		counts.Updates += committed.Updates
		counts.Deletes += committed.Deletes
		return err
	})
	if err != nil {
		return true, counts, err
	}
	return handled, counts, nil
}
