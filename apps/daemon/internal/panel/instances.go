package panel

import (
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	c "tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/mcproto"
)

func (p *Panel) instances(w http.ResponseWriter, r *http.Request) {
	m := p.Instances
	if m == nil {
		reject(w, 503)
		return
	}
	base := "/api/instances"
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, base+"/"), "/")
	id := parts[0]
	u, _ := url.Parse(p.origin)
	host := u.Hostname()
	body := func(dst interface{}) bool {
		b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
		if e != nil || c.Decode(b, dst) != nil {
			reject(w, 400)
			return false
		}
		return true
	}
	var err error
	switch {
	case r.URL.Path == base && r.Method == "GET":
		output(w, 200, m.List(host))
		return
	case r.URL.Path == base && r.Method == "POST":
		var v c.ApiInstanceCreate
		if !body(&v) {
			return
		}
		if (p.Pilot != nil && v.Id == c.PilotID) || (p.PilotPublisher && (v.Id != c.PilotID || v.Edition != "bedrock")) {
			reject(w, 409)
			return
		}
		java := p.JavaPath
		if v.Edition == "bedrock" {
			java = ""
		}
		err = m.Create(instances.Config{ID: v.Id, Name: v.Name, Edition: v.Edition, Software: v.Software, Version: v.Version, JavaPath: java, JarFile: v.JarFile, MinRAMMB: int(v.MinRamMb), MaxRAMMB: int(v.MaxRamMb), ExtraArgs: v.ExtraArgs, Port: int(v.Port), Exposure: v.Exposure, AutoRestart: v.AutoRestart})
		if err == nil {
			s, _ := m.Summary(v.Id, host)
			output(w, 201, s)
			return
		}
	case !c.InstanceID.MatchString(id):
		reject(w, 404)
		return
	case len(parts) == 2 && slices.Contains([]string{"recovery", "maintenance"}, parts[1]):
		p.recoveryInstance(w, r, id, parts[1])
		return
	case len(parts) == 2 && slices.Contains([]string{"plugins", "plugin-runtime", "plugin-advice"}, parts[1]):
		p.pluginReview(w, r, id, parts[1])
		return
	case len(parts) == 2 && slices.Contains([]string{"files", "text", "settings", "eula", "mods", "toggle", "upload", "backups", "download"}, parts[1]):
		p.workspace(w, r, id, parts[1])
		return
	case len(parts) == 1 && r.Method == "GET":
		var s c.ApiInstanceSummary
		s, err = m.Summary(id, host)
		if err == nil {
			output(w, 200, s)
			return
		}
	case len(parts) == 2 && r.Method == "GET" && parts[1] == "runtime-details":
		details, e := m.WorldRuntime(id, time.Now())
		if e != nil {
			reject(w, 404)
			return
		}
		output(w, 200, details)
		return
	case len(parts) == 2 && r.Method == "GET" && (parts[1] == "players" || parts[1] == "gamerules"):
		state, e := m.Management(id)
		err = e
		if err == nil {
			if parts[1] == "players" {
				output(w, 200, state.Roster)
			} else {
				output(w, 200, state.Settings)
			}
			return
		}
	case len(parts) == 3 && parts[1] == "players" && parts[2] == "action" && r.Method == "POST":
		var v mcproto.Action
		if !body(&v) {
			return
		}
		err = m.Operate(r.Context(), id, &v, nil)
	case len(parts) == 2 && parts[1] == "gamerules" && r.Method == "PATCH":
		var v mcproto.Change
		if !body(&v) {
			return
		}
		err = m.Operate(r.Context(), id, nil, &v)
	case len(parts) == 1 && r.Method == "PATCH":
		var v c.ApiInstanceUpdate
		if !body(&v) {
			return
		}
		err = m.Update(id, v)
	case len(parts) == 1 && r.Method == "DELETE":
		var v c.ApiInstanceDelete
		if !body(&v) {
			return
		}
		release, ok := p.lockDriveArchiveOperation(id, "")
		if !ok {
			reject(w, 409)
			return
		}
		defer release()
		err = m.Delete(id, v.ConfirmName)
	case len(parts) == 2 && parts[1] == "action" && r.Method == "POST":
		var v c.ApiInstanceActionRequest
		if !body(&v) {
			return
		}
		err = m.ActionConfirmed(id, v.Action, v.Confirm, int(v.CountdownSeconds), v.ConfirmName)
	case len(parts) == 2 && parts[1] == "command" && r.Method == "POST":
		var v c.ApiInstanceCommand
		if !body(&v) {
			return
		}
		err = m.Command(id, v.Command)
	default:
		reject(w, 404)
		return
	}
	if err != nil {
		if errors.Is(err, instances.ErrBedrock) || errors.Is(err, mcproto.ErrUnavailable) {
			reject(w, 503)
		} else if errors.Is(err, sql.ErrNoRows) {
			reject(w, 404)
		} else {
			reject(w, 409)
		}
		return
	}
	w.WriteHeader(204)
}
