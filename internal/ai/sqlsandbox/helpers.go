package sqlsandbox

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

func severityRank(s RiskSeverity) int {
	switch s {
	case RiskCritical:
		return 4
	case RiskHigh:
		return 3
	case RiskMedium:
		return 2
	default:
		return 1
	}
}

func hasSQLVerbPrefix(s, verb string) bool {
	if len(s) <= len(verb) || !strings.EqualFold(s[:len(verb)], verb) {
		return false
	}
	next := s[len(verb)]
	return next == ' ' || next == '\t' || next == '\n' || next == '\r'
}

func trimQuotes(ident string) string {
	trimmed := strings.TrimSpace(ident)
	parts := strings.Split(trimmed, ".")
	for i, part := range parts {
		parts[i] = strings.Trim(part, "`\"[]")
	}
	return strings.Join(parts, ".")
}

func containsAlwaysTruePredicate(whereClause string) bool {
	compact := strings.ToUpper(strings.Join(strings.Fields(whereClause), " "))
	if compact == "1=1" || compact == "1 = 1" || compact == "TRUE" {
		return true
	}
	return strings.Contains(compact, " OR 1=1") ||
		strings.Contains(compact, " OR 1 = 1") ||
		strings.Contains(compact, " OR TRUE")
}

func buildLimitedSelect(dialect, projection, fromRef, whereSQL string, limit int) string {
	norm := strings.ToLower(strings.TrimSpace(dialect))
	switch {
	case strings.Contains(norm, "sqlserver") || strings.Contains(norm, "mssql"):
		return fmt.Sprintf("SELECT TOP %d %s FROM %s%s", limit, projection, fromRef, whereSQL)
	case strings.Contains(norm, "oracle"):
		return fmt.Sprintf("SELECT %s FROM %s%s FETCH FIRST %d ROWS ONLY", projection, fromRef, whereSQL, limit)
	default:
		return fmt.Sprintf("SELECT %s FROM %s%s LIMIT %d", projection, fromRef, whereSQL, limit)
	}
}

// scanTopLevelSQL walks SQL text while skipping quoted literals, identifier
// quotes, brackets, line comments (--), and block comments (/* */).
func scanTopLevelSQL(s string, visit func(idx int, ch byte, depth int) bool) {
	depth := 0
	n := len(s)
	for i := 0; i < n; i++ {
		ch := s[i]
		if ch == '-' && i+1 < n && s[i+1] == '-' {
			i += 2
			for i < n && s[i] != '\n' {
				i++
			}
			continue
		}
		if ch == '/' && i+1 < n && s[i+1] == '*' {
			i += 2
			for i+1 < n && !(s[i] == '*' && s[i+1] == '/') {
				i++
			}
			i++
			continue
		}
		if ch == '\'' || ch == '"' || ch == '`' {
			quote := ch
			for i++; i < n; i++ {
				if s[i] == '\\' && quote == '\'' {
					i++
					continue
				}
				if s[i] == quote {
					if i+1 < n && s[i+1] == quote {
						i++
						continue
					}
					break
				}
			}
			continue
		}
		if ch == '[' {
			for i++; i < n; i++ {
				if s[i] == ']' {
					if i+1 < n && s[i+1] == ']' {
						i++
						continue
					}
					break
				}
			}
			continue
		}
		if ch == '(' {
			depth++
			continue
		}
		if ch == ')' {
			if depth > 0 {
				depth--
			}
			continue
		}
		if !visit(i, ch, depth) {
			return
		}
	}
}

func containsTopLevelSemicolon(sqlText string) bool {
	found := false
	scanTopLevelSQL(sqlText, func(_ int, ch byte, _ int) bool {
		if ch == ';' {
			found = true
			return false
		}
		return true
	})
	return found
}

func findTopLevelKeyword(s, keyword string) int {
	upper := strings.ToUpper(s)
	kw := strings.ToUpper(keyword)
	hit := -1
	scanTopLevelSQL(s, func(i int, _ byte, depth int) bool {
		if depth != 0 || i+len(kw) > len(upper) || upper[i:i+len(kw)] != kw {
			return true
		}
		prevBoundary := i == 0 || !isIdentByte(upper[i-1])
		nextBoundary := i+len(kw) == len(upper) || !isIdentByte(upper[i+len(kw)])
		if prevBoundary && nextBoundary {
			hit = i
			return false
		}
		return true
	})
	return hit
}

func stripTrailingDMLModifiers(clause string) string {
	out := strings.TrimSpace(clause)
	if out == "" {
		return ""
	}
	cutAt := len(out)
	for _, kw := range []string{"ORDER", "LIMIT", "RETURNING", "FETCH", "OPTION"} {
		idx := findTopLevelKeyword(out, kw)
		if idx < 0 {
			continue
		}
		if kw == "ORDER" {
			rest := strings.TrimSpace(out[idx+len("ORDER"):])
			if !hasSQLVerbPrefix(rest+" ", "BY") && !strings.EqualFold(rest, "BY") {
				continue
			}
		}
		if idx < cutAt {
			cutAt = idx
		}
	}
	return strings.TrimSpace(out[:cutAt])
}

func isIdentByte(b byte) bool {
	return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9') || b == '_'
}

func splitAssignments(setPart string) ([]AssignmentExpr, error) {
	items := splitTopLevelComma(setPart)
	if len(items) == 0 {
		return nil, fmt.Errorf("UPDATE SET clause has no column assignments")
	}
	result := make([]AssignmentExpr, 0, len(items))
	for _, raw := range items {
		eqIdx := findTopLevelEquals(raw)
		if eqIdx <= 0 {
			return nil, fmt.Errorf("invalid assignment %q", strings.TrimSpace(raw))
		}
		lhs := strings.TrimSpace(raw[:eqIdx])
		if dotIdx := strings.LastIndex(lhs, "."); dotIdx >= 0 {
			lhs = lhs[dotIdx+1:]
		}
		lhs = trimQuotes(lhs)
		rhs := strings.TrimSpace(raw[eqIdx+1:])
		if lhs == "" || rhs == "" {
			return nil, fmt.Errorf("incomplete assignment %q", strings.TrimSpace(raw))
		}
		result = append(result, AssignmentExpr{Column: lhs, Expression: rhs})
	}
	return result, nil
}

func splitTopLevelComma(s string) []string {
	var parts []string
	start := 0
	scanTopLevelSQL(s, func(i int, ch byte, depth int) bool {
		if ch == ',' && depth == 0 {
			if piece := strings.TrimSpace(s[start:i]); piece != "" {
				parts = append(parts, piece)
			}
			start = i + 1
		}
		return true
	})
	if tail := strings.TrimSpace(s[start:]); tail != "" {
		parts = append(parts, tail)
	}
	return parts
}

func findTopLevelEquals(s string) int {
	hit := -1
	scanTopLevelSQL(s, func(i int, ch byte, depth int) bool {
		if ch == '=' && depth == 0 {
			hit = i
			return false
		}
		return true
	})
	return hit
}

func resolveMatchingColumnKey(row map[string]any, col string) string {
	if _, ok := row[col]; ok {
		return col
	}
	for k := range row {
		if strings.EqualFold(k, col) {
			return k
		}
	}
	return col
}

func lookupProjectedAfterValue(row map[string]any, idx int) any {
	target := afterColumnPrefix + strconv.Itoa(idx)
	if v, ok := row[target]; ok {
		return v
	}
	for k, v := range row {
		if strings.EqualFold(k, target) {
			return v
		}
	}
	return nil
}

func extractRowIdentity(baseCols map[string]any, pkColumns []string) map[string]any {
	identity := make(map[string]any)
	for _, pk := range pkColumns {
		key := resolveMatchingColumnKey(baseCols, pk)
		if val, ok := baseCols[key]; ok {
			identity[key] = val
		}
	}
	if len(identity) > 0 {
		return identity
	}
	for _, fallback := range []string{"id", "ID", "uuid", "code"} {
		if val, ok := baseCols[fallback]; ok {
			identity[fallback] = val
			return identity
		}
	}
	keys := make([]string, 0, len(baseCols))
	for k := range baseCols {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for i, k := range keys {
		if i >= 3 {
			break
		}
		identity[k] = baseCols[k]
	}
	return identity
}

func quoteIdentifier(dialect, ident string) string {
	clean := trimQuotes(ident)
	norm := strings.ToLower(strings.TrimSpace(dialect))
	switch {
	case strings.Contains(norm, "mysql") || strings.Contains(norm, "mariadb") || strings.Contains(norm, "tidb") || strings.Contains(norm, "clickhouse"):
		return "`" + strings.ReplaceAll(clean, "`", "``") + "`"
	case strings.Contains(norm, "sqlserver") || strings.Contains(norm, "mssql"):
		return "[" + strings.ReplaceAll(clean, "]", "]]") + "]"
	default:
		for _, r := range clean {
			if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' {
				return `"` + strings.ReplaceAll(clean, `"`, `""`) + `"`
			}
		}
		return `"` + strings.ReplaceAll(clean, `"`, `""`) + `"`
	}
}

func quoteTableRef(dialect, tableRef string) string {
	parts := strings.Split(trimQuotes(tableRef), ".")
	for i, part := range parts {
		parts[i] = quoteIdentifier(dialect, part)
	}
	return strings.Join(parts, ".")
}

func buildIdentityWhere(dialect string, identity map[string]any) string {
	keys := make([]string, 0, len(identity))
	for k := range identity {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	clauses := make([]string, 0, len(keys))
	for _, k := range keys {
		v := identity[k]
		if v == nil {
			clauses = append(clauses, fmt.Sprintf("%s IS NULL", quoteIdentifier(dialect, k)))
		} else {
			clauses = append(clauses, fmt.Sprintf("%s = %s", quoteIdentifier(dialect, k), formatSQLLiteral(dialect, v)))
		}
	}
	return strings.Join(clauses, " AND ")
}

func buildInsertUndoSQL(dialect, tableName string, row map[string]any) string {
	keys := make([]string, 0, len(row))
	for k := range row {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	cols := make([]string, 0, len(keys))
	vals := make([]string, 0, len(keys))
	for _, k := range keys {
		cols = append(cols, quoteIdentifier(dialect, k))
		vals = append(vals, formatSQLLiteral(dialect, row[k]))
	}
	return fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s);", quoteTableRef(dialect, tableName), strings.Join(cols, ", "), strings.Join(vals, ", "))
}

func sqlValuesEqual(left, right any) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	if lf, lok := toNumericFloat(left); lok {
		if rf, rok := toNumericFloat(right); rok {
			if math.IsNaN(lf) || math.IsNaN(rf) {
				return math.IsNaN(lf) && math.IsNaN(rf)
			}
			if math.IsInf(lf, 0) || math.IsInf(rf, 0) {
				return (math.IsInf(lf, 1) && math.IsInf(rf, 1)) || (math.IsInf(lf, -1) && math.IsInf(rf, -1))
			}
			return math.Abs(lf-rf) <= 1e-9
		}
	}
	if lb, ok := left.([]byte); ok {
		left = string(lb)
	}
	if rb, ok := right.([]byte); ok {
		right = string(rb)
	}
	return fmt.Sprintf("%v", left) == fmt.Sprintf("%v", right)
}

func toNumericFloat(val any) (float64, bool) {
	switch v := val.(type) {
	case int:
		return float64(v), true
	case int8:
		return float64(v), true
	case int16:
		return float64(v), true
	case int32:
		return float64(v), true
	case int64:
		return float64(v), true
	case uint:
		return float64(v), true
	case uint8:
		return float64(v), true
	case uint16:
		return float64(v), true
	case uint32:
		return float64(v), true
	case uint64:
		return float64(v), true
	case float32:
		return float64(v), true
	case float64:
		return v, true
	case json.Number:
		f, err := v.Float64()
		return f, err == nil
	default:
		return 0, false
	}
}

func formatSQLLiteral(dialect string, val any) string {
	if val == nil {
		return "NULL"
	}
	norm := strings.ToLower(strings.TrimSpace(dialect))
	switch v := val.(type) {
	case bool:
		numericBool := strings.Contains(norm, "sqlserver") || strings.Contains(norm, "mssql") ||
			strings.Contains(norm, "oracle") || strings.Contains(norm, "sqlite")
		if numericBool {
			if v {
				return "1"
			}
			return "0"
		}
		if v {
			return "TRUE"
		}
		return "FALSE"
	case int:
		return strconv.Itoa(v)
	case int8:
		return strconv.FormatInt(int64(v), 10)
	case int16:
		return strconv.FormatInt(int64(v), 10)
	case int32:
		return strconv.FormatInt(int64(v), 10)
	case int64:
		return strconv.FormatInt(v, 10)
	case uint:
		return strconv.FormatUint(uint64(v), 10)
	case uint8:
		return strconv.FormatUint(uint64(v), 10)
	case uint16:
		return strconv.FormatUint(uint64(v), 10)
	case uint32:
		return strconv.FormatUint(uint64(v), 10)
	case uint64:
		return strconv.FormatUint(v, 10)
	case float32:
		return formatFloatSQLLiteral(norm, float64(v), 32)
	case float64:
		return formatFloatSQLLiteral(norm, v, 64)
	case json.Number:
		if parsed, err := v.Float64(); err == nil {
			if math.IsNaN(parsed) || math.IsInf(parsed, 0) {
				return formatFloatSQLLiteral(norm, parsed, 64)
			}
			return v.String()
		}
		return quoteSQLStringLiteral(norm, v.String())
	case time.Time:
		return quoteSQLStringLiteral(norm, v.Format("2006-01-02 15:04:05"))
	case []byte:
		return quoteSQLStringLiteral(norm, string(v))
	default:
		return quoteSQLStringLiteral(norm, fmt.Sprintf("%v", v))
	}
}

func formatFloatSQLLiteral(normDialect string, val float64, bitSize int) string {
	isPrestoLike := strings.Contains(normDialect, "presto") || strings.Contains(normDialect, "trino")
	switch {
	case math.IsNaN(val):
		if isPrestoLike {
			return "nan()"
		}
		return "'NaN'"
	case math.IsInf(val, 1):
		if isPrestoLike {
			return "infinity()"
		}
		return "'Infinity'"
	case math.IsInf(val, -1):
		if isPrestoLike {
			return "-infinity()"
		}
		return "'-Infinity'"
	default:
		return strconv.FormatFloat(val, 'f', -1, bitSize)
	}
}

func quoteSQLStringLiteral(normDialect, raw string) string {
	escaped := raw
	if strings.Contains(normDialect, "mysql") || strings.Contains(normDialect, "mariadb") || strings.Contains(normDialect, "clickhouse") {
		escaped = strings.ReplaceAll(escaped, `\`, `\\`)
	}
	escaped = strings.ReplaceAll(escaped, "'", "''")
	return "'" + escaped + "'"
}
