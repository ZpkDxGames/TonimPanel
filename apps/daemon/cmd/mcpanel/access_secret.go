package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// A dedicated credential for the local permission bridge; no shared provider
// secret or inline environment fallback. Refuse links, nonprivate and oversized
// files before attempting to open a capability to the configured instance.
func protectedPlayerAccessSecret(path string) (string, error) {
	invalid := errors.New("invalid private player access credential")
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return "", invalid
	}
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if err != nil {
		return "", invalid
	}
	f := os.NewFile(uintptr(fd), "player access credential")
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() > 256 || st.Mode().Perm() != 0600 {
		return "", invalid
	}
	stat, ok := st.Sys().(*syscall.Stat_t)
	if !ok || stat.Nlink != 1 || int(stat.Uid) != os.Geteuid() {
		return "", invalid
	}
	raw, err := io.ReadAll(io.LimitReader(f, 257))
	if err != nil || len(raw) > 256 {
		return "", invalid
	}
	return strings.TrimSpace(string(raw)), nil
}
