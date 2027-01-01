package syncjob

import (
	"fmt"
	"strings"
)

const (
	ProgrammableConflictReplace      = "replace"
	ProgrammableConflictSkipExisting = "skip_existing"
	ProgrammableConflictDropRecreate = "drop_recreate"
)

// ProgrammableObjectOptions controls syncing non-table SQL objects
// (views, functions, stored procedures, triggers) for a sync or compare task.
type ProgrammableObjectOptions struct {
	IncludeViews       bool     `json:"includeViews,omitempty"`
	IncludeFunctions   bool     `json:"includeFunctions,omitempty"`
	IncludeProcedures  bool     `json:"includeProcedures,omitempty"`
	IncludeTriggers    bool     `json:"includeTriggers,omitempty"`
	ConflictPolicy     string   `json:"conflictPolicy,omitempty"`
	StripDefiner       *bool    `json:"stripDefiner,omitempty"`
	SelectedViews      []string `json:"selectedViews,omitempty"`
	SelectedFunctions  []string `json:"selectedFunctions,omitempty"`
	SelectedProcedures []string `json:"selectedProcedures,omitempty"`
	SelectedTriggers   []string `json:"selectedTriggers,omitempty"`
}

// HasAnyEnabled reports whether at least one programmable object category is selected.
func (o *ProgrammableObjectOptions) HasAnyEnabled() bool {
	if o == nil {
		return false
	}
	return o.IncludeViews || o.IncludeFunctions || o.IncludeProcedures || o.IncludeTriggers
}

// EffectiveConflictPolicy returns the normalized conflict policy, defaulting to replace.
func (o *ProgrammableObjectOptions) EffectiveConflictPolicy() string {
	if o == nil {
		return ProgrammableConflictReplace
	}
	switch strings.ToLower(strings.TrimSpace(o.ConflictPolicy)) {
	case "", ProgrammableConflictReplace:
		return ProgrammableConflictReplace
	case ProgrammableConflictSkipExisting:
		return ProgrammableConflictSkipExisting
	case ProgrammableConflictDropRecreate:
		return ProgrammableConflictDropRecreate
	default:
		return strings.ToLower(strings.TrimSpace(o.ConflictPolicy))
	}
}

// EffectiveStripDefiner reports whether DEFINER clauses should be stripped before applying DDL.
func (o *ProgrammableObjectOptions) EffectiveStripDefiner() bool {
	if o == nil || o.StripDefiner == nil {
		return true
	}
	return *o.StripDefiner
}

// NormalizeProgrammableObjectOptions canonicalizes options and collapses an all-disabled
// block to nil so existing job definitions keep byte-identical plan hashes.
func NormalizeProgrammableObjectOptions(input *ProgrammableObjectOptions) *ProgrammableObjectOptions {
	if input == nil || !input.HasAnyEnabled() {
		return nil
	}
	normalized := &ProgrammableObjectOptions{
		IncludeViews:       input.IncludeViews,
		IncludeFunctions:   input.IncludeFunctions,
		IncludeProcedures:  input.IncludeProcedures,
		IncludeTriggers:    input.IncludeTriggers,
		ConflictPolicy:     strings.ToLower(strings.TrimSpace(input.ConflictPolicy)),
		SelectedViews:      normalizeUniqueStrings(input.SelectedViews),
		SelectedFunctions:  normalizeUniqueStrings(input.SelectedFunctions),
		SelectedProcedures: normalizeUniqueStrings(input.SelectedProcedures),
		SelectedTriggers:   normalizeUniqueStrings(input.SelectedTriggers),
	}
	if normalized.ConflictPolicy == "" {
		normalized.ConflictPolicy = ProgrammableConflictReplace
	}
	if input.StripDefiner != nil && !*input.StripDefiner {
		value := false
		normalized.StripDefiner = &value
	}
	return normalized
}

// ValidateProgrammableObjectOptions checks task-level compatibility for programmable object sync.
func ValidateProgrammableObjectOptions(definition JobDefinition) error {
	opts := definition.Options.ProgrammableObjects
	if !opts.HasAnyEnabled() {
		return nil
	}
	switch opts.EffectiveConflictPolicy() {
	case ProgrammableConflictReplace, ProgrammableConflictSkipExisting, ProgrammableConflictDropRecreate:
	default:
		return fmt.Errorf("unsupported programmable object conflict policy %q", opts.ConflictPolicy)
	}
	switch definition.Kind {
	case JobKindMigration, JobKindReconcile, JobKindCompare:
	default:
		return fmt.Errorf("programmable object sync is not supported for %s jobs", definition.Kind)
	}
	if definition.IncrementalMode != IncrementalSnapshot {
		return fmt.Errorf("programmable object sync only supports snapshot execution")
	}
	if !contentAllowsSchemaChanges(definition.Options.Content) {
		return fmt.Errorf("programmable object sync requires schema or schema+data content")
	}
	return nil
}

// HasProgrammableObjectSync reports whether the job definition enables any programmable object sync.
func (d JobDefinition) HasProgrammableObjectSync() bool {
	return d.Options.ProgrammableObjects.HasAnyEnabled()
}
