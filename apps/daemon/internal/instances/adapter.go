package instances

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"
	"tonimpanel/daemon/internal/contracts"
)

// Enroll writes only to a new owner-only file outside all managed Java trees.
func Enroll(db *sql.DB, dir, id string) error {
	if !contracts.InstanceID.MatchString(id) {
		return ErrState
	}
	var key [32]byte
	if _, e := rand.Read(key[:]); e != nil {
		return e
	}
	token := "mcp6_" + hex.EncodeToString(key[:])
	digest := sha256.Sum256([]byte(token))
	p := filepath.Join(dir, "adapter-"+id+".secret")
	f, e := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return errors.New("cannot create adapter enrollment")
	}
	ok := false
	defer func() {
		if !ok {
			os.Remove(p)
		}
	}()
	_, e = f.WriteString(token)
	if e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e != nil || ce != nil {
		return ErrState
	}
	res, e := db.Exec("UPDATE instances SET adapter_hash=? WHERE id=? AND edition='java'", digest[:], id)
	if e != nil {
		return ErrState
	}
	n, e := res.RowsAffected()
	if e != nil || n != 1 {
		return ErrState
	}
	ok = true
	return nil
}
func (m *Manager) push(v contracts.AdapterMetrics, token string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[v.ID]
	if en == nil || en.config.Edition == "bedrock" || en.child == nil || m.closed {
		return false
	}
	var want []byte
	sum := sha256.Sum256([]byte(token))
	if m.db.QueryRow("SELECT adapter_hash FROM instances WHERE id=?", v.ID).Scan(&want) != nil || subtle.ConstantTimeCompare(want, sum[:]) != 1 {
		return false
	}
	en.deep = v
	en.heartbeat = time.Now()
	return true
}
func flat(data []byte) bool {
	d := json.NewDecoder(bytes.NewReader(data))
	if t, e := d.Token(); e != nil || t != json.Delim('{') {
		return false
	}
	seen := map[string]bool{}
	for d.More() {
		k, e := d.Token()
		s, ok := k.(string)
		if e != nil || !ok || seen[s] {
			return false
		}
		seen[s] = true
		if _, e = d.Token(); e != nil {
			return false
		}
	}
	return len(seen) == 6
}
func (m *Manager) adapter(w http.ResponseWriter, r *http.Request) {
	path := r.URL.RequestURI()
	if path != "/api/internal/adapter/metrics" && path != "/api/internal/adapter/details" || r.Method != "POST" {
		w.WriteHeader(404)
		return
	}
	h := r.Header.Values("Authorization")
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if host != "127.0.0.1" || len(r.Header.Values("Origin")) != 0 || len(h) != 1 || len(h[0]) != 76 || h[0][:12] != "Bearer mcp6_" {
		w.WriteHeader(403)
		return
	}
	if path == "/api/internal/adapter/details" {
		m.adapterDetails(w, r, h[0][7:])
		return
	}
	var v contracts.AdapterMetrics
	b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	if e != nil || r.Header.Get("Content-Type") != "application/json" || !flat(b) || contracts.Decode(b, &v) != nil {
		w.WriteHeader(400)
		return
	}
	if !m.push(v, h[0][7:]) {
		w.WriteHeader(403)
		return
	}
	w.WriteHeader(204)
}
func (m *Manager) ListenAdapter(port string) (*http.Server, error) {
	n, e := strconv.ParseUint(port, 10, 16)
	if e != nil || n < 1024 {
		return nil, errors.New("invalid adapter port")
	}
	addr := "127.0.0.1:" + port
	l, e := net.Listen("tcp4", addr)
	if e != nil {
		return nil, e
	}
	s := &http.Server{Addr: addr, Handler: http.HandlerFunc(m.adapter), ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 4096}
	go s.Serve(l)
	return s, nil
}
