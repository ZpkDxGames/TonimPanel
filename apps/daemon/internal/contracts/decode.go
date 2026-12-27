package contracts

import (
	"bytes"
	"encoding/json"
	"errors"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/mcproto"
)

var BedrockVersion = regexp.MustCompile(`^[0-9]{1,4}(\.[0-9]{1,4}){2,3}$`)

// Decode checks field presence and nullability before decoding into the wire type.
func Decode(data []byte, target interface{}) error {
	var value interface{}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if err := dec.Decode(&value); err != nil {
		return err
	}
	if err := validate(value, reflect.TypeOf(target).Elem(), "", ""); err != nil {
		return err
	}
	if err := json.Unmarshal(data, target); err != nil {
		return err
	}
	switch v := target.(type) {
	case *files.TextStudio:
		if !v.ValidRevision() {
			return errors.New("invalid text revision")
		}
	case *files.TextWrite:
		if !v.ValidPrecondition() {
			return errors.New("invalid text write precondition")
		}
	case *AccessWhitelistSnapshot:
		return v.Validate()
	case *AccessWhitelistMutation:
		return v.Validate()
	case *AccessCapabilities:
		for _, id := range []*string{v.WhitelistInstanceID, v.PermissionsInstanceID} {
			if id != nil && !InstanceID.MatchString(*id) {
				return errors.New("invalid access integration identifier")
			}
		}

	case *DriveStatus:
		if v.Connected && !v.Available {
			return errors.New("invalid Drive status")
		}
	case *DriveJob:
		return v.validate()
	case *DriveJobs:
		if v.Jobs == nil || len(v.Jobs) > 1000 {
			return errors.New("invalid Drive jobs")
		}
		seen := make(map[[2]string]bool, len(v.Jobs))
		for _, j := range v.Jobs {
			if err := j.validate(); err != nil {
				return err
			}
			key := [2]string{j.InstanceID, j.Archive}
			if seen[key] {
				return errors.New("duplicate Drive job")
			}
			seen[key] = true
		}
	case *DriveUploadRequest:
		if !InstanceID.MatchString(v.InstanceID) || !DriveArchive.MatchString(v.Archive) {
			return errors.New("invalid Drive upload request")
		}
	case *DriveCreateRequest:
		if !InstanceID.MatchString(v.InstanceID) || v.World == "" || len(v.World) > 255 || strings.ContainsAny(v.World, "/\\\x00") || v.World == "." || v.World == ".." {
			return errors.New("invalid Drive create request")
		}
	case *DriveDisconnectRequest:
		if !v.Confirm {
			return errors.New("Drive disconnect requires confirmation")
		}
	case *TaskSnapshot:
		return validateTaskSnapshot(v)
	case *TaskHistory:
		return validateTaskHistory(v)
	case *PilotStatus:
		online, max := v.Players.Online, v.Players.Max
		if v.ID != PilotID || !BedrockVersion.MatchString(v.Version) || v.Updates != "disabled" ||
			(online == nil) != (max == nil) || (online == nil && v.RTT != nil) ||
			(online != nil && (*max == 0 || *max > 65535 || *online > *max || v.Status != "online")) ||
			(v.Status != "online" && v.Status != "degraded" && (v.CPU != nil || v.RSS != nil)) {
			return errors.New("invalid Bedrock pilot status")
		}
	case *InstanceProfiles:
		if v.Version == "" && len(v.Ports) > 0 || v.Version != "" && (v.Rejected || !BedrockVersion.MatchString(v.Version)) || len(v.Ports) > 64 {
			return errors.New("invalid Bedrock profile")
		}
		for i, n := range v.Ports {
			if n < 1024 || n > 65534 || i > 0 && n <= v.Ports[i-1]+1 {
				return errors.New("invalid Bedrock port pair")
			}
		}
	case *ApiInstanceCreate:
		if (v.Edition == "bedrock") != (v.Software == "bds") || v.Edition == "bedrock" && (v.JarFile != "" || len(v.ExtraArgs) != 0 || v.MinRamMb != 0 || v.MaxRamMb != 0 || v.Exposure != "public" || v.Port < 1024 || v.Port > 65534 || !BedrockVersion.MatchString(v.Version)) {
			return errors.New("invalid edition profile")
		}
	case *ApiInstanceSummary:
		if (v.Edition == "bedrock") != (v.Software == "bds") {
			return errors.New("invalid summary profile")
		}
	case *Sessions:
		for _, a := range v.Sessions {
			if len(a.ID) != 32 || strings.Trim(a.ID, "0123456789abcdef") != "" || len([]rune(a.Agent)) > 160 {
				return errors.New("invalid session")
			}
		}
	case *AdapterMetrics:
		if !InstanceID.MatchString(v.ID) || v.TPS > 10000 || v.Avg > 3600000 || v.P95 > 3600000 {
			return errors.New("invalid adapter reading")
		}
	case *mcproto.Action:
		if !mcproto.ValidPlayer(v.Player) {
			return errors.New("invalid player")
		}
	case *mcproto.Change:
		if !mcproto.ValidKey(v.Key) {
			return errors.New("invalid rule")
		}
	case *mcproto.Roster:
		for _, list := range [][]mcproto.Player{v.Online, v.Allowlist, v.Operators, v.Bans} {
			for _, player := range list {
				if !mcproto.ValidPlayer(player) {
					return errors.New("invalid player")
				}
			}
		}
	case *mcproto.Rules:
		for _, rule := range v.Rules {
			if !mcproto.ValidKey(rule.Key) {
				return errors.New("invalid rule")
			}
		}
	}
	return nil
}

var enums = map[string]string{
	"software": "vanilla paper fabric neoforge velocity bds",
	"edition":  "java bedrock", "status": "offline starting online degraded stopping restarting crashed",
	"stream": "stdout stderr", "level": "DEBUG INFO WARN ERROR FATAL", "kind": "restart crash",
	"range": "15m 1h 6h 24h 7d", "exposure": "private public", "runtime_driver": "local_process",
	"outcome": "success failure requested",
}
var utc = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$`)
var otp = regexp.MustCompile(`^[0-9]{6}$`)

func validate(v interface{}, typ reflect.Type, parent, key string) error {
	invalid := errors.New("invalid contract field: " + key)
	if typ.Kind() == reflect.Pointer {
		if v == nil {
			return nil
		}
		typ = typ.Elem()
	}
	if v == nil {
		return invalid
	}
	switch typ.Kind() {
	case reflect.Struct:
		fields, ok := v.(map[string]interface{})
		if !ok {
			return invalid
		}
		// Audit correlation is the sole optional wire field; old events remain valid.
		allowed := typ.NumField()
		for i := 0; i < typ.NumField(); i++ {
			f := typ.Field(i)
			k := f.Tag.Get("json")
			if typ == reflect.TypeOf(ApiAuditEvent{}) && k == "operation_id,omitempty" {
				k = "operation_id"
				x, exists := fields[k]
				if !exists {
					allowed--
					continue
				}
				n, ok := x.(json.Number)
				if !ok {
					return invalid
				}
				id, err := n.Int64()
				if err != nil || id <= 0 || id > 9007199254740991 {
					return invalid
				}
			}
			x, exists := fields[k]
			if !exists {
				return invalid
			}
			if err := validate(x, f.Type, typ.Name(), k); err != nil {
				return err
			}
		}
		if len(fields) != allowed {
			return invalid
		}
	case reflect.Slice:
		list, ok := v.([]interface{})
		if !ok {
			return invalid
		}
		for _, x := range list {
			if err := validate(x, typ.Elem(), parent, key); err != nil {
				return err
			}
		}
	case reflect.String:
		s, ok := v.(string)
		if !ok {
			return invalid
		}
		choices := enums[key]
		switch {
		case key == "kind" && parent == "TaskRow":
			choices = "process instance service"
		case key == "type" && parent == "Rule":
			choices = "boolean integer"
		case key == "action" && parent == "Action":
			choices = "kick ban unban op deop allowlist_add allowlist_remove"
		case key == "operation" && parent == "V6BackupAction":
			choices = "create verify clone rename delete"
		case key == "operation" && parent == "BackupAction":
			choices = "create verify delete restore"
		case strings.HasSuffix(key, "_at") || key == "verified_at" || key == "timestamp" || key == "crashed_at":
			if _, err := time.Parse(time.RFC3339Nano, s); err != nil || !utc.MatchString(s) {
				return invalid
			}
		case key == "totp":
			if !otp.MatchString(s) {
				return invalid
			}
		case key == "status" && parent == "ApiShellHealth":
			choices = "running"
		case key == "action" && parent == "ApiInstanceActionRequest":
			choices = "start stop restart kill"
		case key == "type" && parent == "ConsoleSubscription":
			choices = "subscribe unsubscribe"
		case key == "instance_id" && parent == "ConsoleSubscription":
			if !InstanceID.MatchString(s) {
				return invalid
			}
		case key == "type" && parent == "WsConsoleBatch":
			choices = "instance.console.batch"
		case key == "type" && parent == "WsVpsTelemetry":
			choices = "vps.telemetry"
		}
		if choices != "" && !slices.Contains(strings.Fields(choices), s) {
			return invalid
		}
	case reflect.Float64, reflect.Uint64:
		n, ok := v.(json.Number)
		if !ok {
			return invalid
		}
		f, err := n.Float64()
		signedPosition := parent == "AdapterPlayerDetail" && slices.Contains([]string{"x", "y", "z"}, key)
		if err != nil || (!signedPosition && f < 0) || (typ.Kind() == reflect.Uint64 && f > 9007199254740991) {
			return invalid
		}
	}
	return nil
}

var InstanceID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,62}$`)
