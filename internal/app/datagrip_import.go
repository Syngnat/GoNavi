package app

import (
	"encoding/xml"
	"fmt"
	"strings"

	"GoNavi-Wails/internal/connection"

	"github.com/google/uuid"
)

type dataGripProjectDocument struct {
	Components  []dataGripComponent  `xml:"component"`
	DataSources []dataGripDataSource `xml:"data-source"`
}

type dataGripComponent struct {
	Name        string               `xml:"name,attr"`
	DataSources []dataGripDataSource `xml:"data-source"`
}

type dataGripDataSource struct {
	Name          string                 `xml:"name,attr"`
	Group         string                 `xml:"group,attr"`
	DriverRef     string                 `xml:"driver-ref"`
	JDBCDriver    string                 `xml:"jdbc-driver"`
	JDBCURL       string                 `xml:"jdbc-url"`
	UserName      string                 `xml:"user-name"`
	SSLProperties *dataGripSSLProperties `xml:"ssl-properties"`
	SSHProperties *dataGripSSHProperties `xml:"ssh-properties"`
}

type dataGripSSLProperties struct {
	Enabled    string `xml:"enabled"`
	Mode       string `xml:"mode"`
	CACert     string `xml:"ca-file"`
	ClientCert string `xml:"client-cert-file"`
	ClientKey  string `xml:"client-key-file"`
}

type dataGripSSHProperties struct {
	Enabled  string `xml:"enabled"`
	Host     string `xml:"host"`
	Port     string `xml:"port"`
	UserName string `xml:"username"`
	KeyFile  string `xml:"key-file"`
}

func isDataGripXML(content string) bool {
	trimmed := strings.TrimSpace(content)
	if !strings.Contains(trimmed, "<data-source") {
		return false
	}
	return strings.Contains(trimmed, "<jdbc-url>") || strings.Contains(trimmed, "DataSourceManagerImpl")
}

func parseDataGripXML(content string) (externalConnectionParseResult, error) {
	trimmed := strings.TrimSpace(content)
	// 支持直接复制单个或多个 <data-source> 片段而未包裹 <project> 根节点的情况。
	if strings.HasPrefix(trimmed, "<data-source") {
		trimmed = "<project>" + trimmed + "</project>"
	}

	var doc dataGripProjectDocument
	if err := xml.Unmarshal([]byte(trimmed), &doc); err != nil {
		return externalConnectionParseResult{}, err
	}

	var sources []dataGripDataSource
	sources = append(sources, doc.DataSources...)
	for _, comp := range doc.Components {
		sources = append(sources, comp.DataSources...)
	}

	result := externalConnectionParseResult{
		Inputs: make([]connection.SavedConnectionInput, 0, len(sources)),
	}
	for _, src := range sources {
		input, groupPath, ok := parseDataGripDataSource(src)
		if !ok {
			continue
		}
		result.Inputs = append(result.Inputs, input)
		if groupPath != "" {
			result.Groups = append(result.Groups, ConnectionExcelGroupAssignment{
				ConnectionName: input.Name,
				GroupPath:      groupPath,
			})
		}
	}
	return result, nil
}

func parseDataGripDataSource(src dataGripDataSource) (connection.SavedConnectionInput, string, bool) {
	urlParsed, hasURL := parseJDBCURL(src.JDBCURL)
	dbType, defaultPort, ok := resolveDataGripType(src, urlParsed, hasURL)
	if !ok {
		return connection.SavedConnectionInput{}, "", false
	}

	connID := "conn-" + uuid.New().String()[:8]
	config := connection.ConnectionConfig{
		ID:               connID,
		Type:             dbType,
		Host:             urlParsed.Host,
		Port:             urlParsed.Port,
		User:             strings.TrimSpace(src.UserName),
		Database:         urlParsed.Database,
		ConnectionParams: urlParsed.ConnectionParams,
		UseSSL:           urlParsed.UseSSL,
		SSLMode:          urlParsed.SSLMode,
	}
	if config.Port <= 0 {
		config.Port = defaultPort
	}

	if dbType == "sqlite" || dbType == "duckdb" {
		filePath := firstNonEmpty(config.Database, config.Host)
		if filePath == "" {
			return connection.SavedConnectionInput{}, "", false
		}
		config.Host = filePath
		config.Database = filePath
		config.Port = 0
	} else if config.Host == "" {
		return connection.SavedConnectionInput{}, "", false
	}

	applyDataGripSSL(&config, src.SSLProperties)
	applyDataGripSSH(&config, src.SSHProperties)

	name := strings.TrimSpace(src.Name)
	if name == "" {
		if dbType == "sqlite" || dbType == "duckdb" {
			name = config.Database
		} else if config.User != "" {
			name = fmt.Sprintf("%s@%s:%d", config.User, config.Host, config.Port)
		} else {
			name = fmt.Sprintf("%s:%d", config.Host, config.Port)
		}
	}

	groupPath := normalizeExternalGroupPath(src.Group)
	return connection.SavedConnectionInput{
		ID:     connID,
		Name:   name,
		Config: config,
	}, groupPath, true
}

func resolveDataGripType(src dataGripDataSource, urlParsed parsedJDBCURL, hasURL bool) (string, int, bool) {
	if hasURL && urlParsed.Type != "" {
		return urlParsed.Type, urlParsed.Port, true
	}
	for _, candidate := range []string{src.DriverRef, src.JDBCDriver} {
		if dbType, defaultPort, ok := normalizeExternalDBType(candidate); ok {
			return dbType, defaultPort, true
		}
	}
	return "", 0, false
}

func applyDataGripSSL(config *connection.ConnectionConfig, ssl *dataGripSSLProperties) {
	if ssl == nil || !parseNavicatBool(ssl.Enabled) {
		return
	}
	config.UseSSL = true
	config.SSLCAPath = strings.TrimSpace(ssl.CACert)
	config.SSLCertPath = strings.TrimSpace(ssl.ClientCert)
	config.SSLKeyPath = strings.TrimSpace(ssl.ClientKey)
	if mode := resolveNavicatPostgresSSLMode(ssl.Mode); mode != "" && mode != "disable" {
		config.SSLMode = mode
		return
	}
	if config.SSLMode == "" {
		config.SSLMode = "required"
	}
}

func applyDataGripSSH(config *connection.ConnectionConfig, sshProps *dataGripSSHProperties) {
	if sshProps == nil || !parseNavicatBool(sshProps.Enabled) {
		return
	}
	host := strings.TrimSpace(sshProps.Host)
	if host == "" {
		return
	}
	config.UseSSH = true
	config.SSH = connection.SSHConfig{
		Host:    host,
		Port:    parseNavicatInt(sshProps.Port, 22),
		User:    strings.TrimSpace(sshProps.UserName),
		KeyPath: strings.TrimSpace(sshProps.KeyFile),
	}
}
