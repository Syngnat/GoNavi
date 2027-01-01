package app

import (
	"archive/zip"
	"bufio"
	"compress/flate"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"sync"

	"github.com/xuri/excelize/v2"
)

const (
	xlsxMainNamespace          = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
	xlsxRelationshipsNamespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
	xlsxPackageRelationshipsNS = "http://schemas.openxmlformats.org/package/2006/relationships"
	xlsxWorksheetType          = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"
	xlsxStylesType             = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"
	xlsxThemeType              = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme"
	xlsxWorkbookContentType    = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
	xlsxWorksheetContentType   = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"
	xlsxStylesContentType      = "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"
	xlsxThemeContentType       = "application/vnd.openxmlformats-officedocument.theme+xml"
	xlsxCoreContentType        = "application/vnd.openxmlformats-package.core-properties+xml"
	xlsxAppContentType         = "application/vnd.openxmlformats-officedocument.extended-properties+xml"
)

var (
	xlsxTemplatePartsOnce sync.Once
	xlsxTemplateParts     map[string][]byte
	xlsxTemplatePartsErr  error
	xlsxZipCopyBufferPool = sync.Pool{
		New: func() interface{} {
			return make([]byte, 1024*1024)
		},
	}
)

type xlsxExportTempSheet struct {
	name         string
	path         string
	file         io.WriteCloser
	writer       *bufio.Writer
	colMaxWidths []int
	headerRows   int
	closed       bool
}

type xlsxExportOutputFile interface {
	io.Writer
	Truncate(size int64) error
	Seek(offset int64, whence int) (int64, error)
}

type xlsxExportWriteOptions struct {
	tempDir        string
	budget         *webTransferBudget
	columnComments map[string]string
	columnTypes    map[string]string
	headerOptions  exportHeaderOptions
	textColumns    map[string]bool
}

type xlsxExportFileWriter struct {
	losslessHive   bool
	file           xlsxExportOutputFile
	tempDir        string
	budget         *webTransferBudget
	columns        []string
	headerRows     []xlsxExportHeaderRow
	columnTypes    map[string]string
	headerOptions  exportHeaderOptions
	columnRefs     []string
	textColumns    map[string]bool
	numericColumns []bool
	rowBuf         []string
	sheets         []*xlsxExportTempSheet
	current        *xlsxExportTempSheet
	sheetPending   bool
	nextRow        int
	sheetNo        int
	rowCount       int
	maxRows        int
}

func newXLSXExportFileWriter(f xlsxExportOutputFile, maxRowsPerSheet int, writeOptions ...xlsxExportWriteOptions) (*xlsxExportFileWriter, error) {
	if f == nil {
		return nil, fmt.Errorf("file required")
	}
	options := xlsxExportWriteOptions{}
	if len(writeOptions) > 0 {
		options = writeOptions[0]
	}
	headerOpts := options.headerOptions
	if len(headerOpts.columnComments) == 0 && len(options.columnComments) > 0 {
		headerOpts.columnComments = options.columnComments
	}
	if len(headerOpts.columnTypes) == 0 && len(options.columnTypes) > 0 {
		headerOpts.columnTypes = options.columnTypes
	}
	return &xlsxExportFileWriter{
		file:          f,
		tempDir:       options.tempDir,
		budget:        options.budget,
		maxRows:       normalizeXLSXRowsPerSheet(maxRowsPerSheet),
		columnTypes:   options.columnTypes,
		headerOptions: headerOpts,
		textColumns:   options.textColumns,
	}, nil
}

// SetTextColumns marks columns whose values must stay text cells. It is used by
// materialized exports, where every value is known before writing and a single
// non-numeric value therefore makes the whole column text.
func (w *xlsxExportFileWriter) SetTextColumns(columns map[string]bool) {
	w.textColumns = columns
}

// SetColumnTypes applies SQL driver DatabaseTypeName metadata emitted by the
// streaming query path before any data row is written. Any known non-numeric
// SQL column type (for example VARCHAR, CHAR, TEXT, CLOB, DATE) forces every
// cell in that column to export as text.
func (w *xlsxExportFileWriter) SetColumnTypes(types []string) error {
	for i, typeName := range types {
		if i >= len(w.numericColumns) {
			break
		}
		trimmed := strings.TrimSpace(typeName)
		if trimmed == "" {
			continue
		}
		if !isXLSXNumericColumnType(trimmed) {
			w.numericColumns[i] = false
		}
	}
	if w.sheetPending {
		w.headerOptions.mergeStreamColumnTypes(w.columns, types)
		w.headerRows = resolveXLSXExportHeaderRows(w.columns, w.headerOptions)
		return w.ensureSheetStarted()
	}
	return nil
}

func (w *xlsxExportFileWriter) effectiveMaxDataRows() int {
	const maxExcelSheetRows = 1048576
	headerCount := len(w.headerRows)
	if headerCount < 1 {
		headerCount = 1
	}
	limit := maxExcelSheetRows - headerCount
	if w.maxRows > 0 && w.maxRows < limit {
		return w.maxRows
	}
	return limit
}

func (w *xlsxExportFileWriter) ensureSheetStarted() error {
	if !w.sheetPending {
		return nil
	}
	w.sheetPending = false
	return w.rotateSheet()
}

func (w *xlsxExportFileWriter) SetColumns(columns []string) error {
	w.columns = append([]string(nil), columns...)
	w.headerRows = resolveXLSXExportHeaderRows(columns, w.headerOptions)
	w.columnRefs = make([]string, len(columns))
	w.numericColumns = make([]bool, len(columns))
	w.rowBuf = make([]string, len(columns))
	typedTextColumns := resolveXLSXTextColumnsFromTypes(columns, w.columnTypes)
	for i, column := range columns {
		ref, err := excelize.ColumnNumberToName(i + 1)
		if err != nil {
			return err
		}
		w.columnRefs[i] = ref
		w.numericColumns[i] = !w.textColumns[column] && !typedTextColumns[column]
	}
	if w.headerOptions.shouldDeferHeaderForStreamTypes(columns) {
		w.sheetPending = true
		return nil
	}
	return w.rotateSheet()
}

func (w *xlsxExportFileWriter) rotateSheet() error {
	if err := w.closeCurrentSheet(); err != nil {
		return err
	}

	tmpFile, err := os.CreateTemp(w.tempDir, "gonavi-export-sheet-*.xml")
	if err != nil {
		return err
	}
	var sheetFile io.WriteCloser = tmpFile
	if w.budget != nil {
		managed, managedErr := newWebTransferFile(tmpFile, w.budget)
		if managedErr != nil {
			_ = tmpFile.Close()
			_ = os.Remove(tmpFile.Name())
			return managedErr
		}
		sheetFile = managed
	}

	headerRowCount := len(w.headerRows)
	if headerRowCount < 1 {
		headerRowCount = 1
	}
	sheet := &xlsxExportTempSheet{
		name:         fmt.Sprintf("Sheet%d", w.sheetNo+1),
		path:         tmpFile.Name(),
		file:         sheetFile,
		writer:       bufio.NewWriterSize(sheetFile, 1024*256),
		colMaxWidths: make([]int, len(w.columns)),
		headerRows:   headerRowCount,
	}

	w.sheetNo++
	w.current = sheet
	w.sheets = append(w.sheets, sheet)
	w.rowCount = 0
	w.nextRow = headerRowCount + 1
	return w.writeHeaderRows(w.headerRows)
}

func (w *xlsxExportFileWriter) ConsumeRow(row map[string]interface{}) error {
	if err := w.ensureSheetStarted(); err != nil {
		return err
	}
	if w.losslessHive {
		values := make([]interface{}, len(w.columns))
		for i, name := range w.columns {
			values[i] = row[name]
		}
		return w.consumeHiveValues(values)
	}
	if w.rowCount >= w.effectiveMaxDataRows() {
		if err := w.rotateSheet(); err != nil {
			return err
		}
	}

	values := w.rowBuf
	for i, col := range w.columns {
		val := row[col]
		if val == nil {
			values[i] = ""
			continue
		}
		values[i] = formatExportCellText(val)
	}
	if err := w.writeDataRow(w.nextRow, values); err != nil {
		return err
	}
	w.nextRow++
	w.rowCount++
	return nil
}

func (w *xlsxExportFileWriter) ConsumeRowValues(values []interface{}) error {
	if err := w.ensureSheetStarted(); err != nil {
		return err
	}
	if w.losslessHive {
		return w.consumeHiveValues(values)
	}
	if w.rowCount >= w.effectiveMaxDataRows() {
		if err := w.rotateSheet(); err != nil {
			return err
		}
	}

	record := w.rowBuf
	for i := range w.columns {
		var value interface{}
		if i < len(values) {
			value = values[i]
		}
		if value == nil {
			record[i] = ""
			continue
		}
		record[i] = formatExportCellText(value)
	}
	if err := w.writeDataRow(w.nextRow, record); err != nil {
		return err
	}
	w.nextRow++
	w.rowCount++
	return nil
}

func (w *xlsxExportFileWriter) Close() error {
	if err := w.ensureSheetStarted(); err != nil {
		_ = w.cleanupTempSheets()
		return err
	}
	if err := w.closeCurrentSheet(); err != nil {
		_ = w.cleanupTempSheets()
		return err
	}
	if len(w.sheets) == 0 {
		return w.cleanupTempSheets()
	}

	if err := w.file.Truncate(0); err != nil {
		_ = w.cleanupTempSheets()
		return err
	}
	if _, err := w.file.Seek(0, 0); err != nil {
		_ = w.cleanupTempSheets()
		return err
	}

	zipBuf := bufio.NewWriterSize(w.file, 256*1024)
	zw := zip.NewWriter(zipBuf)
	zw.RegisterCompressor(zip.Deflate, func(out io.Writer) (io.WriteCloser, error) {
		return flate.NewWriter(out, flate.BestSpeed)
	})

	if err := writeXLSXZipFile(zw, w.sheets); err != nil {
		_ = zw.Close()
		_ = w.cleanupTempSheets()
		return err
	}
	zipErr := zw.Close()
	if flushErr := zipBuf.Flush(); flushErr != nil && zipErr == nil {
		zipErr = flushErr
	}
	cleanupErr := w.cleanupTempSheets()
	if zipErr != nil {
		return zipErr
	}
	return cleanupErr
}

func (w *xlsxExportFileWriter) closeCurrentSheet() error {
	if w.current == nil || w.current.closed {
		return nil
	}
	if err := w.current.writer.Flush(); err != nil {
		return err
	}
	if err := w.current.file.Close(); err != nil {
		return err
	}
	w.current.closed = true
	w.current = nil
	return nil
}

func (w *xlsxExportFileWriter) cleanupTempSheets() error {
	var firstErr error
	for _, sheet := range w.sheets {
		if sheet == nil {
			continue
		}
		if !sheet.closed && sheet.file != nil {
			if err := sheet.writer.Flush(); err != nil && firstErr == nil {
				firstErr = err
			}
			if err := sheet.file.Close(); err != nil && firstErr == nil {
				firstErr = err
			}
			sheet.closed = true
		}
		if sheet.path != "" {
			if err := os.Remove(sheet.path); err != nil && !os.IsNotExist(err) && firstErr == nil {
				firstErr = err
			}
		}
	}
	return firstErr
}

func (w *xlsxExportFileWriter) writeHeaderRows(rows []xlsxExportHeaderRow) error {
	if w.current == nil {
		return fmt.Errorf("xlsx sheet not initialized")
	}
	for idx, row := range rows {
		rowRef := strconv.Itoa(idx + 1)
		styleIdx, heightAttr := xlsxHeaderRowStyleAndHeight(row.kind, idx == len(rows)-1)
		if _, err := w.current.writer.WriteString(`<row r="` + rowRef + `"` + heightAttr + `>`); err != nil {
			return err
		}
		for i, value := range row.values {
			updateXLSXColumnWidth(w.current.colMaxWidths, i, value)
			if err := writeXLSXInlineStringCell(w.current.writer, w.columnRefs[i], rowRef, value, styleIdx); err != nil {
				return err
			}
		}
		if _, err := w.current.writer.WriteString(`</row>`); err != nil {
			return err
		}
	}
	return nil
}

func (w *xlsxExportFileWriter) writeDataRow(rowNumber int, values []string) error {
	if w.current == nil {
		return fmt.Errorf("xlsx sheet not initialized")
	}
	rowRef := strconv.Itoa(rowNumber)
	if _, err := w.current.writer.WriteString(`<row r="`); err != nil {
		return err
	}
	if _, err := w.current.writer.WriteString(rowRef); err != nil {
		return err
	}
	if _, err := w.current.writer.WriteString(`"` + xlsxDataRowHeightAttr + `>`); err != nil {
		return err
	}
	// First data row (rowCount == 0) is always clean white regardless of header row count.
	evenRow := w.rowCount%2 == 1
	for i, value := range values {
		updateXLSXColumnWidth(w.current.colMaxWidths, i, value)
		numeric := i < len(w.numericColumns) && w.numericColumns[i]
		if err := writeXLSXCell(w.current.writer, w.columnRefs[i], rowRef, value, numeric, evenRow); err != nil {
			return err
		}
	}
	_, err := w.current.writer.WriteString(`</row>`)
	return err
}

func writeXLSXZipFile(zw *zip.Writer, sheets []*xlsxExportTempSheet) error {
	parts, err := loadXLSXTemplateParts()
	if err != nil {
		return err
	}

	if err := writeZipBytes(zw, "[Content_Types].xml", buildXLSXContentTypes(len(sheets))); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "_rels/.rels", parts["_rels/.rels"]); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "docProps/app.xml", parts["docProps/app.xml"]); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "docProps/core.xml", parts["docProps/core.xml"]); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "xl/workbook.xml", buildXLSXWorkbookXML(sheets)); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "xl/_rels/workbook.xml.rels", buildXLSXWorkbookRels(sheets)); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "xl/styles.xml", buildXLSXExportStylesXML()); err != nil {
		return err
	}
	if err := writeZipBytes(zw, "xl/theme/theme1.xml", parts["xl/theme/theme1.xml"]); err != nil {
		return err
	}
	for idx, sheet := range sheets {
		if err := writeXLSXSheetZipPart(zw, fmt.Sprintf("xl/worksheets/sheet%d.xml", idx+1), sheet); err != nil {
			return err
		}
	}
	return nil
}

func loadXLSXTemplateParts() (map[string][]byte, error) {
	xlsxTemplatePartsOnce.Do(func() {
		workbook := excelize.NewFile()
		defer workbook.Close()

		required := []string{
			"_rels/.rels",
			"docProps/app.xml",
			"docProps/core.xml",
			"xl/theme/theme1.xml",
		}
		xlsxTemplateParts = make(map[string][]byte, len(required))
		for _, path := range required {
			value, ok := workbook.Pkg.Load(path)
			if !ok {
				xlsxTemplatePartsErr = fmt.Errorf("xlsx template part missing: %s", path)
				return
			}
			xlsxTemplateParts[path] = append([]byte(nil), value.([]byte)...)
		}
	})
	return xlsxTemplateParts, xlsxTemplatePartsErr
}

func writeZipBytes(zw *zip.Writer, name string, content []byte) error {
	writer, err := zw.Create(name)
	if err != nil {
		return err
	}
	_, err = writer.Write(content)
	return err
}

func writeXLSXSheetZipPart(zw *zip.Writer, name string, sheet *xlsxExportTempSheet) error {
	writer, err := zw.Create(name)
	if err != nil {
		return err
	}
	if err := writeXLSXSheetPrefix(writer, sheet.colMaxWidths, sheet.headerRows); err != nil {
		return err
	}
	file, err := os.Open(sheet.path)
	if err != nil {
		return err
	}
	defer file.Close()
	buffer := xlsxZipCopyBufferPool.Get().([]byte)
	defer xlsxZipCopyBufferPool.Put(buffer)
	if _, err := io.CopyBuffer(writer, file, buffer); err != nil {
		return err
	}
	return writeXLSXSheetSuffix(writer)
}

func buildXLSXContentTypes(sheetCount int) []byte {
	var builder strings.Builder
	builder.Grow(1024 + sheetCount*128)
	builder.WriteString(`<?xml version="1.0" encoding="UTF-8"?>`)
	builder.WriteString(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`)
	builder.WriteString(`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`)
	builder.WriteString(`<Default Extension="xml" ContentType="application/xml"/>`)
	builder.WriteString(`<Override PartName="/xl/workbook.xml" ContentType="` + xlsxWorkbookContentType + `"/>`)
	builder.WriteString(`<Override PartName="/xl/styles.xml" ContentType="` + xlsxStylesContentType + `"/>`)
	builder.WriteString(`<Override PartName="/xl/theme/theme1.xml" ContentType="` + xlsxThemeContentType + `"/>`)
	builder.WriteString(`<Override PartName="/docProps/core.xml" ContentType="` + xlsxCoreContentType + `"/>`)
	builder.WriteString(`<Override PartName="/docProps/app.xml" ContentType="` + xlsxAppContentType + `"/>`)
	for i := 1; i <= sheetCount; i++ {
		builder.WriteString(`<Override PartName="/xl/worksheets/sheet`)
		builder.WriteString(strconv.Itoa(i))
		builder.WriteString(`.xml" ContentType="`)
		builder.WriteString(xlsxWorksheetContentType)
		builder.WriteString(`"/>`)
	}
	builder.WriteString(`</Types>`)
	return []byte(builder.String())
}

func buildXLSXWorkbookXML(sheets []*xlsxExportTempSheet) []byte {
	var builder strings.Builder
	builder.Grow(512 + len(sheets)*96)
	builder.WriteString(`<?xml version="1.0" encoding="UTF-8"?>`)
	builder.WriteString(`<workbook xmlns="` + xlsxMainNamespace + `" xmlns:r="` + xlsxRelationshipsNamespace + `">`)
	// sheetView refers to this view by index; workbookView has no workbookViewId attribute.
	builder.WriteString(`<bookViews><workbookView/></bookViews>`)
	builder.WriteString(`<sheets>`)
	for i, sheet := range sheets {
		builder.WriteString(`<sheet name="`)
		builder.WriteString(sheet.name)
		builder.WriteString(`" sheetId="`)
		builder.WriteString(strconv.Itoa(i + 1))
		builder.WriteString(`" r:id="rId`)
		builder.WriteString(strconv.Itoa(i + 1))
		builder.WriteString(`"/>`)
	}
	builder.WriteString(`</sheets>`)
	builder.WriteString(`</workbook>`)
	return []byte(builder.String())
}

func buildXLSXWorkbookRels(sheets []*xlsxExportTempSheet) []byte {
	var builder strings.Builder
	builder.Grow(512 + len(sheets)*160)
	builder.WriteString(`<?xml version="1.0" encoding="UTF-8"?>`)
	builder.WriteString(`<Relationships xmlns="` + xlsxPackageRelationshipsNS + `">`)
	for i := range sheets {
		builder.WriteString(`<Relationship Id="rId`)
		builder.WriteString(strconv.Itoa(i + 1))
		builder.WriteString(`" Type="`)
		builder.WriteString(xlsxWorksheetType)
		builder.WriteString(`" Target="worksheets/sheet`)
		builder.WriteString(strconv.Itoa(i + 1))
		builder.WriteString(`.xml"/>`)
	}
	builder.WriteString(`<Relationship Id="rId`)
	builder.WriteString(strconv.Itoa(len(sheets) + 1))
	builder.WriteString(`" Type="`)
	builder.WriteString(xlsxStylesType)
	builder.WriteString(`" Target="styles.xml"/>`)
	builder.WriteString(`<Relationship Id="rId`)
	builder.WriteString(strconv.Itoa(len(sheets) + 2))
	builder.WriteString(`" Type="`)
	builder.WriteString(xlsxThemeType)
	builder.WriteString(`" Target="theme/theme1.xml"/>`)
	builder.WriteString(`</Relationships>`)
	return []byte(builder.String())
}
