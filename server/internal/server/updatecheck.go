package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/render"
)

const (
	updateRepoAPI      = "https://api.github.com/repos/paprikaoss/paprika"
	updateRepoPage     = "https://github.com/paprikaoss/paprika"
	updateCheckKey     = "update_check"
	updateChannelKey   = "update_channel"
	updateRollbackFile = "update-rollback.json"
	updateInterval     = 24 * time.Hour
	updateRetry        = time.Hour
	updateMaxBody      = 1 << 20
)

type Release struct {
	Version     string
	URL         string
	PublishedAt string
}

type RollbackRecord struct {
	FailedVersion   string `json:"failedVersion"`
	RestoredVersion string `json:"restoredVersion"`
	Reason          string `json:"reason"`
	At              string `json:"at"`
	BackupFile      string `json:"backupFile,omitempty"`
}

type UpdateChecker struct {
	Current  string
	Install  string
	API      string
	DataDir  string
	Sidecars func() (renderOK, syncOK bool)
	Client   *http.Client
	Now      func() time.Time
	Log      func(string)

	db  *sql.DB
	env string

	mu        sync.Mutex
	latest    *Release
	checkedAt time.Time
	failedAt  time.Time
	lastErr   string
	running   bool
	wake      chan struct{}
}

func hasSyncSidecar() bool {
	if p := os.Getenv("PAPRIKA_SYNC"); p != "" {
		st, err := os.Stat(filepath.Clean(p)) // #nosec G703 -- explicit operator-configured sidecar binary path
		return err == nil && !st.IsDir()
	}
	name := "paprika-sync"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	if exe, err := os.Executable(); err == nil {
		if st, err := os.Stat(filepath.Join(filepath.Dir(exe), name)); err == nil && !st.IsDir() {
			return true
		}
	}
	_, err := exec.LookPath("paprika-sync")
	return err == nil
}

func NewUpdateChecker(db *sql.DB, current string) *UpdateChecker {
	return &UpdateChecker{
		Current: current,
		Install: detectInstall(current),
		API:     updateRepoAPI,
		Sidecars: func() (bool, bool) {
			_, rErr := render.FindBinary()
			return rErr == nil, hasSyncSidecar()
		},
		db:   db,
		env:  parseSwitch(os.Getenv("PAPRIKA_UPDATE_CHECK")),
		wake: make(chan struct{}, 1),
	}
}

func parseSwitch(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "on", "1", "true", "yes":
		return "on"
	case "off", "0", "false", "no":
		return "off"
	}
	return ""
}

func detectInstall(current string) string {
	if os.Getenv("PAPRIKA_INSTALL") == "desktop" {
		return "desktop"
	}
	docker := os.Getenv("PAPRIKA_INSTALL") == "docker"
	if !docker {
		if _, err := os.Stat("/.dockerenv"); err == nil {
			docker = true
		}
	}
	switch {
	case docker && strings.Contains(current, "+src"):
		return "compose"
	case docker:
		return "image"
	default:
		return "source"
	}
}

func (u *UpdateChecker) now() time.Time {
	if u.Now != nil {
		return u.Now()
	}
	return time.Now()
}

func (u *UpdateChecker) logf(s string) {
	if u.Log != nil {
		u.Log(s)
	}
}

func (u *UpdateChecker) Comparable() bool {
	_, ok := parseSemver(u.Current)
	return ok
}

func (u *UpdateChecker) Locked() string {
	if !u.Comparable() {
		return "dev"
	}
	if u.env != "" {
		return "env"
	}
	return ""
}

func (u *UpdateChecker) Enabled() bool {
	if !u.Comparable() {
		return false
	}
	if u.env != "" {
		return u.env == "on"
	}
	if u.db == nil {
		return false
	}
	var v string
	if err := u.db.QueryRow(`SELECT value FROM meta WHERE key = ?`, updateCheckKey).Scan(&v); err != nil {
		return false
	}
	return v == "on"
}

var (
	ErrUpdateLocked   = errors.New("update check is set by PAPRIKA_UPDATE_CHECK")
	ErrUpdateDev      = errors.New("a dev build has no version to compare")
	ErrUpdateDisabled = errors.New("update check is off")
	ErrInvalidChannel = errors.New("update channel must be \"stable\" or \"beta\"")
)

func (u *UpdateChecker) Channel() string {
	if u.db == nil {
		return "stable"
	}
	var v string
	if err := u.db.QueryRow(`SELECT value FROM meta WHERE key = ?`, updateChannelKey).Scan(&v); err != nil {
		return "stable"
	}
	if v == "beta" {
		return "beta"
	}
	return "stable"
}

func (u *UpdateChecker) SetChannel(ch string) error {
	if ch != "stable" && ch != "beta" {
		return ErrInvalidChannel
	}
	if u.db != nil {
		if _, err := u.db.Exec(`INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, updateChannelKey, ch); err != nil {
			return err
		}
	}
	u.mu.Lock()
	u.latest, u.checkedAt, u.failedAt, u.lastErr = nil, time.Time{}, time.Time{}, ""
	u.mu.Unlock()
	if u.Enabled() {
		select {
		case u.wake <- struct{}{}:
		default:
		}
	}
	return nil
}

func (u *UpdateChecker) Rollback() *RollbackRecord {
	if u.DataDir == "" {
		return nil
	}
	raw, err := os.ReadFile(filepath.Join(u.DataDir, updateRollbackFile))
	if err != nil || len(raw) == 0 || len(raw) > 64*1024 {
		return nil
	}
	var rec RollbackRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return nil
	}
	if strings.TrimSpace(rec.FailedVersion) == "" || strings.TrimSpace(rec.RestoredVersion) == "" {
		return nil
	}
	return &rec
}

func (u *UpdateChecker) DismissRollback() error {
	if u.DataDir == "" {
		return nil
	}
	err := os.Remove(filepath.Join(u.DataDir, updateRollbackFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

func (u *UpdateChecker) SetEnabled(on bool) error {
	switch u.Locked() {
	case "dev":
		return ErrUpdateDev
	case "env":
		return ErrUpdateLocked
	}
	value := "off"
	if on {
		value = "on"
	}
	if _, err := u.db.Exec(`INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, updateCheckKey, value); err != nil {
		return err
	}
	if !on {
		u.mu.Lock()
		u.latest, u.checkedAt, u.failedAt, u.lastErr = nil, time.Time{}, time.Time{}, ""
		u.mu.Unlock()
		return nil
	}
	select {
	case u.wake <- struct{}{}:
	default:
	}
	return nil
}

func (u *UpdateChecker) Check(ctx context.Context) error {
	if !u.Enabled() {
		return ErrUpdateDisabled
	}
	rel, err := u.fetch(ctx)
	u.mu.Lock()
	defer u.mu.Unlock()
	if err != nil {
		u.failedAt, u.lastErr = u.now(), err.Error()
		return err
	}
	previous := u.latest
	u.latest, u.checkedAt, u.failedAt, u.lastErr = rel, u.now(), time.Time{}, ""
	if u.newer(rel) && (previous == nil || previous.Version != rel.Version) {
		u.logf(fmt.Sprintf("nova versão disponível: %s (esta é %s) · %s", rel.Version, u.Current, rel.URL))
	}
	return nil
}

var errNoRelease = errors.New("no release published")

func (u *UpdateChecker) get(ctx context.Context, path string, out any) error {
	client := u.Client
	if client == nil {
		client = &http.Client{
			Timeout: 15 * time.Second,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 3 {
					return errors.New("too many redirects")
				}
				if req.URL.Scheme != "https" {
					return errors.New("redirect away from https")
				}
				return nil
			},
		}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.API+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "paprika/"+u.Current)
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return errNoRelease
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("GitHub answered %d", res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, updateMaxBody)).Decode(out); err != nil {
		return fmt.Errorf("GitHub answer: %w", err)
	}
	return nil
}

func (u *UpdateChecker) fetch(ctx context.Context) (*Release, error) {
	if u.Channel() == "beta" {
		if rel, err := u.fetchBeta(ctx); err == nil {
			return rel, nil
		}
	}
	var rel struct {
		TagName     string `json:"tag_name"`
		HTMLURL     string `json:"html_url"`
		PublishedAt string `json:"published_at"`
		Draft       bool   `json:"draft"`
		Prerelease  bool   `json:"prerelease"`
	}
	err := u.get(ctx, "/releases/latest", &rel)
	if errors.Is(err, errNoRelease) {
		return u.fetchTag(ctx)
	}
	if err != nil {
		return nil, err
	}
	version := strings.TrimPrefix(rel.TagName, "v")
	if _, ok := parseSemver(version); !ok || rel.Draft || rel.Prerelease {
		return nil, fmt.Errorf("GitHub answer has no stable version (tag %q)", rel.TagName)
	}
	if !strings.HasPrefix(rel.HTMLURL, updateRepoPage+"/") {
		rel.HTMLURL = updateRepoPage + "/releases/tag/" + rel.TagName
	}
	return &Release{Version: version, URL: rel.HTMLURL, PublishedAt: rel.PublishedAt}, nil
}

func (u *UpdateChecker) fetchBeta(ctx context.Context) (*Release, error) {
	var list []struct {
		TagName     string `json:"tag_name"`
		HTMLURL     string `json:"html_url"`
		PublishedAt string `json:"published_at"`
		Draft       bool   `json:"draft"`
	}
	if err := u.get(ctx, "/releases?per_page=20", &list); err != nil {
		return nil, err
	}
	var best *Release
	var bestV semver
	for _, rel := range list {
		if rel.Draft {
			continue
		}
		version := strings.TrimPrefix(rel.TagName, "v")
		v, ok := parseSemver(version)
		if !ok {
			continue
		}
		url := rel.HTMLURL
		if !strings.HasPrefix(url, updateRepoPage+"/") {
			url = updateRepoPage + "/releases/tag/" + rel.TagName
		}
		if best == nil || compareSemver(v, bestV) > 0 {
			best, bestV = &Release{Version: version, URL: url, PublishedAt: rel.PublishedAt}, v
		}
	}
	if best == nil {
		return nil, errNoRelease
	}
	return best, nil
}

func (u *UpdateChecker) fetchTag(ctx context.Context) (*Release, error) {
	var tags []struct {
		Name string `json:"name"`
	}
	if err := u.get(ctx, "/tags?per_page=100", &tags); err != nil {
		return nil, err
	}
	var best *Release
	var bestV semver
	for _, t := range tags {
		if !strings.HasPrefix(t.Name, "v") {
			continue
		}
		v, ok := parseSemver(t.Name)
		if !ok || len(v.pre) > 0 {
			continue
		}
		if best == nil || compareSemver(v, bestV) > 0 {
			best, bestV = &Release{Version: strings.TrimPrefix(t.Name, "v"), URL: updateRepoPage + "/releases/tag/" + t.Name}, v
		}
	}
	if best == nil {
		return nil, errNoRelease
	}
	return best, nil
}

func (u *UpdateChecker) newer(rel *Release) bool {
	if rel == nil {
		return false
	}
	cur, ok := parseSemver(u.Current)
	next, ok2 := parseSemver(rel.Version)
	return ok && ok2 && compareSemver(next, cur) > 0
}

func (u *UpdateChecker) due() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	now := u.now()
	if !u.failedAt.IsZero() && now.Sub(u.failedAt) < updateRetry {
		return false
	}
	return u.checkedAt.IsZero() || now.Sub(u.checkedAt) >= updateInterval
}

func (u *UpdateChecker) Run(ctx context.Context) {
	u.mu.Lock()
	if u.running {
		u.mu.Unlock()
		return
	}
	u.running = true
	u.mu.Unlock()
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		if u.Enabled() && u.due() {
			c, cancel := context.WithTimeout(ctx, 20*time.Second)
			_ = u.Check(c)
			cancel()
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-u.wake:
			u.mu.Lock()
			u.checkedAt, u.failedAt = time.Time{}, time.Time{}
			u.mu.Unlock()
		}
	}
}

func (u *UpdateChecker) Status() *jsonv.Object {
	enabled := u.Enabled()
	out := jsonv.NewObject("version", u.Current, "install", u.Install, "channel", u.Channel(), "check", jsonv.NewObject("enabled", enabled, "locked", u.Locked()))
	if u.Install == "desktop" {
		if u.Sidecars != nil {
			renderOK, syncOK := u.Sidecars()
			out.Set("sidecars", jsonv.NewObject("render", renderOK, "sync", syncOK))
		}
		if rb := u.Rollback(); rb != nil {
			rbObj := jsonv.NewObject("failedVersion", rb.FailedVersion, "restoredVersion", rb.RestoredVersion, "reason", rb.Reason, "at", rb.At)
			if rb.BackupFile != "" {
				rbObj.Set("backupFile", rb.BackupFile)
			}
			out.Set("rollback", rbObj)
		}
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	available := false
	if enabled && u.latest != nil {
		out.Set("latest", jsonv.NewObject("version", u.latest.Version, "url", u.latest.URL, "publishedAt", u.latest.PublishedAt))
		available = u.newer(u.latest)
	}
	if enabled && !u.checkedAt.IsZero() {
		out.Set("checkedAt", u.checkedAt.UTC().Format(time.RFC3339))
	}
	if enabled && u.lastErr != "" {
		out.Set("error", u.lastErr)
	}
	out.Set("updateAvailable", available)
	return out
}

type semver struct {
	core [3]int
	pre  []string
}

func parseSemver(v string) (semver, bool) {
	var s semver
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	if i := strings.IndexByte(v, '+'); i >= 0 {
		v = v[:i]
	}
	if i := strings.IndexByte(v, '-'); i >= 0 {
		if i == len(v)-1 {
			return s, false
		}
		s.pre = strings.Split(v[i+1:], ".")
		v = v[:i]
	}
	parts := strings.Split(v, ".")
	if len(parts) != 3 {
		return s, false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 || (len(p) > 1 && p[0] == '0') {
			return s, false
		}
		s.core[i] = n
	}
	return s, true
}

func compareSemver(a, b semver) int {
	for i := range 3 {
		if a.core[i] != b.core[i] {
			if a.core[i] > b.core[i] {
				return 1
			}
			return -1
		}
	}
	switch {
	case len(a.pre) == 0 && len(b.pre) == 0:
		return 0
	case len(a.pre) == 0:
		return 1
	case len(b.pre) == 0:
		return -1
	}
	for i := 0; i < len(a.pre) && i < len(b.pre); i++ {
		x, y := a.pre[i], b.pre[i]
		nx, ex := strconv.Atoi(x)
		ny, ey := strconv.Atoi(y)
		switch {
		case ex == nil && ey == nil:
			if nx != ny {
				if nx > ny {
					return 1
				}
				return -1
			}
		case ex == nil:
			return -1
		case ey == nil:
			return 1
		case x != y:
			if x > y {
				return 1
			}
			return -1
		}
	}
	switch {
	case len(a.pre) > len(b.pre):
		return 1
	case len(a.pre) < len(b.pre):
		return -1
	}
	return 0
}
