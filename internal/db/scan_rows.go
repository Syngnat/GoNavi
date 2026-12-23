package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"runtime"
	"strings"
	"unicode/utf8"

	"GoNavi-Wails/internal/connection"
)

// streamRowsPeriodicGCInterval 控制 streamRowsForDialect 每处理多少行主动触发一次 runtime.GC。
//
// 背景：大结果集（88W+ 行）流式扫描时，每行 scanner 会分配 []interface{} 和 map[string]interface{}，
// Go 默认 GOGC=100 下堆翻倍才触发 GC，瞬时峰值可达数据总量 5-8 倍。
// 这里周期性主动 GC，让内存在扫描过程中及时回收，避免 RSS 单调爬升。
//
// 取值 50000：每 5W 行触发一次 GC，对 88W 行导出场景约触发 18 次，CPU 开销可忽略；
// 同时保证单次 GC 之间累积的临时对象不超过几百 MB，避免 GC 间隙堆膨胀。
const streamRowsPeriodicGCInterval = 50000

// initialResultRowCapacity 是结果切片的初始容量预分配，避免逐行 append 时反复扩容拷贝。
// 取 256：覆盖绝大多数交互式预览结果集，一次分配到位；超大结果集仍按 2 倍自动增长。
const initialResultRowCapacity = 256

// interactiveOracleLargeObjectPreviewBytes bounds Oracle large objects before
// they cross the Wails bridge. The streaming export path stays unbounded.
const interactiveOracleLargeObjectPreviewBytes = 4 * 1024

// maxJSONScalarBytes 是 JSON 标量字面量（nil / bool / 64 位整浮点）编码后的最大字节数
// （如 -0.0000010000000000000002 在非科学计数法区间为 25 字节）；字段预算不小于该值时无需 json.Marshal。
const maxJSONScalarBytes = 25

// oracleInteractiveTextPreviewBytes 返回本次扫描对 Oracle 文本大对象（CLOB/LONG）
// 的预览上限。绑定单字段预算时返回 0：由通用字段预算统一收口（桌面查询 ≤1MB），
// 避免 LONG 承载的视图 SQL 在 4KB 处被误截断；未绑定预算的调用（查看定义、
// 浏览表数据等）继续沿用 4KB 桥接兜底。
func oracleInteractiveTextPreviewBytes(maxFieldBytes int) int {
	if maxFieldBytes > 0 {
		return 0
	}
	return interactiveOracleLargeObjectPreviewBytes
}

func scanRows(rows *sql.Rows) ([]map[string]interface{}, []string, error) {
	return scanRowsForDialect(rows, "")
}

func scanRowsContext(ctx context.Context, rows *sql.Rows) ([]map[string]interface{}, []string, error) {
	return scanRowsForDialectContext(ctx, rows, "")
}

func streamRows(rows *sql.Rows, consumer QueryStreamConsumer) error {
	return streamRowsForDialect(rows, "", consumer)
}

type queryRowScanner struct {
	columns          []string
	dbTypeNames      []string
	dialect          string
	values           []interface{}
	normalized       []interface{}
	valuePtrs        []interface{}
	fixedRowKeyBytes int64
	// oracleTextPreviewBytes 是本次扫描使用的 Oracle 文本大对象预览上限，
	// 0 表示交由通用字段预算收口。见 oracleInteractiveTextPreviewBytes。
	oracleTextPreviewBytes int
}

type queryRowsScanner interface {
	scanCurrentPreviewRow(*sql.Rows) (map[string]interface{}, error)
	scanCurrentRow(*sql.Rows) (map[string]interface{}, error)
	scanCurrentRowValues(*sql.Rows) ([]interface{}, error)
}

func scanRowsForDialect(rows *sql.Rows, dialect string) ([]map[string]interface{}, []string, error) {
	data, columns, _, err := scanRowsForDialectWithPreview(rows, dialect, true, nil)
	return data, columns, err
}

func scanRowsForDialectContext(ctx context.Context, rows *sql.Rows, dialect string) ([]map[string]interface{}, []string, error) {
	data, columns, _, err := scanRowsForDialectWithPreview(rows, dialect, true, RowBudgetFromContext(ctx))
	return data, columns, err
}

func scanRowsUnboundedForDialect(rows *sql.Rows, dialect string) ([]map[string]interface{}, []string, error) {
	data, columns, _, err := scanRowsForDialectWithPreview(rows, dialect, false, nil)
	return data, columns, err
}

func scanRowsForDialectWithPreview(rows *sql.Rows, dialect string, boundOracleLargeObjects bool, budget *RowBudget) ([]map[string]interface{}, []string, bool, error) {
	columns, err := rows.Columns()
	if err != nil {
		return nil, nil, false, err
	}
	columns = ensureUniqueQueryColumnNames(columns)

	colTypes, err := rows.ColumnTypes()
	if err != nil || len(colTypes) != len(columns) {
		colTypes = nil
	}

	scanner := newQueryRowScanner(columns, colTypes, dialect)
	scanner.oracleTextPreviewBytes = oracleInteractiveTextPreviewBytes(budget.MaxFieldBytes())
	return scanRowsWithScanner(rows, columns, scanner, boundOracleLargeObjects, budget)
}

func scanRowsWithScanner(rows *sql.Rows, columns []string, scanner queryRowsScanner, boundOracleLargeObjects bool, budget *RowBudget) ([]map[string]interface{}, []string, bool, error) {
	resultData := make([]map[string]interface{}, 0, initialResultRowCapacity)
	fastScanner, useFastScanner := scanner.(*queryRowScanner)
	maxFieldBytes := budget.MaxFieldBytes()
	needRowBytes := budget != nil && budget.MaxTotalBytes() > 0

	var rowNumber int64
	truncated := false
	for rows.Next() {
		if !budget.CanMaterializeRow(len(resultData)) {
			// 结果集仍有更多行：停止读取（不排空、不推进结果集），
			// 由调用方既有的 rows.Close 释放 Rows 与连接。
			truncated = true
			break
		}
		rowNumber++
		var (
			entry          map[string]interface{}
			fieldTruncated bool
			rowBytes       int64
			err            error
		)
		if useFastScanner {
			entry, fieldTruncated, rowBytes, err = fastScanner.scanCurrentBudgetedRow(rows, boundOracleLargeObjects, maxFieldBytes, needRowBytes)
			if err != nil {
				return resultData, columns, false, newQueryRowScanError(rowNumber, columns, err)
			}
		} else {
			if boundOracleLargeObjects {
				entry, err = scanner.scanCurrentPreviewRow(rows)
			} else {
				entry, err = scanner.scanCurrentRow(rows)
			}
			if err != nil {
				return resultData, columns, false, newQueryRowScanError(rowNumber, columns, err)
			}
			entry, fieldTruncated = boundQueryRowFields(entry, maxFieldBytes)
			if needRowBytes {
				rowBytes = estimateQueryRowBytes(entry)
			}
		}
		if fieldTruncated {
			budget.MarkFieldTruncated()
		}
		if budget != nil && !budget.ConsumeRow(rowBytes) {
			truncated = true
			break
		}
		truncated = truncated || fieldTruncated
		resultData = append(resultData, entry)
	}

	if truncated {
		return resultData, columns, true, nil
	}
	if err := rows.Err(); err != nil {
		return resultData, columns, false, err
	}
	return resultData, columns, false, nil
}

func boundQueryRowFields(row map[string]interface{}, maxFieldBytes int) (map[string]interface{}, bool) {
	if maxFieldBytes <= 0 {
		return row, false
	}
	truncated := false
	for key, value := range row {
		preview, fieldTruncated := buildQueryFieldPreview(value, maxFieldBytes)
		if !fieldTruncated {
			continue
		}
		row[key] = preview
		truncated = true
	}
	return row, truncated
}

func buildQueryFieldPreview(value interface{}, maxBytes int) (interface{}, bool) {
	if maxBytes <= 0 {
		return value, false
	}
	switch typed := value.(type) {
	case nil, bool, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64:
		if maxBytes >= maxJSONScalarBytes {
			return value, false
		}
	case string:
		if len(typed) <= maxBytes {
			return value, false
		}
		preview := truncateUTF8Prefix(typed, maxBytes)
		return fmt.Sprintf("[TEXT preview: %d/%d bytes] %s", len(preview), len(typed), preview), true
	case []byte:
		if len(typed) <= maxBytes {
			return value, false
		}
		return fmt.Sprintf("[BINARY preview: %d/%d bytes] 0x%x", maxBytes, len(typed), typed[:maxBytes]), true
	}
	encoded, err := json.Marshal(value)
	if err != nil || len(encoded) <= maxBytes {
		return value, false
	}
	preview := truncateUTF8Prefix(string(encoded), maxBytes)
	return fmt.Sprintf("[JSON preview: %d/%d bytes] %s", len(preview), len(encoded), preview), true
}

func estimateQueryRowBytes(row map[string]interface{}) int64 {
	var total int64 = 2
	for key, value := range row {
		total += estimateJSONStringBytes(key) + 2
		total += estimateQueryValueBytes(value)
	}
	return total
}

func estimateQueryValueBytes(value interface{}) int64 {
	switch typed := value.(type) {
	case nil:
		return 4
	case string:
		return estimateJSONStringBytes(typed)
	case []byte:
		return int64(((len(typed)+2)/3)*4 + 2)
	case bool:
		return 5
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64:
		return 24
	default:
		encoded, err := json.Marshal(value)
		if err != nil {
			return int64(len(fmt.Sprint(value)))
		}
		return int64(len(encoded))
	}
}

func estimateJSONStringBytes(value string) int64 {
	var size int64 = 2
	for index := 0; index < len(value); index++ {
		switch value[index] {
		case '"', '\\':
			size += 2
		default:
			if value[index] < 0x20 {
				size += 6
			} else {
				size++
			}
		}
	}
	return size
}

func streamRowsForDialect(rows *sql.Rows, dialect string, consumer QueryStreamConsumer) error {
	if consumer == nil {
		return fmt.Errorf("query stream consumer required")
	}

	columns, err := rows.Columns()
	if err != nil {
		return err
	}
	columns = ensureUniqueQueryColumnNames(columns)

	colTypes, err := rows.ColumnTypes()
	if err != nil || len(colTypes) != len(columns) {
		colTypes = nil
	}

	scanner := newQueryRowScanner(columns, colTypes, dialect)
	return streamRowsWithScanner(rows, columns, consumer, scanner)
}

func streamRowsWithScanner(rows *sql.Rows, columns []string, consumer QueryStreamConsumer, scanner queryRowsScanner) error {
	if err := consumer.SetColumns(columns); err != nil {
		return err
	}
	if typeConsumer, ok := consumer.(QueryStreamColumnTypeConsumer); ok {
		if fastScanner, ok := scanner.(*queryRowScanner); ok && len(fastScanner.dbTypeNames) == len(columns) {
			if err := typeConsumer.SetColumnTypes(fastScanner.dbTypeNames); err != nil {
				return err
			}
		}
	}
	valueConsumer, useValueConsumer := consumer.(QueryStreamValueConsumer)

	// processedRows 用于周期性触发 GC，见 streamRowsPeriodicGCInterval 注释。
	// 注意：此路径同时被 driver-agent 进程（OceanBase 等 optional driver）和
	// 主进程的 in-process 流式查询调用，所以一处加 GC 即可覆盖两端。
	var processedRows int64

	var rowNumber int64
	for rows.Next() {
		rowNumber++
		if useValueConsumer {
			values, err := scanner.scanCurrentRowValues(rows)
			if err != nil {
				return newQueryRowScanError(rowNumber, columns, err)
			}
			if err := valueConsumer.ConsumeRowValues(values); err != nil {
				return err
			}
		} else {
			entry, err := scanner.scanCurrentRow(rows)
			if err != nil {
				return newQueryRowScanError(rowNumber, columns, err)
			}
			if err := consumer.ConsumeRow(entry); err != nil {
				return err
			}
		}

		processedRows++
		if processedRows%streamRowsPeriodicGCInterval == 0 {
			runtime.GC()
			// 自适应抬升 driver-agent 进程的内存 soft limit。
			// 主进程未启用 soft limit（未调 InitMemorySoftLimit），此调用是 no-op。
			MaybeGrowMemoryLimit()
		}
	}

	return rows.Err()
}

func newQueryRowScanError(rowNumber int64, columns []string, err error) error {
	return fmt.Errorf("scan query row %d (columns: %s): %w", rowNumber, strings.Join(columns, ", "), err)
}

func newQueryRowScanner(columns []string, colTypes []*sql.ColumnType, dialect string) *queryRowScanner {
	values := make([]interface{}, len(columns))
	valuePtrs := make([]interface{}, len(columns))
	dbTypeNames := make([]string, len(columns))
	var fixedRowKeyBytes int64 = 2
	for i, col := range columns {
		valuePtrs[i] = &values[i]
		fixedRowKeyBytes += estimateJSONStringBytes(col) + 2
		if colTypes != nil && i < len(colTypes) && colTypes[i] != nil {
			dbTypeNames[i] = strings.ToUpper(strings.TrimSpace(colTypes[i].DatabaseTypeName()))
		}
	}
	return &queryRowScanner{
		columns:          columns,
		dbTypeNames:      dbTypeNames,
		dialect:          strings.ToLower(strings.TrimSpace(dialect)),
		values:           values,
		normalized:       make([]interface{}, len(columns)),
		valuePtrs:        valuePtrs,
		fixedRowKeyBytes: fixedRowKeyBytes,
	}
}

func (s *queryRowScanner) scanCurrentRowValues(rows *sql.Rows) ([]interface{}, error) {
	return s.scanCurrentRowValuesWithPreview(rows, false)
}

func (s *queryRowScanner) scanCurrentRowValuesWithPreview(rows *sql.Rows, boundOracleLargeObjects bool) ([]interface{}, error) {
	if err := rows.Scan(s.valuePtrs...); err != nil {
		return nil, err
	}
	for i := range s.columns {
		typeName := s.dbTypeNames[i]
		if boundOracleLargeObjects {
			s.normalized[i] = normalizeInteractiveQueryValue(s.values[i], typeName, s.dialect, s.oracleTextPreviewBytes)
		} else {
			s.normalized[i] = normalizeQueryValueWithDBTypeAndDialect(s.values[i], typeName, s.dialect)
		}
	}
	return s.normalized, nil
}

func (s *queryRowScanner) scanCurrentBudgetedRow(rows *sql.Rows, boundOracleLargeObjects bool, maxFieldBytes int, needRowBytes bool) (map[string]interface{}, bool, int64, error) {
	normalized, err := s.scanCurrentRowValuesWithPreview(rows, boundOracleLargeObjects)
	if err != nil {
		return nil, false, 0, err
	}
	entry := make(map[string]interface{}, len(s.columns))
	fieldTruncated := false
	var rowBytes int64
	if needRowBytes {
		rowBytes = s.fixedRowKeyBytes
	}
	for i, col := range s.columns {
		val := normalized[i]
		if maxFieldBytes > 0 {
			if preview, trunc := buildQueryFieldPreview(val, maxFieldBytes); trunc {
				val = preview
				fieldTruncated = true
			}
		}
		entry[col] = val
		if needRowBytes {
			rowBytes += estimateQueryValueBytes(val)
		}
	}
	return entry, fieldTruncated, rowBytes, nil
}

func normalizeInteractiveQueryValue(value interface{}, databaseTypeName, dialect string, textPreviewBytes int) interface{} {
	switch typedValue := value.(type) {
	case []byte:
		if len(typedValue) > interactiveOracleLargeObjectPreviewBytes && isOracleBinaryLargeObjectType(databaseTypeName) {
			preview := normalizeQueryValueWithDBTypeAndDialect(
				typedValue[:interactiveOracleLargeObjectPreviewBytes],
				databaseTypeName,
				dialect,
			)
			previewText, ok := preview.(string)
			if !ok {
				previewText = fmt.Sprint(preview)
			}
			return fmt.Sprintf(
				"[BLOB preview: %d/%d bytes] %s",
				interactiveOracleLargeObjectPreviewBytes,
				len(typedValue),
				previewText,
			)
		}
	case string:
		if textPreviewBytes > 0 && len(typedValue) > textPreviewBytes && isOracleTextLargeObjectType(databaseTypeName) {
			preview := truncateUTF8Prefix(typedValue, textPreviewBytes)
			return fmt.Sprintf(
				"[CLOB preview: %d/%d bytes] %s",
				len(preview),
				len(typedValue),
				preview,
			)
		}
	}

	return normalizeQueryValueWithDBTypeAndDialect(value, databaseTypeName, dialect)
}

func isOracleBinaryLargeObjectType(databaseTypeName string) bool {
	typeName := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(databaseTypeName), " ", ""))
	switch typeName {
	case "OCIBLOBLOCATOR", "LONGRAW", "LONGVARRAW":
		return true
	default:
		return false
	}
}

func isOracleTextLargeObjectType(databaseTypeName string) bool {
	typeName := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(databaseTypeName), " ", ""))
	switch typeName {
	case "OCICLOBLOCATOR", "LONG", "LONGVARCHAR":
		return true
	default:
		return false
	}
}

func truncateUTF8Prefix(value string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(value) <= maxBytes {
		return value
	}

	end := maxBytes
	for end > 0 && !utf8.RuneStart(value[end]) {
		end--
	}
	return value[:end]
}

func (s *queryRowScanner) scanCurrentPreviewRow(rows *sql.Rows) (map[string]interface{}, error) {
	normalized, err := s.scanCurrentRowValuesWithPreview(rows, true)
	if err != nil {
		return nil, err
	}
	entry := make(map[string]interface{}, len(s.columns))
	for i, col := range s.columns {
		entry[col] = normalized[i]
	}
	return entry, nil
}

func (s *queryRowScanner) scanCurrentRow(rows *sql.Rows) (map[string]interface{}, error) {
	normalized, err := s.scanCurrentRowValues(rows)
	if err != nil {
		return nil, err
	}
	entry := make(map[string]interface{}, len(s.columns))
	for i, col := range s.columns {
		entry[col] = normalized[i]
	}
	return entry, nil
}

func ensureUniqueQueryColumnNames(columns []string) []string {
	if len(columns) == 0 {
		return columns
	}

	uniqueColumns := make([]string, len(columns))
	taken := make(map[string]struct{}, len(columns))
	nextSuffix := make(map[string]int, len(columns))

	for idx, column := range columns {
		base := column
		if base == "" {
			base = fmt.Sprintf("column_%d", idx+1)
		}

		candidate := base
		if _, exists := taken[candidate]; exists {
			suffix := nextSuffix[base]
			if suffix < 2 {
				suffix = 2
			}
			for {
				candidate = fmt.Sprintf("%s_%d", base, suffix)
				if _, exists := taken[candidate]; !exists {
					break
				}
				suffix++
			}
			nextSuffix[base] = suffix + 1
		} else {
			nextSuffix[base] = 2
		}

		uniqueColumns[idx] = candidate
		taken[candidate] = struct{}{}
	}

	return uniqueColumns
}

// scanMultiRows 遍历 sql.Rows 中的所有结果集，将每个结果集作为 ResultSetData 返回。
// 利用 rows.NextResultSet() 支持一次 query 返回多个结果集的场景。
func scanMultiRows(rows *sql.Rows) ([]connection.ResultSetData, error) {
	return scanMultiRowsWithBudget(rows, "", nil)
}

func scanMultiRowsContext(ctx context.Context, rows *sql.Rows) ([]connection.ResultSetData, error) {
	return scanMultiRowsWithBudget(rows, "", RowBudgetFromContext(ctx))
}

func scanMultiRowsForDialect(rows *sql.Rows, dialect string) ([]connection.ResultSetData, error) {
	return scanMultiRowsWithBudget(rows, dialect, nil)
}

func scanMultiRowsForDialectContext(ctx context.Context, rows *sql.Rows, dialect string) ([]connection.ResultSetData, error) {
	return scanMultiRowsWithBudget(rows, dialect, RowBudgetFromContext(ctx))
}

func scanMultiRowsWithBudget(rows *sql.Rows, dialect string, budget *RowBudget) ([]connection.ResultSetData, error) {
	var results []connection.ResultSetData
	for {
		data, cols, truncated, err := scanRowsForDialectWithPreview(rows, dialect, true, budget)
		if err != nil {
			return results, err
		}
		if data == nil {
			data = make([]map[string]interface{}, 0)
		}
		if cols == nil {
			cols = []string{}
		}
		truncated = budget.TakeResultTruncated() || truncated
		if truncated && len(data) == 0 && budget.Exhausted() && len(results) > 0 {
			results[len(results)-1].Truncated = true
			break
		}
		results = append(results, connection.ResultSetData{
			Rows:      data,
			Columns:   cols,
			Truncated: truncated,
		})
		if budget.Exhausted() {
			// 达到行预算：不再调用 NextResultSet（database/sql 会先排空当前
			// 结果集的剩余行），剩余结果集与行一并放弃。
			break
		}
		if !rows.NextResultSet() {
			break
		}
	}
	if len(results) == 0 {
		results = []connection.ResultSetData{{
			Rows:    make([]map[string]interface{}, 0),
			Columns: []string{},
		}}
	}
	if err := rows.Err(); err != nil {
		return results, err
	}
	return results, nil
}
