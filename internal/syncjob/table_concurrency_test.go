package syncjob

import (
	"strings"
	"testing"
)

func TestNormalizeAndValidateTableConcurrency(t *testing.T) {
	definition := validValidationTestDefinition()

	normalized := NormalizeDefinition(definition)
	if normalized.Options.TableConcurrency != AutoTableConcurrency {
		t.Fatalf("default table concurrency = %d, want auto (%d)", normalized.Options.TableConcurrency, AutoTableConcurrency)
	}

	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("auto table concurrency rejected: %v", err)
	}

	definition.Options.TableConcurrency = MaxTableConcurrency
	if err := ValidateDefinition(definition); err != nil {
		t.Fatalf("max table concurrency rejected: %v", err)
	}

	definition.Options.TableConcurrency = MaxTableConcurrency + 1
	if err := ValidateDefinition(definition); err == nil || !strings.Contains(err.Error(), "tableConcurrency") {
		t.Fatalf("oversized table concurrency error = %v, want tableConcurrency error", err)
	}

	definition.Options.TableConcurrency = -1
	if err := ValidateDefinition(definition); err == nil || !strings.Contains(err.Error(), "tableConcurrency") {
		t.Fatalf("negative table concurrency error = %v, want tableConcurrency error", err)
	}
}
