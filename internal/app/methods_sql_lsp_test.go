package app

import (
	"context"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/sqllsp"
)

func TestAppSQLLSPAnalyzeLocalizesDiagnosticsAndRegistersWebRPC(t *testing.T) {
	a := NewApp()
	a.SetLanguage("zh-CN")

	res := a.SQLAnalyze(sqllsp.AnalyzeRequest{
		SQL:     "selec b.bad_col FROM orders b",
		Dialect: "oracle",
		Catalog: sqllsp.CatalogSnapshot{
			CurrentDatabase: "appdb",
			TablesLoaded:    true,
			Tables: []sqllsp.CatalogTable{{
				Database:      "appdb",
				Name:          "orders",
				ColumnsLoaded: true,
				Columns:       []sqllsp.CatalogColumn{{Name: "order_id"}, {Name: "amount"}},
			}},
		},
	})
	if !res.Success {
		t.Fatalf("SQLAnalyze failed: %s", res.Message)
	}
	payload, ok := res.Data.(sqllsp.AnalyzeResponse)
	if !ok {
		t.Fatalf("unexpected payload type %T", res.Data)
	}
	if len(payload.Diagnostics) < 2 {
		t.Fatalf("expected typo + unknown_column diagnostics, got %+v", payload.Diagnostics)
	}
	if !strings.Contains(payload.Diagnostics[0].Message, "SELECT") {
		t.Fatalf("expected localized zh-CN typo diagnostic mentioning SELECT, got %q", payload.Diagnostics[0].Message)
	}

	handlers := WebRPCContextHandlers(a)
	for _, method := range sqlLSPWebRPCMethodNames {
		if _, ok := handlers[method]; !ok {
			t.Fatalf("missing Web RPC context handler for %s", method)
		}
	}
	handler, ok := handlers["SQLComplete"].(func(context.Context, sqllsp.CompleteRequest) connection.QueryResult)
	if !ok {
		t.Fatalf("unexpected SQLComplete handler signature")
	}
	compRes := handler(context.Background(), sqllsp.CompleteRequest{
		SQL:     "SELECT * FROM orders b WHERE b.",
		Line:    1,
		Column:  32,
		Dialect: "oracle",
		Catalog: sqllsp.CatalogSnapshot{
			CurrentDatabase: "appdb",
			Tables: []sqllsp.CatalogTable{{
				Database:      "appdb",
				Name:          "orders",
				ColumnsLoaded: true,
				Columns:       []sqllsp.CatalogColumn{{Name: "order_id"}},
			}},
		},
	})
	if !compRes.Success {
		t.Fatalf("Web RPC SQLComplete failed: %s", compRes.Message)
	}
}
