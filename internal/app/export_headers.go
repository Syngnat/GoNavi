package app

import (
	"fmt"
	"strings"
)

const (
	exportColumnHeaderModeName        = "name"
	exportColumnHeaderModeComment     = "comment"
	exportColumnHeaderModeCommentName = "comment_name"
)

type exportHeaderOptions struct {
	columnComments            map[string]string
	columnTypes               map[string]string
	columnHeaderMode          string
	includeColumnTypeInHeader bool
}

func normalizeExportColumnHeaderMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case exportColumnHeaderModeName:
		return exportColumnHeaderModeName
	case exportColumnHeaderModeComment:
		return exportColumnHeaderModeComment
	case exportColumnHeaderModeCommentName:
		return exportColumnHeaderModeCommentName
	default:
		return ""
	}
}

func exportHeaderOptionsFromFileOptions(options ExportFileOptions) exportHeaderOptions {
	return exportHeaderOptions{
		columnComments:            options.ColumnComments,
		columnTypes:               resolveXLSXExportColumnTypes(options),
		columnHeaderMode:          normalizeExportColumnHeaderMode(options.ColumnHeaderMode),
		includeColumnTypeInHeader: options.IncludeColumnTypeInHeader,
	}
}

func (o exportHeaderOptions) shouldDeferHeaderForStreamTypes(columns []string) bool {
	if !o.includeColumnTypeInHeader || len(columns) == 0 {
		return false
	}
	if len(o.columnTypes) == 0 {
		return true
	}
	lowerTypes := buildDeterministicLowerMap(o.columnTypes)
	for _, column := range columns {
		if lookupExportColumnMeta(o.columnTypes, lowerTypes, column) == "" {
			return true
		}
	}
	return false
}

func (o *exportHeaderOptions) mergeStreamColumnTypes(columns []string, types []string) {
	if len(columns) == 0 || len(types) == 0 {
		return
	}
	lowerTypes := buildDeterministicLowerMap(o.columnTypes)
	var merged map[string]string
	for i, column := range columns {
		if i >= len(types) {
			break
		}
		if lookupExportColumnMeta(o.columnTypes, lowerTypes, column) != "" {
			continue
		}
		trimmed := strings.TrimSpace(types[i])
		if trimmed == "" {
			continue
		}
		if merged == nil {
			merged = make(map[string]string, len(o.columnTypes)+len(columns))
			for k, v := range o.columnTypes {
				merged[k] = v
			}
		}
		merged[column] = trimmed
	}
	if merged != nil {
		o.columnTypes = merged
	}
}

func buildDeterministicLowerMap(source map[string]string) map[string]string {
	if len(source) == 0 {
		return nil
	}
	values := make(map[string]string, len(source))
	keys := make(map[string]string, len(source))
	for name, raw := range source {
		key := strings.ToLower(strings.TrimSpace(name))
		trimmed := strings.TrimSpace(raw)
		if key == "" || trimmed == "" {
			continue
		}
		if prevKey, exists := keys[key]; !exists || name < prevKey {
			values[key] = trimmed
			keys[key] = name
		}
	}
	return values
}

func lookupExportColumnMeta(exact map[string]string, lower map[string]string, column string) string {
	if len(exact) > 0 {
		if val := strings.TrimSpace(exact[column]); val != "" {
			return val
		}
	}
	if len(lower) > 0 {
		return lower[strings.ToLower(strings.TrimSpace(column))]
	}
	return ""
}

func resolveExportColumnHeadersWithOptions(columns []string, options exportHeaderOptions) []string {
	headers := make([]string, len(columns))
	mode := normalizeExportColumnHeaderMode(options.columnHeaderMode)
	if mode == "" {
		if len(options.columnComments) > 0 {
			mode = exportColumnHeaderModeComment
		} else {
			mode = exportColumnHeaderModeName
		}
	}

	var lowerComments map[string]string
	if mode == exportColumnHeaderModeComment || mode == exportColumnHeaderModeCommentName {
		lowerComments = buildDeterministicLowerMap(options.columnComments)
	}
	var lowerTypes map[string]string
	if options.includeColumnTypeInHeader {
		lowerTypes = buildDeterministicLowerMap(options.columnTypes)
	}

	for index, column := range columns {
		colType := ""
		if options.includeColumnTypeInHeader {
			colType = lookupExportColumnMeta(options.columnTypes, lowerTypes, column)
		}
		comment := ""
		if mode == exportColumnHeaderModeComment || mode == exportColumnHeaderModeCommentName {
			comment = lookupExportColumnMeta(options.columnComments, lowerComments, column)
		}

		switch mode {
		case exportColumnHeaderModeComment:
			base := column
			if comment != "" {
				base = comment
			}
			if colType != "" {
				headers[index] = fmt.Sprintf("%s (%s)", base, colType)
			} else {
				headers[index] = base
			}
		case exportColumnHeaderModeCommentName:
			if comment != "" && comment != column {
				if colType != "" {
					headers[index] = fmt.Sprintf("%s (%s · %s)", comment, column, colType)
				} else {
					headers[index] = fmt.Sprintf("%s (%s)", comment, column)
				}
			} else if colType != "" {
				headers[index] = fmt.Sprintf("%s (%s)", column, colType)
			} else {
				headers[index] = column
			}
		default:
			if colType != "" {
				headers[index] = fmt.Sprintf("%s (%s)", column, colType)
			} else {
				headers[index] = column
			}
		}
	}
	return headers
}

type xlsxExportHeaderRowKind int

const (
	xlsxHeaderRowPrimary xlsxExportHeaderRowKind = iota
	xlsxHeaderRowFieldName
	xlsxHeaderRowFieldType
)

type xlsxExportHeaderRow struct {
	kind   xlsxExportHeaderRowKind
	values []string
}

// resolveXLSXExportHeaderRows splits multi-metadata XLSX headers into layered
// rows (Row 1 primary title/comment, Row 2 field name, Row 3 field type) so
// spreadsheet columns stay compact with clear visual hierarchy.
func resolveXLSXExportHeaderRows(columns []string, options exportHeaderOptions) []xlsxExportHeaderRow {
	mode := normalizeExportColumnHeaderMode(options.columnHeaderMode)
	if mode == "" {
		if len(options.columnComments) > 0 {
			mode = exportColumnHeaderModeComment
		} else {
			mode = exportColumnHeaderModeName
		}
	}

	primary := make([]string, len(columns))
	hasDistinctComment := false
	if mode == exportColumnHeaderModeComment || mode == exportColumnHeaderModeCommentName {
		lowerComments := buildDeterministicLowerMap(options.columnComments)
		for i, column := range columns {
			comment := lookupExportColumnMeta(options.columnComments, lowerComments, column)
			if comment != "" {
				primary[i] = comment
				if comment != column {
					hasDistinctComment = true
				}
			} else {
				primary[i] = column
			}
		}
	} else {
		copy(primary, columns)
	}

	rows := make([]xlsxExportHeaderRow, 0, 3)
	rows = append(rows, xlsxExportHeaderRow{
		kind:   xlsxHeaderRowPrimary,
		values: primary,
	})

	if mode == exportColumnHeaderModeCommentName && hasDistinctComment {
		rows = append(rows, xlsxExportHeaderRow{
			kind:   xlsxHeaderRowFieldName,
			values: append([]string(nil), columns...),
		})
	}

	if options.includeColumnTypeInHeader {
		lowerTypes := buildDeterministicLowerMap(options.columnTypes)
		typeValues := make([]string, len(columns))
		hasAnyType := false
		for i, column := range columns {
			colType := lookupExportColumnMeta(options.columnTypes, lowerTypes, column)
			if colType != "" {
				typeValues[i] = colType
				hasAnyType = true
			}
		}
		if hasAnyType {
			rows = append(rows, xlsxExportHeaderRow{
				kind:   xlsxHeaderRowFieldType,
				values: typeValues,
			})
		}
	}

	return rows
}
