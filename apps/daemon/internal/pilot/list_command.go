package pilot

import (
	"context"
	"io"
	"net"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

const listSocket = "/run/tonimpanel-bedrock-commands/list.sock"

type ListHandler func(context.Context) bool

// ListenList accepts only a one-byte capability check or the fixed list
// operation. The root observer is intentionally not an interactive console.
func ListenList(uid uint32, available func() bool, list ListHandler) (io.Closer, error) {
	if os.Geteuid() != 0 || uid == 0 || available == nil || list == nil {
		return nil, unavailable
	}
	dir, e := os.Lstat(filepath.Dir(listSocket))
	if e != nil || !dir.IsDir() || dir.Mode().Perm()&0027 != 0 {
		return nil, unavailable
	}
	identity, ok := dir.Sys().(*syscall.Stat_t)
	if !ok || identity.Uid != 0 {
		return nil, unavailable
	}
	l, e := net.ListenUnix("unix", &net.UnixAddr{Name: listSocket, Net: "unix"})
	if e != nil {
		return nil, e
	}
	if e = os.Chmod(listSocket, 0660); e != nil {
		l.Close()
		return nil, e
	}
	go func() {
		var last time.Time
		for {
			c, e := l.AcceptUnix()
			if e != nil {
				return
			}
			func() {
				defer c.Close()
				if !peer(c, uid) || c.SetDeadline(time.Now().Add(3500*time.Millisecond)) != nil {
					return
				}
				var action [1]byte
				if _, e := io.ReadFull(c, action[:]); e != nil {
					return
				}
				ok := false
				if action[0] == '?' {
					ok = available()
				}
				if action[0] == 'L' && available() && time.Since(last) >= 6*time.Second {
					last = time.Now()
					ctx, cancel := context.WithTimeout(context.Background(), 2800*time.Millisecond)
					ok = list(ctx)
					cancel()
				}
				if ok {
					_, _ = c.Write([]byte{1})
				} else {
					_, _ = c.Write([]byte{0})
				}
			}()
		}
	}()
	return l, nil
}
func ProbeList(ctx context.Context) bool  { return sendList(ctx, '?', 600*time.Millisecond) }
func SubmitList(ctx context.Context) bool { return sendList(ctx, 'L', 3500*time.Millisecond) }
func sendList(ctx context.Context, action byte, timeout time.Duration) bool {
	end := time.Now().Add(timeout)
	conn, e := (&net.Dialer{Deadline: end}).DialContext(ctx, "unix", listSocket)
	if e != nil {
		return false
	}
	defer conn.Close()
	c, ok := conn.(*net.UnixConn)
	if !ok || !peer(c, 0) || c.SetDeadline(end) != nil {
		return false
	}
	n, e := c.Write([]byte{action})
	if e != nil || n != 1 {
		return false
	}
	var reply [1]byte
	_, e = io.ReadFull(c, reply[:])
	return e == nil && reply[0] == 1
}
