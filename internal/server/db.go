package server

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

// Simplified own schema (not compatible with the Node version's database).
// Conventions borrowed from SQLite/D1 practice: TEXT uuid primary keys,
// booleans as INTEGER 0/1, JSON as TEXT, timestamps as ISO 8601 UTC text.
const schemaSQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS store (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL,
  tagline TEXT, support_email TEXT,
  settings TEXT NOT NULL DEFAULT '{}', theme TEXT NOT NULL DEFAULT '{}', policy TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, username TEXT, team TEXT,
  password_hash TEXT, role TEXT NOT NULL DEFAULT 'member', status TEXT NOT NULL DEFAULT 'active',
  auth_source TEXT NOT NULL DEFAULT 'local', email_updates INTEGER NOT NULL DEFAULT 1,
  profile_done_at TEXT, last_login_at TEXT, created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(lower(email));
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  user_agent TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, token_prefix TEXT NOT NULL, scopes TEXT NOT NULL DEFAULT '["read"]',
  expires_at TEXT NOT NULL, last_used_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
  name TEXT NOT NULL, summary TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  category TEXT, homepage TEXT, owner_id TEXT REFERENCES users(id),
  icon_key TEXT, icon_type TEXT, visibility TEXT NOT NULL DEFAULT 'everyone',
  promoted_at TEXT, promo_headline TEXT, promo_tone INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id),
  version TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'stable',
  state TEXT NOT NULL DEFAULT 'published', notes TEXT, source TEXT NOT NULL DEFAULT 'web',
  created_by TEXT, published_at TEXT, created_at TEXT NOT NULL,
  UNIQUE(app_id, version)
);
CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES releases(id),
  file_name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
  os TEXT NOT NULL DEFAULT 'any', arch TEXT NOT NULL DEFAULT 'any',
  storage_key TEXT NOT NULL, content_type TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS artifacts_release ON artifacts(release_id);
CREATE TABLE IF NOT EXISTS downloads (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL, artifact_id TEXT, user_id TEXT, os TEXT, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS downloads_app ON downloads(app_id, at);
CREATE TABLE IF NOT EXISTS reviews (
  app_id TEXT NOT NULL, user_id TEXT NOT NULL, rating INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '',
  version TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(app_id, user_id)
);
CREATE TABLE IF NOT EXISTS likes (
  app_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(app_id, user_id)
);
CREATE TABLE IF NOT EXISTS screenshots (
  id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id),
  storage_key TEXT NOT NULL, content_type TEXT NOT NULL, caption TEXT,
  position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'news', title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  app_id TEXT, cta_label TEXT, cta_url TEXT, audience TEXT NOT NULL DEFAULT 'everyone',
  starts_at TEXT NOT NULL, ends_at TEXT, created_by TEXT,
  emailed_at TEXT, email_recipients INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(announcement_id, user_id)
);
`

func openDB(path string) (*sql.DB, error) {
	if path != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, err
		}
	}
	dsn := path
	if path == ":memory:" {
		dsn = "file::memory:?cache=shared"
	} else {
		// Escape ? and # in plain paths minimally; NAS paths are normally simple.
		dsn = "file:" + strings.ReplaceAll(strings.ReplaceAll(path, "?", "%3f"), "#", "%23")
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// One connection: SQLite writes serialize anyway, and it keeps memory low.
	db.SetMaxOpenConns(1)
	for _, pragma := range []string{
		"PRAGMA journal_mode=WAL",
		"PRAGMA foreign_keys=ON",
		"PRAGMA busy_timeout=5000",
		"PRAGMA synchronous=NORMAL",
		"PRAGMA cache_size=-2000", // ~2 MB page cache, NAS-friendly
	} {
		if _, err := db.Exec(pragma); err != nil {
			db.Close()
			return nil, fmt.Errorf("%s: %w", pragma, err)
		}
	}
	if _, err := db.Exec(schemaSQL); err != nil {
		db.Close()
		return nil, err
	}
	_, err = db.Exec("INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES ('0001_lite_init.sql', ?)", nowISO())
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
