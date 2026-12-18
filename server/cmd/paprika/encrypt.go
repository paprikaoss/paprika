package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/team"
)

func (r *serverRun) currentVault() server.Vault {
	r.keyMu.Lock()
	defer r.keyMu.Unlock()
	return r.vault
}

func (r *serverRun) stopForEncryption() {
	if r.teamSvc != nil {
		r.teamSvc.Close()
		r.teamSvc, r.teamHTTP = nil, nil
	}
	r.keyMu.Lock()
	store := r.store
	r.store = nil
	r.keyMu.Unlock()
	if store != nil {
		store.Close()
	}
}

func (r *serverRun) restartTeam(o serveOptions, store *server.Store) server.TeamRoutes {
	if !o.Team || r.teamKeys == nil {
		return nil
	}
	r.keyMu.Lock()
	r.teamOpts.Name = resolveTeamName(store, r.teamOpts.Name, true)
	r.teamOpts.Keys = r.teamKeys.source()
	opts := r.teamOpts
	r.teamSvc = team.NewDeferred(store, opts, logf)
	r.teamHTTP = r.teamSvc
	svc := r.teamSvc
	r.keyMu.Unlock()
	if v := r.currentVault(); v != nil {
		r.teamKeys.begin(svc, v)
	}
	return svc
}

func (r *serverRun) encryptLive(ctx context.Context, o serveOptions, dbPath string, key []byte) (*server.Store, server.TeamRoutes, string, error) {
	r.stopForEncryption()
	plain, err := server.EncryptDatabase(ctx, dbPath, key, time.Now())
	if err != nil {
		store, oerr := r.openStore(nil)
		if oerr != nil {
			return nil, nil, "", errors.Join(err, fmt.Errorf("reabrindo o banco em texto claro: %w", oerr))
		}
		return store, r.restartTeam(o, store), "", err
	}
	store, err := r.openStore(key)
	if err != nil {
		return nil, nil, plain, fmt.Errorf("abrindo o banco cifrado: %w", err)
	}
	if r.teamKeys != nil {
		r.teamKeys.mu.Lock()
		r.teamKeys.encrypt = true
		r.teamKeys.mu.Unlock()
	}
	routes := r.restartTeam(o, store)
	if o.Team {
		r.dropPlainTeamKeys(teamDirFor(o, dbPath))
	}
	return store, routes, plain, nil
}

func (r *serverRun) dropPlainTeamKeys(dir string) {
	v := r.currentVault()
	if v == nil || v.Key(memberKey) == nil {
		return
	}
	for _, name := range []string{"key", "key.next"} {
		p := filepath.Join(dir, name)
		if err := os.Remove(p); err == nil {
			logf("time: " + p + " apagado; a chave do membro fica só no chaveiro")
		}
	}
}
