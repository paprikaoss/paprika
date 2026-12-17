package server

import (
	"crypto/ed25519"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/totp"
)

// PublisherRotatePath rotates the keystore-held publisher key on a server running with login (PAP-A-212).
const PublisherRotatePath = "/api/auth/publisher-key/rotate"

func (l *login) publisherRotateRoutes(r gin.IRoutes) {
	r.Any(PublisherRotatePath, l.handlePublisherRotate)
}

func (l *login) checkLoopbackTwoFactor(c *gin.Context, code string) bool {
	l.mu.Lock()
	if l.ks == nil {
		l.mu.Unlock()
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return false
	}
	secret := l.ks.Key(TOTPKey)
	l.mu.Unlock()
	if secret == nil {
		return true
	}
	defer clear(secret)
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
		l.failed(remoteHost(c.Request))
		send(c.Writer, http.StatusUnauthorized, jsonv.NewObject("error", "wrong two-factor code", "twoFactor", true), "")
		return false
	}
	return true
}

func (l *login) handlePublisherRotate(c *gin.Context) {
	var in struct {
		Password string `json:"password"`
		TOTP     string `json:"totp"`
		KeysPath string `json:"keysPath"`
	}
	if !readAuthBody(c, &in) {
		return
	}
	l.mu.Lock()
	isPerson := l.personLocked(c.Request)
	isCLISession := !isPerson && in.Password == "" && l.cliSessionOKLocked(c.Request, in.KeysPath)
	l.mu.Unlock()
	if !isPerson && !isCLISession {
		if !loopbackRemote(c.Request) {
			send(c.Writer, http.StatusUnauthorized, errBody("sign in with the owner's password first"), "")
			return
		}
		if in.Password == "" {
			send(c.Writer, http.StatusBadRequest, errBody("send the owner's password to rotate the publisher key"), "")
			return
		}
		if !l.verifyPassword(c, in.Password) {
			return
		}
		if !l.checkLoopbackTwoFactor(c, in.TOTP) {
			return
		}
	} else if isPerson {
		if in.Password == "" {
			send(c.Writer, http.StatusBadRequest, errBody("send the owner's password to rotate the publisher key"), "")
			return
		}
		if !l.verifyPassword(c, in.Password) {
			return
		}
	}

	l.publisherMu.Lock()
	defer l.publisherMu.Unlock()

	keyPath := strings.TrimSuffix(l.path, ".keys") + libpkg.KeySuffix
	old, next, err := libpkg.RotateVaultKey(loginVault{l}, keyPath)
	switch {
	case errors.Is(err, ErrLocked):
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	case errors.Is(err, fs.ErrNotExist):
		send(c.Writer, http.StatusConflict, errBody("this Paprika has no publisher key yet: publish or export a library first"), "")
		return
	case errors.Is(err, libpkg.ErrMaxRotations):
		send(c.Writer, http.StatusConflict, errBody(err.Error()), "")
		return
	case err != nil:
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	oldFP := libpkg.KeyFingerprint(old.Public().(ed25519.PublicKey))
	nextFP := libpkg.KeyFingerprint(next.Public().(ed25519.PublicKey))
	rotPath := keyPath + libpkg.RotationsSuffix
	l.logf(fmt.Sprintf("bibliotecas: chave de publicador trocada de %s para %s (de %s)", oldFP, nextFP, remoteHost(c.Request)))
	send(c.Writer, http.StatusOK, jsonv.NewObject("old", oldFP, "new", nextFP, "rotations", rotPath), "")
}
