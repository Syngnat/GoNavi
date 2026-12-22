package synccdc

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/go-mysql-org/go-mysql/replication"
	"github.com/shopspring/decimal"
)

var errMySQLSchemaColumnCountMismatch = errors.New("MySQL binlog row column count does not match cached table schema")

type mysqlColumnMeta struct {
	Name         string
	DataType     string
	ColumnType   string
	Ordinal      int
	IsPrimaryKey bool
	IsUnsigned   bool
	IsText       bool
	EnumValues   []string
	SetValues    []string
}

type mysqlTableSchema struct {
	Database    string
	Table       string
	Columns     []mysqlColumnMeta
	PrimaryKeys []string
}

func buildMySQLColumnMeta(name, dataType, columnType, columnKey, characterSet string, ordinal int) mysqlColumnMeta {
	lowerDataType := strings.ToLower(strings.TrimSpace(dataType))
	lowerColType := strings.ToLower(strings.TrimSpace(columnType))
	meta := mysqlColumnMeta{
		Name:         strings.TrimSpace(name),
		DataType:     lowerDataType,
		ColumnType:   strings.TrimSpace(columnType),
		Ordinal:      ordinal,
		IsPrimaryKey: strings.EqualFold(strings.TrimSpace(columnKey), "PRI"),
		IsUnsigned:   strings.Contains(lowerColType, "unsigned"),
		IsText:       isMySQLTextColumn(lowerDataType, characterSet),
	}
	switch lowerDataType {
	case "enum":
		meta.EnumValues = parseMySQLEnumSetValues(columnType)
	case "set":
		meta.SetValues = parseMySQLEnumSetValues(columnType)
	}
	return meta
}

func isMySQLTextColumn(lowerDataType, characterSet string) bool {
	switch lowerDataType {
	case "binary", "varbinary", "tinyblob", "blob", "mediumblob", "longblob",
		"bit", "geometry", "point", "linestring", "polygon",
		"multipoint", "multilinestring", "multipolygon",
		"geomcollection", "geometrycollection", "vector":
		return false
	case "char", "varchar", "tinytext", "text", "mediumtext", "longtext", "json", "enum", "set":
		return true
	default:
		return strings.TrimSpace(characterSet) != ""
	}
}

// parseMySQLEnumSetValues extracts literal member strings from a MySQL
// COLUMN_TYPE declaration such as enum('a','b”c','d') or set('x','y').
func parseMySQLEnumSetValues(columnType string) []string {
	openIdx := strings.IndexByte(columnType, '(')
	closeIdx := strings.LastIndexByte(columnType, ')')
	if openIdx < 0 || closeIdx <= openIdx+1 {
		return nil
	}
	body := columnType[openIdx+1 : closeIdx]
	values := make([]string, 0, 4)
	for i := 0; i < len(body); {
		for i < len(body) && (body[i] == ' ' || body[i] == '\t' || body[i] == ',') {
			i++
		}
		if i >= len(body) || body[i] != '\'' {
			break
		}
		i++
		var sb strings.Builder
		closed := false
		for i < len(body) {
			ch := body[i]
			if ch == '\\' && i+1 < len(body) {
				sb.WriteByte(body[i+1])
				i += 2
				continue
			}
			if ch == '\'' {
				if i+1 < len(body) && body[i+1] == '\'' {
					sb.WriteByte('\'')
					i += 2
					continue
				}
				i++
				closed = true
				break
			}
			sb.WriteByte(ch)
			i++
		}
		if !closed {
			return nil
		}
		values = append(values, sb.String())
	}
	return values
}

func buildMySQLRowAndKey(schema *mysqlTableSchema, values []any, tableMap *replication.TableMapEvent) (map[string]any, map[string]any, error) {
	if schema == nil || len(schema.Columns) == 0 {
		return nil, nil, errors.New("MySQL CDC table schema is unavailable")
	}
	if len(values) != len(schema.Columns) {
		return nil, nil, fmt.Errorf("%w: table %s.%s expected %d columns, got %d", errMySQLSchemaColumnCountMismatch, schema.Database, schema.Table, len(schema.Columns), len(values))
	}
	var mapColumnNames []string
	if tableMap != nil {
		mapColumnNames = tableMap.ColumnNameString()
	}
	row := make(map[string]any, len(schema.Columns))
	for idx, col := range schema.Columns {
		colName := col.Name
		if idx < len(mapColumnNames) && strings.TrimSpace(mapColumnNames[idx]) != "" {
			colName = strings.TrimSpace(mapColumnNames[idx])
		}
		converted, err := convertMySQLBinlogValue(col, values[idx])
		if err != nil {
			return nil, nil, fmt.Errorf("decode MySQL binlog column %s.%s.%s: %w", schema.Database, schema.Table, colName, err)
		}
		row[colName] = converted
	}
	key := extractMySQLRowKey(schema, row)
	return row, key, nil
}

func extractMySQLRowKey(schema *mysqlTableSchema, row map[string]any) map[string]any {
	if schema == nil || len(row) == 0 {
		return nil
	}
	if len(schema.PrimaryKeys) == 0 {
		copied := make(map[string]any, len(row))
		for k, v := range row {
			copied[k] = v
		}
		return copied
	}
	key := make(map[string]any, len(schema.PrimaryKeys))
	for _, pk := range schema.PrimaryKeys {
		if value, ok := lookupMySQLRowValue(row, pk); ok {
			key[pk] = value
		}
	}
	return key
}

func lookupMySQLRowValue(row map[string]any, column string) (any, bool) {
	if value, ok := row[column]; ok {
		return value, true
	}
	for k, v := range row {
		if strings.EqualFold(k, column) {
			return v, true
		}
	}
	return nil, false
}

func convertMySQLBinlogValue(col mysqlColumnMeta, raw any) (any, error) {
	if raw == nil {
		return nil, nil
	}
	switch v := raw.(type) {
	case *replication.JsonDiff, replication.JsonDiff:
		return nil, errors.New("partial JSON binlog updates (binlog_row_value_options=PARTIAL_JSON) are not supported; disable PARTIAL_JSON so full JSON values are logged")
	case decimal.Decimal:
		return v.String(), nil
	case *decimal.Decimal:
		if v == nil {
			return nil, nil
		}
		return v.String(), nil
	case time.Time:
		return formatMySQLBinlogTime(col.DataType, v), nil
	case []byte:
		if col.IsText {
			return string(v), nil
		}
		copied := make([]byte, len(v))
		copy(copied, v)
		return copied, nil
	case int8:
		if col.IsUnsigned {
			return uint64(uint8(v)), nil
		}
		return int64(v), nil
	case int16:
		if col.IsUnsigned {
			return uint64(uint16(v)), nil
		}
		return int64(v), nil
	case int32:
		if col.IsUnsigned {
			if col.DataType == "mediumint" {
				return uint64(uint32(v) & 0x00ffffff), nil
			}
			return uint64(uint32(v)), nil
		}
		return int64(v), nil
	case int64:
		if col.DataType == "enum" {
			return decodeMySQLEnumValue(col.EnumValues, v), nil
		}
		if col.DataType == "set" {
			return decodeMySQLSetValue(col.SetValues, uint64(v)), nil
		}
		if col.IsUnsigned {
			return uint64(v), nil
		}
		return v, nil
	case uint64:
		if col.DataType == "enum" {
			return decodeMySQLEnumValue(col.EnumValues, int64(v)), nil
		}
		if col.DataType == "set" {
			return decodeMySQLSetValue(col.SetValues, v), nil
		}
		return v, nil
	case int:
		if col.DataType == "enum" {
			return decodeMySQLEnumValue(col.EnumValues, int64(v)), nil
		}
		if col.DataType == "set" {
			return decodeMySQLSetValue(col.SetValues, uint64(v)), nil
		}
		return int64(v), nil
	default:
		return raw, nil
	}
}

func formatMySQLBinlogTime(dataType string, t time.Time) string {
	switch dataType {
	case "date":
		return t.Format("2006-01-02")
	default:
		if t.Nanosecond() == 0 {
			return t.Format("2006-01-02 15:04:05")
		}
		return t.Format("2006-01-02 15:04:05.999999")
	}
}

func decodeMySQLEnumValue(members []string, index int64) any {
	if index == 0 {
		return ""
	}
	if index > 0 && int(index) <= len(members) {
		return members[index-1]
	}
	return index
}

func decodeMySQLSetValue(members []string, mask uint64) any {
	if mask == 0 {
		return ""
	}
	if len(members) == 0 {
		return mask
	}
	selected := make([]string, 0, len(members))
	for bit, member := range members {
		if bit >= 64 {
			break
		}
		if mask&(uint64(1)<<uint(bit)) != 0 {
			selected = append(selected, member)
		}
	}
	if len(selected) == 0 {
		return mask
	}
	return strings.Join(selected, ",")
}

func mysqlKeyMapsEqual(left, right map[string]any) bool {
	if len(left) != len(right) {
		return false
	}
	for k, lv := range left {
		rv, ok := lookupMySQLRowValue(right, k)
		if !ok {
			return false
		}
		if !mysqlKeyScalarEqual(lv, rv) {
			return false
		}
	}
	return true
}

func mysqlKeyScalarEqual(left, right any) bool {
	if left == nil && right == nil {
		return true
	}
	if left == nil || right == nil {
		return false
	}
	if lb, ok := left.([]byte); ok {
		rb, ok := right.([]byte)
		return ok && string(lb) == string(rb)
	}
	return fmt.Sprintf("%T:%v", left, left) == fmt.Sprintf("%T:%v", right, right)
}
