package server

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/totp"
)

const (
	TOTPKey    = "totp"
	totpIssuer = "Paprika"
)

func (l *login) checkTwoFactor(c *gin.Context, host string, ks *keystore.Keystore, code string) bool {
	secret := ks.Key(TOTPKey)
	if secret == nil {
		return true
	}
	if code == "" {
		send(c.Writer, http.StatusUnauthorized, jsonv.NewObject("error", "two-factor code required", "twoFactor", true), "")
		return false
	}
	l.mu.Lock()
	step, ok := totp.Verify(secret, code, l.now(), l.totpLast)
	if ok {
		l.totpLast = step
	}
	l.mu.Unlock()
	if !ok {
		l.failed(host)
		send(c.Writer, http.StatusUnauthorized, jsonv.NewObject("error", "wrong two-factor code", "twoFactor", true), "")
		return false
	}
	return true
}

func (l *login) twoFactorRoutes(r gin.IRoutes) {
	r.Any("/api/auth/2fa/setup", l.handleTwoFactorSetup)
	r.Any("/api/auth/2fa/enable", l.handleTwoFactorEnable)
	r.Any("/api/auth/2fa/disable", l.handleTwoFactorDisable)
}

func postOnly(c *gin.Context) bool {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		return false
	}
	return true
}

func (l *login) handleTwoFactorSetup(c *gin.Context) {
	if !postOnly(c) || !l.requirePerson(c) {
		return
	}
	name, _ := l.profileName()
	if name == "" {
		name = "owner"
	}
	l.mu.Lock()
	if l.ks == nil || l.ks.Key(TOTPKey) != nil {
		l.mu.Unlock()
		send(c.Writer, http.StatusConflict, errBody("two-step verification is already on, or this Paprika is locked"), "")
		return
	}
	clear(l.totpDraft)
	l.totpDraft = totp.NewSecret()
	secret := l.totpDraft
	l.mu.Unlock()
	send(c.Writer, http.StatusOK, jsonv.NewObject("secret", totp.Encode(secret), "uri", totp.URI(secret, name, totpIssuer)), "")
}

func (l *login) handleTwoFactorEnable(c *gin.Context) {
	if !postOnly(c) || !l.requirePerson(c) {
		return
	}
	var in struct {
		Code string `json:"code"`
	}
	if !readAuthBody(c, &in) {
		return
	}
	host := remoteHost(c.Request)
	if wait := l.retryAfter(host); wait > 0 {
		tooMany(c, wait)
		return
	}
	l.mu.Lock()
	draft, ks := l.totpDraft, l.ks
	l.mu.Unlock()
	if draft == nil || ks == nil {
		send(c.Writer, http.StatusConflict, errBody("start the setup first"), "")
		return
	}
	step, ok := totp.Verify(draft, in.Code, l.now(), 0)
	if !ok {
		l.failed(host)
		send(c.Writer, http.StatusUnauthorized, errBody("wrong two-factor code"), "")
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ks == nil {
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	l.ks.SetKey(TOTPKey, draft)
	if err := l.ks.Save(l.path); err != nil {
		l.ks.DropKey(TOTPKey)
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	l.totpDraft = nil
	l.totpLast = step
	l.clearCLISessionLocked()
	l.logf("login: verificação em duas etapas ligada (de " + host + ")")
	send(c.Writer, http.StatusOK, jsonv.NewObject("twoFactor", true), "")
}

func (l *login) handleTwoFactorDisable(c *gin.Context) {
	if !postOnly(c) || !l.requirePerson(c) {
		return
	}
	var in struct {
		Password string `json:"password"`
	}
	if !readAuthBody(c, &in) || !l.verifyPassword(c, in.Password) {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ks == nil {
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	l.ks.DropKey(TOTPKey)
	if err := l.ks.Save(l.path); err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	l.logf("login: verificação em duas etapas desligada (de " + remoteHost(c.Request) + ")")
	send(c.Writer, http.StatusOK, jsonv.NewObject("twoFactor", false), "")
}
