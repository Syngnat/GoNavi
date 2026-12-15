package app

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"GoNavi-Wails/internal/connection"
)

func TestImportDataWithProgressOptionsParseErrorUsesActualSourceRow(t *testing.T) {
	const validRows = 1200
	database := &rowErrorImportTestDB{fakeMetadataRetryDB: fakeMetadataRetryDB{
		columns: []connection.ColumnDefinition{{Name: "id", Type: "bigint"}},
	}}
	installImportTestDatabase(t, database)

	path := filepath.Join(t.TempDir(), "parse-error.csv")
	var content strings.Builder
	content.WriteString("id\n")
	for i := 1; i <= validRows; i++ {
		fmt.Fprintf(&content, "%d\n", i)
	}
	content.WriteString("bad,extra\n")
	if err := os.WriteFile(path, []byte(content.String()), 0o600); err != nil {
		t.Fatal(err)
	}

	app := newManagedImportTestApp(t)
	stopOnError := false
	result := app.ImportDataWithProgressOptions(
		connection.ConnectionConfig{Type: "mysql", Host: "127.0.0.1", Port: 3306, Database: "app"},
		"app",
		"users",
		path,
		ImportFileOptions{JobID: "table-import-parse-source-row", ContinueOnError: &stopOnError},
	)
	if result.Success {
		t.Fatalf("parse error import should fail: %#v", result)
	}
	payload, ok := result.Data.(map[string]interface{})
	if !ok {
		t.Fatalf("unexpected payload type: %T", result.Data)
	}
	artifactID, _ := payload["errorArtifactId"].(string)
	if artifactID == "" {
		t.Fatalf("missing parse error artifact: %#v", payload)
	}

	artifactStore, err := app.ensureImportErrorArtifactStore()
	if err != nil {
		t.Fatal(err)
	}
	artifact, err := artifactStore.Open(artifactID)
	if err != nil {
		t.Fatal(err)
	}
	defer artifact.Close()
	var rejected ImportRowError
	if err := json.NewDecoder(artifact).Decode(&rejected); err != nil {
		t.Fatalf("decode parse error artifact: %v", err)
	}
	if rejected.Category != "parse" || rejected.SourceRow != validRows+1 {
		t.Fatalf("parse error row = %#v, want category=parse sourceRow=%d", rejected, validRows+1)
	}
}
