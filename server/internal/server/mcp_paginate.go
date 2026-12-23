package server

import (
	"fmt"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

func cursorField() z.Field {
	return z.Field{Name: "cursor", Schema: z.Optional(z.String().Max(2048))}
}

// decodePageOffset decodes an integer offset pagination cursor for domain tools.
// Returns (0, nil) when raw is empty.
func decodePageOffset(raw, queryHash string) (int, error) {
	if strings.TrimSpace(raw) == "" {
		return 0, nil
	}
	v, ok, err := DecodeIntCursor(raw, queryHash)
	if err != nil {
		return 0, err
	}
	if !ok {
		return 0, nil
	}
	if v < 0 {
		return 0, InvalidCursorError("cursor offset must be non-negative")
	}
	return int(v), nil
}

// paginateSlice slices items starting from the cursor offset up to limit items,
// returning the page and an opaque nextCursor (empty if no more items remain).
func paginateSlice[T any](items []T, cursorRaw, queryHash string, limit int) ([]T, string, error) {
	offset, err := decodePageOffset(cursorRaw, queryHash)
	if err != nil {
		return nil, "", err
	}
	if offset > len(items) {
		return nil, "", InvalidCursorError(fmt.Sprintf("cursor offset %d exceeds result count %d", offset, len(items)))
	}
	if limit <= 0 || offset+limit >= len(items) {
		return items[offset:], "", nil
	}
	next := EncodeIntCursor(queryHash, int64(offset+limit))
	return items[offset : offset+limit], next, nil
}

// setNextCursor sets nextCursor on out when non-empty.
func setNextCursor(out *jsonv.Object, next string) {
	if next != "" {
		out.Set("nextCursor", next)
	}
}
