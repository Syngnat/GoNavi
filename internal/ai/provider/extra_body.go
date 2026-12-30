package provider

import (
	"bytes"
	"encoding/json"
	"strings"
)

// MarshalRequestBodyWithExtra serializes an upstream request body and deep-merges
// provider-level custom JSON body parameters when present.
//
// The structural "stream" flag is preserved from the original request so custom
// parameters cannot accidentally break SSE vs non-SSE response decoding.
func MarshalRequestBodyWithExtra(body any, extraBody map[string]any) ([]byte, any, error) {
	baseBytes, err := json.Marshal(body)
	if err != nil {
		return nil, body, err
	}
	if len(extraBody) == 0 {
		return baseBytes, body, nil
	}

	decoder := json.NewDecoder(bytes.NewReader(baseBytes))
	decoder.UseNumber()
	var merged map[string]any
	if err := decoder.Decode(&merged); err != nil || merged == nil {
		return baseBytes, body, nil
	}

	originalStream, hadStream := merged["stream"]
	deepMergeExtraBody(merged, extraBody)
	if hadStream {
		merged["stream"] = originalStream
	} else {
		delete(merged, "stream")
	}

	mergedBytes, err := json.Marshal(merged)
	if err != nil {
		return nil, merged, err
	}
	return mergedBytes, merged, nil
}

func deepMergeExtraBody(dst, src map[string]any) {
	for rawKey, val := range src {
		key := strings.TrimSpace(rawKey)
		if key == "" {
			continue
		}
		if srcObj, ok := val.(map[string]any); ok {
			if dstObj, ok := dst[key].(map[string]any); ok {
				deepMergeExtraBody(dstObj, srcObj)
				continue
			}
			copied := make(map[string]any, len(srcObj))
			deepMergeExtraBody(copied, srcObj)
			dst[key] = copied
			continue
		}
		dst[key] = cloneExtraBodyValue(val)
	}
}

func cloneExtraBodyValue(val any) any {
	switch typed := val.(type) {
	case map[string]any:
		copied := make(map[string]any, len(typed))
		deepMergeExtraBody(copied, typed)
		return copied
	case []any:
		copied := make([]any, len(typed))
		for i, item := range typed {
			copied[i] = cloneExtraBodyValue(item)
		}
		return copied
	default:
		return typed
	}
}
