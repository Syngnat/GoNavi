// Deterministic 2-letter monograms for database driver badges in the master list & inspector.
const DRIVER_MONOGRAM_OVERRIDES: Record<string, string> = {
  hive: 'HV',
  hiveserver2: 'HV',
  iotdb: 'IO',
  pulsar: 'PL',
  clickhouse: 'CH',
  cockroachdb: 'CR',
  dameng: 'DM',
  dm: 'DM',
  doris: 'DR',
  duckdb: 'DK',
  elasticsearch: 'ES',
  opensearch: 'OS',
  etcd: 'ET',
  firebird: 'FB',
  gbase: 'GB',
  gbase8a: 'GB',
  gbase8c: 'GB',
  gbase8s: 'GB',
  gaussdb: 'GS',
  goldendb: 'GD',
  highgo: 'HG',
  informix: 'IX',
  iris: 'IR',
  kafka: 'KF',
  kingbase: 'KB',
  mariadb: 'MR',
  milvus: 'MV',
  mongodb: 'MG',
  mysql: 'MY',
  neo4j: 'NJ',
  oceanbase: 'OB',
  'oceanbase-mysql': 'OB',
  'oceanbase-oracle': 'OB',
  opengauss: 'OG',
  oracle: 'OR',
  polardb: 'PD',
  postgres: 'PG',
  postgresql: 'PG',
  presto: 'PR',
  qdrant: 'QD',
  rabbitmq: 'RQ',
  redis: 'RD',
  shentong: 'ST',
  snowflake: 'SF',
  sqlite: 'SQ',
  sqlserver: 'MS',
  starrocks: 'SR',
  sybase: 'SB',
  tdengine: 'TD',
  tidb: 'TI',
  trino: 'TR',
  vastbase: 'VB',
  vertica: 'VT',
  yashandb: 'YS',
};

export const resolveDriverMonogram = (type: string, name?: string): string => {
  const normalizedType = String(type || '').trim().toLowerCase();
  if (normalizedType && DRIVER_MONOGRAM_OVERRIDES[normalizedType]) {
    return DRIVER_MONOGRAM_OVERRIDES[normalizedType];
  }
  const source = String(name || type || '').trim();
  if (!source) return 'DB';

  const cleaned = source.replace(/^apache\s+/i, '').trim();
  const words = cleaned.split(/[\s/._-]+/).filter(Boolean);
  if (words.length >= 2) {
    const first = words[0][0] || '';
    const second = words[1][0] || '';
    const pair = `${first}${second}`.toUpperCase();
    if (/^[A-Z0-9]{2}$/.test(pair)) return pair;
  }

  const capitals = cleaned.match(/[A-Z]/g);
  if (capitals && capitals.length >= 2) {
    return `${capitals[0]}${capitals[1]}`;
  }

  const letters = cleaned.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (letters.length >= 2) return letters.slice(0, 2);
  if (letters.length === 1) return `${letters}D`;
  return 'DB';
};
