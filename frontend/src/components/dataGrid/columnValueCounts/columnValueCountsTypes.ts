import type { DataGridColumnValueCount } from '../../../utils/dataGridClientFilter';

export type ColumnValueCountsSource = 'current' | 'database';

export interface DatabaseColumnValueCountsRequest {
  keyword?: string;
  forceRefresh?: boolean;
}

export interface DatabaseColumnValueCountsResult {
  items: DataGridColumnValueCount[];
  truncated: boolean;
  limit: number;
  totalDistinct: number | null;
  keyword: string;
  crossFiltered: boolean;
}

export interface DatabaseColumnValueCountsProvider {
  crossFiltered: boolean;
  crossFilterKey?: string;
  load: (
    options: DatabaseColumnValueCountsRequest,
    signal: AbortSignal,
  ) => Promise<DatabaseColumnValueCountsResult>;
}
