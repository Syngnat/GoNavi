package ai

import (
	"strings"
	"testing"
)

func TestDetectAndPseudonymizePIIValues(t *testing.T) {
	vault := NewPIIPseudonymVault()

	tok1 := vault.Pseudonymize(PIICategoryPhone, "13812345678")
	tok1Again := vault.Pseudonymize(PIICategoryPhone, "13812345678")
	tok2 := vault.Pseudonymize(PIICategoryPhone, "13987654321")

	if tok1 != "[PHONE_001]" || tok1Again != "[PHONE_001]" {
		t.Fatalf("consistent phone token = (%q, %q), want [PHONE_001]", tok1, tok1Again)
	}
	if tok2 != "[PHONE_002]" {
		t.Fatalf("distinct phone token = %q, want [PHONE_002]", tok2)
	}

	// Valid ISO 7064 Mod 11-2 ID card: 11010519491231002X
	if cat, ok := DetectWholeValuePII("11010519491231002X"); !ok || cat != PIICategoryIDCard {
		t.Fatalf("valid ID card detected = (%q, %v), want IDCARD", cat, ok)
	}

	// 18-digit Snowflake primary key with invalid birth date/checksum must NOT false-positive.
	if cat, ok := DetectWholeValuePII("182938475610293847"); ok {
		t.Fatalf("Snowflake PK falsely detected as %q", cat)
	}

	// Valid Luhn Visa test card number.
	if cat, ok := DetectWholeValuePII("4532 0151 1283 0366"); !ok || cat != PIICategoryBankCard {
		t.Fatalf("Luhn Visa card detected = (%q, %v), want BANKCARD", cat, ok)
	}

	// Embedded PII inside JSON remark text.
	rawJSON := `{"buyer":"Alice","mobile":"+86-13812345678","mail":"alice@example.com","token":"Bearer gnv_secret_token_123456"}`
	scrubbed, changed := ScrubTextPII(rawJSON, true, vault)
	if !changed {
		t.Fatal("expected ScrubTextPII to report changed=true")
	}
	if !strings.Contains(scrubbed, "[PHONE_001]") {
		t.Fatalf("expected +86-13812345678 to map to same [PHONE_001], got %s", scrubbed)
	}
	if !strings.Contains(scrubbed, "[EMAIL_001]") || !strings.Contains(scrubbed, "[SECRET_001]") {
		t.Fatalf("expected email and bearer secret pseudonyms in %s", scrubbed)
	}
	if strings.Contains(scrubbed, "13812345678") || strings.Contains(scrubbed, "alice@example.com") || strings.Contains(scrubbed, "gnv_secret_token_123456") {
		t.Fatalf("raw PII leaked in scrubbed text: %s", scrubbed)
	}

	// Preceding ISO date must NOT be swallowed into bank card match.
	dateAndCard := "2026-12-26 4532015112830366"
	scrubbedDateCard, changed := ScrubTextPII(dateAndCard, true, vault)
	if !changed || !strings.HasPrefix(scrubbedDateCard, "2026-12-26 [BANKCARD_") {
		t.Fatalf("expected date preserved before bank card pseudonym, got %q", scrubbedDateCard)
	}

	// Hyphenated Luhn card containing 11-digit mobile substring (13812345678) must match as BANKCARD first.
	cardWithMobileDigits := "card=4532-1381-2345-6789"
	scrubbedCard, changed := ScrubTextPII(cardWithMobileDigits, true, vault)
	if !changed || !strings.Contains(scrubbedCard, "card=[BANKCARD_") || strings.Contains(scrubbedCard, "4532-") {
		t.Fatalf("expected full hyphenated card pseudonymized without partial phone split, got %q", scrubbedCard)
	}

	// Bare 86138... and alphanumeric prefix before 86 138... phone spans.
	bare86, changed1 := ScrubTextPII("tel:8613812345678", true, vault)
	prefixed86, changed2 := ScrubTextPII("uid86 13812345678", true, vault)
	if !changed1 || !strings.Contains(bare86, "[PHONE_001]") {
		t.Fatalf("expected bare 8613812345678 scrubbed to [PHONE_001], got %q", bare86)
	}
	if !changed2 || !strings.Contains(prefixed86, "[PHONE_001]") {
		t.Fatalf("expected uid86 13812345678 phone scrubbed to [PHONE_001], got %q", prefixed86)
	}

	// >600-byte RS256/OIDC JWT must be detected by DetectWholeValuePII (4096-byte cap).
	longJWT := "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9." + strings.Repeat("a", 360) + "." + strings.Repeat("b", 340)
	if cat, ok := DetectWholeValuePII(longJWT); !ok || cat != PIICategorySecret {
		t.Fatalf("expected >600B JWT detected as SECRET, got (%q, %v)", cat, ok)
	}
}

func TestConnectionAIFenceResolutionAndLoopbackCheck(t *testing.T) {
	settings := NormalizeAIFenceSettings(AIFenceSettings{
		ProductionAutoFence: true,
		Rules: []ConnectionAIFenceRule{
			{ConnectionID: "conn-local", Mode: FenceModeLocalOnly, BlockExternalMCP: true},
			{ConnectionID: "conn-empty", Mode: FenceModeInherit},
		},
	})
	if len(settings.Rules) != 1 || settings.Rules[0].ConnectionID != "conn-local" {
		t.Fatalf("normalized rules = %#v, want only active rule", settings.Rules)
	}

	prodFence := ResolveEffectiveConnectionFence(settings, "conn-prod-1", "production")
	if !prodFence.IsProduction || !prodFence.ProductionAutoApplied || !prodFence.ForceValueMasking || !prodFence.ForceReadOnly {
		t.Fatalf("production auto-fence not applied: %#v", prodFence)
	}

	localFence := ResolveEffectiveConnectionFence(settings, "conn-local", "dev")
	if localFence.Mode != FenceModeLocalOnly || !localFence.BlockExternalMCP {
		t.Fatalf("explicit local-only rule mismatch: %#v", localFence)
	}

	if !IsLocalLoopbackProvider(ProviderConfig{Type: "openai", BaseURL: "http://127.0.0.1:11434/v1"}) {
		t.Fatal("expected Ollama 127.0.0.1 endpoint to qualify as loopback local provider")
	}
	if !IsLocalLoopbackProvider(ProviderConfig{Type: "custom", BaseURL: "http://localhost:1234/v1"}) {
		t.Fatal("expected LM Studio localhost endpoint to qualify as loopback local provider")
	}
	if IsLocalLoopbackProvider(ProviderConfig{Type: "openai", BaseURL: "https://api.openai.com/v1"}) {
		t.Fatal("cloud OpenAI endpoint must not qualify as loopback local provider")
	}
	if IsLocalLoopbackProvider(ProviderConfig{Type: "custom", AuthMode: "local-cli", APIFormat: "claude-cli", BaseURL: "http://127.0.0.1:8080"}) {
		t.Fatal("cloud CLI provider must not qualify as loopback local provider")
	}
	if IsLocalLoopbackProvider(ProviderConfig{Type: "gonavi-ai", BaseURL: "http://127.0.0.1:11434/v1"}) {
		t.Fatal("gonavi-ai cloud proxy must not qualify as loopback local provider")
	}
	if IsLocalLoopbackProvider(ProviderConfig{Type: "plugin:remote-llm", BaseURL: "http://127.0.0.1:11434/v1"}) {
		t.Fatal("plugin:* provider must not qualify as loopback local provider")
	}
}
