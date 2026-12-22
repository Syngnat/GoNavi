package synccdc

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"

	"github.com/jackc/pglogrepl"
)

const (
	postgresAdapterName      = "postgres-logical"
	postgresPositionVersion  = 1
	postgresMaxPositionBytes = 1 << 20
)

var postgresIdentifierPattern = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)

type postgresPositionPayload struct {
	Version         int    `json:"version"`
	ScopeHash       string `json:"scopeHash"`
	SystemID        string `json:"systemId,omitempty"`
	SlotName        string `json:"slotName"`
	PublicationName string `json:"publicationName"`
	LSN             string `json:"lsn"`
}

func postgresLogicalPosition(scopeHash, systemID, slotName, publicationName string, lsn pglogrepl.LSN) (Position, error) {
	trimmedScope := strings.TrimSpace(scopeHash)
	if trimmedScope == "" {
		return Position{}, errors.New("PostgreSQL CDC position scope is required")
	}
	if err := validatePGSlotIdentifier("slot", slotName); err != nil {
		return Position{}, err
	}
	if strings.TrimSpace(publicationName) == "" {
		return Position{}, errors.New("PostgreSQL CDC publication name is required")
	}
	if lsn == 0 {
		return Position{}, errors.New("PostgreSQL CDC LSN must be non-zero")
	}
	opaque, err := json.Marshal(postgresPositionPayload{
		Version:         postgresPositionVersion,
		ScopeHash:       trimmedScope,
		SystemID:        strings.TrimSpace(systemID),
		SlotName:        strings.TrimSpace(slotName),
		PublicationName: strings.TrimSpace(publicationName),
		LSN:             lsn.String(),
	})
	if err != nil {
		return Position{}, fmt.Errorf("encode PostgreSQL CDC position: %w", err)
	}
	return Position{Adapter: postgresAdapterName, Opaque: opaque}, nil
}

func decodePostgresPosition(position Position) (postgresPositionPayload, pglogrepl.LSN, error) {
	if err := ValidatePosition(position, postgresAdapterName); err != nil {
		return postgresPositionPayload{}, 0, err
	}
	if len(position.Opaque) > postgresMaxPositionBytes {
		return postgresPositionPayload{}, 0, errors.New("PostgreSQL CDC position exceeds the supported size")
	}
	decoder := json.NewDecoder(bytes.NewReader(position.Opaque))
	decoder.DisallowUnknownFields()
	var payload postgresPositionPayload
	if err := decoder.Decode(&payload); err != nil {
		return postgresPositionPayload{}, 0, fmt.Errorf("decode PostgreSQL CDC position: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return postgresPositionPayload{}, 0, errors.New("PostgreSQL CDC position must contain exactly one JSON object")
	}
	if payload.Version != postgresPositionVersion {
		return postgresPositionPayload{}, 0, fmt.Errorf("unsupported PostgreSQL CDC position version %d", payload.Version)
	}
	payload.ScopeHash = strings.TrimSpace(payload.ScopeHash)
	if payload.ScopeHash == "" {
		return postgresPositionPayload{}, 0, errors.New("PostgreSQL CDC position scope is required")
	}
	payload.SlotName = strings.TrimSpace(payload.SlotName)
	if err := validatePGSlotIdentifier("slot", payload.SlotName); err != nil {
		return postgresPositionPayload{}, 0, err
	}
	payload.PublicationName = strings.TrimSpace(payload.PublicationName)
	if payload.PublicationName == "" {
		return postgresPositionPayload{}, 0, errors.New("PostgreSQL CDC publication name is required")
	}
	lsn, err := pglogrepl.ParseLSN(strings.TrimSpace(payload.LSN))
	if err != nil || lsn == 0 {
		return postgresPositionPayload{}, 0, fmt.Errorf("invalid PostgreSQL CDC LSN %q", payload.LSN)
	}
	payload.SystemID = strings.TrimSpace(payload.SystemID)
	payload.LSN = lsn.String()
	return payload, lsn, nil
}

func postgresPositionIdentity(position Position) (string, error) {
	payload, lsn, err := decodePostgresPosition(position)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s:%s:%s:%s:%s", payload.ScopeHash, payload.SystemID, payload.SlotName, payload.PublicationName, lsn.String()), nil
}

func validatePGSlotIdentifier(kind, name string) error {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return fmt.Errorf("PostgreSQL CDC %s name is required", kind)
	}
	if !postgresIdentifierPattern.MatchString(trimmed) {
		return fmt.Errorf("PostgreSQL CDC %s name %q must use lowercase letters, digits, or underscores and start with a letter or underscore (max 63 chars)", kind, trimmed)
	}
	return nil
}
