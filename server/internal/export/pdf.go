package export

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"math"
	"strings"
	"unicode/utf16"

	"github.com/go-text/typesetting/font"
	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/phpdave11/gofpdf"
)

func WritePDF(doc *core.Document, rootID string, scale float64) (Result, error) {
	return WritePDFWithFonts(doc, rootID, scale, nil)
}

func WritePDFWithFonts(doc *core.Document, rootID string, scale float64, resolve FontResolver) (Result, error) {
	svg, err := core.ExportSVG(doc, rootID, nil)
	if err != nil {
		return Result{}, err
	}
	w := svg.Width * scale
	h := svg.Height * scale
	if w < 1 {
		w = 1
	}
	if h < 1 {
		h = 1
	}
	pdf := gofpdf.NewCustom(&gofpdf.InitType{
		UnitStr: "pt",
		Size:    gofpdf.SizeType{Wd: w, Ht: h},
	})
	pdf.SetMargins(0, 0, 0)
	pdf.SetAutoPageBreak(false, 0)
	reg, fontWarnings, err := registerPDFFonts(pdf, doc, rootID, resolve)
	if err != nil {
		return Result{}, err
	}
	pdf.AddPage()
	measure, err := core.MeasureFromLayout(doc, rootID)
	if err != nil {
		return Result{}, err
	}
	warnings := mergeWarnings(svg.Warnings, fontWarnings)
	layers, err := core.ExportSVGLayers(doc, rootID, &measure, pdfEffectNodes(doc, rootID))
	if err != nil {
		return Result{}, err
	}
	if err := paintPDF(doc, rootID, pdf, measure, scale, reg, layers); err != nil {
		return Result{}, err
	}
	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return Result{}, err
	}
	return Result{
		Data:     buf.Bytes(),
		Mime:     "application/pdf",
		Width:    int(math.Round(w)),
		Height:   int(math.Round(h)),
		Format:   FormatPDF,
		Warnings: warnings,
	}, nil
}

func mergeWarnings(groups ...[]string) []string {
	seen := map[string]bool{}
	var out []string
	for _, g := range groups {
		for _, w := range g {
			if w == "" || seen[w] {
				continue
			}
			seen[w] = true
			out = append(out, w)
		}
	}
	return out
}

type pdfFontEntry struct {
	pdfName     string
	outlineFace *font.Face
}

type pdfFonts struct {
	entries       map[fontUsageKey]pdfFontEntry
	fallbackInter map[int]string
	pdf           *gofpdf.Fpdf
}

func (pf *pdfFonts) ensureInterFallback(weight int) (string, error) {
	w := core.MatchInterWeight(float64(weight))
	if name, ok := pf.fallbackInter[w]; ok {
		return name, nil
	}
	raw, err := fontBytes(w)
	if err != nil {
		return "", err
	}
	name := fmt.Sprintf("InterFallback%d", w)
	pf.pdf.AddUTF8FontFromBytes(name, "", raw)
	pf.fallbackInter[w] = name
	return name, nil
}

func (pf *pdfFonts) lookup(family string, weight int, italic bool) pdfFontEntry {
	fam := core.FamilyName(family)
	if fam == "" {
		fam = "Inter"
	}
	if weight <= 0 {
		weight = 400
	}
	k := fontUsageKey{familyLower: strings.ToLower(fam), weight: weight, italic: italic}
	if e, ok := pf.entries[k]; ok {
		return e
	}
	// Fallback to matching non-italic or bundled Inter if a face wasn't pre-collected.
	if e, ok := pf.entries[fontUsageKey{familyLower: k.familyLower, weight: weight, italic: false}]; ok {
		return e
	}
	name, _ := pf.ensureInterFallback(weight)
	return pdfFontEntry{pdfName: name}
}

func registerPDFFonts(pdf *gofpdf.Fpdf, doc *core.Document, rootID string, resolve FontResolver) (pdfFonts, []string, error) {
	reg := pdfFonts{
		entries:       map[fontUsageKey]pdfFontEntry{},
		fallbackInter: map[int]string{},
		pdf:           pdf,
	}
	usages := collectFontUsage(doc, rootID)
	if len(usages) == 0 {
		return reg, nil, nil
	}
	ws := workspaceFontEntries(doc)
	var warnings []string
	nextID := 0

	for _, u := range usages {
		res, ok := resolveFontData(ws, u.cssFamily, u.key.weight, u.key.italic, resolve)
		if !ok {
			name, err := reg.ensureInterFallback(u.key.weight)
			if err != nil {
				return reg, warnings, err
			}
			reg.entries[u.key] = pdfFontEntry{pdfName: name}
			continue
		}
		if res.format == "woff2" {
			warnings = append(warnings, fmt.Sprintf(`font %q is WOFF2 and cannot be embedded in PDF (import TTF, OTF, or WOFF): fell back to Inter`, u.cssFamily))
			name, err := reg.ensureInterFallback(u.key.weight)
			if err != nil {
				return reg, warnings, err
			}
			reg.entries[u.key] = pdfFontEntry{pdfName: name}
			continue
		}
		if res.hasInfo && !fonts.EmbeddingAllowed(res.info) {
			if parsed, err := font.ParseTTF(bytes.NewReader(res.sfnt)); err == nil {
				reg.entries[u.key] = pdfFontEntry{outlineFace: font.NewFace(parsed.Font)}
				warnings = append(warnings, fmt.Sprintf(`font %q forbids embedding (OS/2 fsType=0x%04x, %s): converted text to vector outlines in PDF`, u.cssFamily, res.info.FSType, res.info.Embedding))
				continue
			}
			warnings = append(warnings, fmt.Sprintf(`font %q forbids embedding (OS/2 fsType=0x%04x, %s): fell back to Inter in PDF`, u.cssFamily, res.info.FSType, res.info.Embedding))
			name, err := reg.ensureInterFallback(u.key.weight)
			if err != nil {
				return reg, warnings, err
			}
			reg.entries[u.key] = pdfFontEntry{pdfName: name}
			continue
		}
		if res.hasInfo && res.info.NoSubsetting {
			if parsed, err := font.ParseTTF(bytes.NewReader(res.sfnt)); err == nil {
				reg.entries[u.key] = pdfFontEntry{outlineFace: font.NewFace(parsed.Font)}
				warnings = append(warnings, fmt.Sprintf(`font %q forbids subsetting (OS/2 fsType=0x%04x): converted text to vector outlines in PDF`, u.cssFamily, res.info.FSType))
				continue
			}
		}
		if !fonts.IsTrueType(res.sfnt) {
			if parsed, err := font.ParseTTF(bytes.NewReader(res.sfnt)); err == nil {
				reg.entries[u.key] = pdfFontEntry{outlineFace: font.NewFace(parsed.Font)}
				warnings = append(warnings, fmt.Sprintf(`font %q uses CFF outlines (OTF): converted text to vector outlines in PDF`, u.cssFamily))
				continue
			}
			name, err := reg.ensureInterFallback(u.key.weight)
			if err != nil {
				return reg, warnings, err
			}
			reg.entries[u.key] = pdfFontEntry{pdfName: name}
			continue
		}
		ttfBytes := res.sfnt
		if sub, subsetted, err := fonts.SubsetTTF(res.sfnt, sortedRunes(u.runes)); err == nil && subsetted {
			ttfBytes = sub
		}
		nextID++
		pdfName := fmt.Sprintf("f%d", nextID)
		pdf.AddUTF8FontFromBytes(pdfName, "", ttfBytes)
		if err := pdf.Error(); err != nil {
			return reg, warnings, fmt.Errorf("register PDF font %q: %w", u.cssFamily, err)
		}
		reg.entries[u.key] = pdfFontEntry{pdfName: pdfName}
	}
	return reg, warnings, nil
}

func hasBoxEffects(n *core.Node) bool {
	switch n.Str("type") {
	case "frame":
		if core.ContourPathOf(n) != nil {
			return false
		}
	case "rect", "ellipse":
	default:
		return false
	}
	if n.Obj("filter") != nil || n.Obj("backdropFilter") != nil || n.Obj("gradient") != nil {
		return true
	}
	v, _ := n.Get("shadow")
	switch s := v.(type) {
	case []any:
		return len(s) > 0
	case nil:
		return false
	default:
		return true
	}
}

func pdfEffectNodes(doc *core.Document, rootID string) []string {
	var ids []string
	var visit func(id string)
	visit = func(id string) {
		n := core.GetNode(doc, id)
		if n == nil || !n.Bool("visible") {
			return
		}
		if hasBoxEffects(n) {
			ids = append(ids, id)
		}
		for _, c := range n.Strings("children") {
			visit(c)
		}
	}
	switch {
	case rootID != "":
		visit(rootID)
	case core.FirstPage(doc) != nil:
		visit(core.FirstPage(doc).Str("id"))
	}
	return ids
}

func drawPDFLayer(pdf *gofpdf.Fpdf, id string, layer core.SVGLayer, scale float64) error {
	px := math.Max(2, scale*2)
	r := layer.Region
	w := int(math.Ceil(r[2] * px))
	h := int(math.Ceil(r[3] * px))
	if w < 1 || h < 1 {
		return nil
	}
	if w > 8192 || h > 8192 {
		k := 8192 / float64(max(w, h))
		w, h = max(1, int(float64(w)*k)), max(1, int(float64(h)*k))
	}
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	if err := compositeSVG(img, prepareSVGForLayers(layer.SVG)); err != nil {
		return err
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return err
	}
	opts := gofpdf.ImageOptions{ImageType: "PNG", AllowNegativePosition: true}
	name := "fx-" + id
	pdf.RegisterImageOptionsReader(name, opts, &buf)
	pdf.ImageOptions(name, r[0]*scale, r[1]*scale, r[2]*scale, r[3]*scale, false, opts, 0, "")
	return nil
}

func paintPDF(doc *core.Document, rootID string, pdf *gofpdf.Fpdf, measure core.Measure, scale float64, fonts pdfFonts, layers map[string]core.SVGLayer) error {
	var walk func(id string, clip *[4]float64, textOnly bool) error
	walk = func(id string, clip *[4]float64, textOnly bool) error {
		n := core.GetNode(doc, id)
		if n == nil || !n.Bool("visible") {
			return nil
		}
		box, ok := measure.Boxes[n.Str("id")]
		if !ok && n.Str("type") != "page" {
			return nil
		}
		typ := n.Str("type")
		switch typ {
		case "page":
			for _, c := range n.Strings("children") {
				if err := walk(c, clip, textOnly); err != nil {
					return err
				}
			}
			return nil
		case "group":
			for _, c := range n.Strings("children") {
				if err := walk(c, clip, textOnly); err != nil {
					return err
				}
			}
			return nil
		}
		layer, isLayer := layers[n.Str("id")]
		switch {
		case textOnly:
			if typ == "text" || typ == "shape" {
				drawPDFText(doc, n, pdf, measure, box, scale, fonts)
			}
		case isLayer:
			if err := drawPDFLayer(pdf, n.Str("id"), layer, scale); err != nil {
				return err
			}
		case typ == "frame" || typ == "rect":
			drawPDFRect(doc, n, pdf, box, scale)
		case typ == "ellipse":
			drawPDFEllipse(doc, n, pdf, box, scale)
		case typ == "path" || typ == "connector":
			drawPDFPath(doc, n, pdf, box, scale)
		case typ == "text" || typ == "shape":
			if typ == "shape" {
				drawPDFShape(doc, n, pdf, box, scale)
			}
			drawPDFText(doc, n, pdf, measure, box, scale, fonts)
		}
		childText := textOnly || (isLayer && n.Obj("filter") != nil)
		if typ == "frame" && core.IsContainer(typ) {
			var nextClip *[4]float64
			if n.Bool("clip") {
				b := [4]float64{box[0] * scale, box[1] * scale, box[2] * scale, box[3] * scale}
				nextClip = &b
				pdf.ClipRect(b[0], b[1], b[2], b[3], false)
			}
			for _, c := range n.Strings("children") {
				if err := walk(c, nextClip, childText); err != nil {
					return err
				}
			}
			if nextClip != nil {
				pdf.ClipEnd()
			}
		}
		return nil
	}
	if rootID != "" {
		return walk(rootID, nil, false)
	}
	if page := core.FirstPage(doc); page != nil {
		return walk(page.Str("id"), nil, false)
	}
	for _, id := range doc.Strings("rootIds") {
		if err := walk(id, nil, false); err != nil {
			return err
		}
	}
	return nil
}

func pdfPaint(pdf *gofpdf.Fpdf, fill, stroke bool, fa, sa float64, draw func(style string)) {
	switch {
	case fill && stroke && fa != sa:
		pdf.SetAlpha(fa, "Normal")
		draw("F")
		pdf.SetAlpha(sa, "Normal")
		draw("D")
	case fill && stroke:
		pdf.SetAlpha(fa, "Normal")
		draw("FD")
	case fill:
		pdf.SetAlpha(fa, "Normal")
		draw("F")
	case stroke:
		pdf.SetAlpha(sa, "Normal")
		draw("D")
	default:
		return
	}
	pdf.SetAlpha(1, "Normal")
}

func pdfFillStroke(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf) (fill bool, stroke bool, fa, sa float64) {
	mode := core.ModeOf(doc, n)
	if v, ok := n.Get("fill"); ok && v != nil && fmt.Sprint(v) != "" && fmt.Sprint(v) != "none" {
		if c, ok := core.ParseColor(fmt.Sprint(core.ResolveValue(doc, v, mode))); ok && c.A > 0 {
			pdf.SetFillColor(int(c.R), int(c.G), int(c.B))
			fill = true
			fa = c.A
		}
	}
	if st := n.Obj("stroke"); st != nil && st.Num("width") > 0 {
		sc, _ := st.Get("color")
		if c, ok := core.ParseColor(fmt.Sprint(core.ResolveValue(doc, sc, mode))); ok && c.A > 0 {
			pdf.SetDrawColor(int(c.R), int(c.G), int(c.B))
			pdf.SetLineWidth(st.Num("width"))
			stroke = true
			sa = c.A
		}
	}
	return
}

func drawPDFRect(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf, box [4]float64, scale float64) {
	fill, stroke, fa, sa := pdfFillStroke(doc, n, pdf)
	if !fill && !stroke {
		return
	}
	x, y, w, h := box[0]*scale, box[1]*scale, box[2]*scale, box[3]*scale
	r := math.Min(n.Num("radius")*scale, math.Min(w/2, h/2))
	pdfPaint(pdf, fill, stroke, fa, sa, func(style string) {
		if r > 0 {
			pdf.RoundedRect(x, y, w, h, r, "1234", style)
		} else {
			pdf.Rect(x, y, w, h, style)
		}
	})
}

func drawPDFEllipse(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf, box [4]float64, scale float64) {
	fill, stroke, fa, sa := pdfFillStroke(doc, n, pdf)
	if !fill && !stroke {
		return
	}
	x, y, w, h := box[0]*scale, box[1]*scale, box[2]*scale, box[3]*scale
	pdfPaint(pdf, fill, stroke, fa, sa, func(style string) {
		pdf.Ellipse(x+w/2, y+h/2, w/2, h/2, 0, style)
	})
}

func drawPDFShape(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf, box [4]float64, scale float64) {
	switch n.Str("shape") {
	case "ellipse":
		drawPDFEllipse(doc, n, pdf, box, scale)
	default:
		drawPDFRect(doc, n, pdf, box, scale)
	}
}

func drawPDFPath(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf, box [4]float64, scale float64) {
	d := n.Str("d")
	if d == "" {
		return
	}
	fill, stroke, fa, sa := pdfFillStroke(doc, n, pdf)
	if n.Str("type") == "path" {
		if v, ok := n.Get("fill"); ok && fmt.Sprint(v) != "" && fmt.Sprint(v) != "none" {
			mode := core.ModeOf(doc, n)
			if c, ok := core.ParseColor(fmt.Sprint(core.ResolveValue(doc, v, mode))); ok && c.A > 0 {
				pdf.SetFillColor(int(c.R), int(c.G), int(c.B))
				fill = true
				fa = c.A
			}
		}
	}
	ox, oy := box[0]*scale, box[1]*scale
	pdf.SetLineCapStyle("round")
	pdf.SetLineJoinStyle("round")
	pdfPaint(pdf, fill, stroke, fa, sa, func(style string) {
		writeSVGPath(pdf, d, ox, oy, scale, style)
	})
}

func writeSVGPath(pdf *gofpdf.Fpdf, d string, ox, oy, scale float64, style string) {
	tokens := tokenizePath(d)
	i := 0
	var cx, cy, sx, sy float64
	cmd := ' '
	for i < len(tokens) {
		t := tokens[i]
		if len(t) == 1 && strings.ContainsAny(t, "MmLlHhVvCcSsQqTtAaZz") {
			cmd = rune(t[0])
			i++
			continue
		}
		num := func() float64 {
			if i >= len(tokens) {
				return 0
			}
			v := jsonv.ParseFloat(tokens[i])
			i++
			return v
		}
		rel := cmd >= 'a' && cmd <= 'z'
		switch cmd {
		case 'M', 'm':
			x, y := num()*scale, num()*scale
			if rel {
				x += cx
				y += cy
			}
			cx, cy, sx, sy = x, y, x, y
			pdf.MoveTo(ox+cx, oy+cy)
			cmd = 'L'
			if rel {
				cmd = 'l'
			}
		case 'L', 'l':
			x, y := num()*scale, num()*scale
			if rel {
				x += cx
				y += cy
			}
			cx, cy = x, y
			pdf.LineTo(ox+cx, oy+cy)
		case 'H', 'h':
			x := num() * scale
			if rel {
				x += cx
			}
			cx = x
			pdf.LineTo(ox+cx, oy+cy)
		case 'V', 'v':
			y := num() * scale
			if rel {
				y += cy
			}
			cy = y
			pdf.LineTo(ox+cx, oy+cy)
		case 'C', 'c':
			x1, y1 := num()*scale, num()*scale
			x2, y2 := num()*scale, num()*scale
			x, y := num()*scale, num()*scale
			if rel {
				x1 += cx
				y1 += cy
				x2 += cx
				y2 += cy
				x += cx
				y += cy
			}
			pdf.CurveBezierCubicTo(ox+x1, oy+y1, ox+x2, oy+y2, ox+x, oy+y)
			cx, cy = x, y
		case 'Z', 'z':
			pdf.LineTo(ox+sx, oy+sy)
			cx, cy = sx, sy
		default:
			i++
		}
	}
	pdf.DrawPath(style)
}

func tokenizePath(d string) []string {
	d = strings.ReplaceAll(d, ",", " ")
	var out []string
	var cur strings.Builder
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
		}
	}
	for _, r := range d {
		switch {
		case r == '-' || r == '+' || r == '.' || (r >= '0' && r <= '9') || r == 'e' || r == 'E':
			if (r == '-' || r == '+') && cur.Len() > 0 {
				prev := cur.String()
				last := prev[len(prev)-1]
				if last != 'e' && last != 'E' {
					flush()
				}
			}
			cur.WriteRune(r)
		case (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z'):
			flush()
			out = append(out, string(r))
		default:
			flush()
		}
	}
	flush()
	return out
}

func drawPDFText(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf, measure core.Measure, box [4]float64, scale float64, fnts pdfFonts) {
	text := n.Str("text")
	if text == "" {
		return
	}
	mode := core.ModeOf(doc, n)
	fsv, _ := n.Get("fontSize")
	fs := core.ResolveValue(doc, fsv, mode)
	size, isNum := fs.(float64)
	if !isNum {
		size = jsonv.ParseFloat(fmt.Sprint(fs))
		if math.IsNaN(size) || size == 0 {
			size = 16
		}
	}
	fwRaw, _ := n.Get("fontWeight")
	weight := int(core.ResolvedFontWeight(doc, fwRaw, mode))
	famRaw, _ := n.Get("fontFamily")
	family := core.ResolvedFontFamily(doc, famRaw, mode)
	lsRaw, _ := n.Get("letterSpacing")
	letterSpacing, _ := core.ResolveLength(doc, lsRaw, mode)

	colorV, _ := n.Get("color")
	col, ok := core.ParseColor(fmt.Sprint(core.ResolveValue(doc, colorV, mode)))
	if !ok {
		col = core.RGBA{R: 0, G: 0, B: 0, A: 1}
	}
	lh := n.Num("lineHeight")
	if lh == 0 {
		lh = 1.4
	}
	lineH := lh * size * scale
	ox, oy := box[0]*scale, box[1]*scale
	w, h := box[2]*scale, box[3]*scale
	lines := strings.Split(text, "\n")
	align := n.Str("textAlign")
	if align == "" {
		align = "left"
	}
	top := (h - float64(len(lines))*lineH) / 2
	if n.Str("type") == "text" {
		top = 0
	}
	if n.Str("type") == "text" && len(n.Arr("runs")) > 0 {
		drawPDFRich(doc, n, pdf, fnts, family, text, ox, oy, w, size, weight, letterSpacing, col, lh, scale, align)
		return
	}
	entry := fnts.lookup(family, weight, false)
	if entry.outlineFace != nil {
		pdf.SetFillColor(int(col.R), int(col.G), int(col.B))
		if col.A < 1 {
			pdf.SetAlpha(col.A, "Normal")
			defer pdf.SetAlpha(1, "Normal")
		}
		for k, line := range lines {
			if line == "" {
				continue
			}
			shaped := fonts.ShapeLineOutlines(entry.outlineFace, line, size*scale, letterSpacing*scale)
			ax := 0.0
			switch align {
			case "center":
				ax = (w - shaped.AdvancePx) / 2
			case "right":
				ax = w - shaped.AdvancePx
			}
			baseline := top + float64(k)*lineH + (lineH-size*scale)/2 + size*scale*0.8
			shaped.DrawPDF(pdf, ox+ax, oy+baseline)
		}
		return
	}
	pdf.SetTextColor(int(col.R), int(col.G), int(col.B))
	pdf.SetFont(entry.pdfName, "", size*scale)
	for k, line := range lines {
		if line == "" {
			continue
		}
		tw := pdf.GetStringWidth(line)
		ax := 0.0
		switch align {
		case "center":
			ax = (w - tw) / 2
		case "right":
			ax = w - tw
		}
		baseline := top + float64(k)*lineH + (lineH-size*scale)/2 + size*scale*0.8
		pdf.Text(ox+ax, oy+baseline, line)
	}
}

func drawPDFRich(doc *core.Document, n *core.Node, pdf *gofpdf.Fpdf, fnts pdfFonts, family, text string, ox, oy, w, baseSize float64, baseWeight int, letterSpacing float64, base core.RGBA, lineHeight, scale float64, align string) {
	mode := core.ModeOf(doc, n)
	abs := 0
	top := 0.0
	for line := range strings.SplitSeq(text, "\n") {
		units := len(utf16.Encode([]rune(line)))
		sizeL := baseSize
		for _, item := range n.Arr("runs") {
			o, ok := item.(*jsonv.Object)
			if !ok {
				continue
			}
			fs, ok := o.Get("fontSize")
			if !ok || int(o.Num("end")) <= abs || int(o.Num("start")) >= abs+units {
				continue
			}
			if s := resolvedExportSize(doc, fs, mode, baseSize); s > sizeL {
				sizeL = s
			}
		}
		lineH := lineHeight * sizeL * scale
		if line != "" {
			pieces := core.PiecesInRange(line, abs, n.Arr("runs"))
			type piecePlan struct {
				entry  pdfFontEntry
				sz     float64
				col    core.RGBA
				width  float64
				shaped fonts.ShapedOutlines
				text   string
			}
			plans := make([]piecePlan, len(pieces))
			total := 0.0
			for i, p := range pieces {
				sz, wt, it, colr := baseSize, baseWeight, false, base
				if p.Run != nil {
					if fs, ok := p.Run.Get("fontSize"); ok {
						sz = resolvedExportSize(doc, fs, mode, baseSize)
					}
					if fw, ok := p.Run.Get("fontWeight"); ok {
						wt = int(core.ResolvedFontWeight(doc, fw, mode))
					}
					it = p.Run.Bool("italic")
					if c, ok := p.Run.Get("color"); ok {
						if parsed, ok := core.ParseColor(fmt.Sprint(core.ResolveValue(doc, c, mode))); ok {
							colr = parsed
						}
					}
				}
				entry := fnts.lookup(family, wt, it)
				pl := piecePlan{entry: entry, sz: sz, col: colr, text: p.Text}
				if entry.outlineFace != nil {
					pl.shaped = fonts.ShapeLineOutlines(entry.outlineFace, p.Text, sz*scale, letterSpacing*scale)
					pl.width = pl.shaped.AdvancePx
				} else {
					pdf.SetFont(entry.pdfName, "", sz*scale)
					pl.width = pdf.GetStringWidth(p.Text)
				}
				plans[i] = pl
				total += pl.width
			}
			ax := 0.0
			switch align {
			case "center":
				ax = (w - total) / 2
			case "right":
				ax = w - total
			}
			x := ox + ax
			baseline := oy + top + (lineH-sizeL*scale)/2 + sizeL*scale*0.8
			for _, pl := range plans {
				if pl.entry.outlineFace != nil {
					pdf.SetFillColor(int(pl.col.R), int(pl.col.G), int(pl.col.B))
					if pl.col.A < 1 {
						pdf.SetAlpha(pl.col.A, "Normal")
					}
					pl.shaped.DrawPDF(pdf, x, baseline)
					if pl.col.A < 1 {
						pdf.SetAlpha(1, "Normal")
					}
				} else {
					pdf.SetTextColor(int(pl.col.R), int(pl.col.G), int(pl.col.B))
					pdf.SetFont(pl.entry.pdfName, "", pl.sz*scale)
					pdf.Text(x, baseline, pl.text)
				}
				x += pl.width
			}
		}
		top += lineH
		abs += units + 1
	}
}
