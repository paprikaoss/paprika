package main

import (
	"strings"
	"testing"
)

func TestLoginLineFormatting(t *testing.T) {
	if got := loginLine("/tmp/missing.keys", false); strings.Contains(got, "experimental") || !strings.Contains(got, "primeira configuração") {
		t.Errorf("setup line: %q", got)
	}
	if got := loginLine("/tmp/any.keys", true); strings.Contains(got, "experimental") || !strings.Contains(got, "arquivo de chave") {
		t.Errorf("key-file line: %q", got)
	}
}
