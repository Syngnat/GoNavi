package app

import (
	"bufio"
	"encoding/xml"
	"math"
	"math/big"
	"strconv"
	"strings"
)

func writeXLSXCell(writer *bufio.Writer, columnRef string, rowRef string, value string, numericCells bool, evenRow bool) error {
	if numericCells {
		if literal, ok := xlsxNumericCellLiteral(value); ok {
			return writeXLSXNumberCell(writer, columnRef, rowRef, literal, xlsxDataCellStyle(true, literal, evenRow))
		}
	}
	return writeXLSXInlineStringCell(writer, columnRef, rowRef, value, xlsxDataCellStyle(false, value, evenRow))
}

func writeXLSXNumberCell(writer *bufio.Writer, columnRef string, rowRef string, literal string, styleIndex int) error {
	if _, err := writer.WriteString(`<c r="`); err != nil {
		return err
	}
	if _, err := writer.WriteString(columnRef); err != nil {
		return err
	}
	if _, err := writer.WriteString(rowRef); err != nil {
		return err
	}
	if styleAttr := xlsxStyleAttr(styleIndex); styleAttr != "" {
		if _, err := writer.WriteString(`" s="`); err != nil {
			return err
		}
		if _, err := writer.WriteString(styleAttr); err != nil {
			return err
		}
	}
	if _, err := writer.WriteString(`"><v>`); err != nil {
		return err
	}
	if _, err := writer.WriteString(literal); err != nil {
		return err
	}
	_, err := writer.WriteString(`</v></c>`)
	return err
}

// xlsxNumericCellLiteral accepts plain decimals that Excel's General format
// renders without switching to scientific notation or losing precision.
// Excel General converts integers with 12+ digits (>= 1e11, such as UPC-A,
// EAN-13, GTIN-14, IMEI, or Snowflake IDs) to scientific notation regardless
// of column width, so any value with more than 11 integer digits stays text.
// Decimals must also stay within Excel's 15 significant digits and round-trip
// without changing spelling (so "1.00" or "0001" stay text).
func xlsxNumericCellLiteral(text string) (string, bool) {
	if text == "" || text[0] == '+' {
		return "", false
	}
	body := text
	if body[0] == '-' {
		body = body[1:]
	}
	if body == "" || strings.ContainsAny(body, "eExX_") {
		return "", false
	}
	if len(body) > 1 && body[0] == '0' && body[1] != '.' {
		return "", false
	}
	dot := 0
	for _, r := range body {
		switch {
		case r >= '0' && r <= '9':
		case r == '.':
			dot++
			if dot > 1 {
				return "", false
			}
		default:
			return "", false
		}
	}
	if dot > 0 && (strings.HasPrefix(body, ".") || strings.HasSuffix(body, ".")) {
		return "", false
	}
	// Excel General format switches to scientific notation at 12 integer digits
	// even in wide columns; keep 12+ integer digits as text so barcodes and IDs
	// never display as 6.90123E+12.
	const maxExcelGeneralIntegerDigits = 11
	const maxExcelSignificantDigits = 15
	if dot == 0 {
		if len(body) > maxExcelGeneralIntegerDigits {
			return "", false
		}
		if text == "-0" {
			return "", false
		}
		return text, true
	}
	integer, fraction, _ := strings.Cut(body, ".")
	significant := strings.TrimLeft(integer+strings.TrimRight(fraction, "0"), "0")
	if len(integer) > maxExcelGeneralIntegerDigits || len(significant) > maxExcelSignificantDigits {
		return "", false
	}
	original, ok := new(big.Rat).SetString(text)
	if !ok {
		return "", false
	}
	value, err := strconv.ParseFloat(text, 64)
	if err != nil || math.IsNaN(value) || math.IsInf(value, 0) {
		return "", false
	}
	canonical := strconv.FormatFloat(value, 'f', -1, 64)
	parsed, ok := new(big.Rat).SetString(canonical)
	if !ok || original.Cmp(parsed) != 0 || canonical != text {
		return "", false
	}
	return canonical, true
}

// resolveXLSXTextColumns judges a materialized export column the way the person
// reading the workbook expects: one value that is not already written as a
// canonical number makes the whole column text, so identifiers keep their
// leading zeros and amounts keep trailing zeros such as "1.00".
func resolveXLSXTextColumns(data []map[string]interface{}, columns []string) map[string]bool {
	text := make(map[string]bool)
	for _, row := range data {
		for _, column := range columns {
			if text[column] {
				continue
			}
			value := row[column]
			if value == nil {
				continue
			}
			formatted := formatExportCellText(value)
			if formatted == "" {
				continue
			}
			if _, ok := xlsxNumericCellLiteral(formatted); !ok {
				text[column] = true
			}
		}
	}
	return text
}

func writeXLSXInlineStringCell(writer *bufio.Writer, columnRef string, rowRef string, value string, styleIndex int) error {
	if _, err := writer.WriteString(`<c r="`); err != nil {
		return err
	}
	if _, err := writer.WriteString(columnRef); err != nil {
		return err
	}
	if _, err := writer.WriteString(rowRef); err != nil {
		return err
	}
	if styleAttr := xlsxStyleAttr(styleIndex); styleAttr != "" {
		if _, err := writer.WriteString(`" s="`); err != nil {
			return err
		}
		if _, err := writer.WriteString(styleAttr); err != nil {
			return err
		}
	}
	if _, err := writer.WriteString(`" t="inlineStr"><is><t`); err != nil {
		return err
	}
	if value != strings.TrimSpace(value) {
		if _, err := writer.WriteString(` xml:space="preserve"`); err != nil {
			return err
		}
	}
	if _, err := writer.WriteString(`>`); err != nil {
		return err
	}
	if err := xml.EscapeText(writer, []byte(value)); err != nil {
		return err
	}
	_, err := writer.WriteString(`</t></is></c>`)
	return err
}
