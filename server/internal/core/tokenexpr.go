package core

import (
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

var reTokenExprRef = regexp.MustCompile(`\$([A-Za-z0-9_.-]+)`)

func hasOuterCall(s, prefix string) bool {
	t := jsonv.Trim(s)
	if len(t) <= len(prefix)+1 {
		return false
	}
	if !strings.HasPrefix(strings.ToLower(t[:len(prefix)]), prefix) || !strings.HasSuffix(t, ")") {
		return false
	}
	depth := 0
	for i := len(prefix) - 1; i < len(t); i++ {
		switch t[i] {
		case '(':
			depth++
		case ')':
			depth--
			if depth == 0 && i < len(t)-1 {
				return false
			}
			if depth < 0 {
				return false
			}
		}
	}
	return depth == 0
}

func IsCalcExpr(s string) bool {
	return hasOuterCall(s, "calc(")
}

func IsColorMixExpr(s string) bool {
	return hasOuterCall(s, "color-mix(")
}

func IsComputedTokenExpr(s string) bool {
	return IsCalcExpr(s) || IsColorMixExpr(s)
}

type calcNodeKind int

const (
	calcNum calcNodeKind = iota
	calcRef
	calcUnary
	calcBin
	calcGroup
)

type calcNode struct {
	kind  calcNodeKind
	value float64
	hasPx bool
	raw   string
	name  string
	op    byte
	left  *calcNode
	right *calcNode
}

type calcTokKind int

const (
	tokNum calcTokKind = iota
	tokRef
	tokOp
	tokLParen
	tokRParen
)

type calcTok struct {
	kind  calcTokKind
	value float64
	hasPx bool
	raw   string
	name  string
	op    byte
}

func isTokenNameByte(c byte) bool {
	return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '.' || c == '-'
}

func isIdentOrPercentByte(c byte) bool {
	return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '%'
}

func tokenizeCalc(body string) ([]calcTok, bool) {
	var tokens []calcTok
	n := len(body)
	for i := 0; i < n; {
		ch := body[i]
		if ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v' {
			i++
			continue
		}
		switch ch {
		case '(':
			tokens = append(tokens, calcTok{kind: tokLParen})
			i++
		case ')':
			tokens = append(tokens, calcTok{kind: tokRParen})
			i++
		case '+', '-', '*', '/':
			tokens = append(tokens, calcTok{kind: tokOp, op: ch})
			i++
		case '$':
			start := i + 1
			end := start
			for end < n && isTokenNameByte(body[end]) {
				end++
			}
			if end == start {
				return nil, false
			}
			tokens = append(tokens, calcTok{kind: tokRef, name: body[start:end]})
			i = end
		default:
			if (ch >= '0' && ch <= '9') || ch == '.' {
				start := i
				dots := 0
				for i < n && ((body[i] >= '0' && body[i] <= '9') || body[i] == '.') {
					if body[i] == '.' {
						dots++
					}
					i++
				}
				if dots > 1 {
					return nil, false
				}
				raw := body[start:i]
				if raw == "." {
					return nil, false
				}
				val, err := strconv.ParseFloat(raw, 64)
				if err != nil || math.IsNaN(val) || math.IsInf(val, 0) {
					return nil, false
				}
				hasPx := false
				if i+2 <= n && strings.EqualFold(body[i:i+2], "px") {
					if i+2 < n && isIdentOrPercentByte(body[i+2]) {
						return nil, false
					}
					hasPx = true
					i += 2
				} else if i < n && ((body[i] >= 'A' && body[i] <= 'Z') || (body[i] >= 'a' && body[i] <= 'z') || body[i] == '%') {
					return nil, false
				}
				tokens = append(tokens, calcTok{kind: tokNum, value: val, hasPx: hasPx, raw: raw})
				continue
			}
			return nil, false
		}
	}
	if len(tokens) == 0 {
		return nil, false
	}
	return tokens, true
}

func parseCalcAST(expr string) (*calcNode, bool) {
	if !IsCalcExpr(expr) {
		return nil, false
	}
	trimmed := jsonv.Trim(expr)
	body := trimmed[5 : len(trimmed)-1]
	tokens, ok := tokenizeCalc(body)
	if !ok {
		return nil, false
	}
	pos := 0
	var parseExpr func() (*calcNode, bool)
	var parseTerm func() (*calcNode, bool)
	var parseUnary func() (*calcNode, bool)
	var parsePrimary func() (*calcNode, bool)

	parseExpr = func() (*calcNode, bool) {
		left, ok := parseTerm()
		if !ok {
			return nil, false
		}
		for pos < len(tokens) {
			tok := tokens[pos]
			if tok.kind == tokOp && (tok.op == '+' || tok.op == '-') {
				pos++
				right, ok := parseTerm()
				if !ok {
					return nil, false
				}
				left = &calcNode{kind: calcBin, op: tok.op, left: left, right: right}
			} else {
				break
			}
		}
		return left, true
	}

	parseTerm = func() (*calcNode, bool) {
		left, ok := parseUnary()
		if !ok {
			return nil, false
		}
		for pos < len(tokens) {
			tok := tokens[pos]
			if tok.kind == tokOp && (tok.op == '*' || tok.op == '/') {
				pos++
				right, ok := parseUnary()
				if !ok {
					return nil, false
				}
				left = &calcNode{kind: calcBin, op: tok.op, left: left, right: right}
			} else {
				break
			}
		}
		return left, true
	}

	parseUnary = func() (*calcNode, bool) {
		if pos >= len(tokens) {
			return nil, false
		}
		tok := tokens[pos]
		if tok.kind == tokOp && (tok.op == '+' || tok.op == '-') {
			pos++
			arg, ok := parseUnary()
			if !ok {
				return nil, false
			}
			return &calcNode{kind: calcUnary, op: tok.op, left: arg}, true
		}
		return parsePrimary()
	}

	parsePrimary = func() (*calcNode, bool) {
		if pos >= len(tokens) {
			return nil, false
		}
		tok := tokens[pos]
		switch tok.kind {
		case tokLParen:
			pos++
			inner, ok := parseExpr()
			if !ok || pos >= len(tokens) || tokens[pos].kind != tokRParen {
				return nil, false
			}
			pos++
			return &calcNode{kind: calcGroup, left: inner}, true
		case tokNum:
			pos++
			return &calcNode{kind: calcNum, value: tok.value, hasPx: tok.hasPx, raw: tok.raw}, true
		case tokRef:
			pos++
			return &calcNode{kind: calcRef, name: tok.name}, true
		default:
			return nil, false
		}
	}

	ast, ok := parseExpr()
	if !ok || pos != len(tokens) {
		return nil, false
	}
	return ast, true
}

func evalCalcNode(node *calcNode, resolveRef func(string) (float64, bool)) (float64, bool) {
	switch node.kind {
	case calcNum:
		return node.value, true
	case calcRef:
		v, ok := resolveRef(node.name)
		if !ok || math.IsNaN(v) || math.IsInf(v, 0) {
			return 0, false
		}
		return v, true
	case calcUnary:
		a, ok := evalCalcNode(node.left, resolveRef)
		if !ok {
			return 0, false
		}
		if node.op == '-' {
			return -a, true
		}
		return a, true
	case calcGroup:
		return evalCalcNode(node.left, resolveRef)
	case calcBin:
		l, ok := evalCalcNode(node.left, resolveRef)
		if !ok {
			return 0, false
		}
		r, ok := evalCalcNode(node.right, resolveRef)
		if !ok {
			return 0, false
		}
		var res float64
		switch node.op {
		case '+':
			res = l + r
		case '-':
			res = l - r
		case '*':
			res = l * r
		case '/':
			if r == 0 {
				return 0, false
			}
			res = l / r
		}
		if math.IsNaN(res) || math.IsInf(res, 0) {
			return 0, false
		}
		return res, true
	default:
		return 0, false
	}
}

func EvalCalcExpr(expr string, resolveRef func(string) (float64, bool)) (float64, bool) {
	ast, ok := parseCalcAST(expr)
	if !ok {
		return 0, false
	}
	raw, ok := evalCalcNode(ast, resolveRef)
	if !ok || math.IsNaN(raw) || math.IsInf(raw, 0) {
		return 0, false
	}
	snapped := math.Round(raw*1e6) / 1e6
	if snapped == 0 {
		snapped = 0
	}
	return snapped, true
}

func calcHasRefOrPx(node *calcNode) bool {
	switch node.kind {
	case calcRef:
		return true
	case calcNum:
		return node.hasPx
	case calcUnary, calcGroup:
		return calcHasRefOrPx(node.left)
	case calcBin:
		return calcHasRefOrPx(node.left) || calcHasRefOrPx(node.right)
	default:
		return false
	}
}

func formatCalcCSS(node *calcNode, cssVar func(string) string, isKnown func(string) bool, withPx, isScalarFactor bool) string {
	switch node.kind {
	case calcNum:
		if node.hasPx {
			return node.raw + "px"
		}
		if withPx && !isScalarFactor {
			return node.raw + "px"
		}
		return node.raw
	case calcRef:
		if isKnown(node.name) {
			return "var(" + cssVar(node.name) + ")"
		}
		return "$" + node.name
	case calcUnary:
		return string(node.op) + formatCalcCSS(node.left, cssVar, isKnown, withPx, isScalarFactor)
	case calcGroup:
		return "(" + formatCalcCSS(node.left, cssVar, isKnown, withPx, isScalarFactor) + ")"
	case calcBin:
		if node.op == '*' || node.op == '/' {
			leftHasRefOrPx := calcHasRefOrPx(node.left)
			rightHasRefOrPx := calcHasRefOrPx(node.right)
			leftScalar := isScalarFactor || (node.op == '*' && !leftHasRefOrPx && rightHasRefOrPx)
			rightScalar := isScalarFactor || node.op == '/' || (node.op == '*' && leftHasRefOrPx && !rightHasRefOrPx)
			return formatCalcCSS(node.left, cssVar, isKnown, withPx, leftScalar) + " " + string(node.op) + " " + formatCalcCSS(node.right, cssVar, isKnown, withPx, rightScalar)
		}
		return formatCalcCSS(node.left, cssVar, isKnown, withPx, isScalarFactor) + " " + string(node.op) + " " + formatCalcCSS(node.right, cssVar, isKnown, withPx, isScalarFactor)
	default:
		return ""
	}
}

func CalcToCSSVars(expr string, cssVar func(string) string, isKnown func(string) bool, withPx bool) (string, bool) {
	ast, ok := parseCalcAST(expr)
	if !ok {
		return "", false
	}
	return "calc(" + formatCalcCSS(ast, cssVar, isKnown, withPx, false) + ")", true
}

func ExpandColorMixRefs(expr string, resolveRef func(string) (string, bool)) (string, bool) {
	if !IsColorMixExpr(expr) {
		return "", false
	}
	failed := false
	trimmed := jsonv.Trim(expr)
	out := reTokenExprRef.ReplaceAllStringFunc(trimmed, func(match string) string {
		name := match[1:]
		resolved, ok := resolveRef(name)
		if !ok || resolved == "" || strings.Contains(resolved, "$") {
			failed = true
			return match
		}
		return resolved
	})
	if failed {
		return "", false
	}
	return out, true
}

func ColorMixToCSSVars(expr string, cssVar func(string) string, isKnown func(string) bool) (string, bool) {
	if !IsColorMixExpr(expr) {
		return "", false
	}
	trimmed := jsonv.Trim(expr)
	out := reTokenExprRef.ReplaceAllStringFunc(trimmed, func(match string) string {
		name := match[1:]
		if isKnown(name) {
			return "var(" + cssVar(name) + ")"
		}
		return match
	})
	return out, true
}
