package db

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"GoNavi-Wails/internal/connection"
)

func normalizeSessionRows(
	spec sessionSpec,
	rows []map[string]interface{},
	fallbackDatabase string,
) []connection.DatabaseSession {
	sessions := make([]connection.DatabaseSession, 0, len(rows))
	var explicitSelf []bool
	if spec.excludeSelfProcesslist {
		explicitSelf = make([]bool, 0, len(rows))
	}
	for index, row := range rows {
		values := normalizedSessionRow(row)
		session := connection.DatabaseSession{
			DatabaseOrTenant: sessionString(values,
				"databaseortenant", "databasetenant", "database", "datname", "db", "tenant", "catalog", "schema", "servicename"),
			SessionID: sessionString(values,
				"sessionid", "sessid", "processid", "connectionid", "connid", "pid", "id"),
			QueryID: sessionString(values,
				"queryid", "sqlid", "queryidentifier"),
			InstanceID: sessionString(values,
				"instanceid", "instid", "serverid", "datanodeid"),
			SerialNumber: sessionString(values,
				"serialnumber", "serial", "serialno"),
			Statement: sessionString(values,
				"statement", "sqltext", "currentquery", "query", "info", "sql"),
			// SHOW FULL PROCESSLIST exposes Command for the session lifecycle
			// and State for the current phase, e.g. Query + "User sleep".
			State: sessionString(values,
				"command", "state", "status", "substatus"),
			DetailState: sessionDetailState(values),
			User: sessionString(values,
				"username", "loginname", "usename", "user"),
			ClientHost: sessionString(values,
				"clienthost", "host", "clientaddr", "machine", "hostname"),
		}
		if session.DatabaseOrTenant == "" && !spec.rowDatabaseAuthoritative {
			session.DatabaseOrTenant = strings.TrimSpace(fallbackDatabase)
		}
		session.DurationMs = sessionDuration(values, spec.durationUnit)
		session.Key = buildDatabaseSessionKey(spec.engine, session, index)
		if spec.excludeSelfProcesslist {
			explicitSelf = append(explicitSelf, strings.EqualFold(sessionString(values, "currentconnected"), "yes"))
		}
		sessions = append(sessions, session)
	}
	if spec.excludeSelfProcesslist {
		sessions = excludeSelfProcesslistSessions(sessions, explicitSelf)
	}
	if spec.sortByDurationDesc && len(sessions) > 1 {
		sort.SliceStable(sessions, func(left, right int) bool {
			return sessions[left].DurationMs > sessions[right].DurationMs
		})
	}
	ensureUniqueSessionKeys(sessions)
	return sessions
}

type selfProcesslistAnchor struct {
	sessionID  string
	instanceID string
	user       string
}

// excludeSelfProcesslistSessions removes the workbench's own isolated listing
// session, including all fanned-out rows emitted under the same proxy session
// ID on multi-node clusters such as PolarDB / PolarProxy.
func excludeSelfProcesslistSessions(
	sessions []connection.DatabaseSession,
	explicitSelf []bool,
) []connection.DatabaseSession {
	var anchors []selfProcesslistAnchor
	excluded := make([]bool, len(sessions))
	hasExplicit := false
	for i, isExplicit := range explicitSelf {
		if !isExplicit {
			continue
		}
		hasExplicit = true
		excluded[i] = true
		if sessions[i].SessionID != "" {
			anchors = append(anchors, selfProcesslistAnchor{
				sessionID:  sessions[i].SessionID,
				instanceID: sessions[i].InstanceID,
				user:       sessions[i].User,
			})
		}
	}
	if !hasExplicit {
		bestIndex := -1
		var bestDurationMs int64
		for i, session := range sessions {
			if !isSelfProcesslistQuery(session) {
				continue
			}
			if bestIndex < 0 || session.DurationMs < bestDurationMs {
				bestIndex = i
				bestDurationMs = session.DurationMs
			}
		}
		if bestIndex < 0 {
			return sessions
		}
		excluded[bestIndex] = true
		if sessions[bestIndex].SessionID != "" {
			anchors = append(anchors, selfProcesslistAnchor{
				sessionID:  sessions[bestIndex].SessionID,
				instanceID: sessions[bestIndex].InstanceID,
				user:       sessions[bestIndex].User,
			})
		}
	}
	if len(anchors) > 0 {
		for i, session := range sessions {
			if excluded[i] {
				continue
			}
			if matchesSelfProcesslistAnchor(session, anchors) {
				excluded[i] = true
			}
		}
	}
	filtered := make([]connection.DatabaseSession, 0, len(sessions))
	for i, session := range sessions {
		if !excluded[i] {
			filtered = append(filtered, session)
		}
	}
	return filtered
}

func matchesSelfProcesslistAnchor(
	session connection.DatabaseSession,
	anchors []selfProcesslistAnchor,
) bool {
	if !isSelfProcesslistQuery(session) && !isIdleSelfProcesslistShadow(session) {
		return false
	}
	for _, anchor := range anchors {
		if session.SessionID != anchor.sessionID {
			continue
		}
		if anchor.instanceID != "" && session.InstanceID != anchor.instanceID {
			continue
		}
		if anchor.user != "" && !strings.EqualFold(session.User, anchor.user) {
			continue
		}
		return true
	}
	return false
}

func isSelfProcesslistQuery(session connection.DatabaseSession) bool {
	if !strings.EqualFold(strings.TrimSpace(session.State), "query") {
		return false
	}
	statement := strings.TrimRight(strings.TrimSpace(session.Statement), "; \t\r\n")
	tokens := strings.Fields(statement)
	if len(tokens) != 3 {
		return false
	}
	return strings.EqualFold(tokens[0], "show") &&
		strings.EqualFold(tokens[1], "full") &&
		strings.EqualFold(tokens[2], "processlist")
}

func isIdleSelfProcesslistShadow(session connection.DatabaseSession) bool {
	return strings.TrimSpace(session.Statement) == "" &&
		strings.EqualFold(strings.TrimSpace(session.State), "sleep")
}

// ensureUniqueSessionKeys guarantees every row in a payload carries a unique
// Key. Multi-node proxies (e.g. PolarDB) may return several rows sharing the
// same SessionID without an instance column; duplicate React table keys corrupt
// row reconciliation and leave stale rows mounted across filters and refreshes.
func ensureUniqueSessionKeys(sessions []connection.DatabaseSession) {
	if len(sessions) <= 1 {
		return
	}
	seen := make(map[string]struct{}, len(sessions))
	nextSeq := make(map[string]int, len(sessions))
	for i := range sessions {
		base := strings.TrimSpace(sessions[i].Key)
		if base == "" {
			base = fmt.Sprintf("session:row:%d", i)
		}
		candidate := base
		if _, exists := seen[candidate]; exists {
			seq := nextSeq[base]
			if seq < 2 {
				seq = 2
			}
			for {
				candidate = fmt.Sprintf("%s#%d", base, seq)
				if _, taken := seen[candidate]; !taken {
					nextSeq[base] = seq + 1
					break
				}
				seq++
			}
		} else {
			nextSeq[base] = 2
		}
		seen[candidate] = struct{}{}
		sessions[i].Key = candidate
	}
}

func normalizedSessionRow(row map[string]interface{}) map[string]interface{} {
	result := make(map[string]interface{}, len(row))
	for key, value := range row {
		normalized := normalizeSessionColumnName(key)
		if normalized == "" {
			continue
		}
		if _, exists := result[normalized]; !exists {
			result[normalized] = value
		}
	}
	return result
}

func normalizeSessionColumnName(value string) string {
	var builder strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(value)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			builder.WriteRune(r)
		}
	}
	return builder.String()
}

func sessionDetailState(values map[string]interface{}) string {
	if explicit := sessionString(values, "detailstate", "waitevent", "waittype", "phase"); explicit != "" {
		return explicit
	}
	// SHOW FULL PROCESSLIST exposes both Command (mapped to State) and State
	// (current execution stage like "Sending data" or "Waiting for table metadata lock").
	command := sessionString(values, "command")
	if command == "" {
		return ""
	}
	phase := sessionString(values, "state")
	if phase == "" || strings.EqualFold(phase, command) {
		return ""
	}
	return phase
}

func sessionString(values map[string]interface{}, aliases ...string) string {
	for _, alias := range aliases {
		value, ok := values[alias]
		if !ok || value == nil {
			continue
		}
		text := sessionValueString(value)
		if text != "" {
			return text
		}
	}
	return ""
}

func sessionValueString(value interface{}) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(typed)
	case []byte:
		return strings.TrimSpace(string(typed))
	case time.Time:
		return typed.Format(time.RFC3339Nano)
	default:
		return strings.TrimSpace(fmt.Sprint(value))
	}
}

func sessionDuration(values map[string]interface{}, unit sessionDurationUnit) int64 {
	if duration, ok := sessionInt64(values, "durationms", "elapsedms", "totalelapsedtime", "elapsedtime"); ok {
		return maxSessionDuration(duration)
	}
	if duration, ok := sessionFloat64(values, "timems"); ok {
		return maxSessionDuration(int64(duration))
	}
	if duration, ok := sessionFloat64(values, "time", "elapsed", "duration", "execseconds"); ok {
		return maxSessionDuration(int64(duration * float64(unit)))
	}
	if duration, ok := sessionFloat64(values, "execusec", "elapsedusec"); ok {
		return maxSessionDuration(int64(duration / 1000))
	}
	return 0
}

func sessionFloat64(values map[string]interface{}, aliases ...string) (float64, bool) {
	for _, alias := range aliases {
		value, ok := values[alias]
		if !ok || value == nil {
			continue
		}
		text := strings.TrimSpace(sessionValueString(value))
		if parsed, err := strconv.ParseFloat(text, 64); err == nil {
			return parsed, true
		}
	}
	return 0, false
}

func sessionInt64(values map[string]interface{}, aliases ...string) (int64, bool) {
	for _, alias := range aliases {
		value, ok := values[alias]
		if !ok || value == nil {
			continue
		}
		switch typed := value.(type) {
		case int:
			return int64(typed), true
		case int8:
			return int64(typed), true
		case int16:
			return int64(typed), true
		case int32:
			return int64(typed), true
		case int64:
			return typed, true
		case uint:
			return int64(typed), true
		case uint8:
			return int64(typed), true
		case uint16:
			return int64(typed), true
		case uint32:
			return int64(typed), true
		case uint64:
			if typed <= uint64(^uint64(0)>>1) {
				return int64(typed), true
			}
		case float32:
			return int64(typed), true
		case float64:
			return int64(typed), true
		default:
			text := strings.TrimSpace(sessionValueString(value))
			if parsed, err := strconv.ParseFloat(text, 64); err == nil {
				return int64(parsed), true
			}
		}
	}
	return 0, false
}

func maxSessionDuration(value int64) int64 {
	if value < 0 {
		return 0
	}
	return value
}

func buildDatabaseSessionKey(engine string, session connection.DatabaseSession, index int) string {
	parts := []string{
		strings.TrimSpace(engine),
		strings.TrimSpace(session.InstanceID),
		strings.TrimSpace(session.SessionID),
		strings.TrimSpace(session.SerialNumber),
		strings.TrimSpace(session.QueryID),
	}
	key := strings.Join(parts, ":")
	if strings.Trim(strings.Join(parts[1:], ":"), ":") != "" {
		return key
	}
	return fmt.Sprintf("%s:row:%d", strings.TrimSpace(engine), index)
}
