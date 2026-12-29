export interface RedisMonitorMetricPoint {
    timestamp: number;
    qps: number;
    memory: number;
    memoryRss: number;
    memoryPeak: number;
    maxMemory: number;
    clients: number;
    blockedClients: number;
    cpuSys: number;
    cpuUser: number;
    cpuSysPct: number;
    cpuUserPct: number;
    cpuTotalPct: number;
    hasCpuDelta: boolean;
    hitRate: number;
    keys: number;
    netInputKbps: number;
    netOutputKbps: number;
    evictedKeys: number;
    expiredKeys: number;
    evictedDelta: number;
    expiredDelta: number;
}

export interface RedisDbKeyspaceRow {
    db: string;
    dbIndex: number;
    keys: number;
    expires: number;
    avgTtlMs: number;
    sharePct: number;
    expireRatioPct: number;
}

export interface RedisKeyspaceSummary {
    rows: RedisDbKeyspaceRow[];
    totalKeys: number;
    totalExpires: number;
    activeDbCount: number;
    totalDbSlots: number;
}

export interface RedisSlowlogEntry {
    id: number;
    timestamp: number;
    durationUs: number;
    command: string;
    clientAddr: string;
    clientName: string;
}

export interface RedisCommandStatEntry {
    command: string;
    calls: number;
    usec: number;
    usecPerCall: number;
    sharePct: number;
}

export interface RedisClientEntry {
    id: string;
    addr: string;
    name: string;
    db: string;
    age: number;
    idle: number;
    flags: string;
    cmd: string;
    qbuf: number;
    omem: number;
    sub: number;
}

export type RedisInfoCategory =
    | 'all'
    | 'server'
    | 'clients'
    | 'memory'
    | 'persistence'
    | 'stats'
    | 'replication'
    | 'cpu'
    | 'cluster'
    | 'keyspace';

export interface RedisInfoItem {
    key: string;
    value: string;
    category: Exclude<RedisInfoCategory, 'all'>;
}

const toInt = (raw?: string): number => {
    const parsed = Number.parseInt(raw ?? '0', 10);
    return Number.isFinite(parsed) ? parsed : 0;
};

const toFloat = (raw?: string): number => {
    const parsed = Number.parseFloat(raw ?? '0');
    return Number.isFinite(parsed) ? parsed : 0;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

export const parseRedisKeyspaceDbs = (infoMap: Record<string, string>): RedisKeyspaceSummary => {
    const rawRows: Array<Omit<RedisDbKeyspaceRow, 'sharePct' | 'expireRatioPct'>> = [];
    let maxDbIndex = 15;

    for (const [key, rawValue] of Object.entries(infoMap)) {
        const dbMatch = /^db(\d+)$/.exec(key);
        if (!dbMatch || !rawValue) continue;
        const dbIndex = Number.parseInt(dbMatch[1], 10);
        if (!Number.isFinite(dbIndex)) continue;
        if (dbIndex > maxDbIndex) maxDbIndex = dbIndex;

        const keysMatch = /keys=(\d+)/.exec(rawValue);
        const expiresMatch = /expires=(\d+)/.exec(rawValue);
        const avgTtlMatch = /avg_ttl=(\d+)/.exec(rawValue);
        const keys = keysMatch ? toInt(keysMatch[1]) : 0;
        const expires = expiresMatch ? toInt(expiresMatch[1]) : 0;
        const avgTtlMs = avgTtlMatch ? toInt(avgTtlMatch[1]) : 0;
        rawRows.push({
            db: key,
            dbIndex,
            keys,
            expires,
            avgTtlMs,
        });
    }

    const totalKeys = rawRows.reduce((sum, item) => sum + item.keys, 0);
    const totalExpires = rawRows.reduce((sum, item) => sum + item.expires, 0);
    const rows: RedisDbKeyspaceRow[] = rawRows
        .sort((left, right) => right.keys - left.keys || left.dbIndex - right.dbIndex)
        .map((item) => ({
            ...item,
            sharePct: totalKeys > 0 ? round2((item.keys / totalKeys) * 100) : 0,
            expireRatioPct: item.keys > 0 ? round2((item.expires / item.keys) * 100) : 0,
        }));

    return {
        rows,
        totalKeys,
        totalExpires,
        activeDbCount: rows.filter((row) => row.keys > 0).length,
        totalDbSlots: maxDbIndex + 1,
    };
};

export const parseRedisMetricPoint = (
    infoMap: Record<string, string>,
    prevPoint: RedisMonitorMetricPoint | null,
    timestamp: number,
): RedisMonitorMetricPoint => {
    const qps = toInt(infoMap.instantaneous_ops_per_sec);
    const memBytes = toInt(infoMap.used_memory);
    const memRssBytes = toInt(infoMap.used_memory_rss);
    const memPeakBytes = toInt(infoMap.used_memory_peak);
    const maxMemBytes = toInt(infoMap.maxmemory);
    const clients = toInt(infoMap.connected_clients);
    const blockedClients = toInt(infoMap.blocked_clients);
    const cpuSys = round2(toFloat(infoMap.used_cpu_sys));
    const cpuUser = round2(toFloat(infoMap.used_cpu_user));
    const hits = toInt(infoMap.keyspace_hits);
    const misses = toInt(infoMap.keyspace_misses);
    const hitRate = hits + misses > 0 ? round2((hits / (hits + misses)) * 100) : 0;
    const netInputKbps = round2(toFloat(infoMap.instantaneous_input_kbps));
    const netOutputKbps = round2(toFloat(infoMap.instantaneous_output_kbps));
    const evictedKeys = toInt(infoMap.evicted_keys);
    const expiredKeys = toInt(infoMap.expired_keys);
    const keyspace = parseRedisKeyspaceDbs(infoMap);

    let cpuSysPct = 0;
    let cpuUserPct = 0;
    let hasCpuDelta = false;
    let evictedDelta = 0;
    let expiredDelta = 0;

    if (prevPoint) {
        const dtSec = (timestamp - prevPoint.timestamp) / 1000;
        if (dtSec > 0.1) {
            cpuSysPct = round2(Math.max(0, ((cpuSys - prevPoint.cpuSys) / dtSec) * 100));
            cpuUserPct = round2(Math.max(0, ((cpuUser - prevPoint.cpuUser) / dtSec) * 100));
            hasCpuDelta = true;
        }
        evictedDelta = Math.max(0, evictedKeys - prevPoint.evictedKeys);
        expiredDelta = Math.max(0, expiredKeys - prevPoint.expiredKeys);
    }

    return {
        timestamp,
        qps,
        memory: round2(memBytes / 1024 / 1024),
        memoryRss: round2(memRssBytes / 1024 / 1024),
        memoryPeak: round2(memPeakBytes / 1024 / 1024),
        maxMemory: round2(maxMemBytes / 1024 / 1024),
        clients,
        blockedClients,
        cpuSys,
        cpuUser,
        cpuSysPct,
        cpuUserPct,
        cpuTotalPct: round2(cpuSysPct + cpuUserPct),
        hasCpuDelta,
        hitRate,
        keys: keyspace.totalKeys,
        netInputKbps,
        netOutputKbps,
        evictedKeys,
        expiredKeys,
        evictedDelta,
        expiredDelta,
    };
};

export const parseRedisSlowlog = (raw: unknown): RedisSlowlogEntry[] => {
    if (!Array.isArray(raw)) return [];
    const entries: RedisSlowlogEntry[] = [];
    for (const row of raw) {
        if (!Array.isArray(row) || row.length < 4) continue;
        const id = Number(row[0] ?? 0);
        const timestamp = Number(row[1] ?? 0);
        const durationUs = Number(row[2] ?? 0);
        const rawArgs = row[3];
        const command = Array.isArray(rawArgs)
            ? rawArgs.map((item) => String(item ?? '')).join(' ')
            : String(rawArgs ?? '');
        const clientAddr = row.length >= 5 && row[4] != null ? String(row[4]) : '';
        const clientName = row.length >= 6 && row[5] != null ? String(row[5]) : '';
        entries.push({
            id: Number.isFinite(id) ? id : entries.length,
            timestamp: Number.isFinite(timestamp) ? timestamp : 0,
            durationUs: Number.isFinite(durationUs) ? durationUs : 0,
            command,
            clientAddr,
            clientName,
        });
    }
    return entries;
};

export const parseRedisCommandStats = (raw: unknown): RedisCommandStatEntry[] => {
    const text = typeof raw === 'string' ? raw : '';
    if (!text) return [];
    const parsed: Array<Omit<RedisCommandStatEntry, 'sharePct'>> = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || !line.startsWith('cmdstat_')) continue;
        const colonIdx = line.indexOf(':');
        if (colonIdx <= 8) continue;
        const command = line.slice(8, colonIdx).replace(/\|/g, ' ').toUpperCase();
        const metrics = line.slice(colonIdx + 1);
        const callsMatch = /calls=(\d+)/.exec(metrics);
        const usecMatch = /usec=(\d+)/.exec(metrics);
        const perCallMatch = /usec_per_call=([\d.]+)/.exec(metrics);
        const calls = callsMatch ? toInt(callsMatch[1]) : 0;
        const usec = usecMatch ? toInt(usecMatch[1]) : 0;
        const usecPerCall = perCallMatch ? round2(toFloat(perCallMatch[1])) : (calls > 0 ? round2(usec / calls) : 0);
        parsed.push({ command, calls, usec, usecPerCall });
    }
    const totalUsec = parsed.reduce((sum, item) => sum + item.usec, 0);
    return parsed
        .sort((left, right) => right.usec - left.usec || right.calls - left.calls)
        .map((item) => ({
            ...item,
            sharePct: totalUsec > 0 ? round2((item.usec / totalUsec) * 100) : 0,
        }));
};

export const parseRedisClientList = (raw: unknown): RedisClientEntry[] => {
    const text = typeof raw === 'string' ? raw : '';
    if (!text) return [];
    const entries: RedisClientEntry[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const kv: Record<string, string> = {};
        for (const token of line.split(' ')) {
            const eqIdx = token.indexOf('=');
            if (eqIdx <= 0) continue;
            kv[token.slice(0, eqIdx)] = token.slice(eqIdx + 1);
        }
        if (!kv.addr && !kv.id) continue;
        entries.push({
            id: kv.id || String(entries.length + 1),
            addr: kv.addr || '-',
            name: kv.name || '',
            db: kv.db || '0',
            age: toInt(kv.age),
            idle: toInt(kv.idle),
            flags: kv.flags || '-',
            cmd: kv.cmd || '-',
            qbuf: toInt(kv.qbuf),
            omem: toInt(kv.omem),
            sub: toInt(kv.sub) + toInt(kv.psub),
        });
    }
    return entries;
};

const SERVER_KEYS = new Set([
    'redis_version', 'redis_git_sha1', 'redis_git_dirty', 'redis_build_id', 'redis_mode',
    'os', 'arch_bits', 'monotonic_clock', 'multiplexing_api', 'atomicvar_api', 'gcc_version',
    'process_id', 'process_supervised', 'run_id', 'tcp_port', 'server_time_usec',
    'uptime_in_seconds', 'uptime_in_days', 'hz', 'configured_hz', 'lru_clock',
    'executable', 'config_file', 'io_threads_active',
]);

export const classifyRedisInfoKey = (key: string): Exclude<RedisInfoCategory, 'all'> => {
    if (/^db\d+$/.test(key) || key.startsWith('keyspace_') && key === 'keyspace') return 'keyspace';
    if (key.startsWith('used_cpu_')) return 'cpu';
    if (key.startsWith('cluster_')) return 'cluster';
    if (
        key.startsWith('rdb_')
        || key.startsWith('aof_')
        || key === 'loading'
        || key.startsWith('loading_')
        || key.startsWith('current_cow_')
        || key.startsWith('module_fork_')
    ) {
        return 'persistence';
    }
    if (
        key === 'role'
        || key.startsWith('connected_slaves')
        || key.startsWith('master_')
        || key.startsWith('slave')
        || key.startsWith('repl_')
        || key.startsWith('second_repl_')
        || key.startsWith('min_slaves_')
        || key.startsWith('min_replicas_')
    ) {
        return 'replication';
    }
    if (
        key.includes('memory')
        || key.startsWith('mem_')
        || key.startsWith('allocator_')
        || key.startsWith('active_defrag_')
        || key.startsWith('lazyfree_')
        || key === 'rss_overhead_ratio'
        || key === 'rss_overhead_bytes'
        || key === 'number_of_cached_scripts'
    ) {
        return 'memory';
    }
    if (
        key.includes('client')
        || key.startsWith('tracking_')
        || key === 'maxclients'
        || key === 'cluster_connections'
    ) {
        return 'clients';
    }
    if (SERVER_KEYS.has(key)) return 'server';
    return 'stats';
};

export const groupRedisInfoItems = (infoMap: Record<string, string>): RedisInfoItem[] => (
    Object.entries(infoMap)
        .filter(([key]) => key.trim() !== '')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => ({
            key,
            value,
            category: classifyRedisInfoKey(key),
        }))
);

export const formatBytes = (rawBytes: number | string | undefined): string => {
    const value = typeof rawBytes === 'string' ? Number.parseFloat(rawBytes || '0') : Number(rawBytes || 0);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`;
    if (value >= 1024) return `${(value / 1024).toFixed(2)} KB`;
    return `${Math.round(value)} B`;
};

export const formatCompactNumber = (rawValue: number | string | undefined): string => {
    const value = typeof rawValue === 'string' ? Number.parseFloat(rawValue || '0') : Number(rawValue || 0);
    if (!Number.isFinite(value)) return '0';
    if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
    if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
    return Math.round(value).toLocaleString();
};

export const formatUptime = (rawSeconds: number | string | undefined): string => {
    const total = typeof rawSeconds === 'string' ? toInt(rawSeconds) : Math.max(0, Math.floor(rawSeconds || 0));
    if (total < 60) return `${total}s`;
    if (total < 3600) return `${Math.floor(total / 60)}m ${total % 60}s`;
    if (total < 86400) return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
    return `${Math.floor(total / 86400)}d ${Math.floor((total % 86400) / 3600)}h`;
};

export const formatDurationUs = (rawUs: number | string | undefined): string => {
    const us = typeof rawUs === 'string' ? toFloat(rawUs) : Number(rawUs || 0);
    if (!Number.isFinite(us) || us <= 0) return '0 µs';
    if (us >= 1_000_000) return `${(us / 1_000_000).toFixed(2)} s`;
    if (us >= 1_000) return `${(us / 1_000).toFixed(2)} ms`;
    return `${Math.round(us)} µs`;
};

export const formatKbps = (kbps: number): string => {
    if (!Number.isFinite(kbps) || kbps <= 0) return '0 KB/s';
    if (kbps >= 1024) return `${(kbps / 1024).toFixed(2)} MB/s`;
    return `${kbps.toFixed(kbps >= 100 ? 0 : 1)} KB/s`;
};

export const splitFormattedValueUnit = (formatted: string): { value: string; unit: string } => {
    const trimmed = formatted.trim();
    const spaceIdx = trimmed.indexOf(' ');
    if (spaceIdx <= 0) return { value: trimmed, unit: '' };
    return {
        value: trimmed.slice(0, spaceIdx),
        unit: trimmed.slice(spaceIdx + 1),
    };
};

/**
 * Produces rock-solid evenly spaced timestamp ticks across [min, max] (0%, 25%, 50%, 75%, 100%)
 * so real-time polling charts never horizontally wiggle their X-axis labels on each sample.
 */
export const computeFixedTimeTicks = (
    points: ReadonlyArray<{ timestamp: number }>,
    maxTicks = 5,
): number[] => {
    if (points.length === 0) return [];
    const min = points[0].timestamp;
    const max = points[points.length - 1].timestamp;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min || maxTicks <= 1) {
        return [min];
    }
    const spanSeconds = Math.floor((max - min) / 1000);
    const count = Math.min(maxTicks, Math.max(2, spanSeconds + 1));
    const ticks: number[] = [];
    for (let i = 0; i < count; i += 1) {
        ticks.push(Math.round(min + ((max - min) * i) / (count - 1)));
    }
    return ticks;
};

export const formatAvgTtl = (avgTtlMs: number): string => {
    if (!Number.isFinite(avgTtlMs) || avgTtlMs <= 0) return '-';
    return formatUptime(Math.round(avgTtlMs / 1000));
};

export const formatEpochTime = (unixSeconds: number): string => {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '-';
    return new Date(unixSeconds * 1000).toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

export const buildRawInfoCopyText = (infoMap: Record<string, string>): string => (
    Object.entries(infoMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}:${value}`)
        .join('\n')
);
