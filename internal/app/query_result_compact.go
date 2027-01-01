package app

import (
	"encoding/base64"
	"encoding/json"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/requesttrace"
)

const (
	compactQueryResultCompressionThreshold = 256 * 1024
	compactQueryResultEncoding             = "gzip-base64-json"
)

type compactResultSetData struct {
	Columns        []string        `json:"columns"`
	RowValues      [][]interface{} `json:"rowValues"`
	Messages       []string        `json:"messages,omitempty"`
	StatementIndex int             `json:"statementIndex,omitempty"`
	Truncated      bool            `json:"truncated,omitempty"`
}

// CompactQueryResult carries a QueryResult while allowing large result-set
// data to cross the Wails bridge as one compressed payload.
type CompactQueryResult struct {
	connection.QueryResult
	DataEncoding string `json:"dataEncoding,omitempty"`
	EncodedData  []byte `json:"encodedData,omitempty"`
}

// MarshalJSON 在 JSON 边界归一化内嵌 QueryResult 中的非有限浮点。
// QueryResult 自身实现了 MarshalJSON；这里显式展平字段，避免方法提升后丢失
// dataEncoding / encodedData 等压缩传输字段。
func (c CompactQueryResult) MarshalJSON() ([]byte, error) {
	type queryResultAlias connection.QueryResult
	type compactQueryResultWire struct {
		queryResultAlias
		DataEncoding string `json:"dataEncoding,omitempty"`
		EncodedData  []byte `json:"encodedData,omitempty"`
	}
	normalized := c.QueryResult
	normalized.Data = connection.NormalizeJSONFloats(normalized.Data)
	if normalized.Params != nil {
		if params, ok := connection.NormalizeJSONFloats(normalized.Params).(map[string]any); ok {
			normalized.Params = params
		}
	}
	return json.Marshal(compactQueryResultWire{
		queryResultAlias: queryResultAlias(normalized),
		DataEncoding:     c.DataEncoding,
		EncodedData:      c.EncodedData,
	})
}

func compactQueryResult(result connection.QueryResult) connection.QueryResult {
	resultSets, ok := result.Data.([]connection.ResultSetData)
	if !ok {
		return result
	}

	compact := make([]compactResultSetData, 0, len(resultSets))
	for _, resultSet := range resultSets {
		columns := resultSet.Columns
		if len(columns) == 0 && len(resultSet.Rows) > 0 {
			return result
		}
		rowValues := make([][]interface{}, len(resultSet.Rows))
		for rowIndex, row := range resultSet.Rows {
			values := make([]interface{}, len(columns))
			for columnIndex, column := range columns {
				values[columnIndex] = row[column]
			}
			rowValues[rowIndex] = values
		}
		compact = append(compact, compactResultSetData{
			Columns:        columns,
			RowValues:      rowValues,
			Messages:       resultSet.Messages,
			StatementIndex: resultSet.StatementIndex,
			Truncated:      resultSet.Truncated,
		})
	}
	result.Data = compact
	return result
}

// 返回载荷及 data 的 JSON 字节数，供请求诊断复用。编码失败时长度为 0。
func encodeCompactQueryResult(result connection.QueryResult) (CompactQueryResult, int) {
	profileJSON := shouldProfileQueryResult(result)
	// 先做 JSON 边界归一化：结果集可能含 NaN/Infinity，下游 compact 结构与
	// 压缩/裁剪逻辑都直接 json.Marshal，非有限浮点必须在此变成 JSON 安全字符串。
	result.Data = connection.NormalizeJSONFloats(result.Data)
	result = compactQueryResult(result)
	result.EncodeMs = 0
	startedAt := time.Now()
	compactSets, isCompactSets := result.Data.([]compactResultSetData)
	if isCompactSets && compactQueryResultMaxRows > 0 {
		if trimmedSets, trimmed := trimCompactResultSetsByRowLimit(compactSets, compactQueryResultMaxRows); trimmed {
			compactSets = trimmedSets
			result.Data = compactSets
		}
	}
	encoded, err := json.Marshal(result.Data)
	if err != nil {
		return CompactQueryResult{QueryResult: result}, 0
	}
	if !isCompactSets {
		if profileJSON {
			result.EncodeMs = time.Since(startedAt).Microseconds()
		}
		return CompactQueryResult{QueryResult: result}, len(encoded)
	}

	compressed, useGzip := compressCompactQueryJSON(encoded)
	if compactPayloadExceedsIPCLimits(encoded, compressed, useGzip) {
		compactSets, encoded, compressed, useGzip = trimCompactResultSetsToIPCLimits(compactSets)
		result.Data = compactSets
	}
	if !useGzip {
		// 不采用 gzip 时只记录 JSON 耗时，保持关闭埋点和超大结果跳过测量的语义。
		if profileJSON {
			result.EncodeMs = time.Since(startedAt).Microseconds()
		}
		return CompactQueryResult{QueryResult: result}, len(encoded)
	}

	result.Data = nil
	if ipcProfileEnabled {
		result.EncodeMs = time.Since(startedAt).Microseconds()
	}
	return CompactQueryResult{
		QueryResult:  result,
		DataEncoding: compactQueryResultEncoding,
		EncodedData:  compressed,
	}, len(encoded)
}

// 只测量响应头和占位值。保留 MeasureJSON 的换行、上限与精确度语义，
// 不为统计大小再次遍历所有行或将完整的 gzip 数据转为 base64。
func compactResponseSize(result CompactQueryResult, dataBytes int) (int64, bool) {
	if dataBytes == 0 {
		return 0, false
	}
	const limit = requesttrace.MaxMeasuredResponseBytes
	var extra int64
	if len(result.EncodedData) > 0 {
		if int64(len(result.EncodedData)) > limit {
			return limit, false
		}
		// encodedData 带 omitempty，保留一个字节让编码器写出字段名和引号。
		extra = int64(base64.StdEncoding.EncodedLen(len(result.EncodedData)) - base64.StdEncoding.EncodedLen(1))
		result.EncodedData = result.EncodedData[:1]
	} else {
		// 用最短的 JSON 值占位，避免统计值恰好在上限时因占位符过长误报截断。
		result.Data = 0
		extra = int64(dataBytes - 1)
	}
	size, exact := requesttrace.MeasureJSON(result, limit)
	if !exact {
		return size, false
	}
	if size+extra > limit {
		return limit, false
	}
	return size + extra, true
}

// DBQueryMultiCompact executes a query-editor batch and removes repeated row
// keys from the Wails payload. Other callers keep the DBQueryMulti contract.
func (a *App) DBQueryMultiCompact(
	config connection.ConnectionConfig,
	dbName string,
	query string,
	queryID string,
) CompactQueryResult {
	return a.runDBQueryMulti(config, dbName, query, queryID, a.multiQueryOptions(queryID), multiQueryCompact)
}

// DBQueryMultiWithOptionsCompact 是 DBQueryMultiWithOptions 的压缩传输变体。
//
// 「不限」放开行数预算后，结果集可以远超未压缩通道能承受的规模：未压缩路径会把
// 整份 JSON 内联成一条 JS 字面量交给前端一次性 JSON.parse。这里复用
// DBQueryMultiCompact 的编码（列名只传一次 + gzip + base64），并原样保留行预算
// 语义——预算仍由 normalizeQueryResultBudgetOptions 决定，压缩只改变传输形态。
func (a *App) DBQueryMultiWithOptionsCompact(
	config connection.ConnectionConfig,
	dbName string,
	query string,
	queryID string,
	options QueryResultBudgetOptions,
) CompactQueryResult {
	opts := a.editorMultiQueryOptions(queryID, options)
	return a.runDBQueryMulti(config, dbName, query, queryID, opts, multiQueryCompact)
}

// QueryResultQueryID exposes the embedded query ID to transports that only see
// the compact wrapper, such as the web request-trace correlation.
func (c CompactQueryResult) QueryResultQueryID() string {
	return c.QueryID
}
