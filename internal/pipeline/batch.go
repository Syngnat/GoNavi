package pipeline

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
)

// BatchOptions configures how a BatchProcessor groups submitted items.
type BatchOptions[T any] struct {
	// MaxItems is the maximum number of items in one batch. Values <= 0 use 1.
	MaxItems int
	// MaxBytes optionally bounds the total Size of one batch. Values <= 0 disable
	// the byte bound. A single item larger than MaxBytes is submitted alone.
	MaxBytes int
	// Size reports the approximate in-memory bytes of an item. It is optional.
	Size func(T) int
}

type batchState uint8

const (
	batchOpen batchState = iota
	batchFinishing
	batchStopped
)

// BatchProcessor applies ordered batches asynchronously on one worker
// goroutine. Producers submit items and continue reading their source while
// the worker writes the previous batch.
//
// BatchProcessor is a single-producer component: Submit, Finish, Stop and Abort
// must be called sequentially from the owner goroutine. Finish, Stop and Abort
// are terminal operations; each waits for the worker to exit before returning.
type BatchProcessor[T any] struct {
	ctx    context.Context
	cancel context.CancelFunc

	maxItems int
	maxBytes int
	size     func(T) int

	// Capacity 1 allows one completed batch to wait while the worker applies the
	// previous batch; producers are backpressured instead of buffering unbounded
	// data in memory.
	batches chan []T
	stopCh  chan struct{}
	done    chan struct{}

	stopped atomic.Bool

	mu           sync.Mutex
	state        batchState
	err          error
	batchesClose bool

	// pending is owned exclusively by the single producer goroutine.
	pending      []T
	pendingBytes int
}

// NewBatchProcessor starts a single-worker batch processor. The consume
// callback receives batches in submission order and may observe ctx
// cancellation while performing I/O.
func NewBatchProcessor[T any](
	ctx context.Context,
	options BatchOptions[T],
	consume func(context.Context, []T) error,
) *BatchProcessor[T] {
	if ctx == nil {
		ctx = context.Background()
	}
	if options.MaxItems <= 0 {
		options.MaxItems = 1
	}
	childCtx, cancel := context.WithCancel(ctx)
	processor := &BatchProcessor[T]{
		ctx:      childCtx,
		cancel:   cancel,
		maxItems: options.MaxItems,
		maxBytes: options.MaxBytes,
		size:     options.Size,
		batches:  make(chan []T, 1),
		stopCh:   make(chan struct{}),
		done:     make(chan struct{}),
		state:    batchOpen,
		pending:  make([]T, 0, min(options.MaxItems, 1024)),
	}
	go processor.run(consume)
	return processor
}

func (p *BatchProcessor[T]) run(consume func(context.Context, []T) error) {
	defer close(p.done)
	defer p.cancel()
	if consume == nil {
		p.setError(errors.New("pipeline: batch consumer is required"))
		return
	}
	for {
		select {
		case <-p.ctx.Done():
			return
		case <-p.stopCh:
			return
		case batch, ok := <-p.batches:
			if !ok {
				return
			}
			if p.stopped.Load() {
				continue
			}
			if err := consume(p.ctx, batch); err != nil {
				p.setError(err)
				p.cancel()
				return
			}
		}
	}
}

// Submit adds one item to the current batch and hands the batch to the worker
// when a limit is reached. It blocks when the bounded queue is full.
func (p *BatchProcessor[T]) Submit(item T) error {
	if p == nil {
		return errors.New("pipeline: batch processor is nil")
	}
	p.mu.Lock()
	closed := p.state != batchOpen
	p.mu.Unlock()
	if closed {
		return p.closedError()
	}
	if err := p.firstError(); err != nil {
		return err
	}
	if err := p.ctx.Err(); err != nil {
		if workerErr := p.firstError(); workerErr != nil {
			return workerErr
		}
		return err
	}

	itemBytes := 0
	if p.size != nil {
		if size := p.size(item); size > 0 {
			itemBytes = size
		}
	}
	if len(p.pending) > 0 && p.maxBytes > 0 && itemBytes > p.maxBytes-p.pendingBytes {
		if err := p.flushPending(); err != nil {
			return err
		}
	}
	p.pending = append(p.pending, item)
	p.pendingBytes += itemBytes
	if len(p.pending) >= p.maxItems || (p.maxBytes > 0 && p.pendingBytes >= p.maxBytes) {
		return p.flushPending()
	}
	return nil
}

func (p *BatchProcessor[T]) flushPending() error {
	if len(p.pending) == 0 {
		return nil
	}
	batch := p.pending
	p.pending = nil
	p.pendingBytes = 0
	return p.sendBatch(batch)
}

func (p *BatchProcessor[T]) sendBatch(batch []T) error {
	for {
		if err := p.firstError(); err != nil {
			return err
		}
		if err := p.ctx.Err(); err != nil {
			if workerErr := p.firstError(); workerErr != nil {
				return workerErr
			}
			return err
		}
		select {
		case p.batches <- batch:
			return nil
		case <-p.done:
			if workerErr := p.firstError(); workerErr != nil {
				return workerErr
			}
			return p.ctx.Err()
		case <-p.ctx.Done():
			if workerErr := p.firstError(); workerErr != nil {
				return workerErr
			}
			return p.ctx.Err()
		case <-p.stopCh:
			return p.closedError()
		}
	}
}

// Finish flushes the pending batch, closes the queue and waits for the worker
// to apply every submitted batch. It returns the first worker error, if any.
func (p *BatchProcessor[T]) Finish() error {
	if p == nil {
		return nil
	}
	if !p.beginFinish() {
		<-p.done
		return p.firstError()
	}

	if err := p.firstError(); err != nil {
		p.closeBatches()
		<-p.done
		return err
	}
	if err := p.ctx.Err(); err != nil {
		p.closeBatches()
		<-p.done
		if workerErr := p.firstError(); workerErr != nil {
			return workerErr
		}
		return err
	}
	if err := p.flushPending(); err != nil {
		p.closeBatches()
		<-p.done
		if workerErr := p.firstError(); workerErr != nil {
			return workerErr
		}
		return err
	}
	p.closeBatches()
	<-p.done
	return p.firstError()
}

// Stop discards the pending batch and any queued batches, waits for an
// in-flight batch to finish without cancelling it, and then stops the worker.
// It is intended for source errors where already-written batches must stay
// cleanly committed rather than becoming outcome-unknown cancellations.
func (p *BatchProcessor[T]) Stop() error {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	if p.state == batchOpen {
		p.state = batchStopped
		p.pending = nil
		p.pendingBytes = 0
		p.stopped.Store(true)
		close(p.stopCh)
		p.mu.Unlock()
	} else {
		p.mu.Unlock()
	}
	<-p.done
	p.cancel()
	p.discardBatches()
	return p.firstError()
}

// Abort cancels the worker context, drops pending and queued batches, and waits
// for the worker goroutine to exit.
func (p *BatchProcessor[T]) Abort() error {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	if p.state == batchOpen {
		p.state = batchStopped
		p.pending = nil
		p.pendingBytes = 0
		p.stopped.Store(true)
		close(p.stopCh)
	}
	p.mu.Unlock()
	p.cancel()
	<-p.done
	p.discardBatches()
	return p.firstError()
}

func (p *BatchProcessor[T]) beginFinish() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.state != batchOpen {
		return false
	}
	p.state = batchFinishing
	return true
}

func (p *BatchProcessor[T]) closeBatches() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.batchesClose {
		return
	}
	p.batchesClose = true
	close(p.batches)
}

func (p *BatchProcessor[T]) discardBatches() {
	p.closeBatches()
	for range p.batches {
	}
}

func (p *BatchProcessor[T]) setError(err error) {
	if err == nil {
		return
	}
	p.mu.Lock()
	if p.err == nil {
		p.err = err
	}
	p.mu.Unlock()
}

func (p *BatchProcessor[T]) firstError() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.err
}

func (p *BatchProcessor[T]) closedError() error {
	if err := p.firstError(); err != nil {
		return err
	}
	if err := p.ctx.Err(); err != nil {
		return err
	}
	return errors.New("pipeline: batch processor closed")
}
