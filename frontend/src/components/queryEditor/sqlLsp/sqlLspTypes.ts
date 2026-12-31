export type SqlLspSeverity = 1 | 2 | 4 | 8;

export interface SqlLspRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface SqlLspTextEdit {
  range: SqlLspRange;
  newText: string;
}

export interface SqlLspQuickFix {
  title: string;
  titleCode?: string;
  params?: Record<string, string>;
  edits: SqlLspTextEdit[];
}

export interface SqlLspDiagnostic {
  range: SqlLspRange;
  severity: SqlLspSeverity;
  code: string;
  source: string;
  message: string;
  params?: Record<string, string>;
  quickFixes?: SqlLspQuickFix[];
}

export interface SqlLspCatalogColumn {
  name: string;
  type?: string;
  comment?: string;
  key?: string;
}

export interface SqlLspCatalogTable {
  database?: string;
  schema?: string;
  name: string;
  kind?: string;
  comment?: string;
  columns?: SqlLspCatalogColumn[];
  columnsLoaded?: boolean;
}

export interface SqlLspCatalogSnapshot {
  currentDatabase?: string;
  currentSchema?: string;
  visibleDbs?: string[];
  tablesLoaded?: boolean;
  tables?: SqlLspCatalogTable[];
}

export interface SqlLspAnalyzeRequest {
  sql: string;
  dialect: string;
  driver?: string;
  oceanBaseProtocol?: string;
  catalog?: SqlLspCatalogSnapshot;
}

export interface SqlLspStatementSummary {
  index: number;
  range: SqlLspRange;
  aliases?: string[];
}

export interface SqlLspAnalyzeResponse {
  dialect: string;
  family: string;
  supported: boolean;
  truncated?: boolean;
  diagnostics: SqlLspDiagnostic[];
  statements?: SqlLspStatementSummary[];
}

export interface SqlLspCompleteRequest {
  sql: string;
  line: number;
  column: number;
  dialect: string;
  driver?: string;
  oceanBaseProtocol?: string;
  catalog?: SqlLspCatalogSnapshot;
}

export type SqlLspCompletionKind = 'column' | 'table' | 'cte' | 'alias' | 'database' | 'schema';

export interface SqlLspCompletionItem {
  label: string;
  kind: SqlLspCompletionKind;
  detail?: string;
  documentation?: string;
  insertText?: string;
  sortText?: string;
  tableName?: string;
  databaseName?: string;
}

export interface SqlLspColumnNeed {
  database?: string;
  schema?: string;
  table: string;
  alias?: string;
}

export interface SqlLspCompleteResponse {
  handled: boolean;
  stopFallthrough: boolean;
  context: 'qualifier' | 'table' | 'expression' | 'none' | string;
  qualifier?: string;
  prefix?: string;
  statementIndex: number;
  items: SqlLspCompletionItem[];
  needsColumns?: SqlLspColumnNeed[];
}

export interface SqlLspPositionRequest {
  sql: string;
  line: number;
  column: number;
  dialect: string;
  driver?: string;
  oceanBaseProtocol?: string;
  catalog?: SqlLspCatalogSnapshot;
}

export interface SqlLspDefinitionResponse {
  found: boolean;
  kind?: string;
  name?: string;
  targetTable?: string;
  targetRange?: SqlLspRange;
}

export interface SqlLspHoverResponse {
  found: boolean;
  range?: SqlLspRange;
  kind?: string;
  name?: string;
  title?: string;
  targetTable?: string;
  columns?: string[];
  statement?: number;
}

export interface SqlLspRenameRequest {
  sql: string;
  line: number;
  column: number;
  newName: string;
  dialect: string;
  driver?: string;
  oceanBaseProtocol?: string;
}

export interface SqlLspRenameResponse {
  found: boolean;
  kind?: string;
  oldName?: string;
  edits?: SqlLspTextEdit[];
}

export interface SqlLspPosition {
  line: number;
  column: number;
}

export interface SqlLspSelectionRangeRequest {
  sql: string;
  positions: SqlLspPosition[];
  dialect: string;
  driver?: string;
  oceanBaseProtocol?: string;
}

export interface SqlLspSelectionRangeNode {
  range: SqlLspRange;
}

export interface SqlLspSelectionRangeResponse {
  supported: boolean;
  chains?: SqlLspSelectionRangeNode[][];
}
