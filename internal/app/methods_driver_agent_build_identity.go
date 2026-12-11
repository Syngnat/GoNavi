package app

import (
	stdRuntime "runtime"
	"strings"
)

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

// installedOptionalDriverAgentBuildSHA 计算已安装驱动二进制的 SHA-256。
func installedOptionalDriverAgentBuildSHA(pkg installedDriverPackage) (string, bool) {
	path := strings.TrimSpace(pkg.ExecutablePath)
	if path == "" {
		return "", false
	}
	sha, err := hashFileSHA256(path)
	if err != nil {
		return "", false
	}
	sha = strings.ToLower(strings.TrimSpace(sha))
	if len(sha) != 64 {
		return "", false
	}
	return sha, true
}

// shortDriverBuild 把构建指纹截成适合展示/日志的 12 位前缀。
func shortDriverBuild(sha string) string {
	trimmed := strings.TrimSpace(sha)
	if len(trimmed) > 12 {
		return trimmed[:12]
	}
	return trimmed
}
