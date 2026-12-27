package schemarecall

import (
	"context"
	"fmt"
	"testing"
)

func TestSQLiteFTS5RecallsLargeDatabaseWithCJKAndOneHopNeighbors(t *testing.T) {
	docs := make([]TableDoc, 0, 620)
	for i := 0; i < 600; i++ {
		docs = append(docs, TableDoc{
			Name:    fmt.Sprintf("t_metric_shard_%03d", i),
			Comment: "系统监控埋点分片表",
			Columns: []ColumnDoc{
				{Name: "id", PrimaryKey: true},
				{Name: "metric_key"},
				{Name: "metric_val"},
			},
		})
	}
	docs = append(docs,
		TableDoc{
			Name:    "t_orders",
			Comment: "交易主订单表",
			Columns: []ColumnDoc{
				{Name: "id", PrimaryKey: true},
				{Name: "buyer_id", Comment: "买家用户ID"},
				{Name: "pay_amount", Comment: "实付金额"},
			},
		},
		TableDoc{
			Name:    "t_ord_refund_apply",
			Comment: "订单退款售后申请表",
			Columns: []ColumnDoc{
				{Name: "id", PrimaryKey: true},
				{Name: "order_id", Comment: "关联订单ID"},
				{Name: "refund_amt", Comment: "退款金额"},
			},
		},
		TableDoc{
			Name:    "t_users",
			Comment: "注册会员用户表",
			Columns: []ColumnDoc{
				{Name: "id", PrimaryKey: true},
				{Name: "nickname"},
			},
		},
		TableDoc{
			Name:    "t_ord_refund_apply_bak_2023",
			Comment: "订单退款售后申请历史备份表",
			Columns: []ColumnDoc{{Name: "id", PrimaryKey: true}, {Name: "refund_amt"}},
		},
	)

	res, err := RecallTables(context.Background(), docs, RecallOptions{
		Query:        "统计上个月退款金额大于500的申请单及对应订单",
		TopK:         3,
		MaxNeighbors: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Engine != "sqlite_fts5" {
		t.Fatalf("expected sqlite_fts5 engine, got %q", res.Engine)
	}
	if res.TotalIndexed != len(docs) {
		t.Fatalf("TotalIndexed = %d, want %d", res.TotalIndexed, len(docs))
	}
	if len(res.Tables) == 0 || res.Tables[0].Name != "t_ord_refund_apply" {
		t.Fatalf("expected t_ord_refund_apply ranked #1, got %#v", res.Tables)
	}

	foundOrders := false
	foundUsersNeighbor := false
	for _, item := range res.Tables {
		if item.Name == "t_orders" {
			foundOrders = true
		}
		if item.Name == "t_users" && item.Reason == "fk_neighbor" {
			foundUsersNeighbor = true
		}
		if item.Name == "t_ord_refund_apply_bak_2023" {
			t.Fatalf("deprecated backup table should be down-ranked out of Top-3: %#v", res.Tables)
		}
	}
	if !foundOrders {
		t.Fatalf("expected t_orders recalled, got %#v", res.Tables)
	}
	if !foundUsersNeighbor {
		t.Fatalf("expected 1-hop FK neighbor t_users via buyer_id -> t_users.id, got %#v", res.Tables)
	}
}
