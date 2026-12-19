package app

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/db"
	runtime "GoNavi-Wails/internal/desktop"
	"GoNavi-Wails/internal/secretstore"
)

func installMongoExportTestDatabase(t *testing.T, database db.Database) *App {
	t.Helper()
	originalNewDatabaseFunc := newDatabaseFunc
	originalResolveDialConfigWithProxyFunc := resolveDialConfigWithProxyFunc
	originalDriverSupportFunc := driverRuntimeSupportStatusFunc
	t.Cleanup(func() {
		newDatabaseFunc = originalNewDatabaseFunc
		resolveDialConfigWithProxyFunc = originalResolveDialConfigWithProxyFunc
		driverRuntimeSupportStatusFunc = originalDriverSupportFunc
	})
	newDatabaseFunc = func(string) (db.Database, error) { return database, nil }
	resolveDialConfigWithProxyFunc = func(raw connection.ConnectionConfig) (connection.ConnectionConfig, error) {
		return raw, nil
	}
	driverRuntimeSupportStatusFunc = func(string) (bool, string) { return true, "" }
	return NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
}

func TestMongoDBGetColumnsFallsBackToSampleFindWhenDriverReturnsEmpty(t *testing.T) {
	fakeDB := &fakeExportQueryDB{
		defs: []connection.ColumnDefinition{},
		cols: []string{"_id", "code", "label", "meta"},
		data: []map[string]interface{}{
			{
				"_id":   map[string]interface{}{"$oid": "6601aabbccddeeff00112233"},
				"code":  "DICT_01",
				"label": "Policy",
				"meta":  map[string]interface{}{"ver": 1},
			},
			{
				"_id":  map[string]interface{}{"$oid": "6601aabbccddeeff00112234"},
				"code": map[string]interface{}{"$numberInt": "2"},
				"tags": []interface{}{"a", "b"},
			},
		},
	}

	app := installMongoExportTestDatabase(t, fakeDB)
	config := connection.ConnectionConfig{
		Type:     "mongodb",
		Host:     "127.0.0.1",
		Port:     27017,
		Database: "policydb",
	}

	res := app.DBGetColumns(config, "policydb", "dictionarystore")
	if !res.Success {
		t.Fatalf("DBGetColumns failed: %s", res.Message)
	}
	cols, ok := res.Data.([]connection.ColumnDefinition)
	if !ok {
		t.Fatalf("expected []connection.ColumnDefinition, got %T", res.Data)
	}
	wantNames := []string{"_id", "code", "label", "meta", "tags"}
	gotNames := make([]string, len(cols))
	byName := make(map[string]connection.ColumnDefinition, len(cols))
	for i, col := range cols {
		gotNames[i] = col.Name
		byName[col.Name] = col
	}
	if !reflect.DeepEqual(gotNames, wantNames) {
		t.Fatalf("inferred column names = %v, want %v", gotNames, wantNames)
	}
	if byName["_id"].Type != "objectId" || byName["_id"].Key != "PRI" || byName["_id"].Nullable != "NO" {
		t.Fatalf("unexpected _id definition: %+v", byName["_id"])
	}
	if byName["code"].Type != "mixed" || byName["label"].Type != "string" || byName["meta"].Type != "object" || byName["tags"].Type != "array" {
		t.Fatalf("unexpected inferred column types: %+v", byName)
	}
	if !strings.Contains(fakeDB.lastQuery, `"find":"dictionarystore"`) || !strings.Contains(fakeDB.lastQuery, `"limit":100`) {
		t.Fatalf("expected MongoDB sample find query, got %q", fakeDB.lastQuery)
	}
}

func TestBuildMongoExportFindCommandProjectionAndIDExclusion(t *testing.T) {
	withID := buildMongoExportFindCommand("dictionarystore", []string{"_id", "code", "label"})
	var parsedWithID map[string]interface{}
	if err := json.Unmarshal([]byte(withID), &parsedWithID); err != nil {
		t.Fatalf("invalid JSON with _id: %v (%s)", err, withID)
	}
	if parsedWithID["find"] != "dictionarystore" {
		t.Fatalf("find = %v, want dictionarystore", parsedWithID["find"])
	}
	proj := parsedWithID["projection"].(map[string]interface{})
	if proj["_id"] != float64(1) || proj["code"] != float64(1) || proj["label"] != float64(1) {
		t.Fatalf("unexpected projection with _id: %#v", proj)
	}

	withoutID := buildMongoExportFindCommand("dictionarystore", []string{"code", "label"})
	var parsedWithoutID map[string]interface{}
	if err := json.Unmarshal([]byte(withoutID), &parsedWithoutID); err != nil {
		t.Fatalf("invalid JSON without _id: %v (%s)", err, withoutID)
	}
	projNoID := parsedWithoutID["projection"].(map[string]interface{})
	if projNoID["_id"] != float64(0) || projNoID["code"] != float64(1) || projNoID["label"] != float64(1) {
		t.Fatalf("expected _id:0 when _id excluded, got %#v", projNoID)
	}
}

func TestExportTableWithOptionsUsesMongoFindAndAllowsSparseColumns(t *testing.T) {
	fakeDB := &fakeStreamExportDB{
		fakeExportQueryDB: fakeExportQueryDB{
			cols: []string{"total"},
			data: []map[string]interface{}{{"total": int64(2)}},
		},
		streamCols: []string{"_id", "code"},
		streamData: []map[string]interface{}{
			{
				"_id":  map[string]interface{}{"$oid": "6601aabbccddeeff00112233"},
				"code": "DICT_01",
			},
			{
				"_id":  map[string]interface{}{"$oid": "6601aabbccddeeff00112234"},
				"code": "DICT_02",
			},
		},
	}

	outPath := filepath.Join(t.TempDir(), "dictionarystore.json")
	app := installMongoExportTestDatabase(t, fakeDB)
	app.saveFileDialog = func(context.Context, runtime.SaveDialogOptions) (string, error) {
		return outPath, nil
	}
	config := connection.ConnectionConfig{
		Type:     "mongodb",
		Host:     "127.0.0.1",
		Port:     27017,
		Database: "policydb",
	}

	// Requesting a sparse column ("optional_note") absent from streamed rows must succeed for MongoDB.
	res := app.ExportTableWithOptions(config, "policydb", "dictionarystore", ExportFileOptions{
		Format:  "json",
		Columns: []string{"_id", "code", "optional_note"},
	})
	if !res.Success {
		t.Fatalf("ExportTableWithOptions failed: %s", res.Message)
	}
	if fakeDB.streamHits != 1 {
		t.Fatalf("expected StreamQueryContext to be used, hits=%d", fakeDB.streamHits)
	}
	if !strings.HasPrefix(fakeDB.lastQuery, `{"find":"dictionarystore"`) {
		t.Fatalf("expected MongoDB find command with \"find\" as first JSON key, got %q", fakeDB.lastQuery)
	}
	if len(fakeDB.queries) == 0 || !strings.HasPrefix(fakeDB.queries[0], `{"count":"dictionarystore"`) {
		t.Fatalf("expected MongoDB count command with \"count\" as first JSON key, got %v", fakeDB.queries)
	}

	raw, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("ReadFile output failed: %v", err)
	}
	var exported []map[string]interface{}
	if err := json.Unmarshal(raw, &exported); err != nil {
		t.Fatalf("Unmarshal exported JSON failed: %v\n%s", err, raw)
	}
	if len(exported) != 2 {
		t.Fatalf("exported row count = %d, want 2", len(exported))
	}
	if exported[0]["code"] != "DICT_01" {
		t.Fatalf("unexpected first exported row: %#v", exported[0])
	}
	if val, exists := exported[0]["optional_note"]; !exists || val != nil {
		t.Fatalf("expected sparse column optional_note=nil, got exists=%t val=%#v", exists, val)
	}
}

func TestExportQueryWithOptionsAllowsReadOnlyMongoJSONAndBlocksWrites(t *testing.T) {
	fakeDB := &fakeStreamExportDB{
		streamCols: []string{"_id", "code"},
		streamData: []map[string]interface{}{
			{
				"_id":  map[string]interface{}{"$oid": "6601aabbccddeeff00112233"},
				"code": "DICT_01",
			},
		},
	}

	outPath := filepath.Join(t.TempDir(), "filtered.csv")
	app := installMongoExportTestDatabase(t, fakeDB)
	app.saveFileDialog = func(context.Context, runtime.SaveDialogOptions) (string, error) {
		return outPath, nil
	}
	config := connection.ConnectionConfig{
		Type:     "mongodb",
		Host:     "127.0.0.1",
		Port:     27017,
		Database: "policydb",
	}

	findQuery := `{"find":"dictionarystore","filter":{"code":"DICT_01"},"limit":50}`
	res := app.ExportQueryWithOptions(config, "policydb", findQuery, "dictionarystore", ExportFileOptions{
		Format:  "csv",
		Columns: []string{"_id", "code"},
	})
	if !res.Success {
		t.Fatalf("ExportQueryWithOptions should accept read-only MongoDB find JSON, got: %s", res.Message)
	}
	csvRaw, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("ReadFile CSV failed: %v", err)
	}
	csvText := string(csvRaw)
	if !strings.Contains(csvText, `"{""$oid"":""6601aabbccddeeff00112233""}"`) {
		t.Fatalf("expected CSV to serialize ObjectID map as clean JSON, got:\n%s", csvText)
	}

	writeQuery := `{"delete":"dictionarystore","deletes":[{"q":{},"limit":0}]}`
	writeRes := app.ExportQueryWithOptions(config, "policydb", writeQuery, "dictionarystore", ExportFileOptions{
		Format: "json",
	})
	if writeRes.Success {
		t.Fatal("ExportQueryWithOptions must reject MongoDB write commands")
	}
}

func TestFormatExportCellTextFormatsCompositeJSONCleanly(t *testing.T) {
	obj := map[string]interface{}{"$oid": "6601aabbccddeeff00112233"}
	if got := formatExportCellText(obj); got != `{"$oid":"6601aabbccddeeff00112233"}` {
		t.Fatalf("formatExportCellText(map) = %q", got)
	}
	arr := []interface{}{"a", "b<c>"}
	if got := formatExportCellText(arr); got != `["a","b<c>"]` {
		t.Fatalf("formatExportCellText(slice) = %q", got)
	}

	// Ensure exportColumnProjectionConsumer still rejects missing columns for SQL sources.
	var buf bytes.Buffer
	writer, err := newJSONExportFileWriter(&buf)
	if err != nil {
		t.Fatalf("newJSONExportFileWriter failed: %v", err)
	}
	sqlProjection := &exportColumnProjectionConsumer{
		delegate:         db.QueryStreamConsumer(writer),
		requestedColumns: []string{"id", "missing"},
	}
	if err := sqlProjection.SetColumns([]string{"id"}); err == nil {
		t.Fatal("expected SQL projection to reject missing requested column")
	}
}
