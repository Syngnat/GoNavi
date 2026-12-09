package connection

// ErDiagramTableSnapshot 描述 ER 图所需的单表元数据快照。
type ErDiagramTableSnapshot struct {
	TableName       string                 `json:"tableName"`
	Comment         string                 `json:"comment,omitempty"`
	Columns         []ColumnDefinition     `json:"columns"`
	ForeignKeys     []ForeignKeyDefinition `json:"foreignKeys"`
	UniqueKeyGroups [][]string             `json:"uniqueKeyGroups,omitempty"`
}

// ErDiagramDatabaseSnapshot 描述整库或指定多表的 ER 元数据聚合结果。
type ErDiagramDatabaseSnapshot struct {
	Database        string                   `json:"database"`
	Schema          string                   `json:"schema,omitempty"`
	Tables          []ErDiagramTableSnapshot `json:"tables"`
	TotalTableCount int                      `json:"totalTableCount"`
	Partial         bool                     `json:"partial,omitempty"`
	Warnings        []string                 `json:"warnings,omitempty"`
}
