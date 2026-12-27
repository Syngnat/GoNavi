package semantics

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

var (
	reUnsafeIDChars = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
	semanticsStoreMu sync.RWMutex
)

// Store manages per-connection semantic layer YAML files under GoNavi's config
// root and optionally merges project-local .gonavi/semantics.yaml files.
type Store struct {
	rootDir string
}

// NewStore creates a semantic-layer store rooted at configDir/semantics.
func NewStore(configDir string) *Store {
	return &Store{rootDir: filepath.Join(strings.TrimSpace(configDir), "semantics")}
}

func (s *Store) filePath(connectionID string) (string, error) {
	id := strings.TrimSpace(connectionID)
	if id == "" {
		return "", errors.New("connectionId is required")
	}
	safe := reUnsafeIDChars.ReplaceAllString(id, "_")
	return filepath.Join(s.rootDir, safe+".yaml"), nil
}

// LoadRaw reads only the user-persisted connection YAML without overlaying
// repo-local .gonavi/semantics.yaml, suitable for UI editing and read-modify-write saves.
func (s *Store) LoadRaw(connectionID string) (SemanticCatalog, error) {
	semanticsStoreMu.RLock()
	defer semanticsStoreMu.RUnlock()
	return s.loadRawUnlocked(connectionID)
}

func (s *Store) loadRawUnlocked(connectionID string) (SemanticCatalog, error) {
	path, err := s.filePath(connectionID)
	if err != nil {
		return SemanticCatalog{}, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return SemanticCatalog{ConnectionID: strings.TrimSpace(connectionID)}, nil
	}
	if err != nil {
		return SemanticCatalog{}, fmt.Errorf("read semantic catalog: %w", err)
	}
	cat, err := ParseYAML(string(data))
	if err != nil {
		return SemanticCatalog{}, err
	}
	cat.ConnectionID = strings.TrimSpace(connectionID)
	return cat.Normalize(), nil
}

// Load reads the persisted SemanticCatalog for connectionID and non-destructively
// merges any project-local <CodebasePath>/.gonavi/semantics.yaml rules when present.
func (s *Store) Load(connectionID string) (SemanticCatalog, error) {
	semanticsStoreMu.RLock()
	cat, err := s.loadRawUnlocked(connectionID)
	semanticsStoreMu.RUnlock()
	if err != nil {
		return SemanticCatalog{}, err
	}
	if cat.CodebasePath != "" {
		if repoCat, ok := loadRepoLocalSemantics(cat.CodebasePath); ok {
			cat = mergeRepoSemantics(cat, repoCat)
		}
	}
	return cat.Normalize(), nil
}

// Save atomically persists the normalized SemanticCatalog for connectionID.
func (s *Store) Save(connectionID string, catalog SemanticCatalog) (SemanticCatalog, error) {
	semanticsStoreMu.Lock()
	defer semanticsStoreMu.Unlock()

	path, err := s.filePath(connectionID)
	if err != nil {
		return SemanticCatalog{}, err
	}
	catalog.ConnectionID = strings.TrimSpace(connectionID)
	norm := catalog.Normalize()
	yamlText, err := norm.MarshalYAML()
	if err != nil {
		return SemanticCatalog{}, err
	}
	if err := os.MkdirAll(s.rootDir, 0o700); err != nil {
		return SemanticCatalog{}, fmt.Errorf("create semantics dir: %w", err)
	}
	tmp, err := os.CreateTemp(s.rootDir, ".semantics-*.tmp")
	if err != nil {
		return SemanticCatalog{}, fmt.Errorf("stage semantics file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpName) }
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		cleanup()
		return SemanticCatalog{}, err
	}
	if _, err := tmp.WriteString(yamlText); err != nil {
		_ = tmp.Close()
		cleanup()
		return SemanticCatalog{}, err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		cleanup()
		return SemanticCatalog{}, err
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return SemanticCatalog{}, err
	}
	if err := os.Rename(tmpName, path); err != nil {
		cleanup()
		return SemanticCatalog{}, fmt.Errorf("commit semantics file: %w", err)
	}
	return norm, nil
}

func loadRepoLocalSemantics(codebasePath string) (SemanticCatalog, bool) {
	candidate := filepath.Join(strings.TrimSpace(codebasePath), ".gonavi", "semantics.yaml")
	info, err := os.Stat(candidate)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 512*1024 {
		return SemanticCatalog{}, false
	}
	raw, err := os.ReadFile(candidate)
	if err != nil {
		return SemanticCatalog{}, false
	}
	parsed, err := ParseYAML(string(raw))
	if err != nil {
		return SemanticCatalog{}, false
	}
	return parsed, true
}

func mergeRepoSemantics(primary SemanticCatalog, repo SemanticCatalog) SemanticCatalog {
	if primary.BusinessDomain == "" {
		primary.BusinessDomain = repo.BusinessDomain
	}
	primary.DeprecatedTables = append(primary.DeprecatedTables, repo.DeprecatedTables...)

	seenMetric := make(map[string]struct{}, len(primary.Metrics))
	for _, m := range primary.Metrics {
		seenMetric[strings.ToLower(strings.TrimSpace(m.Name))] = struct{}{}
	}
	for _, m := range repo.Metrics {
		k := strings.ToLower(strings.TrimSpace(m.Name))
		if k != "" {
			if _, exists := seenMetric[k]; !exists {
				seenMetric[k] = struct{}{}
				primary.Metrics = append(primary.Metrics, m)
			}
		}
	}

	seenEnum := make(map[string]struct{}, len(primary.Enums))
	for _, e := range primary.Enums {
		seenEnum[strings.ToLower(e.Table+"."+e.Column)] = struct{}{}
	}
	for _, e := range repo.Enums {
		k := strings.ToLower(e.Table + "." + e.Column)
		if k != "." {
			if _, exists := seenEnum[k]; !exists {
				seenEnum[k] = struct{}{}
				primary.Enums = append(primary.Enums, e)
			}
		}
	}

	seenJoin := make(map[string]struct{}, len(primary.ImplicitJoins))
	for _, j := range primary.ImplicitJoins {
		seenJoin[joinKey(j)] = struct{}{}
	}
	for _, j := range repo.ImplicitJoins {
		k := joinKey(j)
		if _, exists := seenJoin[k]; !exists {
			seenJoin[k] = struct{}{}
			primary.ImplicitJoins = append(primary.ImplicitJoins, j)
		}
	}

	seenGolden := make(map[string]struct{}, len(primary.GoldenQueries))
	for _, g := range primary.GoldenQueries {
		seenGolden[fingerprintSQL(g.SQL)] = struct{}{}
	}
	for _, g := range repo.GoldenQueries {
		fp := fingerprintSQL(g.SQL)
		if fp != "" {
			if _, exists := seenGolden[fp]; !exists {
				seenGolden[fp] = struct{}{}
				primary.GoldenQueries = append(primary.GoldenQueries, g)
			}
		}
	}
	return primary
}
