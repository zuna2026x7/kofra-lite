package server

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

/* ---------- file storage: content-addressed, same layout as upstream ---------- */

type storedFile struct {
	key    string
	size   int64
	sha256 string
}

func (s *Server) storeStream(src io.Reader, maxBytes int64) (*storedFile, error) {
	tmpDir := filepath.Join(s.cfg.FilesDir, "tmp")
	if err := os.MkdirAll(tmpDir, 0o755); err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(tmpDir, "upload-*")
	if err != nil {
		return nil, err
	}
	tmpName := tmp.Name()
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(tmp, hash), io.LimitReader(src, maxBytes+1))
	tmp.Close()
	if err != nil {
		os.Remove(tmpName)
		return nil, err
	}
	if size > maxBytes {
		os.Remove(tmpName)
		return nil, errf(413, "File is larger than %d MB", maxBytes/1024/1024)
	}
	key := hex.EncodeToString(hash.Sum(nil))
	dest := s.storedPath(key)
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		os.Remove(tmpName)
		return nil, err
	}
	if _, err := os.Stat(dest); err == nil {
		os.Remove(tmpName) // identical upload already stored
	} else if err := os.Rename(tmpName, dest); err != nil {
		os.Remove(tmpName)
		return nil, err
	}
	return &storedFile{key: key, size: size, sha256: key}, nil
}

func (s *Server) storedPath(key string) string {
	return filepath.Join(s.cfg.FilesDir, key[:2], key)
}

var storageKeyRe = regexp.MustCompile(`^[a-f0-9]{64}$`)

func (s *Server) serveStored(w http.ResponseWriter, r *http.Request, key, contentType string) error {
	if !storageKeyRe.MatchString(key) {
		return errf(404, "Not found")
	}
	f, err := os.Open(s.storedPath(key))
	if err != nil {
		return errf(404, "Not found")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return errf(404, "Not found")
	}
	w.Header().Set("content-type", contentType)
	w.Header().Set("cache-control", "private, max-age=86400")
	http.ServeContent(w, r, "", info.ModTime(), f)
	return nil
}

func (s *Server) receiveImage(r *http.Request) (*storedFile, string, error) {
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		return nil, "", errf(422, "Attach an image")
	}
	var header *multipart.FileHeader
	for _, headers := range r.MultipartForm.File {
		if len(headers) > 0 {
			header = headers[0]
			break
		}
	}
	if header == nil {
		return nil, "", errf(422, "Attach an image")
	}
	contentType := header.Header.Get("Content-Type")
	if contentType != "image/png" && contentType != "image/jpeg" && contentType != "image/webp" {
		return nil, "", errf(415, "Use a PNG, JPEG or WebP image")
	}
	f, err := header.Open()
	if err != nil {
		return nil, "", err
	}
	defer f.Close()
	stored, err := s.storeStream(f, 10*1024*1024)
	if err != nil {
		if he, ok := err.(*httpError); ok && he.status == 413 {
			return nil, "", errf(413, "Images can be at most 10 MB")
		}
		return nil, "", err
	}
	return stored, contentType, nil
}

/* ---------- platform detection (ported from upstream detect.ts) ---------- */

func detectOS(fileName string) string {
	n := strings.ToLower(fileName)
	for _, e := range []struct {
		exts []string
		os   string
	}{
		{[]string{".msi", ".msix", ".msixbundle", ".appx", ".exe"}, "windows"},
		{[]string{".deb", ".rpm", ".appimage", ".snap", ".flatpak"}, "linux"},
		{[]string{".dmg", ".pkg"}, "macos"},
		{[]string{".apk", ".aab"}, "android"},
		{[]string{".ipa"}, "ios"},
		{[]string{".bin", ".hex", ".img", ".elf", ".uf2", ".fw", ".dfu"}, "firmware"},
	} {
		for _, ext := range e.exts {
			if strings.HasSuffix(n, ext) {
				return e.os
			}
		}
	}
	switch {
	case regexp.MustCompile(`win(dows|32|64)?[-_.]`).MatchString(n):
		return "windows"
	case regexp.MustCompile(`(mac(os)?|darwin|osx)[-_.]`).MatchString(n):
		return "macos"
	case regexp.MustCompile(`linux[-_.]`).MatchString(n):
		return "linux"
	case strings.HasSuffix(n, ".whl") && strings.Contains(n, "win"):
		return "windows"
	case strings.HasSuffix(n, ".whl") && strings.Contains(n, "macosx"):
		return "macos"
	case strings.HasSuffix(n, ".whl") && strings.Contains(n, "linux"):
		return "linux"
	}
	return "any"
}

func detectArch(fileName string) string {
	n := strings.ToLower(fileName)
	switch {
	case strings.Contains(n, "arm64") || strings.Contains(n, "aarch64"):
		return "arm64"
	case strings.Contains(n, "armv7") || strings.Contains(n, "armhf") || strings.Contains(n, "arm32"):
		return "armv7"
	case strings.Contains(n, "x86_64") || strings.Contains(n, "amd64") || strings.Contains(n, "x64") || strings.Contains(n, "win64"):
		return "x64"
	case strings.Contains(n, "universal") || strings.Contains(n, "fat"):
		return "universal"
	case regexp.MustCompile(`i[3-6]86|x86|win32`).MatchString(n):
		return "x86"
	}
	return "any"
}

func detectClient(r *http.Request) (string, string) {
	ua := strings.ToLower(r.UserAgent())
	hintPlatform := strings.ToLower(strings.ReplaceAll(r.Header.Get("sec-ch-ua-platform"), `"`, ""))
	hintArch := strings.ToLower(strings.ReplaceAll(r.Header.Get("sec-ch-ua-arch"), `"`, ""))
	p := hintPlatform
	if p == "" {
		p = ua
	}
	osName := "any"
	switch {
	case strings.Contains(p, "android"):
		osName = "android"
	case strings.Contains(p, "iphone") || strings.Contains(p, "ipad") || strings.Contains(p, "ios"):
		osName = "ios"
	case strings.Contains(p, "windows"):
		osName = "windows"
	case strings.Contains(p, "mac os") || strings.Contains(p, "macos") || strings.Contains(p, "macintosh"):
		osName = "macos"
	case strings.Contains(p, "linux") || strings.Contains(p, "x11") || strings.Contains(p, "cros") || strings.Contains(p, "ubuntu") || strings.Contains(p, "debian"):
		osName = "linux"
	}
	arch := "any"
	switch {
	case hintArch == "arm" || strings.Contains(ua, "aarch64") || strings.Contains(ua, "arm64"):
		arch = "arm64"
	case hintArch == "x86" || strings.Contains(ua, "x86_64") || strings.Contains(ua, "win64") || strings.Contains(ua, "wow64") || strings.Contains(ua, "amd64") || strings.Contains(ua, "x64"):
		arch = "x64"
	case osName == "windows" || osName == "linux":
		arch = "x64"
	}
	if v := r.URL.Query().Get("os"); validOS(v) {
		osName = v
	}
	if v := r.URL.Query().Get("arch"); validArch(v) {
		arch = v
	}
	return osName, arch
}

func validOS(v string) bool {
	switch v {
	case "windows", "macos", "linux", "android", "ios", "web", "firmware", "any":
		return true
	}
	return false
}
func validArch(v string) bool {
	switch v {
	case "x64", "arm64", "x86", "armv7", "universal", "any":
		return true
	}
	return false
}

type artifact struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
	OS       string `json:"os"`
	Arch     string `json:"arch"`
	Size     int64  `json:"size"`
	Sha256   string `json:"sha256"`
	Signed   bool   `json:"signed"`
}

func pickArtifact(files []artifact, osName, arch string) *artifact {
	score := func(f artifact) int {
		switch {
		case f.OS == osName && f.Arch == arch:
			return 4
		case f.OS == osName && (f.Arch == "any" || f.Arch == "universal"):
			return 3
		case f.OS == osName && arch == "any":
			return 2
		case f.OS == "any":
			return 1
		}
		return 0
	}
	var best *artifact
	bestScore := 0
	for i := range files {
		if sc := score(files[i]); sc > bestScore {
			best, bestScore = &files[i], sc
		}
	}
	return best
}

func matchJSON(files []artifact, osName, arch string) any {
	m := pickArtifact(files, osName, arch)
	if m == nil {
		return nil
	}
	return map[string]any{
		"id": m.ID, "fileName": m.FileName, "os": m.OS, "arch": m.Arch,
		"size": m.Size, "sha256": m.Sha256, "url": "/download/" + m.ID,
	}
}

/* ---------- apps ---------- */

type appRow struct {
	ID, Slug, Type, Name, Summary, Description string
	Category, Homepage, OwnerID                sql.NullString
	IconKey, IconType                          sql.NullString
	Visibility                                 string
	PromotedAt, PromoHeadline                  sql.NullString
	PromoTone                                  int
}

func (s *Server) viewer(r *http.Request) (*Store, *User, error) {
	st, err := s.store()
	if err != nil {
		return nil, nil, err
	}
	u := userFrom(r)
	if st.requireSignIn() && u == nil {
		return nil, nil, errf(401, "Sign in required")
	}
	return st, u, nil
}

func (s *Server) loadApp(slug string) (*appRow, error) {
	var a appRow
	err := s.db.QueryRow(
		`SELECT id, slug, type, name, summary, description, category, homepage, owner_id,
		        icon_key, icon_type, visibility, promoted_at, promo_headline, promo_tone
		   FROM apps WHERE slug = ? AND archived_at IS NULL`, slug).
		Scan(&a.ID, &a.Slug, &a.Type, &a.Name, &a.Summary, &a.Description, &a.Category,
			&a.Homepage, &a.OwnerID, &a.IconKey, &a.IconType, &a.Visibility,
			&a.PromotedAt, &a.PromoHeadline, &a.PromoTone)
	if err == sql.ErrNoRows {
		return nil, errf(404, "App not found")
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func canManage(u *User, a *appRow) bool {
	return u != nil && (u.Role == "admin" || (a.OwnerID.Valid && u.ID == a.OwnerID.String))
}

func (s *Server) requireManage(r *http.Request, a *appRow) (*User, error) {
	u, err := requireRole(r, "publisher")
	if err != nil {
		// Admins hold publisher rank; owners who are members cannot manage.
		return nil, err
	}
	if err := requireScope(u, "publish"); err != nil {
		return nil, err
	}
	if !canManage(u, a) {
		return nil, errf(403, "Only the app's owner or an admin can change it")
	}
	return u, nil
}

func (s *Server) releaseFiles(releaseID string) ([]artifact, error) {
	rows, err := s.db.Query(
		"SELECT id, file_name, os, arch, size, sha256 FROM artifacts WHERE release_id = ? ORDER BY file_name", releaseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	files := []artifact{}
	for rows.Next() {
		var f artifact
		if err := rows.Scan(&f.ID, &f.FileName, &f.OS, &f.Arch, &f.Size, &f.Sha256); err != nil {
			return nil, err
		}
		files = append(files, f)
	}
	return files, rows.Err()
}

func (s *Server) listApps(w http.ResponseWriter, r *http.Request) error {
	st, u, err := s.viewer(r)
	if err != nil {
		return err
	}
	_ = st
	q := r.URL.Query()
	mine, all, downloaded := q.Get("mine") == "1", q.Get("all") == "1", q.Get("downloaded") == "1"
	if mine {
		if _, err := requireRole(r, "publisher"); err != nil {
			return err
		}
	}
	if all {
		uu, err := requireUser(r)
		if err != nil {
			return err
		}
		if uu.Role != "admin" {
			return errf(403, "Only the store's admins and reviewers see every app")
		}
	}
	if downloaded {
		if _, err := requireUser(r); err != nil {
			return err
		}
	}
	osName, arch := detectClient(r)
	rows, err := s.db.Query(
		`SELECT a.id, a.slug, a.type, a.category, a.icon_key, a.owner_id, a.name, a.summary,
		        coalesce(u.name, u.email), u.team, a.visibility, a.promoted_at, a.promo_headline, a.promo_tone
		   FROM apps a LEFT JOIN users u ON u.id = a.owner_id
		  WHERE a.archived_at IS NULL ORDER BY a.name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type rawApp struct {
		a         appRow
		publisher sql.NullString
		team      sql.NullString
	}
	var raw []rawApp
	for rows.Next() {
		var ra rawApp
		if err := rows.Scan(&ra.a.ID, &ra.a.Slug, &ra.a.Type, &ra.a.Category, &ra.a.IconKey,
			&ra.a.OwnerID, &ra.a.Name, &ra.a.Summary, &ra.publisher, &ra.team,
			&ra.a.Visibility, &ra.a.PromotedAt, &ra.a.PromoHeadline, &ra.a.PromoTone); err != nil {
			return err
		}
		raw = append(raw, ra)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	items := []map[string]any{}
	for _, ra := range raw {
		a := ra.a
		if mine && u.Role != "admin" && !(a.OwnerID.Valid && a.OwnerID.String == u.ID) {
			continue
		}
		if t := q.Get("type"); t != "" && a.Type != t {
			continue
		}
		if needle := strings.ToLower(strings.TrimSpace(q.Get("q"))); needle != "" {
			hay := strings.ToLower(a.Name + " " + a.Summary + " " + ra.publisher.String)
			if !strings.Contains(hay, needle) {
				continue
			}
		}
		// Latest published release.
		var releaseID, version, channel, source sql.NullString
		var publishedAt sql.NullString
		_ = s.db.QueryRow(
			`SELECT id, version, channel, source, published_at FROM releases
			  WHERE app_id = ? AND state = 'published' ORDER BY published_at DESC LIMIT 1`, a.ID).
			Scan(&releaseID, &version, &channel, &source, &publishedAt)
		if !all && !mine && !releaseID.Valid {
			continue
		}
		files := []artifact{}
		if releaseID.Valid {
			files, err = s.releaseFiles(releaseID.String)
			if err != nil {
				return err
			}
		}
		var downloads, downloads30, likes, pending int
		var ratingAvg sql.NullFloat64
		var ratingCount int
		var firstPublished sql.NullString
		_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE app_id = ?", a.ID).Scan(&downloads)
		_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE app_id = ? AND at > ?",
			a.ID, iso(time.Now().Add(-30*24*time.Hour))).Scan(&downloads30)
		_ = s.db.QueryRow("SELECT count(*) FROM likes WHERE app_id = ?", a.ID).Scan(&likes)
		_ = s.db.QueryRow("SELECT avg(rating), count(*) FROM reviews WHERE app_id = ?", a.ID).Scan(&ratingAvg, &ratingCount)
		_ = s.db.QueryRow("SELECT min(published_at) FROM releases WHERE app_id = ? AND state IN ('published','deprecated')", a.ID).Scan(&firstPublished)
		platforms := []string{}
		seen := map[string]bool{}
		for _, f := range files {
			if !seen[f.OS] {
				seen[f.OS] = true
				platforms = append(platforms, f.OS)
			}
		}
		var iconURL any
		if a.IconKey.Valid {
			iconURL = "/media/icon/" + a.Slug
		}
		item := map[string]any{
			"id": a.ID, "slug": a.Slug, "type": a.Type, "category": strPtr(a.Category),
			"ownerId": strPtr(a.OwnerID), "name": a.Name, "summary": a.Summary,
			"publisher": strPtr(ra.publisher), "team": strPtr(ra.team),
			"version": strPtr(version), "channel": strPtr(channel),
			"updatedAt": strPtr(publishedAt), "releaseId": strPtr(releaseID),
			"source": strPtr(source), "files": files, "downloads": downloads,
			"rating": ratingAvg.Float64, "ratingCount": ratingCount, "likes": likes,
			"pendingReleases": pending, "firstPublishedAt": strPtr(firstPublished),
			"downloads30d": downloads30, "promotedAt": strPtr(a.PromotedAt),
			"promoHeadline": strPtr(a.PromoHeadline), "promoTone": a.PromoTone,
			"visibility": a.Visibility, "locked": false,
			"iconUrl": iconURL, "platforms": platforms,
			"match": matchJSON(files, osName, arch),
		}
		if downloaded {
			var last sql.NullString
			_ = s.db.QueryRow("SELECT max(at) FROM downloads WHERE app_id = ? AND user_id = ?", a.ID, u.ID).Scan(&last)
			if !last.Valid {
				continue
			}
			item["downloadedAt"] = last.String
		}
		items = append(items, item)
	}
	sort.SliceStable(items, func(i, j int) bool {
		mi, mj := items[i]["match"] != nil, items[j]["match"] != nil
		if mi != mj {
			return mi
		}
		if downloaded {
			return items[i]["downloadedAt"].(string) > items[j]["downloadedAt"].(string)
		}
		ui, _ := items[i]["updatedAt"].(string)
		uj, _ := items[j]["updatedAt"].(string)
		return ui > uj
	})
	return writeJSON(w, 200, map[string]any{
		"client": map[string]any{"os": osName, "arch": arch},
		"items":  items, "total": len(items),
	})
}

var slugRe = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`)
var appTypeRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,40}$`)

func (s *Server) createApp(w http.ResponseWriter, r *http.Request) error {
	u, err := requireRole(r, "publisher")
	if err != nil {
		return err
	}
	if err := requireScope(u, "publish"); err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	var body struct {
		Slug        string `json:"slug"`
		Name        string `json:"name"`
		Type        string `json:"type"`
		Summary     string `json:"summary"`
		Description string `json:"description"`
		Category    string `json:"category"`
		Homepage    string `json:"homepage"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	body.Name = strings.TrimSpace(body.Name)
	body.Summary = strings.TrimSpace(body.Summary)
	if !slugRe.MatchString(body.Slug) {
		return errf(422, "Use lowercase letters, numbers and dashes for the short name")
	}
	if body.Name == "" || len(body.Name) > 80 {
		return errf(422, "Give the app a name")
	}
	if !appTypeRe.MatchString(body.Type) {
		return errf(422, "Choose an app type")
	}
	if body.Summary == "" || len(body.Summary) > 140 {
		return errf(422, "Give the app a one-line summary")
	}
	enabled := false
	for _, t := range st.enabledAppTypes() {
		if t == body.Type {
			enabled = true
		}
	}
	if !enabled {
		return errf(422, "This store doesn't accept %q apps", body.Type)
	}
	var exists int
	_ = s.db.QueryRow("SELECT count(*) FROM apps WHERE slug = ?", body.Slug).Scan(&exists)
	if exists > 0 {
		return errf(409, "An app with that short name already exists")
	}
	id := newUUID()
	var category, homepage any
	if strings.TrimSpace(body.Category) != "" {
		category = strings.TrimSpace(body.Category)
	}
	if strings.TrimSpace(body.Homepage) != "" {
		homepage = strings.TrimSpace(body.Homepage)
	}
	_, err = s.db.Exec(
		`INSERT INTO apps (id, slug, type, name, summary, description, category, homepage, owner_id, visibility, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'everyone', ?, ?)`,
		id, body.Slug, body.Type, body.Name, body.Summary, body.Description,
		category, homepage, u.ID, nowISO(), nowISO())
	if err != nil {
		return err
	}
	return writeJSON(w, 201, map[string]any{"id": id, "slug": body.Slug})
}

func (s *Server) getApp(w http.ResponseWriter, r *http.Request) error {
	_, u, err := s.viewer(r)
	if err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	manage := canManage(u, a)
	osName, arch := detectClient(r)
	states := "'published','deprecated'"
	if manage {
		states = "'published','deprecated','yanked','rolled_back'"
	}
	rows, err := s.db.Query(
		`SELECT id, version, channel, state, notes, source, published_at, created_at
		   FROM releases WHERE app_id = ? AND state IN (`+states+`)
		  ORDER BY coalesce(published_at, created_at) DESC`, a.ID)
	if err != nil {
		return err
	}
	// Collect first, then enrich: the pool has one connection, so querying
	// while iterating rows would deadlock.
	type rawRelease struct {
		id, version, channel, state, source, created string
		notes, published                             sql.NullString
	}
	var rawReleases []rawRelease
	for rows.Next() {
		var rr rawRelease
		if err := rows.Scan(&rr.id, &rr.version, &rr.channel, &rr.state, &rr.notes, &rr.source, &rr.published, &rr.created); err != nil {
			rows.Close()
			return err
		}
		rawReleases = append(rawReleases, rr)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	releases := []map[string]any{}
	var latest map[string]any
	var latestFiles []artifact
	for _, rr := range rawReleases {
		files, err := s.releaseFiles(rr.id)
		if err != nil {
			return err
		}
		rel := map[string]any{
			"id": rr.id, "version": rr.version, "channel": rr.channel, "state": rr.state,
			"notes": strPtr(rr.notes), "source": rr.source, "reviewNote": nil,
			"approved": true, "publishedAt": strPtr(rr.published), "createdAt": rr.created,
			"offered": true, "rolledBackAt": nil, "rollbackNote": nil,
			"files": files, "sbom": nil, "scan": nil,
			"rollout": map[string]any{"percent": 100, "teams": []any{}},
		}
		releases = append(releases, rel)
		if latest == nil && rr.state == "published" {
			latest, latestFiles = rel, files
		}
	}
	// Screenshots
	shots := []any{}
	srows, err := s.db.Query("SELECT id, caption FROM screenshots WHERE app_id = ? ORDER BY position, created_at", a.ID)
	if err == nil {
		defer srows.Close()
		for srows.Next() {
			var id string
			var caption sql.NullString
			if srows.Scan(&id, &caption) == nil {
				shots = append(shots, map[string]any{"id": id, "caption": strPtr(caption), "url": "/media/screenshot/" + id})
			}
		}
	}
	// Ratings / downloads / likes
	histogram := []any{}
	ratingCount, ratingSum := 0, 0
	for star := 5; star >= 1; star-- {
		var n int
		_ = s.db.QueryRow("SELECT count(*) FROM reviews WHERE app_id = ? AND rating = ?", a.ID, star).Scan(&n)
		histogram = append(histogram, map[string]any{"star": star, "count": n})
		ratingCount += n
		ratingSum += star * n
	}
	average := 0.0
	if ratingCount > 0 {
		average = float64(ratingSum) / float64(ratingCount)
	}
	var dlTotal, dl30 int
	_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE app_id = ?", a.ID).Scan(&dlTotal)
	_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE app_id = ? AND at > ?",
		a.ID, iso(time.Now().Add(-30*24*time.Hour))).Scan(&dl30)
	daily := []any{}
	for i := 29; i >= 0; i-- {
		day := time.Now().UTC().Add(-time.Duration(i) * 24 * time.Hour)
		var n int
		_ = s.db.QueryRow("SELECT count(*) FROM downloads WHERE app_id = ? AND substr(at,1,10) = ?",
			a.ID, day.Format("2006-01-02")).Scan(&n)
		daily = append(daily, map[string]any{"day": day.Format("2006-01-02"), "n": n})
	}
	var likeCount, likedMine int
	_ = s.db.QueryRow("SELECT count(*) FROM likes WHERE app_id = ?", a.ID).Scan(&likeCount)
	if u != nil {
		_ = s.db.QueryRow("SELECT count(*) FROM likes WHERE app_id = ? AND user_id = ?", a.ID, u.ID).Scan(&likedMine)
	}
	var myReview any
	if u != nil {
		var rating int
		var body, updated string
		var version sql.NullString
		if err := s.db.QueryRow("SELECT rating, body, version, updated_at FROM reviews WHERE app_id = ? AND user_id = ?",
			a.ID, u.ID).Scan(&rating, &body, &version, &updated); err == nil {
			myReview = map[string]any{"rating": rating, "body": body, "version": strPtr(version), "updatedAt": updated}
		}
	}
	var publisher any
	if a.OwnerID.Valid {
		var name sql.NullString
		var email string
		if err := s.db.QueryRow("SELECT name, email FROM users WHERE id = ?", a.OwnerID.String).Scan(&name, &email); err == nil {
			if name.Valid {
				publisher = name.String
			} else {
				publisher = email
			}
		}
	}
	var iconURL any
	if a.IconKey.Valid {
		iconURL = "/media/icon/" + a.Slug
	}
	return writeJSON(w, 200, map[string]any{
		"id": a.ID, "slug": a.Slug, "type": a.Type, "category": strPtr(a.Category),
		"homepage": strPtr(a.Homepage), "name": a.Name, "summary": a.Summary,
		"description": a.Description, "publisher": publisher, "iconUrl": iconURL,
		"screenshots": shots,
		"client":      map[string]any{"os": osName, "arch": arch},
		"match":       matchJSON(latestFiles, osName, arch),
		"latest":      latest, "releases": releases,
		"rating":    map[string]any{"average": average, "count": ratingCount, "histogram": histogram},
		"downloads": map[string]any{"total": dlTotal, "last30Days": dl30, "daily": daily},
		"likes":     map[string]any{"count": likeCount, "likedByMe": likedMine > 0},
		"myReview":  myReview, "visibility": "everyone", "teams": []any{},
		"canManage": manage, "isOwner": u != nil && a.OwnerID.Valid && u.ID == a.OwnerID.String,
		"promoted": map[string]any{
			"p": a.PromotedAt.Valid, "headline": strPtr(a.PromoHeadline), "tone": a.PromoTone,
		},
	})
}

func (s *Server) patchApp(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	body, err := readJSONMap(r)
	if err != nil {
		return err
	}
	if v, present := body["visibility"]; present {
		if vis, _ := v.(string); vis != "" && vis != "everyone" {
			return &httpError{status: 501, title: "Private apps are not available in Kofra Lite"}
		}
	}
	updates := map[string]any{}
	for field, column := range map[string]string{
		"name": "name", "summary": "summary", "description": "description",
		"category": "category", "homepage": "homepage",
	} {
		if v, present := body[field]; present {
			if s2, ok := v.(string); ok && strings.TrimSpace(s2) != "" {
				updates[column] = strings.TrimSpace(s2)
			} else if column == "category" || column == "homepage" || column == "description" {
				updates[column] = nil
			}
		}
	}
	for column, value := range updates {
		if _, err := s.db.Exec("UPDATE apps SET "+column+" = ?, updated_at = ? WHERE id = ?", value, nowISO(), a.ID); err != nil {
			return err
		}
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) deleteApp(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	_, err = s.db.Exec("UPDATE apps SET archived_at = ? WHERE id = ?", nowISO(), a.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) promoteApp(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	var body struct {
		Headline string `json:"headline"`
		Tone     int    `json:"tone"`
	}
	_ = readJSON(r, &body)
	var headline any
	if strings.TrimSpace(body.Headline) != "" {
		headline = strings.TrimSpace(body.Headline)
	}
	_, err = s.db.Exec(
		"UPDATE apps SET promoted_at = coalesce(promoted_at, ?), promo_headline = ?, promo_tone = ? WHERE id = ?",
		nowISO(), headline, body.Tone, a.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) unpromoteApp(w http.ResponseWriter, r *http.Request) error {
	if _, err := requireRole(r, "admin"); err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	_, err = s.db.Exec("UPDATE apps SET promoted_at = NULL, promo_headline = NULL WHERE id = ?", a.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

/* ---------- icon / screenshots ---------- */

func (s *Server) uploadIcon(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	stored, contentType, err := s.receiveImage(r)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec("UPDATE apps SET icon_key = ?, icon_type = ? WHERE id = ?", stored.key, contentType, a.ID); err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"iconUrl": "/media/icon/" + a.Slug})
}

func (s *Server) uploadScreenshots(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	var count int
	_ = s.db.QueryRow("SELECT count(*) FROM screenshots WHERE app_id = ?", a.ID).Scan(&count)
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		return errf(422, "Attach at least one image")
	}
	items := []any{}
	position := count
	for _, headers := range r.MultipartForm.File {
		for _, header := range headers {
			if position >= 12 {
				return errf(422, "An app can have at most 12 screenshots")
			}
			contentType := header.Header.Get("Content-Type")
			if contentType != "image/png" && contentType != "image/jpeg" && contentType != "image/webp" {
				return errf(415, "Use a PNG, JPEG or WebP image")
			}
			f, err := header.Open()
			if err != nil {
				return err
			}
			stored, err := s.storeStream(f, 10*1024*1024)
			f.Close()
			if err != nil {
				return err
			}
			id := newUUID()
			if _, err := s.db.Exec(
				"INSERT INTO screenshots (id, app_id, storage_key, content_type, position, created_at) VALUES (?, ?, ?, ?, ?, ?)",
				id, a.ID, stored.key, contentType, position, nowISO()); err != nil {
				return err
			}
			position++
			items = append(items, map[string]any{"id": id, "url": "/media/screenshot/" + id})
		}
	}
	if len(items) == 0 {
		return errf(422, "Attach at least one image")
	}
	return writeJSON(w, 201, map[string]any{"items": items})
}

func (s *Server) deleteScreenshot(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	_, err = s.db.Exec("DELETE FROM screenshots WHERE id = ? AND app_id = ?", r.PathValue("id"), a.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) serveIcon(w http.ResponseWriter, r *http.Request) error {
	if _, _, err := s.viewer(r); err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if !a.IconKey.Valid {
		return errf(404, "Not found")
	}
	ct := "image/png"
	if a.IconType.Valid {
		ct = a.IconType.String
	}
	return s.serveStored(w, r, a.IconKey.String, ct)
}

func (s *Server) serveScreenshot(w http.ResponseWriter, r *http.Request) error {
	if _, _, err := s.viewer(r); err != nil {
		return err
	}
	var key, ct string
	err := s.db.QueryRow("SELECT storage_key, content_type FROM screenshots WHERE id = ?", r.PathValue("id")).Scan(&key, &ct)
	if err != nil {
		return errf(404, "Not found")
	}
	return s.serveStored(w, r, key, ct)
}

/* ---------- releases / download ---------- */

var versionRe = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$`)
var channelRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,20}$`)

func safeName(n string) string {
	n = strings.ReplaceAll(n, "\\", "/")
	if i := strings.LastIndex(n, "/"); i >= 0 {
		n = n[i+1:]
	}
	n = regexp.MustCompile(`[^\w.+@ -]`).ReplaceAllString(n, "_")
	if len(n) > 200 {
		n = n[:200]
	}
	if n == "" {
		return "file"
	}
	return n
}

func (s *Server) createRelease(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	u, err := s.requireManage(r, a)
	if err != nil {
		return err
	}
	st, err := s.store()
	if err != nil {
		return err
	}
	mr, err := r.MultipartReader()
	if err != nil {
		return errf(422, "Send the release as a multipart form")
	}
	fields := map[string]string{}
	type pendingFile struct {
		stored      *storedFile
		fileName    string
		contentType string
	}
	var files []pendingFile
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return errf(422, "Could not read the upload")
		}
		name := part.FormName()
		if part.FileName() == "" {
			b, _ := io.ReadAll(io.LimitReader(part, 10001))
			fields[name] = string(b)
			continue
		}
		if name == "sourceArchive" || name == "sbom" {
			io.Copy(io.Discard, part)
			continue // cut features: accepted and ignored, never required
		}
		fileName := safeName(part.FileName())
		for _, f := range files {
			if f.fileName == fileName {
				return errf(422, "Two files are named %s", fileName)
			}
		}
		stored, err := s.storeStream(part, st.maxUploadBytes())
		if err != nil {
			return err
		}
		ct := part.Header.Get("Content-Type")
		if ct == "" {
			ct = "application/octet-stream"
		}
		files = append(files, pendingFile{stored, fileName, ct})
	}
	version := strings.TrimSpace(fields["version"])
	if !versionRe.MatchString(version) {
		return errf(422, "Version must be like 1.2.3 (letters, numbers, dots, dashes)")
	}
	if len(files) == 0 {
		return errf(422, "Attach at least one file")
	}
	channel := fields["channel"]
	if !channelRe.MatchString(channel) {
		channel = "stable"
	}
	var exists int
	_ = s.db.QueryRow("SELECT count(*) FROM releases WHERE app_id = ? AND version = ?", a.ID, version).Scan(&exists)
	if exists > 0 {
		return errf(409, "Version %s already exists. Published versions can't be replaced; use a new version number.", version)
	}
	via := "web"
	if u.Via == "token" {
		via = "ci"
		if src := fields["source"]; src == "ci" || src == "cli" || src == "mcp" {
			via = src
		}
	}
	releaseID := newUUID()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var notes any
	if strings.TrimSpace(fields["notes"]) != "" {
		notes = strings.TrimSpace(fields["notes"])
	}
	if _, err := tx.Exec(
		`INSERT INTO releases (id, app_id, version, channel, state, notes, source, created_by, published_at, created_at)
		 VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?)`,
		releaseID, a.ID, version, channel, notes, via, u.ID, nowISO(), nowISO()); err != nil {
		return err
	}
	for _, f := range files {
		osName := fields["os:"+f.fileName]
		if !validOS(osName) {
			if validOS(fields["os"]) {
				osName = fields["os"]
			} else {
				osName = detectOS(f.fileName)
			}
		}
		arch := fields["arch:"+f.fileName]
		if !validArch(arch) {
			if validArch(fields["arch"]) {
				arch = fields["arch"]
			} else {
				arch = detectArch(f.fileName)
			}
		}
		if _, err := tx.Exec(
			`INSERT INTO artifacts (id, release_id, file_name, size, sha256, os, arch, storage_key, content_type, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			newUUID(), releaseID, f.fileName, f.stored.size, f.stored.sha256,
			osName, arch, f.stored.key, f.contentType, nowISO()); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return writeJSON(w, 201, map[string]any{
		"id": releaseID, "version": version, "state": "published",
		"url":     "/apps/" + a.Slug,
		"rollout": map[string]any{"percent": 100, "teams": []any{}},
	})
}

func (s *Server) download(w http.ResponseWriter, r *http.Request) error {
	_, u, err := s.viewer(r)
	if err != nil {
		return err
	}
	id := r.PathValue("id")
	var fileName, key, state, appID string
	err = s.db.QueryRow(
		`SELECT f.file_name, f.storage_key, r.state, r.app_id
		   FROM artifacts f JOIN releases r ON r.id = f.release_id WHERE f.id = ?`, id).
		Scan(&fileName, &key, &state, &appID)
	if err != nil {
		return errf(404, "File not found")
	}
	privileged := false
	if u != nil {
		var owner sql.NullString
		_ = s.db.QueryRow("SELECT owner_id FROM apps WHERE id = ?", appID).Scan(&owner)
		privileged = u.Role == "admin" || (owner.Valid && owner.String == u.ID)
	}
	if state != "published" && state != "deprecated" && !privileged {
		return errf(404, "File not found")
	}
	if state == "published" || state == "deprecated" {
		osName, _ := detectClient(r)
		var userID any
		if u != nil {
			userID = u.ID
		}
		_, _ = s.db.Exec(
			"INSERT INTO downloads (id, app_id, artifact_id, user_id, os, at) VALUES (?, ?, ?, ?, ?, ?)",
			newUUID(), appID, id, userID, osName, nowISO())
	}
	if !storageKeyRe.MatchString(key) {
		return errf(404, "File not found")
	}
	f, err := os.Open(s.storedPath(key))
	if err != nil {
		return errf(404, "File not found")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return errf(404, "File not found")
	}
	ct := "application/octet-stream"
	disposition := "attachment"
	if strings.HasSuffix(strings.ToLower(fileName), ".crx") {
		ct = "application/x-chrome-extension"
		disposition = "inline"
	}
	w.Header().Set("content-type", ct)
	w.Header().Set("content-disposition",
		disposition+`; filename="`+strings.ReplaceAll(fileName, `"`, "")+`"`)
	// ServeContent handles Range requests.
	http.ServeContent(w, r, fileName, info.ModTime(), f)
	return nil
}

func (s *Server) yankRelease(w http.ResponseWriter, r *http.Request) error {
	return s.setReleaseState(w, r, "yanked")
}
func (s *Server) restoreRelease(w http.ResponseWriter, r *http.Request) error {
	return s.setReleaseState(w, r, "published")
}

func (s *Server) setReleaseState(w http.ResponseWriter, r *http.Request, state string) error {
	var slug string
	err := s.db.QueryRow(
		"SELECT a.slug FROM releases r JOIN apps a ON a.id = r.app_id WHERE r.id = ?",
		r.PathValue("id")).Scan(&slug)
	if err != nil {
		return errf(404, "Release not found")
	}
	a, err := s.loadApp(slug)
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	if state == "published" {
		_, err = s.db.Exec("UPDATE releases SET state = 'published', published_at = coalesce(published_at, ?) WHERE id = ?",
			nowISO(), r.PathValue("id"))
	} else {
		_, err = s.db.Exec("UPDATE releases SET state = ? WHERE id = ?", state, r.PathValue("id"))
	}
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) rollbackApp(w http.ResponseWriter, r *http.Request) error {
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if _, err := s.requireManage(r, a); err != nil {
		return err
	}
	var body struct {
		Version string `json:"version"`
		Reason  string `json:"reason"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	var targetID string
	if err := s.db.QueryRow("SELECT id FROM releases WHERE app_id = ? AND version = ?", a.ID, body.Version).Scan(&targetID); err != nil {
		return errf(404, "Version not found")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(
		"UPDATE releases SET state = 'rolled_back' WHERE app_id = ? AND state = 'published' AND id <> ?",
		a.ID, targetID); err != nil {
		return err
	}
	if _, err := tx.Exec(
		"UPDATE releases SET state = 'published', published_at = ? WHERE id = ?", nowISO(), targetID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

/* ---------- reviews / likes ---------- */

func (s *Server) listReviews(w http.ResponseWriter, r *http.Request) error {
	_, viewer, err := s.viewer(r)
	if err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	rows, err := s.db.Query(
		`SELECT rv.user_id, rv.rating, rv.body, rv.version, rv.updated_at,
		        coalesce(u.name, substr(u.email, 1, instr(u.email, '@') - 1))
		   FROM reviews rv JOIN users u ON u.id = rv.user_id
		  WHERE rv.app_id = ? ORDER BY (rv.body <> '') DESC, rv.updated_at DESC LIMIT 20 OFFSET ?`,
		a.ID, (page-1)*20)
	if err != nil {
		return err
	}
	defer rows.Close()
	items := []any{}
	for rows.Next() {
		var userID, body, updated, author string
		var rating int
		var version sql.NullString
		if err := rows.Scan(&userID, &rating, &body, &version, &updated, &author); err != nil {
			return err
		}
		items = append(items, map[string]any{
			"id": userID, "rating": rating, "body": body, "version": strPtr(version),
			"updatedAt": updated, "author": author,
			"mine": viewer != nil && viewer.ID == userID,
		})
	}
	return writeJSON(w, 200, map[string]any{"items": items, "page": page})
}

func (s *Server) putReview(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	if a.OwnerID.Valid && a.OwnerID.String == u.ID {
		return errf(403, "You can't review your own app")
	}
	var body struct {
		Rating int    `json:"rating"`
		Body   string `json:"body"`
	}
	if err := readJSON(r, &body); err != nil {
		return err
	}
	if body.Rating < 1 || body.Rating > 5 {
		return errf(422, "Rating must be between 1 and 5")
	}
	var version sql.NullString
	_ = s.db.QueryRow(
		"SELECT version FROM releases WHERE app_id = ? AND state = 'published' ORDER BY published_at DESC LIMIT 1",
		a.ID).Scan(&version)
	_, err = s.db.Exec(
		`INSERT INTO reviews (app_id, user_id, rating, body, version, updated_at) VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(app_id, user_id) DO UPDATE SET rating = excluded.rating, body = excluded.body,
		   version = excluded.version, updated_at = excluded.updated_at`,
		a.ID, u.ID, body.Rating, strings.TrimSpace(body.Body), version, nowISO())
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) deleteMyReview(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	_, err = s.db.Exec("DELETE FROM reviews WHERE app_id = ? AND user_id = ?", a.ID, u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) deleteReview(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	// Review ids in Lite are the author's user id (one review per person per app).
	if u.Role != "admin" && u.ID != r.PathValue("id") {
		return errf(403, "You don't have permission to do that")
	}
	_, err = s.db.Exec("DELETE FROM reviews WHERE user_id = ?", r.PathValue("id"))
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) likeApp(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	_, err = s.db.Exec(
		"INSERT OR IGNORE INTO likes (app_id, user_id, created_at) VALUES (?, ?, ?)", a.ID, u.ID, nowISO())
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}

func (s *Server) unlikeApp(w http.ResponseWriter, r *http.Request) error {
	u, err := requireUser(r)
	if err != nil {
		return err
	}
	a, err := s.loadApp(r.PathValue("slug"))
	if err != nil {
		return err
	}
	_, err = s.db.Exec("DELETE FROM likes WHERE app_id = ? AND user_id = ?", a.ID, u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, 200, map[string]any{"ok": true})
}
