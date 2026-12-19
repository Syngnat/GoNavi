package sync

import (
	"GoNavi-Wails/internal/connection"
	"strings"
)

func collectRequiredColumns(inserts []map[string]interface{}, updates []connection.UpdateRow) map[string]string {
	// key: lower(columnName), value: original columnName
	required := make(map[string]string)
	for _, row := range inserts {
		for k := range row {
			key := strings.ToLower(strings.TrimSpace(k))
			if key == "" {
				continue
			}
			if _, exists := required[key]; !exists {
				required[key] = k
			}
		}
	}
	for _, u := range updates {
		for k := range u.Values {
			key := strings.ToLower(strings.TrimSpace(k))
			if key == "" {
				continue
			}
			if _, exists := required[key]; !exists {
				required[key] = k
			}
		}
	}
	return required
}

func filterInsertRows(inserts []map[string]interface{}, allowedLower map[string]struct{}) []map[string]interface{} {
	if len(inserts) == 0 || allowedLower == nil {
		return inserts
	}

	out := make([]map[string]interface{}, 0, len(inserts))
	for _, row := range inserts {
		if len(row) == 0 {
			out = append(out, row)
			continue
		}
		n := make(map[string]interface{}, len(row))
		for k, v := range row {
			if _, ok := allowedLower[strings.ToLower(strings.TrimSpace(k))]; ok {
				n[k] = v
			}
		}
		out = append(out, n)
	}
	return out
}

func filterUpdateRows(updates []connection.UpdateRow, allowedLower map[string]struct{}) []connection.UpdateRow {
	if len(updates) == 0 || allowedLower == nil {
		return updates
	}

	out := make([]connection.UpdateRow, 0, len(updates))
	for _, u := range updates {
		if len(u.Values) == 0 {
			continue
		}

		values := make(map[string]interface{}, len(u.Values))
		for k, v := range u.Values {
			if _, ok := allowedLower[strings.ToLower(strings.TrimSpace(k))]; ok {
				values[k] = v
			}
		}
		if len(values) == 0 {
			continue
		}
		out = append(out, connection.UpdateRow{
			Keys:   u.Keys,
			Values: values,
		})
	}
	return out
}

// buildTargetColumnNameMap builds a lower(name) -> canonical target column name lookup
// so case-sensitive targets (e.g. Dameng/Oracle double-quoted identifiers) always receive
// the target table's exact column casing.
func buildTargetColumnNameMap(targetCols []connection.ColumnDefinition) map[string]string {
	if len(targetCols) == 0 {
		return nil
	}
	names := make(map[string]string, len(targetCols))
	for _, col := range targetCols {
		canonical := strings.TrimSpace(col.Name)
		if canonical == "" {
			continue
		}
		lower := strings.ToLower(canonical)
		if _, exists := names[lower]; !exists {
			names[lower] = canonical
		}
	}
	return names
}

func remapRowKeysToTargetColumns(row map[string]interface{}, canonicalByLower map[string]string) map[string]interface{} {
	if len(row) == 0 || len(canonicalByLower) == 0 {
		return row
	}
	needsRemap := false
	for k := range row {
		if targetName, ok := canonicalByLower[strings.ToLower(strings.TrimSpace(k))]; ok && targetName != k {
			needsRemap = true
			break
		}
	}
	if !needsRemap {
		return row
	}
	remapped := make(map[string]interface{}, len(row))
	for k, v := range row {
		if targetName, ok := canonicalByLower[strings.ToLower(strings.TrimSpace(k))]; ok {
			remapped[targetName] = v
		} else {
			remapped[k] = v
		}
	}
	return remapped
}

func remapChangeSetToTargetColumnNames(changeSet connection.ChangeSet, targetCols []connection.ColumnDefinition) connection.ChangeSet {
	canonicalByLower := buildTargetColumnNameMap(targetCols)
	if len(canonicalByLower) == 0 {
		return changeSet
	}
	if len(changeSet.Inserts) > 0 {
		inserts := make([]map[string]interface{}, len(changeSet.Inserts))
		for i, row := range changeSet.Inserts {
			inserts[i] = remapRowKeysToTargetColumns(row, canonicalByLower)
		}
		changeSet.Inserts = inserts
	}
	if len(changeSet.Updates) > 0 {
		updates := make([]connection.UpdateRow, len(changeSet.Updates))
		for i, u := range changeSet.Updates {
			updates[i] = connection.UpdateRow{
				Keys:   remapRowKeysToTargetColumns(u.Keys, canonicalByLower),
				Values: remapRowKeysToTargetColumns(u.Values, canonicalByLower),
			}
		}
		changeSet.Updates = updates
	}
	if len(changeSet.Deletes) > 0 {
		deletes := make([]map[string]interface{}, len(changeSet.Deletes))
		for i, row := range changeSet.Deletes {
			deletes[i] = remapRowKeysToTargetColumns(row, canonicalByLower)
		}
		changeSet.Deletes = deletes
	}
	return changeSet
}

func sanitizeMySQLColumnType(t string) string {
	tt := strings.TrimSpace(t)
	if tt == "" {
		return "TEXT"
	}

	// 基础防护：避免把元数据中异常内容拼进 SQL。
	if strings.ContainsAny(tt, "`;\n\r") {
		return "TEXT"
	}
	return tt
}
