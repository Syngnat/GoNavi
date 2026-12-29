package redis

import (
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"GoNavi-Wails/internal/connection"

	goredis "github.com/redis/go-redis/v9"
)

func TestRedisClientImplConcurrentOpsAndCloseRaceFree(t *testing.T) {
	addr := startRedisProtocolTestServer(t, func(args []string) string {
		if len(args) == 0 {
			return "+OK\r\n"
		}
		switch strings.ToUpper(strings.TrimSpace(args[0])) {
		case "HELLO":
			return "-ERR unknown command 'HELLO'\r\n"
		case "CLIENT":
			return "-ERR unknown subcommand\r\n"
		case "PING":
			return "+PONG\r\n"
		case "TYPE":
			return "+string\r\n"
		case "TTL":
			return ":-1\r\n"
		case "GET":
			return redisBulkString("value-ok")
		case "INFO":
			return redisBulkString("# Server\r\nredis_version:7.2.0\r\n# Keyspace\r\ndb0:keys=1,expires=0,avg_ttl=0\r\n")
		case "CONFIG":
			return "*2\r\n$9\r\ndatabases\r\n$2\r\n16\r\n"
		case "SCAN":
			return "*2\r\n$1\r\n0\r\n*1\r\n$4\r\nk:01\r\n"
		default:
			return "+OK\r\n"
		}
	})

	host, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatalf("SplitHostPort: %v", err)
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		t.Fatalf("Atoi port: %v", err)
	}

	cfg := connection.ConnectionConfig{
		Type:    "redis",
		Host:    host,
		Port:    port,
		Timeout: 2,
		RedisDB: 0,
	}

	client := &RedisClientImpl{}
	if err := client.Connect(cfg); err != nil {
		t.Fatalf("Connect failed: %v", err)
	}
	defer client.Close()

	var wg sync.WaitGroup
	stop := make(chan struct{})

	// Concurrent readers hammering every major operation path while Close/Connect race.
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				switch id % 6 {
				case 0:
					_, _ = client.GetValue("k:01")
				case 1:
					_ = client.Ping()
				case 2:
					_, _ = client.GetServerInfo()
				case 3:
					_, _ = client.ScanKeys("*", 0, 10)
				case 4:
					_, _ = client.ExecuteCommand([]string{"GET", "k:01"})
				case 5:
					_ = client.GetCurrentDB()
					_ = client.Topology()
					_, _ = client.GetDatabases()
				}
			}
		}(i)
	}

	// Concurrent Closer / Reconnector verifying zero data race and zero nil-pointer panic.
	wg.Add(1)
	go func() {
		defer wg.Done()
		for iter := 0; iter < 15; iter++ {
			_ = client.Close()
			_ = client.Connect(cfg)
		}
		close(stop)
	}()

	wg.Wait()
}

func TestGetListValueDescendingFetchesTailWindowDirectlyWithoutHeadFetch(t *testing.T) {
	var lrangeCalls atomic.Int32
	var gotStart, gotStop string
	addr := startRedisProtocolTestServer(t, func(args []string) string {
		if len(args) == 0 {
			return "+OK\r\n"
		}
		switch strings.ToUpper(strings.TrimSpace(args[0])) {
		case "HELLO":
			return "-ERR unknown command 'HELLO'\r\n"
		case "CLIENT":
			return "-ERR unknown subcommand\r\n"
		case "TYPE":
			return "+list\r\n"
		case "TTL":
			return ":120\r\n"
		case "LLEN":
			return ":2500\r\n"
		case "LRANGE":
			lrangeCalls.Add(1)
			if len(args) >= 4 {
				gotStart = args[2]
				gotStop = args[3]
			}
			return fmt.Sprintf("*3\r\n%s%s%s", redisBulkString("item-2497"), redisBulkString("item-2498"), redisBulkString("item-2499"))
		default:
			return "+OK\r\n"
		}
	})

	rawClient := goredis.NewClient(&goredis.Options{Addr: addr, Protocol: 2})
	client := &RedisClientImpl{client: rawClient, singleClient: rawClient}
	defer client.Close()

	val, err := client.GetListValueDescending("big-list", 1000)
	if err != nil {
		t.Fatalf("GetListValueDescending failed: %v", err)
	}
	if calls := lrangeCalls.Load(); calls != 1 {
		t.Fatalf("expected exactly 1 LRANGE call (tail only, no head fetch), got %d", calls)
	}
	if gotStart != "1500" || gotStop != "-1" {
		t.Fatalf("expected tail range [1500, -1], got [%s, %s]", gotStart, gotStop)
	}
	items, ok := val.Value.([]string)
	if !ok || len(items) != 3 || items[0] != "item-2499" || items[2] != "item-2497" {
		t.Fatalf("unexpected descending list values: %#v", val.Value)
	}
	if val.Length != 2500 || val.TTL != 120 {
		t.Fatalf("unexpected list metadata: length=%d ttl=%d", val.Length, val.TTL)
	}
}
