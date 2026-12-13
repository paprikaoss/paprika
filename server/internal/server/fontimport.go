package server

import (
	"encoding/base64"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/fonts"
)

var reFontSlugInvalid = regexp.MustCompile(`[^A-Za-z0-9_.-]+`)

func readFontSource(src string) (raw []byte, base string, fileName string, err error) {
	trimmed := strings.TrimSpace(src)
	if trimmed == "" {
		return nil, "", "", errors.New("src is required")
	}
	if strings.HasPrefix(strings.ToLower(trimmed), "data:") {
		rawHeader, rawPayload, ok := strings.Cut(trimmed, ",")
		if !ok {
			return nil, "", "", errors.New("invalid font data URL: missing comma")
		}
		header := strings.ToLower(rawHeader)
		if !strings.Contains(header, ";base64") {
			return nil, "", "", errors.New("font data URL must be base64-encoded")
		}
		payload := strings.TrimSpace(rawPayload)
		if int64(base64.StdEncoding.DecodedLen(len(payload))) > fonts.MaxAssetBytes+16 {
			return nil, "", "", fontTooLarge(int64(base64.StdEncoding.DecodedLen(len(payload))))
		}
		data, err := base64.StdEncoding.DecodeString(payload)
		if err != nil {
			return nil, "", "", fmt.Errorf("invalid base64 in font data URL: %w", err)
		}
		if int64(len(data)) > fonts.MaxAssetBytes {
			return nil, "", "", fontTooLarge(int64(len(data)))
		}
		return data, "", "", nil
	}
	data, stem, err := readImportFile(trimmed, fonts.MaxAssetBytes, fontTooLarge)
	if err != nil {
		return nil, "", "", err
	}
	return data, stem, filepath.Base(trimmed), nil
}

func fontTooLarge(n int64) error {
	return fmt.Errorf("font is too large (%d bytes, limit %d bytes)", n, fonts.MaxAssetBytes)
}

func fontAssetSlug(family string, weight int, italic bool) string {
	clean := strings.ToLower(strings.TrimSpace(family))
	clean = reFontSlugInvalid.ReplaceAllString(clean, "-")
	clean = strings.Trim(clean, "-.")
	if clean == "" {
		clean = "font"
	}
	suffix := "-" + strconv.Itoa(weight)
	if italic {
		suffix += "-italic"
	}
	maxPrefix := 100 - len(suffix)
	if len(clean) > maxPrefix {
		clean = strings.TrimRight(clean[:maxPrefix], "-.")
		if clean == "" {
			clean = "font"
		}
	}
	return clean + suffix
}

func sanitizeFontFileName(raw, fallbackName, format string) string {
	name := filepath.Base(strings.TrimSpace(raw))
	name = strings.ReplaceAll(name, "\x00", "")
	if name == "" || name == "." || name == "/" || name == ".." {
		name = fallbackName + "." + format
	}
	if len(name) > 160 {
		name = name[:160]
	}
	return name
}
