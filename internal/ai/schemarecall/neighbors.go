package schemarecall

import (
	"fmt"
	"strings"
)

// expandOneHopNeighbors discovers up to maxNeighbors non-deprecated 1-hop join
// neighbors connected to the top recalled tables via physical foreign keys,
// semantic-layer implicit joins, or conventional <entity>_id / <entity>_uid naming.
func expandOneHopNeighbors(
	allDocs []TableDoc,
	docByLower map[string]TableDoc,
	seeds []RecalledTable,
	selectedSet map[string]struct{},
	explicitEdges []ForeignKeyEdge,
	maxNeighbors int,
) []RecalledTable {
	edges := buildCombinedJoinEdges(allDocs, docByLower, explicitEdges)
	if len(edges) == 0 {
		return nil
	}

	adj := make(map[string][]ForeignKeyEdge)
	for _, edge := range edges {
		fromLow := strings.ToLower(edge.FromTable)
		toLow := strings.ToLower(edge.ToTable)
		adj[fromLow] = append(adj[fromLow], edge)
		adj[toLow] = append(adj[toLow], ForeignKeyEdge{
			FromTable:  edge.ToTable,
			FromColumn: edge.ToColumn,
			ToTable:    edge.FromTable,
			ToColumn:   edge.FromColumn,
			Source:     edge.Source,
		})
	}

	var neighbors []RecalledTable
	for _, seed := range seeds {
		seedLow := strings.ToLower(seed.Name)
		for _, edge := range adj[seedLow] {
			targetLow := strings.ToLower(edge.ToTable)
			if _, already := selectedSet[targetLow]; already {
				continue
			}
			targetDoc, ok := docByLower[targetLow]
			if !ok || targetDoc.Deprecated {
				continue
			}
			selectedSet[targetLow] = struct{}{}
			neighbors = append(neighbors, RecalledTable{
				Name:    targetDoc.Name,
				Comment: targetDoc.Comment,
				Score:   seed.Score * 0.45,
				Reason:  "fk_neighbor",
				ViaEdge: fmt.Sprintf("%s.%s -> %s.%s", edge.FromTable, edge.FromColumn, edge.ToTable, edge.ToColumn),
			})
			if len(neighbors) >= maxNeighbors {
				return neighbors
			}
		}
	}
	return neighbors
}

func buildCombinedJoinEdges(
	allDocs []TableDoc,
	docByLower map[string]TableDoc,
	explicitEdges []ForeignKeyEdge,
) []ForeignKeyEdge {
	var out []ForeignKeyEdge
	seen := make(map[string]struct{})
	addEdge := func(e ForeignKeyEdge) {
		if strings.EqualFold(e.FromTable, e.ToTable) || e.FromTable == "" || e.ToTable == "" {
			return
		}
		key := strings.ToLower(e.FromTable + "." + e.FromColumn + "->" + e.ToTable + "." + e.ToColumn)
		rev := strings.ToLower(e.ToTable + "." + e.ToColumn + "->" + e.FromTable + "." + e.FromColumn)
		if _, ok := seen[key]; ok {
			return
		}
		if _, ok := seen[rev]; ok {
			return
		}
		seen[key] = struct{}{}
		out = append(out, e)
	}

	for _, e := range explicitEdges {
		addEdge(e)
	}

	// Build stem -> primary table lookup for naming-convention FK inference
	// (e.g. "order" -> "t_orders" or "orders"; "user" -> "users").
	stemToTable := make(map[string]TableDoc, len(allDocs)*2)
	for _, doc := range allDocs {
		if doc.Deprecated {
			continue
		}
		stem := canonicalEntityStem(doc.Name)
		if stem == "" {
			continue
		}
		if existing, exists := stemToTable[stem]; !exists || len(doc.Name) < len(existing.Name) {
			stemToTable[stem] = doc
		}
	}

	for _, doc := range allDocs {
		if doc.Deprecated {
			continue
		}
		for _, col := range doc.Columns {
			if col.PrimaryKey {
				continue
			}
			refStem, suffix := parseForeignKeyColumnStem(col.Name)
			if refStem == "" {
				continue
			}
			target, ok := resolveInferredTargetTable(refStem, stemToTable)
			if !ok || strings.EqualFold(target.Name, doc.Name) {
				continue
			}
			targetCol := resolvePrimaryJoinColumn(target, refStem, suffix)
			addEdge(ForeignKeyEdge{
				FromTable:  doc.Name,
				FromColumn: col.Name,
				ToTable:    target.Name,
				ToColumn:   targetCol,
				Source:     "inferred",
			})
		}
	}
	_ = docByLower
	return out
}

var fkRoleToEntityStem = map[string]string{
	"buyer":    "user",
	"seller":   "user",
	"owner":    "user",
	"creator":  "user",
	"updater":  "user",
	"operator": "user",
	"author":   "user",
	"member":   "user",
	"assignee": "user",
	"reviewer": "user",
}

func resolveInferredTargetTable(refStem string, stemToTable map[string]TableDoc) (TableDoc, bool) {
	if target, ok := stemToTable[refStem]; ok {
		return target, true
	}
	if expanded, hasSyn := dbAbbrevSynonyms[refStem]; hasSyn {
		if target, ok := stemToTable[expanded]; ok {
			return target, true
		}
	}
	if idx := strings.LastIndexByte(refStem, '_'); idx > 0 && idx+1 < len(refStem) {
		tail := refStem[idx+1:]
		if target, ok := stemToTable[tail]; ok {
			return target, true
		}
		if expanded, hasSyn := dbAbbrevSynonyms[tail]; hasSyn {
			if target, ok := stemToTable[expanded]; ok {
				return target, true
			}
		}
	}
	if roleEntity, ok := fkRoleToEntityStem[refStem]; ok {
		if target, exists := stemToTable[roleEntity]; exists {
			return target, true
		}
	}
	return TableDoc{}, false
}

func canonicalEntityStem(tableName string) string {
	low := strings.ToLower(strings.TrimSpace(tableName))
	for _, prefix := range []string{"t_", "tb_", "tbl_", "sys_", "biz_"} {
		if strings.HasPrefix(low, prefix) && len(low) > len(prefix)+1 {
			low = strings.TrimPrefix(low, prefix)
			break
		}
	}
	if strings.HasSuffix(low, "ies") && len(low) > 4 {
		return strings.TrimSuffix(low, "ies") + "y"
	}
	if strings.HasSuffix(low, "ses") && len(low) > 4 {
		return strings.TrimSuffix(low, "es")
	}
	if strings.HasSuffix(low, "s") && !strings.HasSuffix(low, "ss") && len(low) > 3 {
		return strings.TrimSuffix(low, "s")
	}
	return low
}

func parseForeignKeyColumnStem(colName string) (stem string, suffix string) {
	low := strings.ToLower(strings.TrimSpace(colName))
	for _, suf := range []string{"_id", "_uid", "_code", "_no"} {
		if strings.HasSuffix(low, suf) && len(low) > len(suf)+1 {
			return strings.TrimSuffix(low, suf), strings.TrimPrefix(suf, "_")
		}
	}
	return "", ""
}

func resolvePrimaryJoinColumn(target TableDoc, stem string, suffix string) string {
	for _, col := range target.Columns {
		if col.PrimaryKey {
			return col.Name
		}
	}
	candidate := stem + "_" + suffix
	for _, col := range target.Columns {
		if strings.EqualFold(col.Name, candidate) || strings.EqualFold(col.Name, suffix) {
			return col.Name
		}
	}
	return "id"
}
