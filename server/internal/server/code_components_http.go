package server

import (
	"bytes"
	"fmt"
	"html/template"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const (
	codeCompMaxScanFiles  = 500
	codeCompMaxComponents = 200
	codeCompMaxFileBytes  = 512 << 10 // 512 KiB
	codeCompMaxScanDirs   = 500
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
	codeCardPreviewTmpl = template.Must(template.New("code-card").Parse(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: {{.Bg}}; color: {{.Fg}}; font: 13px/1.4 Inter, system-ui, sans-serif; display: flex; align-items: stretch; }
  .card { flex: 1; display: flex; flex-direction: column; gap: 8px; padding: 12px; background: {{.CardBg}}; border: 1px solid {{.Border}}; border-radius: 8px; overflow: hidden; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .name { font-weight: 700; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 13px; }
  .badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: {{.BadgeBg}}; color: {{.BadgeFg}}; }
  .path { font-size: 11px; color: {{.Muted}}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .props { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
  .chip { font-size: 11px; font-family: ui-monospace, monospace; padding: 2px 6px; border-radius: 4px; border: 1px solid {{.Border}}; }
  .note { margin-top: auto; font-size: 11px; color: {{.Muted}}; }
</style>
</head>
<body>
<div class="card">
  <div class="head">
    <span class="name">&lt;{{.CompName}} /&gt;</span>
    <span class="badge">CODE</span>
  </div>
  <div class="path">{{.ModulePath}}</div>
  <div id="props" class="props"></div>
  <div class="note">Live props synced from Paprika Inspector. Connect a Storybook or Vite preview URL for full runtime styling.</div>
</div>
<script>
(function() {
  var box = document.getElementById("props");
  function renderProps(p) {
    box.textContent = "";
    if (!p || typeof p !== "object") return;
    Object.keys(p).sort().forEach(function(k) {
      var el = document.createElement("span");
      el.className = "chip";
      el.textContent = k + "=" + JSON.stringify(p[k]);
      box.appendChild(el);
    });
  }
  function parseQueryProps() {
    try {
      var raw = new URLSearchParams(window.location.search).get("props");
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }
  renderProps(parseQueryProps());
  window.addEventListener("message", function(ev) {
    if (ev.data && ev.data.type === "paprika:props") renderProps(ev.data.props);
  });
})();
</script>
</body>
</html>`))

	codeHTMLPreviewTmpl = template.Must(template.New("code-html").Parse(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: {{.Bg}}; color: {{.Fg}}; font-family: Inter, system-ui, sans-serif; box-sizing: border-box; }
  #paprika-root { width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="paprika-root">{{.Body}}</div>
<script>
(function() {
  var root = document.getElementById("paprika-root");
  var template = root.innerHTML;
  function applyProps(props) {
    window.__PAPRIKA_PROPS__ = props && typeof props === "object" ? props : {};
    var html = template;
    Object.keys(window.__PAPRIKA_PROPS__).forEach(function(k) {
      var v = window.__PAPRIKA_PROPS__[k];
      var str = v === null || v === undefined ? "" : String(v);
      var escaped = str.replace(/[&<>"]/g, function(c) {
        return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];
      });
      html = html.split("{{" + k + "}}").join(escaped);
    });
    root.innerHTML = html;
    root.querySelectorAll("[data-prop]").forEach(function(el) {
      var key = el.getAttribute("data-prop");
      if (key && Object.prototype.hasOwnProperty.call(window.__PAPRIKA_PROPS__, key)) {
        el.textContent = String(window.__PAPRIKA_PROPS__[key] ?? "");
      }
    });
  }
  function parseQueryProps() {
    try {
      var raw = new URLSearchParams(window.location.search).get("props");
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }
  applyProps(parseQueryProps());
  window.addEventListener("message", function(ev) {
    if (ev.data && ev.data.type === "paprika:props") applyProps(ev.data.props);
  });
})();
</script>
</body>
</html>`))
)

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

// openAllowedCodeRoot opens a kernel-confined os.Root inside PAPRIKA_IMPORT_DIRS.
// Any requested subdirectory is matched against directories discovered by walking
// the trusted os.Root so no user-supplied string ever flows into a host path API.
func openAllowedCodeRoot(rawDir string) (*os.Root, string, []string, error) {
	dirs, err := importDirs()
	if err != nil {
		return nil, "", nil, err
	}
	baseRoot, err := os.OpenRoot(dirs[0])
	if err != nil {
		return nil, "", dirs, fmt.Errorf("allowed root is not readable (%s)", ImportDirsEnv)
	}
	trimmed := strings.TrimSpace(rawDir)
	if trimmed == "" || trimmed == "." {
		return baseRoot, filepath.Base(dirs[0]), dirs, nil
	}
	if strings.Contains(trimmed, "\x00") || strings.Contains(trimmed, `\`) || strings.Contains(trimmed, "..") || strings.HasPrefix(trimmed, "/") {
		_ = baseRoot.Close()
		return nil, "", dirs, fmt.Errorf("directory must be a relative path under allowed roots (%s)", ImportDirsEnv)
	}
	wantRel := path.Clean(trimmed)
	if !fs.ValidPath(wantRel) || wantRel == "." {
		_ = baseRoot.Close()
		return nil, "", dirs, fmt.Errorf("invalid relative directory path")
	}

	// Discover the matching directory by walking the trusted os.Root; open the
	// discovered path value (not the raw request parameter).
	var matchedDir string
	visitedDirs := 0
	_ = fs.WalkDir(baseRoot.FS(), ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fs.SkipDir
		}
		if !d.IsDir() {
			return nil
		}
		if p != "." && (codeCompSkipDirs[d.Name()] || strings.HasPrefix(d.Name(), ".")) {
			return fs.SkipDir
		}
		visitedDirs++
		if visitedDirs > codeCompMaxScanDirs {
			return fs.SkipAll
		}
		if p == wantRel {
			matchedDir = p
			return fs.SkipAll
		}
		if p != "." && !strings.HasPrefix(wantRel, p+"/") {
			return fs.SkipDir
		}
		return nil
	})
	if matchedDir == "" {
		_ = baseRoot.Close()
		return nil, "", dirs, fmt.Errorf("directory not found under allowed roots (%s)", ImportDirsEnv)
	}
	subRoot, err := baseRoot.OpenRoot(matchedDir)
	_ = baseRoot.Close()
	if err != nil {
		return nil, "", dirs, fmt.Errorf("directory not readable under allowed roots (%s)", ImportDirsEnv)
	}
	return subRoot, path.Base(matchedDir), dirs, nil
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
	stem := strings.TrimSuffix(path.Base(file), path.Ext(file))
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

func isScannableCodeFile(name string) (string, bool) {
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, ".d.ts") || strings.Contains(lower, ".test.") || strings.Contains(lower, ".spec.") {
		return "", false
	}
	ext := strings.ToLower(path.Ext(name))
	if ext != ".tsx" && ext != ".jsx" && ext != ".html" && ext != ".htm" {
		return "", false
	}
	return ext, true
}

func scanCodeComponentsDir(rootFS *os.Root, dirParam string) ([]CodeComponentInfo, error) {
	var components []CodeComponentInfo
	scanned := 0
	err := fs.WalkDir(rootFS.FS(), ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fs.SkipDir
		}
		if d.IsDir() {
			if p != "." && (codeCompSkipDirs[d.Name()] || strings.HasPrefix(d.Name(), ".")) {
				return fs.SkipDir
			}
			return nil
		}
		if scanned >= codeCompMaxScanFiles || len(components) >= codeCompMaxComponents {
			return fs.SkipAll
		}
		ext, ok := isScannableCodeFile(d.Name())
		if !ok {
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
		data, readErr := rootFS.ReadFile(p)
		if readErr != nil {
			return nil //nolint:nilerr // unreadable or symlink-escaped file skipped
		}
		text := string(data)
		if ext == ".html" || ext == ".htm" {
			compName := pascalFromFilename(p)
			components = append(components, CodeComponentInfo{
				Name:       compName,
				ModulePath: p,
				Framework:  "html",
				ExportKind: "default",
				Props:      extractHTMLProps(text),
				PreviewURL: buildCodePreviewURL(dirParam, p, compName),
			})
			return nil
		}
		framework := "react"
		if strings.Contains(strings.ToLower(d.Name()), ".stories.") {
			framework = "storybook"
		}
		for _, exp := range extractExportedComponents(text) {
			if len(components) >= codeCompMaxComponents {
				break
			}
			components = append(components, CodeComponentInfo{
				Name:       exp.name,
				ModulePath: p,
				Framework:  framework,
				ExportKind: exp.exportKind,
				Props:      extractTSProps(text, exp.name),
				PreviewURL: buildCodePreviewURL(dirParam, p, exp.name),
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
	rootFS, rootLabel, dirs, err := openAllowedCodeRoot(dirParam)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	defer func() { _ = rootFS.Close() }()

	components, err := scanCodeComponentsDir(rootFS, dirParam)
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
		"root", rootLabel,
		"allowedRoots", jsonv.FromGo(allowedBase),
		"components", jsonv.FromGo(components),
	), "")
}

type codeCardTmplData struct {
	Bg         string
	Fg         string
	CardBg     string
	Border     string
	Muted      string
	BadgeBg    string
	BadgeFg    string
	CompName   string
	ModulePath string
}

type codeHTMLTmplData struct {
	Bg   string
	Fg   string
	Body template.HTML
}

// findScannedComponentFile walks the trusted os.Root and returns the matched file's
// discovered path and contents so no user-supplied path flows into file read APIs.
func findScannedComponentFile(rootFS *os.Root, wantModule string) (matchedPath string, ext string, data []byte, found bool) {
	scanned := 0
	_ = fs.WalkDir(rootFS.FS(), ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fs.SkipDir
		}
		if d.IsDir() {
			if p != "." && (codeCompSkipDirs[d.Name()] || strings.HasPrefix(d.Name(), ".")) {
				return fs.SkipDir
			}
			if p != "." && !strings.HasPrefix(wantModule, p+"/") {
				return fs.SkipDir
			}
			return nil
		}
		scanned++
		if scanned > codeCompMaxScanFiles {
			return fs.SkipAll
		}
		if p != wantModule {
			return nil
		}
		fileExt, ok := isScannableCodeFile(d.Name())
		if !ok {
			return fs.SkipAll
		}
		info, infoErr := d.Info()
		if infoErr != nil || info.Size() > codeCompMaxFileBytes {
			return fs.SkipAll
		}
		content, readErr := rootFS.ReadFile(p)
		if readErr != nil {
			return fs.SkipAll
		}
		matchedPath = p
		ext = fileExt
		data = content
		found = true
		return fs.SkipAll
	})
	return matchedPath, ext, data, found
}

func handleCodeComponentsPreview(c *gin.Context) {
	if c.Request.Method != http.MethodGet {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	dirParam := strings.TrimSpace(c.Query("dir"))
	moduleParam := strings.TrimSpace(c.Query("module"))
	wantComponent := strings.TrimSpace(c.Query("component"))
	isDark := strings.EqualFold(strings.TrimSpace(c.Query("theme")), "dark")

	if moduleParam == "" || strings.Contains(moduleParam, "..") || strings.Contains(moduleParam, `\`) || strings.HasPrefix(moduleParam, "/") {
		send(c.Writer, 400, errBody("invalid module path"), "")
		return
	}
	cleanMod := path.Clean(moduleParam)
	if !fs.ValidPath(cleanMod) || cleanMod == "." {
		send(c.Writer, 400, errBody("invalid module path"), "")
		return
	}

	rootFS, _, _, err := openAllowedCodeRoot(dirParam)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	defer func() { _ = rootFS.Close() }()

	matchedPath, ext, data, found := findScannedComponentFile(rootFS, cleanMod)
	if !found {
		send(c.Writer, 404, errBody("component file not found inside allowed root"), "")
		return
	}

	var buf bytes.Buffer
	if ext == ".html" || ext == ".htm" {
		bg, fg := "#ffffff", "#111827"
		if isDark {
			bg, fg = "#141827", "#f3f4f6"
		}
		// #nosec G203 -- HTML component file is explicitly read from PAPRIKA_IMPORT_DIRS and served inside CSP sandbox.
		if err := codeHTMLPreviewTmpl.Execute(&buf, codeHTMLTmplData{
			Bg:   bg,
			Fg:   fg,
			Body: template.HTML(data),
		}); err != nil {
			send(c.Writer, 500, errBody("failed rendering HTML preview"), "")
			return
		}
	} else {
		// Derive component name strictly from exported identifiers in the trusted source file.
		resolvedComp := pascalFromFilename(matchedPath)
		exported := extractExportedComponents(string(data))
		if len(exported) > 0 {
			resolvedComp = exported[0].name
			for _, exp := range exported {
				if exp.name == wantComponent {
					resolvedComp = exp.name
					break
				}
			}
		}
		tmplData := codeCardTmplData{
			Bg:         "#f8fafc",
			Fg:         "#0f172a",
			CardBg:     "#ffffff",
			Border:     "#e2e8f0",
			Muted:      "#475569",
			BadgeBg:    "#e0f2fe",
			BadgeFg:    "#0369a1",
			CompName:   resolvedComp,
			ModulePath: matchedPath,
		}
		if isDark {
			tmplData.Bg = "#0f172a"
			tmplData.Fg = "#f8fafc"
			tmplData.CardBg = "#1e293b"
			tmplData.Border = "#334155"
			tmplData.Muted = "#94a3b8"
			tmplData.BadgeBg = "#1e3a5f"
			tmplData.BadgeFg = "#7dd3fc"
		}
		if err := codeCardPreviewTmpl.Execute(&buf, tmplData); err != nil {
			send(c.Writer, 500, errBody("failed rendering component preview"), "")
			return
		}
	}

	c.Writer.Header().Set("content-type", "text/html; charset=utf-8")
	c.Writer.Header().Set("cache-control", "no-store")
	c.Writer.Header().Set("x-content-type-options", "nosniff")
	c.Writer.Header().Set("referrer-policy", "no-referrer")
	c.Writer.Header().Set("content-security-policy", "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'")
	c.Writer.WriteHeader(200)
	_, _ = c.Writer.Write(buf.Bytes())
}
