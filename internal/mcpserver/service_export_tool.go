package mcpserver

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/xuri/excelize/v2"
)

const (
	defaultExportMaxRows = 5000
	hardExportMaxRows    = 50000
)

var exportSafeNamePattern = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

type exportQueryToFileArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	SQL          string `json:"sql" jsonschema:"待导出的单条只读查询 SQL"`
	Format       string `json:"format,omitempty" jsonschema:"导出格式：csv（默认）、jsonl 或 xlsx"`
	FileName     string `json:"fileName,omitempty" jsonschema:"可选输出文件名（不含目录路径），文件将安全写入 GoNavi 托管导出目录"`
	MaxRows      int    `json:"maxRows,omitempty" jsonschema:"最大导出行数，默认 5000，上限 50000"`
}

type exportQueryToFileResult struct {
	ConnectionID string `json:"connectionId"`
	DBName       string `json:"dbName,omitempty"`
	FilePath     string `json:"filePath"`
	Format       string `json:"format"`
	RowCount     int    `json:"rowCount"`
	ColumnCount  int    `json:"columnCount"`
	Bytes        int64  `json:"bytes"`
	Truncated    bool   `json:"truncated,omitempty"`
}

// ExportQueryToFile executes a read-only SQL query with result masking and writes rows to CSV/JSONL/XLSX inside GoNavi's managed export directory.
func (s *Service) ExportQueryToFile(ctx context.Context, req *mcp.CallToolRequest, args exportQueryToFileArgs) (*mcp.CallToolResult, exportQueryToFileResult, error) {
	ctx, _ = withSQLAuditContext(ctx, req)
	view, errRes := s.resolveConnectionContext(ctx, args.ConnectionID)
	if errRes != nil {
		return errRes, exportQueryToFileResult{}, nil
	}
	sqlText := strings.TrimSpace(args.SQL)
	if sqlText == "" {
		return toolError("sql 不能为空"), exportQueryToFileResult{}, nil
	}
	inspection := s.backend.InspectSQL(view.Config.Type, sqlText)
	if inspection.StatementCount != 1 || !inspection.ReadOnly {
		return toolError("export_query_to_file 仅支持单条只读查询语句，禁止写入或 DDL"), exportQueryToFileResult{}, nil
	}
	if err := s.backend.AuthorizeSQLConnection(view.Config, sqlText); err != nil {
		return toolError("连接安全策略拒绝导出查询: %s", strings.TrimSpace(err.Error())), exportQueryToFileResult{}, nil
	}
	maskSettings, fence, err := s.effectiveResultMaskingForConnection(view)
	if err != nil {
		return toolError("加载脱敏配置失败: %v", err), exportQueryToFileResult{}, nil
	}
	if fence.Mode == ai.FenceModeSchemaOnly {
		return toolError("连接 %q 已启用 AI 隐私围栏「仅结构模式」，禁止导出表数据", view.Name), exportQueryToFileResult{}, nil
	}

	format, maxRows, fmtErr := normalizeExportOptions(args.Format, args.MaxRows)
	if fmtErr != nil {
		return toolError("%s", fmtErr.Error()), exportQueryToFileResult{}, nil
	}

	dbName := effectiveDBName(args.DBName, view.Config)
	// Request maxRows+1 to detect truncation accurately.
	queryRes, effectiveDialect := s.executeAuthorizedSQL(ctx, view, dbName, sqlText, false, maxRows+1)
	if !queryRes.Success {
		return toolError("查询导出数据失败: %s", strings.TrimSpace(queryRes.Message)), exportQueryToFileResult{}, nil
	}
	columns, rows, truncated, decodeErr := extractMaskedExportRows(queryRes.Data, maskSettings, effectiveDialect, view.Config.Type, sqlText, maxRows)
	if decodeErr != nil {
		return toolError("%s", decodeErr.Error()), exportQueryToFileResult{}, nil
	}

	exportDir, dirErr := ensurePrivateExportDir(s.backend)
	if dirErr != nil {
		return toolError("创建导出目录失败: %v", dirErr), exportQueryToFileResult{}, nil
	}
	targetPath := filepath.Join(exportDir, sanitizeExportFileName(args.FileName, format))
	writtenBytes, err := writeExportFileAtomically(targetPath, format, columns, rows)
	if err != nil {
		return toolError("写入导出文件失败: %v", err), exportQueryToFileResult{}, nil
	}

	return successResult(), exportQueryToFileResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		FilePath:     targetPath,
		Format:       format,
		RowCount:     len(rows),
		ColumnCount:  len(columns),
		Bytes:        writtenBytes,
		Truncated:    truncated,
	}, nil
}

func normalizeExportOptions(rawFormat string, rawMaxRows int) (string, int, error) {
	format := strings.ToLower(strings.TrimSpace(rawFormat))
	if format == "" {
		format = "csv"
	}
	if format != "csv" && format != "jsonl" && format != "xlsx" {
		return "", 0, fmt.Errorf("不支持的导出格式 %q（可选：csv、jsonl、xlsx）", rawFormat)
	}
	maxRows := rawMaxRows
	if maxRows <= 0 {
		maxRows = defaultExportMaxRows
	}
	if maxRows > hardExportMaxRows {
		maxRows = hardExportMaxRows
	}
	return format, maxRows, nil
}

func extractMaskedExportRows(
	rawData any,
	maskSettings ai.ResultMaskingSettings,
	effectiveDialect string,
	fallbackDialect string,
	sqlText string,
	maxRows int,
) ([]string, []map[string]interface{}, bool, error) {
	resultSets, err := decodeResultSets(rawData)
	if err != nil {
		return nil, nil, false, fmt.Errorf("解析查询结果失败: %v", err)
	}
	if strings.TrimSpace(effectiveDialect) == "" {
		effectiveDialect = fallbackDialect
	}
	resultSets = maskResultSets(maskSettings, effectiveDialect, sqlText, resultSets)
	if len(resultSets) == 0 {
		return nil, nil, false, nil
	}
	columns := resultSets[0].Columns
	rows := resultSets[0].Rows
	truncated := len(rows) > maxRows
	if truncated {
		rows = rows[:maxRows]
	}
	return columns, rows, truncated, nil
}

func ensurePrivateExportDir(backend Backend) (string, error) {
	exportDir := filepath.Join(os.TempDir(), "gonavi-mcp-exports")
	if eb, ok := backend.(exportDirBackend); ok {
		if root := strings.TrimSpace(eb.MCPExportRootDir()); root != "" {
			exportDir = root
		}
	}
	if err := os.MkdirAll(exportDir, 0o700); err != nil {
		return "", err
	}
	_ = os.Chmod(exportDir, 0o700)
	return exportDir, nil
}

func generateDefaultExportBaseName() string {
	stamp := strings.ReplaceAll(time.Now().Format("20060102-150405.000"), ".", "-")
	var nonce [4]byte
	if _, err := rand.Read(nonce[:]); err == nil {
		return fmt.Sprintf("gonavi-export-%s-%s", stamp, hex.EncodeToString(nonce[:]))
	}
	return fmt.Sprintf("gonavi-export-%s-%d", stamp, time.Now().UnixNano()%1_000_000)
}

func sanitizeExportFileName(raw string, format string) string {
	base := filepath.Base(strings.TrimSpace(raw))
	if base == "" || base == "." || base == string(filepath.Separator) {
		base = generateDefaultExportBaseName()
	}
	base = exportSafeNamePattern.ReplaceAllString(base, "_")
	base = strings.TrimLeft(base, ".")
	if base == "" {
		base = generateDefaultExportBaseName()
	}
	ext := "." + format
	if !strings.HasSuffix(strings.ToLower(base), ext) {
		base += ext
	}
	return base
}

// sanitizeSpreadsheetFormulaText neutralizes leading formula trigger characters (=, +, -, @, \t, \r)
// while keeping plain numeric literals (such as -42 or -3.14) intact.
func sanitizeSpreadsheetFormulaText(text string) string {
	if text == "" {
		return ""
	}
	switch text[0] {
	case '=', '@', '\t', '\r':
		return "'" + text
	case '+', '-':
		if parsed, err := strconv.ParseFloat(text, 64); err == nil && !math.IsNaN(parsed) && !math.IsInf(parsed, 0) {
			return text
		}
		return "'" + text
	default:
		return text
	}
}

func sanitizeSpreadsheetCellValue(val any) any {
	val = connection.NormalizeJSONFloats(val)
	if s, ok := val.(string); ok {
		return sanitizeSpreadsheetFormulaText(s)
	}
	return val
}

func writeExportFileAtomically(targetPath string, format string, columns []string, rows []map[string]interface{}) (int64, error) {
	dir := filepath.Dir(targetPath)
	tmpFile, err := os.CreateTemp(dir, ".gonavi-export-*."+format)
	if err != nil {
		return 0, err
	}
	tmpPath := tmpFile.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()
	if err := tmpFile.Chmod(0o600); err != nil {
		_ = tmpFile.Close()
		return 0, err
	}

	switch format {
	case "csv":
		if err := writeCSVExportToFile(tmpFile, columns, rows); err != nil {
			_ = tmpFile.Close()
			return 0, err
		}
	case "jsonl":
		if err := writeJSONLExportToFile(tmpFile, rows); err != nil {
			_ = tmpFile.Close()
			return 0, err
		}
	case "xlsx":
		if err := tmpFile.Close(); err != nil {
			return 0, err
		}
		if err := writeXLSXExportToPath(tmpPath, columns, rows); err != nil {
			return 0, err
		}
		if err := os.Chmod(tmpPath, 0o600); err != nil {
			return 0, err
		}
	default:
		_ = tmpFile.Close()
		return 0, fmt.Errorf("unsupported format %q", format)
	}

	if format != "xlsx" {
		if err := tmpFile.Sync(); err != nil {
			_ = tmpFile.Close()
			return 0, err
		}
		if err := tmpFile.Close(); err != nil {
			return 0, err
		}
	}
	if err := replaceExportFile(tmpPath, targetPath); err != nil {
		return 0, err
	}
	cleanupTmp = false
	_ = os.Chmod(targetPath, 0o600)
	info, err := os.Stat(targetPath)
	if err != nil {
		return 0, err
	}
	return info.Size(), nil
}

func replaceExportFile(tmpPath string, targetPath string) error {
	if err := os.Rename(tmpPath, targetPath); err == nil {
		return nil
	}
	_ = os.Remove(targetPath)
	return os.Rename(tmpPath, targetPath)
}

func writeCSVExportToFile(f *os.File, columns []string, rows []map[string]interface{}) error {
	w := csv.NewWriter(f)
	safeHeaders := make([]string, len(columns))
	for i, col := range columns {
		safeHeaders[i] = sanitizeSpreadsheetFormulaText(col)
	}
	if err := w.Write(safeHeaders); err != nil {
		return err
	}
	record := make([]string, len(columns))
	for _, row := range rows {
		for i, col := range columns {
			if val, ok := row[col]; ok && val != nil {
				record[i] = sanitizeSpreadsheetFormulaText(fmt.Sprint(val))
			} else {
				record[i] = ""
			}
		}
		if err := w.Write(record); err != nil {
			return err
		}
	}
	w.Flush()
	return w.Error()
}

func writeJSONLExportToFile(f *os.File, rows []map[string]interface{}) error {
	enc := json.NewEncoder(f)
	for _, row := range rows {
		if err := enc.Encode(connection.NormalizeJSONFloats(row)); err != nil {
			return err
		}
	}
	return nil
}

func writeXLSXExportToPath(path string, columns []string, rows []map[string]interface{}) error {
	workbook := excelize.NewFile()
	defer workbook.Close()
	const sheetName = "Sheet1"
	headers := make([]interface{}, len(columns))
	for i, col := range columns {
		headers[i] = sanitizeSpreadsheetFormulaText(col)
	}
	if err := workbook.SetSheetRow(sheetName, "A1", &headers); err != nil {
		return err
	}
	values := make([]interface{}, len(columns))
	for rIdx, row := range rows {
		for cIdx, col := range columns {
			values[cIdx] = sanitizeSpreadsheetCellValue(row[col])
		}
		cell, err := excelize.CoordinatesToCellName(1, rIdx+2)
		if err != nil {
			return err
		}
		if err := workbook.SetSheetRow(sheetName, cell, &values); err != nil {
			return err
		}
	}
	return workbook.SaveAs(path)
}
