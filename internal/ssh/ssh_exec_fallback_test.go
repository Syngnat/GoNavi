package ssh

import (
	"context"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	cryptossh "golang.org/x/crypto/ssh"
)

func TestSSHExecFallbackCarriesTrafficWhenForwardingIsProhibited(t *testing.T) {
	target := startECHOTestTarget(t)
	server, commands := startExecFallbackTestSSHServer(t, target)
	t.Cleanup(CloseAllSSHClients)

	config := server.config()
	config.ExecFallback = true
	conn, err := DialContextThroughSSH(context.Background(), config, "tcp", target)
	if err != nil {
		t.Fatalf("DialContextThroughSSH() error = %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	if _, err := conn.Write([]byte("ping")); err != nil {
		t.Fatalf("write through SSH exec tunnel: %v", err)
	}
	response := make(chan resultForTest, 1)
	go func() {
		payload := make([]byte, 4)
		_, readErr := io.ReadFull(conn, payload)
		response <- resultForTest{payload: string(payload), err: readErr}
	}()
	select {
	case got := <-response:
		if got.err != nil {
			t.Fatalf("read through SSH exec tunnel: %v", got.err)
		}
		if got.payload != "ping" {
			t.Fatalf("echo = %q, want ping", got.payload)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for SSH exec tunnel response")
	}

	select {
	case command := <-commands:
		host, _, _ := net.SplitHostPort(target)
		if !strings.Contains(command, "nc") || !strings.Contains(command, host) {
			t.Fatalf("fallback command = %q, want nc and target host %s", command, host)
		}
	case <-time.After(time.Second):
		t.Fatal("SSH exec fallback command was not received")
	}
}

func TestSSHExecFallbackRequiresExplicitOptIn(t *testing.T) {
	target := startECHOTestTarget(t)
	server, _ := startExecFallbackTestSSHServer(t, target)
	t.Cleanup(CloseAllSSHClients)

	_, err := DialContextThroughSSH(context.Background(), server.config(), "tcp", target)
	if err == nil {
		t.Fatal("expected forwarding rejection without exec fallback")
	}
	if !strings.Contains(err.Error(), "enable SSH execution-channel fallback") {
		t.Fatalf("error = %v, want executable fallback hint", err)
	}
}

func TestBuildSSHExecTunnelCommandQuotesHost(t *testing.T) {
	command := buildSSHExecTunnelCommand("db.example.com", 3306)

	if !strings.Contains(command, "exec nc 'db.example.com' 3306") {
		t.Fatalf("command = %q, want quoted host and port", command)
	}
	if !strings.Contains(command, "exec ncat 'db.example.com' 3306") {
		t.Fatalf("command = %q, want ncat fallback", command)
	}
}

func TestSSHExecEndpointRejectsUnsafeTargets(t *testing.T) {
	if _, _, err := sshExecEndpoint("tcp", "-oProxyCommand=bad:3306"); err == nil {
		t.Fatal("expected option-like host to be rejected")
	}
	if _, _, err := sshExecEndpoint("udp", "127.0.0.1:3306"); err == nil {
		t.Fatal("expected non-tcp network to be rejected")
	}
}

func TestLocalForwarderUsesSSHExecFallback(t *testing.T) {
	target := startECHOTestTarget(t)
	server, commands := startExecFallbackTestSSHServer(t, target)
	t.Cleanup(CloseAllSSHClients)

	host, portText, err := net.SplitHostPort(target)
	if err != nil {
		t.Fatalf("split target: %v", err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("parse target port: %v", err)
	}
	config := server.config()
	config.ExecFallback = true
	forwarder, err := NewLocalForwarder(config, host, port)
	if err != nil {
		t.Fatalf("NewLocalForwarder() error = %v", err)
	}
	t.Cleanup(func() { _ = forwarder.Close() })

	conn, err := net.DialTimeout("tcp", forwarder.LocalAddr, time.Second)
	if err != nil {
		t.Fatalf("dial local forwarder: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if _, err := conn.Write([]byte("pong")); err != nil {
		t.Fatalf("write through local forwarder: %v", err)
	}
	if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	payload := make([]byte, 4)
	if _, err := io.ReadFull(conn, payload); err != nil {
		t.Fatalf("read through local forwarder: %v", err)
	}
	if string(payload) != "pong" {
		t.Fatalf("echo = %q, want pong", payload)
	}
	select {
	case command := <-commands:
		if !strings.Contains(command, "nc") {
			t.Fatalf("fallback command = %q, want nc", command)
		}
	case <-time.After(time.Second):
		t.Fatal("local forwarder did not use the SSH exec fallback")
	}
}

func TestForwarderCacheKeyIncludesExecFallback(t *testing.T) {
	base := forwarderCacheKey{
		ssh:        sshClientCacheKey{host: "jump.example", port: 22, user: "ops", auth: "fingerprint"},
		remoteHost: "db.example",
		remotePort: 3306,
	}
	withFallback := base
	withFallback.execFallback = true
	if base == withFallback {
		t.Fatal("local forwarder cache key must distinguish exec fallback")
	}
}

func TestDialThroughSSHUsesExecFallbackWhenForwardingIsProhibited(t *testing.T) {
	target := startECHOTestTarget(t)
	server, commands := startExecFallbackTestSSHServer(t, target)
	t.Cleanup(CloseAllSSHClients)

	_, err := DialThroughSSH(server.config(), "tcp", target)
	if err == nil {
		t.Fatal("expected DialThroughSSH without execFallback to fail when forwarding is prohibited")
	}
	if !strings.Contains(err.Error(), "enable SSH execution-channel fallback") {
		t.Fatalf("DialThroughSSH() error = %v, want exec fallback hint", err)
	}

	config := server.config()
	config.ExecFallback = true
	conn, err := DialThroughSSH(config, "tcp", target)
	if err != nil {
		t.Fatalf("DialThroughSSH() with ExecFallback=true error = %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	if _, err := conn.Write([]byte("echo")); err != nil {
		t.Fatalf("write through DialThroughSSH exec tunnel: %v", err)
	}
	response := make(chan resultForTest, 1)
	go func() {
		payload := make([]byte, 4)
		_, readErr := io.ReadFull(conn, payload)
		response <- resultForTest{payload: string(payload), err: readErr}
	}()
	select {
	case got := <-response:
		if got.err != nil {
			t.Fatalf("read through DialThroughSSH exec tunnel: %v", got.err)
		}
		if got.payload != "echo" {
			t.Fatalf("echo = %q, want echo", got.payload)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for DialThroughSSH exec tunnel response")
	}

	select {
	case command := <-commands:
		if !strings.Contains(command, "nc") {
			t.Fatalf("fallback command = %q, want nc", command)
		}
	case <-time.After(time.Second):
		t.Fatal("DialThroughSSH did not use SSH exec fallback")
	}
}

func TestSSHExecConnCloseWritePropagatesEOFThroughLocalForwarder(t *testing.T) {
	target := startHalfCloseEchoTarget(t)
	server, _ := startExecFallbackTestSSHServer(t, target)
	t.Cleanup(CloseAllSSHClients)

	host, portText, err := net.SplitHostPort(target)
	if err != nil {
		t.Fatalf("split target: %v", err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("parse target port: %v", err)
	}
	config := server.config()
	config.ExecFallback = true
	forwarder, err := NewLocalForwarder(config, host, port)
	if err != nil {
		t.Fatalf("NewLocalForwarder() error = %v", err)
	}
	t.Cleanup(func() { _ = forwarder.Close() })

	rawConn, err := net.DialTimeout("tcp", forwarder.LocalAddr, time.Second)
	if err != nil {
		t.Fatalf("dial local forwarder: %v", err)
	}
	t.Cleanup(func() { _ = rawConn.Close() })
	tcpConn, ok := rawConn.(*net.TCPConn)
	if !ok {
		t.Fatalf("expected *net.TCPConn, got %T", rawConn)
	}
	if _, err := tcpConn.Write([]byte("half-close-request")); err != nil {
		t.Fatalf("write request: %v", err)
	}
	if err := tcpConn.CloseWrite(); err != nil {
		t.Fatalf("CloseWrite(): %v", err)
	}
	if err := tcpConn.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	reply, err := io.ReadAll(tcpConn)
	if err != nil {
		t.Fatalf("ReadAll after CloseWrite failed (EOF did not propagate): %v", err)
	}
	if string(reply) != "reply:half-close-request" {
		t.Fatalf("reply = %q, want %q", string(reply), "reply:half-close-request")
	}
}

func startHalfCloseEchoTarget(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen for half-close target: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		conn, acceptErr := listener.Accept()
		if acceptErr != nil {
			return
		}
		defer conn.Close()
		req, readErr := io.ReadAll(conn)
		if readErr != nil {
			return
		}
		_, _ = conn.Write(append([]byte("reply:"), req...))
	}()
	return listener.Addr().String()
}

type resultForTest struct {
	payload string
	err     error
}

func startECHOTestTarget(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen for echo target: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		conn, acceptErr := listener.Accept()
		if acceptErr != nil {
			return
		}
		defer conn.Close()
		buffer := make([]byte, 1024)
		for {
			count, readErr := conn.Read(buffer)
			if count > 0 {
				if _, writeErr := conn.Write(buffer[:count]); writeErr != nil {
					return
				}
			}
			if readErr != nil {
				return
			}
		}
	}()
	return listener.Addr().String()
}

type execFallbackTestSSHServer struct {
	forwardingTestSSHServer
	commands <-chan string
}

func startExecFallbackTestSSHServer(t *testing.T, target string) (execFallbackTestSSHServer, <-chan string) {
	t.Helper()
	signer := newTestHostSigner(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen for SSH server: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })

	commands := make(chan string, 1)
	serverConfig := &cryptossh.ServerConfig{NoClientAuth: true}
	serverConfig.AddHostKey(signer)
	go func() {
		for {
			conn, acceptErr := listener.Accept()
			if acceptErr != nil {
				return
			}
			go serveExecFallbackSSHConnection(conn, serverConfig, target, commands)
		}
	}()

	return execFallbackTestSSHServer{
		forwardingTestSSHServer: forwardingTestSSHServer{
			address:     listener.Addr().String(),
			fingerprint: cryptossh.FingerprintSHA256(signer.PublicKey()),
		},
		commands: commands,
	}, commands
}

func serveExecFallbackSSHConnection(conn net.Conn, config *cryptossh.ServerConfig, target string, commands chan<- string) {
	serverConn, channels, requests, err := cryptossh.NewServerConn(conn, config)
	if err != nil {
		_ = conn.Close()
		return
	}
	defer serverConn.Close()
	go cryptossh.DiscardRequests(requests)
	for newChannel := range channels {
		switch newChannel.ChannelType() {
		case "direct-tcpip":
			_ = newChannel.Reject(cryptossh.Prohibited, "open failed")
		case "session":
			go serveExecFallbackSession(newChannel, target, commands)
		default:
			_ = newChannel.Reject(cryptossh.UnknownChannelType, "unsupported channel")
		}
	}
}

func serveExecFallbackSession(newChannel cryptossh.NewChannel, target string, commands chan<- string) {
	channel, requests, err := newChannel.Accept()
	if err != nil {
		return
	}
	defer channel.Close()
	for request := range requests {
		if request.Type != "exec" {
			_ = request.Reply(false, nil)
			continue
		}
		var payload struct {
			Command string
		}
		if err := cryptossh.Unmarshal(request.Payload, &payload); err != nil {
			_ = request.Reply(false, nil)
			continue
		}
		_ = request.Reply(true, nil)
		commands <- payload.Command

		targetConn, err := net.Dial("tcp", target)
		if err != nil {
			_, _ = fmt.Fprintf(channel.Stderr(), "target dial failed: %v", err)
			return
		}
		defer targetConn.Close()
		var copies sync.WaitGroup
		copies.Add(2)
		go func() {
			defer copies.Done()
			_, _ = io.Copy(targetConn, channel)
			if closeWriter, ok := targetConn.(interface{ CloseWrite() error }); ok {
				_ = closeWriter.CloseWrite()
			}
		}()
		go func() {
			defer copies.Done()
			_, _ = io.Copy(channel, targetConn)
			_ = channel.CloseWrite()
		}()
		copies.Wait()
		return
	}
}
