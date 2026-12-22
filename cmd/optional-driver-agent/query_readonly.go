package main

import (
	"context"

	"GoNavi-Wails/internal/db"
)

const agentMethodQueryReadOnly = "query_read_only"

func handleReadOnlyQueryRequest(parent context.Context, runtimeState *agentRuntime, req agentRequest, resp agentResponse) agentResponse {
	if req.SessionID != "" {
		return fail(resp, "read-only query does not support sessions")
	}
	ctx, cancel, budget := agentQueryRequestContext(parent, req.TimeoutMs, req.RowBudget)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return fail(resp, err.Error())
	}
	var (
		data   []map[string]interface{}
		fields []string
		err    error
	)
	if len(req.Args) > 0 {
		querier, ok := runtimeState.inst.(db.ReadOnlyQueryArgsContexter)
		if !ok {
			return fail(resp, "driver does not support database-enforced parameterized read-only queries")
		}
		data, fields, err = querier.QueryReadOnlyContextWithArgs(ctx, req.Query, req.Args)
	} else {
		querier, ok := runtimeState.inst.(db.ReadOnlyQueryContexter)
		if !ok {
			return fail(resp, "driver does not support database-enforced read-only queries")
		}
		data, fields, err = querier.QueryReadOnlyContext(ctx, req.Query)
	}
	if err != nil {
		return fail(resp, err.Error())
	}
	if err := ctx.Err(); err != nil {
		return fail(resp, err.Error())
	}
	resp.Data, resp.Fields = data, fields
	applyAgentBudgetResponse(&resp, budget)
	return resp
}
