package server

import (
	"github.com/paprikaoss/paprika/server/internal/jsonv"
)

type toolAlias struct {
	target string
	mapArg func(args *jsonv.Object) *jsonv.Object
	mapRes func(origArgs *jsonv.Object, res ToolResult) ToolResult
}

func aliasWithField(target, key string, val any) toolAlias {
	return toolAlias{
		target: target,
		mapArg: func(a *jsonv.Object) *jsonv.Object {
			out := a.Spread()
			if !out.Has(key) {
				out.Set(key, val)
			}
			return out
		},
	}
}

func aliasPassthrough(target string) toolAlias {
	return toolAlias{target: target}
}

func (m *MCP) hasTool(name string) bool {
	if _, ok := m.tools[name]; ok {
		return true
	}
	_, ok := m.aliases[name]
	return ok
}

func (m *MCP) registerLegacyAliases() {
	m.aliases = map[string]toolAlias{
		// reveal_nodes
		"show_all":   aliasWithField("reveal_nodes", "kind", "hidden"),
		"unlock_all": aliasWithField("reveal_nodes", "kind", "locked"),

		// arrange_nodes
		"align_nodes":      aliasWithField("arrange_nodes", "action", "align"),
		"distribute_nodes": aliasWithField("arrange_nodes", "action", "distribute"),

		// group_nodes
		"wrap_nodes":    aliasWithField("group_nodes", "action", "wrap"),
		"ungroup_nodes": aliasWithField("group_nodes", "action", "ungroup"),

		// step_history
		"undo": aliasWithField("step_history", "direction", "undo"),
		"redo": aliasWithField("step_history", "direction", "redo"),

		// manage_folder
		"create_folder": aliasWithField("manage_folder", "action", "create"),
		"rename_folder": aliasWithField("manage_folder", "action", "rename"),

		// manage_workspace
		"open_workspace":      aliasWithField("manage_workspace", "action", "open"),
		"rename_workspace":    aliasWithField("manage_workspace", "action", "rename"),
		"move_workspace":      aliasWithField("manage_workspace", "action", "move"),
		"archive_workspace":   aliasWithField("manage_workspace", "action", "archive"),
		"unarchive_workspace": aliasWithField("manage_workspace", "action", "unarchive"),
		"set_workspace_cover": {
			target: "manage_workspace",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if !out.Has("action") {
					out.Set("action", "set_cover")
				}
				if !out.Has("id") && out.Has("workspaceId") {
					v, _ := out.Get("workspaceId")
					out.Set("id", v)
					out.Delete("workspaceId")
				}
				return out
			},
		},

		// act_on_pin
		"claim_pin": aliasWithField("act_on_pin", "action", "claim"),
		"reply_pin": aliasWithField("act_on_pin", "action", "reply"),
		"resolve_pin": {
			target: "act_on_pin",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if !out.Has("action") {
					out.Set("action", "resolve")
				}
				if v, ok := out.Get("reply"); ok && !out.Has("text") {
					out.Set("text", v)
					out.Delete("reply")
				}
				return out
			},
		},
		"update_pin": aliasWithField("act_on_pin", "action", "reanchor"),

		// wait_for_events (absorbs wait_for_pins, wait_for_chat)
		"wait_for_pins": aliasWithField("wait_for_events", "channels", []any{"pins"}),
		"wait_for_chat": aliasWithField("wait_for_events", "channels", []any{"chat"}),

		// detach
		"detach_instance": aliasWithField("detach", "target", "instances"),
		"detach_tokens":   aliasWithField("detach", "target", "tokens"),

		// import_image (absorbs place_reference, resize_image)
		"place_reference": aliasWithField("import_image", "asReference", true),
		"resize_image": {
			target: "import_image",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if v, ok := out.Get("preset"); ok && !out.Has("resize") {
					out.Set("resize", v)
					out.Delete("preset")
				}
				return out
			},
		},

		// export_sprite (absorbs preview_animation)
		"preview_animation": {
			target: "export_sprite",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if !out.Has("format") {
					out.Set("format", "filmstrip")
				}
				if !out.Has("audit") {
					out.Set("audit", true)
				}
				return out
			},
		},

		// list_libraries (absorbs get_library_updates)
		"get_library_updates": {
			target: "list_libraries",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				out.Set("includeUpdates", true)
				return out
			},
			mapRes: func(_ *jsonv.Object, res ToolResult) ToolResult {
				if res == nil || res.Bool("isError") {
					return res
				}
				sc := res.Obj("structuredContent")
				if sc == nil {
					return res
				}
				updates := sc.Arr("updates")
				if updates == nil {
					updates = []any{}
				}
				return jsonResult(jsonv.NewObject("libraries", updates))
			},
		},

		// manage_library (absorbs load_library, update_library, unload_library)
		"load_library":   aliasWithField("manage_library", "action", "load"),
		"update_library": aliasWithField("manage_library", "action", "update"),
		"unload_library": aliasWithField("manage_library", "action", "unload"),

		// install_library (absorbs follow_library)
		"follow_library": aliasPassthrough("install_library"),

		// update_nodes (absorbs create_component)
		"create_component": {
			target: "update_nodes",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				nodeProps := jsonv.NewObject("component", true)
				if v, ok := out.Get("props"); ok {
					nodeProps.Set("componentProps", v)
					out.Delete("props")
				}
				upd := jsonv.NewObject("props", nodeProps)
				if v, ok := out.Get("id"); ok {
					upd.Set("id", v)
					out.Delete("id")
				}
				out.Set("updates", []any{upd})
				return out
			},
			mapRes: func(origArgs *jsonv.Object, res ToolResult) ToolResult {
				if res == nil || res.Bool("isError") || origArgs == nil {
					return res
				}
				sc := res.Obj("structuredContent")
				if sc == nil || !origArgs.Has("id") {
					return res
				}
				sc.Set("component", origArgs.Str("id"))
				if content := res.Arr("content"); len(content) > 0 {
					if o, ok := content[0].(*jsonv.Object); ok && o.Str("type") == "text" {
						o.Set("text", jsonv.Stringify(sc, "  "))
					}
				}
				return res
			},
		},

		// import_markup (absorbs import_svg, import_html)
		"import_svg": {
			target: "import_markup",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if !out.Has("format") {
					out.Set("format", "svg")
				}
				if v, ok := out.Get("svg"); ok && !out.Has("content") {
					out.Set("content", v)
					out.Delete("svg")
				}
				return out
			},
		},
		"import_html": {
			target: "import_markup",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if !out.Has("format") {
					out.Set("format", "html")
				}
				if v, ok := out.Get("html"); ok && !out.Has("content") {
					out.Set("content", v)
					out.Delete("html")
				}
				return out
			},
		},

		// edit_rig (absorbs set_rig, pose_rig, interpolate_rig, bake_rig)
		"set_rig":         aliasWithField("edit_rig", "action", "set"),
		"pose_rig":        aliasWithField("edit_rig", "action", "pose"),
		"interpolate_rig": aliasWithField("edit_rig", "action", "interpolate"),
		"bake_rig":        aliasWithField("edit_rig", "action", "bake"),

		// edit_path (absorbs round_path_corners, outline_stroke, normalize_paths, convert_to_path)
		"round_path_corners": aliasWithField("edit_path", "action", "round_corners"),
		"outline_stroke":     aliasWithField("edit_path", "action", "outline_stroke"),
		"normalize_paths":    aliasWithField("edit_path", "action", "normalize"),
		"convert_to_path":    aliasWithField("edit_path", "action", "from_shape"),

		// duplicate_nodes (absorbs repeat_nodes)
		"repeat_nodes": {
			target: "duplicate_nodes",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				if v, ok := out.Get("id"); ok && !out.Has("ids") {
					out.Set("ids", []any{v})
					out.Delete("id")
				}
				rep := jsonv.NewObject()
				for _, k := range []string{"count", "mode", "center", "angle", "rotate", "step", "columns", "rows", "gap"} {
					if v, ok := out.Get(k); ok {
						rep.Set(k, v)
						out.Delete(k)
					}
				}
				if rep.Len() > 0 && !out.Has("repeat") {
					out.Set("repeat", rep)
				}
				return out
			},
		},

		// render_screenshot (absorbs export_image)
		"export_image": aliasWithField("render_screenshot", "format", "png"),

		// apply_ops (absorbs set_assets)
		"set_assets": {
			target: "apply_ops",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				op := jsonv.NewObject("op", "update_document")
				if v, ok := out.Get("assets"); ok {
					op.Set("assets", v)
					out.Delete("assets")
				}
				out.Set("ops", []any{op})
				return out
			},
		},

		// paint_pixels (absorbs transform_pixels)
		"transform_pixels": {
			target: "paint_pixels",
			mapArg: func(a *jsonv.Object) *jsonv.Object {
				out := a.Spread()
				tr := jsonv.NewObject()
				for _, k := range []string{"action", "dx", "dy", "wrap", "color", "connectivity", "inside", "map", "region"} {
					if v, ok := out.Get(k); ok {
						tr.Set(k, v)
						out.Delete(k)
					}
				}
				if tr.Len() > 0 && !out.Has("transform") {
					out.Set("transform", tr)
				}
				return out
			},
		},
	}
}
