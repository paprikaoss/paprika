package core

import (
	"fmt"
	"math"
	"sort"

	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

const (
	VideoDefaultFPS = 24
	VideoMinFPS     = 1
	VideoMaxFPS     = 60
	VideoMaxFrames  = 300
	VideoMaxSide    = 1920
)

var animationNumericProps = []string{"x", "y", "width", "height", "rotation", "opacity", "scale"}

// AnimatedNodeProps mirrors AnimatedNodeProps in packages/core/src/animation.ts.
type AnimatedNodeProps struct {
	X        *float64
	Y        *float64
	Width    *float64
	Height   *float64
	Rotation *float64
	Opacity  *float64
	Scale    *float64
}

func (p AnimatedNodeProps) empty() bool {
	return p.X == nil && p.Y == nil && p.Width == nil && p.Height == nil && p.Rotation == nil && p.Opacity == nil && p.Scale == nil
}

// VideoFramePlan holds deterministic sampling metadata for exporting an animated frame.
type VideoFramePlan struct {
	DurationMs   int
	FPS          int
	Loop         bool
	FrameCount   int
	TimestampsMs []int
	DelayMs      int
}

// EvaluateEasing evaluates a deterministic easing curve for normalized time t in [0, 1].
func EvaluateEasing(easing string, t float64) float64 {
	if math.IsNaN(t) || math.IsInf(t, 0) || t <= 0 {
		return 0
	}
	if t >= 1 {
		return 1
	}
	if easing == "" {
		easing = "ease-out"
	}
	switch easing {
	case "linear":
		return t
	case "ease-in":
		return t * t * t
	case "ease-out":
		inv := 1 - t
		return 1 - inv*inv*inv
	case "ease-in-out":
		if t < 0.5 {
			return 4 * t * t * t
		}
		v := -2*t + 2
		return 1 - (v*v*v)/2
	case "spring":
		raw := func(u float64) float64 {
			return 1 - math.Exp(-6*u)*math.Cos(math.Pi*2*u)
		}
		end := raw(1)
		if end == 0 {
			return t
		}
		return raw(t) / end
	default:
		inv := 1 - t
		return 1 - inv*inv*inv
	}
}

func clampAnimatedProp(prop string, v float64) float64 {
	switch prop {
	case "opacity":
		return math.Min(1, math.Max(0, v))
	case "width", "height":
		return math.Max(0, v)
	case "scale":
		return math.Max(0.01, v)
	default:
		return v
	}
}

func objNumOK(o *jsonv.Object, k string) (float64, bool) {
	if o == nil {
		return 0, false
	}
	v, ok := o.Get(k)
	if !ok {
		return 0, false
	}
	f, ok := v.(float64)
	return f, ok
}

// SampleTrackAt samples a single animation track deterministically at timeMs.
func SampleTrackAt(track *jsonv.Object, timeMs float64) AnimatedNodeProps {
	var out AnimatedNodeProps
	if track == nil {
		return out
	}
	rawKfs := track.Arr("keyframes")
	if len(rawKfs) == 0 {
		return out
	}
	kfs := make([]*jsonv.Object, 0, len(rawKfs))
	for _, r := range rawKfs {
		if o, ok := r.(*jsonv.Object); ok {
			kfs = append(kfs, o)
		}
	}
	if len(kfs) == 0 {
		return out
	}
	sort.SliceStable(kfs, func(i, j int) bool {
		return kfs[i].Num("atMs") < kfs[j].Num("atMs")
	})

	setProp := func(prop string, v float64) {
		val := clampAnimatedProp(prop, v)
		switch prop {
		case "x":
			out.X = &val
		case "y":
			out.Y = &val
		case "width":
			out.Width = &val
		case "height":
			out.Height = &val
		case "rotation":
			out.Rotation = &val
		case "opacity":
			out.Opacity = &val
		case "scale":
			out.Scale = &val
		}
	}

	for _, prop := range animationNumericProps {
		var prev, next, first *jsonv.Object
		for _, kf := range kfs {
			if _, ok := objNumOK(kf, prop); !ok {
				continue
			}
			if first == nil {
				first = kf
			}
			at := kf.Num("atMs")
			if at <= timeMs {
				prev = kf
			}
			if at >= timeMs && next == nil {
				next = kf
			}
		}
		if first == nil {
			continue
		}
		if prev == nil {
			setProp(prop, first.Num(prop))
		} else if next == nil || prev == next || next.Num("atMs") <= prev.Num("atMs") {
			setProp(prop, prev.Num(prop))
		} else {
			span := next.Num("atMs") - prev.Num("atMs")
			ratio := (timeMs - prev.Num("atMs")) / span
			easing := next.Str("easing")
			if easing == "" {
				easing = prev.Str("easing")
			}
			eased := EvaluateEasing(easing, ratio)
			pv := prev.Num(prop)
			nv := next.Num(prop)
			setProp(prop, pv+(nv-pv)*eased)
		}
	}
	return out
}

// NormalizeAnimationTime normalizes playback time against durationMs and loop.
func NormalizeAnimationTime(anim *jsonv.Object, timeMs float64) float64 {
	dur := 1.0
	if anim != nil {
		if d := anim.Num("durationMs"); d > 1 {
			dur = d
		}
	}
	if math.IsNaN(timeMs) || math.IsInf(timeMs, 0) || timeMs <= 0 {
		return 0
	}
	if anim != nil && anim.Bool("loop") {
		if timeMs == dur {
			return dur
		}
		return math.Mod(timeMs, dur)
	}
	return math.Min(dur, timeMs)
}

// SampleFrameAnimation samples every valid track of frameID's animation at timeMs.
func SampleFrameAnimation(doc *Document, frameID string, timeMs float64) map[string]AnimatedNodeProps {
	frame := GetNode(doc, frameID)
	if frame == nil || frame.Str("type") != "frame" {
		return nil
	}
	anim := frame.Obj("animation")
	if anim == nil {
		return nil
	}
	tracks := anim.Arr("tracks")
	if len(tracks) == 0 {
		return nil
	}
	t := NormalizeAnimationTime(anim, timeMs)
	out := map[string]AnimatedNodeProps{}
	for _, rawTrack := range tracks {
		track, ok := rawTrack.(*jsonv.Object)
		if !ok {
			continue
		}
		nodeID := track.Str("nodeId")
		if nodeID == "" || GetNode(doc, nodeID) == nil {
			continue
		}
		sampled := SampleTrackAt(track, t)
		if sampled.empty() {
			continue
		}
		merged := out[nodeID]
		if sampled.X != nil {
			merged.X = sampled.X
		}
		if sampled.Y != nil {
			merged.Y = sampled.Y
		}
		if sampled.Width != nil {
			merged.Width = sampled.Width
		}
		if sampled.Height != nil {
			merged.Height = sampled.Height
		}
		if sampled.Rotation != nil {
			merged.Rotation = sampled.Rotation
		}
		if sampled.Opacity != nil {
			merged.Opacity = sampled.Opacity
		}
		if sampled.Scale != nil {
			merged.Scale = sampled.Scale
		}
		out[nodeID] = merged
	}
	return out
}

// PlanFrameAnimationVideo computes deterministic timestamps and validates caps for frameID.
func PlanFrameAnimationVideo(doc *Document, frameID string, fps int, loopOverride *bool) (VideoFramePlan, error) {
	frame := GetNode(doc, frameID)
	if frame == nil {
		return VideoFramePlan{}, fmt.Errorf(`node "%s" does not exist`, frameID)
	}
	if frame.Str("type") != "frame" {
		return VideoFramePlan{}, fmt.Errorf(`node "%s" is not a frame (got %q): video export requires an animated frame`, frameID, frame.Str("type"))
	}
	anim := frame.Obj("animation")
	if anim == nil || len(anim.Arr("tracks")) == 0 {
		return VideoFramePlan{}, fmt.Errorf(`frame "%s" has no animation tracks to export`, frameID)
	}
	if fps == 0 {
		fps = VideoDefaultFPS
	}
	if fps < VideoMinFPS || fps > VideoMaxFPS {
		return VideoFramePlan{}, fmt.Errorf("fps must be between %d and %d (got %d)", VideoMinFPS, VideoMaxFPS, fps)
	}
	dur := max(100, int(math.Round(anim.Num("durationMs"))))
	loop := anim.Bool("loop")
	if loopOverride != nil {
		loop = *loopOverride
	}
	frameCount := max(2, int(math.Round(float64(dur)*float64(fps)/1000.0)))
	if frameCount > VideoMaxFrames {
		return VideoFramePlan{}, fmt.Errorf(
			"animation would render %d frames (%dms at %d fps); the cap is %d frames (lower fps or shorten durationMs)",
			frameCount, dur, fps, VideoMaxFrames,
		)
	}
	timestamps := make([]int, frameCount)
	for i := range frameCount {
		if loop {
			timestamps[i] = int(math.Round(float64(i*dur) / float64(frameCount)))
		} else {
			timestamps[i] = int(math.Round(float64(i*dur) / float64(frameCount-1)))
		}
	}
	delayMs := max(1, int(math.Round(1000.0/float64(fps))))
	return VideoFramePlan{
		DurationMs:   dur,
		FPS:          fps,
		Loop:         loop,
		FrameCount:   frameCount,
		TimestampsMs: timestamps,
		DelayMs:      delayMs,
	}, nil
}

// FrameAnimationDocAt returns a shallow-cloned Document with frameID's animation at timeMs applied.
func FrameAnimationDocAt(doc *Document, frameID string, timeMs float64) *Document {
	sampled := SampleFrameAnimation(doc, frameID, timeMs)
	if len(sampled) == 0 {
		return doc
	}
	nodes := doc.Obj("nodes")
	if nodes == nil {
		return doc
	}
	nextNodes := nodes.Spread()
	for id, patch := range sampled {
		cur := nodes.Obj(id)
		if cur == nil {
			continue
		}
		cloned := cur.Spread()
		if patch.X != nil {
			cloned.Set("x", *patch.X)
		}
		if patch.Y != nil {
			cloned.Set("y", *patch.Y)
		}
		if patch.Opacity != nil {
			cloned.Set("opacity", *patch.Opacity)
		}
		if patch.Width != nil {
			if _, ok := objNumOK(cur, "width"); ok {
				cloned.Set("width", *patch.Width)
			}
		}
		if patch.Height != nil {
			if _, ok := objNumOK(cur, "height"); ok {
				cloned.Set("height", *patch.Height)
			}
		}
		if patch.Rotation != nil {
			if _, ok := objNumOK(cur, "rotation"); ok {
				cloned.Set("rotation", *patch.Rotation)
			}
		}
		if patch.Scale != nil && *patch.Scale != 1 {
			w0, okW := objNumOK(cloned, "width")
			h0, okH := objNumOK(cloned, "height")
			if okW && okH {
				w1 := math.Max(0.01, w0*(*patch.Scale))
				h1 := math.Max(0.01, h0*(*patch.Scale))
				if x0, okX := objNumOK(cloned, "x"); okX {
					cloned.Set("x", x0+(w0-w1)/2)
				}
				if y0, okY := objNumOK(cloned, "y"); okY {
					cloned.Set("y", y0+(h0-h1)/2)
				}
				cloned.Set("width", w1)
				cloned.Set("height", h1)
			}
		}
		nextNodes.Set(id, cloned)
	}
	nextDoc := doc.Spread()
	nextDoc.Set("nodes", nextNodes)
	return nextDoc
}
