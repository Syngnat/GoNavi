package app

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"

	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/syncjob"
)

type snapshotMappingPool struct {
	request         syncjob.ExecutionRequest
	definition      syncjob.JobDefinition
	enabledMappings []syncjob.TableMapping
	definitionHash  string
	reporter        syncjob.RunReporter
	runner          snapshotMappingRunner

	mu                  sync.Mutex
	checkpointMu        sync.Mutex
	outcome             syncjob.ExecutionOutcome
	completed           []bool
	nextContiguous      int
	completedCount      int
	persistedContiguous int
	firstErr            error
	checkpointError     error
}

func runSnapshotMappingsPool(
	ctx context.Context,
	request syncjob.ExecutionRequest,
	definition syncjob.JobDefinition,
	enabledMappings []syncjob.TableMapping,
	startIndex int,
	definitionHash string,
	workerCount int,
	reporter syncjob.RunReporter,
	runner snapshotMappingRunner,
) (syncjob.ExecutionOutcome, error) {
	if workerCount < 1 {
		workerCount = 1
	}
	remaining := len(enabledMappings) - startIndex
	if remaining <= 0 {
		return syncjob.ExecutionOutcome{Message: "data sync job completed"}, nil
	}
	if workerCount > remaining {
		workerCount = remaining
	}

	workCtx, cancelWork := context.WithCancel(ctx)
	defer cancelWork()

	// Buffer all remaining indices so dispatch never blocks while workers wait for a concurrency slot.
	jobs := make(chan int, remaining)
	for index := startIndex; index < len(enabledMappings); index++ {
		jobs <- index
	}
	close(jobs)

	pool := &snapshotMappingPool{
		request:             request,
		definition:          definition,
		enabledMappings:     enabledMappings,
		definitionHash:      definitionHash,
		reporter:            reporter,
		runner:              runner,
		completed:           make([]bool, len(enabledMappings)),
		nextContiguous:      startIndex,
		persistedContiguous: startIndex,
		completedCount:      startIndex,
	}
	controller := newDataSyncConcurrencyController(workerCount)

	var wg sync.WaitGroup
	for w := 0; w < workerCount; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			conns := &dataSyncWorkerConns{}
			defer conns.close()
			pool.runWorker(workCtx, cancelWork, jobs, controller, conns)
		}()
	}
	wg.Wait()

	hasResumeCheckpoint := pool.nextContiguous > 0 || request.Checkpoint != nil
	if pool.checkpointError != nil {
		pool.outcome.Resumable = true
		return pool.outcome, pool.checkpointError
	}
	if pool.firstErr != nil {
		pool.outcome.Resumable = hasResumeCheckpoint &&
			dataSyncJobMappingRetrySafe(definition) &&
			!db.IsWriteOutcomeUnknown(pool.firstErr)
		return pool.outcome, pool.firstErr
	}
	pool.outcome.Message = "data sync job completed"
	return pool.outcome, nil
}

func (p *snapshotMappingPool) runWorker(
	ctx context.Context,
	cancel context.CancelFunc,
	jobs <-chan int,
	controller *dataSyncConcurrencyController,
	conns *dataSyncWorkerConns,
) {
	for {
		if err := ctx.Err(); err != nil {
			p.recordError(err, cancel)
			return
		}
		if !controller.acquire(ctx) {
			p.recordError(ctx.Err(), cancel)
			return
		}
		index, ok := <-jobs
		if !ok {
			controller.release()
			return
		}
		mapping := p.enabledMappings[index]
		mappingOutcome, runErr := p.runMapping(ctx, index, mapping, conns, controller)
		controller.release()
		if runErr != nil {
			p.recordError(runErr, cancel)
			return
		}
		tableLabel := dataSyncJobMappingLabel(mapping)
		if !p.completeMapping(index, tableLabel, mappingOutcome, cancel) {
			return
		}
	}
}

func (p *snapshotMappingPool) runMapping(
	ctx context.Context,
	index int,
	mapping syncjob.TableMapping,
	conns *dataSyncWorkerConns,
	controller *dataSyncConcurrencyController,
) (syncjob.ExecutionOutcome, error) {
	onConcurrencyPressure := func(err error) bool {
		previous, next, degraded := controller.degrade()
		if !degraded {
			return false
		}
		_ = p.reporter.Emit(syncjob.RunEventLog, fmt.Sprintf("concurrency pressure detected; lowering table concurrency from %d to %d", previous, next), mustJSON(map[string]interface{}{
			"level": "warn",
			"from":  previous,
			"to":    next,
			"error": err.Error(),
		}))
		return true
	}
	return p.runner(ctx, index, mapping, conns, onConcurrencyPressure)
}

func (p *snapshotMappingPool) completeMapping(
	index int,
	tableLabel string,
	mappingOutcome syncjob.ExecutionOutcome,
	cancel context.CancelFunc,
) bool {
	p.mu.Lock()
	p.outcome.RowsInserted += mappingOutcome.RowsInserted
	p.outcome.RowsUpdated += mappingOutcome.RowsUpdated
	p.outcome.RowsDeleted += mappingOutcome.RowsDeleted
	p.outcome.RowsFailed += mappingOutcome.RowsFailed
	p.completed[index] = true
	p.completedCount++
	previousContiguous := p.nextContiguous
	for p.nextContiguous < len(p.enabledMappings) && p.completed[p.nextContiguous] {
		p.nextContiguous++
	}
	saveNext := p.nextContiguous
	advanced := p.nextContiguous > previousContiguous
	doneNow := p.completedCount
	p.mu.Unlock()

	if advanced {
		p.checkpointMu.Lock()
		var saveErr error
		if saveNext > p.persistedContiguous {
			cursor, _ := json.Marshal(dataSyncMappingCursor{NextMapping: saveNext})
			saveErr = p.reporter.SaveCheckpoint(syncjob.Checkpoint{
				Version:       1,
				Kind:          "resume",
				Table:         tableLabel,
				Phase:         "mapping_completed",
				CursorType:    "mapping_index",
				Cursor:        cursor,
				BatchSequence: int64(saveNext),
				SchemaHash:    p.definitionHash,
			})
			if saveErr == nil {
				p.persistedContiguous = saveNext
			}
		}
		p.checkpointMu.Unlock()
		if saveErr != nil {
			p.recordCheckpointError(fmt.Errorf("persist mapping checkpoint: %w", saveErr), cancel)
			return false
		}
	}

	if err := p.reporter.ReportProgress(syncjob.RunProgress{
		Current: doneNow,
		Total:   len(p.enabledMappings),
		Table:   tableLabel,
		Stage:   "completed",
	}); err != nil {
		p.recordError(err, cancel)
		return false
	}
	return true
}

func (p *snapshotMappingPool) recordError(err error, cancel context.CancelFunc) {
	if err == nil {
		err = context.Canceled
	}
	p.mu.Lock()
	shouldCancel := p.firstErr == nil
	if shouldCancel {
		p.firstErr = err
	}
	p.mu.Unlock()
	if shouldCancel {
		cancel()
	}
}

func (p *snapshotMappingPool) recordCheckpointError(err error, cancel context.CancelFunc) {
	p.mu.Lock()
	shouldCancel := p.checkpointError == nil
	if shouldCancel {
		p.checkpointError = err
	}
	p.mu.Unlock()
	if shouldCancel {
		cancel()
	}
}
