package pluginmarket

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const anonymousInstallationHeader = "X-GoNavi-Installation"
const anonymousIDBytes = 32

// validAnonymousID accepts the 43-character unpadded base64url value generated
// for one marketplace source.
func validAnonymousID(value string) bool {
	if len(value) != 43 || strings.IndexFunc(value, func(r rune) bool { return r == ' ' || r == '\t' || r == '\n' || r == '\r' }) >= 0 {
		return false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	return err == nil && len(decoded) == anonymousIDBytes
}

func newAnonymousID() (string, error) {
	value := make([]byte, anonymousIDBytes)
	if _, err := rand.Read(value); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(value), nil
}

func anonymousIDForKey(key, source string) (string, bool) {
	decoded, err := base64.RawURLEncoding.DecodeString(key)
	if err != nil || len(decoded) != anonymousIDBytes {
		return "", false
	}
	mac := hmac.New(sha256.New, decoded)
	_, _ = mac.Write([]byte("gonavi-market-review:" + source))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), true
}

func (s *Service) anonymousInstallationID(source sourceSnapshot) (string, error) {
	if err := s.checkSource(source); err != nil {
		return "", err
	}
	if s.owner != nil {
		return s.owner.ensureAnonymousID(source.id)
	}
	return s.ensureAnonymousID(source.id)
}

func (s *Service) ensureAnonymousID(source string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if derived, ok := anonymousIDForKey(s.state.AnonymousKey, source); ok {
		return derived, nil
	}
	key, err := newAnonymousID()
	if err != nil {
		return "", err
	}
	next := s.state
	next.AnonymousKey = key
	if err = atomicJSON(filepath.Join(s.root, "settings.json"), next, maxStateBytes); err != nil {
		return "", err
	}
	s.state = next
	derived, _ := anonymousIDForKey(key, source)
	return derived, nil
}

// RateAnonymous stores one anonymous review for this installation and plugin.
// Re-submitting updates the existing review instead of creating duplicates.
func (s *Service) RateAnonymous(ctx context.Context, id string, stars int, body, version string) (Rating, error) {
	if !validID(id) || stars < 1 || stars > 5 || len(body) > 4000 || !utf8.ValidString(body) ||
		strings.ContainsRune(body, 0) || (version != "" && !validVersion(version)) {
		return Rating{}, ErrInvalidRequest
	}
	source, err := s.snapshot()
	if err != nil {
		return Rating{}, err
	}
	installationID, err := s.anonymousInstallationID(source)
	if err != nil {
		return Rating{}, err
	}
	payload := struct {
		Stars   int    `json:"stars"`
		Body    string `json:"body"`
		Version string `json:"version"`
	}{Stars: stars, Body: body, Version: version}
	var rating Rating
	err = s.requestJSONHeaders(ctx, source, http.MethodPut, "/plugins/"+id+"/rating/anonymous", nil, payload, &rating,
		map[string]string{anonymousInstallationHeader: installationID})
	if err != nil {
		return Rating{}, err
	}
	if rating.PluginID != id || !rating.Anonymous || !validRating(rating, id) {
		return Rating{}, ErrInvalidResponse
	}
	if err = s.checkSource(source); err != nil {
		return Rating{}, err
	}
	return rating, nil
}
