package server

import (
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

func TestSnapshotCacheMatchesStringifyAndReusesPerVersion(t *testing.T) {
	s, err := OpenStore(filepath.Join(t.TempDir(), "snap.db"), OpenOptions{Poll: -1})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	op1, _ := jsonv.Parse([]byte(`{"op":"add_page","id":"p1","name":"Page 1"}`))
	op2, _ := jsonv.Parse([]byte(`{"op":"create","parentId":"p1","node":{"type":"rect","id":"r1","name":"Box \"A\"","width":120,"height":80}}`))
	if _, err := s.Apply([]any{op1, op2}, "user", "seed"); err != nil {
		t.Fatal(err)
	}

	doc, version, cu, cr := s.Snapshot()
	cache := newSnapshotCache()

	// 1. GET /api/document exact byte-for-byte parity + cache hit on repeat + zero-copy byte slice reuse.
	wantAPI := jsonv.Stringify(jsonv.NewObject("doc", doc, "version", float64(version)), "")
	gotBytes1 := cache.apiDocumentBytes(doc, version)
	gotBytes2 := cache.apiDocumentBytes(doc, version)
	if string(gotBytes1) != wantAPI || string(gotBytes2) != wantAPI {
		t.Fatalf("apiDocumentBytes mismatch:\nwant=%s\ngot1=%s\ngot2=%s", wantAPI, gotBytes1, gotBytes2)
	}
	if len(gotBytes1) > 0 && &gotBytes1[0] != &gotBytes2[0] {
		t.Fatalf("apiDocumentBytes did not reuse cached backing slice on hit")
	}
	if cache.fullMisses.Load() != 1 || cache.fullHits.Load() != 1 {
		t.Fatalf("expected 1 miss / 1 hit, got misses=%d hits=%d", cache.fullMisses.Load(), cache.fullHits.Load())
	}

	// 2. Full WS docMessage shares the same cached docJSON (another cache hit, 0 extra misses) and matches jsonv.Stringify.
	wantWS := jsonv.Stringify(jsonv.NewObject("type", "doc", "doc", doc, "version", float64(version),
		"actor", "agent:claude", "label", "draw \"box\"\nline", "kind", "op", "canUndo", cu, "canRedo", cr), "")
	gotWS := cache.docMessage(doc, version, "agent:claude", "draw \"box\"\nline", "op", cu, cr)
	if gotWS != wantWS {
		t.Fatalf("docMessage mismatch:\nwant=%s\ngot =%s", wantWS, gotWS)
	}
	if cache.fullMisses.Load() != 1 || cache.fullHits.Load() != 2 {
		t.Fatalf("docMessage should hit shared docJSON cache: misses=%d hits=%d", cache.fullMisses.Load(), cache.fullHits.Load())
	}

	// 3. Partial WS snapshot exact byte-for-byte parity + cache hit on repeat.
	wantClosure := computeClosure(doc, []string{"p1"})
	wantPartial := partialDocMessage(doc, wantClosure, version, "server", "", "reload", cu, cr)
	gotPartial1, c1 := cache.partialDocMessage(doc, []string{"p1"}, version, "server", "", "reload", cu, cr)
	gotPartial2, c2 := cache.partialDocMessage(doc, []string{"p1"}, version, "server", "", "reload", cu, cr)
	if gotPartial1 != wantPartial || gotPartial2 != wantPartial {
		t.Fatalf("partialDocMessage mismatch:\nwant=%s\ngot1=%s", wantPartial, gotPartial1)
	}
	if len(c1.loaded) != 1 || c1.loaded[0] != "p1" || len(c2.loaded) != 1 || c2.loaded[0] != "p1" {
		t.Fatalf("unexpected loaded pages: %v %v", c1.loaded, c2.loaded)
	}
	if cache.partialMisses.Load() != 1 || cache.partialHits.Load() != 1 {
		t.Fatalf("partial cache expected 1 miss / 1 hit, got misses=%d hits=%d", cache.partialMisses.Load(), cache.partialHits.Load())
	}

	// 4. New version invalidates old cached version for the workspace and serializes fresh data.
	op3, _ := jsonv.Parse([]byte(`{"op":"update","id":"r1","props":{"width":240}}`))
	if _, err := s.Apply([]any{op3}, "user", "resize"); err != nil {
		t.Fatal(err)
	}
	doc2, version2, cu2, cr2 := s.Snapshot()
	wantAPI2 := jsonv.Stringify(jsonv.NewObject("doc", doc2, "version", float64(version2)), "")
	if got := cache.apiDocument(doc2, version2); got != wantAPI2 {
		t.Fatalf("new version apiDocument mismatch")
	}
	if cache.fullMisses.Load() != 2 {
		t.Fatalf("expected 2 misses after version bump, got %d", cache.fullMisses.Load())
	}
	wantPartial2 := partialDocMessage(doc2, computeClosure(doc2, []string{"p1"}), version2, "server", "", "reload", cu2, cr2)
	if got, _ := cache.partialDocMessage(doc2, []string{"p1"}, version2, "server", "", "reload", cu2, cr2); got != wantPartial2 {
		t.Fatalf("new version partialDocMessage mismatch")
	}
	if cache.partialMisses.Load() != 2 {
		t.Fatalf("expected 2 partial misses after version bump, got %d", cache.partialMisses.Load())
	}

	// 5. Replacing a document object at the same (docID, version) never returns a stale cached string.
	cloned := jsonv.Clone(doc2).(*jsonv.Object)
	cloned.Set("name", "Replaced at same version")
	wantCloned := jsonv.Stringify(jsonv.NewObject("doc", cloned, "version", float64(version2)), "")
	if got := cache.apiDocument(cloned, version2); got != wantCloned {
		t.Fatalf("pointer-identity guard failed for replaced document at same version")
	}

	// 6. Concurrent access under -race.
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for range 25 {
				_ = cache.apiDocument(doc2, version2)
				_ = cache.docMessage(doc2, version2, "server", "", "reload", cu2, cr2)
				_, _ = cache.partialDocMessage(doc2, []string{"p1"}, version2, "server", "", "reload", cu2, cr2)
			}
		})
	}
	wg.Wait()
}

func BenchmarkSnapshotSerializeWorstCase(b *testing.B) {
	s, err := OpenStore(filepath.Join(b.TempDir(), "bench.db"), OpenOptions{Poll: -1})
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()

	var seed []any
	opPage, _ := jsonv.Parse([]byte(`{"op":"add_page","id":"p1","name":"Heavy"}`))
	seed = append(seed, opPage)
	for i := range 5000 {
		op, _ := jsonv.Parse([]byte(fmt.Sprintf(`{"op":"create","parentId":"p1","node":{"type":"rect","id":"n%d","name":"Layer %d","x":%d,"y":%d,"width":40,"height":20,"fill":"#3b82f6"}}`, i, i, (i%50)*44, (i/50)*24)))
		seed = append(seed, op)
	}
	if _, err := s.Apply(seed, "user", "seed"); err != nil {
		b.Fatal(err)
	}
	doc, version, cu, cr := s.Snapshot()

	b.Run("uncached_docMessage", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			_ = jsonv.Stringify(jsonv.NewObject("type", "doc", "doc", doc, "version", float64(version),
				"actor", "server", "label", "", "kind", "reload", "canUndo", cu, "canRedo", cr), "")
		}
	})
	b.Run("cached_apiDocumentBytes", func(b *testing.B) {
		cache := newSnapshotCache()
		_ = cache.apiDocumentBytes(doc, version) // warm
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			_ = cache.apiDocumentBytes(doc, version)
		}
	})
	b.Run("cached_docMessage", func(b *testing.B) {
		cache := newSnapshotCache()
		_ = cache.docMessage(doc, version, "server", "", "reload", cu, cr) // warm
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			_ = cache.docMessage(doc, version, "server", "", "reload", cu, cr)
		}
	})
	b.Run("uncached_partialDocMessage", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			cl := computeClosure(doc, []string{"p1"})
			_ = partialDocMessage(doc, cl, version, "server", "", "reload", cu, cr)
		}
	})
	b.Run("cached_partialDocMessage", func(b *testing.B) {
		cache := newSnapshotCache()
		_, _ = cache.partialDocMessage(doc, []string{"p1"}, version, "server", "", "reload", cu, cr) // warm
		b.ReportAllocs()
		b.ResetTimer()
		for b.Loop() {
			_, _ = cache.partialDocMessage(doc, []string{"p1"}, version, "server", "", "reload", cu, cr)
		}
	})
}
