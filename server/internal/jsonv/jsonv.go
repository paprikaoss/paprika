package jsonv

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

type Object struct {
	keys    []string
	m       map[string]any
	frozen  bool
	journal *[]JournalEntry
	pending map[string]int
}

type JournalKind byte

const (
	JournalSet    JournalKind = 'S'
	JournalAdd    JournalKind = 'A'
	JournalDelete JournalKind = 'D'
)

type JournalEntry struct {
	Key  string
	Kind JournalKind
}

type FrozenError struct{ Key string }

func (e *FrozenError) Error() string {
	return fmt.Sprintf("jsonv: write to %q on a frozen object (a version shared with an earlier document)", e.Key)
}

func Freeze(v any) {
	switch t := v.(type) {
	case *Object:
		if t == nil || t.frozen {
			return
		}
		t.flush()
		for _, k := range t.keys {
			Freeze(t.m[k])
		}
		t.frozen = true
	case []any:
		for _, x := range t {
			Freeze(x)
		}
	}
}

func (o *Object) Frozen() bool { return o != nil && o.frozen }

func (o *Object) Seal() { o.frozen = true }

func (o *Object) StartJournal() {
	j := []JournalEntry{}
	o.journal = &j
}

func (o *Object) Journal() []JournalEntry {
	if o == nil || o.journal == nil {
		return nil
	}
	return *o.journal
}

func (o *Object) record(k string, kind JournalKind) {
	if o.journal != nil {
		*o.journal = append(*o.journal, JournalEntry{k, kind})
	}
}

func NewObject(kv ...any) *Object {
	o := &Object{m: map[string]any{}}
	for i := 0; i+1 < len(kv); i += 2 {
		o.Set(kv[i].(string), kv[i+1])
	}
	return o
}

func arrayIndex(k string) (uint64, bool) {
	if k == "" || len(k) > 10 || k[0] < '0' || k[0] > '9' || (len(k) > 1 && k[0] == '0') {
		return 0, false
	}
	n, err := strconv.ParseUint(k, 10, 64)
	if err != nil || n >= math.MaxUint32 {
		return 0, false
	}
	return n, true
}

func (o *Object) Len() int {
	if o == nil {
		return 0
	}
	return len(o.m)
}

func (o *Object) flush() {
	if o == nil || len(o.pending) == 0 {
		return
	}
	keys := make([]string, 0, len(o.m))
	for _, k := range o.keys {
		if n := o.pending[k]; n > 0 {
			o.pending[k] = n - 1
			continue
		}
		keys = append(keys, k)
	}
	o.keys = keys
	o.pending = nil
}

func (o *Object) Keys() []string {
	if o == nil {
		return nil
	}
	o.flush()
	return o.keys
}

func (o *Object) Get(k string) (any, bool) {
	if o == nil {
		return nil, false
	}
	v, ok := o.m[k]
	return v, ok
}

func (o *Object) Has(k string) bool {
	_, ok := o.Get(k)
	return ok
}

func (o *Object) Set(k string, v any) {
	if o.frozen {
		panic(&FrozenError{k})
	}
	if o.m == nil {
		o.m = map[string]any{}
	}
	if _, ok := o.m[k]; ok {
		o.m[k] = v
		o.record(k, JournalSet)
		return
	}
	o.record(k, JournalAdd)
	o.m[k] = v
	if n, ok := arrayIndex(k); ok {
		o.flush()
		at := sort.Search(len(o.keys), func(i int) bool {
			m, isIdx := arrayIndex(o.keys[i])
			return !isIdx || m > n
		})
		o.keys = append(o.keys, "")
		copy(o.keys[at+1:], o.keys[at:])
		o.keys[at] = k
		return
	}
	o.keys = append(o.keys, k)
}

func (o *Object) Delete(k string) {
	if o == nil {
		return
	}
	if _, ok := o.m[k]; !ok {
		return
	}
	if o.frozen {
		panic(&FrozenError{k})
	}
	o.record(k, JournalDelete)
	delete(o.m, k)
	o.flush()
	for i, kk := range o.keys {
		if kk == k {
			o.keys = append(o.keys[:i:i], o.keys[i+1:]...)
			break
		}
	}
}

func (o *Object) DeleteAll(ks []string) {
	if o == nil || len(ks) == 0 {
		return
	}
	for _, k := range ks {
		if _, ok := o.m[k]; ok {
			if o.frozen {
				panic(&FrozenError{k})
			}
			o.record(k, JournalDelete)
			delete(o.m, k)
			if o.pending == nil {
				o.pending = map[string]int{}
			}
			o.pending[k]++
		}
	}
}

func Clone(v any) any {
	switch t := v.(type) {
	case *Object:
		if t == nil {
			return (*Object)(nil)
		}
		t.flush()
		c := &Object{keys: append([]string(nil), t.keys...), m: make(map[string]any, len(t.m))}
		for k, vv := range t.m {
			c.m[k] = Clone(vv)
		}
		return c
	case []any:
		c := make([]any, len(t))
		for i, vv := range t {
			c[i] = Clone(vv)
		}
		return c
	default:
		return v
	}
}

func (o *Object) Spread() *Object {
	if o == nil || o.m == nil {
		return &Object{m: map[string]any{}}
	}
	keys := o.Keys()
	shared := slices.Clip(keys)
	if !o.frozen {
		o.keys = shared
	}
	return &Object{keys: shared, m: maps.Clone(o.m)}
}

func (o *Object) Str(k string) string {
	v, _ := o.Get(k)
	s, _ := v.(string)
	return s
}

func (o *Object) Num(k string) float64 {
	v, _ := o.Get(k)
	f, _ := v.(float64)
	return f
}

func (o *Object) Bool(k string) bool {
	v, _ := o.Get(k)
	b, _ := v.(bool)
	return b
}

func (o *Object) Obj(k string) *Object {
	v, _ := o.Get(k)
	ob, _ := v.(*Object)
	return ob
}

func (o *Object) Arr(k string) []any {
	v, _ := o.Get(k)
	a, _ := v.([]any)
	return a
}

func (o *Object) Strings(k string) []string {
	arr := o.Arr(k)
	out := make([]string, 0, len(arr))
	for _, v := range arr {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func (o *Object) MarshalJSON() ([]byte, error) {
	return []byte(Stringify(o, "")), nil
}

var ErrSyntax = errors.New("JSON inválido")

func FromGo(v any) any {
	switch t := v.(type) {
	case nil, bool, string, float64, *Object:
		return t
	case int:
		return float64(t)
	case int64:
		return float64(t)
	case []any:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = FromGo(x)
		}
		return out
	case []string:
		out := make([]any, len(t))
		for i, x := range t {
			out[i] = x
		}
		return out
	}
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	r, err := Parse(b)
	if err != nil {
		panic(err)
	}
	return r
}

func Stringify(v any, indent string) string {
	var b strings.Builder
	if indent == "" {
		if o, ok := v.(*Object); ok && o != nil {
			if n := o.Len(); n > 0 && n <= 64 {
				b.Grow(n * 24)
			}
		}
	}
	writeValue(&b, v, indent, "")
	return b.String()
}

func writeValue(b *strings.Builder, v any, indent, cur string) {
	switch t := v.(type) {
	case nil:
		b.WriteString("null")
	case bool:
		if t {
			b.WriteString("true")
		} else {
			b.WriteString("false")
		}
	case float64:
		if math.IsNaN(t) || math.IsInf(t, 0) {
			b.WriteString("null")
		} else {
			writeNumber(b, t)
		}
	case int:
		var buf [24]byte
		b.Write(strconv.AppendInt(buf[:0], int64(t), 10))
	case string:
		writeQuoted(b, t)
	case []string:
		if len(t) == 0 {
			b.WriteString("[]")
			return
		}
		next := cur + indent
		b.WriteByte('[')
		for i, s := range t {
			if i > 0 {
				b.WriteByte(',')
			}
			if indent != "" {
				b.WriteByte('\n')
				b.WriteString(next)
			}
			writeQuoted(b, s)
		}
		if indent != "" {
			b.WriteByte('\n')
			b.WriteString(cur)
		}
		b.WriteByte(']')
	case []any:
		if len(t) == 0 {
			b.WriteString("[]")
			return
		}
		next := cur + indent
		b.WriteByte('[')
		for i, x := range t {
			if i > 0 {
				b.WriteByte(',')
			}
			if indent != "" {
				b.WriteByte('\n')
				b.WriteString(next)
			}
			writeValue(b, x, indent, next)
		}
		if indent != "" {
			b.WriteByte('\n')
			b.WriteString(cur)
		}
		b.WriteByte(']')
	case *Object:
		if t.Len() == 0 {
			b.WriteString("{}")
			return
		}
		t.flush()
		next := cur + indent
		b.WriteByte('{')
		for i, k := range t.keys {
			if i > 0 {
				b.WriteByte(',')
			}
			if indent != "" {
				b.WriteByte('\n')
				b.WriteString(next)
			}
			writeQuoted(b, k)
			b.WriteByte(':')
			if indent != "" {
				b.WriteByte(' ')
			}
			writeValue(b, t.m[k], indent, next)
		}
		if indent != "" {
			b.WriteByte('\n')
			b.WriteString(cur)
		}
		b.WriteByte('}')
	default:
		writeValue(b, FromGo(v), indent, cur)
	}
}

const hexDigits = "0123456789abcdef"

func writeQuoted(b *strings.Builder, s string) {
	b.WriteByte('"')
	start := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 0x20 && c != '"' && c != '\\' {
			continue
		}
		if start < i {
			b.WriteString(s[start:i])
		}
		switch c {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\b':
			b.WriteString(`\b`)
		case '\f':
			b.WriteString(`\f`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			var esc [6]byte
			esc[0] = '\\'
			esc[1] = 'u'
			esc[2] = '0'
			esc[3] = '0'
			esc[4] = hexDigits[c>>4]
			esc[5] = hexDigits[c&0x0f]
			b.Write(esc[:])
		}
		start = i + 1
	}
	if start < len(s) {
		b.WriteString(s[start:])
	}
	b.WriteByte('"')
}

func Quote(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 2)
	writeQuoted(&b, s)
	return b.String()
}

func writeNumber(b *strings.Builder, f float64) {
	if f == 0 {
		b.WriteByte('0')
		return
	}
	abs := math.Abs(f)
	var buf [64]byte
	if abs >= 1e21 || abs < 1e-6 {
		out := strconv.AppendFloat(buf[:0], f, 'e', -1, 64)
		eIdx := -1
		for i, c := range out {
			if c == 'e' {
				eIdx = i
				break
			}
		}
		b.Write(out[:eIdx+2])
		digits := out[eIdx+2:]
		for len(digits) > 1 && digits[0] == '0' {
			digits = digits[1:]
		}
		b.Write(digits)
		return
	}
	b.Write(strconv.AppendFloat(buf[:0], f, 'f', -1, 64))
}

func FormatNumber(f float64) string {
	switch {
	case math.IsNaN(f):
		return "NaN"
	case math.IsInf(f, 1):
		return "Infinity"
	case math.IsInf(f, -1):
		return "-Infinity"
	case f == 0:
		return "0"
	}
	abs := math.Abs(f)
	if abs >= 1e21 || abs < 1e-6 {
		s := strconv.FormatFloat(f, 'e', -1, 64)
		mant, exp, _ := strings.Cut(s, "e")
		sign := exp[0]
		digits := strings.TrimLeft(exp[1:], "0")
		if digits == "" {
			digits = "0"
		}
		return mant + "e" + string(sign) + digits
	}
	return strconv.FormatFloat(f, 'f', -1, 64)
}

func Len16(s string) int {
	ascii := true
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			ascii = false
			break
		}
	}
	if ascii {
		return len(s)
	}
	n := 0
	for _, r := range s {
		if r >= 0x10000 {
			n += 2
		} else {
			n++
		}
	}
	return n
}

func Slice16(s string, n int) string {
	u := utf16.Encode([]rune(s))
	if n >= len(u) {
		return s
	}
	return string(utf16.Decode(u[:n]))
}

func IsSpace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff:
		return true
	}
	return r >= 0x2000 && r <= 0x200a
}

func Trim(s string) string { return strings.TrimFunc(s, IsSpace) }

func Round(x float64) float64 {
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return x
	}
	f := math.Floor(x)
	if x-f >= 0.5 {
		f++
	}
	if f == 0 && math.Signbit(x) {
		return math.Copysign(0, -1)
	}
	return f
}

func ParseFloat(s string) float64 {
	s = strings.TrimLeftFunc(s, IsSpace)
	i := 0
	if i < len(s) && (s[i] == '+' || s[i] == '-') {
		i++
	}
	if strings.HasPrefix(s[i:], "Infinity") {
		if s[0] == '-' {
			return math.Inf(-1)
		}
		return math.Inf(1)
	}
	start := i
	digits := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
		digits++
	}
	if i < len(s) && s[i] == '.' {
		i++
		for i < len(s) && s[i] >= '0' && s[i] <= '9' {
			i++
			digits++
		}
	}
	if digits == 0 {
		return math.NaN()
	}
	if i < len(s) && (s[i] == 'e' || s[i] == 'E') {
		j := i + 1
		if j < len(s) && (s[j] == '+' || s[j] == '-') {
			j++
		}
		k := j
		for k < len(s) && s[k] >= '0' && s[k] <= '9' {
			k++
		}
		if k > j {
			i = k
		}
	}
	_ = start
	f, _ := strconv.ParseFloat(strings.TrimSuffix(s[:i], "."), 64)
	return f
}

func ToNumber(s string) float64 {
	t := Trim(s)
	if t == "" {
		return 0
	}
	switch t {
	case "Infinity", "+Infinity":
		return math.Inf(1)
	case "-Infinity":
		return math.Inf(-1)
	}
	if strings.ContainsAny(t, "xXoObB_iInN") {
		return math.NaN()
	}
	f, err := strconv.ParseFloat(t, 64)
	if err != nil && !errors.Is(err, strconv.ErrRange) {
		return math.NaN()
	}
	return f
}

func TypeName(v any, present bool) string {
	if !present {
		return "undefined"
	}
	switch t := v.(type) {
	case nil:
		return "null"
	case bool:
		return "boolean"
	case float64:
		if math.IsNaN(t) {
			return "NaN"
		}
		if math.IsInf(t, 0) {
			return "Infinity"
		}
		return "number"
	case string:
		return "string"
	case []any:
		return "array"
	}
	return "object"
}

func Equal(a, b any) bool {
	switch x := a.(type) {
	case *Object:
		y, ok := b.(*Object)
		if !ok {
			return false
		}
		if x == y {
			return true
		}
		if x.Len() != y.Len() {
			return false
		}
		x.flush()
		y.flush()
		for i, k := range x.keys {
			if y.keys[i] != k || !Equal(x.m[k], y.m[k]) {
				return false
			}
		}
		return true
	case []any:
		y, ok := b.([]any)
		if !ok || len(x) != len(y) {
			return false
		}
		for i := range x {
			if !Equal(x[i], y[i]) {
				return false
			}
		}
		return true
	case string:
		y, ok := b.(string)
		return ok && x == y
	case float64:
		y, ok := b.(float64)
		return ok && (x == y || (math.IsNaN(x) && math.IsNaN(y)))
	case bool:
		y, ok := b.(bool)
		return ok && x == y
	case nil:
		return b == nil
	default:
		return Stringify(a, "") == Stringify(b, "")
	}
}
