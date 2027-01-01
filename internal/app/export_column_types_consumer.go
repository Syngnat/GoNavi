package app

import "GoNavi-Wails/internal/db"

type xlsxTextColumnConsumer interface {
	SetTextColumns(columns map[string]bool)
}

// SetColumnTypes forwards SQL column database type names synchronously before
// any row is submitted into the async export pipeline.
func (c *exportPipelineConsumer) SetColumnTypes(types []string) error {
	if c == nil || c.delegate == nil {
		return errExportPipelineUnavailable
	}
	typed, ok := c.delegate.(db.QueryStreamColumnTypeConsumer)
	if !ok {
		return nil
	}
	if err := typed.SetColumnTypes(types); err != nil {
		if c.processor != nil {
			_ = c.processor.Abort()
		}
		return err
	}
	return nil
}

// SetTextColumns forwards precomputed text-column hints before SetColumns.
func (c *exportPipelineConsumer) SetTextColumns(columns map[string]bool) {
	if c == nil || c.delegate == nil {
		return
	}
	if target, ok := c.delegate.(xlsxTextColumnConsumer); ok {
		target.SetTextColumns(columns)
	}
}

// SetColumnTypes preserves database type metadata across the progress wrapper.
func (c *countingExportConsumer) SetColumnTypes(types []string) error {
	if c == nil || c.delegate == nil {
		return nil
	}
	if typed, ok := c.delegate.(db.QueryStreamColumnTypeConsumer); ok {
		return typed.SetColumnTypes(types)
	}
	return nil
}

// SetTextColumns forwards text-column hints across the progress wrapper.
func (c *countingExportConsumer) SetTextColumns(columns map[string]bool) {
	if c == nil || c.delegate == nil {
		return
	}
	if target, ok := c.delegate.(xlsxTextColumnConsumer); ok {
		target.SetTextColumns(columns)
	}
}

// SetColumnTypes projects database type names in the same order as selected
// export columns. Missing columns receive an empty type name.
func (c *exportColumnProjectionConsumer) SetColumnTypes(types []string) error {
	if c == nil || c.delegate == nil {
		return nil
	}
	typed, ok := c.delegate.(db.QueryStreamColumnTypeConsumer)
	if !ok {
		return nil
	}
	selected := make([]string, len(c.columnIndexes))
	for outIndex, sourceIndex := range c.columnIndexes {
		if sourceIndex >= 0 && sourceIndex < len(types) {
			selected[outIndex] = types[sourceIndex]
		}
	}
	return typed.SetColumnTypes(selected)
}

// SetTextColumns forwards text-column hints across column projection.
func (c *exportColumnProjectionConsumer) SetTextColumns(columns map[string]bool) {
	if c == nil || c.delegate == nil {
		return
	}
	if target, ok := c.delegate.(xlsxTextColumnConsumer); ok {
		target.SetTextColumns(columns)
	}
}
