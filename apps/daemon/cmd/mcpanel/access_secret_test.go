package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProtectedPlayerAccessSecret(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "key")
	value := strings.Repeat("a", 64)
	if err := os.WriteFile(path, []byte(value+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if actual, err := protectedPlayerAccessSecret(path); err != nil || actual != value {
		t.Fatal("valid private credential rejected")
	}
	if err := os.Chmod(path, 0640); err != nil {
		t.Fatal(err)
	}
	if _, err := protectedPlayerAccessSecret(path); err == nil {
		t.Fatal("group-readable credential accepted")
	}
	if err := os.Chmod(path, 0600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	if _, err := protectedPlayerAccessSecret(link); err == nil {
		t.Fatal("symlink credential accepted")
	}
	if err := os.WriteFile(path, []byte(strings.Repeat("a", 257)), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := protectedPlayerAccessSecret(path); err == nil {
		t.Fatal("oversize credential accepted")
	}
}
