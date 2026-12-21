package server

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/contract"
)

var forbiddenDescJargon = regexp.MustCompile(`(?i)\b(ADR\s*\d+|F2P|Chromium|Canvas UI for this is separate)\b`)

func checkNestedParamDescs(t *testing.T, path string, schema map[string]any) {
	t.Helper()
	if props, ok := schema["properties"].(map[string]any); ok {
		for k, raw := range props {
			sub, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			p := path + "." + k
			desc, _ := sub["description"].(string)
			if strings.TrimSpace(desc) == "" {
				t.Errorf("%s: missing description", p)
			}
			checkNestedParamDescs(t, p, sub)
		}
	}
	if items, ok := schema["items"].(map[string]any); ok {
		checkNestedParamDescs(t, path+"[]", items)
	} else if itemsList, ok := schema["items"].([]any); ok {
		for i, raw := range itemsList {
			if sub, ok := raw.(map[string]any); ok {
				checkNestedParamDescs(t, path+"["+string(rune('0'+i))+"]", sub)
			}
		}
	}
	for _, comb := range []string{"oneOf", "anyOf", "allOf"} {
		if list, ok := schema[comb].([]any); ok {
			for i, raw := range list {
				if sub, ok := raw.(map[string]any); ok {
					checkNestedParamDescs(t, path+"."+comb+"["+string(rune('0'+i))+"]", sub)
				}
			}
		}
	}
	if ap, ok := schema["additionalProperties"].(map[string]any); ok {
		checkNestedParamDescs(t, path+".*", ap)
	}
}

func TestEveryToolParamHasDescription(t *testing.T) {
	var c struct {
		Tools []struct {
			Name        string         `json:"name"`
			Description string         `json:"description"`
			InputSchema map[string]any `json:"inputSchema"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(contract.MCP, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Tools) == 0 {
		t.Fatal("contract has no tools")
	}
	for _, tool := range c.Tools {
		desc := strings.TrimSpace(tool.Description)
		if desc == "" {
			t.Errorf("%s: missing description", tool.Name)
		}
		if len(desc) > 400 {
			t.Errorf("%s: description length %d exceeds 400 chars", tool.Name, len(desc))
		}
		if m := forbiddenDescJargon.FindString(desc); m != "" {
			t.Errorf("%s: description contains forbidden internal jargon %q", tool.Name, m)
		}
		checkNestedParamDescs(t, tool.Name, tool.InputSchema)
	}
}
