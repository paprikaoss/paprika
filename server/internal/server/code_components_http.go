package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const (
	codeCompMaxScanFiles   = 500
	codeCompMaxComponents  = 200
	codeCompMaxFileBytes   = 512 << 10 // 512 KiB
	codeCompBundleTimeout  = 3 * time.Second
	codeCompMaxBundleCache = 64
)

var (
	codeCompScanSchema = z.Object(
		z.Field{Name: "dir", Schema: z.Optional(z.String().Max(512))},
	)
	codeCompSkipDirs = map[string]bool{
		".git": true, "node_modules": true, "dist": true, "build": true,
		".next": true, ".nuxt": true, ".turbo": true, ".svelte-kit": true,
		"coverage": true, ".toolbelt": true, "target": true, "vendor": true,
		"__pycache__": true, ".cache": true,
	}
	codeCompBundleCacheMu sync.Mutex
	codeCompBundleCache   = map[string]codeCompBundleEntry{}
)

type codeCompBundleEntry struct {
	modTime int64
	size    int64
	code    string
	errMsg  string
}

type CodeComponentPropInfo struct {
	Name         string `json:"name"`
	Type         string `json:"type"`
	DefaultValue any    `json:"defaultValue,omitempty"`
}

type CodeComponentInfo struct {
	Name       string                  `json:"name"`
	ModulePath string                  `json:"modulePath"`
	Framework  string                  `json:"framework"`
	ExportKind string                  `json:"exportKind"`
	Props      []CodeComponentPropInfo `json:"props"`
	PreviewURL string                  `json:"previewUrl"`
}

func resolveAllowedCodeRoot(rawDir string) (string, []string, error) {
	dirs, err := importDirs()
	if err != nil {
		return "", nil, err
	}
	trimmed := strings.TrimSpace(rawDir)
	if trimmed == "" {
		return dirs[0], dirs, nil
	}
	if strings.Contains(trimmed, "\x00") {
		return "", dirs, fmt.Errorf("invalid directory path")
	}
	var candidate string
	if filepath.IsAbs(trimmed) {
		candidate = filepath.Clean(trimmed)
	} else {
		candidate = filepath.Join(dirs[0], trimmed)
	}
	abs, err := filepath.Abs(candidate)
	if err != nil {
		return "", dirs, fmt.Errorf("invalid directory path")
	}
	realPath, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", dirs, fmt.Errorf("directory not found under allowed roots (%s)", ImportDirsEnv)
	}
	allowed := false
	for _, d := range dirs {
		if within(d, realPath) {
			allowed = true
			break
		}
	}
	if !allowed {
		return "", dirs, fmt.Errorf("directory is outside allowed roots (%s)", ImportDirsEnv)
	}
	info, err := os.Stat(realPath)
	if err != nil || !info.IsDir() {
		return "", dirs, fmt.Errorf("path is not a readable directory")
	}
	return realPath, dirs, nil
}

func isPascalIdent(s string) bool {
	if s == "" {
		return false
	}
	r0 := rune(s[0])
	if !unicode.IsUpper(r0) {
		return false
	}
	for _, r := range s[1:] {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' {
			return false
		}
	}
	return true
}

func isPropIdent(s string) bool {
	if s == "" || len(s) > 80 {
		return false
	}
	for i, r := range s {
		if i == 0 && !unicode.IsLetter(r) && r != '_' && r != '$' {
			return false
		}
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' && r != '$' {
			return false
		}
	}
	return true
}

func readIdent(src string, start int) (string, int) {
	i := start
	for i < len(src) && (src[i] == ' ' || src[i] == '\t') {
		i++
	}
	s := i
	for i < len(src) {
		c := src[i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '$' {
			i++
		} else {
			break
		}
	}
	return src[s:i], i
}

// extractExportedComponents scans TS/JSX source in linear O(n) time without backtracking regexes.
func extractExportedComponents(src string) []struct{ name, exportKind string } {
	var found []struct{ name, exportKind string }
	seen := map[string]bool{}
	add := func(name, kind string) {
		if !isPascalIdent(name) || seen[name] {
			return
		}
		seen[name] = true
		found = append(found, struct{ name, exportKind string }{name, kind})
	}
	for line := range strings.SplitSeq(src, "\n") {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "export ") {
			continue
		}
		rest := strings.TrimSpace(strings.TrimPrefix(trimmed, "export "))
		exportKind := "named"
		if strings.HasPrefix(rest, "default ") {
			exportKind = "default"
			rest = strings.TrimSpace(strings.TrimPrefix(rest, "default "))
		}
		switch {
		case strings.HasPrefix(rest, "function "):
			name, _ := readIdent(rest, len("function "))
			add(name, exportKind)
		case strings.HasPrefix(rest, "async function "):
			name, _ := readIdent(rest, len("async function "))
			add(name, exportKind)
		case strings.HasPrefix(rest, "const "):
			name, after := readIdent(rest, len("const "))
			tail := strings.TrimSpace(rest[after:])
			if strings.Contains(tail, "=>") || strings.Contains(tail, "memo(") || strings.Contains(tail, "forwardRef(") || strings.Contains(tail, "function") {
				add(name, exportKind)
			}
		case strings.HasPrefix(rest, "class "):
			name, _ := readIdent(rest, len("class "))
			add(name, exportKind)
		}
	}
	return found
}

// extractTSProps infers simple prop names & scalar types from `<Name>Props` or `Props` blocks in linear time.
func extractTSProps(src, compName string) []CodeComponentPropInfo {
	var props []CodeComponentPropInfo
	seen := map[string]bool{}
	markers := []string{
		"interface " + compName + "Props",
		"type " + compName + "Props",
		"interface Props",
		"type Props",
	}
	for _, marker := range markers {
		idx := strings.Index(src, marker)
		if idx < 0 {
			continue
		}
		open := strings.IndexByte(src[idx:], '{')
		if open < 0 {
			continue
		}
		bodyStart := idx + open + 1
		depth := 1
		bodyEnd := bodyStart
		for bodyEnd < len(src) && depth > 0 {
			switch src[bodyEnd] {
			case '{':
				depth++
			case '}':
				depth--
			}
			bodyEnd++
		}
		if depth != 0 {
			continue
		}
		block := src[bodyStart : bodyEnd-1]
		for line := range strings.SplitSeq(block, "\n") {
			t := strings.TrimSpace(line)
			if t == "" || strings.HasPrefix(t, "//") || strings.HasPrefix(t, "/*") || strings.HasPrefix(t, "*") {
				continue
			}
			colon := strings.IndexByte(t, ':')
			if colon <= 0 {
				continue
			}
			rawName := strings.TrimSuffix(strings.TrimSpace(t[:colon]), "?")
			if !isPropIdent(rawName) || rawName == "children" || rawName == "className" || rawName == "style" || seen[rawName] {
				continue
			}
			rawType := strings.ToLower(strings.TrimSpace(strings.TrimRight(t[colon+1:], ";,")))
			propType := "string"
			var defVal any = ""
			switch {
			case strings.Contains(rawType, "boolean"):
				propType = "boolean"
				defVal = false
			case strings.Contains(rawType, "number"):
				propType = "number"
				defVal = 0
			case strings.Contains(rawType, "=>") || strings.Contains(rawType, "function") || strings.Contains(rawType, "reactnode"):
				continue
			}
			seen[rawName] = true
			props = append(props, CodeComponentPropInfo{Name: rawName, Type: propType, DefaultValue: defVal})
			if len(props) >= 16 {
				return props
			}
		}
		if len(props) > 0 {
			return props
		}
	}
	return props
}

// extractHTMLProps scans `data-prop="name"` and `{{name}}` placeholders in linear time.
func extractHTMLProps(src string) []CodeComponentPropInfo {
	var props []CodeComponentPropInfo
	seen := map[string]bool{}
	add := func(name string) {
		name = strings.TrimSpace(name)
		if !isPropIdent(name) || seen[name] || len(props) >= 16 {
			return
		}
		seen[name] = true
		props = append(props, CodeComponentPropInfo{Name: name, Type: "string", DefaultValue: ""})
	}
	// Scan {{field}} placeholders.
	pos := 0
	for pos < len(src) {
		start := strings.Index(src[pos:], "{{")
		if start < 0 {
			break
		}
		start += pos
		end := strings.Index(src[start+2:], "}}")
		if end < 0 {
			break
		}
		end += start + 2
		inner := src[start+2 : end]
		if !strings.ContainsAny(inner, "{}") {
			add(inner)
		}
		pos = end + 2
	}
	// Scan data-prop="name".
	pos = 0
	for pos < len(src) {
		idx := strings.Index(src[pos:], `data-prop="`)
		if idx < 0 {
			break
		}
		valStart := pos + idx + len(`data-prop="`)
		end := strings.IndexByte(src[valStart:], '"')
		if end < 0 {
			break
		}
		add(src[valStart : valStart+end])
		pos = valStart + end + 1
	}
	return props
}

func pascalFromFilename(file string) string {
	stem := strings.TrimSuffix(filepath.Base(file), filepath.Ext(file))
	var b strings.Builder
	upper := true
	for _, r := range stem {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			upper = true
			continue
		}
		if upper {
			b.WriteRune(unicode.ToUpper(r))
			upper = false
		} else {
			b.WriteRune(r)
		}
	}
	out := b.String()
	if !isPascalIdent(out) {
		return "Component"
	}
	return out
}

func buildCodePreviewURL(dirParam, modulePath, compName string) string {
	q := url.Values{}
	if dirParam != "" {
		q.Set("dir", dirParam)
	}
	q.Set("module", modulePath)
	if compName != "" {
		q.Set("component", compName)
	}
	return "/api/code-components/preview?" + q.Encode()
}

func scanCodeComponentsDir(root, dirParam string) ([]CodeComponentInfo, error) {
	rootFS, err := os.OpenRoot(root)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rootFS.Close() }()

	var components []CodeComponentInfo
	scanned := 0
	err = filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			// Skip unreadable entries during discovery.
			return fs.SkipDir
		}
		if d.IsDir() {
			if p != root && (codeCompSkipDirs[d.Name()] || strings.HasPrefix(d.Name(), ".")) {
				return filepath.SkipDir
			}
			return nil
		}
		if scanned >= codeCompMaxScanFiles || len(components) >= codeCompMaxComponents {
			return filepath.SkipAll
		}
		name := d.Name()
		lower := strings.ToLower(name)
		if strings.HasSuffix(lower, ".d.ts") || strings.Contains(lower, ".test.") || strings.Contains(lower, ".spec.") {
			return nil
		}
		ext := strings.ToLower(filepath.Ext(name))
		if ext != ".tsx" && ext != ".jsx" && ext != ".html" && ext != ".htm" {
			return nil
		}
		scanned++
		info, infoErr := d.Info()
		if infoErr != nil {
			return nil //nolint:nilerr // unreadable file skipped during repo scan
		}
		if info.Size() > codeCompMaxFileBytes {
			return nil
		}
		rel, relErr := filepath.Rel(root, p)
		if relErr != nil {
			return nil //nolint:nilerr // skip non-relative path
		}
		modPath := filepath.ToSlash(rel)
		data, readErr := rootFS.ReadFile(rel)
		if readErr != nil {
			return nil //nolint:nilerr // skip unreadable/escaped symlink file
		}
		text := string(data)
		if ext == ".html" || ext == ".htm" {
			compName := pascalFromFilename(name)
			components = append(components, CodeComponentInfo{
				Name:       compName,
				ModulePath: modPath,
				Framework:  "html",
				ExportKind: "default",
				Props:      extractHTMLProps(text),
				PreviewURL: buildCodePreviewURL(dirParam, modPath, compName),
			})
			return nil
		}
		framework := "react"
		if strings.Contains(lower, ".stories.") {
			framework = "storybook"
		}
		exported := extractExportedComponents(text)
		for _, exp := range exported {
			if len(components) >= codeCompMaxComponents {
				break
			}
			components = append(components, CodeComponentInfo{
				Name:       exp.name,
				ModulePath: modPath,
				Framework:  framework,
				ExportKind: exp.exportKind,
				Props:      extractTSProps(text, exp.name),
				PreviewURL: buildCodePreviewURL(dirParam, modPath, exp.name),
			})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	slices.SortFunc(components, func(a, b CodeComponentInfo) int {
		if c := strings.Compare(a.Name, b.Name); c != 0 {
			return c
		}
		return strings.Compare(a.ModulePath, b.ModulePath)
	})
	return components, nil
}

func handleCodeComponentsScan(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	parsed, ok := parseJSON(c, codeCompScanSchema)
	if !ok {
		return
	}
	dirParam := strings.TrimSpace(parsed.Str("dir"))
	root, dirs, err := resolveAllowedCodeRoot(dirParam)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	components, err := scanCodeComponentsDir(root, dirParam)
	if err != nil {
		send(c.Writer, 500, errBody("failed scanning repository"), "")
		return
	}
	if components == nil {
		components = []CodeComponentInfo{}
	}
	allowedBase := make([]string, 0, len(dirs))
	for _, d := range dirs {
		allowedBase = append(allowedBase, filepath.Base(d))
	}
	send(c.Writer, 200, jsonv.NewObject(
		"root", filepath.Base(root),
		"allowedRoots", jsonv.FromGo(allowedBase),
		"components", jsonv.FromGo(components),
	), "")
}

func findEsbuildBinary(repoRoot string) string {
	local := filepath.Join(repoRoot, "node_modules", ".bin", "esbuild")
	if info, err := os.Stat(local); err == nil && !info.IsDir() {
		return local
	}
	if p, err := exec.LookPath("esbuild"); err == nil {
		return p
	}
	return ""
}

func tryBundleCodeComponent(ctx context.Context, repoRoot, filePath string) (string, string) {
	info, err := os.Stat(filePath)
	if err != nil {
		return "", "file unavailable"
	}
	key := repoRoot + "\x00" + filePath
	codeCompBundleCacheMu.Lock()
	if cached, ok := codeCompBundleCache[key]; ok && cached.modTime == info.ModTime().UnixNano() && cached.size == info.Size() {
		codeCompBundleCacheMu.Unlock()
		return cached.code, cached.errMsg
	}
	codeCompBundleCacheMu.Unlock()

	bin := findEsbuildBinary(repoRoot)
	if bin == "" {
		return "", "esbuild not installed (using structural preview; connect a Vite/Storybook URL for full runtime)"
	}
	bctx, cancel := context.WithTimeout(ctx, codeCompBundleTimeout)
	defer cancel()
	// #nosec G204 -- bin is resolved from repo node_modules/.bin or PATH, filePath is symlink-verified inside PAPRIKA_IMPORT_DIRS.
	cmd := exec.CommandContext(bctx, bin, filePath, "--bundle", "--format=esm", "--jsx=automatic", "--platform=browser", "--external:react", "--external:react-dom", "--external:react/jsx-runtime")
	cmd.Dir = repoRoot
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err = cmd.Run()
	code := ""
	errMsg := ""
	if err != nil {
		errMsg = strings.TrimSpace(stderr.String())
		if errMsg == "" {
			errMsg = err.Error()
		}
		if len(errMsg) > 240 {
			errMsg = errMsg[:240]
		}
	} else {
		code = stdout.String()
	}

	codeCompBundleCacheMu.Lock()
	if len(codeCompBundleCache) >= codeCompMaxBundleCache {
		clear(codeCompBundleCache)
	}
	codeCompBundleCache[key] = codeCompBundleEntry{
		modTime: info.ModTime().UnixNano(),
		size:    info.Size(),
		code:    code,
		errMsg:  errMsg,
	}
	codeCompBundleCacheMu.Unlock()
	return code, errMsg
}

func renderHTMLComponentPreview(rawHTML, propsJSON, theme string) string {
	bg := "#ffffff"
	fg := "#111827"
	if theme == "dark" {
		bg = "#141827"
		fg = "#f3f4f6"
	}
	safeProps := "{}"
	if propsJSON != "" && json.Valid([]byte(propsJSON)) {
		safeProps = propsJSON
	}
	// Escape </script> so inline JSON cannot break out of script tags.
	safeProps = strings.ReplaceAll(safeProps, "</", `<\/`)
	return fmt.Sprintf(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%%; height: 100%%; background: %s; color: %s; font-family: Inter, system-ui, sans-serif; box-sizing: border-box; }
  #paprika-root { width: 100%%; height: 100%%; }
</style>
</head>
<body>
<div id="paprika-root">%s</div>
<script>
(function() {
  var root = document.getElementById("paprika-root");
  var template = root.innerHTML;
  function applyProps(props) {
    window.__PAPRIKA_PROPS__ = props || {};
    var html = template;
    Object.keys(window.__PAPRIKA_PROPS__).forEach(function(k) {
      var v = window.__PAPRIKA_PROPS__[k];
      var str = v === null || v === undefined ? "" : String(v);
      html = html.split("{{" + k + "}}").join(str.replace(/[&<>"]/g, function(c) {
        return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];
      }));
    });
    root.innerHTML = html;
    root.querySelectorAll("[data-prop]").forEach(function(el) {
      var key = el.getAttribute("data-prop");
      if (key && Object.prototype.hasOwnProperty.call(window.__PAPRIKA_PROPS__, key)) {
        el.textContent = String(window.__PAPRIKA_PROPS__[key] ?? "");
      }
    });
  }
  applyProps(%s);
  window.addEventListener("message", function(ev) {
    if (ev.data && ev.data.type === "paprika:props") applyProps(ev.data.props);
  });
})();
</script>
</body>
</html>`, bg, fg, rawHTML, safeProps)
}

func renderCodeCardPreview(compName, modulePath, propsJSON, theme, note string) string {
	bg, cardBg, border, fg, muted, badgeBg, badgeFg := "#f8fafc", "#ffffff", "#e2e8f0", "#0f172a", "#475569", "#e0f2fe", "#0369a1"
	if theme == "dark" {
		bg, cardBg, border, fg, muted, badgeBg, badgeFg = "#0f172a", "#1e293b", "#334155", "#f8fafc", "#94a3b8", "#1e3a5f", "#7dd3fc"
	}
	safeProps := "{}"
	if propsJSON != "" && json.Valid([]byte(propsJSON)) {
		safeProps = propsJSON
	}
	safeProps = strings.ReplaceAll(safeProps, "</", `<\/`)
	return fmt.Sprintf(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%%; height: 100%%; background: %s; color: %s; font: 13px/1.4 Inter, system-ui, sans-serif; display: flex; align-items: stretch; }
  .card { flex: 1; display: flex; flex-direction: column; gap: 8px; padding: 12px; background: %s; border: 1px solid %s; border-radius: 8px; overflow: hidden; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .name { font-weight: 700; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 13px; }
  .badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: %s; color: %s; }
  .path { font-size: 11px; color: %s; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .props { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
  .chip { font-size: 11px; font-family: ui-monospace, monospace; padding: 2px 6px; border-radius: 4px; border: 1px solid %s; }
  .note { margin-top: auto; font-size: 11px; color: %s; }
</style>
</head>
<body>
<div class="card">
  <div class="head">
    <span class="name">&lt;%s /&gt;</span>
    <span class="badge">CODE</span>
  </div>
  <div class="path">%s</div>
  <div id="props" class="props"></div>
  <div class="note">%s</div>
</div>
<script>
(function() {
  var box = document.getElementById("props");
  function renderProps(p) {
    box.textContent = "";
    var entries = Object.entries(p || {});
    entries.forEach(function(pair) {
      var el = document.createElement("span");
      el.className = "chip";
      el.textContent = pair[0] + "=" + JSON.stringify(pair[1]);
      box.appendChild(el);
    });
  }
  renderProps(%s);
  window.addEventListener("message", function(ev) {
    if (ev.data && ev.data.type === "paprika:props") renderProps(ev.data.props);
  });
})();
</script>
</body>
</html>`, bg, fg, cardBg, border, badgeBg, badgeFg, muted, border, muted, html.EscapeString(compName), html.EscapeString(modulePath), html.EscapeString(note), safeProps)
}

func handleCodeComponentsPreview(c *gin.Context) {
	if c.Request.Method != http.MethodGet {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	dirParam := strings.TrimSpace(c.Query("dir"))
	moduleParam := strings.TrimSpace(c.Query("module"))
	compName := strings.TrimSpace(c.Query("component"))
	propsJSON := strings.TrimSpace(c.Query("props"))
	theme := strings.TrimSpace(c.Query("theme"))

	if moduleParam == "" || strings.Contains(moduleParam, "..") || strings.Contains(moduleParam, `\`) || strings.HasPrefix(moduleParam, "/") {
		send(c.Writer, 400, errBody("invalid module path"), "")
		return
	}
	cleanMod := path.Clean(moduleParam)
	if cleanMod == "." || strings.HasPrefix(cleanMod, "../") {
		send(c.Writer, 400, errBody("invalid module path"), "")
		return
	}

	root, _, err := resolveAllowedCodeRoot(dirParam)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	full := filepath.Join(root, filepath.FromSlash(cleanMod))
	realFile, err := filepath.EvalSymlinks(full)
	if err != nil || !within(root, realFile) {
		send(c.Writer, 404, errBody("component file not found inside allowed root"), "")
		return
	}
	info, err := os.Stat(realFile)
	if err != nil || info.IsDir() || info.Size() > codeCompMaxFileBytes {
		send(c.Writer, 404, errBody("component file unreadable or exceeds 512 KiB"), "")
		return
	}

	ext := strings.ToLower(filepath.Ext(realFile))
	if ext != ".html" && ext != ".htm" && ext != ".svg" && ext != ".tsx" && ext != ".jsx" && ext != ".js" && ext != ".mjs" {
		send(c.Writer, 400, errBody("unsupported component file extension"), "")
		return
	}
	data, err := os.ReadFile(realFile)
	if err != nil {
		send(c.Writer, 500, errBody("failed reading component file"), "")
		return
	}

	if compName == "" {
		compName = pascalFromFilename(realFile)
	}
	c.Writer.Header().Set("content-type", "text/html; charset=utf-8")
	c.Writer.Header().Set("cache-control", "no-store")
	c.Writer.Header().Set("x-content-type-options", "nosniff")
	c.Writer.Header().Set("referrer-policy", "no-referrer")

	if ext == ".html" || ext == ".htm" || ext == ".svg" {
		c.Writer.WriteHeader(200)
		_, _ = c.Writer.Write([]byte(renderHTMLComponentPreview(string(data), propsJSON, theme)))
		return
	}

	// For TS/JSX components: try optional esbuild check (metadata) and render live interactive preview card.
	_, bundleNote := tryBundleCodeComponent(c.Request.Context(), root, realFile)
	note := "Live props synced from Paprika Inspector."
	if bundleNote != "" {
		note = bundleNote
	}
	c.Writer.WriteHeader(200)
	_, _ = c.Writer.Write([]byte(renderCodeCardPreview(compName, cleanMod, propsJSON, theme, note)))
}
