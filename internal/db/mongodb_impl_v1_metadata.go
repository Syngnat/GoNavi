//go:build gonavi_mongodb_driver_v1

package db

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func (m *MongoDBV1) Exec(query string) (int64, error) {
	_, _, err := m.Query(query)
	if err != nil {
		return 0, err
	}
	return 1, nil
}

// ExecContext executes a MongoDB command with the given context for timeout control
func (m *MongoDBV1) ExecContext(ctx context.Context, query string) (int64, error) {
	_, _, err := m.QueryContext(ctx, query)
	if err != nil {
		return 0, err
	}
	return 1, nil
}

func (m *MongoDBV1) GetDatabases() ([]string, error) {
	if m.client == nil {
		return nil, fmt.Errorf("连接未打开")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	dbs, err := m.client.ListDatabaseNames(ctx, bson.M{})
	if err != nil {
		return nil, err
	}
	return dbs, nil
}

func (m *MongoDBV1) GetTables(dbName string) ([]string, error) {
	if m.client == nil {
		return nil, fmt.Errorf("连接未打开")
	}

	targetDB := dbName
	if targetDB == "" {
		targetDB = m.database
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	collections, err := m.client.Database(targetDB).ListCollectionNames(ctx, bson.M{})
	if err != nil {
		return nil, err
	}
	return collections, nil
}

func (m *MongoDBV1) GetCreateStatement(dbName, tableName string) (string, error) {
	return fmt.Sprintf("// MongoDB collection: %s.%s\n// MongoDB is schemaless - no CREATE statement available", dbName, tableName), nil
}

const mongoColumnSampleLimit int64 = 100

// GetColumns samples documents from a MongoDB collection to infer top-level
// field names and BSON types for schemaless export/query workflows.
func (m *MongoDBV1) GetColumns(dbName, tableName string) ([]connection.ColumnDefinition, error) {
	if m.client == nil {
		return nil, fmt.Errorf("连接未打开")
	}

	collName := strings.TrimSpace(tableName)
	if collName == "" {
		return []connection.ColumnDefinition{}, nil
	}
	targetDB := strings.TrimSpace(dbName)
	if targetDB == "" {
		targetDB = m.database
	}

	ctx, cancel := context.WithTimeout(metadataContextFor(m), 10*time.Second)
	defer cancel()

	collection := m.client.Database(targetDB).Collection(collName)
	cursor, err := collection.Find(ctx, bson.D{}, options.Find().SetLimit(mongoColumnSampleLimit))
	if err != nil {
		return nil, err
	}
	defer closeMongoCursorSafely(cursor)
	return inferMongoColumnsFromCursor(ctx, cursor)
}

func inferMongoColumnsFromCursor(ctx context.Context, cursor mongoCursorDecoder) ([]connection.ColumnDefinition, error) {
	fieldTypes := make(map[string]string)
	documentNumber := 0
	for cursor.Next(ctx) {
		documentNumber++
		var doc bson.M
		if err := cursor.Decode(&doc); err != nil {
			return nil, fmt.Errorf("decode MongoDB sample document %d: %w", documentNumber, err)
		}
		for key, value := range doc {
			if strings.TrimSpace(key) == "" {
				continue
			}
			inferred := inferMongoBSONTypeName(value)
			existing, seen := fieldTypes[key]
			if !seen || existing == "null" {
				fieldTypes[key] = inferred
			} else if inferred != "null" && existing != inferred {
				fieldTypes[key] = "mixed"
			}
		}
	}
	if err := cursor.Err(); err != nil {
		return nil, fmt.Errorf("iterate MongoDB sample documents: %w", err)
	}
	if len(fieldTypes) == 0 {
		return []connection.ColumnDefinition{}, nil
	}

	names := make([]string, 0, len(fieldTypes))
	for name := range fieldTypes {
		names = append(names, name)
	}
	names = orderMongoColumnNames(names)

	columns := make([]connection.ColumnDefinition, 0, len(names))
	for _, name := range names {
		col := connection.ColumnDefinition{
			Name:     name,
			Type:     fieldTypes[name],
			Nullable: "YES",
		}
		if name == "_id" {
			col.Key = "PRI"
			col.Nullable = "NO"
		}
		columns = append(columns, col)
	}
	return columns, nil
}

func orderMongoColumnNames(names []string) []string {
	sort.Strings(names)
	for i, col := range names {
		if col == "_id" && i > 0 {
			names = append(names[:i], names[i+1:]...)
			names = append([]string{"_id"}, names...)
			break
		}
	}
	return names
}

func inferMongoBSONTypeName(v interface{}) string {
	if v == nil {
		return "null"
	}
	switch v.(type) {
	case primitive.ObjectID:
		return "objectId"
	case string:
		return "string"
	case bool:
		return "bool"
	case int32:
		return "int32"
	case int64, int:
		return "int64"
	case float32, float64:
		return "double"
	case primitive.DateTime, time.Time:
		return "date"
	case primitive.Decimal128:
		return "decimal128"
	case primitive.Binary, []byte:
		return "binary"
	case primitive.Regex:
		return "regex"
	case primitive.Timestamp:
		return "timestamp"
	case bson.A, []interface{}:
		return "array"
	case bson.M, bson.D, map[string]interface{}:
		return "object"
	default:
		return "mixed"
	}
}

// GetAllColumns returns empty for MongoDB (schemaless)
func (m *MongoDBV1) GetAllColumns(dbName string) ([]connection.ColumnDefinitionWithTable, error) {
	return []connection.ColumnDefinitionWithTable{}, nil
}

// GetIndexes returns indexes for a MongoDB collection
func (m *MongoDBV1) GetIndexes(dbName, tableName string) ([]connection.IndexDefinition, error) {
	if m.client == nil {
		return nil, fmt.Errorf("连接未打开")
	}

	targetDB := dbName
	if targetDB == "" {
		targetDB = m.database
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	collection := m.client.Database(targetDB).Collection(tableName)
	cursor, err := listMongoCollectionIndexes(ctx, collection)
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)
	return decodeMongoIndexCursor(ctx, cursor)
}

func decodeMongoIndexCursor(ctx context.Context, cursor mongoCursorDecoder) ([]connection.IndexDefinition, error) {
	var indexes []connection.IndexDefinition
	indexNumber := 0
	for cursor.Next(ctx) {
		indexNumber++
		var idx mongoIndexMetadata
		if err := cursor.Decode(&idx); err != nil {
			return nil, fmt.Errorf("decode MongoDB index %d: %w", indexNumber, err)
		}
		indexes = append(indexes, buildMongoIndexDefinitions(idx)...)
	}

	if err := cursor.Err(); err != nil {
		return nil, fmt.Errorf("iterate MongoDB indexes: %w", err)
	}
	return indexes, nil
}

func buildMongoIndexDefinitions(idx mongoIndexMetadata) []connection.IndexDefinition {
	indexes := make([]connection.IndexDefinition, 0, len(idx.Key))
	nonUnique := 1
	if idx.Unique {
		nonUnique = 0
	}
	name := fmt.Sprintf("%v", idx.Name)
	for position, key := range idx.Key {
		indexes = append(indexes, connection.IndexDefinition{
			Name:       name,
			ColumnName: key.Key,
			NonUnique:  nonUnique,
			SeqInIndex: position + 1,
			IndexType:  "BTREE",
		})
	}
	return indexes
}

func (m *MongoDBV1) GetForeignKeys(dbName, tableName string) ([]connection.ForeignKeyDefinition, error) {
	// MongoDB doesn't have foreign keys
	return []connection.ForeignKeyDefinition{}, nil
}

func (m *MongoDBV1) GetTriggers(dbName, tableName string) ([]connection.TriggerDefinition, error) {
	// MongoDB doesn't have triggers in the traditional sense
	return []connection.TriggerDefinition{}, nil
}
