package db

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

const (
	defaultOracleInsertAllBatchRows = 100
	maxOracleInsertAllBatchArgs     = 2000
)

// execOracleInsertBatches batches uniform Oracle INSERT rows into
// `INSERT ALL INTO tbl (...) VALUES (:1, ...) INTO tbl (...) VALUES (...) SELECT 1 FROM DUAL`
// statements to cut network round-trips by up to 100x. Single rows or any batch
// rejected by Oracle (e.g., triggers/sequences/LOB limits incompatible with INSERT ALL)
// fall back transparently to prepared single-row INSERT statements inside the same tx.
func execOracleInsertBatches(
	ctx context.Context,
	conn oracleChangeExecer,
	stmtCache *txPreparedStmtCache,
	qualifiedTable string,
	rows []map[string]interface{},
	quoteIdent func(string) string,
	columnTypeMap map[string]string,
) error {
	if len(rows) == 0 {
		return nil
	}
	groups, order := groupPreparedInsertRows(rows, func(column string, value interface{}) (interface{}, bool) {
		return normalizeOracleValueForWrite(column, value, columnTypeMap), false
	})
	execSingle := func(row preparedInsertRow) error {
		if len(row.columns) == 0 {
			return nil
		}
		quotedCols := make([]string, len(row.columns))
		placeholders := make([]string, len(row.columns))
		for i, col := range row.columns {
			quotedCols[i] = quoteIdent(col)
			placeholders[i] = fmt.Sprintf(":%d", i+1)
		}
		query := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)",
			qualifiedTable,
			strings.Join(quotedCols, ", "),
			strings.Join(placeholders, ", "),
		)
		var (
			res sql.Result
			err error
		)
		if stmtCache != nil {
			res, err = stmtCache.ExecContext(ctx, query, row.values...)
		} else {
			res, err = conn.ExecContext(ctx, query, row.values...)
		}
		if err != nil {
			return fmt.Errorf("插入失败：%v", err)
		}
		if affected, affErr := res.RowsAffected(); affErr == nil && affected == 0 {
			return fmt.Errorf("插入未生效：未影响任何行")
		}
		return nil
	}

	for _, key := range order {
		groupRows := groups[key]
		if len(groupRows) == 0 || len(groupRows[0].columns) == 0 {
			continue
		}
		if len(groupRows) == 1 {
			if err := execSingle(groupRows[0]); err != nil {
				return err
			}
			continue
		}
		colCount := len(groupRows[0].columns)
		quotedCols := make([]string, colCount)
		for i, col := range groupRows[0].columns {
			quotedCols[i] = quoteIdent(col)
		}
		colList := strings.Join(quotedCols, ", ")
		batchSize := batchInsertRowLimit(colCount, defaultOracleInsertAllBatchRows, maxOracleInsertAllBatchArgs)
		for start := 0; start < len(groupRows); start += batchSize {
			end := start + batchSize
			if end > len(groupRows) {
				end = len(groupRows)
			}
			chunk := groupRows[start:end]
			if len(chunk) == 1 {
				if err := execSingle(chunk[0]); err != nil {
					return err
				}
				continue
			}
			var sb strings.Builder
			sb.WriteString("INSERT ALL ")
			args := make([]any, 0, len(chunk)*colCount)
			argIdx := 0
			for _, row := range chunk {
				sb.WriteString("INTO ")
				sb.WriteString(qualifiedTable)
				sb.WriteString(" (")
				sb.WriteString(colList)
				sb.WriteString(") VALUES (")
				for cIdx := 0; cIdx < colCount; cIdx++ {
					if cIdx > 0 {
						sb.WriteString(", ")
					}
					argIdx++
					sb.WriteString(fmt.Sprintf(":%d", argIdx))
					args = append(args, row.values[cIdx])
				}
				sb.WriteString(") ")
			}
			sb.WriteString("SELECT 1 FROM DUAL")
			res, err := conn.ExecContext(ctx, sb.String(), args...)
			if err == nil {
				if affected, affErr := res.RowsAffected(); affErr == nil && affected == 0 {
					return fmt.Errorf("插入未生效：未影响任何行")
				}
				continue
			}
			if ctx.Err() != nil {
				return fmt.Errorf("插入失败：%v", err)
			}
			// Fall back transparently to prepared single-row INSERTs so triggers,
			// identity/sequence defaults, or driver quirks stay 100% compatible.
			for _, row := range chunk {
				if singleErr := execSingle(row); singleErr != nil {
					return singleErr
				}
			}
		}
	}
	return nil
}
