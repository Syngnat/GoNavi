package sqllsp

import "strings"

func parseCTEDefinitions(tokens []Token, idx, end int, scope *Scope, profile DialectProfile) int {
	if idx < end && tokens[idx].Kind == TokenIdent && tokens[idx].Lower == "recursive" {
		idx++
	}
	for idx < end {
		if tokens[idx].Kind != TokenIdent && tokens[idx].Kind != TokenQuotedIdent {
			break
		}
		if tokens[idx].Kind == TokenIdent && (tokens[idx].Lower == "function" || tokens[idx].Lower == "procedure") {
			return idx
		}
		cteTok := tokens[idx]
		idx++

		var explicitCols []string
		if idx < end && tokens[idx].Kind == TokenLParen {
			closeColIdx := findMatchingRParen(tokens, idx, end)
			for c := idx + 1; c < closeColIdx; c++ {
				if tokens[c].Kind == TokenIdent || tokens[c].Kind == TokenQuotedIdent {
					explicitCols = append(explicitCols, tokens[c].Value)
				}
			}
			idx = closeColIdx + 1
		}

		if idx < end && tokens[idx].Kind == TokenIdent && tokens[idx].Lower == "as" {
			idx++
		} else {
			break
		}
		if idx < end && tokens[idx].Kind == TokenIdent && tokens[idx].Lower == "not" {
			idx++
		}
		if idx < end && tokens[idx].Kind == TokenIdent && tokens[idx].Lower == "materialized" {
			idx++
		}
		if idx >= end || tokens[idx].Kind != TokenLParen {
			break
		}
		closeBody := findMatchingRParen(tokens, idx, end)
		bodyStart, bodyEnd := idx+1, closeBody
		child := &Scope{
			StatementIndex: scope.StatementIndex,
			StartTokenIdx:  bodyStart,
			EndTokenIdx:    bodyEnd,
			Parent:         scope,
		}
		if bodyStart < bodyEnd {
			child.StartOffset = tokens[bodyStart].StartOffset
			child.EndOffset = tokens[bodyEnd-1].EndOffset
			scope.Children = append(scope.Children, child)
			parseScopeBlock(tokens, bodyStart, bodyEnd, child, profile)
		}

		cols := explicitCols
		var starAliases []string
		if len(cols) == 0 && bodyStart < bodyEnd {
			cols, starAliases = inferSelectColumns(tokens, bodyStart, bodyEnd)
		}

		scope.CTEs = append(scope.CTEs, TableBinding{
			Kind:           "cte",
			Table:          cteTok.Value,
			Alias:          cteTok.Value,
			AliasQuoted:    cteTok.Kind == TokenQuotedIdent,
			TableQuoted:    cteTok.Kind == TokenQuotedIdent,
			TableRange:     cteTok.Range,
			AliasRange:     cteTok.Range,
			DerivedColumns: cols,
			StarAliases:    starAliases,
			SourceScope:    child,
		})

		idx = closeBody + 1
		if idx < end && tokens[idx].Kind == TokenComma {
			idx++
			continue
		}
		break
	}
	return idx
}

func inferSelectColumns(tokens []Token, start, end int) ([]string, []string) {
	if start >= end || tokens[start].Kind != TokenIdent || tokens[start].Lower != "select" {
		return nil, nil
	}
	i := skipSelectModifiers(tokens, start+1, end)
	var cols, starAliases []string
	seen := make(map[string]struct{})
	addCol := func(name string) {
		trimmed := strings.TrimSpace(name)
		if trimmed == "" {
			return
		}
		key := strings.ToLower(trimmed)
		if _, dup := seen[key]; dup {
			return
		}
		seen[key] = struct{}{}
		cols = append(cols, trimmed)
	}

	exprStart, depth := i, 0
	for ; i < end; i++ {
		switch tokens[i].Kind {
		case TokenLParen:
			depth++
		case TokenRParen:
			if depth > 0 {
				depth--
			}
		case TokenComma:
			if depth == 0 {
				extractProjectionName(tokens[exprStart:i], addCol, &starAliases)
				exprStart = i + 1
			}
		case TokenIdent:
			if depth == 0 && isSelectProjectionEnd(tokens[i].Lower) {
				extractProjectionName(tokens[exprStart:i], addCol, &starAliases)
				return cols, starAliases
			}
		}
	}
	extractProjectionName(tokens[exprStart:end], addCol, &starAliases)
	return cols, starAliases
}

func skipSelectModifiers(tokens []Token, i, end int) int {
	if i < end && tokens[i].Kind == TokenIdent && (tokens[i].Lower == "distinct" || tokens[i].Lower == "all") {
		i++
	}
	if i < end && tokens[i].Kind == TokenIdent && tokens[i].Lower == "top" {
		i++
		if i < end && tokens[i].Kind == TokenLParen {
			i = findMatchingRParen(tokens, i, end) + 1
		} else if i < end && tokens[i].Kind == TokenNumber {
			i++
		}
	}
	return i
}

func isSelectProjectionEnd(lower string) bool {
	switch lower {
	case "from", "into", "where", "union", "except", "intersect", "minus":
		return true
	}
	return false
}

func extractProjectionName(seg []Token, addCol func(string), starAliases *[]string) {
	if len(seg) == 0 {
		return
	}
	if len(seg) == 1 && seg[0].Kind == TokenStar {
		*starAliases = append(*starAliases, "*")
		return
	}
	if len(seg) == 3 && seg[1].Kind == TokenDot && seg[2].Kind == TokenStar {
		*starAliases = append(*starAliases, seg[0].Value)
		return
	}
	if len(seg) >= 3 && seg[len(seg)-2].Kind == TokenIdent && seg[len(seg)-2].Lower == "as" {
		last := seg[len(seg)-1]
		if last.Kind == TokenIdent || last.Kind == TokenQuotedIdent {
			addCol(last.Value)
			return
		}
	}
	last := seg[len(seg)-1]
	if last.Kind != TokenIdent && last.Kind != TokenQuotedIdent {
		return
	}
	if len(seg) == 1 || (len(seg) == 3 && seg[1].Kind == TokenDot) {
		addCol(last.Value)
		return
	}
	prev := seg[len(seg)-2]
	if prev.Kind == TokenRParen || prev.Kind == TokenNumber || prev.Kind == TokenString || prev.Kind == TokenIdent || prev.Kind == TokenQuotedIdent {
		if last.Kind == TokenQuotedIdent || !isReservedAlias(last.Lower) {
			addCol(last.Value)
		}
	}
}
