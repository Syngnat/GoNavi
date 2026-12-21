package app

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
)

// 编码层 IPC 纵深上限：即使底层驱动未消费 RowBudget 或单行极宽，也不允许把
// 超过安全线的结果集塞进单次 Wails/WebView2 JSON 响应（避免空体截断或 V8 崩溃）。
// 定义为包级变量便于单测用小阈值快速验证。
var (
	compactQueryResultMaxRows         = queryEditorIPCMaxRows
	compactQueryResultMaxRawJSONBytes = 48 << 20
	compactQueryResultMaxWireBytes    = 32 << 20
)

func compressCompactQueryJSON(encoded []byte) ([]byte, bool) {
	if len(encoded) < compactQueryResultCompressionThreshold {
		return nil, false
	}
	var compressed bytes.Buffer
	writer, err := gzip.NewWriterLevel(&compressed, gzip.BestSpeed)
	if err != nil {
		return nil, false
	}
	if _, err = writer.Write(encoded); err != nil {
		_ = writer.Close()
		return nil, false
	}
	if err = writer.Close(); err != nil || compressed.Len()*4 >= len(encoded)*3 {
		return nil, false
	}
	return compressed.Bytes(), true
}

func compactPayloadExceedsIPCLimits(encoded []byte, compressed []byte, useGzip bool) bool {
	if compactQueryResultMaxRawJSONBytes > 0 && len(encoded) > compactQueryResultMaxRawJSONBytes {
		return true
	}
	wireBytes := len(encoded)
	if useGzip {
		// CompactQueryResult.EncodedData ([]byte) serializes as JSON Base64,
		// so the actual wire size is the Base64-encoded byte length.
		wireBytes = base64.StdEncoding.EncodedLen(len(compressed))
	}
	return compactQueryResultMaxWireBytes > 0 && wireBytes > compactQueryResultMaxWireBytes
}

func countCompactResultSetRows(sets []compactResultSetData) int {
	total := 0
	for _, set := range sets {
		total += len(set.RowValues)
	}
	return total
}

func trimCompactResultSetsByRowLimit(sets []compactResultSetData, maxRows int) ([]compactResultSetData, bool) {
	if maxRows < 0 || countCompactResultSetRows(sets) <= maxRows {
		return sets, false
	}
	trimmed := make([]compactResultSetData, len(sets))
	remaining := maxRows
	truncatedAny := false
	for index, set := range sets {
		copied := set
		rowCount := len(set.RowValues)
		if rowCount > remaining {
			if remaining > 0 {
				copied.RowValues = set.RowValues[:remaining]
			} else {
				copied.RowValues = [][]interface{}{}
			}
			copied.Truncated = true
			truncatedAny = true
			remaining = 0
		} else {
			if truncatedAny && rowCount > 0 {
				copied.RowValues = [][]interface{}{}
				copied.Truncated = true
			} else {
				remaining -= rowCount
			}
		}
		trimmed[index] = copied
	}
	return trimmed, true
}

// trimCompactResultSetsToIPCLimits 用二分搜索找到仍满足未压缩 JSON 与传输体积上限的
// 最大前缀行数，保证返回合法 JSON 且受裁剪结果集携带 Truncated=true。
func trimCompactResultSetsToIPCLimits(
	sets []compactResultSetData,
) ([]compactResultSetData, []byte, []byte, bool) {
	totalRows := countCompactResultSetRows(sets)
	if totalRows == 0 {
		encoded, err := json.Marshal(sets)
		if err != nil {
			return sets, nil, nil, false
		}
		compressed, useGzip := compressCompactQueryJSON(encoded)
		return sets, encoded, compressed, useGzip
	}

	bestSets, _ := trimCompactResultSetsByRowLimit(sets, 0)
	if len(bestSets) > 0 {
		bestSets[0].Truncated = true
	}
	bestEncoded, err := json.Marshal(bestSets)
	var bestCompressed []byte
	var bestUseGzip bool
	if err == nil {
		bestCompressed, bestUseGzip = compressCompactQueryJSON(bestEncoded)
	} else {
		bestEncoded = nil
	}

	low, high := 1, totalRows-1
	for low <= high {
		mid := low + (high-low)/2
		candidateSets, _ := trimCompactResultSetsByRowLimit(sets, mid)
		candidateEncoded, err := json.Marshal(candidateSets)
		if err != nil {
			high = mid - 1
			continue
		}
		candidateCompressed, candidateUseGzip := compressCompactQueryJSON(candidateEncoded)
		if compactPayloadExceedsIPCLimits(candidateEncoded, candidateCompressed, candidateUseGzip) {
			high = mid - 1
			continue
		}
		bestSets = candidateSets
		bestEncoded = candidateEncoded
		bestCompressed = candidateCompressed
		bestUseGzip = candidateUseGzip
		low = mid + 1
	}

	return bestSets, bestEncoded, bestCompressed, bestUseGzip
}
