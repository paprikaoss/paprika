package server

import (
	"io/fs"
	"net/http"
	"os"
	"path"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

const (
	pluginMaxScanFiles = 400
	pluginMaxResults   = 100
	pluginMaxBytes     = 128 << 10 // 128 KiB
)

var (
	pluginListSchema = z.Object(
		z.Field{Name: "dir", Schema: z.Optional(z.String().Max(512))},
	)
	pluginReadSchema = z.Object(
		z.Field{Name: "dir", Schema: z.Optional(z.String().Max(512))},
		z.Field{Name: "path", Schema: z.String().Min(1).Max(300)},
	)
)

type LocalPluginInfo struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Author      string `json:"author,omitempty"`
	Path        string `json:"path"`
	Size        int64  `json:"size"`
}

func isPluginScriptFile(name string) bool {
	lower := strings.ToLower(name)
	if strings.Contains(lower, ".test.") || strings.Contains(lower, ".spec.") || strings.HasSuffix(lower, ".min.js") {
		return false
	}
	ext := strings.ToLower(path.Ext(name))
	return ext == ".js" || ext == ".mjs"
}

func parsePluginMetadata(filePath, source string) (name, description, author string) {
	name = strings.TrimSuffix(path.Base(filePath), path.Ext(filePath))
	lines := 0
	for line := range strings.SplitSeq(source, "\n") {
		lines++
		if lines > 24 {
			break
		}
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "//") && !strings.HasPrefix(trimmed, "*") {
			if trimmed != "" && !strings.HasPrefix(trimmed, "/*") {
				break
			}
			continue
		}
		body := strings.TrimSpace(strings.TrimLeft(trimmed, "/* "))
		switch {
		case strings.HasPrefix(body, "@name "):
			if v := strings.TrimSpace(strings.TrimPrefix(body, "@name ")); v != "" {
				name = v
			}
		case strings.HasPrefix(body, "@description "):
			description = strings.TrimSpace(strings.TrimPrefix(body, "@description "))
		case strings.HasPrefix(body, "@author "):
			author = strings.TrimSpace(strings.TrimPrefix(body, "@author "))
		}
	}
	return name, description, author
}

func scanLocalPlugins(rootFS *os.Root) ([]LocalPluginInfo, error) {
	var plugins []LocalPluginInfo
	scanned := 0
	err := fs.WalkDir(rootFS.FS(), ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fs.SkipDir
		}
		if d.IsDir() {
			if p != "." && codeCompSkipDirs[d.Name()] {
				return fs.SkipDir
			}
			if p != "." && strings.HasPrefix(d.Name(), ".") && d.Name() != ".paprika" {
				return fs.SkipDir
			}
			return nil
		}
		if scanned >= pluginMaxScanFiles || len(plugins) >= pluginMaxResults {
			return fs.SkipAll
		}
		if !isPluginScriptFile(d.Name()) {
			return nil
		}
		scanned++
		info, infoErr := d.Info()
		if infoErr != nil {
			return nil //nolint:nilerr // unreadable plugin skipped
		}
		if info.Size() > pluginMaxBytes {
			return nil
		}
		data, readErr := rootFS.ReadFile(p)
		if readErr != nil {
			return nil //nolint:nilerr // symlink-escaped or unreadable file skipped
		}
		name, desc, author := parsePluginMetadata(p, string(data))
		plugins = append(plugins, LocalPluginInfo{
			Name:        name,
			Description: desc,
			Author:      author,
			Path:        p,
			Size:        info.Size(),
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	slices.SortFunc(plugins, func(a, b LocalPluginInfo) int {
		if c := strings.Compare(a.Name, b.Name); c != 0 {
			return c
		}
		return strings.Compare(a.Path, b.Path)
	})
	return plugins, nil
}

func findLocalPluginFile(rootFS *os.Root, wantPath string) (matchedPath string, data []byte, found bool) {
	scanned := 0
	_ = fs.WalkDir(rootFS.FS(), ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fs.SkipDir
		}
		if d.IsDir() {
			if p != "." && codeCompSkipDirs[d.Name()] {
				return fs.SkipDir
			}
			if p != "." && strings.HasPrefix(d.Name(), ".") && d.Name() != ".paprika" {
				return fs.SkipDir
			}
			if p != "." && !strings.HasPrefix(wantPath, p+"/") {
				return fs.SkipDir
			}
			return nil
		}
		scanned++
		if scanned > pluginMaxScanFiles {
			return fs.SkipAll
		}
		if p != wantPath || !isPluginScriptFile(d.Name()) {
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil || info.Size() > pluginMaxBytes {
			return fs.SkipAll
		}
		content, readErr := rootFS.ReadFile(p)
		if readErr != nil {
			return fs.SkipAll
		}
		matchedPath = p
		data = content
		found = true
		return fs.SkipAll
	})
	return matchedPath, data, found
}

func handlePluginsList(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	parsed, ok := parseJSON(c, pluginListSchema)
	if !ok {
		return
	}
	dirParam := strings.TrimSpace(parsed.Str("dir"))
	rootFS, rootLabel, _, err := openAllowedCodeRoot(dirParam)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	defer func() { _ = rootFS.Close() }()

	plugins, err := scanLocalPlugins(rootFS)
	if err != nil {
		send(c.Writer, 500, errBody("failed scanning plugins"), "")
		return
	}
	if plugins == nil {
		plugins = []LocalPluginInfo{}
	}
	send(c.Writer, 200, jsonv.NewObject("root", rootLabel, "plugins", jsonv.FromGo(plugins)), "")
}

func handlePluginsRead(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, 405, errBody("method not allowed"), "")
		return
	}
	parsed, ok := parseJSON(c, pluginReadSchema)
	if !ok {
		return
	}
	dirParam := strings.TrimSpace(parsed.Str("dir"))
	wantPath := strings.TrimSpace(parsed.Str("path"))
	if wantPath == "" || strings.Contains(wantPath, "..") || strings.Contains(wantPath, `\`) || strings.HasPrefix(wantPath, "/") {
		send(c.Writer, 400, errBody("invalid plugin path"), "")
		return
	}
	cleanPath := path.Clean(wantPath)
	if !fs.ValidPath(cleanPath) || cleanPath == "." {
		send(c.Writer, 400, errBody("invalid plugin path"), "")
		return
	}

	rootFS, _, _, err := openAllowedCodeRoot(dirParam)
	if err != nil {
		send(c.Writer, 400, errBody(err.Error()), "")
		return
	}
	defer func() { _ = rootFS.Close() }()

	matchedPath, data, found := findLocalPluginFile(rootFS, cleanPath)
	if !found {
		send(c.Writer, 404, errBody("plugin file not found inside allowed root"), "")
		return
	}
	source := string(data)
	name, desc, author := parsePluginMetadata(matchedPath, source)
	send(c.Writer, 200, jsonv.NewObject(
		"name", name,
		"description", desc,
		"author", author,
		"path", matchedPath,
		"source", source,
	), "")
}
