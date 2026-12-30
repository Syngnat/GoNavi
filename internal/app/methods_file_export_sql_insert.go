package app

import (
	"bufio"
	"fmt"
	"io"
	"strings"
	"time"
)

type sqlInsertExportConsumer struct {
	w                 *bufio.Writer
	dbType            string
	quotedTable       string
	columnTypeMap     map[string]string
	columns           []string
	quotedCols        []string
	columnList        string
	columnTypes       []string
	targetColumns     map[string]string
	hiveSourceTargets map[string]string
	hiveLayout        *hiveInsertLayout
	valueBuf          []string
	rowCount          int64
	mode              sqlInsertExportMode
	pendingRows       int
	statementBuf      strings.Builder
	onRowProgress     func(exportedRows int64)
	lastReportedRows  int64
	lastReportedAt    time.Time
}

type sqlInsertExportMode int

const (
	sqlInsertExportModeSingle sqlInsertExportMode = iota
	sqlInsertExportModeMultiValues
	sqlInsertExportModeInsertAll
)

func resolveSQLInsertExportMode(dbType string) sqlInsertExportMode {
	switch normalizeSQLClassifierDBType(dbType) {
	case "mysql", "mariadb", "oceanbase", "diros", "starrocks", "sphinx", "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "sqlserver", "sqlite", "duckdb", "clickhouse", "iris":
		return sqlInsertExportModeMultiValues
	case "oracle", "dameng":
		return sqlInsertExportModeInsertAll
	default:
		return sqlInsertExportModeSingle
	}
}

func (c *sqlInsertExportConsumer) SetColumns(columns []string) error {
	if normalizeInsertSQLDialect(c.dbType) == "hive" {
		return c.setHiveColumns(columns)
	}
	c.columns = append([]string(nil), columns...)
	c.quotedCols = make([]string, 0, len(columns))
	c.columnTypes = make([]string, len(columns))
	c.valueBuf = make([]string, len(columns))
	for _, column := range columns {
		targetColumn := column
		if len(c.targetColumns) > 0 {
			mappedColumn, ok := c.targetColumns[normalizeColumnName(column)]
			if !ok || strings.TrimSpace(mappedColumn) == "" {
				return fmt.Errorf("query result column %q does not match the INSERT target table", column)
			}
			targetColumn = mappedColumn
		}
		c.quotedCols = append(c.quotedCols, quoteIdentByType(c.dbType, targetColumn))
	}
	for i, column := range columns {
		c.columnTypes[i] = c.columnTypeMap[normalizeColumnName(column)]
	}
	c.columnList = strings.Join(c.quotedCols, ", ")
	c.mode = resolveSQLInsertExportMode(c.dbType)
	return nil
}

func (c *sqlInsertExportConsumer) ConsumeRow(row map[string]interface{}) error {
	if normalizeInsertSQLDialect(c.dbType) == "hive" {
		return c.consumeHiveRow(row)
	}
	for i, column := range c.columns {
		c.valueBuf[i] = formatImportSQLValue(c.dbType, c.columnTypeMap[normalizeColumnName(column)], row[column])
	}
	return c.consumeValueBuf()
}

func (c *sqlInsertExportConsumer) ConsumeRowValues(values []interface{}) error {
	if normalizeInsertSQLDialect(c.dbType) == "hive" {
		row := make(map[string]interface{}, len(c.columns))
		for i, name := range c.columns {
			if i < len(values) {
				row[name] = values[i]
			}
		}
		return c.consumeHiveRow(row)
	}
	for i := range c.columns {
		var value interface{}
		if i < len(values) {
			value = values[i]
		}
		c.valueBuf[i] = formatImportSQLValue(c.dbType, c.columnTypes[i], value)
	}
	return c.consumeValueBuf()
}

func (c *sqlInsertExportConsumer) writeValueTupleToBuilder(sb *strings.Builder) {
	sb.WriteByte('(')
	for i, val := range c.valueBuf {
		if i > 0 {
			sb.WriteString(", ")
		}
		sb.WriteString(val)
	}
	sb.WriteByte(')')
}

func (c *sqlInsertExportConsumer) estimatedValueTupleLen() int {
	total := 2
	for i, val := range c.valueBuf {
		if i > 0 {
			total += 2
		}
		total += len(val)
	}
	return total
}

func (c *sqlInsertExportConsumer) consumeValueBuf() error {
	switch c.mode {
	case sqlInsertExportModeMultiValues, sqlInsertExportModeInsertAll:
		return c.appendBatchRowFromBuf()
	default:
		if _, err := c.w.WriteString("INSERT INTO "); err != nil {
			return err
		}
		if _, err := c.w.WriteString(c.quotedTable); err != nil {
			return err
		}
		if _, err := c.w.WriteString(" ("); err != nil {
			return err
		}
		if _, err := c.w.WriteString(c.columnList); err != nil {
			return err
		}
		if _, err := c.w.WriteString(") VALUES ("); err != nil {
			return err
		}
		for i, val := range c.valueBuf {
			if i > 0 {
				if _, err := c.w.WriteString(", "); err != nil {
					return err
				}
			}
			if _, err := c.w.WriteString(val); err != nil {
				return err
			}
		}
		if _, err := c.w.WriteString(");\n"); err != nil {
			return err
		}
		c.rowCount++
		c.maybeReportRowProgress(false)
		return nil
	}
}

func (c *sqlInsertExportConsumer) appendBatchRowFromBuf() error {
	tupleLen := c.estimatedValueTupleLen()
	if c.pendingRows > 0 {
		separatorLen := 2
		if c.mode == sqlInsertExportModeInsertAll {
			separatorLen = 3
		}
		if c.pendingRows >= sqlExportInsertBatchMaxRows || c.statementBuf.Len()+tupleLen+separatorLen >= sqlExportInsertBatchMaxBytes {
			if err := c.Flush(); err != nil {
				return err
			}
		}
	}

	switch c.mode {
	case sqlInsertExportModeMultiValues:
		if c.pendingRows == 0 {
			c.statementBuf.WriteString("INSERT INTO ")
			c.statementBuf.WriteString(c.quotedTable)
			c.statementBuf.WriteString(" (")
			c.statementBuf.WriteString(c.columnList)
			c.statementBuf.WriteString(") VALUES ")
		} else {
			c.statementBuf.WriteString(",\n")
		}
		c.writeValueTupleToBuilder(&c.statementBuf)
	case sqlInsertExportModeInsertAll:
		if c.pendingRows == 0 {
			c.statementBuf.WriteString("INSERT ALL\n")
		}
		c.statementBuf.WriteString("  INTO ")
		c.statementBuf.WriteString(c.quotedTable)
		c.statementBuf.WriteString(" (")
		c.statementBuf.WriteString(c.columnList)
		c.statementBuf.WriteString(") VALUES ")
		c.writeValueTupleToBuilder(&c.statementBuf)
		c.statementBuf.WriteByte('\n')
	}

	c.pendingRows++
	if c.pendingRows >= sqlExportInsertBatchMaxRows || c.statementBuf.Len() >= sqlExportInsertBatchMaxBytes {
		return c.Flush()
	}
	return nil
}

func (c *sqlInsertExportConsumer) Flush() error {
	if c == nil || c.pendingRows == 0 {
		return nil
	}
	switch c.mode {
	case sqlInsertExportModeMultiValues:
		c.statementBuf.WriteString(";\n")
	case sqlInsertExportModeInsertAll:
		c.statementBuf.WriteString("SELECT 1 FROM DUAL;\n")
	default:
		return nil
	}
	if _, err := c.w.WriteString(c.statementBuf.String()); err != nil {
		return err
	}
	c.rowCount += int64(c.pendingRows)
	c.pendingRows = 0
	c.statementBuf.Reset()
	c.maybeReportRowProgress(false)
	return nil
}

func (c *sqlInsertExportConsumer) maybeReportRowProgress(force bool) {
	if c == nil || c.onRowProgress == nil {
		return
	}
	now := time.Now()
	if !force {
		if c.rowCount-c.lastReportedRows < exportProgressRowInterval && !c.lastReportedAt.IsZero() && now.Sub(c.lastReportedAt) < exportProgressTimeInterval {
			return
		}
	}
	c.lastReportedRows = c.rowCount
	c.lastReportedAt = now
	c.onRowProgress(c.rowCount)
}

type sqlInsertExportFileWriter struct {
	writer   *bufio.Writer
	consumer *sqlInsertExportConsumer
	closed   bool
}

func newSQLInsertExportFileWriter(f io.Writer, options ExportFileOptions) (*sqlInsertExportFileWriter, error) {
	dialect := strings.TrimSpace(options.InsertSQLDialect)
	targetTable := strings.TrimSpace(options.InsertSQLTargetTable)
	if dialect == "" {
		return nil, fmt.Errorf("INSERT SQL export requires a database dialect")
	}
	if targetTable == "" && !options.InsertSQLAllowEmptyTargetTable {
		return nil, fmt.Errorf("INSERT SQL export requires a target table")
	}
	quotedTable := quoteQualifiedIdentByType(dialect, "<table_name>")
	if targetTable != "" {
		quotedTable = quoteQualifiedIdentByType(dialect, targetTable)
	}

	var hiveLayout *hiveInsertLayout
	if normalizeInsertSQLDialect(dialect) == "hive" {
		var err error
		hiveLayout, err = newHiveInsertLayout(hiveDefsFromExportOptions(options), options.InsertSQLPartitionColumns)
		if err != nil {
			return nil, err
		}
	}
	writer := bufio.NewWriterSize(f, 1024*1024)
	return &sqlInsertExportFileWriter{
		writer: writer,
		consumer: &sqlInsertExportConsumer{
			w:             writer,
			dbType:        dialect,
			quotedTable:   quotedTable,
			hiveLayout:    hiveLayout,
			columnTypeMap: options.InsertSQLColumnTypes,
			targetColumns: options.InsertSQLTargetColumns,
		},
	}, nil
}

func (w *sqlInsertExportFileWriter) SetColumns(columns []string) error {
	return w.consumer.SetColumns(columns)
}

func (w *sqlInsertExportFileWriter) ConsumeRow(row map[string]interface{}) error {
	return w.consumer.ConsumeRow(row)
}

func (w *sqlInsertExportFileWriter) ConsumeRowValues(values []interface{}) error {
	return w.consumer.ConsumeRowValues(values)
}

func (w *sqlInsertExportFileWriter) Close() error {
	if w == nil || w.closed {
		return nil
	}
	w.closed = true
	if err := w.consumer.Flush(); err != nil {
		return err
	}
	return w.writer.Flush()
}
