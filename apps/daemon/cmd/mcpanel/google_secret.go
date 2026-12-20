package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

func protectedGoogleSecret(path string) (string, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return "", errors.New("Google credential file path must be absolute")
	}
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if err != nil {
		return "", err
	}
	f := os.NewFile(uintptr(fd), "Google client credential")
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0027 != 0 || st.Size() > 1024 {
		return "", errors.New("Google credential must be a protected regular file")
	}
	data, err := io.ReadAll(io.LimitReader(f, 1025))
	if err != nil || len(data) > 1024 {
		return "", errors.New("Google credential file could not be read")
	}
	secret := strings.TrimSpace(string(data))
	if secret == "" {
		return "", errors.New("Google credential file is empty")
	}
	return secret, nil
}

func configuredGoogleSecret() (string, error) {
	if filename := os.Getenv("PANEL_GOOGLE_CLIENT_SECRET_FILE"); filename != "" {
		return protectedGoogleSecret(filename)
	}
	if dir := os.Getenv("CREDENTIALS_DIRECTORY"); dir != "" {
		value, err := protectedGoogleSecret(filepath.Join(dir, "tonimpanel-google-client-secret"))
		if !errors.Is(err, os.ErrNotExist) {
			return value, err
		}
	}
	return os.Getenv("PANEL_GOOGLE_CLIENT_SECRET"), nil
}
