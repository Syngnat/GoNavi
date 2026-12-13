//go:build gonavi_full_drivers || gonavi_kingbase_driver

package db

import (
	"database/sql"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"
)

func (k *KingbaseDB) ApplyChanges(tableName string, changes connection.ChangeSet) error {
	if k.conn == nil {
		return fmt.Errorf("连接未打开")
	}

	tx, err := k.conn.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	schema, table := splitKingbaseQualifiedTable(tableName)
	if table == "" {
		return localizedDatabaseRuntimeError("db.backend.error.table_name_required", nil)
	}

	qualifiedTable := quoteKingbaseIdent(table)
	if schema != "" {
		qualifiedTable = fmt.Sprintf("%s.%s", quoteKingbaseIdent(schema), quoteKingbaseIdent(table))
	}

	// 1. Deletes
	for _, pk := range changes.Deletes {
		var wheres []string
		var args []interface{}
		idx := 0
		for col, v := range pk {
			idx++
			wheres = append(wheres, fmt.Sprintf("%s = $%d", quoteKingbaseIdent(col), idx))
			args = append(args, v)
		}
		if len(wheres) == 0 {
			continue
		}
		query := fmt.Sprintf("DELETE FROM %s WHERE %s", qualifiedTable, strings.Join(wheres, " AND "))
		if _, err := tx.Exec(query, args...); err != nil {
			return fmt.Errorf("delete error: %v; sql=%s", err, query)
		}
	}

	// 2. Updates
	for _, update := range changes.Updates {
		var sets []string
		var args []interface{}
		idx := 0

		for col, v := range update.Values {
			idx++
			sets = append(sets, fmt.Sprintf("%s = $%d", quoteKingbaseIdent(col), idx))
			args = append(args, v)
		}
		if len(sets) == 0 {
			continue
		}

		var wheres []string
		for col, v := range update.Keys {
			idx++
			wheres = append(wheres, fmt.Sprintf("%s = $%d", quoteKingbaseIdent(col), idx))
			args = append(args, v)
		}
		if len(wheres) == 0 {
			return fmt.Errorf("更新操作需要主键条件")
		}

		query := fmt.Sprintf("UPDATE %s SET %s WHERE %s", qualifiedTable, strings.Join(sets, ", "), strings.Join(wheres, " AND "))
		if _, err := tx.Exec(query, args...); err != nil {
			return fmt.Errorf("update error: %v; sql=%s", err, query)
		}
	}

	// 3. Inserts：复用同一列组的预编译单行语句，避免万级同步重复 Parse/Describe 往返。
	execInsert, closeStmt := newTxPreparedInsertExec(tx)
	if err := execParameterizedInsertBatches(kingbaseInsertConfig(qualifiedTable, changes.Inserts, execInsert)); err != nil {
		closeStmt()
		return err
	}
	closeStmt()

	return tx.Commit()
}

// newTxPreparedInsertExec 在事务内按 SQL 文本缓存单个 *sql.Stmt：
// 单行插入模式下同一列组的所有行共享完全相同的 INSERT 语句，复用可显著降低往返开销；
// 若驱动不支持 Prepare，自动回退到 tx.Exec。
func newTxPreparedInsertExec(tx *sql.Tx) (func(string, ...interface{}) (sql.Result, error), func()) {
	var (
		cachedSQL  string
		cachedStmt *sql.Stmt
		prepareOff bool
	)
	closeCached := func() {
		if cachedStmt != nil {
			_ = cachedStmt.Close()
			cachedStmt = nil
			cachedSQL = ""
		}
	}
	exec := func(query string, args ...interface{}) (sql.Result, error) {
		if prepareOff {
			return tx.Exec(query, args...)
		}
		if cachedStmt == nil || cachedSQL != query {
			closeCached()
			stmt, err := tx.Prepare(query)
			if err != nil {
				prepareOff = true
				return tx.Exec(query, args...)
			}
			cachedSQL = query
			cachedStmt = stmt
		}
		return cachedStmt.Exec(args...)
	}
	return exec, closeCached
}

// kingbaseInsertConfig 返回人大金仓的参数化插入配置。
// gokb 对多条 VALUES 的 INSERT 只按第一组元组描述参数（实测：662 行 × 16 列
// 绑定 10592 个参数，驱动报 “statement requires 16”），因此固定按单行一条
// 语句执行；事务保持不变，批量语义由外层批次保证。
func kingbaseInsertConfig(
	qualifiedTable string,
	rows []map[string]interface{},
	exec func(string, ...interface{}) (sql.Result, error),
) parameterizedInsertConfig {
	return parameterizedInsertConfig{
		Table:       qualifiedTable,
		Rows:        rows,
		QuoteColumn: quoteKingbaseIdent,
		Placeholder: func(idx int) string {
			return fmt.Sprintf("$%d", idx)
		},
		Exec:    exec,
		MaxRows: 1,
	}
}

func splitKingbaseQualifiedTable(tableName string) (schema string, table string) {
	return splitKingbaseQualifiedNameCommon(tableName)
}
