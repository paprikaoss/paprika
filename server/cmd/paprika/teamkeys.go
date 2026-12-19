package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/team"
)

const (
	memberKey     = "iroh"
	memberNextKey = "iroh.next"
	teamDataKey   = "team.data"
	keyBytes      = 32
)

type teamKeys struct {
	mu      sync.Mutex
	vault   server.Vault
	dir     string
	log     func(string)
	encrypt bool
}

func readKeyFile(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if len(data) != keyBytes {
		return nil, fmt.Errorf("%s must hold %d bytes", path, keyBytes)
	}
	return data, nil
}

func (k *teamKeys) current() (server.Vault, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.vault == nil {
		return nil, server.ErrLocked
	}
	return k.vault, nil
}

func (k *teamKeys) detach() {
	k.mu.Lock()
	k.vault = nil
	k.mu.Unlock()
}

func (k *teamKeys) attach(v server.Vault) error {
	k.mu.Lock()
	k.vault = v
	k.mu.Unlock()
	if v.Key(memberKey) != nil {
		return nil
	}
	set := map[string][]byte{}
	key, err := readKeyFile(filepath.Join(k.dir, "key"))
	if err != nil {
		return err
	}
	if key != nil {
		next, err := readKeyFile(filepath.Join(k.dir, "key.next"))
		if err != nil {
			return err
		}
		if next != nil {
			set[memberNextKey] = next
		}
		k.log("time: chave do membro copiada de " + filepath.Join(k.dir, "key") + " para o chaveiro (o arquivo continua até a migração do PAP-A-187)")
	} else {
		key = make([]byte, keyBytes)
		if _, err := rand.Read(key); err != nil {
			return err
		}
		k.log("time: chave do membro criada no chaveiro, sem arquivo em disco")
	}
	set[memberKey] = key
	return v.SetKeys(set)
}

func (k *teamKeys) load() (key, next []byte, err error) {
	v, err := k.current()
	if err != nil {
		return nil, nil, err
	}
	key, next = v.Key(memberKey), v.Key(memberNextKey)
	if key == nil {
		return nil, nil, errors.New("no member key in the keystore")
	}
	if next == nil {
		file, err := readKeyFile(filepath.Join(k.dir, "key"))
		if err != nil {
			return nil, nil, err
		}
		if file != nil && !bytes.Equal(file, key) {
			next = file
		}
	}
	return key, next, nil
}

func (k *teamKeys) rotated(next []byte) error {
	v, err := k.current()
	if err != nil {
		return err
	}
	return v.SetKeys(map[string][]byte{memberNextKey: next})
}

func (k *teamKeys) adopted(ok bool) error {
	v, err := k.current()
	if err != nil {
		return err
	}
	if !ok {
		return v.SetKeys(nil, memberNextKey)
	}
	_, next, err := k.load()
	if err != nil || next == nil {
		return err
	}
	return v.SetKeys(map[string][]byte{memberKey: next}, memberNextKey)
}

func (k *teamKeys) data() ([]byte, error) {
	v, err := k.current()
	if err != nil {
		return nil, err
	}
	if key := v.Key(teamDataKey); key != nil {
		return key, nil
	}
	key := make([]byte, keyBytes)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	if err := v.SetKeys(map[string][]byte{teamDataKey: key}); err != nil {
		return nil, err
	}
	k.log("time: chave dos dados do time criada no chaveiro; a pasta do time passa a ser cifrada")
	return key, nil
}

func (k *teamKeys) source() *team.KeySource {
	src := &team.KeySource{Load: k.load, Rotated: k.rotated, Adopted: k.adopted}
	if k.encrypt {
		src.Data = k.data
	}
	return src
}

func (k *teamKeys) beginErr(ctx context.Context, svc *team.Service, v server.Vault) error {
	if err := k.attach(v); err != nil {
		return fmt.Errorf("preparando a chave do membro: %w", err)
	}
	svc.SetAgentScope(v.AgentScope)
	if err := svc.Begin(ctx); err != nil {
		return err
	}
	k.log(fmt.Sprintf("time: chave %s · dados em %s", svc.Sidecar().ID, k.dir))
	return nil
}

func (k *teamKeys) begin(svc *team.Service, v server.Vault) {
	if err := k.beginErr(context.Background(), svc, v); err != nil {
		k.log("time: o sidecar não subiu depois de destravar: " + err.Error())
	}
}
