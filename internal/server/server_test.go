package server

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

type testClient struct {
	t    *testing.T
	base string
	http *http.Client
}

func newTestServer(t *testing.T) (*testClient, *testClient) {
	t.Helper()
	dir := t.TempDir()
	web := fstest.MapFS{
		"web/app.html":   {Data: []byte("<html>app</html>")},
		"web/login.html": {Data: []byte("<html>login</html>")},
		"web/setup.html": {Data: []byte("<html>setup</html>")},
		"web/reset.html": {Data: []byte("<html>reset</html>")},
	}
	srv, err := New(Config{
		Host: "127.0.0.1", Port: 8080,
		DataDir: dir, FilesDir: filepath.Join(dir, "files"),
		DatabasePath: filepath.Join(dir, "kofra.db"),
		SetupToken:   "test-setup-token", SessionDays: 14,
	}, web)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	jar, _ := cookiejar.New(nil)
	admin := &testClient{t: t, base: ts.URL, http: &http.Client{Jar: jar}}
	anon := &testClient{t: t, base: ts.URL, http: &http.Client{}}
	return admin, anon
}

func (c *testClient) do(method, path string, body any, headers map[string]string) (int, []byte) {
	c.t.Helper()
	var reader io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, c.base+path, reader)
	if err != nil {
		c.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("content-type", "application/json")
	}
	if method != "GET" {
		req.Header.Set("Origin", c.base)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, data
}

func (c *testClient) json(method, path string, body any, headers map[string]string) (int, map[string]any) {
	c.t.Helper()
	status, data := c.do(method, path, body, headers)
	out := map[string]any{}
	if len(data) > 0 {
		if err := json.Unmarshal(data, &out); err != nil {
			c.t.Fatalf("%s %s: bad JSON %q: %v", method, path, data, err)
		}
	}
	return status, out
}

func setupStore(t *testing.T, admin *testClient) {
	t.Helper()
	status, body := admin.json("POST", "/api/v1/setup", map[string]any{
		"admin": map[string]any{"email": "admin@kofra.test", "password": "Kofra2026test", "name": "Admin"},
		"store": map[string]any{"name": "Kofra Test", "slug": "kofra-test", "tagline": "SQLite test store"},
	}, map[string]string{"x-setup-token": "test-setup-token"})
	if status != 200 && status != 201 {
		t.Fatalf("setup: %d %v", status, body)
	}
}

func TestCoreFlow(t *testing.T) {
	admin, anon := newTestServer(t)

	status, body := anon.json("GET", "/healthz", nil, nil)
	if status != 200 || body["ok"] != true || body["database"] != "sqlite" {
		t.Fatalf("healthz: %d %v", status, body)
	}
	status, body = anon.json("GET", "/api/v1/setup/status", nil, nil)
	if status != 200 || body["setupRequired"] != true {
		t.Fatalf("setup status: %d %v", status, body)
	}
	// Wrong setup token is refused.
	status, _ = anon.json("POST", "/api/v1/setup", map[string]any{
		"admin": map[string]any{"email": "a@b.co", "password": "Kofra2026test"},
		"store": map[string]any{"name": "Nope"},
	}, map[string]string{"x-setup-token": "wrong"})
	if status != 401 {
		t.Fatalf("setup with wrong token: %d", status)
	}

	setupStore(t, admin)

	// Default policy requires sign-in: anonymous catalogue is refused.
	status, _ = anon.json("GET", "/api/v1/apps", nil, nil)
	if status != 401 {
		t.Fatalf("anon apps with requireSignIn: %d", status)
	}

	// Login as admin (setup already set a session; log in again explicitly).
	status, body = admin.json("POST", "/api/v1/auth/login", map[string]any{
		"username": "admin@kofra.test", "password": "Kofra2026test",
	}, nil)
	if status != 200 {
		t.Fatalf("login: %d %v", status, body)
	}
	status, _ = admin.json("POST", "/api/v1/auth/login", map[string]any{
		"username": "admin@kofra.test", "password": "wrong-password",
	}, nil)
	if status != 401 {
		t.Fatalf("login with wrong password: %d", status)
	}
	status, body = admin.json("GET", "/api/v1/auth/session", nil, nil)
	if status != 200 || body["user"] == nil {
		t.Fatalf("session: %d %v", status, body)
	}

	// Create an app and upload a release.
	status, body = admin.json("POST", "/api/v1/apps", map[string]any{
		"slug": "hello", "name": "Hello", "type": "linux",
		"summary": "A test app", "description": "Hello world",
	}, nil)
	if status != 200 && status != 201 {
		t.Fatalf("create app: %d %v", status, body)
	}

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("version", "1.0.0")
	_ = mw.WriteField("channel", "stable")
	_ = mw.WriteField("notes", "first")
	_ = mw.WriteField("os:hello-linux-amd64.tar.gz", "linux")
	_ = mw.WriteField("arch:hello-linux-amd64.tar.gz", "amd64")
	fw, _ := mw.CreateFormFile("files", "hello-linux-amd64.tar.gz")
	_, _ = fw.Write([]byte("hello-release-bytes"))
	_ = mw.Close()
	req, _ := http.NewRequest("POST", admin.base+"/api/v1/apps/hello/releases", &buf)
	req.Header.Set("content-type", mw.FormDataContentType())
	req.Header.Set("Origin", admin.base)
	resp, err := admin.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("create release: %d %s", resp.StatusCode, data)
	}

	// Still requireSignIn: anonymous detail/download refused.
	status, _ = anon.json("GET", "/api/v1/apps/hello", nil, nil)
	if status != 401 {
		t.Fatalf("anon detail with requireSignIn: %d", status)
	}

	// Admin turns anonymous browsing on.
	status, body = admin.json("PATCH", "/api/v1/store", map[string]any{
		"policy": map[string]any{"requireSignIn": false},
	}, nil)
	if status != 200 {
		t.Fatalf("patch store: %d %v", status, body)
	}
	status, body = anon.json("GET", "/api/v1/store", nil, nil)
	if status != 200 || body["requireSignIn"] != false {
		t.Fatalf("store after patch: %d %v", status, body)
	}

	// Anonymous list/detail/download now work; download is counted.
	status, body = anon.json("GET", "/api/v1/apps", nil, nil)
	if status != 200 {
		t.Fatalf("anon apps: %d %v", status, body)
	}
	items, _ := body["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("anon apps items: %v", body)
	}
	status, body = anon.json("GET", "/api/v1/apps/hello", nil, nil)
	if status != 200 {
		t.Fatalf("anon detail: %d %v", status, body)
	}
	latest, _ := body["latest"].(map[string]any)
	files, _ := latest["files"].([]any)
	if len(files) != 1 {
		t.Fatalf("latest files: %v", body["latest"])
	}
	file0, _ := files[0].(map[string]any)
	fileID, _ := file0["id"].(string)
	if fileID == "" {
		t.Fatalf("download file id: %v", file0)
	}
	url := "/download/" + fileID
	status, data = anon.do("GET", url, nil, nil)
	if status != 200 || string(data) != "hello-release-bytes" {
		t.Fatalf("download: %d %q", status, data)
	}
	// Range request works.
	status, data = anon.do("GET", url, nil, map[string]string{"Range": "bytes=0-4"})
	if status != 206 || string(data) != "hello" {
		t.Fatalf("range download: %d %q", status, data)
	}
	status, body = anon.json("GET", "/api/v1/apps/hello", nil, nil)
	dl, _ := body["downloads"].(map[string]any)
	if got, _ := dl["total"].(float64); got < 1 {
		t.Fatalf("downloads not counted: %v", body["downloads"])
	}

	// Cut enterprise endpoint: explicit 501, readable problem JSON.
	status, body = admin.json("POST", "/api/v1/ai/chat", map[string]any{"message": "hi"}, nil)
	if status != 501 || body["title"] == nil {
		t.Fatalf("cut endpoint: %d %v", status, body)
	}
	// Benign empty read for shell badges.
	status, body = admin.json("GET", "/api/v1/approvals/summary", nil, nil)
	if status != 200 || body["waiting"] != float64(0) {
		t.Fatalf("approvals summary: %d %v", status, body)
	}

	// Turning requireSignIn back on locks anonymous out again.
	status, _ = admin.json("PATCH", "/api/v1/store", map[string]any{
		"policy": map[string]any{"requireSignIn": true},
	}, nil)
	if status != 200 {
		t.Fatalf("patch store back: %d", status)
	}
	status, _ = anon.json("GET", "/api/v1/apps", nil, nil)
	if status != 401 {
		t.Fatalf("anon apps after re-lock: %d", status)
	}
}

func TestAPITokenScopes(t *testing.T) {
	admin, _ := newTestServer(t)
	setupStore(t, admin)

	status, body := admin.json("POST", "/api/v1/tokens", map[string]any{
		"name": "ci", "scopes": []string{"publish"},
	}, nil)
	if status != 200 && status != 201 {
		t.Fatalf("create token: %d %v", status, body)
	}
	token, _ := body["token"].(string)
	if token == "" {
		// Some shapes nest it; dump for diagnosis.
		t.Fatalf("no token in response: %v", body)
	}
	bearer := map[string]string{"Authorization": "Bearer " + token}
	anon := &testClient{t: t, base: admin.base, http: &http.Client{}}
	status, body = anon.json("POST", "/api/v1/apps", map[string]any{
		"slug": "via-token", "name": "Via Token", "type": "generic", "summary": "token app",
	}, bearer)
	if status != 200 && status != 201 {
		t.Fatalf("create app via token: %d %v", status, body)
	}

	status, body = admin.json("POST", "/api/v1/tokens", map[string]any{
		"name": "reader", "scopes": []string{"read"},
	}, nil)
	if status != 200 && status != 201 {
		t.Fatalf("create read token: %d %v", status, body)
	}
	readToken, _ := body["token"].(string)
	if readToken == "" {
		t.Fatalf("no read token: %v", body)
	}
	status, _ = anon.json("POST", "/api/v1/apps", map[string]any{
		"slug": "nope", "name": "Nope", "type": "generic", "summary": "no",
	}, map[string]string{"Authorization": "Bearer " + readToken})
	if status != 403 {
		t.Fatalf("read token write: %d", status)
	}
}

func TestUsersAnnouncementsStats(t *testing.T) {
	admin, anon := newTestServer(t)
	setupStore(t, admin)
	_, _ = admin.json("PATCH", "/api/v1/store", map[string]any{
		"policy": map[string]any{"requireSignIn": false},
	}, nil)

	status, body := admin.json("GET", "/api/v1/users", nil, nil)
	if status != 200 {
		t.Fatalf("list users: %d %v", status, body)
	}
	status, body = admin.json("POST", "/api/v1/users", map[string]any{
		"email": "dev@kofra.test", "name": "Dev", "password": "DevPassword123", "role": "publisher",
	}, nil)
	if status != 201 {
		t.Fatalf("create user: %d %v", status, body)
	}
	status, _ = anon.json("GET", "/api/v1/users", nil, nil)
	if status != 401 && status != 403 {
		t.Fatalf("anon list users: %d", status)
	}

	status, body = admin.json("POST", "/api/v1/announcements", map[string]any{
		"kind": "news", "title": "Hello", "body": "Welcome", "audience": "everyone",
	}, nil)
	if status != 201 {
		t.Fatalf("create announcement: %d %v", status, body)
	}
	status, body = anon.json("GET", "/api/v1/announcements/current", nil, nil)
	if status != 200 {
		t.Fatalf("current announcements: %d %v", status, body)
	}
	items, _ := body["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("current announcements items: %v", body)
	}

	status, body = admin.json("GET", "/api/v1/stats?range=30d", nil, nil)
	if status != 200 || body["totals"] == nil || body["daily"] == nil {
		t.Fatalf("stats: %d %v", status, body)
	}
	status, data := admin.do("GET", "/api/v1/stats.csv", nil, nil)
	if status != 200 || !strings.Contains(string(data), "day,app,downloads") {
		t.Fatalf("stats.csv: %d %q", status, data)
	}
}
