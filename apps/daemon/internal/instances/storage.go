package instances

import (
	"context"
	"sort"
	"sync"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/files"
)

const storageInterval = 90 * time.Second
const storageDiscoveryInterval = 2 * time.Second
const storageScanLimit = 3 * time.Second
const storageEntryLimit = 125000
const storageExpires = 5 * time.Minute

type storageIdentity struct {
	bedrock       bool
	id, directory string
	device, inode uint64
}

type storageAttempt struct {
	target storageIdentity
	at     time.Time
}

type storageRecord struct {
	target storageIdentity
	at     time.Time
	size   files.StorageSize
}

// StorageSampler owns a single background filesystem worker. Each HTTP read
// copies a cached view and never starts or accelerates a walk.
type StorageSampler struct {
	manager *Manager
	cancel  context.CancelFunc
	done    chan struct{}
	mu      sync.RWMutex
	samples map[string]storageRecord
}

func StartStorageSampler(manager *Manager) *StorageSampler {
	ctx, cancel := context.WithCancel(context.Background())
	s := &StorageSampler{manager: manager, cancel: cancel, done: make(chan struct{}), samples: make(map[string]storageRecord)}
	go s.run(ctx)
	return s
}

func (s *StorageSampler) Close() {
	s.cancel()
	// Do not defer service shutdown if an in-flight filesystem system call is
	// blocked. No further samples can run once cancellation is observed.
	select {
	case <-s.done:
	case <-time.After(500 * time.Millisecond):
	}
}

func (m *Manager) storageTargets() []storageIdentity {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]storageIdentity, 0, len(m.items))
	if m.closed {
		return out
	}
	for _, e := range m.items {
		c := e.config
		out = append(out, storageIdentity{bedrock: c.Edition == "bedrock", id: c.ID, directory: c.Directory, device: c.Device, inode: c.Inode})
	}
	sort.Slice(out, func(i, k int) bool { return out[i].id < out[k].id })
	return out
}

func (s *StorageSampler) run(ctx context.Context) {
	defer close(s.done)
	attempts := make(map[string]storageAttempt)
	for ctx.Err() == nil {
		s.collect(ctx, attempts)
		timer := time.NewTimer(storageDiscoveryInterval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

func (s *StorageSampler) collect(ctx context.Context, attempts map[string]storageAttempt) {
	targets := s.manager.storageTargets()
	active := make(map[string]storageIdentity, len(targets))
	for _, target := range targets {
		active[target.id] = target
		if ctx.Err() != nil {
			return
		}
		now := time.Now()
		if attempt, ok := attempts[target.id]; ok && attempt.target == target && now.Sub(attempt.at) < storageInterval {
			continue
		}
		if attempts != nil {
			attempts[target.id] = storageAttempt{target: target, at: now}
		}
		if !s.manager.diskScan.TryLock() {
			delete(attempts, target.id)
			continue
		}
		size, err := s.measure(ctx, target)
		s.manager.diskScan.Unlock()
		s.mu.Lock()
		if err != nil {
			delete(s.samples, target.id)
		} else {
			s.samples[target.id] = storageRecord{target: target, at: time.Now().UTC(), size: size}
		}
		s.mu.Unlock()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, record := range s.samples {
		if active[id] != record.target {
			delete(s.samples, id)
		}
	}
	for id, attempt := range attempts {
		if active[id] != attempt.target {
			delete(attempts, id)
		}
	}
}

func (s *StorageSampler) measure(ctx context.Context, target storageIdentity) (files.StorageSize, error) {
	ctx, cancel := context.WithTimeout(ctx, storageScanLimit)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return files.StorageSize{}, err
	}
	f, err := s.manager.layout.directory(Config{ID: target.id, Directory: target.directory, Device: target.device, Inode: target.inode})
	if err != nil {
		return files.StorageSize{}, err
	}
	defer f.Close()
	if target.bedrock {
		return files.NewBedrock(f).MeasureStorage(ctx, storageEntryLimit)
	}
	return files.New(f, "").MeasureStorage(ctx, storageEntryLimit)
}

func (s *StorageSampler) View(now time.Time) contracts.StorageOverview {
	targets := s.manager.storageTargets()
	out := contracts.StorageOverview{Instances: make([]contracts.InstanceStorage, 0, len(targets))}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, target := range targets {
		entry := contracts.InstanceStorage{InstanceID: target.id}
		r, ok := s.samples[target.id]
		age := now.Sub(r.at)
		if ok && target == r.target && age >= 0 && age < storageExpires {
			stamp := r.at.Format(time.RFC3339Nano)
			entry.SampledAt = &stamp
			entry.SizeBytes = &r.size.Bytes
			entry.FilesystemAvailableBytes = r.size.FilesystemAvailableBytes
			worlds := make([]contracts.WorldStorage, 0, len(r.size.Worlds))
			for _, world := range r.size.Worlds {
				worlds = append(worlds, contracts.WorldStorage{Name: world.Name, SizeBytes: &world.Bytes})
			}
			entry.Worlds = &worlds
		}
		out.Instances = append(out.Instances, entry)
	}
	return out
}
