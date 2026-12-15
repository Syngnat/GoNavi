package app

import (
	"context"
	"errors"

	"GoNavi-Wails/internal/pipeline"
)

const (
	importPipelineBatchRows  = 1000
	importPipelineBatchBytes = 16 << 20
)

type importPipelineProgress struct {
	bytesRead  int64
	totalBytes int64
	stage      string
	present    bool
}

type importPipelineItem struct {
	row      map[string]interface{}
	progress importPipelineProgress
}

// asyncImportFileConsumer decouples file parsing from ordered database batch
// writes. The bounded BatchProcessor applies backpressure, so parsing can get
// at most a couple of batches ahead of the writer instead of buffering a file.
type asyncImportFileConsumer struct {
	delegate  importFileConsumer
	processor *pipeline.BatchProcessor[importPipelineItem]
	progress  importPipelineProgress
}

func newAsyncImportFileConsumer(ctx context.Context, delegate importFileConsumer) *asyncImportFileConsumer {
	consumer := &asyncImportFileConsumer{delegate: delegate}
	consumer.processor = pipeline.NewBatchProcessor(ctx, pipeline.BatchOptions[importPipelineItem]{
		MaxItems: importPipelineBatchRows,
		MaxBytes: importPipelineBatchBytes,
		Size:     importPipelineItemSize,
	}, consumer.consumeBatch)
	return consumer
}

func (c *asyncImportFileConsumer) SetColumns(columns []string) error {
	if c == nil || c.delegate == nil || c.processor == nil {
		return errImportConsumerUnavailable
	}
	if err := c.delegate.SetColumns(columns); err != nil {
		_ = c.processor.Abort()
		return err
	}
	return nil
}

func (c *asyncImportFileConsumer) ConsumeRow(row map[string]interface{}) error {
	if c == nil || c.processor == nil {
		return errImportConsumerUnavailable
	}
	// Parsers allocate a fresh row map per record; ownership transfers to the
	// worker alongside the source progress snapshot at submission time.
	return c.processor.Submit(importPipelineItem{row: row, progress: c.progress})
}

func (c *asyncImportFileConsumer) SetImportSourceProgress(bytesRead int64, totalBytes int64, stage string) {
	if c == nil {
		return
	}
	c.progress = importPipelineProgress{
		bytesRead:  bytesRead,
		totalBytes: totalBytes,
		stage:      stage,
		present:    true,
	}
}

func (c *asyncImportFileConsumer) Finish() error {
	if c == nil || c.processor == nil {
		return nil
	}
	return c.processor.Finish()
}

func (c *asyncImportFileConsumer) Stop() error {
	if c == nil || c.processor == nil {
		return nil
	}
	return c.processor.Stop()
}

func (c *asyncImportFileConsumer) Abort() error {
	if c == nil || c.processor == nil {
		return nil
	}
	return c.processor.Abort()
}

func (c *asyncImportFileConsumer) consumeBatch(ctx context.Context, items []importPipelineItem) error {
	for _, item := range items {
		if err := ctx.Err(); err != nil {
			return err
		}
		if item.progress.present {
			if progress, ok := c.delegate.(importSourceProgressConsumer); ok {
				progress.SetImportSourceProgress(item.progress.bytesRead, item.progress.totalBytes, item.progress.stage)
			}
		}
		if err := c.delegate.ConsumeRow(item.row); err != nil {
			return err
		}
	}
	return nil
}

func importPipelineItemSize(item importPipelineItem) int {
	total := 0
	for column, value := range item.row {
		total += len(column) + importValueByteSize(value)
	}
	return total
}

// importSourceRowTracker records how many data rows the parser has handed off
// so parse-error artifacts keep the real source row while writes run asynchronously.
type importSourceRowTracker struct {
	delegate importFileConsumer
	rowsRead int64
}

func newImportSourceRowTracker(delegate importFileConsumer) *importSourceRowTracker {
	return &importSourceRowTracker{delegate: delegate}
}

func (c *importSourceRowTracker) SetColumns(columns []string) error {
	if c == nil || c.delegate == nil {
		return errImportConsumerUnavailable
	}
	return c.delegate.SetColumns(columns)
}

func (c *importSourceRowTracker) ConsumeRow(row map[string]interface{}) error {
	if c == nil || c.delegate == nil {
		return errImportConsumerUnavailable
	}
	if err := c.delegate.ConsumeRow(row); err != nil {
		return err
	}
	c.rowsRead++
	return nil
}

func (c *importSourceRowTracker) SetImportSourceProgress(bytesRead int64, totalBytes int64, stage string) {
	if c == nil {
		return
	}
	if progressConsumer, ok := c.delegate.(importSourceProgressConsumer); ok {
		progressConsumer.SetImportSourceProgress(bytesRead, totalBytes, stage)
	}
}

func (c *importSourceRowTracker) SourceRow() int64 {
	if c == nil {
		return 1
	}
	return c.rowsRead + 1
}

var errImportConsumerUnavailable = errors.New("import consumer is unavailable")
