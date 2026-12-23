package app

import (
	"io"
	"strconv"
	"strings"
)

const (
	xlsxStyleDefault             = 0
	xlsxStyleHeaderPrimaryFinal  = 1
	xlsxStyleHeaderPrimaryUpper  = 2
	xlsxStyleHeaderFieldMiddle   = 3
	xlsxStyleHeaderFieldFinal    = 4
	xlsxStyleHeaderTypeFinal     = 5
	xlsxStyleDataOdd             = 6
	xlsxStyleDataEven            = 7
	xlsxStyleDataNumericTextOdd  = 8
	xlsxStyleDataNumericTextEven = 9

	xlsxHeaderPrimaryRowHeightAttr = ` ht="26" customHeight="1"`
	xlsxHeaderFieldRowHeightAttr   = ` ht="21" customHeight="1"`
	xlsxHeaderTypeRowHeightAttr    = ` ht="20" customHeight="1"`
	xlsxDataRowHeightAttr          = ` ht="22" customHeight="1"`

	xlsxMinColumnWidth     = 11
	xlsxMaxColumnWidth     = 48
	xlsxColumnWidthPadding = 5
)

var xlsxStyleAttrValues = [...]string{
	xlsxStyleDefault:             "",
	xlsxStyleHeaderPrimaryFinal:  "1",
	xlsxStyleHeaderPrimaryUpper:  "2",
	xlsxStyleHeaderFieldMiddle:   "3",
	xlsxStyleHeaderFieldFinal:    "4",
	xlsxStyleHeaderTypeFinal:     "5",
	xlsxStyleDataOdd:             "6",
	xlsxStyleDataEven:            "7",
	xlsxStyleDataNumericTextOdd:  "8",
	xlsxStyleDataNumericTextEven: "9",
}

func xlsxStyleAttr(styleIndex int) string {
	if styleIndex < 0 || styleIndex >= len(xlsxStyleAttrValues) {
		return ""
	}
	return xlsxStyleAttrValues[styleIndex]
}

func xlsxHeaderRowStyleAndHeight(kind xlsxExportHeaderRowKind, isLast bool) (int, string) {
	switch kind {
	case xlsxHeaderRowFieldName:
		if isLast {
			return xlsxStyleHeaderFieldFinal, xlsxHeaderFieldRowHeightAttr
		}
		return xlsxStyleHeaderFieldMiddle, xlsxHeaderFieldRowHeightAttr
	case xlsxHeaderRowFieldType:
		return xlsxStyleHeaderTypeFinal, xlsxHeaderTypeRowHeightAttr
	default:
		if isLast {
			return xlsxStyleHeaderPrimaryFinal, xlsxHeaderPrimaryRowHeightAttr
		}
		return xlsxStyleHeaderPrimaryUpper, xlsxHeaderPrimaryRowHeightAttr
	}
}

func xlsxDataCellStyle(isNumber bool, value string, evenRow bool) int {
	if !isNumber && isXLSXShortNumericText(value) {
		if evenRow {
			return xlsxStyleDataNumericTextEven
		}
		return xlsxStyleDataNumericTextOdd
	}
	if evenRow {
		return xlsxStyleDataEven
	}
	return xlsxStyleDataOdd
}

// buildXLSXExportStylesXML builds a clean, self-contained OOXML styles part
// matching indices xlsxStyleDefault..xlsxStyleDataNumericTextEven.
// Per ECMA-376, fill 0 must be patternType="none" and fill 1 "gray125".
// All header and data cells share left alignment with indent="1" so numbers
// sit cleanly below their headers without colliding with adjacent text columns.
func buildXLSXExportStylesXML() []byte {
	const stylesXML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
		`<styleSheet xmlns="` + xlsxMainNamespace + `">` +
		`<fonts count="4">` +
		`<font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font>` +
		`<font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/><family val="2"/></font>` +
		`<font><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/><family val="2"/></font>` +
		`<font><sz val="9.5"/><color rgb="FF64748B"/><name val="Calibri"/><family val="2"/></font>` +
		`</fonts>` +
		`<fills count="5">` +
		`<fill><patternFill patternType="none"/></fill>` +
		`<fill><patternFill patternType="gray125"/></fill>` +
		`<fill><patternFill patternType="solid"><fgColor rgb="FFEBF1F6"/><bgColor indexed="64"/></patternFill></fill>` +
		`<fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>` +
		`<fill><patternFill patternType="solid"><fgColor rgb="FFF9FAFB"/><bgColor indexed="64"/></patternFill></fill>` +
		`</fills>` +
		`<borders count="5">` +
		`<border><left/><right/><top/><bottom/><diagonal/></border>` +
		`<border>` +
		`<left style="thin"><color rgb="FFCBD5E1"/></left>` +
		`<right style="thin"><color rgb="FFCBD5E1"/></right>` +
		`<top style="thin"><color rgb="FFCBD5E1"/></top>` +
		`<bottom style="thin"><color rgb="FF94A3B8"/></bottom>` +
		`<diagonal/>` +
		`</border>` +
		`<border>` +
		`<left style="thin"><color rgb="FFCBD5E1"/></left>` +
		`<right style="thin"><color rgb="FFCBD5E1"/></right>` +
		`<top style="thin"><color rgb="FFCBD5E1"/></top>` +
		`<bottom style="thin"><color rgb="FFE2E8F0"/></bottom>` +
		`<diagonal/>` +
		`</border>` +
		`<border>` +
		`<left style="thin"><color rgb="FFCBD5E1"/></left>` +
		`<right style="thin"><color rgb="FFCBD5E1"/></right>` +
		`<top style="thin"><color rgb="FFE2E8F0"/></top>` +
		`<bottom style="thin"><color rgb="FF94A3B8"/></bottom>` +
		`<diagonal/>` +
		`</border>` +
		`<border>` +
		`<left style="thin"><color rgb="FFE5E7EB"/></left>` +
		`<right style="thin"><color rgb="FFE5E7EB"/></right>` +
		`<top style="thin"><color rgb="FFE5E7EB"/></top>` +
		`<bottom style="thin"><color rgb="FFE5E7EB"/></bottom>` +
		`<diagonal/>` +
		`</border>` +
		`</borders>` +
		`<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
		`<cellXfs count="10">` +
		`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
		`<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="0" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="0" fontId="2" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="0" fontId="3" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="0" fontId="0" fillId="0" borderId="4" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="0" fontId="0" fillId="4" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="49" fontId="0" fillId="0" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`<xf numFmtId="49" fontId="0" fillId="4" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>` +
		`</cellXfs>` +
		`<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
		`<dxfs count="0"/>` +
		`<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>` +
		`</styleSheet>`
	return []byte(stylesXML)
}

func updateXLSXColumnWidth(widths []int, index int, value string) {
	if index < 0 || index >= len(widths) || widths[index] >= xlsxMaxColumnWidth {
		return
	}
	w := xlsxDisplayWidth(value, xlsxMaxColumnWidth)
	if w > widths[index] {
		widths[index] = w
	}
}

func xlsxDisplayWidth(text string, capWidth int) int {
	if text == "" || capWidth <= 0 {
		return 0
	}
	const maxScanRunes = 512
	maxWidth := 0
	lineWidth := 0
	scanned := 0
	for _, r := range text {
		scanned++
		if r == '\n' || r == '\r' {
			if lineWidth > maxWidth {
				maxWidth = lineWidth
			}
			lineWidth = 0
			if scanned >= maxScanRunes {
				break
			}
			continue
		}
		lineWidth += xlsxRuneDisplayWidth(r)
		if lineWidth >= capWidth {
			return capWidth
		}
		if scanned >= maxScanRunes {
			break
		}
	}
	if lineWidth > maxWidth {
		maxWidth = lineWidth
	}
	return maxWidth
}

func xlsxRuneDisplayWidth(r rune) int {
	if r < 0x1100 {
		return 1
	}
	switch {
	case r >= 0x1100 && r <= 0x115F,
		r == 0x2329 || r == 0x232A,
		r >= 0x2E80 && r <= 0xA4CF && r != 0x303F,
		r >= 0xAC00 && r <= 0xD7A3,
		r >= 0xF900 && r <= 0xFAFF,
		r >= 0xFE10 && r <= 0xFE19,
		r >= 0xFE30 && r <= 0xFE6F,
		r >= 0xFF00 && r <= 0xFF60,
		r >= 0xFFE0 && r <= 0xFFE6,
		r >= 0x1F300 && r <= 0x1FAFF,
		r >= 0x20000 && r <= 0x3FFFD:
		return 2
	default:
		return 1
	}
}

func formatXLSXColsXML(colMaxWidths []int) string {
	if len(colMaxWidths) == 0 {
		return ""
	}
	var builder strings.Builder
	builder.Grow(len(colMaxWidths)*56 + 16)
	builder.WriteString(`<cols>`)
	for i, observed := range colMaxWidths {
		width := observed + xlsxColumnWidthPadding
		if width < xlsxMinColumnWidth {
			width = xlsxMinColumnWidth
		}
		if width > xlsxMaxColumnWidth {
			width = xlsxMaxColumnWidth
		}
		colNo := strconv.Itoa(i + 1)
		builder.WriteString(`<col min="`)
		builder.WriteString(colNo)
		builder.WriteString(`" max="`)
		builder.WriteString(colNo)
		builder.WriteString(`" width="`)
		builder.WriteString(strconv.Itoa(width))
		builder.WriteString(`" customWidth="1"/>`)
	}
	builder.WriteString(`</cols>`)
	return builder.String()
}

func writeXLSXSheetPrefix(writer io.Writer, colMaxWidths []int, headerRows int) error {
	if headerRows < 1 {
		headerRows = 1
	}
	split := strconv.Itoa(headerRows)
	topLeft := "A" + strconv.Itoa(headerRows+1)
	var builder strings.Builder
	builder.Grow(512 + len(colMaxWidths)*56)
	builder.WriteString(`<?xml version="1.0" encoding="UTF-8"?>`)
	builder.WriteString(`<worksheet xmlns="` + xlsxMainNamespace + `" xmlns:r="` + xlsxRelationshipsNamespace + `">`)
	builder.WriteString(`<sheetViews><sheetView workbookViewId="0"><pane ySplit="`)
	builder.WriteString(split)
	builder.WriteString(`" topLeftCell="`)
	builder.WriteString(topLeft)
	builder.WriteString(`" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="`)
	builder.WriteString(topLeft)
	builder.WriteString(`" sqref="`)
	builder.WriteString(topLeft)
	builder.WriteString(`"/></sheetView></sheetViews>`)
	builder.WriteString(`<sheetFormatPr defaultRowHeight="22" customHeight="1"/>`)
	builder.WriteString(formatXLSXColsXML(colMaxWidths))
	builder.WriteString(`<sheetData>`)
	_, err := io.WriteString(writer, builder.String())
	return err
}

func writeXLSXSheetSuffix(writer io.Writer) error {
	_, err := io.WriteString(writer, `</sheetData></worksheet>`)
	return err
}
