package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"golang.org/x/mod/modfile"
)

type patchReplacement struct {
	old string
	new string
}

type filePatch struct {
	relPath      string
	replacements []patchReplacement
}

// wailsV3Win7Patches backports Windows 7 SP1 compatibility guards onto Wails v3's
// pkg/w32 package so the Win7 build never panics loading Win8.1+ shcore.dll or
// calling Win10+ user32 exports, and degrades gracefully when DWM/Aero is disabled.
var wailsV3Win7Patches = []filePatch{
	{
		relPath: filepath.Join("pkg", "w32", "screen.go"),
		replacements: []patchReplacement{
			{
				old: "\t\t// Get DPI for monitor\n" +
					"\t\tvar dpiX, dpiY uint\n" +
					"\t\tret = GetDPIForMonitor(hMonitor, MDT_EFFECTIVE_DPI, &dpiX, &dpiY)\n" +
					"\t\tif ret != S_OK {\n" +
					"\t\t\terrMessage = \"GetDpiForMonitor failed\"\n" +
					"\t\t\treturn 0 // Stop enumeration\n" +
					"\t\t}",
				new: "\t\t// Get DPI for monitor (Windows 7 has no shcore.dll; fall back to system DC DPI)\n" +
					"\t\tvar dpiX, dpiY uint\n" +
					"\t\tif HasGetDPIForMonitorFunc() {\n" +
					"\t\t\tret = GetDPIForMonitor(hMonitor, MDT_EFFECTIVE_DPI, &dpiX, &dpiY)\n" +
					"\t\t\tif ret != S_OK {\n" +
					"\t\t\t\terrMessage = \"GetDpiForMonitor failed\"\n" +
					"\t\t\t\treturn 0 // Stop enumeration\n" +
					"\t\t\t}\n" +
					"\t\t} else {\n" +
					"\t\t\thdc := GetDC(0)\n" +
					"\t\t\tif hdc != 0 {\n" +
					"\t\t\t\tdpiX = uint(GetDeviceCaps(hdc, LOGPIXELSX))\n" +
					"\t\t\t\tdpiY = uint(GetDeviceCaps(hdc, LOGPIXELSY))\n" +
					"\t\t\t\tReleaseDC(0, hdc)\n" +
					"\t\t\t}\n" +
					"\t\t\tif dpiX == 0 {\n" +
					"\t\t\t\tdpiX = 96\n" +
					"\t\t\t}\n" +
					"\t\t\tif dpiY == 0 {\n" +
					"\t\t\t\tdpiY = 96\n" +
					"\t\t\t}\n" +
					"\t\t}",
			},
		},
	},
	{
		relPath: filepath.Join("pkg", "w32", "shcore.go"),
		replacements: []patchReplacement{
			{
				old: "func GetDPIForMonitor(hmonitor HMONITOR, dpiType MONITOR_DPI_TYPE, dpiX *UINT, dpiY *UINT) uintptr {\n" +
					"\tret, _, _ := procGetDpiForMonitor.Call(",
				new: "func GetDPIForMonitor(hmonitor HMONITOR, dpiType MONITOR_DPI_TYPE, dpiX *UINT, dpiY *UINT) uintptr {\n" +
					"\tif !HasGetDPIForMonitorFunc() {\n" +
					"\t\treturn 1\n" +
					"\t}\n" +
					"\tret, _, _ := procGetDpiForMonitor.Call(",
			},
		},
	},
	{
		relPath: filepath.Join("pkg", "w32", "user32.go"),
		replacements: []patchReplacement{
			{
				old: "func GetDpiForWindow(hwnd HWND) UINT {\n" +
					"\tdpi, _, _ := procGetDpiForWindow.Call(hwnd)\n" +
					"\treturn uint(dpi)\n" +
					"}",
				new: "func GetDpiForWindow(hwnd HWND) UINT {\n" +
					"\tif !HasGetDpiForWindowFunc() {\n" +
					"\t\thdc := GetDC(0)\n" +
					"\t\tif hdc != 0 {\n" +
					"\t\t\tdpi := uint(GetDeviceCaps(hdc, LOGPIXELSX))\n" +
					"\t\t\tReleaseDC(0, hdc)\n" +
					"\t\t\tif dpi > 0 {\n" +
					"\t\t\t\treturn dpi\n" +
					"\t\t\t}\n" +
					"\t\t}\n" +
					"\t\treturn 96\n" +
					"\t}\n" +
					"\tdpi, _, _ := procGetDpiForWindow.Call(hwnd)\n" +
					"\treturn uint(dpi)\n" +
					"}",
			},
			{
				old: "func SetWindowCompositionAttribute(hwnd HWND, data *WINDOWCOMPOSITIONATTRIBDATA) bool {\n" +
					"\tif procSetWindowCompositionAttribute != nil {",
				new: "func SetWindowCompositionAttribute(hwnd HWND, data *WINDOWCOMPOSITIONATTRIBDATA) bool {\n" +
					"\tif procSetWindowCompositionAttribute.Find() == nil {",
			},
		},
	},
	{
		relPath: filepath.Join("pkg", "w32", "dwmapi.go"),
		replacements: []patchReplacement{
			{
				old: "func dwmExtendFrameIntoClientArea(hwnd uintptr, margins *MARGINS) error {\n" +
					"\tret, _, _ := procDwmExtendFrameIntoClientArea.Call(\n" +
					"\t\thwnd,\n" +
					"\t\tuintptr(unsafe.Pointer(margins)))\n" +
					"\n" +
					"\tif ret != 0 {\n" +
					"\t\treturn syscall.GetLastError()\n" +
					"\t}\n" +
					"\n" +
					"\treturn nil\n" +
					"}",
				new: "func dwmExtendFrameIntoClientArea(hwnd uintptr, margins *MARGINS) error {\n" +
					"\tif procDwmExtendFrameIntoClientArea.Find() != nil {\n" +
					"\t\treturn nil\n" +
					"\t}\n" +
					"\tret, _, _ := procDwmExtendFrameIntoClientArea.Call(\n" +
					"\t\thwnd,\n" +
					"\t\tuintptr(unsafe.Pointer(margins)))\n" +
					"\n" +
					"\tif ret != 0 {\n" +
					"\t\t// DWM_E_COMPOSITIONDISABLED occurs on Windows 7 Basic/Classic/RDP when Aero is off.\n" +
					"\t\tif uint32(ret) == 0x80263001 {\n" +
					"\t\t\treturn nil\n" +
					"\t\t}\n" +
					"\t\tif err := syscall.GetLastError(); err != nil {\n" +
					"\t\t\treturn err\n" +
					"\t\t}\n" +
					"\t\treturn syscall.Errno(uint32(ret))\n" +
					"\t}\n" +
					"\n" +
					"\treturn nil\n" +
					"}",
			},
		},
	},
}

func main() {
	var outDir string
	var repoRoot string
	var wailsDir string
	var goBin string
	flag.StringVar(&outDir, "out-dir", "", "directory where the patched wails/v3 copy and go.work are written")
	flag.StringVar(&repoRoot, "repo-root", ".", "GoNavi repository root containing go.mod")
	flag.StringVar(&wailsDir, "wails-dir", "", "optional path to github.com/wailsapp/wails/v3 module root")
	flag.StringVar(&goBin, "go", "go", "go executable used to locate github.com/wailsapp/wails/v3")
	flag.Parse()

	if strings.TrimSpace(outDir) == "" {
		fmt.Fprintln(os.Stderr, "error: -out-dir is required")
		os.Exit(2)
	}
	if strings.TrimSpace(wailsDir) == "" {
		resolved, err := resolveWailsModuleDir(goBin, repoRoot)
		if err != nil {
			fmt.Fprintf(os.Stderr, "error: resolve wails v3 module dir: %v\n", err)
			os.Exit(1)
		}
		wailsDir = resolved
	}

	goWorkPath, err := generatePatchedWorkspace(repoRoot, wailsDir, outDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: generate win7 wails v3 workspace: %v\n", err)
		os.Exit(1)
	}
	fmt.Println(goWorkPath)
}

func resolveWailsModuleDir(goBin, repoRoot string) (string, error) {
	cmd := exec.Command(goBin, "list", "-m", "-f", "{{.Dir}}", "github.com/wailsapp/wails/v3")
	cmd.Dir = repoRoot
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("go list wails/v3: %w: %s", err, strings.TrimSpace(string(out)))
	}
	if dir := strings.TrimSpace(string(out)); dir != "" {
		return dir, nil
	}

	// On a fresh module cache (or builds without -tags wails3), go list -m reports
	// an empty Dir until the module is materialized via go mod download.
	dlCmd := exec.Command(goBin, "mod", "download", "-json", "github.com/wailsapp/wails/v3")
	dlCmd.Dir = repoRoot
	dlOut, dlErr := dlCmd.CombinedOutput()
	if dlErr != nil {
		return "", fmt.Errorf("go mod download wails/v3: %w: %s", dlErr, strings.TrimSpace(string(dlOut)))
	}
	var downloaded struct {
		Dir   string `json:"Dir"`
		Error string `json:"Error"`
	}
	if unmarshalErr := json.Unmarshal(dlOut, &downloaded); unmarshalErr != nil {
		return "", fmt.Errorf("parse go mod download output: %w", unmarshalErr)
	}
	if downloaded.Error != "" {
		return "", errors.New(downloaded.Error)
	}
	dir := strings.TrimSpace(downloaded.Dir)
	if dir == "" {
		return "", errors.New("empty module directory returned for github.com/wailsapp/wails/v3")
	}
	return dir, nil
}

// generatePatchedWorkspace stages a temporary copy of github.com/wailsapp/wails/v3
// with Windows 7 compatibility patches applied and writes a go.work file that
// redirects wails/v3 to that copy without mutating go.mod or go.sum.
func generatePatchedWorkspace(repoRoot, wailsDir, outDir string) (string, error) {
	absRepoRoot, err := filepath.Abs(repoRoot)
	if err != nil {
		return "", fmt.Errorf("resolve repo root %q: %w", repoRoot, err)
	}
	absWailsDir, err := filepath.Abs(wailsDir)
	if err != nil {
		return "", fmt.Errorf("resolve wails dir %q: %w", wailsDir, err)
	}
	absOutDir, err := filepath.Abs(outDir)
	if err != nil {
		return "", fmt.Errorf("resolve out dir %q: %w", outDir, err)
	}
	goVersion, err := readGoModVersion(filepath.Join(absRepoRoot, "go.mod"))
	if err != nil {
		return "", err
	}

	patchedWailsDir := filepath.Join(absOutDir, "wails-v3")
	if err := os.MkdirAll(patchedWailsDir, 0o755); err != nil {
		return "", fmt.Errorf("create patched wails dir: %w", err)
	}
	if err := copyWailsRuntimeSources(absWailsDir, patchedWailsDir); err != nil {
		return "", err
	}

	for _, spec := range wailsV3Win7Patches {
		targetPath := filepath.Join(patchedWailsDir, spec.relPath)
		raw, err := os.ReadFile(targetPath)
		if err != nil {
			return "", fmt.Errorf("read staged %s: %w", targetPath, err)
		}
		patched, err := applyPatchSpec(spec.relPath, raw, spec.replacements)
		if err != nil {
			return "", err
		}
		if err := os.WriteFile(targetPath, patched, 0o644); err != nil {
			return "", fmt.Errorf("write patched %s: %w", targetPath, err)
		}
	}

	goWorkPath := filepath.Join(absOutDir, "go.work")
	workFile, err := modfile.ParseWork("go.work", nil, nil)
	if err != nil {
		return "", fmt.Errorf("init go.work syntax: %w", err)
	}
	if err := workFile.AddGoStmt(goVersion); err != nil {
		return "", fmt.Errorf("set go.work go version %q: %w", goVersion, err)
	}
	if err := workFile.AddUse(absRepoRoot, ""); err != nil {
		return "", fmt.Errorf("add go.work use %q: %w", absRepoRoot, err)
	}
	if err := workFile.AddReplace("github.com/wailsapp/wails/v3", "", patchedWailsDir, ""); err != nil {
		return "", fmt.Errorf("add go.work replace: %w", err)
	}
	workFile.Cleanup()
	if err := os.WriteFile(goWorkPath, modfile.Format(workFile.Syntax), 0o644); err != nil {
		return "", fmt.Errorf("write %s: %w", goWorkPath, err)
	}
	return goWorkPath, nil
}

func readGoModVersion(goModPath string) (string, error) {
	file, err := os.Open(goModPath)
	if err != nil {
		return "", fmt.Errorf("open %s: %w", goModPath, err)
	}
	defer file.Close()

	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if strings.HasPrefix(line, "go ") {
			version := strings.TrimSpace(strings.TrimPrefix(line, "go "))
			if version != "" {
				return version, nil
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("scan %s: %w", goModPath, err)
	}
	return "", fmt.Errorf("go directive not found in %s", goModPath)
}

func copyWailsRuntimeSources(srcRoot, dstRoot string) error {
	for _, topFile := range []string{"go.mod", "go.sum"} {
		src := filepath.Join(srcRoot, topFile)
		if _, err := os.Stat(src); errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err := copyFile(src, filepath.Join(dstRoot, topFile)); err != nil {
			return err
		}
	}
	for _, subDir := range []string{"pkg", "internal"} {
		srcSub := filepath.Join(srcRoot, subDir)
		dstSub := filepath.Join(dstRoot, subDir)
		if err := copyDirTree(srcSub, dstSub); err != nil {
			return err
		}
	}
	return nil
}

func copyDirTree(srcDir, dstDir string) error {
	return filepath.WalkDir(srcDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(srcDir, path)
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return os.MkdirAll(filepath.Join(dstDir, rel), 0o755)
		}
		if strings.HasSuffix(entry.Name(), "_test.go") {
			return nil
		}
		return copyFile(path, filepath.Join(dstDir, rel))
	})
}

func copyFile(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return fmt.Errorf("mkdir %s: %w", filepath.Dir(dst), err)
	}
	in, err := os.Open(src)
	if err != nil {
		return fmt.Errorf("open %s: %w", src, err)
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return fmt.Errorf("create %s: %w", dst, err)
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return fmt.Errorf("copy %s to %s: %w", src, dst, err)
	}
	return out.Close()
}

func applyPatchSpec(label string, raw []byte, replacements []patchReplacement) ([]byte, error) {
	hasCRLF := bytes.Contains(raw, []byte("\r\n"))
	normalized := strings.ReplaceAll(string(raw), "\r\n", "\n")

	for idx, item := range replacements {
		if !strings.Contains(normalized, item.old) {
			return nil, fmt.Errorf("patch %s[%d]: expected upstream snippet not found", label, idx)
		}
		if strings.Count(normalized, item.old) != 1 {
			return nil, fmt.Errorf("patch %s[%d]: expected exactly 1 match, found %d", label, idx, strings.Count(normalized, item.old))
		}
		normalized = strings.Replace(normalized, item.old, item.new, 1)
	}

	if hasCRLF {
		normalized = strings.ReplaceAll(normalized, "\n", "\r\n")
	}
	return []byte(normalized), nil
}
