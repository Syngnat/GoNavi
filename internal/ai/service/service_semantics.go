package aiservice

import (
	"errors"
	"strings"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
	"GoNavi-Wails/internal/ai/semantics"
)

func (s *Service) semanticsStore() *semantics.Store {
	dir := strings.TrimSpace(s.getConfigDir())
	if dir == "" {
		dir = resolveConfigDir()
	}
	return semantics.NewStore(dir)
}

// AIGetConnectionSemantics loads the user-editable database semantic layer for connectionID.
func (s *Service) AIGetConnectionSemantics(connectionID string) (semantics.SemanticCatalog, error) {
	if s == nil {
		return semantics.SemanticCatalog{}, errors.New("AI Service is nil")
	}
	return s.semanticsStore().LoadRaw(connectionID)
}

// AISaveConnectionSemantics validates and persists the semantic layer for connectionID.
func (s *Service) AISaveConnectionSemantics(connectionID string, catalog semantics.SemanticCatalog) (semantics.SemanticCatalog, error) {
	if s == nil {
		return semantics.SemanticCatalog{}, errors.New("AI Service is nil")
	}
	return s.semanticsStore().Save(connectionID, catalog)
}

// AIExportConnectionSemanticsYAML serializes connectionID's semantic catalog to YAML.
func (s *Service) AIExportConnectionSemanticsYAML(connectionID string) (string, error) {
	cat, err := s.AIGetConnectionSemantics(connectionID)
	if err != nil {
		return "", err
	}
	return cat.MarshalYAML()
}

// AIImportConnectionSemanticsYAML parses YAML text and saves it as connectionID's semantic catalog.
func (s *Service) AIImportConnectionSemanticsYAML(connectionID string, yamlText string) (semantics.SemanticCatalog, error) {
	if s == nil {
		return semantics.SemanticCatalog{}, errors.New("AI Service is nil")
	}
	parsed, err := semantics.ParseYAML(yamlText)
	if err != nil {
		return semantics.SemanticCatalog{}, err
	}
	return s.semanticsStore().Save(connectionID, parsed)
}

// AIDistillConnectionSemantics extracts verified golden SQL templates and implicit
// JOIN relationships from saved queries / recent SQL history and persists them.
func (s *Service) AIDistillConnectionSemantics(connectionID string, samples []semantics.QuerySample) (semantics.DistillResult, error) {
	if s == nil {
		return semantics.DistillResult{}, errors.New("AI Service is nil")
	}
	existing, err := s.semanticsStore().LoadRaw(connectionID)
	if err != nil {
		return semantics.DistillResult{}, err
	}
	distilled := semantics.DistillFromQueries(samples, existing, 12)
	saved, err := s.semanticsStore().Save(connectionID, distilled.Catalog)
	if err != nil {
		return semantics.DistillResult{}, err
	}
	distilled.Catalog = saved
	return distilled, nil
}

// AIScanCodebaseSemantics performs a bounded read-only scan over a local Go/Java/Prisma
// repository directory to extract ORM entity and column comments into connectionID's semantic catalog.
func (s *Service) AIScanCodebaseSemantics(connectionID string, codebasePath string) (semantics.SemanticCatalog, error) {
	if s == nil {
		return semantics.SemanticCatalog{}, errors.New("AI Service is nil")
	}
	existing, err := s.semanticsStore().LoadRaw(connectionID)
	if err != nil {
		return semantics.SemanticCatalog{}, err
	}
	hints, err := semantics.ScanCodebase(s.agentLifecycleContext(), codebasePath, 500)
	if err != nil {
		return semantics.SemanticCatalog{}, err
	}
	existing.CodebasePath = strings.TrimSpace(codebasePath)
	existing.CodeEntities = hints
	return s.semanticsStore().Save(connectionID, existing)
}

func (s *Service) semanticPromptForWorkspace(snapshot *runharness.WorkspaceSnapshot, providerID string, compact bool) string {
	if s == nil || snapshot == nil || snapshot.ActiveContext == nil {
		return ""
	}
	connID, _ := snapshot.ActiveContext["connectionId"].(string)
	connID = strings.TrimSpace(connID)
	if connID == "" {
		return ""
	}
	envType, _ := snapshot.ActiveContext["environmentType"].(string)
	fence := s.AIResolveConnectionFence(connID, envType)
	if fence.Mode == ai.FenceModeDisabled {
		return ""
	}
	if fence.Mode == ai.FenceModeLocalOnly && !s.isProviderLocalLoopback(providerID) {
		return ""
	}
	catalog, err := s.semanticsStore().Load(connID)
	if err != nil || catalog.IsEmpty() {
		return ""
	}
	budget := 3200
	if compact {
		budget = 1000
	}
	return catalog.FormatPromptSection(budget)
}
