package synccdc

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	mysqlAdapterName      = "mysql-binlog"
	mysqlPositionVersion  = 1
	mysqlFlavorMySQL      = "mysql"
	mysqlFlavorMariaDB    = "mariadb"
	mysqlMaxPositionBytes = 1 << 20
	mysqlMaxBinlogFileLen = 512
	mysqlMinBinlogPos     = 4
)

type mysqlPositionPayload struct {
	Version    int    `json:"version"`
	ScopeHash  string `json:"scopeHash"`
	ServerUUID string `json:"serverUuid,omitempty"`
	Flavor     string `json:"flavor"`
	File       string `json:"file"`
	Position   uint32 `json:"position"`
	GTIDSet    string `json:"gtidSet,omitempty"`
}

func mysqlBinlogPosition(scopeHash, serverUUID, flavor, file string, pos uint32, gtidSet string) (Position, error) {
	trimmedScope := strings.TrimSpace(scopeHash)
	if trimmedScope == "" {
		return Position{}, errors.New("MySQL CDC position scope is required")
	}
	trimmedFile := strings.TrimSpace(file)
	if err := validateMySQLBinlogFileName(trimmedFile); err != nil {
		return Position{}, err
	}
	if pos < mysqlMinBinlogPos {
		return Position{}, fmt.Errorf("MySQL CDC binlog position must be at least %d, got %d", mysqlMinBinlogPos, pos)
	}
	normalizedFlavor, err := normalizeMySQLFlavor(flavor)
	if err != nil {
		return Position{}, err
	}
	payload := mysqlPositionPayload{
		Version:    mysqlPositionVersion,
		ScopeHash:  trimmedScope,
		ServerUUID: strings.TrimSpace(serverUUID),
		Flavor:     normalizedFlavor,
		File:       trimmedFile,
		Position:   pos,
		GTIDSet:    strings.TrimSpace(gtidSet),
	}
	opaque, err := json.Marshal(payload)
	if err != nil {
		return Position{}, fmt.Errorf("encode MySQL CDC position: %w", err)
	}
	return Position{Adapter: mysqlAdapterName, Opaque: opaque}, nil
}

func decodeMySQLPosition(position Position) (mysqlPositionPayload, error) {
	if err := ValidatePosition(position, mysqlAdapterName); err != nil {
		return mysqlPositionPayload{}, err
	}
	if len(position.Opaque) > mysqlMaxPositionBytes {
		return mysqlPositionPayload{}, errors.New("MySQL CDC position exceeds the supported size")
	}
	decoder := json.NewDecoder(bytes.NewReader(position.Opaque))
	decoder.DisallowUnknownFields()
	var payload mysqlPositionPayload
	if err := decoder.Decode(&payload); err != nil {
		return mysqlPositionPayload{}, fmt.Errorf("decode MySQL CDC position: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return mysqlPositionPayload{}, errors.New("MySQL CDC position must contain exactly one JSON object")
	}
	if payload.Version != mysqlPositionVersion {
		return mysqlPositionPayload{}, fmt.Errorf("unsupported MySQL CDC position version %d", payload.Version)
	}
	payload.ScopeHash = strings.TrimSpace(payload.ScopeHash)
	if payload.ScopeHash == "" {
		return mysqlPositionPayload{}, errors.New("MySQL CDC position scope is required")
	}
	payload.File = strings.TrimSpace(payload.File)
	if err := validateMySQLBinlogFileName(payload.File); err != nil {
		return mysqlPositionPayload{}, err
	}
	if payload.Position < mysqlMinBinlogPos {
		return mysqlPositionPayload{}, fmt.Errorf("MySQL CDC binlog position must be at least %d, got %d", mysqlMinBinlogPos, payload.Position)
	}
	normalizedFlavor, err := normalizeMySQLFlavor(payload.Flavor)
	if err != nil {
		return mysqlPositionPayload{}, err
	}
	payload.Flavor = normalizedFlavor
	payload.ServerUUID = strings.TrimSpace(payload.ServerUUID)
	payload.GTIDSet = strings.TrimSpace(payload.GTIDSet)
	return payload, nil
}

func mysqlPositionIdentity(position Position) (string, error) {
	payload, err := decodeMySQLPosition(position)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s:%s:%s:%s:%d", payload.ScopeHash, payload.Flavor, payload.ServerUUID, payload.File, payload.Position), nil
}

func validateMySQLBinlogFileName(file string) error {
	if file == "" {
		return errors.New("MySQL CDC binlog file name is required")
	}
	if len(file) > mysqlMaxBinlogFileLen {
		return errors.New("MySQL CDC binlog file name exceeds the supported length")
	}
	if strings.ContainsAny(file, "\x00/\\") {
		return errors.New("MySQL CDC binlog file name contains invalid path characters")
	}
	return nil
}

func normalizeMySQLFlavor(flavor string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(flavor)) {
	case "", mysqlFlavorMySQL:
		return mysqlFlavorMySQL, nil
	case mysqlFlavorMariaDB:
		return mysqlFlavorMariaDB, nil
	default:
		return "", fmt.Errorf("unsupported MySQL CDC flavor %q", flavor)
	}
}
