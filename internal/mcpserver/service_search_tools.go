package mcpserver

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"GoNavi-Wails/internal/connection"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	defaultSearchLimit  = 50
	maxSearchLimit      = 200
	maxSearchRegexRunes = 256
)

type searchObjectsArgs struct {
	ConnectionID string   `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string   `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	Query        string   `json:"query" jsonschema:"搜索关键词或正则表达式（忽略大小写）"`
	ObjectTypes  []string `json:"objectTypes,omitempty" jsonschema:"可选对象类型过滤，例如 table、view、function、procedure、trigger、sequence"`
	Regex        bool     `json:"regex,omitempty" jsonschema:"是否将 query 按正则表达式解析，默认 false（子串匹配）"`
	Limit        int      `json:"limit,omitempty" jsonschema:"最大返回条数，默认 50，上限 200"`
}

type searchObjectsResult struct {
	ConnectionID string                      `json:"connectionId"`
	DBName       string                      `json:"dbName,omitempty"`
	Query        string                      `json:"query"`
	TotalMatched int                         `json:"totalMatched"`
	Truncated    bool                        `json:"truncated,omitempty"`
	Objects      []connection.DatabaseObject `json:"objects"`
}

type searchColumnsArgs struct {
	ConnectionID string `json:"connectionId" jsonschema:"get_connections 返回的连接 ID"`
	DBName       string `json:"dbName,omitempty" jsonschema:"可选数据库/Schema 名称"`
	Query        string `json:"query" jsonschema:"按列名、类型或注释搜索的关键词或正则（忽略大小写）"`
	TablePattern string `json:"tablePattern,omitempty" jsonschema:"可选表名子串过滤，先缩小表范围"`
	Regex        bool   `json:"regex,omitempty" jsonschema:"是否将 query 按正则表达式解析，默认 false"`
	Limit        int    `json:"limit,omitempty" jsonschema:"最大返回列数，默认 50，上限 200"`
}

type searchColumnsResult struct {
	ConnectionID string                                 `json:"connectionId"`
	DBName       string                                 `json:"dbName,omitempty"`
	Query        string                                 `json:"query"`
	TotalMatched int                                    `json:"totalMatched"`
	Truncated    bool                                   `json:"truncated,omitempty"`
	Columns      []connection.ColumnDefinitionWithTable `json:"columns"`
}

func buildSearchMatcher(query string, useRegex bool) (func(string) bool, error) {
	trimmed := strings.TrimSpace(query)
	if trimmed == "" {
		return nil, fmt.Errorf("query 不能为空")
	}
	if !useRegex {
		needle := strings.ToLower(trimmed)
		return func(candidate string) bool {
			return strings.Contains(strings.ToLower(candidate), needle)
		}, nil
	}
	if len([]rune(trimmed)) > maxSearchRegexRunes {
		return nil, fmt.Errorf("正则表达式长度不能超过 %d 个字符", maxSearchRegexRunes)
	}
	re, err := regexp.Compile("(?i)" + trimmed)
	if err != nil {
		return nil, fmt.Errorf("正则表达式语法无效: %v", err)
	}
	return re.MatchString, nil
}

func normalizeSearchLimit(limit int) int {
	if limit <= 0 {
		return defaultSearchLimit
	}
	if limit > maxSearchLimit {
		return maxSearchLimit
	}
	return limit
}

// SearchObjects searches database objects by keyword or regex without dumping the full schema.
func (s *Service) SearchObjects(ctx context.Context, req *mcp.CallToolRequest, args searchObjectsArgs) (*mcp.CallToolResult, searchObjectsResult, error) {
	_ = req
	view, errResult := s.resolveConnection(args.ConnectionID)
	if errResult != nil {
		return errResult, searchObjectsResult{}, nil
	}
	matcher, err := buildSearchMatcher(args.Query, args.Regex)
	if err != nil {
		return toolError("%s", err.Error()), searchObjectsResult{}, nil
	}

	dbName := effectiveDBName(args.DBName, view.Config)
	objects, errMsg := s.loadSearchableObjects(ctx, view.Config, dbName)
	if errMsg != "" {
		return toolError("搜索数据库对象失败: %s", errMsg), searchObjectsResult{}, nil
	}

	typeFilter := make(map[string]struct{}, len(args.ObjectTypes))
	for _, rawType := range args.ObjectTypes {
		if norm := strings.ToLower(strings.TrimSpace(rawType)); norm != "" {
			typeFilter[norm] = struct{}{}
		}
	}

	matched := make([]connection.DatabaseObject, 0)
	for _, obj := range objects {
		if len(typeFilter) > 0 {
			if _, ok := typeFilter[strings.ToLower(strings.TrimSpace(obj.Type))]; !ok {
				continue
			}
		}
		if matcher(obj.Name) || matcher(obj.Comment) || matcher(obj.Schema) {
			matched = append(matched, obj)
		}
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].Type != matched[j].Type {
			return matched[i].Type < matched[j].Type
		}
		return matched[i].Name < matched[j].Name
	})

	limit := normalizeSearchLimit(args.Limit)
	total := len(matched)
	truncated := total > limit
	if truncated {
		matched = matched[:limit]
	}

	return successResult(), searchObjectsResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		Query:        strings.TrimSpace(args.Query),
		TotalMatched: total,
		Truncated:    truncated,
		Objects:      matched,
	}, nil
}

func (s *Service) loadSearchableObjects(ctx context.Context, config connection.ConnectionConfig, dbName string) ([]connection.DatabaseObject, string) {
	objRes := s.backend.DBGetObjects(ctx, config, dbName)
	if objRes.Success {
		var objects []connection.DatabaseObject
		if err := remarshal(objRes.Data, &objects); err == nil && len(objects) > 0 {
			return objects, ""
		}
	}

	// Fallback to DBGetTables + DBGetViews when DBGetObjects is empty or unsupported.
	tblRes := s.backend.DBGetTables(ctx, config, dbName)
	if !tblRes.Success {
		if !objRes.Success && strings.TrimSpace(objRes.Message) != "" {
			return nil, strings.TrimSpace(objRes.Message)
		}
		return nil, strings.TrimSpace(tblRes.Message)
	}
	tables, err := decodeNamedStringSlice(tblRes.Data, "Table", "table", "name")
	if err != nil {
		return nil, err.Error()
	}
	objects := make([]connection.DatabaseObject, 0, len(tables))
	for _, name := range tables {
		objects = append(objects, connection.DatabaseObject{Name: name, Type: "table"})
	}
	viewRes := s.backend.DBGetViews(ctx, config, dbName)
	if viewRes.Success {
		if views, vErr := decodeNamedStringSlice(viewRes.Data, "View", "view", "name"); vErr == nil {
			for _, name := range views {
				objects = append(objects, connection.DatabaseObject{Name: name, Type: "view"})
			}
		}
	}
	return objects, ""
}

// SearchColumns searches columns across tables by column name, type, or comment.
func (s *Service) SearchColumns(ctx context.Context, req *mcp.CallToolRequest, args searchColumnsArgs) (*mcp.CallToolResult, searchColumnsResult, error) {
	_ = req
	view, errResult := s.resolveConnection(args.ConnectionID)
	if errResult != nil {
		return errResult, searchColumnsResult{}, nil
	}
	matcher, err := buildSearchMatcher(args.Query, args.Regex)
	if err != nil {
		return toolError("%s", err.Error()), searchColumnsResult{}, nil
	}

	dbName := effectiveDBName(args.DBName, view.Config)
	tableNeedle := strings.ToLower(strings.TrimSpace(args.TablePattern))
	allCols, errMsg := s.loadSearchableColumns(ctx, view.Config, dbName, tableNeedle)
	if errMsg != "" {
		return toolError("搜索字段失败: %s", errMsg), searchColumnsResult{}, nil
	}

	matched := make([]connection.ColumnDefinitionWithTable, 0)
	for _, col := range allCols {
		if tableNeedle != "" && !strings.Contains(strings.ToLower(col.TableName), tableNeedle) {
			continue
		}
		if matcher(col.Name) || matcher(col.Comment) || matcher(col.Type) {
			matched = append(matched, col)
		}
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].TableName != matched[j].TableName {
			return matched[i].TableName < matched[j].TableName
		}
		return matched[i].Name < matched[j].Name
	})

	limit := normalizeSearchLimit(args.Limit)
	total := len(matched)
	truncated := total > limit
	if truncated {
		matched = matched[:limit]
	}

	return successResult(), searchColumnsResult{
		ConnectionID: view.ID,
		DBName:       dbName,
		Query:        strings.TrimSpace(args.Query),
		TotalMatched: total,
		Truncated:    truncated,
		Columns:      matched,
	}, nil
}

func (s *Service) loadSearchableColumns(ctx context.Context, config connection.ConnectionConfig, dbName string, tableNeedle string) ([]connection.ColumnDefinitionWithTable, string) {
	allRes := s.backend.DBGetAllColumns(ctx, config, dbName)
	if allRes.Success {
		var cols []connection.ColumnDefinitionWithTable
		if err := remarshal(allRes.Data, &cols); err == nil && len(cols) > 0 {
			return cols, ""
		}
	}

	// Fallback: enumerate tables and fetch columns (capped at 60 tables to keep latency bounded).
	tblRes := s.backend.DBGetTables(ctx, config, dbName)
	if !tblRes.Success {
		if !allRes.Success && strings.TrimSpace(allRes.Message) != "" {
			return nil, strings.TrimSpace(allRes.Message)
		}
		return nil, strings.TrimSpace(tblRes.Message)
	}
	tables, err := decodeNamedStringSlice(tblRes.Data, "Table", "table", "name")
	if err != nil {
		return nil, err.Error()
	}
	const maxFallbackTables = 60
	result := make([]connection.ColumnDefinitionWithTable, 0)
	scanned := 0
	for _, table := range tables {
		if ctx.Err() != nil {
			return nil, ctx.Err().Error()
		}
		if tableNeedle != "" && !strings.Contains(strings.ToLower(table), tableNeedle) {
			continue
		}
		if scanned >= maxFallbackTables {
			break
		}
		scanned++
		colRes := s.backend.DBGetColumns(ctx, config, dbName, table)
		if !colRes.Success {
			continue
		}
		cols, cErr := decodeColumns(colRes.Data)
		if cErr != nil {
			continue
		}
		for _, col := range cols {
			result = append(result, connection.ColumnDefinitionWithTable{
				TableName: table,
				Name:      col.Name,
				Type:      col.Type,
				Comment:   col.Comment,
			})
		}
	}
	return result, ""
}
