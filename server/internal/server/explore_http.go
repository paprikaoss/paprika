package server

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

// Explore in the app (PAP-A-174, ADR 0020 sections 4 and 7): search the entries this instance heard, install one,
// announce or withdraw a library, block publishers and follow block lists. Searching and installing need Explore on;
// announcing, blocking and block lists are a person's settings, refused to agents and, in team mode, to non-admins.
// Installing is not: an editor may install, and agents already can through install_library.

var exploreInstallBody = z.Object(z.Field{Name: "exploreId", Schema: z.String().Min(3).Max(200)})

var explorePublishBody = z.Object(
	z.Field{Name: "libraryId", Schema: z.String().Min(1)},
	z.Field{Name: "tags", Schema: z.Optional(z.Array(z.String().Max(32)).Max(maxExploreTags))},
	z.Field{Name: "license", Schema: z.Optional(z.String().Max(64))},
)

var exploreBlockBody = z.Object(
	z.Field{Name: "kind", Schema: z.Enum(BlockPublisher, BlockLibrary)},
	z.Field{Name: "value", Schema: z.String().Min(1).Max(300)},
	z.Field{Name: "reason", Schema: z.Optional(z.String().Max(200))},
)

var blocklistBody = z.Object(
	z.Field{Name: "url", Schema: z.String().Min(8).Max(2000)},
	z.Field{Name: "key", Schema: z.Optional(z.String().Max(200))},
)

// exploreConsented says the person turned Explore on.
func (e communityEnv) exploreConsented() bool {
	c, err := ReadExploreConsent(e.store.db)
	return err == nil && c.Current()
}

// exploreReady answers 409 and returns false when Explore is off.
func (e communityEnv) exploreReady(c *gin.Context) bool {
	if !e.exploreConsented() {
		send(c.Writer, 409, jsonv.NewObject("error", exploreOffText, "off", true), "")
		return false
	}
	return true
}

func exploreHTTPError(c *gin.Context, err error) {
	var key *KeyChangedError
	switch {
	case errors.Is(err, ErrOutsideOff):
		send(c.Writer, 409, jsonv.NewObject("error", err.Error(), "off", true), "")
	case errors.As(err, &key):
		send(c.Writer, 409, jsonv.NewObject("error", err.Error(), "keyChanged", true), "")
	case errors.Is(err, ErrNoWorkspace), errors.Is(err, ErrNotInExplore), errors.Is(err, ErrNoBlocklist):
		send(c.Writer, 404, errBody(err.Error()), "")
	case errors.Is(err, ErrBadExploreTag), errors.Is(err, ErrBadBlock), errors.Is(err, ErrBadBlocklist),
		errors.Is(err, ErrNotLibrary), errors.Is(err, libpkg.ErrNotPackage), errors.Is(err, libpkg.ErrBadSignature), errors.Is(err, libpkg.ErrHash):
		send(c.Writer, 422, errBody(err.Error()), "")
	case errors.Is(err, ErrNotPublished), errors.Is(err, ErrForeignExport):
		send(c.Writer, 409, errBody(err.Error()), "")
	default:
		send(c.Writer, 502, errBody(err.Error()), "")
	}
}

// exploreInstalled returns the Explore ids (<publisher>/<library>) installed here, so the gallery can say so.
func (e communityEnv) exploreInstalled() (map[string]bool, error) {
	rows, err := e.store.db.Query(`SELECT publisher, library_id FROM library_origins WHERE publisher <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var pub, lib string
		if err := rows.Scan(&pub, &lib); err != nil {
			return nil, err
		}
		out[pub+"/"+lib] = true
	}
	return out, rows.Err()
}

// exploreState is the Explore half of GET /api/community beyond the switch: what this instance announces, its blocks
// and the block lists it follows.
func (e communityEnv) exploreState(o *jsonv.Object) error {
	db := e.store.db
	published, err := ListExplorePublished(db)
	if err != nil {
		return err
	}
	if published == nil {
		published = []ExplorePublished{}
	}
	blocks, err := ListExploreBlocks(db)
	if err != nil {
		return err
	}
	if blocks == nil {
		blocks = []ExploreBlock{}
	}
	lists, err := ListBlocklists(db)
	if err != nil {
		return err
	}
	if lists == nil {
		lists = []BlocklistSubscription{}
	}
	var heard int
	if err := db.QueryRow(`SELECT COUNT(*) FROM explore_entries WHERE expires > ?`, time.Now().Unix()).Scan(&heard); err != nil {
		return err
	}
	o.Set("published", jsonv.FromGo(published))
	o.Set("blocks", jsonv.FromGo(blocks))
	o.Set("blocklists", jsonv.FromGo(lists))
	o.Set("heard", float64(heard))
	return nil
}

func registerExploreRoutes(engine *gin.Engine, e communityEnv) {
	engine.GET("/api/explore", func(c *gin.Context) {
		if !e.exploreReady(c) {
			return
		}
		limit, _ := strconv.Atoi(c.Query("limit"))
		entries, err := SearchExploreEntries(e.store.db, ExploreSearch{Query: c.Query("q"), Tag: c.Query("tag"), Limit: limit}, time.Now())
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		installed, err := e.exploreInstalled()
		if err != nil {
			send(c.Writer, 500, errBody(err.Error()), "")
			return
		}
		out := make([]any, 0, len(entries))
		for _, en := range entries {
			o := exploreEntryOut(en)
			o.Set("installed", installed[ExploreID(en)])
			out = append(out, o)
		}
		send(c.Writer, 200, jsonv.NewObject("entries", out), "")
	})
	engine.POST("/api/explore/install", func(c *gin.Context) {
		parsed, ok := parseJSON(c, exploreInstallBody)
		if !ok || !e.exploreReady(c) {
			return
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), 6*time.Minute)
		defer cancel()
		res, err := e.store.installFromExplore(ctx, parsed.Str("exploreId"))
		if err != nil {
			exploreHTTPError(c, err)
			return
		}
		m := res.Package.Manifest
		send(c.Writer, 200, jsonv.NewObject(
			"libraryId", m.Library.ID, "name", m.Library.Name, "version", float64(m.Version),
			"updated", res.Updated, "unchanged", res.Unchanged, "keyChanged", res.KeyChanged), "")
	})
	engine.POST("/api/explore/publish", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, explorePublishBody)
		if !ok || !e.exploreReady(c) {
			return
		}
		var tags []string
		for _, t := range parsed.Arr("tags") {
			if s, ok := t.(string); ok {
				tags = append(tags, s)
			}
		}
		if err := PublishToExplore(e.store.db, parsed.Str("libraryId"), tags, parsed.Str("license")); err != nil {
			exploreHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/explore/withdraw", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, libraryIDBody)
		if !ok {
			return
		}
		// Withdrawing works with Explore off too: it only stops announcing.
		if err := WithdrawFromExplore(e.store.db, parsed.Str("libraryId")); err != nil {
			exploreHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/explore/block", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, exploreBlockBody)
		if !ok {
			return
		}
		b := ExploreBlock{Kind: parsed.Str("kind"), Value: strings.TrimSpace(parsed.Str("value")), Reason: strings.TrimSpace(parsed.Str("reason"))}
		if err := AddExploreBlock(e.store.db, b, time.Now()); err != nil {
			exploreHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/explore/unblock", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, exploreBlockBody)
		if !ok {
			return
		}
		removed, err := RemoveExploreBlock(e.store.db, parsed.Str("kind"), parsed.Str("value"))
		if err != nil {
			exploreHTTPError(c, err)
			return
		}
		if !removed {
			send(c.Writer, 404, errBody("no such block of yours (a list's blocks go with the list)"), "")
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/explore/blocklists/subscribe", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, blocklistBody)
		if !ok {
			return
		}
		if err := SubscribeBlocklist(e.store.db, strings.TrimSpace(parsed.Str("url")), strings.TrimSpace(parsed.Str("key")), time.Now()); err != nil {
			exploreHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
	engine.POST("/api/explore/blocklists/unsubscribe", func(c *gin.Context) {
		if !e.guardChange(c) {
			return
		}
		parsed, ok := parseJSON(c, blocklistBody)
		if !ok {
			return
		}
		if err := UnsubscribeBlocklist(e.store.db, strings.TrimSpace(parsed.Str("url"))); err != nil {
			exploreHTTPError(c, err)
			return
		}
		e.sendState(c, 200)
	})
}
