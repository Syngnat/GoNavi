package synccdc

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	// ErrSQLServerStreamClosed is returned when a closed SQL Server CDC stream is accessed.
	ErrSQLServerStreamClosed = errors.New("SQL Server CDC stream is closed")
	// ErrSQLServerResnapshotRequired is returned when SQL Server's CDC cleanup job purged past the checkpoint LSN.
	ErrSQLServerResnapshotRequired = errors.New("SQL Server CDC change history has been purged past the checkpoint LSN and requires a checkpoint reset or new snapshot")
)

const (
	sqlServerDefaultPollInterval = 500 * time.Millisecond
	sqlServerOpDelete            = 1
	sqlServerOpInsert            = 2
	sqlServerOpUpdateBefore      = 3
	sqlServerOpUpdateAfter       = 4
)

type sqlServerCDCStream struct {
	conn          sqlServerConnection
	database      string
	scopeHash     string
	captures      []*sqlServerCaptureMeta
	capturesByKey map[string]*sqlServerCaptureMeta
	pollInterval  time.Duration

	lastLSN      []byte
	readyTxQueue []Transaction

	lifetimeCtx              context.Context
	cancel                   context.CancelFunc
	opMu                     sync.Mutex
	stateMu                  sync.Mutex
	closed                   bool
	lastDeliveredIdentity    string
	lastAcknowledgedIdentity string
	closeOnce                sync.Once
	closeErr                 error
}

func newSQLServerCDCStream(
	conn sqlServerConnection,
	database string,
	scopeHash string,
	captures []*sqlServerCaptureMeta,
	initialLSN []byte,
	pollInterval time.Duration,
) *sqlServerCDCStream {
	if pollInterval <= 0 {
		pollInterval = sqlServerDefaultPollInterval
	}
	lifetimeCtx, cancel := context.WithCancel(context.Background())
	byKey := make(map[string]*sqlServerCaptureMeta, len(captures))
	copiedCaptures := make([]*sqlServerCaptureMeta, 0, len(captures))
	for _, capMeta := range captures {
		copied := *capMeta
		copiedCaptures = append(copiedCaptures, &copied)
		byKey[sqlServerTableKey(capMeta.Schema, capMeta.Table)] = &copied
	}
	lsnCopy := make([]byte, sqlServerLSNByteLen)
	if len(initialLSN) == sqlServerLSNByteLen {
		copy(lsnCopy, initialLSN)
	}
	return &sqlServerCDCStream{
		conn:          conn,
		database:      database,
		scopeHash:     scopeHash,
		captures:      copiedCaptures,
		capturesByKey: byKey,
		pollInterval:  pollInterval,
		lastLSN:       lsnCopy,
		lifetimeCtx:   lifetimeCtx,
		cancel:        cancel,
	}
}

func (s *sqlServerCDCStream) Next(ctx context.Context) (Transaction, error) {
	if s == nil {
		return Transaction{}, ErrSQLServerStreamClosed
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return Transaction{}, err
	}
	if s.isClosed() {
		return Transaction{}, ErrSQLServerStreamClosed
	}

	nextCtx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(s.lifetimeCtx, cancel)
	defer func() {
		stop()
		cancel()
	}()

	s.opMu.Lock()
	defer s.opMu.Unlock()
	if s.isClosed() {
		return Transaction{}, ErrSQLServerStreamClosed
	}

	for {
		if len(s.readyTxQueue) > 0 {
			tx := s.readyTxQueue[0]
			s.readyTxQueue = s.readyTxQueue[1:]
			identity, err := sqlServerPositionIdentity(tx.Position)
			if err != nil {
				return Transaction{}, err
			}
			s.stateMu.Lock()
			s.lastDeliveredIdentity = identity
			s.stateMu.Unlock()
			return tx, nil
		}

		loaded, err := s.pollBatch(nextCtx)
		if err != nil {
			if ctx.Err() != nil {
				return Transaction{}, ctx.Err()
			}
			if s.lifetimeCtx.Err() != nil || s.isClosed() {
				return Transaction{}, ErrSQLServerStreamClosed
			}
			return Transaction{}, err
		}
		if loaded {
			continue
		}

		timer := time.NewTimer(s.pollInterval)
		select {
		case <-nextCtx.Done():
			timer.Stop()
			if ctx.Err() != nil {
				return Transaction{}, ctx.Err()
			}
			return Transaction{}, ErrSQLServerStreamClosed
		case <-timer.C:
		}
	}
}

func (s *sqlServerCDCStream) pollBatch(ctx context.Context) (bool, error) {
	maxLSN, err := s.conn.MaxLSN(ctx)
	if err != nil {
		return false, err
	}
	if isZeroSQLServerLSN(maxLSN) || bytes.Compare(maxLSN, s.lastLSN) <= 0 {
		return false, nil
	}

	allRows := make([]sqlServerRawChangeRow, 0, 32)
	for _, capMeta := range s.captures {
		minLSN, minErr := s.conn.MinLSN(ctx, capMeta.CaptureInstance)
		if minErr != nil {
			return false, minErr
		}
		if isZeroSQLServerLSN(minLSN) || bytes.Compare(minLSN, maxLSN) > 0 {
			continue
		}
		var fromLSN []byte
		if isZeroSQLServerLSN(s.lastLSN) {
			fromLSN = minLSN
		} else {
			fromLSN = incrementSQLServerLSN(s.lastLSN)
			if bytes.Compare(fromLSN, minLSN) < 0 {
				return false, fmt.Errorf("%w: capture %s min_lsn advanced past checkpoint", ErrSQLServerResnapshotRequired, capMeta.CaptureInstance)
			}
			if bytes.Compare(fromLSN, maxLSN) > 0 {
				continue
			}
		}
		object := ObjectRef{Database: s.database, Schema: capMeta.Schema, Name: capMeta.Table}
		rows, fetchErr := s.conn.FetchChanges(ctx, capMeta, object, fromLSN, maxLSN)
		if fetchErr != nil {
			return false, fetchErr
		}
		allRows = append(allRows, rows...)
	}

	s.lastLSN = append([]byte(nil), maxLSN...)
	if len(allRows) == 0 {
		return false, nil
	}

	txs, err := s.groupRowsIntoTransactions(allRows)
	if err != nil {
		return false, err
	}
	if len(txs) == 0 {
		return false, nil
	}
	s.readyTxQueue = append(s.readyTxQueue, txs...)
	return true, nil
}

func (s *sqlServerCDCStream) groupRowsIntoTransactions(rows []sqlServerRawChangeRow) ([]Transaction, error) {
	sort.SliceStable(rows, func(i, j int) bool {
		if cmp := bytes.Compare(rows[i].StartLSN, rows[j].StartLSN); cmp != 0 {
			return cmp < 0
		}
		if cmp := bytes.Compare(rows[i].SeqVal, rows[j].SeqVal); cmp != 0 {
			return cmp < 0
		}
		if rows[i].TableKey != rows[j].TableKey {
			return rows[i].TableKey < rows[j].TableKey
		}
		return rows[i].Operation < rows[j].Operation
	})

	transactions := make([]Transaction, 0, 8)
	for i := 0; i < len(rows); {
		txLSN := rows[i].StartLSN
		j := i
		for j < len(rows) && bytes.Equal(rows[j].StartLSN, txLSN) {
			j++
		}
		txEvents := s.buildTransactionEvents(rows[i:j], txLSN)
		if len(txEvents) > 0 {
			pos, err := sqlServerCDCPosition(s.scopeHash, s.database, txLSN)
			if err != nil {
				return nil, err
			}
			transactions = append(transactions, Transaction{Events: txEvents, Position: pos})
		}
		i = j
	}
	return transactions, nil
}

func (s *sqlServerCDCStream) buildTransactionEvents(txRows []sqlServerRawChangeRow, txLSN []byte) []Event {
	txID := "mssql-lsn-" + strings.ToUpper(hex.EncodeToString(txLSN))
	events := make([]Event, 0, len(txRows))
	for i := 0; i < len(txRows); i++ {
		row := txRows[i]
		commitTime := row.CommitTime
		if commitTime.IsZero() {
			commitTime = time.Now().UTC()
		}
		meta := s.capturesByKey[row.TableKey]
		switch row.Operation {
		case sqlServerOpInsert:
			events = append(events, Event{
				Object:     row.Object,
				Operation:  "insert",
				Key:        extractSQLServerRowKey(meta, row.Values),
				After:      row.Values,
				CommitTime: commitTime,
				SourceTxID: txID,
			})
		case sqlServerOpDelete:
			events = append(events, Event{
				Object:     row.Object,
				Operation:  "delete",
				Key:        extractSQLServerRowKey(meta, row.Values),
				Before:     row.Values,
				CommitTime: commitTime,
				SourceTxID: txID,
			})
		case sqlServerOpUpdateBefore:
			if i+1 < len(txRows) &&
				txRows[i+1].Operation == sqlServerOpUpdateAfter &&
				txRows[i+1].TableKey == row.TableKey &&
				bytes.Equal(txRows[i+1].SeqVal, row.SeqVal) {
				afterRow := txRows[i+1]
				i++
				beforeKey := extractSQLServerRowKey(meta, row.Values)
				afterKey := extractSQLServerRowKey(meta, afterRow.Values)
				if len(beforeKey) > 0 && len(afterKey) > 0 && !mysqlKeyMapsEqual(beforeKey, afterKey) {
					events = append(events,
						Event{
							Object:     row.Object,
							Operation:  "delete",
							Key:        beforeKey,
							Before:     row.Values,
							CommitTime: commitTime,
							SourceTxID: txID,
						},
						Event{
							Object:     afterRow.Object,
							Operation:  "insert",
							Key:        afterKey,
							After:      afterRow.Values,
							CommitTime: commitTime,
							SourceTxID: txID,
						},
					)
					continue
				}
				events = append(events, Event{
					Object:     afterRow.Object,
					Operation:  "update",
					Key:        afterKey,
					Before:     row.Values,
					After:      afterRow.Values,
					CommitTime: commitTime,
					SourceTxID: txID,
				})
			}
		case sqlServerOpUpdateAfter:
			events = append(events, Event{
				Object:     row.Object,
				Operation:  "update",
				Key:        extractSQLServerRowKey(meta, row.Values),
				After:      row.Values,
				CommitTime: commitTime,
				SourceTxID: txID,
			})
		}
	}
	return events
}

func (s *sqlServerCDCStream) Acknowledge(ctx context.Context, position Position) error {
	if s == nil {
		return ErrSQLServerStreamClosed
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	payload, _, err := decodeSQLServerPosition(position)
	if err != nil {
		return err
	}
	if payload.ScopeHash != s.scopeHash {
		return errors.New("SQL Server CDC acknowledgement belongs to a different source or table selection")
	}
	identity, err := sqlServerPositionIdentity(position)
	if err != nil {
		return err
	}
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	if s.closed {
		return ErrSQLServerStreamClosed
	}
	if identity == s.lastAcknowledgedIdentity && identity == s.lastDeliveredIdentity && identity != "" {
		return nil
	}
	if identity == "" || identity != s.lastDeliveredIdentity {
		return errors.New("SQL Server CDC can only acknowledge the most recently delivered position")
	}
	s.lastAcknowledgedIdentity = identity
	return nil
}

func (s *sqlServerCDCStream) Close() error {
	if s == nil {
		return nil
	}
	s.closeOnce.Do(func() {
		s.stateMu.Lock()
		s.closed = true
		s.stateMu.Unlock()
		s.cancel()

		s.opMu.Lock()
		defer s.opMu.Unlock()
		if s.conn != nil {
			s.closeErr = s.conn.Close()
		}
	})
	return s.closeErr
}

func (s *sqlServerCDCStream) isClosed() bool {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	return s.closed
}

func extractSQLServerRowKey(meta *sqlServerCaptureMeta, row map[string]any) map[string]any {
	if len(row) == 0 {
		return nil
	}
	if meta == nil || len(meta.PrimaryKeys) == 0 {
		copied := make(map[string]any, len(row))
		for k, v := range row {
			copied[k] = v
		}
		return copied
	}
	key := make(map[string]any, len(meta.PrimaryKeys))
	for _, pk := range meta.PrimaryKeys {
		if val, ok := lookupMySQLRowValue(row, pk); ok {
			key[pk] = val
		}
	}
	return key
}

var _ Stream = (*sqlServerCDCStream)(nil)
