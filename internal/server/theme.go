package server

import (
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// Theme handling ported from upstream packages/theme (MIT): six stored
// colours derive the full semantic palette, light and dark.

func mergeTheme(partial, base map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range base {
		out[k] = v
	}
	if partial == nil {
		return out
	}
	for _, k := range []string{"radius", "density", "mode", "gradient", "preset"} {
		if v, ok := partial[k]; ok {
			out[k] = v
		}
	}
	for _, section := range []string{"colors", "fonts"} {
		merged := map[string]any{}
		if b, ok := base[section].(map[string]any); ok {
			for k, v := range b {
				merged[k] = v
			}
		}
		if p, ok := partial[section].(map[string]any); ok {
			for k, v := range p {
				if v != nil {
					merged[k] = v
				}
			}
		}
		out[section] = merged
	}
	return out
}

type rgb struct{ r, g, b float64 }

func parseHex(s string) rgb {
	s = strings.TrimPrefix(s, "#")
	if len(s) == 3 {
		s = string([]byte{s[0], s[0], s[1], s[1], s[2], s[2]})
	}
	if len(s) != 6 {
		return rgb{}
	}
	v, err := strconv.ParseUint(s, 16, 32)
	if err != nil {
		return rgb{}
	}
	return rgb{float64(v >> 16 & 255), float64(v >> 8 & 255), float64(v & 255)}
}

func (c rgb) hex() string {
	clamp := func(v float64) int {
		return int(math.Max(0, math.Min(255, math.Round(v))))
	}
	return fmt.Sprintf("#%02X%02X%02X", clamp(c.r), clamp(c.g), clamp(c.b))
}

func mix(a, b string, t float64) string {
	ca, cb := parseHex(a), parseHex(b)
	return rgb{
		ca.r + (cb.r-ca.r)*t,
		ca.g + (cb.g-ca.g)*t,
		ca.b + (cb.b-ca.b)*t,
	}.hex()
}

func luminance(hexColor string) float64 {
	c := parseHex(hexColor)
	f := func(v float64) float64 {
		v /= 255
		if v <= 0.03928 {
			return v / 12.92
		}
		return math.Pow((v+0.055)/1.055, 2.4)
	}
	return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b)
}

func contrastRatio(a, b string) float64 {
	la, lb := luminance(a), luminance(b)
	if la < lb {
		la, lb = lb, la
	}
	return (la + 0.05) / (lb + 0.05)
}

func onColor(fill string) string {
	if contrastRatio("#FFFFFF", fill) >= contrastRatio("#09090B", fill) {
		return "#FFFFFF"
	}
	return "#09090B"
}

func liftFor(color, background string, ratio float64) string {
	for w := 0.0; w <= 1.001; w += 0.05 {
		c := mix(color, "#FFFFFF", w)
		if contrastRatio(c, background) >= ratio {
			return c
		}
	}
	return "#FFFFFF"
}

func palette(theme map[string]any) map[string]string {
	out := map[string]string{}
	if colors, ok := theme["colors"].(map[string]any); ok {
		for k, v := range colors {
			if s, ok := v.(string); ok {
				out[k] = s
			}
		}
	}
	for k, v := range defaultTheme()["colors"].(map[string]any) {
		if _, ok := out[k]; !ok {
			out[k] = v.(string)
		}
	}
	return out
}

func deriveDark(c map[string]string) map[string]string {
	bg := "#09090B"
	return map[string]string{
		"primary":    liftFor(c["primary"], bg, 4.5),
		"accent":     liftFor(c["accent"], bg, 4.5),
		"background": bg, "surface": "#111113", "text": "#FAFAFA", "muted": "#A1A1AA",
	}
}

func semanticColors(c map[string]string) [][2]string {
	raised := c["background"]
	if luminance(c["background"]) < 0.1 {
		raised = mix(c["surface"], c["text"], 0.05)
	}
	hoverTarget := "#FFFFFF"
	if onColor(c["primary"]) == "#FFFFFF" {
		hoverTarget = "#000000"
	}
	return [][2]string{
		{"background", c["background"]},
		{"surface", c["surface"]},
		{"surface-raised", raised},
		{"surface-sunken", mix(c["surface"], c["text"], 0.03)},
		{"text", c["text"]},
		{"muted", c["muted"]},
		{"subtle", mix(c["muted"], c["background"], 0.3)},
		{"border", mix(c["text"], c["background"], 0.9)},
		{"border-strong", mix(c["text"], c["background"], 0.84)},
		{"primary", c["primary"]},
		{"primary-hover", mix(c["primary"], hoverTarget, 0.1)},
		{"on-primary", onColor(c["primary"])},
		{"primary-subtle", mix(c["primary"], c["background"], 0.9)},
		{"primary-subtle-text", mix(c["primary"], c["text"], 0.25)},
		{"accent", c["accent"]},
		{"accent-subtle", mix(c["accent"], c["background"], 0.9)},
		{"ring", mix(c["primary"], c["background"], 0.45)},
	}
}

func checkTheme(theme map[string]any) []any {
	c := palette(theme)
	pairs := []struct {
		name string
		fg   string
		bg   string
		req  float64
	}{
		{"text on background", c["text"], c["background"], 4.5},
		{"text on surface", c["text"], c["surface"], 4.5},
		{"secondary text on background", c["muted"], c["background"], 4.5},
		{"secondary text on surface", c["muted"], c["surface"], 4.5},
		{"button text on primary", onColor(c["primary"]), c["primary"], 4.5},
		{"primary on background (links, focus)", c["primary"], c["background"], 3},
		{"accent on background", c["accent"], c["background"], 3},
	}
	issues := []any{}
	for _, p := range pairs {
		ratio := math.Round(contrastRatio(p.fg, p.bg)*100) / 100
		if ratio < p.req {
			issues = append(issues, map[string]any{"pair": p.name, "ratio": ratio, "required": p.req})
		}
	}
	return issues
}

var fontNameRe = regexp.MustCompile(`^[\w-]+$`)

func themeToCSS(theme map[string]any, scope string) string {
	colors := palette(theme)
	fonts, _ := theme["fonts"].(map[string]any)
	font := func(k, def string) string {
		v, _ := fonts[k].(string)
		if v == "" {
			v = def
		}
		if fontNameRe.MatchString(v) {
			return v
		}
		return `"` + strings.NewReplacer(`"`, "", `\`, "", "\r", "", "\n", "", "<", "", ">", "", ";", "", "{", "", "}", "").Replace(v) + `"`
	}
	radius := 10.0
	if v, ok := theme["radius"].(float64); ok {
		radius = v
	}
	density, _ := theme["density"].(string)
	controlHeight := 36
	if density == "compact" {
		controlHeight = 32
	}
	common := []string{
		fmt.Sprintf("  --kofra-font-heading: %s, ui-sans-serif, system-ui, sans-serif;", font("heading", "Geist")),
		fmt.Sprintf("  --kofra-font-body: %s, ui-sans-serif, system-ui, sans-serif;", font("body", "Geist")),
		fmt.Sprintf("  --kofra-font-mono: %s, ui-monospace, SFMono-Regular, Menlo, monospace;", font("mono", "Geist Mono")),
		fmt.Sprintf("  --kofra-radius-sm: %dpx;", int(math.Round(radius*0.75))),
		fmt.Sprintf("  --kofra-radius-md: %dpx;", int(radius)),
		fmt.Sprintf("  --kofra-radius-lg: %dpx;", int(math.Round(radius*1.5))),
		fmt.Sprintf("  --kofra-control-height: %dpx;", controlHeight),
	}
	if g, ok := theme["gradient"].(map[string]any); ok && g != nil {
		from, _ := g["from"].(string)
		via, _ := g["via"].(string)
		to, _ := g["to"].(string)
		angle := 135.0
		if v, ok := g["angle"].(float64); ok {
			angle = v
		}
		stops := []string{from}
		if via != "" {
			stops = append(stops, via)
		}
		stops = append(stops, to)
		grad := fmt.Sprintf("linear-gradient(%gdeg, %s)", angle, strings.Join(stops, ", "))
		onGrad := "#FFFFFF"
		if contrastRatio("#09090B", from) > contrastRatio("#FFFFFF", from) {
			onGrad = "#09090B"
		}
		common = append(common,
			"  --kofra-gradient: "+grad+";",
			"  --kofra-gradient-hover: linear-gradient(rgb(0 0 0 / .1), rgb(0 0 0 / .1)), "+grad+";",
			"  --kofra-on-gradient: "+onGrad+";",
			"  --kofra-hero: "+grad+";",
			"  --kofra-on-hero: "+onGrad+";",
		)
	} else {
		common = append(common,
			"  --kofra-gradient: linear-gradient(var(--kofra-color-primary), var(--kofra-color-primary));",
			"  --kofra-gradient-hover: linear-gradient(var(--kofra-color-primary-hover), var(--kofra-color-primary-hover));",
			"  --kofra-on-gradient: var(--kofra-color-on-primary);",
			"  --kofra-hero: linear-gradient(135deg, color-mix(in srgb, var(--kofra-color-primary) 55%, #09090B), var(--kofra-color-primary));",
			"  --kofra-on-hero: #FFFFFF;",
		)
	}
	vars := func(c map[string]string) []string {
		out := []string{}
		for _, kv := range semanticColors(c) {
			out = append(out, fmt.Sprintf("  --kofra-color-%s: %s;", kv[0], kv[1]))
		}
		return out
	}
	light, dark := vars(colors), vars(deriveDark(colors))
	mode, _ := theme["mode"].(string)
	choice := fmt.Sprintf("\n%s[data-theme=\"dark\"] {\n%s\n  color-scheme: dark;\n}\n%s[data-theme=\"light\"] {\n%s\n  color-scheme: light;\n}\n",
		scope, strings.Join(dark, "\n"), scope, strings.Join(light, "\n"))
	if mode == "dark" {
		return fmt.Sprintf("%s {\n%s\n  color-scheme: dark;\n}\n%s",
			scope, strings.Join(append(dark, common...), "\n"), choice)
	}
	scheme := "light"
	if mode == "system" {
		scheme = "light dark"
	}
	css := fmt.Sprintf("%s {\n%s\n  color-scheme: %s;\n}\n",
		scope, strings.Join(append(light, common...), "\n"), scheme)
	if mode == "system" {
		indented := make([]string, len(dark))
		for i, l := range dark {
			indented[i] = "  " + l
		}
		css += fmt.Sprintf("\n@media (prefers-color-scheme: dark) {\n  %s:not([data-theme]) {\n%s\n  }\n}\n",
			scope, strings.Join(indented, "\n"))
	}
	return css + choice
}

func (s *Server) themeCSS(w http.ResponseWriter, r *http.Request) error {
	theme := defaultTheme()
	if st, err := s.store(); err == nil {
		theme = st.Theme
	}
	w.Header().Set("content-type", "text/css; charset=utf-8")
	w.Header().Set("cache-control", "no-cache")
	w.WriteHeader(200)
	_, err := w.Write([]byte(themeToCSS(theme, ":root")))
	return err
}

func (s *Server) themePreview(w http.ResponseWriter, r *http.Request) error {
	body, err := readJSONMap(r)
	if err != nil {
		return err
	}
	theme := mergeTheme(body, defaultTheme())
	return writeJSON(w, 200, map[string]any{
		"css": themeToCSS(theme, ".preview-frame"), "issues": checkTheme(theme),
	})
}

func (s *Server) themePresets(w http.ResponseWriter, r *http.Request) error {
	neutral := map[string]any{"background": "#FFFFFF", "surface": "#FAFAFA", "text": "#09090B", "muted": "#71717A"}
	solid := func(id, name, note, primary, accent string, extra map[string]any) map[string]any {
		colors := map[string]any{"primary": primary, "accent": accent}
		for k, v := range neutral {
			colors[k] = v
		}
		p := map[string]any{
			"id": id, "name": name, "note": note, "kind": "solid",
			"colors": colors, "gradient": nil,
		}
		for k, v := range extra {
			p[k] = v
		}
		return p
	}
	items := []any{
		solid("amber", "Amber", "Kofra default", "#B45309", "#0E7490", nil),
		solid("blue", "Blue", "Classic, trusted", "#0B57D0", "#0E7490", nil),
		solid("indigo", "Indigo", "Modern, calm", "#4F46E5", "#0E7490", nil),
		solid("teal", "Teal", "Fresh, distinct", "#0F766E", "#4F46E5", nil),
		solid("green", "Green", "Natural, positive", "#15803D", "#B45309", nil),
		solid("graphite", "Graphite", "Neutral, quiet", "#27272A", "#0B57D0", map[string]any{"radius": 6}),
	}
	return writeJSON(w, 200, map[string]any{"items": items})
}
