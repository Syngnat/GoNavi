package cloudbackup

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
)

func TestWebDAVRemoteUsesPathSegmentsAndBasicAuth(t *testing.T) {
	var gotPath, gotUser, gotPassword string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.EscapedPath()
		gotUser, gotPassword, _ = r.BasicAuth()
		body, _ := io.ReadAll(r.Body)
		if r.Method == http.MethodPut && string(body) != "payload" {
			t.Fatalf("unexpected PUT body: %q", body)
		}
		w.Header().Set("ETag", `"etag"`)
		w.Header().Set("Last-Modified", "Tue, 28 Jul 2026 12:00:00 GMT")
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL, ObjectKey: "gonavi/backup.gonavi"}, Credentials{Username: "user", Password: "pass"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	metadata, err := remote.Put(context.Background(), []byte("payload"))
	if err != nil {
		t.Fatalf("Put returned error: %v", err)
	}
	if metadata.ETag != "etag" || metadata.LastModified == "" || gotPath != "/gonavi/backup.gonavi" || gotUser != "user" || gotPassword != "pass" {
		t.Fatalf("unexpected request path/auth/metadata: path=%q user=%q password=%q metadata=%#v", gotPath, gotUser, gotPassword, metadata)
	}
}

func TestWebDAVRemoteCreatesMissingCollectionsBeforeRetryingPut(t *testing.T) {
	collectionExists := false
	var requests []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.EscapedPath())
		switch {
		case r.Method == http.MethodPut && !collectionExists:
			w.WriteHeader(http.StatusConflict)
		case r.Method == "MKCOL" && r.URL.EscapedPath() == "/dav/gonavi/":
			collectionExists = true
			w.WriteHeader(http.StatusCreated)
		case r.Method == http.MethodPut && collectionExists:
			body, _ := io.ReadAll(r.Body)
			if string(body) != "payload" {
				t.Fatalf("unexpected PUT body: %q", body)
			}
			w.WriteHeader(http.StatusCreated)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "gonavi/backup.gonavi"}, Credentials{Username: "user", Password: "pass"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	if _, err := remote.Put(context.Background(), []byte("payload")); err != nil {
		t.Fatalf("Put returned error: %v", err)
	}
	want := []string{"PUT /dav/gonavi/backup.gonavi", "MKCOL /dav/gonavi/", "PUT /dav/gonavi/backup.gonavi"}
	if !slices.Equal(requests, want) {
		t.Fatalf("unexpected WebDAV request sequence: got %v want %v", requests, want)
	}
}

func TestWebDAVRemoteMKCOLFallsBackWithoutTrailingSlashAndAcceptsExistingDirViaPropfind(t *testing.T) {
	var requests []string
	created := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.EscapedPath())
		switch {
		case r.Method == http.MethodPut && !created:
			w.WriteHeader(http.StatusConflict)
		case r.Method == "MKCOL" && r.URL.EscapedPath() == "/dav/parent/":
			w.WriteHeader(http.StatusForbidden)
		case r.Method == "PROPFIND" && r.URL.EscapedPath() == "/dav/parent/":
			w.WriteHeader(http.StatusMultiStatus)
		case r.Method == "MKCOL" && r.URL.EscapedPath() == "/dav/parent/sub/":
			w.WriteHeader(http.StatusBadRequest)
		case r.Method == "MKCOL" && r.URL.EscapedPath() == "/dav/parent/sub":
			created = true
			w.WriteHeader(http.StatusCreated)
		case r.Method == http.MethodPut && created:
			w.WriteHeader(http.StatusCreated)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "parent/sub/backup.gonavi"}, Credentials{Username: "user", Password: "pass"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	if _, err := remote.Put(context.Background(), []byte("payload")); err != nil {
		t.Fatalf("Put returned error: %v (requests=%v)", err, requests)
	}
}

func TestWebDAVRemotePreservesMethodAndAuthAcrossSameOriginRedirect(t *testing.T) {
	var gotAuthUser string
	var gotBody string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/old/backup.gonavi" {
			w.Header().Set("Location", "/new/backup.gonavi")
			w.WriteHeader(http.StatusMovedPermanently)
			return
		}
		if r.Method != http.MethodPut {
			t.Fatalf("redirect downgraded method to %s", r.Method)
		}
		gotAuthUser, _, _ = r.BasicAuth()
		raw, _ := io.ReadAll(r.Body)
		gotBody = string(raw)
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL + "/old", ObjectKey: "backup.gonavi"}, Credentials{Username: "alice", Password: "secret"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	if _, err := remote.Put(context.Background(), []byte("encrypted-bytes")); err != nil {
		t.Fatalf("Put across redirect failed: %v", err)
	}
	if gotAuthUser != "alice" || gotBody != "encrypted-bytes" {
		t.Fatalf("redirect lost auth or body: user=%q body=%q", gotAuthUser, gotBody)
	}
}

func TestWebDAVRemoteHeadFallsBackToPropfindAndTestConnectionDistinguishesEmptyRemote(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "PROPFIND" && r.URL.Path == "/dav/":
			w.WriteHeader(http.StatusMultiStatus)
		case r.Method == http.MethodHead && r.URL.Path == "/dav/gonavi/backup.gonavi":
			w.WriteHeader(http.StatusMethodNotAllowed)
		case r.Method == "PROPFIND" && r.URL.Path == "/dav/gonavi/backup.gonavi":
			w.WriteHeader(http.StatusMultiStatus)
			_, _ = w.Write([]byte(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:getcontentlength>512</d:getcontentlength><d:getetag>"dav-etag"</d:getetag><d:getlastmodified>Tue, 28 Jul 2026 12:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response></d:multistatus>`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "gonavi/backup.gonavi"}, Credentials{Username: "user", Password: "pass"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	res, err := remote.TestConnection(context.Background())
	if err != nil {
		t.Fatalf("TestConnection returned error: %v", err)
	}
	if !res.RemoteExists || res.Metadata.Size != 512 || res.Metadata.ETag != "dav-etag" || res.Metadata.LastModified == "" {
		t.Fatalf("unexpected PROPFIND metadata: %#v", res)
	}

	missingRemote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "missing/backup.gonavi"}, Credentials{Username: "user", Password: "pass"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	missingRes, err := missingRemote.TestConnection(context.Background())
	if err != nil {
		t.Fatalf("TestConnection on missing remote file should succeed, got %v", err)
	}
	if missingRes.RemoteExists {
		t.Fatalf("expected RemoteExists=false for missing remote file, got %#v", missingRes)
	}
}

func TestNewRemoteRejectsInsecureNonLoopbackEndpointUnlessLANOptIn(t *testing.T) {
	_, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: "http://backup.example.test", ObjectKey: "backup"}, Credentials{Username: "user", Password: "pass"}, nil)
	if err == nil || !strings.Contains(err.Error(), "HTTPS") {
		t.Fatalf("expected HTTPS validation error, got %v", err)
	}

	// Public host must still be rejected even with AllowInsecureHTTP.
	_, err = NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: "http://8.8.8.8/dav", ObjectKey: "backup", AllowInsecureHTTP: true}, Credentials{Username: "user", Password: "pass"}, nil)
	if err == nil || !strings.Contains(err.Error(), "private LAN") {
		t.Fatalf("expected public HTTP rejection, got %v", err)
	}

	// Private LAN IP succeeds with explicit AllowInsecureHTTP opt-in.
	if _, err = NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: "http://192.168.1.20:5005/dav", ObjectKey: "backup", AllowInsecureHTTP: true}, Credentials{Username: "user", Password: "pass"}, nil); err != nil {
		t.Fatalf("expected private LAN HTTP opt-in to pass, got %v", err)
	}
}

func TestNewRemoteUsesProviderSpecificRequiredFieldErrors(t *testing.T) {
	webdav, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: "https://dav.example.test"}, Credentials{Username: "user", Password: "pass"}, nil)
	if err == nil || !strings.Contains(err.Error(), "WebDAV backup file path") {
		t.Fatalf("expected WebDAV path validation error, got remote=%v err=%v", webdav, err)
	}
	s3, err := NewRemote(RemoteConfig{Provider: ProviderS3, Endpoint: "https://s3.example.test", Bucket: "bucket", Region: "us-east-1"}, Credentials{AccessKey: "access", SecretKey: "secret"}, nil)
	if err == nil || !strings.Contains(err.Error(), "S3 object key") {
		t.Fatalf("expected S3 object key validation error, got remote=%v err=%v", s3, err)
	}
}

func TestRemoteEscapesSpecialObjectKeyCharactersOnce(t *testing.T) {
	var gotPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.EscapedPath()
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "folder/a b%2Fc"}, Credentials{Username: "user", Password: "pass"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	if _, err := remote.Put(context.Background(), []byte("payload")); err != nil {
		t.Fatalf("Put returned error: %v", err)
	}
	if gotPath != "/dav/folder/a%20b%252Fc" {
		t.Fatalf("unexpected escaped path: %q", gotPath)
	}
}

func TestS3RemoteSigV4EncodingVirtualHostAndHostHeaderNormalization(t *testing.T) {
	// 1. Path-style with AWS SigV4 reserved pchar characters (+, @, :, parentheses)
	remote, err := NewRemote(RemoteConfig{
		Provider: ProviderS3, Endpoint: "https://S3.Example.Test:443/prefix", Bucket: "bucket name", Region: "us-east-1", ObjectKey: "folder/a+b@c:d(1)%2F.gonavi",
		AddressingStyle: S3AddressingPath,
	}, Credentials{AccessKey: "access", SecretKey: "secret"}, nil)
	if err != nil {
		t.Fatalf("NewRemote returned error: %v", err)
	}
	s3 := remote.(*s3Remote)
	requestURL, canonicalURI, canonicalHost, err := s3.buildTargetURL(s3.config.ObjectKey)
	if err != nil {
		t.Fatalf("buildTargetURL returned error: %v", err)
	}
	parsed, err := url.Parse(requestURL)
	if err != nil {
		t.Fatalf("request URL is invalid: %v", err)
	}
	wantURI := "/prefix/bucket%20name/folder/a%2Bb%40c%3Ad%281%29%252F.gonavi"
	if canonicalURI != wantURI || parsed.EscapedPath() != wantURI {
		t.Fatalf("canonicalURI mismatch: canonical=%q parsed=%q want=%q", canonicalURI, parsed.EscapedPath(), wantURI)
	}
	if canonicalHost != "s3.example.test" {
		t.Fatalf("canonicalHost = %q, want lowercase without default :443", canonicalHost)
	}

	// 2. Auto virtual-hosted style for Alibaba OSS, and avoid double-bucket when endpoint already has bucket prefix.
	ossRemote, err := NewRemote(RemoteConfig{
		Provider: ProviderS3, Endpoint: "https://oss-cn-hangzhou.aliyuncs.com", Bucket: "my-backup", Region: "oss-cn-hangzhou", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{AccessKey: "ak", SecretKey: "sk"}, nil)
	if err != nil {
		t.Fatalf("NewRemote OSS failed: %v", err)
	}
	ossURL, ossURI, ossHost, err := ossRemote.(*s3Remote).buildTargetURL("gonavi/backup.gonavi")
	if err != nil {
		t.Fatalf("OSS buildTargetURL failed: %v", err)
	}
	if ossHost != "my-backup.oss-cn-hangzhou.aliyuncs.com" || ossURI != "/gonavi/backup.gonavi" || !strings.HasPrefix(ossURL, "https://my-backup.oss-cn-hangzhou.aliyuncs.com/gonavi/backup.gonavi") {
		t.Fatalf("unexpected OSS virtual-host URL: url=%q uri=%q host=%q", ossURL, ossURI, ossHost)
	}

	prefixedOSS, err := NewRemote(RemoteConfig{
		Provider: ProviderS3, Endpoint: "https://my-backup.oss-cn-hangzhou.aliyuncs.com", Bucket: "my-backup", Region: "oss-cn-hangzhou", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{AccessKey: "ak", SecretKey: "sk"}, nil)
	if err != nil {
		t.Fatalf("NewRemote prefixed OSS failed: %v", err)
	}
	_, prefURI, prefHost, err := prefixedOSS.(*s3Remote).buildTargetURL("gonavi/backup.gonavi")
	if err != nil {
		t.Fatalf("prefixed OSS buildTargetURL failed: %v", err)
	}
	if prefHost != "my-backup.oss-cn-hangzhou.aliyuncs.com" || prefURI != "/gonavi/backup.gonavi" {
		t.Fatalf("bucket was duplicated on prefixed endpoint: host=%q uri=%q", prefHost, prefURI)
	}
}

func TestS3RemoteTestConnectionDistinguishesEmptyBucketFromMissingBucket(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok-bucket/gonavi/backup.gonavi":
			w.WriteHeader(http.StatusNotFound)
		case "/ok-bucket":
			w.WriteHeader(http.StatusOK)
		case "/missing-bucket/gonavi/backup.gonavi", "/missing-bucket":
			w.WriteHeader(http.StatusNotFound)
		default:
			w.WriteHeader(http.StatusBadRequest)
		}
	}))
	defer server.Close()

	okRemote, err := NewRemote(RemoteConfig{
		Provider: ProviderS3, Endpoint: server.URL, Bucket: "ok-bucket", Region: "us-east-1", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{AccessKey: "ak", SecretKey: "sk"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote failed: %v", err)
	}
	res, err := okRemote.TestConnection(context.Background())
	if err != nil || res.RemoteExists {
		t.Fatalf("expected reachable empty bucket, got res=%#v err=%v", res, err)
	}

	missingRemote, err := NewRemote(RemoteConfig{
		Provider: ProviderS3, Endpoint: server.URL, Bucket: "missing-bucket", Region: "us-east-1", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{AccessKey: "ak", SecretKey: "sk"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote failed: %v", err)
	}
	if _, err := missingRemote.TestConnection(context.Background()); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("expected missing bucket error, got %v", err)
	}
}

func TestReadS3ErrorParsesXMLAndNotFoundSentinel(t *testing.T) {
	resp := &http.Response{
		Status:     "404 Not Found",
		StatusCode: http.StatusNotFound,
		Body:       io.NopCloser(strings.NewReader(`<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>`)),
	}
	err := readS3Error(resp)
	if !errors.Is(err, ErrRemoteObjectNotFound) || !strings.Contains(err.Error(), "NoSuchKey") {
		t.Fatalf("unexpected parsed NoSuchKey error: %v", err)
	}

	redirectResp := &http.Response{
		Status:     "301 Moved Permanently",
		StatusCode: http.StatusMovedPermanently,
		Header:     http.Header{"Location": []string{"https://my-bucket.s3.ap-northeast-1.amazonaws.com/"}},
		Body:       io.NopCloser(strings.NewReader(`<Error><Code>PermanentRedirect</Code><Message>Wrong endpoint</Message><Endpoint>my-bucket.s3.ap-northeast-1.amazonaws.com</Endpoint></Error>`)),
	}
	err = readS3Error(redirectResp)
	if errors.Is(err, ErrRemoteObjectNotFound) || !strings.Contains(err.Error(), "PermanentRedirect") || !strings.Contains(err.Error(), "ap-northeast-1") {
		t.Fatalf("unexpected parsed redirect error: %v", err)
	}
}

func TestConditionalGetIfChangedSupportsWebDAVAndS3NotModified(t *testing.T) {
	const currentETag = `"etag-v1"`
	var sawIfNoneMatch string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawIfNoneMatch = r.Header.Get("If-None-Match")
		if sawIfNoneMatch == currentETag {
			w.Header().Set("ETag", currentETag)
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", currentETag)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("payload-bytes"))
	}))
	defer server.Close()

	webdavRemote, err := NewRemote(RemoteConfig{
		Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{Username: "u", Password: "p"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote webdav failed: %v", err)
	}
	cg, ok := webdavRemote.(ConditionalGetter)
	if !ok {
		t.Fatal("webDAVRemote should implement ConditionalGetter")
	}
	body, meta, err := cg.GetIfChanged(context.Background(), "etag-v1", "")
	if !errors.Is(err, ErrRemoteNotModified) || len(body) != 0 || meta.ETag != "etag-v1" || sawIfNoneMatch != currentETag {
		t.Fatalf("unexpected WebDAV 304 result: body=%q meta=%#v err=%v header=%q", body, meta, err, sawIfNoneMatch)
	}

	s3Remote, err := NewRemote(RemoteConfig{
		Provider: ProviderS3, Endpoint: server.URL, Bucket: "bkt", Region: "us-east-1", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{AccessKey: "ak", SecretKey: "sk"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote s3 failed: %v", err)
	}
	s3CG, ok := s3Remote.(ConditionalGetter)
	if !ok {
		t.Fatal("s3Remote should implement ConditionalGetter")
	}
	body, meta, err = s3CG.GetIfChanged(context.Background(), "etag-v1", "")
	if !errors.Is(err, ErrRemoteNotModified) || len(body) != 0 || meta.ETag != "etag-v1" {
		t.Fatalf("unexpected S3 304 result: body=%q meta=%#v err=%v", body, meta, err)
	}
}

func TestWebDAVWeakETagPreservedAndMatches304NotModified(t *testing.T) {
	const weakETag = `W/"weak-dav-v1"`
	var sawIfNoneMatch string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPut:
			w.Header().Set("ETag", weakETag)
			w.WriteHeader(http.StatusCreated)
		case http.MethodHead:
			w.WriteHeader(http.StatusMethodNotAllowed)
		case webDAVPROPFIND:
			w.WriteHeader(http.StatusMultiStatus)
			_, _ = w.Write([]byte(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:getetag>W/"weak-dav-v1"</d:getetag><d:getcontentlength>12</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>`))
		case http.MethodGet:
			sawIfNoneMatch = r.Header.Get("If-None-Match")
			if sawIfNoneMatch == weakETag {
				w.Header().Set("ETag", weakETag)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", weakETag)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("payload-data"))
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer server.Close()

	remote, err := NewRemote(RemoteConfig{
		Provider: ProviderWebDAV, Endpoint: server.URL + "/dav", ObjectKey: "gonavi/backup.gonavi",
	}, Credentials{Username: "u", Password: "p"}, server.Client())
	if err != nil {
		t.Fatalf("NewRemote failed: %v", err)
	}

	putMeta, err := remote.Put(context.Background(), []byte("payload-data"))
	if err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if putMeta.ETag != weakETag {
		t.Fatalf("Put weak ETag corrupted: got %q want %q", putMeta.ETag, weakETag)
	}

	headMeta, err := remote.Head(context.Background())
	if err != nil {
		t.Fatalf("Head/PROPFIND failed: %v", err)
	}
	if headMeta.ETag != weakETag {
		t.Fatalf("PROPFIND weak ETag corrupted: got %q want %q", headMeta.ETag, weakETag)
	}

	cg := remote.(ConditionalGetter)
	body, meta, err := cg.GetIfChanged(context.Background(), putMeta.ETag, "")
	if !errors.Is(err, ErrRemoteNotModified) {
		t.Fatalf("expected ErrRemoteNotModified for weak ETag, got err=%v body=%q header=%q", err, body, sawIfNoneMatch)
	}
	if sawIfNoneMatch != weakETag || meta.ETag != weakETag {
		t.Fatalf("weak ETag conditional header mismatch: sent=%q meta=%q want=%q", sawIfNoneMatch, meta.ETag, weakETag)
	}
}

func TestValidateRemoteConfigRejectsUserinfoCredentials(t *testing.T) {
	cases := []RemoteConfig{
		{Provider: ProviderWebDAV, Endpoint: "https://user:pass@dav.example.test/dav", ObjectKey: "backup.gonavi"},
		{Provider: ProviderWebDAV, Endpoint: "https://user@dav.example.test/dav", ObjectKey: "backup.gonavi"},
		{Provider: ProviderS3, Endpoint: "https://ak:sk@s3.example.test", Bucket: "bkt", ObjectKey: "backup.gonavi"},
	}
	for _, cfg := range cases {
		if _, err := ValidateRemoteConfig(cfg); err == nil || !strings.Contains(err.Error(), "embedded credentials") {
			t.Fatalf("ValidateRemoteConfig(%q) expected embedded credentials error, got %v", cfg.Endpoint, err)
		}
	}
}
