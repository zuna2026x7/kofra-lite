package server

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Host         string
	Port         int
	DataDir      string
	FilesDir     string
	DatabasePath string
	SetupToken   string
	SessionDays  int
	Demo         bool
}

func (c Config) Addr() string { return fmt.Sprintf("%s:%d", c.Host, c.Port) }

func ConfigFromEnv() Config {
	get := func(k, def string) string {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
		return def
	}
	dataDir := get("KOFRA_DATA_DIR", "./.kofra-data")
	if abs, err := filepath.Abs(dataDir); err == nil {
		dataDir = abs
	}
	port, _ := strconv.Atoi(get("KOFRA_PORT", "8080"))
	if port == 0 {
		port = 8080
	}
	sessionDays, _ := strconv.Atoi(get("KOFRA_SESSION_DAYS", "14"))
	if sessionDays == 0 {
		sessionDays = 14
	}
	filesDir := get("KOFRA_FILES_DIR", filepath.Join(dataDir, "files"))
	if abs, err := filepath.Abs(filesDir); err == nil {
		filesDir = abs
	}
	return Config{
		Host:         get("KOFRA_HOST", "0.0.0.0"),
		Port:         port,
		DataDir:      dataDir,
		FilesDir:     filesDir,
		DatabasePath: resolveDatabasePath(os.Getenv("DATABASE_URL"), dataDir),
		SetupToken:   strings.TrimSpace(os.Getenv("KOFRA_SETUP_TOKEN")),
		SessionDays:  sessionDays,
		Demo:         truthy(os.Getenv("KOFRA_DEMO")),
	}
}

func truthy(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// resolveDatabasePath mirrors the Node version: empty means kofra.db in the
// data folder, a plain/sqlite:/file: path is taken relative to it, and
// memory:// gives a throwaway database. PostgreSQL addresses are refused.
func resolveDatabasePath(value, dataDir string) string {
	raw := strings.TrimSpace(value)
	if raw == "" {
		return filepath.Join(dataDir, "kofra.db")
	}
	lower := strings.ToLower(raw)
	if strings.HasPrefix(lower, "postgres://") || strings.HasPrefix(lower, "postgresql://") {
		fmt.Fprintln(os.Stderr, "DATABASE_URL points at PostgreSQL, which Kofra no longer uses. Remove it to use kofra.db in the data folder, or set it to the path of a SQLite file.")
		os.Exit(1)
	}
	if raw == "memory://" || raw == ":memory:" {
		return ":memory:"
	}
	p := raw
	for _, prefix := range []string{"sqlite://", "sqlite:", "file://", "file:"} {
		if strings.HasPrefix(lower, prefix) {
			p = raw[len(prefix):]
			break
		}
	}
	if filepath.IsAbs(p) {
		return p
	}
	return filepath.Join(dataDir, p)
}

type Server struct {
	cfg        Config
	db         *sql.DB
	web        fs.FS
	setupToken string
	limiter    *loginLimiter
}

func New(cfg Config, webRoot fs.FS) (*Server, error) {
	if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(cfg.FilesDir, 0o755); err != nil {
		return nil, err
	}
	db, err := openDB(cfg.DatabasePath)
	if err != nil {
		return nil, err
	}
	web, err := fs.Sub(webRoot, "web")
	if err != nil {
		db.Close()
		return nil, err
	}
	s := &Server{cfg: cfg, db: db, web: web, limiter: newLoginLimiter()}
	s.setupToken = cfg.SetupToken
	if s.setupToken == "" {
		if b, err := os.ReadFile(filepath.Join(cfg.DataDir, "setup-token")); err == nil {
			s.setupToken = strings.TrimSpace(string(b))
		}
	}
	if s.setupToken == "" {
		s.setupToken = newToken(24)
	}
	if s.SetupRequired() {
		link := fmt.Sprintf("Open this link to finish setting up Kofra:\n\nhttp://localhost:%d/setup?token=%s\n\nThis file is deleted when setup is complete.\n", cfg.Port, s.setupToken)
		_ = os.WriteFile(filepath.Join(cfg.DataDir, "setup-link.txt"), []byte(link), 0o600)
	}
	return s, nil
}

func (s *Server) Close() error { return s.db.Close() }

func (s *Server) SetupRequired() bool {
	var n int
	err := s.db.QueryRow("SELECT count(*) FROM store").Scan(&n)
	return err != nil || n == 0
}

/* ---------- helpers ---------- */

type httpError struct {
	status int
	title  string
	detail any
}

func (e *httpError) Error() string { return e.title }
func errf(status int, format string, args ...any) error {
	return &httpError{status: status, title: fmt.Sprintf(format, args...)}
}

type handlerFunc func(w http.ResponseWriter, r *http.Request) error

func (s *Server) wrap(h handlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("x-frame-options", "DENY")
		w.Header().Set("referrer-policy", "same-origin")
		w.Header().Set("x-content-type-options", "nosniff")
		user, err := s.resolveUser(r)
		if err != nil {
			writeProblem(w, err)
			return
		}
		if user != nil {
			r = r.WithContext(withUser(r.Context(), user))
		}
		if err := s.checkWriteAllowed(r, user); err != nil {
			writeProblem(w, err)
			return
		}
		if err := h(w, r); err != nil {
			writeProblem(w, err)
		}
	}
}

func writeProblem(w http.ResponseWriter, err error) {
	status, title, detail := 500, "Something went wrong", any(nil)
	if he, ok := err.(*httpError); ok {
		status, title, detail = he.status, he.title, he.detail
	} else {
		fmt.Fprintln(os.Stderr, "kofra-lite:", err)
	}
	w.Header().Set("content-type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"type": "about:blank", "title": title, "status": status, "detail": detail,
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) error {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	return json.NewEncoder(w).Encode(v)
}

func readJSON(r *http.Request, v any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	if err := dec.Decode(v); err != nil {
		return errf(422, "Invalid request")
	}
	return nil
}

func readJSONMap(r *http.Request) (map[string]any, error) {
	m := map[string]any{}
	if r.Body == nil {
		return m, nil
	}
	defer r.Body.Close()
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20)).Decode(&m); err != nil {
		if err.Error() == "EOF" {
			return m, nil
		}
		return nil, errf(422, "Invalid request")
	}
	return m, nil
}

func nowISO() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }
func iso(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func newToken(bytes int) string {
	b := make([]byte, bytes)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func sha256Hex(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func safeEqual(a, b string) bool {
	return len(a) == len(b) && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func strPtr(s sql.NullString) any {
	if !s.Valid {
		return nil
	}
	return s.String
}

func parseJSONMap(raw string) map[string]any {
	m := map[string]any{}
	if raw != "" {
		_ = json.Unmarshal([]byte(raw), &m)
	}
	return m
}

func jsonString(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func slugify(name string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(name) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastDash = false
		} else if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	s := strings.Trim(b.String(), "-")
	if len(s) > 40 {
		s = strings.Trim(s[:40], "-")
	}
	if len(s) < 2 {
		return "store"
	}
	return s
}

/* ---------- routing ---------- */

var shellRoutes = []string{
	"/", "/browse", "/top", "/new", "/updates", "/downloads", "/desktop",
	"/installed", "/my-apps", "/access-requests", "/developer-access",
	"/guides/vscode", "/guides/chrome", "/account", "/connect", "/publish",
}

var consoleRoutes = []string{
	"/console", "/console/review", "/console/apps", "/console/people",
	"/console/roles", "/console/flows", "/console/developers", "/console/teams",
	"/console/access-requests", "/console/code-scanning", "/console/settings",
	"/console/server", "/console/announcements", "/console/audit",
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	on := func(pattern string, h handlerFunc) { mux.HandleFunc(pattern, s.wrap(h)) }

	// Core API
	on("GET /healthz", func(w http.ResponseWriter, r *http.Request) error {
		return writeJSON(w, 200, map[string]any{"ok": true, "database": "sqlite"})
	})
	on("GET /api/v1/setup/status", s.setupStatus)
	on("POST /api/v1/setup", s.setup)
	on("GET /api/v1/store", s.getStore)
	on("GET /api/v1/store/settings", s.storeSettings)
	on("PATCH /api/v1/store", s.patchStore)
	on("POST /api/v1/store/logo", s.uploadLogo)
	on("DELETE /api/v1/store/logo", s.deleteLogo)
	on("GET /brand/logo", s.brandLogo)
	on("GET /theme.css", s.themeCSS)
	on("POST /api/v1/theme/preview", s.themePreview)
	on("GET /api/v1/theme/presets", s.themePresets)
	on("GET /api/v1/home", s.home)
	on("PUT /api/v1/store/home", s.putHome)
	on("POST /api/v1/store/banner-image", s.bannerImage)
	on("GET /media/banner/{file}", s.serveBanner)

	on("GET /api/v1/auth/methods", s.authMethods)
	on("POST /api/v1/auth/login", s.login)
	on("POST /api/v1/auth/logout", s.logout)
	on("GET /api/v1/auth/session", s.session)
	on("GET /api/v1/me", s.me)
	on("GET /api/v1/me/profile", s.getProfile)
	on("PUT /api/v1/me/profile", s.putProfile)
	on("GET /api/v1/me/email", s.getEmailPref)
	on("PUT /api/v1/me/email", s.putEmailPref)
	on("POST /api/v1/me/password", s.changePassword)
	on("GET /api/v1/tokens", s.listTokens)
	on("POST /api/v1/tokens", s.createToken)
	on("DELETE /api/v1/tokens/current", s.deleteCurrentToken)
	on("DELETE /api/v1/tokens/{id}", s.deleteToken)

	on("GET /api/v1/apps", s.listApps)
	on("POST /api/v1/apps", s.createApp)
	on("GET /api/v1/apps/{slug}", s.getApp)
	on("PATCH /api/v1/apps/{slug}", s.patchApp)
	on("DELETE /api/v1/apps/{slug}", s.deleteApp)
	on("PUT /api/v1/apps/{slug}/promote", s.promoteApp)
	on("DELETE /api/v1/apps/{slug}/promote", s.unpromoteApp)
	on("POST /api/v1/apps/{slug}/icon", s.uploadIcon)
	on("POST /api/v1/apps/{slug}/screenshots", s.uploadScreenshots)
	on("DELETE /api/v1/apps/{slug}/screenshots/{id}", s.deleteScreenshot)
	on("GET /media/icon/{slug}", s.serveIcon)
	on("GET /media/screenshot/{id}", s.serveScreenshot)
	on("POST /api/v1/apps/{slug}/releases", s.createRelease)
	on("GET /download/{id}", s.download)
	on("GET /download/{id}/{name}", s.download)
	on("GET /api/v1/apps/{slug}/reviews", s.listReviews)
	on("PUT /api/v1/apps/{slug}/review", s.putReview)
	on("DELETE /api/v1/apps/{slug}/review", s.deleteMyReview)
	on("DELETE /api/v1/reviews/{id}", s.deleteReview)
	on("PUT /api/v1/apps/{slug}/like", s.likeApp)
	on("DELETE /api/v1/apps/{slug}/like", s.unlikeApp)
	on("POST /api/v1/releases/{id}/yank", s.yankRelease)
	on("POST /api/v1/releases/{id}/restore", s.restoreRelease)
	on("POST /api/v1/apps/{slug}/rollback", s.rollbackApp)

	on("GET /api/v1/users", s.listUsers)
	on("POST /api/v1/users", s.createUser)
	on("PATCH /api/v1/users/{id}", s.patchUser)
	on("GET /api/v1/announcements/current", s.currentAnnouncements)
	on("POST /api/v1/announcements/{id}/read", s.readAnnouncement)
	on("GET /api/v1/announcements", s.listAnnouncements)
	on("POST /api/v1/announcements", s.createAnnouncement)
	on("PATCH /api/v1/announcements/{id}", s.patchAnnouncement)
	on("DELETE /api/v1/announcements/{id}", s.deleteAnnouncement)
	on("GET /api/v1/stats", s.stats)
	on("GET /api/v1/stats.csv", s.statsCSV)

	// Benign empty reads for cut features, so core pages render; mutations 501.
	on("GET /api/v1/ai/settings", s.emptyNull)
	on("GET /api/v1/admin/smtp", s.emptyNull)
	on("GET /api/v1/roles", s.emptyItems)
	on("GET /api/v1/teams", s.emptyItems)
	on("GET /api/v1/access-requests", s.emptyPending)
	on("GET /api/v1/developer-requests", s.emptyPending)
	on("GET /api/v1/approvals/summary", func(w http.ResponseWriter, r *http.Request) error {
		return writeJSON(w, 200, map[string]any{"waiting": 0})
	})
	on("GET /api/v1/approval-flows/preview", func(w http.ResponseWriter, r *http.Request) error {
		return writeJSON(w, 200, map[string]any{"review": false})
	})
	on("GET /api/v1/source/options", func(w http.ResponseWriter, r *http.Request) error {
		return writeJSON(w, 200, map[string]any{
			"required": false, "zip": false, "gitlab": nil, "svn": nil,
			"scanning": map[string]any{"on": false},
		})
	})
	on("GET /api/v1/admin/update", func(w http.ResponseWriter, r *http.Request) error {
		if _, err := requireRole(r, "admin"); err != nil {
			return err
		}
		return writeJSON(w, 200, map[string]any{
			"current": "lite", "latest": nil, "available": false, "canApply": false,
			"method": "manual", "status": nil, "checkedAt": nowISO(),
		})
	})
	on("GET /api/v1/apps/{slug}/rollout-teams", s.emptyItems)
	on("GET /api/v1/apps/{slug}/access", s.emptyItems)
	on("GET /api/v1/apps/{slug}/access-requests/mine", s.emptyNull)

	// Web UI
	for _, route := range shellRoutes {
		on("GET "+route, s.shellPage("app.html"))
	}
	on("GET /category/{type}", s.shellPage("app.html"))
	on("GET /apps/{slug}", s.shellPage("app.html"))
	on("GET /manage/{slug}", s.shellPage("app.html"))
	on("GET /insights/{slug}", s.shellPage("app.html"))
	for _, route := range consoleRoutes {
		on("GET "+route, s.consolePage)
	}
	on("GET /login", s.shellPage("login.html"))
	on("GET /forgot-password", s.shellPage("reset.html"))
	on("GET /reset-password", s.shellPage("reset.html"))
	on("GET /setup", s.shellPage("setup.html"))
	on("GET /setup/server", s.shellPage("server-setup.html"))
	on("GET /assets/{file...}", s.asset)

	// Everything else under /api/ is a cut feature: explicit 501, never fake
	// success. Registered per method because a method-less "/api/" conflicts
	// with the "GET /" shell route in ServeMux pattern rules.
	for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
		mux.HandleFunc(method+" /api/", s.wrap(s.notImplemented))
		if method != "GET" {
			mux.HandleFunc(method+" /", s.wrap(func(w http.ResponseWriter, r *http.Request) error {
				return errf(404, "No route for %s %s", r.Method, r.URL.Path)
			}))
		}
	}
	return mux
}

func (s *Server) notImplemented(w http.ResponseWriter, r *http.Request) error {
	return &httpError{status: 501, title: "Not available in Kofra Lite",
		detail: "This enterprise feature was cut from the lightweight core version."}
}

func (s *Server) emptyNull(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, 200, nil)
}
func (s *Server) emptyItems(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, 200, map[string]any{"items": []any{}})
}
func (s *Server) emptyPending(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, 200, map[string]any{"items": []any{}, "pending": 0})
}

func (s *Server) shellPage(name string) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		return s.serveWebFile(w, r, name, "no-cache")
	}
}

func (s *Server) consolePage(w http.ResponseWriter, r *http.Request) error {
	u := userFrom(r)
	if u == nil {
		http.Redirect(w, r, "/login?next="+url.QueryEscape(r.URL.Path), http.StatusFound)
		return nil
	}
	if u.Role != "admin" {
		http.Redirect(w, r, "/", http.StatusFound)
		return nil
	}
	w.Header().Set("vary", "cookie")
	return s.serveWebFile(w, r, "app.html", "private, no-cache")
}

func (s *Server) asset(w http.ResponseWriter, r *http.Request) error {
	file := r.PathValue("file")
	clean := path.Clean("/" + file)
	if strings.Contains(clean, "..") {
		return errf(404, "Not found")
	}
	cache := "no-cache"
	if strings.HasPrefix(clean, "/fonts/") {
		cache = "public, max-age=31536000, immutable"
	}
	if strings.HasPrefix(clean, "/sdk/") {
		w.Header().Set("access-control-allow-origin", "*")
	}
	return s.serveWebFile(w, r, strings.TrimPrefix(clean, "/"), cache)
}

func (s *Server) serveWebFile(w http.ResponseWriter, r *http.Request, name, cache string) error {
	data, err := fs.ReadFile(s.web, name)
	if err != nil {
		return errf(404, "Not found")
	}
	etag := fmt.Sprintf("W/\"%x-%x\"", len(data), sha256.Sum256(data))
	w.Header().Set("cache-control", cache)
	w.Header().Set("etag", etag)
	if r.Header.Get("if-none-match") == etag {
		w.WriteHeader(304)
		return nil
	}
	ct := mime.TypeByExtension(path.Ext(name))
	switch path.Ext(name) {
	case ".html":
		ct = "text/html; charset=utf-8"
	case ".css":
		ct = "text/css; charset=utf-8"
	case ".js":
		ct = "text/javascript; charset=utf-8"
	case ".svg":
		ct = "image/svg+xml"
	case ".woff2":
		ct = "font/woff2"
	}
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("content-type", ct)
	w.WriteHeader(200)
	_, err = w.Write(data)
	return err
}
