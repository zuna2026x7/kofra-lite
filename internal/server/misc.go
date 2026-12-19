package server

import (
	"database/sql"
	"encoding/csv"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
)

/* ---------- users (admin) ---------- */

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) error {
	me, err := requireRole(r, "admin")
	if err != nil {
		return err
	}
	rows, err := s.db.Query(
		`SELECT id, email, name, username, team, role, status, auth_source, last_login_at, created_at
		   FROM users ORDER BY created_at`)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := []any{}
	for rows.Next() {
		var id, email, role, status, authSource, created string
		var name, username, team, lastLogin sql.NullString
		if err := rows.Scan(&id, &email, &name, &username, &team, &role, &status, &authSource, &lastLogin, &created); err != nil {
			return err
		}
		items = append(items, map[string]any{
			"id": id, "email": email, "name": strPtr(name), "username": strPtr(username),
			"team": strPtr(team), "role": role, "status": status, "authSource": authSource,
			"lastLoginAt": strPtr(lastLogin), "createdAt": created, "roles": []any{},
		})
	}
	return writeJSON(w, 200, map[string]any{"items": items, "canManageAdmins": me.Role == "admin"})
}

func validRole(role string) bool {
	return role == "admin" || role == "publisher" || role == "member"
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	var body struct {
		Email    string `json:"email"`
		Name     string `json:"name"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	body.Email = strings.ToLower(strings.TrimSpace(body.Email))
	if !emailRe.MatchString(body.Email) {
		return errf(422, "Enter a valid email address")
	}
	if body.Role == "" {
		body.Role = "member"
	}
	if !validRole(body.Role) {
		return errf(422, "Unknown role")
	}
	if len(body.Password) < 12 {
		return errf(422, "Use a password of at least 12 characters")
	}
	var exists int
	_ = s.db.QueryRow("SELECT count(*) FROM users WHERE lower(email) = lower(?)", body.Email).Scan(&exists)
	if exists > 0 {
		return errf(409, "A user with that email already exists")
	}
	hash, err := hashPassword(body.Password)
	if err != nil {
		return err
	}
	id := newUUID()
	var name any
	if strings.TrimSpace(body.Name) != "" {
		name = strings.TrimSpace(body.Name)
	}
	if _, err := s.db.Exec(
		`INSERT INTO users (id, email, name, password_hash, role, status, auth_source, created_at)
		 VALUES (?, ?, ?, ?, ?, 'active', 'local', ?)`,
		id, body.Email, name, hash, body.Role, nowISO()); err != nil {
		return err
	}
	s.ensureUsername(id)
	u := &User{ID: id, Email: body.Email, Role: body.Role}
	if name != nil {
		u.Name = sql.NullString{String: name.(string), Valid: true}
	}
	return writeJSON(w, 201, map[string]any{"user": publicUser(u, "local")})
}

func (s *Server) patchUser(w http.ResponseWriter, r *http.Request) error {
	me, err := requireRole(r, "admin")
	if err != nil {
		return err
	}
	var body struct {
		Role     *string `json:"role"`
		Status   *string `json:"status"`
		Password *string `json:"password"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	id := r.PathValue("id")
	if id == me.ID && ((body.Role != nil && *body.Role != me.Role) ||
		(body.Status != nil && *body.Status == "disabled")) {
		return errf(409, "You can't remove your own admin access")
	}
	var targetRole string
	if err := s.db.QueryRow("SELECT role FROM users WHERE id = ?", id).Scan(&targetRole); err != nil {
		return errf(404, "User not found")
	}
	if body.Role != nil {
		if !validRole(*body.Role) {
			return errf(422, "Unknown role")
		}
		if _, err := s.db.Exec("UPDATE users SET role = ? WHERE id = ?", *body.Role, id); err != nil {
			return err
		}
	}
	if body.Status != nil {
		if *body.Status != "active" && *body.Status != "disabled" {
			return errf(422, "Unknown status")
		}
		if _, err := s.db.Exec("UPDATE users SET status = ? WHERE id = ?", *body.Status, id); err != nil {
			return err
		}
		if *body.Status == "disabled" {
			_, _ = s.db.Exec("DELETE FROM sessions WHERE user_id = ?", id)
		}
	}
	if body.Password != nil && *body.Password != "" {
		if len(*body.Password) < 12 {
			return errf(422, "Use a password of at least 12 characters")
		}
		hash, err := hashPassword(*body.Password)
		if err != nil {
			return err
		}
		if _, err := s.db.Exec("UPDATE users SET password_hash = ? WHERE id = ?", hash, id); err != nil {
			return err
		}
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

/* ---------- announcements ---------- */

type announcement struct {
	ID, Kind, Title, Body, Audience string
	AppID                           sql.NullString
	CtaLabel, CtaURL                sql.NullString
	StartsAt                        string
	EndsAt                          sql.NullString
	CreatedAt, UpdatedAt            string
	EmailedAt                       sql.NullString
	EmailRecipients                 sql.NullInt64
}

func (s *Server) announcementJSON(n *announcement, withStats bool) map[string]any {
	status := "live"
	now := nowISO()
	if n.StartsAt > now {
		status = "scheduled"
	} else if n.EndsAt.Valid && n.EndsAt.String <= now {
		status = "ended"
	}
	var app any
	if n.AppID.Valid {
		var slug, name, summary, typ string
		var iconKey sql.NullString
		if err := s.db.QueryRow(
			"SELECT slug, name, summary, type, icon_key FROM apps WHERE id = ? AND archived_at IS NULL",
			n.AppID.String).Scan(&slug, &name, &summary, &typ, &iconKey); err == nil {
			var version sql.NullString
			_ = s.db.QueryRow(
				"SELECT version FROM releases WHERE app_id = ? AND state = 'published' ORDER BY published_at DESC LIMIT 1",
				n.AppID.String).Scan(&version)
			var iconURL any
			if iconKey.Valid {
				iconURL = "/media/icon/" + slug
			}
			app = map[string]any{
				"slug": slug, "name": name, "summary": summary, "type": typ,
				"iconUrl": iconURL, "version": strPtr(version),
			}
		}
	}
	out := map[string]any{
		"id": n.ID, "kind": n.Kind, "title": n.Title, "body": n.Body,
		"ctaLabel": strPtr(n.CtaLabel), "ctaUrl": strPtr(n.CtaURL),
		"audience": n.Audience, "startsAt": n.StartsAt, "endsAt": strPtr(n.EndsAt),
		"createdAt": n.CreatedAt, "updatedAt": n.UpdatedAt,
		"emailedAt": strPtr(n.EmailedAt), "app": app, "status": status,
	}
	if n.EmailRecipients.Valid {
		out["emailRecipients"] = n.EmailRecipients.Int64
	} else {
		out["emailRecipients"] = nil
	}
	if withStats {
		var reads int
		_ = s.db.QueryRow("SELECT count(*) FROM announcement_reads WHERE announcement_id = ?", n.ID).Scan(&reads)
		out["reads"] = reads
		var createdBy sql.NullString
		_ = s.db.QueryRow(
			`SELECT coalesce(u.name, u.email) FROM announcements a JOIN users u ON u.id = a.created_by WHERE a.id = ?`,
			n.ID).Scan(&createdBy)
		out["createdBy"] = strPtr(createdBy)
	}
	return out
}

const announcementCols = `id, kind, title, body, app_id, cta_label, cta_url, audience,
	starts_at, ends_at, created_at, updated_at, emailed_at, email_recipients`

func scanAnnouncement(rows interface{ Scan(...any) error }) (*announcement, error) {
	var n announcement
	err := rows.Scan(&n.ID, &n.Kind, &n.Title, &n.Body, &n.AppID, &n.CtaLabel, &n.CtaURL,
		&n.Audience, &n.StartsAt, &n.EndsAt, &n.CreatedAt, &n.UpdatedAt, &n.EmailedAt, &n.EmailRecipients)
	return &n, err
}

func (s *Server) currentAnnouncements(w http.ResponseWriter, r *http.Request) error {
	st, err := s.store()
	if err != nil {
		return writeJSON(w, 200, map[string]any{"items": []any{}})
	}
	u := userFrom(r)
	if u == nil && st.requireSignIn() {
		return errf(401, "Sign in required")
	}
	audiences := map[string][]string{
		"":          {"everyone"},
		"member":    {"everyone"},
		"publisher": {"everyone", "publishers"},
		"admin":     {"everyone", "publishers", "admins"},
	}
	role := ""
	if u != nil {
		role = u.Role
	}
	allowed := audiences[role]
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(allowed)), ",")
	args := []any{nowISO(), nowISO()}
	for _, a := range allowed {
		args = append(args, a)
	}
	query := "SELECT " + announcementCols + ` FROM announcements
		WHERE starts_at <= ? AND (ends_at IS NULL OR ends_at > ?) AND audience IN (` + placeholders + `)`
	if u != nil {
		query += " AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = announcements.id AND r.user_id = ?)"
		args = append(args, u.ID)
	}
	query += " ORDER BY (kind = 'important') DESC, starts_at DESC LIMIT 5"
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return err
	}
	var found []*announcement
	for rows.Next() {
		n, err := scanAnnouncement(rows)
		if err != nil {
			rows.Close()
			return err
		}
		found = append(found, n)
	}
	rows.Close()
	items := []any{}
	for _, n := range found {
		items = append(items, s.announcementJSON(n, false))
	}
	return writeJSON(w, 200, map[string]any{"items": items})
}

func (s *Server) readAnnouncement(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	var n int
	_ = s.db.QueryRow("SELECT count(*) FROM announcements WHERE id = ?", r.PathValue("id")).Scan(&n)
	if n == 0 {
		return errf(404, "Announcement not found")
	}
	_, err = s.db.Exec(
		"INSERT OR IGNORE INTO announcement_reads (announcement_id, user_id) VALUES (?, ?)",
		r.PathValue("id"), u.ID)
	if err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) listAnnouncements(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	rows, err := s.db.Query("SELECT " + announcementCols + " FROM announcements ORDER BY starts_at DESC")
	if err != nil {
		return err
	}
	var found []*announcement
	for rows.Next() {
		n, err := scanAnnouncement(rows)
		if err != nil {
			rows.Close()
			return err
		}
		found = append(found, n)
	}
	rows.Close()
	items := []any{}
	for _, n := range found {
		items = append(items, s.announcementJSON(n, true))
	}
	var everyone, publishers, admins int
	_ = s.db.QueryRow("SELECT count(*) FROM users WHERE status = 'active'").Scan(&everyone)
	_ = s.db.QueryRow("SELECT count(*) FROM users WHERE status = 'active' AND role IN ('publisher','admin')").Scan(&publishers)
	_ = s.db.QueryRow("SELECT count(*) FROM users WHERE status = 'active' AND role = 'admin'").Scan(&admins)
	return writeJSON(w, 200, map[string]any{
		"items":  items,
		"people": map[string]any{"everyone": everyone, "publishers": publishers, "admins": admins},
	})
}

type announcementBody struct {
	Kind     *string `json:"kind"`
	Title    *string `json:"title"`
	Body     *string `json:"body"`
	App      *string `json:"app"`
	CtaLabel *string `json:"ctaLabel"`
	CtaURL   *string `json:"ctaUrl"`
	Audience *string `json:"audience"`
	StartsAt *string `json:"startsAt"`
	EndsAt   *string `json:"endsAt"`
	Email    *bool   `json:"email"`
}

func (s *Server) announcementAppID(slug *string) (any, error) {
	if slug == nil || *slug == "" {
		return nil, nil
	}
	var id string
	if err := s.db.QueryRow("SELECT id FROM apps WHERE slug = ? AND archived_at IS NULL", *slug).Scan(&id); err != nil {
		return nil, errf(422, "No app with the short name %q", *slug)
	}
	return id, nil
}

func normalizeTime(v string) (string, error) {
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		return "", errf(422, "Invalid date")
	}
	return iso(t), nil
}

func (s *Server) createAnnouncement(w http.ResponseWriter, r *http.Request) error {
	u, err := requireRole(r, "admin")
	if err != nil {
		return err
	}
	var body announcementBody
	if err := readJSON(r, &body); err != nil {
		return err
	}
	if body.Email != nil && *body.Email {
		return errf(409, "Email isn't set up in Kofra Lite")
	}
	kind, title, text, audience := "news", "", "", "everyone"
	if body.Kind != nil {
		kind = *body.Kind
	}
	if body.Title != nil {
		title = strings.TrimSpace(*body.Title)
	}
	if body.Body != nil {
		text = *body.Body
	}
	if body.Audience != nil {
		audience = *body.Audience
	}
	if title == "" || len(title) > 120 {
		return errf(422, "Give the announcement a title")
	}
	if kind != "news" && kind != "update" && kind != "important" {
		return errf(422, "Unknown announcement kind")
	}
	if audience != "everyone" && audience != "publishers" && audience != "admins" {
		return errf(422, "Unknown audience")
	}
	starts := nowISO()
	if body.StartsAt != nil && *body.StartsAt != "" {
		if starts, err = normalizeTime(*body.StartsAt); err != nil {
			return err
		}
	}
	var ends any
	if body.EndsAt != nil && *body.EndsAt != "" {
		e, err := normalizeTime(*body.EndsAt)
		if err != nil {
			return err
		}
		if e <= starts {
			return errf(422, "The end must be after the start")
		}
		ends = e
	}
	var ctaLabel, ctaURL any
	if body.CtaLabel != nil && strings.TrimSpace(*body.CtaLabel) != "" {
		ctaLabel = strings.TrimSpace(*body.CtaLabel)
	}
	if body.CtaURL != nil && strings.TrimSpace(*body.CtaURL) != "" {
		ctaURL = strings.TrimSpace(*body.CtaURL)
	}
	if (ctaLabel == nil) != (ctaURL == nil) {
		return errf(422, "A button needs both a label and a link")
	}
	appID, err := s.announcementAppID(body.App)
	if err != nil {
		return err
	}
	id := newUUID()
	if _, err := s.db.Exec(
		`INSERT INTO announcements (id, kind, title, body, app_id, cta_label, cta_url, audience,
		   starts_at, ends_at, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, kind, title, text, appID, ctaLabel, ctaURL, audience, starts, ends, u.ID, nowISO(), nowISO()); err != nil {
		return err
	}
	_, _ = s.db.Exec("INSERT OR IGNORE INTO announcement_reads (announcement_id, user_id) VALUES (?, ?)", id, u.ID)
	return writeJSON(w, 201, map[string]any{"id": id})
}

func (s *Server) patchAnnouncement(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	n, err := scanAnnouncement(s.db.QueryRow(
		"SELECT "+announcementCols+" FROM announcements WHERE id = ?", r.PathValue("id")))
	if err != nil {
		return errf(404, "Announcement not found")
	}
	var body announcementBody
	if err := readJSON(r, &body); err != nil {
		return err
	}
	if body.Kind != nil {
		n.Kind = *body.Kind
	}
	if body.Title != nil {
		n.Title = strings.TrimSpace(*body.Title)
	}
	if body.Body != nil {
		n.Body = *body.Body
	}
	if body.Audience != nil {
		n.Audience = *body.Audience
	}
	if body.CtaLabel != nil {
		if strings.TrimSpace(*body.CtaLabel) == "" {
			n.CtaLabel = sql.NullString{}
		} else {
			n.CtaLabel = sql.NullString{String: strings.TrimSpace(*body.CtaLabel), Valid: true}
		}
	}
	if body.CtaURL != nil {
		if strings.TrimSpace(*body.CtaURL) == "" {
			n.CtaURL = sql.NullString{}
		} else {
			n.CtaURL = sql.NullString{String: strings.TrimSpace(*body.CtaURL), Valid: true}
		}
	}
	if n.CtaLabel.Valid != n.CtaURL.Valid {
		return errf(422, "A button needs both a label and a link")
	}
	if body.StartsAt != nil {
		if *body.StartsAt == "" {
			n.StartsAt = nowISO()
		} else if n.StartsAt, err = normalizeTime(*body.StartsAt); err != nil {
			return err
		}
	}
	if body.EndsAt != nil {
		if *body.EndsAt == "" {
			n.EndsAt = sql.NullString{}
		} else {
			e, err := normalizeTime(*body.EndsAt)
			if err != nil {
				return err
			}
			n.EndsAt = sql.NullString{String: e, Valid: true}
		}
	}
	if n.EndsAt.Valid && n.EndsAt.String <= n.StartsAt {
		return errf(422, "The end must be after the start")
	}
	var appID any
	if body.App != nil {
		if appID, err = s.announcementAppID(body.App); err != nil {
			return err
		}
	} else if n.AppID.Valid {
		appID = n.AppID.String
	}
	_, err = s.db.Exec(
		`UPDATE announcements SET kind = ?, title = ?, body = ?, app_id = ?, cta_label = ?,
		   cta_url = ?, audience = ?, starts_at = ?, ends_at = ?, updated_at = ? WHERE id = ?`,
		n.Kind, n.Title, n.Body, appID, n.CtaLabel, n.CtaURL, n.Audience,
		n.StartsAt, n.EndsAt, nowISO(), n.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) deleteAnnouncement(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	_, err := s.db.Exec("DELETE FROM announcements WHERE id = ?", r.PathValue("id"))
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

/* ---------- stats (console overview) ---------- */

func statsRange(v string) (string, int, string) {
	switch v {
	case "90d":
		return "90d", 90, "day"
	case "1y":
		return "1y", 364, "week"
	default:
		return "30d", 30, "day"
	}
}

func (s *Server) stats(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	rangeName, days, step := statsRange(r.URL.Query().Get("range"))
	since := iso(time.Now().Add(-time.Duration(days) * 24 * time.Hour))
	var downloads, downloads30, inRange, apps, releases, users int
	_ = s.db.QueryRow("SELECT count(*) FROM downloads").Scan(&downloads)
	_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE at > ?",
		iso(time.Now().Add(-30*24*time.Hour))).Scan(&downloads30)
	_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE at >= ?", since).Scan(&inRange)
	_ = s.db.QueryRow("SELECT count(*) FROM apps WHERE archived_at IS NULL").Scan(&apps)
	_ = s.db.QueryRow("SELECT count(*) FROM releases WHERE state = 'published'").Scan(&releases)
	_ = s.db.QueryRow("SELECT count(*) FROM users WHERE status = 'active'").Scan(&users)

	buckets := days
	if step == "week" {
		buckets = 52
	}
	daily := []any{}
	for i := buckets - 1; i >= 0; i-- {
		var start, end time.Time
		if step == "week" {
			end = time.Now().UTC().Add(-time.Duration(i*7) * 24 * time.Hour)
			start = end.Add(-7 * 24 * time.Hour)
		} else {
			day := time.Now().UTC().Add(-time.Duration(i) * 24 * time.Hour)
			start = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
			end = start.Add(24 * time.Hour)
		}
		var n int
		_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE at >= ? AND at < ?", iso(start), iso(end)).Scan(&n)
		daily = append(daily, map[string]any{"day": start.Format("2006-01-02"), "n": n})
	}
	byOS := []any{}
	rows, err := s.db.Query(
		"SELECT coalesce(os, 'any'), count(*) FROM downloads WHERE at >= ? GROUP BY os ORDER BY count(*) DESC", since)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var osName string
			var n int
			if rows.Scan(&osName, &n) == nil {
				byOS = append(byOS, map[string]any{"os": osName, "downloads": n})
			}
		}
	}
	topApps := []any{}
	trows, err := s.db.Query(
		`SELECT a.slug, a.name, count(d.id) AS n FROM apps a
		   LEFT JOIN downloads d ON d.app_id = a.id AND d.at >= ?
		  WHERE a.archived_at IS NULL GROUP BY a.id ORDER BY n DESC, a.name LIMIT 10`, since)
	if err == nil {
		defer trows.Close()
		for trows.Next() {
			var slug, name string
			var n int
			if trows.Scan(&slug, &name, &n) == nil {
				topApps = append(topApps, map[string]any{"slug": slug, "name": name, "downloads": n})
			}
		}
	}
	sort.Slice(topApps, func(i, j int) bool {
		return topApps[i].(map[string]any)["downloads"].(int) > topApps[j].(map[string]any)["downloads"].(int)
	})
	return writeJSON(w, 200, map[string]any{
		"range": rangeName, "step": step,
		"totals": map[string]any{
			"downloads": downloads, "downloads30d": downloads30, "downloadsInRange": inRange,
			"apps": apps, "releases": releases, "users": users, "pendingReview": 0,
		},
		"daily": daily, "byOs": byOS, "topApps": topApps,
	})
}

func (s *Server) statsCSV(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	rangeName, days, _ := statsRange(r.URL.Query().Get("range"))
	since := iso(time.Now().Add(-time.Duration(days) * 24 * time.Hour))
	w.Header().Set("content-type", "text/csv; charset=utf-8")
	w.Header().Set("content-disposition", fmt.Sprintf("attachment; filename=\"kofra-stats-%s.csv\"", rangeName))
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"day", "app", "downloads"})
	rows, err := s.db.Query(
		`SELECT substr(d.at,1,10), a.slug, count(*) FROM downloads d JOIN apps a ON a.id = d.app_id
		  WHERE d.at >= ? GROUP BY substr(d.at,1,10), a.slug ORDER BY 1, 2`, since)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var day, slug string
			var n int
			if rows.Scan(&day, &slug, &n) == nil {
				_ = cw.Write([]string{day, slug, fmt.Sprint(n)})
			}
		}
	}
	cw.Flush()
	return cw.Error()
}
