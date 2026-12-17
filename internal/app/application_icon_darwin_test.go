//go:build darwin && cgo

package app

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func TestMacDockImageDownscales1024PNGToPrevent20MBCGImageAllocation(t *testing.T) {
	canvas := image.NewNRGBA(image.Rect(0, 0, 1024, 1024))
	canvas.SetNRGBA(512, 512, color.NRGBA{R: 32, G: 128, B: 224, A: 255})

	var encoded bytes.Buffer
	if err := png.Encode(&encoded, canvas); err != nil {
		t.Fatalf("png.Encode failed: %v", err)
	}

	pointW, pointH, pixelW, pixelH, ok := inspectMacDockImageDimensions(encoded.Bytes())
	if !ok {
		t.Fatal("inspectMacDockImageDimensions returned ok=false for valid 1024x1024 PNG")
	}
	if pointW != 128 || pointH != 128 {
		t.Fatalf("macOS dock icon point size = %.0fx%.0f, want 128x128 (avoid 1024pt -> 2048x2048 16MB Retina backing)", pointW, pointH)
	}
	if pixelW <= 0 || pixelW > 512 || pixelH <= 0 || pixelH > 512 {
		t.Fatalf("macOS dock icon pixel size = %dx%d, want <= 512x512", pixelW, pixelH)
	}
}
