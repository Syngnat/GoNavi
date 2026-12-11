package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// Free OpenAI-compatible endpoints used by this job reject large requests
// (Groq answered a 50k-rune diff with HTTP 413). Static rules still scan the
// whole diff; only the optional semantic pass is bounded.
const maxModelDiffRunes = 12000

type modelReview struct {
	Summary  string         `json:"summary"`
	Findings []modelFinding `json:"findings"`
}

type modelFinding struct {
	Path       string `json:"path"`
	File       string `json:"file"`
	Line       int    `json:"line"`
	Severity   string `json:"severity"`
	Message    string `json:"message"`
	Title      string `json:"title"`
	Detail     string `json:"detail"`
	Suggestion string `json:"suggestion"`
}

type modelEndpoint struct {
	Name            string
	BaseURL         string
	APIKey          string
	Model           string
	Protocol        string
	ReasoningEffort string
}

// freeModelEndpoints 按 coco-framework-agent 的方式接 OpenAI 兼容接口。
// 显式配置优先；否则使用已填写的免费额度密钥，顺序为 Groq、Gemini、OpenRouter。
// 免费档模型 ID 会下线（返回 HTTP 404），失效时按 provider 文档换现役模型。
func freeModelEndpoints(env func(string) string) []modelEndpoint {
	if env == nil {
		return nil
	}
	if key := strings.TrimSpace(env("PR_REVIEW_API_KEY")); key != "" {
		return []modelEndpoint{customModelEndpoint(env, key)}
	}
	var endpoints []modelEndpoint
	if key := strings.TrimSpace(env("GROQ_API_KEY")); key != "" {
		endpoints = append(endpoints, modelEndpoint{
			Name: "groq", BaseURL: "https://api.groq.com/openai/v1", APIKey: key, Model: "openai/gpt-oss-120b", Protocol: "chat",
		})
	}
	if key := strings.TrimSpace(env("GEMINI_API_KEY")); key != "" {
		endpoints = append(endpoints, modelEndpoint{
			Name: "gemini", BaseURL: "https://generativelanguage.googleapis.com/v1beta/openai", APIKey: key, Model: "gemini-2.5-flash", Protocol: "chat",
		})
	}
	if key := strings.TrimSpace(env("OPENROUTER_API_KEY")); key != "" {
		endpoints = append(endpoints, modelEndpoint{
			Name: "openrouter", BaseURL: "https://openrouter.ai/api/v1", APIKey: key, Model: "meta-llama/llama-3.3-70b-instruct:free", Protocol: "chat",
		})
	}
	return endpoints
}

func customModelEndpoint(env func(string) string, key string) modelEndpoint {
	baseURL := strings.TrimSpace(env("PR_REVIEW_API_BASE"))
	if baseURL == "" {
		baseURL = "https://api.openai.com/v1"
	}
	model := strings.TrimSpace(env("PR_REVIEW_MODEL"))
	if model == "" {
		model = "gpt-4o-mini"
	}
	return modelEndpoint{
		Name: "custom", BaseURL: baseURL, APIKey: key, Model: model,
		Protocol:        normalizeProtocol(env("PR_REVIEW_API_PROTOCOL")),
		ReasoningEffort: strings.TrimSpace(env("PR_REVIEW_REASONING_EFFORT")),
	}
}

// reviewWithFreeModels 依次尝试可用的免费或自定义模型。都失败时返回最后一个错误。
// 成功时一并返回端点标签（如 groq · openai/gpt-oss-120b），供变更概览展示。
func reviewWithFreeModels(ctx context.Context, client *http.Client, env func(string) string, files []FileChange) (string, []Finding, string, error) {
	endpoints := freeModelEndpoints(env)
	if len(endpoints) == 0 {
		return "", nil, "", nil
	}
	var lastErr error
	for _, endpoint := range endpoints {
		summary, findings, err := reviewWithModelOptions(ctx, client, endpoint.BaseURL, endpoint.APIKey, endpoint.Model, files, modelRequestOptions{
			Protocol:        endpoint.Protocol,
			ReasoningEffort: endpoint.ReasoningEffort,
		})
		if err == nil {
			return summary, findings, endpoint.Name + " · " + endpoint.Model, nil
		}
		lastErr = fmt.Errorf("%s: %w", endpoint.Name, err)
	}
	return "", nil, "", lastErr
}

// mistralGatewayMetadata marks requests routed through Mistral's gateway. That gateway rejects
// unlabelled calls, so without it the review job presents a valid key and still gets HTTP 401.
func mistralGatewayMetadata(baseURL string) map[string]string {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil {
		return nil
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "api.mistral.ai" && !strings.HasSuffix(host, ".mistral.ai") {
		return nil
	}
	return map[string]string{"call_source": "vibe_code"}
}

func normalizeProtocol(protocol string) string {
	if strings.EqualFold(strings.TrimSpace(protocol), "responses") {
		return "responses"
	}
	return "chat"
}

type modelRequestOptions struct {
	Protocol        string
	ReasoningEffort string
}

// reviewWithModel 把 diff 交给 OpenAI 兼容接口。失败时返回错误，调用方仍发布规约评审。
// protocols 为空时保持旧的 chat/completions 行为，避免破坏已有调用方。
func reviewWithModel(ctx context.Context, client *http.Client, baseURL, apiKey, model string, files []FileChange, protocols ...string) (string, []Finding, error) {
	opts := modelRequestOptions{}
	if len(protocols) > 0 {
		opts.Protocol = protocols[0]
	}
	return reviewWithModelOptions(ctx, client, baseURL, apiKey, model, files, opts)
}

func reviewWithModelOptions(ctx context.Context, client *http.Client, baseURL, apiKey, model string, files []FileChange, opts modelRequestOptions) (string, []Finding, error) {
	if strings.TrimSpace(apiKey) == "" {
		return "", nil, nil
	}
	if client == nil {
		// Max reasoning on a 12k-rune diff can take minutes; the job's own
		// 10-minute timeout remains the hard upper bound.
		client = &http.Client{Timeout: 300 * time.Second}
	}
	model = strings.TrimSpace(model)
	if model == "" {
		model = "openai/gpt-oss-120b"
	}
	protocol := normalizeProtocol(opts.Protocol)
	reasoningEffort := strings.TrimSpace(opts.ReasoningEffort)
	payload := map[string]any{"model": model}
	endpointPath := "/chat/completions"
	if protocol == "responses" {
		payload["instructions"] = modelSystemPrompt
		payload["input"] = modelUserPrompt(files)
		payload["text"] = map[string]any{"format": map[string]string{"type": "json_object"}}
		if reasoningEffort != "" {
			payload["reasoning"] = map[string]string{"effort": reasoningEffort}
		}
		endpointPath = "/responses"
	} else {
		payload["messages"] = []map[string]string{
			{"role": "system", "content": modelSystemPrompt},
			{"role": "user", "content": modelUserPrompt(files)},
		}
		payload["response_format"] = map[string]string{"type": "json_object"}
		if reasoningEffort != "" {
			payload["reasoning_effort"] = reasoningEffort
		}
	}
	if metadata := mistralGatewayMetadata(baseURL); metadata != nil {
		payload["metadata"] = metadata
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", nil, err
	}
	endpoint := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if endpoint == "" {
		endpoint = "https://api.openai.com/v1"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint+endpointPath, bytes.NewReader(body))
	if err != nil {
		return "", nil, err
	}
	// 只暴露可核对的信息：端点、模型、是否带 metadata、密钥指纹（SHA-256 前 8 位）。
	// 401 时凭这一行就能区分「密钥不是这一把」与「网关不认这套参数」。
	keyDigest := sha256.Sum256([]byte(apiKey))
	fmt.Fprintf(os.Stderr, "model request: %s model=%s metadata=%v key=%s\n", endpoint+endpointPath, model, payload["metadata"], hex.EncodeToString(keyDigest[:4]))
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "GoNavi-PR-Review")
	req.Header.Set("HTTP-Referer", "https://github.com/Syngnat/GoNavi")
	req.Header.Set("X-Title", "GoNavi PR Review")
	resp, err := client.Do(req)
	if err != nil {
		return "", nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		// Surface the provider's own message: a bare status code cannot tell an expired key
		// from a missing gateway parameter, and this job's failures are only visible here.
		return "", nil, fmt.Errorf("模型接口返回 HTTP %d：%s", resp.StatusCode, clipText(string(raw), 240))
	}
	if protocol == "responses" {
		return parseResponsesReview(raw, files)
	}
	return parseModelReview(raw, files)
}

func parseModelReview(raw []byte, files []FileChange) (string, []Finding, error) {
	var envelope struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return "", nil, fmt.Errorf("解析模型响应失败")
	}
	if len(envelope.Choices) == 0 {
		return "", nil, fmt.Errorf("模型没有返回内容")
	}
	return parseReviewText(envelope.Choices[0].Message.Content, files)
}

func parseResponsesReview(raw []byte, files []FileChange) (string, []Finding, error) {
	var envelope struct {
		OutputText string `json:"output_text"`
		Output     []struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return "", nil, fmt.Errorf("解析模型响应失败")
	}
	var text strings.Builder
	if strings.TrimSpace(envelope.OutputText) != "" {
		text.WriteString(envelope.OutputText)
	}
	var fallback []string
	for _, item := range envelope.Output {
		if item.Type != "" && item.Type != "message" {
			continue
		}
		for _, content := range item.Content {
			if strings.TrimSpace(content.Text) == "" {
				continue
			}
			if content.Type == "" || content.Type == "output_text" {
				if text.Len() > 0 {
					text.WriteString("\n")
				}
				text.WriteString(content.Text)
			} else {
				fallback = append(fallback, content.Text)
			}
		}
	}
	if text.Len() == 0 && len(fallback) > 0 {
		text.WriteString(strings.Join(fallback, "\n"))
	}
	if text.Len() == 0 {
		return "", nil, fmt.Errorf("模型没有返回内容")
	}
	return parseReviewText(text.String(), files)
}

func parseReviewText(text string, files []FileChange) (string, []Finding, error) {
	text = strings.TrimSpace(text)
	start := strings.Index(text, "{")
	end := strings.LastIndex(text, "}")
	if start >= 0 && end > start {
		text = text[start : end+1]
	}
	var parsed modelReview
	if err := json.Unmarshal([]byte(text), &parsed); err != nil {
		return "", nil, fmt.Errorf("模型没有返回 JSON")
	}
	return strings.TrimSpace(clipText(parsed.Summary, 2000)), modelFindings(parsed.Findings, files), nil
}

func modelFindings(items []modelFinding, files []FileChange) []Finding {
	allowed := changedPaths(files)
	var findings []Finding
	for _, item := range items {
		message := strings.TrimSpace(item.Message)
		if message == "" {
			message = strings.TrimSpace(item.Detail)
		}
		if message == "" {
			message = strings.TrimSpace(item.Title)
		}
		if suggestion := strings.TrimSpace(item.Suggestion); suggestion != "" {
			if message == "" {
				message = suggestion
			} else {
				message += " 建议：" + suggestion
			}
		}
		if message == "" {
			continue
		}
		path := strings.TrimSpace(item.Path)
		if path == "" {
			path = strings.TrimSpace(item.File)
		}
		line := item.Line
		if _, ok := allowed[path]; !ok {
			path = "整体"
			line = 0
		} else if !lineInDiff(path, line, files) {
			line = 0
		}
		findings = append(findings, Finding{
			Path: path, Line: line, Severity: severityWarning, Rule: "model-review",
			Message: clipText(message, 500),
		})
		if len(findings) == 8 {
			break
		}
	}
	return findings
}

func changedPaths(files []FileChange) map[string]struct{} {
	paths := make(map[string]struct{}, len(files))
	for _, file := range files {
		paths[file.Filename] = struct{}{}
	}
	return paths
}

func lineInDiff(filename string, line int, files []FileChange) bool {
	if line <= 0 {
		return false
	}
	for _, file := range files {
		if file.Filename != filename {
			continue
		}
		for _, added := range addedLines(file.Patch) {
			if added.Line == line {
				return true
			}
		}
	}
	return false
}

func modelUserPrompt(files []FileChange) string {
	var b strings.Builder
	b.WriteString("请评审下面的 pull request diff。\n")
	used := 0
	for _, file := range files {
		if strings.TrimSpace(file.Patch) == "" {
			continue
		}
		chunk := fmt.Sprintf("\nFILE %s\n%s\n", file.Filename, file.Patch)
		if used+len([]rune(chunk)) > maxModelDiffRunes {
			b.WriteString("\n[后续 diff 已截断]\n")
			break
		}
		b.WriteString(chunk)
		used += len([]rune(chunk))
	}
	return b.String()
}

func clipText(value string, max int) string {
	runes := []rune(value)
	if len(runes) <= max {
		return value
	}
	return string(runes[:max]) + "…"
}

const modelSystemPrompt = `你是 GoNavi 的代码评审。GoNavi 是 Wails v3 + Go + React 的数据源工作台。
只根据 diff 找具体缺陷：逻辑错误、安全问题（密码/DSN 进日志、绕过只读或生产确认）、
以及这些规约：绑定层保持薄、不要手改 frontend/wailsjs、用户可见文案走 i18n、
禁止继续膨胀 QueryEditor.tsx、App.tsx、store.ts、DataGrid.tsx、Sidebar.tsx、methods_file.go、methods_db.go、app.go。
不要评论格式、命名偏好或已经明显正确的代码。用简体中文。
只返回 JSON：{"summary":"一段总评","findings":[{"path":"仓库相对路径","line":新增行号或0,"severity":"warning","message":"问题与原因"}]}。
没有问题时 findings 为空数组，summary 写明未发现缺陷。`
