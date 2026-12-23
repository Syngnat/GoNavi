package main

import "fmt"

type agentStreamResponseWriter struct {
	writer      *agentResponseWriter
	requestID   int64
	columns     []string
	fieldTypes  []string
	columnsSet  bool
	columnsSent bool
	rows        [][]interface{}
	rowCount    int64
}

func newAgentStreamResponseWriter(writer *agentResponseWriter, requestID int64) *agentStreamResponseWriter {
	return &agentStreamResponseWriter{
		writer:    writer,
		requestID: requestID,
	}
}

func (w *agentStreamResponseWriter) SetColumns(columns []string) error {
	w.columns = append([]string(nil), columns...)
	w.fieldTypes = nil
	w.columnsSet = true
	w.columnsSent = false
	return nil
}

func (w *agentStreamResponseWriter) SetColumnTypes(types []string) error {
	if !w.columnsSet || w.columnsSent || len(types) != len(w.columns) {
		return nil
	}
	w.fieldTypes = append([]string(nil), types...)
	return w.ensureColumnsSent()
}

func (w *agentStreamResponseWriter) ensureColumnsSent() error {
	if w.columnsSent || !w.columnsSet {
		return nil
	}
	w.columnsSent = true
	return w.writer.write(agentResponse{
		ID:         w.requestID,
		Success:    true,
		ChunkType:  agentChunkColumns,
		Fields:     w.columns,
		FieldTypes: w.fieldTypes,
	})
}

func (w *agentStreamResponseWriter) ConsumeRow(row map[string]interface{}) error {
	if len(w.columns) == 0 {
		return fmt.Errorf("流式查询缺少列定义")
	}
	values := make([]interface{}, len(w.columns))
	for idx, column := range w.columns {
		values[idx] = row[column]
	}
	return w.ConsumeRowValues(values)
}

func (w *agentStreamResponseWriter) ConsumeRowValues(values []interface{}) error {
	if err := w.ensureColumnsSent(); err != nil {
		return err
	}
	row := append([]interface{}(nil), values...)
	w.rows = append(w.rows, row)
	w.rowCount++
	if len(w.rows) < agentStreamBatchSize {
		return nil
	}
	return w.flushRows()
}

func (w *agentStreamResponseWriter) flushRows() error {
	if len(w.rows) == 0 {
		return nil
	}
	if err := w.ensureColumnsSent(); err != nil {
		return err
	}
	rows := w.rows
	w.rows = nil
	return w.writer.write(agentResponse{
		ID:        w.requestID,
		Success:   true,
		ChunkType: agentChunkRows,
		Data:      rows,
	})
}

func (w *agentStreamResponseWriter) finish() error {
	if err := w.ensureColumnsSent(); err != nil {
		return err
	}
	return w.flushRows()
}
