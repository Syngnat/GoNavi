package modelsdev

import "testing"

const providerCatalogFixture = `{
  "openai": {
    "id": "openai",
    "name": "OpenAI",
    "models": {
      "gpt-6.3-astra-healthcare": {
        "id": "gpt-6.3-astra-healthcare",
        "name": "GPT-6.3 Astra Healthcare",
        "release_date": "2026-12-11",
        "tool_call": true,
        "reasoning": true,
        "modalities": { "input": ["text", "image"], "output": ["text"] },
        "limit": { "context": 1050000 }
      },
      "gpt-6.3-astra": {
        "id": "gpt-6.3-astra",
        "name": "GPT-6.3 Astra",
        "release_date": "2026-12-11",
        "tool_call": true,
        "reasoning": true,
        "modalities": { "input": ["text", "image"], "output": ["text"] },
        "limit": { "context": 1050000 }
      },
      "gpt-6.2-sol": {
        "id": "gpt-6.2-sol",
        "name": "GPT-6.2 Sol",
        "release_date": "2026-11-17",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 1050000 }
      },
      "gpt-old-deprecated": {
        "id": "gpt-old-deprecated",
        "name": "GPT Old",
        "release_date": "2026-12-20",
        "status": "deprecated",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 128000 }
      },
      "text-embedding-4": {
        "id": "text-embedding-4",
        "name": "Embedding 4",
        "release_date": "2026-12-20",
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 8192 }
      },
      "sora-2": {
        "id": "sora-2",
        "name": "Sora 2",
        "release_date": "2026-12-20",
        "modalities": { "input": ["text"], "output": ["video"] },
        "limit": { "context": 4096 }
      }
    }
  },
  "anthropic": {
    "id": "anthropic",
    "name": "Anthropic",
    "models": {
      "claude-sonnet-5-6": {
        "id": "claude-sonnet-5-6",
        "name": "Claude Sonnet 5.6",
        "release_date": "2026-12-21",
        "tool_call": true,
        "reasoning": true,
        "modalities": { "input": ["text", "image"], "output": ["text"] },
        "limit": { "context": 1000000 }
      },
      "claude-haiku-4-5-20251001": {
        "id": "claude-haiku-4-5-20251001",
        "name": "Claude Haiku 4.5 (Dated)",
        "release_date": "2026-12-22",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 200000 }
      }
    }
  },
  "alibaba-cn": {
    "id": "alibaba-cn",
    "name": "Alibaba (China)",
    "api": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "models": {
      "vanchin/deepseek-v4.1-flash": {
        "id": "vanchin/deepseek-v4.1-flash",
        "name": "Third Party DeepSeek",
        "release_date": "2026-12-14",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 1048576 }
      },
      "qwen4-max": {
        "id": "qwen4-max",
        "name": "Qwen4 Max",
        "release_date": "2026-11-16",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 1000000 }
      }
    }
  },
  "alibaba-coding-plan-cn": {
    "id": "alibaba-coding-plan-cn",
    "name": "Alibaba Coding Plan (China)",
    "api": "https://coding.dashscope.aliyuncs.com/v1",
    "models": {
      "qwen3.7-plus": {
        "id": "qwen3.7-plus",
        "name": "Qwen3.7 Plus",
        "release_date": "2026-06-02",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 1000000 }
      }
    }
  },
  "groq": {
    "id": "groq",
    "name": "Groq",
    "api": "https://api.groq.com/openai/v1",
    "models": {
      "llama-4-scout": {
        "id": "llama-4-scout",
        "name": "Llama 4 Scout",
        "release_date": "2026-10-01",
        "tool_call": true,
        "modalities": { "input": ["text"], "output": ["text"] },
        "limit": { "context": 128000 }
      }
    }
  }
}`

func TestProviderModelsFiltersAndRanksIntelligently(t *testing.T) {
	catalog := mustParse(t, providerCatalogFixture)
	result := catalog.ProviderModels("openai", "", "https://api.openai.com/v1")
	if result.Source != "models-dev-provider" || result.ProviderID != "openai" {
		t.Fatalf("result = %+v", result)
	}
	if result.DefaultModel != "gpt-6.3-astra" {
		t.Fatalf("DefaultModel = %q, want gpt-6.3-astra (general-purpose ahead of healthcare/deprecated)", result.DefaultModel)
	}
	if len(result.Models) != 3 {
		t.Fatalf("len(Models) = %d, want 3 (deprecated/embedding/video excluded): %+v", len(result.Models), result.Models)
	}
	if result.Models[0].ID != "gpt-6.3-astra" || !result.Models[0].Recommended || !result.Models[0].Vision {
		t.Fatalf("Models[0] = %+v", result.Models[0])
	}
	if result.Models[1].ID != "gpt-6.2-sol" {
		t.Fatalf("Models[1] = %+v, want gpt-6.2-sol ahead of healthcare niche variant", result.Models[1])
	}
	if result.Models[2].ID != "gpt-6.3-astra-healthcare" || result.Models[2].Recommended {
		t.Fatalf("Models[2] = %+v, want niche healthcare demoted and not recommended", result.Models[2])
	}
}

func TestProviderModelsRespectsModeNativeBrandHostAndFlagshipFallback(t *testing.T) {
	catalog := mustParse(t, providerCatalogFixture)

	cases := []struct {
		name        string
		preset      string
		mode        string
		baseURL     string
		wantSource  string
		wantDefault string
	}{
		{
			name:        "Anthropic rolling alias beats newer dated snapshot",
			preset:      "anthropic",
			mode:        "api",
			baseURL:     "https://api.anthropic.com",
			wantSource:  "models-dev-provider",
			wantDefault: "claude-sonnet-5-6",
		},
		{
			name:        "Qwen Bailian prioritizes native qwen models ahead of third-party hosted",
			preset:      "qwen-bailian",
			mode:        "bailian",
			baseURL:     "https://dashscope.aliyuncs.com/apps/anthropic",
			wantSource:  "models-dev-provider",
			wantDefault: "qwen4-max",
		},
		{
			name:        "Qwen Coding Plan selects coding plan catalog",
			preset:      "qwen-bailian",
			mode:        "coding-plan",
			baseURL:     "https://coding.dashscope.aliyuncs.com/apps/anthropic",
			wantSource:  "models-dev-provider",
			wantDefault: "qwen3.7-plus",
		},
		{
			name:        "Custom provider matches third-party host automatically",
			preset:      "custom",
			mode:        "",
			baseURL:     "https://api.groq.com/openai/v1",
			wantSource:  "models-dev-host",
			wantDefault: "llama-4-scout",
		},
		{
			name:        "Relay gateway (A6API) receives curated cross-lab flagship models",
			preset:      "custom",
			mode:        "",
			baseURL:     "https://a6api.cc/v1",
			wantSource:  "models-dev-flagship",
			wantDefault: "gpt-6.3-astra",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := catalog.ProviderModels(tc.preset, tc.mode, tc.baseURL)
			if got.Source != tc.wantSource {
				t.Fatalf("Source = %q, want %q (%+v)", got.Source, tc.wantSource, got)
			}
			if got.DefaultModel != tc.wantDefault {
				t.Fatalf("DefaultModel = %q, want %q (%+v)", got.DefaultModel, tc.wantDefault, got)
			}
		})
	}
}
