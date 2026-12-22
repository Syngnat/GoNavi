package synccdc

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pglogrepl"
	"github.com/jackc/pgx/v5/pgproto3"
)

var (
	// ErrPostgresStreamClosed is returned when a closed PostgreSQL logical replication stream is accessed.
	ErrPostgresStreamClosed = errors.New("PostgreSQL CDC stream is closed")
	// ErrPostgresResnapshotRequired is returned when the replication slot or WAL history is missing.
	ErrPostgresResnapshotRequired = errors.New("PostgreSQL CDC replication slot or WAL history is no longer available and requires a checkpoint reset or new snapshot")
)

const (
	pgOIDBool   uint32 = 16
	pgOIDBytea  uint32 = 17
	pgOIDInt8   uint32 = 20
	pgOIDInt2   uint32 = 21
	pgOIDInt4   uint32 = 23
	pgOIDFloat4 uint32 = 700
	pgOIDFloat8 uint32 = 701
)

type postgresLogicalStream struct {
	repl            postgresReplConn
	scopeHash       string
	systemID        string
	slotName        string
	publicationName string
	allowed         map[string]ObjectRef
	relations       map[uint32]*pglogrepl.RelationMessage

	currentTxID       string
	currentCommitTime time.Time
	pendingEvents     []Event

	lifetimeCtx              context.Context
	cancel                   context.CancelFunc
	opMu                     sync.Mutex
	stateMu                  sync.Mutex
	closed                   bool
	lastDeliveredIdentity    string
	lastDeliveredLSN         pglogrepl.LSN
	lastAcknowledgedIdentity string
	lastAcknowledgedLSN      pglogrepl.LSN
	closeOnce                sync.Once
	closeErr                 error
}

func newPostgresLogicalStream(
	repl postgresReplConn,
	tables []postgresTableRef,
	scopeHash string,
	systemID string,
	slotName string,
	publicationName string,
	initialLSN pglogrepl.LSN,
) *postgresLogicalStream {
	lifetimeCtx, cancel := context.WithCancel(context.Background())
	allowed := make(map[string]ObjectRef, len(tables))
	for _, ref := range tables {
		allowed[postgresTableKey(ref.Schema, ref.Table)] = ObjectRef{
			Schema: ref.Schema,
			Name:   ref.Table,
		}
	}
	return &postgresLogicalStream{
		repl:                repl,
		scopeHash:           scopeHash,
		systemID:            systemID,
		slotName:            slotName,
		publicationName:     publicationName,
		allowed:             allowed,
		relations:           make(map[uint32]*pglogrepl.RelationMessage),
		lifetimeCtx:         lifetimeCtx,
		cancel:              cancel,
		lastAcknowledgedLSN: initialLSN,
	}
}

func (s *postgresLogicalStream) Next(ctx context.Context) (Transaction, error) {
	if s == nil {
		return Transaction{}, ErrPostgresStreamClosed
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return Transaction{}, err
	}
	if s.isClosed() {
		return Transaction{}, ErrPostgresStreamClosed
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
		return Transaction{}, ErrPostgresStreamClosed
	}

	for {
		rawMsg, err := s.repl.ReceiveMessage(nextCtx)
		if err != nil {
			if ctx.Err() != nil {
				return Transaction{}, ctx.Err()
			}
			if s.lifetimeCtx.Err() != nil || s.isClosed() {
				return Transaction{}, ErrPostgresStreamClosed
			}
			if errors.Is(err, io.EOF) {
				return Transaction{}, io.EOF
			}
			return Transaction{}, fmt.Errorf("read PostgreSQL logical replication stream: %w", err)
		}
		switch msg := rawMsg.(type) {
		case *pgproto3.CopyData:
			if len(msg.Data) == 0 {
				continue
			}
			switch msg.Data[0] {
			case pglogrepl.PrimaryKeepaliveMessageByteID:
				pkm, parseErr := pglogrepl.ParsePrimaryKeepaliveMessage(msg.Data[1:])
				if parseErr != nil {
					return Transaction{}, fmt.Errorf("parse PostgreSQL keepalive message: %w", parseErr)
				}
				if pkm.ReplyRequested {
					s.stateMu.Lock()
					ackLSN := s.lastAcknowledgedLSN
					s.stateMu.Unlock()
					if err := s.repl.SendStandbyStatusUpdate(nextCtx, pglogrepl.StandbyStatusUpdate{
						WALWritePosition: ackLSN,
						WALFlushPosition: ackLSN,
						WALApplyPosition: ackLSN,
					}); err != nil {
						return Transaction{}, fmt.Errorf("reply to PostgreSQL replication keepalive: %w", err)
					}
				}
			case pglogrepl.XLogDataByteID:
				xld, parseErr := pglogrepl.ParseXLogData(msg.Data[1:])
				if parseErr != nil {
					return Transaction{}, fmt.Errorf("parse PostgreSQL XLogData: %w", parseErr)
				}
				logicalMsg, parseErr := pglogrepl.Parse(xld.WALData)
				if parseErr != nil {
					return Transaction{}, fmt.Errorf("parse PostgreSQL pgoutput message: %w", parseErr)
				}
				tx, ready, procErr := s.handleLogicalMessage(logicalMsg, xld.WALStart)
				if procErr != nil {
					return Transaction{}, procErr
				}
				if ready {
					return tx, nil
				}
			}
		case *pgproto3.ErrorResponse:
			return Transaction{}, fmt.Errorf("PostgreSQL replication error (%s): %s", msg.Code, msg.Message)
		}
	}
}

func (s *postgresLogicalStream) handleLogicalMessage(msg pglogrepl.Message, walStart pglogrepl.LSN) (Transaction, bool, error) {
	switch m := msg.(type) {
	case *pglogrepl.RelationMessage:
		s.relations[m.RelationID] = m
		return Transaction{}, false, nil

	case *pglogrepl.BeginMessage:
		s.currentTxID = "pg-xid-" + strconv.FormatUint(uint64(m.Xid), 10)
		s.currentCommitTime = m.CommitTime.UTC()
		s.pendingEvents = s.pendingEvents[:0]
		return Transaction{}, false, nil

	case *pglogrepl.InsertMessage:
		rel, targetRef, watched, err := s.lookupRelation(m.RelationID)
		if err != nil || !watched {
			return Transaction{}, false, err
		}
		after, key, err := decodePGRelationTuple(rel, m.Tuple)
		if err != nil {
			return Transaction{}, false, err
		}
		s.pendingEvents = append(s.pendingEvents, Event{
			Object:     targetRef,
			Operation:  "insert",
			Key:        key,
			After:      after,
			CommitTime: s.commitTime(),
			SourceTxID: s.currentTxID,
		})
		return Transaction{}, false, nil

	case *pglogrepl.UpdateMessage:
		rel, targetRef, watched, err := s.lookupRelation(m.RelationID)
		if err != nil || !watched {
			return Transaction{}, false, err
		}
		after, afterKey, err := decodePGRelationTuple(rel, m.NewTuple)
		if err != nil {
			return Transaction{}, false, err
		}
		var before, beforeKey map[string]any
		if m.OldTuple != nil {
			before, beforeKey, err = decodePGRelationTuple(rel, m.OldTuple)
			if err != nil {
				return Transaction{}, false, err
			}
		}
		if len(beforeKey) > 0 && len(afterKey) > 0 && !mysqlKeyMapsEqual(beforeKey, afterKey) {
			s.pendingEvents = append(s.pendingEvents,
				Event{
					Object:     targetRef,
					Operation:  "delete",
					Key:        beforeKey,
					Before:     before,
					CommitTime: s.commitTime(),
					SourceTxID: s.currentTxID,
				},
				Event{
					Object:     targetRef,
					Operation:  "insert",
					Key:        afterKey,
					After:      after,
					CommitTime: s.commitTime(),
					SourceTxID: s.currentTxID,
				},
			)
			return Transaction{}, false, nil
		}
		s.pendingEvents = append(s.pendingEvents, Event{
			Object:     targetRef,
			Operation:  "update",
			Key:        afterKey,
			Before:     before,
			After:      after,
			CommitTime: s.commitTime(),
			SourceTxID: s.currentTxID,
		})
		return Transaction{}, false, nil

	case *pglogrepl.DeleteMessage:
		rel, targetRef, watched, err := s.lookupRelation(m.RelationID)
		if err != nil || !watched {
			return Transaction{}, false, err
		}
		before, key, err := decodePGRelationTuple(rel, m.OldTuple)
		if err != nil {
			return Transaction{}, false, err
		}
		s.pendingEvents = append(s.pendingEvents, Event{
			Object:     targetRef,
			Operation:  "delete",
			Key:        key,
			Before:     before,
			CommitTime: s.commitTime(),
			SourceTxID: s.currentTxID,
		})
		return Transaction{}, false, nil

	case *pglogrepl.CommitMessage:
		endLSN := m.TransactionEndLSN
		if endLSN == 0 {
			endLSN = m.CommitLSN
		}
		if endLSN == 0 {
			endLSN = walStart
		}
		if len(s.pendingEvents) == 0 {
			s.currentTxID = ""
			s.stateMu.Lock()
			if s.lastDeliveredIdentity == s.lastAcknowledgedIdentity && endLSN > s.lastAcknowledgedLSN {
				s.lastAcknowledgedLSN = endLSN
			}
			s.stateMu.Unlock()
			return Transaction{}, false, nil
		}
		position, err := postgresLogicalPosition(s.scopeHash, s.systemID, s.slotName, s.publicationName, endLSN)
		if err != nil {
			return Transaction{}, false, err
		}
		identity, err := postgresPositionIdentity(position)
		if err != nil {
			return Transaction{}, false, err
		}
		events := append([]Event(nil), s.pendingEvents...)
		s.pendingEvents = s.pendingEvents[:0]
		s.currentTxID = ""

		s.stateMu.Lock()
		s.lastDeliveredIdentity = identity
		s.lastDeliveredLSN = endLSN
		s.stateMu.Unlock()
		return Transaction{Events: events, Position: position}, true, nil

	default:
		return Transaction{}, false, nil
	}
}

func (s *postgresLogicalStream) lookupRelation(relationID uint32) (*pglogrepl.RelationMessage, ObjectRef, bool, error) {
	rel, ok := s.relations[relationID]
	if !ok || rel == nil {
		return nil, ObjectRef{}, false, fmt.Errorf("PostgreSQL logical replication event references unknown relation %d", relationID)
	}
	targetRef, watched := s.allowed[postgresTableKey(rel.Namespace, rel.RelationName)]
	return rel, targetRef, watched, nil
}

func (s *postgresLogicalStream) commitTime() time.Time {
	if !s.currentCommitTime.IsZero() {
		return s.currentCommitTime
	}
	return time.Now().UTC()
}

func (s *postgresLogicalStream) Acknowledge(ctx context.Context, position Position) error {
	if s == nil {
		return ErrPostgresStreamClosed
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	payload, lsn, err := decodePostgresPosition(position)
	if err != nil {
		return err
	}
	if payload.ScopeHash != s.scopeHash {
		return errors.New("PostgreSQL CDC acknowledgement belongs to a different source or table selection")
	}
	identity, err := postgresPositionIdentity(position)
	if err != nil {
		return err
	}
	s.opMu.Lock()
	defer s.opMu.Unlock()

	s.stateMu.Lock()
	if s.closed {
		s.stateMu.Unlock()
		return ErrPostgresStreamClosed
	}
	if identity == s.lastAcknowledgedIdentity && identity == s.lastDeliveredIdentity && identity != "" {
		s.stateMu.Unlock()
		return nil
	}
	if identity == "" || identity != s.lastDeliveredIdentity {
		s.stateMu.Unlock()
		return errors.New("PostgreSQL CDC can only acknowledge the most recently delivered position")
	}
	s.stateMu.Unlock()

	if err := s.repl.SendStandbyStatusUpdate(ctx, pglogrepl.StandbyStatusUpdate{
		WALWritePosition: lsn,
		WALFlushPosition: lsn,
		WALApplyPosition: lsn,
	}); err != nil {
		return fmt.Errorf("send PostgreSQL logical standby status update: %w", err)
	}

	s.stateMu.Lock()
	s.lastAcknowledgedIdentity = identity
	s.lastAcknowledgedLSN = lsn
	s.stateMu.Unlock()
	return nil
}

func (s *postgresLogicalStream) Close() error {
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
		if s.repl != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			s.closeErr = s.repl.Close(ctx)
			cancel()
		}
	})
	return s.closeErr
}

func (s *postgresLogicalStream) isClosed() bool {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	return s.closed
}

func decodePGRelationTuple(rel *pglogrepl.RelationMessage, tuple *pglogrepl.TupleData) (map[string]any, map[string]any, error) {
	if rel == nil || tuple == nil {
		return nil, nil, errors.New("PostgreSQL logical tuple is missing")
	}
	if len(tuple.Columns) != len(rel.Columns) {
		return nil, nil, fmt.Errorf("PostgreSQL logical tuple column count mismatch on %s.%s: got %d, want %d", rel.Namespace, rel.RelationName, len(tuple.Columns), len(rel.Columns))
	}
	row := make(map[string]any, len(rel.Columns))
	key := make(map[string]any)
	hasExplicitKeyCols := false
	for idx, colDef := range rel.Columns {
		cell := tuple.Columns[idx]
		val, err := decodePGTupleColumnValue(rel.Namespace, rel.RelationName, colDef, cell)
		if err != nil {
			return nil, nil, err
		}
		row[colDef.Name] = val
		if colDef.Flags&1 != 0 {
			hasExplicitKeyCols = true
			if val != nil {
				key[colDef.Name] = val
			}
		}
	}
	if !hasExplicitKeyCols {
		for k, v := range row {
			if v != nil {
				key[k] = v
			}
		}
	}
	return row, key, nil
}

func decodePGTupleColumnValue(schema, table string, col *pglogrepl.RelationMessageColumn, cell *pglogrepl.TupleDataColumn) (any, error) {
	if cell == nil {
		return nil, nil
	}
	switch cell.DataType {
	case pglogrepl.TupleDataTypeNull:
		return nil, nil
	case pglogrepl.TupleDataTypeToast:
		return nil, fmt.Errorf("PostgreSQL table %s.%s column %q received an unchanged TOAST value; set REPLICA IDENTITY FULL on the source table so complete rows are logged", schema, table, col.Name)
	case pglogrepl.TupleDataTypeBinary:
		copied := make([]byte, len(cell.Data))
		copy(copied, cell.Data)
		return copied, nil
	case pglogrepl.TupleDataTypeText:
		text := string(cell.Data)
		switch col.DataType {
		case pgOIDBool:
			return text == "t" || strings.EqualFold(text, "true"), nil
		case pgOIDInt2, pgOIDInt4, pgOIDInt8:
			if parsed, err := strconv.ParseInt(text, 10, 64); err == nil {
				return parsed, nil
			}
			return text, nil
		case pgOIDFloat4, pgOIDFloat8:
			if parsed, err := strconv.ParseFloat(text, 64); err == nil {
				return parsed, nil
			}
			return text, nil
		case pgOIDBytea:
			if strings.HasPrefix(text, `\x`) || strings.HasPrefix(text, `\X`) {
				decoded, err := hex.DecodeString(text[2:])
				if err == nil {
					return decoded, nil
				}
			}
			return []byte(text), nil
		default:
			return text, nil
		}
	default:
		return string(cell.Data), nil
	}
}

var _ Stream = (*postgresLogicalStream)(nil)
