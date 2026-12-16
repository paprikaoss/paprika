package server

import (
	"encoding/base64"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
)

const (
	// CLISessionPath authenticates a local loopback CLI process for the server's
	// current unlock cycle after verifying the owner's password and, when TOTP is
	// enabled, a two-factor code (PAP-A-224).
	CLISessionPath = "/api/auth/cli/session"

	// CLIKeysPath returns allowlisted operational keys to a loopback CLI process
	// presenting the active unlock cycle's CLI session token (PAP-A-224).
	CLIKeysPath = "/api/auth/cli/keys"

	// CLISessionSuffix is the sibling file next to <db> that holds the ephemeral
	// CLI session token (mode 0600). It carries no cryptographic material and
	// becomes useless as soon as the server locks or restarts.
	CLISessionSuffix = ".cli-session"

	// ServeInfoSuffix is the sibling file next to <db> that records the running
	// server's loopback address (127.0.0.1:<port>) so local CLI commands find it
	// automatically on custom or ephemeral ports.
	ServeInfoSuffix = ".serve"

	maxCLIWantKeys = 8
)

type cliSession struct {
	hash    [32]byte
	created time.Time
}

func (l *login) cliRoutes(r gin.IRoutes) {
	r.Any(CLISessionPath, l.handleCLISession)
	r.Any(CLIKeysPath, l.handleCLIKeys)
}

func cliSessionFile(keysPath string) string {
	return strings.TrimSuffix(keysPath, ".keys") + CLISessionSuffix
}

func (l *login) clearCLISessionLocked() {
	l.cliSession = nil
	if l.path != "" {
		_ = os.Remove(cliSessionFile(l.path))
	}
}

func (l *login) clearCLISession() {
	l.mu.Lock()
	l.clearCLISessionLocked()
	l.mu.Unlock()
}

func allowedCLIKey(name string) bool {
	switch name {
	case DBKey, libpkg.VaultKey, backup.VaultKey:
		return true
	default:
		return false
	}
}

func validateCLIWant(want []string) bool {
	if len(want) > maxCLIWantKeys {
		return false
	}
	for _, name := range want {
		if !allowedCLIKey(name) {
			return false
		}
	}
	return true
}

// CanonicalKeysPath resolves symlinks and cleans a keystore path so the server
// can verify a loopback CLI caller's database identity without running
// filesystem operations on client-supplied paths.
func CanonicalKeysPath(p string) string {
	if p == "" {
		return ""
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return ""
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		return real
	}
	return abs
}

func sameKeysFile(serverKeysPath, clientKeysPath string) bool {
	if serverKeysPath == "" || clientKeysPath == "" {
		return false
	}
	want := CanonicalKeysPath(serverKeysPath)
	if want == "" {
		return false
	}
	return sameHash(hashOf(want), hashOf(clientKeysPath))
}

func cliBearer(r *http.Request) (string, bool) {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return "", false
	}
	return token, true
}

func (l *login) cliSessionOKLocked(r *http.Request, keysPath string) bool {
	if l.ks == nil || l.cliSession == nil || !loopbackRemote(r) {
		return false
	}
	token, ok := cliBearer(r)
	if !ok || !sameHash(hashOf(token), l.cliSession.hash) {
		return false
	}
	return sameKeysFile(l.path, keysPath)
}

func (l *login) extractCLIKeysLocked(want []string) *jsonv.Object {
	keys := jsonv.NewObject()
	for _, name := range want {
		raw := l.ks.Key(name)
		if len(raw) == 0 {
			continue
		}
		keys.Set(name, base64.StdEncoding.EncodeToString(raw))
		clear(raw)
	}
	return keys
}

func (l *login) handleCLISession(c *gin.Context) {
	c.Writer.Header().Set("Cache-Control", "no-store")
	var in struct {
		KeysPath string   `json:"keysPath"`
		Password string   `json:"password"`
		TOTP     string   `json:"totp"`
		Want     []string `json:"want"`
	}
	if !readAuthBody(c, &in) {
		return
	}
	if !loopbackRemote(c.Request) {
		send(c.Writer, http.StatusForbidden, errBody("CLI sessions are only handed to a process on the server's own computer"), "")
		return
	}
	if !validateCLIWant(in.Want) {
		send(c.Writer, http.StatusBadRequest, errBody("requested key is not available to the CLI"), "")
		return
	}
	host := remoteHost(c.Request)
	if wait := l.retryAfter(host); wait > 0 {
		tooMany(c, wait)
		return
	}
	l.mu.Lock()
	var sealed *keystore.Sealed
	if l.ks != nil {
		sealed = l.ks.Sealed()
	}
	l.mu.Unlock()
	if sealed == nil {
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	if !sameKeysFile(l.path, in.KeysPath) {
		send(c.Writer, http.StatusConflict, errBody("this server is serving a different database"), "")
		return
	}
	if in.Password == "" {
		send(c.Writer, http.StatusBadRequest, errBody("send the owner's password"), "")
		return
	}
	var (
		opened *keystore.Keystore
		err    error
	)
	if kerr := l.slowKDF(c.Request.Context(), func() { opened, err = sealed.UnlockPassword(in.Password) }); kerr != nil {
		return
	}
	if errors.Is(err, keystore.ErrWrongSecret) {
		l.failed(host)
		send(c.Writer, http.StatusUnauthorized, errBody("wrong password"), "")
		return
	}
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	if !l.checkTwoFactor(c, host, opened, in.TOTP) {
		opened.Wipe()
		return
	}
	opened.Wipe()
	l.succeeded(host)

	l.mu.Lock()
	if l.ks == nil {
		l.mu.Unlock()
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	if !sameKeysFile(l.path, in.KeysPath) {
		l.mu.Unlock()
		send(c.Writer, http.StatusConflict, errBody("this server is serving a different database"), "")
		return
	}
	token := randomToken()
	l.cliSession = &cliSession{hash: hashOf(token), created: l.now()}
	keys := l.extractCLIKeysLocked(in.Want)
	l.mu.Unlock()
	l.logf("login: sessão da CLI autorizada para este destravamento (de " + host + ")")
	send(c.Writer, http.StatusOK, jsonv.NewObject("token", token, "keys", keys), "")
}

func (l *login) handleCLIKeys(c *gin.Context) {
	c.Writer.Header().Set("Cache-Control", "no-store")
	var in struct {
		KeysPath string   `json:"keysPath"`
		Want     []string `json:"want"`
	}
	if !readAuthBody(c, &in) {
		return
	}
	if !loopbackRemote(c.Request) {
		send(c.Writer, http.StatusForbidden, errBody("CLI sessions are only handed to a process on the server's own computer"), "")
		return
	}
	if !validateCLIWant(in.Want) {
		send(c.Writer, http.StatusBadRequest, errBody("requested key is not available to the CLI"), "")
		return
	}
	l.mu.Lock()
	if l.ks == nil {
		l.mu.Unlock()
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	if !sameKeysFile(l.path, in.KeysPath) {
		l.mu.Unlock()
		send(c.Writer, http.StatusConflict, errBody("this server is serving a different database"), "")
		return
	}
	token, ok := cliBearer(c.Request)
	if !ok || l.cliSession == nil || !sameHash(hashOf(token), l.cliSession.hash) {
		l.mu.Unlock()
		send(c.Writer, http.StatusUnauthorized, errBody("CLI session expired or invalid"), "")
		return
	}
	keys := l.extractCLIKeysLocked(in.Want)
	l.mu.Unlock()
	send(c.Writer, http.StatusOK, jsonv.NewObject("keys", keys), "")
}
