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

type sourceQueryDiffPager struct {
	ctx              context.Context
	sourceDB         db.Database
	targetDB         db.Database
	sourceType       string
	targetType       string
	sourceQuery      string
	targetQueryTable string
	targetCols       []connection.ColumnDefinition
	targetLookupCols []connection.ColumnDefinition
	targetNames      map[string]string
	pkCol            string
	pageSize         int
	consume          func(page pagedDiffPage) error
	seenTargetKeys   map[string]struct{}
	totals           pagedDiffCounts
	applied          bool
}

func (p *sourceQueryDiffPager) scanSourcePages() error {
	seenSourceKeys := make(map[string]struct{})
	return pipeline.RunOrdered(p.ctx, pipeline.OrderedOptions{
		Buffer: 1,
		Serial: !syncQuerySupportsCancellation(p.ctx, p.sourceDB),
	}, func(producerCtx context.Context, emit func(sourceQueryPage) error) error {
		for offset := 0; ; offset += p.pageSize {
			if err := producerCtx.Err(); err != nil {
				return err
			}
			query := buildSourceQueryPageSQL(p.sourceType, p.sourceQuery, p.pkCol, p.pageSize, offset)
			sourceRows, _, err := querySyncDatabaseContext(producerCtx, p.sourceDB, query)
			if err != nil {
				return fmt.Errorf("分页读取源查询失败(offset=%d): %w", offset, err)
			}
			if len(sourceRows) == 0 {
				return nil
			}
			if err := validatePagedUniqueKeys(sourceRows, p.pkCol, seenSourceKeys, "source query result"); err != nil {
				return err
			}
			if err := emit(sourceQueryPage{rows: sourceRows, offset: offset}); err != nil {
				return err
			}
			if len(sourceRows) < p.pageSize {
				return nil
			}
		}
	}, func(consumerCtx context.Context, page sourceQueryPage) error {
		return p.consumeSourcePage(consumerCtx, page)
	})
}

func (p *sourceQueryDiffPager) consumeSourcePage(ctx context.Context, page sourceQueryPage) error {
	pkValues := collectPKValues(page.rows, p.pkCol)
	targetRows := make([]map[string]interface{}, 0)
	if len(pkValues) > 0 {
		targetQuery := buildPKInSelectQuery(p.targetType, p.targetQueryTable, p.targetLookupCols, p.pkCol, pkValues)
		if strings.TrimSpace(targetQuery) == "" {
			return errPagedDiffFallback
		}
		var err error
		targetRows, _, err = querySyncDatabaseContext(ctx, p.targetDB, targetQuery)
		if err != nil {
			return fmt.Errorf("按主键读取目标表失败(offset=%d): %w", page.offset, err)
		}
		if err := validatePagedUniqueKeys(targetRows, p.pkCol, p.seenTargetKeys, "target table"); err != nil {
			return err
		}
	}

	diffPage := diffSourcePageByPK(p.pkCol, p.pkCol, p.targetNames, page.rows, targetRows)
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

func (p *sourceQueryDiffPager) scanDeletes() error {
	lastPK, hasLastPK := interface{}(nil), false
	targetPKCols := []connection.ColumnDefinition{{Name: p.pkCol}}
	for {
		query := buildKeysetPagedTableQuery(p.targetType, p.targetQueryTable, targetPKCols, p.pkCol, lastPK, hasLastPK, p.pageSize)
		targetRows, _, err := querySyncDatabaseContext(p.ctx, p.targetDB, query)
		if err != nil {
			return fmt.Errorf("分页读取目标主键失败: %w", err)
		}
		if len(targetRows) == 0 {
			return nil
		}

		nextLastPK, ok := lastValidPKValue(targetRows, p.pkCol)
		if !ok {
			return nil
		}
		lastPK, hasLastPK = nextLastPK, true

		pkValues := collectPKValues(targetRows, p.pkCol)
		sourcePKRows := make([]map[string]interface{}, 0)
		if len(pkValues) > 0 {
			sourceQuery := buildSourceQueryPKInSelectSQL(p.sourceType, p.sourceQuery, []connection.ColumnDefinition{{Name: p.pkCol}}, p.pkCol, pkValues)
			if strings.TrimSpace(sourceQuery) == "" {
				return errPagedDiffFallback
			}
			sourcePKRows, _, err = querySyncDatabaseContext(p.ctx, p.sourceDB, sourceQuery)
			if err != nil {
				return fmt.Errorf("按主键反查源查询失败: %w", err)
			}
		}

		sourcePKSet := buildPKSet(sourcePKRows, p.pkCol)
		deletes := make([]map[string]interface{}, 0)
		for _, row := range targetRows {
			pkKey, ok := pkValueKey(row[p.pkCol])
			if !ok {
				continue
			}
			if _, exists := sourcePKSet[pkKey]; exists {
				continue
			}
			deletes = append(deletes, map[string]interface{}{p.pkCol: row[p.pkCol]})
		}
		if len(deletes) > 0 {
			p.totals.Deletes += len(deletes)
			if p.consume != nil {
				if err := p.consume(pagedDiffPage{Deletes: deletes}); err != nil {
					return err
				}
			}
		}
		if len(targetRows) < p.pageSize {
			return nil
		}
	}
}

func (p *sourceQueryDiffPager) fallback(cause error) (bool, pagedDiffCounts, error) {
	if p.applied {
		if cause == nil {
			cause = errors.New("分页差异同步在已提交部分页面后无法继续")
		}
		return true, p.totals, cause
	}
	return false, pagedDiffCounts{}, nil
}

func (p *sourceQueryDiffPager) handleError(err error) (bool, pagedDiffCounts, error) {
	if errors.Is(err, errPagedDiffFallback) {
		return p.fallback(nil)
	}
	return true, p.totals, err
}
