package server

import (
	"context"
	"fmt"
	"os"
	"runtime/debug"
	"runtime/metrics"
	"strconv"
	"strings"
	"time"
)

// The share of the container's memory limit the Go heap may use before the GC works harder: the rest is for Chrome
// (render_screenshot) and what the runtime keeps outside the heap.
const goShareOfLimit = 0.6

var cgroupLimitFiles = []string{"/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"}

func cgroupMemoryLimit(files []string) int64 {
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		v := strings.TrimSpace(string(raw))
		if v == "" || v == "max" {
			return 0
		}
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 || n >= 1<<50 {
			return 0
		}
		return n
	}
	return 0
}

func softLimitFor(container int64, env string) (int64, string) {
	if env != "" {
		return 0, ""
	}
	if container <= 0 {
		return 0, ""
	}
	return int64(float64(container) * goShareOfLimit), fmt.Sprintf("memória: limite do container %s, limite suave do Go %s (GOMEMLIMIT muda)", mib(container), mib(int64(float64(container)*goShareOfLimit)))
}

func mib(n int64) string { return fmt.Sprintf("%d MiB", n>>20) }

// ApplyMemoryLimit gives the Go runtime a soft memory limit from the container's cgroup limit, unless GOMEMLIMIT is set, so the
// GC collects harder before the kernel kills the process. It returns the limit in force (0: none).
func ApplyMemoryLimit(log func(string)) int64 {
	limit, msg := softLimitFor(cgroupMemoryLimit(cgroupLimitFiles), os.Getenv("GOMEMLIMIT"))
	if limit > 0 {
		debug.SetMemoryLimit(limit)
		if log != nil {
			log(msg)
		}
		return limit
	}
	if cur := debug.SetMemoryLimit(-1); cur < 1<<62 {
		return cur
	}
	return 0
}

func heapBytes() int64 {
	s := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(s)
	if s[0].Value.Kind() != metrics.KindUint64 {
		return 0
	}
	return int64(s[0].Value.Uint64())
}

type memoryWarner struct {
	limit int64
	every time.Duration
	last  time.Time
}

func (w *memoryWarner) check(now time.Time, heap int64) string {
	if w.limit <= 0 || heap < w.limit*8/10 || (!w.last.IsZero() && now.Sub(w.last) < w.every) {
		return ""
	}
	w.last = now
	return fmt.Sprintf("AVISO: memória do servidor perto do limite: heap %s de %s (%d%%). Feche workspaces que não está usando ou aumente o mem_limit do container.", mib(heap), mib(w.limit), heap*100/w.limit)
}

// WatchMemory logs, at most every ten minutes, when the live heap passes 80% of the soft limit.
func WatchMemory(ctx context.Context, limit int64, log func(string)) {
	if limit <= 0 || log == nil {
		return
	}
	w := &memoryWarner{limit: limit, every: 10 * time.Minute}
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			if msg := w.check(now, heapBytes()); msg != "" {
				log(msg)
			}
		}
	}
}
