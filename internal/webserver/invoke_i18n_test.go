package webserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"GoNavi-Wails/shared/i18n"
)

func TestHandleInvokeBindsRequestLanguageToContext(t *testing.T) {
	receiver := &contextWebserverTestReceiver{}
	server := &Server{
		invoker: &methodInvoker{
			targets: map[string]reflect.Value{"app": reflect.ValueOf(receiver)},
			contextHandlers: map[string]map[string]reflect.Value{
				"app": {
					"Echo": reflect.ValueOf(func(ctx context.Context, _ string) string {
						lang, ok := i18n.LanguageFromContext(ctx)
						if !ok {
							return ""
						}
						return string(lang)
					}),
				},
			},
		},
	}

	cases := []struct {
		name       string
		target     string
		cookie     string
		acceptLang string
		want       string
	}{
		{name: "query overrides cookie", target: "?lang=ja-JP", cookie: "de-DE", acceptLang: "zh-CN", want: "ja-JP"},
		{name: "cookie overrides accept-language", cookie: "zh-CN", acceptLang: "de-DE", want: "zh-CN"},
		{name: "accept-language fallback", acceptLang: "de-DE,de;q=0.9", want: "de-DE"},
		{name: "absent leaves context unbound", want: ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(
				http.MethodPost,
				internalRoutePrefix+"/api/invoke"+tc.target,
				strings.NewReader(`{"namespace":"app","method":"Echo","args":["x"]}`),
			)
			if tc.cookie != "" {
				req.AddCookie(&http.Cookie{Name: webAuthLanguageCookieName, Value: tc.cookie})
			}
			if tc.acceptLang != "" {
				req.Header.Set("Accept-Language", tc.acceptLang)
			}
			rec := httptest.NewRecorder()
			server.handleInvoke(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
			}
			var resp invokeResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if got, _ := resp.Result.(string); got != tc.want {
				t.Fatalf("bound language = %q, want %q", got, tc.want)
			}
		})
	}
}
