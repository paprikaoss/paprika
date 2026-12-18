package server

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	sessionsCollection = "/api/auth/sessions"
	sessionsItemPrefix = sessionsCollection + "/"
	sessionEndSuffix   = "/end"
	sessionsEndOthers  = sessionsCollection + "/end-others"
	profilePath        = "/api/auth/profile"
	maxUserAgent       = 200
)

func sessionID() string {
	b := make([]byte, 9)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func userAgent(r *http.Request) string {
	ua := strings.TrimSpace(r.UserAgent())
	if utf8.RuneCountInString(ua) <= maxUserAgent {
		return ua
	}
	return string([]rune(ua)[:maxUserAgent])
}

func (l *login) sessionRoutes(r gin.IRoutes) {
	r.Any(sessionsCollection, l.handleSessions)
	r.Any(sessionsEndOthers, l.handleEndOtherSessions)
	r.Any(sessionsItemPrefix+":id"+sessionEndSuffix, l.handleEndSession)
	r.Any(profilePath, l.handleProfile)
}

func (l *login) liveSessionsLocked() {
	now := l.now()
	for k, s := range l.sessions {
		if now.Sub(s.lastSeen) > sessionIdle || now.Sub(s.created) > sessionMax {
			delete(l.sessions, k)
			go l.closeSessionWS(k)
		}
	}
}

func (l *login) handleSessions(c *gin.Context) {
	if c.Request.Method != http.MethodGet {
		send(c.Writer, http.StatusMethodNotAllowed, errBody("method not allowed"), "")
		return
	}
	if !l.ownerSession(c) {
		return
	}
	l.mu.Lock()
	l.liveSessionsLocked()
	current, _ := l.sessionKey(c.Request)
	type row struct {
		s       *session
		current bool
	}
	rows := make([]row, 0, len(l.sessions))
	for k, s := range l.sessions {
		rows = append(rows, row{s, k == current})
	}
	l.mu.Unlock()
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].current != rows[j].current {
			return rows[i].current
		}
		return rows[i].s.lastSeen.After(rows[j].s.lastSeen)
	})
	items := make([]any, len(rows))
	for i, r := range rows {
		items[i] = jsonv.NewObject("id", r.s.id, "agent", r.s.agent, "from", r.s.from, "createdAt", stamp(r.s.created), "lastSeenAt", stamp(r.s.lastSeen), "current", r.current)
	}
	send(c.Writer, http.StatusOK, jsonv.NewObject("sessions", items), "")
}

func (l *login) handleEndSession(c *gin.Context) {
	var in struct{}
	if !readAuthBody(c, &in) || !l.ownerSession(c) {
		return
	}
	id := c.Param("id")
	l.mu.Lock()
	current, _ := l.sessionKey(c.Request)
	found, wasCurrent := false, false
	var endedKey [32]byte
	for k, s := range l.sessions {
		if s.id == id {
			delete(l.sessions, k)
			endedKey = k
			found, wasCurrent = true, k == current
			break
		}
	}
	l.mu.Unlock()
	if !found {
		send(c.Writer, http.StatusNotFound, errBody("session not found"), "")
		return
	}
	l.closeSessionWS(endedKey)
	if wasCurrent {
		clearCookie(c.Writer, c.Request, SessionCookie)
	}
	l.logf("login: sessão encerrada pelo dono (de " + remoteHost(c.Request) + ")")
	send(c.Writer, http.StatusOK, jsonv.NewObject("ok", true, "current", wasCurrent), "")
}

func (l *login) handleEndOtherSessions(c *gin.Context) {
	var in struct{}
	if !readAuthBody(c, &in) || !l.ownerSession(c) {
		return
	}
	l.mu.Lock()
	before := len(l.sessions)
	keep, hasKeep := l.sessionKey(c.Request)
	l.dropOtherSessions(c.Request)
	ended := before - len(l.sessions)
	l.mu.Unlock()
	l.closeOtherWS(keep, hasKeep)
	l.logf(fmt.Sprintf("login: %d outras sessões encerradas pelo dono (de %s)", ended, remoteHost(c.Request)))
	send(c.Writer, http.StatusOK, jsonv.NewObject("ended", float64(ended)), "")
}

func (l *login) handleProfile(c *gin.Context) {
	var in struct {
		Name string `json:"name"`
	}
	if !readAuthBody(c, &in) || !l.ownerSession(c) {
		return
	}
	name, ok := validName(in.Name)
	if !ok {
		send(c.Writer, http.StatusBadRequest, errBody(fmt.Sprintf("name must have 1 to %d characters", maxProfileName)), "")
		return
	}
	if err := l.saveProfile(name); err != nil {
		send(c.Writer, http.StatusInternalServerError, errBody(err.Error()), "")
		return
	}
	if l.onProfileChange != nil {
		l.onProfileChange(name)
	}
	send(c.Writer, http.StatusOK, jsonv.NewObject("profile", jsonv.NewObject("name", name)), "")
}
