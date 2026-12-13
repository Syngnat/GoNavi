package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"GoNavi-Wails/internal/connection"

	runtime "GoNavi-Wails/internal/desktop"
)

func readImportedConnectionConfigFile(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if info.Size() > connectionImportMaxFileBytes {
		return "", errConnectionImportFileTooLarge
	}

	content, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return string(content), nil
}

const allSupportedConnectionImportPattern = "*.gonavi-conn;*.json;*.ncx;*.xml;*.xlsx"

func buildImportConfigDialogOptions(source string, text connectionPackageTextFunc) runtime.OpenDialogOptions {
	if text == nil {
		text = defaultAppText
	}
	allSupported := runtime.FileFilter{
		DisplayName: text("file.backend.filter.all_supported_connections", nil),
		Pattern:     allSupportedConnectionImportPattern,
	}
	gonaviFilter := runtime.FileFilter{
		DisplayName: text("file.backend.filter.connection_package", nil),
		Pattern:     "*.gonavi-conn;*.json",
	}
	navicatFilter := runtime.FileFilter{
		DisplayName: text("file.backend.filter.navicat_connections", nil),
		Pattern:     "*.ncx",
	}
	dbeaverFilter := runtime.FileFilter{
		DisplayName: text("file.backend.filter.dbeaver_connections", nil),
		Pattern:     "*.json",
	}
	datagripFilter := runtime.FileFilter{
		DisplayName: text("file.backend.filter.datagrip_connections", nil),
		Pattern:     "*.xml",
	}
	workbenchFilter := runtime.FileFilter{
		DisplayName: text("file.backend.filter.mysql_workbench_connections", nil),
		Pattern:     "*.xml",
	}
	excelFilter := runtime.FileFilter{
		DisplayName: text("app.connection_package.excel.filter", nil),
		Pattern:     "*.xlsx",
	}
	allFiles := runtime.FileFilter{
		DisplayName: text("file.backend.filter.all_files_pattern", nil),
		Pattern:     "*.*",
	}

	normalized := strings.ToLower(strings.TrimSpace(source))
	titleKey := "file.backend.dialog.select_config_file"
	var filters []runtime.FileFilter

	switch normalized {
	case "gonavi":
		titleKey = "file.backend.dialog.import_gonavi"
		filters = []runtime.FileFilter{gonaviFilter, allSupported, allFiles}
	case "navicat":
		titleKey = "file.backend.dialog.import_navicat"
		filters = []runtime.FileFilter{navicatFilter, allSupported, allFiles}
	case "dbeaver":
		titleKey = "file.backend.dialog.import_dbeaver"
		filters = []runtime.FileFilter{dbeaverFilter, allSupported, allFiles}
	case "datagrip":
		titleKey = "file.backend.dialog.import_datagrip"
		filters = []runtime.FileFilter{datagripFilter, allSupported, allFiles}
	case "workbench":
		titleKey = "file.backend.dialog.import_workbench"
		filters = []runtime.FileFilter{workbenchFilter, allSupported, allFiles}
	case "excel":
		titleKey = "file.backend.dialog.import_excel"
		filters = []runtime.FileFilter{excelFilter, allSupported, allFiles}
	default:
		filters = []runtime.FileFilter{
			allSupported,
			gonaviFilter,
			navicatFilter,
			dbeaverFilter,
			datagripFilter,
			workbenchFilter,
			excelFilter,
			allFiles,
		}
	}

	return runtime.OpenDialogOptions{
		Title:   text(titleKey, nil),
		Filters: filters,
	}
}

func (a *App) ImportConfigFile() connection.QueryResult {
	return a.ImportConfigFileWithSource("all")
}

// ImportConfigFileWithSource 按用户指定的连接来源预置文件筛选器与对话框标题，
// 默认优先展示所有支持的连接格式，避免用户在系统对话框中看不到 .ncx / .json / .xml / .xlsx。
func (a *App) ImportConfigFileWithSource(source string) connection.QueryResult {
	selection, err := runtime.OpenFileDialog(a.ctx, buildImportConfigDialogOptions(source, a.appText))

	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}

	if selection == "" {
		return connection.QueryResult{Success: false, Message: "已取消"}
	}

	// Excel 是二进制格式，无法走文本导入通道：此处直接完成导入并以显式
	// 信封返回结果，由前端按信封标记分流到 Excel 落位逻辑。
	if strings.EqualFold(filepath.Ext(selection), ".xlsx") {
		if err := validateConnectionsExcelFileSize(selection); err != nil {
			return connection.QueryResult{Success: false, Message: localizedConnectionPackageMessage(a.appText, err)}
		}
		result, err := a.importConnectionsExcelFile(selection)
		if err != nil {
			return connection.QueryResult{Success: false, Message: localizedExcelImportError(a.appText, err)}
		}
		envelope, err := json.Marshal(connectionsExcelImportEnvelope{GonaviExcelImport: true, Result: result})
		if err != nil {
			return connection.QueryResult{Success: false, Message: err.Error()}
		}
		return connection.QueryResult{Success: true, Data: string(envelope)}
	}

	content, err := readImportedConnectionConfigFile(selection)
	if err != nil {
		return connection.QueryResult{Success: false, Message: localizedConnectionPackageMessage(a.appText, err)}
	}

	return connection.QueryResult{Success: true, Data: content}
}

func (a *App) ExportConnectionsPackage(options ConnectionExportOptions) connection.QueryResult {
	filename, err := a.showSaveFileDialog(runtime.SaveDialogOptions{
		Title:           a.appText("file.backend.dialog.export_connections", nil),
		DefaultFilename: "connections" + connectionPackageExtension,
		Filters: []runtime.FileFilter{
			{
				DisplayName: a.appText("file.backend.filter.connection_package", nil),
				Pattern:     "*.gonavi-conn",
			},
			{
				DisplayName: a.appText("app.connection_package.excel.filter", nil),
				Pattern:     "*.xlsx",
			},
		},
	})
	if err != nil || strings.TrimSpace(filename) == "" {
		return connection.QueryResult{Success: false, Message: "已取消"}
	}
	if strings.EqualFold(filepath.Ext(filename), ".xlsx") {
		return a.exportConnectionsExcelToPath(filename, options)
	}
	filename = normalizeConnectionPackageExportFilename(filename)

	content, err := a.buildExportedConnectionPackage(options)
	if err != nil {
		return connection.QueryResult{Success: false, Message: localizedConnectionPackageExportMessage(a.appText, err)}
	}
	if len(content) > connectionImportMaxFileBytes {
		return connection.QueryResult{Success: false, Message: localizedConnectionPackageExportMessage(a.appText, errConnectionImportFileTooLarge)}
	}
	if err := os.WriteFile(filename, content, 0o644); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	return connection.QueryResult{Success: true, Message: a.appText("file.backend.message.export_completed", nil)}
}

// ExportConnectionsPayload builds a recovery package for browser clients. The browser is
// responsible for saving it locally because a Web Server process cannot open its file dialog.
func (a *App) ExportConnectionsPayload(options ConnectionExportOptions) connection.QueryResult {
	content, err := a.buildExportedConnectionPackage(options)
	if err != nil {
		return connection.QueryResult{Success: false, Message: localizedConnectionPackageExportMessage(a.appText, err)}
	}
	if len(content) > connectionImportMaxFileBytes {
		return connection.QueryResult{Success: false, Message: localizedConnectionPackageExportMessage(a.appText, errConnectionImportFileTooLarge)}
	}
	return connection.QueryResult{
		Success: true,
		Message: a.appText("file.backend.message.export_completed", nil),
		Data:    string(content),
	}
}

func normalizeConnectionPackageExportFilename(filename string) string {
	trimmed := strings.TrimSpace(filename)
	if trimmed == "" {
		return ""
	}
	if strings.EqualFold(filepath.Ext(trimmed), connectionPackageExtension) {
		return trimmed
	}
	return trimmed + connectionPackageExtension
}
