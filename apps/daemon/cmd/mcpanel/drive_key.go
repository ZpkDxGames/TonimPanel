package main

import (
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
)

func configuredDriveKey() ([]byte, error) {
	filename := os.Getenv("PANEL_GOOGLE_DRIVE_KEY_FILE")
	if filename == "" && os.Getenv("CREDENTIALS_DIRECTORY") != "" {
		filename = filepath.Join(os.Getenv("CREDENTIALS_DIRECTORY"), "tonimpanel-google-drive-key")
	}
	if filename == "" {
		return nil, errors.New("Drive key unavailable")
	}
	value, e := protectedGoogleSecret(filename)
	if e != nil {
		return nil, e
	}
	key, e := hex.DecodeString(value)
	if e != nil || len(key) != 32 {
		return nil, errors.New("Drive key must contain 32 hex-encoded bytes")
	}
	return key, nil
}
