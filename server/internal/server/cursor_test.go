package server

import (
	"encoding/base64"
	"errors"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
)

func assertInvalidCursorErr(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("expected invalid cursor error, got nil")
	}
	var rpcErr *jsonrpc.Error
	if !errors.As(err, &rpcErr) {
		t.Fatalf("expected *jsonrpc.Error, got %T (%v)", err, err)
	}
	if rpcErr.Code != jsonrpc.CodeInvalidParams {
		t.Fatalf("code = %d, want %d (-32602)", rpcErr.Code, jsonrpc.CodeInvalidParams)
	}
}

func TestCursorRoundTripIntAndString(t *testing.T) {
	q := CursorQueryHash("find_nodes", "ws1", "frame")

	ic := EncodeIntCursor(q, 42)
	gotInt, ok, err := DecodeIntCursor(ic, q)
	if err != nil || !ok || gotInt != 42 {
		t.Fatalf("DecodeIntCursor = (%d, %v, %v), want (42, true, nil)", gotInt, ok, err)
	}

	sc := EncodeStrCursor(q, "node_abc")
	gotStr, ok, err := DecodeStrCursor(sc, q)
	if err != nil || !ok || gotStr != "node_abc" {
		t.Fatalf("DecodeStrCursor = (%q, %v, %v), want (node_abc, true, nil)", gotStr, ok, err)
	}

	type pairKey struct {
		At int64  `json:"at"`
		ID string `json:"id"`
	}
	pc, err := EncodeCursor(q, pairKey{At: 1700000000, ID: "ws-9"})
	if err != nil {
		t.Fatal(err)
	}
	var dst pairKey
	ok, err = DecodeCursor(pc, q, &dst)
	if err != nil || !ok || dst.At != 1700000000 || dst.ID != "ws-9" {
		t.Fatalf("DecodeCursor pair = (%+v, %v, %v)", dst, ok, err)
	}

	// Empty cursor means start from beginning.
	if v, ok, err := DecodeIntCursor("", q); err != nil || ok || v != 0 {
		t.Fatalf("empty cursor = (%d, %v, %v), want (0, false, nil)", v, ok, err)
	}
}

func TestCursorValidationErrors(t *testing.T) {
	q1 := CursorQueryHash("list", "a")
	q2 := CursorQueryHash("list", "b")

	c1 := EncodeIntCursor(q1, 10)
	// Query mismatch rejected with -32602.
	_, _, err := DecodeIntCursor(c1, q2)
	assertInvalidCursorErr(t, err)

	// Type mismatch rejected with -32602.
	_, _, err = DecodeStrCursor(c1, q1)
	assertInvalidCursorErr(t, err)

	// Bad base64, bad JSON, wrong version, missing key, unknown fields, trailing junk, oversized.
	b64 := func(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }
	badCases := []string{
		"not!valid!base64!!!",
		b64("{broken"),
		b64(`{"v":2,"k":1}`),
		b64(`{"v":1}`),
		b64(`{"v":1,"k":null}`),
		b64(`{"v":1,"k":1,"extra":true}`),
		b64(`{"v":1,"k":1}{"v":1}`),
		strings.Repeat("a", maxCursorBytes*2+10),
	}
	for _, raw := range badCases {
		_, _, err := DecodeIntCursor(raw, "")
		assertInvalidCursorErr(t, err)
	}
}
