package provider

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CLILookupHooks 让探测与执行共用同一条解析链，测试仍可替换第一跳与 login-shell。
type CLILookupHooks struct {
	LookPath          func(string) (string, error)
	NvmDir            func() string
	WindowsSearchDirs func() []string
	ShellCandidates   func() []string
	ShellOutput       func(ctx context.Context, shell string, lookupCommand string) ([]byte, error)
	Timeout           time.Duration
	GOOS              string
}

var defaultCLILookupTimeout = 2 * time.Second

// lookupLocalCLICommand 是供应商 CLI 与 MCP 探测的默认解析：
// LookPath 优先（保住 /usr/local/bin 的既有 node/codex 引入），然后 nvm default/newest，
// Unix 再退到 login-shell。绝不 EvalSymlinks 后再 exec，以免把 nvm-aware shim 解析成 _nvm-shim。
func lookupLocalCLICommand(name string) (string, error) {
	return LookupLocalCLICommandUsing(CLILookupHooks{}, name)
}

// LookupLocalCLICommandUsing 供 MCP 探测注入既有测试钩子，保持缓存键语义不变。
func LookupLocalCLICommandUsing(hooks CLILookupHooks, name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", exec.ErrNotFound
	}
	hooks = normalizeCLILookupHooks(hooks)

	if path, err := hooks.LookPath(name); err == nil {
		if cleaned := strings.TrimSpace(path); cleaned != "" {
			return filepath.Clean(cleaned), nil
		}
	}
	if !isSafeCLICommandName(name) {
		return "", exec.ErrNotFound
	}
	if hooks.GOOS == "windows" {
		if path, ok := lookupWindowsUserCLICommand(hooks, name); ok {
			return path, nil
		}
		return "", exec.ErrNotFound
	}
	if path, ok := lookupNvmCLICommand(hooks, name); ok {
		return path, nil
	}
	if path, ok := lookupCLICommandFromLoginShell(hooks, name); ok {
		return path, nil
	}
	return "", exec.ErrNotFound
}

func normalizeCLILookupHooks(hooks CLILookupHooks) CLILookupHooks {
	if hooks.LookPath == nil {
		hooks.LookPath = exec.LookPath
	}
	if hooks.NvmDir == nil {
		hooks.NvmDir = defaultNvmDir
	}
	if hooks.WindowsSearchDirs == nil {
		hooks.WindowsSearchDirs = defaultWindowsCLISearchDirs
	}
	if hooks.ShellCandidates == nil {
		hooks.ShellCandidates = defaultCLIShellCandidates
	}
	if hooks.ShellOutput == nil {
		hooks.ShellOutput = defaultCLIShellOutput
	}
	if hooks.Timeout <= 0 {
		hooks.Timeout = defaultCLILookupTimeout
	}
	if strings.TrimSpace(hooks.GOOS) == "" {
		hooks.GOOS = runtime.GOOS
	}
	return hooks
}

func defaultNvmDir() string {
	if dir := strings.TrimSpace(os.Getenv("NVM_DIR")); dir != "" {
		return dir
	}
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return ""
	}
	return filepath.Join(home, ".nvm")
}

func lookupNvmCLICommand(hooks CLILookupHooks, name string) (string, bool) {
	if hooks.GOOS == "windows" {
		return "", false
	}
	nvmDir := strings.TrimSpace(hooks.NvmDir())
	if nvmDir == "" {
		return "", false
	}
	version := resolveNvmNodeVersion(nvmDir)
	if version == "" {
		return "", false
	}
	candidate := filepath.Join(nvmDir, "versions", "node", version, "bin", name)
	return acceptCLICommandPath(hooks, candidate, name)
}

func resolveNvmNodeVersion(nvmDir string) string {
	seen := make(map[string]struct{}, 8)
	alias := "default"
	for i := 0; i < 10; i++ {
		if _, loop := seen[alias]; loop {
			break
		}
		seen[alias] = struct{}{}
		body, err := os.ReadFile(filepath.Join(nvmDir, "alias", alias))
		if err != nil {
			break
		}
		alias = strings.TrimSpace(string(body))
		if alias == "" {
			break
		}
		if isNvmNodeVersion(alias) && nvmNodeBinExists(nvmDir, alias) {
			return alias
		}
	}
	return newestInstalledNvmNodeVersion(nvmDir)
}

func isNvmNodeVersion(value string) bool {
	if len(value) < 2 || value[0] != 'v' {
		return false
	}
	for _, char := range value[1:] {
		if (char >= '0' && char <= '9') || char == '.' {
			continue
		}
		return false
	}
	return strings.ContainsAny(value[1:], "0123456789")
}

func nvmNodeBinExists(nvmDir, version string) bool {
	info, err := os.Stat(filepath.Join(nvmDir, "versions", "node", version, "bin"))
	return err == nil && info.IsDir()
}

func newestInstalledNvmNodeVersion(nvmDir string) string {
	entries, err := os.ReadDir(filepath.Join(nvmDir, "versions", "node"))
	if err != nil {
		return ""
	}
	newest := ""
	var newestParts []int
	for _, entry := range entries {
		name := entry.Name()
		if !entry.IsDir() || !isNvmNodeVersion(name) || !nvmNodeBinExists(nvmDir, name) {
			continue
		}
		parts := nvmVersionParts(name)
		if newest == "" || compareNvmVersionParts(parts, newestParts) > 0 {
			newest = name
			newestParts = parts
		}
	}
	return newest
}

func nvmVersionParts(version string) []int {
	fields := strings.Split(strings.TrimPrefix(version, "v"), ".")
	parts := make([]int, 0, len(fields))
	for _, field := range fields {
		n, err := strconv.Atoi(field)
		if err != nil {
			n = 0
		}
		parts = append(parts, n)
	}
	return parts
}

func compareNvmVersionParts(left, right []int) int {
	n := len(left)
	if len(right) > n {
		n = len(right)
	}
	for i := 0; i < n; i++ {
		l, r := 0, 0
		if i < len(left) {
			l = left[i]
		}
		if i < len(right) {
			r = right[i]
		}
		if l != r {
			return l - r
		}
	}
	return 0
}

func lookupCLICommandFromLoginShell(hooks CLILookupHooks, name string) (string, bool) {
	lookupCommand := "command -v -- " + shellQuoteCLICommand(name)
	ctx, cancel := context.WithTimeout(context.Background(), hooks.Timeout)
	defer cancel()
	for _, shell := range hooks.ShellCandidates() {
		shell = strings.TrimSpace(shell)
		if shell == "" {
			continue
		}
		if ctx.Err() != nil {
			break
		}
		output, err := hooks.ShellOutput(ctx, shell, lookupCommand)
		if err != nil || ctx.Err() != nil {
			continue
		}
		for _, line := range strings.Split(string(output), "\n") {
			candidate := strings.TrimSpace(strings.TrimSuffix(line, "\r"))
			if path, ok := acceptCLICommandPath(hooks, candidate, name); ok {
				return path, true
			}
		}
	}
	return "", false
}

func acceptCLICommandPath(hooks CLILookupHooks, candidate, name string) (string, bool) {
	candidate = strings.TrimSpace(candidate)
	if !isCLICommandPathCandidateForOS(hooks.GOOS, candidate, name) {
		return "", false
	}
	resolved, err := hooks.LookPath(candidate)
	resolved = strings.TrimSpace(resolved)
	if err != nil || !isCLICommandPathCandidateForOS(hooks.GOOS, resolved, name) {
		return "", false
	}
	return filepath.Clean(resolved), true
}

func isCLICommandPathCandidate(candidate, name string) bool {
	return isCLICommandPathCandidateForOS(runtime.GOOS, candidate, name)
}

func isCLICommandPathCandidateForOS(goos, candidate, name string) bool {
	candidate = strings.TrimSpace(candidate)
	name = strings.TrimSpace(name)
	if candidate == "" || name == "" || !filepath.IsAbs(candidate) {
		return false
	}
	base := filepath.Base(candidate)
	if goos == "windows" {
		if strings.EqualFold(base, name) {
			return true
		}
		for _, ext := range []string{".exe", ".cmd", ".bat"} {
			if strings.EqualFold(base, name+ext) {
				return true
			}
		}
		return false
	}
	return base == name
}

func lookupWindowsUserCLICommand(hooks CLILookupHooks, name string) (string, bool) {
	if hooks.GOOS != "windows" || hooks.WindowsSearchDirs == nil {
		return "", false
	}
	exts := []string{".exe", ".cmd", ".bat", ""}
	if ext := strings.ToLower(filepath.Ext(name)); ext == ".exe" || ext == ".cmd" || ext == ".bat" {
		exts = []string{""}
	}
	for _, rawDir := range hooks.WindowsSearchDirs() {
		dir := strings.TrimSpace(rawDir)
		if dir == "" || !filepath.IsAbs(dir) {
			continue
		}
		for _, ext := range exts {
			candidate := filepath.Join(dir, name+ext)
			info, err := os.Stat(candidate)
			if err != nil || info.IsDir() {
				continue
			}
			if resolved, ok := acceptCLICommandPath(hooks, candidate, name); ok {
				return resolved, true
			}
		}
	}
	return "", false
}

func defaultWindowsCLISearchDirs() []string {
	seen := make(map[string]struct{}, 24)
	dirs := make([]string, 0, 24)
	addDir := func(dir string) {
		trimmed := strings.TrimSpace(dir)
		if trimmed == "" || !filepath.IsAbs(trimmed) {
			return
		}
		cleaned := filepath.Clean(trimmed)
		key := strings.ToLower(cleaned)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		dirs = append(dirs, cleaned)
	}

	appData := strings.TrimSpace(os.Getenv("APPDATA"))
	localAppData := strings.TrimSpace(os.Getenv("LOCALAPPDATA"))
	homeDir, _ := os.UserHomeDir()
	homeDir = strings.TrimSpace(homeDir)

	if appData != "" {
		addDir(filepath.Join(appData, "npm"))
	}
	if localAppData != "" {
		addDir(filepath.Join(localAppData, "pnpm"))
		addDir(filepath.Join(localAppData, "Microsoft", "WinGet", "Links"))
		addDir(filepath.Join(localAppData, "Programs", "claude-code"))
		addDir(filepath.Join(localAppData, "Programs", "Microsoft VS Code", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "Microsoft VS Code Insiders", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "cursor", "resources", "app", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "Windsurf", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "Trae", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "Trae CN", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "Kiro", "bin"))
		addDir(filepath.Join(localAppData, "Programs", "Zed", "bin"))
	}
	if nvmSymlink := strings.TrimSpace(os.Getenv("NVM_SYMLINK")); nvmSymlink != "" {
		addDir(nvmSymlink)
	}
	if nvmHome := strings.TrimSpace(os.Getenv("NVM_HOME")); nvmHome != "" {
		if entries, err := os.ReadDir(nvmHome); err == nil {
			for i := len(entries) - 1; i >= 0; i-- {
				entry := entries[i]
				if entry.IsDir() && strings.HasPrefix(strings.ToLower(entry.Name()), "v") {
					addDir(filepath.Join(nvmHome, entry.Name()))
				}
			}
		}
	}
	if homeDir != "" {
		addDir(filepath.Join(homeDir, ".local", "bin"))
		addDir(filepath.Join(homeDir, ".claude", "local"))
		addDir(filepath.Join(homeDir, ".claude", "bin"))
		addDir(filepath.Join(homeDir, ".opencode", "bin"))
		addDir(filepath.Join(homeDir, ".volta", "bin"))
		addDir(filepath.Join(homeDir, ".bun", "bin"))
		addDir(filepath.Join(homeDir, "scoop", "shims"))
		addDir(filepath.Join(homeDir, ".cargo", "bin"))
	}
	if programFiles := strings.TrimSpace(os.Getenv("ProgramFiles")); programFiles != "" {
		addDir(filepath.Join(programFiles, "nodejs"))
	}
	return dirs
}

func defaultCLIShellCandidates() []string {
	seen := make(map[string]struct{}, 4)
	result := make([]string, 0, 4)
	appendShell := func(value string) {
		value = strings.TrimSpace(value)
		if value == "" {
			return
		}
		if _, ok := seen[value]; ok {
			return
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	appendShell(os.Getenv("SHELL"))
	appendShell("/bin/zsh")
	appendShell("/bin/bash")
	appendShell("/bin/sh")
	return result
}

func defaultCLIShellOutput(ctx context.Context, shell string, lookupCommand string) ([]byte, error) {
	return exec.CommandContext(ctx, shell, "-ilc", lookupCommand).Output()
}

func isSafeCLICommandName(name string) bool {
	if name == "" {
		return false
	}
	for _, char := range name {
		if (char >= 'a' && char <= 'z') ||
			(char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') ||
			char == '.' || char == '_' || char == '-' {
			continue
		}
		return false
	}
	return true
}

func shellQuoteCLICommand(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'"
}

// EnrichCLICommandPATH 给子进程补上 CLI 所在目录和 nvm node，让 `#!/usr/bin/env node`
// 在 GUI 极简 PATH 下也能完成第二跳。优先保留已选 node，再补 CLI 目录，不解析符号链接。
func EnrichCLICommandPATH(env []string, commandPath string) []string {
	dirs := make([]string, 0, 2)
	// Preserve the already selected Node runtime (including user shims) before
	// adding a discovered CLI directory that may contain another Node version.
	if nodePath, err := lookupNodeRuntimePath(); err == nil {
		dirs = append(dirs, filepath.Dir(nodePath))
	}
	if filepath.IsAbs(strings.TrimSpace(commandPath)) {
		dirs = append(dirs, filepath.Dir(filepath.Clean(commandPath)))
	}
	return prependPATHDirs(env, dirs...)
}

func lookupNodeRuntimePath() (string, error) {
	hooks := normalizeCLILookupHooks(CLILookupHooks{
		LookPath: exec.LookPath,
		NvmDir:   defaultNvmDir,
		Timeout:  defaultCLILookupTimeout,
		GOOS:     runtime.GOOS,
	})
	if path, err := hooks.LookPath("node"); err == nil {
		if cleaned := strings.TrimSpace(path); cleaned != "" {
			return filepath.Clean(cleaned), nil
		}
	}
	if path, ok := lookupNvmCLICommand(hooks, "node"); ok {
		return path, nil
	}
	return "", exec.ErrNotFound
}

func prependPATHDirs(env []string, dirs ...string) []string {
	current := envValue(env, "PATH")
	parts := make([]string, 0, len(dirs)+8)
	seen := make(map[string]struct{}, 8)
	appendDir := func(dir string) {
		dir = strings.TrimSpace(dir)
		if dir == "" {
			return
		}
		if _, ok := seen[dir]; ok {
			return
		}
		seen[dir] = struct{}{}
		parts = append(parts, dir)
	}
	for _, dir := range dirs {
		appendDir(dir)
	}
	for _, dir := range strings.Split(current, string(os.PathListSeparator)) {
		appendDir(dir)
	}
	if len(parts) == 0 {
		return env
	}
	return upsertEnv(env, "PATH", strings.Join(parts, string(os.PathListSeparator)))
}

func lookPathWithOverride(override string, lookPath func(string) (string, error)) func(string) (string, error) {
	path := strings.TrimSpace(override)
	if path == "" {
		return lookPath
	}
	cleaned := filepath.Clean(path)
	return func(string) (string, error) { return cleaned, nil }
}

func MergeProviderCLIEnv(env []string, extra map[string]string) []string {
	if len(extra) == 0 {
		return env
	}
	out := append([]string(nil), env...)
	for key, value := range extra {
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		prefix := key + "="
		filtered := make([]string, 0, len(out))
		for _, item := range out {
			if !strings.HasPrefix(item, prefix) {
				filtered = append(filtered, item)
			}
		}
		out = append(filtered, prefix+value)
	}
	return out
}

const loginShellEnvLinePrefix = "__GONAVI_LOGIN_ENV__"

type loginShellEnvSnapshot struct {
	values    map[string]string
	expiresAt time.Time
}

var (
	loginShellEnvLookupFunc = lookupLoginShellEnvValues
	loginShellEnvCacheTTL   = 60 * time.Second
	loginShellEnvCacheMu    sync.Mutex
	loginShellEnvCache      loginShellEnvSnapshot
)

func resetLoginShellEnvCache() {
	loginShellEnvCacheMu.Lock()
	defer loginShellEnvCacheMu.Unlock()
	loginShellEnvCache = loginShellEnvSnapshot{}
}

// MergeMissingLoginShellEnv fills empty keys from a login shell (.zshrc / .bash_profile).
// Desktop apps do not inherit those exports; command lookup already uses the same shell.
func MergeMissingLoginShellEnv(env []string, keys []string) []string {
	missing := make([]string, 0, len(keys))
	for _, key := range keys {
		key = strings.TrimSpace(key)
		if key == "" || strings.TrimSpace(envValue(env, key)) != "" {
			continue
		}
		missing = append(missing, key)
	}
	if len(missing) == 0 {
		return env
	}
	values := loginShellEnvLookupFunc(missing)
	extra := make(map[string]string, len(values))
	for _, key := range missing {
		if value := values[key]; value != "" {
			extra[key] = value
		}
	}
	return MergeProviderCLIEnv(env, extra)
}

func lookupLoginShellEnvValues(keys []string) map[string]string {
	return LookupLoginShellEnvValuesUsing(CLILookupHooks{}, keys)
}

func LookupLoginShellEnvValuesUsing(hooks CLILookupHooks, keys []string) map[string]string {
	result := make(map[string]string, len(keys))
	safeKeys := make([]string, 0, len(keys))
	for _, key := range keys {
		key = strings.TrimSpace(key)
		if !isSafeCLIEnvKey(key) {
			continue
		}
		safeKeys = append(safeKeys, key)
	}
	if len(safeKeys) == 0 {
		return result
	}

	hooks = normalizeCLILookupHooks(hooks)
	if hooks.GOOS == "windows" {
		return result
	}

	now := time.Now()
	loginShellEnvCacheMu.Lock()
	if now.Before(loginShellEnvCache.expiresAt) && loginShellEnvCache.values != nil {
		hit := true
		for _, key := range safeKeys {
			if _, ok := loginShellEnvCache.values[key]; !ok {
				hit = false
				break
			}
		}
		if hit {
			for _, key := range safeKeys {
				result[key] = loginShellEnvCache.values[key]
			}
			loginShellEnvCacheMu.Unlock()
			return result
		}
	}
	loginShellEnvCacheMu.Unlock()

	fetched := fetchLoginShellEnvValues(hooks, safeKeys)
	loginShellEnvCacheMu.Lock()
	if loginShellEnvCache.values == nil {
		loginShellEnvCache.values = make(map[string]string)
	}
	for _, key := range safeKeys {
		value := fetched[key]
		loginShellEnvCache.values[key] = value
		result[key] = value
	}
	loginShellEnvCache.expiresAt = time.Now().Add(loginShellEnvCacheTTL)
	loginShellEnvCacheMu.Unlock()
	return result
}

func fetchLoginShellEnvValues(hooks CLILookupHooks, keys []string) map[string]string {
	command := buildLoginShellEnvDumpCommand(keys)
	if command == "" {
		return map[string]string{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), hooks.Timeout)
	defer cancel()
	for _, shell := range hooks.ShellCandidates() {
		shell = strings.TrimSpace(shell)
		if shell == "" || ctx.Err() != nil {
			continue
		}
		output, err := hooks.ShellOutput(ctx, shell, command)
		if err != nil || ctx.Err() != nil {
			continue
		}
		return parseLoginShellEnvDump(string(output), keys)
	}
	return map[string]string{}
}

func buildLoginShellEnvDumpCommand(keys []string) string {
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		if !isSafeCLIEnvKey(key) {
			continue
		}
		parts = append(parts, "printf '"+loginShellEnvLinePrefix+key+"=%s\\n' \"${"+key+"-}\"")
	}
	return strings.Join(parts, "; ")
}

func parseLoginShellEnvDump(output string, keys []string) map[string]string {
	wanted := make(map[string]struct{}, len(keys))
	for _, key := range keys {
		wanted[key] = struct{}{}
	}
	result := make(map[string]string, len(keys))
	for _, raw := range strings.Split(output, "\n") {
		line := strings.TrimSuffix(raw, "\r")
		rest, ok := strings.CutPrefix(line, loginShellEnvLinePrefix)
		if !ok {
			continue
		}
		key, value, found := strings.Cut(rest, "=")
		if !found {
			continue
		}
		if _, want := wanted[key]; !want {
			continue
		}
		result[key] = value
	}
	return result
}

func isSafeCLIEnvKey(name string) bool {
	if name == "" {
		return false
	}
	for i, char := range name {
		if char >= 'A' && char <= 'Z' || char >= 'a' && char <= 'z' || char == '_' {
			continue
		}
		if i > 0 && char >= '0' && char <= '9' {
			continue
		}
		return false
	}
	return true
}
