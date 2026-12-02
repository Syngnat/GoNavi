package db

import (
	"net/url"
	"strings"

	"GoNavi-Wails/internal/connection"
)

// kingbaseConfiguredSearchPath returns the explicit Kingbase search_path from
// connection params, falling back to the URI. Connection params win because
// they are also applied last when the DSN is assembled.
func kingbaseConfiguredSearchPath(config connection.ConnectionConfig) string {
	params := url.Values{}
	mergeConnectionParamValuesWithAllowlist(
		params,
		connectionParamsFromURI(config.URI, "kingbase", "postgres", "postgresql"),
		kingbaseConnectionParamNames,
	)
	mergeConnectionParamValuesWithAllowlist(
		params,
		connectionParamsFromText(config.ConnectionParams),
		kingbaseConnectionParamNames,
	)
	return strings.TrimSpace(params.Get("search_path"))
}
