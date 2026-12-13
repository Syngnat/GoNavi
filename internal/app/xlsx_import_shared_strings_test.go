package app

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
)

func TestXLSXSharedStringStoreInterleavedAddAndGetAcrossSpill(t *testing.T) {
	// 极小内存上限强制溢写；写入 1300 条（超过 1024 热缓存槽位）以覆盖槽位冲突与 256 KiB 缓冲边界。
	const totalEntries = xlsxSharedStringHotCacheSlots + 276
	store, err := newXLSXSharedStringStoreWithMemoryBudget(2000, maxImportCellBytes, maxXLSXSharedStringBytes, 128)
	if err != nil {
		t.Fatalf("create store: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	want := make([]string, 0, totalEntries)
	longPayload := strings.Repeat("L", xlsxSharedStringHotCacheMaxValueBytes+128)
	for i := 0; i < totalEntries; i++ {
		var value string
		switch {
		case i%50 == 0:
			value = ""
		case i == 300 || i == 900:
			value = fmt.Sprintf("big-%04d-%s", i, longPayload)
		default:
			value = fmt.Sprintf("entry-%04d-%s", i, strings.Repeat("a", 360))
		}
		if err := store.Add(value); err != nil {
			t.Fatalf("Add(%d) failed: %v", i, err)
		}
		want = append(want, value)

		// 只在跨越 256 KiB 缓冲后偶尔穿插回查，覆盖自动刷盘与穿插 ReadAt。
		if i == 800 || i == 1100 {
			for _, probe := range []int{0, 10, i / 2, i} {
				got, err := store.Get(probe)
				if err != nil || got != want[probe] {
					t.Fatalf("interleaved Get(%d) at step %d = (len=%d, %v), want len=%d", probe, i, len(got), err, len(want[probe]))
				}
			}
		}
	}

	if store.file == nil || store.path == "" {
		t.Fatalf("expected store to spill to temp file, path=%q", store.path)
	}
	if _, err := os.Stat(store.path); err != nil {
		t.Fatalf("spilled temp file missing before Close: %v", err)
	}

	// Add 已预热尾部槽位，全量两轮遍历会在同槽位索引（idx 与 idx+1024）上反复碰撞替换，
	// 同时覆盖内存前缀、热缓存命中、>2KiB 大值直读与空串边界。
	for pass := 0; pass < 2; pass++ {
		for i, expected := range want {
			got, err := store.Get(i)
			if err != nil || got != expected {
				t.Fatalf("pass %d Get(%d) = (%q, %v), want %q", pass, i, got, err, expected)
			}
		}
	}

	tempPath := store.path
	if err := store.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}
	if _, err := os.Stat(tempPath); !os.IsNotExist(err) {
		t.Fatalf("spilled temp file still exists after Close: %v", err)
	}
}

func TestXLSXSharedStringStoreAutoFlushReadDoesNotFlushBufferedTail(t *testing.T) {
	store, err := newXLSXSharedStringStoreWithMemoryBudget(10, 256<<10, 4<<20, 0)
	if err != nil {
		t.Fatalf("create store: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	// 两条 200 KiB 均大于热缓存上限（2 KiB），第二条触发 256 KiB 自动刷盘后留 144 KiB 在写缓冲中。
	first := strings.Repeat("A", 200<<10)
	second := strings.Repeat("B", 200<<10)
	if err := store.Add(first); err != nil {
		t.Fatalf("Add first: %v", err)
	}
	if err := store.Add(second); err != nil {
		t.Fatalf("Add second: %v", err)
	}
	bufferedBefore := store.writer.Buffered()
	if bufferedBefore == 0 {
		t.Fatal("expected partial tail to remain buffered after auto-flush")
	}

	if gotFirst, err := store.Get(0); err != nil || gotFirst != first {
		t.Fatalf("Get(0) err=%v len=%d want=%d", err, len(gotFirst), len(first))
	}
	if gotBuffered := store.writer.Buffered(); gotBuffered != bufferedBefore {
		t.Fatalf("reading already-flushed entry flushed unrelated buffered tail: buffered %d -> %d", bufferedBefore, gotBuffered)
	}
	if gotSecond, err := store.Get(1); err != nil || gotSecond != second {
		t.Fatalf("Get(1) err=%v len=%d want=%d", err, len(gotSecond), len(second))
	}
}

func TestXLSXSharedStringResolverSequentialSpillAvoidsFlushOnFirstRead(t *testing.T) {
	const count = 32
	var xmlBuf bytes.Buffer
	xmlBuf.WriteString("<sst>")
	want := make([]string, count)
	for i := 0; i < count; i++ {
		if i%4 == 0 {
			want[i] = fmt.Sprintf("large-%02d-%s", i, strings.Repeat("Z", xlsxSharedStringHotCacheMaxValueBytes+512))
		} else {
			want[i] = fmt.Sprintf("short-%02d-%s", i, strings.Repeat("s", 128))
		}
		fmt.Fprintf(&xmlBuf, "<si><t>%s</t></si>", want[i])
	}
	xmlBuf.WriteString("</sst>")

	store, err := newXLSXSharedStringStoreWithMemoryBudget(count, maxImportCellBytes, maxXLSXSharedStringBytes, 0)
	if err != nil {
		t.Fatalf("create store: %v", err)
	}
	reader := io.NopCloser(bytes.NewReader(xmlBuf.Bytes()))
	resolver := &xlsxSharedStringResolver{
		reader:  reader,
		decoder: xml.NewDecoder(reader),
		store:   store,
	}
	t.Cleanup(func() { _ = resolver.Close() })

	for i, expected := range want {
		if got, err := resolver.Get(i); err != nil || got != expected {
			t.Fatalf("resolver.Get(%d) err=%v len=%d want=%d", i, err, len(got), len(expected))
		}
	}
	if int64(store.writer.Buffered()) != store.diskSize {
		t.Fatalf("sequential first-read flushed write buffer prematurely: buffered=%d diskSize=%d", store.writer.Buffered(), store.diskSize)
	}
}

func TestXLSXSharedStringStoreStaysInMemoryUnderBudget(t *testing.T) {
	store, err := newXLSXSharedStringStore()
	if err != nil {
		t.Fatalf("create store: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	for i := 0; i < 64; i++ {
		if err := store.Add(fmt.Sprintf("small-%d", i)); err != nil {
			t.Fatalf("Add(%d): %v", i, err)
		}
	}
	if store.file != nil || store.path != "" {
		t.Fatalf("small workbook should stay in memory without temp file, path=%q", store.path)
	}
	if got, err := store.Get(42); err != nil || got != "small-42" {
		t.Fatalf("Get(42) = (%q, %v), want (\"small-42\", nil)", got, err)
	}
	if _, err := store.Get(-1); err == nil {
		t.Fatal("Get(-1) must fail")
	}
	if _, err := store.Get(64); err == nil {
		t.Fatal("Get(64) must fail")
	}
}

func TestXLSXSharedStringStoreEmptyStringsRespectMemoryBudget(t *testing.T) {
	store, err := newXLSXSharedStringStoreWithMemoryBudget(20, 32, 1024, 64)
	if err != nil {
		t.Fatalf("create store: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	for i := 0; i < 10; i++ {
		if err := store.Add(""); err != nil {
			t.Fatalf("Add empty %d: %v", i, err)
		}
	}
	if store.file == nil {
		t.Fatal("repeated empty strings should spill once header budget is exceeded")
	}
	for i := 0; i < 10; i++ {
		if got, err := store.Get(i); err != nil || got != "" {
			t.Fatalf("Get(%d) = (%q, %v), want (\"\", nil)", i, got, err)
		}
	}
}

func TestXLSXSharedStringResolverGetAfterCloseAndNilStoreFailClosed(t *testing.T) {
	store, err := newXLSXSharedStringStore()
	if err != nil {
		t.Fatalf("create store: %v", err)
	}
	payload := []byte("<sst><si><t>hello</t></si></sst>")
	reader := io.NopCloser(bytes.NewReader(payload))
	resolver := &xlsxSharedStringResolver{
		reader:  reader,
		decoder: xml.NewDecoder(reader),
		store:   store,
	}
	if got, err := resolver.Get(0); err != nil || got != "hello" {
		t.Fatalf("Get(0) = (%q, %v), want (\"hello\", nil)", got, err)
	}
	if err := resolver.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if _, err := resolver.Get(0); err == nil {
		t.Fatal("expected resolver.Get after Close to fail closed")
	}

	nilStoreResolver := &xlsxSharedStringResolver{
		reader:  io.NopCloser(bytes.NewReader(payload)),
		decoder: xml.NewDecoder(bytes.NewReader(payload)),
	}
	if _, err := nilStoreResolver.Get(0); err == nil {
		t.Fatal("expected resolver.Get with nil store to return error instead of panicking")
	}
}

func makeSpilledBenchmarkStrings(count int) []string {
	padding := strings.Repeat("x", 1000)
	values := make([]string, count)
	for i := range values {
		values[i] = fmt.Sprintf("row-%06d-%s", i, padding)
	}
	return values
}

func BenchmarkXLSXSharedStringStoreTypical(b *testing.B) {
	const (
		uniqueCount = 2000
		lookupCount = 20000
	)
	values := make([]string, uniqueCount)
	for i := range values {
		values[i] = fmt.Sprintf("category-item-label-%06d", i)
	}

	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		store, err := newXLSXSharedStringStore()
		if err != nil {
			b.Fatalf("create store: %v", err)
		}
		for i, v := range values {
			if err := store.Add(v); err != nil {
				_ = store.Close()
				b.Fatalf("add %d: %v", i, err)
			}
			if i > 0 && i%10 == 0 {
				if _, err := store.Get(i / 2); err != nil {
					_ = store.Close()
					b.Fatalf("interleaved get: %v", err)
				}
			}
		}
		for i := 0; i < lookupCount; i++ {
			idx := (i * 37) % uniqueCount
			if i%4 != 0 {
				idx = i % 128
			}
			if _, err := store.Get(idx); err != nil {
				_ = store.Close()
				b.Fatalf("get %d: %v", idx, err)
			}
		}
		if err := store.Close(); err != nil {
			b.Fatalf("close store: %v", err)
		}
	}
}

func BenchmarkXLSXSharedStringStoreSpilled(b *testing.B) {
	const (
		uniqueCount = 6000
		lookupCount = 20000
	)
	values := makeSpilledBenchmarkStrings(uniqueCount)

	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		store, err := newXLSXSharedStringStore()
		if err != nil {
			b.Fatalf("create store: %v", err)
		}
		for i, v := range values {
			if err := store.Add(v); err != nil {
				_ = store.Close()
				b.Fatalf("add %d: %v", i, err)
			}
			if i > 0 && i%200 == 0 {
				if _, err := store.Get(i - 1); err != nil {
					_ = store.Close()
					b.Fatalf("interleaved get: %v", err)
				}
			}
		}
		for i := 0; i < lookupCount; i++ {
			idx := 4200 + (i % 64)
			if i%5 == 0 {
				idx = 4200 + ((i * 97) % (uniqueCount - 4200))
			}
			if _, err := store.Get(idx); err != nil {
				_ = store.Close()
				b.Fatalf("get %d: %v", idx, err)
			}
		}
		if err := store.Close(); err != nil {
			b.Fatalf("close store: %v", err)
		}
	}
}

func BenchmarkXLSXSharedStringResolverSequentialSpill(b *testing.B) {
	values := makeSpilledBenchmarkStrings(6000)
	var xmlBuf bytes.Buffer
	xmlBuf.Grow(len(values) * 1040)
	xmlBuf.WriteString("<sst>")
	for _, v := range values {
		xmlBuf.WriteString("<si><t>")
		xmlBuf.WriteString(v)
		xmlBuf.WriteString("</t></si>")
	}
	xmlBuf.WriteString("</sst>")
	payload := xmlBuf.Bytes()

	b.ReportAllocs()
	b.ResetTimer()
	for iter := 0; iter < b.N; iter++ {
		store, err := newXLSXSharedStringStore()
		if err != nil {
			b.Fatalf("create store: %v", err)
		}
		reader := io.NopCloser(bytes.NewReader(payload))
		resolver := &xlsxSharedStringResolver{
			reader:  reader,
			decoder: xml.NewDecoder(reader),
			store:   store,
		}
		for i := range values {
			if _, err := resolver.Get(i); err != nil {
				_ = resolver.Close()
				b.Fatalf("resolver.Get(%d): %v", i, err)
			}
		}
		if err := resolver.Close(); err != nil {
			b.Fatalf("close resolver: %v", err)
		}
	}
}
