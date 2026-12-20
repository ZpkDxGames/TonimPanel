package instances

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// Resolve the actual writable roots (including a relative PANEL_DATA_DIR).
// Runtime paths themselves must be canonical and contain no symlink components.
func separateRoots(root, box string, writable ...string) bool {
	if !canonical(root) || box != "" && !canonical(box) {
		return false
	}
	for _, name := range writable {
		if name == "" {
			return false
		}
		absolute, e := filepath.Abs(name)
		if e != nil {
			return false
		}
		dir, e := filepath.EvalSymlinks(absolute)
		if e != nil || !canonical(dir) {
			return false
		}
		if strings.HasPrefix(root+"/", dir+"/") || strings.HasPrefix(dir+"/", root+"/") ||
			box != "" && strings.HasPrefix(box+"/", dir+"/") {
			return false
		}
	}
	return true
}

// The service and its children cannot own any part of the trusted install.
// Owner-only write permission is allowed for root. Reject hard-linked files,
// special files, symlinks, and writable group/other permission or ACL masks.
func systemAsset(info os.FileInfo, directory bool) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok || st.Uid != 0 || info.Mode().Perm()&0022 != 0 || info.Mode()&(os.ModeSetuid|os.ModeSetgid) != 0 {
		return false
	}
	if directory {
		return info.IsDir()
	}
	return info.Mode().IsRegular() && st.Nlink == 1
}

func trustedChain(path string, isDir bool) bool {
	if !canonical(path) {
		return false
	}
	for {
		info, e := os.Lstat(path)
		if e != nil || !systemAsset(info, isDir) {
			return false
		}
		if path == "/" {
			return true
		}
		path, isDir = filepath.Dir(path), true
	}
}

func verifyDistribution(root, box string) error {
	if !trustedChain(root, true) || box != "" && !trustedChain(box, false) {
		return ErrBedrock
	}
	for _, folder := range []string{"behavior_packs", "resource_packs"} {
		asset, err := os.Lstat(filepath.Join(root, folder))
		if err != nil || !asset.IsDir() {
			return ErrBedrock
		}
	}
	// Walk the complete distribution, including shared libraries and optional
	// assets outside the folders copied to instances. Never follow links.
	return filepath.WalkDir(root, func(_ string, item os.DirEntry, err error) error {
		if err != nil {
			return ErrBedrock
		}
		info, e := item.Info()
		if e != nil || !systemAsset(info, item.IsDir()) {
			return ErrBedrock
		}
		return nil
	})
}
