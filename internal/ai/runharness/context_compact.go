package runharness

import (
	"unicode/utf8"
)

// contextCompactPercent is when older transcript text is shortened. The ledger
// stays intact; only the provider projection is reduced, and the newest user
// turn is left whole so a follow-up can still call tools.
const contextCompactPercent = 90

func compactContextTranscript(messages []Message, estimate TokenEstimator, maxTokens int, manualBeforeSeq int64) ([]Message, bool) {
	if len(messages) < 2 {
		return messages, false
	}
	autoCompact := false
	if maxTokens > 0 {
		_, tokens := contextMessagesSize(messages, estimate)
		autoCompact = tokens > maxTokens*contextCompactPercent/100
	}
	if !autoCompact && manualBeforeSeq <= 0 {
		return messages, false
	}
	protectFrom := len(messages) - 1
	for index := len(messages) - 1; index >= 0; index-- {
		if messages[index].Role == "user" {
			protectFrom = index
			break
		}
	}
	if !autoCompact && manualBeforeSeq > 0 && messages[protectFrom].Sequence > 0 && messages[protectFrom].Sequence <= manualBeforeSeq {
		protectFrom = len(messages)
	}
	compacted := cloneContextMessages(messages)
	changed := false
	for index := 0; index < protectFrom; index++ {
		if !autoCompact && manualBeforeSeq > 0 && compacted[index].Sequence > manualBeforeSeq {
			continue
		}
		next, ok := compactContextMessage(compacted[index])
		if !ok {
			continue
		}
		compacted[index] = next
		changed = true
	}
	if !changed {
		return messages, false
	}
	return compacted, true
}

func compactContextMessage(message Message) (Message, bool) {
	changed := false
	if message.Reasoning != "" {
		message.Reasoning = ""
		changed = true
	}
	switch message.Role {
	case "tool":
		if utf8.RuneCountInString(message.Content) > 200 {
			message.Content = compactToolProjection(message.Content)
			changed = true
		}
	case "assistant":
		if utf8.RuneCountInString(message.Content) > 320 {
			message.Content = compactAssistantProjection(message.Content)
			changed = true
		}
	case "user":
		if utf8.RuneCountInString(message.Content) > 240 {
			message.Content = clipContextRunes(message.Content, 240)
			changed = true
		}
	}
	return message, changed
}

func compactToolProjection(content string) string {
	return extractStructuredToolProjection(content)
}

func compactAssistantProjection(content string) string {
	if match := reSQLFenceBlock.FindStringSubmatch(content); len(match) == 2 {
		lead := clipContextRunes(content, 180)
		sqlSnippet := collapseWhitespace(match[1], 120)
		combined := lead + "\n[SQL: " + sqlSnippet + "]"
		if utf8.RuneCountInString(combined) < utf8.RuneCountInString(content) {
			return combined
		}
	}
	return clipContextRunes(content, 320)
}

func clipContextRunes(text string, limit int) string {
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return string(runes[:limit]) + "…"
}
