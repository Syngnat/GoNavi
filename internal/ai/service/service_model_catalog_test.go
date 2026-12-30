package aiservice

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/ai"
)

const modelCatalogTestPayload = `{
  "anthropic": {
    "models": {
      "claude-fable-5-1": { "id": "claude-fable-5-1", "name": "Claude Fable 5.1", "limit": { "context": 1000000 } }
    }
  },
  "anyrouter": {
    "models": {
      "claude-fable-5-1-reversed": { "id": "claude-fable-5-1-reversed", "canonical_model_id": "claude-fable-5-1", "name": "Fable 5.1 反向代理", "limit": { "context": 1000000 } }
    }
  }
}`

func useModelCatalogServer(t *testing.T, payload string, status int) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.WriteHeader(status)
		if status == http.StatusOK {
			_, _ = writer.Write([]byte(payload))
		}
	}))
	t.Cleanup(server.Close)
	previous := modelCatalogSource
	modelCatalogSource = server.URL
	t.Cleanup(func() {
		modelCatalogSource = previous
		ai.SetModelContextCatalog(nil)
		ai.SetModelContextCatalogLoader(nil)
	})
}

func newCatalogTestService(t *testing.T) *Service {
	t.Helper()
	service := NewService()
	service.configDir = t.TempDir()
	return service
}

func TestAIResolveModelCatalogEnrichesGatewayModelIDs(t *testing.T) {
	useModelCatalogServer(t, modelCatalogTestPayload, http.StatusOK)
	service := newCatalogTestService(t)

	result := service.AIResolveModelCatalog([]string{" claude-fable-5-1-reversed ", "claude-fable-5-1-reversed", "", "unknown-model"})
	if result["success"] != true || result["available"] != true {
		t.Fatalf("result = %+v, want success 且 available", result)
	}
	if result["total"] != 2 {
		t.Fatalf("total = %v, want 2（去重并跳过空白）", result["total"])
	}
	entries, ok := result["entries"].([]ModelCatalogEntry)
	if !ok {
		t.Fatalf("entries 类型 = %T", result["entries"])
	}
	if len(entries) != 1 {
		t.Fatalf("entries = %+v, want 只含目录命中的那条", entries)
	}
	if entries[0].ID != "claude-fable-5-1-reversed" || entries[0].Name != "Fable 5.1 反向代理" || entries[0].ContextWindow != 1000000 {
		t.Fatalf("entries[0] = %+v", entries[0])
	}
	if result["matched"] != 1 || result["stale"] != false || result["fetchedAt"] == "" {
		t.Fatalf("result = %+v", result)
	}

	// 目录装载后应同步注入 ai 包：内置供应商的窗口解析也要跟着用上。
	// 规则表认得的模型用目录把窗口调大，同时保留规则表里的档位；
	// 规则表没有的模型则由目录给出真实窗口。
	profile := ai.ResolveModelContextProfile("claude-fable-5-1-reversed")
	if profile.DefaultWindow != 1000000 {
		t.Fatalf("目录兜底窗口 = %d, want 1000000", profile.DefaultWindow)
	}
	if len(profile.Options) != 2 || profile.Options[0] != 1000000 || profile.Options[1] != 200000 {
		t.Fatalf("档位 = %v, want [1000000 200000]", profile.Options)
	}
	curated := ai.ResolveModelContextProfile("deepseek-v4-pro")
	if curated.DefaultWindow != 1000000 || len(curated.Options) != 1 {
		t.Fatalf("规则表结果 = %+v, want 保持 1M 固定档", curated)
	}
}

func TestAIResolveModelCatalogFallsBackWhenCatalogUnavailable(t *testing.T) {
	useModelCatalogServer(t, "", http.StatusInternalServerError)
	service := newCatalogTestService(t)

	result := service.AIResolveModelCatalog([]string{"claude-fable-5-1"})
	if result["success"] != false || result["available"] != false {
		t.Fatalf("result = %+v, want 明确报告目录不可用", result)
	}
	if message, _ := result["error"].(string); message == "" {
		t.Fatal("目录不可用时应给出可展示的说明")
	}
	if entries, ok := result["entries"].([]ModelCatalogEntry); !ok || len(entries) != 0 {
		t.Fatalf("entries = %#v, want 空列表而不是 nil", result["entries"])
	}
}

func TestAIListProviderCatalogModelsReturnsRankedModels(t *testing.T) {
	useModelCatalogServer(t, `{
	  "openai": {
	    "id": "openai",
	    "name": "OpenAI",
	    "models": {
	      "gpt-6.3-astra": { "id": "gpt-6.3-astra", "name": "GPT-6.3 Astra", "release_date": "2026-12-11", "tool_call": true, "limit": { "context": 1050000 } },
	      "gpt-old": { "id": "gpt-old", "name": "GPT Old", "status": "deprecated", "limit": { "context": 128000 } }
	    }
	  }
	}`, http.StatusOK)
	service := newCatalogTestService(t)

	result := service.AIListProviderCatalogModels("openai", "", "https://api.openai.com/v1")
	if result["success"] != true || result["available"] != true {
		t.Fatalf("result = %+v", result)
	}
	if result["source"] != "models-dev-provider" || result["defaultModel"] != "gpt-6.3-astra" {
		t.Fatalf("result = %+v", result)
	}
}

func TestAIResolveModelCatalogWithEmptyInputSkipsNetwork(t *testing.T) {
	useModelCatalogServer(t, modelCatalogTestPayload, http.StatusOK)
	service := newCatalogTestService(t)

	result := service.AIResolveModelCatalog([]string{"  ", ""})
	if result["success"] != true || result["available"] != false {
		t.Fatalf("result = %+v, want 空输入直接返回", result)
	}
	if got, _ := result["total"].(int); got != 0 {
		t.Fatalf("total = %v, want 0", result["total"])
	}
}

func TestNormalizeCatalogModelIDs(t *testing.T) {
	long := make([]byte, 300)
	for index := range long {
		long[index] = 'a'
	}
	cases := []struct {
		name  string
		input []string
		want  []string
	}{
		{name: "去空白与重复", input: []string{" a ", "A", "b"}, want: []string{"a", "b"}},
		{name: "跳过空串与超长 ID", input: []string{"", "  ", string(long), "c"}, want: []string{"c"}},
		{name: "空输入返回空切片", input: nil, want: []string{}},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			got := normalizeCatalogModelIDs(testCase.input)
			if len(got) != len(testCase.want) {
				t.Fatalf("got = %v, want %v", got, testCase.want)
			}
			for index := range got {
				if got[index] != testCase.want[index] {
					t.Fatalf("got = %v, want %v", got, testCase.want)
				}
			}
		})
	}
}

func TestRegisterLazyModelCatalogLoadsOnlyOnFirstModelLookup(t *testing.T) {
	var hits int
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		hits++
		writer.WriteHeader(http.StatusOK)
		_, _ = writer.Write([]byte(modelCatalogTestPayload))
	}))
	t.Cleanup(server.Close)
	previous := modelCatalogSource
	modelCatalogSource = server.URL
	t.Cleanup(func() {
		modelCatalogSource = previous
		ai.SetModelContextCatalog(nil)
		ai.SetModelContextCatalogLoader(nil)
	})

	service := newCatalogTestService(t)
	RegisterLazyModelCatalog(service)
	if hits != 0 {
		t.Fatalf("RegisterLazyModelCatalog eagerly fetched catalog (%d hits)", hits)
	}

	profile := ai.ResolveModelContextProfile("claude-fable-5-1-reversed")
	if hits != 1 {
		t.Fatalf("expected lazy catalog fetch on first model lookup, got %d hits", hits)
	}
	if profile.DefaultWindow != 1000000 {
		t.Fatalf("lazy resolved window = %d, want 1000000", profile.DefaultWindow)
	}
}

func TestRegisterLazyModelCatalogDoesNotDeadlockWhileServiceLockHeld(t *testing.T) {
	useModelCatalogServer(t, modelCatalogTestPayload, http.StatusOK)

	service := newCatalogTestService(t)
	service.providers = []ai.ProviderConfig{
		{
			ID:            "custom-provider",
			Name:          "Custom",
			Type:          "custom",
			Model:         "claude-fable-5-1-reversed",
			ContextWindow: 500_000,
			BaseURL:       "https://example.invalid/v1",
		},
	}
	RegisterLazyModelCatalog(service)

	done := make(chan error, 1)
	go func() {
		// persistMCPHTTPServerConfig acquires service.mu.Lock() and calls saveConfig(),
		// which invokes ai.ResolveModelContextProfile for every saved provider.
		// Previously modelCatalogConfigDir() re-entered service.mu.RLock() and deadlocked
		// ServiceStartup() on macOS/Windows whenever MCP HTTP server auto-restore was enabled.
		done <- service.persistMCPHTTPServerConfig(ai.MCPHTTPServerConfig{
			Enabled: true,
			Addr:    "127.0.0.1:8765",
			Path:    "/mcp",
		})
	}()

	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("persistMCPHTTPServerConfig returned error: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("deadlock: lazy model catalog lookup hung while service.mu.Lock() was held")
	}
}

func TestConfigStoreLoadWithDefaultContextWindowDoesNotLoadLazyModelCatalog(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(modelCatalogTestPayload))
	}))
	t.Cleanup(server.Close)

	previous := modelCatalogSource
	modelCatalogSource = server.URL
	ai.SetModelContextCatalog(nil)
	ai.SetModelContextCatalogLoader(nil)
	t.Cleanup(func() {
		modelCatalogSource = previous
		ai.SetModelContextCatalog(nil)
		ai.SetModelContextCatalogLoader(nil)
	})

	service := newCatalogTestService(t)
	RegisterLazyModelCatalog(service)

	store := NewProviderConfigStore(service.getConfigDir(), nil)
	if err := store.Save(ProviderConfigStoreSnapshot{
		Providers: []ai.ProviderConfig{
			{
				ID:      "default-window-provider",
				Name:    "Default Window",
				Type:    "custom",
				Model:   "claude-fable-5-1-reversed",
				BaseURL: "https://example.invalid/v1",
			},
		},
		MCPHTTPServer: ai.MCPHTTPServerConfig{
			Enabled: true,
			Addr:    "127.0.0.1:8765",
			Path:    "/mcp",
		},
	}); err != nil {
		t.Fatalf("store.Save failed: %v", err)
	}

	if _, err := store.Load(); err != nil {
		t.Fatalf("store.Load failed: %v", err)
	}
	if hits.Load() != 0 {
		t.Fatalf("expected default ContextWindow=0 save/load to avoid eager model catalog load, got %d hits", hits.Load())
	}
}

func TestPersistMCPHTTPServerConfigSkipsRedundantSaveWhenUnchanged(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(modelCatalogTestPayload))
	}))
	t.Cleanup(server.Close)

	previous := modelCatalogSource
	modelCatalogSource = server.URL
	ai.SetModelContextCatalog(nil)
	ai.SetModelContextCatalogLoader(nil)
	t.Cleanup(func() {
		modelCatalogSource = previous
		ai.SetModelContextCatalog(nil)
		ai.SetModelContextCatalogLoader(nil)
	})

	service := newCatalogTestService(t)
	service.providers = []ai.ProviderConfig{
		{
			ID:            "custom-provider",
			Name:          "Custom",
			Type:          "custom",
			Model:         "claude-fable-5-1-reversed",
			ContextWindow: 500_000,
			BaseURL:       "https://example.invalid/v1",
		},
	}
	existing := normalizeMCPHTTPServerConfig(ai.MCPHTTPServerConfig{
		Enabled: true,
		Addr:    "127.0.0.1:8765",
		Path:    "/mcp",
	})
	service.mcpHTTPConfig = existing
	RegisterLazyModelCatalog(service)

	if err := service.persistMCPHTTPServerConfig(existing); err != nil {
		t.Fatalf("persistMCPHTTPServerConfig failed: %v", err)
	}
	if hits.Load() != 0 {
		t.Fatalf("expected unchanged MCP HTTP config not to trigger saveConfig / lazy model catalog load, got %d hits", hits.Load())
	}
}
