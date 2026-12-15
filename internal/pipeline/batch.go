package pipeline

import (
	"context"
	"errors"
	"sync"
)

const batchQueueCapacity = 1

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
	parentCtx context.Context
	ctx       context.Context
	cancel    context.CancelFunc

	maxItems int
	maxBytes int
	size     func(T) int

	// workerWake and producerWake are capacity-1 signals so the single worker
	// and single producer can wait for queue/state changes without busy polling.
	workerWake   chan struct{}
	producerWake chan struct{}
	done         chan struct{}

	mu            sync.Mutex
	state         batchState
	err           error
	queue         [][]T
	batchesClosed bool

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
		parentCtx:    ctx,
		ctx:          childCtx,
		cancel:       cancel,
		maxItems:     options.MaxItems,
		maxBytes:     options.MaxBytes,
		size:         options.Size,
		workerWake:   make(chan struct{}, 1),
		producerWake: make(chan struct{}, 1),
		done:         make(chan struct{}),
		state:        batchOpen,
		pending:      make([]T, 0, min(options.MaxItems, 1024)),
	}
	go processor.run(consume)
	return processor
}

// Context returns the processor's run context. It is canceled when the parent
// context is canceled, the processor is aborted, or the worker exits.
func (p *BatchProcessor[T]) Context() context.Context {
	if p == nil {
		return context.Background()
	}
	return p.ctx
}

func (p *BatchProcessor[T]) run(consume func(context.Context, []T) error) {
	defer close(p.done)
	defer p.cancel()
	if consume == nil {
		p.setError(errors.New("pipeline: batch consumer is required"))
		signalChannel(p.producerWake)
		return
	}
	for {
		p.mu.Lock()
		if p.state == batchStopped {
			p.mu.Unlock()
			return
		}
		if err := p.ctx.Err(); err != nil {
			p.mu.Unlock()
			p.setError(err)
			return
		}
		if len(p.queue) > 0 {
			batch := p.queue[0]
			p.queue = nil
			p.mu.Unlock()
			signalChannel(p.producerWake)
			if err := consume(p.ctx, batch); err != nil {
				p.setError(err)
				p.cancel()
				return
			}
			continue
		}
		if p.batchesClosed {
			p.mu.Unlock()
			return
		}
		p.mu.Unlock()
		select {
		case <-p.ctx.Done():
			p.setError(p.ctx.Err())
			return
		case <-p.workerWake:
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
		p.mu.Lock()
		if p.state == batchStopped {
			err := p.closedErrorLocked()
			p.mu.Unlock()
			return err
		}
		if p.err != nil {
			err := p.err
			p.mu.Unlock()
			return err
		}
		if err := p.ctx.Err(); err != nil {
			p.mu.Unlock()
			return err
		}
		if len(p.queue) < batchQueueCapacity {
			p.queue = append(p.queue, batch)
			signalChannel(p.workerWake)
			p.mu.Unlock()
			return nil
		}
		p.mu.Unlock()
		select {
		case <-p.producerWake:
		case <-p.ctx.Done():
			if workerErr := p.firstError(); workerErr != nil {
				return workerErr
			}
			return p.ctx.Err()
		case <-p.done:
			if workerErr := p.firstError(); workerErr != nil {
				return workerErr
			}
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
		if err := p.firstError(); err != nil {
			return err
		}
		return p.parentCtx.Err()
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
	if err := p.firstError(); err != nil {
		return err
	}
	if err := p.parentCtx.Err(); err != nil {
		return err
	}
	return nil
}

// Stop discards the pending batch and any queued batches, waits for a batch
// already being consumed to finish without cancelling it, and then stops the
// worker. It is intended for source errors where already-started writes must
// stay cleanly committed rather than becoming outcome-unknown cancellations.
func (p *BatchProcessor[T]) Stop() error {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	if p.state == batchOpen {
		p.state = batchStopped
		p.pending = nil
		p.pendingBytes = 0
		p.queue = nil
		signalChannel(p.workerWake)
		signalChannel(p.producerWake)
	}
	p.mu.Unlock()
	<-p.done
	p.cancel()
	return p.firstError()
}

// Abort cancels the worker context, drops pending and queued batches, and waits
// for the worker goroutine to exit.
func (p *BatchProcessor[T]) Abort() error {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	p.state = batchStopped
	p.pending = nil
	p.pendingBytes = 0
	p.queue = nil
	p.mu.Unlock()
	p.cancel()
	signalChannel(p.workerWake)
	signalChannel(p.producerWake)
	<-p.done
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
	if !p.batchesClosed {
		p.batchesClosed = true
		signalChannel(p.workerWake)
	}
	p.mu.Unlock()
}

func signalChannel(ch chan struct{}) {
	select {
	case ch <- struct{}{}:
	default:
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
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.closedErrorLocked()
}

func (p *BatchProcessor[T]) closedErrorLocked() error {
	if p.err != nil {
		return p.err
	}
	if err := p.ctx.Err(); err != nil {
		return err
	}
	return errors.New("pipeline: batch processor closed")
}
