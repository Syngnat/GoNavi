package sync

import (
	"regexp"
	"strings"
)

// 跨方言列类型等价判定。
//
// 同一驱动可能因为兼容模式不同而给出两套类型拼写：典型例子是人大金仓
// MySQL 兼容版（int / varchar(255) / datetime / longtext / blob）同步到金仓
// PG 内核（integer / character varying(255) / timestamp without time zone /
// text / bytea）。
//
// 为避免把同引擎内的真实差异或容量缩水（例如 MySQL 的 longtext → text、
// varchar(20000) → text、integer → mediumint、int2 → tinyint、bit(8) → boolean）
// 静默吞掉，规则必须遵守三条底线：
//  1. 绝不把不同位宽的整数或定长位串并入同一等价族（tinyint / mediumint / bit(n>1) 独立）；
//  2. 无上限的 TEXT/BYTEA 放宽只在「目标属于 PG 内核家族」且单向无损时生效；
//  3. 同引擎 MySQL → MySQL 绝不跳过 compare_column_capacity.go 的容量缩水检查。

var columnTypePrecisionPattern = regexp.MustCompile(`^([a-z ]+?)\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)(.*)$`)

func isPGFamilyMigrationEngine(dbType string) bool {
	switch normalizeMigrationDBType(dbType) {
	case "postgres", "kingbase", "highgo", "vastbase", "opengauss", "gaussdb", "cockroachdb", "timescaledb":
		return true
	default:
		return false
	}
}

// strictPGColumnTypeSpelling 仅匹配真正属于 PG 内核拼写的类型名，
// 故意排除 text / integer / boolean / numeric 等在 MySQL 内同样是合法关键字的名称。
func strictPGColumnTypeSpelling(value string) bool {
	base, _, _ := parseColumnTypeParts(value)
	switch base {
	case "character varying", "bpchar",
		"timestamp without time zone", "timestamp with time zone",
		"time without time zone", "time with time zone",
		"bytea", "int2", "int4", "int8",
		"float4", "float8", "serial2", "serial4", "serial8",
		"bigserial", "smallserial":
		return true
	default:
		return false
	}
}

func parseColumnTypeParts(value string) (base string, args string, rest string) {
	text := strings.ToLower(strings.TrimSpace(value))
	text = strings.Join(strings.Fields(text), " ")
	base = text
	if match := columnTypePrecisionPattern.FindStringSubmatch(text); match != nil {
		base = strings.TrimSpace(match[1])
		if match[3] != "" {
			args = match[2] + "," + match[3]
		} else {
			args = match[2]
		}
		rest = strings.TrimSpace(match[4])
	}
	return base, args, rest
}

// canonicalExactColumnType 把「严格同位宽、同语义」的不同拼写归一到同一标识，
// 保留长度、精度与 unsigned 修饰，绝不合并不同容量等级的类型。
func canonicalExactColumnType(value string) string {
	base, args, rest := parseColumnTypeParts(value)
	text := strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(value))), " ")

	family := ""
	switch base {
	case "tinyint":
		family = "tinyint"
	case "smallint", "int2", "smallserial", "serial2":
		family = "smallint"
	case "mediumint":
		family = "mediumint"
	case "int", "integer", "int4", "serial", "serial4":
		family = "int"
	case "bigint", "int8", "bigserial", "serial8":
		family = "bigint"
	case "numeric", "decimal", "dec", "number":
		family = "numeric"
	case "varchar", "character varying", "nvarchar", "varchar2", "nvarchar2":
		family = "varchar"
	case "char", "character", "bpchar", "nchar":
		family = "char"
	case "datetime", "timestamp without time zone", "datetime2", "smalldatetime":
		family = "datetime"
	case "timestamp":
		family = "timestamp"
	case "timestamptz", "timestamp with time zone", "datetimeoffset", "timestamp tz":
		family = "timestamptz"
	case "date":
		family = "date"
	case "time", "time without time zone":
		family = "time"
	case "timetz", "time with time zone":
		family = "timetz"
	case "double", "double precision", "float8":
		family = "double"
	case "float", "real", "float4":
		family = "float"
	case "boolean", "bool":
		family = "boolean"
	case "bit":
		if args == "" || args == "1" {
			return "bit(1)"
		}
		return "bit(" + args + ")"
	case "text", "tinytext", "mediumtext", "longtext", "clob",
		"blob", "tinyblob", "mediumblob", "longblob", "bytea",
		"varbinary", "binary", "binary varying",
		"year", "json", "jsonb", "uuid":
		family = base
	default:
		return text
	}

	// 无长度声明的 varchar/char 不做参数等价：各引擎默认长度不同。
	if (family == "varchar" || family == "char") && args == "" {
		return text
	}
	if family == "boolean" || family == "date" || family == "datetime" ||
		family == "timestamp" || family == "timestamptz" ||
		family == "time" || family == "timetz" {
		return family
	}
	suffix := ""
	if strings.Contains(rest, "unsigned") {
		suffix = " unsigned"
	}
	if args != "" {
		return family + "(" + args + ")" + suffix
	}
	return family + suffix
}

func isSourceLosslessForPGText(sourceBase string) bool {
	switch sourceBase {
	case "tinytext", "text", "mediumtext", "longtext", "clob",
		"varchar", "character varying", "nvarchar", "varchar2", "nvarchar2",
		"char", "character", "bpchar", "nchar":
		return true
	default:
		return false
	}
}

func isSourceLosslessForPGBytea(sourceBase string) bool {
	switch sourceBase {
	case "blob", "tinyblob", "mediumblob", "longblob", "varbinary", "binary", "binary varying":
		return true
	default:
		return false
	}
}

// crossDialectColumnTypeEquivalentForEngines 判断字面不同的列类型在给定源/目标引擎下
// 是否属于无损的跨方言拼写等价。
func crossDialectColumnTypeEquivalentForEngines(left, right, sourceEngine, targetEngine string) bool {
	if strings.EqualFold(strings.TrimSpace(left), strings.TrimSpace(right)) {
		return true
	}
	leftBase, _, _ := parseColumnTypeParts(left)
	rightBase, _, _ := parseColumnTypeParts(right)

	leftCanonical := canonicalExactColumnType(left)
	rightCanonical := canonicalExactColumnType(right)
	if leftCanonical == rightCanonical {
		// 严格同位宽的同义拼写（int/integer、varchar(n)/character varying(n)、
		// decimal(p,s)/numeric(p,s)、datetime/timestamp without time zone 等）。
		return true
	}

	// PG 内核（含金仓 PG 模式）的 text / bytea 在引擎内无 64 KiB 截断上限，
	// 允许 MySQL 兼容版的大文本/字符列与二进制列单向无损映射；
	// 同引擎 MySQL → MySQL 绝不进入此分支，避免吞掉 longtext → text 容量缩水告警。
	targetIsPGFamily := isPGFamilyMigrationEngine(targetEngine)
	if targetIsPGFamily {
		if rightBase == "text" && isSourceLosslessForPGText(leftBase) {
			return true
		}
		if rightBase == "bytea" && isSourceLosslessForPGBytea(leftBase) {
			return true
		}
		// PG 内核中 timestamp 等价于 timestamp without time zone，与 MySQL datetime 一致。
		if (leftBase == "datetime" && rightBase == "timestamp") ||
			(leftBase == "timestamp" && rightBase == "timestamp without time zone") ||
			(leftBase == "timestamp without time zone" && rightBase == "timestamp") {
			return true
		}
	}

	// 兼容未传入引擎名的纯拼写判定（至少一侧是明确 PG 专有拼写时才允许 bytea 映射）。
	if strings.TrimSpace(sourceEngine) == "" && strings.TrimSpace(targetEngine) == "" {
		if rightBase == "bytea" && isSourceLosslessForPGBytea(leftBase) {
			return true
		}
		if strictPGColumnTypeSpelling(left) != strictPGColumnTypeSpelling(right) && leftCanonical == rightCanonical {
			return true
		}
	}
	return false
}

// crossDialectColumnTypeEquivalent 保留无引擎参数包装，仅按保守的跨方言规则判定。
func crossDialectColumnTypeEquivalent(left, right string) bool {
	return crossDialectColumnTypeEquivalentForEngines(left, right, "", "")
}
