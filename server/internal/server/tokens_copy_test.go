package server

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/core"
)

func TestMCPSetTokensComputedAndCopyBetweenWorkspaces(t *testing.T) {
	store, _ := openTemp(t)
	m := NewMCP(store, "agent:test", nil)

	srcInfo, err := store.CreateWorkspace("Design Kit", "user")
	if err != nil {
		t.Fatalf("CreateWorkspace source: %v", err)
	}
	dstInfo, err := store.CreateWorkspace("App File", "user")
	if err != nil {
		t.Fatalf("CreateWorkspace target: %v", err)
	}

	callJSONObj(t, m, "set_tokens", obj(
		"workspaceId", srcInfo.ID,
		"type", "length",
		"collection", "spacing",
		"tokens", obj("space.base", float64(8), "space.lg", "calc($space.base * 3)"),
	))
	callJSONObj(t, m, "set_tokens", obj(
		"workspaceId", srcInfo.ID,
		"type", "color",
		"collection", "brand",
		"tokens", obj("bg", "#ffffff", "accent", "#e23b2e", "accent.soft", "color-mix(in srgb, $accent 25%, $bg)"),
	))
	callJSONObj(t, m, "set_tokens", obj(
		"workspaceId", srcInfo.ID,
		"mode", "dark",
		"tokens", obj("bg", "#141827", "accent", "#ff6b57"),
	))

	// Seed one conflicting token in the target workspace.
	callJSONObj(t, m, "set_tokens", obj(
		"workspaceId", dstInfo.ID,
		"type", "color",
		"tokens", obj("bg", "#000000"),
	))

	// Copy without overwrite: bg skipped, all others copied including calc()/color-mix() and dark mode.
	copyRes := callJSONObj(t, m, "set_tokens", obj(
		"workspaceId", dstInfo.ID,
		"fromWorkspaceId", srcInfo.ID,
	))
	if got := copyRes.Strings("skipped"); len(got) != 1 || got[0] != "bg" {
		t.Fatalf("expected skipped=[bg], got %v", got)
	}
	if got := copyRes.Strings("copied"); len(got) != 4 {
		t.Fatalf("expected 4 copied tokens, got %v", got)
	}

	dstHead, err := store.ReadWorkspace(dstInfo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bg, _ := core.Tokens(dstHead.Doc).Get("bg"); bg != "#000000" {
		t.Fatalf("expected existing bg to be preserved, got %v", bg)
	}
	if n, ok := core.ResolveLength(dstHead.Doc, "$space.lg", ""); !ok || n != 24 {
		t.Fatalf("expected copied calc() token space.lg=24, got (%v, %v)", n, ok)
	}
	if got := core.ResolveValue(dstHead.Doc, "$accent.soft", "dark"); got != "color-mix(in srgb, #ff6b57 25%, #000000)" {
		t.Fatalf("unexpected dark accent.soft in target: %v", got)
	}

	// Copy again with overwrite=true and names=["bg"]: overwrites bg + its dark mode override.
	owRes := callJSONObj(t, m, "set_tokens", obj(
		"workspaceId", dstInfo.ID,
		"fromWorkspaceId", srcInfo.ID,
		"names", []any{"bg"},
		"overwrite", true,
	))
	if got := owRes.Strings("copied"); len(got) != 1 || got[0] != "bg" {
		t.Fatalf("expected copied=[bg], got %v", got)
	}
	dstHead, err = store.ReadWorkspace(dstInfo.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bg, _ := core.Tokens(dstHead.Doc).Get("bg"); bg != "#ffffff" {
		t.Fatalf("expected overwritten bg=#ffffff, got %v", bg)
	}

	// HTTP endpoint GET /api/workspaces/:id/tokens returns portable TokenBundle.
	srv, err := StartHTTP(store, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatalf("StartHTTP: %v", err)
	}
	defer func() { _ = srv.Close() }()

	resp, err := http.Get(srv.URL + "/api/workspaces/" + srcInfo.ID + "/tokens")
	if err != nil {
		t.Fatalf("GET tokens: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/workspaces/%s/tokens status=%d", srcInfo.ID, resp.StatusCode)
	}
	var bundle map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&bundle); err != nil {
		t.Fatalf("invalid JSON bundle: %v", err)
	}
	if bundle["paprikaTokens"] != float64(1) {
		t.Fatalf("expected paprikaTokens=1, got %v", bundle["paprikaTokens"])
	}
	tokMap, _ := bundle["tokens"].(map[string]any)
	if tokMap["space.lg"] != "calc($space.base * 3)" {
		t.Fatalf("expected space.lg in HTTP bundle, got %v", tokMap["space.lg"])
	}
}
