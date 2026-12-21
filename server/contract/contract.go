package contract

import _ "embed"

//go:embed mcp.json
var MCP []byte

//go:embed guide.en.md
var GuideEn string

//go:embed guide.pt-BR.md
var GuidePtBR string

//go:embed styles.md
var Styles string

//go:embed styles.pt-BR.md
var StylesPtBR string

//go:embed measure.js
var Measure string
