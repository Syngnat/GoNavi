//go:build gonavi_full_drivers || gonavi_dameng_driver

package db

import (
	"strings"
	"testing"
)

// 回收站对象不能 DROP / 不能按名查元数据：拦截层必须在真正下发 SQL 前返回
// 可执行的提示（PURGE TABLE / PURGE RECYCLEBIN），而不是把 -9806 抛给用户。
func TestRejectDamengRecycleBinObject(t *testing.T) {
	tests := []struct {
		name    string
		schema  string
		table   string
		wantErr bool
	}{
		{name: "normal table passes", schema: "SYSDBA", table: "APPLY_MAIN", wantErr: false},
		{name: "recycle bin table blocked", schema: "SYSDBA", table: "BIN$6257$0", wantErr: true},
		{name: "lowercase prefix blocked", schema: "SYSDBA", table: "bin$6257$0", wantErr: true},
		{name: "quoted identifier blocked", schema: "SYSDBA", table: `"BIN$6257$0"`, wantErr: true},
		{name: "recycle schema blocked", schema: "__RECYCLE_USER__", table: "APPLY_MAIN", wantErr: true},
		{name: "BIN prefix table name is not a match", schema: "SYSDBA", table: "BINARY_DATA", wantErr: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := rejectDamengRecycleBinObject(tt.schema, tt.table)
			if tt.wantErr && err == nil {
				t.Fatal("expected the recycle bin object to be rejected")
			}
			if !tt.wantErr && err != nil {
				t.Fatalf("normal table must pass, got %v", err)
			}
		})
	}
}

// 错误文案必须点名 PURGE，否则用户只会看到「无法删除」却不知道下一步做什么。
func TestDamengRecycleBinObjectErrorSuggestsPurge(t *testing.T) {
	err := damengRecycleBinObjectError("BIN$6257$0")
	if err == nil {
		t.Fatal("expected an error")
	}
	text := err.Error()
	if !strings.Contains(strings.ToUpper(text), "PURGE") {
		t.Fatalf("error text should mention PURGE, got %q", text)
	}
}
