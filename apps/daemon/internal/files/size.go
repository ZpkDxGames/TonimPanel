package files

import (
	"context"
	"errors"
	"io"
	"os"
	"sort"

	"golang.org/x/sys/unix"
)

const storageDepthLimit = 48
const safeStorageBytes = uint64(1<<53 - 1)

type WorldSize struct {
	Name  string
	Bytes uint64
}

type StorageSize struct {
	Bytes                    uint64
	Worlds                   []WorldSize
	FilesystemAvailableBytes *uint64
}

type fileIdentity struct {
	device uint64
	inode  uint64
}

func subtractMetadataLimit(left *int) error {
	if *left <= 0 {
		return Invalid
	}
	*left--
	return nil
}

// Open a path relative to a pinned FD without crossing a mount or resolving a
// symlink. O_PATH records metadata without reading file contents or opening a
// device/pipe; O_NOFOLLOW permits inspecting (and skipping) the final link.
func openSizeNode(dir *os.File, name string, flags int) (*os.File, error) {
	f, err := unix.Openat2(fd(dir), name, &unix.OpenHow{
		Flags:   uint64(flags | unix.O_CLOEXEC | unix.O_NOFOLLOW),
		Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS | unix.RESOLVE_NO_XDEV,
	})
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(f), name), nil
}

// MeasureStorage returns observed allocated bytes, not apparent file lengths
// or a quota. It never opens file data. It counts a hard-linked inode once per
// instance and once per containing world. Symlinks and special nodes are not
// followed. Any incomplete scan is an error; callers must not publish totals.
func (j *PathJail) MeasureStorage(ctx context.Context, entryLimit int) (result StorageSize, err error) {
	root, err := openSizeNode(j.root, ".", unix.O_PATH|unix.O_DIRECTORY)
	if err != nil {
		return StorageSize{}, err
	}
	defer root.Close()
	result.Worlds = []WorldSize{}
	var fs unix.Statfs_t
	if unix.Fstatfs(fd(root), &fs) == nil {
		blockSize := fs.Frsize
		if blockSize == 0 {
			blockSize = fs.Bsize
		}
		if blockSize > 0 && fs.Bavail <= safeStorageBytes/uint64(blockSize) {
			available := fs.Bavail * uint64(blockSize)
			result.FilesystemAvailableBytes = &available
		}
	}

	totalSeen := make(map[fileIdentity]struct{})
	var walk func(*os.File, int, bool, *WorldSize, map[fileIdentity]struct{}) error
	walk = func(node *os.File, depth int, worldRoot bool, world *WorldSize, seen map[fileIdentity]struct{}) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if depth > storageDepthLimit {
			return Invalid
		}
		var st unix.Stat_t
		if err := unix.Fstat(fd(node), &st); err != nil {
			return err
		}
		kind := st.Mode & unix.S_IFMT
		if kind != unix.S_IFDIR && kind != unix.S_IFREG {
			return nil
		}
		if st.Blocks < 0 || uint64(st.Blocks) > safeStorageBytes/512 {
			return Invalid
		}
		allocated := uint64(st.Blocks) * 512
		identity := fileIdentity{device: uint64(st.Dev), inode: st.Ino}
		add := func(sum *uint64, dedup map[fileIdentity]struct{}) error {
			if kind == unix.S_IFREG && st.Nlink > 1 {
				if _, present := dedup[identity]; present {
					return nil
				}
				dedup[identity] = struct{}{}
			}
			if allocated > safeStorageBytes-*sum {
				return Invalid
			}
			*sum += allocated
			return nil
		}
		if err := add(&result.Bytes, totalSeen); err != nil {
			return err
		}
		if world != nil {
			if err := add(&world.Bytes, seen); err != nil {
				return err
			}
		}
		if kind != unix.S_IFDIR {
			return nil
		}
		dir, err := openSizeNode(node, ".", unix.O_RDONLY|unix.O_DIRECTORY)
		if err != nil {
			return err
		}
		defer dir.Close()
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			names, readErr := dir.Readdirnames(128)
			if readErr != nil && readErr != io.EOF {
				return readErr
			}
			for _, name := range names {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := subtractMetadataLimit(&entryLimit); err != nil {
					return err
				}
				// Readdirnames does not return . or ..; keep confinement if that changes.
				if name == "." || name == ".." {
					return Denied
				}
				child, openErr := openSizeNode(dir, name, unix.O_PATH)
				if errors.Is(openErr, unix.ENOENT) {
					continue // Renamed or removed during observation.
				}
				if openErr != nil {
					return openErr
				}
				checkErr := func() error {
					defer child.Close()
					if worldRoot && j.worldCandidate(name) {
						var info unix.Stat_t
						if err := unix.Fstat(fd(child), &info); err != nil {
							return err
						}
						if info.Mode&unix.S_IFMT == unix.S_IFDIR && hasWorldMarker(child, "", name) {
							next := WorldSize{Name: name}
							if err := walk(child, depth+1, false, &next, map[fileIdentity]struct{}{}); err != nil {
								return err
							}
							result.Worlds = append(result.Worlds, next)
							return nil
						}
					}
					return walk(child, depth+1, j.bedrock && depth == 0 && name == "worlds", world, seen)
				}()
				if checkErr != nil {
					return checkErr
				}
			}
			if readErr == io.EOF || len(names) == 0 {
				return nil
			}
		}
	}
	if err := walk(root, 0, !j.bedrock, nil, nil); err != nil {
		return StorageSize{}, err
	}
	sort.Slice(result.Worlds, func(i, k int) bool { return result.Worlds[i].Name < result.Worlds[k].Name })
	return result, nil
}
