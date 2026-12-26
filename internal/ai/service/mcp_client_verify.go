package aiservice

import (
	"context"
	"fmt"
	"net/http"
	"os/exec"
	"sort"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	localMCPVerifyTimeout   = 10 * time.Second
	localMCPVerifyWaitDelay = 2 * time.Second
)

// verifyLocalMCPServerFunc allows unit tests to stub real process/network handshakes.
var verifyLocalMCPServerFunc = verifyLocalMCPServerDefault

// AIVerifyLocalMCPServer 对当前 GoNavi MCP 服务（stdio 或本机 Streamable HTTP）执行真实协议握手并枚举可用工具。
func (s *Service) AIVerifyLocalMCPServer(req ai.MCPVerifyRequest) ai.MCPVerifyResult {
	ctx := s.agentLifecycleContext()
	if ctx == nil {
		ctx = context.Background()
	}
	verifyCtx, cancel := context.WithTimeout(ctx, localMCPVerifyTimeout)
	defer cancel()
	return verifyLocalMCPServerFunc(verifyCtx, s, req)
}

func verifyLocalMCPServerDefault(ctx context.Context, s *Service, req ai.MCPVerifyRequest) ai.MCPVerifyResult {
	transport := strings.ToLower(strings.TrimSpace(req.Transport))
	if transport == "" {
		transport = "stdio"
	}
	started := time.Now()
	if transport != "stdio" && transport != "http" {
		return ai.MCPVerifyResult{
			Success:   false,
			Transport: transport,
			LatencyMs: time.Since(started).Milliseconds(),
			Message: mcpClientInstallText(s.serviceText, "ai.service.mcp_client.install.unsupported_transport", map[string]any{
				"transport": strings.TrimSpace(req.Transport),
			}),
		}
	}
	if transport == "http" {
		httpStatus, err := s.requireLocalMCPHTTPStatusForInstall()
		if err != nil {
			return ai.MCPVerifyResult{
				Success:   false,
				Transport: "http",
				LatencyMs: time.Since(started).Milliseconds(),
				Message:   err.Error(),
			}
		}
		return verifyMCPViaTransport(ctx, "http", httpStatus.URL, &mcp.StreamableClientTransport{
			Endpoint: httpStatus.URL,
			HTTPClient: &http.Client{
				Timeout: localMCPVerifyTimeout,
				Transport: &mcpBearerRoundTripper{
					base:          http.DefaultTransport,
					authorization: httpStatus.AuthorizationHeader,
				},
			},
		}, started, s.serviceText)
	}

	command, baseArgs, err := resolveCurrentLocalMCPCommand(s.serviceText)
	if err != nil {
		return ai.MCPVerifyResult{
			Success:   false,
			Transport: "stdio",
			LatencyMs: time.Since(started).Milliseconds(),
			Message:   err.Error(),
		}
	}
	args := buildScopedMCPStdioArgs(baseArgs, req.AccessMode, req.AllowedConnectionIDs)
	runCtx, runCancel := context.WithCancel(ctx)
	defer runCancel()
	cmd := exec.CommandContext(runCtx, command, args...)
	cmd.WaitDelay = localMCPVerifyWaitDelay
	endpoint := strings.TrimSpace(strings.Join(append([]string{command}, args...), " "))
	return verifyMCPViaTransportWithCancel(runCtx, runCancel, "stdio", endpoint, &mcp.CommandTransport{Command: cmd}, started, s.serviceText)
}

func verifyMCPViaTransport(ctx context.Context, transportName string, endpoint string, transport mcp.Transport, started time.Time, text mcpClientInstallTextFunc) ai.MCPVerifyResult {
	return verifyMCPViaTransportWithCancel(ctx, nil, transportName, endpoint, transport, started, text)
}

func verifyMCPViaTransportWithCancel(ctx context.Context, cancelFn context.CancelFunc, transportName string, endpoint string, transport mcp.Transport, started time.Time, text mcpClientInstallTextFunc) ai.MCPVerifyResult {
	client := mcp.NewClient(&mcp.Implementation{
		Name:    "gonavi-mcp-verifier",
		Version: "1.0.0",
	}, nil)
	session, err := client.Connect(ctx, transport, nil)
	if err != nil {
		if cancelFn != nil {
			cancelFn()
		}
		return ai.MCPVerifyResult{
			Success:   false,
			Transport: transportName,
			Endpoint:  endpoint,
			LatencyMs: time.Since(started).Milliseconds(),
			Message:   mcpClientInstallText(text, "ai.service.mcp_client.verify.failed", map[string]any{"detail": err.Error()}),
		}
	}
	defer func() {
		// Cancel child transport context before closing so a hung child exits promptly.
		if cancelFn != nil {
			cancelFn()
		}
		_ = session.Close()
	}()

	toolsResult, err := session.ListTools(ctx, &mcp.ListToolsParams{})
	if err != nil {
		return ai.MCPVerifyResult{
			Success:   false,
			Transport: transportName,
			Endpoint:  endpoint,
			LatencyMs: time.Since(started).Milliseconds(),
			Message:   mcpClientInstallText(text, "ai.service.mcp_client.verify.failed", map[string]any{"detail": err.Error()}),
		}
	}
	names := make([]string, 0, len(toolsResult.Tools))
	for _, tool := range toolsResult.Tools {
		if name := strings.TrimSpace(tool.Name); name != "" {
			names = append(names, name)
		}
	}
	sort.Strings(names)

	serverName := ""
	serverVersion := ""
	if initResult := session.InitializeResult(); initResult != nil && initResult.ServerInfo != nil {
		serverName = strings.TrimSpace(initResult.ServerInfo.Name)
		serverVersion = strings.TrimSpace(initResult.ServerInfo.Version)
	}
	latencyMs := time.Since(started).Milliseconds()
	return ai.MCPVerifyResult{
		Success:       true,
		Transport:     transportName,
		Endpoint:      endpoint,
		ServerName:    serverName,
		ServerVersion: serverVersion,
		LatencyMs:     latencyMs,
		ToolCount:     len(names),
		ToolNames:     names,
		Message: mcpClientInstallText(text, "ai.service.mcp_client.verify.success", map[string]any{
			"count":   fmt.Sprintf("%d", len(names)),
			"latency": fmt.Sprintf("%d", latencyMs),
		}),
	}
}

type mcpBearerRoundTripper struct {
	base          http.RoundTripper
	authorization string
}

func (rt *mcpBearerRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	if auth := strings.TrimSpace(rt.authorization); auth != "" {
		clone.Header.Set("Authorization", auth)
	}
	base := rt.base
	if base == nil {
		base = http.DefaultTransport
	}
	return base.RoundTrip(clone)
}
