package sqllsp

// TableBinding binds a table, CTE, or derived table to a lexical scope.
type TableBinding struct {
	Kind           string // table | cte | derived
	Database       string
	Schema         string
	Table          string
	Alias          string
	AliasQuoted    bool
	TableQuoted    bool
	TableRange     Range
	AliasRange     Range
	DerivedColumns []string
	StarAliases    []string // e.g. `SELECT a.*` inside a CTE/derived table
	SourceScope    *Scope
	Order          int
}

// LookupName returns the effective short name used to qualify columns (alias if present, else table).
func (b TableBinding) LookupName() string {
	if b.Alias != "" {
		return b.Alias
	}
	return b.Table
}

// QualifierRef records a `qualifier.member` (or incomplete `qualifier.`) expression inside a scope.
type QualifierRef struct {
	Qualifier       string
	QualifierQuoted bool
	QualifierRange  Range
	Member          string
	MemberQuoted    bool
	MemberRange     Range
	HasMember       bool
	TokenIndex      int
	InTableSource   bool
}

// BareColumnRef records an unqualified identifier inside SELECT/WHERE/ON/GROUP/ORDER/HAVING.
type BareColumnRef struct {
	Name       string
	Quoted     bool
	Range      Range
	TokenIndex int
}

// DuplicateAlias records a conflicting duplicate alias declaration in the same FROM scope.
type DuplicateAlias struct {
	Alias string
	Range Range
}

// Scope represents one lexical query block (root statement, CTE body, or parenthesized subquery).
type Scope struct {
	StatementIndex   int
	StartTokenIdx    int
	EndTokenIdx      int // exclusive
	StartOffset      int
	EndOffset        int
	Parent           *Scope
	Children         []*Scope
	Bindings         []TableBinding
	CTEs             []TableBinding
	QualifierRefs    []QualifierRef
	BareColumnRefs   []BareColumnRef
	DuplicateAliases []DuplicateAlias
}

var aliasReservedWords = keywordSet(
	"where", "group", "order", "having", "limit", "fetch", "offset", "qualify", "window",
	"union", "except", "intersect", "minus", "returning", "set", "values", "connect", "start",
	"model", "match_recognize", "for", "select", "from", "join", "left", "right", "inner",
	"outer", "full", "cross", "natural", "straight_join", "apply", "on", "using", "as",
	"update", "into", "delete", "only", "lateral", "partition", "sample", "tablesample",
	"with", "use", "force", "ignore", "index", "indexed", "pivot", "unpivot", "prewhere",
	"final", "settings", "format", "array", "global", "asof", "positional", "and", "or",
	"when", "then", "else", "end", "case", "between", "in", "is", "like", "ilike", "not",
	"merge", "matched", "output", "top", "distinct", "all", "into", "align", "slimit",
	"soffset", "latest", "fill", "sliding", "interval",
)

var fromClauseEndWords = keywordSet(
	"where", "group", "order", "having", "limit", "fetch", "offset", "qualify", "window",
	"union", "except", "intersect", "minus", "returning", "set", "values", "connect", "start",
	"model", "for", "prewhere", "settings", "format", "into", "output", "align", "slimit",
	"soffset", "latest",
)

var tableSourceModifiers = keywordSet("only", "lateral", "final")

var nonColumnKeywords = keywordSet(
	"select", "distinct", "all", "from", "where", "and", "or", "not", "in", "is", "null",
	"true", "false", "as", "on", "using", "join", "left", "right", "inner", "outer", "full",
	"cross", "natural", "group", "by", "order", "asc", "desc", "nulls", "first", "last",
	"having", "limit", "offset", "fetch", "next", "rows", "row", "only", "ties", "case",
	"when", "then", "else", "end", "between", "like", "ilike", "rlike", "regexp", "glob",
	"escape", "exists", "any", "some", "union", "intersect", "except", "minus", "with",
	"recursive", "over", "partition", "range", "preceding", "following", "current",
	"unbounded", "filter", "within", "cast", "convert", "try_cast", "extract", "interval",
	"date", "time", "timestamp", "year", "month", "day", "hour", "minute", "second",
	"default", "values", "set", "into", "update", "delete", "insert", "replace", "merge",
	"matched", "top", "percent", "dual", "rownum", "rowid", "level", "sysdate",
	"systimestamp", "current_date", "current_time", "current_timestamp", "current_user",
	"user", "session_user", "localtime", "localtimestamp", "prior", "connect", "start",
	"siblings", "returning", "conflict", "nothing", "do", "excluded", "qualify", "window",
	"prewhere", "final", "settings", "format", "sample", "collate", "binary", "div", "mod",
	"xor", "sounds", "for", "share", "nowait", "skip", "locked",
)

// BuildStatementScope builds a hierarchical lexical scope tree for one SQL statement.
func BuildStatementScope(stmt Statement, profile DialectProfile) *Scope {
	root := &Scope{
		StatementIndex: stmt.Index,
		StartTokenIdx:  0,
		EndTokenIdx:    len(stmt.Tokens),
		StartOffset:    stmt.StartOffset,
		EndOffset:      stmt.EndOffset,
	}
	if len(stmt.Tokens) == 0 {
		return root
	}
	parseScopeBlock(stmt.Tokens, 0, len(stmt.Tokens), root, profile)
	return root
}

type scopeParseState struct {
	tokens         []Token
	start, end     int
	scope          *Scope
	profile        DialectProfile
	inFromList        bool
	expectsSource     bool
	expectsIntoTarget bool
	inSelectOrExpr    bool
	seenSelect        bool
	seenFrom          bool
	seenAliases       map[string]struct{}
	orderCounter      int
}

func (p *scopeParseState) registerBinding(b TableBinding) {
	b.Order = p.orderCounter
	p.orderCounter++
	p.scope.Bindings = append(p.scope.Bindings, b)
	if b.Alias == "" {
		return
	}
	norm := p.profile.NormalizeIdentifier(b.Alias, b.AliasQuoted)
	if _, dup := p.seenAliases[norm]; dup {
		p.scope.DuplicateAliases = append(p.scope.DuplicateAliases, DuplicateAlias{Alias: b.Alias, Range: b.AliasRange})
		return
	}
	p.seenAliases[norm] = struct{}{}
}

func (p *scopeParseState) consumeParenthesized(i int) int {
	closeIdx := findMatchingRParen(p.tokens, i, p.end)
	innerStart, innerEnd := i+1, closeIdx
	isSubquery := innerStart < innerEnd && isSubqueryStart(p.tokens[innerStart])
	if !isSubquery {
		p.expectsSource = false
		return i
	}
	child := &Scope{
		StatementIndex: p.scope.StatementIndex,
		StartTokenIdx:  innerStart,
		EndTokenIdx:    innerEnd,
		StartOffset:    p.tokens[innerStart].StartOffset,
		EndOffset:      p.tokens[innerEnd-1].EndOffset,
		Parent:         p.scope,
	}
	p.scope.Children = append(p.scope.Children, child)
	parseScopeBlock(p.tokens, innerStart, innerEnd, child, p.profile)

	if !p.expectsSource {
		return closeIdx
	}
	cols, starAliases := inferSelectColumns(p.tokens, innerStart, innerEnd)
	aliasStart := skipSQLTableHint(p.tokens, closeIdx+1, p.end, p.profile)
	alias, aliasQuoted, aliasRange, nextIdx := parseOptionalAlias(p.tokens, aliasStart, p.end)
	nextIdx = skipSQLTableHint(p.tokens, nextIdx, p.end, p.profile)
	if alias != "" {
		p.registerBinding(TableBinding{
			Kind:           "derived",
			Table:          alias,
			Alias:          alias,
			AliasQuoted:    aliasQuoted,
			TableRange:     aliasRange,
			AliasRange:     aliasRange,
			DerivedColumns: cols,
			StarAliases:    starAliases,
			SourceScope:    child,
		})
	}
	p.expectsSource = false
	return nextIdx - 1
}

func (p *scopeParseState) consumeExpectedTableSource(i int, kw string) int {
	if kw != "" {
		if _, mod := tableSourceModifiers[kw]; mod {
			return i
		}
		if _, endW := fromClauseEndWords[kw]; endW {
			p.inFromList = false
			p.expectsSource = false
			p.inSelectOrExpr = true
			return i
		}
	}
	pathTokens, pathEnd := readQualifiedPath(p.tokens, i, p.end, p.profile)
	if pathEnd+1 < p.end && p.tokens[pathEnd+1].Kind == TokenLParen && !isSQLServerBareTableHint(p.tokens, pathEnd+1, p.end, p.profile) {
		p.expectsSource = false
		p.expectsIntoTarget = false
		return pathEnd
	}
	dbName, schemaName, tableName, tableQuoted, tblRange := splitTablePath(pathTokens, p.profile)
	aliasStart := skipSQLTableHint(p.tokens, pathEnd+1, p.end, p.profile)
	alias, aliasQuoted, aliasRange, nextIdx := parseOptionalAlias(p.tokens, aliasStart, p.end)
	nextIdx = skipSQLTableHint(p.tokens, nextIdx, p.end, p.profile)
	kind := "table"
	if p.expectsIntoTarget {
		kind = "into_target"
	}
	binding := TableBinding{
		Kind: kind, Database: dbName, Schema: schemaName, Table: tableName,
		Alias: alias, AliasQuoted: aliasQuoted, TableQuoted: tableQuoted,
		TableRange: tblRange, AliasRange: aliasRange,
	}
	if kind == "table" && dbName == "" && schemaName == "" {
		if cte, ok := p.scope.lookupCTE(tableName, tableQuoted, p.profile); ok {
			binding.Kind = "cte"
			binding.DerivedColumns = cte.DerivedColumns
			binding.StarAliases = cte.StarAliases
			binding.SourceScope = cte.SourceScope
		}
	}
	p.registerBinding(binding)
	if len(pathTokens) >= 2 && pathTokens[0].Value != "" {
		p.scope.QualifierRefs = append(p.scope.QualifierRefs, QualifierRef{
			Qualifier: pathTokens[0].Value, QualifierQuoted: pathTokens[0].Kind == TokenQuotedIdent,
			QualifierRange: pathTokens[0].Range, Member: pathTokens[len(pathTokens)-1].Value,
			MemberQuoted: pathTokens[len(pathTokens)-1].Kind == TokenQuotedIdent,
			MemberRange:  pathTokens[len(pathTokens)-1].Range, HasMember: true,
			TokenIndex: i, InTableSource: true,
		})
	}
	p.expectsSource = false
	p.expectsIntoTarget = false
	return nextIdx - 1
}

func (p *scopeParseState) handleClauseKeyword(i int, kw string) bool {
	if kw == "" {
		return false
	}
	switch kw {
	case "select":
		p.inSelectOrExpr, p.inFromList, p.expectsSource, p.expectsIntoTarget, p.seenSelect = true, false, false, false, true
		return true
	case "from":
		p.inFromList, p.expectsSource, p.expectsIntoTarget, p.seenFrom, p.inSelectOrExpr = true, true, false, true, false
		return true
	case "straight_join":
		if p.seenFrom {
			p.inFromList, p.expectsSource, p.expectsIntoTarget, p.inSelectOrExpr = true, true, false, false
		}
		return true
	case "join", "apply":
		p.inFromList, p.expectsSource, p.expectsIntoTarget, p.inSelectOrExpr = true, true, false, false
		return true
	case "update":
		p.inFromList, p.expectsSource, p.expectsIntoTarget, p.inSelectOrExpr = false, true, false, false
		return true
	case "into":
		p.inFromList, p.expectsSource, p.inSelectOrExpr = false, true, false
		p.expectsIntoTarget = p.seenSelect && !p.seenFrom
		return true
	case "using":
		if i+1 < p.end && p.tokens[i+1].Kind != TokenLParen {
			p.inFromList, p.expectsSource, p.inSelectOrExpr = true, true, false
		}
		return true
	case "where", "on", "having", "group", "order", "set", "qualify", "prewhere", "returning":
		p.inFromList, p.expectsSource, p.inSelectOrExpr = false, false, true
		return true
	}
	if _, isTypo := knownStatementTypoMap[kw]; isTypo && i == p.start {
		p.inSelectOrExpr = true
		return true
	}
	if _, endW := fromClauseEndWords[kw]; endW {
		p.inFromList, p.expectsSource, p.inSelectOrExpr = false, false, true
		return true
	}
	return false
}

func (p *scopeParseState) consumeQualifierRef(i int, tok Token) int {
	// Skip SQL Server `db..func(...)` qualified function calls (not table.column references).
	if p.profile.Family == FamilySQLServer && i+4 < p.end &&
		p.tokens[i+1].Kind == TokenDot &&
		p.tokens[i+2].Kind == TokenDot &&
		(p.tokens[i+3].Kind == TokenIdent || p.tokens[i+3].Kind == TokenQuotedIdent) &&
		p.tokens[i+4].Kind == TokenLParen {
		return i + 3
	}

	// Handle 3-part `db.table.column` (or `schema.table.column`) references cleanly so
	// trailing keyword-named columns like `db.orders.from` never leak into clause scanning.
	if i+4 < p.end &&
		p.tokens[i+1].Kind == TokenDot &&
		(p.tokens[i+2].Kind == TokenIdent || p.tokens[i+2].Kind == TokenQuotedIdent) &&
		p.tokens[i+3].Kind == TokenDot {
		tblTok := p.tokens[i+2]
		dot2 := p.tokens[i+3]
		colTok := p.tokens[i+4]
		separatedClauseKeyword := colTok.Kind == TokenIdent &&
			colTok.StartOffset > dot2.EndOffset &&
			isClauseOrLogicalWord(colTok.Lower)
		if !separatedClauseKeyword &&
			(colTok.Kind == TokenIdent || colTok.Kind == TokenQuotedIdent || colTok.Kind == TokenStar) &&
			colTok.Range.StartLine == dot2.Range.EndLine {
			// Skip 3-part qualified function calls like `db.schema.func(...)`.
			if i+5 < p.end && p.tokens[i+5].Kind == TokenLParen {
				return i + 4
			}
			p.scope.QualifierRefs = append(p.scope.QualifierRefs, QualifierRef{
				Qualifier:       tblTok.Value,
				QualifierQuoted: tblTok.Kind == TokenQuotedIdent,
				QualifierRange:  tblTok.Range,
				Member:          colTok.Value,
				MemberQuoted:    colTok.Kind == TokenQuotedIdent,
				MemberRange:     colTok.Range,
				HasMember:       true,
				TokenIndex:      i + 2,
				InTableSource:   false,
			})
			return i + 4
		}
	}

	// Skip 2-part schema/package-qualified function calls like `dbo.fn(...)` or `pkg.calc(...)`.
	// Never mistake an incomplete qualifier before a clause (`SELECT sub. FROM (SELECT ...)`) for a call.
	if i+3 < p.end &&
		p.tokens[i+1].Kind == TokenDot &&
		(p.tokens[i+2].Kind == TokenIdent || p.tokens[i+2].Kind == TokenQuotedIdent) &&
		p.tokens[i+2].Range.StartLine == p.tokens[i+1].Range.EndLine &&
		p.tokens[i+3].Kind == TokenLParen {
		fnTok := p.tokens[i+2]
		separatedClause := fnTok.Kind == TokenIdent &&
			fnTok.StartOffset > p.tokens[i+1].EndOffset &&
			isClauseOrLogicalWord(fnTok.Lower)
		if !separatedClause {
			return i + 2
		}
	}

	ref := QualifierRef{
		Qualifier: tok.Value, QualifierQuoted: tok.Kind == TokenQuotedIdent,
		QualifierRange: tok.Range, TokenIndex: i, InTableSource: false,
	}
	nextIdx := i + 1
	if i+2 < p.end {
		dotTok := p.tokens[i+1]
		next := p.tokens[i+2]
		separatedClauseKeyword := next.Kind == TokenIdent &&
			next.StartOffset > dotTok.EndOffset &&
			isClauseOrLogicalWord(next.Lower)
		if !separatedClauseKeyword &&
			(next.Kind == TokenIdent || next.Kind == TokenQuotedIdent || next.Kind == TokenStar) &&
			next.Range.StartLine == dotTok.Range.EndLine {
			ref.HasMember = true
			ref.Member = next.Value
			ref.MemberQuoted = next.Kind == TokenQuotedIdent
			ref.MemberRange = next.Range
			nextIdx = i + 2
		}
	}
	p.scope.QualifierRefs = append(p.scope.QualifierRefs, ref)
	return nextIdx
}

func parseScopeBlock(tokens []Token, start, end int, scope *Scope, profile DialectProfile) {
	if start >= end {
		return
	}
	i := start
	if tokens[i].Kind == TokenIdent && tokens[i].Lower == "with" {
		i = parseCTEDefinitions(tokens, i+1, end, scope, profile)
	}
	p := &scopeParseState{
		tokens: tokens, start: start, end: end, scope: scope, profile: profile,
		seenAliases: make(map[string]struct{}),
	}
	for ; i < end; i++ {
		tok := tokens[i]
		switch tok.Kind {
		case TokenLParen:
			i = p.consumeParenthesized(i)
		case TokenComma:
			if p.inFromList {
				p.expectsSource = true
			}
		case TokenParam:
			// SQL Server table variables (`FROM @myTable t`) are lexed as TokenParam.
			if p.expectsSource && profile.Family == FamilySQLServer && len(tok.Raw) > 0 && tok.Raw[0] == '@' {
				aliasStart := skipSQLTableHint(tokens, i+1, end, profile)
				alias, aliasQuoted, aliasRange, nextIdx := parseOptionalAlias(tokens, aliasStart, end)
				nextIdx = skipSQLTableHint(tokens, nextIdx, end, profile)
				p.registerBinding(TableBinding{
					Kind: "temp_table", Table: tok.Raw, Alias: alias,
					AliasQuoted: aliasQuoted, TableRange: tok.Range, AliasRange: aliasRange,
				})
				p.expectsSource = false
				p.expectsIntoTarget = false
				i = nextIdx - 1
			}
		case TokenIdent, TokenQuotedIdent:
			kw := ""
			if tok.Kind == TokenIdent {
				kw = tok.Lower
			}
			if p.expectsSource {
				i = p.consumeExpectedTableSource(i, kw)
				continue
			}
			// Skip T-SQL table/query hints like `WITH (NOLOCK)` so hint keywords never enter BareColumnRefs.
			if kw == "with" && i+1 < end && tokens[i+1].Kind == TokenLParen {
				i = findMatchingRParen(tokens, i+1, end)
				continue
			}
			// Identifiers directly attached after `.` (e.g. `t.from`) or after `AS` (e.g. `1 AS from`)
			// are column/alias names, whereas whitespace-separated clause keywords after an incomplete `r. FROM` stay clauses.
			attachedAfterDot := i > start && tokens[i-1].Kind == TokenDot &&
				(tok.StartOffset == tokens[i-1].EndOffset || !isClauseOrLogicalWord(kw))
			precededByAs := i > start && tokens[i-1].Kind == TokenIdent && tokens[i-1].Lower == "as"
			if !attachedAfterDot && !precededByAs && p.handleClauseKeyword(i, kw) {
				continue
			}
			if i+1 < end && tokens[i+1].Kind == TokenDot {
				if i > start && tokens[i-1].Kind == TokenDot {
					continue
				}
				i = p.consumeQualifierRef(i, tok)
				continue
			}
			if p.inSelectOrExpr && shouldRecordBareColumn(tokens, i, start, end, profile) {
				scope.BareColumnRefs = append(scope.BareColumnRefs, BareColumnRef{
					Name: tok.Value, Quoted: tok.Kind == TokenQuotedIdent,
					Range: tok.Range, TokenIndex: i,
				})
			}
		}
	}
}

func isSubqueryStart(tok Token) bool {
	return tok.Kind == TokenIdent && (tok.Lower == "select" || tok.Lower == "with" || tok.Lower == "values")
}

func findMatchingRParen(tokens []Token, openIdx, end int) int {
	depth := 0
	for i := openIdx; i < end; i++ {
		if tokens[i].Kind == TokenLParen {
			depth++
		} else if tokens[i].Kind == TokenRParen {
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return end
}

var sqlServerTableHintKeywords = keywordSet(
	"nolock", "readuncommitted", "readcommitted", "readcommittedlock", "readpast",
	"repeatableread", "serializable", "snapshot", "updlock", "holdlock", "rowlock",
	"paglock", "tablock", "tablockx", "xlock", "nowait", "forcescan", "forceseek",
	"index", "fastfirstrow", "keepidentity", "keepdefaults", "ignore_constraints",
	"ignore_triggers", "noexpand",
)

func isSQLServerBareTableHint(tokens []Token, lparenIdx, end int, profile DialectProfile) bool {
	if profile.Family != FamilySQLServer || lparenIdx >= end || tokens[lparenIdx].Kind != TokenLParen {
		return false
	}
	if lparenIdx+1 >= end || tokens[lparenIdx+1].Kind != TokenIdent {
		return false
	}
	_, ok := sqlServerTableHintKeywords[tokens[lparenIdx+1].Lower]
	return ok
}

func skipSQLTableHint(tokens []Token, idx, end int, profile DialectProfile) int {
	for idx < end {
		if idx+1 < end && tokens[idx].Kind == TokenIdent && tokens[idx].Lower == "with" && tokens[idx+1].Kind == TokenLParen {
			closeIdx := findMatchingRParen(tokens, idx+1, end)
			if closeIdx >= end {
				return end
			}
			idx = closeIdx + 1
			continue
		}
		if isSQLServerBareTableHint(tokens, idx, end, profile) {
			closeIdx := findMatchingRParen(tokens, idx, end)
			if closeIdx >= end {
				return end
			}
			idx = closeIdx + 1
			continue
		}
		break
	}
	return idx
}

func readQualifiedPath(tokens []Token, start, end int, profile DialectProfile) ([]Token, int) {
	path := []Token{tokens[start]}
	cur := start
	for len(path) < 4 && cur+1 < end && tokens[cur+1].Kind == TokenDot {
		if cur+2 < end && (tokens[cur+2].Kind == TokenIdent || tokens[cur+2].Kind == TokenQuotedIdent) {
			path = append(path, tokens[cur+2])
			cur += 2
			continue
		}
		// SQL Server allows omitting middle qualifiers with `..` (e.g. `db..table`, `server.db..table`).
		if profile.Family == FamilySQLServer && cur+3 < end && tokens[cur+2].Kind == TokenDot &&
			(tokens[cur+3].Kind == TokenIdent || tokens[cur+3].Kind == TokenQuotedIdent || tokens[cur+3].Kind == TokenDot) {
			path = append(path, Token{Kind: TokenIdent})
			cur++
			continue
		}
		break
	}
	for len(path) > 1 && path[len(path)-1].Value == "" {
		path = path[:len(path)-1]
	}
	return path, cur
}

func splitTablePath(path []Token, profile DialectProfile) (dbName, schemaName, tableName string, quoted bool, rng Range) {
	last := path[len(path)-1]
	tableName = last.Value
	quoted = last.Kind == TokenQuotedIdent
	rng = Range{
		StartLine:   path[0].Range.StartLine,
		StartColumn: path[0].Range.StartColumn,
		EndLine:     last.Range.EndLine,
		EndColumn:   last.Range.EndColumn,
	}
	if len(path) == 2 {
		if profile.Family == FamilyPostgres || profile.Family == FamilySQLServer || profile.Family == FamilyDuckDB || profile.Family == FamilyIRIS {
			schemaName = path[0].Value
		} else {
			dbName = path[0].Value
		}
	} else if len(path) == 3 {
		dbName = path[0].Value
		schemaName = path[1].Value
	} else if len(path) >= 4 {
		// 4-part `server.db.schema.table` (or `server.db..table`):
		dbName = path[1].Value
		if dbName == "" {
			dbName = path[0].Value
		}
		schemaName = path[2].Value
	}
	return
}

func parseOptionalAlias(tokens []Token, idx, end int) (alias string, quoted bool, rng Range, nextIdx int) {
	if idx >= end {
		return "", false, Range{}, idx
	}
	tok := tokens[idx]
	if tok.Kind == TokenIdent && tok.Lower == "as" {
		if idx+1 < end && (tokens[idx+1].Kind == TokenIdent || tokens[idx+1].Kind == TokenQuotedIdent) {
			a := tokens[idx+1]
			if a.Kind == TokenQuotedIdent || !isReservedAlias(a.Lower) {
				return a.Value, a.Kind == TokenQuotedIdent, a.Range, idx + 2
			}
		}
		return "", false, Range{}, idx
	}
	if tok.Kind == TokenQuotedIdent {
		return tok.Value, true, tok.Range, idx + 1
	}
	if tok.Kind == TokenIdent && !isReservedAlias(tok.Lower) {
		return tok.Value, false, tok.Range, idx + 1
	}
	return "", false, Range{}, idx
}

func isReservedAlias(lower string) bool {
	_, ok := aliasReservedWords[lower]
	return ok
}

func shouldRecordBareColumn(tokens []Token, i, start, end int, profile DialectProfile) bool {
	tok := tokens[i]
	if tok.Kind == TokenIdent {
		if _, kw := nonColumnKeywords[tok.Lower]; kw {
			return false
		}
		if _, extra := profile.ExtraClauseKeywords[tok.Lower]; extra {
			return false
		}
		if _, pseudo := profile.PseudoColumns[tok.Lower]; pseudo {
			return false
		}
	}
	// Function call `COUNT(...)`
	if i+1 < end && tokens[i+1].Kind == TokenLParen {
		return false
	}
	// Preceded by dot (`a.col`) or `AS alias`
	if i > start {
		prev := tokens[i-1]
		if prev.Kind == TokenDot {
			return false
		}
		if prev.Kind == TokenIdent && prev.Lower == "as" {
			return false
		}
		// Type cast `::text` in PG/DuckDB
		if prev.Kind == TokenOperator && prev.Raw == "::" {
			return false
		}
	}
	return true
}

// ScopeAtOffset returns the innermost lexical Scope enclosing a byte offset.
func (s *Scope) ScopeAtOffset(offset int) *Scope {
	for _, child := range s.Children {
		if offset >= child.StartOffset && offset <= child.EndOffset {
			return child.ScopeAtOffset(offset)
		}
	}
	return s
}

func (s *Scope) lookupCTE(name string, quoted bool, profile DialectProfile) (TableBinding, bool) {
	target := profile.NormalizeIdentifier(name, quoted)
	for cur := s; cur != nil; cur = cur.Parent {
		for _, cte := range cur.CTEs {
			if profile.NormalizeIdentifier(cte.Table, cte.TableQuoted) == target {
				return cte, true
			}
		}
	}
	return TableBinding{}, false
}

// LookupBinding resolves a qualifier (alias, CTE, or bare table name) starting
// from this lexical scope and walking outward to parent scopes (correlated subqueries).
func (s *Scope) LookupBinding(qualifier string, quoted bool, profile DialectProfile) (TableBinding, bool) {
	target := profile.NormalizeIdentifier(qualifier, quoted)
	if target == "" {
		return TableBinding{}, false
	}
	for cur := s; cur != nil; cur = cur.Parent {
		// Exact alias match first.
		for _, b := range cur.Bindings {
			if b.Alias != "" && profile.NormalizeIdentifier(b.Alias, b.AliasQuoted) == target {
				return b, true
			}
		}
		// Unaliased table name match (or table name match when aliased).
		for _, b := range cur.Bindings {
			if b.Table != "" && profile.NormalizeIdentifier(b.Table, b.TableQuoted) == target {
				return b, true
			}
		}
	}
	// Fallback to visible CTE definition in scope.
	return s.lookupCTE(qualifier, quoted, profile)
}

// VisibleBindings returns all bindings visible from this scope (inner shadows outer).
func (s *Scope) VisibleBindings(profile DialectProfile) []TableBinding {
	seen := make(map[string]struct{})
	var out []TableBinding
	for cur := s; cur != nil; cur = cur.Parent {
		for _, b := range cur.Bindings {
			key := profile.NormalizeIdentifier(b.LookupName(), b.AliasQuoted || b.TableQuoted)
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, b)
		}
	}
	return out
}

// VisibleCTEs returns all CTEs visible from this scope.
func (s *Scope) VisibleCTEs(profile DialectProfile) []TableBinding {
	seen := make(map[string]struct{})
	var out []TableBinding
	for cur := s; cur != nil; cur = cur.Parent {
		for _, cte := range cur.CTEs {
			key := profile.NormalizeIdentifier(cte.Table, cte.TableQuoted)
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, cte)
		}
	}
	return out
}
