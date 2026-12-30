package sync

import (
	"fmt"
	"strings"
	"unicode"
)

// TDengineTableKind distinguishes TDengine super tables, normal tables, and child tables.
type TDengineTableKind string

const (
	TDengineTableKindUnknown TDengineTableKind = ""
	TDengineTableKindStable  TDengineTableKind = "stable"
	TDengineTableKindNormal  TDengineTableKind = "normal"
	TDengineTableKindChild   TDengineTableKind = "child"
)

// TDengineTableMetadata describes a TDengine table's structural kind and parent super table.
type TDengineTableMetadata struct {
	Kind               TDengineTableKind
	CreateSQL          string
	ParentStableSchema string
	ParentStableName   string
}

// TDengineTableKindLabel returns the user-facing Chinese label for a TDengine table kind.
func TDengineTableKindLabel(kind TDengineTableKind) string {
	switch kind {
	case TDengineTableKindStable:
		return "超级表"
	case TDengineTableKindChild:
		return "子表"
	case TDengineTableKindNormal:
		return "普通表"
	default:
		return "表"
	}
}

// TDengineTableKindSortRank orders TDengine objects so super tables precede normal and child tables.
func TDengineTableKindSortRank(kind TDengineTableKind) int {
	switch kind {
	case TDengineTableKindStable:
		return 0
	case TDengineTableKindNormal:
		return 1
	case TDengineTableKindChild:
		return 2
	default:
		return 1
	}
}

// ParseTDengineCreateStatement classifies a TDengine SHOW CREATE TABLE/STABLE statement.
func ParseTDengineCreateStatement(rawSQL string) TDengineTableMetadata {
	_, meta, ok := parseTDengineCreateParts(rawSQL)
	if !ok {
		return TDengineTableMetadata{}
	}
	return meta
}

// RewriteTDengineCreateStatement rewrites a TDengine CREATE STABLE / TABLE / child USING statement
// to target the requested destination table (and target parent super table for child tables).
func RewriteTDengineCreateStatement(
	rawSQL string,
	targetQueryTable string,
	targetParentQueryTable string,
	ifNotExists bool,
) (string, TDengineTableMetadata, bool) {
	parts, meta, ok := parseTDengineCreateParts(rawSQL)
	if !ok || strings.TrimSpace(parts.remainder) == "" {
		return "", TDengineTableMetadata{}, false
	}
	targetIdent := quoteQualifiedIdentByType("tdengine", targetQueryTable)
	if strings.TrimSpace(targetIdent) == "" {
		return "", meta, false
	}
	existsClause := ""
	if ifNotExists {
		existsClause = "IF NOT EXISTS "
	}

	switch meta.Kind {
	case TDengineTableKindStable:
		return strings.TrimSpace(fmt.Sprintf("CREATE STABLE %s%s %s", existsClause, targetIdent, parts.remainder)), meta, true
	case TDengineTableKindChild:
		parentTarget := strings.TrimSpace(targetParentQueryTable)
		if parentTarget == "" {
			parentTarget = qualifySchemaTableName(meta.ParentStableSchema, meta.ParentStableName)
		}
		parentIdent := quoteQualifiedIdentByType("tdengine", parentTarget)
		if strings.TrimSpace(parentIdent) == "" {
			return "", meta, false
		}
		return strings.TrimSpace(fmt.Sprintf("CREATE TABLE %s%s USING %s %s", existsClause, targetIdent, parentIdent, parts.remainder)), meta, true
	case TDengineTableKindNormal:
		return strings.TrimSpace(fmt.Sprintf("CREATE TABLE %s%s %s", existsClause, targetIdent, parts.remainder)), meta, true
	default:
		return "", meta, false
	}
}

type tdengineCreateParts struct {
	remainder string
}

type tdengineSQLScanner struct {
	src string
	pos int
}

func (s *tdengineSQLScanner) skipSpaces() {
	for s.pos < len(s.src) {
		r := rune(s.src[s.pos])
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			s.pos++
			continue
		}
		break
	}
}

func (s *tdengineSQLScanner) nextWord() (string, bool) {
	s.skipSpaces()
	if s.pos >= len(s.src) {
		return "", false
	}
	start := s.pos
	for s.pos < len(s.src) {
		ch := s.src[s.pos]
		if unicode.IsLetter(rune(ch)) || unicode.IsDigit(rune(ch)) || ch == '_' {
			s.pos++
			continue
		}
		break
	}
	if s.pos == start {
		return "", false
	}
	return s.src[start:s.pos], true
}

func (s *tdengineSQLScanner) readIdentPart() (string, bool) {
	s.skipSpaces()
	if s.pos >= len(s.src) {
		return "", false
	}
	quote := s.src[s.pos]
	if quote == '`' || quote == '"' {
		s.pos++
		var sb strings.Builder
		for s.pos < len(s.src) {
			ch := s.src[s.pos]
			if ch == quote {
				if s.pos+1 < len(s.src) && s.src[s.pos+1] == quote {
					sb.WriteByte(quote)
					s.pos += 2
					continue
				}
				s.pos++
				return sb.String(), true
			}
			sb.WriteByte(ch)
			s.pos++
		}
		return "", false
	}
	start := s.pos
	for s.pos < len(s.src) {
		ch := s.src[s.pos]
		if ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '(' || ch == '.' || ch == ';' {
			break
		}
		s.pos++
	}
	if s.pos == start {
		return "", false
	}
	return s.src[start:s.pos], true
}

func (s *tdengineSQLScanner) readQualifiedIdent() (string, string, bool) {
	first, ok := s.readIdentPart()
	if !ok {
		return "", "", false
	}
	saved := s.pos
	s.skipSpaces()
	if s.pos < len(s.src) && s.src[s.pos] == '.' {
		s.pos++
		second, okSecond := s.readIdentPart()
		if okSecond {
			return first, second, true
		}
		s.pos = saved
	} else {
		s.pos = saved
	}
	return "", first, true
}

func (s *tdengineSQLScanner) consumeOptionalIfNotExists() {
	saved := s.pos
	w1, ok1 := s.nextWord()
	if !ok1 || !strings.EqualFold(w1, "IF") {
		s.pos = saved
		return
	}
	w2, ok2 := s.nextWord()
	w3, ok3 := s.nextWord()
	if ok2 && ok3 && strings.EqualFold(w2, "NOT") && strings.EqualFold(w3, "EXISTS") {
		return
	}
	s.pos = saved
}

// hasTopLevelTagsClause detects TDengine 2.x CREATE TABLE <name> (...) TAGS (...) syntax
// where SHOW CREATE STABLE emits TABLE instead of STABLE without a USING clause.
func hasTopLevelTagsClause(remainder string) bool {
	trimmed := strings.TrimSpace(remainder)
	if !strings.HasPrefix(trimmed, "(") {
		return false
	}
	depth := 0
	var quote byte
	for i := 0; i < len(trimmed); i++ {
		ch := trimmed[i]
		if quote != 0 {
			if ch == '\\' && i+1 < len(trimmed) {
				i++
				continue
			}
			if ch == quote {
				if i+1 < len(trimmed) && trimmed[i+1] == quote {
					i++
					continue
				}
				quote = 0
			}
			continue
		}
		switch ch {
		case '\'', '"', '`':
			quote = ch
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 {
				after := &tdengineSQLScanner{src: trimmed[i+1:]}
				word, ok := after.nextWord()
				return ok && strings.EqualFold(word, "TAGS")
			}
		}
	}
	return false
}

func parseTDengineCreateParts(rawSQL string) (tdengineCreateParts, TDengineTableMetadata, bool) {
	cleaned := strings.TrimSpace(strings.TrimRight(strings.TrimSpace(rawSQL), ";"))
	if cleaned == "" {
		return tdengineCreateParts{}, TDengineTableMetadata{}, false
	}

	sc := &tdengineSQLScanner{src: cleaned}
	createWord, ok := sc.nextWord()
	if !ok || !strings.EqualFold(createWord, "CREATE") {
		return tdengineCreateParts{}, TDengineTableMetadata{}, false
	}
	kindWord, ok := sc.nextWord()
	if !ok {
		return tdengineCreateParts{}, TDengineTableMetadata{}, false
	}

	meta := TDengineTableMetadata{CreateSQL: cleaned}
	switch {
	case strings.EqualFold(kindWord, "STABLE"):
		meta.Kind = TDengineTableKindStable
		sc.consumeOptionalIfNotExists()
		if _, _, ok := sc.readQualifiedIdent(); !ok {
			return tdengineCreateParts{}, TDengineTableMetadata{}, false
		}
		sc.skipSpaces()
		remainder := strings.TrimSpace(sc.src[sc.pos:])
		if remainder == "" {
			return tdengineCreateParts{}, TDengineTableMetadata{}, false
		}
		return tdengineCreateParts{remainder: remainder}, meta, true

	case strings.EqualFold(kindWord, "TABLE"):
		sc.consumeOptionalIfNotExists()
		if _, _, ok := sc.readQualifiedIdent(); !ok {
			return tdengineCreateParts{}, TDengineTableMetadata{}, false
		}
		afterTablePos := sc.pos
		nextWord, hasWord := sc.nextWord()
		if hasWord && strings.EqualFold(nextWord, "USING") {
			parentSchema, parentName, okParent := sc.readQualifiedIdent()
			if !okParent || strings.TrimSpace(parentName) == "" {
				return tdengineCreateParts{}, TDengineTableMetadata{}, false
			}
			sc.skipSpaces()
			remainder := strings.TrimSpace(sc.src[sc.pos:])
			if remainder == "" {
				return tdengineCreateParts{}, TDengineTableMetadata{}, false
			}
			meta.Kind = TDengineTableKindChild
			meta.ParentStableSchema = parentSchema
			meta.ParentStableName = parentName
			return tdengineCreateParts{remainder: remainder}, meta, true
		}
		sc.pos = afterTablePos
		sc.skipSpaces()
		remainder := strings.TrimSpace(sc.src[sc.pos:])
		if remainder == "" {
			return tdengineCreateParts{}, TDengineTableMetadata{}, false
		}
		if hasTopLevelTagsClause(remainder) {
			meta.Kind = TDengineTableKindStable
		} else {
			meta.Kind = TDengineTableKindNormal
		}
		return tdengineCreateParts{remainder: remainder}, meta, true

	default:
		return tdengineCreateParts{}, TDengineTableMetadata{}, false
	}
}
