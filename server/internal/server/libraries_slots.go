package server

import "github.com/paprikaoss/paprika/server/internal/core"

// derivedKeys are the fields a node keeps but a `create` refuses, because they follow other nodes: a group's size follows
// its children and a connector's geometry follows its ends. A copy leaves them out and the document derives them again.
var derivedKeys = map[string]map[string]bool{
	"group":     {"width": true, "height": true},
	"connector": {"x": true, "y": true, "width": true, "height": true, "d": true},
}

func derivedKey(typ, key string) bool { return derivedKeys[typ][key] }

// slotContent is the nodes that the instances under roots fill their slots with and that lie outside every root (pieces
// kept elsewhere on the page, such as a sheet of icons): a copy of those roots needs them too, or its slots point to
// nothing. It follows the slots of the pieces themselves, skips the copies an instance generates, and keeps only the
// outermost node when one piece holds another, in the order they are found.
func slotContent(doc *core.Document, roots []string) []string {
	inside := func(id string, among []string) bool {
		for _, r := range among {
			if id == r || underNode(doc, id, r) {
				return true
			}
		}
		return false
	}
	seen := map[string]bool{}
	var found []string
	queue := append([]string{}, roots...)
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		for _, nid := range subtree(doc, id) {
			n := core.GetNode(doc, nid)
			if n == nil || n.Has("sourceId") {
				continue
			}
			slots := n.Obj("slots")
			if slots == nil {
				continue
			}
			for _, name := range slots.Keys() {
				for _, ref := range slots.Strings(name) {
					if seen[ref] || core.GetNode(doc, ref) == nil || inside(ref, roots) || enclosingComponent(doc, ref) != "" {
						continue
					}
					seen[ref] = true
					found = append(found, ref)
					queue = append(queue, ref)
				}
			}
		}
	}
	var out []string
	for _, id := range found {
		others := []string{}
		for _, o := range found {
			if o != id {
				others = append(others, o)
			}
		}
		if !inside(id, others) {
			out = append(out, id)
		}
	}
	return out
}

// enclosingComponent is the outermost component that holds id (id itself included), or "" when none does.
func enclosingComponent(doc *core.Document, id string) string {
	out := ""
	for n := core.GetNode(doc, id); n != nil; {
		if core.IsComponent(n) && !n.Has("sourceId") {
			out = n.Str("id")
		}
		p, _ := n.Get("parentId")
		ps, _ := p.(string)
		if ps == "" {
			break
		}
		n = core.GetNode(doc, ps)
	}
	return out
}

// usedComponents is what a copy of root needs besides itself: the components its instances point to and the components
// that hold the slot content its instances use, looking into the slot content it brings along.
func usedComponents(doc *core.Document, root string) []string {
	var out []string
	for _, nid := range withSlotContent(doc, root) {
		n := core.GetNode(doc, nid)
		if src := n.Str("instanceOf"); src != "" {
			out = append(out, src)
		}
		if n.Has("sourceId") {
			continue
		}
		if slots := n.Obj("slots"); slots != nil {
			for _, name := range slots.Keys() {
				for _, ref := range slots.Strings(name) {
					if c := enclosingComponent(doc, ref); c != "" && c != root && !underNode(doc, c, root) {
						out = append(out, c)
					}
				}
			}
		}
	}
	return out
}

// withSlotContent is root's subtree followed by the subtrees of the slot content it uses from outside it.
func withSlotContent(doc *core.Document, root string) []string {
	out := subtree(doc, root)
	for _, piece := range slotContent(doc, []string{root}) {
		out = append(out, subtree(doc, piece)...)
	}
	return out
}

// orderCopies puts items (copy roots: components and slot content) in an order a batch of `create` ops accepts: each
// after the items its instances point to and after the items that hold its slot content. A cycle keeps the order found.
func orderCopies(doc *core.Document, items []string) []string {
	owner := func(id string) string {
		for _, it := range items {
			if id == it || underNode(doc, id, it) {
				return it
			}
		}
		return ""
	}
	state := map[string]int{}
	var out []string
	var visit func(id string)
	visit = func(id string) {
		if state[id] != 0 {
			return
		}
		state[id] = 1
		for _, nid := range subtree(doc, id) {
			n := core.GetNode(doc, nid)
			if n == nil {
				continue
			}
			if src := n.Str("instanceOf"); src != "" {
				if dep := owner(src); dep != "" && dep != id {
					visit(dep)
				}
			}
			if n.Has("sourceId") {
				continue
			}
			if slots := n.Obj("slots"); slots != nil {
				for _, name := range slots.Keys() {
					for _, ref := range slots.Strings(name) {
						if dep := owner(ref); dep != "" && dep != id {
							visit(dep)
						}
					}
				}
			}
		}
		state[id] = 2
		out = append(out, id)
	}
	for _, it := range items {
		visit(it)
	}
	return out
}
