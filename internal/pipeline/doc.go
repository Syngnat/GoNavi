// Package pipeline provides bounded producer/consumer helpers shared by bulk
// data transfer features such as sync, import and export.
//
// Every helper keeps ordering, applies backpressure and waits for its worker
// goroutines before returning, so callers can propagate cancellation without
// leaking goroutines or buffering unbounded batches in memory.
package pipeline
