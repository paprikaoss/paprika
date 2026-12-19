package main

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/server"
)

const (
	desktopPrefix  = "paprika-desktop/1 "
	desktopTimeout = 60 * time.Second
	vaultKeyLen    = 32
)

var desktopKinds = map[string]string{"macos": "macos", "windows": "windows", "secret-service": "secret-service", "none": "", "": ""}

type desktopHello struct {
	Window   string `json:"window"`
	Keychain string `json:"keychain"`
	Key      string `json:"key"`
}

func readDesktopHello(r *bufio.Reader, out io.Writer) (*server.DesktopOptions, *shellKeychain, error) {
	line, err := r.ReadBytes('\n')
	defer clear(line)
	if err != nil {
		return nil, nil, fmt.Errorf("--desktop-stdin: a primeira linha do stdin deve ter os dados do app desktop: %w", err)
	}
	var hello desktopHello
	if err := json.Unmarshal(line, &hello); err != nil {
		return nil, nil, errors.New("--desktop-stdin: a primeira linha do stdin não é um JSON válido")
	}
	kind, ok := desktopKinds[hello.Keychain]
	if !ok {
		return nil, nil, fmt.Errorf("--desktop-stdin: chaveiro desconhecido %q", hello.Keychain)
	}
	if len(hello.Window) < 32 {
		return nil, nil, errors.New("--desktop-stdin: o segredo da janela é curto demais")
	}
	var key []byte
	if hello.Key != "" {
		key, err = base64.RawURLEncoding.DecodeString(hello.Key)
		if err != nil || len(key) != vaultKeyLen {
			clear(key)
			key = nil
		}
		if key == nil {
			key = make([]byte, vaultKeyLen)
		}
	}
	kc := &shellKeychain{out: out, waiting: map[int]chan string{}, timeout: desktopTimeout}
	return &server.DesktopOptions{Window: hello.Window, Kind: kind, Keychain: kc, Key: key}, kc, nil
}

type shellKeychain struct {
	out     io.Writer
	mu      sync.Mutex
	next    int
	waiting map[int]chan string
	timeout time.Duration
}

func (k *shellKeychain) Remember(key []byte) error { return k.ask("remember", key) }

func (k *shellKeychain) Forget() error { return k.ask("forget", nil) }

func (k *shellKeychain) ask(op string, key []byte) error {
	k.mu.Lock()
	k.next++
	id := k.next
	reply := make(chan string, 1)
	k.waiting[id] = reply
	encoded := ""
	if key != nil {
		encoded = base64.RawURLEncoding.EncodeToString(key)
	}
	line, _ := json.Marshal(struct {
		ID  int    `json:"id"`
		Op  string `json:"op"`
		Key string `json:"key,omitempty"`
	}{id, op, encoded})
	_, err := fmt.Fprintf(k.out, "%s%s\n", desktopPrefix, line)
	clear(line)
	k.mu.Unlock()
	if err != nil {
		k.drop(id)
		return fmt.Errorf("could not reach the desktop app: %w", err)
	}
	select {
	case msg := <-reply:
		if msg != "" {
			return errors.New(msg)
		}
		return nil
	case <-time.After(k.timeout):
		k.drop(id)
		return errors.New("the desktop app did not answer")
	}
}

func (k *shellKeychain) drop(id int) {
	k.mu.Lock()
	delete(k.waiting, id)
	k.mu.Unlock()
}

func (k *shellKeychain) replies(r io.Reader, done func()) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		var in struct {
			ID    int    `json:"id"`
			Error string `json:"error"`
		}
		if json.Unmarshal(sc.Bytes(), &in) != nil {
			continue
		}
		k.mu.Lock()
		reply := k.waiting[in.ID]
		delete(k.waiting, in.ID)
		k.mu.Unlock()
		if reply != nil {
			reply <- strings.TrimSpace(in.Error)
		}
	}
	done()
}
