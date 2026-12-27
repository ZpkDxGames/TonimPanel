package panel

import (
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/pluginadvisor"
)

var pluginSHA = regexp.MustCompile("^[0-9a-f]{64}$")

type artifactReview struct {
	files.PluginArtifact
	Policy pluginadvisor.Result `json:"policy"`
}
type pluginReviewInventory struct {
	Folder    string           `json:"folder"`
	ScannedAt string           `json:"scanned_at"`
	Complete  bool             `json:"complete"`
	Reason    string           `json:"reason"`
	Restart   bool             `json:"restart_required"`
	Platform  string           `json:"platform"`
	Target    string           `json:"minecraft_target"`
	Items     []artifactReview `json:"items"`
}

func pluginPlatformMatches(format, platform string) bool {
	switch platform {
	case "paper":
		return format == "paper" || format == "bukkit"
	case "velocity", "fabric", "neoforge":
		return format == platform
	}
	return false
}
func (p *Panel) pluginReview(w http.ResponseWriter, r *http.Request, id, route string) {
	if r.Method != http.MethodGet {
		reject(w, 405)
		return
	}
	if sites := r.Header.Values("Sec-Fetch-Site"); len(sites) != 1 || sites[0] != "same-origin" {
		reject(w, 403)
		return
	}
	q, e := url.ParseQuery(r.URL.RawQuery)
	if e != nil || route != "plugin-advice" && len(q) != 0 || route == "plugin-advice" && (len(q) != 2 || len(q["filename"]) != 1 || len(q["sha256"]) != 1 || !pluginSHA.MatchString(q.Get("sha256")) || len(q.Get("filename")) > 255) {
		reject(w, 400)
		return
	}
	m := p.Instances
	instance, e := m.Summary(id, "")
	if e != nil {
		reject(w, 404)
		return
	}
	if instance.Edition != "java" {
		reject(w, 403)
		return
	}
	platform := strings.ToLower(instance.Software)
	folder := files.Folder(platform)
	if folder == "" {
		reject(w, 403)
		return
	}
	target := instance.Version
	if platform == "velocity" {
		target = ""
	}
	if route == "plugin-runtime" {
		runtime, e := m.PluginRuntime(id)
		if e != nil {
			reject(w, 409)
			return
		}
		output(w, 200, runtime)
		return
	}
	// Hash only on explicit scan/check. Never block supervisor IO mutex or permit
	// concurrent fleet-wide reads to saturate the disk. Runtime checks stay light.
	if !p.pluginScan.TryLock() {
		reject(w, 409)
		return
	}
	advisor := p.PluginAdvisor
	if advisor == nil {
		advisor = pluginadvisor.New("")
	}
	var result any
	var digest string
	func() {
		defer p.pluginScan.Unlock()
		e = m.Access(id, "", func(ws instances.Workspace) error {
			if ws.Bedrock || ws.Folder != folder || !strings.EqualFold(ws.Platform, platform) || ws.Version != instance.Version {
				return files.Denied
			}
			if route == "plugin-advice" {
				a, e := ws.Jail.InspectPluginArtifact(folder, q.Get("filename"))
				if e != nil {
					return e
				}
				if a.SHA256 == "" || a.SHA256 != q.Get("sha256") || a.MetadataStatus != "read" || !pluginPlatformMatches(a.Format, platform) {
					return files.Conflict
				}
				digest = a.SHA256
				return nil
			}
			inventory, e := ws.Jail.PluginInventory(folder)
			if e != nil {
				return e
			}
			out := pluginReviewInventory{Folder: inventory.Folder, ScannedAt: inventory.ScannedAt, Complete: inventory.Complete, Reason: inventory.Reason, Restart: ws.Restart, Platform: platform, Target: target, Items: []artifactReview{}}
			for _, a := range inventory.Items {
				policy := pluginadvisor.Result{Status: "unsupported", Reason: "No reviewed, valid plugin digest."}
				if pluginPlatformMatches(a.Format, platform) && a.MetadataStatus == "read" && a.SHA256 != "" {
					policy = advisor.Policy(a.SHA256, platform, target)
				}
				out.Items = append(out.Items, artifactReview{PluginArtifact: a, Policy: policy})
			}
			result = out
			return nil
		})
	}()
	if e != nil {
		switch {
		case errors.Is(e, files.Denied):
			reject(w, 403)
		case errors.Is(e, sql.ErrNoRows):
			reject(w, 404)
		case errors.Is(e, files.Invalid):
			reject(w, 400)
		default:
			reject(w, 409)
		}
		return
	}
	if route == "plugin-advice" {
		// Do not hold the file reservation over the provider call. Result is specifically
		// bound to the rechecked digest, not a promise about later on-disk bytes.
		result = advisor.Check(r.Context(), digest, platform, target)
	}
	output(w, 200, result)
}
