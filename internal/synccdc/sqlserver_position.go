package synccdc

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	sqlServerAdapterName      = "sqlserver-cdc"
	sqlServerPositionVersion  = 1
	sqlServerMaxPositionBytes = 1 << 20
	sqlServerLSNByteLen       = 10
	sqlServerZeroLSNHex       = "00000000000000000000"
)

type sqlServerPositionPayload struct {
	Version   int    `json:"version"`
	ScopeHash string `json:"scopeHash"`
	Database  string `json:"database"`
	StartLSN  string `json:"startLsn"`
}

func sqlServerCDCPosition(scopeHash, database string, startLSN []byte) (Position, error) {
	trimmedScope := strings.TrimSpace(scopeHash)
	if trimmedScope == "" {
		return Position{}, errors.New("SQL Server CDC position scope is required")
	}
	trimmedDB := strings.TrimSpace(database)
	if trimmedDB == "" {
		return Position{}, errors.New("SQL Server CDC database is required")
	}
	lsnHex, err := encodeSQLServerLSN(startLSN)
	if err != nil {
		return Position{}, err
	}
	opaque, err := json.Marshal(sqlServerPositionPayload{
		Version:   sqlServerPositionVersion,
		ScopeHash: trimmedScope,
		Database:  trimmedDB,
		StartLSN:  lsnHex,
	})
	if err != nil {
		return Position{}, fmt.Errorf("encode SQL Server CDC position: %w", err)
	}
	return Position{Adapter: sqlServerAdapterName, Opaque: opaque}, nil
}

func decodeSQLServerPosition(position Position) (sqlServerPositionPayload, []byte, error) {
	if err := ValidatePosition(position, sqlServerAdapterName); err != nil {
		return sqlServerPositionPayload{}, nil, err
	}
	if len(position.Opaque) > sqlServerMaxPositionBytes {
		return sqlServerPositionPayload{}, nil, errors.New("SQL Server CDC position exceeds the supported size")
	}
	decoder := json.NewDecoder(bytes.NewReader(position.Opaque))
	decoder.DisallowUnknownFields()
	var payload sqlServerPositionPayload
	if err := decoder.Decode(&payload); err != nil {
		return sqlServerPositionPayload{}, nil, fmt.Errorf("decode SQL Server CDC position: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return sqlServerPositionPayload{}, nil, errors.New("SQL Server CDC position must contain exactly one JSON object")
	}
	if payload.Version != sqlServerPositionVersion {
		return sqlServerPositionPayload{}, nil, fmt.Errorf("unsupported SQL Server CDC position version %d", payload.Version)
	}
	payload.ScopeHash = strings.TrimSpace(payload.ScopeHash)
	if payload.ScopeHash == "" {
		return sqlServerPositionPayload{}, nil, errors.New("SQL Server CDC position scope is required")
	}
	payload.Database = strings.TrimSpace(payload.Database)
	if payload.Database == "" {
		return sqlServerPositionPayload{}, nil, errors.New("SQL Server CDC database is required")
	}
	lsnBytes, err := parseSQLServerLSNHex(payload.StartLSN)
	if err != nil {
		return sqlServerPositionPayload{}, nil, err
	}
	payload.StartLSN = strings.ToUpper(hex.EncodeToString(lsnBytes))
	return payload, lsnBytes, nil
}

func sqlServerPositionIdentity(position Position) (string, error) {
	payload, _, err := decodeSQLServerPosition(position)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s:%s:%s", payload.ScopeHash, strings.ToLower(payload.Database), payload.StartLSN), nil
}

func encodeSQLServerLSN(lsn []byte) (string, error) {
	if len(lsn) == 0 {
		return sqlServerZeroLSNHex, nil
	}
	if len(lsn) != sqlServerLSNByteLen {
		return "", fmt.Errorf("SQL Server CDC LSN must be %d bytes, got %d", sqlServerLSNByteLen, len(lsn))
	}
	return strings.ToUpper(hex.EncodeToString(lsn)), nil
}

func parseSQLServerLSNHex(raw string) ([]byte, error) {
	cleaned := strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(raw), "0x"), "0X")
	if len(cleaned) != sqlServerLSNByteLen*2 {
		return nil, fmt.Errorf("SQL Server CDC LSN %q must be %d hex characters", raw, sqlServerLSNByteLen*2)
	}
	decoded, err := hex.DecodeString(cleaned)
	if err != nil || len(decoded) != sqlServerLSNByteLen {
		return nil, fmt.Errorf("invalid SQL Server CDC LSN %q", raw)
	}
	return decoded, nil
}

func isZeroSQLServerLSN(lsn []byte) bool {
	if len(lsn) == 0 {
		return true
	}
	for _, b := range lsn {
		if b != 0 {
			return false
		}
	}
	return true
}

func incrementSQLServerLSN(lsn []byte) []byte {
	next := make([]byte, sqlServerLSNByteLen)
	if len(lsn) == sqlServerLSNByteLen {
		copy(next, lsn)
	}
	for i := len(next) - 1; i >= 0; i-- {
		next[i]++
		if next[i] != 0 {
			break
		}
	}
	return next
}
