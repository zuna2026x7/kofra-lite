package server

import (
	"database/sql"
	"encoding/base64"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var builtInAppTypes = []string{
	"generic", "windows", "macos", "linux", "android", "ios",
	"vscode-extension", "python", "firmware", "web", "mcp-server", "browser-extension",
}

func defaultPolicy() map[string]any {
	return map[string]any{
		"reviewMode":                    "new-apps",
		"whoCanPublish":                 "invited",
		"allowedEmailDomains":           []any{},
		"maxUploadBytes":                float64(4 * 1024 * 1024 * 1024),
		"requireTwoFactorForPublishers": false,
		"requireSignIn":                 true,
		"telemetryRetentionDays":        float64(90),
		"allowedHosts":                  []any{},
	}
}

func defaultTheme() map[string]any {
	return map[string]any{
		"colors": map[string]any{
			"primary": "#B45309", "accent": "#0E7490", "background": "#FFFFFF",
			"surface": "#FAFAFA", "text": "#09090B", "muted": "#71717A",
		},
		"fonts":   map[string]any{"heading": "Geist", "body": "Geist", "mono": "Geist Mono"},
		"radius":  float64(10),
		"density": "comfortable",
		"mode":    "system",
	}
}

type Store struct {
	ID           string
	Slug         string
	Name         string
	Tagline      sql.NullString
	SupportEmail sql.NullString
	Settings     map[string]any
	Theme        map[string]any
	Policy       map[string]any
}

func (s *Server) store() (*Store, error) {
	var st Store
	var settings, theme, policy string
	err := s.db.QueryRow(
		"SELECT id, slug, name, tagline, support_email, settings, theme, policy FROM store ORDER BY created_at LIMIT 1").
		Scan(&st.ID, &st.Slug, &st.Name, &st.Tagline, &st.SupportEmail, &settings, &theme, &policy)
	if err == sql.ErrNoRows {
		return nil, errf(503, "Store is not set up yet")
	}
	if err != nil {
		return nil, err
	}
	st.Settings = parseJSONMap(settings)
	st.Theme = mergeTheme(parseJSONMap(theme), defaultTheme())
	st.Policy = defaultPolicy()
	for k, v := range parseJSONMap(policy) {
		st.Policy[k] = v
	}
	return &st, nil
}

func (st *Store) requireSignIn() bool {
	v, _ := st.Policy["requireSignIn"].(bool)
	return v
}

func (st *Store) maxUploadBytes() int64 {
	if v, ok := st.Policy["maxUploadBytes"].(float64); ok && v > 0 {
		return int64(v)
	}
	return 4 * 1024 * 1024 * 1024
}

func (st *Store) enabledAppTypes() []string {
	if raw, ok := st.Settings["enabledAppTypes"].([]any); ok && len(raw) > 0 {
		out := []string{}
		for _, v := range raw {
			if s, ok := v.(string); ok {
				out = append(out, s)
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	return builtInAppTypes
}

func (st *Store) logo() any {
	raw, ok := st.Settings["logo"].(map[string]any)
	if !ok {
		return nil
	}
	hash, _ := raw["hash"].(string)
	if hash == "" {
		return nil
	}
	return map[string]any{"url": "/brand/logo?v=" + hash, "width": raw["width"], "height": raw["height"]}
}

func (st *Store) public() map[string]any {
	powered, ok := st.Settings["poweredByFooter"].(bool)
	if !ok {
		powered = true
	}
	return map[string]any{
		"id": st.ID, "slug": st.Slug, "name": st.Name, "domain": nil,
		"tagline": strPtr(st.Tagline), "supportEmail": strPtr(st.SupportEmail),
		"enabledAppTypes": st.enabledAppTypes(), "poweredByFooter": powered,
		"logo": st.logo(), "theme": st.Theme,
		"requireSignIn": st.requireSignIn(), "aiEnabled": false,
	}
}

func (s *Server) saveStore(st *Store) error {
	_, err := s.db.Exec(
		"UPDATE store SET name = ?, slug = ?, tagline = ?, support_email = ?, settings = ?, theme = ?, policy = ? WHERE id = ?",
		st.Name, st.Slug, st.Tagline, st.SupportEmail,
		jsonString(st.Settings), jsonString(st.Theme), jsonString(st.Policy), st.ID)
	return err
}

/* ---------- setup ---------- */

func (s *Server) setupStatus(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, 200, map[string]any{"setupRequired": s.SetupRequired()})
}

var emailRe = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)

func (s *Server) setup(w http.ResponseWriter, r *http.Request) error {
	if !s.SetupRequired() {
		return errf(409, "Setup is already complete")
	}
	if !safeEqual(r.Header.Get("x-setup-token"), s.setupToken) {
		return &httpError{status: 401, title: "Missing or wrong setup token",
			detail: "Use the link or token printed in the server log on first start."}
	}
	var body struct {
		Admin struct {
			Email    string `json:"email"`
			Password string `json:"password"`
			Name     string `json:"name"`
		} `json:"admin"`
		Store struct {
			Name            string   `json:"name"`
			Slug            string   `json:"slug"`
			Tagline         string   `json:"tagline"`
			SupportEmail    string   `json:"supportEmail"`
			Locales         []string `json:"locales"`
			EnabledAppTypes []string `json:"enabledAppTypes"`
		} `json:"store"`
		Theme  map[string]any `json:"theme"`
		Policy map[string]any `json:"policy"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	body.Admin.Email = strings.ToLower(strings.TrimSpace(body.Admin.Email))
	body.Store.Name = strings.TrimSpace(body.Store.Name)
	if !emailRe.MatchString(body.Admin.Email) {
		return errf(422, "Enter a valid email address")
	}
	if len(body.Admin.Password) < 12 || len(body.Admin.Password) > 256 {
		return errf(422, "Use a password of at least 12 characters")
	}
	if body.Store.Name == "" || len(body.Store.Name) > 80 {
		return errf(422, "Give the store a name")
	}
	slug := strings.TrimSpace(body.Store.Slug)
	if slug == "" {
		slug = slugify(body.Store.Name)
	}
	hash, err := hashPassword(body.Admin.Password)
	if err != nil {
		return err
	}
	theme := mergeTheme(body.Theme, defaultTheme())
	policy := defaultPolicy()
	for k, v := range body.Policy {
		policy[k] = v
	}
	enabled := body.Store.EnabledAppTypes
	if len(enabled) == 0 {
		enabled = builtInAppTypes
	}
	locales := body.Store.Locales
	if len(locales) == 0 {
		locales = []string{"en"}
	}
	settings := map[string]any{
		"locales": locales, "enabledAppTypes": enabled, "poweredByFooter": true,
	}
	storeID, adminID := newUUID(), newUUID()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var existing int
	if err := tx.QueryRow("SELECT count(*) FROM store").Scan(&existing); err != nil {
		return err
	}
	if existing > 0 {
		return errf(409, "Setup is already complete")
	}
	var tagline, support any
	if strings.TrimSpace(body.Store.Tagline) != "" {
		tagline = strings.TrimSpace(body.Store.Tagline)
	}
	if strings.TrimSpace(body.Store.SupportEmail) != "" {
		support = strings.TrimSpace(body.Store.SupportEmail)
	}
	if _, err := tx.Exec(
		"INSERT INTO store (id, slug, name, tagline, support_email, settings, theme, policy, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		storeID, slug, body.Store.Name, tagline, support,
		jsonString(settings), jsonString(theme), jsonString(policy), nowISO()); err != nil {
		return err
	}
	var adminName any
	if strings.TrimSpace(body.Admin.Name) != "" {
		adminName = strings.TrimSpace(body.Admin.Name)
	}
	if _, err := tx.Exec(
		`INSERT INTO users (id, email, name, password_hash, role, status, auth_source, created_at)
		 VALUES (?, ?, ?, ?, 'admin', 'active', 'local', ?)`,
		adminID, body.Admin.Email, adminName, hash, nowISO()); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	_ = os.Remove(filepath.Join(s.cfg.DataDir, "setup-link.txt"))
	_ = os.Remove(filepath.Join(s.cfg.DataDir, "setup-token"))
	if err := s.createSession(w, r, adminID); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	admin := &User{ID: adminID, Email: body.Admin.Email, Role: "admin"}
	if adminName != nil {
		admin.Name = sql.NullString{String: adminName.(string), Valid: true}
	}
	return writeJSON(w, 201, map[string]any{
		"store": st.public(), "user": publicUser(admin, "local"),
		"contrastWarnings": checkTheme(theme),
	})
}

/* ---------- store routes ---------- */

func (s *Server) getStore(w http.ResponseWriter, r *http.Request) error {
	st, err := s.store()
	if err != nil {
		return err
	}
	return writeJSON(w, 200, st.public())
}

func homeSettings(settings map[string]any) map[string]any {
	home := map[string]any{"featured": true, "newApps": true, "banners": []any{}}
	if raw, ok := settings["home"].(map[string]any); ok {
		for k, v := range raw {
			home[k] = v
		}
	}
	if _, ok := home["banners"].([]any); !ok {
		home["banners"] = []any{}
	}
	return home
}

func (s *Server) storeSettings(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	out := st.public()
	out["policy"] = st.Policy
	out["storage"] = map[string]any{"kind": "local"}
	out["home"] = homeSettings(st.Settings)
	out["ldapEnabled"] = false
	out["signInForced"] = false
	out["database"] = "sqlite"
	return writeJSON(w, 200, out)
}

func (s *Server) patchStore(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	body, err := readJSONMap(r)
	if err != nil {
		return err
	}
	if v, ok := body["name"].(string); ok && strings.TrimSpace(v) != "" {
		st.Name = strings.TrimSpace(v)
	}
	if v, present := body["tagline"]; present {
		if s2, ok := v.(string); ok && strings.TrimSpace(s2) != "" {
			st.Tagline = sql.NullString{String: strings.TrimSpace(s2), Valid: true}
		} else {
			st.Tagline = sql.NullString{}
		}
	}
	if v, present := body["supportEmail"]; present {
		if s2, ok := v.(string); ok && strings.TrimSpace(s2) != "" {
			if !emailRe.MatchString(strings.TrimSpace(s2)) {
				return errf(422, "Enter a valid support email")
			}
			st.SupportEmail = sql.NullString{String: strings.TrimSpace(s2), Valid: true}
		} else {
			st.SupportEmail = sql.NullString{}
		}
	}
	if v, ok := body["poweredByFooter"].(bool); ok {
		st.Settings["poweredByFooter"] = v
	}
	if v, ok := body["theme"].(map[string]any); ok {
		st.Theme = mergeTheme(v, st.Theme)
	}
	if v, ok := body["policy"].(map[string]any); ok {
		for k, val := range v {
			st.Policy[k] = val
		}
	}
	if err := s.saveStore(st); err != nil {
		return err
	}
	return writeJSON(w, 200, st.public())
}

/* ---------- logo ---------- */

func sniffImage(b []byte) string {
	if len(b) >= 8 && string(b[1:4]) == "PNG" {
		return "image/png"
	}
	if len(b) >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff {
		return "image/jpeg"
	}
	if len(b) >= 12 && string(b[0:4]) == "RIFF" && string(b[8:12]) == "WEBP" {
		return "image/webp"
	}
	head := strings.ToLower(string(b[:min(len(b), 2048)]))
	if strings.Contains(head, "<svg") {
		return "image/svg+xml"
	}
	return ""
}

func (s *Server) uploadLogo(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		return errf(422, "Attach an image")
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		// The settings page sends the image under its field name; accept any file part.
		for _, headers := range r.MultipartForm.File {
			if len(headers) > 0 {
				file, err = headers[0].Open()
				break
			}
		}
		if err != nil || file == nil {
			return errf(422, "Attach an image")
		}
	}
	defer file.Close()
	buf, err := io.ReadAll(io.LimitReader(file, 512*1024+1))
	if err != nil {
		return err
	}
	if len(buf) > 512*1024 {
		return errf(413, "The logo can be at most 512 KB")
	}
	mimeType := sniffImage(buf)
	if mimeType == "" {
		return errf(415, "Use a PNG, JPEG, WebP or SVG image")
	}
	if mimeType == "image/svg+xml" {
		lower := strings.ToLower(string(buf))
		if strings.Contains(lower, "<script") || strings.Contains(lower, "<foreignobject") || regexp.MustCompile(`\son\w+\s*=`).MatchString(lower) {
			return &httpError{status: 422, title: "That SVG contains scripts", detail: "Export it again as a plain SVG."}
		}
	}
	width, _ := strconv.Atoi(r.FormValue("width"))
	height, _ := strconv.Atoi(r.FormValue("height"))
	if width <= 0 {
		width = 100
	}
	if height <= 0 {
		height = 100
	}
	if width > 10000 || height > 10000 || float64(width)/float64(height) > 8 || float64(height)/float64(width) > 8 {
		return errf(422, "That image's shape isn't supported")
	}
	st.Settings["logo"] = map[string]any{
		"mime": mimeType, "data": base64.StdEncoding.EncodeToString(buf),
		"hash": sha256Hex(string(buf))[:12], "width": width, "height": height,
	}
	if err := s.saveStore(st); err != nil {
		return err
	}
	return writeJSON(w, 200, st.public())
}

func (s *Server) deleteLogo(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	delete(st.Settings, "logo")
	if err := s.saveStore(st); err != nil {
		return err
	}
	return writeJSON(w, 200, st.public())
}

func (s *Server) brandLogo(w http.ResponseWriter, r *http.Request) error {
	st, err := s.store()
	if err != nil {
		return errf(404, "No logo")
	}
	raw, ok := st.Settings["logo"].(map[string]any)
	if !ok {
		return errf(404, "No logo")
	}
	dataStr, _ := raw["data"].(string)
	mime, _ := raw["mime"].(string)
	data, err := base64.StdEncoding.DecodeString(dataStr)
	if err != nil || dataStr == "" {
		return errf(404, "No logo")
	}
	if mime == "" {
		mime = "application/octet-stream"
	}
	w.Header().Set("content-type", mime)
	w.Header().Set("cache-control", "public, max-age=31536000, immutable")
	w.Header().Set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	w.WriteHeader(200)
	_, err = w.Write(data)
	return err
}

/* ---------- home / banners ---------- */

func (s *Server) home(w http.ResponseWriter, r *http.Request) error {
	st, err := s.store()
	if err != nil {
		return err
	}
	if st.requireSignIn() {
		if _, err := requireUser(r); err != nil {
			return err
		}
	}
	home := homeSettings(st.Settings)
	banners := []any{}
	for _, b := range home["banners"].([]any) {
		if m, ok := b.(map[string]any); ok {
			if enabled, ok := m["enabled"].(bool); !ok || enabled {
				banners = append(banners, b)
			}
		}
	}
	home["banners"] = banners
	return writeJSON(w, 200, home)
}

func (s *Server) putHome(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	body, err := readJSONMap(r)
	if err != nil {
		return err
	}
	home := homeSettings(st.Settings)
	for _, k := range []string{"featured", "newApps"} {
		if v, ok := body[k].(bool); ok {
			home[k] = v
		}
	}
	if raw, ok := body["banners"].([]any); ok {
		if len(raw) > 10 {
			return errf(422, "At most 10 banners")
		}
		banners := []any{}
		for _, b := range raw {
			m, ok := b.(map[string]any)
			if !ok {
				continue
			}
			if id, _ := m["id"].(string); id == "" {
				m["id"] = newUUID()[:8]
			}
			if _, ok := m["tone"]; !ok {
				m["tone"] = float64(0)
			}
			if _, ok := m["showText"]; !ok {
				m["showText"] = true
			}
			if _, ok := m["enabled"]; !ok {
				m["enabled"] = true
			}
			banners = append(banners, m)
		}
		home["banners"] = banners
	}
	st.Settings["home"] = home
	if err := s.saveStore(st); err != nil {
		return err
	}
	return writeJSON(w, 200, homeSettings(st.Settings))
}

func (s *Server) bannerImage(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	stored, contentType, err := s.receiveImage(r)
	if err != nil {
		return err
	}
	ext := map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}[contentType]
	return writeJSON(w, 200, map[string]any{"imageUrl": "/media/banner/" + stored.key + "." + ext})
}

var bannerFileRe = regexp.MustCompile(`^([a-f0-9]{64})\.(png|jpg|webp)$`)

func (s *Server) serveBanner(w http.ResponseWriter, r *http.Request) error {
	st, err := s.store()
	if err != nil {
		return err
	}
	if st.requireSignIn() {
		if _, err := requireUser(r); err != nil {
			return err
		}
	}
	file := r.PathValue("file")
	m := bannerFileRe.FindStringSubmatch(file)
	if m == nil {
		return errf(404, "Not found")
	}
	used := false
	for _, b := range homeSettings(st.Settings)["banners"].([]any) {
		if bm, ok := b.(map[string]any); ok && bm["imageUrl"] == "/media/banner/"+file {
			used = true
		}
	}
	if !used {
		u := userFrom(r)
		if u == nil || u.Role != "admin" {
			return errf(404, "Not found")
		}
	}
	ct := map[string]string{"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}[m[2]]
	return s.serveStored(w, r, m[1], ct)
}
