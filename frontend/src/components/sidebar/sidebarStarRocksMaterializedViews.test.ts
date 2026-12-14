import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../wailsjs/go/app/App", () => ({
  DBQuery: vi.fn(),
}));

import { DBQuery } from "../../../wailsjs/go/app/App";
import { loadStarRocksMaterializedViews } from "./sidebarMetadataLoaders";
import { buildCompletionMaterializedViewsMetadataQuerySpecs } from "../queryEditor/queryEditorCompletionMetadata";
import { collectQueryEditorMaterializedViewMetadata } from "../queryEditor/metadata/queryEditorMetadataRowCollectors";
import {
  buildQueryEditorViewDefinitionQueries,
  extractQueryEditorViewDefinition,
} from "../queryEditor/queryEditorObjectDefinitionQueries";
import { buildDisplayDefinitionSql, buildEditableDefinitionSql } from "../definitionViewer/definitionViewerSql";

const mockedDBQuery = vi.mocked(DBQuery) as any;

beforeEach(() => {
  mockedDBQuery.mockReset();
});

describe("StarRocks 3.5 materialized views discovery and definition", () => {
  it("loads materialized views from information_schema.materialized_views when information_schema.tables uses TABLE_TYPE='VIEW'", async () => {
    const executedSql: string[] = [];
    mockedDBQuery.mockImplementation(async (_config: unknown, _dbName: string, sql: string) => {
      executedSql.push(sql);
      if (sql.toLowerCase().includes("information_schema.materialized_views")) {
        return {
          success: true,
          message: "",
          data: [
            { schema_name: "analytics", object_name: "mv_daily_orders" },
            { schema_name: "analytics", object_name: "mv_user_retention" },
          ],
        };
      }
      // StarRocks 3.5 maps materialized views to TABLE_TYPE='VIEW' in information_schema.tables,
      // so the legacy LIKE '%MATERIALIZED%' query succeeds with zero rows.
      if (sql.includes("UPPER(TABLE_TYPE) LIKE '%MATERIALIZED%'")) {
        return { success: true, message: "", data: [] };
      }
      return { success: true, message: "", data: [] };
    });

    const result = await loadStarRocksMaterializedViews({ config: { type: "starrocks" } }, "analytics");

    expect(result.supported).toBe(true);
    expect(result.views).toEqual([
      { schemaName: "analytics", viewName: "analytics.mv_daily_orders" },
      { schemaName: "analytics", viewName: "analytics.mv_user_retention" },
    ]);
    expect(executedSql[0]?.toLowerCase()).toContain("information_schema.materialized_views");
  });

  it("falls back to SHOW MATERIALIZED VIEWS and reads database_name and name columns", async () => {
    mockedDBQuery.mockImplementation(async (_config: unknown, _dbName: string, sql: string) => {
      if (sql.toLowerCase().includes("information_schema.materialized_views")) {
        return { success: false, message: "access denied", data: [] };
      }
      if (sql.includes("SHOW MATERIALIZED VIEWS FROM `analytics`")) {
        return {
          success: true,
          message: "",
          data: [
            {
              id: "10042",
              database_name: "analytics",
              name: "mv_hourly_revenue",
              refresh_type: "ASYNC",
              is_active: "true",
            },
          ],
        };
      }
      return { success: true, message: "", data: [] };
    });

    const result = await loadStarRocksMaterializedViews({ config: { type: "starrocks" } }, "analytics");

    expect(result.supported).toBe(true);
    expect(result.views).toEqual([
      { schemaName: "analytics", viewName: "analytics.mv_hourly_revenue" },
    ]);
  });

  it("queries information_schema.materialized_views first in QueryEditor completion and reads database_name", () => {
    const specs = buildCompletionMaterializedViewsMetadataQuerySpecs("starrocks", "analytics");
    expect(specs[0]?.sql.toLowerCase()).toContain("information_schema.materialized_views");

    const collected: any[] = [];
    collectQueryEditorMaterializedViewMetadata({
      materializedViewResults: [{
        rows: [{ id: "10042", database_name: "analytics", name: "mv_hourly_revenue" }],
      }],
      metadataDialect: "starrocks",
      dbName: "analytics",
      seenMaterializedViews: new Set<string>(),
      allMaterializedViews: collected,
    });
    expect(collected).toEqual([
      { dbName: "analytics", viewName: "analytics.mv_hourly_revenue", schemaName: "analytics" },
    ]);
  });

  it("includes information_schema.materialized_views fallback and extracts Create Materialized View DDL", () => {
    const queries = buildQueryEditorViewDefinitionQueries(
      "starrocks",
      "analytics.mv_daily_orders",
      "analytics",
      "analytics",
      "materialized",
    );
    expect(queries[0]).toBe("SHOW CREATE MATERIALIZED VIEW `analytics`.`mv_daily_orders`");
    expect(queries.some((sql) => sql.toLowerCase().includes("information_schema.materialized_views"))).toBe(true);

    const extractedFromShow = extractQueryEditorViewDefinition("starrocks", [
      {
        "Materialized View": "mv_daily_orders",
        "Create Materialized View": "CREATE MATERIALIZED VIEW `mv_daily_orders` REFRESH ASYNC AS SELECT 1",
      },
    ]);
    expect(extractedFromShow).toBe("CREATE MATERIALIZED VIEW `mv_daily_orders` REFRESH ASYNC AS SELECT 1;");

    const extractedFromInfoSchema = extractQueryEditorViewDefinition("starrocks", [
      { MATERIALIZED_VIEW_DEFINITION: "SELECT id, SUM(amount) FROM orders GROUP BY id" },
    ]);
    expect(extractedFromInfoSchema).toBe("SELECT id, SUM(amount) FROM orders GROUP BY id");

    const mvTab = { id: "mv-1", title: "mv_daily_orders", type: "view-def", viewKind: "materialized" } as any;
    expect(buildDisplayDefinitionSql(mvTab, extractedFromInfoSchema, "analytics.mv_daily_orders")).toBe(
      "CREATE MATERIALIZED VIEW analytics.mv_daily_orders AS\nSELECT id, SUM(amount) FROM orders GROUP BY id;",
    );
    expect(buildEditableDefinitionSql(mvTab, extractedFromInfoSchema, "analytics.mv_daily_orders", {
      commentTitle: "Edit",
      compatibilityHint: "Hint",
      emptyDefinitionHint: "Empty",
    })).toContain("CREATE MATERIALIZED VIEW analytics.mv_daily_orders AS\nSELECT id, SUM(amount) FROM orders GROUP BY id;");
  });
});
