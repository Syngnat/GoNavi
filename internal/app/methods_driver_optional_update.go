package app

import (
	"strings"

	"GoNavi-Wails/internal/db"
)

// 本文件聚合 optional driver「组件更新」状态的分层判定与文案（issue #1326）：
// revision 指纹含共享实现文件，主程序升级会让全部驱动的 revision 变化；
// 驱动库版本未变时降级为可选更新，避免全量误报「需更新」。

func optionalDriverAgentRevisionStatus(driverType string, pkg installedDriverPackage, packageMetaExists bool) (bool, string, string) {
	expected := db.OptionalDriverAgentRevision(driverType)
	if strings.TrimSpace(expected) == "" || !packageMetaExists || !db.IsOptionalGoDriver(driverType) || !shouldVerifyOptionalDriverAgentRevision(driverType, pkg.Version) {
		return false, "", expected
	}
	actual := strings.TrimSpace(pkg.AgentRevision)
	if actual == expected {
		return false, "", expected
	}
	displayName := resolveDriverDisplayName(driverDefinition{Type: driverType})
	if definition, ok := resolveDriverDefinition(driverType); ok {
		displayName = resolveDriverDisplayName(definition)
	}
	if actual == "" {
		return true, localizedDriverBackendText(nil, "driver_manager.backend.status.agent_revision_update_detail", map[string]any{
			"name":     displayName,
			"expected": expected,
		}), expected
	}
	return true, localizedDriverBackendText(nil, "driver_manager.backend.status.agent_revision_update_detail_with_actual", map[string]any{
		"name":     displayName,
		"actual":   actual,
		"expected": expected,
	}), expected
}

func optionalDriverPackageUpdateStatus(definition driverDefinition, pkg installedDriverPackage, packageMetaExists bool) (needsUpdate bool, optionalUpdate bool, reason string, expected string) {
	expected = strings.TrimSpace(db.OptionalDriverAgentRevision(definition.Type))
	// 已发布驱动的二进制指纹优先：它直接对应“这份驱动代码有没有更新”。
	// 指纹一致视为已是最新，不再因为内嵌 revision 不同而误报更新；
	// 指纹不同则给出可选更新，不必等客户端发版。索引未加载时回退到 revision 判定。
	buildIsCurrent := false
	if latestBuild, ok := publishedOptionalDriverAgentBuildSHA(definition.Type); ok {
		if installedBuild, installedOK := installedOptionalDriverAgentBuildSHA(pkg); installedOK {
			if installedBuild == latestBuild {
				buildIsCurrent = true
			} else {
				return false, true, localizedDriverBackendText(nil, "driver_manager.backend.status.optional_component_update_detail", nil), expected
			}
		}
	}
	if !buildIsCurrent {
		needsUpdate, reason, expected = optionalDriverAgentRevisionStatus(definition.Type, pkg, packageMetaExists)
		if needsUpdate && !optionalDriverLibraryVersionChanged(definition, pkg) {
			// revision 变化但驱动库版本未变：多为共享实现文件随主程序升级变化，
			// 降级为可选更新（不阻断、可关闭），避免全驱动误报「需更新」（issue #1326）
			needsUpdate = false
			optionalUpdate = true
			reason = localizedDriverBackendText(nil, "driver_manager.backend.status.optional_component_update_detail", nil)
		}
		if needsUpdate {
			return true, false, reason, expected
		}
	}
	if mongoDriverNeedsLegacyCompatibilityUpdate(definition, pkg, packageMetaExists) {
		pinned := strings.TrimSpace(definition.PinnedVersion)
		installed := strings.TrimSpace(pkg.Version)
		return true, false, localizedDriverBackendText(nil, "driver_manager.backend.status.mongodb_compatibility_update_detail", map[string]any{
			"recommended": pinned,
			"installed":   installed,
		}), expected
	}
	return false, optionalUpdate, reason, expected
}

// optionalDriverLibraryVersionChanged 判断驱动库版本是否发生了变化：
// 已安装版本与清单推荐版本不一致（含已安装版本缺失）视为变化。
func optionalDriverLibraryVersionChanged(definition driverDefinition, pkg installedDriverPackage) bool {
	installed := normalizeVersion(strings.TrimSpace(pkg.Version))
	if installed == "" {
		return true
	}
	// 与清单 pinned 版本或 latest 任一命中即视为"版本未变化"：
	// 用户安装 latest（非 pinned）后，仅共享文件导致的 revision 变化
	// 不应再误报「需更新」（issue #1326 复审）
	if pinned := normalizeVersion(strings.TrimSpace(definition.PinnedVersion)); pinned == installed {
		return false
	}
	latest := normalizeVersion(strings.TrimSpace(latestDriverVersionMap[normalizeDriverType(definition.Type)]))
	return latest != installed
}

func mongoDriverNeedsLegacyCompatibilityUpdate(definition driverDefinition, pkg installedDriverPackage, packageMetaExists bool) bool {
	if normalizeDriverType(definition.Type) != "mongodb" || !packageMetaExists {
		return false
	}
	pinned := normalizeVersion(strings.TrimSpace(definition.PinnedVersion))
	installed := normalizeVersion(strings.TrimSpace(pkg.Version))
	if pinned == "" || installed == "" {
		return false
	}
	return resolveMongoDriverMajorFromVersion(installed) == 2 && resolveMongoDriverMajorFromVersion(pinned) == 1
}
