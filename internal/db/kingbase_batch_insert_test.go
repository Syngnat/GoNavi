//go:build gonavi_full_drivers || gonavi_kingbase_driver

package db

import (
	"database/sql"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

var kingbasePlaceholderPattern = regexp.MustCompile(`\$(\d+)`)

// gokb/KingbaseES 对多条 VALUES 的 INSERT 只按第一组元组描述参数，导致
// “got N parameters but the statement requires M”。这里钉住修复后的行为：
// 每条 INSERT 只包含一行元组，且占位符数量与绑定参数数量完全一致。
func TestKingbaseInsertConfigUsesSingleRowStatements(t *testing.T) {
	rows := make([]map[string]interface{}, 0, 5)
	for index := 0; index < 5; index++ {
		row := make(map[string]interface{}, 16)
		for column := 0; column < 16; column++ {
			row["col"+strconv.Itoa(column)] = index*16 + column
		}
		rows = append(rows, row)
	}

	type executed struct {
		query string
		args  []interface{}
	}
	var recorded []executed
	exec := func(query string, args ...interface{}) (sql.Result, error) {
		recorded = append(recorded, executed{query: query, args: args})
		return nil, nil
	}

	if err := execParameterizedInsertBatches(kingbaseInsertConfig(`"schema"."table"`, rows, exec)); err != nil {
		t.Fatalf("execParameterizedInsertBatches returned error: %v", err)
	}
	if len(recorded) != len(rows) {
		t.Fatalf("expected %d single-row statements, got %d", len(rows), len(recorded))
	}
	for index, statement := range recorded {
		valueGroups := strings.Count(statement.query, "(")
		// 表名带 schema 冒号不影响；VALUES 段只有一组元组。
		valuesAt := strings.Index(strings.ToUpper(statement.query), "VALUES")
		if valuesAt < 0 {
			t.Fatalf("statement %d has no VALUES clause: %s", index, statement.query)
		}
		valuesPart := statement.query[valuesAt:]
		if tuples := strings.Count(valuesPart, "("); tuples != 1 {
			t.Fatalf("statement %d contains %d value tuples, want 1 (groups=%d): %s", index, tuples, valueGroups, statement.query)
		}
		maxPlaceholder := 0
		for _, match := range kingbasePlaceholderPattern.FindAllStringSubmatch(statement.query, -1) {
			value, err := strconv.Atoi(match[1])
			if err != nil {
				t.Fatalf("invalid placeholder %q: %v", match[0], err)
			}
			if value > maxPlaceholder {
				maxPlaceholder = value
			}
		}
		if maxPlaceholder != 16 {
			t.Fatalf("statement %d placeholder max = %d, want 16: %s", index, maxPlaceholder, statement.query)
		}
		if len(statement.args) != maxPlaceholder {
			t.Fatalf("statement %d binds %d args but statement requires %d", index, len(statement.args), maxPlaceholder)
		}
	}
}

func TestCustomInsertMaxRowsUsesSingleRowForKingbase(t *testing.T) {
	if got := customInsertMaxRows(true); got != 1 {
		t.Fatalf("customInsertMaxRows(true) = %d, want 1", got)
	}
	if got := customInsertMaxRows(false); got != 0 {
		t.Fatalf("customInsertMaxRows(false) = %d, want 0", got)
	}
}
