package pipeline

import (
	"context"
	"errors"
	"reflect"
	"sync"
	"testing"
	"time"
)

func waitClosed(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case <-ch:
	case <-timer.C:
		t.Fatalf("timed out waiting for %s", what)
	}
}

func waitSignal(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	waitClosed(t, ch, what)
}

func waitIntSignal(t *testing.T, ch <-chan int, want int, what string) {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case got := <-ch:
		if got != want {
			t.Fatalf("%s = %d, want %d", what, got, want)
		}
	case <-timer.C:
		t.Fatalf("timed out waiting for %s", what)
	}
}

func TestRunOrderedPreservesOrderAndPrefetches(t *testing.T) {
	producerProgress := make(chan int, 3)
	ctx := context.Background()
	var received []int

	err := RunOrdered(ctx, OrderedOptions{Buffer: 1}, func(ctx context.Context, emit func(int) error) error {
		for i := 1; i <= 3; i++ {
			if err := emit(i); err != nil {
				return err
			}
			producerProgress <- i
		}
		return nil
	}, func(ctx context.Context, item int) error {
		if item == 1 {
			waitIntSignal(t, producerProgress, 1, "first produced item")
			// Buffer 1 allows item 2 to queue while item 1 is still being
			// consumed; a strictly serial implementation would never reach it.
			waitIntSignal(t, producerProgress, 2, "prefetched next item")
		}
		received = append(received, item)
		return nil
	})
	if err != nil {
		t.Fatalf("RunOrdered returned error: %v", err)
	}
	if !reflect.DeepEqual(received, []int{1, 2, 3}) {
		t.Fatalf("received order = %v, want [1 2 3]", received)
	}
}

func TestRunOrderedDrainsProducedItemsBeforeProducerError(t *testing.T) {
	errBoom := errors.New("producer failed")
	var received []int
	err := RunOrdered(context.Background(), OrderedOptions{Buffer: 2}, func(ctx context.Context, emit func(int) error) error {
		if err := emit(1); err != nil {
			return err
		}
		if err := emit(2); err != nil {
			return err
		}
		return errBoom
	}, func(ctx context.Context, item int) error {
		received = append(received, item)
		return nil
	})
	if !errors.Is(err, errBoom) {
		t.Fatalf("RunOrdered error = %v, want producer error", err)
	}
	if !reflect.DeepEqual(received, []int{1, 2}) {
		t.Fatalf("received = %v, want already-produced items [1 2]", received)
	}
}

func TestRunOrderedConsumerErrorCancelsAndJoinsProducer(t *testing.T) {
	errConsumer := errors.New("consumer failed")
	producerExited := make(chan struct{})
	err := RunOrdered(context.Background(), OrderedOptions{Buffer: 1}, func(ctx context.Context, emit func(int) error) error {
		defer close(producerExited)
		if err := emit(1); err != nil {
			return err
		}
		<-ctx.Done()
		return ctx.Err()
	}, func(ctx context.Context, item int) error {
		return errConsumer
	})
	if !errors.Is(err, errConsumer) {
		t.Fatalf("RunOrdered error = %v, want consumer error", err)
	}
	select {
	case <-producerExited:
	default:
		t.Fatal("producer goroutine was not joined before RunOrdered returned")
	}
}

func TestRunOrderedParentCancellationUnblocksProducer(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	producerExited := make(chan struct{})
	go func() {
		time.Sleep(20 * time.Millisecond)
		cancel()
	}()
	err := RunOrdered(ctx, OrderedOptions{Buffer: 1}, func(ctx context.Context, emit func(int) error) error {
		defer close(producerExited)
		for {
			select {
			case <-ctx.Done():
				return ctx.Err()
			default:
				time.Sleep(5 * time.Millisecond)
			}
		}
	}, func(ctx context.Context, item int) error {
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("RunOrdered error = %v, want context.Canceled", err)
	}
	waitSignal(t, producerExited, "producer exit after cancellation")
}

func TestBatchProcessorFinishAppliesOrderedBatches(t *testing.T) {
	var batches [][]int
	processor := NewBatchProcessor(context.Background(), BatchOptions[int]{MaxItems: 2}, func(ctx context.Context, batch []int) error {
		batches = append(batches, append([]int(nil), batch...))
		return nil
	})
	for i := 1; i <= 5; i++ {
		if err := processor.Submit(i); err != nil {
			t.Fatalf("Submit(%d) failed: %v", i, err)
		}
	}
	if err := processor.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
	want := [][]int{{1, 2}, {3, 4}, {5}}
	if !reflect.DeepEqual(batches, want) {
		t.Fatalf("batches = %v, want %v", batches, want)
	}
	waitSignal(t, processor.done, "worker exit after Finish")
}

func TestBatchProcessorMaxBytesFlushesAndIsolatesOversizedItem(t *testing.T) {
	var batches [][]int
	processor := NewBatchProcessor(context.Background(), BatchOptions[int]{
		MaxItems: 10,
		MaxBytes: 5,
		Size:     func(item int) int { return item },
	}, func(ctx context.Context, batch []int) error {
		batches = append(batches, append([]int(nil), batch...))
		return nil
	})
	for _, item := range []int{2, 2, 2, 10, 1} {
		if err := processor.Submit(item); err != nil {
			t.Fatalf("Submit(%d) failed: %v", item, err)
		}
	}
	if err := processor.Finish(); err != nil {
		t.Fatalf("Finish failed: %v", err)
	}
	want := [][]int{{2, 2}, {2}, {10}, {1}}
	if !reflect.DeepEqual(batches, want) {
		t.Fatalf("batches = %v, want %v", batches, want)
	}
}

func TestBatchProcessorWorkerErrorPropagatesAndJoins(t *testing.T) {
	errBoom := errors.New("writer failed")
	started := make(chan struct{})
	release := make(chan struct{})
	processor := NewBatchProcessor(context.Background(), BatchOptions[int]{MaxItems: 1}, func(ctx context.Context, batch []int) error {
		close(started)
		<-release
		return errBoom
	})
	if err := processor.Submit(1); err != nil {
		t.Fatalf("Submit(1) failed: %v", err)
	}
	waitSignal(t, started, "worker start")
	close(release)
	waitSignal(t, processor.done, "worker exit after error")
	if err := processor.Submit(2); !errors.Is(err, errBoom) {
		t.Fatalf("Submit after worker error = %v, want %v", err, errBoom)
	}
	if err := processor.Finish(); !errors.Is(err, errBoom) {
		t.Fatalf("Finish after worker error = %v, want %v", err, errBoom)
	}
}

func TestBatchProcessorStopWaitsForInFlightWithoutCancelling(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	var inflightCancelErr error
	var processed [][]int
	processor := NewBatchProcessor(context.Background(), BatchOptions[int]{MaxItems: 1}, func(ctx context.Context, batch []int) error {
		processed = append(processed, append([]int(nil), batch...))
		if len(processed) == 1 {
			close(started)
			<-release
			inflightCancelErr = ctx.Err()
		}
		return nil
	})
	if err := processor.Submit(1); err != nil {
		t.Fatalf("Submit(1) failed: %v", err)
	}
	waitSignal(t, started, "worker start")
	if err := processor.Submit(2); err != nil {
		t.Fatalf("Submit(2) failed: %v", err)
	}
	stopReturned := make(chan error, 1)
	go func() {
		stopReturned <- processor.Stop()
	}()
	select {
	case err := <-stopReturned:
		t.Fatalf("Stop returned before in-flight batch completed: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	close(release)
	select {
	case <-stopReturned:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop did not return after in-flight batch completed")
	}
	waitSignal(t, processor.done, "worker exit after Stop")
	if inflightCancelErr != nil {
		t.Fatalf("Stop cancelled in-flight batch context: %v", inflightCancelErr)
	}
	if !reflect.DeepEqual(processed, [][]int{{1}}) {
		t.Fatalf("processed batches = %v, want only in-flight [1]", processed)
	}
}

func TestBatchProcessorAbortCancelsInFlightAndJoins(t *testing.T) {
	started := make(chan struct{})
	canceled := make(chan struct{})
	processor := NewBatchProcessor(context.Background(), BatchOptions[int]{MaxItems: 1}, func(ctx context.Context, batch []int) error {
		close(started)
		<-ctx.Done()
		close(canceled)
		return ctx.Err()
	})
	if err := processor.Submit(1); err != nil {
		t.Fatalf("Submit(1) failed: %v", err)
	}
	waitSignal(t, started, "worker start")
	_ = processor.Abort()
	waitSignal(t, canceled, "in-flight cancellation")
	waitSignal(t, processor.done, "worker exit after Abort")
}

func TestBatchProcessorParentCancellationUnblocksSubmitAndStopsWorker(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{})
	processor := NewBatchProcessor(ctx, BatchOptions[int]{MaxItems: 1}, func(ctx context.Context, batch []int) error {
		close(started)
		<-ctx.Done()
		return ctx.Err()
	})
	if err := processor.Submit(1); err != nil {
		t.Fatalf("Submit(1) failed: %v", err)
	}
	waitSignal(t, started, "worker start")
	cancel()
	waitSignal(t, processor.done, "worker exit after parent cancellation")
	if err := processor.Finish(); !errors.Is(err, context.Canceled) {
		t.Fatalf("Finish after parent cancellation = %v, want context.Canceled", err)
	}
}

func TestRunOrderedSerialConsumesInlineAndStopsAfterConsumerError(t *testing.T) {
	var got []int
	err := RunOrdered(context.Background(), OrderedOptions{Serial: true}, func(_ context.Context, emit func(int) error) error {
		if err := emit(1); err != nil {
			return err
		}
		return emit(2)
	}, func(_ context.Context, item int) error {
		got = append(got, item)
		return nil
	})
	if err != nil || !reflect.DeepEqual(got, []int{1, 2}) {
		t.Fatalf("serial RunOrdered = %v, got %v", err, got)
	}

	errConsumer := errors.New("consumer failed")
	producedAfterError := false
	err = RunOrdered(context.Background(), OrderedOptions{Serial: true}, func(_ context.Context, emit func(int) error) error {
		if err := emit(1); err != nil {
			return err
		}
		producedAfterError = true
		return emit(2)
	}, func(_ context.Context, item int) error {
		if item == 1 {
			return errConsumer
		}
		return nil
	})
	if !errors.Is(err, errConsumer) {
		t.Fatalf("serial RunOrdered error = %v, want %v", err, errConsumer)
	}
	if producedAfterError {
		t.Fatal("serial producer continued after consumer error")
	}
}

func TestBatchProcessorFinishCancellationDuringDrainReturnsCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := make(chan struct{})
	release := make(chan struct{})
	var (
		mu        sync.Mutex
		processed [][]int
	)
	processor := NewBatchProcessor(ctx, BatchOptions[int]{MaxItems: 1}, func(_ context.Context, batch []int) error {
		mu.Lock()
		processed = append(processed, append([]int(nil), batch...))
		mu.Unlock()
		if batch[0] == 1 {
			close(started)
			<-release
		}
		return nil
	})
	if err := processor.Submit(1); err != nil {
		t.Fatalf("Submit(1) failed: %v", err)
	}
	waitSignal(t, started, "first batch start")
	if err := processor.Submit(2); err != nil {
		t.Fatalf("Submit(2) failed: %v", err)
	}
	finishResult := make(chan error, 1)
	go func() { finishResult <- processor.Finish() }()

	deadline := time.Now().Add(2 * time.Second)
	for {
		processor.mu.Lock()
		closed := processor.batchesClosed
		processor.mu.Unlock()
		if closed {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Finish did not close the batch queue")
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	close(release)

	select {
	case err := <-finishResult:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Finish error = %v, want context.Canceled", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Finish did not return after cancellation")
	}
	mu.Lock()
	defer mu.Unlock()
	if len(processed) == 0 || processed[0][0] != 1 {
		t.Fatalf("in-flight batch was not processed: %v", processed)
	}
}

func TestBatchProcessorContextCanceledWhenWorkerFails(t *testing.T) {
	errBoom := errors.New("writer failed")
	processor := NewBatchProcessor(context.Background(), BatchOptions[int]{MaxItems: 1}, func(_ context.Context, _ []int) error {
		return errBoom
	})
	if err := processor.Submit(1); err != nil {
		t.Fatalf("Submit(1) failed: %v", err)
	}
	if err := processor.Finish(); !errors.Is(err, errBoom) {
		t.Fatalf("Finish error = %v, want %v", err, errBoom)
	}
	if err := processor.Context().Err(); !errors.Is(err, context.Canceled) {
		t.Fatalf("processor context error = %v, want context.Canceled", err)
	}
}
