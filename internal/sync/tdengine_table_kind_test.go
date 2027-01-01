package sync

import (
	"context"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

type fakeTDengineSyncDB struct {
	fakeMigrationDB
	createStmts map[string]string
	execLog     []string
	applied     map[string][]connection.ChangeSet
}

func (f *fakeTDengineSyncDB) GetCreateStatement(dbName, tableName string) (string, error) {
	if f.createStmts != nil {
		if stmt, ok := f.createStmts[dbName+"."+tableName]; ok {
			return stmt, nil
		}
		if stmt, ok := f.createStmts[tableName]; ok {
			return stmt, nil
		}
	}
	return "", nil
}

func (f *fakeTDengineSyncDB) Exec(query string) (int64, error) {
	f.execLog = append(f.execLog, query)
	return 0, nil
}

func (f *fakeTDengineSyncDB) ExecContext(_ context.Context, query string) (int64, error) {
	return f.Exec(query)
}

func (f *fakeTDengineSyncDB) ApplyChanges(tableName string, changes connection.ChangeSet) error {
	if f.applied == nil {
		f.applied = make(map[string][]connection.ChangeSet)
	}
	f.applied[tableName] = append(f.applied[tableName], changes)
	return nil
}

func TestBuildTDengineToTDenginePlan_DistinguishesStableNormalAndChild(t *testing.T) {
	t.Parallel()

	sourceDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			columns: map[string][]connection.ColumnDefinition{
				"src.meters": {
					{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
					{Name: "current", Type: "FLOAT", Nullable: "YES"},
					{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
					{Name: "group_id", Type: "INT", Nullable: "YES", Key: "TAG", Extra: "TAG"},
				},
				"src.d1001": {
					{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
					{Name: "current", Type: "FLOAT", Nullable: "YES"},
					{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
					{Name: "group_id", Type: "INT", Nullable: "YES", Key: "TAG", Extra: "TAG"},
				},
				"src.sensor_log": {
					{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
					{Name: "val", Type: "DOUBLE", Nullable: "YES"},
				},
			},
		},
		createStmts: map[string]string{
			"src.meters":     "CREATE STABLE `meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64), `group_id` INT)",
			"src.d1001":      "CREATE TABLE `d1001` USING `meters` (`location`, `group_id`) TAGS (\"California.SanFrancisco\", 2)",
			"src.sensor_log": "CREATE TABLE `sensor_log` (`ts` TIMESTAMP, `val` DOUBLE)",
		},
	}

	cfg := SyncConfig{
		SourceConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "src"},
		TargetConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "dst"},
		TargetTableStrategy: "smart",
	}

	t.Run("super table creates STABLE with TAGS", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{}
		plan, _, _, err := buildTDengineToTDenginePlan(cfg, "meters", sourceDB, targetDB)
		if err != nil {
			t.Fatalf("buildTDengineToTDenginePlan(meters) error = %v", err)
		}
		if !plan.AutoCreate {
			t.Fatalf("expected AutoCreate=true for missing super table")
		}
		if !strings.Contains(plan.CreateTableSQL, "CREATE STABLE") {
			t.Fatalf("expected CREATE STABLE DDL, got: %s", plan.CreateTableSQL)
		}
		if !strings.Contains(plan.CreateTableSQL, "`dst`.`meters`") {
			t.Fatalf("expected target database rewrite `dst`.`meters`, got: %s", plan.CreateTableSQL)
		}
		if !strings.Contains(plan.CreateTableSQL, "TAGS (`location` BINARY(64), `group_id` INT)") {
			t.Fatalf("expected TAGS clause preserved, got: %s", plan.CreateTableSQL)
		}
	})

	t.Run("child table creates USING target stable and ensures parent stable", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{}
		plan, _, _, err := buildTDengineToTDenginePlan(cfg, "d1001", sourceDB, targetDB)
		if err != nil {
			t.Fatalf("buildTDengineToTDenginePlan(d1001) error = %v", err)
		}
		if !plan.AutoCreate {
			t.Fatalf("expected AutoCreate=true for missing child table")
		}
		if !strings.Contains(plan.CreateTableSQL, "`dst`.`d1001`") || !strings.Contains(plan.CreateTableSQL, "USING `dst`.`meters`") {
			t.Fatalf("expected child table CREATE TABLE ... USING `dst`.`meters`, got: %s", plan.CreateTableSQL)
		}
		if !strings.Contains(plan.CreateTableSQL, `TAGS ("California.SanFrancisco", 2)`) {
			t.Fatalf("expected child table TAGS values preserved, got: %s", plan.CreateTableSQL)
		}
		if len(plan.PreDataSQL) == 0 || !strings.Contains(plan.PreDataSQL[0], "CREATE STABLE IF NOT EXISTS `dst`.`meters`") {
			t.Fatalf("expected missing parent super table pre-created in PreDataSQL, got: %v", plan.PreDataSQL)
		}
	})

	t.Run("child table skips parent pre-create when target stable already exists", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{
			fakeMigrationDB: fakeMigrationDB{
				columns: map[string][]connection.ColumnDefinition{
					"dst.meters": sourceDB.columns["src.meters"],
				},
			},
			createStmts: map[string]string{
				"dst.meters": "CREATE STABLE `meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64), `group_id` INT)",
			},
		}
		plan, _, _, err := buildTDengineToTDenginePlan(cfg, "d1001", sourceDB, targetDB)
		if err != nil {
			t.Fatalf("buildTDengineToTDenginePlan(d1001) error = %v", err)
		}
		if len(plan.PreDataSQL) != 0 {
			t.Fatalf("expected no PreDataSQL when target parent stable exists, got: %v", plan.PreDataSQL)
		}
		if !strings.Contains(plan.CreateTableSQL, "USING `dst`.`meters`") {
			t.Fatalf("expected USING `dst`.`meters`, got: %s", plan.CreateTableSQL)
		}
	})

	t.Run("normal table creates plain CREATE TABLE without supertable warning", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{}
		plan, _, _, err := buildTDengineToTDenginePlan(cfg, "sensor_log", sourceDB, targetDB)
		if err != nil {
			t.Fatalf("buildTDengineToTDenginePlan(sensor_log) error = %v", err)
		}
		if !strings.Contains(plan.CreateTableSQL, "CREATE TABLE") || strings.Contains(plan.CreateTableSQL, "STABLE") || strings.Contains(plan.CreateTableSQL, "USING") {
			t.Fatalf("expected plain normal table DDL, got: %s", plan.CreateTableSQL)
		}
		if !strings.Contains(plan.CreateTableSQL, "`dst`.`sensor_log`") {
			t.Fatalf("expected target normal table `dst`.`sensor_log`, got: %s", plan.CreateTableSQL)
		}
	})

	t.Run("detects target table kind mismatch", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{
			fakeMigrationDB: fakeMigrationDB{
				columns: map[string][]connection.ColumnDefinition{
					"dst.meters": {
						{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
						{Name: "current", Type: "FLOAT", Nullable: "YES"},
					},
				},
			},
			createStmts: map[string]string{
				"dst.meters": "CREATE TABLE `meters` (`ts` TIMESTAMP, `current` FLOAT)",
			},
		}
		plan, _, _, err := buildTDengineToTDenginePlan(cfg, "meters", sourceDB, targetDB)
		if err != nil {
			t.Fatalf("buildTDengineToTDenginePlan(meters mismatch) error = %v", err)
		}
		joined := strings.Join(append(append([]string(nil), plan.Warnings...), plan.UnsupportedObjects...), " ")
		if !strings.Contains(joined, "超级表") || !strings.Contains(joined, "普通表") {
			t.Fatalf("expected table kind mismatch warning between super table and normal table, got warnings=%v unsupported=%v", plan.Warnings, plan.UnsupportedObjects)
		}
		if plan.TDengineTargetTableKind != TDengineTableKindNormal {
			t.Fatalf("expected target table kind normal, got %q", plan.TDengineTargetTableKind)
		}
		if !strings.Contains(plan.TDengineKindMismatchMessage, "表类型不一致") {
			t.Fatalf("expected TDengineKindMismatchMessage set, got %q", plan.TDengineKindMismatchMessage)
		}
	})

	t.Run("child table resolves renamed parent super table via TDengineParentTargets", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{}
		renamedCfg := cfg
		renamedCfg.TDengineParentTargets = map[string]SyncObjectRef{
			"meters": {Schema: "dst", Name: "dst.meters_v2"},
		}
		plan, _, _, err := buildTDengineToTDenginePlan(renamedCfg, "d1001", sourceDB, targetDB)
		if err != nil {
			t.Fatalf("buildTDengineToTDenginePlan(renamed parent) error = %v", err)
		}
		if !strings.Contains(plan.CreateTableSQL, "USING `dst`.`meters_v2`") {
			t.Fatalf("expected USING `dst`.`meters_v2` without double qualification, got: %s", plan.CreateTableSQL)
		}
		if len(plan.PreDataSQL) == 0 || !strings.Contains(plan.PreDataSQL[0], "CREATE STABLE IF NOT EXISTS `dst`.`meters_v2`") {
			t.Fatalf("expected parent pre-create for `dst`.`meters_v2`, got: %v", plan.PreDataSQL)
		}
	})
}

func TestBuildWritableTargetColumnSet_ExcludesTDengineTagColumns(t *testing.T) {
	t.Parallel()

	cols := []connection.ColumnDefinition{
		{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
		{Name: "current", Type: "FLOAT", Nullable: "YES"},
		{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
		{Name: "group_id", Type: "INT", Nullable: "YES", Extra: "TAG"},
	}

	writable := buildWritableTargetColumnSet(cols)
	if _, ok := writable["ts"]; !ok {
		t.Fatalf("expected ts to be writable")
	}
	if _, ok := writable["current"]; !ok {
		t.Fatalf("expected current to be writable")
	}
	if _, ok := writable["location"]; ok {
		t.Fatalf("expected TAG column location to be excluded from writable columns")
	}
	if _, ok := writable["group_id"]; ok {
		t.Fatalf("expected TAG column group_id to be excluded from writable columns")
	}
}

func TestClassifyTDengineDatabaseTables_DistinguishesAllThreeKinds(t *testing.T) {
	t.Parallel()

	fakeDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			queryData: map[string][]map[string]interface{}{
				"SHOW STABLES FROM `src`": {
					{"stable_name": "meters", "created_time": "2026-01-01 00:00:00", "columns": 2, "tags": 2},
				},
				"SHOW TABLES FROM `src`": {
					{"table_name": "d1001", "db_name": "src", "stable_name": "meters"},
					{"table_name": "sensor_log", "db_name": "src", "stable_name": ""},
				},
			},
		},
	}

	classified := ClassifyTDengineDatabaseTables(fakeDB, "src")
	if classified["meters"].Kind != TDengineTableKindStable {
		t.Fatalf("expected meters to be stable, got %+v", classified["meters"])
	}
	if classified["d1001"].Kind != TDengineTableKindChild || classified["d1001"].ParentStableName != "meters" {
		t.Fatalf("expected d1001 to be child of meters, got %+v", classified["d1001"])
	}
	if classified["sensor_log"].Kind != TDengineTableKindNormal {
		t.Fatalf("expected sensor_log to be normal, got %+v", classified["sensor_log"])
	}
}

func TestClassifyTDengineDatabaseTables_EmptyScopedResultDoesNotLeakDefaultDB(t *testing.T) {
	t.Parallel()

	fakeDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			queryData: map[string][]map[string]interface{}{
				"SHOW STABLES FROM `src`": {},
				"SHOW STABLES": {
					{"stable_name": "sensor_log"},
				},
				"SHOW TABLES FROM `src`": {
					{"table_name": "sensor_log", "stable_name": ""},
				},
			},
		},
	}

	classified, err := ClassifyTDengineDatabaseTablesContext(context.Background(), fakeDB, "src")
	if err != nil {
		t.Fatalf("ClassifyTDengineDatabaseTablesContext error = %v", err)
	}
	if classified["sensor_log"].Kind != TDengineTableKindNormal {
		t.Fatalf("empty scoped SHOW STABLES must not leak default DB super table, got %+v", classified["sensor_log"])
	}
}

func TestParseTDengineCreateStatement_HandlesTDengine2xAndRejectsTruncated(t *testing.T) {
	t.Parallel()

	v2Stable := ParseTDengineCreateStatement("CREATE TABLE `meters` (`ts` TIMESTAMP, `val` FLOAT) TAGS (`loc` NCHAR(32))")
	if v2Stable.Kind != TDengineTableKindStable {
		t.Fatalf("expected TDengine 2.x CREATE TABLE ... TAGS (...) classified as stable, got %+v", v2Stable)
	}
	if rewritten, _, ok := RewriteTDengineCreateStatement("CREATE TABLE `meters` (`ts` TIMESTAMP) TAGS (`loc` NCHAR(16))", "dst.meters", "", true); !ok || !strings.HasPrefix(rewritten, "CREATE STABLE IF NOT EXISTS `dst`.`meters`") {
		t.Fatalf("expected TDengine 2.x stable rewritten to CREATE STABLE, got ok=%v sql=%q", ok, rewritten)
	}
	if truncated := ParseTDengineCreateStatement("CREATE TABLE `empty_only`"); truncated.Kind != TDengineTableKindUnknown {
		t.Fatalf("expected truncated DDL rejected, got %+v", truncated)
	}
}

func TestSyncEngineRunSync_TDengineExistingSuperTableInsertUpdateSkipsPKCheckAndRejectsDataModeMismatch(t *testing.T) {
	t.Parallel()

	stableCols := []connection.ColumnDefinition{
		{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
		{Name: "current", Type: "FLOAT", Nullable: "YES"},
		{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
	}
	sourceDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			columns: map[string][]connection.ColumnDefinition{
				"src.meters": stableCols,
			},
		},
		createStmts: map[string]string{
			"src.meters": "CREATE STABLE `meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64))",
		},
	}

	t.Run("existing super table under insert_update skips PK check and succeeds", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{
			fakeMigrationDB: fakeMigrationDB{
				columns: map[string][]connection.ColumnDefinition{
					"dst.meters": stableCols,
				},
			},
			createStmts: map[string]string{
				"dst.meters": "CREATE STABLE `meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64))",
			},
		}
		cfg := SyncConfig{
			SourceConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "src"},
			TargetConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "dst"},
			SourceDatabase:      "src",
			TargetDatabase:      "dst",
			Tables:              []string{"meters"},
			Content:             "both",
			Mode:                "insert_update",
			TargetTableStrategy: "smart",
			ReusableSourceDB:    sourceDB,
			ReusableTargetDB:    targetDB,
		}
		res := NewSyncEngine(Reporter{}).RunSync(cfg)
		if !res.Success {
			t.Fatalf("expected existing super table sync to succeed without PK failure, got %s", res.Message)
		}
	})

	t.Run("data-only sync rejects existing target table kind mismatch", func(t *testing.T) {
		targetDB := &fakeTDengineSyncDB{
			fakeMigrationDB: fakeMigrationDB{
				columns: map[string][]connection.ColumnDefinition{
					"dst.meters": {
						{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
						{Name: "current", Type: "FLOAT", Nullable: "YES"},
					},
				},
			},
			createStmts: map[string]string{
				"dst.meters": "CREATE TABLE `meters` (`ts` TIMESTAMP, `current` FLOAT)",
			},
		}
		cfg := SyncConfig{
			SourceConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "src"},
			TargetConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "dst"},
			SourceDatabase:      "src",
			TargetDatabase:      "dst",
			Tables:              []string{"meters"},
			Content:             "data",
			Mode:                "insert_only",
			TargetTableStrategy: "existing_only",
			ReusableSourceDB:    sourceDB,
			ReusableTargetDB:    targetDB,
		}
		res := NewSyncEngine(Reporter{}).RunSync(cfg)
		if res.Success || !strings.Contains(res.Message, "表类型不一致") {
			t.Fatalf("expected data-only sync to fail on table kind mismatch, got success=%v msg=%q", res.Success, res.Message)
		}
	})
}

func TestSyncEngineRunSync_TDengineOrdersStableBeforeChildSkipsStableDataAndFiltersTags(t *testing.T) {
	t.Parallel()

	sourceColsMeters := []connection.ColumnDefinition{
		{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
		{Name: "current", Type: "FLOAT", Nullable: "YES"},
		{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
		{Name: "group_id", Type: "INT", Nullable: "YES", Key: "TAG", Extra: "TAG"},
	}
	sourceColsNormal := []connection.ColumnDefinition{
		{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
		{Name: "val", Type: "DOUBLE", Nullable: "YES"},
	}

	sourceDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			columns: map[string][]connection.ColumnDefinition{
				"src.meters":     sourceColsMeters,
				"src.d1001":      sourceColsMeters,
				"src.sensor_log": sourceColsNormal,
			},
			queryData: map[string][]map[string]interface{}{
				"SHOW STABLES FROM `src`": {
					{"stable_name": "meters"},
				},
				"SHOW TABLES FROM `src`": {
					{"table_name": "d1001", "stable_name": "meters"},
					{"table_name": "sensor_log", "stable_name": ""},
				},
				"SELECT * FROM `src`.`d1001`": {
					{"ts": "2026-01-01 00:00:00", "current": 10.5, "location": "California", "group_id": 2},
				},
				"SELECT * FROM `src`.`sensor_log`": {
					{"ts": "2026-01-01 00:00:00", "val": 42.0},
				},
			},
		},
		createStmts: map[string]string{
			"src.meters":     "CREATE STABLE `meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64), `group_id` INT)",
			"src.d1001":      "CREATE TABLE `d1001` USING `meters` (`location`, `group_id`) TAGS (\"California\", 2)",
			"src.sensor_log": "CREATE TABLE `sensor_log` (`ts` TIMESTAMP, `val` DOUBLE)",
		},
	}

	targetDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			columns: map[string][]connection.ColumnDefinition{},
		},
		createStmts: map[string]string{},
	}
	// Simulate target table creation registering columns so post-create GetColumns succeeds.
	wrappedTarget := &tdengineStatefulTargetDB{
		fakeTDengineSyncDB: targetDB,
		sourceColsByTable: map[string][]connection.ColumnDefinition{
			"meters":     sourceColsMeters,
			"d1001":      sourceColsMeters,
			"sensor_log": sourceColsNormal,
		},
	}

	cfg := SyncConfig{
		SourceConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "src"},
		TargetConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "dst"},
		SourceDatabase:      "src",
		TargetDatabase:      "dst",
		Tables:              []string{"d1001", "sensor_log", "meters"},
		Content:             "both",
		Mode:                "insert_only",
		TargetTableStrategy: "smart",
		ReusableSourceDB:    sourceDB,
		ReusableTargetDB:    wrappedTarget,
	}

	engine := NewSyncEngine(Reporter{})
	res := engine.RunSync(cfg)
	if !res.Success {
		t.Fatalf("RunSync failed: %s (logs=%v)", res.Message, res.Logs)
	}
	if res.TablesSynced != 3 {
		t.Fatalf("expected 3 tables synced, got %d", res.TablesSynced)
	}
	if len(wrappedTarget.execLog) < 3 {
		t.Fatalf("expected at least 3 DDL execs, got %v", wrappedTarget.execLog)
	}
	if !strings.Contains(wrappedTarget.execLog[0], "CREATE STABLE IF NOT EXISTS `dst`.`meters`") {
		t.Fatalf("expected STABLE to execute first, got execLog=%v", wrappedTarget.execLog)
	}
	if !strings.Contains(wrappedTarget.execLog[1], "CREATE TABLE IF NOT EXISTS `dst`.`sensor_log`") {
		t.Fatalf("expected NORMAL table second, got execLog=%v", wrappedTarget.execLog)
	}
	if !strings.Contains(wrappedTarget.execLog[2], "CREATE TABLE IF NOT EXISTS `dst`.`d1001` USING `dst`.`meters`") {
		t.Fatalf("expected CHILD table third with USING dst.meters, got execLog=%v", wrappedTarget.execLog)
	}

	if len(wrappedTarget.applied["dst.meters"]) != 0 || len(wrappedTarget.applied["meters"]) != 0 {
		t.Fatalf("expected no direct data writes to super table meters, got %+v", wrappedTarget.applied)
	}
	childBatches := wrappedTarget.applied["d1001"]
	if len(childBatches) == 0 {
		childBatches = wrappedTarget.applied["dst.d1001"]
	}
	if len(childBatches) != 1 || len(childBatches[0].Inserts) != 1 {
		t.Fatalf("expected 1 insert row for child table d1001, got %+v", wrappedTarget.applied)
	}
	childRow := childBatches[0].Inserts[0]
	if _, hasTag := childRow["location"]; hasTag {
		t.Fatalf("expected TAG column location stripped from child table insert, got %+v", childRow)
	}
	if _, hasTag := childRow["group_id"]; hasTag {
		t.Fatalf("expected TAG column group_id stripped from child table insert, got %+v", childRow)
	}
	if childRow["ts"] == nil || childRow["current"] == nil {
		t.Fatalf("expected data columns ts and current preserved, got %+v", childRow)
	}
	normalBatches := wrappedTarget.applied["sensor_log"]
	if len(normalBatches) == 0 {
		normalBatches = wrappedTarget.applied["dst.sensor_log"]
	}
	if len(normalBatches) != 1 || len(normalBatches[0].Inserts) != 1 {
		t.Fatalf("expected 1 insert row for normal table sensor_log, got %+v", wrappedTarget.applied)
	}
}

func TestCompareSchemaTable_TDengineEmitsNativeDDLAndKindMetadata(t *testing.T) {
	t.Parallel()

	sourceDB := &fakeTDengineSyncDB{
		fakeMigrationDB: fakeMigrationDB{
			columns: map[string][]connection.ColumnDefinition{
				"src.meters": {
					{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
					{Name: "current", Type: "FLOAT", Nullable: "YES"},
					{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
				},
				"src.d1001": {
					{Name: "ts", Type: "TIMESTAMP", Nullable: "NO"},
					{Name: "current", Type: "FLOAT", Nullable: "YES"},
					{Name: "location", Type: "BINARY(64)", Nullable: "YES", Key: "TAG", Extra: "TAG"},
				},
			},
		},
		createStmts: map[string]string{
			"src.meters": "CREATE STABLE `meters` (`ts` TIMESTAMP, `current` FLOAT) TAGS (`location` BINARY(64))",
			"src.d1001":  "CREATE TABLE `d1001` USING `meters` TAGS (\"bj\")",
		},
	}
	targetDB := &fakeTDengineSyncDB{}

	cfg := SyncConfig{
		SourceConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "src"},
		TargetConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "dst"},
		SourceDatabase:      "src",
		TargetDatabase:      "dst",
		Content:             "schema",
		CompareOnly:         true,
		TargetTableStrategy: "existing_only",
	}
	engine := NewSyncEngine(Reporter{})

	stableSummary := engine.compareSchemaTable(cfg, "meters", sourceDB, targetDB)
	if stableSummary.TableKind != "stable" || !strings.Contains(stableSummary.CreateTableSQL, "CREATE STABLE") {
		t.Fatalf("expected stable compare summary with CREATE STABLE DDL, got %+v", stableSummary)
	}

	childSummary := engine.compareSchemaTable(cfg, "d1001", sourceDB, targetDB)
	if childSummary.TableKind != "child" || childSummary.ParentStable != "meters" {
		t.Fatalf("expected child compare summary with parentStable=meters, got %+v", childSummary)
	}
	if !strings.Contains(childSummary.CreateTableSQL, "USING `dst`.`meters`") {
		t.Fatalf("expected child compare CreateTableSQL with USING `dst`.`meters`, got %+v", childSummary)
	}
	if len(childSummary.PreDataSQL) == 0 || !strings.Contains(childSummary.PreDataSQL[0], "CREATE STABLE IF NOT EXISTS `dst`.`meters`") {
		t.Fatalf("expected child compare PreDataSQL with parent super table DDL, got %+v", childSummary)
	}

	// Missing super table under normal analyze (non-CompareOnly) must still report SchemaDiffCount >= 1.
	analyzeCfg := SyncConfig{
		SourceConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "src"},
		TargetConfig:        connection.ConnectionConfig{Type: "tdengine", Database: "dst"},
		SourceDatabase:      "src",
		TargetDatabase:      "dst",
		Content:             "both",
		Mode:                "insert_only",
		TargetTableStrategy: "smart",
	}
	plan, _, _, err := engine.buildPreflightMigrationPlan(analyzeCfg, "meters", sourceDB, targetDB)
	if err != nil {
		t.Fatalf("buildPreflightMigrationPlan(meters) error = %v", err)
	}
	if strings.TrimSpace(plan.CreateTableSQL) == "" || !plan.SkipDataSync {
		t.Fatalf("expected missing super table plan to have CreateTableSQL and SkipDataSync=true, got %+v", plan)
	}
}

type tdengineStatefulTargetDB struct {
	*fakeTDengineSyncDB
	sourceColsByTable map[string][]connection.ColumnDefinition
}

func (f *tdengineStatefulTargetDB) Exec(query string) (int64, error) {
	_, _ = f.fakeTDengineSyncDB.Exec(query)
	meta := ParseTDengineCreateStatement(query)
	sc := &tdengineSQLScanner{src: strings.TrimSpace(query)}
	if w1, ok := sc.nextWord(); ok && strings.EqualFold(w1, "CREATE") {
		if _, ok2 := sc.nextWord(); ok2 {
			sc.consumeOptionalIfNotExists()
			if _, createdTable, ok3 := sc.readQualifiedIdent(); ok3 {
				if cols, exists := f.sourceColsByTable[createdTable]; exists {
					f.columns["dst."+createdTable] = cols
					f.createStmts["dst."+createdTable] = meta.CreateSQL
				}
			}
		}
	}
	return 0, nil
}

func (f *tdengineStatefulTargetDB) ExecContext(_ context.Context, query string) (int64, error) {
	return f.Exec(query)
}
