package server

import (
	"net/http"
	"sync/atomic"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	WindowCookie = "paprika_window"
	desktopParam = "desktop"
)

type Keychain interface {
	Remember(key []byte) error
	Forget() error
}

type DesktopOptions struct {
	Window   string
	Kind     string
	Keychain Keychain
	Key      []byte
}

type desktop struct {
	window     string
	kind       string
	keychain   Keychain
	remembered bool
	failed     bool
	loggedOut  bool
	claimed    atomic.Bool
}

func newDesktop(o *DesktopOptions) *desktop {
	if o == nil || o.Window == "" || o.Keychain == nil {
		return nil
	}
	return &desktop{window: o.Window, kind: o.Kind, keychain: o.Keychain}
}

func (l *login) startDesktop(key []byte) {
	d := l.desktop
	if d == nil || len(key) == 0 {
		return
	}
	defer clear(key)
	if err := l.unlockWithVaultKey(key, "login: destravado pela chave lembrada no app desktop; o navegador ainda pede a senha"); err != nil {
		l.logf("login: a chave lembrada no app desktop não abriu este Paprika; a janela pede a senha e Lembrar fica desligado")
		l.mu.Lock()
		d.failed = true
		l.mu.Unlock()
		if err := d.keychain.Forget(); err != nil {
			l.logf("login: não deu para apagar a chave lembrada: " + err.Error())
		}
		return
	}
	l.mu.Lock()
	d.remembered = true
	l.mu.Unlock()
}

func (l *login) windowOK(r *http.Request) bool {
	if l.desktop == nil {
		return false
	}
	c, err := r.Cookie(WindowCookie)
	return err == nil && sameSecret(c.Value, l.desktop.window)
}

func (l *login) desktopLink(w http.ResponseWriter, r *http.Request) bool {
	given := r.URL.Query().Get(desktopParam)
	if l.desktop == nil || given == "" {
		return false
	}
	if sameSecret(given, l.desktop.window) && l.desktop.claimed.CompareAndSwap(false, true) {
		setCookie(w, r, WindowCookie, l.desktop.window, 0)
	}
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, safeRedirectTarget(r.URL, desktopParam), http.StatusSeeOther)
	return true
}

func (l *login) desktopSession(w http.ResponseWriter, r *http.Request) {
	l.mu.Lock()
	defer l.mu.Unlock()
	d := l.desktop
	if d == nil || !d.remembered || d.loggedOut || l.ks == nil || !l.windowOK(r) || l.sessionOKLocked(r) {
		return
	}
	value := l.issueSession(w, r)
	cookies := r.Cookies()
	r.Header.Del("Cookie")
	for _, c := range cookies {
		if c.Name != SessionCookie {
			r.AddCookie(c)
		}
	}
	r.AddCookie(&http.Cookie{Name: SessionCookie, Value: value})
}

func (l *login) desktopBodyLocked() *jsonv.Object {
	d := l.desktop
	kind := d.kind
	if kind == "" {
		kind = "none"
	}
	return jsonv.NewObject("keychain", kind, "remembered", d.remembered, "rememberFailed", d.failed)
}

func (l *login) windowVaultLocked(r *http.Request, remember *bool) (vault []byte, drop bool, reportFalse bool) {
	d := l.desktop
	if d == nil || l.ks == nil || !l.windowOK(r) {
		return nil, false, false
	}
	d.failed = false
	if remember == nil {
		return nil, false, false
	}
	if *remember && d.kind != "" {
		return l.ks.VaultKey(), false, false
	}
	if !*remember && d.kind != "" {
		return nil, d.remembered, !d.remembered
	}
	return nil, false, false
}

func (l *login) remember(vault []byte) bool {
	defer clear(vault)
	err := l.desktop.keychain.Remember(vault)
	l.mu.Lock()
	if err == nil {
		l.desktop.remembered = true
	}
	l.mu.Unlock()
	if err != nil {
		l.logf("login: o chaveiro do sistema recusou a chave: " + err.Error())
		return false
	}
	l.logf("login: chave guardada no chaveiro do sistema (app desktop)")
	return true
}

func (l *login) forget() error {
	if err := l.desktop.keychain.Forget(); err != nil {
		l.logf("login: não deu para apagar a chave do chaveiro do sistema: " + err.Error())
		return err
	}
	l.mu.Lock()
	l.desktop.remembered = false
	l.mu.Unlock()
	l.logf("login: chave apagada do chaveiro do sistema (app desktop)")
	return nil
}

func (l *login) desktopRoutes(r gin.IRoutes) {
	r.Any("/api/auth/desktop/remember", l.handleDesktopRemember)
	r.Any("/api/auth/desktop/forget", l.handleDesktopForget)
}

func (l *login) requireWindow(c *gin.Context) bool {
	if !postOnly(c) || !l.requirePerson(c) {
		return false
	}
	if !l.windowOK(c.Request) {
		send(c.Writer, http.StatusForbidden, errBody("this only works in the desktop app window"), "")
		return false
	}
	return true
}

func (l *login) handleDesktopRemember(c *gin.Context) {
	if !l.requireWindow(c) {
		return
	}
	if l.desktop.kind == "" {
		send(c.Writer, http.StatusConflict, errBody("this computer has no keychain to remember the key in"), "")
		return
	}
	var in struct {
		Password string `json:"password"`
	}
	if !readAuthBody(c, &in) || !l.verifyPassword(c, in.Password) {
		return
	}
	l.mu.Lock()
	if l.ks == nil {
		l.mu.Unlock()
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	vault := l.ks.VaultKey()
	l.mu.Unlock()
	if !l.remember(vault) {
		send(c.Writer, http.StatusBadGateway, errBody("the system keychain refused the key"), "")
		return
	}
	l.mu.Lock()
	body := l.desktopBodyLocked()
	l.mu.Unlock()
	send(c.Writer, http.StatusOK, body, "")
}

func (l *login) handleDesktopForget(c *gin.Context) {
	if !l.requireWindow(c) {
		return
	}
	if err := l.forget(); err != nil {
		send(c.Writer, http.StatusBadGateway, errBody("the system keychain did not remove the key"), "")
		return
	}
	l.mu.Lock()
	body := l.desktopBodyLocked()
	l.mu.Unlock()
	send(c.Writer, http.StatusOK, body, "")
}
