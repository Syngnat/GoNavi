package app

import (
	"bytes"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"

	"github.com/xuri/excelize/v2"
)

func TestResolveExportColumnHeadersWithOptions(t *testing.T) {
	columns := []string{"id", "method_name", "same_name", "no_type"}
	comments := map[string]string{
		"ID":          "自增ID",
		"method_name": "执行的方法名称",
		"same_name":   "same_name",
		"no_type":     "无类型列",
	}
	types := map[string]string{
		"id":          "bigint",
		"METHOD_NAME": "varchar(255)",
		"same_name":   "char(1)",
	}

	cases := []struct {
		name string
		opts exportHeaderOptions
		want []string
	}{
		{
			name: "default name only",
			opts: exportHeaderOptions{},
			want: []string{"id", "method_name", "same_name", "no_type"},
		},
		{
			name: "legacy comments without mode defaults to comment",
			opts: exportHeaderOptions{columnComments: comments},
			want: []string{"自增ID", "执行的方法名称", "same_name", "无类型列"},
		},
		{
			name: "name with type",
			opts: exportHeaderOptions{
				columnHeaderMode:          exportColumnHeaderModeName,
				columnTypes:               types,
				includeColumnTypeInHeader: true,
			},
			want: []string{"id (bigint)", "method_name (varchar(255))", "same_name (char(1))", "no_type"},
		},
		{
			name: "comment only with type",
			opts: exportHeaderOptions{
				columnHeaderMode:          exportColumnHeaderModeComment,
				columnComments:            comments,
				columnTypes:               types,
				includeColumnTypeInHeader: true,
			},
			want: []string{"自增ID (bigint)", "执行的方法名称 (varchar(255))", "same_name (char(1))", "无类型列"},
		},
		{
			name: "comment and name without type",
			opts: exportHeaderOptions{
				columnHeaderMode: exportColumnHeaderModeCommentName,
				columnComments:   comments,
			},
			want: []string{"自增ID (id)", "执行的方法名称 (method_name)", "same_name", "无类型列 (no_type)"},
		},
		{
			name: "comment and name with type",
			opts: exportHeaderOptions{
				columnHeaderMode:          exportColumnHeaderModeCommentName,
				columnComments:            comments,
				columnTypes:               types,
				includeColumnTypeInHeader: true,
			},
			want: []string{
				"自增ID (id · bigint)",
				"执行的方法名称 (method_name · varchar(255))",
				"same_name (char(1))",
				"无类型列 (no_type)",
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := resolveExportColumnHeadersWithOptions(columns, tc.opts)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %#v, want %#v", got, tc.want)
			}
		})
	}
}

func TestExportStreamDeferredColumnTypeHeadersAcrossFormats(t *testing.T) {
	source := &fakeTypedStreamExportDB{
		streamCols:  []string{"id", "barcode"},
		streamTypes: []string{"BIGINT", "VARCHAR"},
		streamRows:  [][]interface{}{{"1", "6901234567892"}},
	}
	baseOpts := ExportFileOptions{
		ColumnComments:            map[string]string{"id": "主键", "barcode": "条形码"},
		ColumnHeaderMode:          exportColumnHeaderModeCommentName,
		IncludeColumnTypeInHeader: true,
	}
	wantHeaders := []string{"主键 (id · BIGINT)", "条形码 (barcode · VARCHAR)"}

	t.Run("xlsx", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "headers.xlsx")
		f, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		opts := baseOpts
		opts.Format = "xlsx"
		if _, _, err := exportQueryResultToFile(f, source, connection.ConnectionConfig{Type: "mysql"}, "SELECT * FROM t", opts, nil); err != nil {
			t.Fatalf("export xlsx failed: %v", err)
		}
		_ = f.Close()
		book, err := excelize.OpenFile(path)
		if err != nil {
			t.Fatal(err)
		}
		defer book.Close()
		rows, err := book.GetRows("Sheet1", excelize.Options{RawCellValue: true})
		if err != nil {
			t.Fatal(err)
		}
		wantXLSXRows := [][]string{
			{"主键", "条形码"},
			{"id", "barcode"},
			{"BIGINT", "VARCHAR"},
			{"1", "6901234567892"},
		}
		if !reflect.DeepEqual(rows, wantXLSXRows) {
			t.Fatalf("xlsx rows = %#v, want %#v", rows, wantXLSXRows)
		}
		sheetXML := readXLSXSheetXML(t, path)
		for _, fragment := range []string{
			`<pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/>`,
			`<selection pane="bottomLeft" activeCell="A4" sqref="A4"/>`,
			`<row r="1" ht="26" customHeight="1">`,
			`<row r="2" ht="21" customHeight="1">`,
			`<row r="3" ht="20" customHeight="1">`,
			`<row r="4" ht="22" customHeight="1">`,
			`<c r="A1" s="2" t="inlineStr"><is><t>主键</t></is></c>`,
			`<c r="A2" s="3" t="inlineStr"><is><t>id</t></is></c>`,
			`<c r="A3" s="5" t="inlineStr"><is><t>BIGINT</t></is></c>`,
			`<c r="A4" s="6"><v>1</v></c>`,
			`<c r="B4" s="8" t="inlineStr"><is><t>6901234567892</t></is></c>`,
		} {
			if !strings.Contains(sheetXML, fragment) {
				t.Errorf("sheet1.xml missing expected fragment %s\n%s", fragment, sheetXML)
			}
		}
	})

	for _, format := range []string{"csv", "md", "html"} {
		t.Run(format, func(t *testing.T) {
			var buf bytes.Buffer
			opts := baseOpts
			opts.Format = format
			if format == "csv" {
				opts.CSVEncoding = "utf-8"
			}
			if _, _, err := exportQueryResultToFile(&buf, source, connection.ConnectionConfig{Type: "mysql"}, "SELECT * FROM t", opts, nil); err != nil {
				t.Fatalf("export %s failed: %v", format, err)
			}
			out := buf.String()
			for _, header := range wantHeaders {
				if !strings.Contains(out, header) {
					t.Fatalf("%s output missing header %q:\n%s", format, header, out)
				}
			}
		})
	}
}

func TestCRFixes_IdentityNumericAndMultilineDisplayWidth(t *testing.T) {
	if !isXLSXNumericColumnType("INT IDENTITY(1,1)") {
		t.Fatal("INT IDENTITY(1,1) should be treated as numeric")
	}
	if !isXLSXNumericColumnType("BIGINT IDENTITY") {
		t.Fatal("BIGINT IDENTITY should be treated as numeric")
	}
	prettyJSON := "{\n  \"entity\": \"01234567890123456789\"\n}"
	width := xlsxDisplayWidth(prettyJSON, xlsxMaxColumnWidth)
	if width < 30 {
		t.Fatalf("expected multiline JSON width >= 30, got %d", width)
	}
}

func TestExportStreamPartialColumnTypesPreservesDDLAndDoesNotMutateCallerMap(t *testing.T) {
	source := &fakeTypedStreamExportDB{
		streamCols:  []string{"id", "order_cnt"},
		streamTypes: []string{"BIGINT", "DECIMAL"},
		streamRows:  [][]interface{}{{"1", "42"}},
	}
	callerTypes := map[string]string{"ID": "bigint(20)"}
	opts := ExportFileOptions{
		Format:                    "csv",
		CSVEncoding:               "utf-8",
		ColumnComments:            map[string]string{"id": "主键"},
		ColumnTypes:               callerTypes,
		ColumnHeaderMode:          exportColumnHeaderModeCommentName,
		IncludeColumnTypeInHeader: true,
	}

	var buf bytes.Buffer
	if _, _, err := exportQueryResultToFile(&buf, source, connection.ConnectionConfig{Type: "mysql"}, "SELECT id, COUNT(*) AS order_cnt FROM t", opts, nil); err != nil {
		t.Fatalf("export csv failed: %v", err)
	}
	firstLine := strings.Split(strings.TrimSpace(buf.String()), "\n")[0]
	wantLine := "主键 (id · bigint(20)),order_cnt (DECIMAL)"
	if firstLine != wantLine {
		t.Fatalf("csv header = %q, want %q", firstLine, wantLine)
	}
	if _, mutated := callerTypes["order_cnt"]; mutated {
		t.Fatalf("caller ColumnTypes map was mutated: %#v", callerTypes)
	}
}

func TestHiveExportConsumerForwardsColumnDefinitionTypesToHeaders(t *testing.T) {
	var buf bytes.Buffer
	writer, err := newExportFileWriter(&buf, ExportFileOptions{
		Format:                    "csv",
		CSVEncoding:               "utf-8",
		LosslessHive:              true,
		IncludeColumnTypeInHeader: true,
	})
	if err != nil {
		t.Fatalf("newExportFileWriter failed: %v", err)
	}
	consumer := &hiveExportConsumer{
		delegate:   writer,
		tableLabel: "orders",
	}
	if err := consumer.SetColumns([]string{"orders.id", "orders.barcode"}); err != nil {
		t.Fatalf("SetColumns failed: %v", err)
	}
	if err := consumer.SetColumnDefinitions([]connection.ColumnDefinition{
		{Name: "orders.id", Type: "bigint"},
		{Name: "orders.barcode", Type: "string"},
	}); err != nil {
		t.Fatalf("SetColumnDefinitions failed: %v", err)
	}
	if err := consumer.ConsumeRowValues([]interface{}{int64(1), "6901234567892"}); err != nil {
		t.Fatalf("ConsumeRowValues failed: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}

	firstLine := strings.Split(strings.TrimSpace(buf.String()), "\n")[0]
	wantLine := `"id (bigint)","barcode (string)"`
	if firstLine != wantLine {
		t.Fatalf("hive csv header = %q, want %q", firstLine, wantLine)
	}
}

func TestResolveXLSXExportHeaderRows(t *testing.T) {
	columns := []string{"id", "method_name", "remark"}
	comments := map[string]string{"id": "自增ID", "method_name": "方法名"}
	types := map[string]string{"id": "bigint", "method_name": "varchar(255)"}

	cases := []struct {
		name string
		opts exportHeaderOptions
		want []xlsxExportHeaderRow
	}{
		{
			name: "default name only",
			opts: exportHeaderOptions{},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"id", "method_name", "remark"}},
			},
		},
		{
			name: "comment only",
			opts: exportHeaderOptions{columnComments: comments},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"自增ID", "方法名", "remark"}},
			},
		},
		{
			name: "comment plus field name",
			opts: exportHeaderOptions{columnComments: comments, columnHeaderMode: exportColumnHeaderModeCommentName},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"自增ID", "方法名", "remark"}},
				{kind: xlsxHeaderRowFieldName, values: []string{"id", "method_name", "remark"}},
			},
		},
		{
			name: "comment plus field name collapses duplicate row when no comments exist",
			opts: exportHeaderOptions{columnHeaderMode: exportColumnHeaderModeCommentName},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"id", "method_name", "remark"}},
			},
		},
		{
			name: "name plus type",
			opts: exportHeaderOptions{columnTypes: types, includeColumnTypeInHeader: true},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"id", "method_name", "remark"}},
				{kind: xlsxHeaderRowFieldType, values: []string{"bigint", "varchar(255)", ""}},
			},
		},
		{
			name: "type row omitted when no column has type metadata",
			opts: exportHeaderOptions{includeColumnTypeInHeader: true},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"id", "method_name", "remark"}},
			},
		},
		{
			name: "comment plus field name plus type",
			opts: exportHeaderOptions{
				columnComments:            comments,
				columnTypes:               types,
				columnHeaderMode:          exportColumnHeaderModeCommentName,
				includeColumnTypeInHeader: true,
			},
			want: []xlsxExportHeaderRow{
				{kind: xlsxHeaderRowPrimary, values: []string{"自增ID", "方法名", "remark"}},
				{kind: xlsxHeaderRowFieldName, values: []string{"id", "method_name", "remark"}},
				{kind: xlsxHeaderRowFieldType, values: []string{"bigint", "varchar(255)", ""}},
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := resolveXLSXExportHeaderRows(columns, tc.opts)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %#v, want %#v", got, tc.want)
			}
		})
	}
}

func TestXLSXMultiRowHeaderSheetRotationAndZebraAlignment(t *testing.T) {
	source := &fakeTypedStreamExportDB{
		streamCols:  []string{"id", "name"},
		streamTypes: []string{"BIGINT", "VARCHAR"},
		streamRows: [][]interface{}{
			{"1", "alpha"},
			{"2", "beta"},
			{"3", "gamma"},
		},
	}
	path := filepath.Join(t.TempDir(), "multi_sheet.xlsx")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	opts := ExportFileOptions{
		Format:                    "xlsx",
		ColumnComments:            map[string]string{"id": "主键", "name": "名称"},
		ColumnHeaderMode:          exportColumnHeaderModeCommentName,
		IncludeColumnTypeInHeader: false,
		XLSXMaxRowsPerSheet:       2,
	}
	if _, _, err := exportQueryResultToFile(f, source, connection.ConnectionConfig{Type: "mysql"}, "SELECT id, name FROM t", opts, nil); err != nil {
		t.Fatalf("export xlsx failed: %v", err)
	}
	_ = f.Close()

	// 2 header rows -> freeze pane ySplit=2, topLeftCell=A3; first data row (Row 3) must still be white (s="6"), second (Row 4) zebra (s="7").
	for _, partName := range []string{"xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"} {
		sheetXML := string(readXLSXExportPart(t, path, partName))
		for _, fragment := range []string{
			`<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>`,
			`<c r="A1" s="2" t="inlineStr"><is><t>主键</t></is></c>`,
			`<c r="A2" s="4" t="inlineStr"><is><t>id</t></is></c>`,
			`<c r="A3" s="6">`,
		} {
			if !strings.Contains(sheetXML, fragment) {
				t.Errorf("%s missing expected fragment %s\n%s", partName, fragment, sheetXML)
			}
		}
	}
	sheet1XML := string(readXLSXExportPart(t, path, "xl/worksheets/sheet1.xml"))
	if !strings.Contains(sheet1XML, `<c r="A4" s="7"><v>2</v></c>`) {
		t.Fatalf("sheet1.xml row 4 should use even zebra style s=7:\n%s", sheet1XML)
	}
}
