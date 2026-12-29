import { describe, expect, it } from 'vitest';
import {
    classifyRedisInfoKey,
    computeFixedTimeTicks,
    formatAvgTtl,
    formatBytes,
    formatDurationUs,
    groupRedisInfoItems,
    parseRedisClientList,
    parseRedisCommandStats,
    parseRedisKeyspaceDbs,
    parseRedisMetricPoint,
    parseRedisSlowlog,
    splitFormattedValueUnit,
} from './redisMonitorParsers';

describe('redisMonitorParsers', () => {
    it('computes real-time CPU percentage delta, hit rate, network kbps, and eviction deltas', () => {
        const first = parseRedisMetricPoint({
            instantaneous_ops_per_sec: '28',
            used_memory: String(4 * 1024 * 1024),
            used_memory_rss: String(16 * 1024 * 1024),
            used_memory_peak: String(8 * 1024 * 1024),
            connected_clients: '12',
            blocked_clients: '1',
            used_cpu_user: '100.00',
            used_cpu_sys: '50.00',
            keyspace_hits: '950',
            keyspace_misses: '50',
            instantaneous_input_kbps: '12.5',
            instantaneous_output_kbps: '88.2',
            evicted_keys: '3',
            expired_keys: '100',
            db0: 'keys=40,expires=10,avg_ttl=60000',
            db11: 'keys=203,expires=20,avg_ttl=120000',
        }, null, 1_000_000);

        expect(first.hasCpuDelta).toBe(false);
        expect(first.cpuTotalPct).toBe(0);
        expect(first.hitRate).toBe(95);
        expect(first.keys).toBe(243);
        expect(first.netInputKbps).toBe(12.5);
        expect(first.netOutputKbps).toBe(88.2);

        const second = parseRedisMetricPoint({
            instantaneous_ops_per_sec: '42',
            used_memory: String(5 * 1024 * 1024),
            used_memory_rss: String(18 * 1024 * 1024),
            connected_clients: '14',
            used_cpu_user: '100.30',
            used_cpu_sys: '50.10',
            keyspace_hits: '960',
            keyspace_misses: '40',
            instantaneous_input_kbps: '20.0',
            instantaneous_output_kbps: '104.5',
            evicted_keys: '5',
            expired_keys: '115',
            db0: 'keys=40,expires=10,avg_ttl=60000',
            db11: 'keys=210,expires=20,avg_ttl=120000',
        }, first, 1_002_000);

        expect(second.hasCpuDelta).toBe(true);
        expect(second.cpuUserPct).toBe(15);
        expect(second.cpuSysPct).toBe(5);
        expect(second.cpuTotalPct).toBe(20);
        expect(second.evictedDelta).toBe(2);
        expect(second.expiredDelta).toBe(15);
        expect(second.keys).toBe(250);
    });

    it('parses per-DB keyspace breakdown sorted by key count with share and expire ratios', () => {
        const summary = parseRedisKeyspaceDbs({
            db0: 'keys=50,expires=25,avg_ttl=30000',
            db11: 'keys=150,expires=30,avg_ttl=90000',
            db2: 'keys=0,expires=0,avg_ttl=0',
        });

        expect(summary.totalKeys).toBe(200);
        expect(summary.totalExpires).toBe(55);
        expect(summary.activeDbCount).toBe(2);
        expect(summary.totalDbSlots).toBe(16);
        expect(summary.rows.map((r) => r.db)).toEqual(['db11', 'db0', 'db2']);
        expect(summary.rows[0].sharePct).toBe(75);
        expect(summary.rows[0].expireRatioPct).toBe(20);
        expect(summary.rows[1].sharePct).toBe(25);
        expect(summary.rows[1].expireRatioPct).toBe(50);
    });

    it('parses SLOWLOG GET, INFO COMMANDSTATS, and CLIENT LIST payloads accurately', () => {
        const slowlog = parseRedisSlowlog([
            [12, 1735450000, 15200, ['HGETALL', 'Dialog:L66666'], '10.0.0.8:52110', 'worker-1'],
            [11, 1735449990, 820, ['GET', 'app:key']],
        ]);
        expect(slowlog).toHaveLength(2);
        expect(slowlog[0]).toEqual({
            id: 12,
            timestamp: 1735450000,
            durationUs: 15200,
            command: 'HGETALL Dialog:L66666',
            clientAddr: '10.0.0.8:52110',
            clientName: 'worker-1',
        });
        expect(slowlog[1].clientAddr).toBe('');

        const stats = parseRedisCommandStats([
            '# Commandstats',
            'cmdstat_get:calls=100,usec=500,usec_per_call=5.00',
            'cmdstat_client|list:calls=10,usec=1500,usec_per_call=150.00',
        ].join('\r\n'));
        expect(stats).toHaveLength(2);
        expect(stats[0]).toMatchObject({ command: 'CLIENT LIST', calls: 10, usec: 1500, sharePct: 75 });
        expect(stats[1]).toMatchObject({ command: 'GET', calls: 100, usec: 500, sharePct: 25 });

        const clients = parseRedisClientList([
            'id=9 addr=127.0.0.1:51234 fd=8 name=api-gw age=320 idle=2 flags=N db=11 sub=1 psub=0 qbuf=26 omem=1024 cmd=hgetall',
            'id=10 addr=127.0.0.1:51235 fd=9 name= age=10 idle=0 flags=N db=0 sub=0 psub=0 qbuf=0 omem=0 cmd=info',
        ].join('\n'));
        expect(clients).toHaveLength(2);
        expect(clients[0]).toMatchObject({
            id: '9',
            addr: '127.0.0.1:51234',
            name: 'api-gw',
            db: '11',
            age: 320,
            idle: 2,
            qbuf: 26,
            omem: 1024,
            sub: 1,
            cmd: 'hgetall',
        });
    });

    it('classifies INFO fields into categories and formats units cleanly', () => {
        expect(classifyRedisInfoKey('redis_version')).toBe('server');
        expect(classifyRedisInfoKey('used_memory_rss')).toBe('memory');
        expect(classifyRedisInfoKey('rdb_last_bgsave_status')).toBe('persistence');
        expect(classifyRedisInfoKey('connected_slaves')).toBe('replication');
        expect(classifyRedisInfoKey('used_cpu_user')).toBe('cpu');
        expect(classifyRedisInfoKey('cluster_enabled')).toBe('cluster');
        expect(classifyRedisInfoKey('db11')).toBe('keyspace');
        expect(classifyRedisInfoKey('connected_clients')).toBe('clients');
        expect(classifyRedisInfoKey('evicted_keys')).toBe('stats');

        const items = groupRedisInfoItems({ used_memory: '1024', redis_version: '7.2.4' });
        expect(items.map((item) => `${item.key}:${item.category}`)).toEqual([
            'redis_version:server',
            'used_memory:memory',
        ]);

        expect(formatBytes(1536)).toBe('1.50 KB');
        expect(formatDurationUs(15200)).toBe('15.20 ms');
        expect(formatAvgTtl(90000)).toBe('1m 30s');
        expect(splitFormattedValueUnit('4.96 MB')).toEqual({ value: '4.96', unit: 'MB' });

        // Fixed evenly spaced X-axis ticks prevent horizontal label jitter during live polling.
        const fixed = computeFixedTimeTicks([
            { timestamp: 1_000_000 },
            { timestamp: 1_020_000 },
            { timestamp: 1_040_000 },
        ], 5);
        expect(fixed).toEqual([1_000_000, 1_010_000, 1_020_000, 1_030_000, 1_040_000]);
    });
});
