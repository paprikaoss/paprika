package server

import (
	"crypto/subtle"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	setupLinkParam  = "setup"
	setupLinkWindow = 10 * time.Minute
	SetupLinkPath   = "/api/auth/setup-link"
)

type setupLink struct {
	hash  [32]byte
	until time.Time
}

func (l *login) setupLinkRoutes(r gin.IRoutes) {
	r.Any(SetupLinkPath, l.handleSetupLink)
}

func (l *login) handleSetupLink(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		return
	}
	if !loopbackRemote(c.Request) {
		send(c.Writer, http.StatusForbidden, errBody("a setup link is only handed to a process on the server's own computer (inside the container with Docker)"), "")
		return
	}
	if l.desktop != nil {
		send(c.Writer, http.StatusConflict, errBody("the desktop app sets up in its own window"), "")
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.state() != StateSetup {
		send(c.Writer, http.StatusConflict, errBody("this Paprika already has an owner profile"), "")
		return
	}
	if l.claimExpiredLocked() {
		send(c.Writer, http.StatusGone, errBody("the first-setup window expired: restart the server to open a new one"), "")
		return
	}
	if l.claim != nil {
		send(c.Writer, http.StatusConflict, errBody("the first setup is already in progress in another browser"), "")
		return
	}
	value := randomToken()
	until := l.now().Add(setupLinkWindow)
	l.link = &setupLink{hash: hashOf(value), until: until}
	l.logf("login: link da primeira configuração entregue a um processo local (vale " + setupLinkWindow.String() + ", uma vez)")
	send(c.Writer, http.StatusOK, jsonv.NewObject("path", "/?"+setupLinkParam+"="+value, "expiresAt", until.UTC().Format(time.RFC3339)), "")
}

func sameHash(a, b [32]byte) bool { return subtle.ConstantTimeCompare(a[:], b[:]) == 1 }

func (l *login) setupLinkVisit(w http.ResponseWriter, r *http.Request) bool {
	q := r.URL.Query()
	if !q.Has(setupLinkParam) {
		return false
	}
	given := q.Get(setupLinkParam)
	l.mu.Lock()
	if link := l.link; link != nil && given != "" && l.claim == nil && l.state() == StateSetup && l.now().Before(link.until) && sameHash(hashOf(given), link.hash) {
		l.link = nil
		value := randomToken()
		l.claim = &setupClaim{owner: hashOf(value), from: remoteHost(r), at: l.now()}
		setCookie(w, r, SetupCookie, value, int(setupWindow/time.Second))
		l.logf("login: primeira configuração reservada pelo link para o navegador em " + l.claim.from + " (vale " + setupWindow.String() + ")")
	}
	l.mu.Unlock()
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, safeRedirectTarget(r.URL, setupLinkParam), http.StatusSeeOther)
	return true
}
