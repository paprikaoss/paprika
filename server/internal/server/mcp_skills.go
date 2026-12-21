package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"mime"
	"path"
	"slices"
	"sort"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/paprikaoss/paprika/server/contract"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	extSkillsID            = "io.modelcontextprotocol/skills"
	skillsMaxFilesPerSkill = 512
	skillsMaxBytesPerSkill = 16 * 1024 * 1024 // 16 MiB per ext-skills spec
	defaultSkillsPageSize  = 50

	workspaceDesignSystemTemplate = "paprika://workspace/{id}/design-system"
)

// SkillResource represents one file entry in a Skill manifest per io.modelcontextprotocol/skills.
type SkillResource struct {
	URI    string `json:"uri"`
	Digest string `json:"digest"`
	Size   int    `json:"size"`
}

// SkillEntry is the wire shape returned by skills/list and skills/get.
type SkillEntry struct {
	URI         string          `json:"uri"`
	Frontmatter map[string]any  `json:"frontmatter"`
	Resources   []SkillResource `json:"resources"`
}

// ListSkillsParams is the request parameter shape for skills/list.
type ListSkillsParams struct {
	mcp.ParamsBase
	Cursor string `json:"cursor,omitempty"`
}

// ListSkillsResult is the response shape for skills/list.
type ListSkillsResult struct {
	mcp.ResultBase
	ResultType string       `json:"resultType"`
	Skills     []SkillEntry `json:"skills"`
	NextCursor string       `json:"nextCursor,omitempty"`
	TTLMs      int64        `json:"ttlMs"`
	CacheScope string       `json:"cacheScope"`
}

// GetSkillParams is the request parameter shape for skills/get.
type GetSkillParams struct {
	mcp.ParamsBase
	URI string `json:"uri"`
}

// GetSkillResult is the response shape for skills/get.
type GetSkillResult struct {
	mcp.ResultBase
	ResultType string     `json:"resultType"`
	Skill      SkillEntry `json:"skill"`
	TTLMs      int64      `json:"ttlMs"`
	CacheScope string     `json:"cacheScope"`
}

// ReadResourceDirectoryParams is the request parameter shape for resources/directory/read.
type ReadResourceDirectoryParams struct {
	mcp.ParamsBase
	URI    string `json:"uri"`
	Cursor string `json:"cursor,omitempty"`
}

// ReadResourceDirectoryResult is the response shape for resources/directory/read.
type ReadResourceDirectoryResult struct {
	mcp.ResultBase
	ResultType string          `json:"resultType"`
	Resources  []*mcp.Resource `json:"resources"`
	NextCursor string          `json:"nextCursor,omitempty"`
	TTLMs      int64           `json:"ttlMs"`
	CacheScope string          `json:"cacheScope"`
}

type skillFile struct {
	URI      string
	Name     string
	MIMEType string
	Data     []byte
	Digest   string
}

type skillCatalog struct {
	skills []SkillEntry
	byURI  map[string]SkillEntry
	files  map[string]skillFile
	dirs   map[string][]*mcp.Resource
}

var embeddedSkills = mustLoadSkillCatalog(contract.SkillsFS, "skills")

func mustLoadSkillCatalog(fsys fs.FS, root string) *skillCatalog {
	cat, err := loadSkillCatalog(fsys, root)
	if err != nil {
		panic("paprika embedded skills invalid: " + err.Error())
	}
	return cat
}

func loadSkillCatalog(fsys fs.FS, root string) (*skillCatalog, error) {
	cat := &skillCatalog{
		byURI: map[string]SkillEntry{},
		files: map[string]skillFile{},
		dirs:  map[string][]*mcp.Resource{},
	}

	type fileRecord struct {
		rel  string
		data []byte
	}
	var allFiles []fileRecord
	skillRoots := map[string]bool{}

	err := fs.WalkDir(fsys, root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel := strings.TrimPrefix(p, root+"/")
		if rel == p || rel == "" {
			return nil
		}
		data, err := fs.ReadFile(fsys, p)
		if err != nil {
			return err
		}
		allFiles = append(allFiles, fileRecord{rel: rel, data: data})
		if path.Base(rel) == "SKILL.md" {
			skillRoots[path.Dir(rel)] = true
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	sort.Slice(allFiles, func(i, j int) bool { return allFiles[i].rel < allFiles[j].rel })

	// Track directory children (URI -> child Resource) to avoid duplicates.
	dirChildren := map[string]map[string]*mcp.Resource{}
	addChild := func(dirURI string, res *mcp.Resource) {
		if dirChildren[dirURI] == nil {
			dirChildren[dirURI] = map[string]*mcp.Resource{}
		}
		dirChildren[dirURI][res.URI] = res
	}
	ensureDirChain := func(dirRel string) {
		parts := strings.Split(dirRel, "/")
		for i := 1; i <= len(parts); i++ {
			cur := strings.Join(parts[:i], "/")
			curURI := "skill://" + cur
			if dirChildren[curURI] == nil {
				dirChildren[curURI] = map[string]*mcp.Resource{}
			}
			if i > 1 {
				parentURI := "skill://" + strings.Join(parts[:i-1], "/")
				addChild(parentURI, &mcp.Resource{
					URI:      curURI,
					Name:     parts[i-1],
					MIMEType: "inode/directory",
				})
			}
		}
	}

	for _, fr := range allFiles {
		uri := "skill://" + fr.rel
		sum := sha256.Sum256(fr.data)
		mt := skillMIMEType(fr.rel)
		sf := skillFile{
			URI:      uri,
			Name:     path.Base(fr.rel),
			MIMEType: mt,
			Data:     bytes.Clone(fr.data),
			Digest:   "sha256:" + hex.EncodeToString(sum[:]),
		}
		cat.files[uri] = sf

		dirRel := path.Dir(fr.rel)
		ensureDirChain(dirRel)
		addChild("skill://"+dirRel, &mcp.Resource{
			URI:      uri,
			Name:     sf.Name,
			MIMEType: mt,
		})
	}

	// Build each SkillEntry sorted by URI.
	roots := make([]string, 0, len(skillRoots))
	for r := range skillRoots {
		roots = append(roots, r)
	}
	sort.Strings(roots)

	for _, skillDir := range roots {
		skillURI := "skill://" + skillDir + "/SKILL.md"
		sf, ok := cat.files[skillURI]
		if !ok {
			return nil, fmt.Errorf("missing SKILL.md for %q", skillDir)
		}
		fm, err := parseSkillFrontmatter(sf.Data)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", skillURI, err)
		}
		name, _ := fm["name"].(string)
		desc, _ := fm["description"].(string)
		if name == "" || desc == "" {
			return nil, fmt.Errorf("%s: frontmatter requires non-empty name and description", skillURI)
		}
		if want := path.Base(skillDir); name != want {
			return nil, fmt.Errorf("%s: frontmatter name %q does not match directory segment %q", skillURI, name, want)
		}

		prefix := "skill://" + skillDir + "/"
		var resources []SkillResource
		var totalBytes int
		for _, fr := range allFiles {
			u := "skill://" + fr.rel
			if !strings.HasPrefix(u, prefix) {
				continue
			}
			f := cat.files[u]
			resources = append(resources, SkillResource{
				URI:    f.URI,
				Digest: f.Digest,
				Size:   len(f.Data),
			})
			totalBytes += len(f.Data)
		}
		if len(resources) > skillsMaxFilesPerSkill {
			return nil, fmt.Errorf("%s: exceeds max %d files", skillURI, skillsMaxFilesPerSkill)
		}
		if totalBytes > skillsMaxBytesPerSkill {
			return nil, fmt.Errorf("%s: exceeds max %d bytes", skillURI, skillsMaxBytesPerSkill)
		}

		entry := SkillEntry{
			URI:         skillURI,
			Frontmatter: fm,
			Resources:   resources,
		}
		cat.skills = append(cat.skills, entry)
		cat.byURI[skillURI] = entry
	}

	for dirURI, children := range dirChildren {
		list := make([]*mcp.Resource, 0, len(children))
		for _, r := range children {
			list = append(list, r)
		}
		sort.Slice(list, func(i, j int) bool { return list[i].URI < list[j].URI })
		cat.dirs[dirURI] = list
	}

	return cat, nil
}

func skillMIMEType(rel string) string {
	switch strings.ToLower(path.Ext(rel)) {
	case ".md", ".mdx":
		return "text/markdown"
	case ".json":
		return "application/json"
	case ".txt":
		return "text/plain"
	case ".svg":
		return "image/svg+xml"
	default:
		if mt := mime.TypeByExtension(path.Ext(rel)); mt != "" {
			return mt
		}
		return "application/octet-stream"
	}
}

// parseSkillFrontmatter parses standard YAML frontmatter delimited by "---\n" lines.
func parseSkillFrontmatter(data []byte) (map[string]any, error) {
	s := strings.ReplaceAll(string(data), "\r\n", "\n")
	if !strings.HasPrefix(s, "---\n") {
		return nil, errors.New("SKILL.md must begin with YAML frontmatter (---)")
	}
	rest := s[len("---\n"):]
	end := strings.Index(rest, "\n---\n")
	if end < 0 {
		if strings.HasSuffix(rest, "\n---") {
			end = len(rest) - len("\n---")
		} else {
			return nil, errors.New("unterminated YAML frontmatter")
		}
	}
	block := rest[:end]
	out := map[string]any{}
	for line := range strings.SplitSeq(block, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		k, v, ok := strings.Cut(trimmed, ":")
		if !ok {
			return nil, fmt.Errorf("invalid frontmatter line %q", line)
		}
		key := strings.TrimSpace(k)
		val := strings.TrimSpace(v)
		if key == "" {
			return nil, fmt.Errorf("empty frontmatter key in %q", line)
		}
		if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
			val = val[1 : len(val)-1]
		}
		out[key] = val
	}
	return out, nil
}

func registerSkillsExtension(s *mcp.Server, resolve func(context.Context) *MCP, pageSize int) {
	if pageSize <= 0 {
		pageSize = defaultSkillsPageSize
	}
	cat := embeddedSkills

	// Register every embedded skill file as an MCP resource so resources/read works cleanly.
	uris := make([]string, 0, len(cat.files))
	for u := range cat.files {
		uris = append(uris, u)
	}
	sort.Strings(uris)
	for _, uri := range uris {
		f := cat.files[uri]
		res := &mcp.Resource{
			URI:      f.URI,
			Name:     f.Name,
			MIMEType: f.MIMEType,
		}
		if entry, isSkill := cat.byURI[f.URI]; isSkill {
			if name, _ := entry.Frontmatter["name"].(string); name != "" {
				res.Name = name
			}
			if desc, _ := entry.Frontmatter["description"].(string); desc != "" {
				res.Description = desc
			}
		}
		fileCopy := f
		s.AddResource(res, func(_ context.Context, _ *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
			return &mcp.ReadResourceResult{
				Contents: []*mcp.ResourceContents{
					{
						URI:      fileCopy.URI,
						MIMEType: fileCopy.MIMEType,
						Text:     string(fileCopy.Data),
					},
				},
			}, nil
		})
	}

	// Register live workspace design-system resource template (private, ttlMs=0).
	s.AddResourceTemplate(&mcp.ResourceTemplate{
		URITemplate: workspaceDesignSystemTemplate,
		Name:        "workspace-design-system",
		Description: "Live workspace tokens, modes, components, rules, and fonts (use id \"active\" for the active workspace).",
		MIMEType:    "application/json",
	}, func(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		m := resolve(ctx)
		if m == nil || m.store == nil {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInternalError, Message: "workspace store unavailable"}
		}
		uri := req.Params.URI
		wsID, ok := parseWorkspaceDesignSystemURI(uri)
		if !ok {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "unknown resource URI: " + uri}
		}
		if wsID == "active" {
			wsID = ""
		}
		head, err := m.store.ReadWorkspace(wsID)
		if err != nil {
			if errors.Is(err, ErrNoWorkspace) {
				return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: fmt.Sprintf("workspace %q not found", wsID)}
			}
			return nil, err
		}
		libs, err := m.store.inheritedDesignSystems(head.ID)
		if err != nil {
			return nil, err
		}
		payload := jsonv.Stringify(designSystemResult(head, libs, nil), "  ")
		return &mcp.ReadResourceResult{
			Contents: []*mcp.ResourceContents{
				{
					URI:      uri,
					MIMEType: "application/json",
					Text:     payload,
				},
			},
		}, nil
	})

	// skills/list
	_ = mcp.AddReceivingCustomMethod(s, "skills/list", func(_ context.Context, _ *mcp.ServerSession, params *ListSkillsParams) (*ListSkillsResult, error) {
		qHash := CursorQueryHash("skills/list")
		offset := 0
		if params != nil && params.Cursor != "" {
			v, ok, err := DecodeIntCursor(params.Cursor, qHash)
			if err != nil {
				return nil, err
			}
			if ok {
				if v < 0 || int(v) > len(cat.skills) {
					return nil, InvalidCursorError("offset out of range")
				}
				offset = int(v)
			}
		}
		end := min(offset+pageSize, len(cat.skills))
		page := slices.Clone(cat.skills[offset:end])
		if page == nil {
			page = []SkillEntry{}
		}
		nextCursor := ""
		if end < len(cat.skills) {
			nextCursor = EncodeIntCursor(qHash, int64(end))
		}
		return &ListSkillsResult{
			ResultType: "complete",
			Skills:     page,
			NextCursor: nextCursor,
			TTLMs:      contractTTLMs,
			CacheScope: "public",
		}, nil
	})

	// skills/get
	_ = mcp.AddReceivingCustomMethod(s, "skills/get", func(_ context.Context, _ *mcp.ServerSession, params *GetSkillParams) (*GetSkillResult, error) {
		if params == nil || strings.TrimSpace(params.URI) == "" {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "skills/get requires params.uri"}
		}
		entry, ok := cat.byURI[params.URI]
		if !ok {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "No skill is served at " + params.URI}
		}
		return &GetSkillResult{
			ResultType: "complete",
			Skill:      entry,
			TTLMs:      contractTTLMs,
			CacheScope: "public",
		}, nil
	})

	// resources/directory/read
	_ = mcp.AddReceivingCustomMethod(s, "resources/directory/read", func(_ context.Context, _ *mcp.ServerSession, params *ReadResourceDirectoryParams) (*ReadResourceDirectoryResult, error) {
		if params == nil || strings.TrimSpace(params.URI) == "" {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "resources/directory/read requires params.uri"}
		}
		uri := params.URI
		if strings.HasSuffix(uri, "/") {
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: uri + " must not have a trailing slash"}
		}
		children, ok := cat.dirs[uri]
		if !ok {
			if _, isFile := cat.files[uri]; isFile {
				return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: uri + " is not a directory resource"}
			}
			return nil, &jsonrpc.Error{Code: jsonrpc.CodeInvalidParams, Message: "directory resource not found: " + uri}
		}
		qHash := CursorQueryHash("resources/directory/read", uri)
		offset := 0
		if params.Cursor != "" {
			v, ok, err := DecodeIntCursor(params.Cursor, qHash)
			if err != nil {
				return nil, err
			}
			if ok {
				if v < 0 || int(v) > len(children) {
					return nil, InvalidCursorError("offset out of range")
				}
				offset = int(v)
			}
		}
		end := min(offset+pageSize, len(children))
		page := slices.Clone(children[offset:end])
		if page == nil {
			page = []*mcp.Resource{}
		}
		nextCursor := ""
		if end < len(children) {
			nextCursor = EncodeIntCursor(qHash, int64(end))
		}
		return &ReadResourceDirectoryResult{
			ResultType: "complete",
			Resources:  page,
			NextCursor: nextCursor,
			TTLMs:      contractTTLMs,
			CacheScope: "public",
		}, nil
	})
}

func parseWorkspaceDesignSystemURI(uri string) (string, bool) {
	const prefix = "paprika://workspace/"
	const suffix = "/design-system"
	if !strings.HasPrefix(uri, prefix) || !strings.HasSuffix(uri, suffix) {
		return "", false
	}
	id := strings.TrimSuffix(strings.TrimPrefix(uri, prefix), suffix)
	if id == "" || strings.Contains(id, "/") {
		return "", false
	}
	return id, true
}
