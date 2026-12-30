package aiservice

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/shared/i18n"
)

func TestAITestProviderModelProbesTargetModelWithHeadersAndExtraBody(t *testing.T) {
	var capturedPath string
	var capturedTenant string
	var capturedBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedPath = r.URL.Path
		capturedTenant = r.Header.Get("X-Tenant")
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &capturedBody)

		if capturedBody["model"] == "gpt-missing" {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"message":"model gpt-missing does not exist"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"pong"}}]}`))
	}))
	defer srv.Close()

	service := newProviderManagementTestService(t)
	okResult := service.AITestProviderModel(ai.ProviderConfig{
		Type:    "openai",
		APIKey:  "sk-probe-valid",
		BaseURL: srv.URL + "/v1",
		Model:   "gpt-target-1",
		Headers: map[string]string{
			"X-Tenant": "team-a",
		},
		ExtraBody: map[string]any{
			"enable_thinking": false,
		},
	})
	if okResult["success"] != true || okResult["checkKind"] != "model-response" || okResult["modelVerified"] != true {
		t.Fatalf("expected verified model-response result, got %#v", okResult)
	}
	if capturedPath != "/v1/chat/completions" {
		t.Fatalf("expected chat completions probe path, got %q", capturedPath)
	}
	if capturedTenant != "team-a" {
		t.Fatalf("expected custom header X-Tenant=team-a, got %q", capturedTenant)
	}
	if capturedBody["model"] != "gpt-target-1" || capturedBody["enable_thinking"] != false {
		t.Fatalf("expected model and ExtraBody on probe wire, got %#v", capturedBody)
	}

	failResult := service.AITestProviderModel(ai.ProviderConfig{
		Type:    "openai",
		APIKey:  "sk-probe-valid",
		BaseURL: srv.URL + "/v1",
		Model:   "gpt-missing",
	})
	if failResult["success"] != false || failResult["modelVerified"] != false || failResult["checkKind"] != "none" {
		t.Fatalf("expected failed unverified probe for missing model, got %#v", failResult)
	}

	t.Run("gemini probe sends custom headers and extra body and redacts query key on failure", func(t *testing.T) {
		var gmHeader string
		var gmBody map[string]any
		gmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gmHeader = r.Header.Get("X-Gemini-Tenant")
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &gmBody)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"role":"model","parts":[{"text":"pong"}]}}]}`))
		}))
		defer gmSrv.Close()

		gmRes := service.AITestProviderModel(ai.ProviderConfig{
			Type:    "gemini",
			APIKey:  "gm-secret-999999",
			BaseURL: gmSrv.URL,
			Model:   "gemini-2.5-pro",
			Headers: map[string]string{"X-Gemini-Tenant": "team-g"},
			ExtraBody: map[string]any{
				"custom_probe_flag": true,
			},
		})
		if gmRes["success"] != true || gmRes["checkKind"] != "model-response" || gmRes["modelVerified"] != true {
			t.Fatalf("expected verified Gemini model probe, got %#v", gmRes)
		}
		if gmHeader != "team-g" || gmBody["custom_probe_flag"] != true {
			t.Fatalf("expected Gemini header & ExtraBody on probe wire, got header=%q body=%#v", gmHeader, gmBody)
		}

		// Force a transport error on a closed server and ensure Gemini ?key= is redacted from UI message.
		gmSrv.Close()
		errRes := service.AITestProviderModel(ai.ProviderConfig{
			Type:    "gemini",
			APIKey:  "gm-secret-999999",
			BaseURL: gmSrv.URL,
			Model:   "gemini-2.5-pro",
		})
		msg, _ := errRes["message"].(string)
		if errRes["success"] != false || strings.Contains(msg, "gm-secret-999999") {
			t.Fatalf("expected failed probe with redacted query key, got %#v", errRes)
		}
	})

	t.Run("anthropic probe sends custom headers and extra body", func(t *testing.T) {
		var antHeader string
		var antBody map[string]any
		antSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			antHeader = r.Header.Get("X-Anthropic-Route")
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &antBody)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"text","text":"pong"}]}`))
		}))
		defer antSrv.Close()

		antRes := service.AITestProviderModel(ai.ProviderConfig{
			Type:      "anthropic",
			APIKey:    "sk-ant-probe",
			BaseURL:   antSrv.URL,
			Model:     "claude-sonnet-4-6",
			Headers:   map[string]string{"X-Anthropic-Route": "edge-1"},
			ExtraBody: map[string]any{"metadata": map[string]any{"user_id": "probe"}},
		})
		if antRes["success"] != true || antRes["modelVerified"] != true {
			t.Fatalf("expected verified Anthropic model probe, got %#v", antRes)
		}
		meta, _ := antBody["metadata"].(map[string]any)
		if antHeader != "edge-1" || meta["user_id"] != "probe" {
			t.Fatalf("expected Anthropic header & ExtraBody on probe wire, got header=%q body=%#v", antHeader, antBody)
		}
	})

	t.Run("custom openai-responses probe routes via apiFormat with minimum max_output_tokens", func(t *testing.T) {
		var respPath string
		var respHeader string
		var respBody map[string]any
		respSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			respPath = r.URL.Path
			respHeader = r.Header.Get("X-Custom-Resp")
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &respBody)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"id":"resp_1","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"pong"}]}]}`))
		}))
		defer respSrv.Close()

		res := service.AITestProviderModel(ai.ProviderConfig{
			Type:      "custom",
			APIFormat: "openai-responses",
			APIKey:    "sk-custom-resp",
			BaseURL:   respSrv.URL + "/v1",
			Model:     "gpt-5-codex",
			Headers:   map[string]string{"X-Custom-Resp": "resp-gw"},
			ExtraBody: map[string]any{"service_tier": "flex"},
		})
		if res["success"] != true || res["checkKind"] != "model-response" || res["modelVerified"] != true {
			t.Fatalf("expected verified custom openai-responses probe, got %#v", res)
		}
		maxOut, _ := respBody["max_output_tokens"].(float64)
		if respPath != "/v1/responses" || respHeader != "resp-gw" || respBody["service_tier"] != "flex" || maxOut < 16 {
			t.Fatalf("unexpected openai-responses probe wire: path=%q header=%q body=%#v", respPath, respHeader, respBody)
		}
	})
}

func TestFetchGeminiModelsForwardsCustomHeaders(t *testing.T) {
	var capturedGateway string
	var capturedQueryKey string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedGateway = r.Header.Get("X-Custom-Gateway")
		capturedQueryKey = r.URL.Query().Get("key")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"models":[{"name":"models/gemini-2.5-pro"},{"name":"models/gemini-2.5-flash"}]}`))
	}))
	defer srv.Close()

	localizer, err := i18n.NewLocalizer("en-US")
	if err != nil {
		t.Fatalf("NewLocalizer returned error: %v", err)
	}
	models, err := fetchGeminiModels(ai.ProviderConfig{
		Type:    "gemini",
		APIKey:  "gm-key-123",
		BaseURL: srv.URL,
		Headers: map[string]string{
			"X-Custom-Gateway": "gw-1",
		},
	}, localizer)
	if err != nil {
		t.Fatalf("fetchGeminiModels returned error: %v", err)
	}
	if capturedGateway != "gw-1" {
		t.Fatalf("expected custom header X-Custom-Gateway=gw-1, got %q", capturedGateway)
	}
	if capturedQueryKey != "gm-key-123" {
		t.Fatalf("expected Gemini query key gm-key-123, got %q", capturedQueryKey)
	}
	want := []string{"gemini-2.5-pro", "gemini-2.5-flash"}
	if !reflect.DeepEqual(models, want) {
		t.Fatalf("expected models %v, got %v", want, models)
	}

	// Transport failure when listing Gemini models must redact ?key= from the error string.
	srv.Close()
	_, failErr := fetchGeminiModels(ai.ProviderConfig{
		Type:    "gemini",
		APIKey:  "gm-key-123",
		BaseURL: srv.URL,
	}, localizer)
	if failErr == nil || strings.Contains(failErr.Error(), "gm-key-123") {
		t.Fatalf("expected failed Gemini model fetch with redacted query key, got %v", failErr)
	}
}

func TestProviderConfigStoreRoundTripsExtraBodyAndClearsOnBuiltinAI(t *testing.T) {
	configStore := newProviderConfigStore(t.TempDir(), failOnUseSecretStore{})
	extra := map[string]any{
		"enable_thinking": false,
		"chat_template_kwargs": map[string]any{
			"budget": float64(512),
		},
	}

	err := configStore.Save(ProviderConfigStoreSnapshot{
		Providers: []ai.ProviderConfig{
			{
				ID:        "openai-extra",
				Type:      "openai",
				Name:      "OpenAI Extra",
				APIKey:    "sk-test-extra",
				BaseURL:   "https://api.openai.com/v1",
				Model:     "gpt-4o",
				ExtraBody: extra,
			},
			{
				ID:   builtinAIProviderID,
				Type: "openai",
				Name: "GoNavi AI",
				ExtraBody: map[string]any{
					"should_be_cleared": true,
				},
			},
		},
		ActiveProvider: "openai-extra",
		SafetyLevel:    ai.PermissionReadOnly,
		ContextLevel:   ai.ContextSchemaOnly,
	})
	if err != nil {
		t.Fatalf("configStore.Save failed: %v", err)
	}

	loaded, err := configStore.Load()
	if err != nil {
		t.Fatalf("configStore.Load failed: %v", err)
	}
	byID := make(map[string]ai.ProviderConfig, len(loaded.Providers))
	for _, p := range loaded.Providers {
		byID[p.ID] = p
	}
	if !reflect.DeepEqual(byID["openai-extra"].ExtraBody, extra) {
		t.Fatalf("expected ExtraBody round-trip %#v, got %#v", extra, byID["openai-extra"].ExtraBody)
	}
	if len(byID[builtinAIProviderID].ExtraBody) != 0 {
		t.Fatalf("expected builtin AI ExtraBody to be cleared, got %#v", byID[builtinAIProviderID].ExtraBody)
	}
}
