package ap

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"

	"github.com/paprikaoss/paprika/server/internal/federation/httpsig"
)

// ErrForbiddenAddress means a remote URL resolved to an address the client does not reach (loopback, private,
// link-local and the like), unless the operator allowed that range.
var ErrForbiddenAddress = errors.New("the address is not public")

// Client talks to other servers: it fetches actors, outboxes and packages and delivers activities. It only speaks
// https and only to public addresses, so a remote document cannot make Paprika reach into the local network.
type Client struct {
	HTTP *http.Client
	// Signer signs the GETs (Mastodon's authorized fetch and GoToSocial ask for it). Nil sends them unsigned, as an
	// instance without a public address must.
	Signer    *httpsig.Signer
	UserAgent string
}

// NewHTTPClient builds the http.Client for Client. allow lists ranges that are reachable even though they are not
// public (for tests or a local lab); roots replaces the system CAs when not nil.
func NewHTTPClient(allow []netip.Prefix, roots *x509.CertPool) *http.Client {
	dialer := &net.Dialer{
		Timeout: 10 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			ap, err := netip.ParseAddrPort(address)
			if err != nil {
				return err
			}
			return checkAddr(ap.Addr().Unmap(), allow)
		},
	}
	tr := &http.Transport{
		Proxy:                 nil,
		DialContext:           dialer.DialContext,
		TLSClientConfig:       &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: roots},
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 20 * time.Second,
		MaxIdleConnsPerHost:   4,
		IdleConnTimeout:       60 * time.Second,
	}
	return &http.Client{
		Transport: tr,
		Timeout:   60 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "https" {
				return errors.New("redirect away from https")
			}
			if len(via) > 0 && !strings.EqualFold(req.URL.Host, via[0].URL.Host) {
				return errors.New("redirect to another host")
			}
			return nil
		},
	}
}

func checkAddr(a netip.Addr, allow []netip.Prefix) error {
	for _, p := range allow {
		if p.Contains(a) {
			return nil
		}
	}
	if !a.IsGlobalUnicast() || a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast() {
		return fmt.Errorf("%w: %s", ErrForbiddenAddress, a)
	}
	// Shared address space (RFC 6598) and the documentation ranges are not on the internet either.
	for _, p := range nonPublic {
		if p.Contains(a) {
			return fmt.Errorf("%w: %s", ErrForbiddenAddress, a)
		}
	}
	return nil
}

var nonPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("100::/64"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("fec0::/10"),
}

// ParseAllow reads a comma separated list of CIDR ranges.
func ParseAllow(raw string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for f := range strings.SplitSeq(raw, ",") {
		if f = strings.TrimSpace(f); f == "" {
			continue
		}
		p, err := netip.ParsePrefix(f)
		if err != nil {
			return nil, err
		}
		out = append(out, p.Masked())
	}
	return out, nil
}

// RemoteURL checks that raw is an https URL with a host and nothing unusual in it.
func RemoteURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return nil, err
	}
	if u.Scheme != "https" || u.Host == "" || u.User != nil {
		return nil, fmt.Errorf("not an https URL: %q", raw)
	}
	return u, nil
}

// SameHost says whether a and b are URLs on the same host (and port).
func SameHost(a, b string) bool {
	ua, err1 := url.Parse(a)
	ub, err2 := url.Parse(b)
	return err1 == nil && err2 == nil && ua.Host != "" && strings.EqualFold(ua.Host, ub.Host)
}

func (c *Client) do(req *http.Request, max int64) ([]byte, int, string, error) {
	if c.UserAgent != "" {
		req.Header.Set("User-Agent", c.UserAgent)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, 0, "", err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, max+1))
	if err != nil {
		return nil, res.StatusCode, res.Header.Get("Content-Type"), err
	}
	if int64(len(data)) > max {
		return nil, res.StatusCode, res.Header.Get("Content-Type"), fmt.Errorf("%s: answer larger than %d bytes", req.URL, max)
	}
	return data, res.StatusCode, res.Header.Get("Content-Type"), nil
}

// StatusError is an answer outside 2xx.
type StatusError struct {
	URL    string
	Status int
}

func (e *StatusError) Error() string { return fmt.Sprintf("%s answered %d", e.URL, e.Status) }

// Permanent says whether trying again cannot help (a 4xx other than 408 and 429).
func (e *StatusError) Permanent() bool {
	return e.Status >= 400 && e.Status < 500 && e.Status != http.StatusRequestTimeout && e.Status != http.StatusTooManyRequests
}

// Get fetches raw with accept as the Accept header, at most max bytes, signing the request when the client has a
// signer.
func (c *Client) Get(ctx context.Context, raw, accept string, max int64) ([]byte, string, error) {
	if _, err := RemoteURL(raw); err != nil {
		return nil, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Accept", accept)
	if c.Signer != nil {
		if err := c.Signer.SignCavage(req, nil); err != nil {
			return nil, "", err
		}
	}
	data, status, contentType, err := c.do(req, max)
	if err != nil {
		return nil, "", err
	}
	if status/100 != 2 {
		return nil, "", &StatusError{URL: raw, Status: status}
	}
	return data, contentType, nil
}

// GetJSON fetches an ActivityPub document.
func (c *Client) GetJSON(ctx context.Context, raw string) (map[string]any, error) {
	data, _, err := c.Get(ctx, raw, `application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"`, MaxBody)
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("%s: %w", raw, err)
	}
	return m, nil
}

// Post delivers an activity to inbox, signed by signer.
func (c *Client) Post(ctx context.Context, inbox string, body []byte, signer httpsig.Signer) error {
	if _, err := RemoteURL(inbox); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, inbox, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", ActivityJSON)
	req.Header.Set("Accept", ActivityJSON)
	if err := signer.SignCavage(req, body); err != nil {
		return err
	}
	_, status, _, err := c.do(req, 64<<10)
	if err != nil {
		return err
	}
	if status/100 != 2 {
		return &StatusError{URL: inbox, Status: status}
	}
	return nil
}

// RemoteActor is what Paprika keeps of another server's actor.
type RemoteActor struct {
	ID           string
	Type         string
	Username     string
	Name         string
	Inbox        string
	SharedInbox  string
	Outbox       string
	KeyID        string
	PublicKeyPEM string
}

// DeliveryInbox is where to deliver to this actor: the shared inbox when it has one.
func (a RemoteActor) DeliveryInbox() string {
	if a.SharedInbox != "" {
		return a.SharedInbox
	}
	return a.Inbox
}

// ParseActor reads an actor document fetched from want. The id must be want and every URL must be on its host.
func ParseActor(m map[string]any, want string) (RemoteActor, error) {
	a := RemoteActor{
		ID: Str(m, "id"), Type: Str(m, "type"), Username: Str(m, "preferredUsername"), Name: Str(m, "name"),
		Inbox: Str(m, "inbox"), Outbox: Str(m, "outbox"),
	}
	if ep, ok := m["endpoints"].(map[string]any); ok {
		a.SharedInbox = Str(ep, "sharedInbox")
	}
	if k, ok := m["publicKey"].(map[string]any); ok {
		a.KeyID, a.PublicKeyPEM = Str(k, "id"), Str(k, "publicKeyPem")
		if owner := Str(k, "owner"); owner != "" && owner != a.ID {
			return a, fmt.Errorf("%s: key owner %q is another actor", want, owner)
		}
	}
	if a.ID == "" || a.ID != want {
		return a, fmt.Errorf("%s: the document is %q", want, a.ID)
	}
	if a.Inbox == "" {
		return a, fmt.Errorf("%s: actor without an inbox", want)
	}
	for _, u := range []string{a.Inbox, a.SharedInbox, a.Outbox, a.KeyID} {
		if u == "" {
			continue
		}
		if _, err := RemoteURL(u); err != nil || !SameHost(u, a.ID) {
			return a, fmt.Errorf("%s: %q is not on the actor's host", want, u)
		}
	}
	return a, nil
}

// FetchActor fetches and checks the actor at uri.
func (c *Client) FetchActor(ctx context.Context, uri string) (RemoteActor, error) {
	m, err := c.GetJSON(ctx, uri)
	if err != nil {
		return RemoteActor{}, err
	}
	return ParseActor(m, uri)
}

// WebFinger finds the actor URI of acct (handle@host, with or without a leading @).
func (c *Client) WebFinger(ctx context.Context, acct string) (string, error) {
	acct = strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(acct), "acct:"), "@")
	user, host, ok := strings.Cut(acct, "@")
	if !ok || user == "" || host == "" || strings.ContainsAny(host, "/?#@") {
		return "", fmt.Errorf("%q is not handle@host", acct)
	}
	q := url.Values{"resource": {"acct:" + user + "@" + host}}
	raw := (&url.URL{Scheme: "https", Host: host, Path: "/.well-known/webfinger", RawQuery: q.Encode()}).String()
	data, _, err := c.Get(ctx, raw, jrdJSON+", application/json", 64<<10)
	if err != nil {
		return "", err
	}
	var jrd struct {
		Links []struct{ Rel, Type, Href string } `json:"links"`
	}
	if err := json.Unmarshal(data, &jrd); err != nil {
		return "", err
	}
	for _, l := range jrd.Links {
		if l.Rel == "self" && (l.Type == ActivityJSON || strings.HasPrefix(l.Type, "application/ld+json")) {
			if _, err := RemoteURL(l.Href); err != nil {
				return "", err
			}
			return l.Href, nil
		}
	}
	return "", fmt.Errorf("%s has no ActivityPub actor", acct)
}

// Software reads the NodeInfo software name of the server at host ("paprika", "mastodon", …).
func (c *Client) Software(ctx context.Context, host string) (string, error) {
	raw := (&url.URL{Scheme: "https", Host: host, Path: "/.well-known/nodeinfo"}).String()
	data, _, err := c.Get(ctx, raw, "application/json", 64<<10)
	if err != nil {
		return "", err
	}
	var links struct {
		Links []struct{ Rel, Href string } `json:"links"`
	}
	if err := json.Unmarshal(data, &links); err != nil {
		return "", err
	}
	for _, l := range links.Links {
		if strings.Contains(l.Rel, nodeInfoSchemaPrefix) && SameHost(l.Href, raw) {
			data, _, err := c.Get(ctx, l.Href, "application/json", 64<<10)
			if err != nil {
				return "", err
			}
			var ni struct {
				Software struct{ Name string } `json:"software"`
			}
			if err := json.Unmarshal(data, &ni); err != nil {
				return "", err
			}
			return strings.ToLower(ni.Software.Name), nil
		}
	}
	return "", fmt.Errorf("%s has no NodeInfo", host)
}

// nodeInfoSchemaPrefix is how every NodeInfo schema relation starts, whatever its version.
const nodeInfoSchemaPrefix = "nodeinfo.diaspora.software/ns/schema/"

// Str reads a string field, or the id of an embedded object.
func Str(m map[string]any, key string) string {
	switch v := m[key].(type) {
	case string:
		return v
	case map[string]any:
		if id, ok := v["id"].(string); ok {
			return id
		}
	}
	return ""
}
