import { describe, expect, it } from 'vitest';
import { resolveDriverMonogram } from './driverMonogram';

describe('resolveDriverMonogram', () => {
  it('returns curated 2-letter monograms for known database drivers', () => {
    expect(resolveDriverMonogram('hive', 'Apache Hive / HiveServer2')).toBe('HV');
    expect(resolveDriverMonogram('iotdb', 'Apache IoTDB')).toBe('IO');
    expect(resolveDriverMonogram('clickhouse', 'ClickHouse')).toBe('CH');
    expect(resolveDriverMonogram('dameng', 'Dameng')).toBe('DM');
    expect(resolveDriverMonogram('doris', 'Doris')).toBe('DR');
    expect(resolveDriverMonogram('duckdb', 'DuckDB')).toBe('DK');
    expect(resolveDriverMonogram('elasticsearch', 'Elasticsearch')).toBe('ES');
    expect(resolveDriverMonogram('etcd', 'etcd')).toBe('ET');
    expect(resolveDriverMonogram('firebird', 'Firebird')).toBe('FB');
  });

  it('derives deterministic 2-letter fallback monograms for custom or plugin drivers', () => {
    expect(resolveDriverMonogram('custom-a', 'Apache Pinot')).toBe('PI');
    expect(resolveDriverMonogram('custom-b', 'Data Hub')).toBe('DH');
    expect(resolveDriverMonogram('custom-c', 'QuestDB')).toBe('QD');
    expect(resolveDriverMonogram('', '')).toBe('DB');
  });
});
