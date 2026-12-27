package main

import (
	"os"
	"strings"
	"testing"
)

func TestWorkflowGateContracts(t *testing.T) {
	cases := []struct {
		path string
		want string
	}{
		{"../../.github/workflows/backend-tests.yml", "name: CI Gate"},
		{"../../.github/workflows/release.yml", "name: Verify CI Gate"},
		{"../../.github/workflows/pr-review.yml", "workflow_run:"},
	}
	for _, tc := range cases {
		data, err := os.ReadFile(tc.path)
		if err != nil {
			t.Fatalf("read %s: %v", tc.path, err)
		}
		if !strings.Contains(string(data), tc.want) {
			t.Fatalf("%s must contain %q; the PR review/gate contract would break", tc.path, tc.want)
		}
	}
}

func TestPRReviewWorkflowDoesNotPassModelSecrets(t *testing.T) {
	data, err := os.ReadFile("../../.github/workflows/pr-review.yml")
	if err != nil {
		t.Fatalf("read pr-review.yml: %v", err)
	}
	content := string(data)
	for _, forbidden := range []string{
		"PR_REVIEW_API_KEY",
		"PR_REVIEW_API_BASE",
		"PR_REVIEW_MODEL",
		"PR_REVIEW_API_PROTOCOL",
		"PR_REVIEW_REASONING_EFFORT",
		"GROQ_API_KEY",
		"GEMINI_API_KEY",
		"OPENROUTER_API_KEY",
	} {
		if strings.Contains(content, forbidden) {
			t.Fatalf("pr-review.yml should not reference removed model env %q", forbidden)
		}
	}
}
