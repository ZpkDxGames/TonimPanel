package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGoogleCredentialPriorityAndBounds(t *testing.T) {
	dir := t.TempDir()
	explicit := filepath.Join(dir, "explicit")
	fallback := filepath.Join(dir, "tonimpanel-google-client-secret")
	for path, value := range map[string]string{explicit: "fixture-explicit\n", fallback: "fixture-systemd\n"} {
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PANEL_GOOGLE_CLIENT_SECRET", "fixture-env")
	t.Setenv("PANEL_GOOGLE_CLIENT_SECRET_FILE", explicit)
	t.Setenv("CREDENTIALS_DIRECTORY", dir)
	if got, err := configuredGoogleSecret(); err != nil || got != "fixture-explicit" {
		t.Fatal("explicit credential not selected", err)
	}
	if err := os.Chmod(explicit, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := configuredGoogleSecret(); err == nil {
		t.Fatal("unsafe explicit credential accepted or fallback used")
	}
	t.Setenv("PANEL_GOOGLE_CLIENT_SECRET_FILE", "")
	if got, err := configuredGoogleSecret(); err != nil || got != "fixture-systemd" {
		t.Fatal("systemd credential not selected", err)
	}
	if err := os.WriteFile(fallback, []byte(strings.Repeat("x", 1025)), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := configuredGoogleSecret(); err == nil {
		t.Fatal("oversized credential accepted")
	}
	if err := os.Remove(fallback); err != nil {
		t.Fatal(err)
	}
	if got, err := configuredGoogleSecret(); err != nil || got != "fixture-env" {
		t.Fatal("environment fallback not selected", err)
	}
	if err := os.Symlink(explicit, fallback); err != nil {
		t.Fatal(err)
	}
	if _, err := configuredGoogleSecret(); err == nil {
		t.Fatal("credential symlink accepted")
	}
}
