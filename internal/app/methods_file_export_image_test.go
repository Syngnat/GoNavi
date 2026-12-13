package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"testing"

	runtime "GoNavi-Wails/internal/desktop"
)

func sampleValidPNGBytes() []byte {
	// 最小合法 1x1 透明 PNG
	return []byte{
		0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n',
		0x00, 0x00, 0x00, 0x0d, 'I', 'H', 'D', 'R',
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
		0x00, 0x00, 0x00, 0x0a, 'I', 'D', 'A', 'T',
		0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01,
		0x0d, 0x0a, 0x2d, 0xb4,
		0x00, 0x00, 0x00, 0x00, 'I', 'E', 'N', 'D',
		0xae, 0x42, 0x60, 0x82,
	}
}

func TestExportImageFileWritesPNGFromDataURL(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "shop-er")
	expectedPath := target + ".png"

	app := newExportTextTestApp()
	app.saveFileDialog = func(context.Context, runtime.SaveDialogOptions) (string, error) {
		return target, nil
	}

	rawPNG := sampleValidPNGBytes()
	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(rawPNG)
	result := app.ExportImageFile("shop-er", dataURL, "png")
	if !result.Success {
		t.Fatalf("ExportImageFile failed: %#v", result)
	}
	written, err := os.ReadFile(expectedPath)
	if err != nil {
		t.Fatalf("read exported png failed: %v", err)
	}
	if !bytes.Equal(written, rawPNG) {
		t.Fatalf("exported png content mismatch")
	}
}

func TestExportImageFileRejectsInvalidFormatAndNonPNGPayload(t *testing.T) {
	app := newExportTextTestApp()
	if res := app.ExportImageFile("er", "abc", "exe"); res.Success {
		t.Fatalf("expected non-png format rejection, got %#v", res)
	}
	notPNG := base64.StdEncoding.EncodeToString([]byte("not-a-png"))
	if res := app.ExportImageFile("er", notPNG, "png"); res.Success {
		t.Fatalf("expected invalid png payload rejection, got %#v", res)
	}
}

func TestExportTextFileSupportsSVGAndMermaid(t *testing.T) {
	dir := t.TempDir()
	app := newExportTextTestApp()
	for _, tc := range []struct {
		format  string
		content string
		ext     string
	}{
		{format: "svg", content: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", ext: ".svg"},
		{format: "mmd", content: "erDiagram\n  users {\n    bigint id PK\n  }\n", ext: ".mmd"},
	} {
		target := filepath.Join(dir, "diagram-"+tc.format)
		app.saveFileDialog = func(context.Context, runtime.SaveDialogOptions) (string, error) {
			return target, nil
		}
		res := app.ExportTextFile("diagram", tc.content, tc.format)
		if !res.Success {
			t.Fatalf("ExportTextFile(%s) failed: %#v", tc.format, res)
		}
		written, err := os.ReadFile(target + tc.ext)
		if err != nil {
			t.Fatalf("read exported %s failed: %v", tc.format, err)
		}
		if string(written) != tc.content {
			t.Fatalf("content mismatch for %s", tc.format)
		}
	}
}
