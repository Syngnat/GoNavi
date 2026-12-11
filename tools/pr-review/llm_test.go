package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestModelUserPromptTruncatesLargeDiff(t *testing.T) {
	files := []FileChange{
		{Filename: "a.go", Patch: strings.Repeat("a", maxModelDiffRunes/2)},
		{Filename: "b.go", Patch: strings.Repeat("b", maxModelDiffRunes)},
	}
	prompt := modelUserPrompt(files)
	if !strings.Contains(prompt, "[后续 diff 已截断]") {
		t.Fatal("large diff should be truncated")
	}
	if strings.Contains(prompt, "b.go") {
		t.Fatal("later file should not be sent after the limit")
	}
	if len([]rune(prompt)) > maxModelDiffRunes+200 {
		t.Fatalf("prompt is %d runes, over the bounded budget", len([]rune(prompt)))
	}
}

func TestCustomEndpointReadsResponsesProtocol(t *testing.T) {
	endpoints := freeModelEndpoints(func(key string) string {
		switch key {
		case "PR_REVIEW_API_KEY":
			return "test-key"
		case "PR_REVIEW_API_BASE":
			return "https://api.mistral.ai/v1"
		case "PR_REVIEW_MODEL":
			return "deepseek-v4-1-flash-1017"
		case "PR_REVIEW_API_PROTOCOL":
			return "responses"
		case "PR_REVIEW_REASONING_EFFORT":
			return "max"
		default:
			return ""
		}
	})
	if len(endpoints) != 1 {
		t.Fatalf("endpoints = %#v", endpoints)
	}
	if endpoints[0].Protocol != "responses" || endpoints[0].Model != "deepseek-v4-1-flash-1017" || endpoints[0].ReasoningEffort != "max" {
		t.Fatalf("endpoint = %#v", endpoints[0])
	}
}

type reviewRoundTripper func(*http.Request) (*http.Response, error)

func (fn reviewRoundTripper) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

func TestReviewRequestBodyCarriesMistralGatewayMetadata(t *testing.T) {
	for _, tc := range []struct {
		baseURL  string
		protocol string
		want     bool
	}{
		{"https://api.mistral.ai/v1", "responses", true},
		{"https://api.mistral.ai/v1", "chat", true},
		{"https://api.openai.com/v1", "responses", false},
		{"https://api.openai.com/v1", "chat", false},
	} {
		t.Run(tc.baseURL+"/"+tc.protocol, func(t *testing.T) {
			var payload map[string]any
			client := &http.Client{Transport: reviewRoundTripper(func(request *http.Request) (*http.Response, error) {
				wantPath := "/chat/completions"
				if tc.protocol == "responses" {
					wantPath = "/responses"
				}
				if !strings.HasSuffix(request.URL.Path, wantPath) {
					t.Fatalf("path = %q, want suffix %q", request.URL.Path, wantPath)
				}
				if err := json.NewDecoder(request.Body).Decode(&payload); err != nil {
					t.Fatal(err)
				}
				responseBody := `{"output":[{"type":"message","content":[{"type":"output_text","text":"{\"summary\":\"ok\",\"findings\":[]}"}]}]}`
				if tc.protocol != "responses" {
					responseBody = `{"choices":[{"message":{"content":"{\"summary\":\"ok\",\"findings\":[]}"}}]}`
				}
				return &http.Response{
					StatusCode: 200,
					Header:     make(http.Header),
					Body:       io.NopCloser(strings.NewReader(responseBody)),
				}, nil
			})}
			_, _, err := reviewWithModelOptions(
				context.Background(), client, tc.baseURL, "test-key", "deepseek-v4-1-flash-1017",
				[]FileChange{{Filename: "a.go", Patch: "@@ -1 +1 @@\n-a\n+b\n"}},
				modelRequestOptions{Protocol: tc.protocol, ReasoningEffort: "max"},
			)
			if err != nil {
				t.Fatal(err)
			}
			metadata, ok := payload["metadata"].(map[string]any)
			if !tc.want {
				if ok {
					t.Fatalf("unexpected metadata for %s: %#v", tc.baseURL, metadata)
				}
				return
			}
			if !ok || metadata["call_source"] != "vibe_code" {
				t.Fatalf("metadata = %#v", payload["metadata"])
			}
		})
	}
}

func TestMistralGatewayMetadata(t *testing.T) {
	cases := []struct {
		baseURL string
		want    bool
	}{
		{"https://api.mistral.ai/v1", true},
		{"https://api.mistral.ai", true},
		{"https://eu.api.mistral.ai/v1", true},
		{"https://api.mistral.ai.example/v1", false},
		{"https://api.mistral.ai.evil/v1", false},
		{"https://api.openai.com/v1", false},
		{"https://api.groq.com/openai/v1", false},
		{"", false},
	}
	for _, tc := range cases {
		metadata := mistralGatewayMetadata(tc.baseURL)
		if got := metadata != nil; got != tc.want {
			t.Errorf("mistralGatewayMetadata(%q) present=%v, want %v", tc.baseURL, got, tc.want)
			continue
		}
		if tc.want && metadata["call_source"] != "vibe_code" {
			t.Errorf("mistralGatewayMetadata(%q) = %#v", tc.baseURL, metadata)
		}
	}
}

func TestReviewWithResponsesParsesOutputText(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/responses" {
			t.Fatalf("path = %q", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["instructions"] != modelSystemPrompt || body["input"] == "" {
			t.Fatalf("unexpected body: %#v", body)
		}
		reasoning, ok := body["reasoning"].(map[string]any)
		if !ok || reasoning["effort"] != "max" {
			t.Fatalf("reasoning = %#v", body["reasoning"])
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"output": []map[string]any{{
				"type": "message",
				"content": []map[string]string{{
					"type": "output_text",
					"text": `前言 {"summary":"未发现缺陷","findings":[]} 后记`,
				}},
			}},
		})
	}))
	defer server.Close()

	files := []FileChange{{Filename: "a.go", Patch: "@@ -1 +1 @@\n-old\n+new\n"}}
	summary, findings, err := reviewWithModelOptions(
		context.Background(), server.Client(), server.URL, "test-key", "deepseek-v4-1-flash-1017", files,
		modelRequestOptions{Protocol: "responses", ReasoningEffort: "max"},
	)
	if err != nil {
		t.Fatal(err)
	}
	if summary != "未发现缺陷" || len(findings) != 0 {
		t.Fatalf("summary=%q findings=%#v", summary, findings)
	}
}

func TestModelFindingsAcceptsFileAndDetail(t *testing.T) {
	files := []FileChange{{Filename: "a.go", Patch: "@@ -1 +1,2 @@\n keep\n+next\n"}}
	findings := modelFindings([]modelFinding{{
		File:       "a.go",
		Line:       2,
		Title:      "标题",
		Detail:     "具体问题",
		Suggestion: "改成这样",
	}}, files)
	if len(findings) != 1 {
		t.Fatalf("findings = %#v", findings)
	}
	if findings[0].Path != "a.go" || findings[0].Line != 2 {
		t.Fatalf("finding = %#v", findings[0])
	}
	if !strings.Contains(findings[0].Message, "具体问题") || !strings.Contains(findings[0].Message, "改成这样") {
		t.Fatalf("message = %q", findings[0].Message)
	}
}
