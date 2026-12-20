package instances

import (
	"bufio"
	"bytes"
	"errors"
	"net"
	"testing"
)

func mockStatus(t *testing.T, payload string, wrongPong bool) int {
	t.Helper()
	listener, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		c, e := listener.Accept()
		if e != nil {
			return
		}
		defer c.Close()
		r := bufio.NewReader(c)
		frame, e := statusFrame(r)
		if e != nil {
			return
		}
		id, e := readVarInt(frame)
		if e != nil || id != 0 {
			return
		}
		version, e := readVarInt(frame)
		if e != nil || version != ^uint32(0) {
			return
		}
		request, e := statusFrame(r)
		if e != nil || request.Len() != 1 {
			return
		}
		b := append(appendVarInt([]byte{0}, uint32(len(payload))), []byte(payload)...)
		if e = putStatusFrame(c, b); e != nil {
			return
		}
		ping, e := statusFrame(r)
		if e != nil || ping.Len() != 9 {
			return
		}
		reply := make([]byte, 9)
		ping.Read(reply)
		if wrongPong {
			reply[8] ^= 1
		}
		putStatusFrame(c, reply)
	}()
	return listener.Addr().(*net.TCPAddr).Port
}

func TestVelocityStatusProbe(t *testing.T) {
	good := `{"players":{"online":0,"max":50},"version":{"name":"Test proxy"},"description":{"text":"fixture"}}`
	valid, e := probeProxy(mockStatus(t, good, false))
	if e != nil || valid.at.IsZero() || valid.online == nil || *valid.online != 0 ||
		valid.max == nil || *valid.max != 50 || valid.rtt == nil || *valid.rtt < 0 {
		t.Fatalf("validated status/world listing did not round trip: %+v %v", valid, e)
	}
	wrong, e := probeProxy(mockStatus(t, good, true))
	if e != nil || wrong.online == nil || wrong.rtt != nil {
		t.Fatal("wrong echoed payload must not provide latency")
	}
	missing, e := probeProxy(mockStatus(t, `{"players":{"max":1000001}}`, false))
	if e != nil || missing.max != nil || missing.online != nil {
		t.Fatal("invalid advertised counts must stay null")
	}
	if _, e = probeProxy(mockStatus(t, `{"players":{"online":-1}}`, false)); !errors.Is(e, errStatus) {
		t.Fatal("negative player count accepted")
	}
}
func TestStatusFrameBound(t *testing.T) {
	tooBig := appendVarInt(nil, statusPacketLimit+1)
	if _, e := statusFrame(bufio.NewReader(bytes.NewReader(tooBig))); !errors.Is(e, errStatus) {
		t.Fatal("unbounded payload")
	}
	malformed := []byte{0xff, 0xff, 0xff, 0xff, 0xff, 0xff}
	if _, e := statusFrame(bufio.NewReader(bytes.NewReader(malformed))); !errors.Is(e, errStatus) {
		t.Fatal("oversized varint")
	}
}
func TestJavaVersionIgnoresUnapprovedPath(t *testing.T) {
	if d := systemJavaVersion("/tmp/project/java/bin/java"); d != nil {
		t.Fatal("unapproved Java path reported")
	}
}
