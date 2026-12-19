package app

import (
	"os"
	"strings"
	"testing"
)

func TestFormatExportCellText_DateOnlyAndTimeOnlyTextUntouched(t *testing.T) {
	for _, text := range []string{"2026-12-18", "09:00:00", "06:00:00.250"} {
		if got := formatExportCellText(text); got != text {
			t.Fatalf("formatExportCellText(%q) = %q, want the stored text unchanged", text, got)
		}
	}
}

func TestFormatExportCellText_DateTimeTextStillNormalized(t *testing.T) {
	for text, want := range map[string]string{
		"2026-04-07T10:44:32Z":          "2026-04-07 10:44:32",
		"2026-04-07 10:44:32":           "2026-04-07 10:44:32",
		"2026-04-07 10:44:32.250":       "2026-04-07 10:44:32",
		"2026-04-07 10:44:32 +0800 CST": "2026-04-07 10:44:32",
	} {
		if got := formatExportCellText(text); got != want {
			t.Fatalf("formatExportCellText(%q) = %q, want %q", text, got, want)
		}
	}
}

func TestWriteRowsToFile_CSV_KeepsDateOnlyAndTimeOnlyText(t *testing.T) {
	f, err := os.CreateTemp(t.TempDir(), "gonavi-export-*.csv")
	if err != nil {
		t.Fatalf("create temp file: %v", err)
	}
	defer f.Close()

	data := []map[string]interface{}{{"opens": "09:00:00", "day": "2026-12-18"}}
	if err := writeRowsToFile(f, data, []string{"opens", "day"}, ExportFileOptions{Format: "csv"}); err != nil {
		t.Fatalf("write csv: %v", err)
	}
	content, err := os.ReadFile(f.Name())
	if err != nil {
		t.Fatalf("read csv: %v", err)
	}
	lines := strings.Split(strings.TrimPrefix(strings.TrimSpace(string(content)), "\ufeff"), "\n")
	if len(lines) != 2 || strings.TrimSpace(lines[1]) != "09:00:00,2026-12-18" {
		t.Fatalf("csv = %q, want time-only and date-only text exported as stored", content)
	}
}
