// Package pilot shares a single bounded, read-only report between dedicated
// service users. There is no request payload and no operation dispatcher.
package pilot

import (
	"context"
	"encoding/json"
	"errors"
	"golang.org/x/sys/unix"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"time"
	"tonimpanel/daemon/internal/contracts"
)

const socket = "/run/tonimpanel-bedrock/status.sock"
const limit = 2048
const deadline = time.Second

var unavailable = errors.New("pilot status unavailable")

type Source interface {
	PilotStatus() (contracts.PilotStatus, bool)
}
type Reader func(context.Context) (contracts.PilotStatus, error)

// Configure returns nils when the optional feed is disabled. Require different,
// non-root peer accounts even if the socket group permits other connections.
func Configure(setting string, source Source) (Reader, io.Closer, error) {
	if setting == "" {
		return nil, nil, nil
	}
	role, id, ok := strings.Cut(setting, ":")
	uid, err := strconv.ParseUint(id, 10, 32)
	if !ok || err != nil || uid == 0 || uid == uint64(os.Geteuid()) || os.Geteuid() == 0 || strconv.FormatUint(uid, 10) != id {
		return nil, nil, unavailable
	}
	switch role {
	case "observe":
		return func(ctx context.Context) (contracts.PilotStatus, error) { return read(ctx, socket, uint32(uid)) }, nil, nil
	case "publish":
		if source == nil {
			return nil, nil, unavailable
		}
		l, err := listen(socket, uint32(uid), source)
		if err != nil {
			return nil, nil, err
		}
		return nil, l, nil
	}
	return nil, nil, unavailable
}

func peer(c *net.UnixConn, want uint32) bool {
	raw, err := c.SyscallConn()
	if err != nil {
		return false
	}
	valid := false
	err = raw.Control(func(fd uintptr) {
		cred, e := unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
		valid = e == nil && cred.Uid == want
	})
	return err == nil && valid
}

func listen(path string, uid uint32, source Source) (*net.UnixListener, error) {
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0660); err != nil {
		l.Close()
		return nil, err
	}
	go func() {
		for {
			c, err := l.AcceptUnix()
			if err != nil {
				return
			}
			// A single writer bounds concurrency. Never read even a byte from the client.
			if peer(c, uid) && c.SetWriteDeadline(time.Now().Add(deadline)) == nil {
				if s, ok := source.PilotStatus(); ok {
					_ = json.NewEncoder(c).Encode(s)
				}
			}
			c.Close()
		}
	}()
	return l, nil
}

func read(ctx context.Context, path string, uid uint32) (contracts.PilotStatus, error) {
	var empty, s contracts.PilotStatus
	end := time.Now().Add(deadline)
	d := net.Dialer{Deadline: end}
	conn, err := d.DialContext(ctx, "unix", path)
	if err != nil {
		return empty, unavailable
	}
	defer conn.Close()
	c, ok := conn.(*net.UnixConn)
	if !ok || !peer(c, uid) || c.SetReadDeadline(end) != nil {
		return empty, unavailable
	}
	data, err := io.ReadAll(io.LimitReader(c, limit+1))
	if err != nil || len(data) > limit || contracts.Decode(data, &s) != nil {
		return empty, unavailable
	}
	observed, err := time.Parse(time.RFC3339Nano, s.ObservedAt)
	if age := time.Since(observed); err != nil || age < 0 || age >= 15*time.Second {
		return empty, unavailable
	}
	return s, nil
}
