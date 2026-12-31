// Package sqllsp provides GoNavi's embedded multi-dialect SQL Language Service.
// It performs UTF-16-accurate lexical scanning, interactive multi-statement
// splitting, hierarchical lexical scope resolution (statements, CTEs, derived
// tables, subqueries), hybrid AST/clause syntax validation, metadata-aware
// semantic diagnostics with quick fixes, scoped completion, go-to-definition,
// hover, and statement-scoped symbol rename across all GoNavi SQL dialects.
package sqllsp

// Severity aligns with LSP DiagnosticSeverity and Monaco MarkerSeverity.
type Severity int

const (
	// SeverityError marks a syntax error or definite semantic mistake.
	SeverityError Severity = 8
	// SeverityWarning marks a likely mistake or risky statement (e.g. UPDATE without WHERE).
	SeverityWarning Severity = 4
	// SeverityInfo marks informational hints.
	SeverityInfo Severity = 2
	// SeverityHint marks subtle refactoring or style hints.
	SeverityHint Severity = 1
)

// Position is a 1-based line and UTF-16 column coordinate matching Monaco.
type Position struct {
	Line   int `json:"line"`
	Column int `json:"column"`
}

// Range is an inclusive-start, exclusive-end 1-based UTF-16 range matching Monaco.
type Range struct {
	StartLine   int `json:"startLine"`
	StartColumn int `json:"startColumn"`
	EndLine     int `json:"endLine"`
	EndColumn   int `json:"endColumn"`
}

// TextEdit describes a replacement edit for quick fixes and symbol rename.
type TextEdit struct {
	Range   Range  `json:"range"`
	NewText string `json:"newText"`
}

// QuickFix describes a one-click Monaco CodeAction bound to a diagnostic.
type QuickFix struct {
	Title     string            `json:"title"`
	TitleCode string            `json:"titleCode,omitempty"`
	Params    map[string]string `json:"params,omitempty"`
	Edits     []TextEdit        `json:"edits"`
}

// Diagnostic represents one syntax or semantic issue reported to Monaco.
type Diagnostic struct {
	Range      Range             `json:"range"`
	Severity   Severity          `json:"severity"`
	Code       string            `json:"code"`
	Source     string            `json:"source"`
	Message    string            `json:"message"`
	Params     map[string]string `json:"params,omitempty"`
	QuickFixes []QuickFix        `json:"quickFixes,omitempty"`
}

// CatalogColumn describes a single table or view column in the metadata snapshot.
type CatalogColumn struct {
	Name    string `json:"name"`
	Type    string `json:"type,omitempty"`
	Comment string `json:"comment,omitempty"`
	Key     string `json:"key,omitempty"`
}

// CatalogTable describes a table, view, materialized view, or synonym in metadata.
type CatalogTable struct {
	Database string          `json:"database,omitempty"`
	Schema   string          `json:"schema,omitempty"`
	Name     string          `json:"name"`
	Kind     string          `json:"kind,omitempty"` // table | view | materialized_view | synonym
	Comment  string          `json:"comment,omitempty"`
	Columns  []CatalogColumn `json:"columns,omitempty"`
	// ColumnsLoaded is true only when the full column list for this table is known.
	ColumnsLoaded bool `json:"columnsLoaded,omitempty"`
}

// CatalogSnapshot carries bounded metadata from GoNavi's cache so analysis
// never opens extra database connections.
type CatalogSnapshot struct {
	CurrentDatabase string         `json:"currentDatabase,omitempty"`
	CurrentSchema   string         `json:"currentSchema,omitempty"`
	VisibleDBs      []string       `json:"visibleDbs,omitempty"`
	TablesLoaded    bool           `json:"tablesLoaded,omitempty"`
	Tables          []CatalogTable `json:"tables,omitempty"`
}

// AnalyzeRequest is the input payload for full-document or windowed SQL diagnostics.
type AnalyzeRequest struct {
	SQL               string          `json:"sql"`
	Dialect           string          `json:"dialect"`
	Driver            string          `json:"driver,omitempty"`
	OceanBaseProtocol string          `json:"oceanBaseProtocol,omitempty"`
	Catalog           CatalogSnapshot `json:"catalog,omitempty"`
}

// StatementSummary exposes split statement boundaries and aliases for tooling/tests.
type StatementSummary struct {
	Index   int      `json:"index"`
	Range   Range    `json:"range"`
	Aliases []string `json:"aliases,omitempty"`
}

// AnalyzeResponse is returned by SQLAnalyze.
type AnalyzeResponse struct {
	Dialect     string             `json:"dialect"`
	Family      DialectFamily      `json:"family"`
	Supported   bool               `json:"supported"`
	Truncated   bool               `json:"truncated,omitempty"`
	Diagnostics []Diagnostic       `json:"diagnostics"`
	Statements  []StatementSummary `json:"statements,omitempty"`
}

// CompleteRequest asks the language service for scoped completions at a cursor.
type CompleteRequest struct {
	SQL               string          `json:"sql"`
	Line              int             `json:"line"`
	Column            int             `json:"column"`
	Dialect           string          `json:"dialect"`
	Driver            string          `json:"driver,omitempty"`
	OceanBaseProtocol string          `json:"oceanBaseProtocol,omitempty"`
	Catalog           CatalogSnapshot `json:"catalog,omitempty"`
}

// CompletionItemKind identifies the UI icon category for a completion item.
type CompletionItemKind string

const (
	CompletionKindColumn   CompletionItemKind = "column"
	CompletionKindTable    CompletionItemKind = "table"
	CompletionKindCTE      CompletionItemKind = "cte"
	CompletionKindAlias    CompletionItemKind = "alias"
	CompletionKindDatabase CompletionItemKind = "database"
	CompletionKindSchema   CompletionItemKind = "schema"
)

// CompletionItem is one scoped suggestion returned by SQLComplete.
type CompletionItem struct {
	Label         string             `json:"label"`
	Kind          CompletionItemKind `json:"kind"`
	Detail        string             `json:"detail,omitempty"`
	Documentation string             `json:"documentation,omitempty"`
	InsertText    string             `json:"insertText,omitempty"`
	SortText      string             `json:"sortText,omitempty"`
	TableName     string             `json:"tableName,omitempty"`
	DatabaseName  string             `json:"databaseName,omitempty"`
}

// ColumnNeed asks the frontend to lazily fetch columns for a referenced table
// whose column metadata has not yet been loaded (large-DB lazy mode).
type ColumnNeed struct {
	Database string `json:"database,omitempty"`
	Schema   string `json:"schema,omitempty"`
	Table    string `json:"table"`
	Alias    string `json:"alias,omitempty"`
}

// CompleteResponse is returned by SQLComplete.
type CompleteResponse struct {
	Handled         bool             `json:"handled"`
	StopFallthrough bool             `json:"stopFallthrough"`
	Context         string           `json:"context"` // qualifier | table | expression | none
	Qualifier       string           `json:"qualifier,omitempty"`
	Prefix          string           `json:"prefix,omitempty"`
	StatementIndex  int              `json:"statementIndex"`
	Items           []CompletionItem `json:"items"`
	NeedsColumns    []ColumnNeed     `json:"needsColumns,omitempty"`
}

// PositionRequest is the input for Go-to-Definition and Hover requests.
type PositionRequest struct {
	SQL               string          `json:"sql"`
	Line              int             `json:"line"`
	Column            int             `json:"column"`
	Dialect           string          `json:"dialect"`
	Driver            string          `json:"driver,omitempty"`
	OceanBaseProtocol string          `json:"oceanBaseProtocol,omitempty"`
	Catalog           CatalogSnapshot `json:"catalog,omitempty"`
}

// DefinitionResponse locates the declaration of an alias or CTE in the active scope.
type DefinitionResponse struct {
	Found       bool   `json:"found"`
	Kind        string `json:"kind,omitempty"` // alias | cte | derived | table
	Name        string `json:"name,omitempty"`
	TargetTable string `json:"targetTable,omitempty"`
	TargetRange Range  `json:"targetRange,omitempty"`
}

// HoverResponse returns rich scope-aware hover information for aliases and CTEs.
type HoverResponse struct {
	Found       bool     `json:"found"`
	Range       Range    `json:"range,omitempty"`
	Kind        string   `json:"kind,omitempty"` // alias | cte | derived
	Name        string   `json:"name,omitempty"`
	Title       string   `json:"title,omitempty"`
	TargetTable string   `json:"targetTable,omitempty"`
	Columns     []string `json:"columns,omitempty"`
	Statement   int      `json:"statement,omitempty"`
}

// RenameRequest renames an alias or CTE strictly within its enclosing lexical scope.
type RenameRequest struct {
	SQL               string `json:"sql"`
	Line              int    `json:"line"`
	Column            int    `json:"column"`
	NewName           string `json:"newName"`
	Dialect           string `json:"dialect"`
	Driver            string `json:"driver,omitempty"`
	OceanBaseProtocol string `json:"oceanBaseProtocol,omitempty"`
}

// RenameResponse holds all in-scope text edits for a symbol rename.
type RenameResponse struct {
	Found   bool       `json:"found"`
	Kind    string     `json:"kind,omitempty"`
	OldName string     `json:"oldName,omitempty"`
	Edits   []TextEdit `json:"edits,omitempty"`
}

// SelectionRangeRequest asks the language service for nested semantic selection ranges.
type SelectionRangeRequest struct {
	SQL               string     `json:"sql"`
	Positions         []Position `json:"positions"`
	Dialect           string     `json:"dialect"`
	Driver            string     `json:"driver,omitempty"`
	OceanBaseProtocol string     `json:"oceanBaseProtocol,omitempty"`
}

// SelectionRangeNode represents one level of nested selection range (innermost to outermost).
type SelectionRangeNode struct {
	Range Range `json:"range"`
}

// SelectionRangeResponse returns one innermost-to-outermost range chain per requested position.
type SelectionRangeResponse struct {
	Supported bool                   `json:"supported"`
	Chains    [][]SelectionRangeNode `json:"chains"`
}
