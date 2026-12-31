package sqllsp

import (
	"context"
	"unicode/utf8"
)

const (
	// MaxSelectionRangeBytes caps document scanning for interactive Smart Select.
	MaxSelectionRangeBytes = 512 * 1024
)

type bracketPair struct {
	openIdx    int
	closeIdx   int
	innerRange Range
	outerRange Range
}

// ComputeSelectionRanges computes innermost-to-outermost semantic selection ranges
// for every requested cursor position in a SQL document.
func ComputeSelectionRanges(ctx context.Context, req SelectionRangeRequest, profile DialectProfile) SelectionRangeResponse {
	resp := SelectionRangeResponse{
		Supported: profile.IsSQL,
		Chains:    make([][]SelectionRangeNode, len(req.Positions)),
	}
	if !profile.IsSQL || req.SQL == "" || len(req.Positions) == 0 {
		return resp
	}
	if ctx != nil && ctx.Err() != nil {
		return resp
	}
	if len(req.SQL) > MaxSelectionRangeBytes {
		return resp
	}

	lexed := Lex(req.SQL, profile)
	stmts := SplitStatements(req.SQL, lexed.Tokens, profile)
	pairs := collectTokenBracketPairs(lexed.Tokens)
	docRange := fullDocumentRange(req.SQL)

	for i, pos := range req.Positions {
		if ctx != nil && ctx.Err() != nil {
			break
		}
		resp.Chains[i] = buildPositionSelectionChain(pos, lexed.Tokens, pairs, stmts, docRange)
	}
	return resp
}

func collectTokenBracketPairs(tokens []Token) []bracketPair {
	type stackEntry struct {
		idx       int
		closeChar byte
	}
	stack := make([]stackEntry, 0, 16)
	pairs := make([]bracketPair, 0, 16)

	for i, tok := range tokens {
		openClose := matchingCloseBracket(tok)
		if openClose != 0 {
			stack = append(stack, stackEntry{idx: i, closeChar: openClose})
			continue
		}
		closeCh := closingBracketChar(tok)
		if closeCh == 0 {
			continue
		}
		matchAt := -1
		for j := len(stack) - 1; j >= 0; j-- {
			if stack[j].closeChar == closeCh {
				matchAt = j
				break
			}
		}
		if matchAt < 0 {
			continue
		}
		openTok := tokens[stack[matchAt].idx]
		pairs = append(pairs, bracketPair{
			openIdx:  stack[matchAt].idx,
			closeIdx: i,
			innerRange: Range{
				StartLine:   openTok.Range.EndLine,
				StartColumn: openTok.Range.EndColumn,
				EndLine:     tok.Range.StartLine,
				EndColumn:   tok.Range.StartColumn,
			},
			outerRange: Range{
				StartLine:   openTok.Range.StartLine,
				StartColumn: openTok.Range.StartColumn,
				EndLine:     tok.Range.EndLine,
				EndColumn:   tok.Range.EndColumn,
			},
		})
		stack = stack[:matchAt]
	}
	return pairs
}

func matchingCloseBracket(tok Token) byte {
	if tok.Kind == TokenLParen {
		return ')'
	}
	if tok.Kind == TokenOperator && len(tok.Raw) == 1 {
		switch tok.Raw[0] {
		case '[':
			return ']'
		case '{':
			return '}'
		}
	}
	return 0
}

func closingBracketChar(tok Token) byte {
	if tok.Kind == TokenRParen {
		return ')'
	}
	if tok.Kind == TokenOperator && len(tok.Raw) == 1 {
		switch tok.Raw[0] {
		case ']', '}':
			return tok.Raw[0]
		}
	}
	return 0
}

func buildPositionSelectionChain(
	pos Position,
	tokens []Token,
	pairs []bracketPair,
	stmts []Statement,
	docRange Range,
) []SelectionRangeNode {
	chain := make([]SelectionRangeNode, 0, 10)
	appendRange := func(candidate Range) {
		if !isValidSelectionRange(candidate) || !rangeContainsPosition(candidate, pos) {
			return
		}
		if len(chain) > 0 {
			prev := chain[len(chain)-1].Range
			if prev == candidate || !rangeContainsRange(candidate, prev) {
				return
			}
		}
		chain = append(chain, SelectionRangeNode{Range: candidate})
	}

	tokIdx := findTokenIndexAtPosition(tokens, pos)
	if tokIdx >= 0 {
		tok := tokens[tokIdx]
		if inner, ok := quotedTokenInnerRange(tok); ok {
			appendRange(inner)
		}
		if matchingCloseBracket(tok) == 0 && closingBracketChar(tok) == 0 {
			appendRange(tok.Range)
			if qualified, ok := qualifiedIdentifierRange(tokens, tokIdx); ok {
				appendRange(qualified)
			}
		}
	}

	enclosing := collectEnclosingBracketPairs(pos, pairs)
	for _, pair := range enclosing {
		if !isEmptySelectionRange(pair.innerRange) {
			appendRange(pair.innerRange)
		}
		appendRange(pair.outerRange)
		if callRange, ok := precedingCallExpressionRange(tokens, pair); ok {
			appendRange(callRange)
		}
	}

	for _, stmt := range stmts {
		if rangeContainsPosition(stmt.Range, pos) {
			appendRange(stmt.Range)
			break
		}
	}
	appendRange(docRange)
	return chain
}

func collectEnclosingBracketPairs(pos Position, pairs []bracketPair) []bracketPair {
	enclosing := make([]bracketPair, 0, 8)
	for _, pair := range pairs {
		if rangeContainsPosition(pair.outerRange, pos) {
			enclosing = append(enclosing, pair)
		}
	}
	// Sort innermost to outermost (larger start or smaller end first).
	for i := 1; i < len(enclosing); i++ {
		cur := enclosing[i]
		j := i - 1
		for j >= 0 && rangeContainsRange(enclosing[j].outerRange, cur.outerRange) {
			enclosing[j+1] = enclosing[j]
			j--
		}
		enclosing[j+1] = cur
	}
	return enclosing
}

func findTokenIndexAtPosition(tokens []Token, pos Position) int {
	for i, tok := range tokens {
		if rangeContainsPosition(tok.Range, pos) {
			return i
		}
	}
	return -1
}

func quotedTokenInnerRange(tok Token) (Range, bool) {
	if tok.Kind != TokenString && tok.Kind != TokenQuotedIdent {
		return Range{}, false
	}
	if tok.Range.StartLine != tok.Range.EndLine {
		if len(tok.Raw) < 2 {
			return Range{}, false
		}
		first := tok.Raw[0]
		last := tok.Raw[len(tok.Raw)-1]
		if (first == '\'' && last == '\'') || (first == '"' && last == '"') || (first == '`' && last == '`') || (first == '[' && last == ']') {
			return Range{
				StartLine:   tok.Range.StartLine,
				StartColumn: tok.Range.StartColumn + 1,
				EndLine:     tok.Range.EndLine,
				EndColumn:   max(1, tok.Range.EndColumn-1),
			}, true
		}
		return Range{}, false
	}
	if tok.Range.EndColumn-tok.Range.StartColumn < 2 {
		return Range{}, false
	}
	first := tok.Raw[0]
	last := tok.Raw[len(tok.Raw)-1]
	if (first == '\'' && last == '\'') || (first == '"' && last == '"') || (first == '`' && last == '`') || (first == '[' && last == ']') {
		inner := Range{
			StartLine:   tok.Range.StartLine,
			StartColumn: tok.Range.StartColumn + 1,
			EndLine:     tok.Range.EndLine,
			EndColumn:   tok.Range.EndColumn - 1,
		}
		if !isEmptySelectionRange(inner) {
			return inner, true
		}
	}
	return Range{}, false
}

func qualifiedIdentifierRange(tokens []Token, idx int) (Range, bool) {
	isIdentLike := func(k TokenKind) bool {
		return k == TokenIdent || k == TokenQuotedIdent || k == TokenStar
	}
	if !isIdentLike(tokens[idx].Kind) {
		return Range{}, false
	}
	left := idx
	for left >= 2 && tokens[left-1].Kind == TokenDot && isIdentLike(tokens[left-2].Kind) {
		left -= 2
	}
	right := idx
	for right+2 < len(tokens) && tokens[right+1].Kind == TokenDot && isIdentLike(tokens[right+2].Kind) {
		right += 2
	}
	if left == right {
		return Range{}, false
	}
	return Range{
		StartLine:   tokens[left].Range.StartLine,
		StartColumn: tokens[left].Range.StartColumn,
		EndLine:     tokens[right].Range.EndLine,
		EndColumn:   tokens[right].Range.EndColumn,
	}, true
}

func precedingCallExpressionRange(tokens []Token, pair bracketPair) (Range, bool) {
	if pair.openIdx <= 0 || tokens[pair.openIdx].Kind != TokenLParen {
		return Range{}, false
	}
	prev := tokens[pair.openIdx-1]
	if prev.Kind != TokenIdent && prev.Kind != TokenQuotedIdent {
		return Range{}, false
	}
	// Do not merge SQL clause keywords like "from (" or "in (" into a function call.
	if isClauseKeywordBeforeParen(prev.Lower) {
		return Range{}, false
	}
	startIdx := pair.openIdx - 1
	for startIdx >= 2 && tokens[startIdx-1].Kind == TokenDot &&
		(tokens[startIdx-2].Kind == TokenIdent || tokens[startIdx-2].Kind == TokenQuotedIdent) {
		startIdx -= 2
	}
	return Range{
		StartLine:   tokens[startIdx].Range.StartLine,
		StartColumn: tokens[startIdx].Range.StartColumn,
		EndLine:     pair.outerRange.EndLine,
		EndColumn:   pair.outerRange.EndColumn,
	}, true
}

func isClauseKeywordBeforeParen(lower string) bool {
	switch lower {
	case "select", "from", "where", "and", "or", "not", "in", "as", "on", "join",
		"into", "values", "set", "then", "else", "when", "case", "having", "by",
		"with", "union", "intersect", "except", "return", "returns", "over":
		return true
	default:
		return false
	}
}

func fullDocumentRange(sql string) Range {
	line := 1
	col := 1
	for i := 0; i < len(sql); {
		r, size := utf8.DecodeRuneInString(sql[i:])
		i += size
		if r == '\n' {
			line++
			col = 1
		} else if r == '\r' {
			if i < len(sql) && sql[i] == '\n' {
				i++
			}
			line++
			col = 1
		} else if r > 0xFFFF {
			col += 2
		} else {
			col++
		}
	}
	return Range{StartLine: 1, StartColumn: 1, EndLine: line, EndColumn: col}
}

func compareLineCol(l1, c1, l2, c2 int) int {
	if l1 != l2 {
		if l1 < l2 {
			return -1
		}
		return 1
	}
	if c1 != c2 {
		if c1 < c2 {
			return -1
		}
		return 1
	}
	return 0
}

func isValidSelectionRange(r Range) bool {
	if r.StartLine <= 0 || r.StartColumn <= 0 || r.EndLine <= 0 || r.EndColumn <= 0 {
		return false
	}
	return compareLineCol(r.StartLine, r.StartColumn, r.EndLine, r.EndColumn) <= 0
}

func isEmptySelectionRange(r Range) bool {
	return r.StartLine == r.EndLine && r.StartColumn == r.EndColumn
}

func rangeContainsPosition(r Range, pos Position) bool {
	return compareLineCol(r.StartLine, r.StartColumn, pos.Line, pos.Column) <= 0 &&
		compareLineCol(pos.Line, pos.Column, r.EndLine, r.EndColumn) <= 0
}

func rangeContainsRange(outer, inner Range) bool {
	return compareLineCol(outer.StartLine, outer.StartColumn, inner.StartLine, inner.StartColumn) <= 0 &&
		compareLineCol(inner.EndLine, inner.EndColumn, outer.EndLine, outer.EndColumn) <= 0
}
