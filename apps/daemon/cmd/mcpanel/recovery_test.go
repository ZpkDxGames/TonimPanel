package main

import (
	"errors"
	"net"
	"os"
	"syscall"
	"testing"
	"time"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

func TestDuplicateListenerCannotTriggerRecovery(t *testing.T) {
	dbDir, root := t.TempDir(), t.TempDir()
	os.Chmod(dbDir, 0700)
	os.Chmod(root, 0700)
	db, err := storage.Open(dbDir)
	if err != nil {
		t.Fatal(err)
	}
	layout, err := instances.OpenLayout(root)
	if err != nil {
		t.Fatal(err)
	}
	manager, err := instances.New(db.DB, layout, nil)
	if err != nil {
		t.Fatal(err)
	}
	g, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := g.Addr().(*net.TCPAddr).Port
	g.Close()
	if err = manager.Create(instances.Config{ID: "fixture", Name: "Synthetic", Edition: "java", Software: "vanilla", Version: "test", Port: port, JarFile: "server.jar", MinRAMMB: 64, MaxRAMMB: 256, Exposure: "private"}); err != nil {
		t.Fatal(err)
	}
	if _, err = db.DB.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,'fixture','instance.start','Power request processed','success')", time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	layout.Close()
	db.DB.Close()
	occupied, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	for _, name := range []string{"PANEL_BEDROCK_FEED", "PANEL_ADAPTER_PORT", "PANEL_CHAT_CONFIG_FILE", "PANEL_CHAT_PORT", "PANEL_GOOGLE_CLIENT_ID", "PANEL_BEDROCK_DIR", "PANEL_JAVA_PATH"} {
		t.Setenv(name, "")
	}
	t.Setenv("PANEL_DATA_DIR", dbDir)
	t.Setenv("PANEL_INSTANCES_DIR", root)
	t.Setenv("PANEL_LISTEN_ADDR", occupied.Addr().String())
	t.Setenv("PANEL_PUBLIC_ORIGIN", "https://panel.example.com")
	t.Setenv("PANEL_LOCAL_DEVELOPMENT", "false")
	t.Setenv("PANEL_COOKIE_SECURE", "true")
	args := os.Args
	os.Args = []string{"mcpanel", "serve"}
	defer func() { os.Args = args }()
	if e := run(); !errors.Is(e, syscall.EADDRINUSE) {
		t.Fatal("expected duplicate listener error, got", e)
	}
	db, err = storage.Open(dbDir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	var n int
	if err = db.DB.QueryRow("SELECT count(*) FROM audit_logs WHERE action='instance.recover'").Scan(&n); err != nil || n != 0 {
		t.Fatal("duplicate listener initiated recovery", n, err)
	}
}
