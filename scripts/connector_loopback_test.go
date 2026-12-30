// Copied into a disposable Go module by test-connectors.mjs --loopback.
// Both tsnet nodes use the upstream local test controller. No personal account,
// production control service, real device or public relay is involved.
package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tailscale.com/envknob"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"
)

func TestReaderLoopback(t *testing.T) {
	envknob.SetNoLogsNoSupport()
	control := &testcontrol.Server{
		AllNodesSameUser: true,
		MagicDNSDomain:   "reader.test",
		DERPMap:          integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"),
		Logf:             logger.Discard,
	}
	ctrl := httptest.NewUnstartedServer(control)
	control.HTTPTestServer = ctrl
	ctrl.Start()
	defer ctrl.Close()
	if !strings.HasPrefix(ctrl.URL, "http://127.0.0.1:") {
		t.Fatal("expected a loopback controller")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Second)
	defer cancel()
	phone := &tsnet.Server{Dir: t.TempDir(), ControlURL: ctrl.URL, Hostname: "testphone", UserLogf: logger.Discard, Logf: logger.Discard}
	defer phone.Close()
	if _, err := phone.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if control.NumNodes() != 1 {
		t.Fatal("test phone not registered")
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	if port == 8848 {
		t.Fatal("reserved port")
	}
	local := fmt.Sprintf("http://127.0.0.1:%d", port)
	dir := t.TempDir()
	lib := filepath.Join(dir, "合成书库")
	if err := os.Mkdir(lib, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(lib, "来信.txt"), []byte("第一章 海岸\n"+strings.Repeat("海岸的灯塔亮了。\n", 80)), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"remote":{"enabled":true},"reminders":{"enabled":false},"update":{"autoCheck":false}}`), 0600); err != nil {
		t.Fatal(err)
	}

	reader := exec.CommandContext(ctx, os.Getenv("TEST_NODE"), "server/index.js")
	reader.Dir = os.Getenv("TEST_APP")
	reader.Env = append(os.Environ(), "TS_CONTROL_URL="+ctrl.URL, "MOREAD_NO_EMBEDDING=1",
		fmt.Sprintf("MOREAD_PORT=%d", port), "MOREAD_LIBRARY_DIR="+lib, "MOREAD_DATA_DIR="+dir,
		"MOREAD_REMOTE_DIR="+filepath.Join(dir, "remote"), "MOREAD_TEST_REMOTE="+os.Getenv("TEST_CONNECTOR"))
	reader.Stderr = os.Stderr
	if err := reader.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { reader.Process.Kill(); reader.Wait() }()

	desktop := &http.Client{Timeout: 4 * time.Second, Transport: &http.Transport{}}
	mobile := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{DialContext: phone.Dial, DisableKeepAlives: true}}
	request := func(client *http.Client, url, body string, out any) error {
		method := "GET"
		if body != "" {
			method = "POST"
		}
		req, err := http.NewRequestWithContext(ctx, method, url, strings.NewReader(body))
		if err != nil {
			return err
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
			if strings.HasSuffix(url, "/bookmarks") {
				req.Header.Set("X-Op-Id", "synthetic-bookmark")
			}
		}
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return fmt.Errorf("%s: %s", req.URL.Path, resp.Status)
		}
		if out != nil {
			return json.NewDecoder(resp.Body).Decode(out)
		}
		_, err = io.Copy(io.Discard, resp.Body)
		return err
	}
	wait := func(label string, check func() bool) {
		deadline := time.Now().Add(35 * time.Second)
		for !check() {
			if time.Now().After(deadline) || ctx.Err() != nil {
				t.Fatal("timeout: " + label)
			}
			time.Sleep(250 * time.Millisecond)
		}
	}
	ready := func() string {
		var state struct{ State, IP string }
		wait("connector ready", func() bool {
			if request(desktop, local+"/api/remote", "", &state) != nil {
				return false
			}
			if state.State == "error" {
				t.Fatal("connector startup failed")
			}
			return state.State == "ready"
		})
		if control.NumNodes() != 2 || !strings.HasPrefix(state.IP, "http://100.") {
			t.Fatal("expected two simulated nodes")
		}
		return state.IP
	}
	toggle := func(enabled bool) {
		if err := request(desktop, local+"/api/settings", fmt.Sprintf(`{"remote":{"enabled":%t}}`, enabled), nil); err != nil {
			t.Fatal(err)
		}
	}
	base := ready()
	var books struct {
		Books []struct {
			ID           string
			SectionCount int
		}
	}
	wait("mobile library", func() bool {
		return request(mobile, base+"api/books", "", &books) == nil && len(books.Books) == 1 && books.Books[0].SectionCount > 0
	})
	checkHomeScreen(t, mobile, base)
	book := "api/books/" + books.Books[0].ID
	if err := request(mobile, base+book+"/progress", `{"section":0,"fraction":0.42,"reading":1,"label":"海岸"}`, nil); err != nil {
		t.Fatal(err)
	}
	checkBook := func(client *http.Client, url string) {
		var v struct{ Progress struct{ Fraction float64 } }
		if err := request(client, url+book, "", &v); err != nil {
			t.Fatal(err)
		}
		if v.Progress.Fraction != 0.42 {
			t.Fatal("progress not synced")
		}
	}
	checkBook(desktop, local+"/")
	addBookmark := func() {
		if err := request(mobile, base+book+"/bookmarks", `{"section":0,"label":"灯塔"}`, nil); err != nil {
			t.Fatal(err)
		}
	}
	addBookmark()
	toggle(false)
	wait("disconnect", func() bool { return request(mobile, base+"api/books", "", nil) != nil })
	toggle(true)
	if ready() != base {
		t.Fatal("node identity changed after restart")
	}
	checkBook(mobile, base)
	resp, err := mobile.Get(base + book + "/file")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatal(err)
	}
	chapter, err := archive.Open("OEBPS/c0.xhtml")
	if err != nil {
		t.Fatal(err)
	}
	defer chapter.Close()
	text, err := io.ReadAll(chapter)
	if err != nil || !bytes.Contains(text, []byte("海岸的灯塔亮了")) {
		t.Fatal("missing converted chapter")
	}
	addBookmark()
	var knowledge struct{ Bookmarks []struct{ Label string } }
	if err := request(desktop, local+"/"+book+"/knowledge", "", &knowledge); err != nil {
		t.Fatal(err)
	}
	if len(knowledge.Bookmarks) != 1 || knowledge.Bookmarks[0].Label != "灯塔" {
		t.Fatal("bookmark not preserved exactly once")
	}
	toggle(false)
	t.Log("OK local testcontrol: native connector, mobile library, progress, stop, restart, EPUB chapter and bookmark replay")
}

// Exercise the actual redirect, proxy and compressed cache through the phone node.
func checkHomeScreen(t *testing.T, mobile *http.Client, base string) {
	t.Helper()
	get := func(path, etag string, status int, mime string) ([]byte, string) {
		t.Helper()
		req, err := http.NewRequest("GET", base+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		res, err := mobile.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != status || res.Header.Get("Cache-Control") != "no-cache" {
			t.Fatalf("%s: unexpected response %s, cache %q", path, res.Status, res.Header.Get("Cache-Control"))
		}
		if status == 200 && !strings.HasPrefix(res.Header.Get("Content-Type"), mime) {
			t.Fatalf("%s: unexpected content type %q", path, res.Header.Get("Content-Type"))
		}
		body, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		return body, res.Header.Get("ETag")
	}
	page, _ := get("", "", 200, "text/html")
	if !bytes.Contains(page, []byte(`href="/m/reader.webmanifest"`)) {
		t.Fatal("missing manifest link")
	}
	raw, _ := get("m/reader.webmanifest", "", 200, "application/manifest+json")
	var manifest struct {
		Start          string `json:"start_url"`
		Scope, Display string
	}
	if json.Unmarshal(raw, &manifest) != nil || manifest.Start != "/m/" || manifest.Scope != "/m/" || manifest.Display != "standalone" {
		t.Fatal("invalid Home Screen manifest")
	}
	const module = "m/home.js"
	body, tag := get(module, "", 200, "text/javascript")
	if tag == "" || len(body) == 0 {
		t.Fatal("missing module or ETag")
	}
	get(module, tag, 304, "")
	// TEST_APP is a disposable copy. Simulate an update while the proxy is running.
	updated := append(body, []byte("\n// updated test build\n")...)
	if err := os.WriteFile(filepath.Join(os.Getenv("TEST_APP"), "web", module), updated, 0644); err != nil {
		t.Fatal(err)
	}
	fresh, next := get(module, tag, 200, "text/javascript")
	if !bytes.Equal(fresh, updated) || next == "" || next == tag {
		t.Fatal("stale library module after update")
	}
	t.Log("OK mobile redirect, Home Screen manifest, conditional GET and updated library module")
}
