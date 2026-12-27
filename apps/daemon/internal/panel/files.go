package panel

import (
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/instances"
)

func (p *Panel) workspace(w http.ResponseWriter, r *http.Request, id, route string) {
	mutation := ""
	if r.Method == "HEAD" || r.Method == "OPTIONS" {
		reject(w, 405)
		return
	}
	if r.Method != "GET" {
		mutation = route
	}
	if mutation == "text" && r.Method == "DELETE" {
		mutation = "delete"
	}
	var result interface{}
	decode := func(v interface{}) error {
		b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 6*files.TextLimit+4096))
		if e != nil || contracts.Decode(b, v) != nil {
			return files.Invalid
		}
		return nil
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(q["path"]) > 1 || len(q["view"]) > 1 {
		reject(w, 403)
		return
	}
	v6 := route == "backups" && q.Get("view") == "v6"
	var req files.V6BackupAction
	var action files.BackupAction
	if mutation == "backups" {
		if v6 {
			if decode(&req) != nil || (req.Operation != "rename" && req.Operation != "clone" && req.Operation != "delete" && req.Operation != "create" && req.Operation != "verify") {
				reject(w, 400)
				return
			}
			if req.Label != "" && req.Operation != "clone" && req.Operation != "rename" {
				reject(w, 400)
				return
			}
			action = files.BackupAction{Operation: req.Operation, Name: req.Name, Confirm: req.Confirm}
		} else if decode(&action) != nil {
			reject(w, 400)
			return
		}

		switch action.Operation {
		case "create", "restore", "verify", "delete", "rename", "clone":
			mutation += "." + action.Operation
		default:
			reject(w, 400)
			return
		}
	}
	if mutation == "backups.delete" || mutation == "backups.rename" || mutation == "backups.clone" || mutation == "backups.verify" {
		release, ok := p.lockDriveArchiveOperation(id, action.Name)
		if !ok {
			reject(w, 409)
			return
		}
		defer release()
	}
	err = p.Instances.Access(id, mutation, func(ws instances.Workspace) error {
		if ws.Proxy && (route == "settings" || route == "eula") {
			return files.Denied
		}
		if ws.Bedrock {
			switch route {
			case "mods", "eula", "toggle", "upload":
				return files.Denied
			case "text":
				if mutation != "" && !ws.Offline {
					return files.Conflict
				}
			case "backups":
				if action.Operation == "create" && !ws.Offline {
					return files.Conflict
				}
			}
		}
		j := ws.Jail
		var e error
		name := q.Get("path")
		switch r.Method + " " + route {
		case "GET backups", "POST backups", "GET download":
			j, closeRoot, err := j.WorldRoot()
			if err != nil {
				return err
			}
			defer closeRoot()
			v, err := ws.Vault()
			if err != nil {
				return err
			}
			defer v.Close()
			if route == "download" {
				f, err := j.Download(v, name)
				if err != nil {
					return err
				}
				defer f.Close()
				w.Header().Set("Content-Disposition", "attachment; filename="+name)
				w.Header().Set("Content-Type", "application/zstd")
				w.Header().Set("Cache-Control", "private, no-store")
				http.ServeContent(w, r, name, time.Time{}, f)
				return nil
			}
			if r.Method == "GET" {
				if v6 {
					result, e = j.Inventory(v)
				} else {
					result, e = j.Backups(v)
				}
			} else if action.Operation == "clone" || action.Operation == "rename" {
				e = j.Organize(v, action, req.Label)
			} else {
				if v6 && action.Operation == "create" && !ws.Offline {
					return files.Conflict
				}
				e = j.Run(v, action, ws.Name, ws.Offline)
			}
		case "GET files":
			result, e = j.List(name)
		case "GET text":
			var content string
			content, e = j.Text(name)
			result = files.Text{Path: name, Content: content}
		case "PUT text":
			var b files.Text
			if e = decode(&b); e == nil {
				e = j.Write(b.Path, b.Content)
			}
		case "DELETE text":
			var b files.Delete
			if e = decode(&b); e == nil {
				e = j.Delete(b.Path, b.Confirm)
			}
		case "GET settings":
			s, err := j.Settings()
			s.Restart = ws.Restart
			result = s
			e = err
		case "PATCH settings":
			var b files.Patch
			if e = decode(&b); e == nil {
				e = j.Update(b)
			}
		case "POST eula":
			var b files.Acceptance
			if e = decode(&b); e == nil {
				e = j.Accept(b.Accept)
			}
		case "GET mods":
			mods, err := j.Mods(ws.Folder)
			mods.Restart = ws.Restart
			result = mods
			e = err
		case "POST toggle":
			var b files.Toggle
			if e = decode(&b); e == nil {
				e = j.Toggle(ws.Folder, b.Name)
			}
		case "POST upload":
			if name == "server.jar" {
				if q.Get("view") != "launcher" {
					return files.Denied
				}
				if !ws.Offline {
					return files.Conflict
				}
			} else if q.Has("view") {
				return files.Denied
			}
			e = j.Upload(ws.Folder, name, http.MaxBytesReader(w, r.Body, files.JarLimit))
		default:
			return sql.ErrNoRows
		}
		return e
	})
	switch {
	case errors.Is(err, files.Denied):
		reject(w, 403)
	case errors.Is(err, files.Invalid):
		reject(w, 400)
	case errors.Is(err, sql.ErrNoRows):
		reject(w, 404)
	case err != nil:
		reject(w, 409)
	case route == "download":
		return
	case result != nil:
		output(w, 200, result)
	default:
		w.WriteHeader(204)
	}
}
func longTransfer(r *http.Request) bool {
	return r.Method == "POST" && (strings.HasSuffix(r.URL.Path, "/upload") || strings.HasSuffix(r.URL.Path, "/backups")) || r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/download")
}
