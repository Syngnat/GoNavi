package app

import (
	"context"
	"fmt"
	"time"

	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/syncjob"
)

func executeDataSyncMappingWithRetryWithHook(
	ctx context.Context,
	definition syncjob.JobDefinition,
	reporter syncjob.RunReporter,
	operation func() (syncjob.ExecutionOutcome, error),
	onConcurrencyPressure dataSyncConcurrencyPressureHook,
) (syncjob.ExecutionOutcome, error) {
	maxAttempts := definition.Options.MaxRetries + 1
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	retrySafe := dataSyncJobMappingRetrySafe(definition)
	if !retrySafe {
		// An append/insert-only retry can duplicate a batch that reached a
		// non-transactional target before the driver reported its error.
		maxAttempts = 1
	}
	backoff := time.Duration(definition.Options.RetryBackoffMillis) * time.Millisecond
	// A retry re-executes the whole mapping; batches the previous attempt already committed are
	// skipped by the diff on replay and would never be counted again, so their rows are carried
	// forward instead of being replaced by the last attempt's numbers.
	committed := syncjob.ExecutionOutcome{}
	attempts := 0
	for {
		if err := ctx.Err(); err != nil {
			return syncjob.ExecutionOutcome{Resumable: true}, err
		}
		attempts++
		result, err := operation()
		result.RowsInserted += committed.RowsInserted
		result.RowsUpdated += committed.RowsUpdated
		result.RowsDeleted += committed.RowsDeleted
		result.RowsFailed += committed.RowsFailed
		if err == nil {
			return result, nil
		}
		if db.IsWriteOutcomeUnknown(err) {
			result.Resumable = false
			return result, err
		}
		if dataSyncJobMappingErrorIsPermanent(err) {
			return result, err
		}
		degraded := false
		if onConcurrencyPressure != nil &&
			retrySafe &&
			ctx.Err() == nil &&
			isDataSyncConcurrencyPressureError(err) {
			degraded = onConcurrencyPressure(err)
		}
		if attempts >= maxAttempts && !degraded {
			return result, err
		}
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		committed = result
		_ = reporter.Emit(syncjob.RunEventLog, fmt.Sprintf("mapping attempt %d failed; retrying", attempts), mustJSON(map[string]interface{}{
			"level":    "warn",
			"attempt":  attempts,
			"degraded": degraded,
			"error":    err.Error(),
		}))
		wait := backoff
		if degraded && wait <= 0 {
			wait = dataSyncConcurrencyDegradeBackoff
		}
		if wait > 0 {
			timer := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				timer.Stop()
				return result, ctx.Err()
			case <-timer.C:
			}
			if backoff < 30*time.Second {
				backoff *= 2
				if backoff > 30*time.Second {
					backoff = 30 * time.Second
				}
			}
		}
	}
}
