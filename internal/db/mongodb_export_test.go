//go:build gonavi_full_drivers || gonavi_mongodb_driver

package db

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"go.mongodb.org/mongo-driver/v2/bson"
)

type recordingMongoStreamConsumer struct {
	columns []string
	rows    []map[string]interface{}
}

func (c *recordingMongoStreamConsumer) SetColumns(columns []string) error {
	c.columns = append([]string(nil), columns...)
	return nil
}

func (c *recordingMongoStreamConsumer) ConsumeRow(row map[string]interface{}) error {
	copied := make(map[string]interface{}, len(row))
	for k, v := range row {
		copied[k] = v
	}
	c.rows = append(c.rows, copied)
	return nil
}

func TestInferMongoColumnsFromCursorOrdersIDFirstAndMergesTypes(t *testing.T) {
	oid := bson.NewObjectID()
	cursor := &fakeMongoDecodeCursor{
		documents: []any{
			bson.D{
				{Key: "name", Value: "alpha"},
				{Key: "_id", Value: oid},
				{Key: "score", Value: int32(10)},
				{Key: "optional", Value: nil},
			},
			bson.D{
				{Key: "_id", Value: oid},
				{Key: "score", Value: "ten"},
				{Key: "optional", Value: true},
				{Key: "tags", Value: bson.A{"a", "b"}},
				{Key: "meta", Value: bson.M{"k": "v"}},
			},
		},
	}

	cols, err := inferMongoColumnsFromCursor(context.Background(), cursor)
	if err != nil {
		t.Fatalf("inferMongoColumnsFromCursor failed: %v", err)
	}
	wantNames := []string{"_id", "meta", "name", "optional", "score", "tags"}
	gotNames := make([]string, len(cols))
	byName := make(map[string]string, len(cols))
	for i, col := range cols {
		gotNames[i] = col.Name
		byName[col.Name] = col.Type
	}
	if !reflect.DeepEqual(gotNames, wantNames) {
		t.Fatalf("column names = %v, want %v", gotNames, wantNames)
	}
	if cols[0].Key != "PRI" || cols[0].Nullable != "NO" {
		t.Fatalf("_id metadata = %+v, want PRI/NO", cols[0])
	}
	if byName["_id"] != "objectId" || byName["name"] != "string" || byName["optional"] != "bool" || byName["score"] != "mixed" || byName["tags"] != "array" || byName["meta"] != "object" {
		t.Fatalf("unexpected inferred types: %v", byName)
	}
}

func TestInferMongoColumnsFromCursorHandlesEmptyAndErrors(t *testing.T) {
	cols, err := inferMongoColumnsFromCursor(context.Background(), &fakeMongoDecodeCursor{})
	if err != nil {
		t.Fatalf("empty cursor failed: %v", err)
	}
	if len(cols) != 0 {
		t.Fatalf("expected 0 columns for empty cursor, got %+v", cols)
	}

	decodeErr := errors.New("corrupt bson")
	_, err = inferMongoColumnsFromCursor(context.Background(), &fakeMongoDecodeCursor{
		documents:    []any{bson.D{{Key: "_id", Value: 1}}},
		decodeErrors: map[int]error{0: decodeErr},
	})
	if !errors.Is(err, decodeErr) {
		t.Fatalf("expected decodeErr, got %v", err)
	}
}

func TestStreamMongoFindCursorStreamsBeyondSampleWindowAndPreservesProjection(t *testing.T) {
	docs := make([]any, 0, mongoStreamColumnSampleSize+25)
	for i := 0; i < mongoStreamColumnSampleSize+25; i++ {
		docs = append(docs, bson.D{
			{Key: "_id", Value: int32(i + 1)},
			{Key: "name", Value: "row"},
		})
	}
	consumer := &recordingMongoStreamConsumer{}
	projection := bson.D{{Key: "_id", Value: int32(1)}, {Key: "name", Value: int32(1)}, {Key: "sparse", Value: int32(1)}}
	err := streamMongoFindCursor(context.Background(), &fakeMongoDecodeCursor{documents: docs}, projection, false, consumer)
	if err != nil {
		t.Fatalf("streamMongoFindCursor failed: %v", err)
	}
	wantCols := []string{"_id", "name", "sparse"}
	if !reflect.DeepEqual(consumer.columns, wantCols) {
		t.Fatalf("columns = %v, want %v", consumer.columns, wantCols)
	}
	if len(consumer.rows) != len(docs) {
		t.Fatalf("streamed rows = %d, want %d", len(consumer.rows), len(docs))
	}
}

func TestDetectMongoCommandVerbHandlesReorderedKeysAndAggregate(t *testing.T) {
	var findCmd bson.D
	if err := bson.UnmarshalExtJSON([]byte(`{"filter":{"status":1},"find":"dictionarystore"}`), true, &findCmd); err != nil {
		t.Fatalf("UnmarshalExtJSON find failed: %v", err)
	}
	if verb := detectMongoCommandVerb(findCmd); verb != "find" {
		t.Fatalf("detectMongoCommandVerb(reordered find) = %q, want find", verb)
	}

	var aggCmd bson.D
	if err := bson.UnmarshalExtJSON([]byte(`{"pipeline":[{"$match":{"ok":true}}],"aggregate":"orders"}`), true, &aggCmd); err != nil {
		t.Fatalf("UnmarshalExtJSON aggregate failed: %v", err)
	}
	if verb := detectMongoCommandVerb(aggCmd); verb != "aggregate" {
		t.Fatalf("detectMongoCommandVerb(reordered aggregate) = %q, want aggregate", verb)
	}
}

func TestExtractMongoProjectedColumnsNormalizesDotPaths(t *testing.T) {
	got := extractMongoProjectedColumns(bson.D{
		{Key: "_id", Value: int32(1)},
		{Key: "meta.ver", Value: int32(1)},
		{Key: "ignored", Value: int32(0)},
	})
	want := []string{"_id", "meta"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("extractMongoProjectedColumns = %v, want %v", got, want)
	}
}
