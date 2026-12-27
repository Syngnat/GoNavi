package plugin

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"
)

// CustomPanelPermission is the explicit trust a package declares to ship custom
// HTML. Install previews and permission lists show it before anything runs.
const CustomPanelPermission = "ui.html-panel"

// MaxCustomPanelHTMLBytes bounds one custom HTML document. The host copies at
// most this many bytes into the sandboxed frame and renders nothing beyond it.
const MaxCustomPanelHTMLBytes = 256 << 10

// validatePanelHTML accepts bounded UTF-8 text only. Markup is inert data here:
// the host never renders it, so no sanitizer can be bypassed in the host DOM.
func validatePanelHTML(p HTMLPanel) error {
	if strings.TrimSpace(p.Source) == "" {
		return fmt.Errorf("custom html panel is empty")
	}
	if len(p.Source) > MaxCustomPanelHTMLBytes {
		return fmt.Errorf("custom html panel exceeds size limit")
	}
	if !utf8.ValidString(p.Source) || strings.ContainsRune(p.Source, 0) {
		return fmt.Errorf("custom html panel is not valid text")
	}
	return nil
}

type uiFieldMask uint16

const (
	fieldChildren uiFieldMask = 1 << iota
	fieldArguments
	fieldTable
	fieldBadge
	fieldTone
	fieldConfirm
	fieldDefaultOpen
	fieldValue
	fieldItems
	fieldLanguage
	fieldDiff
	fieldLines
	fieldPercent
	fieldFields
)

var allowedUINodeFields = map[string]uiFieldMask{
	"text":        0,
	"empty":       0,
	"alert":       fieldTone | fieldConfirm,
	"column":      fieldChildren,
	"row":         fieldChildren,
	"section":     fieldChildren,
	"split":       fieldChildren,
	"tabs":        fieldChildren,
	"card":        fieldChildren | fieldBadge | fieldTone,
	"collapsible": fieldChildren | fieldBadge | fieldDefaultOpen,
	"button":      fieldArguments | fieldTone | fieldConfirm,
	"table":       fieldTable,
	"stat":        fieldValue | fieldTone,
	"key-value":   fieldItems,
	"code":        fieldLanguage,
	"diff":        fieldDiff | fieldLanguage,
	"log":         fieldLines,
	"badge":       fieldTone,
	"progress":    fieldPercent | fieldTone,
	"form":        fieldArguments | fieldBadge | fieldConfirm | fieldFields,
}

func presentNodeFields(n UINode) uiFieldMask {
	var mask uiFieldMask
	if len(n.Children) > 0 {
		mask |= fieldChildren
	}
	if len(n.Arguments) > 0 {
		mask |= fieldArguments
	}
	if len(n.Columns) > 0 || len(n.Rows) > 0 {
		mask |= fieldTable
	}
	if n.Badge != "" {
		mask |= fieldBadge
	}
	if n.Tone != "" {
		mask |= fieldTone
	}
	if n.Confirm != "" {
		mask |= fieldConfirm
	}
	if n.DefaultOpen != nil {
		mask |= fieldDefaultOpen
	}
	if n.Value != "" {
		mask |= fieldValue
	}
	if len(n.Items) > 0 {
		mask |= fieldItems
	}
	if n.Language != "" {
		mask |= fieldLanguage
	}
	if n.Before != "" || n.After != "" {
		mask |= fieldDiff
	}
	if len(n.Lines) > 0 {
		mask |= fieldLines
	}
	if n.Percent != nil {
		mask |= fieldPercent
	}
	if len(n.Fields) > 0 {
		mask |= fieldFields
	}
	return mask
}

func validateNode(n UINode, commands map[string]bool, depth int, count *int) error {
	*count++
	if depth > 16 || *count > 512 {
		return fmt.Errorf("panel tree exceeds limit")
	}
	if len(n.Text) > 16384 || len(n.Title) > 1024 || len(n.Arguments) > 64<<10 {
		return fmt.Errorf("panel text or arguments exceed limit")
	}
	if len(n.Arguments) > 0 && !json.Valid(n.Arguments) {
		return fmt.Errorf("invalid panel arguments")
	}
	allowedMask, ok := allowedUINodeFields[n.Type]
	if !ok {
		return fmt.Errorf("unsupported panel element")
	}
	if n.Type == "button" || n.Type == "form" {
		if !commands[n.Command] {
			return fmt.Errorf("panel %s references undeclared command", n.Type)
		}
	} else if n.Command != "" {
		return fmt.Errorf("non-button command is unsupported")
	}
	if presentNodeFields(n)&^allowedMask != 0 {
		return fmt.Errorf("panel element field is not supported")
	}
	if len(n.Badge) > 256 || strings.ContainsRune(n.Badge, 0) ||
		len(n.Confirm) > 512 || strings.ContainsRune(n.Confirm, 0) ||
		len(n.Value) > 1024 || strings.ContainsRune(n.Value, 0) ||
		len(n.Before) > 16384 || len(n.After) > 16384 {
		return fmt.Errorf("panel element attribute exceeds limit")
	}
	if n.Tone != "" {
		switch n.Tone {
		case "default", "info", "success", "warning", "danger":
		default:
			return fmt.Errorf("unsupported panel tone")
		}
	}
	if n.Language != "" {
		switch n.Language {
		case "sql", "json", "javascript", "text", "yaml":
		default:
			return fmt.Errorf("unsupported panel code language")
		}
	}
	if err := validateNodeTypeDetails(n); err != nil {
		return err
	}
	for _, child := range n.Children {
		if err := validateNode(child, commands, depth+1, count); err != nil {
			return err
		}
	}
	return nil
}

func validateNodeTypeDetails(n UINode) error {
	if len(n.Columns) > 32 || len(n.Rows) > 500 || len(n.Children) > 128 {
		return fmt.Errorf("panel data exceeds limit")
	}
	switch n.Type {
	case "split":
		if len(n.Children) < 1 || len(n.Children) > 2 {
			return fmt.Errorf("panel split requires one or two children")
		}
	case "tabs":
		if len(n.Children) < 1 {
			return fmt.Errorf("panel tabs require at least one child")
		}
	case "progress":
		if n.Percent == nil || math.IsNaN(*n.Percent) || math.IsInf(*n.Percent, 0) || *n.Percent < 0 || *n.Percent > 100 {
			return fmt.Errorf("invalid panel progress percent")
		}
	case "key-value":
		if len(n.Items) > 64 {
			return fmt.Errorf("panel key-value items exceed limit")
		}
		for _, item := range n.Items {
			if !validText(item.Label, 256) || len(item.Value) > 4096 || strings.ContainsRune(item.Value, 0) {
				return fmt.Errorf("invalid panel key-value item")
			}
		}
	case "log":
		if len(n.Lines) > 200 {
			return fmt.Errorf("panel log lines exceed limit")
		}
		totalBytes := 0
		for _, line := range n.Lines {
			if strings.ContainsRune(line, 0) {
				return fmt.Errorf("invalid panel log line")
			}
			totalBytes += len(line)
		}
		if totalBytes > 64<<10 {
			return fmt.Errorf("panel log exceeds byte limit")
		}
	case "form":
		if err := validateFormNode(n); err != nil {
			return err
		}
	}
	return validateTableNode(n)
}

func validateFormNode(n UINode) error {
	if len(n.Arguments) > 0 {
		var base map[string]any
		if err := json.Unmarshal(n.Arguments, &base); err != nil || base == nil {
			return fmt.Errorf("panel form arguments must be an object")
		}
	}
	if len(n.Fields) > 32 {
		return fmt.Errorf("panel form fields exceed limit")
	}
	seen := make(map[string]bool, len(n.Fields))
	for _, field := range n.Fields {
		if !validText(field.Name, 128) || seen[field.Name] ||
			field.Name == "__proto__" || field.Name == "constructor" || field.Name == "prototype" {
			return fmt.Errorf("invalid or duplicate panel form field")
		}
		seen[field.Name] = true
		if !validText(field.Label, 256) || len(field.Placeholder) > 256 || strings.ContainsRune(field.Placeholder, 0) {
			return fmt.Errorf("invalid panel form field label")
		}
		if err := validateFormFieldKind(field); err != nil {
			return err
		}
	}
	return nil
}

func validateFormFieldKind(field UIFormField) error {
	switch field.Kind {
	case "text", "number", "select", "switch":
	default:
		return fmt.Errorf("unsupported panel form field kind")
	}
	if len(field.DefaultValue) > 0 {
		if len(field.DefaultValue) > 4096 || !json.Valid(field.DefaultValue) {
			return fmt.Errorf("invalid panel form field default value")
		}
		var parsed any
		if err := json.Unmarshal(field.DefaultValue, &parsed); err != nil {
			return fmt.Errorf("invalid panel form field default value")
		}
		switch value := parsed.(type) {
		case string:
			if strings.ContainsRune(value, 0) {
				return fmt.Errorf("invalid panel form field default value")
			}
		case float64, bool:
		default:
			return fmt.Errorf("unsupported panel form field default value")
		}
	}
	if field.Kind == "select" {
		if len(field.Options) < 1 || len(field.Options) > 64 {
			return fmt.Errorf("invalid panel form select options")
		}
		for _, opt := range field.Options {
			if !validText(opt.Label, 256) || len(opt.Value) > 256 || strings.ContainsRune(opt.Value, 0) {
				return fmt.Errorf("invalid panel form select option")
			}
		}
	} else if len(field.Options) > 0 {
		return fmt.Errorf("non-select panel form field cannot declare options")
	}
	return nil
}

func validateTableNode(n UINode) error {
	keys := make(map[string]bool, len(n.Columns))
	for _, c := range n.Columns {
		if !validText(c.Key, 128) || !validText(c.Title, 256) || keys[c.Key] {
			return fmt.Errorf("invalid panel column")
		}
		keys[c.Key] = true
	}
	dataBytes := 0
	for _, row := range n.Rows {
		if len(row) > 32 {
			return fmt.Errorf("panel row exceeds limit")
		}
		for key, value := range row {
			dataBytes += len(key) + len(value)
			if !keys[key] || !json.Valid(value) {
				return fmt.Errorf("invalid panel cell")
			}
		}
	}
	if dataBytes > 256<<10 {
		return fmt.Errorf("panel data exceeds byte limit")
	}
	return nil
}
