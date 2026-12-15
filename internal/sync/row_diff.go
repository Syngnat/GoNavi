package sync

import (
	"GoNavi-Wails/internal/connection"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

func syncComparableValuesEqual(left, right interface{}) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	a := normalizeComparableRowValue(left)
	b := normalizeComparableRowValue(right)
	switch av := a.(type) {
	case string:
		if bv, ok := b.(string); ok {
			return av == bv
		}
	case int64:
		switch bv := b.(type) {
		case int64:
			return av == bv
		case int:
			return av == int64(bv)
		case int32:
			return av == int64(bv)
		}
	case int:
		switch bv := b.(type) {
		case int:
			return av == bv
		case int64:
			return int64(av) == bv
		case int32:
			return av == int(bv)
		}
	case float64:
		if bv, ok := b.(float64); ok {
			return av == bv
		}
	case bool:
		if bv, ok := b.(bool); ok {
			return av == bv
		}
	}
	return fmt.Sprintf("%v", a) == fmt.Sprintf("%v", b)
}

func normalizeComparableRowValue(value interface{}) interface{} {
	if bytes, ok := value.([]byte); ok {
		return string(bytes)
	}
	return value
}

func lookupRowColumnValue(row map[string]interface{}, column string) (interface{}, bool) {
	if value, ok := row[column]; ok {
		return value, true
	}
	targetLower := strings.ToLower(strings.TrimSpace(column))
	if targetLower == "" {
		return nil, false
	}
	for k, v := range row {
		if strings.ToLower(strings.TrimSpace(k)) == targetLower {
			return v, true
		}
	}
	return nil, false
}

// diffRowsByKeyColumns compares rows by the complete, ordered key tuple.
// Updates and deletes retain every key component for the database driver.
func diffRowsByKeyColumns(keyColumns []string, sourceRows, targetRows []map[string]interface{}) ([]map[string]interface{}, []connection.UpdateRow, []map[string]interface{}, int) {
	targetMap := make(map[string]map[string]interface{}, len(targetRows))
	for _, row := range targetRows {
		key, ok := syncRowKey(row, keyColumns)
		if !ok {
			continue
		}
		targetMap[key] = row
	}

	sourceKeySet := make(map[string]struct{}, len(sourceRows))
	inserts := make([]map[string]interface{}, 0)
	updates := make([]connection.UpdateRow, 0)
	same := 0
	for _, sourceRow := range sourceRows {
		key, ok := syncRowKey(sourceRow, keyColumns)
		if !ok {
			continue
		}
		sourceKeySet[key] = struct{}{}
		if targetRow, exists := targetMap[key]; exists {
			changes := make(map[string]interface{})
			for column, value := range sourceRow {
				targetVal, _ := lookupRowColumnValue(targetRow, column)
				if !syncComparableValuesEqual(value, targetVal) {
					changes[column] = value
				}
			}
			if len(changes) == 0 {
				same++
				continue
			}
			updates = append(updates, connection.UpdateRow{
				Keys:   syncRowKeys(sourceRow, keyColumns),
				Values: changes,
			})
			continue
		}
		inserts = append(inserts, sourceRow)
	}

	deletes := make([]map[string]interface{}, 0)
	for key, row := range targetMap {
		if _, exists := sourceKeySet[key]; exists {
			continue
		}
		deletes = append(deletes, syncRowKeys(row, keyColumns))
	}
	return inserts, updates, deletes, same
}

func syncRowKeys(row map[string]interface{}, keyColumns []string) map[string]interface{} {
	keys := make(map[string]interface{}, len(keyColumns))
	for _, column := range keyColumns {
		value, _ := lookupRowColumnValue(row, column)
		keys[column] = value
	}
	return keys
}

func syncRowKey(row map[string]interface{}, keyColumns []string) (string, bool) {
	if len(keyColumns) == 0 {
		return "", false
	}
	if len(keyColumns) == 1 {
		value, ok := lookupRowColumnValue(row, keyColumns[0])
		if !ok || value == nil {
			return "", false
		}
		switch v := normalizeComparableRowValue(value).(type) {
		case int64:
			return "i:" + strconv.FormatInt(v, 10), true
		case int:
			return "i:" + strconv.Itoa(v), true
		case int32:
			return "i:" + strconv.FormatInt(int64(v), 10), true
		case uint64:
			return "u:" + strconv.FormatUint(v, 10), true
		case string:
			return "s:" + v, true
		}
	}
	values := make([]interface{}, 0, len(keyColumns))
	for _, column := range keyColumns {
		value, ok := lookupRowColumnValue(row, column)
		if !ok || value == nil {
			return "", false
		}
		value = normalizeComparableRowValue(value)
		values = append(values, value)
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return "", false
	}
	return string(encoded), true
}
