package app

import (
	"context"
	"time"

	"GoNavi-Wails/internal/connection"
)

const defaultMetadataQueryTimeout = 60 * time.Second

func newQueryExecutionContext(config connection.ConnectionConfig) (context.Context, context.CancelFunc) {
	return newQueryExecutionContextWithParent(context.Background(), config)
}

// newQueryExecutionContextWithParent keeps query cancellation linked to the
// caller while deliberately keeping connection establishment timeout separate
// from the query deadline.
func newQueryExecutionContextWithParent(parent context.Context, config connection.ConnectionConfig) (context.Context, context.CancelFunc) {
	if parent == nil {
		parent = context.Background()
	}
	if config.QueryTimeout > 0 {
		return context.WithTimeout(parent, time.Duration(config.QueryTimeout)*time.Second)
	}

	// Connection timeout is only for establishing the connection. Do not reuse it
	// as a query deadline; long-running queries remain cancellable via CancelQuery.
	return context.WithCancel(parent)
}

// newQueryExecutionContextForLane bounds metadata-lane catalog reads even when
// the connection leaves QueryTimeout unset (0), preventing sidebar or editor
// catalog queries from spinning forever behind locks or large scans.
func newQueryExecutionContextForLane(parent context.Context, config connection.ConnectionConfig, metadataLane bool) (context.Context, context.CancelFunc) {
	if !metadataLane {
		return newQueryExecutionContextWithParent(parent, config)
	}
	if parent == nil {
		parent = context.Background()
	}
	timeout := defaultMetadataQueryTimeout
	if config.QueryTimeout > 0 {
		timeout = time.Duration(config.QueryTimeout) * time.Second
	}
	return context.WithTimeout(parent, timeout)
}
