package files

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

const maintenanceDepthLimit = 32

var maintenanceInstance = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,62}$")

// MaintenanceInventory is a bounded read-only observation of named classes of
// managed data. Bytes are logical file lengths, never filesystem allocation,
// quotas, or reclaimable space. A partial total is an observed lower bound.
type MaintenanceInventory struct {
	InstanceID      string            `json:"instance_id"`
	SampledAt       string            `json:"sampled_at"`
	Status          string            `json:"status"`
	Basis           string            `json:"basis"`
	Items           []MaintenanceItem `json:"items"`
	ExcludedEntries int               `json:"excluded_entries"`
	Notes           []string          `json:"notes"`
}
type MaintenanceItem struct {
	Category   string  `json:"category"`
	Bytes      *uint64 `json:"bytes"`
	Status     string  `json:"status"`
	Protection string  `json:"protection"`
}

func maintenanceResult(instanceID string, bedrock bool) MaintenanceInventory {
	r := MaintenanceInventory{InstanceID: instanceID, Status: "complete", Basis: "apparent-file-bytes", Notes: []string{"Logical file lengths; directory entries and filesystem overhead are not counted.", "Only directories with recognized world markers are counted as worlds; unknown trees are not traversed. Excluded entries count skipped roots/nodes, not their descendants.", "Registered archives count archive files with valid matching registration and length, not integrity verification.", "No category indicates safely reclaimable space.", "This is a live observation, not an atomic filesystem snapshot."}}
	for _, c := range []struct{ category, protection string }{
		{"worlds", "protected"}, {"plugin-files", "protected"}, {"plugin-data", "protected"}, {"runtime", "protected"}, {"cache", "review-only"}, {"logs", "review-only"}, {"registered-archives", "protected"}, {"unclassified", "unknown"},
	} {
		zero := uint64(0)
		v := MaintenanceItem{Category: c.category, Bytes: &zero, Status: "complete", Protection: c.protection}
		if bedrock && (c.category == "plugin-files" || c.category == "plugin-data") {
			v.Bytes = nil
			v.Status = "unavailable"
		}
		r.Items = append(r.Items, v)
	}
	if bedrock {
		r.Notes = append(r.Notes, "Only the existing managed Bedrock data directory is inspected; container/image layers and external storage are excluded. Java plugin categories do not apply.")
	}
	return r
}

type maintenanceScan struct {
	ctx      context.Context
	left     int
	result   *MaintenanceInventory
	observed map[string]bool
}

func (s *maintenanceScan) category(name string) *MaintenanceItem {
	for i := range s.result.Items {
		if s.result.Items[i].Category == name {
			return &s.result.Items[i]
		}
	}
	panic("internal maintenance category")
}
func (s *maintenanceScan) skipped(name string) { s.markPartial(name); s.result.ExcludedEntries++ }
func (s *maintenanceScan) markPartial(name string) {
	c := s.category(name)
	if c.Status == "complete" {
		c.Status = "partial"
	}
}
func (s *maintenanceScan) stop() bool { return s.ctx.Err() != nil || s.left <= 0 }
func (s *maintenanceScan) partialAll() {
	for i := range s.result.Items {
		v := &s.result.Items[i]
		if v.Status == "complete" && v.Category != "registered-archives" {
			v.Status = "partial"
		}
	}
}
func (s *maintenanceScan) add(category string, n int64) {
	v := s.category(category)
	if n < 0 || v.Bytes == nil || uint64(n) > safeStorageBytes-*v.Bytes {
		s.skipped(category)
		return
	}
	*v.Bytes += uint64(n)
	s.observed[category] = true
}
func (s *maintenanceScan) each(dir *os.File, fn func(string) bool) bool {
	for !s.stop() {
		names, e := dir.Readdirnames(128)
		for _, n := range names {
			if s.stop() {
				return false
			}
			s.left--
			if n == "." || n == ".." {
				return false
			}
			if !fn(n) {
				return false
			}
		}
		if e == io.EOF {
			return true
		}
		if e != nil || len(names) == 0 {
			return false
		}
	}
	return false
}
func statMaintenance(node *os.File) (unix.Stat_t, error) {
	var st unix.Stat_t
	err := unix.Fstat(fd(node), &st)
	return st, err
}
func maintenanceRegular(st unix.Stat_t) bool {
	return st.Mode&unix.S_IFMT == unix.S_IFREG && st.Nlink == 1
}
func (s *maintenanceScan) walk(j *PathJail, node *os.File, st unix.Stat_t, category string, depth int, splitPlugins bool) {
	if s.stop() || depth > maintenanceDepthLimit {
		if splitPlugins {
			s.markPartial("plugin-files")
		}
		s.skipped(category)
		return
	}
	if maintenanceRegular(st) {
		s.add(category, st.Size)
		return
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR {
		if splitPlugins {
			s.markPartial("plugin-files")
		}
		s.skipped(category)
		return
	}
	dir, e := openSizeNode(node, ".", unix.O_RDONLY|unix.O_DIRECTORY)
	if e != nil {
		if splitPlugins {
			s.markPartial("plugin-files")
		}
		s.skipped(category)
		return
	}
	defer dir.Close()
	if !s.each(dir, func(n string) bool {
		next := category
		if splitPlugins {
			next = "plugin-data"
			if strings.HasSuffix(n, ".jar") || strings.HasSuffix(n, ".jar.disabled") {
				next = "plugin-files"
			}
		}
		if !j.safe(n) {
			s.skipped(next)
			return true
		}
		child, e := openSizeNode(dir, n, unix.O_PATH)
		if e != nil {
			s.skipped(next)
			return true
		}
		defer child.Close()
		info, e := statMaintenance(child)
		if e != nil {
			s.skipped(next)
			return true
		}
		// Only regular jars in the immediate plugin/mod directory are artifacts.
		if splitPlugins && next == "plugin-files" && info.Mode&unix.S_IFMT == unix.S_IFDIR {
			next = "plugin-data"
		}
		s.walk(j, child, info, next, depth+1, false)
		return !s.stop()
	}) {
		s.skipped(category)
		if splitPlugins {
			s.markPartial("plugin-files")
		}
	}
}

func maintenanceWorldMarker(root *os.File, name string) bool {
	f, e := openSizeNode(root, "level.dat", unix.O_PATH)
	if e == nil {
		defer f.Close()
		st, e := statMaintenance(f)
		return e == nil && maintenanceRegular(st)
	}
	if !errors.Is(e, unix.ENOENT) || dimension(name) == "" {
		return false
	}
	f, e = openSizeNode(root, dimension(name), unix.O_PATH|unix.O_DIRECTORY)
	if e != nil {
		return false
	}
	f.Close()
	return true
}

func (s *maintenanceScan) bedrockWorlds(j *PathJail, node *os.File) {
	const category = "worlds"
	dir, e := openSizeNode(node, ".", unix.O_RDONLY|unix.O_DIRECTORY)
	if e != nil {
		s.skipped(category)
		return
	}
	defer dir.Close()
	if !s.each(dir, func(n string) bool {
		if !j.safe(n) {
			s.skipped(category)
			return true
		}
		child, e := openSizeNode(dir, n, unix.O_PATH)
		if e != nil {
			s.skipped(category)
			return true
		}
		defer child.Close()
		info, e := statMaintenance(child)
		if e != nil || info.Mode&unix.S_IFMT != unix.S_IFDIR || !maintenanceWorldMarker(child, n) {
			s.skipped(category)
			return true
		}
		s.walk(j, child, info, category, 1, false)
		return !s.stop()
	}) {
		s.skipped(category)
	}
}
func (s *maintenanceScan) root(j *PathJail, launcher string) {
	dir, e := openSizeNode(j.root, ".", unix.O_RDONLY|unix.O_DIRECTORY)
	if e != nil {
		s.partialAll()
		s.result.Notes = append(s.result.Notes, "Managed root could not be inspected.")
		return
	}
	defer dir.Close()
	if !s.each(dir, func(n string) bool {
		category := "unclassified"
		pluginRoot := !j.bedrock && (n == "plugins" || n == "mods")
		skipRoot := func() {
			s.skipped(category)
			if pluginRoot {
				s.markPartial("plugin-files")
			}
		}
		if !j.bedrock && (n == "plugins" || n == "mods") {
			category = "plugin-data"
		}
		if n == "libraries" || n == "versions" || (!j.bedrock && n == launcher) || (!j.bedrock && n == "server.jar") {
			category = "runtime"
		}
		if j.bedrock && (n == "behavior_packs" || n == "resource_packs" || n == "development_behavior_packs" || n == "development_resource_packs") {
			category = "runtime"
		}
		if n == "logs" {
			category = "logs"
		}
		if n == "cache" {
			category = "cache"
		}
		if j.bedrock && n == "worlds" {
			category = "worlds"
		}
		if !j.safe(n) {
			skipRoot()
			return true
		}
		child, e := openSizeNode(dir, n, unix.O_PATH)
		if e != nil {
			skipRoot()
			return true
		}
		defer child.Close()
		info, e := statMaintenance(child)
		if e != nil {
			skipRoot()
			return true
		}
		isDir := info.Mode&unix.S_IFMT == unix.S_IFDIR
		if pluginRoot && !isDir {
			skipRoot()
			return true
		}
		if !j.bedrock && (n == launcher || n == "server.jar") && !maintenanceRegular(info) {
			skipRoot()
			return true
		}
		if category == "unclassified" && !j.bedrock && isDir && j.worldCandidate(n) && maintenanceWorldMarker(child, n) {
			category = "worlds"
		}
		if j.bedrock && category == "worlds" {
			if isDir {
				s.bedrockWorlds(j, child)
			} else {
				s.skipped(category)
			}
		} else if category == "unclassified" && isDir {
			s.skipped(category)
		} else {
			s.walk(j, child, info, category, 0, category == "plugin-data" && isDir)
		}
		return !s.stop()
	}) {
		s.partialAll()
		s.result.Notes = append(s.result.Notes, "Traversal ended before all entries could be observed.")
	}
}

func (s *maintenanceScan) vault(j *PathJail, vault *os.File, vaultUnavailable bool) {
	const category = "registered-archives"
	if vaultUnavailable {
		v := s.category(category)
		v.Status = "unavailable"
		v.Bytes = nil
		s.result.Notes = append(s.result.Notes, "The registered archive directory could not be inspected.")
		return
	}
	if vault == nil {
		return
	} // verified absence
	if !s.each(vault, func(n string) bool {
		if !archiveName.MatchString(n) {
			// Count no metadata bytes. An orphan/unregistered sidecar means the
			// archive inventory is incomplete, not that it is a cleanup candidate.
			if strings.HasSuffix(n, ".json") && archiveName.MatchString(strings.TrimSuffix(n, ".json")) {
				base := strings.TrimSuffix(n, ".json")
				orphan, e := openSizeNode(vault, base, unix.O_PATH)
				if e != nil {
					s.skipped(category)
				} else {
					orphan.Close()
				}
			} else {
				s.skipped(category)
			}
			return true
		}
		// Use the exact same bounded registration contract as Recovery; an
		// invalid/contradictory sidecar must never increase this total.
		b, e := j.recoveryRecord(vault, n, time.Now())
		if e != nil {
			s.skipped(category)
			return true
		}
		f, e := openSizeNode(vault, n, unix.O_PATH)
		if e != nil {
			s.skipped(category)
			return true
		}
		defer f.Close()
		info, e := statMaintenance(f)
		if e != nil || !maintenanceRegular(info) || info.Size < 0 || uint64(info.Size) != b.Size {
			s.skipped(category)
			return true
		}
		s.add(category, info.Size)
		return !s.stop()
	}) {
		s.skipped(category)
	}
}

// MeasureMaintenance receives only supervisor-pinned roots and a configured
// launcher basename; there is no caller-selected path. A nil vault means
// verified absence unless vaultUnavailable is true. Deadline is cooperative
// and checked between syscalls.
func (j *PathJail) MeasureMaintenance(ctx context.Context, id, launcher string, vault *os.File, vaultUnavailable bool, entryLimit int) MaintenanceInventory {
	r := maintenanceResult(id, j.bedrock)
	s := maintenanceScan{ctx: ctx, left: entryLimit, result: &r, observed: map[string]bool{}}
	// Prioritize the small registered-vault listing so a huge world does not
	// prevent its inspection. The vault consumes at most 512 listed entries.
	limit := min(s.left, 512)
	remaining := s.left - limit
	s.left = limit
	s.vault(j, vault, vaultUnavailable)
	if s.left <= 0 {
		r.Notes = append(r.Notes, "Archive listing entry budget reached.")
	}
	s.left += remaining
	s.root(j, launcher)
	if s.stop() {
		r.Notes = append(r.Notes, "The time or entry budget was reached; reported partial values are lower bounds.")
	}
	r.Status = "complete"
	for i := range r.Items {
		item := &r.Items[i]
		if item.Status == "partial" && !s.observed[item.Category] {
			item.Bytes = nil
		}
		if item.Status == "partial" || item.Status == "unavailable" && !(j.bedrock && (item.Category == "plugin-files" || item.Category == "plugin-data")) {
			r.Status = "partial"
		}
	}
	r.SampledAt = time.Now().UTC().Format(time.RFC3339Nano)
	return r
}

func UnavailableMaintenance(id string, bedrock bool) MaintenanceInventory {
	r := maintenanceResult(id, bedrock)
	r.Status = "unavailable"
	for i := range r.Items {
		r.Items[i].Status = "unavailable"
		r.Items[i].Bytes = nil
	}
	r.SampledAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.Notes = append(r.Notes, "No managed directory sample is available.")
	return r
}

// OpenMaintenanceVault opens an existing vault underneath the instance
// filesystem root without creating one, crossing mounts, or accepting links.
func OpenMaintenanceVault(root *os.File, id string, device, inode uint64) (*os.File, bool) {
	if !maintenanceInstance.MatchString(id) {
		return nil, true
	}
	name := fmt.Sprintf(".backups-%s-%d-%d", id, device, inode)
	f, e := openSizeNode(root, name, unix.O_RDONLY|unix.O_DIRECTORY)
	if errors.Is(e, unix.ENOENT) {
		return nil, false
	}
	if e != nil {
		return nil, true
	}
	info, e := statMaintenance(f)
	if e != nil || info.Mode&0777 != 0700 || info.Uid != uint32(os.Geteuid()) {
		f.Close()
		return nil, true
	}
	return f, false
}
