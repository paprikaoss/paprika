package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/server"
)

func TestExploreCommands(t *testing.T) {
	fixedEnv(t)
	db := filepath.Join(t.TempDir(), "paprika.db")
	lib := publishLibrary(t, db)
	exp := func(o exploreOptions, in string) (string, string, error) {
		var out, errOut bytes.Buffer
		o.DB = db
		err := runExplore(o, strings.NewReader(in), &out, &errOut)
		return out.String(), errOut.String(), err
	}
	status := func() map[string]any {
		t.Helper()
		out, _, err := exp(exploreOptions{Action: "status"}, "")
		var s map[string]any
		if err != nil || json.Unmarshal([]byte(out), &s) != nil {
			t.Fatalf("status: %s %v", out, err)
		}
		return s
	}

	if s := status(); s["on"] != false || s["consent"] != nil {
		t.Fatalf("off by default: %v", s)
	}
	if _, msg, err := exp(exploreOptions{Action: "consent"}, "sim\n"); err == nil || !strings.Contains(msg, "tópico") {
		t.Fatalf("without the phrase nothing is turned on: %v %s", err, msg)
	}
	if _, _, err := exp(exploreOptions{Action: "consent"}, "Entendo os riscos\n"); err != nil {
		t.Fatal(err)
	}
	if s := status(); s["on"] != true {
		t.Fatalf("on after consent: %v", s)
	}
	// Explore consent does not turn federation on.
	var out, errOut bytes.Buffer
	if err := runFederation(federationOptions{DB: db, Action: "status"}, strings.NewReader(""), &out, &errOut); err != nil || !strings.Contains(out.String(), `"on": false`) {
		t.Fatalf("federation stays off: %s %v", out.String(), err)
	}

	if _, _, err := exp(exploreOptions{Action: "publish", Library: lib, Tags: []string{"Não Vale"}}, ""); err == nil || !strings.Contains(err.Error(), "--tags") {
		t.Fatalf("bad tag: %v", err)
	}
	if _, _, err := exp(exploreOptions{Action: "publish", Library: "nope"}, ""); err == nil || !strings.Contains(err.Error(), "não existe") {
		t.Fatalf("unknown library: %v", err)
	}
	if _, _, err := exp(exploreOptions{Action: "publish", Library: lib, Tags: []string{"ui"}, License: "MIT"}, ""); err != nil {
		t.Fatal(err)
	}
	if s := status(); len(s["published"].([]any)) != 1 {
		t.Fatalf("published: %v", s)
	}
	if out, _, err := exp(exploreOptions{Action: "list"}, ""); err != nil || strings.TrimSpace(out) != "[]" {
		t.Fatalf("list before hearing anything: %q %v", out, err)
	}
	if _, _, err := exp(exploreOptions{Action: "withdraw", Library: lib}, ""); err != nil {
		t.Fatal(err)
	}
	if _, _, err := exp(exploreOptions{Action: "withdraw", Library: lib}, ""); err == nil || !strings.Contains(err.Error(), "não está anunciada") {
		t.Fatalf("withdraw twice: %v", err)
	}
	if _, _, err := exp(exploreOptions{Action: "off"}, ""); err != nil {
		t.Fatal(err)
	}
	if s := status(); s["on"] != false {
		t.Fatalf("off: %v", s)
	}
}

func TestExploreSearchBlocksAndBlocklists(t *testing.T) {
	fixedEnv(t)
	dir := t.TempDir()
	db := filepath.Join(dir, "paprika.db")
	publishLibrary(t, db)
	exp := func(o exploreOptions) (string, string, error) {
		var out, errOut bytes.Buffer
		o.DB = db
		err := runExplore(o, strings.NewReader(""), &out, &errOut)
		return out.String(), errOut.String(), err
	}
	if out, _, err := exp(exploreOptions{Action: "search", Args: []string{"botões"}}); err != nil || strings.TrimSpace(out) != "[]" {
		t.Fatalf("search on an empty index: %q %v", out, err)
	}
	_, key, _ := ed25519.GenerateKey(rand.Reader)
	pub := libpkg.PublisherID(key.Public().(ed25519.PublicKey))
	if _, _, err := exp(exploreOptions{Action: "block", Args: []string{"node", "x"}}); err == nil {
		t.Fatal("unknown kind")
	}
	if _, _, err := exp(exploreOptions{Action: "block", Args: []string{"publisher", "nope"}}); err == nil {
		t.Fatal("bad key")
	}
	if _, _, err := exp(exploreOptions{Action: "block", Args: []string{"publisher", pub}, Reason: "spam"}); err != nil {
		t.Fatal(err)
	}
	if out, _, _ := exp(exploreOptions{Action: "blocks"}); !strings.Contains(out, pub) || !strings.Contains(out, "spam") {
		t.Fatalf("blocks: %s", out)
	}
	if _, _, err := exp(exploreOptions{Action: "unblock", Args: []string{"publisher", pub}}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := exp(exploreOptions{Action: "unblock", Args: []string{"publisher", pub}}); err == nil {
		t.Fatal("unblock twice")
	}

	// Sign a list with a key of its own, then subscribe to it.
	keyPath := filepath.Join(dir, "list.pem")
	if _, _, err := libpkg.LoadOrCreateKey(keyPath); err != nil {
		t.Fatal(err)
	}
	in := filepath.Join(dir, "list.json")
	if err := os.WriteFile(in, []byte(`{"name":"projeto","entries":[{"kind":"publisher","value":"`+pub+`","reason":"spam"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "list.signed.json")
	if _, _, err := exp(exploreOptions{Action: "blocklist-sign", Library: in}); err == nil {
		t.Fatal("sign needs --key")
	}
	_, msg, err := exp(exploreOptions{Action: "blocklist-sign", Library: in, Key: keyPath, Out: out})
	if err != nil {
		t.Fatal(err)
	}
	listKey := msg[strings.Index(msg, "ed25519:"):]
	listKey = strings.TrimSpace(listKey)
	raw, _ := os.ReadFile(out)
	if l, err := server.VerifyBlocklist(raw, listKey, time.Now()); err != nil || len(l.Entries) != 1 {
		t.Fatalf("signed list: %v %+v", err, l)
	}
	url := "https://lists.example.org/p.json"
	if _, _, err := exp(exploreOptions{Action: "blocklist-add", Library: url}); err == nil {
		t.Fatal("add needs --key")
	}
	if _, _, err := exp(exploreOptions{Action: "blocklist-add", Library: url, Key: listKey}); err != nil {
		t.Fatal(err)
	}
	var lists []map[string]any
	o, _, _ := exp(exploreOptions{Action: "blocklist-list"})
	if json.Unmarshal([]byte(o), &lists) != nil || len(lists) != 1 || lists[0]["url"] != url {
		t.Fatalf("lists: %s", o)
	}
	if _, _, err := exp(exploreOptions{Action: "blocklist-remove", Library: url}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := exp(exploreOptions{Action: "blocklist-remove", Library: url}); err == nil || !strings.Contains(err.Error(), "não está assinada") {
		t.Fatalf("remove twice: %v", err)
	}
}
