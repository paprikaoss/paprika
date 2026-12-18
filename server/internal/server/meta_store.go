package server

import (
	"database/sql"
	"encoding/json"
	"errors"
)

// MetaStore isolates key-value configuration persistence from SQLite queries.
type MetaStore interface {
	Get(key string) (string, bool, error)
	Set(key, value string) error
	Delete(key string) error
}

type sqliteMetaStore struct {
	db *sql.DB
}

func newSQLiteMetaStore(db *sql.DB) MetaStore {
	return sqliteMetaStore{db: db}
}

func (s sqliteMetaStore) Get(key string) (string, bool, error) {
	if s.db == nil {
		return "", false, nil
	}
	var v string
	err := s.db.QueryRow(`SELECT value FROM meta WHERE key = ?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return v, true, nil
}

func (s sqliteMetaStore) Set(key, value string) error {
	if s.db == nil {
		return nil
	}
	_, err := s.db.Exec(`INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}

func (s sqliteMetaStore) Delete(key string) error {
	if s.db == nil {
		return nil
	}
	_, err := s.db.Exec(`DELETE FROM meta WHERE key = ?`, key)
	return err
}

func readMetaValue(db *sql.DB, key string) (string, error) {
	v, _, err := newSQLiteMetaStore(db).Get(key)
	return v, err
}

func writeMetaValue(db *sql.DB, key, value string) error {
	store := newSQLiteMetaStore(db)
	if value == "" {
		return store.Delete(key)
	}
	return store.Set(key, value)
}

func readMetaJSON[T any](store MetaStore, key string) (T, bool, error) {
	var zero T
	raw, ok, err := store.Get(key)
	if err != nil || !ok {
		return zero, false, err
	}
	var value T
	if err := json.Unmarshal([]byte(raw), &value); err != nil {
		return zero, false, err
	}
	return value, true, nil
}

func writeMetaJSON(store MetaStore, key string, value any) error {
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return store.Set(key, string(raw))
}
