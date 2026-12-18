package server

import (
	"testing"
)

type memMetaStore struct {
	data map[string]string
}

func newMemMetaStore() *memMetaStore {
	return &memMetaStore{data: map[string]string{}}
}

func (m *memMetaStore) Get(key string) (string, bool, error) {
	v, ok := m.data[key]
	return v, ok, nil
}

func (m *memMetaStore) Set(key, value string) error {
	m.data[key] = value
	return nil
}

func (m *memMetaStore) Delete(key string) error {
	delete(m.data, key)
	return nil
}

func TestMetaJSONRoundTripWithInMemoryStore(t *testing.T) {
	store := newMemMetaStore()
	if _, ok, err := readMetaJSON[consent](store, "k"); err != nil || ok {
		t.Fatalf("expected miss, got ok=%v err=%v", ok, err)
	}
	want := consent{By: "owner", At: 12345, Version: 2}
	if err := writeMetaJSON(store, "k", want); err != nil {
		t.Fatalf("writeMetaJSON: %v", err)
	}
	got, ok, err := readMetaJSON[consent](store, "k")
	if err != nil || !ok || got != want {
		t.Fatalf("readMetaJSON = (%+v, %v, %v), want (%+v, true, nil)", got, ok, err, want)
	}
	if err := store.Delete("k"); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, ok, err := readMetaJSON[consent](store, "k"); err != nil || ok {
		t.Fatalf("expected miss after delete, got ok=%v err=%v", ok, err)
	}
}
