// Copyable server-configuration and SQL repair snippets for CDC readiness issues.

const RELATIONAL_CDC_SOURCE_TYPES = new Set([
  'mysql',
  'mariadb',
  'oceanbase',
  'goldendb',
  'postgres',
  'postgresql',
  'pg',
  'pgx',
  'timescaledb',
  'kingbase',
  'highgo',
  'vastbase',
  'opengauss',
  'gaussdb',
  'gbase8c',
  'sqlserver',
  'mssql',
]);

const POSTGRES_CDC_SOURCE_TYPES = new Set([
  'postgres',
  'postgresql',
  'pg',
  'pgx',
  'timescaledb',
  'kingbase',
  'highgo',
  'vastbase',
  'opengauss',
  'gaussdb',
  'gbase8c',
]);

export const isRelationalCdcSourceType = (sourceType: string): boolean =>
  RELATIONAL_CDC_SOURCE_TYPES.has(String(sourceType || '').trim().toLowerCase());

export const isPostgresCdcSourceType = (sourceType: string): boolean =>
  POSTGRES_CDC_SOURCE_TYPES.has(String(sourceType || '').trim().toLowerCase());

export interface DataSyncCdcFixSnippet {
  language: 'sql' | 'ini';
  code: string;
}

const quoteSqlServerBracket = (ident: string): string =>
  `[${String(ident || '').replace(/\]/g, ']]')}]`;

const escapeSqlSingleQuote = (value: string): string =>
  String(value || '').replace(/'/g, "''");

const quotePgIdent = (ident: string): string =>
  `"${String(ident || '').replace(/"/g, '""')}"`;

const parseSchemaAndTable = (rawTable: string, fallbackSchema: string): [string, string] => {
  const trimmed = String(rawTable || '').trim();
  if (!trimmed) return [fallbackSchema, 'your_table'];
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    return [
      trimmed.slice(0, dotIdx).replace(/["[\]]/g, ''),
      trimmed.slice(dotIdx + 1).replace(/["[\]]/g, ''),
    ];
  }
  return [fallbackSchema, trimmed.replace(/["[\]]/g, '')];
};

const buildMySqlCdcFixSnippet = (reason: string): DataSyncCdcFixSnippet | null => {
  if (/(log_bin\s*=\s*off|binary logging is disabled|non-zero\s+server_id)/i.test(reason)) {
    return {
      language: 'ini',
      code: [
        '# my.cnf / my.ini [mysqld]',
        'server-id = 1',
        'log_bin = mysql-bin',
        'binlog_format = ROW',
        'binlog_row_image = FULL',
        '-- Restart MySQL after updating my.cnf',
      ].join('\n'),
    };
  }
  if (/binlog_format\s*=\s*row/i.test(reason)) {
    return {
      language: 'sql',
      code: "SET GLOBAL binlog_format = 'ROW';\n-- Persist in my.cnf: binlog_format = ROW",
    };
  }
  if (/binlog_row_image\s*=\s*full/i.test(reason)) {
    return {
      language: 'sql',
      code: "SET GLOBAL binlog_row_image = 'FULL';\n-- Persist in my.cnf: binlog_row_image = FULL",
    };
  }
  if (/partial_json|binlog_row_value_options/i.test(reason)) {
    return {
      language: 'sql',
      code: "SET GLOBAL binlog_row_value_options = '';\n-- Persist in my.cnf: binlog_row_value_options =",
    };
  }
  if (
    /(replication slave|replication client|binlog monitor|mysql cdc probe was not authorized)/i.test(
      reason,
    )
  ) {
    return {
      language: 'sql',
      code: "GRANT REPLICATION SLAVE, REPLICATION CLIENT, SELECT ON *.* TO 'your_user'@'%';\nFLUSH PRIVILEGES;",
    };
  }
  return null;
};

const buildPostgresCdcFixSnippet = (
  reason: string,
  sourceType: string,
  rawTable: string,
): DataSyncCdcFixSnippet | null => {
  if (/wal_level\s*=\s*logical/i.test(reason)) {
    return {
      language: 'sql',
      code: [
        "ALTER SYSTEM SET wal_level = 'logical';",
        'ALTER SYSTEM SET max_replication_slots = 10;',
        'ALTER SYSTEM SET max_wal_senders = 10;',
        '-- Restart PostgreSQL for wal_level change to take effect',
      ].join('\n'),
    };
  }
  if (/(max_replication_slots|max_wal_senders)/i.test(reason)) {
    return {
      language: 'sql',
      code: [
        'ALTER SYSTEM SET max_replication_slots = 10;',
        'ALTER SYSTEM SET max_wal_senders = 10;',
        '-- Restart PostgreSQL for changes to take effect',
      ].join('\n'),
    };
  }
  if (
    /(lacks the replication privilege|pg_hba\.conf|postgresql cdc probe was not authorized)/i.test(
      reason,
    )
  ) {
    return {
      language: 'sql',
      code: [
        'ALTER ROLE "your_user" WITH REPLICATION;',
        '-- Also allow replication in pg_hba.conf, then reload:',
        '-- host replication your_user 0.0.0.0/0 scram-sha-256',
        'SELECT pg_reload_conf();',
      ].join('\n'),
    };
  }
  if (/replica identity full/i.test(reason)) {
    const [schema, table] = parseSchemaAndTable(rawTable, 'public');
    return {
      language: 'sql',
      code: `ALTER TABLE ${quotePgIdent(schema)}.${quotePgIdent(table)} REPLICA IDENTITY FULL;`,
    };
  }
  if (isPostgresCdcSourceType(sourceType) && /publication .* does not/i.test(reason)) {
    return {
      language: 'sql',
      code: '-- Leave Publication Name blank in More options to auto-manage, or add the missing table:\nALTER PUBLICATION "your_publication" ADD TABLE "public"."your_table";',
    };
  }
  return null;
};

const buildSqlServerCdcFixSnippet = (
  reason: string,
  dbName: string,
  rawTable: string,
): DataSyncCdcFixSnippet | null => {
  if (/sp_cdc_enable_db/i.test(reason)) {
    return {
      language: 'sql',
      code: [
        `USE ${quoteSqlServerBracket(dbName)};`,
        'EXEC sys.sp_cdc_enable_db;',
        '-- Ensure SQL Server Agent service is running',
      ].join('\n'),
    };
  }
  if (/sp_cdc_enable_table/i.test(reason)) {
    const inlineMatch = reason.match(/EXEC\s+sys\.sp_cdc_enable_table\s+@source_schema[^\n]+/i);
    if (inlineMatch?.[0]) {
      return {
        language: 'sql',
        code: `USE ${quoteSqlServerBracket(dbName)};\n${inlineMatch[0].trim()};`,
      };
    }
    const [schema, table] = parseSchemaAndTable(rawTable, 'dbo');
    return {
      language: 'sql',
      code: [
        `USE ${quoteSqlServerBracket(dbName)};`,
        `EXEC sys.sp_cdc_enable_table @source_schema = N'${escapeSqlSingleQuote(schema)}', @source_name = N'${escapeSqlSingleQuote(table)}', @role_name = NULL;`,
      ].join('\n'),
    };
  }
  if (/(cdc\.change_tables|sql server cdc probe was not authorized)/i.test(reason)) {
    return {
      language: 'sql',
      code: [
        `USE ${quoteSqlServerBracket(dbName)};`,
        'GRANT SELECT, EXECUTE ON SCHEMA::cdc TO [your_user];',
      ].join('\n'),
    };
  }
  return null;
};

const buildMongoCdcFixSnippet = (reason: string): DataSyncCdcFixSnippet | null => {
  const lower = reason.toLowerCase();
  if (
    /(standalone servers|replica set or sharded cluster)/i.test(reason) ||
    (lower.includes('mongodb') && lower.includes('replica'))
  ) {
    return {
      language: 'sql',
      code: '// Start mongod with --replSet rs0, then run in mongosh:\nrs.initiate();',
    };
  }
  return null;
};

export const buildDataSyncCdcFixSnippet = (
  rawReason: string,
  sourceType: string,
  options?: { database?: string; table?: string },
): DataSyncCdcFixSnippet | null => {
  const reason = String(rawReason || '').trim();
  if (!reason) return null;
  const dbName = String(options?.database || '').trim() || 'your_database';
  const rawTable = String(options?.table || '').trim();
  return (
    buildMySqlCdcFixSnippet(reason) ||
    buildPostgresCdcFixSnippet(reason, sourceType, rawTable) ||
    buildSqlServerCdcFixSnippet(reason, dbName, rawTable) ||
    buildMongoCdcFixSnippet(reason)
  );
};
