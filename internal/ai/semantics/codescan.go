package semantics

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
)

var ignoredScanDirs = map[string]struct{}{
	".git": {}, "node_modules": {}, "vendor": {}, "dist": {}, "build": {},
	"target": {}, ".next": {}, ".idea": {}, ".vscode": {}, "out": {}, "bin": {},
}

var (
	reGoStructStart   = regexp.MustCompile(`^type\s+([A-Z][A-Za-z0-9_]*)\s+struct\s*\{`)
	reGoTableMethod   = regexp.MustCompile(`func\s*\(\s*(?:[a-zA-Z_][a-zA-Z0-9_]*\s+)?\*?([A-Z][A-Za-z0-9_]*)\s*\)\s*TableName\s*\(\s*\)\s*string\s*\{\s*return\s+"([^"]+)"`)
	reGoFieldLine     = regexp.MustCompile(`^\s*([A-Z][A-Za-z0-9_]*)\s+[^` + "`" + `/]+` + "`" + `([^` + "`" + `]+)` + "`" + `(?:\s*//\s*(.+))?`)
	reGormCol         = regexp.MustCompile(`column:([a-zA-Z0-9_]+)`)
	reGormComment     = regexp.MustCompile(`comment:([^;'"]+)`)
	reDBTag           = regexp.MustCompile(`\bdb:"([a-zA-Z0-9_]+)"`)
	reJavaTable       = regexp.MustCompile(`@Table\s*\([^)]*name\s*=\s*"([^"]+)"`)
	reJavaClass       = regexp.MustCompile(`\bclass\s+([A-Z][A-Za-z0-9_]*)`)
	reJavaColumn      = regexp.MustCompile(`@Column\s*\([^)]*name\s*=\s*"([^"]+)"`)
	reJavaField       = regexp.MustCompile(`(?:private|protected|public)\s+[A-Za-z0-9_<>,.?]+\s+([a-z][A-Za-z0-9_]*)\s*(?:=|;)`)
	rePrismaModel     = regexp.MustCompile(`^model\s+([A-Za-z0-9_]+)\s*\{`)
	rePrismaTableMap  = regexp.MustCompile(`@@map\("([^"]+)"\)`)
	rePrismaFieldLine = regexp.MustCompile(`^\s*([a-zA-Z][A-Za-z0-9_]*)\s+[A-Za-z0-9_\[\]?]+(.*)$`)
	rePrismaFieldMap  = regexp.MustCompile(`@map\("([^"]+)"\)`)
)

// ScanCodebase performs a bounded, read-only walk over rootDir to extract
// database entity and column descriptions from Go (GORM/sqlx), Java (JPA),
// and Prisma schema files.
func ScanCodebase(ctx context.Context, rootDir string, maxFiles int) ([]CodeEntityHint, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	trimmedRoot := strings.TrimSpace(rootDir)
	if trimmedRoot == "" {
		return nil, errors.New("codebase path is empty")
	}
	cleanRoot := filepath.Clean(trimmedRoot)
	info, err := os.Stat(cleanRoot)
	if err != nil || !info.IsDir() {
		return nil, errors.New("codebase path does not exist or is not a directory")
	}
	if maxFiles <= 0 {
		maxFiles = 500
	}

	var hints []CodeEntityHint
	scannedFiles := 0
	walkErr := filepath.WalkDir(cleanRoot, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		if d.IsDir() {
			if _, skip := ignoredScanDirs[d.Name()]; skip {
				return filepath.SkipDir
			}
			return nil
		}
		if scannedFiles >= maxFiles {
			return fs.SkipAll
		}
		ext := strings.ToLower(filepath.Ext(d.Name()))
		if ext != ".go" && ext != ".java" && ext != ".prisma" {
			return nil
		}
		if ext == ".go" && strings.HasSuffix(strings.ToLower(d.Name()), "_test.go") {
			return nil
		}
		fInfo, statErr := d.Info()
		if statErr != nil || !fInfo.Mode().IsRegular() || fInfo.Size() > 512*1024 {
			return nil
		}
		scannedFiles++
		raw, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil
		}
		rel, relErr := filepath.Rel(cleanRoot, path)
		if relErr != nil {
			rel = d.Name()
		}
		rel = filepath.ToSlash(rel)
		text := string(raw)
		switch ext {
		case ".go":
			hints = append(hints, parseGoEntities(text, rel)...)
		case ".java":
			if hint, ok := parseJavaEntity(text, rel); ok {
				hints = append(hints, hint)
			}
		case ".prisma":
			hints = append(hints, parsePrismaModels(text, rel)...)
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return nil, walkErr
	}
	return hints, nil
}

func parseGoEntities(src string, relPath string) []CodeEntityHint {
	if !strings.Contains(src, "gorm:") && !strings.Contains(src, `db:"`) {
		return nil
	}
	tableOverrides := make(map[string]string)
	for _, m := range reGoTableMethod.FindAllStringSubmatch(src, -1) {
		tableOverrides[m[1]] = m[2]
	}

	lines := strings.Split(strings.ReplaceAll(src, "\r\n", "\n"), "\n")
	var out []CodeEntityHint
	for i := 0; i < len(lines); i++ {
		trimmed := strings.TrimSpace(lines[i])
		m := reGoStructStart.FindStringSubmatch(trimmed)
		if len(m) != 2 {
			continue
		}
		structName := m[1]
		structComment := leadingLineComment(lines, i)
		cols := make(map[string]string)
		hasDBTag := false
		for j := i + 1; j < len(lines); j++ {
			line := lines[j]
			if strings.HasPrefix(strings.TrimSpace(line), "}") {
				i = j
				break
			}
			fm := reGoFieldLine.FindStringSubmatch(line)
			if len(fm) < 3 {
				continue
			}
			fieldName, tagBody, trailing := fm[1], fm[2], strings.TrimSpace(fm[3])
			colName := ""
			if cm := reGormCol.FindStringSubmatch(tagBody); len(cm) == 2 {
				colName = cm[1]
				hasDBTag = true
			} else if dm := reDBTag.FindStringSubmatch(tagBody); len(dm) == 2 && dm[1] != "-" {
				colName = dm[1]
				hasDBTag = true
			} else if strings.Contains(tagBody, "gorm:") {
				colName = camelToSnake(fieldName)
				hasDBTag = true
			}
			if colName == "" {
				continue
			}
			desc := trailing
			if gm := reGormComment.FindStringSubmatch(tagBody); len(gm) == 2 && desc == "" {
				desc = strings.TrimSpace(gm[1])
			}
			if desc == "" {
				desc = leadingLineComment(lines, j)
			}
			cols[colName] = desc
		}
		if !hasDBTag {
			continue
		}
		tableName := tableOverrides[structName]
		if tableName == "" {
			tableName = camelToSnake(structName)
		}
		out = append(out, CodeEntityHint{
			EntityName: structName,
			TableName:  tableName,
			Language:   "go",
			FilePath:   relPath,
			Comment:    structComment,
			Columns:    cols,
		})
	}
	return out
}

func parseJavaEntity(src string, relPath string) (CodeEntityHint, bool) {
	if !strings.Contains(src, "@Entity") && !strings.Contains(src, "@Table") && !strings.Contains(src, "@TableName") {
		return CodeEntityHint{}, false
	}
	cm := reJavaClass.FindStringSubmatch(src)
	if len(cm) != 2 {
		return CodeEntityHint{}, false
	}
	className := cm[1]
	tableName := camelToSnake(strings.TrimSuffix(strings.TrimSuffix(className, "Entity"), "PO"))
	if tm := reJavaTable.FindStringSubmatch(src); len(tm) == 2 {
		tableName = tm[1]
	}
	lines := strings.Split(strings.ReplaceAll(src, "\r\n", "\n"), "\n")
	cols := make(map[string]string)
	var pendingCol, pendingDoc string
	inDoc := false
	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		switch {
		case strings.HasPrefix(line, "/**"):
			inDoc = true
			cleaned := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(line, "/**"), "*/"))
			if cleaned != "" && !strings.HasPrefix(cleaned, "@") {
				pendingDoc = cleaned
			}
			if strings.HasSuffix(line, "*/") {
				inDoc = false
			}
		case inDoc:
			if strings.HasSuffix(line, "*/") {
				inDoc = false
				continue
			}
			cleaned := strings.TrimSpace(strings.TrimPrefix(line, "*"))
			if cleaned != "" && !strings.HasPrefix(cleaned, "@") && pendingDoc == "" {
				pendingDoc = cleaned
			}
		case strings.HasPrefix(line, "//"):
			pendingDoc = strings.TrimSpace(strings.TrimPrefix(line, "//"))
		case strings.Contains(line, "@Column"):
			if m := reJavaColumn.FindStringSubmatch(line); len(m) == 2 {
				pendingCol = m[1]
			}
		default:
			if fm := reJavaField.FindStringSubmatch(line); len(fm) == 2 {
				col := pendingCol
				if col == "" {
					col = camelToSnake(fm[1])
				}
				cols[col] = pendingDoc
				pendingCol, pendingDoc = "", ""
			}
		}
	}
	return CodeEntityHint{
		EntityName: className,
		TableName:  tableName,
		Language:   "java",
		FilePath:   relPath,
		Columns:    cols,
	}, len(cols) > 0
}

func parsePrismaModels(src string, relPath string) []CodeEntityHint {
	lines := strings.Split(strings.ReplaceAll(src, "\r\n", "\n"), "\n")
	var out []CodeEntityHint
	for i := 0; i < len(lines); i++ {
		trimmed := strings.TrimSpace(lines[i])
		mm := rePrismaModel.FindStringSubmatch(trimmed)
		if len(mm) != 2 {
			continue
		}
		modelName := mm[1]
		modelDoc := leadingPrismaComment(lines, i)
		tableName := camelToSnake(modelName)
		cols := make(map[string]string)
		for j := i + 1; j < len(lines); j++ {
			line := strings.TrimSpace(lines[j])
			if strings.HasPrefix(line, "}") {
				i = j
				break
			}
			if tm := rePrismaTableMap.FindStringSubmatch(line); len(tm) == 2 {
				tableName = tm[1]
				continue
			}
			if line == "" || strings.HasPrefix(line, "//") || strings.HasPrefix(line, "@@") {
				continue
			}
			fm := rePrismaFieldLine.FindStringSubmatch(line)
			if len(fm) < 3 {
				continue
			}
			colName := fm[1]
			rest := fm[2]
			if mapMatch := rePrismaFieldMap.FindStringSubmatch(rest); len(mapMatch) == 2 {
				colName = mapMatch[1]
			}
			doc := ""
			if idx := strings.Index(rest, "//"); idx >= 0 {
				doc = strings.TrimSpace(strings.TrimLeft(rest[idx:], "/"))
			}
			if doc == "" {
				doc = leadingPrismaComment(lines, j)
			}
			cols[colName] = doc
		}
		out = append(out, CodeEntityHint{
			EntityName: modelName,
			TableName:  tableName,
			Language:   "prisma",
			FilePath:   relPath,
			Comment:    modelDoc,
			Columns:    cols,
		})
	}
	return out
}

func leadingLineComment(lines []string, idx int) string {
	if idx <= 0 {
		return ""
	}
	prev := strings.TrimSpace(lines[idx-1])
	if strings.HasPrefix(prev, "//") {
		return strings.TrimSpace(strings.TrimPrefix(prev, "//"))
	}
	return ""
}

func leadingPrismaComment(lines []string, idx int) string {
	if idx <= 0 {
		return ""
	}
	prev := strings.TrimSpace(lines[idx-1])
	if strings.HasPrefix(prev, "//") {
		return strings.TrimSpace(strings.TrimLeft(prev, "/"))
	}
	return ""
}

func camelToSnake(name string) string {
	runes := []rune(strings.TrimSpace(name))
	var b strings.Builder
	for i, r := range runes {
		if unicode.IsUpper(r) {
			if i > 0 && (unicode.IsLower(runes[i-1]) || (i+1 < len(runes) && unicode.IsLower(runes[i+1]))) {
				b.WriteByte('_')
			}
			b.WriteRune(unicode.ToLower(r))
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}
