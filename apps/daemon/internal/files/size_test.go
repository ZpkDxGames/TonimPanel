package files

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/unix"
)

func TestStorageMeasurement(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	for _, dir := range []string{"world", "world_nether", "world_nether/DIM-1", "plugins"} {
		if err := os.Mkdir(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, f := range []string{"world/level.dat", "world/region.mca", "world_nether/DIM-1/n.mca", "plugins/level.dat"} {
		if err := os.WriteFile(filepath.Join(root, f), []byte("not read by collector"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Link(filepath.Join(root, "world/region.mca"), filepath.Join(root, "world/region-copy.mca")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outside, "level.dat"), make([]byte, 2<<20), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "untrusted-world")); err != nil {
		t.Fatal(err)
	}
	sparsely, err := os.Create(filepath.Join(root, "sparse.bin"))
	if err != nil {
		t.Fatal(err)
	}
	if err := sparsely.Truncate(128 << 20); err != nil {
		t.Fatal(err)
	}
	sparsely.Close()
	f, err := os.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	jail := New(f, "")
	sized, err := jail.MeasureStorage(context.Background(), 100)
	if err != nil {
		t.Fatal(err)
	}
	allocated := func(names ...string) uint64 {
		t.Helper()
		var bytes uint64
		for _, n := range names {
			var st unix.Stat_t
			if err := unix.Stat(filepath.Join(root, n), &st); err != nil {
				t.Fatal(err)
			}
			bytes += uint64(st.Blocks) * 512
		}
		return bytes
	}
	wantWorld := allocated("world", "world/level.dat", "world/region.mca")
	wantNether := allocated("world_nether", "world_nether/DIM-1", "world_nether/DIM-1/n.mca")
	wantTotal := allocated(".", "plugins", "plugins/level.dat", "sparse.bin") + wantWorld + wantNether
	if sized.Bytes != wantTotal || sized.Bytes >= 128<<20 || sized.FilesystemAvailableBytes == nil {
		t.Fatalf("wrong allocated total or volume availability: %+v; want %d", sized, wantTotal)
	}
	if len(sized.Worlds) != 2 || sized.Worlds[0] != (WorldSize{"world", wantWorld}) ||
		sized.Worlds[1] != (WorldSize{"world_nether", wantNether}) {
		t.Fatalf("wrong world discovery or count: %+v", sized.Worlds)
	}
	vault, err := os.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer vault.Close()
	b, err := jail.Backups(vault)
	if err != nil || len(b.Worlds) != 2 || b.Worlds[0] != sized.Worlds[0].Name || b.Worlds[1] != sized.Worlds[1].Name {
		t.Fatalf("backup world recognition diverges: %v %v", b.Worlds, err)
	}
	incomplete, err := jail.MeasureStorage(context.Background(), 1)
	if !errors.Is(err, Invalid) || incomplete.Bytes != 0 || incomplete.Worlds != nil || incomplete.FilesystemAvailableBytes != nil {
		t.Fatalf("partial measurements must not be reported: %+v, %v", incomplete, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := jail.MeasureStorage(ctx, 100); !errors.Is(err, context.Canceled) {
		t.Fatalf("scan must honor cancellation: %v", err)
	}
}
