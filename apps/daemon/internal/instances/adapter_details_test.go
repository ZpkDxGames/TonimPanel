package instances

import (
	"bytes"
	"net/http/httptest"
	"testing"
	"tonimpanel/daemon/internal/contracts"
)

const sampleDetails = `{"instance_id":"survival","worlds_complete":true,"worlds":[{"folder":"world","dimension":"minecraft:overworld","loaded_chunks":100,"players":1}],"players":[{"uuid":"123e4567-e89b-12d3-a456-426614174000","world_folder":"world","ping_ms":28,"x":-100.5,"y":65,"z":23.25}]}`

func TestAdapterDetailsValidation(t *testing.T) {
	raw := []byte(sampleDetails)
	var p contracts.AdapterDetails
	if !exactJSONKeys(raw) || contracts.Decode(raw, &p) != nil || !validDetails(p) {
		t.Fatal("real signed position did not pass", p)
	}
	duplicate := bytes.Replace(raw, []byte(`"x":-100.5`), []byte(`"x":-100.5,"x":9`), 1)
	if exactJSONKeys(duplicate) {
		t.Fatal("duplicate JSON key accepted")
	}
	p.Worlds[0].Folder = ".."
	if validDetails(p) {
		t.Fatal("unsafe folder accepted")
	}
	if contracts.Decode(raw, &p) != nil {
		t.Fatal("decode regression")
	}
	p.Players[0].X = 30000001
	if validDetails(p) {
		t.Fatal("out-of-bounds coordinate accepted")
	}
}

func TestAdapterDetailsIsPrivate(t *testing.T) {
	m := &Manager{}
	for _, test := range []struct {
		remote, auth string
		expected     int
	}{
		{"192.0.2.2:1234", "", 403},
		{"127.0.0.1:1234", "", 403},
		{"127.0.0.1:1234", "Bearer mcp6_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", 403},
	} {
		r := httptest.NewRequest("POST", "/api/internal/adapter/details", bytes.NewBufferString(sampleDetails))
		r.RemoteAddr = test.remote
		r.Header.Set("Authorization", test.auth)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		m.adapter(w, r)
		if w.Code != test.expected {
			t.Fatalf("private adapter request status %d", w.Code)
		}
	}
}
