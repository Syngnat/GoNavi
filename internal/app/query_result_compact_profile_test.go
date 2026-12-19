package app

import (
	"context"
	"encoding/json"
	"math"
	"math/rand"
	"runtime"
	"strings"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/requesttrace"
)

type compactEncodingProbe struct {
	value string
	calls int
}

func (p *compactEncodingProbe) MarshalJSON() ([]byte, error) {
	p.calls++
	return json.Marshal(p.value)
}

func TestCompactQueryEncodesRowsOnce(t *testing.T) {
	originalDatabase, originalProfile := newDatabaseFunc, ipcProfileEnabled
	t.Cleanup(func() { newDatabaseFunc, ipcProfileEnabled = originalDatabase, originalProfile })
	config := connection.ConnectionConfig{Type: "postgres", Database: "app"}
	options := QueryResultBudgetOptions{MaxRowsPerResult: 17}
	const query = "SELECT value FROM items"
	for _, tc := range []struct {
		name                                 string
		web, budgeted, large, disableProfile bool
	}{
		{name: "desktop"},
		{name: "desktop_budgeted", budgeted: true},
		{name: "web", web: true},
		{name: "web_budgeted", web: true, budgeted: true},
		{name: "compressed", budgeted: true, large: true},
		{name: "profile_disabled", disableProfile: true},
		{name: "compressed_profile_disabled", large: true, disableProfile: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ipcProfileEnabled = !tc.disableProfile
			probe := &compactEncodingProbe{value: "short"}
			if tc.large {
				probe.value = strings.Repeat("v", compactQueryResultCompressionThreshold)
			}
			database := &mcpRowBudgetCaptureDatabase{sqlAuditTestDatabase: sqlAuditTestDatabase{
				columns: []string{"value"}, rows: []map[string]interface{}{{"value": probe}},
			}}
			newDatabaseFunc = func(string) (db.Database, error) { return database, nil }
			application := newSQLAuditTestApp(t)
			t.Cleanup(application.closeCachedDatabasesForShutdown)
			type contextKey struct{}
			ctx := context.WithValue(context.Background(), contextKey{}, tc.name)
			var result CompactQueryResult
			switch {
			case tc.web && tc.budgeted:
				result = application.dbQueryMultiWithOptionsCompactContext(ctx, config, "app", query, tc.name, options)
			case tc.web:
				result = application.dbQueryMultiCompactContext(ctx, config, "app", query, tc.name)
			case tc.budgeted:
				result = application.DBQueryMultiWithOptionsCompact(config, "app", query, tc.name, options)
			default:
				result = application.DBQueryMultiCompact(config, "app", query, tc.name)
			}
			if !result.Success || len(database.ctxs) != 1 || result.QueryID != tc.name {
				t.Fatalf("query failed: %s, id=%q, calls=%d", result.Message, result.QueryID, len(database.ctxs))
			}
			if tc.web && database.ctxs[0].Value(contextKey{}) != tc.name {
				t.Error("request context lost")
			}
			budget := db.RowBudgetFromContext(database.ctxs[0])
			if (budget != nil) != tc.budgeted || tc.budgeted && budget.MaxRowsPerResult() != 17 {
				t.Errorf("unexpected row budget: %#v", budget)
			}
			if (result.DataEncoding == compactQueryResultEncoding) != tc.large {
				t.Errorf("unexpected encoding %q", result.DataEncoding)
			}
			if tc.disableProfile && result.EncodeMs != 0 {
				t.Errorf("disabled profiling recorded %d microseconds", result.EncodeMs)
			}
			if probe.calls != 1 {
				t.Errorf("cell encoded %d times before transport, want once", probe.calls)
			}
			trace, found := application.requestDiagnostics().Get(tc.name)
			size, exact := requesttrace.MeasureJSON(result, requesttrace.MaxMeasuredResponseBytes)
			if !found || trace.ResponseBytes != size || trace.ResponseExact != exact ||
				trace.Pagination.ResultSetCount != 1 || trace.Pagination.ReturnedRows != 1 {
				t.Errorf("trace size=(%d, %v), want (%d, %v), pagination=%+v", trace.ResponseBytes,
					trace.ResponseExact, size, exact, trace.Pagination)
			}
		})
	}
}

func TestCompactQueryEncodingFallbacks(t *testing.T) {
	// 生成难以压缩的可打印 ASCII，避免转义字符改变压缩比例。
	rng := rand.New(rand.NewSource(42))
	const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$%()*+,-./:;=?@[]^_{}|~"
	noise := make([]byte, compactQueryResultCompressionThreshold)
	for i := range noise {
		noise[i] = alphabet[rng.Intn(len(alphabet))]
	}
	for _, tc := range []struct {
		name                    string
		value                   any
		missingColumns, invalid bool
	}{
		{name: "small", value: "短文本 <>&"},
		{name: "incompressible", value: string(noise)},
		{name: "unknown_shape", value: "legacy", missingColumns: true},
		{name: "invalid_json", value: math.Inf(1), invalid: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			set := connection.ResultSetData{
				Columns: []string{"v"}, Rows: []map[string]any{{"v": tc.value}}, Truncated: true,
			}
			if tc.missingColumns {
				set.Columns = nil
			}
			result, dataBytes := encodeCompactQueryResult(connection.QueryResult{
				Success: true, EncodeMs: 999999999, Data: []connection.ResultSetData{set},
			})
			if result.DataEncoding != "" || len(result.EncodedData) != 0 || result.EncodeMs == 999999999 {
				t.Fatal("expected fallback without stale timing")
			}
			if tc.missingColumns {
				if _, ok := result.Data.([]connection.ResultSetData); !ok {
					t.Fatalf("legacy data shape changed to %T", result.Data)
				}
			} else {
				sets, ok := result.Data.([]compactResultSetData)
				if !ok || len(sets) != 1 || !sets[0].Truncated || sets[0].RowValues[0][0] != tc.value {
					t.Fatal("fallback lost value or truncation marker")
				}
			}
			if tc.invalid && (result.EncodeMs != 0 || dataBytes != 0) {
				t.Fatalf("invalid JSON: time=%d, size=%d", result.EncodeMs, dataBytes)
			}
			checkCompactResponseSize(t, result, dataBytes)
		})
	}
}

func TestCompactQueryResponseSizeLimits(t *testing.T) {
	const limit = int(requesttrace.MaxMeasuredResponseBytes)
	for _, n := range []int{1, 2, 3, 4, 5, 6, limit, limit + 1} {
		result := CompactQueryResult{DataEncoding: compactQueryResultEncoding, EncodedData: make([]byte, n)}
		checkCompactResponseSize(t, result, 100)
	}
	result := CompactQueryResult{QueryResult: connection.QueryResult{Data: ""}}
	header, _ := requesttrace.MeasureJSON(result, requesttrace.MaxMeasuredResponseBytes)
	for _, n := range []int{limit - int(header) - 1, limit - int(header), limit - int(header) + 1} {
		result.Data = strings.Repeat("x", n)
		checkCompactResponseSize(t, result, n+2)
	}
}

func checkCompactResponseSize(t *testing.T, result CompactQueryResult, dataBytes int) {
	t.Helper()
	size, exact := compactResponseSize(result, dataBytes)
	wantSize, wantExact := requesttrace.MeasureJSON(result, requesttrace.MaxMeasuredResponseBytes)
	if size != wantSize || exact != wantExact {
		t.Fatalf("response size=(%d, %v), want (%d, %v)", size, exact, wantSize, wantExact)
	}
}

type compactGCProbe struct {
	collected chan struct{}
	released  bool
}

func (p *compactGCProbe) MarshalJSON() ([]byte, error) {
	for i := 0; i < 4; i++ {
		runtime.GC()
		select {
		case <-p.collected:
			p.released = true
			return []byte(`"ok"`), nil
		case <-time.After(10 * time.Millisecond):
		}
	}
	return []byte(`"ok"`), nil
}

type freshRowsQueryDatabase struct {
	sqlAuditTestDatabase
	buildRows func() ([]map[string]interface{}, []string)
}

func (d *freshRowsQueryDatabase) QueryContext(_ context.Context, _ string) ([]map[string]interface{}, []string, error) {
	rows, cols := d.buildRows()
	return rows, cols, nil
}

func TestCompactQueryReleasesRawRowsBeforeEncoding(t *testing.T) {
	originalDatabase := newDatabaseFunc
	t.Cleanup(func() { newDatabaseFunc = originalDatabase })

	collected := make(chan struct{})
	probe := &compactGCProbe{collected: collected}
	newDatabaseFunc = func(string) (db.Database, error) {
		return &freshRowsQueryDatabase{
			buildRows: func() ([]map[string]interface{}, []string) {
				sentinel := new(int)
				runtime.AddCleanup(sentinel, func(ch chan struct{}) { close(ch) }, collected)
				return []map[string]interface{}{{"value": probe, "_raw_only": sentinel}}, []string{"value"}
			},
		}, nil
	}

	application := newSQLAuditTestApp(t)
	t.Cleanup(application.closeCachedDatabasesForShutdown)
	res := application.DBQueryMultiCompact(connection.ConnectionConfig{Type: "postgres", Database: "app"}, "app", "SELECT value FROM items", "gc-release")
	if !res.Success {
		t.Fatalf("compact query failed: %s", res.Message)
	}
	if !probe.released {
		t.Fatal("raw result row map remained reachable during compact JSON encoding")
	}
}
