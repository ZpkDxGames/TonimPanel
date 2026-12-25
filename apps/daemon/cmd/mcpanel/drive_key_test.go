package main

import (
	"bytes"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
)

func TestDriveKeyRequiresPrivateExactCredential(t *testing.T) {
	t.Setenv("PANEL_GOOGLE_DRIVE_KEY_FILE", "")
	t.Setenv("CREDENTIALS_DIRECTORY", "")
	if _, err := configuredDriveKey(); err == nil {
		t.Fatal("absent key accepted")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "tonimpanel-google-drive-key")
	data := bytes.Repeat([]byte{0x5b}, 32)
	if err := os.WriteFile(path, []byte(hex.EncodeToString(data)+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CREDENTIALS_DIRECTORY", dir)
	if got, err := configuredDriveKey(); err != nil || !bytes.Equal(got, data) {
		t.Fatal("private systemd credential rejected", err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PANEL_GOOGLE_DRIVE_KEY_FILE", link)
	if _, err := configuredDriveKey(); err == nil {
		t.Fatal("symbolic link accepted")
	}
	t.Setenv("PANEL_GOOGLE_DRIVE_KEY_FILE", path)
	if err := os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := configuredDriveKey(); err == nil {
		t.Fatal("public-readable key accepted")
	}
	if err := os.Chmod(path, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("abcd"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := configuredDriveKey(); err == nil {
		t.Fatal("short key accepted")
	}
}
