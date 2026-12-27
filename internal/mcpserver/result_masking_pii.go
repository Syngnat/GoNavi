package mcpserver

import (
	"encoding/json"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/ai"
)

func hasActiveMaskingRules(settings ai.ResultMaskingSettings) bool {
	if !settings.Enabled {
		return false
	}
	return len(settings.FullMaskFields) > 0 ||
		len(settings.PartialMaskFields) > 0 ||
		settings.ValuePIIDetection
}

func maskResultCell(
	settings ai.ResultMaskingSettings,
	column string,
	sources []string,
	full map[string]struct{},
	partial map[string]struct{},
	value interface{},
) interface{} {
	if value == nil {
		return nil
	}
	mode := maskingMode(column, sources, full, partial)
	vault := ai.DefaultPIIPseudonymVault()
	if mode != maskNone {
		if settings.ConsistentPseudonyms {
			rawText := stringifyMaskCell(value)
			if strings.TrimSpace(rawText) == "" {
				return ""
			}
			cat := inferCategoryFromColumnOrValue(column, sources, rawText)
			return vault.Pseudonymize(cat, rawText)
		}
		return maskSQLValue(value, mode)
	}
	if !settings.ValuePIIDetection {
		return value
	}
	// Only inspect text-like values for value-level PII so numeric primary keys,
	// floats, and booleans retain their native types and avoid false positives.
	text, ok := textLikeMaskCell(value)
	if !ok || len(text) < 6 {
		return value
	}
	if cat, whole := ai.DetectWholeValuePII(text); whole {
		if settings.ConsistentPseudonyms {
			return vault.Pseudonymize(cat, text)
		}
		return ai.RedactPIIByCategory(cat, text)
	}
	if scrubbed, changed := ai.ScrubTextPII(text, settings.ConsistentPseudonyms, vault); changed {
		return scrubbed
	}
	return value
}

func stringifyMaskCell(value interface{}) string {
	switch typed := value.(type) {
	case string:
		return typed
	case []byte:
		return string(typed)
	case fmt.Stringer:
		return typed.String()
	default:
		return fmt.Sprint(value)
	}
}

func textLikeMaskCell(value interface{}) (string, bool) {
	switch typed := value.(type) {
	case string:
		return typed, true
	case []byte:
		return string(typed), true
	case fmt.Stringer:
		return typed.String(), true
	default:
		return "", false
	}
}

func inferCategoryFromColumnOrValue(column string, sources []string, rawText string) ai.PIICategory {
	if cat, ok := ai.DetectWholeValuePII(rawText); ok {
		return cat
	}
	names := append([]string{column}, sources...)
	for _, name := range names {
		lower := strings.ToLower(strings.TrimSpace(name))
		switch {
		case strings.Contains(lower, "phone") || strings.Contains(lower, "mobile") || strings.Contains(lower, "tel"):
			return ai.PIICategoryPhone
		case strings.Contains(lower, "mail"):
			return ai.PIICategoryEmail
		case strings.Contains(lower, "id_card") || strings.Contains(lower, "idcard") || strings.Contains(lower, "cert_no"):
			return ai.PIICategoryIDCard
		case strings.Contains(lower, "bank") || strings.Contains(lower, "card_no"):
			return ai.PIICategoryBankCard
		case strings.Contains(lower, "token") || strings.Contains(lower, "secret") || strings.Contains(lower, "password") || strings.Contains(lower, "api_key"):
			return ai.PIICategorySecret
		}
	}
	return ai.PIICategoryField
}

// scrubArbitraryDataPII recursively masks PII or secret tokens inside strings,
// slices, maps, or JSON-serializable structs returned by non-SQL tools.
func scrubArbitraryDataPII(data any, settings ai.ResultMaskingSettings) any {
	if data == nil || !settings.Enabled || !settings.ValuePIIDetection {
		return data
	}
	vault := ai.DefaultPIIPseudonymVault()
	scrubbed, ok := scrubDynamicValue(data, settings.ConsistentPseudonyms, vault)
	if ok {
		return scrubbed
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return data
	}
	var generic any
	if err := json.Unmarshal(raw, &generic); err != nil {
		return data
	}
	out, _ := scrubDynamicValue(generic, settings.ConsistentPseudonyms, vault)
	return out
}

func scrubDynamicValue(val any, consistent bool, vault *ai.PIIPseudonymVault) (any, bool) {
	switch typed := val.(type) {
	case nil, bool, int, int64, float64:
		return val, true
	case string:
		if len(typed) < 6 {
			return typed, true
		}
		if cat, whole := ai.DetectWholeValuePII(typed); whole {
			if consistent {
				return vault.Pseudonymize(cat, typed), true
			}
			return ai.RedactPIIByCategory(cat, typed), true
		}
		out, _ := ai.ScrubTextPII(typed, consistent, vault)
		return out, true
	case []string:
		cp := make([]string, len(typed))
		for i, s := range typed {
			res, _ := scrubDynamicValue(s, consistent, vault)
			cp[i], _ = res.(string)
		}
		return cp, true
	case []any:
		cp := make([]any, len(typed))
		for i, item := range typed {
			cp[i], _ = scrubDynamicValue(item, consistent, vault)
		}
		return cp, true
	case map[string]any:
		cp := make(map[string]any, len(typed))
		for k, item := range typed {
			cp[k], _ = scrubDynamicValue(item, consistent, vault)
		}
		return cp, true
	default:
		return val, false
	}
}
