package aiservice

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/logger"
)

// startMCPHTTPProcessForOptions 优先使用宿主注入的进程内实现；它不可用或
// 启动失败时回退到独立子进程，保证 MCP 功能不受宿主能力影响。
func startMCPHTTPProcessForOptions(ctx context.Context, options mcpHTTPProcessStartOptions, textLookup mcpHTTPTextLookup) (mcpHTTPProcess, error) {
	if startMCPHTTPInProcess != nil {
		process, err := startMCPHTTPInProcess(ctx, options)
		if err == nil {
			return process, nil
		}
		logger.Warnf("进程内 MCP HTTP 服务启动失败，回退到子进程：%v", err)
	}
	return startMCPHTTPProcess(ctx, options, textLookup)
}

func startMCPHTTPCommandProcess(ctx context.Context, options mcpHTTPProcessStartOptions, textLookup mcpHTTPTextLookup) (mcpHTTPProcess, error) {
	executable, err := os.Executable()
	if err != nil {
		return nil, localizeMCPHTTPError(textLookup, "ai_service.backend.error.mcp_http_executable_resolve_failed", nil, err)
	}
	command, args, err := resolveMCPHTTPCommand(executable, options, textLookup)
	if err != nil {
		return nil, localizeMCPHTTPError(textLookup, "ai_service.backend.error.mcp_http_executable_resolve_failed", nil, err)
	}
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
	}
	// 子进程生命周期只由 Stop/Shutdown 取消，不绑 Wails OnStartup ctx。
	// 启动阶段 ctx 若被替换或短暂取消，否则会把刚拉起的 MCP HTTP 一起杀掉。
	processCtx, cancel := context.WithCancel(context.Background())
	cmd := exec.CommandContext(processCtx, command, args...)
	cmd.Env = append(os.Environ(), "GONAVI_MCP_HTTP_TOKEN="+options.Token)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}

	process := &mcpHTTPCommandProcess{
		cancel: cancel,
		cmd:    cmd,
		done:   make(chan struct{}),
	}
	go process.wait()
	return process, nil
}

// resolveMCPHTTPCommand keeps the production command as
// "<GoNavi> mcp-server http ..." while redirecting a Wails development build
// to its independent MCP server binary. The latter is deliberately not
// GoNavi-dev.exe because Wails must replace that file on every backend reload.
func resolveMCPHTTPCommand(executablePath string, options mcpHTTPProcessStartOptions, textLookup mcpHTTPTextLookup) (string, []string, error) {
	command, prefixArgs, err := resolveLocalMCPCommand(executablePath, mcpClientInstallTextFunc(textLookup))
	if err != nil {
		return "", nil, err
	}

	args := make([]string, 0, len(prefixArgs)+10)
	args = append(args, prefixArgs...)
	args = append(args, "http", "--addr", options.Addr, "--path", options.Path)
	if options.SchemaOnly {
		args = append(args, "--schema-only")
	} else if mode := strings.TrimSpace(options.AccessMode); mode != "" && mode != "full" {
		args = append(args, "--access-mode", mode)
	}
	if allowed := normalizeMCPAllowedConnectionIDs(options.AllowedConnectionIDs); len(allowed) > 0 {
		args = append(args, "--allow-connections", strings.Join(allowed, ","))
	}
	if options.ExposeWorkspaceContext {
		args = append(args, "--expose-workspace")
	}
	if options.ExposePluginTools {
		args = append(args, "--expose-plugins")
	}
	return command, args, nil
}

type mcpHTTPCommandProcess struct {
	cancel context.CancelFunc
	cmd    *exec.Cmd
	done   chan struct{}
	mu     sync.Mutex
	err    error
}

func (p *mcpHTTPCommandProcess) Done() <-chan struct{} {
	return p.done
}

func (p *mcpHTTPCommandProcess) Stop(ctx context.Context) error {
	if p == nil {
		return nil
	}
	select {
	case <-p.done:
		return p.waitErr()
	default:
	}
	if p.cancel != nil {
		p.cancel()
	}
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case <-p.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (p *mcpHTTPCommandProcess) Wait() error {
	if p == nil {
		return nil
	}
	<-p.done
	return p.waitErr()
}

func (p *mcpHTTPCommandProcess) wait() {
	err := p.cmd.Wait()
	p.mu.Lock()
	p.err = err
	p.mu.Unlock()
	close(p.done)
}

func (p *mcpHTTPCommandProcess) waitErr() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.err
}

func waitForMCPHTTPReady(ctx context.Context, process mcpHTTPProcess, status ai.MCPHTTPServerStatus, textLookup mcpHTTPTextLookup) error {
	readyCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	healthErrCh := make(chan error, 1)
	go func() {
		healthErrCh <- waitMCPHTTPHealth(readyCtx, buildMCPHTTPURL(status.Addr, "/healthz"), textLookup)
	}()

	select {
	case err := <-healthErrCh:
		return firstMCPHTTPReadyError(process, err, textLookup)
	case <-process.Done():
		return mcpHTTPProcessExitError(process, textLookup)
	case <-readyCtx.Done():
		return firstMCPHTTPReadyError(process, readyCtx.Err(), textLookup)
	}
}

func firstMCPHTTPReadyError(process mcpHTTPProcess, err error, textLookup mcpHTTPTextLookup) error {
	select {
	case <-process.Done():
		return mcpHTTPProcessExitError(process, textLookup)
	default:
		return err
	}
}

func mcpHTTPProcessExitError(process mcpHTTPProcess, textLookup mcpHTTPTextLookup) error {
	if process != nil {
		if err := process.Wait(); err != nil {
			return err
		}
	}
	return fmt.Errorf("%s", localizeMCPHTTPText(textLookup, "ai_service.backend.error.mcp_http_subprocess_exited", nil))
}

func waitMCPHTTPHealthEndpoint(ctx context.Context, healthURL string, textLookup mcpHTTPTextLookup) error {
	client := http.Client{Timeout: 300 * time.Millisecond}
	var lastErr error
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, healthURL, nil)
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return nil
			}
			lastErr = fmt.Errorf("%s", localizeMCPHTTPText(textLookup, "ai_service.backend.error.mcp_http_health_status_failed", map[string]any{
				"statusCode": resp.StatusCode,
			}))
		} else {
			lastErr = err
		}

		select {
		case <-ctx.Done():
			if lastErr != nil {
				return lastErr
			}
			return ctx.Err()
		case <-time.After(120 * time.Millisecond):
		}
	}
}
