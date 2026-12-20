package instances

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"time"

	"tonimpanel/daemon/internal/contracts"
)

var worldFolderPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,100}$`)
var dimensionPattern = regexp.MustCompile(`^[a-z0-9_.-]+:[a-z0-9_./-]+$`)
var observedUUIDPattern = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

func exactJSONKeys(raw []byte) bool {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var value func(int) bool
	value = func(depth int) bool {
		if depth > 6 {
			return false
		}
		v, e := d.Token()
		if e != nil {
			return false
		}
		switch v {
		case json.Delim('{'):
			seen := map[string]bool{}
			for d.More() {
				key, e := d.Token()
				k, ok := key.(string)
				if e != nil || !ok || seen[k] || !value(depth+1) {
					return false
				}
				seen[k] = true
			}
			end, e := d.Token()
			return e == nil && end == json.Delim('}')
		case json.Delim('['):
			for d.More() {
				if !value(depth + 1) {
					return false
				}
			}
			end, e := d.Token()
			return e == nil && end == json.Delim(']')
		case json.Delim('}'), json.Delim(']'):
			return false
		default:
			return true
		}
	}
	if !value(0) {
		return false
	}
	_, e := d.Token()
	return e == io.EOF
}

func validDetails(p contracts.AdapterDetails) bool {
	if !contracts.InstanceID.MatchString(p.ID) || len(p.Worlds) > 32 || len(p.Players) > 128 {
		return false
	}
	folders := make(map[string]bool, len(p.Worlds))
	type worldKey struct{ folder, dimension string }
	observed := make(map[worldKey]bool, len(p.Worlds))
	for _, w := range p.Worlds {
		key := worldKey{w.Folder, w.Dimension}
		if !worldFolderPattern.MatchString(w.Folder) || w.Folder == "." || w.Folder == ".." ||
			len(w.Dimension) > 128 || !dimensionPattern.MatchString(w.Dimension) || observed[key] ||
			w.LoadedChunks > 10000000 || w.Players > 1000000 {
			return false
		}
		observed[key] = true
		folders[w.Folder] = true
	}
	players := make(map[string]bool, len(p.Players))
	for _, p := range p.Players {
		if !observedUUIDPattern.MatchString(p.UUID) || players[p.UUID] || !folders[p.WorldFolder] ||
			p.PingMS > 3600000 || p.X < -30000000 || p.X > 30000000 || p.Y < -4096 || p.Y > 4096 ||
			p.Z < -30000000 || p.Z > 30000000 {
			return false
		}
		players[p.UUID] = true
	}
	return true
}

func (m *Manager) pushDetails(v contracts.AdapterDetails, token string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[v.ID]
	if en == nil || en.child == nil || m.closed || en.config.Software != "paper" {
		return false
	}
	var want []byte
	sum := sha256.Sum256([]byte(token))
	if m.db.QueryRow("SELECT adapter_hash FROM instances WHERE id=?", v.ID).Scan(&want) != nil || subtle.ConstantTimeCompare(want, sum[:]) != 1 {
		return false
	}
	en.details = v
	en.detailsAt = time.Now()
	return true
}

func (m *Manager) adapterDetails(w http.ResponseWriter, r *http.Request, token string) {
	// Same auth/loopback check as the metric endpoint; only the selected
	// owner can read the short-lived projection through the main HTTP API.
	if r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	body, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	var v contracts.AdapterDetails
	if e != nil || !exactJSONKeys(body) || contracts.Decode(body, &v) != nil || !validDetails(v) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if !m.pushDetails(v, token) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (m *Manager) WorldRuntime(id string, now time.Time) (contracts.InstanceWorldRuntime, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r := contracts.InstanceWorldRuntime{Worlds: []contracts.AdapterWorldDetail{}, Players: []contracts.AdapterPlayerDetail{}}
	en := m.items[id]
	if en == nil {
		return r, ErrState
	}
	if en.child == nil || en.detailsAt.IsZero() || now.Sub(en.detailsAt) >= statusTTL {
		return r, nil
	}
	stamp := en.detailsAt.UTC().Format(time.RFC3339Nano)
	r.SampledAt = &stamp
	r.WorldsComplete = en.details.WorldsComplete
	r.Worlds = append(r.Worlds, en.details.Worlds...)
	// An online roster from native management remains the authority for
	// identifying players. Never return stale or unknown UUID readings.
	roster := en.management()
	if !roster.Connected {
		return r, nil
	}
	allowed := make(map[string]bool, len(roster.Online))
	for _, p := range roster.Online {
		allowed[p.ID] = true
	}
	for _, p := range en.details.Players {
		if allowed[p.UUID] {
			r.Players = append(r.Players, p)
		}
	}
	return r, nil
}
