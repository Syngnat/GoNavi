package app

import (
	"context"
	"fmt"
	"io"
	"strconv"

	"GoNavi-Wails/internal/connection"
)

func newHiveAwareQueryFileWriter(ctx context.Context, output io.Writer, config connection.ConnectionConfig, options ExportFileOptions) (exportFileWriter, error) {
	options.LosslessHive = options.LosslessHive || resolveDDLDBType(config) == "hive"
	return newExportFileWriterWithContext(ctx, output, options)
}

func (w *xlsxExportFileWriter) consumeHiveValues(values []interface{}) error {
	if err := w.ensureSheetStarted(); err != nil {
		return err
	}
	if w.rowCount >= w.effectiveMaxDataRows() {
		if err := w.rotateSheet(); err != nil {
			return err
		}
	}
	if w.current == nil {
		return fmt.Errorf("xlsx sheet not initialized")
	}
	rowRef := strconv.Itoa(w.nextRow)
	if _, err := w.current.writer.WriteString("<row r=\"" + rowRef + "\"" + xlsxDataRowHeightAttr + ">"); err != nil {
		return err
	}
	evenRow := w.rowCount%2 == 1
	for i := range w.columns {
		var value interface{}
		if i < len(values) {
			value = values[i]
		}
		if value == nil {
			continue
		} // Absent cell is SQL NULL; an inlineStr empty cell is not.
		text := formatExportCellText(value)
		updateXLSXColumnWidth(w.current.colMaxWidths, i, text)
		if err := writeXLSXInlineStringCell(w.current.writer, w.columnRefs[i], rowRef, text, xlsxDataCellStyle(false, text, evenRow)); err != nil {
			return err
		}
	}
	if _, err := w.current.writer.WriteString("</row>"); err != nil {
		return err
	}
	w.nextRow++
	w.rowCount++
	return nil
}
