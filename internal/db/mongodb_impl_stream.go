//go:build gonavi_full_drivers || gonavi_mongodb_driver

package db

import (
	"context"
	"fmt"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

const mongoStreamColumnSampleSize = 100

// StreamQuery streams MongoDB query results incrementally using a default timeout.
func (m *MongoDB) StreamQuery(query string, consumer QueryStreamConsumer) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return m.StreamQueryContext(ctx, query, consumer)
}

// StreamQueryContext streams MongoDB query results incrementally so large
// collection exports do not materialize the entire collection in memory.
func (m *MongoDB) StreamQueryContext(ctx context.Context, query string, consumer QueryStreamConsumer) error {
	if consumer == nil {
		return fmt.Errorf("stream consumer required")
	}
	if m.client == nil {
		return fmt.Errorf("连接未打开")
	}
	if ctx == nil {
		ctx = context.Background()
	}

	query = strings.TrimSpace(query)
	if query == "" {
		return fmt.Errorf("empty query")
	}

	lowerQuery := strings.ToLower(query)
	if strings.HasPrefix(lowerQuery, "select") || strings.HasPrefix(lowerQuery, "show") {
		if converted, ok := sqlToMongoFind(query); ok {
			query = converted
		}
	}

	var cmd bson.D
	if err := bson.UnmarshalExtJSON([]byte(query), true, &cmd); err != nil {
		return fmt.Errorf("invalid JSON command: %w", err)
	}

	switch detectMongoCommandVerb(cmd) {
	case "find":
		return m.streamFind(ctx, cmd, consumer)
	case "aggregate":
		return m.streamAggregate(ctx, cmd, consumer)
	}

	rows, columns, err := m.queryWithContext(ctx, query)
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := consumer.SetColumns(columns); err != nil {
		return err
	}
	for _, row := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := consumer.ConsumeRow(row); err != nil {
			return err
		}
	}
	return nil
}

func (m *MongoDB) streamFind(ctx context.Context, cmd bson.D, consumer QueryStreamConsumer) error {
	var collName string
	var filter interface{}
	var limit int64
	var skip int64
	var sortDoc interface{}
	var projection interface{}
	var includeObjectIDLocator bool

	for _, elem := range cmd {
		switch elem.Key {
		case "find":
			collName = fmt.Sprintf("%v", elem.Value)
		case "filter":
			filter = elem.Value
		case "limit":
			limit = asMongoInt64(elem.Value)
		case "skip":
			skip = asMongoInt64(elem.Value)
		case "sort":
			sortDoc = elem.Value
		case "projection":
			projection = elem.Value
		case "__gonaviIncludeObjectIDLocator":
			if enabled, ok := elem.Value.(bool); ok {
				includeObjectIDLocator = enabled
			}
		}
	}

	if collName == "" {
		return fmt.Errorf("find command missing collection name")
	}
	if filter == nil {
		filter = bson.D{}
	}

	collection := m.client.Database(m.database).Collection(collName)
	opts := options.Find()
	if limit > 0 {
		opts.SetLimit(limit)
	}
	if skip > 0 {
		opts.SetSkip(skip)
	}
	if sortDoc != nil {
		opts.SetSort(sortDoc)
	}
	if projection != nil {
		opts.SetProjection(projection)
	}

	cursor, err := collection.Find(ctx, filter, opts)
	if err != nil {
		return err
	}
	defer closeMongoCursorSafely(cursor)
	return streamMongoFindCursor(ctx, cursor, projection, includeObjectIDLocator, consumer)
}

func (m *MongoDB) streamAggregate(ctx context.Context, cmd bson.D, consumer QueryStreamConsumer) error {
	var collName string
	var pipeline interface{}
	for _, elem := range cmd {
		switch elem.Key {
		case "aggregate":
			collName = strings.TrimSpace(fmt.Sprintf("%v", elem.Value))
		case "pipeline":
			pipeline = elem.Value
		}
	}
	if collName == "" {
		return fmt.Errorf("aggregate command missing collection name")
	}
	if pipeline == nil {
		pipeline = bson.A{}
	}
	collection := m.client.Database(m.database).Collection(collName)
	cursor, err := collection.Aggregate(ctx, pipeline)
	if err != nil {
		return err
	}
	defer closeMongoCursorSafely(cursor)
	return streamMongoFindCursor(ctx, cursor, nil, false, consumer)
}

func detectMongoCommandVerb(cmd bson.D) string {
	if len(cmd) == 0 {
		return ""
	}
	switch cmd[0].Key {
	case "find", "count", "aggregate":
		return cmd[0].Key
	}
	for _, elem := range cmd {
		switch elem.Key {
		case "find", "count", "aggregate":
			return elem.Key
		}
	}
	return cmd[0].Key
}

func closeMongoCursorSafely(cursor interface{ Close(context.Context) error }) {
	if cursor == nil {
		return
	}
	closeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = cursor.Close(closeCtx)
}

func streamMongoFindCursor(
	ctx context.Context,
	cursor mongoCursorDecoder,
	projection interface{},
	includeObjectIDLocator bool,
	consumer QueryStreamConsumer,
) error {
	projectedColumns := extractMongoProjectedColumns(projection)
	columnSet := make(map[string]struct{}, len(projectedColumns))
	for _, col := range projectedColumns {
		columnSet[col] = struct{}{}
	}

	sampleRows := make([]map[string]interface{}, 0, mongoStreamColumnSampleSize)
	documentNumber := 0
	columnsDeclared := false

	declareAndFlush := func() error {
		if columnsDeclared {
			return nil
		}
		columns := make([]string, 0, len(columnSet))
		for col := range columnSet {
			columns = append(columns, col)
		}
		columns = orderMongoColumnNames(columns)
		if err := consumer.SetColumns(columns); err != nil {
			return err
		}
		columnsDeclared = true
		for _, row := range sampleRows {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := consumer.ConsumeRow(row); err != nil {
				return err
			}
		}
		sampleRows = nil
		return nil
	}

	for cursor.Next(ctx) {
		if err := ctx.Err(); err != nil {
			return err
		}
		documentNumber++
		var doc bson.M
		if err := cursor.Decode(&doc); err != nil {
			return fmt.Errorf("decode MongoDB document %d: %w", documentNumber, err)
		}
		row := make(map[string]interface{}, len(doc))
		for k, v := range doc {
			if includeObjectIDLocator && k == "_id" {
				row[mongoObjectIDLocatorColumn] = buildMongoObjectIDLocatorValue(v)
				if !columnsDeclared {
					columnSet[mongoObjectIDLocatorColumn] = struct{}{}
				}
			}
			row[k] = convertBsonValue(v)
			if !columnsDeclared {
				columnSet[k] = struct{}{}
			}
		}
		if !columnsDeclared {
			sampleRows = append(sampleRows, row)
			if len(sampleRows) >= mongoStreamColumnSampleSize {
				if err := declareAndFlush(); err != nil {
					return err
				}
			}
			continue
		}
		if err := consumer.ConsumeRow(row); err != nil {
			return err
		}
	}

	if err := cursor.Err(); err != nil {
		return fmt.Errorf("iterate MongoDB query results: %w", err)
	}
	return declareAndFlush()
}

func extractMongoProjectedColumns(projection interface{}) []string {
	if projection == nil {
		return nil
	}
	var included []string
	appendIfIncluded := func(key string, val interface{}) {
		key = strings.TrimSpace(key)
		if key == "" {
			return
		}
		if dot := strings.IndexByte(key, '.'); dot > 0 {
			key = strings.TrimSpace(key[:dot])
			if key == "" {
				return
			}
		}
		switch typed := val.(type) {
		case bool:
			if typed {
				included = append(included, key)
			}
		case int:
			if typed > 0 {
				included = append(included, key)
			}
		case int32:
			if typed > 0 {
				included = append(included, key)
			}
		case int64:
			if typed > 0 {
				included = append(included, key)
			}
		case float64:
			if typed > 0 {
				included = append(included, key)
			}
		}
	}

	switch proj := projection.(type) {
	case bson.D:
		for _, elem := range proj {
			appendIfIncluded(elem.Key, elem.Value)
		}
	case bson.M:
		for key, val := range proj {
			appendIfIncluded(key, val)
		}
	case map[string]interface{}:
		for key, val := range proj {
			appendIfIncluded(key, val)
		}
	}
	return included
}
