//go:build wails3

package main

import (
	"strings"
	"testing"
)

func TestWin7MissingWebView2DialogText(t *testing.T) {
	t.Parallel()

	if !strings.HasSuffix(win7WebView2GuideURL, "/docs/windows7-support.md") {
		t.Fatalf("unexpected guide URL: %q", win7WebView2GuideURL)
	}

	cases := []struct {
		name      string
		chinese   bool
		wantTitle string
		wantTerms []string
	}{
		{
			name:      "chinese",
			chinese:   true,
			wantTitle: "WebView2 109",
			wantTerms: []string{
				"GoNavi-*-Windows-Amd64-Win7-Offline.zip",
				"109.0.1518.78",
				"WebView2Fixed",
				"微软官方直链",
			},
		},
		{
			name:      "english",
			chinese:   false,
			wantTitle: "WebView2 109",
			wantTerms: []string{
				"GoNavi-*-Windows-Amd64-Win7-Offline.zip",
				"109.0.1518.78",
				"WebView2Fixed",
				"official Microsoft download link",
			},
		},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			title, body := win7MissingWebView2DialogText(tc.chinese)
			if !strings.Contains(title, tc.wantTitle) {
				t.Fatalf("expected title %q to contain %q", title, tc.wantTitle)
			}
			for _, term := range tc.wantTerms {
				if !strings.Contains(body, term) {
					t.Fatalf("expected dialog body to contain %q, got:\n%s", term, body)
				}
			}
		})
	}
}
