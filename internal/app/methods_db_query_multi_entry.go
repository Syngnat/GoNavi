package app

import (
	"strings"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/requesttrace"
)

// DBQueryMulti 执行可能包含多条 SQL 语句的查询，返回多个结果集。
// 如果底层驱动支持 MultiResultQuerier，一次性执行所有语句；
// 否则按分号拆分后逐条执行，模拟多结果集。
func (a *App) DBQueryMulti(config connection.ConnectionConfig, dbName string, query string, queryID string) connection.QueryResult {
	return a.dbQueryMulti(config, dbName, query, queryID, a.multiQueryOptions(queryID))
}

func (a *App) multiQueryOptions(queryID string) dbQueryMultiAuditOptions {
	explicitQuery := strings.TrimSpace(queryID) != ""
	auditSource := "query_editor"
	if !explicitQuery {
		auditSource = "application_api"
	}
	return dbQueryMultiAuditOptions{
		auditAll:    explicitQuery || a.webRuntime,
		auditWrites: true,
		source:      auditSource,
	}
}

type multiQueryFormat uint8

const (
	multiQueryPlain multiQueryFormat = iota
	multiQueryCompact
)

func (a *App) dbQueryMulti(
	config connection.ConnectionConfig,
	dbName, query, queryID string,
	options dbQueryMultiAuditOptions,
) connection.QueryResult {
	return a.runDBQueryMulti(config, dbName, query, queryID, options, multiQueryPlain).QueryResult
}

// SQL 执行和审计都使用原始结果。返回前先提取诊断与回收所需的统计值，
// 让 defer 不持有原始结果集引用，避免编码与压缩期间阻碍 GC 回收行 map。
func (a *App) runDBQueryMulti(
	config connection.ConnectionConfig,
	dbName, query, queryID string,
	options dbQueryMultiAuditOptions,
	format multiQueryFormat,
) CompactQueryResult {
	runConfig := normalizeRunConfig(config, dbName)
	if queryID == "" {
		queryID = requestTraceIDFromContext(options.executionContext)
	}
	if queryID == "" {
		queryID = generateQueryID()
	}
	ctx, trace, ownsTrace := a.beginQueryRequestTrace(
		options.executionContext, runConfig, queryID, options.source, "database.query_multi",
	)
	options.executionContext = ctx
	completion := requesttrace.Completion{Status: "error", ErrorKind: "execution"}
	var releaseRows int
	var releaseBytes int64
	defer func() {
		recordQueryTraceCompletion(trace, completion, ownsTrace)
		maybeReleaseQueryMemory(releaseRows, releaseBytes)
	}()
	result := a.executeDBQueryMulti(config, runConfig, dbName, query, queryID, options, format)
	if trace != nil {
		completion = buildQueryTraceCompletion(result)
	}
	if result.Success {
		releaseRows, releaseBytes = queryResultRowStats(result.Data)
	}
	if format == multiQueryCompact {
		compact, dataBytes := encodeCompactQueryResult(result)
		if trace != nil {
			completion.ResponseBytes, completion.ResponseBytesExact = compactResponseSize(compact, dataBytes)
		}
		return compact
	}
	if trace != nil {
		completion.ResponseBytes, completion.ResponseBytesExact = requesttrace.MeasureJSON(result, requesttrace.MaxMeasuredResponseBytes)
	}
	return CompactQueryResult{QueryResult: result}
}

func (a *App) buildDBQueryMultiStatementFailureMessage(index int, err error, previousSuccessCount int) string {
	message := a.appText("db.backend.error.multi_statement_execution_failed", map[string]any{
		"index":  index,
		"detail": err.Error(),
	})
	if previousSuccessCount > 0 {
		message += a.appText("db.backend.error.multi_statement_previous_success", map[string]any{
			"count": previousSuccessCount,
		})
	}
	return message
}
