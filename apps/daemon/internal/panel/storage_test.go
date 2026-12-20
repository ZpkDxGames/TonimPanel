package panel

import (
	"crypto/sha256"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

func TestStorageAPI(t *testing.T) {
	state, root := t.TempDir(), t.TempDir()
	for _, dir := range []string{state, root} {
		if err := os.Chmod(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	db, err := storage.Open(state)
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	layout, err := instances.OpenLayout(root)
	if err != nil {
		t.Fatal(err)
	}
	defer layout.Close()
	manager, err := instances.New(db.DB, layout, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = manager.Create(instances.Config{ID: "size-lab", Name: "Size lab", Edition: "java", Software: "paper", Version: "26.1", JarFile: "server.jar", MinRAMMB: 64, MaxRAMMB: 256, Port: 25565, Exposure: "private"}); err != nil {
		t.Fatal(err)
	}
	p, err := New(db, "https://panel.example.com", false, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	p.Instances = manager
	p.Storage = instances.StartStorageSampler(manager)
	defer p.Storage.Close()
	if _, err = db.DB.Exec("INSERT INTO owner VALUES(1,'lab',x'00',x'00',x'00',-1)"); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("storage-lab"))
	initialIdle := time.Now().Add(3 * time.Minute).Unix()
	if _, err = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", sum[:], initialIdle+60, initialIdle); err != nil {
		t.Fatal(err)
	}
	req := func(site string, authenticated bool, expected int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/vps/instances/storage", nil)
		r.Header.Set("Sec-Fetch-Site", site)
		if authenticated {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "storage-lab"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != expected {
			t.Fatalf("storage response %d; want %d", w.Code, expected)
		}
		return w
	}
	req("same-origin", false, 401)
	req("cross-site", true, 403)
	var data contracts.StorageOverview
	for timeout := time.Now().Add(4 * time.Second); ; {
		w := req("same-origin", true, 200)
		if err = contracts.Decode(w.Body.Bytes(), &data); err != nil {
			t.Fatal(err)
		}
		if w.Header().Get("Cache-Control") != "no-store" || len(data.Instances) != 1 || data.Instances[0].InstanceID != "size-lab" {
			t.Fatal("wrong storage envelope or browser caching")
		}
		if data.Instances[0].SizeBytes != nil {
			break
		}
		if time.Now().After(timeout) {
			t.Fatal("background storage scan did not complete")
		}
		time.Sleep(25 * time.Millisecond)
	}
	if row := data.Instances[0]; row.SampledAt == nil || row.FilesystemAvailableBytes == nil || row.Worlds == nil || len(*row.Worlds) != 0 {
		t.Fatalf("unexpected storage result %+v", row)
	}
	var after int64
	if err = db.DB.QueryRow("SELECT idle FROM sessions").Scan(&after); err != nil || after != initialIdle {
		t.Fatal("passive storage poll extended idle session")
	}
}
