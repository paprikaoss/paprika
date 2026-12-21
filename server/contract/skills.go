package contract

import "embed"

// SkillsFS holds the embedded Agent Skills served by the MCP Skills extension
// (io.modelcontextprotocol/skills) under skill://paprika/<name>/SKILL.md.
//
//go:embed skills
var SkillsFS embed.FS
