package ap

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Listener is the federation listener: a second HTTP server, separate from the app, that serves only Handler.
type Listener struct {
	srv  *http.Server
	ln   net.Listener
	Addr string
}

// ParseBase checks the public base URL: https, a host, no path, query or credentials.
// Plain http is accepted only for a host that cannot be reached from outside (localhost, *.localhost, *.test), for tests
// and the local lab.
func ParseBase(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSuffix(strings.TrimSpace(raw), "/"))
	if err != nil {
		return nil, err
	}
	switch {
	case u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/"):
		return nil, errors.New("the public URL is https://host[:port], with nothing after the host")
	case u.Scheme == "https":
	case u.Scheme == "http" && localHost(u.Hostname()):
	default:
		return nil, errors.New("the public URL must be https (http only for localhost or *.test)")
	}
	u.Path = ""
	return u, nil
}

func localHost(h string) bool {
	h = strings.ToLower(h)
	return h == "localhost" || h == "127.0.0.1" || h == "::1" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".test")
}

// Listen starts the listener on addr (host:port).
func Listen(addr string, h *Handler) (*Listener, error) {
	var lc net.ListenConfig
	ln, err := lc.Listen(context.Background(), "tcp", addr)
	if err != nil {
		return nil, err
	}
	srv := &http.Server{
		Handler:           limit(h, 30, 60),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	l := &Listener{srv: srv, ln: ln, Addr: ln.Addr().String()}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) && h.Log != nil {
			h.Log("federação: " + err.Error())
		}
	}()
	return l, nil
}

// Shutdown stops the listener.
func (l *Listener) Shutdown(ctx context.Context) error { return l.srv.Shutdown(ctx) }

// limit answers 429 past perSecond requests a second (burst) from one remote address. Behind a reverse proxy every
// request comes from the proxy, so it becomes a limit for the whole listener.
func limit(next http.Handler, perSecond, burst float64) http.Handler {
	type bucket struct {
		tokens float64
		at     time.Time
	}
	var mu sync.Mutex
	buckets := map[string]*bucket{}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		now := time.Now()
		mu.Lock()
		if len(buckets) > 10000 {
			clear(buckets)
		}
		b := buckets[host]
		if b == nil {
			b = &bucket{tokens: burst, at: now}
			buckets[host] = b
		}
		b.tokens = min(burst, b.tokens+now.Sub(b.at).Seconds()*perSecond)
		b.at = now
		ok := b.tokens >= 1
		if ok {
			b.tokens--
		}
		mu.Unlock()
		if !ok {
			w.Header().Set("Retry-After", "1")
			writeError(w, http.StatusTooManyRequests, "too many requests")
			return
		}
		next.ServeHTTP(w, r)
	})
}
