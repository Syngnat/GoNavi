import { describe, expect, it } from 'vitest';
import {
  buildDatabaseErDiagramTab,
  buildDatabaseErDiagramTabId,
  canOpenDatabaseErDiagram,
} from './erDiagramTab';

describe('erDiagramTab', () => {
  it('builds deterministic tab identity per connection, database, and schema', () => {
    const first = buildDatabaseErDiagramTab({
      connectionId: 'conn-1',
      dbName: 'shop',
      schemaName: 'public',
    });
    const second = buildDatabaseErDiagramTab({
      connectionId: 'conn-1',
      dbName: 'shop',
      schemaName: 'public',
      initialTables: ['orders', 'users', 'orders'],
      requestKey: 'req-1',
    });

    expect(first.id).toBe(buildDatabaseErDiagramTabId({ connectionId: 'conn-1', dbName: 'shop', schemaName: 'public' }));
    expect(second.id).toBe(first.id);
    expect(second.type).toBe('er-diagram');
    expect(second.erDiagramInitialTables).toEqual(['orders', 'users']);
    expect(second.erDiagramRequestKey).toBe('req-1');
  });

  it('allows relational engines and hides entry for non-relational sources', () => {
    expect(canOpenDatabaseErDiagram({ config: { type: 'mysql' } as any })).toBe(true);
    expect(canOpenDatabaseErDiagram({ config: { type: 'postgres' } as any })).toBe(true);
    expect(canOpenDatabaseErDiagram({ config: { type: 'sqlite' } as any })).toBe(true);
    expect(canOpenDatabaseErDiagram({ config: { type: 'redis' } as any })).toBe(false);
    expect(canOpenDatabaseErDiagram({ config: { type: 'kafka' } as any })).toBe(false);
    expect(canOpenDatabaseErDiagram({ config: { type: 'nacos' } as any })).toBe(false);
    expect(canOpenDatabaseErDiagram({ config: { type: 'mongodb' } as any })).toBe(false);
    expect(canOpenDatabaseErDiagram(null)).toBe(false);
  });
});
