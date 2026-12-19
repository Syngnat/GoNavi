package app

import (
	"context"
	"errors"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/pipeline"
)

const (
	exportPipelineBatchRows  = 256
	exportPipelineBatchBytes = 8 << 20
)

type exportPipelineItem struct {
	row      map[string]interface{}
	values   []interface{}
	isValues bool
	bytes    int
}

// exportPipelineConsumer queues normalized database rows so scanning and file
// encoding run concurrently. Ordering is preserved and the bounded batch queue
// keeps memory usage independent of the exported table size.
type exportPipelineConsumer struct {
	delegate  db.QueryStreamConsumer
	processor *pipeline.BatchProcessor[exportPipelineItem]
	columns   []string
}

func newExportPipelineConsumer(ctx context.Context, delegate db.QueryStreamConsumer) *exportPipelineConsumer {
	consumer := &exportPipelineConsumer{delegate: delegate}
	consumer.processor = pipeline.NewBatchProcessor(ctx, pipeline.BatchOptions[exportPipelineItem]{
		MaxItems: exportPipelineBatchRows,
		MaxBytes: exportPipelineBatchBytes,
		Size:     func(item exportPipelineItem) int { return item.bytes },
	}, consumer.consumeBatch)
	return consumer
}

func (c *exportPipelineConsumer) SetColumns(columns []string) error {
	if c == nil || c.delegate == nil || c.processor == nil {
		return errExportPipelineUnavailable
	}
	if err := c.delegate.SetColumns(columns); err != nil {
		_ = c.processor.Abort()
		return err
	}
	c.columns = append([]string(nil), columns...)
	return nil
}

// SetColumnDefinitions preserves Hive typed-stream validation through the
// asynchronous boundary before any row is queued.
func (c *exportPipelineConsumer) SetColumnDefinitions(columns []connection.ColumnDefinition) error {
	if c == nil || c.delegate == nil {
		return errExportPipelineUnavailable
	}
	typed, ok := c.delegate.(db.HiveStreamColumnDefinitionConsumer)
	if !ok {
		return nil
	}
	if err := typed.SetColumnDefinitions(columns); err != nil {
		if c.processor != nil {
			_ = c.processor.Abort()
		}
		return err
	}
	return nil
}

func (c *exportPipelineConsumer) Context() context.Context {
	if c == nil || c.processor == nil {
		return context.Background()
	}
	return c.processor.Context()
}

func (c *exportPipelineConsumer) ConsumeRow(row map[string]interface{}) error {
	if c == nil || c.processor == nil {
		return errExportPipelineUnavailable
	}
	cloned, size := cloneExportStreamRow(row)
	return c.processor.Submit(exportPipelineItem{row: cloned, bytes: size})
}

func (c *exportPipelineConsumer) ConsumeRowValues(values []interface{}) error {
	if c == nil || c.processor == nil {
		return errExportPipelineUnavailable
	}
	cloned, size := cloneExportStreamValues(values)
	return c.processor.Submit(exportPipelineItem{values: cloned, isValues: true, bytes: size})
}

func (c *exportPipelineConsumer) Finish() error {
	if c == nil || c.processor == nil {
		return nil
	}
	return c.processor.Finish()
}

func (c *exportPipelineConsumer) Abort() error {
	if c == nil || c.processor == nil {
		return nil
	}
	return c.processor.Abort()
}

func (c *exportPipelineConsumer) consumeBatch(ctx context.Context, items []exportPipelineItem) error {
	for _, item := range items {
		if err := ctx.Err(); err != nil {
			return err
		}
		if item.isValues {
			if valueConsumer, ok := c.delegate.(db.QueryStreamValueConsumer); ok {
				if err := valueConsumer.ConsumeRowValues(item.values); err != nil {
					return err
				}
				continue
			}
			row := make(map[string]interface{}, len(c.columns))
			for index, column := range c.columns {
				if index < len(item.values) {
					row[column] = item.values[index]
				} else {
					row[column] = nil
				}
			}
			if err := c.delegate.ConsumeRow(row); err != nil {
				return err
			}
			continue
		}
		if err := c.delegate.ConsumeRow(item.row); err != nil {
			return err
		}
	}
	return nil
}

func streamExportWithPipeline(
	ctx context.Context,
	consumer db.QueryStreamConsumer,
	stream func(context.Context, db.QueryStreamConsumer) error,
) error {
	pipelineConsumer := newExportPipelineConsumer(ctx, consumer)
	if err := stream(pipelineConsumer.Context(), pipelineConsumer); err != nil {
		abortErr := pipelineConsumer.Abort()
		if abortErr != nil && !errors.Is(abortErr, context.Canceled) {
			return abortErr
		}
		return err
	}
	return pipelineConsumer.Finish()
}

func cloneExportStreamRow(row map[string]interface{}) (map[string]interface{}, int) {
	if row == nil {
		return nil, 0
	}
	cloned := make(map[string]interface{}, len(row))
	total := 0
	for column, value := range row {
		copied := cloneExportStreamValue(value)
		cloned[column] = copied
		total += len(column) + exportStreamValueBytes(copied)
	}
	return cloned, total
}

func cloneExportStreamValues(values []interface{}) ([]interface{}, int) {
	if values == nil {
		return nil, 0
	}
	cloned := make([]interface{}, len(values))
	total := 0
	for index, value := range values {
		copied := cloneExportStreamValue(value)
		cloned[index] = copied
		total += exportStreamValueBytes(copied)
	}
	return cloned, total
}

func cloneExportStreamValue(value interface{}) interface{} {
	switch typed := value.(type) {
	case []byte:
		if typed == nil {
			return typed
		}
		return append([]byte(nil), typed...)
	case []interface{}:
		if typed == nil {
			return typed
		}
		copied := make([]interface{}, len(typed))
		for index, item := range typed {
			copied[index] = cloneExportStreamValue(item)
		}
		return copied
	case map[string]interface{}:
		if typed == nil {
			return typed
		}
		copied := make(map[string]interface{}, len(typed))
		for key, item := range typed {
			copied[key] = cloneExportStreamValue(item)
		}
		return copied
	default:
		return value
	}
}

func exportStreamValueBytes(value interface{}) int {
	switch typed := value.(type) {
	case nil:
		return 0
	case string:
		return len(typed)
	case []byte:
		return len(typed)
	case bool:
		return 1
	case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64:
		return 8
	case []interface{}:
		total := 0
		for _, item := range typed {
			total += exportStreamValueBytes(item)
		}
		return total
	case map[string]interface{}:
		total := 0
		for key, item := range typed {
			total += len(key) + exportStreamValueBytes(item)
		}
		return total
	default:
		return 32
	}
}

var errExportPipelineUnavailable = errors.New("export stream consumer is unavailable")
