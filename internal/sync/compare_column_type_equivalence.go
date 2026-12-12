package sync

import (
	"regexp"
	"strings"
)

// 跨方言列类型等价判定。
//
// 同一驱动可能因为兼容模式不同而给出两套类型拼写：典型例子是人大金仓
// MySQL 兼容版（int / varchar(255) / datetime / longtext）同步到金仓 PG 内核
// （integer / character varying(255) / timestamp without time zone / text）。
// 两者归一后是同一个数据库类型，按字面比较会把每一列都判成「类型差异」，
// 预检直接阻断同步。这里把常见拼写归一到同一个「值域」标识，只在字面不同
// 且至少一侧是明显方言拼写时才启用等价判断，避免掩盖同引擎内的真实差异
// （例如 MySQL 的 datetime 与 timestamp、int 与 bigint 仍然会报告）。

var columnTypePrecisionPattern = regexp.MustCompile(`^([a-z ]+?)\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)(.*)$`)

func distinctPGColumnTypeSpelling(value string) bool {
	text := strings.ToLower(strings.TrimSpace(value))
	base := text
	if match := columnTypePrecisionPattern.FindStringSubmatch(text); match != nil {
		base = strings.TrimSpace(match[1])
	}
	switch base {
	case "character varying", "character", "bpchar",
		"timestamp without time zone", "timestamp with time zone",
		"time without time zone", "time with time zone",
		"numeric", "bytea", "double precision", "real",
		"int2", "int4", "int8", "integer", "boolean", "text":
		return true
	default:
		return false
	}
}

// canonicalColumnTypeFamily 把列类型收敛为「值域标识」，保留长度/精度后缀。
// 无法识别的拼写原样返回，保证只处理已知等价关系。
func canonicalColumnTypeFamily(value string) string {
	text := strings.ToLower(strings.TrimSpace(value))
	text = strings.Join(strings.Fields(text), " ")

	base := text
	args := ""
	rest := ""
	if match := columnTypePrecisionPattern.FindStringSubmatch(text); match != nil {
		base = strings.TrimSpace(match[1])
		if match[3] != "" {
			args = match[2] + "," + match[3]
		} else {
			args = match[2]
		}
		rest = strings.TrimSpace(match[4])
	}

	family := ""
	switch base {
	case "int", "integer", "int4", "mediumint", "serial", "serial4":
		family = "int"
	case "bigint", "int8", "bigserial", "serial8":
		family = "bigint"
	case "smallint", "int2", "smallserial", "serial2", "tinyint":
		family = "smallint"
	case "numeric", "decimal", "dec", "number":
		family = "numeric"
	case "varchar", "character varying", "nvarchar", "varchar2", "nvarchar2", "character":
		// character 无长度时等价 char(1)，有长度时与 char 族一致；varchar 无长度
		// 时两个引擎各有默认值差异，保留无参形态交给字面比较。
		if base == "character" {
			family = "char"
		} else {
			family = "varchar"
		}
	case "char", "bpchar", "nchar":
		family = "char"
	case "text", "tinytext", "mediumtext", "longtext", "clob":
		family = "text"
	case "blob", "tinyblob", "mediumblob", "longblob", "bytea", "binary varying", "varbinary", "binary":
		family = "binary"
	case "datetime", "timestamp", "timestamp without time zone", "datetime2", "smalldatetime":
		family = "datetime"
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
	case "boolean", "bool", "bit":
		family = "boolean"
	case "year":
		family = "year"
	case "json":
		family = "json"
	case "jsonb":
		family = "jsonb"
	case "uuid":
		family = "uuid"
	default:
		return text
	}

	// 无长度声明的 varchar/char 不做参数等价：各引擎默认长度不同。
	if (family == "varchar" || family == "char") && args == "" {
		return text
	}
	if family == "boolean" || family == "date" || family == "datetime" || family == "timestamptz" ||
		family == "time" || family == "timetz" {
		// 时间/布尔族的圆括号是精度而不是容量，忽略精度差异（timestamp(6) vs timestamp）。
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

// crossDialectColumnTypeEquivalent 判断两个「字面不同」的同引擎类型拼写是否为
// 已知的跨方言等价（如 int / integer、varchar(64) / character varying(64)）。
//
// 只有当恰有一侧是明显的 PG 内核拼写时才启用：这覆盖「金仓 MySQL 兼容版 /
// MySQL → 金仓 PG 内核」的全部场景，又不会把同引擎内的真实差异
// （MySQL datetime vs timestamp、int vs bigint、char vs varchar）误判为等价。
func crossDialectColumnTypeEquivalent(left, right string) bool {
	if strings.EqualFold(strings.TrimSpace(left), strings.TrimSpace(right)) {
		return true
	}
	leftPG := distinctPGColumnTypeSpelling(left)
	rightPG := distinctPGColumnTypeSpelling(right)
	if leftPG == rightPG {
		// 两侧同为 PG 拼写或都不是 PG 拼写：维持既有字面比较。
		return false
	}
	leftFamily := canonicalColumnTypeFamily(left)
	rightFamily := canonicalColumnTypeFamily(right)
	if leftFamily == rightFamily {
		return true
	}
	// 目标是无长度上限的 text：源的 varchar(n)/char(n) 写入不会截断，
	// 不属于需要阻断的类型差异（反向 text → varchar(n) 仍然报告容量风险）。
	if rightFamily == "text" &&
		(strings.HasPrefix(leftFamily, "varchar") || strings.HasPrefix(leftFamily, "char(")) {
		return true
	}
	return false
}
