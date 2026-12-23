package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/contract"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type contractAnnotations struct {
	ReadOnlyHint    *bool `json:"readOnlyHint"`
	DestructiveHint *bool `json:"destructiveHint"`
	IdempotentHint  *bool `json:"idempotentHint"`
	OpenWorldHint   *bool `json:"openWorldHint"`
}

func TestEveryToolCarriesAnnotations(t *testing.T) {
	var c struct {
		Tools []struct {
			Name        string               `json:"name"`
			Annotations *contractAnnotations `json:"annotations"`
			Execution   any                  `json:"execution"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(contract.MCP, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Tools) == 0 {
		t.Fatal("contract has no tools")
	}
	for _, tool := range c.Tools {
		if tool.Execution != nil {
			t.Errorf("%s: must not declare removed core execution field", tool.Name)
		}
		a := tool.Annotations
		if a == nil {
			t.Errorf("%s: missing annotations", tool.Name)
			continue
		}
		if a.ReadOnlyHint == nil || a.DestructiveHint == nil || a.IdempotentHint == nil || a.OpenWorldHint == nil {
			t.Errorf("%s: must explicitly set all four boolean hints (readOnlyHint, destructiveHint, idempotentHint, openWorldHint)", tool.Name)
			continue
		}
		if *a.ReadOnlyHint {
			if *a.DestructiveHint {
				t.Errorf("%s: a read-only tool must set destructiveHint: false", tool.Name)
			}
			if !*a.IdempotentHint {
				t.Errorf("%s: a read-only tool must set idempotentHint: true", tool.Name)
			}
		}
	}
}

func TestAnnotationsOfKnownTools(t *testing.T) {
	var c struct {
		Tools []struct {
			Name        string              `json:"name"`
			Annotations contractAnnotations `json:"annotations"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(contract.MCP, &c); err != nil {
		t.Fatal(err)
	}
	byName := map[string]contractAnnotations{}
	for _, tool := range c.Tools {
		byName[tool.Name] = tool.Annotations
	}
	cases := []struct {
		name                                         string
		readOnly, destructive, idempotent, openWorld bool
	}{
		{"get_nodes", true, false, true, false},
		{"analyze_image", true, false, true, true},
		{"wait_for_events", true, false, true, false},
		{"create_nodes", false, true, false, false},
		{"create_page", false, false, false, false},
		{"create_library", false, true, false, false},
		{"import_document", false, false, false, false},
		{"import_markup", false, false, false, false},
		{"import_image", false, true, false, true},
		{"import_font", false, false, true, true},
		{"update_nodes", false, true, false, false},
		{"delete_nodes", false, true, false, false},
		{"delete_workspace", false, true, false, false},
		{"manage_library", false, true, false, false},
		{"edit_rig", false, true, false, false},
		{"edit_path", false, true, false, false},
		{"set_tokens", false, true, true, false},
		{"step_history", false, true, false, false},
		{"manage_workspace", false, true, true, true},
		{"render_screenshot", false, true, true, true},
		{"compare_reference", false, true, false, true},
		{"export_sprite", false, true, true, true},
	}
	for _, tc := range cases {
		a, ok := byName[tc.name]
		if !ok {
			t.Fatalf("%s not in the contract", tc.name)
		}
		if a.ReadOnlyHint == nil || a.DestructiveHint == nil || a.IdempotentHint == nil || a.OpenWorldHint == nil {
			t.Fatalf("%s: missing one or more hints", tc.name)
		}
		if *a.ReadOnlyHint != tc.readOnly || *a.DestructiveHint != tc.destructive || *a.IdempotentHint != tc.idempotent || *a.OpenWorldHint != tc.openWorld {
			t.Errorf("%s: got (%v,%v,%v,%v), want (%v,%v,%v,%v)",
				tc.name, *a.ReadOnlyHint, *a.DestructiveHint, *a.IdempotentHint, *a.OpenWorldHint,
				tc.readOnly, tc.destructive, tc.idempotent, tc.openWorld)
		}
	}
}

func TestToolsListWirePreservesExplicitFalseHints(t *testing.T) {
	c, _ := startMCPHTTP(t)

	code, _, legacy := c.post(nil, `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`)
	if code != 200 {
		t.Fatalf("legacy tools/list status = %d", code)
	}
	legacyWire := jsonv.Stringify(legacy, "")
	for _, want := range []string{`"readOnlyHint":false`, `"destructiveHint":false`, `"idempotentHint":false`, `"openWorldHint":false`} {
		if !strings.Contains(legacyWire, want) {
			t.Fatalf("legacy tools/list wire JSON missing %s", want)
		}
	}
	if strings.Contains(legacyWire, `"execution"`) {
		t.Fatalf("legacy tools/list wire JSON must not contain execution")
	}

	code, _, modern := c.post(modernHeaders("tools/list", ""), `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{`+modernMeta+`}}`)
	if code != 200 {
		t.Fatalf("modern tools/list status = %d", code)
	}
	modernWire := jsonv.Stringify(modern, "")
	for _, want := range []string{`"readOnlyHint":false`, `"destructiveHint":false`, `"idempotentHint":false`, `"openWorldHint":false`} {
		if !strings.Contains(modernWire, want) {
			t.Fatalf("modern tools/list wire JSON missing %s", want)
		}
	}
	if strings.Contains(modernWire, `"execution"`) {
		t.Fatalf("modern tools/list wire JSON must not contain execution")
	}
}
