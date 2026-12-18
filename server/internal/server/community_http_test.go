package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type fakeTeamRole struct {
	TeamRoutes
	role string
}

func (f fakeTeamRole) LocalRole() string { return f.role }

func communityState(t *testing.T, body string) (explore, federation *jsonv.Object) {
	t.Helper()
	v, err := jsonv.Parse([]byte(body))
	if err != nil {
		t.Fatalf("%v: %s", err, body)
	}
	o := v.(*jsonv.Object)
	return o.Obj("explore"), o.Obj("federation")
}

func TestCommunityConsentHTTP(t *testing.T) {
	s, _ := openTemp(t)
	followed := ""
	s.SetOutside(Outside{
		Follow: func(_ context.Context, acct string) (FollowedLibrary, int, error) {
			followed = acct
			return FollowedLibrary{Acct: acct, Actor: "https://x.example/fed/libraries/a", State: "accepted"}, 2, nil
		},
		FetchExplore: func(context.Context, string, string, int64) error { return nil },
		Status: func() RuntimeStatus {
			return RuntimeStatus{Listening: "127.0.0.1:4778", PublicURL: "https://p.example"}
		},
	})
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	status, body, _ := httpDo(t, srv, "GET", "/api/community", nil, "")
	ex, fed := communityState(t, body)
	if status != 200 || ex.Bool("on") || fed.Bool("on") || !fed.Bool("canChange") || fed.Str("listening") != "127.0.0.1:4778" {
		t.Fatalf("off by default: %d %s", status, body)
	}
	if int(fed.Num("version")) != FederationConsentVersion || int(ex.Num("version")) != ExploreConsentVersion {
		t.Fatalf("text versions: %s", body)
	}

	// Federation actions need the feature on.
	if status, body, _ = httpDo(t, srv, "POST", "/api/federation/follow", nil, `{"acct":"@a@x.example"}`); status != 409 || !strings.Contains(body, `"off":true`) {
		t.Fatalf("follow while off: %d %s", status, body)
	}
	// Not ticked, an older text, or an agent's token: refused.
	for _, c := range []struct {
		body    string
		headers map[string]string
		want    int
	}{
		{`{"version":2,"understood":false}`, nil, 422},
		{`{"version":1,"understood":true}`, nil, 409},
		{`{"version":2,"understood":true}`, map[string]string{"Authorization": "Bearer ppk_x"}, 403},
	} {
		if status, body, _ = httpDo(t, srv, "POST", "/api/community/federation/consent", c.headers, c.body); status != c.want {
			t.Errorf("%s: %d %s", c.body, status, body)
		}
	}
	if status, _, _ = httpDo(t, srv, "POST", "/api/community/nope/consent", nil, `{"version":1,"understood":true}`); status != 404 {
		t.Fatalf("unknown feature: %d", status)
	}
	status, body, _ = httpDo(t, srv, "POST", "/api/community/federation/consent", nil, `{"version":2,"understood":true}`)
	_, fed = communityState(t, body)
	if status != 200 || !fed.Bool("on") || fed.Obj("consent").Str("by") != "app" || !fed.Obj("consent").Bool("current") {
		t.Fatalf("consent: %d %s", status, body)
	}
	if c, _ := ReadExploreConsent(s.db); c != nil {
		t.Fatal("each feature has its own consent")
	}

	if status, body, _ = httpDo(t, srv, "POST", "/api/federation/follow", nil, `{"acct":" @a@x.example "}`); status != 200 || followed != "@a@x.example" || !strings.Contains(body, `"versions":2`) {
		t.Fatalf("follow: %d %s %q", status, body, followed)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/federation/block", nil, `{"kind":"domain","value":"spam.example"}`); status != 200 || !strings.Contains(body, "spam.example") {
		t.Fatalf("block: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/federation/unblock", nil, `{"kind":"domain","value":"spam.example"}`); status != 200 || strings.Contains(body, "spam.example") {
		t.Fatalf("unblock: %d %s", status, body)
	}
	lib := packagedLibrary(t, s)
	if status, body, _ = httpDo(t, srv, "POST", "/api/federation/publish", nil, `{"libraryId":"`+lib+`","handle":"Bad Handle"}`); status != 422 {
		t.Fatalf("bad handle: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "POST", "/api/federation/publish", nil, `{"libraryId":"`+lib+`","handle":"marca","license":"MIT"}`)
	if _, fed = communityState(t, body); status != 200 || len(fed.Arr("published")) != 1 {
		t.Fatalf("publish: %d %s", status, body)
	}
	if status, body, _ = httpDo(t, srv, "POST", "/api/federation/withdraw", nil, `{"libraryId":"`+lib+`"}`); status != 200 || !strings.Contains(body, "withdrawnAt") {
		t.Fatalf("withdraw: %d %s", status, body)
	}

	status, body, _ = httpDo(t, srv, "POST", "/api/community/federation/off", nil, "")
	if _, fed = communityState(t, body); status != 200 || fed.Bool("on") {
		t.Fatalf("off: %d %s", status, body)
	}
}

func TestCommunityConfigAndTeamRoles(t *testing.T) {
	s, _ := openTemp(t)
	reconfiguredFed := 0
	reconfiguredExp := 0
	s.SetOutside(Outside{
		ReconfigureFederation: func() error { reconfiguredFed++; return nil },
		ReconfigureExplore:    func() error { reconfiguredExp++; return nil },
	})
	srv, err := StartHTTP(s, HTTPOptions{Host: "127.0.0.1", Port: 0})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()

	// Federation config saves into SQLite and triggers hot-reconfigure.
	status, body, _ := httpDo(t, srv, "PATCH", "/api/community/federation/config", nil, `{"publicUrl":"https://design.example.org","listenAddr":"127.0.0.1:4779"}`)
	_, fed := communityState(t, body)
	if status != 200 || fed.Str("publicUrl") != "https://design.example.org" || fed.Str("listenAddr") != "127.0.0.1:4779" || reconfiguredFed != 1 {
		t.Fatalf("save fed config: %d %s (reconf=%d)", status, body, reconfiguredFed)
	}
	// Non-HTTPS public URL or non-loopback listen address is rejected.
	if status, _, _ = httpDo(t, srv, "PATCH", "/api/community/federation/config", nil, `{"publicUrl":"http://design.example.org"}`); status != 422 {
		t.Fatalf("http public url rejected: %d", status)
	}
	if status, _, _ = httpDo(t, srv, "PATCH", "/api/community/federation/config", nil, `{"listenAddr":"0.0.0.0:4778"}`); status != 422 {
		t.Fatalf("non-loopback listen rejected: %d", status)
	}

	// Explore bootstrap saves into SQLite and triggers hot-reconfigure.
	status, body, _ = httpDo(t, srv, "PATCH", "/api/community/explore/config", nil, `{"bootstrap":"node1@127.0.0.1:4000"}`)
	ex, _ := communityState(t, body)
	if status != 200 || ex.Str("bootstrap") != "node1@127.0.0.1:4000" || reconfiguredExp != 1 {
		t.Fatalf("save explore config: %d %s (reconf=%d)", status, body, reconfiguredExp)
	}

	// Web fonts setting defaults to on and toggles in SQLite.
	status, body, _ = httpDo(t, srv, "GET", "/api/settings/fonts", nil, "")
	if status != 200 || !strings.Contains(body, `"webFonts":true`) {
		t.Fatalf("fonts default: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "PATCH", "/api/settings/fonts", nil, `{"webFonts":false}`)
	if status != 200 || !strings.Contains(body, `"webFonts":false`) || WebFontsEnabled(s.db) {
		t.Fatalf("fonts off: %d %s", status, body)
	}
	status, body, _ = httpDo(t, srv, "PATCH", "/api/settings/fonts", nil, `{"webFonts":true}`)
	if status != 200 || !strings.Contains(body, `"webFonts":true`) || !WebFontsEnabled(s.db) {
		t.Fatalf("fonts on: %d %s", status, body)
	}

	for _, c := range []struct {
		role string
		ok   bool
	}{{"editor", false}, {"viewer", false}, {"admin", true}, {"", true}} {
		e := communityEnv{store: s, team: fakeTeamRole{role: c.role}}
		req := httptest.NewRequest("POST", "/api/community/explore/consent", nil)
		if got := e.canChange(req); got != c.ok {
			t.Errorf("role %q: canChange %v", c.role, got)
		}
	}
	e := communityEnv{store: s, person: func(*http.Request) bool { return false }}
	req := httptest.NewRequest("POST", "/api/community/explore/consent", nil)
	if e.canChange(req) {
		t.Fatal("with login on, only a signed-in person")
	}
}
