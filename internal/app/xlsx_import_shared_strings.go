package app

import (
	"bufio"
	"encoding/xml"
	"fmt"
	"io"
	"os"
)

const (
	// defaultXLSXSharedStringMemoryBytes 控制共享字符串表在内存中直接保留的前缀字节上限。
	// 常规工作簿的去重共享字符串通常在数 MB 以内，直接驻留内存可跳过临时文件与磁盘系统调用；
	// 超出上限后的条目顺序溢写到临时文件，避免大文件导入时内存无限增长。
	defaultXLSXSharedStringMemoryBytes = 4 << 20 // 4 MiB

	// xlsxSharedStringHeaderBytes 为每条驻留内存的 string 计入切片元素头大小，
	// 防止大量空字符串绕过内存预算。
	xlsxSharedStringHeaderBytes = 16

	xlsxSharedStringWriterBufferBytes = 256 << 10 // 256 KiB

	// 溢写区读热缓存采用定长直接映射表：1024 槽位且仅缓存 <= 2 KiB 的字符串，
	// 最坏内存硬顶 2 MiB，命中时 O(1) 返回且不产生 map 哈希或淘汰开销。
	xlsxSharedStringHotCacheSlots         = 1024
	xlsxSharedStringHotCacheMaxValueBytes = 2 << 10 // 2 KiB
)

type xlsxSharedStringCacheSlot struct {
	index int
	value string
	valid bool
}

type xlsxSharedStringStore struct {
	path           string
	file           *os.File
	writer         *bufio.Writer
	inMem          []string
	inMemBytes     int64
	maxMemoryBytes int64
	diskOffsets    []int64
	diskSize       int64
	hotSlots       []xlsxSharedStringCacheSlot
	size           int64
	maxCount       int
	maxValueBytes  int
	maxTotalBytes  int64
	closed         bool
	writeErr       error
}

type xlsxSharedStringResolver struct {
	reader    io.ReadCloser
	decoder   *xml.Decoder
	store     *xlsxSharedStringStore
	exhausted bool
}

func newXLSXSharedStringStore() (*xlsxSharedStringStore, error) {
	return newXLSXSharedStringStoreWithQuotas(
		maxXLSXSharedStrings,
		maxImportCellBytes,
		maxXLSXSharedStringBytes,
	)
}

func newXLSXSharedStringStoreWithQuotas(maxCount int, maxValueBytes int, maxTotalBytes int64) (*xlsxSharedStringStore, error) {
	return newXLSXSharedStringStoreWithMemoryBudget(
		maxCount,
		maxValueBytes,
		maxTotalBytes,
		defaultXLSXSharedStringMemoryBytes,
	)
}

func newXLSXSharedStringStoreWithMemoryBudget(
	maxCount int,
	maxValueBytes int,
	maxTotalBytes int64,
	maxMemoryBytes int64,
) (*xlsxSharedStringStore, error) {
	if maxCount <= 0 || maxValueBytes <= 0 || maxTotalBytes <= 0 {
		return nil, fmt.Errorf("invalid shared string limits")
	}
	if maxMemoryBytes < 0 {
		maxMemoryBytes = 0
	}
	return &xlsxSharedStringStore{
		maxMemoryBytes: maxMemoryBytes,
		maxCount:       maxCount,
		maxValueBytes:  maxValueBytes,
		maxTotalBytes:  maxTotalBytes,
	}, nil
}

func (s *xlsxSharedStringStore) Len() int {
	if s == nil {
		return 0
	}
	return len(s.inMem) + len(s.diskOffsets)
}

func (s *xlsxSharedStringStore) Add(value string) error {
	if s == nil || s.closed {
		return fmt.Errorf("shared string store unavailable")
	}
	if s.writeErr != nil {
		return s.writeErr
	}
	if s.Len() >= s.maxCount {
		return fmt.Errorf("shared string count exceeds %d limit", s.maxCount)
	}
	if len(value) > s.maxValueBytes {
		return fmt.Errorf("shared string exceeds %d-byte cell limit", s.maxValueBytes)
	}
	// 总配额沿用 4 字节长度头 + 字节体的口径，保持与既有配额限制完全兼容。
	entryBytes := int64(4 + len(value))
	if s.maxTotalBytes > 0 && s.size+entryBytes > s.maxTotalBytes {
		return fmt.Errorf("shared strings exceed %d-byte total limit", s.maxTotalBytes)
	}

	memEntryBytes := xlsxSharedStringHeaderBytes + int64(len(value))
	if s.file == nil && s.maxMemoryBytes > 0 && s.inMemBytes+memEntryBytes <= s.maxMemoryBytes {
		s.inMem = append(s.inMem, value)
		s.inMemBytes += memEntryBytes
		s.size += entryBytes
		return nil
	}

	if err := s.ensureDiskFile(); err != nil {
		return err
	}
	index := s.Len()
	offset := s.diskSize
	written, err := s.writer.WriteString(value)
	if err != nil {
		s.writeErr = err
		return err
	}
	s.diskOffsets = append(s.diskOffsets, offset)
	s.diskSize += int64(written)
	s.size += entryBytes
	s.cacheHotValue(index, value)
	return nil
}

func (s *xlsxSharedStringStore) ensureDiskFile() error {
	if s.file != nil && s.writer != nil {
		return nil
	}
	file, err := os.CreateTemp("", "gonavi-xlsx-shared-strings-*.bin")
	if err != nil {
		return err
	}
	s.path = file.Name()
	s.file = file
	s.writer = bufio.NewWriterSize(file, xlsxSharedStringWriterBufferBytes)
	return nil
}

func (s *xlsxSharedStringStore) Get(index int) (string, error) {
	if s == nil {
		return "", nil
	}
	if s.closed {
		return "", fmt.Errorf("shared string store unavailable")
	}
	if index < 0 || index >= s.Len() {
		return "", fmt.Errorf("shared string index out of range: %d", index)
	}
	if index < len(s.inMem) {
		return s.inMem[index], nil
	}
	return s.getSpilled(index, index-len(s.inMem))
}

func (s *xlsxSharedStringStore) getSpilled(index int, diskIdx int) (string, error) {
	if s.writeErr != nil {
		return "", s.writeErr
	}
	if len(s.hotSlots) > 0 {
		slot := &s.hotSlots[index&(xlsxSharedStringHotCacheSlots-1)]
		if slot.valid && slot.index == index {
			return slot.value, nil
		}
	}

	start := s.diskOffsets[diskIdx]
	end := s.diskSize
	if diskIdx+1 < len(s.diskOffsets) {
		end = s.diskOffsets[diskIdx+1]
	}
	length := end - start
	if length <= 0 {
		return "", nil
	}

	// 用 diskSize - writer.Buffered() 准确判断已落盘区间，兼容 bufio.Writer 自动刷盘，
	// 仅在目标区间尚未刷盘时 Flush；ReadAt 不改动写偏移，Add 无需再 Seek。
	flushedSize := s.diskSize - int64(s.writer.Buffered())
	if end > flushedSize {
		if err := s.writer.Flush(); err != nil {
			return "", err
		}
	}

	buf := make([]byte, int(length))
	n, err := s.file.ReadAt(buf, start)
	if err != nil && (err != io.EOF || n != len(buf)) {
		return "", err
	}
	value := string(buf)
	s.cacheHotValue(index, value)
	return value, nil
}

func (s *xlsxSharedStringStore) cacheHotValue(index int, value string) {
	if len(value) > xlsxSharedStringHotCacheMaxValueBytes {
		return
	}
	if len(s.hotSlots) == 0 {
		s.hotSlots = make([]xlsxSharedStringCacheSlot, xlsxSharedStringHotCacheSlots)
	}
	s.hotSlots[index&(xlsxSharedStringHotCacheSlots-1)] = xlsxSharedStringCacheSlot{
		index: index,
		value: value,
		valid: true,
	}
}

func (s *xlsxSharedStringStore) Close() error {
	if s == nil {
		return nil
	}
	s.closed = true
	s.inMem = nil
	s.inMemBytes = 0
	s.diskOffsets = nil
	s.hotSlots = nil
	var err error
	if s.file != nil {
		err = s.file.Close()
		s.file = nil
	}
	s.writer = nil
	if s.path != "" {
		_ = os.Remove(s.path)
		s.path = ""
	}
	return err
}

func (r *xlsxSharedStringResolver) Get(index int) (string, error) {
	if r == nil {
		return "", nil
	}
	if r.store == nil || r.store.closed {
		return "", fmt.Errorf("shared string store unavailable")
	}
	if index < 0 {
		return "", fmt.Errorf("shared string index out of range: %d", index)
	}
	var (
		lastValue  string
		parsedLast bool
	)
	for r.store.Len() <= index && !r.exhausted {
		value, found, err := r.parseNext()
		if err != nil {
			return "", err
		}
		if !found {
			break
		}
		lastValue = value
		parsedLast = true
	}
	// 刚解析追加的条目正是目标索引时直接返回内存值，避免触发 Flush 与 ReadAt。
	if parsedLast && r.store.Len()-1 == index {
		return lastValue, nil
	}
	return r.store.Get(index)
}

func (r *xlsxSharedStringResolver) parseNext() (string, bool, error) {
	for {
		token, err := r.decoder.Token()
		if err != nil {
			if err == io.EOF {
				r.exhausted = true
				return "", false, nil
			}
			return "", false, err
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "si" {
			continue
		}
		value, err := readXLSXSharedStringItem(r.decoder, r.store.maxValueBytes)
		if err != nil {
			return "", false, err
		}
		if err := r.store.Add(value); err != nil {
			return "", false, err
		}
		return value, true, nil
	}
}

func (r *xlsxSharedStringResolver) Close() error {
	if r == nil {
		return nil
	}
	r.exhausted = true
	var firstErr error
	if r.reader != nil {
		firstErr = r.reader.Close()
	}
	if r.store != nil {
		if err := r.store.Close(); firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}
