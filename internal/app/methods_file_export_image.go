package app

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"GoNavi-Wails/internal/connection"
	runtime "GoNavi-Wails/internal/desktop"
)

const maxExportedImageBytes = 32 * 1024 * 1024

var (
	pngMagicHeader             = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	errExportedImageTooLarge   = errors.New("exported image is too large")
	errExportedImageInvalidPNG = errors.New("invalid png image payload")
)

func normalizeExportImageFormat(format string) (string, error) {
	normalized := strings.ToLower(strings.TrimSpace(format))
	if normalized == "" {
		normalized = "png"
	}
	if normalized != "png" {
		return "", fmt.Errorf("unsupported image export format: %s", format)
	}
	return normalized, nil
}

func decodeExportImagePayload(raw string, format string) ([]byte, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, errExportedImageInvalidPNG
	}
	if comma := strings.IndexByte(trimmed, ','); strings.HasPrefix(strings.ToLower(trimmed), "data:") && comma >= 0 {
		trimmed = strings.TrimSpace(trimmed[comma+1:])
	}
	if int64(base64.StdEncoding.DecodedLen(len(trimmed))) > maxExportedImageBytes {
		return nil, errExportedImageTooLarge
	}
	decoded, err := base64.StdEncoding.DecodeString(trimmed)
	if err != nil {
		return nil, fmt.Errorf("decode image payload: %w", err)
	}
	if int64(len(decoded)) > maxExportedImageBytes {
		return nil, errExportedImageTooLarge
	}
	if format == "png" && !bytes.HasPrefix(decoded, pngMagicHeader) {
		return nil, errExportedImageInvalidPNG
	}
	return decoded, nil
}

// ExportImageFile 把前端渲染好的图像（当前白名单仅限 PNG）写入文件。
// 桌面端弹出原生保存对话框，Web 端走统一文件下载通道。
func (a *App) ExportImageFile(defaultName string, base64Data string, format string) (result connection.QueryResult) {
	if a == nil {
		return connection.QueryResult{Success: false, Message: "application is unavailable"}
	}
	normalizedFormat, err := normalizeExportImageFormat(format)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	payload, err := decodeExportImagePayload(base64Data, normalizedFormat)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}

	fileName := buildExportedTextFileName(defaultName, normalizedFormat)
	var webTarget *webDownloadTarget
	target := ""
	if a.webRuntime {
		webTarget, err = a.newWebDownloadTarget(fileName, webDownloadMIMEForFormat(normalizedFormat))
		if err != nil {
			return connection.QueryResult{Success: false, Message: err.Error()}
		}
		target = webTarget.path
		defer func() { result = webTarget.finish(result) }()
	} else {
		target, err = a.showSaveFileDialog(runtime.SaveDialogOptions{
			Title:           a.appText("file.backend.dialog.export_data", nil),
			DefaultFilename: fileName,
			Filters:         exportFileDialogFilters(normalizedFormat),
		})
		if err != nil {
			return connection.QueryResult{Success: false, Message: err.Error()}
		}
		if strings.TrimSpace(target) == "" {
			return connection.QueryResult{Success: false, Message: "已取消"}
		}
		target, err = a.resolveExportDialogTargetPath(target, normalizedFormat)
		if err != nil {
			return connection.QueryResult{Success: false, Message: err.Error()}
		}
	}

	if err := writeSQLAuditExportAtomically(target, payload); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error()}
	}
	if webTarget != nil {
		return connection.QueryResult{Success: true, Data: map[string]string{
			"fileName": filepath.Base(fileName),
		}}
	}
	return connection.QueryResult{Success: true, Data: map[string]string{"path": target}}
}
