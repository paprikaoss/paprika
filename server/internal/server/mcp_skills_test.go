package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestSkillsExtensionHTTPListGetReadAndDirectory(t *testing.T) {
	c, s := startMCPHTTP(t)

	// 1. server/discover advertises resources and io.modelcontextprotocol/skills with directoryRead: true.
	code, _, disc := c.post(modernHeaders("server/discover", ""), `{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("discover status=%d", code)
	}
	caps := disc.Obj("result").Obj("capabilities")
	if caps.Obj("resources") == nil {
		t.Fatalf("missing resources capability: %s", jsonv.Stringify(caps, ""))
	}
	skillCap := caps.Obj("extensions").Obj(extSkillsID)
	if skillCap == nil || !skillCap.Bool("directoryRead") {
		t.Fatalf("skills capability: %s", jsonv.Stringify(caps, ""))
	}

	// 2. skills/list returns all 6 embedded skills with complete SHA-256 manifests and CacheableResult.
	code, _, listRes := c.post(modernHeaders("skills/list", ""), `{"jsonrpc":"2.0","id":2,"method":"skills/list","params":{`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("skills/list status=%d body=%s", code, jsonv.Stringify(listRes, ""))
	}
	r := listRes.Obj("result")
	if r.Str("resultType") != "complete" || r.Str("cacheScope") != "public" || r.Num("ttlMs") <= 0 {
		t.Fatalf("skills/list envelope: %s", jsonv.Stringify(r, ""))
	}
	skills := r.Arr("skills")
	if len(skills) != 6 {
		t.Fatalf("got %d skills, want 6", len(skills))
	}

	// Verify every skill's frontmatter, URI suffix rule, digest, and byte size against resources/read.
	for _, raw := range skills {
		sk := raw.(*jsonv.Object)
		uri := sk.Str("uri")
		fm := sk.Obj("frontmatter")
		name := fm.Str("name")
		if name == "" || fm.Str("description") == "" {
			t.Fatalf("skill %s missing frontmatter name/description", uri)
		}
		if !strings.HasSuffix(uri, "/"+name+"/SKILL.md") {
			t.Fatalf("skill URI %q does not end with /%s/SKILL.md", uri, name)
		}
		resources := sk.Arr("resources")
		if len(resources) == 0 {
			t.Fatalf("skill %s has empty manifest", uri)
		}
		foundSelf := false
		for _, rr := range resources {
			ro := rr.(*jsonv.Object)
			rURI := ro.Str("uri")
			if rURI == uri {
				foundSelf = true
			}
			// Read every file via resources/read (with Mcp-Name == uri) and verify SHA-256 + byte size.
			rc, _, readRes := c.post(
				modernHeaders("resources/read", encodeHeaderValue(rURI)),
				`{"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"`+rURI+`",`+modernMeta+`}}`,
			)
			if rc != 200 {
				t.Fatalf("resources/read %s: status=%d %s", rURI, rc, jsonv.Stringify(readRes, ""))
			}
			rrRes := readRes.Obj("result")
			if rrRes.Str("resultType") != "complete" || rrRes.Str("cacheScope") != "public" || rrRes.Num("ttlMs") <= 0 {
				t.Fatalf("resources/read cacheable: %s", jsonv.Stringify(rrRes, ""))
			}
			contents := rrRes.Arr("contents")
			if len(contents) != 1 {
				t.Fatalf("contents len=%d for %s", len(contents), rURI)
			}
			text := contents[0].(*jsonv.Object).Str("text")
			sum := sha256.Sum256([]byte(text))
			wantDigest := "sha256:" + hex.EncodeToString(sum[:])
			if ro.Str("digest") != wantDigest || int(ro.Num("size")) != len(text) {
				t.Fatalf("integrity mismatch for %s: manifest=(%s, %v) actual=(%s, %d)",
					rURI, ro.Str("digest"), ro.Num("size"), wantDigest, len(text))
			}
		}
		if !foundSelf {
			t.Fatalf("skill %s manifest missing SKILL.md self entry", uri)
		}
	}

	// 3. skills/get valid and unknown (-32602).
	code, _, getRes := c.post(modernHeaders("skills/get", ""),
		`{"jsonrpc":"2.0","id":4,"method":"skills/get","params":{"uri":"skill://paprika/design-workflow/SKILL.md",`+modernMeta+`}}`)
	if code != 200 || getRes.Obj("result").Obj("skill").Obj("frontmatter").Str("name") != "design-workflow" {
		t.Fatalf("skills/get valid: %d %s", code, jsonv.Stringify(getRes, ""))
	}
	code, _, badGet := c.post(modernHeaders("skills/get", ""),
		`{"jsonrpc":"2.0","id":5,"method":"skills/get","params":{"uri":"skill://paprika/nope/SKILL.md",`+modernMeta+`}}`)
	if errCode(badGet) != codeInvalidParams {
		t.Fatalf("skills/get unknown: status=%d %s", code, jsonv.Stringify(badGet, ""))
	}

	// 4. resources/directory/read on skill root, subdirectory, file (error -32602), trailing slash (-32602).
	code, _, dirRes := c.post(modernHeaders("resources/directory/read", ""),
		`{"jsonrpc":"2.0","id":6,"method":"resources/directory/read","params":{"uri":"skill://paprika/design-workflow",`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("dir read: %d %s", code, jsonv.Stringify(dirRes, ""))
	}
	dr := dirRes.Obj("result")
	if dr.Str("resultType") != "complete" || dr.Str("cacheScope") != "public" || dr.Num("ttlMs") <= 0 {
		t.Fatalf("dir read envelope: %s", jsonv.Stringify(dr, ""))
	}
	children := dr.Arr("resources")
	if len(children) != 2 {
		t.Fatalf("design-workflow direct children = %d, want 2 (SKILL.md + references): %s", len(children), jsonv.Stringify(children, ""))
	}
	hasSubdir := false
	for _, ch := range children {
		co := ch.(*jsonv.Object)
		if co.Str("uri") == "skill://paprika/design-workflow/references" && co.Str("mimeType") == "inode/directory" {
			hasSubdir = true
		}
	}
	if !hasSubdir {
		t.Fatalf("missing inode/directory child references: %s", jsonv.Stringify(children, ""))
	}

	for _, badURI := range []string{
		"skill://paprika/design-workflow/SKILL.md", // file, not dir
		"skill://paprika/design-workflow/",         // trailing slash
		"skill://paprika/does-not-exist",           // unknown
	} {
		_, _, errRes := c.post(modernHeaders("resources/directory/read", ""),
			`{"jsonrpc":"2.0","id":7,"method":"resources/directory/read","params":{"uri":"`+badURI+`",`+modernMeta+`}}`)
		if errCode(errRes) != codeInvalidParams {
			t.Fatalf("dir read %q: want -32602, got %s", badURI, jsonv.Stringify(errRes, ""))
		}
	}

	// 5. Private workspace design-system resource template (cacheScope: "private", ttlMs: 0).
	wsURI := "paprika://workspace/active/design-system"
	code, _, dsRes := c.post(
		modernHeaders("resources/read", encodeHeaderValue(wsURI)),
		`{"jsonrpc":"2.0","id":8,"method":"resources/read","params":{"uri":"`+wsURI+`",`+modernMeta+`}}`,
	)
	if code != 200 {
		t.Fatalf("design-system resource: %d %s", code, jsonv.Stringify(dsRes, ""))
	}
	dsr := dsRes.Obj("result")
	if dsr.Str("cacheScope") != "private" || dsr.Num("ttlMs") != 0 {
		t.Fatalf("design-system must be private ttlMs=0, got %s", jsonv.Stringify(dsr, ""))
	}
	if !strings.Contains(dsr.Arr("contents")[0].(*jsonv.Object).Str("text"), s.DocID()) {
		t.Fatalf("design-system payload missing workspace id %s", s.DocID())
	}
	badWSURI := "paprika://workspace/no-such-ws/design-system"
	_, _, badDS := c.post(
		modernHeaders("resources/read", encodeHeaderValue(badWSURI)),
		`{"jsonrpc":"2.0","id":9,"method":"resources/read","params":{"uri":"`+badWSURI+`",`+modernMeta+`}}`,
	)
	if errCode(badDS) != codeInvalidParams {
		t.Fatalf("unknown workspace resource: want -32602, got %s", jsonv.Stringify(badDS, ""))
	}
}

func TestSkillsPaginationAndStdio(t *testing.T) {
	s, _ := openTemp(t)
	h := newSDKHTTPHandlerWithConfig(s, nil, nil, sdkServerConfig{SkillsPageSize: 2})
	srv := httptest.NewServer(h)
	defer srv.Close()

	c := mcpHTTP{t: t, url: srv.URL}
	// Route directly to root of httptest server by wrapping post helper.
	postAt := func(method, body string) *jsonv.Object {
		req, _ := http.NewRequest("POST", srv.URL, strings.NewReader(body))
		req.Header.Set("Accept", "application/json, text/event-stream")
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("MCP-Protocol-Version", "2026-07-28")
		req.Header.Set("Mcp-Method", method)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(res.Body)
		v, err := jsonv.Parse(buf.Bytes())
		if err != nil {
			t.Fatalf("parse %q: %v", buf.String(), err)
		}
		return v.(*jsonv.Object)
	}
	_ = c

	// Page through all 6 skills 2 at a time.
	var seen []string
	cursor := ""
	for range 10 {
		params := modernMeta
		if cursor != "" {
			params = `"cursor":"` + cursor + `",` + modernMeta
		}
		res := postAt("skills/list", `{"jsonrpc":"2.0","id":1,"method":"skills/list","params":{`+params+`}}`)
		r := res.Obj("result")
		for _, item := range r.Arr("skills") {
			seen = append(seen, item.(*jsonv.Object).Str("uri"))
		}
		cursor = r.Str("nextCursor")
		if cursor == "" {
			break
		}
	}
	if len(seen) != 6 {
		t.Fatalf("paginated skills count=%d, want 6: %v", len(seen), seen)
	}

	// Invalid cursor rejected with -32602.
	bad := postAt("skills/list", `{"jsonrpc":"2.0","id":2,"method":"skills/list","params":{"cursor":"bogus",`+modernMeta+`}}`)
	if errCode(bad) != codeInvalidParams {
		t.Fatalf("invalid skills cursor: %s", jsonv.Stringify(bad, ""))
	}

	// Verify stdio path for skills/list + skills/get.
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"skills/list","params":{` + modernMeta + `}}`,
		`{"jsonrpc":"2.0","id":2,"method":"skills/get","params":{"uri":"skill://paprika/visual-styles/SKILL.md",` + modernMeta + `}}`,
	}, "\n") + "\n"
	var out bytes.Buffer
	if err := ServeStdio(context.Background(), NewMCP(s, "agent:stdio", nil), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 || !strings.Contains(lines[0], `"skills"`) || !strings.Contains(lines[1], `"visual-styles"`) {
		t.Fatalf("stdio skills output: %v", lines)
	}
}
