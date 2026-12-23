package app

import "strings"

const maxXLSXShortNumericTextLen = 64

var xlsxNumericSQLBaseTypes = map[string]struct{}{
	// Integer families
	"TINYINT":     {},
	"SMALLINT":    {},
	"MEDIUMINT":   {},
	"INT":         {},
	"INTEGER":     {},
	"BIGINT":      {},
	"BYTEINT":     {},
	"INT1":        {},
	"INT2":        {},
	"INT4":        {},
	"INT8":        {},
	"INT16":       {},
	"INT32":       {},
	"INT64":       {},
	"INT128":      {},
	"INT256":      {},
	"UINT":        {},
	"UINT8":       {},
	"UINT16":      {},
	"UINT32":      {},
	"UINT64":      {},
	"UINT128":     {},
	"UINT256":     {},
	"UTINYINT":    {},
	"USMALLINT":   {},
	"UINTEGER":    {},
	"UBIGINT":     {},
	"HUGEINT":     {},
	"UHUGEINT":    {},
	"SERIAL":      {},
	"SMALLSERIAL": {},
	"BIGSERIAL":   {},
	"SERIAL2":     {},
	"SERIAL4":     {},
	"SERIAL8":     {},
	// Fixed-point and decimal families
	"DECIMAL":    {},
	"DEC":        {},
	"NUMERIC":    {},
	"NUMBER":     {},
	"FIXED":      {},
	"DECIMAL32":  {},
	"DECIMAL64":  {},
	"DECIMAL128": {},
	"DECIMAL256": {},
	"BIGNUMERIC": {},
	// Floating-point families
	"FLOAT":         {},
	"FLOAT4":        {},
	"FLOAT8":        {},
	"FLOAT32":       {},
	"FLOAT64":       {},
	"DOUBLE":        {},
	"REAL":          {},
	"BINARY_FLOAT":  {},
	"BINARY_DOUBLE": {},
	// Currency
	"MONEY":      {},
	"SMALLMONEY": {},
}

func resolveXLSXExportColumnTypes(options ExportFileOptions) map[string]string {
	if len(options.ColumnTypes) > 0 {
		return options.ColumnTypes
	}
	if len(options.InsertSQLColumnTypes) > 0 {
		return options.InsertSQLColumnTypes
	}
	return nil
}

// resolveXLSXTextColumnsFromTypes returns the subset of columns whose declared
// SQL type is known and non-numeric (for example VARCHAR, CHAR, TEXT, CLOB,
// JSON, DATE, TIMESTAMP, UUID). Unknown or empty types are left undecided so
// per-cell numeric validation still applies.
func resolveXLSXTextColumnsFromTypes(columns []string, columnTypes map[string]string) map[string]bool {
	if len(columns) == 0 || len(columnTypes) == 0 {
		return nil
	}
	lowerTypes := make(map[string]string, len(columnTypes))
	lowerKeys := make(map[string]string, len(columnTypes))
	for name, typeName := range columnTypes {
		key := strings.ToLower(strings.TrimSpace(name))
		trimmedType := strings.TrimSpace(typeName)
		if key == "" || trimmedType == "" {
			continue
		}
		prevType, exists := lowerTypes[key]
		if !exists {
			lowerTypes[key] = trimmedType
			lowerKeys[key] = name
			continue
		}
		// When case-insensitive keys collide, conservatively keep a non-numeric
		// declaration so text columns never regress into Excel numbers; break
		// remaining ties deterministically by original key order.
		prevNumeric := isXLSXNumericColumnType(prevType)
		currNumeric := isXLSXNumericColumnType(trimmedType)
		if (prevNumeric && !currNumeric) || (prevNumeric == currNumeric && name < lowerKeys[key]) {
			lowerTypes[key] = trimmedType
			lowerKeys[key] = name
		}
	}

	var result map[string]bool
	for _, column := range columns {
		typeName := strings.TrimSpace(columnTypes[column])
		if typeName == "" {
			typeName = lowerTypes[strings.ToLower(strings.TrimSpace(column))]
		}
		if typeName == "" || isXLSXNumericColumnType(typeName) {
			continue
		}
		if result == nil {
			result = make(map[string]bool)
		}
		result[column] = true
	}
	return result
}

// isXLSXNumericColumnType reports whether a SQL column type declaration or
// driver DatabaseTypeName represents a scalar numeric column.
func isXLSXNumericColumnType(typeName string) bool {
	normalized := unwrapXLSXTypeWrappers(strings.TrimSpace(typeName))
	if normalized == "" {
		return false
	}
	normalized = stripParenthesizedSegments(normalized)
	fields := strings.Fields(strings.ToUpper(normalized))
	if len(fields) == 0 {
		return false
	}
	filtered := make([]string, 0, len(fields))
	for _, token := range fields {
		switch token {
		case "UNSIGNED", "SIGNED", "ZEROFILL", "PRECISION", "IDENTITY":
			continue
		default:
			filtered = append(filtered, token)
		}
	}
	if len(filtered) != 1 {
		return false
	}
	_, ok := xlsxNumericSQLBaseTypes[filtered[0]]
	return ok
}

func unwrapXLSXTypeWrappers(typeName string) string {
	current := strings.TrimSpace(typeName)
	for {
		lower := strings.ToLower(current)
		unwrapped := false
		for _, prefix := range []string{"nullable(", "lowcardinality("} {
			if strings.HasPrefix(lower, prefix) && strings.HasSuffix(current, ")") {
				current = strings.TrimSpace(current[len(prefix) : len(current)-1])
				unwrapped = true
				break
			}
		}
		if !unwrapped {
			return current
		}
	}
}

func stripParenthesizedSegments(text string) string {
	if !strings.Contains(text, "(") {
		return text
	}
	var builder strings.Builder
	builder.Grow(len(text))
	depth := 0
	for i := 0; i < len(text); i++ {
		switch text[i] {
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		default:
			if depth == 0 {
				builder.WriteByte(text[i])
			}
		}
	}
	return builder.String()
}

// isXLSXShortNumericText reports whether a string cell value looks like a
// compact numeric/code literal (barcodes, leading-zero IDs, numeric strings,
// ISO dates). Only short values (<= 64 bytes) receive the explicit '@' text
// number format (numFmtId=49) because Microsoft Excel renders cells with '@'
// and more than 255 characters as '##########'.
func isXLSXShortNumericText(value string) bool {
	if value == "" || len(value) > maxXLSXShortNumericTextLen {
		return false
	}
	hasDigit := false
	for i := 0; i < len(value); i++ {
		ch := value[i]
		switch {
		case ch >= '0' && ch <= '9':
			hasDigit = true
		case ch == '.' || ch == '-' || ch == '+' || ch == 'e' || ch == 'E':
		default:
			return false
		}
	}
	return hasDigit
}
