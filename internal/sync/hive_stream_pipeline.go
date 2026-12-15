package sync

import (
	"context"

	"GoNavi-Wails/internal/pipeline"
)

// applyHiveStreamInBatches decouples Hive stream reads from target batch
// writes. Each already-read Hive batch is queued in order while the single
// worker applies the previous batch, keeping memory bounded to a few batches.
func applyHiveStreamInBatches(
	ctx context.Context,
	stream func(consume func([]map[string]interface{}) error) error,
	consume func([]map[string]interface{}) error,
) error {
	if ctx == nil {
		ctx = context.Background()
	}
	processor := pipeline.NewBatchProcessor(ctx, pipeline.BatchOptions[[]map[string]interface{}]{
		MaxItems: 1,
	}, func(workerCtx context.Context, batches [][]map[string]interface{}) error {
		for _, batch := range batches {
			if err := workerCtx.Err(); err != nil {
				return err
			}
			if err := consume(batch); err != nil {
				return err
			}
		}
		return nil
	})
	streamErr := stream(processor.Submit)
	finishErr := processor.Finish()
	if finishErr != nil {
		return finishErr
	}
	return streamErr
}
