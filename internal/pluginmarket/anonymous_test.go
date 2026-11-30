package pluginmarket

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAnonymousRatingUsesStablePerSourceInstallationIdentity(t *testing.T) {
	var seen []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut || r.URL.Path != "/api/v1/plugins/publisher.plugin/rating/anonymous" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		installationID := r.Header.Get(anonymousInstallationHeader)
		seen = append(seen, installationID)
		if !validAnonymousID(installationID) {
			t.Errorf("invalid installation header: %q", installationID)
		}
		var body struct {
			Stars   int    `json:"stars"`
			Body    string `json:"body"`
			Version string `json:"version"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Stars != 5 || body.Body != "works" || body.Version != "1.0.0" {
			t.Errorf("body=%+v err=%v", body, err)
		}
		writeTestJSON(t, w, http.StatusOK, Rating{
			UserID: "anon:reader", PluginID: "publisher.plugin", Stars: body.Stars,
			Body: body.Body, Version: body.Version, Anonymous: true, UpdatedAt: time.Now().UTC(),
		})
	}))
	defer server.Close()

	service := newTestService(t, server.URL, false)
	rating, err := service.RateAnonymous(t.Context(), "publisher.plugin", 5, "works", "1.0.0")
	if err != nil || !rating.Anonymous {
		t.Fatalf("rating=%+v err=%v", rating, err)
	}
	firstID := seen[0]
	restarted, err := NewService(Options{Root: service.root, HostVersion: "1.2.3"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = restarted.Configure(t.Context(), server.URL); err != nil {
		t.Fatal(err)
	}
	if _, err = restarted.RateAnonymous(t.Context(), "publisher.plugin", 5, "works", "1.0.0"); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || seen[1] != firstID {
		t.Fatalf("anonymous identity changed after restart: %v", seen)
	}

	otherSourceID, err := service.ensureAnonymousID(strings.Repeat("a", 64))
	if err != nil {
		t.Fatal(err)
	}
	if otherSourceID == firstID || !validAnonymousID(otherSourceID) {
		t.Fatalf("source identity was reused: %q %q", firstID, otherSourceID)
	}
}

func TestAnonymousRatingValidatesBeforeSending(t *testing.T) {
	service := newTestService(t, "https://market.example", false)
	for _, test := range []struct {
		name  string
		stars int
		body  string
	}{
		{name: "zero stars", stars: 0},
		{name: "too many stars", stars: 6},
		{name: "oversized body", stars: 4, body: strings.Repeat("x", 4001)},
		{name: "nul body", stars: 4, body: "bad\x00body"},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := service.RateAnonymous(t.Context(), "publisher.plugin", test.stars, test.body, "")
			assertErrorIs(t, err, ErrInvalidRequest)
		})
	}
}
