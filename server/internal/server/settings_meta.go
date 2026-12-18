package server

import (
	"database/sql"
	"errors"
	"fmt"
	"net"
	"os"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/federation/ap"
)

const (
	webFontsKey            = "web_fonts"
	federationPublicURLKey = "federation.public_url"
	federationListenKey    = "federation.listen_addr"
	exploreBootstrapKey    = "explore.bootstrap"

	DefaultFederationListenAddr       = "127.0.0.1:4778"
	DefaultDockerFederationListenAddr = "0.0.0.0:4778"
)

type FederationConfig struct {
	PublicURL  string `json:"publicUrl"`
	ListenAddr string `json:"listenAddr"`
}

func AllowNonLoopbackFederationListen() bool {
	return os.Getenv("PAPRIKA_INSTALL") == "docker" || os.Getenv("PAPRIKA_BIND_INTERNAL") == "1"
}

func DefaultFederationListen() string {
	if AllowNonLoopbackFederationListen() {
		return DefaultDockerFederationListenAddr
	}
	return DefaultFederationListenAddr
}

func readMetaValue(db *sql.DB, key string) (string, error) {
	if db == nil {
		return "", nil
	}
	var v string
	err := db.QueryRow(`SELECT value FROM meta WHERE key = ?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

func writeMetaValue(db *sql.DB, key, value string) error {
	if value == "" {
		_, err := db.Exec(`DELETE FROM meta WHERE key = ?`, key)
		return err
	}
	_, err := db.Exec(`INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}

func WebFontsEnabled(db *sql.DB) bool {
	v, err := readMetaValue(db, webFontsKey)
	if err != nil {
		return true
	}
	return strings.ToLower(strings.TrimSpace(v)) != "off"
}

func SetWebFontsEnabled(db *sql.DB, on bool) error {
	v := "off"
	if on {
		v = "on"
	}
	return writeMetaValue(db, webFontsKey, v)
}

func ReadFederationConfig(db *sql.DB) (FederationConfig, error) {
	pub, err := readMetaValue(db, federationPublicURLKey)
	if err != nil {
		return FederationConfig{}, err
	}
	listen, err := readMetaValue(db, federationListenKey)
	if err != nil {
		return FederationConfig{}, err
	}
	return FederationConfig{
		PublicURL:  strings.TrimSpace(pub),
		ListenAddr: strings.TrimSpace(listen),
	}, nil
}

func ValidateFederationConfig(cfg FederationConfig, allowNonLoopback bool) (FederationConfig, error) {
	cfg.PublicURL = strings.TrimSpace(cfg.PublicURL)
	cfg.ListenAddr = strings.TrimSpace(cfg.ListenAddr)
	if cfg.PublicURL != "" {
		u, err := ap.ParseBase(cfg.PublicURL)
		if err != nil {
			return FederationConfig{}, err
		}
		cfg.PublicURL = u.String()
	}
	if cfg.ListenAddr != "" {
		host, port, err := net.SplitHostPort(cfg.ListenAddr)
		if err != nil || host == "" || port == "" {
			return FederationConfig{}, fmt.Errorf("invalid listen address %q (use host:port, e.g. 127.0.0.1:4778)", cfg.ListenAddr)
		}
		if !allowNonLoopback && !isLoopbackListenHost(host) {
			return FederationConfig{}, fmt.Errorf("listen address %q must be loopback (put a TLS reverse proxy in front)", cfg.ListenAddr)
		}
	}
	return cfg, nil
}

func SaveFederationConfig(db *sql.DB, cfg FederationConfig, allowNonLoopback bool) (FederationConfig, error) {
	clean, err := ValidateFederationConfig(cfg, allowNonLoopback)
	if err != nil {
		return FederationConfig{}, err
	}
	if err := writeMetaValue(db, federationPublicURLKey, clean.PublicURL); err != nil {
		return FederationConfig{}, err
	}
	if err := writeMetaValue(db, federationListenKey, clean.ListenAddr); err != nil {
		return FederationConfig{}, err
	}
	return clean, nil
}

func ReadExploreBootstrap(db *sql.DB) (string, error) {
	v, err := readMetaValue(db, exploreBootstrapKey)
	return strings.TrimSpace(v), err
}

func SaveExploreBootstrap(db *sql.DB, raw string) (string, error) {
	clean := strings.TrimSpace(raw)
	if len(clean) > 4096 {
		return "", errors.New("bootstrap list is too long (max 4096 characters)")
	}
	if err := writeMetaValue(db, exploreBootstrapKey, clean); err != nil {
		return "", err
	}
	return clean, nil
}

func isLoopbackListenHost(host string) bool {
	h := strings.Trim(strings.ToLower(strings.TrimSpace(host)), "[]")
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}
