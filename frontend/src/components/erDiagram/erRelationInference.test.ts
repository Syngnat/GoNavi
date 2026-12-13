import { describe, expect, it } from 'vitest';
import { inferImplicitErRelations, type ErInferenceTableInput } from './erRelationInference';

const col = (name: string, type: string, key = '') => ({
  name,
  type,
  nullable: key === 'PRI' ? 'NO' : 'YES',
  key,
  extra: '',
  comment: '',
});

describe('erRelationInference', () => {
  it('infers snake_case and camelCase foreign keys matching target primary keys', () => {
    const tables: ErInferenceTableInput[] = [
      {
        tableName: 'users',
        columns: [col('id', 'bigint', 'PRI'), col('name', 'varchar(64)')],
        foreignKeys: [],
      },
      {
        tableName: 't_category',
        columns: [col('id', 'int', 'PRI'), col('parent_id', 'int')],
        foreignKeys: [],
      },
      {
        tableName: 'orders',
        columns: [
          col('id', 'bigint', 'PRI'),
          col('user_id', 'bigint'),
          col('categoryId', 'int'),
          col('author_user_id', 'bigint'),
          col('weird_text_id', 'varchar(32)'),
        ],
        foreignKeys: [],
      },
    ];

    const inferred = inferImplicitErRelations(tables, []);
    expect(inferred).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceTableName: 'orders',
        targetTableName: 'users',
        columnName: 'user_id',
        refColumnName: 'id',
        relationSource: 'inferred',
      }),
      expect.objectContaining({
        sourceTableName: 'orders',
        targetTableName: 't_category',
        columnName: 'categoryId',
        refColumnName: 'id',
        relationSource: 'inferred',
      }),
      expect.objectContaining({
        sourceTableName: 'orders',
        targetTableName: 'users',
        columnName: 'author_user_id',
        refColumnName: 'id',
      }),
      expect.objectContaining({
        sourceTableName: 't_category',
        targetTableName: 't_category',
        columnName: 'parent_id',
        refColumnName: 'id',
        direction: 'self',
      }),
    ]));
    // Incompatible type (varchar vs bigint) or unknown stem must not match
    expect(inferred.find((item) => item.columnName === 'weird_text_id')).toBeUndefined();
  });

  it('skips columns that already have a physical foreign key', () => {
    const tables: ErInferenceTableInput[] = [
      {
        tableName: 'users',
        columns: [col('id', 'bigint', 'PRI')],
        foreignKeys: [],
      },
      {
        tableName: 'orders',
        columns: [col('id', 'bigint', 'PRI'), col('user_id', 'bigint')],
        foreignKeys: [],
      },
    ];

    const inferred = inferImplicitErRelations(tables, [
      { sourceTableName: 'orders', targetTableName: 'users', columnName: 'user_id' },
    ]);
    expect(inferred).toHaveLength(0);
  });

  it('rejects incompatible base types between source column and target PK', () => {
    const tables: ErInferenceTableInput[] = [
      {
        tableName: 'users',
        columns: [col('id', 'bigint', 'PRI')],
        foreignKeys: [],
      },
      {
        tableName: 'sessions',
        columns: [col('id', 'varchar(64)', 'PRI'), col('user_id', 'varchar(64)')],
        foreignKeys: [],
      },
    ];

    const inferred = inferImplicitErRelations(tables, []);
    expect(inferred).toHaveLength(0);
  });
});
