package desktop

// Main window minimum size, shared by the v2 and v3 entry points and by every
// runtime resize. It must stay in sync with the shell layout's own minimums
// (frontend windowMinSize.ts): the app has no usable layout below this size.
const (
	MainWindowMinWidth  = 900
	MainWindowMinHeight = 600
)

// clampMainWindowSize raises a requested size to the shell minimum.
//
// This guards a Wails v3 side effect: WebviewWindow.SetSize lowers the window's
// MinWidth/MinHeight options whenever it is called with a smaller size, and the
// new (smaller) minimum then persists for the rest of the process. Any clamp or
// restore path that computes 400x300 therefore permanently unlocks window sizes
// the layout cannot render, and the shell collapses to a narrow variant.
func clampMainWindowSize(width int, height int) (int, int) {
	if width < MainWindowMinWidth {
		width = MainWindowMinWidth
	}
	if height < MainWindowMinHeight {
		height = MainWindowMinHeight
	}
	return width, height
}
