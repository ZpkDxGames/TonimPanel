package files

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"golang.org/x/sys/unix"
)

func testNicknameFile(t *testing.T) (*PathJail, string, string) {
	t.Helper()
	root := t.TempDir()
	if err := os.Chmod(root, 0700); err != nil {
		t.Fatal(err)
	}
	parent := filepath.Join(root, nicknameWhitelistDirectory)
	if err := os.MkdirAll(parent, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, nicknameWhitelistJAR), []byte("fixture JAR"), 0600); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(parent, nicknameWhitelistFile)
	if err := os.WriteFile(file, []byte("# Comment\r\nFixtureOwner\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	dir, err := os.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { dir.Close() })
	return New(dir, ""), root, file
}

func TestNicknameWhitelistAtomicMetadataAndConflict(t *testing.T) {
	j, _, file := testNicknameFile(t)
	start, err := j.ReadNicknameWhitelist()
	if err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	verified, err := j.TransformNicknameWhitelist(func(raw []byte) ([]byte, error) {
		if !bytes.Equal(raw, start) {
			t.Fatal("not the original bytes")
		}
		return append(raw, []byte("Friend\r\n")...), nil
	})
	if err != nil || string(verified) != "# Comment\r\nFixtureOwner\r\nFriend\r\n" {
		t.Fatal(string(verified), err)
	}
	after, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	x, y := before.Sys().(*syscall.Stat_t), after.Sys().(*syscall.Stat_t)
	if os.SameFile(before, after) || after.Mode() != before.Mode() || x.Uid != y.Uid || x.Gid != y.Gid {
		t.Fatal("atomic replacement metadata changed")
	}
	const external = "FixtureOwner\nIndependentEdit\n"
	_, err = j.TransformNicknameWhitelist(func(raw []byte) ([]byte, error) {
		// Independent writers are detected by the re-open before replacement.
		if err := os.WriteFile(file, []byte(external), 0600); err != nil {
			t.Fatal(err)
		}
		return append(raw, []byte("Candidate\n")...), nil
	})
	if !errors.Is(err, Conflict) {
		t.Fatal("expected conflict", err)
	}
	actual, err := os.ReadFile(file)
	if err != nil || string(actual) != external {
		t.Fatal("external change overwritten", string(actual), err)
	}
	entries, err := os.ReadDir(filepath.Dir(file))
	if err != nil || len(entries) != 1 {
		t.Fatal("temporary write leaked", entries, err)
	}
}

func TestNicknameWhitelistDirectoryLock(t *testing.T) {
	j, _, file := testNicknameFile(t)
	d, err := os.Open(filepath.Dir(file))
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if err = unix.Flock(int(d.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		t.Fatal(err)
	}
	if _, err = j.ReadNicknameWhitelist(); !errors.Is(err, Conflict) {
		t.Fatal("read did not honor lock", err)
	}
	if _, err = j.TransformNicknameWhitelist(func(raw []byte) ([]byte, error) { t.Fatal("unexpected transform"); return raw, nil }); !errors.Is(err, Conflict) {
		t.Fatal(err)
	}
}

func TestNicknameWhitelistRefusesUnsafeEntries(t *testing.T) {
	for _, variant := range []string{"file-symlink", "file-hardlink", "unsafe-mode", "missing-file", "missing-jar", "jar-link", "dir-link", "dir-mode"} {
		t.Run(variant, func(t *testing.T) {
			j, root, file := testNicknameFile(t)
			outfile := filepath.Join(t.TempDir(), "outside.txt")
			original := []byte("FixtureOwner\nOutside\n")
			if err := os.WriteFile(outfile, original, 0600); err != nil {
				t.Fatal(err)
			}
			jar := filepath.Join(root, nicknameWhitelistJAR)
			switch variant {
			case "file-symlink", "file-hardlink":
				if err := os.Remove(file); err != nil {
					t.Fatal(err)
				}
				link := os.Symlink
				if variant == "file-hardlink" {
					link = os.Link
				}
				if err := link(outfile, file); err != nil {
					t.Fatal(err)
				}
			case "unsafe-mode":
				if err := os.Chmod(file, 0644); err != nil {
					t.Fatal(err)
				}
			case "missing-file":
				if err := os.Remove(file); err != nil {
					t.Fatal(err)
				}
			case "missing-jar":
				if err := os.Remove(jar); err != nil {
					t.Fatal(err)
				}
			case "jar-link":
				if err := os.Remove(jar); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(outfile, jar); err != nil {
					t.Fatal(err)
				}
			case "dir-link":
				if err := os.Remove(file); err != nil {
					t.Fatal(err)
				}
				if err := os.Remove(filepath.Dir(file)); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(filepath.Dir(outfile), filepath.Dir(file)); err != nil {
					t.Fatal(err)
				}
			case "dir-mode":
				if err := os.Chmod(filepath.Dir(file), 0770); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := j.ReadNicknameWhitelist(); err == nil {
				t.Fatal("unsafe read")
			}
			if _, err := j.TransformNicknameWhitelist(func(raw []byte) ([]byte, error) { t.Fatal("unexpected transform"); return raw, nil }); err == nil {
				t.Fatal("unsafe write")
			}
			if actual, err := os.ReadFile(outfile); err != nil || !bytes.Equal(actual, original) {
				t.Fatal("outside file changed", err)
			}
		})
	}
}
