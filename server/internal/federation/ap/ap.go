// Package ap speaks ActivityPub for federation (ADR 0020 section 3). The listener serves WebFinger,
// NodeInfo, the instance actor, one Service actor per library published outside, their outboxes with a LibraryVersion
// and a preview Note per version, and the signed packages; it runs on its own listener and serves nothing else. The
// inboxes check each activity's HTTP signature and hand it to a Receiver; Client fetches and delivers.
package ap

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	ActivityJSON = "application/activity+json"
	jrdJSON      = "application/jrd+json"
	PackageType  = "application/vnd.paprika.lib+zip"
	// Namespace is Paprika's JSON-LD context, served by the site.
	Namespace  = "https://paprikaspice.org/ns/v1"
	asContext  = "https://www.w3.org/ns/activitystreams"
	secContext = "https://w3id.org/security/v1"
	public     = "https://www.w3.org/ns/activitystreams#Public"
	nodeInfo21 = "http://nodeinfo.diaspora.software/ns/schema/2.1"
	// MaxBody caps what the listener reads from a request, as Mastodon does.
	MaxBody = 1 << 20
)

// HandleRe is what a library handle may be: Mastodon's local username rule, lower case.
var HandleRe = regexp.MustCompile(`^[a-z0-9_]{1,30}$`)

// ErrUnavailable means the source cannot answer now (an encrypted database still locked): 503.
var ErrUnavailable = errors.New("unavailable")

// ErrGone marks a library that was withdrawn: its objects answer 410.
var ErrGone = errors.New("withdrawn")

// Library is a library published outside.
type Library struct {
	ID           string
	Handle       string
	Name         string
	Description  string
	PublicKeyPEM string // the actor's RSA public key, PKIX PEM
	PublishedAt  time.Time
	Followers    int
}

// Version is one published version of such a library.
type Version struct {
	Number      int64
	Notes       string
	Fingerprint string
	License     string
	CreatedAt   time.Time
}

// Instance describes the server for NodeInfo and the instance actor.
type Instance struct {
	Version      string
	PublicKeyPEM string
	Libraries    int
	Versions     int
}

// Source is what the listener reads; the server implements it over its database.
type Source interface {
	Instance(ctx context.Context) (Instance, error)
	// Library returns the library published outside under handle; nil when there is none, ErrGone when withdrawn.
	Library(ctx context.Context, handle string) (*Library, error)
	Versions(ctx context.Context, libraryID string) ([]Version, error)
	Package(ctx context.Context, libraryID string, version int64) ([]byte, error)
}

// Handler serves the federation routes under base, the public URL (https://host[:port]).
type Handler struct {
	Base   *url.URL
	Source Source
	// Inbox takes the activities sent to the inboxes; nil answers 501.
	Inbox Receiver
	Log   func(string)
}

func (h *Handler) host() string { return h.Base.Host }

func (h *Handler) abs(path string) string {
	return strings.TrimSuffix(h.Base.String(), "/") + path
}

func (h *Handler) libraryURL(handle string) string { return h.abs("/fed/libraries/" + handle) }

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	hdr := w.Header()
	hdr.Set("X-Content-Type-Options", "nosniff")
	hdr.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	hdr.Set("Referrer-Policy", "no-referrer")
	p := r.URL.Path
	if r.Method == http.MethodPost {
		if strings.HasSuffix(p, "/inbox") {
			h.inbox(w, r)
			return
		}
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	ctx := r.Context()
	switch {
	case p == "/.well-known/webfinger":
		h.webfinger(ctx, w, r)
	case p == "/.well-known/nodeinfo":
		writeJSON(w, "application/json", map[string]any{"links": []any{map[string]any{"rel": nodeInfo21, "href": h.abs("/nodeinfo/2.1")}}})
	case p == "/nodeinfo/2.1":
		h.nodeinfo(ctx, w)
	case p == "/fed/actor":
		h.instanceActor(ctx, w)
	case strings.HasPrefix(p, "/fed/libraries/"):
		h.library(ctx, w, r, strings.TrimPrefix(p, "/fed/libraries/"))
	default:
		writeError(w, http.StatusNotFound, "not found")
	}
}

func (h *Handler) fail(w http.ResponseWriter, err error) {
	if errors.Is(err, ErrUnavailable) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusServiceUnavailable, "not available yet")
		return
	}
	if h.Log != nil {
		h.Log("federação: " + err.Error())
	}
	writeError(w, http.StatusInternalServerError, "internal error")
}

func (h *Handler) webfinger(ctx context.Context, w http.ResponseWriter, r *http.Request) {
	res := r.URL.Query().Get("resource")
	handle, host, ok := strings.Cut(strings.TrimPrefix(res, "acct:"), "@")
	if !strings.HasPrefix(res, "acct:") || !ok {
		writeError(w, http.StatusBadRequest, "resource must be acct:handle@host")
		return
	}
	if !strings.EqualFold(host, h.host()) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if strings.EqualFold(handle, h.host()) {
		// The instance actor is acct:host@host, as on Mastodon; GoToSocial looks it up before trusting its key.
		id := h.InstanceURL()
		writeJSON(w, jrdJSON, map[string]any{
			"subject": "acct:" + h.host() + "@" + h.host(), "aliases": []string{id},
			"links": []any{map[string]any{"rel": "self", "type": ActivityJSON, "href": id}},
		})
		return
	}
	if !HandleRe.MatchString(handle) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	lib, err := h.Source.Library(ctx, handle)
	switch {
	case errors.Is(err, ErrGone):
		writeError(w, http.StatusGone, "withdrawn")
		return
	case err != nil:
		h.fail(w, err)
		return
	case lib == nil:
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	id := h.libraryURL(handle)
	writeJSON(w, jrdJSON, map[string]any{
		"subject": "acct:" + handle + "@" + h.host(),
		"aliases": []string{id},
		"links": []any{
			map[string]any{"rel": "self", "type": ActivityJSON, "href": id},
			map[string]any{"rel": "http://webfinger.net/rel/profile-page", "type": "text/html", "href": id},
		},
	})
}

func (h *Handler) nodeinfo(ctx context.Context, w http.ResponseWriter) {
	in, err := h.Source.Instance(ctx)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, `application/json; profile="`+nodeInfo21+`#"`, map[string]any{
		"version": "2.1",
		"software": map[string]any{
			"name": "paprika", "version": in.Version,
			"repository": "https://github.com/paprikaoss/paprika", "homepage": "https://paprikaspice.org",
		},
		"protocols":         []string{"activitypub"},
		"services":          map[string]any{"inbound": []string{}, "outbound": []string{}},
		"openRegistrations": false,
		"usage":             map[string]any{"users": map[string]any{"total": in.Libraries}, "localPosts": in.Versions},
		"metadata":          map[string]any{"libraries": in.Libraries},
	})
}

func (h *Handler) instanceActor(ctx context.Context, w http.ResponseWriter) {
	in, err := h.Source.Instance(ctx)
	if err != nil {
		h.fail(w, err)
		return
	}
	id := h.abs("/fed/actor")
	writeJSON(w, ActivityJSON, map[string]any{
		"@context":                  []any{asContext, secContext},
		"id":                        id,
		"type":                      "Application",
		"preferredUsername":         h.host(),
		"name":                      "Paprika",
		"inbox":                     id + "/inbox",
		"outbox":                    id + "/outbox",
		"manuallyApprovesFollowers": true,
		"publicKey":                 map[string]any{"id": id + "#main-key", "owner": id, "publicKeyPem": in.PublicKeyPEM},
	})
}

func (h *Handler) library(ctx context.Context, w http.ResponseWriter, r *http.Request, rest string) {
	handle, sub, _ := strings.Cut(rest, "/")
	if !HandleRe.MatchString(handle) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	lib, err := h.Source.Library(ctx, handle)
	switch {
	case errors.Is(err, ErrGone):
		h.tombstone(w, h.libraryURL(handle)+trailing(sub))
		return
	case err != nil:
		h.fail(w, err)
		return
	case lib == nil:
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	id := h.libraryURL(handle)
	switch {
	case sub == "":
		h.actor(w, lib)
	case sub == "outbox":
		h.outbox(ctx, w, lib)
	case sub == "followers", sub == "following", sub == "featured":
		// Who follows is not listed, as Mastodon does when an account hides its network; only the count is.
		total := 0
		if sub == "followers" {
			total = lib.Followers
		}
		writeJSON(w, ActivityJSON, map[string]any{"@context": asContext, "id": id + "/" + sub, "type": "OrderedCollection", "totalItems": total, "orderedItems": []any{}})
	case strings.HasPrefix(sub, "versions/"):
		h.version(ctx, w, r, lib, strings.TrimPrefix(sub, "versions/"))
	default:
		writeError(w, http.StatusNotFound, "not found")
	}
}

func trailing(sub string) string {
	if sub == "" {
		return ""
	}
	return "/" + sub
}

func (h *Handler) tombstone(w http.ResponseWriter, id string) {
	w.Header().Set("Content-Type", ActivityJSON)
	w.WriteHeader(http.StatusGone)
	_ = json.NewEncoder(w).Encode(map[string]any{"@context": asContext, "id": id, "type": "Tombstone"})
}

func (h *Handler) actor(w http.ResponseWriter, lib *Library) {
	writeJSON(w, ActivityJSON, h.actorObject(lib))
}

func (h *Handler) actorObject(lib *Library) map[string]any {
	id := h.libraryURL(lib.Handle)
	return map[string]any{
		"@context":                  []any{asContext, secContext, Namespace},
		"id":                        id,
		"type":                      "Service",
		"preferredUsername":         lib.Handle,
		"name":                      lib.Name,
		"summary":                   paragraphs(lib.Description),
		"url":                       id,
		"published":                 lib.PublishedAt.UTC().Format(time.RFC3339),
		"inbox":                     id + "/inbox",
		"outbox":                    id + "/outbox",
		"followers":                 id + "/followers",
		"following":                 id + "/following",
		"featured":                  id + "/featured",
		"manuallyApprovesFollowers": false,
		"discoverable":              true,
		"indexable":                 false,
		"endpoints":                 map[string]any{"sharedInbox": h.abs("/fed/inbox")},
		"publicKey":                 map[string]any{"id": id + "#main-key", "owner": id, "publicKeyPem": lib.PublicKeyPEM},
	}
}

func paragraphs(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	var b strings.Builder
	for p := range strings.SplitSeq(s, "\n\n") {
		if p = strings.TrimSpace(p); p != "" {
			b.WriteString("<p>" + strings.ReplaceAll(html.EscapeString(p), "\n", "<br>") + "</p>")
		}
	}
	return b.String()
}

func (h *Handler) versionURL(lib *Library, n int64) string {
	return h.libraryURL(lib.Handle) + "/versions/" + strconv.FormatInt(n, 10)
}

func (h *Handler) versionObject(lib *Library, v Version) map[string]any {
	id := h.versionURL(lib, v.Number)
	obj := map[string]any{
		"id":           id,
		"type":         "LibraryVersion",
		"attributedTo": h.libraryURL(lib.Handle),
		"name":         fmt.Sprintf("%s v%d", lib.Name, v.Number),
		"version":      v.Number,
		"summary":      v.Notes,
		"published":    v.CreatedAt.UTC().Format(time.RFC3339),
		"library":      map[string]any{"id": lib.ID, "name": lib.Name},
		"fingerprint":  v.Fingerprint,
		"to":           []string{public},
		"cc":           []string{h.libraryURL(lib.Handle) + "/followers"},
		"attachment": []any{map[string]any{
			"type": "Link", "mediaType": PackageType, "href": id + ".paprika-lib",
		}},
	}
	if v.License != "" {
		obj["license"] = v.License
	}
	return obj
}

func (h *Handler) noteObject(lib *Library, v Version) map[string]any {
	id := h.versionURL(lib, v.Number) + "/note"
	content := "<p>" + html.EscapeString(fmt.Sprintf("%s v%d", lib.Name, v.Number)) + "</p>" + paragraphs(v.Notes) +
		`<p><a href="` + html.EscapeString(h.versionURL(lib, v.Number)+".paprika-lib") + `">.paprika-lib</a></p>`
	return map[string]any{
		"id":           id,
		"type":         "Note",
		"attributedTo": h.libraryURL(lib.Handle),
		"content":      content,
		"published":    v.CreatedAt.UTC().Format(time.RFC3339),
		"url":          h.versionURL(lib, v.Number),
		"to":           []string{public},
		"cc":           []string{h.libraryURL(lib.Handle) + "/followers"},
	}
}

func (h *Handler) create(lib *Library, obj map[string]any, idSuffix string) map[string]any {
	return map[string]any{
		"id":        obj["id"].(string) + idSuffix,
		"type":      "Create",
		"actor":     h.libraryURL(lib.Handle),
		"published": obj["published"],
		"to":        obj["to"],
		"cc":        obj["cc"],
		"object":    obj,
	}
}

// outboxLimit is how many versions the outbox lists, newest first.
const outboxLimit = 40

func (h *Handler) outbox(ctx context.Context, w http.ResponseWriter, lib *Library) {
	vs, err := h.Source.Versions(ctx, lib.ID)
	if err != nil {
		h.fail(w, err)
		return
	}
	items := []any{}
	for i := len(vs) - 1; i >= 0 && len(items) < 2*outboxLimit; i-- {
		items = append(items, h.create(lib, h.versionObject(lib, vs[i]), "/activity"), h.create(lib, h.noteObject(lib, vs[i]), "/activity"))
	}
	writeJSON(w, ActivityJSON, map[string]any{
		"@context":     []any{asContext, Namespace},
		"id":           h.libraryURL(lib.Handle) + "/outbox",
		"type":         "OrderedCollection",
		"totalItems":   2 * len(vs),
		"orderedItems": items,
	})
}

func (h *Handler) version(ctx context.Context, w http.ResponseWriter, r *http.Request, lib *Library, rest string) {
	numText, sub, _ := strings.Cut(rest, "/")
	pkg := false
	if t, ok := strings.CutSuffix(numText, ".paprika-lib"); ok && sub == "" {
		numText, pkg = t, true
	}
	n, err := strconv.ParseInt(numText, 10, 64)
	if err != nil || n <= 0 || strconv.FormatInt(n, 10) != numText {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	vs, err := h.Source.Versions(ctx, lib.ID)
	if err != nil {
		h.fail(w, err)
		return
	}
	var v *Version
	for i := range vs {
		if vs[i].Number == n {
			v = &vs[i]
		}
	}
	if v == nil {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	switch {
	case pkg:
		data, err := h.Source.Package(ctx, lib.ID, n)
		if err != nil {
			h.fail(w, err)
			return
		}
		sum := sha256.Sum256(data)
		tag := `"` + hex.EncodeToString(sum[:16]) + `"`
		w.Header().Set("ETag", tag)
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s-v%d.paprika-lib"`, lib.Handle, n))
		w.Header().Set("Content-Type", PackageType)
		w.Header().Set("Digest", "sha-256="+base64.StdEncoding.EncodeToString(sum[:]))
		http.ServeContent(w, r, "", v.CreatedAt, bytes.NewReader(data))
	case sub == "":
		obj := h.versionObject(lib, *v)
		obj["@context"] = []any{asContext, Namespace}
		writeJSON(w, ActivityJSON, obj)
	case sub == "note":
		obj := h.noteObject(lib, *v)
		obj["@context"] = asContext
		writeJSON(w, ActivityJSON, obj)
	case sub == "activity", sub == "note/activity":
		var obj map[string]any
		if sub == "activity" {
			obj = h.versionObject(lib, *v)
		} else {
			obj = h.noteObject(lib, *v)
		}
		act := h.create(lib, obj, "/activity")
		act["@context"] = []any{asContext, Namespace}
		writeJSON(w, ActivityJSON, act)
	default:
		writeError(w, http.StatusNotFound, "not found")
	}
}

func writeJSON(w http.ResponseWriter, contentType string, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "public, max-age=300")
	_, _ = w.Write(b)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
