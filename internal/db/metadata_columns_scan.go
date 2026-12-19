package db

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
)

// metadataStringInterner 在单次元数据扫描内复用重复的表名与类型名字符串，
// 避免数十万列携带成千上万份完全相同的 TableName / Type 堆拷贝。
type metadataStringInterner struct {
	pool map[string]string
}

func (i *metadataStringInterner) intern(value string) string {
	if value == "" {
		return ""
	}
	if i.pool == nil {
		i.pool = make(map[string]string, 64)
	}
	if existing, ok := i.pool[value]; ok {
		return existing
	}
	i.pool[value] = value
	return value
}

// scanMetadataString 将数据库驱动扫描结果转为字符串；NULL 返回空串，
// 避免 fmt.Sprintf("%v", nil) 生成 "<nil>" 污染注释字段并绕过 omitempty。
func scanMetadataString(raw interface{}) string {
	switch typed := raw.(type) {
	case nil:
		return ""
	case string:
		return typed
	case []byte:
		if len(typed) == 0 {
			return ""
		}
		return string(typed)
	case sql.NullString:
		if !typed.Valid {
			return ""
		}
		return typed.String
	default:
		return fmt.Sprint(typed)
	}
}

func scanAllColumnsDirect4(
	ctx context.Context,
	conn *sql.DB,
	query string,
	skipTable func(tableName string) bool,
) ([]connection.ColumnDefinitionWithTable, error) {
	if conn == nil {
		return nil, fmt.Errorf("连接未打开")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	rows, err := conn.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var (
		cols          []connection.ColumnDefinitionWithTable
		tableInterner metadataStringInterner
		typeInterner  metadataStringInterner
		lastTable     string
		rawTable      sql.NullString
		rawName       sql.NullString
		rawType       sql.NullString
		rawComment    sql.NullString
	)

	for rows.Next() {
		rawTable.Valid, rawTable.String = false, ""
		rawName.Valid, rawName.String = false, ""
		rawType.Valid, rawType.String = false, ""
		rawComment.Valid, rawComment.String = false, ""

		if err := rows.Scan(&rawTable, &rawName, &rawType, &rawComment); err != nil {
			return nil, err
		}
		tableName := rawTable.String
		if !rawTable.Valid {
			tableName = ""
		}
		if skipTable != nil && skipTable(tableName) {
			continue
		}
		if tableName == lastTable {
			tableName = lastTable
		} else {
			tableName = tableInterner.intern(tableName)
			lastTable = tableName
		}

		colType := ""
		if rawType.Valid {
			colType = typeInterner.intern(rawType.String)
		}
		colName := ""
		if rawName.Valid {
			colName = rawName.String
		}
		comment := ""
		if rawComment.Valid {
			comment = rawComment.String
		}

		cols = append(cols, connection.ColumnDefinitionWithTable{
			TableName: tableName,
			Name:      colName,
			Type:      colType,
			Comment:   comment,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return cols, nil
}

func scanAllColumnsDirect5(
	ctx context.Context,
	conn *sql.DB,
	query string,
	formatTable func(schema, table string) string,
) ([]connection.ColumnDefinitionWithTable, error) {
	if conn == nil {
		return nil, fmt.Errorf("连接未打开")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	rows, err := conn.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var (
		cols          []connection.ColumnDefinitionWithTable
		tableInterner metadataStringInterner
		typeInterner  metadataStringInterner
		lastSchema    string
		lastTable     string
		lastFormatted string
		hasLast       bool
		rawSchema     sql.NullString
		rawTable      sql.NullString
		rawName       sql.NullString
		rawType       sql.NullString
		rawComment    sql.NullString
	)

	for rows.Next() {
		rawSchema.Valid, rawSchema.String = false, ""
		rawTable.Valid, rawTable.String = false, ""
		rawName.Valid, rawName.String = false, ""
		rawType.Valid, rawType.String = false, ""
		rawComment.Valid, rawComment.String = false, ""

		if err := rows.Scan(&rawSchema, &rawTable, &rawName, &rawType, &rawComment); err != nil {
			return nil, err
		}
		schema := ""
		if rawSchema.Valid {
			schema = rawSchema.String
		}
		table := ""
		if rawTable.Valid {
			table = rawTable.String
		}

		var tableName string
		if hasLast && schema == lastSchema && table == lastTable {
			tableName = lastFormatted
		} else {
			if formatTable != nil {
				tableName = formatTable(schema, table)
			} else if strings.TrimSpace(schema) != "" {
				tableName = schema + "." + table
			} else {
				tableName = table
			}
			tableName = tableInterner.intern(tableName)
			lastSchema = schema
			lastTable = table
			lastFormatted = tableName
			hasLast = true
		}

		colType := ""
		if rawType.Valid {
			colType = typeInterner.intern(rawType.String)
		}
		colName := ""
		if rawName.Valid {
			colName = rawName.String
		}
		comment := ""
		if rawComment.Valid {
			comment = rawComment.String
		}

		cols = append(cols, connection.ColumnDefinitionWithTable{
			TableName: tableName,
			Name:      colName,
			Type:      colType,
			Comment:   comment,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return cols, nil
}
