package ai

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"unicode"
)

// PIICategory names a recognized personal-data or secret value family.
type PIICategory string

const (
	// PIICategoryPhone identifies mobile phone numbers.
	PIICategoryPhone PIICategory = "PHONE"
	// PIICategoryEmail identifies email addresses.
	PIICategoryEmail PIICategory = "EMAIL"
	// PIICategoryIDCard identifies checksum-verified national ID numbers.
	PIICategoryIDCard PIICategory = "IDCARD"
	// PIICategoryBankCard identifies Luhn-verified payment card numbers.
	PIICategoryBankCard PIICategory = "BANKCARD"
	// PIICategorySecret identifies API keys, Bearer tokens, and JWT credentials.
	PIICategorySecret PIICategory = "SECRET"
	// PIICategoryField identifies values masked by explicit column-name policy.
	PIICategoryField PIICategory = "MASKED"
)

var (
	reEmailSpan         = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,18}`)
	reSecretJWT         = regexp.MustCompile(`eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}`)
	reSecretTok         = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*|\b(?:sk-[A-Za-z0-9_-]{18,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b`)
	rePhoneSpan         = regexp.MustCompile(`(?:\+?86[-\s]?)?1[3-9]\d{9}`)
	reBarePhoneSpan     = regexp.MustCompile(`1[3-9]\d{9}`)
	reCardOrIDCandidate = regexp.MustCompile(`[1-9]\d{16}[\dXx]|(?:\d{4}[ -]){3}\d{3,7}|\d{16,19}`)
)

// PIIPseudonymVault maps sensitive values to consistent session-scoped tokens
// such as [PHONE_001] so AI agents can still reason about JOINs, GROUP BY
// counts, and distinctness without ever receiving raw PII.
type PIIPseudonymVault struct {
	mu       sync.Mutex
	key      [32]byte
	tokens   map[string]string
	counters map[PIICategory]int
}

// NewPIIPseudonymVault creates an ephemeral in-memory pseudonymizer keyed with
// cryptographic random bytes.
func NewPIIPseudonymVault() *PIIPseudonymVault {
	v := &PIIPseudonymVault{
		tokens:   make(map[string]string),
		counters: make(map[PIICategory]int),
	}
	_, _ = rand.Read(v.key[:])
	return v
}

var defaultPIIVault = NewPIIPseudonymVault()

// DefaultPIIPseudonymVault returns the process-wide ephemeral pseudonym vault.
func DefaultPIIPseudonymVault() *PIIPseudonymVault {
	return defaultPIIVault
}

// Reset clears all mapped pseudonyms and rotates the ephemeral HMAC key.
func (v *PIIPseudonymVault) Reset() {
	if v == nil {
		return
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	_, _ = rand.Read(v.key[:])
	v.tokens = make(map[string]string)
	v.counters = make(map[PIICategory]int)
}

// Stats returns aggregate counts of unique masked values per category without
// exposing any underlying sensitive values.
func (v *PIIPseudonymVault) Stats() map[string]int {
	if v == nil {
		return nil
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	out := make(map[string]int, len(v.counters))
	for cat, count := range v.counters {
		if count > 0 {
			out[string(cat)] = count
		}
	}
	return out
}

// Pseudonymize returns a deterministic session-consistent placeholder like
// [PHONE_001] for (category, rawValue).
func (v *PIIPseudonymVault) Pseudonymize(category PIICategory, rawValue string) string {
	normalized := strings.TrimSpace(rawValue)
	if normalized == "" {
		return ""
	}
	if category == "" {
		category = PIICategoryField
	}
	if v == nil {
		v = defaultPIIVault
	}
	v.mu.Lock()
	defer v.mu.Unlock()

	mac := hmac.New(sha256.New, v.key[:])
	_, _ = mac.Write([]byte(category))
	_, _ = mac.Write([]byte{0})
	_, _ = mac.Write([]byte(normalized))
	digest := hex.EncodeToString(mac.Sum(nil))
	if existing, ok := v.tokens[digest]; ok {
		return existing
	}
	v.counters[category]++
	token := fmt.Sprintf("[%s_%03d]", category, v.counters[category])
	v.tokens[digest] = token
	return token
}

// DetectWholeValuePII inspects an entire cell string and returns its PII
// category if the whole trimmed value is a recognized PII or credential token.
func DetectWholeValuePII(text string) (PIICategory, bool) {
	trimmed := strings.TrimSpace(text)
	if len(trimmed) < 6 || len(trimmed) > 4096 {
		return "", false
	}
	if reSecretJWT.MatchString(trimmed) && len(reSecretJWT.FindString(trimmed)) == len(trimmed) {
		return PIICategorySecret, true
	}
	if reSecretTok.MatchString(trimmed) && len(reSecretTok.FindString(trimmed)) == len(trimmed) {
		return PIICategorySecret, true
	}
	if reEmailSpan.MatchString(trimmed) && len(reEmailSpan.FindString(trimmed)) == len(trimmed) {
		return PIICategoryEmail, true
	}
	if isChinaMobile(trimmed) {
		return PIICategoryPhone, true
	}
	if isChinaIDCard18(trimmed) {
		return PIICategoryIDCard, true
	}
	if isBankCardNumber(trimmed) {
		return PIICategoryBankCard, true
	}
	return "", false
}

// ScrubTextPII finds and masks PII or credential spans embedded inside larger
// text values (such as JSON columns, log lines, or remark fields). When
// consistent is true, vault.Pseudonymize is used; otherwise partial/full
// redaction is applied.
func ScrubTextPII(text string, consistent bool, vault *PIIPseudonymVault) (string, bool) {
	if len(text) < 6 {
		return text, false
	}
	changed := false
	replace := func(cat PIICategory, raw string) string {
		changed = true
		if consistent {
			return vault.Pseudonymize(cat, canonicalizeDigitsForCategory(cat, raw))
		}
		return RedactPIIByCategory(cat, raw)
	}

	out := reSecretJWT.ReplaceAllStringFunc(text, func(m string) string { return replace(PIICategorySecret, m) })
	out = reSecretTok.ReplaceAllStringFunc(out, func(m string) string { return replace(PIICategorySecret, m) })
	out = reEmailSpan.ReplaceAllStringFunc(out, func(m string) string { return replace(PIICategoryEmail, m) })
	out = replaceBoundedCardsAndIDs(out, replace)
	out = replaceBoundedPhones(out, replace)
	return out, changed
}

// RedactPIIByCategory masks a recognized PII string without pseudonyms, keeping
// safe prefix/suffix characters for readability where appropriate.
func RedactPIIByCategory(cat PIICategory, raw string) string {
	trimmed := strings.TrimSpace(raw)
	switch cat {
	case PIICategorySecret:
		return "[REDACTED_SECRET]"
	case PIICategoryEmail:
		at := strings.IndexByte(trimmed, '@')
		if at <= 1 {
			return "***" + trimmed[maxInt(at, 0):]
		}
		return trimmed[:1] + "***" + trimmed[at:]
	case PIICategoryPhone:
		digits := stripPhoneSeparators(trimmed)
		if len(digits) == 11 {
			return digits[:3] + "****" + digits[7:]
		}
	case PIICategoryIDCard:
		if len(trimmed) == 18 {
			return trimmed[:3] + "***********" + trimmed[14:]
		}
	case PIICategoryBankCard:
		digits := onlyDigits(trimmed)
		if len(digits) >= 16 {
			return digits[:4] + strings.Repeat("*", len(digits)-8) + digits[len(digits)-4:]
		}
	}
	runes := []rune(trimmed)
	if len(runes) > 6 {
		return string(runes[:3]) + strings.Repeat("*", len(runes)-6) + string(runes[len(runes)-3:])
	}
	return strings.Repeat("*", maxInt(len(runes), 3))
}

func replaceBoundedPhones(input string, replace func(PIICategory, string) string) string {
	locs := rePhoneSpan.FindAllStringIndex(input, -1)
	if len(locs) == 0 {
		return input
	}
	var b strings.Builder
	cursor := 0
	for _, loc := range locs {
		start, end := loc[0], loc[1]
		if end < len(input) && isDigitOrAlpha(input[end]) {
			continue
		}
		if start > 0 && isDigitOrAlpha(input[start-1]) {
			// If an optional "86 " or "86-" prefix was attached to a preceding identifier
			// (e.g. "id86 13812345678"), fall back to checking the bare 11-digit mobile span.
			sub := reBarePhoneSpan.FindStringIndex(input[start:end])
			if len(sub) != 2 {
				continue
			}
			bareStart := start + sub[0]
			if bareStart > 0 && isDigitOrAlpha(input[bareStart-1]) {
				continue
			}
			start = bareStart
		}
		b.WriteString(input[cursor:start])
		b.WriteString(replace(PIICategoryPhone, input[start:end]))
		cursor = end
	}
	if cursor == 0 {
		return input
	}
	b.WriteString(input[cursor:])
	return b.String()
}

func replaceBoundedCardsAndIDs(input string, replace func(PIICategory, string) string) string {
	locs := reCardOrIDCandidate.FindAllStringIndex(input, -1)
	if len(locs) == 0 {
		return input
	}
	var b strings.Builder
	cursor := 0
	for _, loc := range locs {
		start, end := loc[0], loc[1]
		if (start > 0 && isDigitOrAlpha(input[start-1])) || (end < len(input) && isDigitOrAlpha(input[end])) {
			continue
		}
		span := input[start:end]
		if isChinaIDCard18(span) {
			b.WriteString(input[cursor:start])
			b.WriteString(replace(PIICategoryIDCard, strings.ToUpper(span)))
			cursor = end
			continue
		}
		if isBankCardNumber(span) {
			b.WriteString(input[cursor:start])
			b.WriteString(replace(PIICategoryBankCard, span))
			cursor = end
		}
	}
	if cursor == 0 {
		return input
	}
	b.WriteString(input[cursor:])
	return b.String()
}

func canonicalizeDigitsForCategory(cat PIICategory, raw string) string {
	switch cat {
	case PIICategoryPhone:
		return stripPhoneSeparators(raw)
	case PIICategoryBankCard:
		return onlyDigits(raw)
	case PIICategoryIDCard:
		return strings.ToUpper(strings.TrimSpace(raw))
	default:
		return strings.TrimSpace(raw)
	}
}

func isChinaMobile(raw string) bool {
	digits := stripPhoneSeparators(raw)
	if len(digits) != 11 || digits[0] != '1' || digits[1] < '3' || digits[1] > '9' {
		return false
	}
	for i := 2; i < 11; i++ {
		if digits[i] < '0' || digits[i] > '9' {
			return false
		}
	}
	return true
}

func stripPhoneSeparators(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "+86")
	s = strings.TrimSpace(strings.TrimPrefix(s, "-"))
	if strings.HasPrefix(s, "86 ") || strings.HasPrefix(s, "86-") {
		s = strings.TrimSpace(s[3:])
	}
	cleaned := strings.NewReplacer(" ", "", "-", "").Replace(s)
	if len(cleaned) == 13 && strings.HasPrefix(cleaned, "86") && cleaned[2] == '1' {
		return cleaned[2:]
	}
	return cleaned
}

var idCardWeights = [17]int{7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2}
var idCardChecks = [11]byte{'1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'}

func isChinaIDCard18(raw string) bool {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if len(s) != 18 || s[0] < '1' || s[0] > '8' {
		return false
	}
	for i := 0; i < 17; i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	year := parseDigits(s[6:10])
	month := parseDigits(s[10:12])
	day := parseDigits(s[12:14])
	if year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31 {
		return false
	}
	sum := 0
	for i := 0; i < 17; i++ {
		sum += int(s[i]-'0') * idCardWeights[i]
	}
	return s[17] == idCardChecks[sum%11]
}

// isBankCardNumber checks common BIN prefixes (Visa 4, Mastercard 51-55/22-27,
// Amex 34/37, UnionPay 62) and Luhn checksum to avoid matching Snowflake IDs.
func isBankCardNumber(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	for _, r := range trimmed {
		if !unicode.IsDigit(r) && r != ' ' && r != '-' {
			return false
		}
	}
	digits := onlyDigits(trimmed)
	n := len(digits)
	if n < 16 || n > 19 {
		return false
	}
	p2 := parseDigits(digits[:2])
	validBIN := digits[0] == '4' ||
		(p2 >= 51 && p2 <= 55) ||
		(p2 >= 22 && p2 <= 27) ||
		p2 == 34 || p2 == 37 || p2 == 62
	if !validBIN {
		return false
	}
	// Reject trivial repeated digits.
	allSame := true
	for i := 1; i < n; i++ {
		if digits[i] != digits[0] {
			allSame = false
			break
		}
	}
	if allSame {
		return false
	}
	return passesLuhn(digits)
}

func passesLuhn(digits string) bool {
	sum := 0
	alt := false
	for i := len(digits) - 1; i >= 0; i-- {
		d := int(digits[i] - '0')
		if d < 0 || d > 9 {
			return false
		}
		if alt {
			d *= 2
			if d > 9 {
				d -= 9
			}
		}
		sum += d
		alt = !alt
	}
	return sum%10 == 0
}

func onlyDigits(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] >= '0' && s[i] <= '9' {
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

func parseDigits(s string) int {
	val := 0
	for i := 0; i < len(s); i++ {
		val = val*10 + int(s[i]-'0')
	}
	return val
}

func isDigitOrAlpha(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || b == '_'
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
