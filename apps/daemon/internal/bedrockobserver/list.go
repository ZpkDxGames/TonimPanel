package bedrockobserver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"tonimpanel/daemon/internal/pilot"
)

// Attach only stdin to the verified Docker process, with no logs, stderr,
// stdout, TTY, forwarded signals or execution of a container process.
func (o *Observer) List(ctx context.Context) bool {
	generation, ok := o.listGeneration()
	if !ok {
		return false
	}
	before, e := o.readInspect(ctx)
	if e != nil || !canList(before) || !sameGeneration(before.State.StartedAt, generation) {
		return false
	}
	tr, ok := o.client.Transport.(*http.Transport)
	if !ok {
		return false
	}
	conn, e := tr.DialContext(ctx, "unix", "")
	if e != nil {
		return false
	}
	defer conn.Close()
	end, ok := ctx.Deadline()
	if !ok || conn.SetDeadline(end) != nil {
		return false
	}
	q := url.Values{"stdin": {"1"}, "stream": {"1"}, "stdout": {"0"}, "stderr": {"0"}, "logs": {"0"}}
	req, e := http.NewRequestWithContext(ctx, http.MethodPost, "http://engine"+apiVersion+"/containers/"+o.cfg.ID+"/attach?"+q.Encode(), nil)
	if e != nil {
		return false
	}
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")
	if req.Write(conn) != nil {
		return false
	}
	// Do not follow redirects or write to an unverified/plain HTTP response.
	resp, e := http.ReadResponse(bufio.NewReader(io.LimitReader(conn, 4096)), req)
	if e != nil || resp.StatusCode != http.StatusSwitchingProtocols ||
		!strings.EqualFold(resp.Header.Get("Upgrade"), "tcp") || !strings.EqualFold(strings.TrimSpace(resp.Header.Get("Connection")), "upgrade") {
		return false
	}
	after, e := o.readInspect(ctx)
	if e != nil || !canList(after) || after.State.Pid != before.State.Pid || !sameGeneration(after.State.StartedAt, generation) {
		return false
	}
	sent := time.Now().UTC()
	n, e := io.WriteString(conn, "list\n")
	if e == nil && n == 5 {
		o.listMu.Lock()
		o.listAccepted, o.listedGeneration = sent, generation
		o.listMu.Unlock()
	}
	// Success is bytes accepted by Docker's fixed stdin connection, never
	// proof a command was executed or a report of any players.
	return e == nil && n == 5
}
func canList(i inspect) bool {
	return inspectStatus(i) == "running" && !i.Config.Tty && i.Config.OpenStdin != nil && *i.Config.OpenStdin &&
		i.Config.StdinOnce != nil && !*i.Config.StdinOnce
}
func (o *Observer) ListAvailable() bool { _, ok := o.listGeneration(); return ok }
func (o *Observer) listGeneration() (string, bool) {
	o.listMu.RLock()
	defer o.listMu.RUnlock()
	age := time.Since(o.readySeen)
	return o.readyGeneration, o.readyGeneration != "" && age >= 0 && age < 5*time.Second
}

var populationLine = regexp.MustCompile(`^(?:\[[^\r\n\]]{1,60} INFO\] )?There are ([0-9]{1,5})/([0-9]{1,5}) players online:$`)

func listPopulation(raw []byte, sent, now time.Time, generation string) *pilot.PopulationEvidence {
	var data bytes.Buffer
	for len(raw) > 0 {
		if len(raw) < 8 || raw[0] != 1 || raw[1] != 0 || raw[2] != 0 || raw[3] != 0 {
			return nil
		}
		n := int(binary.BigEndian.Uint32(raw[4:8]))
		if n < 1 || n > len(raw)-8 {
			return nil
		}
		data.Write(raw[8 : 8+n])
		raw = raw[8+n:]
	}
	if now.Sub(sent) >= 10*time.Second {
		return nil
	}
	for _, line := range strings.Split(data.String(), "\n") {
		date, text, ok := strings.Cut(strings.TrimSuffix(line, "\r"), " ")
		if !ok {
			continue
		}
		m := populationLine.FindStringSubmatch(text)
		if len(m) != 3 {
			continue
		}
		at, e := time.Parse(time.RFC3339Nano, date)
		if e != nil || at.Before(sent) || at.After(now) || at.Sub(sent) > 5*time.Second {
			continue
		}
		online, e := strconv.ParseUint(m[1], 10, 16)
		max, e2 := strconv.ParseUint(m[2], 10, 16)
		if e != nil || e2 != nil || max == 0 || online > max {
			return nil
		}
		return &pilot.PopulationEvidence{Generation: generation, CheckedAt: at.UTC().Format(time.RFC3339Nano), Source: "console_list", Online: &online, Max: &max}
	}
	return nil
}

func sameGeneration(a, b string) bool {
	l, e := time.Parse(time.RFC3339Nano, a)
	r, e2 := time.Parse(time.RFC3339Nano, b)
	return e == nil && e2 == nil && l.Equal(r)
}
