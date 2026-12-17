package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/totp"
)

var cliNow = time.Now

func cliHTTPClient() *http.Client {
	return &http.Client{
		Timeout: 30 * time.Second,
		Transport: &http.Transport{
			DialContext: (&net.Dialer{Timeout: 500 * time.Millisecond}).DialContext,
		},
	}
}

func serveInfoPath(dbPath string) string  { return dbPath + server.ServeInfoSuffix }
func cliSessionPath(dbPath string) string { return dbPath + server.CLISessionSuffix }

func writePrivateFileAtomic(dst, content string) error {
	dir := filepath.Dir(dst)
	tmp, err := os.CreateTemp(dir, ".paprika-tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if runtime.GOOS != "windows" {
		if err := tmp.Chmod(0o600); err != nil {
			_ = tmp.Close()
			return err
		}
	}
	if _, err := io.WriteString(tmp, content); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, dst); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func writeServeInfo(dbPath string, port int) {
	if dbPath == "" || port <= 0 || port > 65535 {
		return
	}
	_ = writePrivateFileAtomic(serveInfoPath(dbPath), fmt.Sprintf("127.0.0.1:%d\n", port))
}

func removeServeInfo(dbPath string) {
	if dbPath == "" {
		return
	}
	_ = os.Remove(serveInfoPath(dbPath))
}

func readServeInfo(dbPath string) (string, bool) {
	p := serveInfoPath(dbPath)
	fi, err := os.Lstat(p)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > 64 {
		return "", false
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return "", false
	}
	addr := strings.TrimSpace(string(raw))
	host, portStr, err := net.SplitHostPort(addr)
	if err != nil || host != "127.0.0.1" {
		return "", false
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port <= 0 || port > 65535 {
		return "", false
	}
	return "http://127.0.0.1:" + strconv.Itoa(port), true
}

func cliServerBase(dbPath string, explicitPort int) string {
	if explicitPort > 0 {
		return "http://127.0.0.1:" + strconv.Itoa(explicitPort)
	}
	if base, ok := readServeInfo(dbPath); ok {
		return base
	}
	if v := strings.TrimSpace(os.Getenv("PAPRIKA_PORT")); v != "" {
		if port, err := strconv.Atoi(v); err == nil && port > 0 && port <= 65535 {
			return "http://127.0.0.1:" + strconv.Itoa(port)
		}
	}
	return "http://127.0.0.1:4777"
}

func readCLISession(dbPath string) (string, bool) {
	p := cliSessionPath(dbPath)
	fi, err := os.Lstat(p)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() > 256 {
		return "", false
	}
	if runtime.GOOS != "windows" && fi.Mode().Perm()&0o077 != 0 {
		_ = os.Remove(p)
		return "", false
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return "", false
	}
	token := strings.TrimSpace(string(raw))
	if token == "" {
		return "", false
	}
	return token, true
}

func writeCLISession(dbPath, token string) error {
	if dbPath == "" || token == "" {
		return nil
	}
	return writePrivateFileAtomic(cliSessionPath(dbPath), token+"\n")
}

func removeCLISession(dbPath string) {
	if dbPath == "" {
		return
	}
	_ = os.Remove(cliSessionPath(dbPath))
}

func verifyLocalTOTP(ks *keystore.Keystore, stdin io.Reader, br **bufio.Reader, stderr io.Writer) error {
	secret := ks.Key(server.TOTPKey)
	if len(secret) == 0 {
		return nil
	}
	defer clear(secret)
	code, err := readPromptLine(stdin, br, stderr, "Código de dois fatores (6 dígitos): ", false)
	if err != nil {
		return err
	}
	code = strings.TrimSpace(code)
	if code == "" {
		return errors.New("nenhum código de dois fatores informado no stdin")
	}
	if _, ok := totp.Verify(secret, code, cliNow(), 0); !ok {
		return errors.New("código de dois fatores incorreto")
	}
	return nil
}

type cliKeysResponse struct {
	Token     string            `json:"token"`
	Keys      map[string]string `json:"keys"`
	Error     string            `json:"error"`
	TwoFactor bool              `json:"twoFactor"`
}

func decodeCLIKeys(encoded map[string]string) (map[string][]byte, error) {
	out := make(map[string][]byte, len(encoded))
	for k, v := range encoded {
		raw, err := base64.StdEncoding.DecodeString(v)
		if err != nil {
			clearKeyMap(out)
			return nil, fmt.Errorf("chave %q inválida na resposta do servidor: %w", k, err)
		}
		out[k] = raw
	}
	return out, nil
}

func clearKeyMap(m map[string][]byte) {
	for k, v := range m {
		clear(v)
		delete(m, k)
	}
}

func postCLISession(client *http.Client, base, keysPath, password, totpCode string, want []string) (int, cliKeysResponse, error) {
	var body cliKeysResponse
	payload, err := json.Marshal(struct { //nolint:gosec // CLI sends the user-entered password JSON body to the local server over loopback
		KeysPath string   `json:"keysPath"`
		Password string   `json:"password"`
		TOTP     string   `json:"totp,omitempty"`
		Want     []string `json:"want,omitempty"`
	}{
		KeysPath: keysPath,
		Password: password,
		TOTP:     totpCode,
		Want:     want,
	})
	if err != nil {
		return 0, body, err
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, base+server.CLISessionPath, bytes.NewReader(payload))
	if err != nil {
		return 0, body, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return 0, body, err
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	_ = json.Unmarshal(data, &body)
	return res.StatusCode, body, nil
}

func postCLIKeys(client *http.Client, base, token, keysPath string, want []string) (int, cliKeysResponse, error) {
	var body cliKeysResponse
	payload, err := json.Marshal(struct {
		KeysPath string   `json:"keysPath"`
		Want     []string `json:"want,omitempty"`
	}{
		KeysPath: keysPath,
		Want:     want,
	})
	if err != nil {
		return 0, body, err
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, base+server.CLIKeysPath, bytes.NewReader(payload))
	if err != nil {
		return 0, body, err
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := client.Do(req)
	if err != nil {
		return 0, body, err
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	_ = json.Unmarshal(data, &body)
	return res.StatusCode, body, nil
}

func extractFromKeystore(ks *keystore.Keystore, want []string) map[string][]byte {
	out := make(map[string][]byte, len(want))
	for _, name := range want {
		if raw := ks.Key(name); len(raw) > 0 {
			out[name] = raw
		}
	}
	return out
}

// openVaultKeys obtains allowlisted operational keys for a database with login.
// If the local server is running and unlocked with an active CLI session for this
// unlock cycle, it reuses that session without prompting. Otherwise it prompts for
// the password (plus a 2FA code when TOTP is enabled), establishes a CLI session
// on the running unlocked server for subsequent commands, or unlocks <db>.keys
// locally when the server is locked or stopped (PAP-A-224).
func openVaultKeys(dbPath string, want []string, header string, stdin io.Reader, stderr io.Writer) (map[string][]byte, error) {
	keysPath := server.CanonicalKeysPath(dbPath + ".keys")
	client := cliHTTPClient()
	base := cliServerBase(dbPath, 0)

	token, hasToken := readCLISession(dbPath)
	serverUnlocked := false
	if status, body, err := postCLIKeys(client, base, token, keysPath, want); err == nil {
		switch status {
		case http.StatusOK:
			return decodeCLIKeys(body.Keys)
		case http.StatusUnauthorized:
			if hasToken {
				removeCLISession(dbPath)
			}
			serverUnlocked = true
		case http.StatusLocked:
			if hasToken {
				removeCLISession(dbPath)
			}
		}
	}

	sealed, err := keystore.Load(keysPath)
	if err != nil {
		return nil, fmt.Errorf("o chaveiro %s não abriu: %w", keysPath, err)
	}
	if header != "" {
		fmt.Fprintln(stderr, header)
	}
	var br *bufio.Reader
	secret, err := readPromptLine(stdin, &br, stderr, "Senha ou código de recuperação: ", true)
	if err != nil {
		return nil, err
	}
	if secret == "" {
		return nil, errors.New("nenhuma senha ou código de recuperação no stdin")
	}

	// Recovery codes unlock offline without 2FA and do not establish a reusable CLI session.
	if len(keystore.NormalizeCode(secret)) == 20 {
		if ks, _, err := sealed.UnlockCode(secret); err == nil {
			defer ks.Wipe()
			return extractFromKeystore(ks, want), nil
		}
	}

	if serverUnlocked {
		status, body, reqErr := postCLISession(client, base, keysPath, secret, "", want)
		if reqErr == nil {
			if status == http.StatusUnauthorized && body.TwoFactor {
				code, readErr := readPromptLine(stdin, &br, stderr, "Código de dois fatores (6 dígitos): ", false)
				if readErr != nil {
					return nil, readErr
				}
				code = strings.TrimSpace(code)
				if code == "" {
					return nil, errors.New("nenhum código de dois fatores informado no stdin")
				}
				status, body, reqErr = postCLISession(client, base, keysPath, secret, code, want)
			}
			if reqErr == nil {
				switch status {
				case http.StatusOK:
					if body.Token != "" {
						_ = writeCLISession(dbPath, body.Token)
					}
					return decodeCLIKeys(body.Keys)
				case http.StatusUnauthorized:
					if body.TwoFactor {
						return nil, errors.New("código de dois fatores incorreto")
					}
					return nil, errors.New("a senha não abre este chaveiro")
				case http.StatusTooManyRequests:
					if body.Error != "" {
						return nil, fmt.Errorf("muitas tentativas: %s", body.Error)
					}
					return nil, errors.New("muitas tentativas: aguarde antes de tentar de novo")
				case http.StatusConflict, http.StatusLocked, http.StatusNotFound, http.StatusMethodNotAllowed:
					// Server is serving a different DB, locked concurrently, or predates CLI sessions:
					// fall through to local unlock (which still enforces local TOTP when enabled).
				default:
					if body.Error != "" {
						return nil, fmt.Errorf("o servidor recusou a autenticação (%d): %s", status, body.Error)
					}
					return nil, fmt.Errorf("resposta inesperada do servidor: %d", status)
				}
			}
		}
	}

	ks, err := sealed.UnlockPassword(secret)
	if err != nil {
		return nil, fmt.Errorf("a senha ou o código não abre este chaveiro: %w", err)
	}
	defer ks.Wipe()
	if err := verifyLocalTOTP(ks, stdin, &br, stderr); err != nil {
		return nil, err
	}
	return extractFromKeystore(ks, want), nil
}
