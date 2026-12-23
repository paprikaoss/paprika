package zod_test

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
	z "github.com/paprikaoss/paprika/server/internal/zod"
)

func mustZodErr(t *testing.T, err error) *z.Error {
	t.Helper()
	if err == nil {
		t.Fatal("expected *zod.Error, got nil")
	}
	var ze *z.Error
	if !errors.As(err, &ze) {
		t.Fatalf("expected *zod.Error, got %T: %v", err, err)
	}
	if len(ze.Issues) == 0 {
		t.Fatal("zod.Error has 0 issues")
	}
	return ze
}

func TestErrorFormattingHelpers(t *testing.T) {
	t.Run("DotPath", func(t *testing.T) {
		tests := []struct {
			path []any
			sep  string
			want string
		}{
			{nil, ".", ""},
			{[]any{"a"}, ".", "a"},
			{[]any{"nodes", "r1", "stroke", "width"}, ".", "nodes.r1.stroke.width"},
			{[]any{"ops", 0, "props", "x"}, "/", "ops/0/props/x"},
		}
		for _, tc := range tests {
			if got := z.DotPath(tc.path, tc.sep); got != tc.want {
				t.Errorf("DotPath(%v, %q) = %q, want %q", tc.path, tc.sep, got, tc.want)
			}
		}
	})

	t.Run("Format and SDKFormat and Error JSON", func(t *testing.T) {
		schema := z.Object(
			z.Field{Name: "name", Schema: z.String().Min(2)},
			z.Field{Name: "items", Schema: z.Array(z.Object(
				z.Field{Name: "count", Schema: z.Int()},
			))},
		)
		in := jsonv.NewObject(
			"name", "a",
			"items", []any{
				jsonv.NewObject("count", 1.5),
			},
		)
		_, err := z.Parse(schema, in)
		ze := mustZodErr(t, err)

		wantFormat := "name: Too small: expected string to have >=2 characters; items.0.count: Invalid input: expected int, received number"
		if got := z.Format(ze); got != wantFormat {
			t.Errorf("Format() =\n  %q\nwant:\n  %q", got, wantFormat)
		}

		wantSDK := "Too small: expected string to have >=2 characters at name\nInvalid input: expected int, received number at items[0].count"
		if got := z.SDKFormat(ze); got != wantSDK {
			t.Errorf("SDKFormat() =\n  %q\nwant:\n  %q", got, wantSDK)
		}

		// Verify Error() produces valid JSON array with numeric path elements as float64.
		raw := ze.Error()
		parsed, perr := jsonv.Parse([]byte(raw))
		if perr != nil {
			t.Fatalf("ze.Error() is not valid JSON: %v\n%s", perr, raw)
		}
		arr, ok := parsed.([]any)
		if !ok || len(arr) != 2 {
			t.Fatalf("parsed Error() = %T len=%d, want []any len=2", parsed, len(arr))
		}
		second := arr[1].(*jsonv.Object)
		path := second.Arr("path")
		if len(path) != 3 || path[0] != "items" || path[1] != float64(0) || path[2] != "count" {
			t.Fatalf("second issue JSON path = %#v, want [items 0 count]", path)
		}
	})

	t.Run("root and leading-int paths", func(t *testing.T) {
		// Root error
		_, err := z.Parse(z.String(), 42.0)
		ze := mustZodErr(t, err)
		if got := z.Format(ze); got != "(root): Invalid input: expected string, received number" {
			t.Errorf("Format(root) = %q", got)
		}
		if got := z.SDKFormat(ze); got != "Invalid input: expected string, received number" {
			t.Errorf("SDKFormat(root) = %q", got)
		}

		// Leading int path (top-level array)
		_, err = z.Parse(z.Array(z.Array(z.Bool())), []any{[]any{"nope"}})
		ze = mustZodErr(t, err)
		if got := z.SDKFormat(ze); got != "Invalid input: expected boolean, received string at 0[0]" {
			t.Errorf("SDKFormat(leading int) = %q", got)
		}
	})
}

func TestStringSchema(t *testing.T) {
	t.Run("valid and constraints", func(t *testing.T) {
		s := z.String().Min(2).Max(4).
			Regex(`^[a-z]+$`, `/^[a-z]+$/`, "").
			Refine(func(v string) string {
				if v == "bad" {
					return "cannot be bad"
				}
				return ""
			})

		for _, okVal := range []string{"ab", "ok", "good"} {
			got, err := z.Parse(s, okVal)
			if err != nil {
				t.Errorf("Parse(%q) unexpected error: %v", okVal, err)
			}
			if got != okVal {
				t.Errorf("Parse(%q) = %v, want %q", okVal, got, okVal)
			}
		}

		// Multiple checks accumulate on the same string (too_small + regex default msg).
		_, err := z.Parse(s, "1")
		ze := mustZodErr(t, err)
		if len(ze.Issues) != 2 {
			t.Fatalf("got %d issues, want 2: %v", len(ze.Issues), ze.Issues)
		}
		if ze.Issues[0].Code != "too_small" || ze.Issues[0].Message != "Too small: expected string to have >=2 characters" {
			t.Errorf("issue[0] = %+v", ze.Issues[0])
		}
		if ze.Issues[1].Code != "invalid_format" || ze.Issues[1].Message != "Invalid string: must match pattern /^[a-z]+$/" {
			t.Errorf("issue[1] = %+v", ze.Issues[1])
		}

		// Too big
		_, err = z.Parse(s, "abcde")
		ze = mustZodErr(t, err)
		if ze.Issues[0].Code != "too_big" || ze.Issues[0].Message != "Too big: expected string to have <=4 characters" {
			t.Errorf("too_big issue = %+v", ze.Issues[0])
		}

		// Refine custom error
		_, err = z.Parse(s, "bad")
		ze = mustZodErr(t, err)
		if ze.Issues[0].Code != "custom" || ze.Issues[0].Message != "cannot be bad" {
			t.Errorf("refine issue = %+v", ze.Issues[0])
		}
	})

	t.Run("regex custom message", func(t *testing.T) {
		s := z.String().Regex(`^\$[a-z]+$`, `/^\$[a-z]+$/`, "must be a $token")
		_, err := z.Parse(s, "nope")
		ze := mustZodErr(t, err)
		if ze.Issues[0].Code != "invalid_format" || ze.Issues[0].Message != "must be a $token" {
			t.Errorf("issue = %+v", ze.Issues[0])
		}
		j := ze.Issues[0].JSON()
		if j.Str("format") != "regex" || j.Str("pattern") != `/^\$[a-z]+$/` {
			t.Errorf("issue JSON = %s", jsonv.Stringify(j, ""))
		}
	})

	t.Run("UTF-16 length semantics", func(t *testing.T) {
		// U+1F600 is 1 rune, 4 UTF-8 bytes, and 2 UTF-16 code units.
		emoji := "😀"
		if _, err := z.Parse(z.String().Min(2).Max(2), emoji); err != nil {
			t.Fatalf("expected emoji to have UTF-16 length 2: %v", err)
		}
		if _, err := z.Parse(z.String().Max(1), emoji); err == nil {
			t.Fatal("expected emoji to fail Max(1) under UTF-16 length")
		}
	})

	t.Run("wrong types and undefined", func(t *testing.T) {
		tests := []struct {
			name     string
			val      any
			wantRecv string
		}{
			{"null", nil, "null"},
			{"number", 123.0, "number"},
			{"boolean", true, "boolean"},
			{"array", []any{}, "array"},
			{"object", jsonv.NewObject(), "object"},
		}
		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				_, err := z.Parse(z.String(), tc.val)
				ze := mustZodErr(t, err)
				want := "Invalid input: expected string, received " + tc.wantRecv
				if ze.Issues[0].Code != "invalid_type" || ze.Issues[0].Message != want {
					t.Errorf("got %+v, want message %q", ze.Issues[0], want)
				}
			})
		}

		_, ok, err := z.ParseUndefined(z.String())
		if ok {
			t.Fatal("ParseUndefined should return ok=false on error")
		}
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected string, received undefined" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}
	})
}

func TestNumberAndIntSchema(t *testing.T) {
	const maxSafe = 9007199254740991.0

	t.Run("valid numbers and boundaries", func(t *testing.T) {
		s := z.Number().Min(-10).Max(10)
		for _, v := range []float64{-10, 0, 3.5, 10} {
			got, err := z.Parse(s, v)
			if err != nil || got != v {
				t.Errorf("Parse(%v) = (%v, %v)", v, got, err)
			}
		}

		for _, v := range []float64{-maxSafe, -1, 0, 42, maxSafe} {
			got, err := z.Parse(z.Int(), v)
			if err != nil || got != v {
				t.Errorf("Int().Parse(%v) = (%v, %v)", v, got, err)
			}
		}

		if got, err := z.Parse(z.Number().Positive(), 0.001); err != nil || got != 0.001 {
			t.Errorf("Positive().Parse(0.001) = (%v, %v)", got, err)
		}
	})

	t.Run("invalid types NaN Inf and Go int", func(t *testing.T) {
		tests := []struct {
			name     string
			val      any
			wantRecv string
		}{
			{"string", "1", "string"},
			{"null", nil, "null"},
			{"NaN", math.NaN(), "NaN"},
			{"+Inf", math.Inf(1), "Infinity"},
			{"-Inf", math.Inf(-1), "Infinity"},
			{"raw Go int", 42, "object"},
		}
		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				_, err := z.Parse(z.Number(), tc.val)
				ze := mustZodErr(t, err)
				want := "Invalid input: expected number, received " + tc.wantRecv
				if ze.Issues[0].Code != "invalid_type" || ze.Issues[0].Message != want {
					t.Errorf("got %+v, want %q", ze.Issues[0], want)
				}
			})
		}
	})

	t.Run("int checks", func(t *testing.T) {
		tests := []struct {
			name     string
			val      float64
			wantCode string
			wantMsg  string
		}{
			{"fractional", 1.5, "invalid_type", "Invalid input: expected int, received number"},
			{"above maxSafe", maxSafe + 1, "too_big", "Too big: expected int to be <=9007199254740991"},
			{"below -maxSafe", -maxSafe - 1, "too_small", "Too small: expected int to be >=-9007199254740991"},
		}
		for _, tc := range tests {
			t.Run(tc.name, func(t *testing.T) {
				_, err := z.Parse(z.Int(), tc.val)
				ze := mustZodErr(t, err)
				if ze.Issues[0].Code != tc.wantCode || ze.Issues[0].Message != tc.wantMsg {
					t.Errorf("got (%q, %q), want (%q, %q)", ze.Issues[0].Code, ze.Issues[0].Message, tc.wantCode, tc.wantMsg)
				}
			})
		}
	})

	t.Run("Min Max Positive and RangeMsg", func(t *testing.T) {
		_, err := z.Parse(z.Number().Min(5), 4.9)
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Too small: expected number to be >=5" || !ze.Issues[0].JSON().Bool("inclusive") {
			t.Errorf("Min(5) issue = %s", jsonv.Stringify(ze.Issues[0].JSON(), ""))
		}

		_, err = z.Parse(z.Number().Positive(), 0.0)
		ze = mustZodErr(t, err)
		if ze.Issues[0].Message != "Too small: expected number to be >0" || ze.Issues[0].JSON().Bool("inclusive") {
			t.Errorf("Positive() issue = %s", jsonv.Stringify(ze.Issues[0].JSON(), ""))
		}

		_, err = z.Parse(z.Number().Max(10), 10.5)
		ze = mustZodErr(t, err)
		if ze.Issues[0].Message != "Too big: expected number to be <=10" {
			t.Errorf("Max(10) issue = %+v", ze.Issues[0])
		}

		ranged := z.Number().Min(0).Max(1).RangeMsg("opacity must be in 0..1")
		for _, bad := range []float64{-0.1, 1.1} {
			_, err = z.Parse(ranged, bad)
			ze = mustZodErr(t, err)
			if ze.Issues[0].Message != "opacity must be in 0..1" {
				t.Errorf("RangeMsg(%v) = %q", bad, ze.Issues[0].Message)
			}
		}
	})
}

func TestNumberOrToken(t *testing.T) {
	re := regexp.MustCompile(`^\$[A-Za-z0-9_.-]+$`)
	s := z.NumberOrToken(z.Number().Min(0), re)

	if got, err := z.Parse(s, "$gap"); err != nil || got != "$gap" {
		t.Fatalf("token parse = (%v, %v)", got, err)
	}
	if got, err := z.Parse(s, 12.0); err != nil || got != 12.0 {
		t.Fatalf("number parse = (%v, %v)", got, err)
	}

	_, err := z.Parse(s, "not-a-token")
	ze := mustZodErr(t, err)
	if ze.Issues[0].Code != "invalid_type" {
		t.Errorf("bad string code = %q, want invalid_type", ze.Issues[0].Code)
	}

	_, err = z.Parse(s, -5.0)
	ze = mustZodErr(t, err)
	if ze.Issues[0].Code != "too_small" {
		t.Errorf("negative number code = %q, want too_small", ze.Issues[0].Code)
	}
}

func TestCustomAndCx(t *testing.T) {
	num := z.Number().Min(0)
	size := z.Custom(func(v any, present bool, x *z.Cx) (any, bool) {
		if !present {
			x.Fail("missing size")
			return nil, false
		}
		if s, ok := v.(string); ok && (s == "hug" || s == "fill") {
			return s, true
		}
		if _, ok := v.(float64); ok {
			return x.Sub(num, v, nil)
		}
		if arr, ok := v.([]any); ok && len(arr) == 2 {
			a, _ := x.Sub(num, arr[0], 0)
			b, _ := x.Sub(num, arr[1], 1)
			return []any{a, b}, true
		}
		x.Fail("expected number, hug, fill, or [w, h]")
		return nil, false
	})

	if got, err := z.Parse(size, "hug"); err != nil || got != "hug" {
		t.Fatalf("hug = (%v, %v)", got, err)
	}
	if got, err := z.Parse(size, 40.0); err != nil || got != 40.0 {
		t.Fatalf("40 = (%v, %v)", got, err)
	}
	if _, err := z.Parse(size, -1.0); err == nil {
		t.Fatal("expected negative number to fail via Sub(nil)")
	} else {
		ze := mustZodErr(t, err)
		if ze.Issues[0].Code != "too_small" || len(ze.Issues[0].Path) != 0 {
			t.Errorf("Sub(nil) issue = %+v", ze.Issues[0])
		}
	}

	// Sub with segment pushes index onto nested path.
	parent := z.Object(z.Field{Name: "size", Schema: size})
	_, err := z.Parse(parent, jsonv.NewObject("size", []any{10.0, -5.0}))
	ze := mustZodErr(t, err)
	if got := z.SDKFormat(ze); got != "Too small: expected number to be >=0 at size[1]" {
		t.Errorf("Sub(1) SDKFormat = %q", got)
	}

	// Fail on invalid value and on undefined.
	_, err = z.Parse(size, true)
	ze = mustZodErr(t, err)
	if ze.Issues[0].Code != "custom" || ze.Issues[0].Message != "expected number, hug, fill, or [w, h]" {
		t.Errorf("Fail issue = %+v", ze.Issues[0])
	}
	_, _, err = z.ParseUndefined(size)
	ze = mustZodErr(t, err)
	if ze.Issues[0].Message != "missing size" {
		t.Errorf("undefined Fail issue = %+v", ze.Issues[0])
	}
}

func TestBoolLiteralEnumNullUnknown(t *testing.T) {
	t.Run("Bool", func(t *testing.T) {
		for _, b := range []bool{true, false} {
			got, err := z.Parse(z.Bool(), b)
			if err != nil || got != b {
				t.Errorf("Bool(%v) = (%v, %v)", b, got, err)
			}
		}
		_, err := z.Parse(z.Bool(), "true")
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected boolean, received string" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}
	})

	t.Run("Literal", func(t *testing.T) {
		lit := z.Literal("solid")
		if got, err := z.Parse(lit, "solid"); err != nil || got != "solid" {
			t.Fatalf("Literal(solid) = (%v, %v)", got, err)
		}
		_, err := z.Parse(lit, "dashed")
		ze := mustZodErr(t, err)
		if ze.Issues[0].Code != "invalid_value" || ze.Issues[0].Message != `Invalid input: expected "solid"` {
			t.Errorf("got %+v", ze.Issues[0])
		}
		_, _, err = z.ParseUndefined(lit)
		mustZodErr(t, err)
	})

	t.Run("Enum", func(t *testing.T) {
		multi := z.Enum("row", "column", "grid")
		if !multi.Has("row") || multi.Has("flex") {
			t.Fatalf("Has mismatch on multi enum")
		}
		if got, err := z.Parse(multi, "grid"); err != nil || got != "grid" {
			t.Fatalf("Enum(grid) = (%v, %v)", got, err)
		}
		_, err := z.Parse(multi, "flex")
		ze := mustZodErr(t, err)
		if ze.Issues[0].Code != "invalid_value" || ze.Issues[0].Message != `Invalid option: expected one of "row"|"column"|"grid"` {
			t.Errorf("multi enum error = %+v", ze.Issues[0])
		}

		single := z.Enum("only")
		_, err = z.Parse(single, "other")
		ze = mustZodErr(t, err)
		if ze.Issues[0].Message != `Invalid input: expected "only"` {
			t.Errorf("single enum error = %+v", ze.Issues[0])
		}
	})

	t.Run("Null", func(t *testing.T) {
		if got, err := z.Parse(z.Null(), nil); err != nil || got != nil {
			t.Fatalf("Null(nil) = (%v, %v)", got, err)
		}
		_, err := z.Parse(z.Null(), false)
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected null, received boolean" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}
		_, _, err = z.ParseUndefined(z.Null())
		ze = mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected null, received undefined" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}
	})

	t.Run("Unknown", func(t *testing.T) {
		for _, v := range []any{nil, true, 3.14, "hi", []any{1.0}, jsonv.NewObject("k", "v")} {
			got, err := z.Parse(z.Unknown(), v)
			if err != nil || !jsonv.Equal(got, v) {
				t.Errorf("Unknown(%v) = (%v, %v)", v, got, err)
			}
		}
		got, present, err := z.ParseUndefined(z.Unknown())
		if err != nil || present || got != nil {
			t.Errorf("ParseUndefined(Unknown()) = (%v, %v, %v), want (nil, false, nil)", got, present, err)
		}
	})
}

func TestOptionalNullableDefaultAndLazy(t *testing.T) {
	t.Run("Optional", func(t *testing.T) {
		s := z.Optional(z.String().Min(2))
		got, present, err := z.ParseUndefined(s)
		if err != nil || present || got != nil {
			t.Fatalf("ParseUndefined(Optional) = (%v, %v, %v)", got, present, err)
		}
		if got, err := z.Parse(s, "ok"); err != nil || got != "ok" {
			t.Fatalf("Parse(Optional, ok) = (%v, %v)", got, err)
		}
		// Present nil is rejected by Optional(String).
		if _, err := z.Parse(s, nil); err == nil {
			t.Fatal("expected Optional(String) to reject null")
		}
	})

	t.Run("Nullable", func(t *testing.T) {
		s := z.Nullable(z.String())
		if got, err := z.Parse(s, nil); err != nil || got != nil {
			t.Fatalf("Nullable(nil) = (%v, %v)", got, err)
		}
		if got, err := z.Parse(s, "hi"); err != nil || got != "hi" {
			t.Fatalf("Nullable(hi) = (%v, %v)", got, err)
		}
		// Undefined fails Nullable(String) unless also wrapped in Optional.
		if _, _, err := z.ParseUndefined(s); err == nil {
			t.Fatal("expected Nullable(String) to reject undefined")
		}
		if _, err := z.Parse(s, 1.0); err == nil {
			t.Fatal("expected Nullable(String) to reject number")
		}
	})

	t.Run("Default clones mutable values", func(t *testing.T) {
		def := jsonv.NewObject("tags", []any{"a"})
		s := z.Default(z.Object(z.Field{Name: "tags", Schema: z.Array(z.String())}), def)

		out1, present1, err := z.ParseUndefined(s)
		if err != nil || !present1 {
			t.Fatalf("ParseUndefined(Default) = (%v, %v, %v)", out1, present1, err)
		}
		// Mutate first result and verify second ParseUndefined gets an uncorrupted clone.
		out1.(*jsonv.Object).Set("tags", []any{"mutated"})

		out2, present2, err := z.ParseUndefined(s)
		if err != nil || !present2 {
			t.Fatalf("second ParseUndefined(Default) = (%v, %v, %v)", out2, present2, err)
		}
		if got := jsonv.Stringify(out2, ""); got != `{"tags":["a"]}` {
			t.Fatalf("Default shared mutable state across calls: got %s", got)
		}

		// Present value overrides default; invalid present value fails.
		validIn := jsonv.NewObject("tags", []any{"x"})
		if got, err := z.Parse(s, validIn); err != nil || jsonv.Stringify(got, "") != `{"tags":["x"]}` {
			t.Fatalf("Default with valid present = (%v, %v)", got, err)
		}
		if _, err := z.Parse(s, "not-an-object"); err == nil {
			t.Fatal("expected Default to validate present invalid value")
		}
	})

	t.Run("Lazy recursive tree", func(t *testing.T) {
		var tree z.Schema
		tree = z.Object(
			z.Field{Name: "name", Schema: z.String().Min(1)},
			z.Field{Name: "children", Schema: z.Optional(z.Array(z.Lazy(func() z.Schema { return tree })))},
		)

		valid := jsonv.NewObject(
			"name", "root",
			"children", []any{
				jsonv.NewObject("name", "leaf"),
				jsonv.NewObject("name", "branch", "children", []any{
					jsonv.NewObject("name", "deep"),
				}),
			},
		)
		if _, err := z.Parse(tree, valid); err != nil {
			t.Fatalf("valid tree failed: %v", err)
		}

		invalid := jsonv.NewObject(
			"name", "root",
			"children", []any{
				jsonv.NewObject("name", "branch", "children", []any{
					jsonv.NewObject("name", ""),
				}),
			},
		)
		_, err := z.Parse(tree, invalid)
		ze := mustZodErr(t, err)
		if got := z.DotPath(ze.Issues[0].Path, "."); got != "children.0.children.0.name" {
			t.Errorf("deep lazy path = %q, want children.0.children.0.name", got)
		}
	})
}

func TestArrayAndTuple(t *testing.T) {
	t.Run("Array", func(t *testing.T) {
		s := z.Array(z.String().Min(1)).Min(2).Max(3)

		got, err := z.Parse(s, []any{"a", "b"})
		if err != nil || len(got.([]any)) != 2 {
			t.Fatalf("valid array = (%v, %v)", got, err)
		}

		// Wrong type
		_, err = z.Parse(s, "not-array")
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected array, received string" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}

		// Max exceeded short-circuits item parsing
		_, err = z.Parse(s, []any{1.0, 2.0, 3.0, 4.0})
		ze = mustZodErr(t, err)
		if len(ze.Issues) != 1 || ze.Issues[0].Code != "too_big" || ze.Issues[0].Message != "Too big: expected array to have <=3 items" {
			t.Errorf("too_big issues = %+v", ze.Issues)
		}

		// Min violated still reports item errors too
		_, err = z.Parse(s, []any{""})
		ze = mustZodErr(t, err)
		if len(ze.Issues) != 2 || ze.Issues[0].Code != "too_small" || ze.Issues[1].Code != "too_small" {
			t.Errorf("expected item error + array too_small, got %+v", ze.Issues)
		}
		if z.DotPath(ze.Issues[0].Path, ".") != "0" || len(ze.Issues[1].Path) != 0 {
			t.Errorf("unexpected paths: %+v", ze.Issues)
		}
	})

	t.Run("Tuple", func(t *testing.T) {
		tup := z.Tuple(z.String(), z.Number())

		got, err := z.Parse(tup, []any{"x", 10.0})
		if err != nil {
			t.Fatalf("valid tuple failed: %v", err)
		}
		if arr := got.([]any); arr[0] != "x" || arr[1] != 10.0 {
			t.Fatalf("tuple output = %#v", arr)
		}

		// Non-array
		_, err = z.Parse(tup, jsonv.NewObject())
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected tuple, received object" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}

		// Too few items
		_, err = z.Parse(tup, []any{"only-one"})
		ze = mustZodErr(t, err)
		if len(ze.Issues) != 1 || ze.Issues[0].Code != "too_small" || ze.Issues[0].Message != "Too small: expected array to have >=2 items" {
			t.Errorf("too_small = %+v", ze.Issues)
		}

		// Too many items + invalid item in first N both reported
		_, err = z.Parse(tup, []any{"ok", "bad-num", "extra"})
		ze = mustZodErr(t, err)
		if len(ze.Issues) != 2 {
			t.Fatalf("expected 2 issues (too_big + item[1]), got %+v", ze.Issues)
		}
		if ze.Issues[0].Code != "too_big" || ze.Issues[1].Code != "invalid_type" || z.DotPath(ze.Issues[1].Path, ".") != "1" {
			t.Errorf("issues = %+v", ze.Issues)
		}
	})
}

func TestUnionSemantics(t *testing.T) {
	u := z.Union(z.String().Min(3), z.Number().Min(10))

	if got, err := z.Parse(u, "hello"); err != nil || got != "hello" {
		t.Fatalf("Union(string) = (%v, %v)", got, err)
	}
	if got, err := z.Parse(u, 12.0); err != nil || got != 12.0 {
		t.Fatalf("Union(number) = (%v, %v)", got, err)
	}

	// Single non-aborted branch: "hi" matches string type (cont=true) and fails Min(3),
	// while Number aborts on invalid_type (cont=false). Union surfaces the specific too_small issue.
	_, err := z.Parse(u, "hi")
	ze := mustZodErr(t, err)
	if len(ze.Issues) != 1 || ze.Issues[0].Code != "too_small" || ze.Issues[0].Message != "Too small: expected string to have >=3 characters" {
		t.Errorf("expected unwrapped single non-aborted branch issue, got %+v", ze.Issues)
	}

	// Multiple non-aborted branches (len(nonAborted) > 1) must NOT unwrap; returns invalid_union.
	bothString := z.Union(z.String().Min(5), z.String().Regex(`^[0-9]+$`, `/^[0-9]+$/`, "digits only"))
	_, err = z.Parse(bothString, "ab")
	ze = mustZodErr(t, err)
	if len(ze.Issues) != 1 || ze.Issues[0].Code != "invalid_union" {
		t.Errorf("expected invalid_union when 2 branches fail continuation checks, got %+v", ze.Issues)
	}

	// All branches abort -> invalid_union with nested relative paths.
	wrapped := z.Object(z.Field{
		Name: "val",
		Schema: z.Union(
			z.Object(z.Field{Name: "a", Schema: z.String()}),
			z.Object(z.Field{Name: "b", Schema: z.Number()}),
		),
	})
	_, err = z.Parse(wrapped, jsonv.NewObject("val", jsonv.NewObject("a", 1.0, "b", "nope")))
	ze = mustZodErr(t, err)
	if len(ze.Issues) != 1 || ze.Issues[0].Code != "invalid_union" || z.DotPath(ze.Issues[0].Path, ".") != "val" {
		t.Fatalf("expected invalid_union at val, got %+v", ze.Issues)
	}
	errs := ze.Issues[0].JSON().Arr("errors")
	if len(errs) != 2 {
		t.Fatalf("expected 2 branch error lists, got %d", len(errs))
	}
	// Each branch error path must be relative to "val" (i.e. ["a"] and ["b"], not ["val","a"]).
	branch0 := errs[0].([]any)[0].(*jsonv.Object).Arr("path")
	branch1 := errs[1].([]any)[0].(*jsonv.Object).Arr("path")
	if fmt.Sprint(branch0) != "[a]" || fmt.Sprint(branch1) != "[b]" {
		t.Errorf("expected relative branch paths [a] and [b], got %v and %v", branch0, branch1)
	}
}

func TestObjectSchemaFeatures(t *testing.T) {
	base := z.Object(
		z.Field{Name: "id", Schema: z.String().Min(1)},
		z.Field{Name: "count", Schema: z.Default(z.Int().Min(0), 1.0)},
		z.Field{Name: "note", Schema: z.Optional(z.String())},
	)

	t.Run("Keys defaults stripping and non-object", func(t *testing.T) {
		if !slices.Equal(base.Keys(), []string{"id", "count", "note"}) {
			t.Fatalf("Keys() = %v", base.Keys())
		}

		// Default strips unknown keys and applies defaults while omitting absent optionals.
		out, err := z.Parse(base, jsonv.NewObject("id", "n1", "extra", "ignored"))
		if err != nil {
			t.Fatalf("Parse failed: %v", err)
		}
		if got := jsonv.Stringify(out, ""); got != `{"id":"n1","count":1}` {
			t.Fatalf("out = %s, want {\"id\":\"n1\",\"count\":1}", got)
		}

		_, err = z.Parse(base, []any{})
		ze := mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected object, received array" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}
	})

	t.Run("Extend does not mutate base and replaces duplicate fields", func(t *testing.T) {
		ext := base.Extend(
			z.Field{Name: "count", Schema: z.Number().Min(10)},
			z.Field{Name: "tag", Schema: z.String()},
		)
		if !slices.Equal(base.Keys(), []string{"id", "count", "note"}) {
			t.Fatalf("Extend mutated base Keys(): %v", base.Keys())
		}
		if !slices.Equal(ext.Keys(), []string{"id", "count", "note", "tag"}) {
			t.Fatalf("ext.Keys() = %v", ext.Keys())
		}
		// Base still accepts count=1, extended requires count>=10.
		if _, err := z.Parse(base, jsonv.NewObject("id", "a", "count", 1.0)); err != nil {
			t.Fatalf("base rejected count=1: %v", err)
		}
		if _, err := z.Parse(ext, jsonv.NewObject("id", "a", "count", 1.0, "tag", "t")); err == nil {
			t.Fatal("ext should reject count=1")
		}
		if _, err := z.Parse(ext, jsonv.NewObject("id", "a", "count", 12.0, "tag", "t")); err != nil {
			t.Fatalf("ext rejected valid input: %v", err)
		}

		// Extend preserves catchall, check, and issues from base.
		checkedBase := base.Catchall(z.String()).Check(func(v any) string {
			if v.(*jsonv.Object).Str("id") == "bad" {
				return "bad id"
			}
			return ""
		})
		checkedExt := checkedBase.Extend(z.Field{Name: "tag", Schema: z.String()})
		_, err := z.Parse(checkedExt, jsonv.NewObject("id", "bad", "tag", "t", "extra", 1.0))
		ze := mustZodErr(t, err)
		if len(ze.Issues) != 2 {
			t.Fatalf("expected inherited catchall + check issues, got %+v", ze.Issues)
		}
	})

	t.Run("Catchall preserves or strictly rejects unknown fields", func(t *testing.T) {
		open := base.Catchall(z.Unknown())
		out, err := z.Parse(open, jsonv.NewObject("id", "n1", "extra", 42.0))
		if err != nil {
			t.Fatalf("Catchall(Unknown) failed: %v", err)
		}
		if got := jsonv.Stringify(out, ""); got != `{"id":"n1","count":1,"extra":42}` {
			t.Fatalf("open out = %s", got)
		}

		typed := base.Catchall(z.String())
		_, err = z.Parse(typed, jsonv.NewObject("id", "n1", "badExtra", 99.0))
		ze := mustZodErr(t, err)
		if z.DotPath(ze.Issues[0].Path, ".") != "badExtra" || ze.Issues[0].Code != "invalid_type" {
			t.Errorf("typed catchall issue = %+v", ze.Issues[0])
		}

		// Strict unknown-field rejection: unknown keys fail with an actionable error, never silently dropped.
		strict := base.Catchall(z.Custom(func(_ any, _ bool, x *z.Cx) (any, bool) {
			x.Fail("unknown field is not allowed")
			return nil, false
		}))
		_, err = z.Parse(strict, jsonv.NewObject("id", "n1", "rogueField", true))
		ze = mustZodErr(t, err)
		if got := z.Format(ze); got != "rogueField: unknown field is not allowed" {
			t.Errorf("strict unknown field error = %q", got)
		}
	})

	t.Run("Check and Issues do not mutate base", func(t *testing.T) {
		checked := base.Check(func(v any) string {
			o := v.(*jsonv.Object)
			if o.Num("count") == 0 && !o.Has("note") {
				return "note is required when count is 0"
			}
			return ""
		}).Issues(func(o *jsonv.Object) []z.ObjectIssue {
			if o.Str("id") == "reserved" {
				return []z.ObjectIssue{{Path: []any{"id"}, Message: "id is reserved"}}
			}
			return nil
		})

		// Base unaffected
		if _, err := z.Parse(base, jsonv.NewObject("id", "reserved", "count", 0.0)); err != nil {
			t.Fatalf("base should not have Check/Issues attached: %v", err)
		}

		// Both Check and Issues fire when nested under a parent path.
		wrap := z.Object(z.Field{Name: "item", Schema: checked})
		_, err := z.Parse(wrap, jsonv.NewObject("item", jsonv.NewObject("id", "reserved", "count", 0.0)))
		ze := mustZodErr(t, err)
		if len(ze.Issues) != 2 {
			t.Fatalf("expected 2 issues, got %+v", ze.Issues)
		}
		if z.DotPath(ze.Issues[0].Path, ".") != "item" || ze.Issues[0].Message != "note is required when count is 0" {
			t.Errorf("Check issue = %+v", ze.Issues[0])
		}
		if z.DotPath(ze.Issues[1].Path, ".") != "item.id" || ze.Issues[1].Message != "id is reserved" {
			t.Errorf("Issues issue = %+v", ze.Issues[1])
		}
	})
}

func TestRecordAndParallelRecord(t *testing.T) {
	keySchema := z.String().Regex(`^[a-z0-9_]+$`, `/^[a-z0-9_]+$/`, "bad key")
	valSchema := z.Int().Min(0)

	t.Run("sequential Record valid, invalid key, invalid value, non-object, __proto__", func(t *testing.T) {
		rec := z.Record(keySchema, valSchema)

		// Valid + __proto__ skipped silently
		in := jsonv.NewObject("a", 1.0, "__proto__", "polluted", "b", 2.0)
		out, err := z.Parse(rec, in)
		if err != nil {
			t.Fatalf("Record failed: %v", err)
		}
		if got := jsonv.Stringify(out, ""); got != `{"a":1,"b":2}` {
			t.Fatalf("Record out = %s, want {\"a\":1,\"b\":2}", got)
		}

		// Invalid key & invalid value
		bad := jsonv.NewObject("BAD-KEY", "ignored-because-key-bad", "good_key", -3.0)
		_, err = z.Parse(rec, bad)
		ze := mustZodErr(t, err)
		if len(ze.Issues) != 2 {
			t.Fatalf("expected 2 issues, got %+v", ze.Issues)
		}
		if ze.Issues[0].Code != "invalid_key" || ze.Issues[0].Message != "Invalid key in record" || z.DotPath(ze.Issues[0].Path, ".") != "BAD-KEY" {
			t.Errorf("key issue = %+v", ze.Issues[0])
		}
		nested := ze.Issues[0].JSON().Arr("issues")
		if len(nested) != 1 || nested[0].(*jsonv.Object).Str("message") != "bad key" {
			t.Errorf("nested key issues = %v", nested)
		}
		if ze.Issues[1].Code != "too_small" || z.DotPath(ze.Issues[1].Path, ".") != "good_key" {
			t.Errorf("value issue = %+v", ze.Issues[1])
		}

		// Non-object
		_, err = z.Parse(rec, []any{})
		ze = mustZodErr(t, err)
		if ze.Issues[0].Message != "Invalid input: expected record, received array" {
			t.Errorf("got %q", ze.Issues[0].Message)
		}
	})

	t.Run("ParallelRecord below and above parallel threshold matches Record", func(t *testing.T) {
		seq := z.Record(keySchema, valSchema)
		par := z.ParallelRecord(keySchema, valSchema)

		// Below threshold (small)
		small := jsonv.NewObject("k1", 1.0, "k2", 2.0)
		sOut, sErr := z.Parse(seq, small)
		pOut, pErr := z.Parse(par, small)
		if sErr != nil || pErr != nil || !jsonv.Equal(sOut, pOut) {
			t.Fatalf("small parity failed: seq=(%v,%v) par=(%v,%v)", sOut, sErr, pOut, pErr)
		}

		// Above parallelRecordMin (4096): valid + __proto__ -> exact key order & equality.
		const n = 4200
		largeValid := jsonv.NewObject()
		for i := range n {
			if i == 2000 {
				largeValid.Set("__proto__", "ignored")
			}
			largeValid.Set(fmt.Sprintf("k_%04d", i), float64(i))
		}
		sOut, sErr = z.Parse(seq, largeValid)
		pOut, pErr = z.Parse(par, largeValid)
		if sErr != nil || pErr != nil {
			t.Fatalf("large valid errors: seq=%v par=%v", sErr, pErr)
		}
		if !jsonv.Equal(sOut, pOut) {
			t.Fatal("ParallelRecord valid output differs from Record")
		}
		if pOut.(*jsonv.Object).Has("__proto__") || pOut.(*jsonv.Object).Len() != n {
			t.Fatalf("ParallelRecord len=%d hasProto=%v", pOut.(*jsonv.Object).Len(), pOut.(*jsonv.Object).Has("__proto__"))
		}

		// Above parallelRecordMin with scattered bad keys and bad values -> identical issue order.
		largeBad := jsonv.NewObject()
		for i := range n {
			switch i {
			case 10, 2100, 4150:
				largeBad.Set(fmt.Sprintf("BAD-%04d", i), float64(i))
			case 500, 3333:
				largeBad.Set(fmt.Sprintf("k_%04d", i), -1.0)
			default:
				largeBad.Set(fmt.Sprintf("k_%04d", i), float64(i))
			}
		}
		_, sErr = z.Parse(seq, largeBad)
		_, pErr = z.Parse(par, largeBad)
		sZe := mustZodErr(t, sErr)
		pZe := mustZodErr(t, pErr)
		if z.Format(sZe) != z.Format(pZe) {
			t.Fatalf("ParallelRecord issue order/text differs from Record:\nseq: %s\npar: %s", z.Format(sZe), z.Format(pZe))
		}
		if len(pZe.Issues) != 5 {
			t.Fatalf("expected 5 issues, got %d", len(pZe.Issues))
		}
	})
}

func TestDiscriminatedUnion(t *testing.T) {
	solid := z.Object(
		z.Field{Name: "kind", Schema: z.Literal("solid")},
		z.Field{Name: "color", Schema: z.String().Min(1)},
	)
	image := z.Object(
		z.Field{Name: "kind", Schema: z.Literal("image")},
		z.Field{Name: "src", Schema: z.String().Min(1)},
	)
	du := z.DiscriminatedUnion("kind", z.Option("solid", solid), z.Option("image", image))

	if !slices.Equal(du.Options(), []string{"solid", "image"}) {
		t.Fatalf("Options() = %v", du.Options())
	}
	if du.Get("solid") != solid || du.Get("missing") != nil {
		t.Fatal("Get() returned unexpected schema")
	}

	// Valid dispatch
	out, err := z.Parse(du, jsonv.NewObject("kind", "solid", "color", "#fff"))
	if err != nil || jsonv.Stringify(out, "") != `{"kind":"solid","color":"#fff"}` {
		t.Fatalf("valid dispatch = (%v, %v)", out, err)
	}

	// Valid discriminator, invalid inner field -> exact field path preserved
	_, err = z.Parse(du, jsonv.NewObject("kind", "image", "src", ""))
	ze := mustZodErr(t, err)
	if z.DotPath(ze.Issues[0].Path, ".") != "src" || ze.Issues[0].Code != "too_small" {
		t.Errorf("inner field error = %+v", ze.Issues[0])
	}

	// Missing, non-string, or unknown discriminator value
	for _, bad := range []*jsonv.Object{
		jsonv.NewObject("color", "#fff"),
		jsonv.NewObject("kind", 42.0),
		jsonv.NewObject("kind", "video"),
	} {
		_, err = z.Parse(du, bad)
		ze = mustZodErr(t, err)
		if ze.Issues[0].Code != "invalid_union" || z.DotPath(ze.Issues[0].Path, ".") != "kind" {
			t.Errorf("bad disc %s -> %+v", jsonv.Stringify(bad, ""), ze.Issues[0])
		}
		if ze.Issues[0].Message != "Invalid discriminator value. Expected 'solid' | 'image'" {
			t.Errorf("message = %q", ze.Issues[0].Message)
		}
		j := ze.Issues[0].JSON()
		if j.Str("discriminator") != "kind" || j.Str("note") != "No matching discriminator" {
			t.Errorf("disc JSON = %s", jsonv.Stringify(j, ""))
		}
	}

	// Non-object / undefined
	_, err = z.Parse(du, "solid")
	ze = mustZodErr(t, err)
	if ze.Issues[0].Code != "invalid_type" || ze.Issues[0].Message != "Invalid input: expected object, received string" {
		t.Errorf("non-object = %+v", ze.Issues[0])
	}
	_, _, err = z.ParseUndefined(du)
	ze = mustZodErr(t, err)
	if !strings.Contains(ze.Issues[0].Message, "received undefined") {
		t.Errorf("undefined = %+v", ze.Issues[0])
	}
}

func TestSwitchSchema(t *testing.T) {
	predCalled := false
	isTagged := func(v any) bool {
		predCalled = true
		o, ok := v.(*jsonv.Object)
		return ok && o.Has("tag")
	}
	tagged := z.Object(
		z.Field{Name: "tag", Schema: z.String().Min(1)},
		z.Field{Name: "n", Schema: z.Int()},
	)
	plain := z.Object(
		z.Field{Name: "name", Schema: z.String().Min(1)},
	)
	sw := z.Switch(isTagged, tagged, plain)

	// True branch valid
	out, err := z.Parse(sw, jsonv.NewObject("tag", "v1", "n", 3.0))
	if err != nil || jsonv.Stringify(out, "") != `{"tag":"v1","n":3}` {
		t.Fatalf("true branch = (%v, %v)", out, err)
	}
	if !predCalled {
		t.Fatal("expected pred to be called for present value")
	}

	// True branch invalid preserves exact field path
	_, err = z.Parse(sw, jsonv.NewObject("tag", "v1", "n", 1.5))
	ze := mustZodErr(t, err)
	if z.DotPath(ze.Issues[0].Path, ".") != "n" {
		t.Errorf("true branch error path = %v, want [n]", ze.Issues[0].Path)
	}

	// False branch valid and invalid
	out, err = z.Parse(sw, jsonv.NewObject("name", "ok"))
	if err != nil || jsonv.Stringify(out, "") != `{"name":"ok"}` {
		t.Fatalf("false branch = (%v, %v)", out, err)
	}
	_, err = z.Parse(sw, jsonv.NewObject("name", ""))
	ze = mustZodErr(t, err)
	if z.DotPath(ze.Issues[0].Path, ".") != "name" {
		t.Errorf("false branch error path = %v, want [name]", ze.Issues[0].Path)
	}

	// Undefined must NOT invoke pred and falls through to whenFalse
	predCalled = false
	_, _, err = z.ParseUndefined(sw)
	if predCalled {
		t.Fatal("pred should not be called when input is not present")
	}
	ze = mustZodErr(t, err)
	if ze.Issues[0].Message != "Invalid input: expected object, received undefined" {
		t.Errorf("undefined Switch error = %+v", ze.Issues[0])
	}
}
