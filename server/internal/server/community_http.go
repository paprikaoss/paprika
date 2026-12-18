package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

// Community in the app (PAP-A-173 and PAP-A-174, ADR 0020 section 7): the state of Explore and Federation (F2P), the
// consent screens that turn each on, and the federation actions of the Federations page. Turning a feature on is a
// person's act: a request with an Authorization header (an agent or a script with the access token) is refused, with
// login on only a signed-in browser session counts, and in team mode only an admin changes these settings.

// TeamRole is implemented by the team routes: the role of this instance's member in the team ("" outside a team).
type TeamRole interface {
	LocalRole() string
}

// RuntimeStatus is what paprika serve says about the parts that talk to other servers.
type RuntimeStatus struct {
	// Listening is the federation listener's address ("" when it is not started).
	Listening string `json:"listening"`
	// PublicURL is the configured public HTTPS address ("" without one).
	PublicURL string `json:"publicUrl"`
	// DefaultListenAddr is the default listener bind address for this install.
	DefaultListenAddr string `json:"defaultListenAddr"`
	// ListenError holds the last listener start error, if any.
	ListenError string `json:"listenError"`
	// ExploreRunning says the Explore node is on the gossip topic.
	ExploreRunning bool `json:"exploreRunning"`
	// Neighbors is how many peers the Explore node talks to directly.
	Neighbors int `json:"neighbors"`
}

const (
	featureExplore    = "explore"
	featureFederation = "federation"
)

var consentBody = z.Object(
	z.Field{Name: "version", Schema: z.Int().Min(1)},
	z.Field{Name: "understood", Schema: z.Bool()},
)

var followBody = z.Object(z.Field{Name: "acct", Schema: z.String().Min(3).Max(300)})

var actorBody = z.Object(z.Field{Name: "actor", Schema: z.String().Min(3).Max(600)})

var publishOutsideBody = z.Object(
	z.Field{Name: "libraryId", Schema: z.String().Min(1)},
	z.Field{Name: "handle", Schema: z.String().Min(1).Max(30)},
	z.Field{Name: "license", Schema: z.Optional(z.String().Max(64))},
	z.Field{Name: "author", Schema: z.Optional(z.String().Max(120))},
)

var libraryIDBody = z.Object(z.Field{Name: "libraryId", Schema: z.String().Min(1)})

var federationBlockBody = z.Object(
	z.Field{Name: "kind", Schema: z.Enum("domain", "actor")},
	z.Field{Name: "value", Schema: z.String().Min(1).Max(600)},
)

var federationConfigBody = z.Object(
	z.Field{Name: "publicUrl", Schema: z.Optional(z.String().Max(512))},
	z.Field{Name: "listenAddr", Schema: z.Optional(z.String().Max(256))},
)

var exploreConfigBody = z.Object(
	z.Field{Name: "bootstrap", Schema: z.String().Max(4096)},
)

var fontSettingsBody = z.Object(
	z.Field{Name: "webFonts", Schema: z.Bool()},
)

type communityEnv struct {
	store *Store
	team  TeamRoutes
	// person says the request comes from a person: with login on, a signed-in browser session.
	person func(r *http.Request) bool
}

// changeRefused says why this request may not change the community settings, or "" when it may.
func (e communityEnv) changeRefused(r *http.Request) string {
	if r.Header.Get("Authorization") != "" || (e.person != nil && !e.person(r)) {
		return "only a person changes this, in the app: agents and tokens cannot"
	}
	if t, ok := e.team.(TeamRole); ok {
		if role := t.LocalRole(); role != "" && role != "admin" {
			return "only a team admin changes this"
		}
	}
	return ""
}

// canChange says whether the person behind r may change the settings (the app greys the switches out otherwise).
func (e communityEnv) canChange(r *http.Request) bool { return e.changeRefused(r) == "" }

func consentOut(c *consent, version int) any {
	if c == nil {
		return nil
	}
	return jsonv.NewObject("by", c.By, "at", float64(c.At), "version", float64(c.Version), "current", c.Version == version)
}

func (e communityEnv) state(r *http.Request) (*jsonv.Object, error) {
	db := e.store.db
	hooks := e.store.outsideHooks()
	var rt RuntimeStatus
	if hooks.Status != nil {
		rt = hooks.Status()
	}
	can := e.canChange(r)

	ec, err := readConsent(db, exploreConsentKey)
	if err != nil {
		return nil, err
	}
	bootstrap, err := ReadExploreBootstrap(db)
	if err != nil {
		return nil, err
	}
	explore := jsonv.NewObject(
		"on", ec != nil && ec.Version == ExploreConsentVersion,
		"version", float64(ExploreConsentVersion),
		"consent", consentOut(ec, ExploreConsentVersion),
		"canChange", can,
		"running", rt.ExploreRunning,
		"neighbors", float64(rt.Neighbors),
		"bootstrap", bootstrap,
	)
	if err := e.exploreState(explore); err != nil {
		return nil, err
	}

	fc, err := readConsent(db, federationConsentKey)
	if err != nil {
		return nil, err
	}
	fedCfg, err := ReadFederationConfig(db)
	if err != nil {
		return nil, err
	}
	pubURL := fedCfg.PublicURL
	if pubURL == "" {
		pubURL = rt.PublicURL
	}
	defaultListen := rt.DefaultListenAddr
	if defaultListen == "" {
		defaultListen = DefaultFederationListen()
	}
	libs, err := ListFederatedLibraries(db)
	if err != nil {
		return nil, err
	}
	followers := make([]any, 0, len(libs))
	for _, l := range libs {
		n, err := FollowerCount(context.Background(), db, l.LibraryID)
		if err != nil {
			return nil, err
		}
		o := jsonv.FromGo(l).(*jsonv.Object)
		o.Set("followers", float64(n))
		followers = append(followers, o)
	}
	following, err := ListFollowing(db)
	if err != nil {
		return nil, err
	}
	blocks, err := ListBlocks(db)
	if err != nil {
		return nil, err
	}
	if blocks == nil {
		blocks = []FederationBlock{}
	}
	queued, err := QueuedDeliveries(db)
	if err != nil {
		return nil, err
	}
	federation := jsonv.NewObject(
		"on", fc != nil && fc.Version == FederationConsentVersion,
		"version", float64(FederationConsentVersion),
		"consent", consentOut(fc, FederationConsentVersion),
		"canChange", can,
		"listening", rt.Listening,
		"publicUrl", pubURL,
		"listenAddr", fedCfg.ListenAddr,
		"defaultListenAddr", defaultListen,
		"listenError", rt.ListenError,
		"published", followers,
		"following", jsonv.FromGo(following),
		"blocks", jsonv.FromGo(blocks),
		"queued", float64(queued),
	)
	return jsonv.NewObject("explore", explore, "federation", federation), nil
}

func (e communityEnv) sendState(c *gin.Context, status int) {
	out, err := e.state(c.Request)
	if err != nil {
		send(c.Writer, 500, errBody(err.Error()), "")
		return
	}
	send(c.Writer, status, out, "")
}

// guardChange answers 403 and returns false when the request may not change the settings.
func (e communityEnv) guardChange(c *gin.Context) bool {
	if why := e.changeRefused(c.Request); why != "" {
		send(c.Writer, 403, errBody(why), "")
		return false
	}
	return true
}

// federationReady answers 409 and returns nil when federation is off.
func (e communityEnv) federationReady(c *gin.Context) *sql.DB {
	if !e.store.federationOn() {
		send(c.Writer, 409, jsonv.NewObject("error", federationOffText, "off", true), "")
		return nil
	}
	return e.store.db
}

func federationHTTPError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, ErrNoWorkspace):
		send(c.Writer, 404, errBody(err.Error()), "")
	case errors.Is(err, ErrBadHandle), errors.Is(err, ErrNotLibrary):
		send(c.Writer, 422, errBody(err.Error()), "")
	case errors.Is(err, ErrHandleTaken), errors.Is(err, ErrForeignExport), errors.Is(err, ErrNotPublished), errors.Is(err, ErrNotPublishedOutside):
		send(c.Writer, 409, errBody(err.Error()), "")
	default:
		send(c.Writer, 502, errBody(err.Error()), "")
	}
}

func registerCommunityRoutes(engine *gin.Engine, e communityEnv) {
	engine.GET("/api/community", func(c *gin.Context) { e.sendState(c, 200) })
	engine.POST("/api/community/:feature/consent", func(c *gin.Context) {
		feature := c.Param("feature")
		if feature != featureExplore && feature != featureFederation {
			send(c.Writer, 404, errBody("unknown feature"), "")
			return
		}
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, consentBody)
		if !ok {
			return
		}
		hooks := e.store.outsideHooks()
		version, key := ExploreConsentVersion, exploreConsentKey
		if feature == featureFederation {
			version, key = FederationConsentVersion, federationConsentKey
		}
		switch {
		case !parsed.Bool("understood"):
			send(c.Writer, 422, errBody(`tick "I understand the risks" first`), "")
			return
		case int(parsed.Num("version")) != version:
			send(c.Writer, 409, jsonv.NewObject("error", "the consent text changed: read it again", "version", float64(version)), "")
			return
		}
		if _, err := recordConsent(e.store.db, key, "app", version); err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		if feature == featureFederation && hooks.ReconfigureFederation != nil {
			_ = hooks.ReconfigureFederation()
		}
		if feature == featureExplore && hooks.ReconfigureExplore != nil {
			_ = hooks.ReconfigureExplore()
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/community/:feature/off", func(c *gin.Context) {
		feature := c.Param("feature")
		if feature != featureExplore && feature != featureFederation {
			send(c.Writer, 404, errBody("unknown feature"), "")
			return
		}
		if !e.guardChange(c) {
			return
		}
		key := exploreConsentKey
		if feature == featureFederation {
			key = federationConsentKey
		}
		if err := revokeConsent(e.store.db, key); err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		hooks := e.store.outsideHooks()
		if feature == featureFederation && hooks.ReconfigureFederation != nil {
			_ = hooks.ReconfigureFederation()
		}
		if feature == featureExplore && hooks.ReconfigureExplore != nil {
			_ = hooks.ReconfigureExplore()
		}
		e.sendState(c, 200)
	})
	engine.PATCH("/api/community/federation/config", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, federationConfigBody)
		if !ok {
			return
		}
		cur, err := ReadFederationConfig(e.store.db)
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		if parsed.Has("publicUrl") {
			cur.PublicURL = parsed.Str("publicUrl")
		}
		if parsed.Has("listenAddr") {
			cur.ListenAddr = parsed.Str("listenAddr")
		}
		allowInternal := AllowNonLoopbackFederationListen()
		if _, err := SaveFederationConfig(e.store.db, cur, allowInternal); err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		if hooks := e.store.outsideHooks(); hooks.ReconfigureFederation != nil {
			_ = hooks.ReconfigureFederation()
		}
		e.sendState(c, 200)
	})
	engine.PATCH("/api/community/explore/config", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, exploreConfigBody)
		if !ok {
			return
		}
		if _, err := SaveExploreBootstrap(e.store.db, parsed.Str("bootstrap")); err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		if hooks := e.store.outsideHooks(); hooks.ReconfigureExplore != nil {
			_ = hooks.ReconfigureExplore()
		}
		e.sendState(c, 200)
	})
	engine.GET("/api/settings/fonts", func(c *gin.Context) {
		send(c.Writer, 200, jsonv.NewObject("webFonts", WebFontsEnabled(e.store.db), "canChange", e.canChange(c.Request)), "")
	})
	engine.PATCH("/api/settings/fonts", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, fontSettingsBody)
		if !ok {
			return
		}
		if err := SetWebFontsEnabled(e.store.db, parsed.Bool("webFonts")); err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		send(c.Writer, 200, jsonv.NewObject("webFonts", WebFontsEnabled(e.store.db), "canChange", true), "")
	})

	engine.POST("/api/federation/follow", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, followBody)
		if !ok || e.federationReady(c) == nil {
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
		defer cancel()
		l, n, err := e.store.outsideHooks().Follow(ctx, strings.TrimSpace(parsed.Str("acct")))
		if err != nil {
			federationHTTPError(c, err)
			return
		}
		if l.LibraryID != "" {
			e.store.notifyPublish(l.LibraryID)
		}
		send(c.Writer, 200, jsonv.NewObject("following", jsonv.FromGo(l), "versions", float64(n)), "")
	})
	engine.POST("/api/federation/unfollow", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, actorBody)
		if !ok || e.federationReady(c) == nil {
			return
		}
		if err := UnfollowLibrary(e.store.db, parsed.Str("actor")); err != nil {
			federationHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/federation/poll", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, actorBody)
		if !ok || e.federationReady(c) == nil {
			return
		}
		poll := e.store.outsideHooks().Poll
		if poll == nil {
			send(c.Writer, 409, jsonv.NewObject("error", federationOffText, "off", true), "")
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
		defer cancel()
		n, err := poll(ctx, parsed.Str("actor"))
		if err != nil {
			federationHTTPError(c, err)
			return
		}
		send(c.Writer, 200, jsonv.NewObject("versions", float64(n)), "")
	})
	engine.POST("/api/federation/publish", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, publishOutsideBody)
		if !ok || e.federationReady(c) == nil {
			return
		}
		if _, err := PublishOutside(e.store.db, parsed.Str("libraryId"), parsed.Str("handle"), parsed.Str("license"), parsed.Str("author")); err != nil {
			federationHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/federation/withdraw", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, libraryIDBody)
		if !ok {
			return
		}
		// Withdrawing works with federation off too: it only stops publishing.
		if _, err := WithdrawOutside(e.store.db, parsed.Str("libraryId")); err != nil {
			federationHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/federation/block", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, federationBlockBody)
		if !ok {
			return
		}
		if err := Block(e.store.db, parsed.Str("kind"), strings.TrimSpace(parsed.Str("value"))); err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/federation/unblock", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, federationBlockBody)
		if !ok {
			return
		}
		if err := Unblock(e.store.db, parsed.Str("kind"), parsed.Str("value")); err != nil {
			send(c.Writer, 422, errBody(err.Error()), "")
			return
		}
		e.sendState(c, 200)
	})
}
