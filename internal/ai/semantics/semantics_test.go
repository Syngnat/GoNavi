package semantics

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSemanticCatalogYAMLRoundTripAndDistillAndCodeScan(t *testing.T) {
	dir := t.TempDir()

	goFile := `package model
// 交易订单主表
type TradeOrder struct {
	ID        int64  ` + "`gorm:\"column:id;primaryKey\"`" + `
	PayStatus int    ` + "`gorm:\"column:pay_status;comment:0待支付 1已支付 2已退款\"`" + `
	BuyerID   int64  ` + "`db:\"buyer_id\"`" + ` // 买家会员ID
}
func (TradeOrder) TableName() string { return "t_trade_order" }
`
	javaFile := `package com.demo.entity;
import javax.persistence.*;
@Entity
@Table(name = "t_member")
public class MemberEntity {
    /** 会员等级 1普通 2黄金 */
    @Column(name = "vip_level")
    private Integer vipLevel;
}
`
	prismaFile := `/// 退款工单表
model RefundTicket {
  id       Int    @id
  /// 关联主订单ID
  orderId  Int    @map("order_id")
  @@map("t_refund_ticket")
}
`
	if err := os.WriteFile(filepath.Join(dir, "order.go"), []byte(goFile), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "MemberEntity.java"), []byte(javaFile), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "schema.prisma"), []byte(prismaFile), 0o600); err != nil {
		t.Fatal(err)
	}

	hints, err := ScanCodebase(context.Background(), dir, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(hints) != 3 {
		t.Fatalf("expected 3 scanned entities (Go, Java, Prisma), got %#v", hints)
	}

	cat := SemanticCatalog{
		BusinessDomain:   "电商履约",
		DeprecatedTables: []string{"t_trade_order_bak_2022"},
		Metrics: []SemanticMetric{
			{Name: "实付GMV", Expression: "SUM(pay_amount) WHERE pay_status = 1", Description: "不含退款单"},
		},
		Enums: []SemanticEnum{
			{Table: "t_trade_order", Column: "pay_status", Values: map[string]string{"0": "待支付", "1": "已支付", "2": "已退款"}},
		},
		CodeEntities: hints,
	}

	distilled := DistillFromQueries([]QuerySample{
		{
			Title:  "查询黄金会员已支付订单",
			SQL:    "SELECT o.id, m.vip_level FROM t_trade_order o JOIN t_member m ON o.buyer_id = m.id WHERE o.pay_status = 1 AND m.mobile = '13812345678'",
			Source: "saved_query",
		},
	}, cat, 5)

	if distilled.AddedGoldenQueries != 1 || distilled.AddedImplicitJoins != 1 {
		t.Fatalf("unexpected distill counts: %+v", distilled)
	}
	if strings.Contains(distilled.Catalog.GoldenQueries[0].SQL, "13812345678") {
		t.Fatalf("expected phone literal scrubbed in golden SQL: %s", distilled.Catalog.GoldenQueries[0].SQL)
	}

	store := NewStore(t.TempDir())
	saved, err := store.Save("conn-ecommerce", distilled.Catalog)
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := store.Load("conn-ecommerce")
	if err != nil {
		t.Fatal(err)
	}
	prompt := loaded.FormatPromptSection(4096)
	for _, mustContain := range []string{"实付GMV", "t_trade_order.pay_status", "t_trade_order_bak_2022", "t_trade_order.buyer_id = t_member.id", "t_refund_ticket"} {
		if !strings.Contains(prompt, mustContain) {
			t.Fatalf("prompt missing %q:\n%s", mustContain, prompt)
		}
	}
	_ = saved

	// Empty / whitespace rootDir must fail immediately instead of scanning "."
	if _, err := ScanCodebase(context.Background(), "   ", 10); err == nil {
		t.Fatal("expected ScanCodebase with whitespace rootDir to return error")
	}

	// Multi-JOIN query with column named last_update must NOT be rejected by write-keyword filter
	// and must extract all JOIN edges.
	multiJoin := DistillFromQueries([]QuerySample{
		{
			Title:  "订单会员与退款三表联查",
			SQL:    "SELECT o.id, o.last_update, m.vip_level, r.id FROM t_trade_order o JOIN t_member m ON o.buyer_id = m.id LEFT JOIN t_refund_ticket r ON r.order_id = o.id WHERE o.pay_status = 1",
			Source: "sql_history",
		},
	}, SemanticCatalog{}, 5)
	if multiJoin.AddedGoldenQueries != 1 || multiJoin.AddedImplicitJoins != 2 {
		t.Fatalf("expected 1 golden query and 2 implicit joins from 3-table query, got %+v", multiJoin)
	}

	// Repo-shared .gonavi/semantics.yaml must merge on Load() without polluting LoadRaw() / Save().
	repoRoot := t.TempDir()
	if err := os.MkdirAll(filepath.Join(repoRoot, ".gonavi"), 0o755); err != nil {
		t.Fatal(err)
	}
	repoYAML := "metrics:\n  - name: 仓库共享净GMV\n    expression: SUM(net_amt)\nenums:\n  - table: t_orders\n    column: flag\n    values:\n      \"1\": 正常\n"
	if err := os.WriteFile(filepath.Join(repoRoot, ".gonavi", "semantics.yaml"), []byte(repoYAML), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Save("conn-repo-iso", SemanticCatalog{
		BusinessDomain: "核心交易",
		CodebasePath:   repoRoot,
		Metrics:        []SemanticMetric{{Name: "本地指标", Expression: "COUNT(1)"}},
	}); err != nil {
		t.Fatal(err)
	}
	effectiveCat, err := store.Load("conn-repo-iso")
	if err != nil {
		t.Fatal(err)
	}
	if len(effectiveCat.Metrics) != 2 || len(effectiveCat.Enums) != 1 {
		t.Fatalf("expected Load() to merge repo-shared metric and enum, got metrics=%d enums=%d", len(effectiveCat.Metrics), len(effectiveCat.Enums))
	}
	rawCat, err := store.LoadRaw("conn-repo-iso")
	if err != nil {
		t.Fatal(err)
	}
	if len(rawCat.Metrics) != 1 || len(rawCat.Enums) != 0 {
		t.Fatalf("expected LoadRaw() to stay isolated from repo-shared .gonavi/semantics.yaml, got metrics=%d enums=%d", len(rawCat.Metrics), len(rawCat.Enums))
	}
}
