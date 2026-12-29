package webserver

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	appcore "GoNavi-Wails/internal/app"
)

// 以下前缀的方法只对桌面本机有意义，或会读取/写入服务器本地文件。
// 新增这类方法时必须在 desktopOnlyAppMethods 里显式登记，否则 Web 运行时会
// 默认放行——此测试就是防止这条名单随 App 方法增长而漂移。
var desktopOnlyRequiredPrefixes = []string{
	"Open", "Select", "ReadSQL", "WriteSQL", "CreateSQL", "DeleteSQL", "RenameSQL",
	"SessionAgent", "FontGallery", "BackgroundGallery", "Reveal", "Shutdown", "Restart",
	"ForceQuit", "OpenDataRoot", "OpenLog", "OpenSavedQuery", "ExportDriverPackage",
}

// 名称包含这些子串的 App 方法同样涉及本机路径暴露或明文凭据读取，必须在桌面端限定名单中显式登记。
var desktopOnlyRequiredSubstrings = []string{
	"Reveal",
}

// 只读角色不能调用的变更动词。viewer 使用正白名单，这里只做交叉校验：
// 任何新增的变更方法不应意外落进白名单前缀。
var viewerForbiddenPrefixes = []string{
	"Save", "Delete", "Create", "Update", "Rename", "Move", "Import", "Execute",
	"Run", "Start", "Stop", "Apply", "Set", "Add", "Remove", "Install", "Uninstall",
	"Download", "Write", "Restart", "Shutdown", "Clear", "Reset", "Retry", "Resume",
	"Commit", "Rollback", "ForceQuit",
}

// RunScriptWorkbench deliberately accepts viewer calls: the App layer forces
// AllowWrite=false for viewers and every database write still passes the saved
// connection's read-only/protection checks.
var viewerAllowedMutatingExceptions = map[string]struct{}{
	"RunScriptWorkbench": {},
}

func exportedAppMethodNames() []string {
	appType := reflect.TypeOf((*appcore.App)(nil))
	names := make([]string, 0, appType.NumMethod())
	for index := 0; index < appType.NumMethod(); index++ {
		method := appType.Method(index)
		if method.PkgPath != "" {
			continue
		}
		names = append(names, method.Name)
	}
	return names
}

func TestDesktopOnlyMethodListCoversLocalFileAndLifecycleMethods(t *testing.T) {
	for _, name := range exportedAppMethodNames() {
		if !matchesAnyPrefix(name, desktopOnlyRequiredPrefixes) && !matchesAnySubstring(name, desktopOnlyRequiredSubstrings) {
			continue
		}
		if !isDesktopOnlyAppMethod(name) {
			t.Errorf("App method %s looks desktop-only but is reachable from the web runtime; add it to desktopOnlyAppMethods or desktopOnlyCredentialAppMethods", name)
		}
	}
}

func TestCloudBackupRevealSecretBlockedInWebRuntime(t *testing.T) {
	if !isDesktopOnlyAppMethod("CloudBackupRevealSecret") {
		t.Fatal("CloudBackupRevealSecret must be marked desktop-only")
	}

	app := appcore.NewWebApp()
	invoker, err := newMethodInvoker(app, nil)
	if err != nil {
		t.Fatalf("newMethodInvoker failed: %v", err)
	}
	_, err = invoker.Invoke(context.Background(), invokeRequest{
		Namespace: "app",
		Receiver:  "App",
		Method:    "CloudBackupRevealSecret",
		Args:      []json.RawMessage{json.RawMessage(`"webdavPassword"`)},
	})
	if err == nil || !strings.Contains(err.Error(), "unavailable in web runtime") {
		t.Fatalf("expected CloudBackupRevealSecret to be rejected in web runtime, got err=%v", err)
	}

	if _, directErr := app.CloudBackupRevealSecret("webdavPassword"); directErr == nil {
		t.Fatal("expected App.CloudBackupRevealSecret to reject calls when webRuntime is enabled")
	}
}

func TestViewerAllowlistNeverContainsMutatingMethods(t *testing.T) {
	for _, name := range exportedAppMethodNames() {
		if !matchesAnyPrefix(name, viewerForbiddenPrefixes) {
			continue
		}
		if _, allowed := viewerAllowedMutatingExceptions[name]; allowed {
			continue
		}
		if viewerAllowedInvoke("app", name) {
			t.Errorf("mutating App method %s is allowed for the viewer role", name)
		}
	}
}

func matchesAnyPrefix(name string, prefixes []string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

func matchesAnySubstring(name string, substrings []string) bool {
	for _, sub := range substrings {
		if strings.Contains(name, sub) {
			return true
		}
	}
	return false
}
