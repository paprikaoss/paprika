package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
)

const (
	cursorVersion  = 1
	maxCursorBytes = 1024
)

// cursorEnvelope is the opaque JSON payload encoded in base64url pagination cursors.
type cursorEnvelope struct {
	V int             `json:"v"`
	Q string          `json:"q,omitempty"`
	K json.RawMessage `json:"k"`
}

// InvalidCursorError returns a JSON-RPC -32602 (Invalid params) error for bad cursors.
func InvalidCursorError(reason string) *jsonrpc.Error {
	msg := "invalid cursor"
	if strings.TrimSpace(reason) != "" {
		msg = "invalid cursor: " + reason
	}
	return &jsonrpc.Error{
		Code:    jsonrpc.CodeInvalidParams,
		Message: msg,
	}
}

// CursorQueryHash builds a short stable fingerprint for pagination query parameters
// so a cursor from one query/filter cannot silently be replayed against a different query.
func CursorQueryHash(parts ...string) string {
	h := sha256.New()
	for i, p := range parts {
		if i > 0 {
			_, _ = h.Write([]byte{0})
		}
		_, _ = h.Write([]byte(p))
	}
	return hex.EncodeToString(h.Sum(nil)[:8])
}

// EncodeCursor encodes an opaque base64url pagination cursor for the given query hash and key.
func EncodeCursor(queryHash string, key any) (string, error) {
	if key == nil {
		return "", errors.New("cursor key must not be nil")
	}
	rawKey, err := json.Marshal(key)
	if err != nil {
		return "", fmt.Errorf("encode cursor key: %w", err)
	}
	env := cursorEnvelope{
		V: cursorVersion,
		Q: queryHash,
		K: rawKey,
	}
	b, err := json.Marshal(env)
	if err != nil {
		return "", fmt.Errorf("encode cursor: %w", err)
	}
	if len(b) > maxCursorBytes {
		return "", fmt.Errorf("encoded cursor exceeds %d bytes", maxCursorBytes)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// DecodeCursor validates and decodes an opaque base64url cursor into dst.
// An empty raw cursor returns (false, nil) indicating the start of the result set.
// Any malformed, oversized, version-mismatched, or query-mismatched cursor returns a -32602 JSON-RPC error.
func DecodeCursor(raw, expectedQuery string, dst any) (bool, error) {
	if raw == "" {
		return false, nil
	}
	if len(raw) > maxCursorBytes*2 {
		return false, InvalidCursorError("cursor exceeds maximum length")
	}
	b, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return false, InvalidCursorError("malformed encoding")
	}
	if len(b) == 0 || len(b) > maxCursorBytes {
		return false, InvalidCursorError("invalid payload size")
	}
	var env cursorEnvelope
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&env); err != nil {
		return false, InvalidCursorError("malformed payload")
	}
	if dec.More() {
		return false, InvalidCursorError("trailing data")
	}
	var extra any
	if err := dec.Decode(&extra); err == nil {
		return false, InvalidCursorError("trailing data")
	}
	if env.V != cursorVersion {
		return false, InvalidCursorError(fmt.Sprintf("unsupported cursor version %d", env.V))
	}
	if expectedQuery != "" && env.Q != expectedQuery {
		return false, InvalidCursorError("cursor does not match query parameters")
	}
	if len(env.K) == 0 || string(env.K) == "null" {
		return false, InvalidCursorError("missing cursor key")
	}
	if dst != nil {
		if err := json.Unmarshal(env.K, dst); err != nil {
			return false, InvalidCursorError("key type mismatch")
		}
	}
	return true, nil
}

// EncodeIntCursor encodes an integer keyset cursor (e.g., SQLite seq/rev/offset).
func EncodeIntCursor(queryHash string, key int64) string {
	s, err := EncodeCursor(queryHash, key)
	if err != nil {
		panic(err)
	}
	return s
}

// DecodeIntCursor decodes an integer keyset cursor. Empty raw cursor returns (0, false, nil).
func DecodeIntCursor(raw, expectedQuery string) (int64, bool, error) {
	var key int64
	ok, err := DecodeCursor(raw, expectedQuery, &key)
	if err != nil || !ok {
		return 0, false, err
	}
	return key, true, nil
}

// EncodeStrCursor encodes a string keyset cursor (e.g., node/item ID or URI).
func EncodeStrCursor(queryHash, key string) string {
	s, err := EncodeCursor(queryHash, key)
	if err != nil {
		panic(err)
	}
	return s
}

// DecodeStrCursor decodes a string keyset cursor. Empty raw cursor returns ("", false, nil).
func DecodeStrCursor(raw, expectedQuery string) (string, bool, error) {
	var key string
	ok, err := DecodeCursor(raw, expectedQuery, &key)
	if err != nil || !ok {
		return "", false, err
	}
	return key, true, nil
}
