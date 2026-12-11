/**
 * 主窗口的最小尺寸，必须与 Go 侧保持一致：
 * - `internal/desktop.MainWindowMinWidth/MainWindowMinHeight`（窗口最小值守卫）
 * - `main.go` / `cmd/wails3app/main.go` 的 Wails 窗口选项
 *
 * 为什么这个数字不能往下写：Wails v3 的 `WebviewWindow.SetSize` 在收到小于
 * 当前最小值的尺寸时，会把窗口最小尺寸**永久改成**该更小值。任何一处把窗口
 * 钳到 400×300，都会让系统自此允许窗口缩到布局无法渲染的宽度，外壳塌成
 * 「只剩搜索框 + 结果面板」的窄版。
 */
export const MIN_MAIN_WINDOW_WIDTH = 900;
export const MIN_MAIN_WINDOW_HEIGHT = 600;

/** 把请求的主窗口尺寸抬到布局下限，绝不下调窗口最小尺寸。 */
export const clampToMainWindowMinSize = (width: number, height: number): { width: number; height: number } => ({
  width: Math.max(MIN_MAIN_WINDOW_WIDTH, Math.trunc(Number(width) || 0)),
  height: Math.max(MIN_MAIN_WINDOW_HEIGHT, Math.trunc(Number(height) || 0)),
});
