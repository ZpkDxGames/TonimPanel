package panel

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

const permissionTimeout = 7 * time.Second
const permissionMaxRequest = 8192

var permissionSecret = regexp.MustCompile("^[A-Za-z0-9_-]{32,128}$")
var errPermissionProvider = errors.New("permission provider unavailable")

// LuckPermsBridge is configured once during daemon startup. Its only remote
// destination is the exact local, nonprivileged port; there is no public
// listener, URL parsing, general command execution or database access.
type LuckPermsBridge struct {
	instanceID string
	address    string
	secret     string
	slots      chan struct{}
}

func NewLuckPermsBridge(instanceID string, port int, secret string) (*LuckPermsBridge, error) {
	if !c.InstanceID.MatchString(instanceID) || port < 1024 || port > 65535 || !permissionSecret.MatchString(secret) {
		return nil, errors.New("invalid LuckPerms bridge configuration")
	}
	return &LuckPermsBridge{instanceID: instanceID, address: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), secret: secret, slots: make(chan struct{}, 4)}, nil
}
func (b *LuckPermsBridge) InstanceID() string {
	if b == nil {
		return ""
	}
	return b.instanceID
}

type permissionWireRequest struct {
	Version    int     `json:"version"`
	Token      string  `json:"token"`
	Operation  string  `json:"operation"`
	InstanceID string  `json:"instance_id"`
	UUID       string  `json:"uuid"`
	Name       string  `json:"name"`
	Revision   *string `json:"revision"`
	Role       *string `json:"role"`
	Confirm    bool    `json:"confirm"`
}

func (b *LuckPermsBridge) wire(ctx context.Context, request permissionWireRequest, out interface{}) (dispatched bool, err error) {
	if b == nil || request.InstanceID != b.instanceID {
		return false, errPermissionProvider
	}
	select {
	case b.slots <- struct{}{}:
		defer func() { <-b.slots }()
	default:
		return false, errPermissionProvider
	}
	request.Version, request.Token = 1, b.secret
	payload, err := json.Marshal(request)
	if err != nil || len(payload) > permissionMaxRequest {
		return false, errPermissionProvider
	}
	ctx, cancel := context.WithTimeout(ctx, permissionTimeout)
	defer cancel()
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "tcp4", b.address)
	if err != nil {
		return false, errPermissionProvider
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if conn.SetDeadline(deadline) != nil {
		return false, errPermissionProvider
	}
	if binary.Write(conn, binary.BigEndian, uint32(len(payload))) != nil {
		return false, errPermissionProvider
	}
	// Once the body starts being written, a lost acknowledgement may hide an
	// applied change. Never re-dispatch it, even when the socket write failed.
	if _, err = io.Copy(conn, bytes.NewReader(payload)); err != nil {
		return true, errPermissionProvider
	}
	var length uint32
	if binary.Read(conn, binary.BigEndian, &length) != nil || length == 0 || length > c.PermissionsMaxReply {
		return true, errPermissionProvider
	}
	data := make([]byte, length)
	if _, err = io.ReadFull(conn, data); err != nil || c.DecodePermissions(data, out) != nil {
		return true, errPermissionProvider
	}
	return true, nil
}
func samePermissionIdentity(a, b c.PermissionsIdentity) bool {
	return a.InstanceID == b.InstanceID && a.UUID == b.UUID && strings.EqualFold(a.Name, b.Name)
}

func (b *LuckPermsBridge) read(ctx context.Context, id c.PermissionsIdentity) (c.PermissionsView, error) {
	var view c.PermissionsView
	_, err := b.wire(ctx, permissionWireRequest{Operation: "read", InstanceID: id.InstanceID, UUID: id.UUID, Name: id.Name}, &view)
	if err != nil || !samePermissionIdentity(view.Identity(), id) {
		return c.PermissionsView{}, errPermissionProvider
	}
	return view, nil
}
func (b *LuckPermsBridge) change(ctx context.Context, m c.PermissionsMutation) c.PermissionsResult {
	request := permissionWireRequest{Operation: "change", InstanceID: m.InstanceID, UUID: m.UUID, Name: m.Name, Role: &m.Role, Revision: &m.Revision, Confirm: m.Confirm}
	var result c.PermissionsResult
	dispatched, err := b.wire(ctx, request, &result)
	if err != nil && !dispatched {
		return c.PermissionsResult{Outcome: "unavailable", Message: "Permission bridge unavailable; no change dispatched."}
	}
	if err != nil || result.View != nil && !samePermissionIdentity(result.View.Identity(), m.Identity()) ||
		(result.Outcome == "applied" || result.Outcome == "unchanged") && (result.View == nil || result.View.Role == nil || *result.View.Role != m.Role) {
		return c.PermissionsResult{Outcome: "uncertain", Message: "Change could not be verified. Re-read permissions before deciding; do not retry automatically."}
	}
	return result
}
func unavailablePermissions(id c.PermissionsIdentity, status, message string) c.PermissionsView {
	return c.PermissionsView{InstanceID: id.InstanceID, UUID: id.UUID, Name: id.Name, Status: status, Message: message, Roles: []c.PermissionRole{}, Nodes: []c.PermissionNode{}}
}

func (p *Panel) permissionView(ctx context.Context, id c.PermissionsIdentity) c.PermissionsView {
	if p.LuckPerms == nil || p.LuckPerms.InstanceID() != id.InstanceID {
		return unavailablePermissions(id, "unsupported", "No LuckPerms bridge is configured for this instance.")
	}
	if p.Instances == nil {
		return unavailablePermissions(id, "unavailable", "Managed instance is unavailable.")
	}
	instance, err := p.Instances.Summary(id.InstanceID, "127.0.0.1")
	if err != nil || instance.Edition != "java" || instance.Software != "paper" {
		return unavailablePermissions(id, "unsupported", "Permission bridge requires the exact configured Paper instance.")
	}
	if instance.Status != "online" && instance.Status != "degraded" {
		return unavailablePermissions(id, "unavailable", "The configured Paper instance is not running.")
	}
	view, err := p.LuckPerms.read(ctx, id)
	if err != nil {
		return unavailablePermissions(id, "unavailable", "Permission bridge did not return a verified response.")
	}
	return view
}
func (p *Panel) permissionAudit(id, summary, outcome string) error {
	// The result must survive a disconnected browser, but must remain bounded.
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_, err := p.db.DB.ExecContext(ctx, "INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,?)",
		time.Now().UTC().Format(time.RFC3339Nano), id, "player.permissions.role", summary, outcome)
	return err
}
func (p *Panel) permissions(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || len(q) != 3 || len(q["instance_id"]) != 1 || len(q["uuid"]) != 1 || len(q["name"]) != 1 {
			reject(w, 400)
			return
		}
		id := c.PermissionsIdentity{InstanceID: q.Get("instance_id"), UUID: q.Get("uuid"), Name: q.Get("name")}
		if !id.Valid() {
			reject(w, 400)
			return
		}
		output(w, 200, p.permissionView(r.Context(), id))
	case http.MethodPost:
		var m c.PermissionsMutation
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, permissionMaxRequest))
		if err != nil || r.URL.RawQuery != "" || c.DecodePermissions(body, &m) != nil {
			reject(w, 400)
			return
		}
		// Re-read exact identity and revision before dispatch. The plugin repeats
		// these checks under its mutation lock immediately before touching nodes.
		before := p.permissionView(r.Context(), m.Identity())
		from := "none"
		if before.Role != nil {
			from = *before.Role
		}
		target := fmt.Sprintf("%s %s: %s -> %s", m.Name, m.UUID, from, m.Role)
		if p.permissionAudit(m.InstanceID, target, "requested") != nil {
			reject(w, 503)
			return
		}
		result := c.PermissionsResult{View: &before}
		switch before.Status {
		case "ready":
			if before.Revision == nil || *before.Revision != m.Revision {
				result.Outcome, result.Message = "conflict", "Permissions changed since confirmation. Review the current state."
			} else {
				result = p.LuckPerms.change(r.Context(), m)
			}
		case "protected":
			result.Outcome, result.Message = "protected", before.Message
		case "unknown_identity":
			result.Outcome, result.Message = "unknown_identity", before.Message
		default:
			result.Outcome, result.Message = "unavailable", before.Message
		}
		auditOutcome := "failure"
		if result.Outcome == "applied" || result.Outcome == "unchanged" {
			auditOutcome = "success"
		} else if result.Outcome == "uncertain" {
			auditOutcome = "requested"
		}
		after := "unverified"
		if result.View != nil && result.View.Role != nil {
			after = *result.View.Role
		}
		if p.permissionAudit(m.InstanceID, target+"; "+result.Outcome+"; observed role "+after, auditOutcome) != nil {
			output(w, 200, c.PermissionsResult{Outcome: "uncertain", Message: "Outcome could not be audited. Re-read permissions before deciding; do not retry automatically."})
			return
		}
		output(w, 200, result)
	default:
		reject(w, 404)
	}
}
