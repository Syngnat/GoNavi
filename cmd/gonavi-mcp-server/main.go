package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"GoNavi-Wails/internal/mcpserver"
	"GoNavi-Wails/internal/scriptengine"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil && !isNormalServerExit(err) {
		log.Printf("GoNavi MCP Server 退出: %v", err)
		os.Exit(1)
	}
}

func isNormalServerExit(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, io.EOF)
}

func run(ctx context.Context, args []string) error {
	if len(args) > 0 && strings.TrimSpace(args[0]) == scriptengine.WorkerModeArg {
		return scriptengine.RunWorker(ctx, os.Stdin, os.Stdout)
	}
	if len(args) == 0 {
		return mcpserver.RunAppStdioServer(ctx)
	}

	mode := strings.ToLower(strings.TrimSpace(args[0]))
	switch {
	case mode == "help" || mode == "--help" || mode == "-h":
		mcpserver.WriteAppMCPServerUsage(os.Stdout)
		return nil
	case mode == "stdio" || mode == "--stdio":
		options, err := mcpserver.ParseStdioServerOptions(args[1:])
		if err != nil {
			if errors.Is(err, flag.ErrHelp) {
				mcpserver.WriteStdioServerUsage(os.Stdout)
				return nil
			}
			return err
		}
		return mcpserver.RunAppStdioServerWithOptions(ctx, options)
	case mode == "http" || mode == "--http" || mode == "streamable-http" || mode == "--streamable-http":
		options, err := mcpserver.ParseHTTPServerOptions(args[1:])
		if err != nil {
			if errors.Is(err, flag.ErrHelp) {
				mcpserver.WriteHTTPServerUsage(os.Stdout)
				return nil
			}
			return err
		}
		log.Printf("GoNavi MCP Streamable HTTP Server 启动：addr=%s path=%s schemaOnly=%v accessMode=%s allowNonLoopback=%v", options.Addr, options.Path, options.SchemaOnly, options.AccessMode, options.AllowNonLoopback)
		return mcpserver.RunAppStreamableHTTPServer(ctx, options)
	case mode == "remote-config" || mode == "--remote-config":
		return mcpserver.WriteRemoteMCPClientConfig(os.Stdout, args[1:])
	case strings.HasPrefix(mode, "-"):
		options, err := mcpserver.ParseStdioServerOptions(args)
		if err != nil {
			if errors.Is(err, flag.ErrHelp) {
				mcpserver.WriteStdioServerUsage(os.Stdout)
				return nil
			}
			return err
		}
		return mcpserver.RunAppStdioServerWithOptions(ctx, options)
	default:
		return fmt.Errorf("未知 MCP server 模式: %s（支持 stdio/http/remote-config）", args[0])
	}
}
