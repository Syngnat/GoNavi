package app

import (
	"os"
	stdRuntime "runtime"
	"strings"
	"sync"
)

type driverBuildHashCacheEntry struct {
	size    int64
	modTime int64
	sha     string
}

var driverBuildHashCache sync.Map

// 本文件按「驱动构建指纹」判定驱动是否需要更新，而不是只认客户端内嵌的源码 revision。
// 驱动发布包里的每个平台二进制在 GoNavi-DriverAgents-Index.json 的 entries 里都有
// 解包后二进制的 SHA-256；只改驱动代码时，这个指纹会变，客户端不必发版就能发现新构建。

// publishedOptionalDriverAgentBuildSHA 返回当前平台已发布驱动二进制的 SHA-256。
// 优先读当前发布通道的 tag 缓存，再回退 latest；索引尚未加载时返回 false。
func publishedOptionalDriverAgentBuildSHA(driverType string) (string, bool) {
	normalized := normalizeDriverType(driverType)
	if normalized == "" {
		return "", false
	}
	assetName := optionalDriverReleaseAssetNameForType(normalized, stdRuntime.GOOS, stdRuntime.GOARCH)
	cacheKeys := make([]string, 0, 2)
	if tag := strings.TrimSpace(currentDriverReleaseTag()); tag != "" {
		cacheKeys = append(cacheKeys, "tag:"+tag)
	}
	cacheKeys = append(cacheKeys, "latest")
	for _, cacheKey := range cacheKeys {
		entry, ok := readReleaseAssetCacheEntry(cacheKey)
		if !ok {
			continue
		}
		sha := strings.ToLower(strings.TrimSpace(entry.EntrySHA256ByKey[assetName]))
		if len(sha) == 64 {
			return sha, true
		}
	}
	return "", false
}

// installedOptionalDriverAgentBuildSHA 计算已安装驱动二进制的 SHA-256（按路径+大小+mtime 缓存）。
func installedOptionalDriverAgentBuildSHA(pkg installedDriverPackage) (string, bool) {
	path := strings.TrimSpace(pkg.ExecutablePath)
	if path == "" {
		return "", false
	}
	info, statErr := os.Stat(path)
	if statErr != nil {
		return "", false
	}
	if cached, ok := driverBuildHashCache.Load(path); ok {
		entry := cached.(driverBuildHashCacheEntry)
		if entry.size == info.Size() && entry.modTime == info.ModTime().UnixNano() {
			return entry.sha, true
		}
	}
	sha, err := hashFileSHA256(path)
	if err != nil {
		return "", false
	}
	sha = strings.ToLower(strings.TrimSpace(sha))
	if len(sha) != 64 {
		return "", false
	}
	driverBuildHashCache.Store(path, driverBuildHashCacheEntry{size: info.Size(), modTime: info.ModTime().UnixNano(), sha: sha})
	return sha, true
}

// shortDriverBuild 已移除：更新提示统一用现有 i18n 文案，不展示哈希前缀。
