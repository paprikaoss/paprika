package server

import (
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	maxFullSnapshots    = 4
	maxPartialSnapshots = 8
)

type fullSnapEntry struct {
	docID       string
	version     int64
	doc         *core.Document
	docJSON     string
	apiDocBytes []byte
}

type partialSnapEntry struct {
	docID    string
	version  int64
	pagesKey string
	doc      *core.Document
	closure  pageClosure
	docJSON  string
}

// snapshotCache memoizes serialized document and partial-page snapshots keyed by
// (workspace id, version, document pointer) so multiple tabs, reconnects, reloads
// and GET /api/document calls do not re-stringify the same document version.
type snapshotCache struct {
	mu      sync.Mutex
	full    []fullSnapEntry
	partial []partialSnapEntry

	fullHits      atomic.Int64
	fullMisses    atomic.Int64
	partialHits   atomic.Int64
	partialMisses atomic.Int64
}

func newSnapshotCache() *snapshotCache { return &snapshotCache{} }

func (c *snapshotCache) docJSON(doc *core.Document, version int64) string {
	docID := doc.Str("id")
	c.mu.Lock()
	for i := range c.full {
		if c.full[i].docID == docID && c.full[i].version == version && c.full[i].doc == doc {
			raw := c.full[i].docJSON
			if i > 0 {
				hit := c.full[i]
				copy(c.full[1:i+1], c.full[0:i])
				c.full[0] = hit
			}
			c.mu.Unlock()
			c.fullHits.Add(1)
			return raw
		}
	}
	c.mu.Unlock()

	c.fullMisses.Add(1)
	raw := jsonv.Stringify(doc, "")

	c.mu.Lock()
	// Drop any older version for the same workspace before inserting at MRU position 0.
	kept := c.full[:0]
	for _, e := range c.full {
		if e.docID == docID && (e.version != version || e.doc != doc) {
			continue
		}
		if e.docID == docID && e.version == version && e.doc == doc {
			continue
		}
		kept = append(kept, e)
	}
	if len(kept) >= maxFullSnapshots {
		kept = kept[:maxFullSnapshots-1]
	}
	entry := fullSnapEntry{docID: docID, version: version, doc: doc, docJSON: raw}
	next := make([]fullSnapEntry, 0, len(kept)+1)
	next = append(next, entry)
	next = append(next, kept...)
	c.full = next
	c.mu.Unlock()
	return raw
}

func (c *snapshotCache) apiDocumentBytes(doc *core.Document, version int64) []byte {
	docID := doc.Str("id")
	c.mu.Lock()
	for i := range c.full {
		if c.full[i].docID == docID && c.full[i].version == version && c.full[i].doc == doc {
			if c.full[i].apiDocBytes != nil {
				out := c.full[i].apiDocBytes
				if i > 0 {
					hit := c.full[i]
					copy(c.full[1:i+1], c.full[0:i])
					c.full[0] = hit
				}
				c.mu.Unlock()
				c.fullHits.Add(1)
				return out
			}
			break
		}
	}
	c.mu.Unlock()

	raw := c.docJSON(doc, version)
	ver := strconv.FormatInt(version, 10)
	out := make([]byte, 0, len(`{"doc":,"version":}`)+len(raw)+len(ver))
	out = append(out, `{"doc":`...)
	out = append(out, raw...)
	out = append(out, `,"version":`...)
	out = append(out, ver...)
	out = append(out, '}')

	c.mu.Lock()
	for i := range c.full {
		if c.full[i].docID == docID && c.full[i].version == version && c.full[i].doc == doc {
			c.full[i].apiDocBytes = out
			break
		}
	}
	c.mu.Unlock()
	return out
}

func (c *snapshotCache) apiDocument(doc *core.Document, version int64) string {
	return string(c.apiDocumentBytes(doc, version))
}

func (c *snapshotCache) docMessage(doc *core.Document, version int64, actor, label, kind string, canUndo, canRedo bool) string {
	raw := c.docJSON(doc, version)
	tail := jsonv.Stringify(jsonv.NewObject(
		"version", float64(version),
		"actor", actor,
		"label", label,
		"kind", kind,
		"canUndo", canUndo,
		"canRedo", canRedo,
	), "")
	var b strings.Builder
	b.Grow(len(`{"type":"doc","doc":`) + len(raw) + len(tail))
	b.WriteString(`{"type":"doc","doc":`)
	b.WriteString(raw)
	b.WriteByte(',')
	b.WriteString(tail[1:])
	return b.String()
}

func (c *snapshotCache) partialSnapshot(doc *core.Document, want []string, version int64) (pageClosure, string) {
	docID := doc.Str("id")
	loaded := livePages(doc, want)
	pagesKey := strings.Join(loaded, "\x00")

	c.mu.Lock()
	for i := range c.partial {
		e := c.partial[i]
		if e.docID == docID && e.version == version && e.pagesKey == pagesKey && e.doc == doc {
			if i > 0 {
				copy(c.partial[1:i+1], c.partial[0:i])
				c.partial[0] = e
			}
			c.mu.Unlock()
			c.partialHits.Add(1)
			return e.closure, e.docJSON
		}
	}
	c.mu.Unlock()

	c.partialMisses.Add(1)
	cl := computeClosure(doc, loaded)
	raw := jsonv.Stringify(partialDoc(doc, cl), "")

	c.mu.Lock()
	kept := c.partial[:0]
	for _, e := range c.partial {
		if e.docID == docID && (e.version != version || e.doc != doc) {
			continue
		}
		if e.docID == docID && e.version == version && e.pagesKey == pagesKey && e.doc == doc {
			continue
		}
		kept = append(kept, e)
	}
	if len(kept) >= maxPartialSnapshots {
		kept = kept[:maxPartialSnapshots-1]
	}
	entry := partialSnapEntry{docID: docID, version: version, pagesKey: pagesKey, doc: doc, closure: cl, docJSON: raw}
	next := make([]partialSnapEntry, 0, len(kept)+1)
	next = append(next, entry)
	next = append(next, kept...)
	c.partial = next
	c.mu.Unlock()
	return cl, raw
}

func (c *snapshotCache) partialDocMessage(doc *core.Document, want []string, version int64, actor, label, kind string, canUndo, canRedo bool) (string, pageClosure) {
	cl, raw := c.partialSnapshot(doc, want, version)
	tail := jsonv.Stringify(jsonv.NewObject(
		"version", float64(version),
		"actor", actor,
		"label", label,
		"kind", kind,
		"canUndo", canUndo,
		"canRedo", canRedo,
		"partial", jsonv.NewObject("loaded", loadedList(cl.loaded)),
	), "")
	var b strings.Builder
	b.Grow(len(`{"type":"doc","doc":`) + len(raw) + len(tail))
	b.WriteString(`{"type":"doc","doc":`)
	b.WriteString(raw)
	b.WriteByte(',')
	b.WriteString(tail[1:])
	return b.String(), cl
}
