package aiservice

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/provider"
	"GoNavi-Wails/internal/ai/runharness"
)

// SQLArenaCandidateInput specifies one provider + model contender in the SQL Eval Arena.
type SQLArenaCandidateInput struct {
	ProviderID string `json:"providerId"`
	Model      string `json:"model,omitempty"`
}

// SQLArenaRequest configures a side-by-side multi-model SQL evaluation run.
type SQLArenaRequest struct {
	ConnectionID    string                   `json:"connectionId,omitempty"`
	EnvironmentType string                   `json:"environmentType,omitempty"`
	DBName          string                   `json:"dbName,omitempty"`
	Dialect         string                   `json:"dialect,omitempty"`
	Question        string                   `json:"question"`
	SchemaHint      string                   `json:"schemaHint,omitempty"`
	Candidates      []SQLArenaCandidateInput `json:"candidates"`
	ExecuteReadOnly bool                     `json:"executeReadOnly"`
}

// SQLArenaCandidateResult records generation metrics and optional read-only execution proof for one contender.
type SQLArenaCandidateResult struct {
	ProviderID         string `json:"providerId"`
	ProviderName       string `json:"providerName"`
	Model              string `json:"model"`
	Status             string `json:"status"`
	Error              string `json:"error,omitempty"`
	SQL                string `json:"sql,omitempty"`
	LatencyMs          int64  `json:"latencyMs"`
	PromptTokens       int    `json:"promptTokens"`
	CompletionTokens   int    `json:"completionTokens"`
	TotalTokens        int    `json:"totalTokens"`
	ReadOnlyVerified   bool   `json:"readOnlyVerified"`
	ExecutionSucceeded bool   `json:"executionSucceeded"`
	ExecutionError     string `json:"executionError,omitempty"`
	RowsReturned       int    `json:"rowsReturned"`
}

// SQLArenaReport summarizes a completed multi-model SQL benchmark.
type SQLArenaReport struct {
	Question          string                    `json:"question"`
	ConnectionID      string                    `json:"connectionId,omitempty"`
	Dialect           string                    `json:"dialect"`
	RecommendedWinner string                    `json:"recommendedWinner,omitempty"`
	Results           []SQLArenaCandidateResult `json:"results"`
}

var (
	reArenaFencedSQL = regexp.MustCompile("(?is)```(?:sql)?\\s*(.+?)\\s*```")
	arenaChatCaller  = func(ctx context.Context, cfg ai.ProviderConfig, req ai.ChatRequest) (*ai.ChatResponse, error) {
		p, err := provider.NewProvider(cfg)
		if err != nil {
			return nil, err
		}
		return p.Chat(ctx, req)
	}
)

// AIRunSQLModelArena benchmarks 1..4 configured models in parallel on the same
// database SQL question, enforcing connection privacy fences and optionally
// verifying each generated query via read-only execution.
func (s *Service) AIRunSQLModelArena(req SQLArenaRequest) (SQLArenaReport, error) {
	if s == nil {
		return SQLArenaReport{}, errors.New("AI Service is nil")
	}
	question := strings.TrimSpace(req.Question)
	if question == "" {
		return SQLArenaReport{}, errors.New("arena question is required")
	}
	if len(req.Candidates) == 0 {
		return SQLArenaReport{}, errors.New("at least one candidate model is required")
	}
	candidates := req.Candidates
	if len(candidates) > 4 {
		candidates = candidates[:4]
	}

	ctx, cancel := context.WithTimeout(s.agentLifecycleContext(), 45*time.Second)
	defer cancel()

	connID := strings.TrimSpace(req.ConnectionID)
	envType := strings.TrimSpace(req.EnvironmentType)
	dialect := strings.TrimSpace(req.Dialect)
	var fence ai.EffectiveConnectionFence
	if connID != "" {
		if storedEnv, storedDialect := s.lookupSavedConnectionEnvAndDialect(ctx, connID); storedEnv != "" || storedDialect != "" {
			if storedEnv != "" {
				envType = storedEnv
			}
			if dialect == "" && storedDialect != "" {
				dialect = storedDialect
			}
		}
		req.EnvironmentType = envType
		fence = s.AIResolveConnectionFence(connID, envType)
		if fence.Mode == ai.FenceModeDisabled {
			return SQLArenaReport{}, errors.New(s.serviceText("ai_service.privacy_fence.error.disabled", nil))
		}
	}

	if dialect == "" {
		dialect = "mysql"
	}

	results := make([]SQLArenaCandidateResult, len(candidates))
	var wg sync.WaitGroup
	for idx, cand := range candidates {
		wg.Add(1)
		go func(slot int, input SQLArenaCandidateInput) {
			defer wg.Done()
			results[slot] = s.evaluateOneArenaCandidate(ctx, req, fence, dialect, question, input)
		}(idx, cand)
	}
	wg.Wait()

	report := SQLArenaReport{
		Question:          question,
		ConnectionID:      connID,
		Dialect:           dialect,
		Results:           results,
		RecommendedWinner: pickArenaWinner(results),
	}
	return report, nil
}

func (s *Service) evaluateOneArenaCandidate(
	ctx context.Context,
	req SQLArenaRequest,
	fence ai.EffectiveConnectionFence,
	dialect string,
	question string,
	input SQLArenaCandidateInput,
) SQLArenaCandidateResult {
	provID := strings.TrimSpace(input.ProviderID)
	selected, localizer, found := s.selectAgentProvider(provID)
	if !found || strings.TrimSpace(selected.ID) == "" {
		return SQLArenaCandidateResult{
			ProviderID: provID,
			Model:      strings.TrimSpace(input.Model),
			Status:     "error",
			Error:      fmt.Sprintf("provider %q not found", provID),
		}
	}
	modelName := strings.TrimSpace(input.Model)
	if modelName == "" {
		modelName = strings.TrimSpace(selected.Model)
	}
	res := SQLArenaCandidateResult{
		ProviderID:   selected.ID,
		ProviderName: selected.Name,
		Model:        modelName,
	}

	if connID := strings.TrimSpace(req.ConnectionID); connID != "" {
		if fenceErr := s.checkProviderAgainstConnectionFence(connID, req.EnvironmentType, selected.ID); fenceErr != nil {
			res.Status = "blocked"
			res.Error = fenceErr.Error()
			return res
		}
	}

	var resolved ai.ProviderConfig
	var err error
	if isBuiltinAIProviderConfig(selected) {
		resolved, err = s.resolveBuiltinAIProvider(selected, localizer)
	} else {
		resolved, err = s.resolveProviderConfigSecrets(selected)
	}
	if err != nil {
		res.Status = "error"
		res.Error = err.Error()
		return res
	}
	if modelName != "" {
		resolved.Model = modelName
	}

	sysPrompt := fmt.Sprintf(
		"You are an expert %s SQL engineer. Return ONLY one read-only SELECT or WITH SQL query inside a ```sql fenced block with no DDL or DML.",
		dialect,
	)
	userPrompt := question
	if hint := strings.TrimSpace(req.SchemaHint); hint != "" {
		userPrompt = "Schema context:\n" + hint + "\n\nQuestion:\n" + question
	}

	started := time.Now()
	chatResp, chatErr := arenaChatCaller(ctx, resolved, ai.ChatRequest{
		Messages: []ai.Message{
			{Role: "system", Content: sysPrompt},
			{Role: "user", Content: userPrompt},
		},
		Temperature: 0.1,
		MaxTokens:   800,
	})
	res.LatencyMs = time.Since(started).Milliseconds()
	if chatErr != nil {
		res.Status = "error"
		res.Error = chatErr.Error()
		return res
	}

	res.PromptTokens = chatResp.TokensUsed.PromptTokens
	res.CompletionTokens = chatResp.TokensUsed.CompletionTokens
	res.TotalTokens = chatResp.TokensUsed.TotalTokens
	if res.TotalTokens == 0 {
		res.TotalTokens = (len(userPrompt)+len(chatResp.Content))/4 + 1
	}

	sqlText := extractArenaSQL(chatResp.Content)
	res.SQL = sqlText
	res.ReadOnlyVerified = isArenaSQLStrictlyReadOnly(sqlText)
	res.Status = "succeeded"

	if req.ExecuteReadOnly && strings.TrimSpace(req.ConnectionID) != "" && fence.Mode != ai.FenceModeSchemaOnly {
		if !res.ReadOnlyVerified {
			res.ExecutionError = "generated SQL is empty or not strictly read-only SELECT/WITH"
			return res
		}
		verifyCtx := withInternalToolLocalityOverride(ctx, ai.IsLocalLoopbackProvider(selected))
		rows, execErr := s.verifyArenaSQLViaCatalog(verifyCtx, req.ConnectionID, req.DBName, sqlText)
		if execErr != nil {
			res.ExecutionError = execErr.Error()
		} else {
			res.ExecutionSucceeded = true
			res.RowsReturned = rows
		}
	}
	return res
}

func (s *Service) verifyArenaSQLViaCatalog(ctx context.Context, connectionID, dbName, sqlText string) (int, error) {
	s.agentMu.RLock()
	catalog := s.agentToolCatalog
	s.agentMu.RUnlock()
	if catalog == nil {
		return 0, errors.New("agent tool catalog unavailable")
	}
	_, executor, err := catalog.Resolve(ctx, "execute_sql")
	if err != nil {
		return 0, err
	}
	rawArgs, _ := json.Marshal(map[string]any{
		"connectionId":     connectionID,
		"dbName":           dbName,
		"sql":              sqlText,
		"maxRowsPerResult": 10,
	})
	execRes, err := executor.Execute(ctx, runharness.ToolExecutionRequest{
		ToolName:  "execute_sql",
		Effect:    runharness.ToolEffectReadOnly,
		Arguments: rawArgs,
	})
	if err != nil {
		return 0, err
	}
	if execRes.Status != "completed" {
		return 0, fmt.Errorf("tool execution status=%s", execRes.Status)
	}
	var decoded struct {
		Results []struct {
			Rows []map[string]any `json:"rows"`
		} `json:"results"`
	}
	encodedVal, _ := json.Marshal(execRes.Value)
	if json.Unmarshal(encodedVal, &decoded) == nil && len(decoded.Results) > 0 {
		return len(decoded.Results[0].Rows), nil
	}
	return 0, nil
}

func (s *Service) lookupSavedConnectionEnvAndDialect(ctx context.Context, connectionID string) (string, string) {
	var all struct {
		Connections []patrolConnMeta `json:"connections"`
	}
	lookupCtx := withInternalToolLocalityOverride(ctx, true)
	if err := s.callCatalogReadOnlyJSON(lookupCtx, "get_connections", map[string]any{}, &all); err != nil {
		return "", ""
	}
	for _, item := range all.Connections {
		if item.ID == connectionID {
			return strings.TrimSpace(item.EnvironmentType), strings.TrimSpace(item.Type)
		}
	}
	return "", ""
}

func extractArenaSQL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if m := reArenaFencedSQL.FindStringSubmatch(trimmed); len(m) > 1 {
		return strings.TrimSpace(m[1])
	}
	return trimmed
}

func isArenaSQLStrictlyReadOnly(sqlText string) bool {
	clean := strings.TrimSpace(strings.TrimRight(sqlText, "; \t\r\n"))
	if clean == "" || strings.Contains(clean, ";") {
		return false
	}
	upper := strings.ToUpper(clean)
	if !(strings.HasPrefix(upper, "SELECT ") || strings.HasPrefix(upper, "WITH ") || strings.HasPrefix(upper, "EXPLAIN ")) {
		return false
	}
	for _, forbidden := range []string{" INSERT ", " UPDATE ", " DELETE ", " DROP ", " ALTER ", " TRUNCATE ", " GRANT ", " REVOKE ", " INTO OUTFILE"} {
		if strings.Contains(" "+upper+" ", forbidden) {
			return false
		}
	}
	return true
}

func pickArenaWinner(results []SQLArenaCandidateResult) string {
	bestIdx := -1
	bestScore := -1
	var bestLatency int64 = 1<<62 - 1

	for i, r := range results {
		if r.Status != "succeeded" || !r.ReadOnlyVerified {
			continue
		}
		score := 1
		if r.ExecutionSucceeded {
			score = 2
		}
		if score > bestScore || (score == bestScore && r.LatencyMs < bestLatency) {
			bestScore = score
			bestLatency = r.LatencyMs
			bestIdx = i
		}
	}
	if bestIdx < 0 {
		return ""
	}
	return results[bestIdx].ProviderID + "::" + results[bestIdx].Model
}
