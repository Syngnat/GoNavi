package db

import (
	"bufio"
	"encoding/json"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestOptionalDriverAgentSQLiteCapabilityPerConnection(t *testing.T) {
	const frame = `{"id":1,"success":true,"data":{"protocolSchema":"json-lines-v2","rawSQLiteUpdateColumns":true}}`
	client := &optionalDriverAgentClient{
		stdin:  &optionalAgentTestWriteCloser{},
		reader: bufio.NewReader(strings.NewReader(frame + "\n")),
		driver: "sqlite",
	}
	var info optionalAgentConnectionInfo
	req := newOptionalAgentConnectRequest(connection.ConnectionConfig{Type: "sqlite", Database: ":memory:"})
	if err := client.call(req, &info, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	client.setConnectionCapabilities(info)
	if !client.supportsRawSQLiteUpdateColumns() {
		t.Fatal("connect did not enable raw SQLite update columns")
	}
	client.setConnectionCapabilities(optionalAgentConnectionInfo{InFlightCancel: true})
	if !client.supportsRawSQLiteUpdateColumns() {
		t.Error("partial connection info cleared raw SQLite update columns")
	}
	next := &optionalDriverAgentClient{driver: "sqlite"}
	next.setConnectionCapabilities(optionalAgentConnectionInfo{ProtocolSchema: OptionalDriverAgentProtocolSchemaV2})
	if next.supportsRawSQLiteUpdateColumns() {
		t.Fatal("new connection inherited raw SQLite update columns")
	}
}

func TestOptionalDriverAgentSQLiteExactUpdateColumns(t *testing.T) {
	const legacy = `{"protocolSchema":"json-lines-v2"}`
	const capable = `{"protocolSchema":"json-lines-v2","rawSQLiteUpdateColumns":true}`
	for _, tc := range []struct {
		name    string
		column  string
		connect string
		reject  bool
	}{
		{name: "missing capability", column: " code ", connect: legacy, reject: true},
		{name: "explicit false", column: " code ", connect: `{"rawSQLiteUpdateColumns":false}`, reject: true},
		{name: "leading BOM", column: "\ufeffcode", connect: legacy, reject: true},
		{name: "literal quotes", column: `"code"`, connect: legacy, reject: true},
		{name: "explicit capability", column: " code ", connect: capable},
		{name: "legacy ordinary", column: "code", connect: legacy},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stdin optionalAgentTestWriteCloser
			client := &optionalDriverAgentClient{
				stdin:  &stdin,
				reader: bufio.NewReader(strings.NewReader(`{"id":1,"success":true}` + "\n")),
				driver: "sqlite",
			}
			var info optionalAgentConnectionInfo
			if err := json.Unmarshal([]byte(tc.connect), &info); err != nil {
				t.Fatal(err)
			}
			client.setConnectionCapabilities(info)
			database := &OptionalDriverAgentDB{driverType: "sqlite", client: client}
			changes := connection.ChangeSet{Updates: []connection.UpdateRow{
				{Keys: map[string]any{"id": 1}, Values: map[string]any{"note": "edited"}},
				{Keys: map[string]any{"id": 2}, Values: map[string]any{tc.column: nil}},
			}}
			err := database.ApplyChangesContext(t.Context(), "items", changes)
			if (err != nil) != tc.reject || IsWriteOutcomeUnknown(err) {
				t.Fatalf("ApplyChangesContext error = %v, reject = %t, sent %s", err, tc.reject, stdin.String())
			}
			if tc.reject {
				if stdin.Len() != 0 {
					t.Fatalf("unverified agent received request: %s", stdin.String())
				}
				return
			}
			var req optionalAgentRequest
			if err := json.Unmarshal(stdin.Bytes(), &req); err != nil {
				t.Fatal(err)
			}
			if req.Method != optionalAgentMethodApplyChanges || req.Changes == nil || len(req.Changes.Updates) != 2 {
				t.Fatalf("expected whole update batch, got %#v", req)
			}
			if _, ok := req.Changes.Updates[1].Values[tc.column]; !ok {
				t.Fatalf("lost exact column %q in %#v", tc.column, req.Changes.Updates[1])
			}
		})
	}
}
