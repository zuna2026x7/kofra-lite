package server

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/scrypt"
	"golang.org/x/text/unicode/norm"
)

const sessionCookie = "kofra_session"

var permissionKeys = []string{
	"releases.review", "releases.withdraw", "apps.manage", "insights.view",
	"people.manage", "teams.manage", "developers.review", "access.review",
	"announcements.manage", "audit.view",
}

type User struct {
	ID        string
	Email     string
	Name      sql.NullString
	Role      string
	Status    string
	Via       string // session | token
	SessionID string
	TokenID   string
	Scopes    []string
}

type ctxKey struct{}

func withUser(ctx context.Context, u *User) context.Context {
	return context.WithValue(ctx, ctxKey{}, u)
}
func userFrom(r *http.Request) *User {
	u, _ := r.Context().Value(ctxKey{}).(*User)
	return u
}

var roleRank = map[string]int{"member": 0, "publisher": 1, "admin": 2}

func requireUser(r *http.Request) (*User, error) {
	u := userFrom(r)
	if u == nil {
		return nil, errf(401, "Sign in required")
	}
	return u, nil
}

func requireRole(r *http.Request, role string) (*User, error) {
	u, err := requireUser(r)
	if err != nil {
		return nil, err
	}
	if roleRank[u.Role] < roleRank[role] {
		return nil, errf(403, "You don't have permission to do that")
	}
	if role == "admin" && u.Via == "token" {
		return nil, errf(403, "API tokens can't be used for admin actions. Sign in instead.")
	}
	return u, nil
}

func requireScope(u *User, scope string) error {
	if u.Via != "token" {
		return nil
	}
	for _, s := range u.Scopes {
		if s == scope {
			return nil
		}
	}
	return errf(403, "This token lacks the %q scope", scope)
}

/* ---------- passwords: same scrypt format as the Node version ---------- */

func hashPassword(password string) (string, error) {
	// scrypt allocates a ~32 MB work buffer; hand the pages back to the OS
	// afterwards so a NAS doesn't carry them as resident memory.
	defer debug.FreeOSMemory()
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key, err := scrypt.Key([]byte(norm.NFKC.String(password)), salt, 32768, 8, 1, 32)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("scrypt$32768$8$1$%s$%s",
		base64.RawURLEncoding.EncodeToString(salt),
		base64.RawURLEncoding.EncodeToString(key)), nil
}

func verifyPassword(password, stored string) bool {
	parts := strings.Split(stored, "$")
	if len(parts) != 6 || parts[0] != "scrypt" {
		return false
	}
	n, e1 := strconv.Atoi(parts[1])
	rr, e2 := strconv.Atoi(parts[2])
	p, e3 := strconv.Atoi(parts[3])
	salt, e4 := base64.RawURLEncoding.DecodeString(parts[4])
	expected, e5 := base64.RawURLEncoding.DecodeString(parts[5])
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || e5 != nil || len(expected) == 0 {
		return false
	}
	defer debug.FreeOSMemory()
	key, err := scrypt.Key([]byte(norm.NFKC.String(password)), salt, n, rr, p, len(expected))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(key, expected) == 1
}

/* ---------- user resolution + CSRF ---------- */

func (s *Server) resolveUser(r *http.Request) (*User, error) {
	auth := r.Header.Get("Authorization")
	raw := ""
	if strings.HasPrefix(auth, "Bearer ") {
		raw = strings.TrimSpace(auth[7:])
	} else if strings.HasPrefix(auth, "Basic ") {
		if decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(auth[6:])); err == nil {
			pass := string(decoded)
			if i := strings.Index(pass, ":"); i >= 0 {
				pass = pass[i+1:]
			}
			if strings.HasPrefix(pass, "kfr_") {
				raw = pass
			}
		}
	}
	if raw != "" {
		var u User
		var tokenID, scopes string
		err := s.db.QueryRow(
			`SELECT u.id, u.email, u.name, u.role, u.status, t.id, t.scopes
			   FROM api_tokens t JOIN users u ON u.id = t.user_id
			  WHERE t.token_hash = ? AND t.expires_at > ?`, sha256Hex(raw), nowISO()).
			Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.Status, &tokenID, &scopes)
		if err != nil || u.Status != "active" {
			return nil, errf(401, "Invalid or expired API token")
		}
		u.Via, u.TokenID = "token", tokenID
		_ = json.Unmarshal([]byte(scopes), &u.Scopes)
		_, _ = s.db.Exec("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", nowISO(), tokenID)
		return &u, nil
	}
	cookie, err := r.Cookie(sessionCookie)
	if err != nil || cookie.Value == "" {
		return nil, nil
	}
	var u User
	var sessionID string
	err = s.db.QueryRow(
		`SELECT u.id, u.email, u.name, u.role, u.status, s.id
		   FROM sessions s JOIN users u ON u.id = s.user_id
		  WHERE s.id = ? AND s.expires_at > ?`, sha256Hex(cookie.Value), nowISO()).
		Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.Status, &sessionID)
	if err != nil || u.Status != "active" {
		return nil, nil
	}
	u.Via, u.SessionID = "session", sessionID
	return &u, nil
}

func (s *Server) checkWriteAllowed(r *http.Request, u *User) error {
	if u == nil {
		return nil
	}
	write := r.Method != "GET" && r.Method != "HEAD" && r.Method != "OPTIONS"
	if u.Via == "token" && write {
		hasPublish := false
		for _, sc := range u.Scopes {
			if sc == "publish" {
				hasPublish = true
			}
		}
		if !hasPublish && !(r.Method == "DELETE" && r.URL.Path == "/api/v1/tokens/current") {
			return errf(403, "This token is read-only")
		}
		return nil
	}
	if u.Via != "session" || !write {
		return nil
	}
	origin := r.Header.Get("Origin")
	if origin == "" && r.Header.Get("Referer") != "" {
		if u2, err := url.Parse(r.Header.Get("Referer")); err == nil {
			origin = u2.Scheme + "://" + u2.Host
		}
	}
	host := r.Header.Get("x-forwarded-host")
	if host == "" {
		host = r.Host
	}
	bare := func(h string) string {
		h = strings.ToLower(h)
		h = strings.TrimSuffix(h, ":80")
		h = strings.TrimSuffix(h, ":443")
		return h
	}
	originHost := ""
	if origin != "" {
		if u2, err := url.Parse(origin); err == nil {
			originHost = u2.Host
		}
	}
	if originHost == "" || bare(originHost) != bare(host) {
		return errf(403, "Cross-site request blocked")
	}
	return nil
}

func (s *Server) createSession(w http.ResponseWriter, r *http.Request, userID string) error {
	token := newToken(32)
	expires := time.Now().Add(time.Duration(s.cfg.SessionDays) * 24 * time.Hour)
	ua := r.UserAgent()
	if len(ua) > 300 {
		ua = ua[:300]
	}
	if _, err := s.db.Exec(
		"INSERT INTO sessions (id, user_id, user_agent, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
		sha256Hex(token), userID, ua, iso(expires), nowISO()); err != nil {
		return err
	}
	_, _ = s.db.Exec("UPDATE users SET last_login_at = ? WHERE id = ?", nowISO(), userID)
	s.ensureUsername(userID)
	secure := r.TLS != nil || strings.EqualFold(r.Header.Get("x-forwarded-proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/", HttpOnly: true,
		SameSite: http.SameSiteLaxMode, Secure: secure, Expires: expires,
	})
	return nil
}

func publicUser(u *User, authSource string) map[string]any {
	return map[string]any{
		"id": u.ID, "email": u.Email, "name": strPtr(u.Name),
		"role": u.Role, "authSource": authSource,
	}
}

/* ---------- login throttling ---------- */

type loginLimiter struct {
	mu       sync.Mutex
	attempts map[string]*attempt
}
type attempt struct {
	count int
	until time.Time
}

func newLoginLimiter() *loginLimiter { return &loginLimiter{attempts: map[string]*attempt{}} }

func (l *loginLimiter) check(key, name string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	busy := func(k string, max int) bool {
		a := l.attempts[k]
		return a != nil && a.until.After(now) && a.count >= max
	}
	if busy(key, 10) || busy("name|"+name, 50) {
		return errf(429, "Too many sign-in attempts. Try again in a few minutes.")
	}
	return nil
}

func (l *loginLimiter) fail(key, name string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	for _, k := range []string{key, "name|" + name} {
		a := l.attempts[k]
		if a == nil || !a.until.After(now) {
			l.attempts[k] = &attempt{count: 1, until: now.Add(15 * time.Minute)}
		} else {
			a.count++
		}
	}
	if len(l.attempts) > 10000 {
		for k, a := range l.attempts {
			if !a.until.After(now) {
				delete(l.attempts, k)
			}
		}
	}
}

func (l *loginLimiter) succeed(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.attempts, key)
}

/* ---------- auth routes ---------- */

func (s *Server) authMethods(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, 200, map[string]any{
		"password": true, "passwordReset": false, "ldap": nil, "oidc": nil, "saml": nil,
	})
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	body.Username = strings.TrimSpace(body.Username)
	if body.Username == "" || body.Password == "" {
		return errf(422, "Invalid request")
	}
	if _, err := s.store(); err != nil {
		return err
	}
	name := strings.ToLower(body.Username)
	key := clientIP(r) + "|" + name
	if err := s.limiter.check(key, name); err != nil {
		return err
	}
	var u User
	var hash sql.NullString
	err := s.db.QueryRow(
		"SELECT id, email, name, role, status, password_hash FROM users WHERE lower(email) = lower(?)",
		body.Username).Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.Status, &hash)
	if err != nil || u.Status != "active" || !hash.Valid || !verifyPassword(body.Password, hash.String) {
		s.limiter.fail(key, name)
		return errf(401, "Wrong username or password")
	}
	s.limiter.succeed(key)
	if err := s.createSession(w, r, u.ID); err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"user": publicUser(&u, "local")})
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("x-forwarded-for"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host := r.RemoteAddr
	if i := strings.LastIndex(host, ":"); i >= 0 {
		host = host[:i]
	}
	return host
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) error {
	if u := userFrom(r); u != nil && u.SessionID != "" {
		_, _ = s.db.Exec("DELETE FROM sessions WHERE id = ?", u.SessionID)
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) session(w http.ResponseWriter, r *http.Request) error {
	u := userFrom(r)
	if u == nil {
		return writeJSON(w, 200, map[string]any{"user": nil})
	}
	var username, team sql.NullString
	var profileDone sql.NullString
	_ = s.db.QueryRow("SELECT username, team, profile_done_at FROM users WHERE id = ?", u.ID).
		Scan(&username, &team, &profileDone)
	perms := []string{}
	if u.Role == "admin" && u.Via == "session" {
		perms = permissionKeys
	}
	user := publicUser(u, "local")
	user["username"] = strPtr(username)
	user["team"] = strPtr(team)
	user["profileComplete"] = profileDone.Valid
	user["permissions"] = perms
	user["roles"] = []any{}
	user["approver"] = false
	user["console"] = u.Role == "admin"
	return writeJSON(w, 200, map[string]any{"user": user})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"user": publicUser(u, "local")})
}

/* ---------- profile / account ---------- */

var usernameClean = regexp.MustCompile(`[^a-z0-9._-]+`)

func suggestUsername(email string) string {
	base := email
	if i := strings.Index(base, "@"); i >= 0 {
		base = base[:i]
	}
	base = usernameClean.ReplaceAllString(strings.ToLower(base), "")
	base = strings.TrimLeft(base, "._-")
	if len(base) > 32 {
		base = base[:32]
	}
	if len(base) < 2 {
		return "user" + base
	}
	return base
}

func (s *Server) ensureUsername(userID string) {
	var username sql.NullString
	var email string
	if err := s.db.QueryRow("SELECT username, email FROM users WHERE id = ?", userID).Scan(&username, &email); err != nil {
		return
	}
	if username.Valid && username.String != "" {
		return
	}
	wanted := suggestUsername(email)
	for i := 0; i < 50; i++ {
		candidate := wanted
		if i > 0 {
			candidate = fmt.Sprintf("%s%d", wanted, i+1)
		}
		var n int
		_ = s.db.QueryRow("SELECT count(*) FROM users WHERE lower(username) = lower(?) AND id <> ?", candidate, userID).Scan(&n)
		if n == 0 {
			_, _ = s.db.Exec("UPDATE users SET username = ? WHERE id = ? AND (username IS NULL OR username = '')", candidate, userID)
			return
		}
	}
}

func (s *Server) getProfile(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	s.ensureUsername(u.ID)
	var name, username, team, done sql.NullString
	var email string
	if err := s.db.QueryRow("SELECT name, email, username, team, profile_done_at FROM users WHERE id = ?", u.ID).
		Scan(&name, &email, &username, &team, &done); err != nil {
		return err
	}
	teams := []string{}
	rows, err := s.db.Query("SELECT DISTINCT team FROM users WHERE team IS NOT NULL AND team <> '' ORDER BY lower(team) LIMIT 200")
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var t string
			if rows.Scan(&t) == nil {
				teams = append(teams, t)
			}
		}
	}
	return writeJSON(w, 200, map[string]any{
		"name": strPtr(name), "email": email, "username": strPtr(username),
		"team": strPtr(team), "completed": done.Valid, "teams": teams, "authSource": "local",
	})
}

func (s *Server) putProfile(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	if u.Via == "token" {
		return errf(403, "Change your profile from the store, signed in")
	}
	var body struct {
		Name string `json:"name"`
		Team string `json:"team"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	body.Name = strings.TrimSpace(body.Name)
	body.Team = strings.TrimSpace(body.Team)
	if body.Name == "" || len(body.Name) > 80 {
		return errf(422, "Enter your name")
	}
	if body.Team == "" || len(body.Team) > 80 {
		return errf(422, "Enter your team")
	}
	s.ensureUsername(u.ID)
	var username sql.NullString
	err = s.db.QueryRow(
		"UPDATE users SET name = ?, team = ?, profile_done_at = coalesce(profile_done_at, ?) WHERE id = ? RETURNING username",
		body.Name, body.Team, nowISO(), u.ID).Scan(&username)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{
		"ok": true, "name": body.Name, "username": strPtr(username), "team": body.Team,
	})
}

func (s *Server) getEmailPref(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	var updates int
	_ = s.db.QueryRow("SELECT email_updates FROM users WHERE id = ?", u.ID).Scan(&updates)
	return writeJSON(w, 200, map[string]any{"updates": updates != 0, "available": false})
}

func (s *Server) putEmailPref(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	var body struct {
		Updates bool `json:"updates"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	v := 0
	if body.Updates {
		v = 1
	}
	_, err = s.db.Exec("UPDATE users SET email_updates = ? WHERE id = ?", v, u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true, "updates": body.Updates})
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	if u.Via == "token" {
		return errf(403, "Change your password from the store, signed in")
	}
	var body struct {
		Current string `json:"current"`
		Next    string `json:"next"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	if len(body.Next) < 12 {
		return errf(422, "Use a password of at least 12 characters")
	}
	var hash sql.NullString
	if err := s.db.QueryRow("SELECT password_hash FROM users WHERE id = ?", u.ID).Scan(&hash); err != nil {
		return err
	}
	if !hash.Valid || !verifyPassword(body.Current, hash.String) {
		return errf(401, "Current password is wrong")
	}
	next, err := hashPassword(body.Next)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec("UPDATE users SET password_hash = ? WHERE id = ?", next, u.ID); err != nil {
		return err
	}
	// Other sessions end; this one stays.
	_, _ = s.db.Exec("DELETE FROM sessions WHERE user_id = ? AND id <> ?", u.ID, u.SessionID)
	return writeJSON(w, 200, map[string]any{"ok": true})
}

/* ---------- API tokens ---------- */

func (s *Server) listTokens(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	rows, err := s.db.Query(
		`SELECT id, name, token_prefix, scopes, expires_at, last_used_at, created_at
		   FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`, u.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := []any{}
	for rows.Next() {
		var id, name, prefix, scopes, expires, created string
		var lastUsed sql.NullString
		if err := rows.Scan(&id, &name, &prefix, &scopes, &expires, &lastUsed, &created); err != nil {
			return err
		}
		var scopeList []string
		_ = json.Unmarshal([]byte(scopes), &scopeList)
		items = append(items, map[string]any{
			"id": id, "name": name, "prefix": prefix, "scopes": scopeList,
			"expiresAt": expires, "lastUsedAt": strPtr(lastUsed), "createdAt": created,
		})
	}
	return writeJSON(w, 200, map[string]any{"items": items})
}

func (s *Server) createToken(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	if u.Via == "token" {
		return errf(403, "Create tokens from a signed-in browser session")
	}
	var body struct {
		Name          string   `json:"name"`
		Scopes        []string `json:"scopes"`
		ExpiresInDays int      `json:"expiresInDays"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	body.Name = strings.TrimSpace(body.Name)
	if body.Name == "" || len(body.Name) > 80 {
		return errf(422, "Give the token a name")
	}
	if len(body.Scopes) == 0 {
		body.Scopes = []string{"publish"}
	}
	for _, sc := range body.Scopes {
		if sc != "publish" && sc != "read" && sc != "sandbox" {
			return errf(422, "Unknown token scope")
		}
	}
	if u.Role == "member" {
		body.Scopes = []string{"read"}
	}
	for _, sc := range body.Scopes {
		if sc == "sandbox" {
			return &httpError{status: 501, title: "Sandbox tokens are not available in Kofra Lite"}
		}
	}
	if body.ExpiresInDays < 1 || body.ExpiresInDays > 366 {
		body.ExpiresInDays = 90
	}
	token := "kfr_" + newToken(30)
	id := newUUID()
	expires := iso(time.Now().Add(time.Duration(body.ExpiresInDays) * 24 * time.Hour))
	_, err = s.db.Exec(
		`INSERT INTO api_tokens (id, user_id, name, token_hash, token_prefix, scopes, expires_at, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		id, u.ID, body.Name, sha256Hex(token), token[:10], jsonString(body.Scopes), expires, nowISO())
	if err != nil {
		return err
	}
	return writeJSON(w, 201, map[string]any{
		"id": id, "token": token, "note": "Copy this token now. It will not be shown again.",
	})
}

func (s *Server) deleteCurrentToken(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	if u.Via != "token" || u.TokenID == "" {
		return errf(400, "Send this with the API token to delete")
	}
	_, err = s.db.Exec("DELETE FROM api_tokens WHERE id = ? AND user_id = ?", u.TokenID, u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) deleteToken(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	_, err = s.db.Exec("DELETE FROM api_tokens WHERE id = ? AND user_id = ?", r.PathValue("id"), u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}
