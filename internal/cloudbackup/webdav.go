package cloudbackup

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

type webDAVRemote struct {
	config      RemoteConfig
	credentials Credentials
	client      *http.Client
}

func (r *webDAVRemote) objectURL() string {
	base, err := url.Parse(r.config.Endpoint)
	if err != nil {
		return ""
	}
	base.Path = appendObjectPath(base.Path, r.config.ObjectKey)
	base.RawPath = ""
	return base.String()
}

func (r *webDAVRemote) endpointURL(withTrailingSlash bool) string {
	base, err := url.Parse(r.config.Endpoint)
	if err != nil {
		return ""
	}
	if base.Path == "" {
		base.Path = "/"
	}
	if withTrailingSlash && !strings.HasSuffix(base.Path, "/") {
		base.Path += "/"
	}
	base.RawPath = ""
	return base.String()
}

func (r *webDAVRemote) request(ctx context.Context, method string, body []byte) (*http.Response, error) {
	return r.requestURL(ctx, method, r.objectURL(), body, nil)
}

func (r *webDAVRemote) requestURL(ctx context.Context, method, requestURL string, body []byte, extraHeaders map[string]string) (*http.Response, error) {
	return r.requestURLInternal(ctx, method, requestURL, body, extraHeaders, false)
}

func (r *webDAVRemote) requestURLInternal(ctx context.Context, method, requestURL string, body []byte, extraHeaders map[string]string, forceFreshConn bool) (*http.Response, error) {
	currentURL := requestURL
	for hop := 0; hop <= maxSafeRedirectHops; hop++ {
		var bodyReader io.Reader
		if len(body) > 0 {
			bodyReader = bytes.NewReader(body)
		}
		req, err := http.NewRequestWithContext(ctx, method, currentURL, bodyReader)
		if err != nil {
			return nil, err
		}
		if len(body) > 0 {
			req.ContentLength = int64(len(body))
		}
		if forceFreshConn {
			req.Close = true
		}
		req.SetBasicAuth(r.credentials.Username, r.credentials.Password)
		if method == http.MethodPut {
			req.Header.Set("Content-Type", "application/octet-stream")
		}
		for key, value := range extraHeaders {
			req.Header.Set(key, value)
		}

		resp, err := r.client.Do(req)
		if err != nil {
			if !forceFreshConn && isRetryableConnectionReset(err) && ctx.Err() == nil {
				return r.requestURLInternal(ctx, method, currentURL, body, extraHeaders, true)
			}
			return nil, err
		}
		if !isRedirectStatus(resp.StatusCode) {
			return resp, nil
		}
		location := strings.TrimSpace(resp.Header.Get("Location"))
		nextURL, safe := resolveSafeRedirectURL(currentURL, location)
		if !safe || hop == maxSafeRedirectHops {
			return resp, nil
		}
		drainAndClose(resp.Body)
		currentURL = nextURL.String()
	}
	return nil, errors.New("WebDAV redirect limit exceeded")
}

func (r *webDAVRemote) Put(ctx context.Context, body []byte) (ObjectMetadata, error) {
	resp, err := r.request(ctx, http.MethodPut, body)
	if err != nil {
		return ObjectMetadata{}, err
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		meta := responseMetadata(resp)
		drainAndClose(resp.Body)
		return meta, nil
	}
	putErr := readRemoteError(resp)
	_ = resp.Body.Close()

	// Many WebDAV servers return 404, 409, or 403/405 when parent collections do not exist.
	if resp.StatusCode != http.StatusNotFound && resp.StatusCode != http.StatusConflict && resp.StatusCode != http.StatusForbidden {
		return ObjectMetadata{}, putErr
	}
	collectionURLs := r.collectionURLs()
	if len(collectionURLs) == 0 {
		return ObjectMetadata{}, putErr
	}
	if err := r.ensureCollections(ctx, collectionURLs); err != nil {
		return ObjectMetadata{}, err
	}
	// Use a fresh connection after MKCOL recovery so servers/proxies that dropped the
	// previous failed PUT stream do not reset the follow-up upload.
	resp, err = r.requestURLInternal(ctx, http.MethodPut, r.objectURL(), body, nil, true)
	if err != nil {
		return ObjectMetadata{}, err
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return ObjectMetadata{}, readRemoteError(resp)
	}
	return responseMetadata(resp), nil
}

func (r *webDAVRemote) collectionURLs() []string {
	base, err := url.Parse(r.config.Endpoint)
	if err != nil {
		return nil
	}
	segments := strings.Split(r.config.ObjectKey, "/")
	if len(segments) <= 1 {
		return nil
	}
	urls := make([]string, 0, len(segments)-1)
	for _, segment := range segments[:len(segments)-1] {
		if strings.TrimSpace(segment) == "" {
			continue
		}
		base.Path = appendObjectPath(base.Path, segment)
		base.RawPath = ""
		collection := base.String()
		if !strings.HasSuffix(collection, "/") {
			collection += "/"
		}
		urls = append(urls, collection)
	}
	return urls
}

func (r *webDAVRemote) ensureCollections(ctx context.Context, collectionURLs []string) error {
	for _, collectionURL := range collectionURLs {
		if err := r.ensureSingleCollection(ctx, collectionURL); err != nil {
			return err
		}
	}
	return nil
}

func (r *webDAVRemote) ensureSingleCollection(ctx context.Context, collectionURL string) error {
	// Start MKCOL on a fresh connection to avoid proxy/NAS resets after a rejected PUT.
	resp, err := r.requestURLInternal(ctx, webDAVMKCOL, collectionURL, nil, nil, true)
	if err != nil {
		return err
	}
	status := resp.StatusCode
	if isWebDAVCollectionReadyStatus(status) {
		drainAndClose(resp.Body)
		return nil
	}
	firstErr := readRemoteError(resp)
	_ = resp.Body.Close()

	// Some strict WebDAV servers reject MKCOL with a trailing slash (400/404/409);
	// retry once without trailing slash before failing.
	trimmed := strings.TrimRight(collectionURL, "/")
	if trimmed != "" && trimmed != collectionURL && (status == http.StatusBadRequest || status == http.StatusNotFound || status == http.StatusConflict) {
		retryResp, retryErr := r.requestURLInternal(ctx, webDAVMKCOL, trimmed, nil, nil, true)
		if retryErr == nil {
			retryStatus := retryResp.StatusCode
			if isWebDAVCollectionReadyStatus(retryStatus) {
				drainAndClose(retryResp.Body)
				return nil
			}
			firstErr = readRemoteError(retryResp)
			_ = retryResp.Body.Close()
			status = retryStatus
		}
	}

	// Some NAS servers return 403 or 409 when an intermediate collection already exists.
	// Confirm existence via PROPFIND Depth:0 before treating it as an error.
	if status == http.StatusForbidden || status == http.StatusConflict {
		if exists, _ := r.collectionExists(ctx, collectionURL); exists {
			return nil
		}
	}
	return firstErr
}

func isWebDAVCollectionReadyStatus(status int) bool {
	return (status >= 200 && status < 300) ||
		status == http.StatusMethodNotAllowed ||
		status == http.StatusMovedPermanently
}

func (r *webDAVRemote) collectionExists(ctx context.Context, collectionURL string) (bool, error) {
	resp, err := r.requestURL(ctx, webDAVPROPFIND, collectionURL, nil, map[string]string{"Depth": "0"})
	if err != nil {
		return false, err
	}
	defer drainAndClose(resp.Body)
	return resp.StatusCode == http.StatusMultiStatus || (resp.StatusCode >= 200 && resp.StatusCode < 300), nil
}

func (r *webDAVRemote) Get(ctx context.Context) ([]byte, ObjectMetadata, error) {
	return r.GetIfChanged(ctx, "", "")
}

func (r *webDAVRemote) GetIfChanged(ctx context.Context, ifNoneMatch, ifModifiedSince string) ([]byte, ObjectMetadata, error) {
	headers := buildConditionalGetHeaders(ifNoneMatch, ifModifiedSince)
	resp, err := r.requestURL(ctx, http.MethodGet, r.objectURL(), nil, headers)
	if err != nil {
		return nil, ObjectMetadata{}, err
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode == http.StatusNotModified {
		return nil, responseMetadata(resp), ErrRemoteNotModified
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, ObjectMetadata{}, readRemoteError(resp)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxEnvelopeBytes+1))
	if err != nil {
		return nil, ObjectMetadata{}, err
	}
	if len(body) > maxEnvelopeBytes {
		return nil, ObjectMetadata{}, errors.New("remote backup is too large")
	}
	return body, responseMetadata(resp), nil
}

func buildConditionalGetHeaders(ifNoneMatch, ifModifiedSince string) map[string]string {
	etagHeader := formatIfNoneMatchHeader(ifNoneMatch)
	modified := strings.TrimSpace(ifModifiedSince)
	if etagHeader == "" && modified == "" {
		return nil
	}
	headers := make(map[string]string, 2)
	if etagHeader != "" {
		headers["If-None-Match"] = etagHeader
	} else if modified != "" {
		headers["If-Modified-Since"] = modified
	}
	return headers
}

func (r *webDAVRemote) Head(ctx context.Context) (ObjectMetadata, error) {
	resp, err := r.request(ctx, http.MethodHead, nil)
	if err != nil {
		return ObjectMetadata{}, err
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		meta := responseMetadata(resp)
		drainAndClose(resp.Body)
		return meta, nil
	}
	headErr := readRemoteError(resp)
	_ = resp.Body.Close()

	if resp.StatusCode == http.StatusMethodNotAllowed || resp.StatusCode == http.StatusNotImplemented {
		return r.propfindObject(ctx)
	}
	return ObjectMetadata{}, headErr
}

func (r *webDAVRemote) propfindObject(ctx context.Context) (ObjectMetadata, error) {
	resp, err := r.requestURL(ctx, webDAVPROPFIND, r.objectURL(), nil, map[string]string{"Depth": "0"})
	if err != nil {
		return ObjectMetadata{}, err
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode != http.StatusMultiStatus && (resp.StatusCode < 200 || resp.StatusCode >= 300) {
		return ObjectMetadata{}, readRemoteError(resp)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return ObjectMetadata{}, err
	}
	meta := parseWebDAVPropfindMetadata(body)
	if meta.LastModified == "" {
		meta.LastModified = strings.TrimSpace(resp.Header.Get("Last-Modified"))
	}
	return meta, nil
}

func parseWebDAVPropfindMetadata(raw []byte) ObjectMetadata {
	decoder := xml.NewDecoder(bytes.NewReader(raw))
	var meta ObjectMetadata
	var currentTag string
	for {
		token, err := decoder.Token()
		if err != nil {
			break
		}
		switch item := token.(type) {
		case xml.StartElement:
			currentTag = strings.ToLower(strings.TrimSpace(item.Name.Local))
		case xml.EndElement:
			currentTag = ""
		case xml.CharData:
			text := strings.TrimSpace(string(item))
			if text == "" {
				continue
			}
			switch currentTag {
			case "getetag":
				if meta.ETag == "" {
					meta.ETag = normalizeETag(text)
				}
			case "getlastmodified":
				if meta.LastModified == "" {
					meta.LastModified = text
				}
			case "getcontentlength":
				if meta.Size == 0 {
					if parsed, parseErr := strconv.ParseInt(text, 10, 64); parseErr == nil && parsed >= 0 {
						meta.Size = parsed
					}
				}
			}
		}
	}
	return meta
}

func (r *webDAVRemote) TestConnection(ctx context.Context) (ConnectionCheckResult, error) {
	// Step 1: verify endpoint reachability and credentials without creating or modifying files.
	probeURL := r.endpointURL(true)
	resp, err := r.requestURL(ctx, webDAVPROPFIND, probeURL, nil, map[string]string{"Depth": "0"})
	if err != nil {
		return ConnectionCheckResult{}, err
	}
	status := resp.StatusCode
	if status == http.StatusMethodNotAllowed || status == http.StatusNotImplemented {
		drainAndClose(resp.Body)
		resp, err = r.requestURL(ctx, http.MethodOptions, probeURL, nil, nil)
		if err != nil {
			return ConnectionCheckResult{}, err
		}
		status = resp.StatusCode
	}
	if status == http.StatusUnauthorized || status == http.StatusForbidden {
		authErr := readRemoteError(resp)
		_ = resp.Body.Close()
		return ConnectionCheckResult{}, fmt.Errorf("WebDAV authentication failed: %w", authErr)
	}
	if status != http.StatusMultiStatus && (status < 200 || status >= 300) {
		probeErr := readRemoteError(resp)
		_ = resp.Body.Close()
		return ConnectionCheckResult{}, probeErr
	}
	drainAndClose(resp.Body)

	// Step 2: inspect whether the configured backup object already exists.
	meta, headErr := r.Head(ctx)
	if headErr != nil {
		if errors.Is(headErr, ErrRemoteObjectNotFound) {
			return ConnectionCheckResult{RemoteExists: false}, nil
		}
		return ConnectionCheckResult{}, headErr
	}
	return ConnectionCheckResult{RemoteExists: true, Metadata: meta}, nil
}
