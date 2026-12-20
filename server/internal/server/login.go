package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/keystore"
)

const (
	SessionCookie = "paprika_session"
	SetupCookie   = "paprika_setup"

	StateSetup    = "setup"
	StateLocked   = "locked"
	StateUnlocked = "unlocked"

	setupWindow      = 30 * time.Minute
	sessionIdle      = 24 * time.Hour
	sessionMax       = 7 * 24 * time.Hour
	authBodyLimit    = 16 << 10
	maxProfileName   = 80
	freeAttempts     = 5
	maxLockout       = 15 * time.Minute
	limiterCap       = 4096
	concurrentArgon2 = 2

	lockedRPCCode = -32002
)

const lockedMessage = "This Paprika is locked: the owner must unlock it in the browser with the password."
const setupMessage = "This Paprika has no owner profile yet: finish the first setup in the browser."

const DBKey = "db"

type LoginOptions struct {
	KeysPath        string
	KDF             keystore.KDF
	Now             func() time.Time
	OnUnlock        func(Vault)
	OnLock          func()
	OnProfileChange func(name string)
	Open            func(key []byte) (*Store, TeamRoutes, error)
	Encrypt         func(ctx context.Context, key []byte) (*Store, TeamRoutes, string, error)
	VaultKey        []byte
	Desktop         *DesktopOptions
}

type Vault interface {
	Key(name string) []byte
	SetKeys(set map[string][]byte, drop ...string) error
	AgentScope(actor string) string
}

var ErrLocked = errors.New("this Paprika is locked")

type loginVault struct{ l *login }

func (v loginVault) AgentScope(actor string) string { return v.l.agentScope(actor) }

func (v loginVault) Key(name string) []byte {
	v.l.mu.Lock()
	defer v.l.mu.Unlock()
	if v.l.ks == nil {
		return nil
	}
	return v.l.ks.Key(name)
}

func (v loginVault) SetKeys(set map[string][]byte, drop ...string) error {
	v.l.mu.Lock()
	defer v.l.mu.Unlock()
	if v.l.ks == nil {
		return ErrLocked
	}
	for name, value := range set {
		v.l.ks.SetKey(name, value)
	}
	for _, name := range drop {
		v.l.ks.DropKey(name)
	}
	return v.l.ks.Save(v.l.path)
}

type session struct {
	id       string
	agent    string
	from     string
	created  time.Time
	lastSeen time.Time
}

type setupClaim struct {
	owner   [32]byte
	from    string
	at      time.Time
	expired bool
}

type pendingSetup struct {
	owner [32]byte
	ks    *keystore.Keystore
	name  string
}

type attempts struct {
	fails int
	until time.Time
	last  time.Time
}

type login struct {
	mu              sync.Mutex
	lifecycleMu     sync.Mutex
	codeMu          sync.Mutex
	publisherMu     sync.Mutex
	store           atomic.Pointer[Store]
	open            func(key []byte) (*Store, TeamRoutes, error)
	attach          func(*Store, TeamRoutes)
	detach          func()
	encrypt         func(ctx context.Context, key []byte) (*Store, TeamRoutes, string, error)
	path            string
	kdf             keystore.KDF
	now             func() time.Time
	logf            func(string)
	onUnlock        func(Vault)
	onLock          func()
	onProfileChange func(string)

	ks         *keystore.Keystore
	encrypted  bool
	migrating  bool
	claim      *setupClaim
	link       *setupLink
	pending    *pendingSetup
	sessions   map[[32]byte]*session
	cliSession *cliSession
	tries      map[string]*attempts
	totpLast   int64
	totpDraft  []byte
	argon2     chan struct{}
	desktop    *desktop
	docker     bool
	wsHub      atomic.Pointer[wsHub]
	unlockWG   sync.WaitGroup
}

func (l *login) closeAllWS() {
	if h := l.wsHub.Load(); h != nil {
		h.closeAll()
	}
}

func (l *login) closeSessionWS(key [32]byte) {
	if h := l.wsHub.Load(); h != nil {
		h.closeSession(key)
	}
}

func (l *login) closeOtherWS(keep [32]byte, hasKeep bool) {
	if h := l.wsHub.Load(); h != nil {
		h.closeOtherSessions(keep, hasKeep)
	}
}

func newLogin(store *Store, opts LoginOptions, logf func(string)) *login {
	now := opts.Now
	if now == nil {
		now = time.Now
	}
	kdf := opts.KDF
	if kdf.Alg == "" {
		kdf = keystore.DefaultKDF
	}
	l := &login{
		open:            opts.Open,
		encrypt:         opts.Encrypt,
		path:            opts.KeysPath,
		kdf:             kdf,
		now:             now,
		logf:            logf,
		onUnlock:        opts.OnUnlock,
		onLock:          opts.OnLock,
		onProfileChange: opts.OnProfileChange,
		sessions:        map[[32]byte]*session{},
		tries:           map[string]*attempts{},
		argon2:          make(chan struct{}, concurrentArgon2),
		desktop:         newDesktop(opts.Desktop),
		docker:          os.Getenv("PAPRIKA_INSTALL") == "docker",
	}
	if store != nil {
		l.store.Store(store)
	}
	l.encrypted = store == nil && opts.Open != nil
	return l
}

func (l *login) db() *sql.DB {
	if s := l.store.Load(); s != nil {
		return s.DB()
	}
	return nil
}

func randomKey() []byte {
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		panic(err)
	}
	return k
}

func (l *login) needsDBKey(ks *keystore.Keystore) bool {
	return l.encrypted && l.open != nil && ks.Key(DBKey) == nil
}

func (l *login) openStoreLocked(ks *keystore.Keystore) error {
	if !l.encrypted || l.open == nil || l.store.Load() != nil {
		return nil
	}
	dbKey := ks.Key(DBKey)
	defer clear(dbKey)
	store, team, err := l.open(dbKey)
	if err != nil {
		return fmt.Errorf("opening the database: %w", err)
	}
	l.store.Store(store)
	if l.attach != nil {
		l.attach(store, team)
	}
	return nil
}

func randomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func hashOf(v string) [32]byte { return sha256.Sum256([]byte(v)) }

func (l *login) state() string {
	if l.ks != nil {
		return StateUnlocked
	}
	if keystore.Exists(l.path) {
		return StateLocked
	}
	return StateSetup
}

func (l *login) State() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.state()
}

func (l *login) sessionKey(r *http.Request) ([32]byte, bool) {
	c, err := r.Cookie(SessionCookie)
	if err != nil || c.Value == "" {
		return [32]byte{}, false
	}
	return hashOf(c.Value), true
}

func (l *login) sessionOKLocked(r *http.Request) bool {
	key, ok := l.sessionKey(r)
	if !ok {
		return false
	}
	s, ok := l.sessions[key]
	if !ok {
		return false
	}
	now := l.now()
	if now.Sub(s.lastSeen) > sessionIdle || now.Sub(s.created) > sessionMax {
		delete(l.sessions, key)
		go l.closeSessionWS(key)
		return false
	}
	s.lastSeen = now
	return true
}

func (l *login) authorizedLocked(r *http.Request) bool {
	return l.ks != nil && l.sessionOKLocked(r)
}

func (l *login) authorized(r *http.Request) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.authorizedLocked(r)
}

// person says r comes from a signed-in browser session (not a bearer token).
func (l *login) person(r *http.Request) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.personLocked(r)
}

func (l *login) personLocked(r *http.Request) bool {
	return l.ks != nil && l.sessionOKLocked(r)
}

func isAuthPath(p string) bool { return p == "/api/auth" || strings.HasPrefix(p, "/api/auth/") }

func (l *login) check(w http.ResponseWriter, r *http.Request) bool {
	p := r.URL.Path
	if !isAPIPath(p) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			if l.desktopLink(w, r) || l.setupLinkVisit(w, r) {
				return false
			}
			l.maybeClaimSetup(w, r)
		}
		return true
	}
	if p == "/api/health" || isAuthPath(p) {
		return true
	}
	l.mu.Lock()
	st := l.state()
	ok := st == StateUnlocked && l.authorizedLocked(r)
	l.mu.Unlock()
	if !ok && st == StateUnlocked && p == "/mcp" {
		_, ok = l.agentFor(r)
	}
	if !ok && st == StateUnlocked && p == "/api/verify/report" && r.Method == http.MethodPost {
		if a, found := l.agentFor(r); found && a.Scope == ScopeEditor {
			ok = true
		}
	}
	if ok {
		return true
	}
	if st != StateUnlocked {
		msg := lockedMessage
		if st == StateSetup {
			msg = setupMessage
		}
		switch {
		case p == "/mcp":
			jsonRPCHTTPError(w, http.StatusLocked, lockedRPCCode, msg, nil)
		case p == "/ws":
			w.WriteHeader(http.StatusLocked)
		default:
			send(w, http.StatusLocked, jsonv.NewObject("error", msg, "state", st), "")
		}
		return false
	}
	switch {
	case p == "/mcp":
		w.Header().Set("WWW-Authenticate", `Bearer realm="paprika"`)
		jsonRPCHTTPError(w, http.StatusUnauthorized, -32001, "Unauthorized: sign in to this Paprika in the browser, or send Authorization: Bearer <PAPRIKA_AGENT_TOKEN>", nil)
	case p == "/ws":
		w.WriteHeader(http.StatusUnauthorized)
	default:
		send(w, http.StatusUnauthorized, jsonv.NewObject("error", "unauthorized: sign in with the owner's password", "state", st), "")
	}
	return false
}

func remoteHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (l *login) maybeClaimSetup(w http.ResponseWriter, r *http.Request) {
	if !loopbackRemote(r) || (l.desktop != nil && !l.windowOK(r)) {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.claim != nil || l.state() != StateSetup {
		return
	}
	value := randomToken()
	l.claim = &setupClaim{owner: hashOf(value), from: remoteHost(r), at: l.now()}
	setCookie(w, r, SetupCookie, value, int(setupWindow/time.Second))
	l.logf(fmt.Sprintf("login: primeira configuração reservada para o navegador em %s (vale %s)", l.claim.from, setupWindow))
}

func setCookie(w http.ResponseWriter, r *http.Request, name, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: "/", MaxAge: maxAge, HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteStrictMode}) //nolint:gosec // cookieSecure keeps Secure on remote/proxied/TLS requests; omitted only on direct plain-HTTP loopback for WebKitGTK/WKWebView
}

func clearCookie(w http.ResponseWriter, r *http.Request, name string) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: cookieSecure(r), SameSite: http.SameSiteStrictMode}) //nolint:gosec // cookieSecure matches the flag used when setting the cookie
}

func (l *login) setupOwner(r *http.Request) ([32]byte, bool) {
	if c, err := r.Cookie(SetupCookie); err == nil && c.Value != "" {
		return hashOf(c.Value), true
	}
	return [32]byte{}, false
}

func (l *login) claimExpiredLocked() bool {
	if l.claim == nil {
		return false
	}
	if !l.claim.expired && l.now().Sub(l.claim.at) > setupWindow {
		l.claim.expired = true
		l.pending = nil
		l.logf("login: a janela da primeira configuração expirou; reinicie o servidor para abrir outra")
	}
	return l.claim.expired
}

func (l *login) unlocked() {
	if l.onUnlock != nil {
		l.unlockWG.Go(func() { l.onUnlock(loginVault{l}) })
	}
}

func (l *login) waitUnlock(ctx context.Context) {
	done := make(chan struct{})
	go func() {
		l.unlockWG.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-ctx.Done():
	}
}

func (l *login) issueSession(w http.ResponseWriter, r *http.Request) string {
	value := randomToken()
	now := l.now()
	l.sessions[hashOf(value)] = &session{id: sessionID(), agent: userAgent(r), from: remoteHost(r), created: now, lastSeen: now}
	if l.desktop != nil && l.windowOK(r) {
		l.desktop.loggedOut = false
	}
	setCookie(w, r, SessionCookie, value, int(sessionMax/time.Second))
	return value
}

func (l *login) dropOtherSessions(r *http.Request) {
	keep, ok := l.sessionKey(r)
	for k := range l.sessions {
		if !ok || k != keep {
			delete(l.sessions, k)
		}
	}
}

func (l *login) retryAfter(host string) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	a, ok := l.tries[host]
	if !ok {
		return 0
	}
	if d := a.until.Sub(l.now()); d > 0 {
		return d
	}
	return 0
}

func (l *login) failed(host string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if len(l.tries) >= limiterCap {
		for k, a := range l.tries {
			if now.Sub(a.last) > time.Hour {
				delete(l.tries, k)
			}
		}
	}
	a, ok := l.tries[host]
	if !ok {
		if len(l.tries) >= limiterCap {
			var oldestKey string
			var oldestTime time.Time
			for k, v := range l.tries {
				if oldestKey == "" || v.last.Before(oldestTime) {
					oldestKey = k
					oldestTime = v.last
				}
			}
			if oldestKey != "" {
				delete(l.tries, oldestKey)
			}
		}
		a = &attempts{}
		l.tries[host] = a
	}
	a.fails++
	a.last = now
	if a.fails >= freeAttempts {
		wait := time.Duration(math.Pow(2, float64(a.fails-freeAttempts))) * time.Second
		if wait > maxLockout || wait <= 0 {
			wait = maxLockout
		}
		a.until = now.Add(wait)
	}
}

func (l *login) succeeded(host string) {
	l.mu.Lock()
	delete(l.tries, host)
	l.mu.Unlock()
}

func (l *login) slowKDF(ctx context.Context, fn func()) error {
	select {
	case l.argon2 <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-l.argon2 }()
	fn()
	return nil
}

func readAuthBody(c *gin.Context, into any) bool {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		return false
	}
	data, err := io.ReadAll(io.LimitReader(c.Request.Body, authBodyLimit+1))
	if err != nil || len(data) > authBodyLimit {
		send(c.Writer, http.StatusRequestEntityTooLarge, errBody("body too large"), "")
		return false
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		data = []byte("{}")
	}
	if err := json.Unmarshal(data, into); err != nil {
		send(c.Writer, http.StatusBadRequest, errBody("invalid JSON body"), "")
		return false
	}
	return true
}

func (l *login) stateBody(r *http.Request) *jsonv.Object {
	l.mu.Lock()
	defer l.mu.Unlock()
	st := l.state()
	body := jsonv.NewObject("login", true, "state", st, "authenticated", st == StateUnlocked && l.authorizedLocked(r))
	if st == StateSetup {
		owner, mine := l.setupOwner(r)
		expired := l.claimExpiredLocked()
		setup := jsonv.NewObject("claimed", l.claim != nil, "expired", expired)
		if l.claim != nil {
			setup.Set("mine", mine && owner == l.claim.owner)
			setup.Set("from", l.claim.from)
			setup.Set("expiresAt", l.claim.at.Add(setupWindow).UTC().Format(time.RFC3339))
		}
		setup.Set("pending", l.pending != nil && mine && l.pending.owner == owner)
		setup.Set("minPassword", float64(keystore.MinPassword))
		setup.Set("plainDatabase", l.encrypt != nil && !l.encrypted)
		setup.Set("docker", l.docker)
		body.Set("setup", setup)
	}
	if st == StateUnlocked && l.personLocked(r) {
		body.Set("recoveryCodesLeft", float64(l.ks.CodesLeft()))
		if name, ok := l.profileName(); ok {
			body.Set("profile", jsonv.NewObject("name", name))
		}
		body.Set("encryption", l.encryptionBody())
		body.Set("twoFactor", l.ks.Key(TOTPKey) != nil)
	}
	if l.windowOK(r) {
		body.Set("desktop", l.desktopBodyLocked())
	}
	return body
}

func (l *login) profileName() (string, bool) {
	db := l.db()
	if db == nil {
		return "", false
	}
	var name string
	if err := db.QueryRow(`SELECT name FROM profile WHERE id = 1`).Scan(&name); err != nil {
		return "", false
	}
	return name, true
}

func (l *login) saveProfile(name string) error {
	db := l.db()
	if db == nil {
		return ErrLocked
	}
	_, err := db.Exec(`INSERT INTO profile (id, name, created_at) VALUES (1, ?, ?)
ON CONFLICT(id) DO UPDATE SET name = excluded.name`, name, l.now().UnixMilli())
	return err
}

func codesBody(codes []string) []any {
	out := make([]any, len(codes))
	for i, c := range codes {
		out[i] = c
	}
	return out
}

func tooMany(c *gin.Context, wait time.Duration) {
	secs := int(math.Ceil(wait.Seconds()))
	c.Writer.Header().Set("Retry-After", strconv.Itoa(secs))
	send(c.Writer, http.StatusTooManyRequests, jsonv.NewObject("error", "too many attempts: wait before trying again", "retryAfter", float64(secs)), "")
}

func (l *login) routes(r gin.IRoutes) {
	r.Any("/api/auth/state", func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
			return
		}
		l.desktopSession(c.Writer, c.Request)
		send(c.Writer, http.StatusOK, l.stateBody(c.Request), "")
	})
	r.Any("/api/auth/setup", l.handleSetup)
	r.Any("/api/auth/setup/confirm", l.handleConfirm)
	r.Any("/api/auth/unlock", l.handleUnlock)
	r.Any("/api/auth/logout", l.handleLogout)
	r.Any("/api/auth/lock", l.handleLock)
	r.Any("/api/auth/password", l.handlePassword)
	r.Any("/api/auth/recovery-codes", l.handleRecoveryCodes)
	r.Any("/api/auth/encrypt", l.handleEncrypt)
	l.twoFactorRoutes(r)
	l.desktopRoutes(r)
	l.setupLinkRoutes(r)
	l.publisherRotateRoutes(r)
	l.cliRoutes(r)
	r.Any("/api/auth/plain-copy/delete", l.handleDeletePlainCopy)
	l.agentRoutes(r)
	l.sessionRoutes(r)
}

func validName(name string) (string, bool) {
	name = strings.TrimSpace(name)
	n := utf8.RuneCountInString(name)
	return name, n >= 1 && n <= maxProfileName
}

func (l *login) handleSetup(c *gin.Context) {
	var in struct {
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if !readAuthBody(c, &in) {
		return
	}
	name, ok := validName(in.Name)
	if !ok {
		send(c.Writer, http.StatusBadRequest, errBody(fmt.Sprintf("name must have 1 to %d characters", maxProfileName)), "")
		return
	}
	if err := keystore.CheckPassword(in.Password); err != nil {
		send(c.Writer, http.StatusBadRequest, errBody(err.Error()), "")
		return
	}
	owner, status, msg := l.setupGate(c.Request)
	if status != 0 {
		send(c.Writer, status, errBody(msg), "")
		return
	}
	var (
		ks    *keystore.Keystore
		codes []string
		err   error
	)
	if kerr := l.slowKDF(c.Request.Context(), func() { ks, codes, err = keystore.New(in.Password, l.kdf) }); kerr != nil {
		return
	}
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	ks.EnsureKey("dek", 32)
	ks.EnsureKey("sidecar", 32)
	l.mu.Lock()
	if _, status, msg := l.setupGateLocked(c.Request); status != 0 {
		l.mu.Unlock()
		send(c.Writer, status, errBody(msg), "")
		return
	}
	l.pending = &pendingSetup{owner: owner, ks: ks, name: name}
	l.mu.Unlock()
	send(c.Writer, http.StatusOK, jsonv.NewObject("codes", codesBody(codes), "next", "/api/auth/setup/confirm"), "")
}

func (l *login) setupGate(r *http.Request) ([32]byte, int, string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.setupGateLocked(r)
}

func (l *login) setupGateLocked(r *http.Request) ([32]byte, int, string) {
	if l.state() != StateSetup {
		return [32]byte{}, http.StatusConflict, "this Paprika already has an owner profile"
	}
	owner, ok := l.setupOwner(r)
	if !ok {
		if l.claim != nil {
			return owner, http.StatusConflict, "the first setup is already in progress in another browser"
		}
		return owner, http.StatusForbidden, "open this Paprika in a browser on the same computer to start the first setup"
	}
	if l.claim == nil {
		l.claim = &setupClaim{owner: owner, from: remoteHost(r), at: l.now()}
		l.logf(fmt.Sprintf("login: primeira configuração reservada para %s via credencial de acesso", l.claim.from))
	}
	if l.claimExpiredLocked() {
		return owner, http.StatusGone, "the first-setup window expired: restart the server to open a new one"
	}
	if owner != l.claim.owner {
		return owner, http.StatusConflict, "the first setup is already in progress in another browser"
	}
	return owner, 0, ""
}

func (l *login) handleConfirm(c *gin.Context) {
	var in struct {
		Code string `json:"code"`
	}
	if !readAuthBody(c, &in) {
		return
	}
	l.lifecycleMu.Lock()
	defer l.lifecycleMu.Unlock()
	l.mu.Lock()
	defer l.mu.Unlock()
	owner, status, msg := l.setupGateLocked(c.Request)
	if status != 0 {
		send(c.Writer, status, errBody(msg), "")
		return
	}
	p := l.pending
	if p == nil || p.owner != owner {
		send(c.Writer, http.StatusConflict, errBody("start the setup first: POST /api/auth/setup"), "")
		return
	}
	if _, ok := p.ks.MatchCode(in.Code); !ok {
		send(c.Writer, http.StatusBadRequest, errBody("that is not one of the recovery codes shown"), "")
		return
	}
	if l.needsDBKey(p.ks) {
		p.ks.SetKey(DBKey, randomKey())
	}
	if !l.encrypted {
		if err := l.saveProfile(p.name); err != nil {
			send(c.Writer, http.StatusInternalServerError, errBody("saving the profile: "+err.Error()), "")
			return
		}
	}
	if err := p.ks.Save(l.path); err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody("saving the keystore: "+err.Error()), "")
		return
	}
	l.pending = nil
	l.claim = nil
	if err := l.openStoreLocked(p.ks); err != nil {
		p.ks.Wipe()
		l.logf("login: chaveiro gravado, mas o banco não abriu: " + err.Error())
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()+"; unlock with the password to try again"), "")
		return
	}
	if l.encrypted {
		if err := l.saveProfile(p.name); err != nil {
			l.logf("login: perfil não gravado: " + err.Error())
		}
	}
	l.ks = p.ks
	l.unlocked()
	clearCookie(c.Writer, c.Request, SetupCookie)
	l.issueSession(c.Writer, c.Request)
	l.logf(fmt.Sprintf("login: perfil criado e chaveiro gravado em %s (de %s)", l.path, remoteHost(c.Request)))
	send(c.Writer, http.StatusOK, jsonv.NewObject("state", StateUnlocked, "recoveryCodesLeft", float64(l.ks.CodesLeft())), "")
}

type unlockInput struct {
	Password    string `json:"password"`
	Code        string `json:"code"`
	NewPassword string `json:"newPassword"`
	TOTP        string `json:"totp"`
	Remember    *bool  `json:"remember"`
}

func (l *login) sealed() (*keystore.Sealed, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ks != nil {
		return l.ks.Sealed(), nil
	}
	return keystore.Load(l.path)
}

func (l *login) handleUnlock(c *gin.Context) {
	var in unlockInput
	if !readAuthBody(c, &in) {
		return
	}
	host := remoteHost(c.Request)
	if wait := l.retryAfter(host); wait > 0 {
		tooMany(c, wait)
		return
	}
	if l.State() == StateSetup {
		send(c.Writer, http.StatusConflict, errBody(setupMessage), "")
		return
	}
	if in.Code != "" {
		l.unlockWithCode(c, host, in)
		return
	}
	if in.Password == "" {
		send(c.Writer, http.StatusBadRequest, errBody("send password, or code and newPassword"), "")
		return
	}
	sealed, err := l.sealed()
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	var ks *keystore.Keystore
	if kerr := l.slowKDF(c.Request.Context(), func() { ks, err = sealed.UnlockPassword(in.Password) }); kerr != nil {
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
	if !l.checkTwoFactor(c, host, ks, in.TOTP) {
		ks.Wipe()
		return
	}
	l.succeeded(host)
	l.lifecycleMu.Lock()
	l.mu.Lock()
	if l.ks == nil {
		if err := l.prepareLocked(ks); err != nil {
			l.mu.Unlock()
			l.lifecycleMu.Unlock()
			ks.Wipe()
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		l.ks = ks
		l.logf("login: destravado com a senha (de " + host + ")")
		l.unlocked()
	} else {
		ks.Wipe()
	}
	l.issueSession(c.Writer, c.Request)
	body := jsonv.NewObject("state", StateUnlocked, "recoveryCodesLeft", float64(l.ks.CodesLeft()))
	vault, drop, reportFalse := l.windowVaultLocked(c.Request, in.Remember)
	l.mu.Unlock()
	l.lifecycleMu.Unlock()
	switch {
	case vault != nil:
		body.Set("remembered", l.remember(vault))
	case drop:
		body.Set("remembered", l.forget() != nil)
	case reportFalse:
		body.Set("remembered", false)
	}
	send(c.Writer, http.StatusOK, body, "")
}

func (l *login) unlockWithCode(c *gin.Context, host string, in unlockInput) {
	if err := keystore.CheckPassword(in.NewPassword); err != nil {
		send(c.Writer, http.StatusBadRequest, errBody("a recovery code needs a new password: "+err.Error()), "")
		return
	}
	l.codeMu.Lock()
	defer l.codeMu.Unlock()
	sealed, err := l.sealed()
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	var (
		ks *keystore.Keystore
		id string
	)
	ks, id, err = sealed.UnlockCode(in.Code)
	if errors.Is(err, keystore.ErrWrongSecret) {
		l.failed(host)
		send(c.Writer, http.StatusUnauthorized, errBody("wrong recovery code"), "")
		return
	}
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	ks.DropSlot(id)
	if l.needsDBKey(ks) {
		ks.SetKey(DBKey, randomKey())
	}
	if kerr := l.slowKDF(c.Request.Context(), func() { err = ks.SetPassword(in.NewPassword) }); kerr != nil {
		ks.Wipe()
		return
	}
	if err == nil {
		err = ks.Save(l.path)
	}
	if err != nil {
		ks.Wipe()
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	l.succeeded(host)
	l.lifecycleMu.Lock()
	defer l.lifecycleMu.Unlock()
	l.mu.Lock()
	defer l.mu.Unlock()
	wasLocked := l.ks == nil
	if err := l.openStoreLocked(ks); err != nil {
		ks.Wipe()
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	if l.ks != nil {
		l.ks.Wipe()
	}
	l.ks = ks
	clear(l.sessions)
	l.clearCLISessionLocked()
	l.closeAllWS()
	if wasLocked {
		l.unlocked()
	}
	l.issueSession(c.Writer, c.Request)
	l.logf(fmt.Sprintf("login: destravado com um código de recuperação, senha trocada (de %s; restam %d códigos)", host, ks.CodesLeft()))
	send(c.Writer, http.StatusOK, jsonv.NewObject("state", StateUnlocked, "recoveryCodesLeft", float64(ks.CodesLeft())), "")
}

func (l *login) prepareLocked(ks *keystore.Keystore) error {
	if l.needsDBKey(ks) {
		ks.SetKey(DBKey, randomKey())
		if err := ks.Save(l.path); err != nil {
			return fmt.Errorf("saving the keystore: %w", err)
		}
	}
	return l.openStoreLocked(ks)
}

func (l *login) unlockWithKeyFile(key []byte) error {
	return l.unlockWithVaultKey(key, "login: destravado pelo arquivo de chave; o navegador ainda pede a senha")
}

func (l *login) unlockWithVaultKey(key []byte, done string) error {
	sealed, err := keystore.Load(l.path)
	if err != nil {
		return err
	}
	ks, err := sealed.UnlockKeyFile(key)
	if err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.needsDBKey(ks) {
		ks.Wipe()
		return errors.New("the keystore has no database key: unlock once with the password before using a key file")
	}
	if err := l.openStoreLocked(ks); err != nil {
		ks.Wipe()
		return err
	}
	l.ks = ks
	l.logf(done)
	l.unlocked()
	return nil
}

func (l *login) handleLogout(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		return
	}
	l.mu.Lock()
	key, hadSession := l.sessionKey(c.Request)
	if hadSession {
		delete(l.sessions, key)
	}
	if l.desktop != nil && l.windowOK(c.Request) {
		l.desktop.loggedOut = true
	}
	l.mu.Unlock()
	if hadSession {
		l.closeSessionWS(key)
	}
	clearCookie(c.Writer, c.Request, SessionCookie)
	send(c.Writer, http.StatusOK, jsonv.NewObject("ok", true), "")
}

func (l *login) requirePerson(c *gin.Context) bool {
	l.mu.Lock()
	ok := l.personLocked(c.Request)
	l.mu.Unlock()
	if !ok {
		send(c.Writer, http.StatusUnauthorized, errBody("sign in with the owner's password first"), "")
	}
	return ok
}

func (l *login) handleLock(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		return
	}
	if !l.requirePerson(c) {
		return
	}
	l.lifecycleMu.Lock()
	defer l.lifecycleMu.Unlock()
	l.mu.Lock()
	if l.migrating {
		l.mu.Unlock()
		send(c.Writer, http.StatusConflict, errBody("the database is being encrypted"), "")
		return
	}
	if l.ks != nil {
		l.ks.Wipe()
		l.ks = nil
	}
	l.totpDraft = nil
	clear(l.sessions)
	l.clearCLISessionLocked()
	forgetKeychain := false
	if l.desktop != nil {
		l.desktop.loggedOut = true
		if l.desktop.remembered {
			l.desktop.remembered = false
			forgetKeychain = true
		}
	}
	var storeToClose *Store
	shouldDetach := l.encrypted && l.open != nil
	if shouldDetach {
		storeToClose = l.store.Swap(nil)
	}
	l.mu.Unlock()
	l.closeAllWS()
	if shouldDetach {
		if l.detach != nil {
			l.detach()
		}
		if l.onLock != nil {
			l.onLock()
		} else if storeToClose != nil {
			_ = storeToClose.Close()
		}
	} else if l.onLock != nil {
		l.onLock()
	}
	if forgetKeychain {
		_ = l.forget()
	}
	clearCookie(c.Writer, c.Request, SessionCookie)
	l.logf("login: travado a pedido do dono (de " + remoteHost(c.Request) + ")")
	send(c.Writer, http.StatusOK, jsonv.NewObject("state", StateLocked), "")
}

func (l *login) verifyPassword(c *gin.Context, password string) bool {
	host := remoteHost(c.Request)
	if wait := l.retryAfter(host); wait > 0 {
		tooMany(c, wait)
		return false
	}
	l.mu.Lock()
	var sealed *keystore.Sealed
	if l.ks != nil {
		sealed = l.ks.Sealed()
	}
	l.mu.Unlock()
	if sealed == nil {
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return false
	}
	var err error
	if kerr := l.slowKDF(c.Request.Context(), func() {
		var opened *keystore.Keystore
		if opened, err = sealed.UnlockPassword(password); err == nil {
			opened.Wipe()
		}
	}); kerr != nil {
		return false
	}
	if err != nil {
		l.failed(host)
		send(c.Writer, http.StatusUnauthorized, errBody("wrong password"), "")
		return false
	}
	l.succeeded(host)
	return true
}

func (l *login) handlePassword(c *gin.Context) {
	var in struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if !readAuthBody(c, &in) || !l.requirePerson(c) {
		return
	}
	if err := keystore.CheckPassword(in.New); err != nil {
		send(c.Writer, http.StatusBadRequest, errBody(err.Error()), "")
		return
	}
	if !l.verifyPassword(c, in.Current) {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ks == nil {
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	if err := l.ks.SetPassword(in.New); err != nil {
		send(c.Writer, http.StatusBadRequest, errBody(err.Error()), "")
		return
	}
	if err := l.ks.Save(l.path); err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	keep, hasKeep := l.sessionKey(c.Request)
	l.dropOtherSessions(c.Request)
	l.clearCLISessionLocked()
	l.closeOtherWS(keep, hasKeep)
	l.logf("login: senha trocada (de " + remoteHost(c.Request) + "); as outras sessões foram encerradas")
	send(c.Writer, http.StatusOK, jsonv.NewObject("ok", true), "")
}

func (l *login) handleRecoveryCodes(c *gin.Context) {
	var in struct {
		Password string `json:"password"`
	}
	if !readAuthBody(c, &in) || !l.requirePerson(c) || !l.verifyPassword(c, in.Password) {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ks == nil {
		send(c.Writer, http.StatusLocked, errBody(lockedMessage), "")
		return
	}
	codes, err := l.ks.RegenerateCodes()
	if err == nil {
		err = l.ks.Save(l.path)
	}
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	l.logf("login: códigos de recuperação refeitos (de " + remoteHost(c.Request) + "); os antigos não valem mais")
	send(c.Writer, http.StatusOK, jsonv.NewObject("codes", codesBody(codes)), "")
}
