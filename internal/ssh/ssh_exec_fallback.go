package ssh

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

const sshExecStderrLimit = 4096

var errSSHExecDeadlineUnsupported = errors.New("ssh: exec tunnel: deadline not supported")

func dialSSHExecTunnel(ctx context.Context, client *ssh.Client, network, address string) (net.Conn, error) {
	host, port, err := sshExecEndpoint(network, address)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	session, err := client.NewSession()
	if err != nil {
		return nil, fmt.Errorf("open SSH exec session: %w", err)
	}
	stdin, err := session.StdinPipe()
	if err != nil {
		_ = session.Close()
		return nil, fmt.Errorf("open SSH exec stdin: %w", err)
	}
	stdout, err := session.StdoutPipe()
	if err != nil {
		_ = session.Close()
		return nil, fmt.Errorf("open SSH exec stdout: %w", err)
	}
	stderr := &sshExecStderr{}
	session.Stderr = stderr

	command := buildSSHExecTunnelCommand(host, port)
	started := make(chan error, 1)
	go func() {
		started <- session.Start(command)
	}()
	select {
	case <-ctx.Done():
		_ = session.Close()
		<-started
		return nil, ctx.Err()
	case startErr := <-started:
		if startErr != nil {
			_ = session.Close()
			return nil, fmt.Errorf("start SSH exec tunnel: %w", startErr)
		}
	}

	conn := &sshExecConn{
		session:    session,
		stdin:      stdin,
		stdout:     stdout,
		stderr:     stderr,
		remoteAddr: sshExecAddr{network: network, address: address},
		done:       make(chan struct{}),
	}
	go func() { conn.finish(session.Wait()) }()
	return conn, nil
}

func sshExecEndpoint(network, address string) (string, int, error) {
	if network != "tcp" && network != "tcp4" {
		return "", 0, fmt.Errorf("SSH execution-channel fallback does not support network %q", network)
	}
	host, portText, err := net.SplitHostPort(address)
	if err != nil {
		return "", 0, fmt.Errorf("invalid SSH fallback target %q: %w", address, err)
	}
	if !isSafeSSHExecHost(host) {
		return "", 0, fmt.Errorf("SSH execution-channel fallback does not support target host %q", host)
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port < 1 || port > 65535 {
		return "", 0, fmt.Errorf("invalid SSH fallback target port %q", portText)
	}
	return host, port, nil
}

func isSafeSSHExecHost(host string) bool {
	if host == "" || len(host) > 253 {
		return false
	}
	for index, char := range host {
		isAlphaNumeric := (char >= 'a' && char <= 'z') ||
			(char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9')
		if index == 0 {
			if !isAlphaNumeric {
				return false
			}
			continue
		}
		if !isAlphaNumeric && char != '.' && char != '-' && char != '_' {
			return false
		}
	}
	return true
}

func buildSSHExecTunnelCommand(host string, port int) string {
	quotedHost := shellQuote(host)
	portText := strconv.Itoa(port)
	return strings.Join([]string{
		"if command -v nc >/dev/null 2>&1; then exec nc " + quotedHost + " " + portText + ";",
		"elif command -v ncat >/dev/null 2>&1; then exec ncat " + quotedHost + " " + portText + ";",
		"elif command -v busybox >/dev/null 2>&1; then exec busybox nc " + quotedHost + " " + portText + ";",
		"else echo 'GoNavi SSH exec fallback: nc, ncat, or busybox nc is required' >&2; exit 127; fi",
	}, " ")
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\\''") + "'"
}

type sshExecAddr struct {
	network string
	address string
}

func (a sshExecAddr) Network() string {
	return a.network
}

func (a sshExecAddr) String() string {
	return a.address
}

type sshExecStderr struct {
	mu  sync.Mutex
	buf []byte
}

func (b *sshExecStderr) Write(payload []byte) (int, error) {
	originalLength := len(payload)
	if b == nil {
		return originalLength, nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	remaining := sshExecStderrLimit - len(b.buf)
	if remaining > 0 {
		if len(payload) > remaining {
			payload = payload[:remaining]
		}
		b.buf = append(b.buf, payload...)
	}
	return originalLength, nil
}

func (b *sshExecStderr) String() string {
	if b == nil {
		return ""
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return strings.TrimSpace(string(b.buf))
}

type sshExecConn struct {
	session    *ssh.Session
	stdin      io.WriteCloser
	stdout     io.Reader
	stderr     *sshExecStderr
	remoteAddr net.Addr

	closeWriteOnce sync.Once
	closeWriteErr  error
	closeOnce      sync.Once
	closeErr       error
	done           chan struct{}

	waitMu  sync.Mutex
	waitErr error
}

func (c *sshExecConn) finish(err error) {
	c.waitMu.Lock()
	c.waitErr = err
	c.waitMu.Unlock()
	close(c.done)
}

func (c *sshExecConn) Read(payload []byte) (int, error) {
	n, err := c.stdout.Read(payload)
	if n == 0 && err != nil {
		return 0, c.wrapIOError(err)
	}
	return n, err
}

func (c *sshExecConn) Write(payload []byte) (int, error) {
	n, err := c.stdin.Write(payload)
	if err != nil {
		return n, c.wrapIOError(err)
	}
	return n, nil
}

func (c *sshExecConn) CloseWrite() error {
	if c == nil {
		return nil
	}
	c.closeWriteOnce.Do(func() {
		c.closeWriteErr = c.stdin.Close()
	})
	return c.closeWriteErr
}

func (c *sshExecConn) Close() error {
	if c == nil {
		return nil
	}
	c.closeOnce.Do(func() {
		_ = c.CloseWrite()
		c.closeErr = c.session.Close()
	})
	timer := time.NewTimer(time.Second)
	defer timer.Stop()
	select {
	case <-c.done:
	case <-timer.C:
	}
	return c.closeErr
}

func (c *sshExecConn) LocalAddr() net.Addr {
	return sshExecAddr{network: "ssh-exec", address: "local"}
}

func (c *sshExecConn) RemoteAddr() net.Addr {
	return c.remoteAddr
}

func (c *sshExecConn) SetDeadline(time.Time) error {
	return errSSHExecDeadlineUnsupported
}

func (c *sshExecConn) SetReadDeadline(time.Time) error {
	return errSSHExecDeadlineUnsupported
}

func (c *sshExecConn) SetWriteDeadline(time.Time) error {
	return errSSHExecDeadlineUnsupported
}

func (c *sshExecConn) wrapIOError(err error) error {
	c.waitMu.Lock()
	waitErr := c.waitErr
	c.waitMu.Unlock()
	stderr := c.stderr.String()
	if waitErr == nil && stderr == "" {
		return err
	}
	if waitErr != nil && stderr != "" {
		return fmt.Errorf("SSH exec tunnel closed: %w: %s", err, stderr)
	}
	if waitErr != nil {
		return fmt.Errorf("SSH exec tunnel closed: %w", err)
	}
	return fmt.Errorf("SSH exec tunnel failed: %w: %s", err, stderr)
}
