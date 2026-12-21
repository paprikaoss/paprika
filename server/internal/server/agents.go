package server

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	AgentTokenPrefix  = "ppk_"
	ScopeViewer       = "viewer"
	ScopeCommenter    = "commenter"
	ScopeEditor       = "editor"
	maxAgentName      = 64
	maxAgentDays      = 365
	maxAgentTokens    = 100
	agentTouchEvery   = time.Minute
	agentsCollection  = "/api/auth/agents"
	agentsItemPrefix  = agentsCollection + "/"
	agentRevokeSuffix = "/revoke"
)

var (
	errAgentNotFound = errors.New("agent token not found")
	errConflict      = errors.New("conflict")
)

type AgentToken struct {
	ID         string
	Name       string
	Hint       string
	Scope      string
	CreatedAt  time.Time
	ExpiresAt  *time.Time
	LastUsedAt *time.Time
	RevokedAt  *time.Time
}

func (a AgentToken) Actor() string { return "agent:" + a.Name }

func (a AgentToken) active(now time.Time) bool {
	return a.RevokedAt == nil && (a.ExpiresAt == nil || now.Before(*a.ExpiresAt))
}

func (a AgentToken) json(now time.Time) *jsonv.Object {
	o := jsonv.NewObject("id", a.ID, "name", a.Name, "hint", a.Hint, "scope", a.Scope, "createdAt", stamp(a.CreatedAt), "active", a.active(now))
	for key, t := range map[string]*time.Time{"expiresAt": a.ExpiresAt, "lastUsedAt": a.LastUsedAt, "revokedAt": a.RevokedAt} {
		if t != nil {
			o.Set(key, stamp(*t))
		}
	}
	return o
}

func stamp(t time.Time) string { return t.UTC().Format(time.RFC3339) }

func validScope(scope string) bool {
	return scope == ScopeViewer || scope == ScopeCommenter || scope == ScopeEditor
}

func validAgentName(name string) (string, bool) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > maxAgentName {
		return "", false
	}
	if ActorFromClient(name) != "agent:"+name {
		return "", false
	}
	return name, true
}

func newAgentSecret() (secret, hint string) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	body := base64.RawURLEncoding.EncodeToString(b)
	return AgentTokenPrefix + body, AgentTokenPrefix + body[:4] + "…" + body[len(body)-4:]
}

func agentHash(secret string) []byte {
	h := sha256.Sum256([]byte(secret))
	return h[:]
}

func millis(t *time.Time) any {
	if t == nil {
		return nil
	}
	return t.UnixMilli()
}

func fromMillis(v sql.NullInt64) *time.Time {
	if !v.Valid {
		return nil
	}
	t := time.UnixMilli(v.Int64)
	return &t
}

func scanAgent(row interface{ Scan(...any) error }) (AgentToken, error) {
	var (
		a                        AgentToken
		created                  int64
		expires, used, revokedAt sql.NullInt64
	)
	if err := row.Scan(&a.ID, &a.Name, &a.Hint, &a.Scope, &created, &expires, &used, &revokedAt); err != nil {
		return a, err
	}
	a.CreatedAt = time.UnixMilli(created)
	a.ExpiresAt, a.LastUsedAt, a.RevokedAt = fromMillis(expires), fromMillis(used), fromMillis(revokedAt)
	return a, nil
}

func (l *login) listAgents() ([]AgentToken, error) {
	rows, err := l.db().Query(`SELECT id, name, hint, scope, created_at, expires_at, last_used_at, revoked_at FROM agent_tokens ORDER BY created_at DESC, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AgentToken
	for rows.Next() {
		a, err := scanAgent(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (l *login) createAgent(name, scope string, days int) (AgentToken, string, error) {
	now := l.now()
	agents, err := l.listAgents()
	if err != nil {
		return AgentToken{}, "", err
	}
	live := 0
	for _, a := range agents {
		if !a.active(now) {
			continue
		}
		live++
		if strings.EqualFold(a.Name, name) {
			return AgentToken{}, "", fmt.Errorf("%w: an active token is already named %q; revoke it or pick another name", errConflict, a.Name)
		}
	}
	if live >= maxAgentTokens {
		return AgentToken{}, "", fmt.Errorf("%w: at most %d active agent tokens; revoke one first", errConflict, maxAgentTokens)
	}
	secret, hint := newAgentSecret()
	a := AgentToken{ID: core.NewID(), Name: name, Hint: hint, Scope: scope, CreatedAt: now}
	if days > 0 {
		t := now.Add(time.Duration(days) * 24 * time.Hour)
		a.ExpiresAt = &t
	}
	_, err = l.db().Exec(`INSERT INTO agent_tokens (id, name, hash, hint, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		a.ID, a.Name, agentHash(secret), a.Hint, a.Scope, a.CreatedAt.UnixMilli(), millis(a.ExpiresAt))
	if err != nil {
		return AgentToken{}, "", err
	}
	return a, secret, nil
}

func (l *login) revokeAgent(id string) (AgentToken, error) {
	now := l.now()
	res, err := l.db().Exec(`UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`, now.UnixMilli(), id)
	if err != nil {
		return AgentToken{}, err
	}
	a, err := scanAgent(l.db().QueryRow(`SELECT id, name, hint, scope, created_at, expires_at, last_used_at, revoked_at FROM agent_tokens WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return AgentToken{}, errAgentNotFound
	}
	if err != nil {
		return AgentToken{}, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		l.logf(fmt.Sprintf("login: token do agente %q revogado", a.Name))
	}
	return a, nil
}

func bearerSecret(r *http.Request) (string, bool) {
	h := r.Header.Get("Authorization")
	if len(h) < 7 || !strings.EqualFold(h[:7], "bearer ") {
		return "", false
	}
	secret := strings.TrimSpace(h[7:])
	return secret, secret != ""
}

func (l *login) agentFor(r *http.Request) (AgentToken, bool) {
	secret, ok := bearerSecret(r)
	if !ok {
		return AgentToken{}, false
	}
	db := l.db()
	if db == nil {
		return AgentToken{}, false
	}
	a, err := scanAgent(db.QueryRow(`SELECT id, name, hint, scope, created_at, expires_at, last_used_at, revoked_at FROM agent_tokens WHERE hash = ?`, agentHash(secret)))
	if err != nil {
		return AgentToken{}, false
	}
	now := l.now()
	if !a.active(now) {
		return AgentToken{}, false
	}
	if a.LastUsedAt == nil || now.Sub(*a.LastUsedAt) >= agentTouchEvery {
		_, _ = l.db().Exec(`UPDATE agent_tokens SET last_used_at = ? WHERE id = ?`, now.UnixMilli(), a.ID)
		a.LastUsedAt = &now
	}
	return a, true
}

func (l *login) agentRoutes(r gin.IRoutes) {
	r.Any(agentsCollection, l.handleAgents)
	r.Any(agentsItemPrefix+":id"+agentRevokeSuffix, l.handleRevokeAgent)
}

func (l *login) ownerSession(c *gin.Context) bool {
	l.mu.Lock()
	ok := l.state() == StateUnlocked && l.personLocked(c.Request)
	l.mu.Unlock()
	if !ok {
		send(c.Writer, http.StatusUnauthorized, errBody("sign in with the owner's password first"), "")
	}
	return ok
}

func agentsBody(list []AgentToken, now time.Time) *jsonv.Object {
	items := make([]any, len(list))
	for i, a := range list {
		items[i] = a.json(now)
	}
	return jsonv.NewObject("agents", items)
}

func (l *login) handleAgents(c *gin.Context) {
	switch c.Request.Method {
	case http.MethodGet:
		if !l.ownerSession(c) {
			return
		}
		list, err := l.listAgents()
		if err != nil {
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		send(c.Writer, http.StatusOK, agentsBody(list, l.now()), "")
	case http.MethodPost:
		var in struct {
			Name          string `json:"name"`
			Scope         string `json:"scope"`
			ExpiresInDays int    `json:"expiresInDays"`
		}
		if !readAuthBody(c, &in) || !l.ownerSession(c) {
			return
		}
		name, ok := validAgentName(in.Name)
		if !ok {
			send(c.Writer, http.StatusBadRequest, errBody(fmt.Sprintf("name must have 1 to %d letters, digits, spaces or . _ @ : / + -", maxAgentName)), "")
			return
		}
		if in.Scope == "" {
			in.Scope = ScopeEditor
		}
		if !validScope(in.Scope) {
			send(c.Writer, http.StatusBadRequest, errBody("scope must be viewer, commenter or editor"), "")
			return
		}
		if in.ExpiresInDays < 0 || in.ExpiresInDays > maxAgentDays {
			send(c.Writer, http.StatusBadRequest, errBody(fmt.Sprintf("expiresInDays must be 0 (never) to %d", maxAgentDays)), "")
			return
		}
		a, secret, err := l.createAgent(name, in.Scope, in.ExpiresInDays)
		if errors.Is(err, errConflict) {
			send(c.Writer, http.StatusConflict, errBody(err.Error()), "")
			return
		}
		if err != nil {
			send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
			return
		}
		l.logf(fmt.Sprintf("login: token do agente %q criado (%s)", a.Name, a.Scope))
		send(c.Writer, http.StatusCreated, jsonv.NewObject("agent", a.json(l.now()), "token", secret), "")
	default:
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
	}
}

func (l *login) handleRevokeAgent(c *gin.Context) {
	var in struct{}
	if !readAuthBody(c, &in) || !l.ownerSession(c) {
		return
	}
	a, err := l.revokeAgent(c.Param("id"))
	if errors.Is(err, errAgentNotFound) {
		send(c.Writer, http.StatusNotFound, errBody(err.Error()), "")
		return
	}
	if err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	send(c.Writer, http.StatusOK, jsonv.NewObject("agent", a.json(l.now())), "")
}

var commenterTools = map[string]bool{"act_on_pin": true, "post_chat": true}

var conditionalViewerTools = map[string][]string{
	"render_screenshot": {"path"},
	"compare_reference": {"path"},
	"export_sprite":     {"dir", "path"},
}

func diskWriteArg(tool string, rawArgs any) string {
	fields := conditionalViewerTools[tool]
	if len(fields) == 0 {
		return ""
	}
	o, ok := rawArgs.(*jsonv.Object)
	if !ok || o == nil {
		return ""
	}
	for _, f := range fields {
		if v, has := o.Get(f); has && v != nil {
			if s, isStr := v.(string); !isStr || strings.TrimSpace(s) != "" {
				return f
			}
		}
	}
	return ""
}

var readOnlyTools = func() map[string]bool {
	out := map[string]bool{}
	for _, t := range mcpContract.Tools {
		o, ok := t.(*jsonv.Object)
		if !ok {
			continue
		}
		if ann := o.Obj("annotations"); ann != nil && ann.Bool("readOnlyHint") {
			out[o.Str("name")] = true
		}
	}
	return out
}()

var localReadArgTools = map[string][]string{
	"analyze_image":     {"src"},
	"compare_reference": {"reference", "src"},
	"render_screenshot": {"compare"},
}

func localReadArg(tool string, rawArgs any) string {
	fields := localReadArgTools[tool]
	if len(fields) == 0 {
		return ""
	}
	o, ok := rawArgs.(*jsonv.Object)
	if !ok || o == nil {
		return ""
	}
	for _, field := range fields {
		v, has := o.Get(field)
		if !has || v == nil {
			continue
		}
		s, isStr := v.(string)
		if !isStr {
			return field
		}
		s = strings.TrimSpace(s)
		if s == "" || strings.HasPrefix(strings.ToLower(s), "data:") {
			continue
		}
		if tool == "compare_reference" && field == "reference" {
			if isInlineSVGReference(s) || looksLikeBase64(s) || !strings.ContainsAny(s, `/\.:`) {
				continue
			}
		}
		return field
	}
	return ""
}

func scopeRefusal(scope, tool string) string {
	return scopeRefusalWithArgs(scope, tool, nil)
}

func scopeRefusalWithArgs(scope, tool string, rawArgs any) string {
	if scope != "" && scope != ScopeEditor {
		if arg := localReadArg(tool, rawArgs); arg != "" {
			return fmt.Sprintf("this agent's token is %s: it can run %s with a nodeId or data URI, not read local files from disk via %s; the owner can raise the scope in Settings › Agents", scope, tool, arg)
		}
	}
	switch {
	case scope == "" || scope == ScopeEditor || readOnlyTools[tool]:
		return ""
	case len(conditionalViewerTools[tool]) > 0:
		if arg := diskWriteArg(tool, rawArgs); arg != "" {
			if scope == ScopeCommenter {
				return fmt.Sprintf("this agent's token is commenter: it can run %s without %s, not write files to disk; the owner can raise the scope in Settings › Agents", tool, arg)
			}
			return fmt.Sprintf("this agent's token is viewer: it can run %s without %s, not write files to disk; the owner can raise the scope in Settings › Agents", tool, arg)
		}
		return ""
	case scope == ScopeCommenter && commenterTools[tool]:
		return ""
	case scope == ScopeCommenter:
		return fmt.Sprintf("this agent's token is commenter: it can read and answer pins, not run %s; the owner can raise the scope in Settings › Agents", tool)
	default:
		return fmt.Sprintf("this agent's token is viewer: it can only read, not run %s; the owner can raise the scope in Settings › Agents", tool)
	}
}

func (l *login) agentScope(actor string) string {
	name, ok := strings.CutPrefix(actor, "agent:")
	if !ok || name == "" {
		return ""
	}
	rows, err := l.db().Query(`SELECT id, name, hint, scope, created_at, expires_at, last_used_at, revoked_at FROM agent_tokens WHERE name = ? AND revoked_at IS NULL`, name)
	if err != nil {
		return ""
	}
	defer rows.Close()
	now := l.now()
	for rows.Next() {
		if a, err := scanAgent(rows); err == nil && a.active(now) {
			return a.Scope
		}
	}
	if rows.Err() != nil {
		return ""
	}
	return ""
}
