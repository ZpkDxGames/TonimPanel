package contracts

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"
	"tonimpanel/daemon/internal/mcproto"
	"unicode"
	"unicode/utf8"
)

// The permissions surface is separate from the native management protocol.
const PermissionsMaxReply = 512 << 10

var permissionRevision = regexp.MustCompile("^[0-9a-f]{64}$")
var permissionGroup = regexp.MustCompile("^[a-z0-9_-]{1,64}$")
var errPermissionContract = errors.New("invalid permission contract")

type PermissionsIdentity struct {
	InstanceID string `json:"instance_id"`
	UUID       string `json:"uuid"`
	Name       string `json:"name"`
}

func (i PermissionsIdentity) Valid() bool {
	return InstanceID.MatchString(i.InstanceID) && mcproto.ValidPlayer(mcproto.Player{ID: i.UUID, Name: i.Name})
}

type PermissionRole struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Group string `json:"group"`
}
type PermissionContext struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}
type PermissionNode struct {
	Kind      string              `json:"kind"`
	Key       string              `json:"key"`
	Value     bool                `json:"value"`
	Contexts  []PermissionContext `json:"contexts"`
	ExpiresAt *string             `json:"expires_at"`
	Source    string              `json:"source"`
}
type PermissionsView struct {
	InstanceID string           `json:"instance_id"`
	UUID       string           `json:"uuid"`
	Name       string           `json:"name"`
	Status     string           `json:"status"`
	Message    string           `json:"message"`
	Revision   *string          `json:"revision"`
	Role       *string          `json:"role"`
	Roles      []PermissionRole `json:"roles"`
	Nodes      []PermissionNode `json:"nodes"`
}

func (v PermissionsView) Identity() PermissionsIdentity {
	return PermissionsIdentity{InstanceID: v.InstanceID, UUID: v.UUID, Name: v.Name}
}

type PermissionsMutation struct {
	InstanceID string `json:"instance_id"`
	UUID       string `json:"uuid"`
	Name       string `json:"name"`
	Revision   string `json:"revision"`
	Role       string `json:"role"`
	Confirm    bool   `json:"confirm"`
}

func (m PermissionsMutation) Identity() PermissionsIdentity {
	return PermissionsIdentity{InstanceID: m.InstanceID, UUID: m.UUID, Name: m.Name}
}

type PermissionsResult struct {
	Outcome string           `json:"outcome"`
	Message string           `json:"message"`
	View    *PermissionsView `json:"view"`
}

func ValidPermissionRole(role string) bool {
	return role == "visitor" || role == "friend" || role == "bestfriend"
}
func safePermissionText(value string, max int) bool {
	return len(value) > 0 && len(value) <= max && utf8.ValidString(value) && strings.IndexFunc(value, unicode.IsControl) < 0
}

func (v PermissionsView) Valid() bool {
	if !v.Identity().Valid() || !safePermissionText(v.Message, 240) || v.Roles == nil || v.Nodes == nil || len(v.Nodes) > 1024 ||
		!slices.Contains([]string{"ready", "protected", "unknown_identity", "unavailable", "unsupported"}, v.Status) {
		return false
	}
	if v.Status != "ready" && v.Status != "protected" {
		return v.Revision == nil && v.Role == nil && len(v.Roles) == 0 && len(v.Nodes) == 0
	}
	if v.Revision == nil || !permissionRevision.MatchString(*v.Revision) || v.Role != nil && !ValidPermissionRole(*v.Role) || len(v.Roles) != 3 {
		return false
	}
	labels := map[string]string{"visitor": "Visitor", "friend": "Friend", "bestfriend": "BestFriend"}
	ids, groups := map[string]bool{}, map[string]bool{}
	for _, role := range v.Roles {
		if !ValidPermissionRole(role.ID) || labels[role.ID] != role.Label || !permissionGroup.MatchString(role.Group) || ids[role.ID] || groups[role.Group] {
			return false
		}
		ids[role.ID], groups[role.Group] = true, true
	}
	for _, node := range v.Nodes {
		if !slices.Contains([]string{"group", "permission", "other"}, node.Kind) || !safePermissionText(node.Key, 256) ||
			!slices.Contains([]string{"direct", "inherited"}, node.Source) || node.Contexts == nil || len(node.Contexts) > 32 {
			return false
		}
		if node.ExpiresAt != nil {
			if _, err := time.Parse(time.RFC3339Nano, *node.ExpiresAt); err != nil || !strings.HasSuffix(*node.ExpiresAt, "Z") {
				return false
			}
		}
		seen := map[PermissionContext]bool{}
		for _, context := range node.Contexts {
			if !safePermissionText(context.Key, 128) || !safePermissionText(context.Value, 256) || seen[context] {
				return false
			}
			seen[context] = true
		}
	}
	return true
}
func (m PermissionsMutation) Valid() bool {
	return m.Identity().Valid() && permissionRevision.MatchString(m.Revision) && ValidPermissionRole(m.Role) && m.Confirm
}
func (v PermissionsResult) Valid() bool {
	if !safePermissionText(v.Message, 240) || !slices.Contains([]string{"applied", "unchanged", "conflict", "protected", "unknown_identity", "unavailable", "uncertain"}, v.Outcome) {
		return false
	}
	if v.View != nil && !v.View.Valid() {
		return false
	}
	switch v.Outcome {
	case "applied", "unchanged":
		return v.View != nil && v.View.Status == "ready" && v.View.Role != nil
	case "conflict":
		return v.View != nil
	case "protected":
		return v.View != nil && v.View.Status == "protected"
	case "unknown_identity":
		return v.View == nil || v.View.Status == "unknown_identity"
	case "unavailable":
		return v.View == nil || v.View.Status == "unavailable" || v.View.Status == "unsupported"
	case "uncertain":
		return v.View == nil
	}
	return false
}

// This contract has intentionally different status, kind and outcome vocabularies
// than host telemetry. Check exact object shape (including required null fields),
// reject duplicate JSON keys at any nesting level and validate domain invariants.
func DecodePermissions(data []byte, target interface{}) error {
	if len(data) == 0 || len(data) > PermissionsMaxReply || !utf8.Valid(data) {
		return errPermissionContract
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if err := rejectDuplicatePermissionsJSON(dec, 0); err != nil {
		return errPermissionContract
	}
	if _, err := dec.Token(); err != io.EOF {
		return errPermissionContract
	}
	dec = json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(target); err != nil {
		return errPermissionContract
	}
	canonical, err := json.Marshal(target)
	if err != nil {
		return errPermissionContract
	}
	var supplied, encoded interface{}
	if json.Unmarshal(data, &supplied) != nil || json.Unmarshal(canonical, &encoded) != nil || !reflect.DeepEqual(supplied, encoded) {
		return errPermissionContract
	}
	switch v := target.(type) {
	case *PermissionsView:
		if v.Valid() {
			return nil
		}
	case *PermissionsMutation:
		if v.Valid() {
			return nil
		}
	case *PermissionsResult:
		if v.Valid() {
			return nil
		}
	}
	return errPermissionContract
}

func rejectDuplicatePermissionsJSON(dec *json.Decoder, depth int) error {
	if depth > 12 {
		return errPermissionContract
	}
	token, err := dec.Token()
	if err != nil {
		return err
	}
	if token == json.Delim('{') {
		keys := map[string]bool{}
		for dec.More() {
			key, e := dec.Token()
			s, ok := key.(string)
			if e != nil || !ok || keys[s] {
				return errPermissionContract
			}
			keys[s] = true
			if err := rejectDuplicatePermissionsJSON(dec, depth+1); err != nil {
				return err
			}
		}
		_, err := dec.Token()
		return err
	}
	if token == json.Delim('[') {
		for dec.More() {
			if err := rejectDuplicatePermissionsJSON(dec, depth+1); err != nil {
				return err
			}
		}
		_, err := dec.Token()
		return err
	}
	return nil
}
