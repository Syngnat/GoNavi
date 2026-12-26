package aiservice

import (
	"errors"
	"strings"

	"GoNavi-Wails/internal/ai/schemarecall"
	"GoNavi-Wails/internal/ai/semantics"
)

// SchemaRecallRequest describes a local FTS5 / 1-hop FK table recall request.
type SchemaRecallRequest struct {
	ConnectionID     string                        `json:"connectionId,omitempty"`
	Query            string                        `json:"query"`
	TopK             int                           `json:"topK,omitempty"`
	MaxNeighbors     int                           `json:"maxNeighbors,omitempty"`
	Tables           []schemarecall.TableDoc       `json:"tables"`
	ForeignKeys      []schemarecall.ForeignKeyEdge `json:"foreignKeys,omitempty"`
	DeprecatedTables []string                      `json:"deprecatedTables,omitempty"`
}

// AIRecallDatabaseSchema ranks relevant tables for a natural-language question
// using SQLite FTS5 + 1-hop FK/implicit-join neighbor expansion, enriched by the
// connection's semantic layer and Code-to-DB entity comments.
func (s *Service) AIRecallDatabaseSchema(request SchemaRecallRequest) (schemarecall.RecallResult, error) {
	if s == nil {
		return schemarecall.RecallResult{}, errors.New("AI Service is nil")
	}
	tables := append([]schemarecall.TableDoc(nil), request.Tables...)
	fks := append([]schemarecall.ForeignKeyEdge(nil), request.ForeignKeys...)
	deprecated := append([]string(nil), request.DeprecatedTables...)

	if connID := strings.TrimSpace(request.ConnectionID); connID != "" {
		if catalog, err := s.semanticsStore().Load(connID); err == nil && !catalog.IsEmpty() {
			deprecated = append(deprecated, catalog.DeprecatedTables...)
			for _, j := range catalog.ImplicitJoins {
				if j.FromTable != "" && j.ToTable != "" {
					fks = append(fks, schemarecall.ForeignKeyEdge{
						FromTable:  j.FromTable,
						FromColumn: j.FromColumn,
						ToTable:    j.ToTable,
						ToColumn:   j.ToColumn,
						Source:     "semantic",
					})
				}
			}
			tables = enrichTablesWithCodeSemantics(tables, catalog.CodeEntities)
		}
	}

	return schemarecall.RecallTables(s.agentLifecycleContext(), tables, schemarecall.RecallOptions{
		Query:            request.Query,
		TopK:             request.TopK,
		MaxNeighbors:     request.MaxNeighbors,
		DeprecatedTables: deprecated,
		ForeignKeys:      fks,
	})
}

func enrichTablesWithCodeSemantics(tables []schemarecall.TableDoc, entities []semantics.CodeEntityHint) []schemarecall.TableDoc {
	if len(tables) == 0 || len(entities) == 0 {
		return tables
	}
	byTable := make(map[string]semantics.CodeEntityHint, len(entities))
	for _, ent := range entities {
		low := strings.ToLower(strings.TrimSpace(ent.TableName))
		if low != "" {
			byTable[low] = ent
		}
	}
	for i := range tables {
		ent, ok := byTable[strings.ToLower(strings.TrimSpace(tables[i].Name))]
		if !ok {
			continue
		}
		if strings.TrimSpace(tables[i].Comment) == "" && ent.Comment != "" {
			tables[i].Comment = ent.Comment
		}
		if len(ent.Columns) == 0 || len(tables[i].Columns) == 0 {
			continue
		}
		cols := append([]schemarecall.ColumnDoc(nil), tables[i].Columns...)
		for cIdx := range cols {
			if strings.TrimSpace(cols[cIdx].Comment) == "" {
				if desc := strings.TrimSpace(ent.Columns[cols[cIdx].Name]); desc != "" {
					cols[cIdx].Comment = desc
				}
			}
		}
		tables[i].Columns = cols
	}
	return tables
}
