package sync

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/pipeline"
)

type tableDiffSourcePage struct {
	rows   []map[string]interface{}
	offset int
}

type tableDiffPager struct {
	ctx              context.Context
	sourceDB         db.Database
	targetDB         db.Database
	sourceType       string
	targetType       string
	plan             SchemaMigrationPlan
	sourceReadCols   []connection.ColumnDefinition
	targetLookupCols []connection.ColumnDefinition
	targetNames      map[string]string
	pkCol            string
	targetPKCol      string
	pageSize         int
	useKeyset        bool
	consume          func(page pagedDiffPage) error
	totals           pagedDiffCounts
	applied          bool
}

func (p *tableDiffPager) scanSourcePages() error {
	return pipeline.RunOrdered(p.ctx, pipeline.OrderedOptions{
		Buffer: 1,
		Serial: !syncQuerySupportsCancellation(p.ctx, p.sourceDB),
	}, func(producerCtx context.Context, emit func(tableDiffSourcePage) error) error {
		var (
			lastPK    interface{}
			hasLastPK bool
		)
		for offset := 0; ; offset += p.pageSize {
			if err := producerCtx.Err(); err != nil {
				return err
			}
			query := ""
			if offset > 0 && p.useKeyset && hasLastPK {
				query = buildKeysetPagedTableQuery(p.sourceType, p.plan.SourceQueryTable, p.sourceReadCols, p.pkCol, lastPK, true, p.pageSize)
			}
			if strings.TrimSpace(query) == "" {
				query = buildPagedSourceTableQuery(p.sourceType, p.plan.SourceQueryTable, p.sourceReadCols, p.pkCol, p.pageSize, offset)
			}
			if strings.TrimSpace(query) == "" {
				return errPagedDiffFallback
			}
			sourceRows, _, err := querySyncDatabaseContext(producerCtx, p.sourceDB, query)
			if err != nil {
				return fmt.Errorf("分页读取源表失败(offset=%d): %w", offset, err)
			}
			if len(sourceRows) == 0 {
				return nil
			}
			if err := emit(tableDiffSourcePage{rows: sourceRows, offset: offset}); err != nil {
				return err
			}
			if len(sourceRows) < p.pageSize {
				return nil
			}
			if nextLastPK, ok := lastValidPKValue(sourceRows, p.pkCol); ok {
				lastPK, hasLastPK = nextLastPK, true
			} else {
				hasLastPK = false
			}
		}
	}, func(consumerCtx context.Context, page tableDiffSourcePage) error {
		return p.consumeSourcePage(consumerCtx, page)
	})
}

func (p *tableDiffPager) consumeSourcePage(ctx context.Context, page tableDiffSourcePage) error {
	pkValues := collectPKValues(page.rows, p.pkCol)
	targetRows := make([]map[string]interface{}, 0)
	if len(pkValues) > 0 {
		targetQuery := buildPKInSelectQuery(p.targetType, p.plan.TargetQueryTable, p.targetLookupCols, p.targetPKCol, pkValues)
		if strings.TrimSpace(targetQuery) == "" {
			return errPagedDiffFallback
		}
		var err error
		targetRows, _, err = querySyncDatabaseContext(ctx, p.targetDB, targetQuery)
		if err != nil {
			return fmt.Errorf("按主键读取目标表失败(offset=%d): %w", page.offset, err)
		}
	}
	// A target key that is not unique makes the derived UPDATE hit several rows at once and
	// the Same/delete accounting wrong; the same guard exists on the source-query paging path.
	if err := validatePagedUniqueKeys(targetRows, p.targetPKCol, map[string]struct{}{}, "target"); err != nil {
		return err
	}

	diffPage := diffSourcePageByPK(p.pkCol, p.targetPKCol, p.targetNames, page.rows, targetRows)
	diffPage.SourceOffset = page.offset
	p.totals.Inserts += len(diffPage.Inserts)
	p.totals.Updates += len(diffPage.Updates)
	p.totals.Same += diffPage.Same
	if p.consume != nil {
		if err := p.consume(diffPage); err != nil {
			return err
		}
	}
	p.applied = true
	return nil
}

func (p *tableDiffPager) scanDeletes() error {
	// Delete rows exist only on the target, so they report their own run-wide ordinal rather
	// than pretending to be a source row position.
	deleteOrdinal := 0
	lastPK, hasLastPK := interface{}(nil), false
	targetPKCols := []connection.ColumnDefinition{{Name: p.targetPKCol}}
	for {
		query := buildKeysetPagedTableQuery(p.targetType, p.plan.TargetQueryTable, targetPKCols, p.targetPKCol, lastPK, hasLastPK, p.pageSize)
		if strings.TrimSpace(query) == "" {
			return errPagedDiffFallback
		}
		targetRows, _, err := querySyncDatabaseContext(p.ctx, p.targetDB, query)
		if err != nil {
			return fmt.Errorf("分页读取目标主键失败: %w", err)
		}
		if len(targetRows) == 0 {
			return nil
		}

		nextLastPK, ok := lastValidPKValue(targetRows, p.targetPKCol)
		if !ok {
			return nil
		}
		lastPK, hasLastPK = nextLastPK, true

		// Delete keys are applied to the target, so they carry the target-side column name;
		// the reverse lookup into the source still uses the source-side name.
		pkValues := collectPKValues(targetRows, p.targetPKCol)
		sourcePKRows := make([]map[string]interface{}, 0)
		if len(pkValues) > 0 {
			sourceQuery := buildPKInSelectQuery(p.sourceType, p.plan.SourceQueryTable, targetPKCols, p.pkCol, pkValues)
			if strings.TrimSpace(sourceQuery) == "" {
				return errPagedDiffFallback
			}
			sourcePKRows, _, err = querySyncDatabaseContext(p.ctx, p.sourceDB, sourceQuery)
			if err != nil {
				return fmt.Errorf("按主键反查源表失败: %w", err)
			}
		}

		sourcePKSet := buildPKSet(sourcePKRows, p.pkCol)
		deletes := make([]map[string]interface{}, 0)
		for _, row := range targetRows {
			pkKey, ok := pkValueKey(row[p.targetPKCol])
			if !ok {
				continue
			}
			if _, exists := sourcePKSet[pkKey]; exists {
				continue
			}
			deletes = append(deletes, map[string]interface{}{p.targetPKCol: row[p.targetPKCol]})
		}
		if len(deletes) > 0 {
			p.totals.Deletes += len(deletes)
			if p.consume != nil {
				if err := p.consume(pagedDiffPage{Deletes: deletes, SourceOffset: deleteOrdinal}); err != nil {
					return err
				}
			}
			deleteOrdinal += len(deletes)
		}
		if len(targetRows) < p.pageSize {
			return nil
		}
	}
}

func (p *tableDiffPager) fallback(cause error) (bool, pagedDiffCounts, error) {
	if p.applied {
		if cause == nil {
			cause = errors.New("分页差异同步在已提交部分页面后无法继续")
		}
		return true, p.totals, cause
	}
	return false, pagedDiffCounts{}, nil
}

func (p *tableDiffPager) handleError(err error) (bool, pagedDiffCounts, error) {
	if errors.Is(err, errPagedDiffFallback) {
		return p.fallback(nil)
	}
	return true, p.totals, err
}
