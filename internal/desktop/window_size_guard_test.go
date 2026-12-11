package desktop

import "testing"

func TestClampMainWindowSizeRaisesSubMinimumRequests(t *testing.T) {
	tests := []struct {
		name                  string
		width, height         int
		wantWidth, wantHeight int
	}{
		{name: "restore clamp floor", width: 400, height: 300, wantWidth: MainWindowMinWidth, wantHeight: MainWindowMinHeight},
		{name: "tiny surface", width: 320, height: 200, wantWidth: MainWindowMinWidth, wantHeight: MainWindowMinHeight},
		{name: "width only", width: 640, height: 900, wantWidth: MainWindowMinWidth, wantHeight: 900},
		{name: "height only", width: 1600, height: 400, wantWidth: 1600, wantHeight: MainWindowMinHeight},
		{name: "already above minimum", width: 1440, height: 900, wantWidth: 1440, wantHeight: 900},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			width, height := clampMainWindowSize(test.width, test.height)
			if width != test.wantWidth || height != test.wantHeight {
				t.Fatalf("clampMainWindowSize(%d, %d) = (%d, %d), want (%d, %d)",
					test.width, test.height, width, height, test.wantWidth, test.wantHeight)
			}
		})
	}
}
