package verify

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

var (
	tokenRefRe = regexp.MustCompile(`\$[A-Za-z0-9._-]+`)
	assetRefRe = regexp.MustCompile(`asset://[A-Za-z0-9._-]+`)
)

// BytesHash returns "sha256:<hex>" for raw bytes (e.g. a rendered reference PNG).
func BytesHash(data []byte) string {
	sum := sha256.Sum256(data)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// FrameHash computes a deterministic SHA-256 fingerprint of the frame's complete visual
// definition: its transitive node closure (children, instanceOf components, slot nodes),
// all transitively referenced tokens and modes (including the active render mode),
// referenced workspace assets, used workspace fonts, frameId, mode, and scale.
//
// Edits to unrelated frames or pages do not change FrameHash; any visual edit to the
// frame, its instances, or its tokens changes FrameHash immediately.
func FrameHash(doc *core.Document, frameID, mode string, scale float64) (string, error) {
	if doc == nil {
		return "", fmt.Errorf("verify: document is nil")
	}
	root := core.GetNode(doc, frameID)
	if root == nil {
		return "", fmt.Errorf(`verify: frame %q does not exist in document`, frameID)
	}
	if scale <= 0 {
		scale = 1
	}

	// 1. Collect transitive node closure: descendants, instanceOf masters, and slot nodes.
	keep := map[string]bool{}
	var addNode func(id string)
	addNode = func(id string) {
		if id == "" || keep[id] {
			return
		}
		n := core.GetNode(doc, id)
		if n == nil {
			return
		}
		keep[id] = true
		for _, c := range n.Strings("children") {
			addNode(c)
		}
		if src := n.Str("instanceOf"); src != "" {
			addNode(src)
		}
		if slots := n.Obj("slots"); slots != nil {
			for _, k := range slots.Keys() {
				for _, ref := range slots.Strings(k) {
					addNode(ref)
				}
			}
		}
	}
	addNode(frameID)

	nodeIDs := make([]string, 0, len(keep))
	for id := range keep {
		nodeIDs = append(nodeIDs, id)
	}
	slices.Sort(nodeIDs)

	// 2. Scan transitive token references, modes, asset refs, and referenced font families.
	tokenRefs := map[string]bool{}
	neededModes := map[string]bool{}
	if mode != "" {
		neededModes[mode] = true
	}
	assetRefs := map[string]bool{}
	fontFamilies := map[string]bool{}

	var scan func(v any)
	scan = func(v any) {
		switch t := v.(type) {
		case string:
			for _, m := range tokenRefRe.FindAllString(t, -1) {
				tokenRefs[m[1:]] = true
			}
			for _, m := range assetRefRe.FindAllString(t, -1) {
				assetRefs[strings.TrimPrefix(m, "asset://")] = true
			}
		case *jsonv.Object:
			for _, k := range t.Keys() {
				child, _ := t.Get(k)
				scan(child)
			}
		case []any:
			for _, x := range t {
				scan(x)
			}
		}
	}

	for _, id := range nodeIDs {
		n := core.GetNode(doc, id)
		scan(n)
		if m := n.Str("mode"); m != "" {
			neededModes[m] = true
		}
		if ff, ok := n.Get("fontFamily"); ok {
			if resolved := core.ResolvedFontFamily(doc, ff, mode); resolved != "" {
				if fam := core.FamilyName(resolved); fam != "" {
					fontFamilies[strings.ToLower(fam)] = true
				}
			}
		}
		if src := n.Str("src"); src != "" && !strings.HasPrefix(src, "asset://") && !strings.HasPrefix(src, "data:") {
			assetRefs[src] = true
		}
	}

	// Transitively follow token -> token chains across base tokens and needed modes.
	docTokens := core.Tokens(doc)
	docModes := core.Modes(doc)
	visitedTokens := map[string]bool{}
	for {
		added := false
		for name := range tokenRefs {
			if visitedTokens[name] {
				continue
			}
			visitedTokens[name] = true
			added = true
			if docTokens != nil {
				if v, ok := docTokens.Get(name); ok {
					scan(v)
				}
			}
			if docModes != nil {
				for m := range neededModes {
					if md := docModes.Obj(m); md != nil {
						if v, ok := md.Get(name); ok {
							scan(v)
						}
					}
				}
			}
		}
		if !added {
			break
		}
	}

	// Build canonical objects with sorted keys.
	nodesObj := jsonv.NewObject()
	for _, id := range nodeIDs {
		nodesObj.Set(id, canonicalize(core.GetNode(doc, id)))
	}

	tokenNames := make([]string, 0, len(tokenRefs))
	for name := range tokenRefs {
		tokenNames = append(tokenNames, name)
	}
	slices.Sort(tokenNames)

	tokensObj := jsonv.NewObject()
	if docTokens != nil {
		for _, name := range tokenNames {
			if v, ok := docTokens.Get(name); ok {
				tokensObj.Set(name, canonicalize(v))
			}
		}
	}

	modeNames := make([]string, 0, len(neededModes))
	for m := range neededModes {
		modeNames = append(modeNames, m)
	}
	slices.Sort(modeNames)

	modesObj := jsonv.NewObject()
	if docModes != nil {
		for _, m := range modeNames {
			md := docModes.Obj(m)
			if md == nil {
				continue
			}
			sub := jsonv.NewObject()
			for _, name := range tokenNames {
				if v, ok := md.Get(name); ok {
					sub.Set(name, canonicalize(v))
				}
			}
			if sub.Len() > 0 {
				modesObj.Set(m, sub)
			}
		}
	}

	assetsObj := jsonv.NewObject()
	if docAssets := core.Assets(doc); docAssets != nil && len(assetRefs) > 0 {
		assetNames := make([]string, 0, len(assetRefs))
		for k := range assetRefs {
			assetNames = append(assetNames, k)
		}
		slices.Sort(assetNames)
		for _, k := range assetNames {
			if v, ok := docAssets.Get(k); ok {
				assetsObj.Set(k, canonicalize(v))
			}
		}
	}

	fontsObj := jsonv.NewObject()
	if docFonts := core.Fonts(doc); docFonts != nil && docFonts.Len() > 0 {
		fKeys := slices.Clone(docFonts.Keys())
		slices.Sort(fKeys)
		for _, k := range fKeys {
			entry, ok := docFonts.Get(k)
			if !ok {
				continue
			}
			obj, isObj := entry.(*jsonv.Object)
			if !isObj {
				continue
			}
			if len(fontFamilies) == 0 || fontFamilies[strings.ToLower(strings.TrimSpace(obj.Str("family")))] {
				fontsObj.Set(k, canonicalize(obj))
			}
		}
	}

	payload := jsonv.NewObject(
		"schemaVersion", float64(SchemaVersion),
		"frameId", frameID,
		"mode", mode,
		"scale", scale,
		"nodes", nodesObj,
		"tokens", tokensObj,
		"modes", modesObj,
		"assets", assetsObj,
		"fonts", fontsObj,
	)
	return BytesHash([]byte(jsonv.Stringify(payload, ""))), nil
}

// canonicalize recursively clones a jsonv value with lexicographically sorted object keys.
func canonicalize(v any) any {
	switch t := v.(type) {
	case *jsonv.Object:
		if t == nil {
			return nil
		}
		keys := slices.Clone(t.Keys())
		slices.Sort(keys)
		out := jsonv.NewObject()
		for _, k := range keys {
			child, _ := t.Get(k)
			out.Set(k, canonicalize(child))
		}
		return out
	case []any:
		out := make([]any, len(t))
		for i, item := range t {
			out[i] = canonicalize(item)
		}
		return out
	default:
		return v
	}
}
