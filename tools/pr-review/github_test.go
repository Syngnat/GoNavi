package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGitHubClientListsFilesAndUpdatesExistingComment(t *testing.T) {
	var reviewed bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			t.Fatal("missing token")
		}
		switch {
		case r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/pulls/12/files"):
			_ = json.NewEncoder(w).Encode([]FileChange{{
				Filename: "internal/app/app.go", Status: "modified", Additions: 1, Deletions: 0,
			}})
		case r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/issues/12/comments"):
			_ = json.NewEncoder(w).Encode([]issueComment{{ID: 9, Body: reviewMarker + "\nold"}})
		case r.Method == http.MethodPatch && r.URL.Path == "/repos/Syngnat/GoNavi/issues/comments/9":
			raw, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(raw), "新的评审") {
				t.Fatalf("update body = %s", raw)
			}
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPost && strings.Contains(r.URL.Path, "/pulls/12/reviews"):
			reviewed = true
			w.WriteHeader(http.StatusOK)
		default:
			t.Fatalf("unexpected %s %s", r.Method, r.URL.String())
		}
	}))
	defer server.Close()

	client := &githubClient{baseURL: server.URL, repo: "Syngnat/GoNavi", token: "token", client: server.Client()}
	files, err := client.listFiles(context.Background(), 12)
	if err != nil || len(files) != 1 || files[0].Filename != "internal/app/app.go" {
		t.Fatalf("files = %#v err=%v", files, err)
	}
	if err := client.upsertComment(context.Background(), 12, reviewMarker+"\n新的评审"); err != nil {
		t.Fatal(err)
	}
	if err := client.createReview(context.Background(), 12, "abc", []reviewComment{{Path: "a.go", Line: 2, Body: "问题"}}); err != nil {
		t.Fatal(err)
	}
	if !reviewed {
		t.Fatal("expected a pull request review")
	}
}

func TestPullRequestForSHAMatchesHeadAndIgnoresClosed(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/repos/Syngnat/GoNavi/pulls" || r.URL.Query().Get("state") != "open" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.String())
		}
		pulls := []openPullRequest{
			{Number: 7, Head: pullBranch{Sha: "aaa"}},
			{Number: 12, Head: pullBranch{Sha: "91E692F3DB471B588679C69BB25AC65F48756C0B"}},
		}
		_ = json.NewEncoder(w).Encode(pulls)
	}))
	defer server.Close()

	client := &githubClient{baseURL: server.URL, repo: "Syngnat/GoNavi", token: "token", client: server.Client()}
	number, err := client.pullRequestForSHA(context.Background(), "91e692f3db471b588679c69bb25ac65f48756c0b")
	if err != nil || number != 12 {
		t.Fatalf("number = %d err=%v", number, err)
	}
	if number, err := client.pullRequestForSHA(context.Background(), "bbb"); err != nil || number != 0 {
		t.Fatalf("unmatched = %d err=%v", number, err)
	}
}

func TestPullRequestHeadReturnsHeadSha(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/repos/Syngnat/GoNavi/pulls/12" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.String())
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"number": 12, "head": pullBranch{Sha: "abc"}})
	}))
	defer server.Close()

	client := &githubClient{baseURL: server.URL, repo: "Syngnat/GoNavi", token: "token", client: server.Client()}
	sha, err := client.pullRequestHead(context.Background(), 12)
	if err != nil || sha != "abc" {
		t.Fatalf("sha = %q err=%v", sha, err)
	}
}

func TestParseRepoAndPRNumber(t *testing.T) {
	repo, err := parseRepo("Syngnat/GoNavi")
	if err != nil || repo != "Syngnat/GoNavi" {
		t.Fatalf("repo = %q err=%v", repo, err)
	}
	if _, err := parseRepo("nope"); err == nil {
		t.Fatal("expected invalid repo")
	}
	if n, err := parsePRNumber("15"); err != nil || n != 15 {
		t.Fatalf("pr = %d err=%v", n, err)
	}
}
