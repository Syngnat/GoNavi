package resultdiff

import (
	"fmt"
	"runtime"
	"strconv"
	"sync/atomic"
	"testing"
	"time"
)

type countingKey struct {
	text  string
	calls atomic.Int64
}

func (k *countingKey) String() string {
	k.calls.Add(1)
	return k.text
}

func TestComputeDiffFormatsKeyOncePerRow(t *testing.T) {
	const rowCount = 64
	probes := make([]*countingKey, rowCount)
	left := make([]map[string]interface{}, rowCount)
	for i := 0; i < rowCount; i++ {
		// 逆序构造，确保排序阶段必须进行多轮比较。
		probes[i] = &countingKey{text: fmt.Sprintf("k-%04d", rowCount-i)}
		left[i] = map[string]interface{}{"id": probes[i], "val": i}
	}

	dupProbe := &countingKey{text: "k-0001"}
	probes = append(probes, dupProbe)
	left = append(left, map[string]interface{}{"id": dupProbe, "val": rowCount})

	summary, rows, err := ComputeDiff(left, []string{"id", "val"}, nil, []string{"id", "val"},
		[]string{"id"}, nil, nil, CompareOptions{}, false)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Removed != rowCount || summary.Unmatched != 1 || len(rows) != rowCount+1 {
		t.Fatalf("unexpected summary=%+v len(rows)=%d", summary, len(rows))
	}
	for i := 1; i < rowCount; i++ {
		prev := rows[i-1].Keys["id"].(*countingKey).text
		curr := rows[i].Keys["id"].(*countingKey).text
		if prev > curr {
			t.Fatalf("rows not sorted at %d: %q > %q", i, prev, curr)
		}
	}
	if rows[rowCount].Kind != DiffKindUnmatched || rows[rowCount].Keys["id"] != dupProbe {
		t.Fatalf("expected duplicate row as trailing unmatched, got %+v", rows[rowCount])
	}
	for i, probe := range probes {
		if got := probe.calls.Load(); got != 1 {
			t.Fatalf("row %d key formatted %d times, want 1", i, got)
		}
	}
}

func TestFilterPageDoesNotRetainFullBackingArray(t *testing.T) {
	const totalRows = 10000
	all := make([]DiffRow, totalRows)
	for i := range all {
		all[i] = DiffRow{
			Kind:          DiffKindChanged,
			ChangedFields: []FieldChange{{Name: "score", Left: i, Right: i + 1}},
		}
	}

	page := FilterPage(all, []string{"changed"}, "SCORE", 50, 10, false)
	if page.Total != totalRows || len(page.Rows) != 10 {
		t.Fatalf("unexpected page meta: total=%d len=%d", page.Total, len(page.Rows))
	}
	if cap(page.Rows) > 64 {
		t.Fatalf("page.Rows cap=%d, want <= 64 (full backing slice retained)", cap(page.Rows))
	}

	past := FilterPage(all, nil, "", totalRows, 10, false)
	if past.Total != totalRows || past.Rows == nil || len(past.Rows) != 0 {
		t.Fatalf("expected non-nil empty slice when offset>=total, got total=%d rows=%#v", past.Total, past.Rows)
	}
	empty := FilterPage(nil, nil, "", 0, 10, false)
	if empty.Total != 0 || empty.Rows == nil || len(empty.Rows) != 0 {
		t.Fatalf("expected non-nil empty slice for nil input, got total=%d rows=%#v", empty.Total, empty.Rows)
	}
}

func TestSessionComputeReleasesSameRawRows(t *testing.T) {
	m := NewManager(0)
	s := m.Create(StartRequest{
		KeyColumns:      []string{"id"},
		MaxRowsPerSide:  100,
		IncludeSameRows: false,
	})

	leftCollected := make(chan struct{})
	rightCollected := make(chan struct{})
	load := func() {
		leftSentinel := new(int)
		rightSentinel := new(int)
		runtime.AddCleanup(leftSentinel, func(ch chan struct{}) { close(ch) }, leftCollected)
		runtime.AddCleanup(rightSentinel, func(ch chan struct{}) { close(ch) }, rightCollected)

		leftRows := []map[string]interface{}{
			{"id": 1, "v": "same", "_left_sentinel": leftSentinel},
			{"id": 2, "v": "old"},
		}
		rightRows := []map[string]interface{}{
			{"id": 1, "v": "same", "_right_sentinel": rightSentinel},
			{"id": 2, "v": "new"},
		}
		if err := s.SetLoaded([]string{"id", "v"}, leftRows, []string{"id", "v"}, rightRows); err != nil {
			t.Fatal(err)
		}
	}
	load()

	summary, err := s.Compute()
	if err != nil {
		t.Fatal(err)
	}
	if summary.Same != 1 || summary.Changed != 1 {
		t.Fatalf("unexpected summary: %+v", summary)
	}

	waitCollected := func(ch <-chan struct{}) bool {
		for i := 0; i < 6; i++ {
			runtime.GC()
			timer := time.NewTimer(10 * time.Millisecond)
			select {
			case <-ch:
				timer.Stop()
				return true
			case <-timer.C:
			}
		}
		return false
	}
	if !waitCollected(leftCollected) || !waitCollected(rightCollected) {
		t.Fatal("unchanged raw rows remained reachable after Session.Compute")
	}

	page, err := s.Page(PageRequest{Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || page.Rows[0].Left["v"] != "old" || page.Rows[0].Right["v"] != "new" {
		t.Fatalf("unexpected changed page after raw row release: %+v", page)
	}
}

func TestComputeDiffUnmatchedOrder(t *testing.T) {
	left := []map[string]interface{}{
		{"id": 1, "name": "Alice"},
		{"id": 2, "name": "Bob"},
		{"id": 2, "name": "BobDup"},
		{"id": nil, "name": "NullLeft"},
	}
	right := []map[string]interface{}{
		{"id": 1, "name": "Alice"},
		{"id": 2, "name": "BobNew"},
		{"id": nil, "name": "NullRight"},
	}

	summary, rows, err := ComputeDiff(left, []string{"id", "name"}, right, []string{"id", "name"},
		[]string{"id"}, nil, nil, CompareOptions{}, false)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Same != 1 || summary.Changed != 1 || summary.Unmatched != 3 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
	// unmatched 按 key 排序，同键时保留 left 在 right 之前。
	unmatched := rows[1:]
	if len(unmatched) != 3 ||
		unmatched[0].Side != "left" || unmatched[0].Left["name"] != "NullLeft" ||
		unmatched[1].Side != "right" || unmatched[1].Right["name"] != "NullRight" ||
		unmatched[2].Side != "left" || unmatched[2].Left["name"] != "BobDup" {
		t.Fatalf("unexpected unmatched order: %+v", unmatched)
	}
}

func BenchmarkComputeDiff(b *testing.B) {
	const rowCount, colCount = 5000, 12
	cols := make([]string, colCount)
	cols[0] = "id"
	for c := 1; c < colCount; c++ {
		cols[c] = "col_" + strconv.Itoa(c)
	}
	left := make([]map[string]interface{}, rowCount)
	right := make([]map[string]interface{}, rowCount)
	for i := 0; i < rowCount; i++ {
		lRow := make(map[string]interface{}, colCount)
		rRow := make(map[string]interface{}, colCount)
		lRow[cols[0]] = i
		rID := i
		if i%20 == 0 {
			rID = rowCount + i
		}
		rRow[cols[0]] = rID
		for c := 1; c < colCount; c++ {
			v := "val-" + strconv.Itoa(i) + "-" + strconv.Itoa(c)
			lRow[cols[c]] = v
			if i%10 == 0 && c == colCount-1 {
				rRow[cols[c]] = v + "-changed"
			} else {
				rRow[cols[c]] = v
			}
		}
		left[i] = lRow
		right[i] = rRow
	}

	b.Run("5000_rows", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, _, err := ComputeDiff(left, cols, right, cols, []string{"id"}, nil, nil, CompareOptions{}, false); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func BenchmarkFilterPage(b *testing.B) {
	const totalRows = 50000
	all := make([]DiffRow, totalRows)
	for i := range all {
		if i%5 == 0 {
			all[i] = DiffRow{
				Kind:          DiffKindChanged,
				ChangedFields: []FieldChange{{Name: "col_11", Left: i, Right: i + 1}},
			}
		} else {
			all[i] = DiffRow{Kind: DiffKindSame}
		}
	}

	b.Run("50000_rows_page_100", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			page := FilterPage(all, []string{"changed"}, "col_11", 1000, 100, false)
			if len(page.Rows) != 100 {
				b.Fatalf("len=%d", len(page.Rows))
			}
		}
	})
}
