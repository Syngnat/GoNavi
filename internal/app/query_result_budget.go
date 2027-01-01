package app

import (
	"context"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

const (
	queryEditorSafeMaxRows       = 50_000
	queryEditorSafeMaxTotalBytes = 24 << 20
	// 显式「不限」时的交互式 IPC 安全兜底上限：既放开旧版 5 万行 / 24 MiB 限制，
	// 又避免百万级结果集在单次 Wails/WebView2 JSON 响应中触发空体截断或 V8 512 MiB
	// 字符串上限。达到该上限时在扫描层安全停读并标记 Truncated，引导走流式导出。
	queryEditorIPCMaxRows       = 200_000
	queryEditorIPCMaxTotalBytes = 64 << 20
	// 单字段预览上限。一格 8MB 已远超正常文本列，再大基本就是 CLOB/BLOB，
	// 截断预览比整块穿过 Wails 桥更安全。
	queryEditorSafeMaxFieldBytes = 8 << 20

	// queryResultBudgetUnlimited 是「显式放开交互式默认限制」的线上哨兵值。四个字段都带
	// omitempty，0 会被省略并退化成「字段缺省」，无法与「调用方没传」区分；
	// 负数用来表达走交互式 IPC 安全兜底上限而非 5 万行 / 24 MiB 保守默认值。
	queryResultBudgetUnlimited = -1
)

// QueryResultBudgetOptions defines the desktop query editor's server-side result limits.
//
// 每一维的语义：负数为「显式不限」；0 或缺省为「用安全默认上限」；正数在
// 安全上限之内按原值生效、超出则被夹紧到安全上限。
type QueryResultBudgetOptions struct {
	MaxRowsPerResult int   `json:"maxRowsPerResult,omitempty"`
	MaxTotalRows     int   `json:"maxTotalRows,omitempty"`
	MaxTotalBytes    int64 `json:"maxTotalBytes,omitempty"`
	MaxFieldBytes    int   `json:"maxFieldBytes,omitempty"`
}

// normalizeQueryResultBudgetOptions 把线上选项收敛成扫描层预算。
//
// 缺省（0）走保守默认（5 万行 / 24 MiB）；负数哨兵走交互式 IPC 安全上限
// （20 万行 / 64 MiB），既放宽预览规模又避免百万级结果集打穿 WebView2/V8 IPC；
// 正数在安全上限内按原值生效、超出则夹紧。
//
// MaxFieldBytes 永不放开：单字段预览上限只保护一格内存，代价极低，而一旦
// 它是 0 就可能在 Oracle 文本大对象上退化成 4KiB 兜底预览（见
// internal/db/scan_rows.go 的 oracleInteractiveTextPreviewBytes）。
func normalizeQueryResultBudgetOptions(options QueryResultBudgetOptions) db.RowBudgetOptions {
	maxRowsPerResult := normalizeBudgetDimension(options.MaxRowsPerResult, queryEditorSafeMaxRows, queryEditorSafeMaxRows, queryEditorIPCMaxRows)
	maxTotalRows := normalizeBudgetDimension(options.MaxTotalRows, queryEditorSafeMaxRows, maxRowsPerResult, queryEditorIPCMaxRows)
	maxTotalBytes := normalizeBudgetDimension(options.MaxTotalBytes, queryEditorSafeMaxTotalBytes, queryEditorSafeMaxTotalBytes, queryEditorIPCMaxTotalBytes)
	maxFieldBytes := normalizeBudgetDimension(options.MaxFieldBytes, queryEditorSafeMaxFieldBytes, queryEditorSafeMaxFieldBytes, queryEditorSafeMaxFieldBytes)
	return db.RowBudgetOptions{
		MaxRowsPerResult: maxRowsPerResult,
		MaxTotalRows:     maxTotalRows,
		MaxTotalBytes:    maxTotalBytes,
		MaxFieldBytes:    maxFieldBytes,
	}
}

// normalizeBudgetDimension 归一化单个预算维度。
//
// fallback 是「缺省或需要夹紧时」采用的默认值，通常与 safeMax 相同；只对
// MaxTotalRows 例外——它继承已归一化的 MaxRowsPerResult，避免出现「每结果集
// 5 万行、总计却不一致」的中间组合。unlimitedCap 为负数哨兵对应的 IPC 安全上限。
func normalizeBudgetDimension[T int | int64](requested, safeMax, fallback, unlimitedCap T) T {
	if requested < 0 {
		return unlimitedCap
	}
	if requested == 0 || requested > safeMax {
		return fallback
	}
	return requested
}

// DBQueryMultiWithOptions executes a desktop query with an enforced scan budget.
func (a *App) DBQueryMultiWithOptions(
	config connection.ConnectionConfig,
	dbName string,
	query string,
	queryID string,
	options QueryResultBudgetOptions,
) connection.QueryResult {
	return a.dbQueryMulti(config, dbName, query, queryID, a.editorMultiQueryOptions(queryID, options))
}

func (a *App) editorMultiQueryOptions(queryID string, options QueryResultBudgetOptions) dbQueryMultiAuditOptions {
	budget := normalizeQueryResultBudgetOptions(options)
	opts := a.multiQueryOptions(queryID)
	opts.source = "query_editor"
	opts.ResultBudget = &budget
	return opts
}

// DBQueryMultiTransactionalWithOptions starts a managed transaction with an enforced result budget.
func (a *App) DBQueryMultiTransactionalWithOptions(
	config connection.ConnectionConfig,
	dbName string,
	query string,
	queryID string,
	options QueryResultBudgetOptions,
) connection.QueryResult {
	budget := normalizeQueryResultBudgetOptions(options)
	return a.dbQueryMultiTransactionalWithBindings(config, dbName, query, queryID, nil, true, &budget)
}

// DBQueryMultiInTransactionWithOptions runs a follow-up managed-transaction query with a result budget.
func (a *App) DBQueryMultiInTransactionWithOptions(
	transactionID string,
	query string,
	queryID string,
	options QueryResultBudgetOptions,
) connection.QueryResult {
	budget := normalizeQueryResultBudgetOptions(options)
	return a.dbQueryMultiInTransaction(transactionID, query, queryID, &budget)
}

func bindQueryResultBudget(
	ctx context.Context,
	options dbQueryMultiAuditOptions,
) (context.Context, *db.RowBudget) {
	var budget *db.RowBudget
	if options.ResultBudget != nil {
		budget = db.NewRowBudgetWithOptions(*options.ResultBudget)
	} else if options.RowBudget > 0 {
		budget = db.NewRowBudget(options.RowBudget)
	}
	return db.ContextWithRowBudget(ctx, budget), budget
}

func valueOrZero[T any](value *T) T {
	if value == nil {
		var zero T
		return zero
	}
	return *value
}
