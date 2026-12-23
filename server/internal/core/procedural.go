package core

import (
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const proceduralTileSize = 64

type ProceduralRGBA struct {
	R float64
	G float64
	B float64
	A float64
}

type MeshSamplePoint struct {
	X     float64
	Y     float64
	Color ProceduralRGBA
}

var (
	proceduralMu    sync.RWMutex
	proceduralCache = map[string]string{}
)

func cachedProcedural(key string, build func() string) string {
	proceduralMu.RLock()
	if hit, ok := proceduralCache[key]; ok {
		proceduralMu.RUnlock()
		return hit
	}
	proceduralMu.RUnlock()
	val := build()
	proceduralMu.Lock()
	if len(proceduralCache) >= 64 {
		for k := range proceduralCache {
			delete(proceduralCache, k)
			break
		}
	}
	proceduralCache[key] = val
	proceduralMu.Unlock()
	return val
}

func clampByte(v float64) byte {
	n := int(math.Floor(v + 0.5))
	if n <= 0 {
		return 0
	}
	if n >= 255 {
		return 255
	}
	return byte(n)
}

func keyNum(n float64) string {
	return strconv.FormatInt(int64(math.Round(n*10_000)), 10)
}

func keyColor(c ProceduralRGBA) string {
	return strconv.Itoa(int(clampByte(c.R))) + "," +
		strconv.Itoa(int(clampByte(c.G))) + "," +
		strconv.Itoa(int(clampByte(c.B))) + "," +
		strconv.FormatInt(int64(math.Round(clamp01(c.A)*1000)), 10)
}

// MeshDataURI generates a deterministic 64×64 RGBA PNG data URI of a smooth multi-point
// mesh gradient using inverse-distance Shepard interpolation. Byte-identical with TS meshDataURI.
func MeshDataURI(points []MeshSamplePoint, smoothness float64, opacity float64) string {
	op := clamp01(opacity)
	if len(points) == 0 || op <= 0 {
		return ""
	}
	pwr := math.Max(0.5, math.Min(6, smoothness))
	var kb strings.Builder
	kb.WriteString("mesh:")
	kb.WriteString(keyNum(pwr))
	kb.WriteByte(':')
	kb.WriteString(keyNum(op))
	kb.WriteByte(':')
	for i, pt := range points {
		if i > 0 {
			kb.WriteByte('|')
		}
		kb.WriteString(keyNum(pt.X))
		kb.WriteByte('_')
		kb.WriteString(keyNum(pt.Y))
		kb.WriteByte('_')
		kb.WriteString(keyColor(pt.Color))
	}
	return cachedProcedural(kb.String(), func() string {
		const size = proceduralTileSize
		rgba := make([]byte, size*size*4)
		idx := 0
		for py := range size {
			v := (float64(py) + 0.5) / size
			for px := range size {
				u := (float64(px) + 0.5) / size
				var wSum, rSum, gSum, bSum, aSum float64
				for _, pt := range points {
					dx := u - pt.X
					dy := v - pt.Y
					w := 1.0 / math.Pow(dx*dx+dy*dy+0.0025, pwr)
					a := clamp01(pt.Color.A)
					wSum += w
					rSum += w * pt.Color.R * a
					gSum += w * pt.Color.G * a
					bSum += w * pt.Color.B * a
					aSum += w * a
				}
				var a, r, g, b float64
				if wSum > 0 {
					a = aSum / wSum
				}
				if a > 1e-6 && aSum > 0 {
					r = rSum / aSum
					g = gSum / aSum
					b = bSum / aSum
				}
				rgba[idx] = clampByte(r)
				rgba[idx+1] = clampByte(g)
				rgba[idx+2] = clampByte(b)
				rgba[idx+3] = clampByte(a * op * 255)
				idx += 4
			}
		}
		return encodeRGBAPngDataURI(size, rgba)
	})
}

func jsRound(v float64) int {
	return int(math.Floor(v + 0.5))
}

func halftoneLattice(angleDeg float64) (kx, ky int, scale float64) {
	rad := angleDeg * math.Pi / 180
	kx = jsRound(math.Cos(rad) * 2)
	ky = jsRound(math.Sin(rad) * 2)
	if kx == 0 && ky == 0 {
		kx = 2
	}
	return kx, ky, math.Hypot(float64(kx), float64(ky))
}

// HalftoneDataURI generates a deterministic 64×64 seamlessly tileable RGBA PNG data URI
// of a halftone screen (dot, line, or diamond). Byte-identical with TS halftoneDataURI.
func HalftoneDataURI(fg ProceduralRGBA, bg *ProceduralRGBA, shape string, density float64, angleDeg float64, opacity float64) string {
	op := clamp01(opacity)
	if op <= 0 {
		return ""
	}
	den := math.Max(0.05, math.Min(0.95, density))
	kx, ky, scale := halftoneLattice(angleDeg)
	bgKey := "none"
	if bg != nil {
		bgKey = keyColor(*bg)
	}
	key := "ht:" + shape + ":" + strconv.Itoa(kx) + "," + strconv.Itoa(ky) + ":" + keyNum(den) + ":" + keyNum(op) + ":" + keyColor(fg) + ":" + bgKey
	return cachedProcedural(key, func() string {
		const size = proceduralTileSize
		rgba := make([]byte, size*size*4)
		aa := scale / size
		fgA := clamp01(fg.A)
		var bgA, bgR, bgG, bgB float64
		if bg != nil {
			bgA = clamp01(bg.A)
			bgR, bgG, bgB = bg.R, bg.G, bg.B
		}
		radDot := math.Sqrt(den / math.Pi)
		radDia := math.Sqrt(den / 2)
		radLine := den * 0.5
		fkx, fky := float64(kx), float64(ky)
		idx := 0
		for py := range size {
			v := (float64(py) + 0.5) / size
			for px := range size {
				u := (float64(px) + 0.5) / size
				su := u*fkx + v*fky
				sv := -u*fky + v*fkx
				fu := su - math.Floor(su) - 0.5
				fv := sv - math.Floor(sv) - 0.5
				var dist float64
				switch shape {
				case "diamond":
					dist = math.Abs(fu) + math.Abs(fv) - radDia
				case "line":
					dist = math.Abs(fv) - radLine
				default:
					dist = math.Hypot(fu, fv) - radDot
				}
				cov := clamp01(0.5 - dist/aa)
				srcA := fgA * cov
				outA := srcA + bgA*(1-srcA)
				var r, g, b float64
				if outA > 1e-6 {
					r = (fg.R*srcA + bgR*bgA*(1-srcA)) / outA
					g = (fg.G*srcA + bgG*bgA*(1-srcA)) / outA
					b = (fg.B*srcA + bgB*bgA*(1-srcA)) / outA
				}
				rgba[idx] = clampByte(r)
				rgba[idx+1] = clampByte(g)
				rgba[idx+2] = clampByte(b)
				rgba[idx+3] = clampByte(outA * op * 255)
				idx += 4
			}
		}
		return encodeRGBAPngDataURI(size, rgba)
	})
}

func hash2D(ix, iy, seed int32) float64 {
	h := uint32(ix*374761393 + iy*668265263 + seed*1442695041)
	h = (h ^ (h >> 13)) * 1274126177
	h ^= h >> 16
	return float64(h) / 4294967295.0
}

func valueNoise2D(x, y float64, seed int32) float64 {
	ix := int32(math.Floor(x))
	iy := int32(math.Floor(y))
	fx := x - float64(ix)
	fy := y - float64(iy)
	sx := fx * fx * (3 - 2*fx)
	sy := fy * fy * (3 - 2*fy)
	n00 := hash2D(ix, iy, seed)
	n10 := hash2D(ix+1, iy, seed)
	n01 := hash2D(ix, iy+1, seed)
	n11 := hash2D(ix+1, iy+1, seed)
	nx0 := n00 + (n10-n00)*sx
	nx1 := n01 + (n11-n01)*sx
	return nx0 + (nx1-nx0)*sy
}

func fbm2D(x, y float64, seed int32) float64 {
	return 0.65*valueNoise2D(x, y, seed) + 0.35*valueNoise2D(x*2+5.2, y*2+1.3, seed+17)
}

// WarpDataURI generates a deterministic 64×64 RGBA PNG data URI of a procedural domain-warped
// shader (fluid, wave, or swirl). Byte-identical with TS warpDataURI.
func WarpDataURI(colors []ProceduralRGBA, style string, amplitude, frequency float64, seed int, opacity float64) string {
	op := clamp01(opacity)
	if len(colors) < 2 || op <= 0 {
		return ""
	}
	amp := math.Max(0, math.Min(2, amplitude))
	freq := math.Max(0.5, math.Min(8, frequency))
	s := int32(seed)
	var kb strings.Builder
	kb.WriteString("warp:")
	kb.WriteString(style)
	kb.WriteByte(':')
	kb.WriteString(keyNum(amp))
	kb.WriteByte(':')
	kb.WriteString(keyNum(freq))
	kb.WriteByte(':')
	kb.WriteString(strconv.Itoa(int(s)))
	kb.WriteByte(':')
	kb.WriteString(keyNum(op))
	kb.WriteByte(':')
	for i, c := range colors {
		if i > 0 {
			kb.WriteByte('|')
		}
		kb.WriteString(keyColor(c))
	}
	return cachedProcedural(kb.String(), func() string {
		const size = proceduralTileSize
		rgba := make([]byte, size*size*4)
		nColors := len(colors)
		swirlLobes := math.Max(1, math.Floor(freq+0.5))
		fs := float64(s)
		idx := 0
		for py := range size {
			v := (float64(py) + 0.5) / size
			for px := range size {
				u := (float64(px) + 0.5) / size
				var t float64
				switch style {
				case "wave":
					wx := u + amp*0.25*math.Sin(v*math.Pi*2*freq+fs)
					wy := v + amp*0.25*math.Cos(u*math.Pi*2*freq+fs*1.7)
					t = 0.5 + 0.5*math.Sin((wx+wy)*math.Pi*freq)
				case "swirl":
					dx := u - 0.5
					dy := v - 0.5
					r := math.Hypot(dx, dy)
					theta := math.Atan2(dy, dx) + amp*4*math.Exp(-r*2.2)*freq + fs*0.37
					t = 0.5 + 0.5*math.Sin(theta*swirlLobes+r*6)
				default:
					qx := fbm2D(u*freq, v*freq, s)
					qy := fbm2D(u*freq+3.1, v*freq+7.4, s+31)
					t = fbm2D(u*freq+amp*2.2*qx, v*freq+amp*2.2*qy, s+59)
				}
				scaled := clamp01(t) * float64(nColors-1)
				seg := min(int(math.Floor(scaled)), nColors-2)
				frac := scaled - float64(seg)
				c0 := colors[seg]
				c1 := colors[seg+1]
				a0 := clamp01(c0.A)
				a1 := clamp01(c1.A)
				a := a0 + (a1-a0)*frac
				var r, g, b float64
				if a > 1e-6 {
					r = (c0.R*a0*(1-frac) + c1.R*a1*frac) / a
					g = (c0.G*a0*(1-frac) + c1.G*a1*frac) / a
					b = (c0.B*a0*(1-frac) + c1.B*a1*frac) / a
				}
				rgba[idx] = clampByte(r)
				rgba[idx+1] = clampByte(g)
				rgba[idx+2] = clampByte(b)
				rgba[idx+3] = clampByte(a * op * 255)
				idx += 4
			}
		}
		return encodeRGBAPngDataURI(size, rgba)
	})
}

func resolveLayerRGBA(doc *Document, raw any, mode string) ProceduralRGBA {
	css := jsString(ResolveValue(doc, raw, mode))
	if c, ok := ParseColor(css); ok {
		return ProceduralRGBA(c)
	}
	return ProceduralRGBA{R: 0, G: 0, B: 0, A: 1}
}

type proceduralLayerOut struct {
	uri      string
	tiled    bool
	tileSize float64
}

func proceduralLayerRender(doc *Document, layer *jsonv.Object, mode string, opacity float64) (proceduralLayerOut, bool) {
	switch layer.Str("kind") {
	case "mesh":
		rawPts := layer.Arr("points")
		pts := make([]MeshSamplePoint, 0, len(rawPts))
		for _, item := range rawPts {
			po, ok := item.(*jsonv.Object)
			if !ok {
				continue
			}
			cv, _ := po.Get("color")
			pts = append(pts, MeshSamplePoint{
				X:     po.Num("x"),
				Y:     po.Num("y"),
				Color: resolveLayerRGBA(doc, cv, mode),
			})
		}
		sm := 2.0
		if v, ok := layer.Get("smoothness"); ok {
			if f, ok := v.(float64); ok {
				sm = f
			}
		}
		uri := MeshDataURI(pts, sm, opacity)
		if uri == "" {
			return proceduralLayerOut{}, false
		}
		return proceduralLayerOut{uri: uri}, true
	case "halftone":
		cv, hasC := layer.Get("color")
		if !hasC {
			cv = "#000000"
		}
		fg := resolveLayerRGBA(doc, cv, mode)
		var bg *ProceduralRGBA
		if bv, ok := layer.Get("background"); ok && bv != nil {
			c := resolveLayerRGBA(doc, bv, mode)
			bg = &c
		}
		shape := layer.Str("shape")
		if shape == "" {
			shape = "dot"
		}
		size := 12.0
		if v, ok := layer.Get("size"); ok {
			if f, ok := v.(float64); ok {
				size = f
			}
		}
		density := 0.45
		if v, ok := layer.Get("density"); ok {
			if f, ok := v.(float64); ok {
				density = f
			}
		}
		angle := 45.0
		if v, ok := layer.Get("angle"); ok {
			if f, ok := v.(float64); ok {
				angle = f
			}
		}
		uri := HalftoneDataURI(fg, bg, shape, density, angle, opacity)
		if uri == "" {
			return proceduralLayerOut{}, false
		}
		_, _, scale := halftoneLattice(angle)
		return proceduralLayerOut{uri: uri, tiled: true, tileSize: round2(size * scale)}, true
	case "warp":
		rawCols := layer.Arr("colors")
		cols := make([]ProceduralRGBA, 0, len(rawCols))
		for _, cv := range rawCols {
			cols = append(cols, resolveLayerRGBA(doc, cv, mode))
		}
		style := layer.Str("style")
		if style == "" {
			style = "fluid"
		}
		amp := 0.45
		if v, ok := layer.Get("amplitude"); ok {
			if f, ok := v.(float64); ok {
				amp = f
			}
		}
		freq := 2.0
		if v, ok := layer.Get("frequency"); ok {
			if f, ok := v.(float64); ok {
				freq = f
			}
		}
		seed := 1
		if v, ok := layer.Get("seed"); ok {
			if f, ok := v.(float64); ok {
				seed = int(f)
			}
		}
		uri := WarpDataURI(cols, style, amp, freq, seed, opacity)
		if uri == "" {
			return proceduralLayerOut{}, false
		}
		return proceduralLayerOut{uri: uri}, true
	default:
		return proceduralLayerOut{}, false
	}
}
