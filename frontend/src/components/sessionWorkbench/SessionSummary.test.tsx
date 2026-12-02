import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const summaryState = vi.hoisted(() => ({
  lastParams: null as Record<string, unknown> | null,
}));

vi.mock('../../i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (key === 'session_workbench.summary') {
        summaryState.lastParams = params ?? null;
      }
      return `${key}:${JSON.stringify(params ?? {})}`;
    },
  }),
}));

vi.mock('antd', () => ({
  Typography: {
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  },
}));

import SessionSummary from './SessionSummary';

describe('SessionSummary', () => {
  it('excludes internal system sessions and statementless rows from the active count', () => {
    summaryState.lastParams = null;

    act(() => {
      create(
        <SessionSummary
          sessions={[
            {
              key: 'polardb-sys',
              sessionId: '3260114',
              state: 'Connect',
              user: 'system user',
              durationMs: 62989200000,
            },
            {
              key: 'empty-active',
              sessionId: '949',
              state: 'active',
              user: 'omm',
            },
            {
              key: 'idle',
              sessionId: '2',
              state: 'Sleep',
              statement: '',
              databaseOrTenant: 'shop',
              user: 'analyst',
            },
            {
              key: 'real-query',
              sessionId: '1',
              state: 'Query',
              statement: 'SELECT 1',
              databaseOrTenant: 'shop',
              user: 'analyst',
            },
          ]}
        />,
      );
    });

    expect(summaryState.lastParams).toEqual({ total: 4, active: 1 });
  });
});
