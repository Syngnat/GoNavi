package app

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	runtime "GoNavi-Wails/internal/desktop"

	"github.com/xuri/excelize/v2"
)

type fakeTypedStreamExportDB struct {
	fakeExportQueryDB
	streamCols  []string
	streamTypes []string
	streamRows  [][]interface{}
}

func (f *fakeTypedStreamExportDB) StreamQuery(query string, consumer db.QueryStreamConsumer) error {
	return f.StreamQueryContext(context.Background(), query, consumer)
}

func (f *fakeTypedStreamExportDB) StreamQueryContext(_ context.Context, _ string, consumer db.QueryStreamConsumer) error {
	if err := consumer.SetColumns(f.streamCols); err != nil {
		return err
	}
	if typed, ok := consumer.(db.QueryStreamColumnTypeConsumer); ok && len(f.streamTypes) > 0 {
		if err := typed.SetColumnTypes(f.streamTypes); err != nil {
			return err
		}
	}
	valueConsumer, hasValueConsumer := consumer.(db.QueryStreamValueConsumer)
	for _, values := range f.streamRows {
		if hasValueConsumer {
			if err := valueConsumer.ConsumeRowValues(values); err != nil {
				return err
			}
			continue
		}
		row := make(map[string]interface{}, len(f.streamCols))
		for i, col := range f.streamCols {
			if i < len(values) {
				row[col] = values[i]
			}
		}
		if err := consumer.ConsumeRow(row); err != nil {
			return err
		}
	}
	return nil
}

type fakeReadOnlyColumnsExportDB struct {
	fakeExportQueryDB
	columnDefs []connection.ColumnDefinition
}

func (f *fakeReadOnlyColumnsExportDB) GetColumns(_, _ string) ([]connection.ColumnDefinition, error) {
	return f.columnDefs, nil
}

func (f *fakeReadOnlyColumnsExportDB) QueryReadOnlyContext(_ context.Context, _ string) ([]map[string]interface{}, []string, error) {
	return f.data, f.cols, nil
}

func TestIsXLSXNumericColumnType(t *testing.T) {
	cases := []struct {
		typeName string
		want     bool
	}{
		{typeName: "INT", want: true},
		{typeName: "INT(11)", want: true},
		{typeName: "INT(11) UNSIGNED", want: true},
		{typeName: "UNSIGNED BIGINT", want: true},
		{typeName: "BIGINT UNSIGNED", want: true},
		{typeName: "TINYINT(1)", want: true},
		{typeName: "DECIMAL(18, 2)", want: true},
		{typeName: "NUMERIC(10,0)", want: true},
		{typeName: "NUMBER(12, 2)", want: true},
		{typeName: "DOUBLE PRECISION", want: true},
		{typeName: "FLOAT8", want: true},
		{typeName: "Nullable(Int64)", want: true},
		{typeName: "Nullable(Decimal(18, 2))", want: true},
		{typeName: "UInt64", want: true},
		{typeName: "MONEY", want: true},
		{typeName: "VARCHAR", want: false},
		{typeName: "VARCHAR(255)", want: false},
		{typeName: "NVARCHAR(64)", want: false},
		{typeName: "VARCHAR2(128)", want: false},
		{typeName: "CHAR(1)", want: false},
		{typeName: "TEXT", want: false},
		{typeName: "LONGTEXT", want: false},
		{typeName: "CLOB", want: false},
		{typeName: "LowCardinality(String)", want: false},
		{typeName: "FixedString(16)", want: false},
		{typeName: "JSON", want: false},
		{typeName: "JSONB", want: false},
		{typeName: "DATE", want: false},
		{typeName: "DATETIME", want: false},
		{typeName: "TIMESTAMP", want: false},
		{typeName: "UUID", want: false},
		{typeName: "INT[]", want: false},
		{typeName: "DECIMAL(10,2)[]", want: false},
		{typeName: "", want: false},
	}
	for _, tc := range cases {
		t.Run(tc.typeName, func(t *testing.T) {
			if got := isXLSXNumericColumnType(tc.typeName); got != tc.want {
				t.Errorf("isXLSXNumericColumnType(%q) = %v, want %v", tc.typeName, got, tc.want)
			}
		})
	}
}

func TestXLSXExportPlanB_StreamingColumnTypesStylingAndRoundTrip(t *testing.T) {
	longJSON := `{"status":"ok","payload":"` + strings.Repeat("a", 320) + `"}`
	source := &fakeTypedStreamExportDB{
		streamCols:  []string{"id", "barcode", "del_flag", "result", "amount", "snowflake_id"},
		streamTypes: []string{"BIGINT", "VARCHAR", "CHAR", "TEXT", "DECIMAL", "BIGINT"},
		streamRows: [][]interface{}{
			{"42", "6901234567892", "1", longJSON, "19.95", "123456789012"},
			{"43", "12312312", "0", "1", "100", "6901234567892"},
		},
	}

	path := filepath.Join(t.TempDir(), "plan-b-stream.xlsx")
	file, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = file.Close() })

	// Include column reordering + case-insensitive comments to verify projection
	// preserves SQL column types and comment headers.
	options := ExportFileOptions{
		Format:  "xlsx",
		Columns: []string{"barcode", "id", "del_flag", "result", "amount", "snowflake_id"},
		ColumnComments: map[string]string{
			"BARCODE": "商品条形码",
			"ID":      "自增ID",
			"RESULT":  "返回结果",
		},
	}
	count, _, err := exportQueryResultToFile(file, source, connection.ConnectionConfig{Type: "mysql"}, "SELECT * FROM interaction_log", options, nil)
	if err != nil {
		t.Fatalf("exportQueryResultToFile failed: %v", err)
	}
	if count != 2 {
		t.Fatalf("exported row count = %d, want 2", count)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}

	sheetXML := readXLSXSheetXML(t, path)
	// Frozen header row + auto-fit cols + row heights.
	for _, fragment := range []string{
		`<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`,
		`<sheetFormatPr defaultRowHeight="22" customHeight="1"/>`,
		`<cols>`,
		`width="48" customWidth="1"`,
		`<row r="1" ht="26" customHeight="1">`,
		`<row r="2" ht="22" customHeight="1">`,
		`<row r="3" ht="22" customHeight="1">`,
		// Headers use style 1 (primary final) with case-insensitive comments.
		`<c r="A1" s="1" t="inlineStr"><is><t>商品条形码</t></is></c>`,
		`<c r="B1" s="1" t="inlineStr"><is><t>自增ID</t></is></c>`,
		`<c r="D1" s="1" t="inlineStr"><is><t>返回结果</t></is></c>`,
		// VARCHAR barcode stays text with '@' style (8/9), even for 8-digit "12312312".
		`<c r="A2" s="8" t="inlineStr"><is><t>6901234567892</t></is></c>`,
		`<c r="A3" s="9" t="inlineStr"><is><t>12312312</t></is></c>`,
		// BIGINT short id stays numeric with unified left+indent data style (6/7).
		`<c r="B2" s="6"><v>42</v></c>`,
		`<c r="B3" s="7"><v>43</v></c>`,
		// CHAR del_flag stays text with '@' style (8/9), never coerced to Excel number.
		`<c r="C2" s="8" t="inlineStr"><is><t>1</t></is></c>`,
		`<c r="C3" s="9" t="inlineStr"><is><t>0</t></is></c>`,
		// TEXT > 255 chars uses General text style (6), NEVER '@' (8), avoiding Excel '###'.
		`<c r="D2" s="6" t="inlineStr">`,
		// TEXT short numeric "1" uses '@' text style (9) on even row.
		`<c r="D3" s="9" t="inlineStr"><is><t>1</t></is></c>`,
		// DECIMAL stays numeric with unified left+indent data style (6/7).
		`<c r="E2" s="6"><v>19.95</v></c>`,
		`<c r="E3" s="7"><v>100</v></c>`,
		// BIGINT 12+ digits stays text with '@' style (8/9) to prevent scientific notation.
		`<c r="F2" s="8" t="inlineStr"><is><t>123456789012</t></is></c>`,
		`<c r="F3" s="9" t="inlineStr"><is><t>6901234567892</t></is></c>`,
	} {
		if !strings.Contains(sheetXML, fragment) {
			t.Errorf("sheet1.xml missing expected fragment %s\n%s", fragment, sheetXML)
		}
	}

	// Verify xl/styles.xml is valid OOXML and accepted by GoNavi's own importer.
	stylesBytes := readXLSXExportPart(t, path, "xl/styles.xml")
	var parsedStyles struct {
		XMLName xml.Name `xml:"http://schemas.openxmlformats.org/spreadsheetml/2006/main styleSheet"`
		Fills   []struct {
			Pattern struct {
				Type string `xml:"patternType,attr"`
			} `xml:"patternFill"`
		} `xml:"fills>fill"`
		CellXfs []struct {
			NumFmtID int `xml:"numFmtId,attr"`
		} `xml:"cellXfs>xf"`
	}
	if err := xml.Unmarshal(stylesBytes, &parsedStyles); err != nil {
		t.Fatalf("styles.xml invalid XML: %v", err)
	}
	if len(parsedStyles.Fills) < 5 || parsedStyles.Fills[0].Pattern.Type != "none" || parsedStyles.Fills[1].Pattern.Type != "gray125" {
		t.Fatalf("unexpected OOXML fills prefix: %+v", parsedStyles.Fills)
	}
	if len(parsedStyles.CellXfs) != 10 || parsedStyles.CellXfs[xlsxStyleDataNumericTextOdd].NumFmtID != 49 || parsedStyles.CellXfs[xlsxStyleDataNumericTextEven].NumFmtID != 49 {
		t.Fatalf("unexpected cellXfs: %+v", parsedStyles.CellXfs)
	}
	if strings.Contains(string(stylesBytes), `horizontal="right"`) {
		t.Fatalf("expected all cells to be left-aligned with indent, got right-aligned style in styles.xml")
	}
	if !strings.Contains(string(stylesBytes), `<alignment horizontal="left" vertical="center" indent="1"/>`) {
		t.Fatalf("expected left+indent alignment in styles.xml")
	}

	// Verify excelize opens the workbook cleanly and preserves exact values & cell types.
	book, err := excelize.OpenFile(path)
	if err != nil {
		t.Fatalf("excelize.OpenFile failed: %v", err)
	}
	defer book.Close()
	assertXLSXExportCell(t, book, "Sheet1", "A2", "6901234567892", excelize.CellTypeInlineString)
	assertXLSXExportCell(t, book, "Sheet1", "A3", "12312312", excelize.CellTypeInlineString)
	assertXLSXExportCell(t, book, "Sheet1", "B2", "42", excelize.CellTypeNumber)
	assertXLSXExportCell(t, book, "Sheet1", "C2", "1", excelize.CellTypeInlineString)
	assertXLSXExportCell(t, book, "Sheet1", "D2", longJSON, excelize.CellTypeInlineString)
	assertXLSXExportCell(t, book, "Sheet1", "E2", "19.95", excelize.CellTypeNumber)
	assertXLSXExportCell(t, book, "Sheet1", "F2", "123456789012", excelize.CellTypeInlineString)

	// Verify GoNavi's own XLSX style loader and streaming importer round-trip cleanly.
	zr, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	for _, entry := range zr.File {
		if entry.Name == "xl/styles.xml" {
			styleTable, err := loadXLSXStyles(entry)
			if err != nil {
				t.Fatalf("loadXLSXStyles failed: %v", err)
			}
			for styleIdx := 0; styleIdx < 10; styleIdx++ {
				kind, err := styleTable.temporalKind(styleIdx)
				if err != nil || kind != xlsxTemporalNone {
					t.Fatalf("style %d temporalKind = (%v, %v), want (none, nil)", styleIdx, kind, err)
				}
			}
		}
	}
	consumer := &recordingXLSXImportConsumer{}
	if err := streamXLSXImportFileWithOptions(path, consumer, ImportFileOptions{}); err != nil {
		t.Fatalf("streamXLSXImportFileWithOptions roundtrip failed: %v", err)
	}
	wantHeaders := []string{"商品条形码", "自增ID", "del_flag", "返回结果", "amount", "snowflake_id"}
	if !reflect.DeepEqual(consumer.columns, wantHeaders) {
		t.Fatalf("imported columns = %v, want %v", consumer.columns, wantHeaders)
	}
	if len(consumer.rows) != 2 || consumer.rows[0]["商品条形码"] != "6901234567892" || consumer.rows[1]["商品条形码"] != "12312312" {
		t.Fatalf("imported rows mismatch: %+v", consumer.rows)
	}
}

type recordingXLSXImportConsumer struct {
	columns []string
	rows    []map[string]interface{}
}

func (c *recordingXLSXImportConsumer) SetColumns(columns []string) error {
	c.columns = append([]string(nil), columns...)
	return nil
}

func (c *recordingXLSXImportConsumer) ConsumeRow(row map[string]interface{}) error {
	c.rows = append(c.rows, row)
	return nil
}

func TestXLSXExportPlanB_MaterializedCompressedAndReadOnlyTable(t *testing.T) {
	t.Run("materialized ExportDataWithOptions honors ColumnTypes", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "materialized.xlsx")
		f, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		rows := []map[string]interface{}{
			{"barcode": "12312312", "del_flag": "1", "qty": "5"},
		}
		err = writeRowsToFile(f, rows, []string{"barcode", "del_flag", "qty"}, ExportFileOptions{
			Format: "xlsx",
			ColumnTypes: map[string]string{
				"barcode":  "varchar(64)",
				"del_flag": "char(1)",
				"qty":      "int(11)",
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := f.Close(); err != nil {
			t.Fatal(err)
		}
		sheetXML := readXLSXSheetXML(t, path)
		for _, want := range []string{
			`<c r="A2" s="8" t="inlineStr"><is><t>12312312</t></is></c>`,
			`<c r="B2" s="8" t="inlineStr"><is><t>1</t></is></c>`,
			`<c r="C2" s="6"><v>5</v></c>`,
		} {
			if !strings.Contains(sheetXML, want) {
				t.Fatalf("sheet missing %s\n%s", want, sheetXML)
			}
		}
	})

	t.Run("compressed ExportDataWithOptions honors ColumnTypes", func(t *testing.T) {
		payload, err := json.Marshal([]map[string]interface{}{
			{"barcode": "12312312", "qty": 5},
		})
		if err != nil {
			t.Fatal(err)
		}
		var gzBuf bytes.Buffer
		gz := gzip.NewWriter(&gzBuf)
		if _, err := gz.Write(payload); err != nil {
			t.Fatal(err)
		}
		if err := gz.Close(); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(t.TempDir(), "compressed.xlsx")
		f, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		_, err = writeGzipBase64RowsToFileWithReporter(
			context.Background(),
			f,
			base64.StdEncoding.EncodeToString(gzBuf.Bytes()),
			[]string{"barcode", "qty"},
			ExportFileOptions{
				Format:      "xlsx",
				ColumnTypes: map[string]string{"barcode": "varchar(64)", "qty": "int"},
			},
			nil,
		)
		if err != nil {
			t.Fatal(err)
		}
		if err := f.Close(); err != nil {
			t.Fatal(err)
		}
		sheetXML := readXLSXSheetXML(t, path)
		if !strings.Contains(sheetXML, `<c r="A2" s="8" t="inlineStr"><is><t>12312312</t></is></c>`) {
			t.Fatalf("compressed export barcode not text:\n%s", sheetXML)
		}
		if !strings.Contains(sheetXML, `<c r="B2" s="6"><v>5</v></c>`) {
			t.Fatalf("compressed export qty not numeric:\n%s", sheetXML)
		}
	})

	t.Run("readonly ExportTableWithOptions loads GetColumns for Plan B", func(t *testing.T) {
		fakeDB := &fakeReadOnlyColumnsExportDB{
			fakeExportQueryDB: fakeExportQueryDB{
				cols: []string{"barcode", "qty"},
				data: []map[string]interface{}{
					{"barcode": "12312312", "qty": "9"},
				},
			},
			columnDefs: []connection.ColumnDefinition{
				{Name: "barcode", Type: "varchar(64)"},
				{Name: "qty", Type: "int(11)"},
			},
		}
		application := setupFakeDropTablesApp(t, fakeDB)
		path := filepath.Join(t.TempDir(), "readonly.xlsx")
		application.saveFileDialog = func(context.Context, runtime.SaveDialogOptions) (string, error) {
			return path, nil
		}
		cfg := connection.ConnectionConfig{
			Type:     "mysql",
			Host:     "127.0.0.1",
			Port:     3306,
			User:     "reader",
			Database: "shop",
			ReadOnly: true,
		}.WithResolvedSavedSnapshot()
		res := application.ExportTableWithOptions(cfg, "shop", "products", ExportFileOptions{
			Format:         "xlsx",
			ColumnComments: map[string]string{"BARCODE": "条形码"},
		})
		if !res.Success {
			t.Fatalf("ExportTableWithOptions failed: %s", res.Message)
		}
		sheetXML := readXLSXSheetXML(t, path)
		for _, want := range []string{
			`<c r="A1" s="1" t="inlineStr"><is><t>条形码</t></is></c>`,
			`<c r="A2" s="8" t="inlineStr"><is><t>12312312</t></is></c>`,
			`<c r="B2" s="6"><v>9</v></c>`,
		} {
			if !strings.Contains(sheetXML, want) {
				t.Fatalf("readonly table export missing %s\n%s", want, sheetXML)
			}
		}
	})
}
