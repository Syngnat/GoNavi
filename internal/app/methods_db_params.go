package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	"GoNavi-Wails/internal/logger"
	"GoNavi-Wails/internal/sqlaudit"
	"GoNavi-Wails/internal/sqlparam"
	"GoNavi-Wails/internal/webidentity"
)

// 查询编辑器运行时绑定参数入口。参数值只经 sqlparam 转换后通过驱动绑定
// 通道执行；查询历史、SQL 审计与日志一律记录含 :name 的 SQL 原文，
// 重写后的 SQL 与参数值不落盘。

// QueryParameterStatement 描述一条语句及其扫描到的参数（按首次出现去重）。
type QueryParameterStatement struct {
	Index      int      `json:"index"`
	Text       string   `json:"text"`
	Parameters []string `json:"parameters"`
}

// 超大 SQL 的语句回显上限。Statements[].Text 只用于参数面板的悬浮预览：
// 没有参数的语句在前端会被过滤掉（QueryEditorParamFields.tsx），带参数的
// 语句也只需要能看到占位符所在片段。10MB 文档原样回显等于每次分析都多传
// 一份 10MB，因此超阈值后只回显预览，并保留一个全局预算防止「很多小语句」
// 重新凑出大响应。低于阈值时响应逐字节不变。
const (
	queryParameterAnalysisEchoThresholdBytes = 1 << 20   // 1 MiB
	queryParameterStatementPreviewMaxBytes   = 4 << 10   // 单条语句预览上限
	queryParameterAnalysisEchoBudgetBytes    = 512 << 10 // 整份响应的回显预算
)

// QueryParameterAnalysis 是 AnalyzeQueryParameters 的权威结果：前端参数面板、
// 绑定对话框与执行前门控都以此为准。
type QueryParameterAnalysis struct {
	Supported      bool                      `json:"supported"`
	Statements     []QueryParameterStatement `json:"statements"`
	ParameterNames []string                  `json:"parameterNames"`
	MessageKey     string                    `json:"messageKey,omitempty"`
	Detail         string                    `json:"detail,omitempty"`
}

// AnalyzeQueryParameters 解析 SQL 的语句拆分与命名参数清单。该接口不建立
// 连接，可在输入过程中防抖调用；能力判定来自静态能力注册表，运行时
// （agent 协议版本、驱动参数化契约）在执行入口再做兜底校验。
func (a *App) AnalyzeQueryParameters(config connection.ConnectionConfig, dbName string, sql string, quotedPlaceholders bool) QueryParameterAnalysis {
	runConfig := normalizeRunConfig(config, dbName)
	resolvedDBType := resolveDDLDBType(runConfig)
	analysis := QueryParameterAnalysis{Statements: []QueryParameterStatement{}}

	capability, capabilityKnown := resolveParameterBindingCapability(runConfig)
	analysis.Supported = capabilityKnown && capability
	if !analysis.Supported {
		analysis.MessageKey = "query_editor.params.unsupported_driver"
		// 面板在 !supported 时直接返回空态，Statements 无人读取；但
		// ParameterNames 仍是执行门控的依据，必须保留「先按方言拆分、再逐语句
		// 扫描」的既有口径。sqlparam 的四类参数来源（'{name}'、模板、${name}、
		// :name）都要求文本里出现 ':'、'{' 或 '$'；三者都不存在时不可能扫出
		// 参数名，整段拆分与扫描可以整体跳过。
		if !strings.ContainsAny(sql, ":{") && !strings.ContainsRune(sql, '$') {
			return analysis
		}
	}

	oversized := len(sql) > queryParameterAnalysisEchoThresholdBytes
	echoBudget := queryParameterAnalysisEchoBudgetBytes

	statementTexts := splitSQLStatementsForDialect(resolvedDBType, sql)
	seen := make(map[string]struct{})
	for idx, statement := range statementTexts {
		trimmed := strings.TrimSpace(statement)
		if trimmed == "" {
			continue
		}
		entry := QueryParameterStatement{Index: idx, Text: trimmed, Parameters: []string{}}
		if oversized {
			// 超大文档不回显全文：无参数语句会被前端过滤，回显纯属浪费；
			// 有参数的语句给出带省略号的预览即可定位。
			entry.Text = ""
		}
		// Oracle 家族存储程序定义（触发器等）不进入参数扫描：体内的 :NEW/:OLD
		// 不是绑定参数，绑定语义在 DDL 上不成立。
		if statementQualifiesForParameterBinding(resolvedDBType, trimmed) {
			opts := sqlparam.OptionsForDBType(resolvedDBType)
			opts.QuotedPlaceholders = quotedPlaceholders
			names := sqlparam.Names(trimmed, opts)
			for _, name := range names {
				entry.Parameters = append(entry.Parameters, name)
				if _, dup := seen[name]; !dup {
					seen[name] = struct{}{}
					analysis.ParameterNames = append(analysis.ParameterNames, name)
				}
			}
		}
		if oversized && len(entry.Parameters) > 0 && echoBudget > 0 {
			// 参数扫描始终读完整语句，只有回显被截断。
			capBytes := queryParameterStatementPreviewMaxBytes
			if echoBudget < capBytes {
				capBytes = echoBudget
			}
			if len(trimmed) <= capBytes {
				entry.Text = trimmed
				echoBudget -= len(trimmed)
			} else if capBytes > len("…") {
				preview := truncateUTF8Bytes(trimmed, capBytes-len("…"))
				entry.Text = preview + "…"
				echoBudget -= len(entry.Text)
			}
		}
		analysis.Statements = append(analysis.Statements, entry)
	}
	return analysis
}

// resolveParameterBindingCapability 返回该数据源是否声明参数绑定能力。
// ok=false 表示无法归类（未知驱动），按不支持处理。
func resolveParameterBindingCapability(runConfig connection.ConnectionConfig) (bool, bool) {
	sourceType := strings.TrimSpace(runConfig.Type)
	customDriver := strings.EqualFold(sourceType, "custom")
	if customDriver {
		sourceType = strings.TrimSpace(runConfig.Driver)
	}
	if strings.EqualFold(sourceType, "oceanbase") && isOceanBaseOracleProtocol(runConfig) {
		// OceanBase Oracle 协议经 OceanBaseDB 按活动数据库转发，能力与 sql-oracle 一致。
		return true, true
	}
	var capability db.DataSourceCapability
	if customDriver {
		capability = db.ResolveCustomDataSourceCapability(sourceType)
	} else {
		capability = db.ResolveDataSourceCapability(sourceType)
	}
	if strings.TrimSpace(capability.Type) == "" {
		return false, false
	}
	return capability.UI.ParameterBinding, true
}

// DBQueryMultiWithParams 是查询编辑器带参执行入口：SQL 先按方言拆分语句，
// 逐语句用 sqlparam 重写占位符并按名绑定值（同名参数填一次处处生效），
// 再逐语句绑定执行。审计与历史只接收 SQL 原文。
func (a *App) DBQueryMultiWithParams(config connection.ConnectionConfig, dbName string, sql string, queryID string, bindings []connection.QueryParamBinding, quotedPlaceholders bool) connection.QueryResult {
	explicitQuery := strings.TrimSpace(queryID) != ""
	auditSource := "query_editor"
	if !explicitQuery {
		auditSource = "application_api"
	}
	return a.dbQueryMultiWithParams(config, dbName, sql, queryID, bindings, quotedPlaceholders, dbQueryMultiAuditOptions{
		auditAll:    explicitQuery || a.webRuntime,
		auditWrites: true,
		source:      auditSource,
	})
}

func (a *App) dbQueryMultiWithParams(
	config connection.ConnectionConfig,
	dbName string,
	query string,
	queryID string,
	bindings []connection.QueryParamBinding,
	quotedPlaceholders bool,
	auditOptions dbQueryMultiAuditOptions,
) (result connection.QueryResult) {
	if queryID == "" {
		queryID = generateQueryID()
	}
	config, runConfig, policyErr := a.resolveQueryPolicyConfig(auditOptions.executionContext, config, dbName)
	if policyErr != nil {
		return buildQueryConnectionFailure(policyErr, queryID, auditOptions.classifyConnectionErrors)
	}
	resolvedDBType := resolveDDLDBType(runConfig)
	query = sanitizeSQLForPgLike(resolvedDBType, query)
	if err := a.ensureDataSourceQueryCapability(config); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error(), QueryID: queryID}
	}
	if err := ensureConnectionAllowsQuery(config, query); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error(), QueryID: queryID}
	}

	if !a.checkParameterBindingSupport(runConfig, nil) {
		return connection.QueryResult{
			Success: false,
			Message: a.appText("query_editor.params.unsupported_driver", nil),
			QueryID: queryID,
		}
	}

	values, err := bindingsToTypedValues(bindings)
	if err != nil {
		return connection.QueryResult{Success: false, Message: err.Error(), QueryID: queryID}
	}
	stmts, err := bindParameterizedStatements(splitSQLStatementsForDialect(resolvedDBType, query), resolvedDBType, values, quotedPlaceholders)
	if err != nil {
		return connection.QueryResult{Success: false, Message: a.translateParameterBindingError(err), QueryID: queryID}
	}

	// 审计与慢查询历史只记录含 :name 的原文；重写文本与参数值不落盘。
	trackSQLAudit := auditOptions.auditAll || (auditOptions.auditWrites && containsSQLAuditWrite(resolvedDBType, query))
	auditSource := normalizeSQLAuditSource(auditOptions.source)
	var statementAuditEvents []sqlaudit.Event
	auditStartedAt := time.Now()
	defer a.recordParameterizedQueryAudit(
		&result, runConfig, dbName, resolvedDBType, query, queryID, auditOptions, trackSQLAudit, auditSource, auditStartedAt, &statementAuditEvents,
	)

	ctx, cancel := newQueryExecutionContextWithParent(auditOptions.executionContext, runConfig)
	cleanupRunningQuery, setRunningQueryCancellable := a.registerRunningQueryWithCancellationCapability(
		queryID,
		cancel,
		true,
		optionalDriverTypeForConnectionConfig(runConfig),
	)
	lifecycle := a.beginQueryExecutionLifecycleWithConnectionAndContext(auditOptions.executionContext, queryID)
	var queryExecutionDuration time.Duration
	defer func() {
		lifecycle.completeWithDuration(result, queryExecutionDuration)
		cancel()
		cleanupRunningQuery()
		result.DurationMs = durationMilliseconds(queryExecutionDuration)
		if !result.Success {
			return
		}
		a.recordQueryExecution(config, dbName, resolvedDBType, query, durationMilliseconds(queryExecutionDuration), 0, queryResultRowsReturned(result))
	}()
	defer a.localizeQueryResultNotices(&result)

	dbInst, err := a.getConnectionForParams(ctx, runConfig, auditOptions.synchronousConnectionWait)
	if err != nil {
		return buildQueryConnectionFailure(err, queryID, auditOptions.classifyConnectionErrors)
	}
	lifecycle.markExecuting()
	defer func() {
		if result.Success {
			a.markCachedDatabaseHealthy(dbInst, time.Now())
		}
	}()

	enforceReadOnlyTx := shouldEnforceReadOnlyTransaction(config, runConfig, auditOptions.enforceReadOnlyTransaction, auditOptions.source)
	resultSets, executedCount, failedIndex, statementResults, auditEvents, execErr := a.executeParameterizedStatements(
		ctx, dbInst, nil, runConfig, resolvedDBType, stmts,
		trackSQLAudit, auditSource, time.Now(), queryID, "", enforceReadOnlyTx, setRunningQueryCancellable, &queryExecutionDuration,
	)
	statementAuditEvents = auditEvents
	if execErr != nil {
		message := a.appText("db.backend.error.multi_statement_execution_failed", map[string]any{
			"index":  failedIndex,
			"detail": execErr.Error(),
		})
		logger.Error(execErr, "DBQueryMultiWithParams 语句执行失败：%s index=%d", formatConnSummary(runConfig), failedIndex)
		return summarizeMultiStatementResult(connection.QueryResult{
			Success:          false,
			Message:          message,
			QueryID:          queryID,
			StatementResults: statementResults,
		}, executedCount, failedIndex, sqlaudit.BoundaryModeImplicit, writeExecutionOutcomeUnknown(ctx, execErr))
	}

	return summarizeMultiStatementResult(connection.QueryResult{
		Success:          true,
		Data:             resultSets,
		QueryID:          queryID,
		StatementResults: statementResults,
	}, executedCount, 0, sqlaudit.BoundaryModeImplicit, false)
}

// translateParameterBindingError 把参数绑定链路的哨兵错误翻译为 i18n 文案；
// 其余错误（含 sqlparam 的缺值/类型错误）保持原文进 detail，与既有模式一致。
func (a *App) translateParameterBindingError(err error) string {
	switch {
	case errors.Is(err, errParameterBindingSessionUnsupported):
		return a.appText("query_editor.params.unsupported_session", nil)
	case errors.Is(err, errParameterBindingUnsupported):
		return a.appText("query_editor.params.unsupported_driver", nil)
	case errors.Is(err, errNoExecutableStatement):
		return a.appText("query_editor.params.no_executable_statement", nil)
	default:
		return err.Error()
	}
}

// checkParameterBindingSupport 组合静态能力声明与运行时契约断言；目标实例
// 可为 nil（仅静态能力检查）。返回 false 时调用方给出可操作的限制说明。
func (a *App) checkParameterBindingSupport(runConfig connection.ConnectionConfig, target db.Database) bool {
	supported, known := resolveParameterBindingCapability(runConfig)
	if !known || !supported {
		logger.Error(errors.New("parameter binding unsupported"), "参数绑定能力门控拦截：%s", formatConnSummary(runConfig))
		return false
	}
	if target != nil {
		if err := ensureDriverSupportsParameterBinding(target); err != nil {
			logger.Error(err, "驱动不支持参数绑定：%s", formatConnSummary(runConfig))
			return false
		}
	}
	return true
}

// getConnectionForParams 按调用方语义获取数据库实例。
func (a *App) getConnectionForParams(ctx context.Context, runConfig connection.ConnectionConfig, synchronous bool) (db.Database, error) {
	if synchronous {
		return a.getDatabaseSynchronouslyWithContext(ctx, runConfig, false)
	}
	return a.getDatabaseWithContext(ctx, runConfig, false)
}

// recordParameterizedQueryAudit 装配参数化执行的审计与慢查询历史 defer：
// SQL 审计记录含 :name 的原文，参数值与重写文本不进入任何落盘通道。
func (a *App) recordParameterizedQueryAudit(
	result *connection.QueryResult,
	runConfig connection.ConnectionConfig,
	dbName string,
	resolvedDBType string,
	query string,
	queryID string,
	auditOptions dbQueryMultiAuditOptions,
	trackSQLAudit bool,
	auditSource string,
	auditStartedAt time.Time,
	statementAuditEvents *[]sqlaudit.Event,
) {
	if trackSQLAudit {
		defer func() {
			a.recordSQLAuditQuery(sqlAuditQueryInput{
				Config:     runConfig,
				Database:   dbName,
				DBType:     resolvedDBType,
				QueryID:    queryID,
				RunID:      scriptWorkbenchRunIDFromContext(auditOptions.executionContext),
				Actor:      webidentity.UsernameFromContext(auditOptions.executionContext),
				SQL:        query,
				Source:     auditSource,
				CommitMode: result.CommitMode,
				Duration:   time.Since(auditStartedAt),
				Result:     *result,
			})
		}()
		defer func() {
			a.appendSQLAuditEvents(*statementAuditEvents)
		}()
	}
}

// DBQueryMultiWithParamsInTransaction 在编辑器托管事务内执行参数化 SQL。
func (a *App) DBQueryMultiWithParamsInTransaction(transactionID string, sql string, queryID string, bindings []connection.QueryParamBinding, quotedPlaceholders bool) (result connection.QueryResult) {
	return a.dbQueryMultiWithParamsInTransactionSource(context.Background(), transactionID, sql, queryID, bindings, quotedPlaceholders, nil, "")
}

func (a *App) dbQueryMultiWithParamsInTransactionSource(
	executionContext context.Context,
	transactionID string,
	sql string,
	queryID string,
	bindings []connection.QueryParamBinding,
	quotedPlaceholders bool,
	budgetOptions *db.RowBudgetOptions,
	auditSource string,
) (result connection.QueryResult) {
	if executionContext == nil {
		executionContext = context.Background()
	}
	transactionID = strings.TrimSpace(transactionID)
	if transactionID == "" {
		return connection.QueryResult{Success: false, Message: a.appText("db.backend.error.transaction_id_required", nil), QueryID: queryID}
	}
	if queryID == "" {
		queryID = generateQueryID()
	}

	a.sqlTransactionMu.Lock()
	tx, ok := a.sqlTransactions[transactionID]
	a.sqlTransactionMu.Unlock()
	if !ok || tx == nil || tx.execer == nil {
		return connection.QueryResult{Success: false, Message: a.appText("db.backend.error.transaction_not_found", nil), QueryID: queryID}
	}
	if err := a.authorizeManagedSQLTransactionAccess(executionContext, tx, sql); err != nil {
		return connection.QueryResult{Success: false, Message: err.Error(), QueryID: queryID}
	}
	if strings.TrimSpace(auditSource) == "" {
		auditSource = tx.auditSource
	}
	auditSource = normalizeSQLAuditSource(auditSource)

	runConfig := tx.config
	if strings.TrimSpace(runConfig.Type) == "" {
		runConfig.Type = tx.dbType
	}
	ctx, cancel := newQueryExecutionContextWithParent(executionContext, runConfig)
	if budget := db.NewRowBudgetWithOptions(valueOrZero(budgetOptions)); budget != nil {
		ctx = db.ContextWithRowBudget(ctx, budget)
	}
	cleanupRunningQuery := a.registerRunningQuery(queryID, cancel, true, optionalDriverTypeForConnectionConfig(runConfig))
	var queryExecutionDuration time.Duration
	lifecycle := a.beginQueryExecutionLifecycleWithConnectionAndContext(executionContext, queryID)
	defer func() {
		lifecycle.completeWithDuration(result, queryExecutionDuration)
		cancel()
		cleanupRunningQuery()
	}()

	tx.mu.Lock()
	defer tx.mu.Unlock()
	if tx.finished || tx.execer == nil {
		return connection.QueryResult{Success: false, Message: a.appText("db.backend.error.transaction_not_found", nil), QueryID: queryID}
	}

	defer func() {
		result.DurationMs = durationMilliseconds(queryExecutionDuration)
	}()
	defer func() {
		if !result.Success {
			return
		}
		durationMs := queryExecutionDuration.Milliseconds()
		a.recordQueryExecution(runConfig, "", tx.dbType, sql, durationMs, 0, queryResultRowsReturned(result))
	}()

	if err := ensureDriverSupportsParameterBinding(tx.execer); err != nil {
		return connection.QueryResult{Success: false, Message: a.translateParameterBindingError(err), QueryID: queryID, TransactionID: transactionID, TransactionPending: true}
	}
	values, err := bindingsToTypedValues(bindings)
	if err != nil {
		return connection.QueryResult{Success: false, Message: a.translateParameterBindingError(err), QueryID: queryID, TransactionID: transactionID, TransactionPending: true}
	}

	resolvedDBType := resolveDDLDBType(runConfig)
	query := sanitizeSQLForPgLike(tx.dbType, sql)
	statementTexts := splitSQLStatementsForDialect(tx.dbType, query)
	stmts, err := bindParameterizedStatements(statementTexts, tx.dbType, values, quotedPlaceholders)
	if err != nil {
		return connection.QueryResult{Success: false, Message: a.translateParameterBindingError(err), QueryID: queryID, TransactionID: transactionID, TransactionPending: true}
	}

	lifecycle.markExecuting()
	queryStartedAt := time.Now()
	resultSets, _, _, statementResults, statementAuditEvents, execErr := a.executeParameterizedStatements(
		ctx, nil, tx.execer, runConfig, resolvedDBType, stmts,
		true, auditSource, queryStartedAt, queryID, transactionID, false, nil, &queryExecutionDuration,
	)
	a.appendSQLAuditEvents(statementAuditEvents)
	if execErr != nil {
		logger.Error(execErr, "DBQueryMultiWithParamsInTransaction 执行失败：id=%s dbType=%s", transactionID, tx.dbType)
		return connection.QueryResult{
			Success:            false,
			Message:            execErr.Error(),
			QueryID:            queryID,
			TransactionID:      transactionID,
			TransactionPending: true,
			OutcomeUnknown:     true,
			StatementResults:   statementResults,
		}
	}

	return connection.QueryResult{
		Success:            true,
		Data:               resultSets,
		QueryID:            queryID,
		TransactionID:      transactionID,
		TransactionPending: true,
		StatementResults:   statementResults,
	}
}

// bindingsToTypedValues 把前端按名提交的绑定值收敛为 sqlparam 的输入；
// 同名绑定取最后一次输入，缺 Type 时默认字符串。
func bindingsToTypedValues(bindings []connection.QueryParamBinding) (map[string]sqlparam.TypedValue, error) {
	values := make(map[string]sqlparam.TypedValue, len(bindings))
	for _, binding := range bindings {
		name := strings.TrimSpace(binding.Name)
		if name == "" {
			return nil, fmt.Errorf("%w：参数名不能为空", sqlparam.ErrInvalidValue)
		}
		typ := strings.TrimSpace(binding.Type)
		if typ == "" {
			typ = sqlparam.TypeString
		}
		values[name] = sqlparam.TypedValue{Type: typ, Value: binding.Value}
	}
	return values, nil
}

type parameterizedStatement struct {
	text string // SQL 原文（审计与历史只使用该字段）
	sql  string // 按方言重写占位符后的可执行 SQL
	args []any  // 位置绑定参数
}

// bindParameterizedStatements 对每条语句做占位符重写与值绑定；缺值立即返回
// 可操作错误（包含缺失参数名），不执行任何语句。Oracle 家族存储程序定义
// 不重写，按原文执行（:NEW/:OLD 等不是绑定参数）。
func bindParameterizedStatements(statementTexts []string, dbType string, values map[string]sqlparam.TypedValue, quotedPlaceholders bool) ([]parameterizedStatement, error) {
	stmts := make([]parameterizedStatement, 0, len(statementTexts))
	for _, statement := range statementTexts {
		trimmed := strings.TrimSpace(statement)
		if trimmed == "" {
			continue
		}
		if !statementQualifiesForParameterBinding(dbType, trimmed) {
			stmts = append(stmts, parameterizedStatement{text: trimmed, sql: trimmed})
			continue
		}
		opts := sqlparam.OptionsForDBType(dbType)
		opts.QuotedPlaceholders = quotedPlaceholders
		bound, err := sqlparam.BindWithOptions(trimmed, dbType, values, opts)
		if err != nil {
			return nil, err
		}
		stmts = append(stmts, parameterizedStatement{text: trimmed, sql: bound.SQL, args: bound.Args})
	}
	if len(stmts) == 0 {
		return nil, errNoExecutableStatement
	}
	return stmts, nil
}

// managedTransactionStatementOptions 携带托管事务参数化执行所需的每语句产物：
// statements 仍传含 :name 的原文（审计/观察者使用），ExecutableTexts 是按方言
// 重写占位符后的可执行文本，ArgsByStatement 与非空语句一一对应。
type managedTransactionStatementOptions struct {
	ExecutableTexts []string
	ArgsByStatement [][]any
}

// prepareManagedTransactionStatements 拆分并绑定托管事务待执行语句：
// 返回的 statements 是含 :name 的原文（审计/观察者使用），options 携带
// 重写后的可执行文本与逐语句绑定值；未提供绑定时走纯拆分的 legacy 形态。
func prepareManagedTransactionStatements(dbType string, query string, session db.StatementExecer, bindings []connection.QueryParamBinding, quotedPlaceholders bool) ([]string, managedTransactionStatementOptions, error) {
	statementTexts := splitSQLStatementsForDialect(dbType, query)
	if len(bindings) == 0 {
		return statementTexts, managedTransactionStatementOptions{}, nil
	}
	if err := ensureDriverSupportsParameterBinding(session); err != nil {
		return nil, managedTransactionStatementOptions{}, err
	}
	values, err := bindingsToTypedValues(bindings)
	if err != nil {
		return nil, managedTransactionStatementOptions{}, err
	}
	bound, err := bindParameterizedStatements(statementTexts, dbType, values, quotedPlaceholders)
	if err != nil {
		return nil, managedTransactionStatementOptions{}, err
	}
	// 审计与历史只接收含 :name 的原文；可执行文本与绑定值仅存在于内存。
	statements := make([]string, 0, len(bound))
	executableTexts := make([]string, 0, len(bound))
	for _, stmt := range bound {
		statements = append(statements, stmt.text)
		executableTexts = append(executableTexts, stmt.sql)
	}
	return statements, managedTransactionStatementOptions{
		ExecutableTexts: executableTexts,
		ArgsByStatement: statementArgsFromBound(bound),
	}, nil
}

// statementArgsFromBound 把绑定产物映射为托管事务执行器所需的逐语句参数。
func statementArgsFromBound(stmts []parameterizedStatement) [][]any {
	args := make([][]any, 0, len(stmts))
	for _, stmt := range stmts {
		args = append(args, stmt.args)
	}
	return args
}

// 参数绑定失败的哨兵错误：绑定层用 errors.Is 判定后翻译为 i18n 文案。
// sqlparam 的缺值/类型错误与既有 multi_statement 模式一致，原文进 detail。
var (
	errParameterBindingUnsupported        = errors.New("当前驱动不支持参数绑定")
	errParameterBindingSessionUnsupported = errors.New("当前事务会话不支持参数绑定")
	errNoExecutableStatement              = errors.New("没有可执行的 SQL 语句")
)

// ensureDriverSupportsParameterBinding 是执行时的兜底校验：静态能力声明之外的
// 运行时差异（自定义驱动、agent 协议版本）统一由参数化契约断言拦截。
func ensureDriverSupportsParameterBinding(target any) error {
	switch t := target.(type) {
	case db.QueryArgsContexter:
		_ = t
		return nil
	case db.StatementQueryArgsExecer:
		_ = t
		return nil
	default:
		return errParameterBindingUnsupported
	}
}

// executeParameterizedStatements 逐语句绑定执行。
// 目标优先级：托管会话（事务路径）→ 共享连接。读语句与“先查询后判定”的
// 写语句走查询契约，其余走执行契约；审计事件只携带 SQL 原文。
func (a *App) executeParameterizedStatements(
	ctx context.Context,
	dbInst db.Database,
	session db.StatementExecer,
	runConfig connection.ConnectionConfig,
	resolvedDBType string,
	stmts []parameterizedStatement,
	trackSQLAudit bool,
	auditSource string,
	auditStartedAt time.Time,
	queryID string,
	transactionID string,
	enforceReadOnlyTx bool,
	setRunningQueryCancellable func(bool),
	executionDuration *time.Duration,
) ([]connection.ResultSetData, int, int, []connection.StatementExecutionResult, []sqlaudit.Event, error) {
	resultSets := make([]connection.ResultSetData, 0, len(stmts))
	executedCount := 0
	statementAuditEvents := make([]sqlaudit.Event, 0, len(stmts))
	statementTexts := make([]string, 0, len(stmts))
	for _, stmt := range stmts {
		statementTexts = append(statementTexts, stmt.text)
	}
	statementResults := newStatementExecutionResults(statementTexts)
	for idx, stmt := range stmts {
		if budget := db.RowBudgetFromContext(ctx); budget != nil && budget.Truncated() {
			// 前一语句已达行预算并停止读取，剩余语句不再执行。
			break
		}
		statementStartedAt := time.Now()
		var (
			statementAffectedRowsValue *int64
			statementRowsReturned      int64
		)
		statementErr := func() error {
			isReadStmt := isReadOnlySQLQuery(runConfig.Type, stmt.text)
			if enforceReadOnlyTx && !isReadStmt {
				return errors.New(readOnlyConnectionQueryBlockedMessageWithText(a.appText))
			}
			tryQueryStmtFirst := !enforceReadOnlyTx && shouldTryQueryResultFirst(runConfig.Type, stmt.text)
			if enforceReadOnlyTx || isReadStmt || tryQueryStmtFirst {
				if setRunningQueryCancellable != nil {
					setRunningQueryCancellable(true)
				}
				var data []map[string]interface{}
				var columns []string
				var queryErr error
				if enforceReadOnlyTx && session == nil {
					data, columns, queryErr = executeEnforcedReadOnlyQueryWithArgs(ctx, resolvedDBType, dbInst, stmt.sql, stmt.args)
				} else if session != nil {
					if target, ok := session.(db.StatementQueryArgsExecer); ok {
						data, columns, queryErr = target.QueryContextWithArgs(ctx, stmt.sql, stmt.args)
					} else {
						queryErr = errParameterBindingSessionUnsupported
					}
				} else if target, ok := dbInst.(db.QueryArgsContexter); ok {
					data, columns, queryErr = target.QueryContextWithArgs(ctx, stmt.sql, stmt.args)
				} else {
					queryErr = errParameterBindingUnsupported
				}
				if queryErr == nil {
					statementRowsReturned = int64(len(data))
					resultSets = append(resultSets, connection.ResultSetData{
						Rows:           data,
						Columns:        columns,
						StatementIndex: idx + 1,
					})
				}
				return queryErr
			}
			if setRunningQueryCancellable != nil {
				setRunningQueryCancellable(false)
			}
			var affected int64
			var execErr error
			if session != nil {
				if target, ok := session.(db.StatementExecArgsExecer); ok {
					affected, execErr = target.ExecContextWithArgs(ctx, stmt.sql, stmt.args)
				} else {
					execErr = errParameterBindingSessionUnsupported
				}
			} else if target, ok := dbInst.(db.ExecArgsContexter); ok {
				affected, execErr = target.ExecContextWithArgs(ctx, stmt.sql, stmt.args)
			} else {
				execErr = errParameterBindingUnsupported
			}
			if execErr == nil {
				statementAffectedRowsValue = statementAffectedRows(affected)
				resultSets = append(resultSets, connection.ResultSetData{
					Rows:           []map[string]interface{}{{"affectedRows": affected}},
					Columns:        []string{"affectedRows"},
					StatementIndex: idx + 1,
				})
			}
			return execErr
		}()
		*executionDuration += time.Since(statementStartedAt)
		executedCount++

		if trackSQLAudit {
			statementAuditEvents = append(statementAuditEvents, a.buildParameterizedStatementAuditEvent(
				ctx, runConfig, resolvedDBType, queryID, transactionID, auditSource, auditStartedAt,
				stmt, idx+1, len(stmts), statementStartedAt, statementErr,
			))
		}
		if statementErr != nil {
			if errors.Is(statementErr, context.Canceled) || errors.Is(statementErr, context.DeadlineExceeded) {
				if shouldRefreshCachedConnection(statementErr) {
					a.invalidateCachedDatabase(runConfig, statementErr)
				}
			}
			statementErr = classifyDispatchedWriteError(statementErr)
			statementErr = a.localizeOptionalDriverAgentOversizeError(runConfig.Type, statementErr)
			outcomeUnknown := writeExecutionOutcomeUnknown(ctx, statementErr)
			status := connection.StatementResultFailed
			if outcomeUnknown {
				status = connection.StatementResultUnknown
			}
			updateStatementExecutionResult(statementResults, idx+1, status, nil, 0, time.Since(statementStartedAt), statementErr)
			return resultSets, executedCount - 1, idx + 1, statementResults, statementAuditEvents, statementErr
		}
		updateStatementExecutionResult(
			statementResults,
			idx+1,
			connection.StatementResultSuccess,
			statementAffectedRowsValue,
			statementRowsReturned,
			time.Since(statementStartedAt),
			nil,
		)
	}
	return resultSets, executedCount, 0, statementResults, statementAuditEvents, nil
}

// buildParameterizedStatementAuditEvent 构造单语句审计事件；SQL 字段是含
// :name 的原文，参数值不可能进入事件。
func (a *App) buildParameterizedStatementAuditEvent(
	ctx context.Context,
	runConfig connection.ConnectionConfig,
	resolvedDBType string,
	queryID string,
	transactionID string,
	auditSource string,
	auditStartedAt time.Time,
	stmt parameterizedStatement,
	statementIndex int,
	statementCount int,
	startedAt time.Time,
	statementErr error,
) sqlaudit.Event {
	boundaryMode, commitMode := sqlAuditTextTransactionMetadata(stmt.text, false)
	event := buildSQLAuditTransactionEvent(sqlAuditTransactionEventInput{
		Config:         runConfig,
		Database:       runConfig.Database,
		DBType:         resolvedDBType,
		QueryID:        queryID,
		RunID:          scriptWorkbenchRunIDFromContext(ctx),
		Actor:          webidentity.UsernameFromContext(ctx),
		EventType:      "query_statement",
		Status:         sqlAuditStatusFromError(statementErr),
		Source:         auditSource,
		CommitMode:     commitMode,
		BoundaryMode:   boundaryMode,
		SQL:            stmt.text,
		StatementIndex: statementIndex,
		StatementCount: statementCount,
		ExecutedCount:  executedStatementCount(statementErr),
		FailedIndex:    failedStatementIndex(statementIndex, statementErr),
		OutcomeUnknown: writeExecutionOutcomeUnknown(ctx, statementErr),
		Duration:       time.Since(startedAt),
		Err:            statementErr,
	})
	event.Timestamp = time.Now().UnixMilli()
	return event
}
