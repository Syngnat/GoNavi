package app

import (
	"bytes"
	"context"
	"encoding/json"
	"sort"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
)

const mongoMetadataSampleLimit = 100

type mongoExportFindCommand struct {
	Find       string                 `json:"find"`
	Filter     map[string]interface{} `json:"filter"`
	Projection map[string]int         `json:"projection,omitempty"`
}

type mongoExportCountCommand struct {
	Count string                 `json:"count"`
	Query map[string]interface{} `json:"query"`
}

type mongoSampleFindCommand struct {
	Find   string                 `json:"find"`
	Filter map[string]interface{} `json:"filter"`
	Limit  int                    `json:"limit"`
}

func buildMongoExportFindCommand(tableName string, columns []string) string {
	cmd := mongoExportFindCommand{
		Find:   strings.TrimSpace(tableName),
		Filter: map[string]interface{}{},
	}
	if len(columns) > 0 {
		projection := make(map[string]int, len(columns)+1)
		includeID := false
		for _, col := range columns {
			name := strings.TrimSpace(col)
			if name == "" {
				continue
			}
			projection[name] = 1
			if name == "_id" {
				includeID = true
			}
		}
		if len(projection) > 0 {
			if !includeID {
				projection["_id"] = 0
			}
			cmd.Projection = projection
		}
	}
	raw, err := json.Marshal(cmd)
	if err != nil {
		return ""
	}
	return string(raw)
}

func buildMongoExportCountCommand(tableName string) string {
	raw, err := json.Marshal(mongoExportCountCommand{
		Count: strings.TrimSpace(tableName),
		Query: map[string]interface{}{},
	})
	if err != nil {
		return ""
	}
	return string(raw)
}

func isExportableQueryForDB(config connection.ConnectionConfig, query string) bool {
	if resolveDDLDBType(config) == "mongodb" {
		return isReadOnlyMongoCommand(query) || looksLikeSelectOrWith(query)
	}
	return looksLikeSelectOrWith(query)
}

func inferMongoColumnsFromSampleQuery(dbInst db.Database, tableName string) ([]connection.ColumnDefinition, error) {
	collName := strings.TrimSpace(tableName)
	if collName == "" {
		return []connection.ColumnDefinition{}, nil
	}
	rawCmd, err := json.Marshal(mongoSampleFindCommand{
		Find:   collName,
		Filter: map[string]interface{}{},
		Limit:  mongoMetadataSampleLimit,
	})
	if err != nil {
		return nil, err
	}

	var rows []map[string]interface{}
	var fields []string
	if q, ok := dbInst.(interface {
		QueryContext(context.Context, string) ([]map[string]interface{}, []string, error)
	}); ok {
		parent := db.MetadataContext(dbInst)
		if parent == nil {
			parent = context.Background()
		}
		ctx, cancel := context.WithTimeout(parent, 10*time.Second)
		defer cancel()
		rows, fields, err = q.QueryContext(ctx, string(rawCmd))
	} else {
		rows, fields, err = dbInst.Query(string(rawCmd))
	}
	if err != nil {
		return nil, err
	}

	fieldTypes := make(map[string]string, len(fields))
	for _, row := range rows {
		for key, value := range row {
			name := strings.TrimSpace(key)
			if name == "" {
				continue
			}
			inferred := inferMongoSampledValueType(value)
			existing, seen := fieldTypes[name]
			if !seen || existing == "null" {
				fieldTypes[name] = inferred
			} else if inferred != "null" && existing != inferred {
				fieldTypes[name] = "mixed"
			}
		}
	}
	for _, field := range fields {
		name := strings.TrimSpace(field)
		if name == "" {
			continue
		}
		if _, seen := fieldTypes[name]; !seen {
			fieldTypes[name] = "mixed"
		}
	}
	if len(fieldTypes) == 0 {
		return []connection.ColumnDefinition{}, nil
	}

	names := make([]string, 0, len(fieldTypes))
	for name := range fieldTypes {
		names = append(names, name)
	}
	sort.Strings(names)
	for i, name := range names {
		if name == "_id" && i > 0 {
			names = append(names[:i], names[i+1:]...)
			names = append([]string{"_id"}, names...)
			break
		}
	}

	columns := make([]connection.ColumnDefinition, 0, len(names))
	for _, name := range names {
		col := connection.ColumnDefinition{
			Name:     name,
			Type:     fieldTypes[name],
			Nullable: "YES",
		}
		if name == "_id" {
			col.Key = "PRI"
			col.Nullable = "NO"
		}
		columns = append(columns, col)
	}
	return columns, nil
}

func inferMongoSampledValueType(value interface{}) string {
	if value == nil {
		return "null"
	}
	switch v := value.(type) {
	case string:
		return "string"
	case bool:
		return "bool"
	case int, int32, int64:
		return "int64"
	case float32, float64, json.Number:
		return "double"
	case time.Time:
		return "date"
	case []interface{}:
		return "array"
	case map[string]interface{}:
		if len(v) == 1 {
			if _, ok := v["$oid"]; ok {
				return "objectId"
			}
			if _, ok := v["$date"]; ok {
				return "date"
			}
			if _, ok := v["$numberInt"]; ok {
				return "int32"
			}
			if _, ok := v["$numberLong"]; ok {
				return "int64"
			}
			if _, ok := v["$numberDecimal"]; ok {
				return "decimal128"
			}
			if _, ok := v["$binary"]; ok {
				return "binary"
			}
		}
		return "object"
	default:
		return "mixed"
	}
}

func formatExportCompositeCellJSON(val interface{}) (string, bool) {
	switch val.(type) {
	case map[string]interface{}, []interface{}:
		var buf bytes.Buffer
		encoder := json.NewEncoder(&buf)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(normalizeExportJSONValue(val)); err != nil {
			return "", false
		}
		return strings.TrimSuffix(buf.String(), "\n"), true
	default:
		return "", false
	}
}
