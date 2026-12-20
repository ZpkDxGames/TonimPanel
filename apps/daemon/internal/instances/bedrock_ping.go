package instances

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"net"
	"strconv"
	"strings"
	"time"
)

// Use Bedrock discovery only for a supervised process on its reserved port.
// Never connect to a host or port from an advertisement.
var raknetMagic = []byte{0, 255, 255, 0, 254, 254, 254, 254, 253, 253, 253, 253, 18, 52, 86, 120}

func bedrockPing(port int) proxyStatus {
	if port < 1024 || port > 65534 {
		return proxyStatus{}
	}
	c, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port})
	if err != nil {
		return proxyStatus{}
	}
	defer c.Close()
	var ping [33]byte
	ping[0] = 1
	copy(ping[9:25], raknetMagic)
	rand.Read(ping[25:])
	start := time.Now()
	binary.BigEndian.PutUint64(ping[1:9], uint64(start.UnixMilli()))
	if c.SetDeadline(start.Add(800*time.Millisecond)) != nil {
		return proxyStatus{}
	}
	if _, err = c.Write(ping[:]); err != nil {
		return proxyStatus{}
	}
	var buf [2049]byte
	n, err := c.Read(buf[:])
	if err != nil {
		return proxyStatus{}
	}
	return bedrockReply(buf[:n], ping[1:9], start)
}

func bedrockReply(b, echo []byte, start time.Time) proxyStatus {
	if len(b) < 35 || len(b) > 2048 || b[0] != 0x1c || !bytes.Equal(b[1:9], echo) || !bytes.Equal(b[17:33], raknetMagic) || int(binary.BigEndian.Uint16(b[33:35])) != len(b)-35 {
		return proxyStatus{}
	}
	fields := strings.SplitN(string(b[35:]), ";", 7)
	if len(fields) < 7 || fields[0] != "MCPE" || !bdsVersion.MatchString(fields[3]) {
		return proxyStatus{}
	}
	protocol, e1 := strconv.ParseUint(fields[2], 10, 31)
	online, e2 := strconv.ParseUint(fields[4], 10, 16)
	max, e3 := strconv.ParseUint(fields[5], 10, 16)
	if e1 != nil || e2 != nil || e3 != nil || protocol == 0 || max == 0 {
		return proxyStatus{}
	}
	ms := float64(time.Since(start)) / float64(time.Millisecond)
	return proxyStatus{at: time.Now(), online: &online, max: &max, rtt: &ms}
}

func (en *entry) bedrockCounts() (online, max *uint64) {
	if en.child == nil || en.config.Edition != "bedrock" || time.Since(en.statusProbe.at) > statusTTL {
		return nil, nil
	}
	return en.statusProbe.online, en.statusProbe.max
}
