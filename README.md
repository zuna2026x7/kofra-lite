# Kofra Lite

A lightweight, single-binary rewrite of [Kofra](https://github.com/vineetjk/kofra)
(a self-hosted, white-label internal app store) in Go, aimed at running on a
home NAS where memory is precious.

The original Kofra backend is Node.js; measured on our test box it idles at
about **110 MB RSS** (peak ~142 MB). Kofra Lite keeps the original web
frontend unchanged and reimplements the core API it calls in Go with an
embedded SQLite database, so the whole store is one static binary plus a data
folder. Measured numbers are at the bottom of this file.

> Data note: Kofra Lite uses its own simplified schema. It does **not** read
> the Node version's `kofra.db`; start with a fresh data folder and run setup
> again. Demo seeding (`KOFRA_DEMO`) is accepted but not implemented.

## What's in

- First-run setup (`/setup`, setup token), store settings, theme presets and
  custom theme CSS, logo, home banners
- Password sign-in (scrypt hashes, same format as upstream), sessions,
  CSRF origin checks, login throttling, profile, password change
- API tokens (read / publish scopes) for CI publishing
- Catalogue: app list/search/detail, categories, icons, screenshots,
  ratings/reviews, likes, promoted apps
- Publishing: create apps, upload releases (multipart, content-addressed
  file storage under `data/files/<sha256-prefix>/<sha256>`), yank/restore,
  rollback
- Downloads with counting and HTTP Range support; anonymous browsing and
  downloading when `requireSignIn` is off
- Admin: users and roles, announcements, download stats (+ CSV)

## What's cut

Enterprise features from upstream are intentionally not implemented. Their
API endpoints return an explicit `501` problem JSON (a few read endpoints the
shell polls return benign empty results so core pages render):

- OIDC / SAML / LDAP single sign-on
- AI assistant
- Source-code scanning and SBOM
- Telemetry / insights
- apt / rpm / PyPI / VS Code extension repositories and gallery
- Approval flows, teams, private-app access requests, developer requests
- SMTP email (including password-reset mail and announcement email)
- S3 storage, server settings / self-update, sandbox tokens
- Private/team/request app visibility (everyone-visible only)

## Run it (NAS)

Download or build the binary for your NAS architecture, then:

```sh
mkdir -p /volume1/kofra/data
KOFRA_DATA_DIR=/volume1/kofra/data KOFRA_PORT=8080 ./kofra-lite-linux-arm64
```

On first start the server writes `setup-link.txt` into the data folder with
a one-time setup link (or set `KOFRA_SETUP_TOKEN` yourself and open
`/setup?token=...`). Create the store and admin account there; the file is
deleted when setup completes.

Put it behind your NAS reverse proxy / HTTPS as usual. Back up the data
folder (it contains `kofra.db` and `files/`); stop the server or copy the
WAL files together for a consistent snapshot.

### Configuration (environment)

| Variable | Default | Meaning |
| --- | --- | --- |
| `KOFRA_HOST` | `0.0.0.0` | Listen address |
| `KOFRA_PORT` | `8080` | Listen port |
| `KOFRA_DATA_DIR` | `./.kofra-data` | Data folder (database + files) |
| `KOFRA_FILES_DIR` | `<data>/files` | Uploaded file storage |
| `DATABASE_URL` | `<data>/kofra.db` | SQLite file path (relative to data dir), or `memory://` |
| `KOFRA_SETUP_TOKEN` | generated | First-run setup token |
| `KOFRA_SESSION_DAYS` | `14` | Session lifetime |
| `KOFRA_DEMO` | off | Accepted for compatibility; demo seeding not implemented |

## Build

Requires Go 1.26+ (the pure-Go SQLite driver needs it). No cgo, so
cross-compiling is trivial:

```sh
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o dist/kofra-lite-linux-amd64 ./cmd/kofra-lite
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o dist/kofra-lite-linux-arm64 ./cmd/kofra-lite
go vet ./... && go test ./...
```

The frontend in `web/` is embedded into the binary (`assets.go`), so there
is nothing else to deploy.

### Design notes

- HTTP is the standard library `net/http` only — no web framework.
- SQLite via `modernc.org/sqlite` (pure Go, cgo-free cross-compilation).
  Trade-off: it makes the binary larger than a cgo build would, in exchange
  for one-command amd64/arm64 builds with no cross C toolchain.
- One database connection, WAL mode, ~2 MB page cache, `GOGC=50` — tuned
  for a small resident footprint over throughput.
- Schema conventions follow upstream: TEXT UUID primary keys, INTEGER
  booleans, JSON as TEXT, ISO 8601 UTC timestamps.

## Measured footprint

Measured 2026-12-19 on linux/amd64 (Go 1.27.5 toolchain, stripped static
binaries, frontend embedded):

| | Kofra Lite (Go) | Upstream (Node 24) |
| --- | --- | --- |
| Idle RSS | **~11 MB** | ~110 MB |
| RSS after setup + login + 200 requests | **~16 MB** | ~112 MB |
| Peak RSS (scrypt password hashing) | ~47 MB transient | ~142 MB |
| Deployable | one 12.6 MB binary (amd64) / 12.0 MB (arm64) | ~6.4 MB app + ~202 MB Node runtime |

The scrypt work buffer (~32 MB) is returned to the OS after each password
hash/verify, so resident memory stays in the teens.

## License

MIT, same as upstream. The frontend and design come from
[vineetjk/kofra](https://github.com/vineetjk/kofra); see `LICENSE` for the
original copyright notice.
