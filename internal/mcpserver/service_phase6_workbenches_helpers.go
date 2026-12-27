package mcpserver

import (
	"fmt"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"
)

func buildHeterogeneousTableMapping(
	sourceDialect string,
	targetDialect string,
	tableName string,
	cols []connection.ColumnDefinition,
) ([]columnMappingItem, string, []string) {
	srcNorm := strings.ToLower(strings.TrimSpace(sourceDialect))
	tgtNorm := strings.ToLower(strings.TrimSpace(targetDialect))
	mappings := make([]columnMappingItem, 0, len(cols))
	ddlLines := make([]string, 0, len(cols)+1)
	var pkCols []string
	var warnings []string
	warnSeen := make(map[string]struct{})
	addWarn := func(msg string) {
		if _, ok := warnSeen[msg]; !ok && msg != "" {
			warnSeen[msg] = struct{}{}
			warnings = append(warnings, msg)
		}
	}

	for _, col := range cols {
		nullable := !strings.EqualFold(strings.TrimSpace(col.Nullable), "NO")
		keyUpper := strings.ToUpper(strings.TrimSpace(col.Key))
		isPK := keyUpper == "PRI" || keyUpper == "PK" || strings.Contains(keyUpper, "PRIMARY")
		if isPK {
			pkCols = append(pkCols, quoteTargetIdent(tgtNorm, col.Name))
			nullable = false
		}
		mappedType, note := mapColumnTypeCrossDialect(srcNorm, tgtNorm, col.Type)
		if note != "" {
			addWarn(fmt.Sprintf("列 %s (%s → %s): %s", col.Name, col.Type, mappedType, note))
		}
		mappings = append(mappings, columnMappingItem{
			ColumnName: col.Name,
			SourceType: col.Type,
			TargetType: mappedType,
			Nullable:   nullable,
			PrimaryKey: isPK,
			Note:       note,
		})
		nullClause := ""
		if !nullable && !strings.Contains(tgtNorm, "clickhouse") {
			nullClause = " NOT NULL"
		}
		ddlLines = append(ddlLines, fmt.Sprintf("  %s %s%s", quoteTargetIdent(tgtNorm, col.Name), mappedType, nullClause))
	}

	if len(pkCols) > 0 && !strings.Contains(tgtNorm, "clickhouse") {
		ddlLines = append(ddlLines, fmt.Sprintf("  PRIMARY KEY (%s)", strings.Join(pkCols, ", ")))
	}
	suffix := ";"
	if strings.Contains(tgtNorm, "clickhouse") {
		orderKey := "tuple()"
		if len(pkCols) > 0 {
			orderKey = "(" + strings.Join(pkCols, ", ") + ")"
		}
		suffix = fmt.Sprintf("\nENGINE = MergeTree()\nORDER BY %s;", orderKey)
	}
	ddl := fmt.Sprintf("CREATE TABLE %s (\n%s\n)%s", quoteTargetIdent(tgtNorm, tableName), strings.Join(ddlLines, ",\n"), suffix)
	return mappings, ddl, warnings
}

func mapColumnTypeCrossDialect(_, tgtNorm, rawType string) (targetType string, note string) {
	upper := strings.ToUpper(strings.TrimSpace(rawType))
	switch {
	case upper == "TINYINT(1)" || strings.HasPrefix(upper, "BOOL"):
		if strings.Contains(tgtNorm, "oracle") {
			return "NUMBER(1)", "布尔列在 Oracle 映射为 NUMBER(1)"
		}
		if strings.Contains(tgtNorm, "sqlserver") {
			return "BIT", ""
		}
		if strings.Contains(tgtNorm, "clickhouse") {
			return "Bool", ""
		}
		return "BOOLEAN", ""
	case strings.Contains(upper, "BIGINT"):
		if strings.Contains(tgtNorm, "oracle") {
			return "NUMBER(19)", ""
		}
		if strings.Contains(tgtNorm, "clickhouse") {
			return "Int64", ""
		}
		return "BIGINT", ""
	case strings.HasPrefix(upper, "INT") || strings.HasPrefix(upper, "INTEGER") || strings.HasPrefix(upper, "MEDIUMINT"):
		if strings.Contains(tgtNorm, "oracle") {
			return "NUMBER(10)", ""
		}
		if strings.Contains(tgtNorm, "clickhouse") {
			return "Int32", ""
		}
		return "INTEGER", ""
	case strings.HasPrefix(upper, "DECIMAL") || strings.HasPrefix(upper, "NUMERIC") || strings.HasPrefix(upper, "NUMBER"):
		spec := extractParenSpec(upper, "(18,4)")
		if strings.Contains(tgtNorm, "clickhouse") {
			return "Decimal" + spec, "请核对 ClickHouse Decimal 精度上限"
		}
		return "DECIMAL" + spec, ""
	case strings.Contains(upper, "JSON"):
		if strings.Contains(tgtNorm, "postgres") {
			return "JSONB", "建议在 PostgreSQL 使用 JSONB 以支持 GIN 索引"
		}
		if strings.Contains(tgtNorm, "clickhouse") || strings.Contains(tgtNorm, "oracle") || strings.Contains(tgtNorm, "sqlserver") {
			return "TEXT", "目标方言建议以字符串/CLOB 承载异构 JSON 并校验序列化格式"
		}
		return "JSON", ""
	case strings.Contains(upper, "DATETIME") || strings.Contains(upper, "TIMESTAMP"):
		if strings.Contains(tgtNorm, "postgres") {
			return "TIMESTAMPTZ", "注意确认源库时区偏移，避免 UTC 与本地时间混用"
		}
		if strings.Contains(tgtNorm, "clickhouse") {
			return "DateTime64(3)", ""
		}
		if strings.Contains(tgtNorm, "sqlserver") {
			return "DATETIME2", ""
		}
		return "TIMESTAMP", ""
	case strings.Contains(upper, "TEXT") || strings.Contains(upper, "CLOB"):
		if strings.Contains(tgtNorm, "oracle") {
			return "CLOB", ""
		}
		if strings.Contains(tgtNorm, "sqlserver") {
			return "NVARCHAR(MAX)", ""
		}
		if strings.Contains(tgtNorm, "clickhouse") {
			return "String", ""
		}
		return "TEXT", ""
	case strings.Contains(upper, "BLOB") || strings.Contains(upper, "BYTEA") || strings.Contains(upper, "BINARY"):
		if strings.Contains(tgtNorm, "postgres") {
			return "BYTEA", ""
		}
		if strings.Contains(tgtNorm, "sqlserver") {
			return "VARBINARY(MAX)", ""
		}
		return "BLOB", ""
	case strings.HasPrefix(upper, "VARCHAR") || strings.HasPrefix(upper, "NVARCHAR") || strings.HasPrefix(upper, "CHAR"):
		spec := extractParenSpec(upper, "(255)")
		if strings.Contains(tgtNorm, "clickhouse") {
			return "String", ""
		}
		if strings.Contains(tgtNorm, "oracle") {
			return "VARCHAR2" + spec, "注意 Oracle VARCHAR2 字节与字符长度语义差异"
		}
		return "VARCHAR" + spec, ""
	default:
		if strings.Contains(tgtNorm, "clickhouse") {
			return "String", "未知源类型已安全兜底为 String"
		}
		return "TEXT", "未知源类型已安全兜底为 TEXT，迁移前请人工复核"
	}
}

func extractParenSpec(upperType, fallback string) string {
	l := strings.IndexByte(upperType, '(')
	r := strings.LastIndexByte(upperType, ')')
	if l >= 0 && r > l {
		return upperType[l : r+1]
	}
	return fallback
}

func quoteTargetIdent(tgtNorm, ident string) string {
	clean := strings.Trim(ident, "`\"[]")
	switch {
	case strings.Contains(tgtNorm, "mysql") || strings.Contains(tgtNorm, "mariadb") || strings.Contains(tgtNorm, "clickhouse") || strings.Contains(tgtNorm, "doris"):
		return "`" + clean + "`"
	case strings.Contains(tgtNorm, "sqlserver") || strings.Contains(tgtNorm, "mssql"):
		return "[" + clean + "]"
	default:
		return `"` + clean + `"`
	}
}

func computeERDomainClusters(snap connection.ErDiagramDatabaseSnapshot) ([]erBusinessDomain, []string, []string) {
	degree := make(map[string]int, len(snap.Tables))
	domainBuckets := make(map[string][]string)

	for _, tbl := range snap.Tables {
		name := strings.TrimSpace(tbl.TableName)
		if name == "" {
			continue
		}
		degree[name] = 0
		domainKey := inferTableBusinessDomainPrefix(name)
		domainBuckets[domainKey] = append(domainBuckets[domainKey], name)
	}
	for _, tbl := range snap.Tables {
		src := strings.TrimSpace(tbl.TableName)
		for _, fk := range tbl.ForeignKeys {
			ref := strings.TrimSpace(fk.RefTableName)
			if src != "" && ref != "" && src != ref {
				degree[src]++
				degree[ref]++
			}
		}
	}

	domains := make([]erBusinessDomain, 0, len(domainBuckets))
	for key, tables := range domainBuckets {
		sort.Strings(tables)
		bestHub := ""
		bestDeg := -1
		for _, t := range tables {
			if degree[t] > bestDeg {
				bestDeg = degree[t]
				bestHub = t
			}
		}
		if bestDeg <= 0 {
			bestHub = ""
		}
		domains = append(domains, erBusinessDomain{
			DomainKey:  key,
			Tables:     tables,
			TableCount: len(tables),
			HubTable:   bestHub,
		})
	}
	sort.Slice(domains, func(i, j int) bool {
		if domains[i].TableCount != domains[j].TableCount {
			return domains[i].TableCount > domains[j].TableCount
		}
		return domains[i].DomainKey < domains[j].DomainKey
	})

	type hubPair struct {
		name string
		deg  int
	}
	var pairs []hubPair
	var isolated []string
	for name, deg := range degree {
		if deg == 0 {
			isolated = append(isolated, name)
		} else {
			pairs = append(pairs, hubPair{name: name, deg: deg})
		}
	}
	sort.Strings(isolated)
	sort.Slice(pairs, func(i, j int) bool {
		if pairs[i].deg != pairs[j].deg {
			return pairs[i].deg > pairs[j].deg
		}
		return pairs[i].name < pairs[j].name
	})
	limit := 8
	if len(pairs) < limit {
		limit = len(pairs)
	}
	hubs := make([]string, 0, limit)
	for i := 0; i < limit; i++ {
		hubs = append(hubs, pairs[i].name)
	}
	return domains, hubs, isolated
}

func inferTableBusinessDomainPrefix(tableName string) string {
	lower := strings.ToLower(strings.TrimSpace(tableName))
	for _, noise := range []string{"t_", "tb_", "tbl_", "sys_t_", "app_"} {
		if strings.HasPrefix(lower, noise) && len(lower) > len(noise) {
			lower = strings.TrimPrefix(lower, noise)
			break
		}
	}
	parts := strings.Split(lower, "_")
	if len(parts) >= 2 && parts[0] != "" {
		return parts[0]
	}
	return "core"
}

func summarizeNonSQLEntries(family string, nsCount int, entries []string) ([]prefixBucket, []string) {
	counts := make(map[string]int)
	sensitiveKeyMatches := 0
	for _, entry := range entries {
		prefix := extractEntryPrefix(entry)
		counts[prefix]++
		lower := strings.ToLower(entry)
		if strings.Contains(lower, "secret") || strings.Contains(lower, "password") || strings.Contains(lower, "token") || strings.Contains(lower, "apikey") {
			sensitiveKeyMatches++
		}
	}
	buckets := make([]prefixBucket, 0, len(counts))
	for k, c := range counts {
		buckets = append(buckets, prefixBucket{Prefix: k, Count: c})
	}
	sort.Slice(buckets, func(i, j int) bool {
		if buckets[i].Count != buckets[j].Count {
			return buckets[i].Count > buckets[j].Count
		}
		return buckets[i].Prefix < buckets[j].Prefix
	})
	if len(buckets) > 8 {
		buckets = buckets[:8]
	}

	var findings []string
	findings = append(findings, fmt.Sprintf("检测到 %d 个命名空间/逻辑分区，当前采样 %d 个键或主题条目", nsCount, len(entries)))
	if len(buckets) > 0 && len(entries) >= 5 && buckets[0].Count*100/len(entries) >= 60 {
		findings = append(findings, fmt.Sprintf("热点前缀聚集：前缀 %q 占当前采样条目的 %d%%，请关注大命名空间倾斜与过期策略", buckets[0].Prefix, buckets[0].Count*100/len(entries)))
	}
	if sensitiveKeyMatches > 0 {
		findings = append(findings, fmt.Sprintf("发现 %d 个包含 password/secret/token 命名的条目键（未读取明文正文），建议核查配置加密与访问控制", sensitiveKeyMatches))
	}
	if family == "mq" && len(entries) == 0 {
		findings = append(findings, "当前消息队列未枚举到主题或队列，请确认 Broker 权限或过滤模式")
	}
	return buckets, findings
}

func extractEntryPrefix(entry string) string {
	for _, sep := range []string{":", ".", "-", "/", "_"} {
		if idx := strings.Index(entry, sep); idx > 0 {
			return entry[:idx]
		}
	}
	return entry
}
