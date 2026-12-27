package plugin

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
)

type uiNodeFieldMask uint16

const (
	uiFieldChildren uiNodeFieldMask = 1 << iota
	uiFieldArguments
	uiFieldTable
	uiFieldBadge
	uiFieldTone
	uiFieldConfirm
	uiFieldDefaultOpen
	uiFieldValue
	uiFieldItems
	uiFieldLanguage
	uiFieldDiff
	uiFieldLines
	uiFieldPercent
	uiFieldFields
)

var uiNodeAllowedFields = map[string]uiNodeFieldMask{
	"text":        0,
	"empty":       0,
	"alert":       uiFieldTone | uiFieldConfirm,
	"column":      uiFieldChildren,
	"row":         uiFieldChildren,
	"section":     uiFieldChildren,
	"split":       uiFieldChildren,
	"tabs":        uiFieldChildren,
	"card":        uiFieldChildren | uiFieldBadge | uiFieldTone,
	"collapsible": uiFieldChildren | uiFieldBadge | uiFieldDefaultOpen,
	"button":      uiFieldArguments | uiFieldTone | uiFieldConfirm,
	"table":       uiFieldTable,
	"stat":        uiFieldValue | uiFieldTone,
	"key-value":   uiFieldItems,
	"code":        uiFieldLanguage,
	"diff":        uiFieldDiff | uiFieldLanguage,
	"log":         uiFieldLines,
	"badge":       uiFieldTone,
	"progress":    uiFieldPercent | uiFieldTone,
	"form":        uiFieldArguments | uiFieldBadge | uiFieldConfirm | uiFieldFields,
}

func validUITone(tone string) bool {
	switch tone {
	case "default", "info", "success", "warning", "danger":
		return true
	default:
		return false
	}
}

func validUICodeLanguage(language string) bool {
	switch language {
	case "sql", "json", "javascript", "text", "yaml":
		return true
	default:
		return false
	}
}

func presentUINodeFields(node UINode) uiNodeFieldMask {
	var mask uiNodeFieldMask
	if len(node.Children) > 0 {
		mask |= uiFieldChildren
	}
	if len(node.Arguments) > 0 {
		mask |= uiFieldArguments
	}
	if len(node.Columns) > 0 || len(node.Rows) > 0 {
		mask |= uiFieldTable
	}
	if node.Badge != "" {
		mask |= uiFieldBadge
	}
	if node.Tone != "" {
		mask |= uiFieldTone
	}
	if node.Confirm != "" {
		mask |= uiFieldConfirm
	}
	if node.DefaultOpen != nil {
		mask |= uiFieldDefaultOpen
	}
	if node.Value != "" {
		mask |= uiFieldValue
	}
	if len(node.Items) > 0 {
		mask |= uiFieldItems
	}
	if node.Language != "" {
		mask |= uiFieldLanguage
	}
	if node.Before != "" || node.After != "" {
		mask |= uiFieldDiff
	}
	if len(node.Lines) > 0 {
		mask |= uiFieldLines
	}
	if node.Percent != nil {
		mask |= uiFieldPercent
	}
	if len(node.Fields) > 0 {
		mask |= uiFieldFields
	}
	return mask
}

func validateSharedUINode(node UINode, commands map[string]bool, depth int, count *int, surface string) error {
	*count++
	if depth > maxPageNodeDepth || *count > maxPageNodes {
		return fmt.Errorf("%s tree exceeds limit", surface)
	}
	if len(node.Text) > 16384 || len(node.Title) > 1024 || len(node.Arguments) > 64<<10 {
		return fmt.Errorf("%s text or arguments exceed limit", surface)
	}
	if len(node.Arguments) > 0 && !json.Valid(node.Arguments) {
		return fmt.Errorf("invalid %s arguments", surface)
	}
	allowedMask, supported := uiNodeAllowedFields[node.Type]
	if !supported {
		return fmt.Errorf("unsupported %s element", surface)
	}
	if node.Type == "button" || node.Type == "form" {
		if !commands[node.Command] {
			return fmt.Errorf("%s %s references undeclared command", surface, node.Type)
		}
	} else if node.Command != "" {
		return fmt.Errorf("non-button command is unsupported")
	}
	if presentUINodeFields(node)&^allowedMask != 0 {
		return fmt.Errorf("%s element field is not supported", surface)
	}
	if len(node.Badge) > 256 || strings.ContainsRune(node.Badge, 0) {
		return fmt.Errorf("invalid %s badge", surface)
	}
	if len(node.Confirm) > 512 || strings.ContainsRune(node.Confirm, 0) {
		return fmt.Errorf("invalid %s confirm prompt", surface)
	}
	if len(node.Value) > 1024 || strings.ContainsRune(node.Value, 0) {
		return fmt.Errorf("invalid %s stat value", surface)
	}
	if len(node.Before) > 16384 || len(node.After) > 16384 {
		return fmt.Errorf("%s diff exceeds limit", surface)
	}
	if node.Tone != "" && !validUITone(node.Tone) {
		return fmt.Errorf("unsupported %s tone", surface)
	}
	if node.Language != "" && !validUICodeLanguage(node.Language) {
		return fmt.Errorf("unsupported %s code language", surface)
	}
	if err := validateSharedUINodeDetails(node, surface); err != nil {
		return err
	}
	for _, child := range node.Children {
		if err := validateSharedUINode(child, commands, depth+1, count, surface); err != nil {
			return err
		}
	}
	return nil
}

func validateSharedUINodeDetails(node UINode, surface string) error {
	if len(node.Columns) > 32 || len(node.Rows) > 500 || len(node.Children) > 128 {
		return fmt.Errorf("%s data exceeds limit", surface)
	}
	switch node.Type {
	case "split":
		if len(node.Children) < 1 || len(node.Children) > 2 {
			return fmt.Errorf("%s split requires one or two children", surface)
		}
	case "tabs":
		if len(node.Children) < 1 {
			return fmt.Errorf("%s tabs require at least one child", surface)
		}
	case "progress":
		if node.Percent == nil || math.IsNaN(*node.Percent) || math.IsInf(*node.Percent, 0) || *node.Percent < 0 || *node.Percent > 100 {
			return fmt.Errorf("invalid %s progress percent", surface)
		}
	case "key-value":
		if len(node.Items) > 64 {
			return fmt.Errorf("%s key-value items exceed limit", surface)
		}
		for _, item := range node.Items {
			if !validManifestText(item.Label, 256) || len(item.Value) > 4096 || strings.ContainsRune(item.Value, 0) {
				return fmt.Errorf("invalid %s key-value item", surface)
			}
		}
	case "log":
		if len(node.Lines) > 200 {
			return fmt.Errorf("%s log lines exceed limit", surface)
		}
		totalBytes := 0
		for _, line := range node.Lines {
			if strings.ContainsRune(line, 0) {
				return fmt.Errorf("invalid %s log line", surface)
			}
			totalBytes += len(line)
		}
		if totalBytes > 64<<10 {
			return fmt.Errorf("%s log exceeds byte limit", surface)
		}
	case "form":
		if err := validateSharedUIForm(node, surface); err != nil {
			return err
		}
	}
	return validateSharedUITable(node, surface)
}

func validateSharedUIForm(node UINode, surface string) error {
	if len(node.Arguments) > 0 {
		var base map[string]any
		if err := json.Unmarshal(node.Arguments, &base); err != nil || base == nil {
			return fmt.Errorf("%s form arguments must be an object", surface)
		}
	}
	if len(node.Fields) > 32 {
		return fmt.Errorf("%s form fields exceed limit", surface)
	}
	seen := make(map[string]bool, len(node.Fields))
	for _, field := range node.Fields {
		if !validManifestText(field.Name, 128) || seen[field.Name] ||
			field.Name == "__proto__" || field.Name == "constructor" || field.Name == "prototype" {
			return fmt.Errorf("invalid or duplicate %s form field", surface)
		}
		seen[field.Name] = true
		if !validManifestText(field.Label, 256) || len(field.Placeholder) > 256 || strings.ContainsRune(field.Placeholder, 0) {
			return fmt.Errorf("invalid %s form field label", surface)
		}
		if err := validateSharedUIFormFieldKind(field, surface); err != nil {
			return err
		}
	}
	return nil
}

func validateSharedUIFormFieldKind(field UIFormField, surface string) error {
	switch field.Kind {
	case "text", "number", "select", "switch":
	default:
		return fmt.Errorf("unsupported %s form field kind", surface)
	}
	if len(field.DefaultValue) > 0 {
		if len(field.DefaultValue) > 4096 || !json.Valid(field.DefaultValue) {
			return fmt.Errorf("invalid %s form field default value", surface)
		}
		var parsed any
		if err := json.Unmarshal(field.DefaultValue, &parsed); err != nil {
			return fmt.Errorf("invalid %s form field default value", surface)
		}
		switch value := parsed.(type) {
		case string:
			if strings.ContainsRune(value, 0) {
				return fmt.Errorf("invalid %s form field default value", surface)
			}
		case float64, bool:
		default:
			return fmt.Errorf("unsupported %s form field default value", surface)
		}
	}
	if field.Kind == "select" {
		if len(field.Options) < 1 || len(field.Options) > 64 {
			return fmt.Errorf("invalid %s form select options", surface)
		}
		for _, opt := range field.Options {
			if !validManifestText(opt.Label, 256) || len(opt.Value) > 256 || strings.ContainsRune(opt.Value, 0) {
				return fmt.Errorf("invalid %s form select option", surface)
			}
		}
	} else if len(field.Options) > 0 {
		return fmt.Errorf("non-select %s form field cannot declare options", surface)
	}
	return nil
}

func validateSharedUITable(node UINode, surface string) error {
	keys := make(map[string]bool, len(node.Columns))
	for _, column := range node.Columns {
		if !validManifestText(column.Key, 128) || !validManifestText(column.Title, 256) || keys[column.Key] {
			return fmt.Errorf("invalid %s column", surface)
		}
		keys[column.Key] = true
	}
	dataBytes := 0
	for _, row := range node.Rows {
		if len(row) > 32 {
			return fmt.Errorf("%s row exceeds limit", surface)
		}
		for key, value := range row {
			dataBytes += len(key) + len(value)
			if !keys[key] || !json.Valid(value) {
				return fmt.Errorf("invalid %s cell", surface)
			}
		}
	}
	if dataBytes > 256<<10 {
		return fmt.Errorf("%s data exceeds byte limit", surface)
	}
	return nil
}
