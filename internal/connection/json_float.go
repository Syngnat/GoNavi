package connection

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strconv"
)

const (
	jsonNonFiniteNaN              = "NaN"
	jsonNonFinitePositiveInfinity = "Infinity"
	jsonNonFiniteNegativeInfinity = "-Infinity"
)

// NormalizeJSONFloats 在 JSON 序列化边界将非有限浮点（NaN、+Inf、-Inf）转为
// JSON 可表示的字符串 "NaN" / "Infinity" / "-Infinity"。有限数字保持原值与原类型；
// 不含非有限浮点的常见结果集零拷贝透传，命中时仅复制发生变化路径上的容器，
// 不改写调用方持有的原始查询结果。
func NormalizeJSONFloats(value interface{}) interface{} {
	normalized, changed := normalizeJSONFloatValue(value)
	if !changed {
		return value
	}
	return normalized
}

func normalizeJSONFloatValue(value interface{}) (interface{}, bool) {
	if value == nil {
		return nil, false
	}
	switch typed := value.(type) {
	case float64:
		return normalizeJSONFloat64(typed)
	case float32:
		return normalizeJSONFloat32(typed)
	case json.Number:
		return normalizeJSONNumber(typed)
	case string, bool,
		int, int8, int16, int32, int64,
		uint, uint8, uint16, uint32, uint64, uintptr,
		[]byte:
		return value, false
	case map[string]interface{}:
		return normalizeJSONStringMap(typed)
	case []map[string]interface{}:
		rows, changed := normalizeJSONRows(typed)
		if !changed {
			return value, false
		}
		return rows, true
	case []interface{}:
		return normalizeJSONInterfaceSlice(typed)
	case []float64:
		return normalizeJSONFloat64Slice(typed)
	case []float32:
		return normalizeJSONFloat32Slice(typed)
	case ResultSetData:
		normalized, changed := normalizeJSONResultSetData(typed)
		if !changed {
			return value, false
		}
		return normalized, true
	case []ResultSetData:
		normalized, changed := normalizeJSONResultSetDataSlice(typed)
		if !changed {
			return value, false
		}
		return normalized, true
	}

	rv := reflect.ValueOf(value)
	switch rv.Kind() {
	case reflect.Float32, reflect.Float64:
		if text, ok := nonFiniteJSONFloatText(rv.Float()); ok {
			return text, true
		}
		return value, false
	case reflect.Pointer:
		if rv.IsNil() {
			return value, false
		}
		normalized, changed := normalizeJSONFloatValue(rv.Elem().Interface())
		if !changed {
			return value, false
		}
		return normalized, true
	case reflect.Slice:
		if rv.IsNil() {
			return nil, false
		}
		if rv.Type().Elem().Kind() == reflect.Uint8 {
			return value, false
		}
		return normalizeJSONReflectSlice(rv)
	case reflect.Array:
		if rv.Type().Elem().Kind() == reflect.Uint8 {
			return value, false
		}
		return normalizeJSONReflectSlice(rv)
	case reflect.Map:
		if rv.IsNil() {
			return nil, false
		}
		return normalizeJSONReflectMap(rv)
	default:
		return value, false
	}
}

func nonFiniteJSONFloatText(value float64) (string, bool) {
	switch {
	case math.IsNaN(value):
		return jsonNonFiniteNaN, true
	case math.IsInf(value, 1):
		return jsonNonFinitePositiveInfinity, true
	case math.IsInf(value, -1):
		return jsonNonFiniteNegativeInfinity, true
	default:
		return "", false
	}
}

func normalizeJSONFloat64(value float64) (interface{}, bool) {
	if text, ok := nonFiniteJSONFloatText(value); ok {
		return text, true
	}
	return value, false
}

func normalizeJSONFloat32(value float32) (interface{}, bool) {
	if text, ok := nonFiniteJSONFloatText(float64(value)); ok {
		return text, true
	}
	return value, false
}

func normalizeJSONNumber(value json.Number) (interface{}, bool) {
	parsed, err := strconv.ParseFloat(string(value), 64)
	if err != nil {
		// 1e500 等语法合法但溢出的数字保留原文本，不能被误判为 Infinity。
		return value, false
	}
	if text, ok := nonFiniteJSONFloatText(parsed); ok {
		return text, true
	}
	return value, false
}

func normalizeJSONStringMap(value map[string]interface{}) (interface{}, bool) {
	normalized, changed := normalizeJSONRow(value)
	if !changed {
		return value, false
	}
	return normalized, true
}

func normalizeJSONRow(row map[string]interface{}) (map[string]interface{}, bool) {
	if row == nil {
		return nil, false
	}
	var out map[string]interface{}
	for key, item := range row {
		normalized, changed := normalizeJSONFloatValue(item)
		if !changed {
			continue
		}
		if out == nil {
			out = make(map[string]interface{}, len(row))
			for originalKey, originalItem := range row {
				out[originalKey] = originalItem
			}
		}
		out[key] = normalized
	}
	if out == nil {
		return row, false
	}
	return out, true
}

func normalizeJSONRows(rows []map[string]interface{}) ([]map[string]interface{}, bool) {
	if rows == nil {
		return nil, false
	}
	var out []map[string]interface{}
	for index, row := range rows {
		normalized, changed := normalizeJSONRow(row)
		if !changed {
			continue
		}
		if out == nil {
			out = make([]map[string]interface{}, len(rows))
			copy(out, rows)
		}
		out[index] = normalized
	}
	if out == nil {
		return rows, false
	}
	return out, true
}

func normalizeJSONInterfaceSlice(items []interface{}) (interface{}, bool) {
	if items == nil {
		return items, false
	}
	var out []interface{}
	for index, item := range items {
		normalized, changed := normalizeJSONFloatValue(item)
		if !changed {
			continue
		}
		if out == nil {
			out = make([]interface{}, len(items))
			copy(out, items)
		}
		out[index] = normalized
	}
	if out == nil {
		return items, false
	}
	return out, true
}

func normalizeJSONFloat64Slice(values []float64) (interface{}, bool) {
	var out []interface{}
	for index, value := range values {
		text, ok := nonFiniteJSONFloatText(value)
		if !ok {
			continue
		}
		if out == nil {
			out = make([]interface{}, len(values))
			for originalIndex, originalValue := range values {
				out[originalIndex] = originalValue
			}
		}
		out[index] = text
	}
	if out == nil {
		return values, false
	}
	return out, true
}

func normalizeJSONFloat32Slice(values []float32) (interface{}, bool) {
	var out []interface{}
	for index, value := range values {
		text, ok := nonFiniteJSONFloatText(float64(value))
		if !ok {
			continue
		}
		if out == nil {
			out = make([]interface{}, len(values))
			for originalIndex, originalValue := range values {
				out[originalIndex] = originalValue
			}
		}
		out[index] = text
	}
	if out == nil {
		return values, false
	}
	return out, true
}

func normalizeJSONReflectSlice(rv reflect.Value) (interface{}, bool) {
	length := rv.Len()
	var out []interface{}
	for index := 0; index < length; index++ {
		normalized, changed := normalizeJSONFloatValue(rv.Index(index).Interface())
		if !changed {
			continue
		}
		if out == nil {
			out = make([]interface{}, length)
			for originalIndex := 0; originalIndex < length; originalIndex++ {
				out[originalIndex] = rv.Index(originalIndex).Interface()
			}
		}
		out[index] = normalized
	}
	if out == nil {
		return rv.Interface(), false
	}
	return out, true
}

func normalizeJSONReflectMap(rv reflect.Value) (interface{}, bool) {
	var out map[string]interface{}
	iter := rv.MapRange()
	for iter.Next() {
		normalized, changed := normalizeJSONFloatValue(iter.Value().Interface())
		if !changed {
			continue
		}
		if out == nil {
			out = make(map[string]interface{}, rv.Len())
			originalIter := rv.MapRange()
			for originalIter.Next() {
				out[mapKeyToString(originalIter.Key().Interface())] = originalIter.Value().Interface()
			}
		}
		out[mapKeyToString(iter.Key().Interface())] = normalized
	}
	if out == nil {
		return rv.Interface(), false
	}
	return out, true
}

func normalizeJSONResultSetData(data ResultSetData) (ResultSetData, bool) {
	rows, changed := normalizeJSONRows(data.Rows)
	if !changed {
		return data, false
	}
	data.Rows = rows
	return data, true
}

func normalizeJSONResultSetDataSlice(items []ResultSetData) ([]ResultSetData, bool) {
	if items == nil {
		return nil, false
	}
	var out []ResultSetData
	for index := range items {
		normalized, changed := normalizeJSONResultSetData(items[index])
		if !changed {
			continue
		}
		if out == nil {
			out = make([]ResultSetData, len(items))
			copy(out, items)
		}
		out[index] = normalized
	}
	if out == nil {
		return items, false
	}
	return out, true
}

// mapKeyToString 将非字符串 map key 转为 JSON 对象键，与驱动结果规范化保持一致。
func mapKeyToString(key interface{}) string {
	if key == nil {
		return "null"
	}
	if s, ok := key.(string); ok {
		return s
	}
	return fmt.Sprint(key)
}

// MarshalJSON 在 JSON 边界归一化 QueryResult.Data 与 Params 中的非有限浮点，
// 覆盖 Wails 绑定、WebServer RPC、ipc_profile 与 CLI --format json 输出。
func (r QueryResult) MarshalJSON() ([]byte, error) {
	type queryResultAlias QueryResult
	payload := queryResultAlias(r)
	payload.Data = NormalizeJSONFloats(r.Data)
	if r.Params != nil {
		if params, ok := NormalizeJSONFloats(r.Params).(map[string]any); ok {
			payload.Params = params
		}
	}
	return json.Marshal(payload)
}

// MarshalJSON 在 JSON 边界归一化 ResultSetData.Rows 中的非有限浮点，
// 同时保持调用方持有的原始行数据不变。
func (r ResultSetData) MarshalJSON() ([]byte, error) {
	type resultSetAlias ResultSetData
	payload := resultSetAlias(r)
	if rows, changed := normalizeJSONRows(r.Rows); changed {
		payload.Rows = rows
	}
	return json.Marshal(payload)
}
