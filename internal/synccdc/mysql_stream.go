package synccdc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"github.com/go-mysql-org/go-mysql/replication"
)

var (
	// ErrMySQLStreamClosed is returned when a closed MySQL binlog stream is accessed.
	ErrMySQLStreamClosed = errors.New("MySQL CDC stream is closed")
	// ErrMySQLResnapshotRequired is returned when the server purged the required binlog history.
	ErrMySQLResnapshotRequired = errors.New("MySQL CDC binlog history is no longer available and requires a checkpoint reset or new snapshot")
)

type mysqlBinlogStream struct {
	connection mysqlConnection
	source     mysqlBinlogSource
	scopeHash  string
	serverUUID string
	flavor     string
	allowed    map[string]ObjectRef
	schemas    map[string]*mysqlTableSchema
	tableMaps  map[uint64]*replication.TableMapEvent

	currentFile   string
	inTransaction bool
	currentTxID   string
	pendingEvents []Event
	queuedEvents  []*replication.BinlogEvent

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

func newMySQLBinlogStream(
	conn mysqlConnection,
	source mysqlBinlogSource,
	tables []mysqlTableRef,
	schemas map[string]*mysqlTableSchema,
	scopeHash string,
	serverUUID string,
	flavor string,
	initialFile string,
) *mysqlBinlogStream {
	lifetimeCtx, cancel := context.WithCancel(context.Background())
	allowed := make(map[string]ObjectRef, len(tables))
	for _, ref := range tables {
		allowed[mysqlTableKey(ref.Database, ref.Table)] = ObjectRef{
			Database: ref.Database,
			Name:     ref.Table,
		}
	}
	copiedSchemas := make(map[string]*mysqlTableSchema, len(schemas))
	for k, v := range schemas {
		copiedSchemas[k] = v
	}
	return &mysqlBinlogStream{
		connection:  conn,
		source:      source,
		scopeHash:   scopeHash,
		serverUUID:  serverUUID,
		flavor:      flavor,
		allowed:     allowed,
		schemas:     copiedSchemas,
		tableMaps:   make(map[uint64]*replication.TableMapEvent),
		currentFile: strings.TrimSpace(initialFile),
		lifetimeCtx: lifetimeCtx,
		cancel:      cancel,
	}
}

func (s *mysqlBinlogStream) Next(ctx context.Context) (Transaction, error) {
	if s == nil {
		return Transaction{}, ErrMySQLStreamClosed
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return Transaction{}, err
	}
	if s.isClosed() {
		return Transaction{}, ErrMySQLStreamClosed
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
		return Transaction{}, ErrMySQLStreamClosed
	}

	for {
		ev, err := s.nextRawEvent(nextCtx)
		if err != nil {
			if ctx.Err() != nil {
				return Transaction{}, ctx.Err()
			}
			if s.lifetimeCtx.Err() != nil || s.isClosed() {
				return Transaction{}, ErrMySQLStreamClosed
			}
			if isMySQLPurgedBinlogError(err) {
				return Transaction{}, fmt.Errorf("%w: %v", ErrMySQLResnapshotRequired, err)
			}
			if errors.Is(err, io.EOF) {
				return Transaction{}, io.EOF
			}
			return Transaction{}, fmt.Errorf("read MySQL binlog stream: %w", err)
		}
		if ev == nil || ev.Header == nil {
			continue
		}
		tx, ready, err := s.processBinlogEvent(nextCtx, ev)
		if err != nil {
			return Transaction{}, err
		}
		if ready {
			return tx, nil
		}
	}
}

func (s *mysqlBinlogStream) nextRawEvent(ctx context.Context) (*replication.BinlogEvent, error) {
	if len(s.queuedEvents) > 0 {
		ev := s.queuedEvents[0]
		s.queuedEvents[0] = nil
		s.queuedEvents = s.queuedEvents[1:]
		return ev, nil
	}
	return s.source.GetEvent(ctx)
}

func (s *mysqlBinlogStream) processBinlogEvent(ctx context.Context, ev *replication.BinlogEvent) (Transaction, bool, error) {
	switch ev.Header.EventType {
	case replication.TRANSACTION_PAYLOAD_EVENT:
		payload, ok := ev.Event.(*replication.TransactionPayloadEvent)
		if ok && len(payload.Events) > 0 {
			// Preserve the outer payload LogPos on the final nested event if needed.
			outerLogPos := ev.Header.LogPos
			inner := make([]*replication.BinlogEvent, len(payload.Events))
			copy(inner, payload.Events)
			if last := inner[len(inner)-1]; last != nil && last.Header != nil && last.Header.LogPos == 0 && outerLogPos >= mysqlMinBinlogPos {
				clonedHeader := *last.Header
				clonedHeader.LogPos = outerLogPos
				cloned := *last
				cloned.Header = &clonedHeader
				inner[len(inner)-1] = &cloned
			}
			s.queuedEvents = append(inner, s.queuedEvents...)
		}
		return Transaction{}, false, nil

	case replication.ROTATE_EVENT:
		if rotate, ok := ev.Event.(*replication.RotateEvent); ok {
			if nextFile := strings.TrimSpace(string(rotate.NextLogName)); nextFile != "" {
				s.currentFile = nextFile
			}
		}
		return Transaction{}, false, nil

	case replication.GTID_EVENT, replication.GTID_TAGGED_LOG_EVENT:
		if gtid, ok := ev.Event.(*replication.GTIDEvent); ok {
			if gset, err := gtid.GTIDNext(); err == nil && gset != nil {
				s.currentTxID = strings.TrimSpace(gset.String())
			}
		}
		return Transaction{}, false, nil

	case replication.MARIADB_GTID_EVENT:
		if gtid, ok := ev.Event.(*replication.MariadbGTIDEvent); ok {
			s.currentTxID = strings.TrimSpace(gtid.GTID.String())
		}
		return Transaction{}, false, nil

	case replication.QUERY_EVENT:
		return s.handleQueryEvent(ev)

	case replication.TABLE_MAP_EVENT:
		if tableMap, ok := ev.Event.(*replication.TableMapEvent); ok {
			s.tableMaps[tableMap.TableID] = tableMap
		}
		return Transaction{}, false, nil

	case replication.WRITE_ROWS_EVENTv1, replication.WRITE_ROWS_EVENTv2,
		replication.UPDATE_ROWS_EVENTv1, replication.UPDATE_ROWS_EVENTv2,
		replication.DELETE_ROWS_EVENTv1, replication.DELETE_ROWS_EVENTv2,
		replication.PARTIAL_UPDATE_ROWS_EVENT:
		return s.handleRowsEvent(ctx, ev)

	case replication.XID_EVENT:
		s.inTransaction = false
		return s.flushPendingTransaction(ev.Header.LogPos)

	case replication.STOP_EVENT:
		return Transaction{}, false, io.EOF

	default:
		return Transaction{}, false, nil
	}
}

func (s *mysqlBinlogStream) handleQueryEvent(ev *replication.BinlogEvent) (Transaction, bool, error) {
	queryEv, ok := ev.Event.(*replication.QueryEvent)
	if !ok {
		return Transaction{}, false, nil
	}
	upper := strings.ToUpper(strings.TrimSpace(string(queryEv.Query)))
	switch {
	case upper == "BEGIN" || strings.HasPrefix(upper, "XA START "):
		s.inTransaction = true
		s.pendingEvents = s.pendingEvents[:0]
		return Transaction{}, false, nil
	case upper == "COMMIT" || strings.HasPrefix(upper, "XA COMMIT "):
		s.inTransaction = false
		return s.flushPendingTransaction(ev.Header.LogPos)
	case upper == "ROLLBACK" || strings.HasPrefix(upper, "XA ROLLBACK "):
		s.inTransaction = false
		s.pendingEvents = s.pendingEvents[:0]
		s.currentTxID = ""
		return Transaction{}, false, nil
	}
	if isMySQLSchemaDDL(upper) {
		// Invalidate cached schemas so the next matching rows event reloads
		// fresh column metadata from INFORMATION_SCHEMA.
		for key := range s.schemas {
			delete(s.schemas, key)
		}
	}
	return Transaction{}, false, nil
}

func (s *mysqlBinlogStream) handleRowsEvent(ctx context.Context, ev *replication.BinlogEvent) (Transaction, bool, error) {
	rowsEv, ok := ev.Event.(*replication.RowsEvent)
	if !ok {
		return Transaction{}, false, nil
	}
	tableMap := rowsEv.Table
	if tableMap == nil {
		tableMap = s.tableMaps[rowsEv.TableID]
	}
	if tableMap == nil {
		return Transaction{}, false, fmt.Errorf("MySQL binlog rows event missing table map for tableID %d", rowsEv.TableID)
	}
	schemaName := strings.TrimSpace(string(tableMap.Schema))
	tableName := strings.TrimSpace(string(tableMap.Table))
	tableKey := mysqlTableKey(schemaName, tableName)
	targetRef, watched := s.allowed[tableKey]
	if !watched {
		return Transaction{}, false, nil
	}
	if hasSkippedColumns(rowsEv.SkippedColumns) {
		return Transaction{}, false, fmt.Errorf("MySQL binlog partial row image for %s.%s is unsupported; set binlog_row_image = FULL and disable PARTIAL_JSON", schemaName, tableName)
	}

	schema, err := s.ensureTableSchema(ctx, targetRef, tableKey, false)
	if err != nil {
		return Transaction{}, false, err
	}
	commitTime := mysqlEventCommitTime(ev.Header.Timestamp)
	events, err := s.decodeRowsEvent(ev.Header.EventType, rowsEv, tableMap, targetRef, schema, commitTime)
	if errors.Is(err, errMySQLSchemaColumnCountMismatch) {
		// Reload metadata once in case an online ALTER TABLE changed columns.
		schema, reloadErr := s.ensureTableSchema(ctx, targetRef, tableKey, true)
		if reloadErr != nil {
			return Transaction{}, false, reloadErr
		}
		events, err = s.decodeRowsEvent(ev.Header.EventType, rowsEv, tableMap, targetRef, schema, commitTime)
	}
	if err != nil {
		return Transaction{}, false, err
	}
	if len(events) == 0 {
		return Transaction{}, false, nil
	}
	if s.inTransaction {
		s.pendingEvents = append(s.pendingEvents, events...)
		return Transaction{}, false, nil
	}
	s.pendingEvents = append(s.pendingEvents[:0], events...)
	return s.flushPendingTransaction(ev.Header.LogPos)
}

func (s *mysqlBinlogStream) ensureTableSchema(ctx context.Context, ref ObjectRef, tableKey string, forceReload bool) (*mysqlTableSchema, error) {
	if !forceReload {
		if cached, ok := s.schemas[tableKey]; ok && cached != nil {
			return cached, nil
		}
	}
	if s.connection == nil {
		return nil, fmt.Errorf("MySQL CDC schema cache miss for %s.%s without an active metadata connection", ref.Database, ref.Name)
	}
	loaded, err := s.connection.LoadTableSchema(ctx, ref.Database, ref.Name)
	if err != nil {
		return nil, err
	}
	s.schemas[tableKey] = loaded
	return loaded, nil
}

func (s *mysqlBinlogStream) decodeRowsEvent(
	eventType replication.EventType,
	rowsEv *replication.RowsEvent,
	tableMap *replication.TableMapEvent,
	targetRef ObjectRef,
	schema *mysqlTableSchema,
	commitTime time.Time,
) ([]Event, error) {
	switch eventType {
	case replication.WRITE_ROWS_EVENTv1, replication.WRITE_ROWS_EVENTv2:
		events := make([]Event, 0, len(rowsEv.Rows))
		for _, values := range rowsEv.Rows {
			after, key, err := buildMySQLRowAndKey(schema, values, tableMap)
			if err != nil {
				return nil, err
			}
			events = append(events, Event{
				Object:     targetRef,
				Operation:  "insert",
				Key:        key,
				After:      after,
				CommitTime: commitTime,
				SourceTxID: s.currentTxID,
			})
		}
		return events, nil

	case replication.DELETE_ROWS_EVENTv1, replication.DELETE_ROWS_EVENTv2:
		events := make([]Event, 0, len(rowsEv.Rows))
		for _, values := range rowsEv.Rows {
			before, key, err := buildMySQLRowAndKey(schema, values, tableMap)
			if err != nil {
				return nil, err
			}
			events = append(events, Event{
				Object:     targetRef,
				Operation:  "delete",
				Key:        key,
				Before:     before,
				CommitTime: commitTime,
				SourceTxID: s.currentTxID,
			})
		}
		return events, nil

	case replication.UPDATE_ROWS_EVENTv1, replication.UPDATE_ROWS_EVENTv2, replication.PARTIAL_UPDATE_ROWS_EVENT:
		if len(rowsEv.Rows)%2 != 0 {
			return nil, fmt.Errorf("MySQL UPDATE_ROWS event for %s.%s has odd row count %d", targetRef.Database, targetRef.Name, len(rowsEv.Rows))
		}
		events := make([]Event, 0, len(rowsEv.Rows)/2)
		for i := 0; i < len(rowsEv.Rows); i += 2 {
			before, beforeKey, err := buildMySQLRowAndKey(schema, rowsEv.Rows[i], tableMap)
			if err != nil {
				return nil, err
			}
			after, afterKey, err := buildMySQLRowAndKey(schema, rowsEv.Rows[i+1], tableMap)
			if err != nil {
				return nil, err
			}
			if len(beforeKey) > 0 && len(afterKey) > 0 && !mysqlKeyMapsEqual(beforeKey, afterKey) {
				// Primary key value changed: delete old row then insert new row
				// inside the same transaction so target does not keep stale keys.
				events = append(events,
					Event{
						Object:     targetRef,
						Operation:  "delete",
						Key:        beforeKey,
						Before:     before,
						CommitTime: commitTime,
						SourceTxID: s.currentTxID,
					},
					Event{
						Object:     targetRef,
						Operation:  "insert",
						Key:        afterKey,
						After:      after,
						CommitTime: commitTime,
						SourceTxID: s.currentTxID,
					},
				)
				continue
			}
			events = append(events, Event{
				Object:     targetRef,
				Operation:  "update",
				Key:        afterKey,
				Before:     before,
				After:      after,
				CommitTime: commitTime,
				SourceTxID: s.currentTxID,
			})
		}
		return events, nil

	default:
		return nil, nil
	}
}

func (s *mysqlBinlogStream) flushPendingTransaction(logPos uint32) (Transaction, bool, error) {
	if len(s.pendingEvents) == 0 {
		s.currentTxID = ""
		return Transaction{}, false, nil
	}
	position, err := mysqlBinlogPosition(s.scopeHash, s.serverUUID, s.flavor, s.currentFile, logPos, "")
	if err != nil {
		return Transaction{}, false, err
	}
	identity, err := mysqlPositionIdentity(position)
	if err != nil {
		return Transaction{}, false, err
	}
	events := append([]Event(nil), s.pendingEvents...)
	s.pendingEvents = s.pendingEvents[:0]
	s.currentTxID = ""

	s.stateMu.Lock()
	s.lastDeliveredIdentity = identity
	s.stateMu.Unlock()
	return Transaction{Events: events, Position: position}, true, nil
}

func (s *mysqlBinlogStream) Acknowledge(ctx context.Context, position Position) error {
	if s == nil {
		return ErrMySQLStreamClosed
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	payload, err := decodeMySQLPosition(position)
	if err != nil {
		return err
	}
	if payload.ScopeHash != s.scopeHash {
		return errors.New("MySQL CDC acknowledgement belongs to a different source or table selection")
	}
	identity, err := mysqlPositionIdentity(position)
	if err != nil {
		return err
	}
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	if s.closed {
		return ErrMySQLStreamClosed
	}
	if identity == s.lastAcknowledgedIdentity && identity == s.lastDeliveredIdentity && identity != "" {
		return nil
	}
	if identity == "" || identity != s.lastDeliveredIdentity {
		return errors.New("MySQL CDC can only acknowledge the most recently delivered position")
	}
	s.lastAcknowledgedIdentity = identity
	return nil
}

func (s *mysqlBinlogStream) Close() error {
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
		var sourceErr error
		if s.source != nil {
			sourceErr = s.source.Close()
		}
		var connErr error
		if s.connection != nil {
			connErr = s.connection.Close()
		}
		s.closeErr = errors.Join(sourceErr, connErr)
	})
	return s.closeErr
}

func (s *mysqlBinlogStream) isClosed() bool {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	return s.closed
}

func mysqlEventCommitTime(ts uint32) time.Time {
	if ts == 0 {
		return time.Now().UTC()
	}
	return time.Unix(int64(ts), 0).UTC()
}

func hasSkippedColumns(skipped [][]int) bool {
	for _, rowSkipped := range skipped {
		if len(rowSkipped) > 0 {
			return true
		}
	}
	return false
}

func isMySQLSchemaDDL(upperQuery string) bool {
	return strings.HasPrefix(upperQuery, "ALTER ") ||
		strings.HasPrefix(upperQuery, "DROP ") ||
		strings.HasPrefix(upperQuery, "RENAME ") ||
		strings.HasPrefix(upperQuery, "CREATE ") ||
		strings.HasPrefix(upperQuery, "TRUNCATE ")
}

func isMySQLPurgedBinlogError(err error) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "1236") ||
		strings.Contains(lower, "could not find first log file name") ||
		strings.Contains(lower, "purged required binary logs") ||
		strings.Contains(lower, "binlog purged")
}

var _ Stream = (*mysqlBinlogStream)(nil)
