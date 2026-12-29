package main

import (
	"encoding/json"
	"testing"
)

func TestAgentConnectionInfoRawSQLiteUpdateColumns(t *testing.T) {
	previous := agentDriverType
	t.Cleanup(func() { agentDriverType = previous })
	for _, tc := range []struct {
		driver string
		want   string
	}{
		{driver: "sqlite", want: "true"},
		{driver: "sqlserver", want: ""},
	} {
		t.Run(tc.driver, func(t *testing.T) {
			agentDriverType = tc.driver
			data, err := json.Marshal(newAgentConnectionInfo(nil))
			if err != nil {
				t.Fatal(err)
			}
			var fields map[string]json.RawMessage
			if err := json.Unmarshal(data, &fields); err != nil {
				t.Fatal(err)
			}
			if got := string(fields["rawSQLiteUpdateColumns"]); got != tc.want {
				t.Fatalf("rawSQLiteUpdateColumns = %q, want %q in %s", got, tc.want, data)
			}
		})
	}
}
