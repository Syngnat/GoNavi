package pipeline

import (
	"context"
	"errors"
)

// OrderedOptions configures an ordered producer/consumer run.
type OrderedOptions struct {
	// Buffer is the number of produced items that may wait for consumption.
	// Values <= 0 default to 1 so one page can be prefetched while the caller
	// applies the previous page without allowing unbounded read-ahead.
	Buffer int
	// Serial disables prefetch and runs produce and consume inline. Callers use
	// it when the source driver cannot observe context cancellation, so a
	// consumer failure never leaves an uncancellable query in flight.
	Serial bool
}

// RunOrdered runs produce in one goroutine and consume in the calling
// goroutine, delivering items in production order.
//
// Items successfully produced before a producer error are still consumed in
// order, which mirrors sequential read-then-apply behaviour for paged sync.
// A consumer error cancels the producer context and RunOrdered waits for the
// producer goroutine to exit before returning, so no goroutine is left behind.
func RunOrdered[T any](
	ctx context.Context,
	options OrderedOptions,
	produce func(context.Context, func(T) error) error,
	consume func(context.Context, T) error,
) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if produce == nil || consume == nil {
		return errors.New("pipeline: produce and consume are required")
	}
	if options.Serial {
		var consumeErr error
		produceErr := produce(ctx, func(item T) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := consume(ctx, item); err != nil {
				consumeErr = err
				return err
			}
			return nil
		})
		if consumeErr != nil {
			return consumeErr
		}
		if produceErr != nil {
			if ctxErr := ctx.Err(); ctxErr != nil && errors.Is(produceErr, ctxErr) {
				return ctxErr
			}
			return produceErr
		}
		return ctx.Err()
	}
	buffer := options.Buffer
	if buffer <= 0 {
		buffer = 1
	}

	childCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	// Capacity is bounded by options.Buffer; the producer blocks once the
	// consumer falls behind, keeping at most Buffer+1 items alive.
	items := make(chan T, buffer)
	// Buffered by one so the producer can always publish its terminal error and
	// close items without waiting for a receiver.
	producerErrCh := make(chan error, 1)
	done := make(chan struct{})

	go func() {
		defer close(done)
		err := produce(childCtx, func(item T) error {
			if err := childCtx.Err(); err != nil {
				return err
			}
			select {
			case <-childCtx.Done():
				return childCtx.Err()
			case items <- item:
				return nil
			}
		})
		if err == nil {
			err = childCtx.Err()
		}
		producerErrCh <- err
		close(items)
	}()

	var consumeErr error
	for item := range items {
		if err := ctx.Err(); err != nil {
			consumeErr = err
			break
		}
		if err := consume(childCtx, item); err != nil {
			consumeErr = err
			break
		}
	}
	if consumeErr != nil {
		cancel()
		<-done
		return consumeErr
	}

	<-done
	producerErr := <-producerErrCh
	if producerErr != nil {
		if ctxErr := ctx.Err(); ctxErr != nil && errors.Is(producerErr, ctxErr) {
			return ctxErr
		}
		return producerErr
	}
	return nil
}
