// Package kofralite embeds the web frontend (from upstream Kofra, MIT licensed).
package kofralite

import "embed"

// WebFS holds the static frontend under web/.
//
//go:embed all:web
var WebFS embed.FS
