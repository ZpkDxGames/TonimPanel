package instances

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"

	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/files"
)

var ErrWhitelistProtected = errors.New("protected whitelist nickname")

// The underlying plugin accepts one Java nickname per line, case-insensitively;
// empty lines and # comments are retained as raw bytes, not exposed or rewritten.
type nicknameLine struct {
	raw  []byte
	name string
}

type nicknameWhitelist struct {
	lines    []nicknameLine
	players  []contracts.AccessWhitelistEntry
	revision string
}

func parseNicknameWhitelist(raw []byte, protectedNames []string) (nicknameWhitelist, error) {
	v := nicknameWhitelist{players: []contracts.AccessWhitelistEntry{}}
	protected := make(map[string]bool, len(protectedNames))
	for _, n := range protectedNames {
		protected[strings.ToLower(n)] = true
	}
	seen := map[string]bool{}
	for _, rawLine := range bytes.SplitAfter(raw, []byte{'\n'}) {
		if len(rawLine) == 0 {
			continue
		}
		line := strings.TrimSuffix(string(rawLine), "\n")
		if bytes.HasSuffix(rawLine, []byte{'\r', '\n'}) {
			line = strings.TrimSuffix(line, "\r")
		}
		if strings.ContainsRune(line, '\r') {
			return v, files.Invalid
		}
		name := strings.Trim(line, " \t")
		item := nicknameLine{raw: rawLine}
		if name != "" && !strings.HasPrefix(name, "#") {
			key := strings.ToLower(name)
			if !contracts.ValidWhitelistNickname(name) || seen[key] || len(v.players) >= contracts.MaxWhitelistEntries {
				return v, files.Invalid
			}
			seen[key] = true
			item.name = name
			v.players = append(v.players, contracts.AccessWhitelistEntry{Name: name, Protected: protected[key]})
		}
		v.lines = append(v.lines, item)
	}
	// A mismatched configuration must not expose a mutating surface without its
	// intended owner protection. Fix the server file/configuration offline first.
	for key := range protected {
		if !seen[key] {
			return v, files.Conflict
		}
	}
	digest := sha256.Sum256(raw)
	v.revision = hex.EncodeToString(digest[:])
	return v, nil
}

func (v nicknameWhitelist) mutate(req contracts.AccessWhitelistMutation) ([]byte, error) {
	if req.Revision != v.revision {
		return nil, files.Conflict
	}
	found := false
	for _, player := range v.players {
		if strings.EqualFold(player.Name, req.Nickname) {
			found = true
			if req.Operation == "remove" && player.Protected {
				return nil, ErrWhitelistProtected
			}
		}
	}
	if (req.Operation == "add" && (found || len(v.players) >= contracts.MaxWhitelistEntries)) || (req.Operation == "remove" && !found) {
		return nil, files.Conflict
	}
	var next bytes.Buffer
	for _, line := range v.lines {
		if req.Operation == "remove" && strings.EqualFold(line.name, req.Nickname) {
			continue
		}
		next.Write(line.raw)
	}
	if req.Operation == "add" {
		// Use the last observed EOL style and preserve all existing
		// bytes. A final newline is inserted only if required to append a name.
		eol := []byte{'\n'}
		for _, line := range v.lines {
			if bytes.HasSuffix(line.raw, []byte{'\r', '\n'}) {
				eol = []byte{'\r', '\n'}
			} else if bytes.HasSuffix(line.raw, []byte{'\n'}) {
				eol = []byte{'\n'}
			}
		}
		if next.Len() > 0 && next.Bytes()[next.Len()-1] != '\n' {
			next.Write(eol)
		}
		next.WriteString(req.Nickname)
		next.Write(eol)
	}
	return next.Bytes(), nil
}

func whitelistResult(id string, parsed nicknameWhitelist) contracts.AccessWhitelistSnapshot {
	return contracts.AccessWhitelistSnapshot{Available: true, InstanceID: &id, Revision: &parsed.revision, Players: parsed.players}
}

func (m *Manager) AccessWhitelist(id string, protected []string) (result contracts.AccessWhitelistSnapshot, err error) {
	if !contracts.ValidWhitelistConfig(id, protected) {
		return result, files.Denied
	}
	err = m.Access(id, "", func(ws Workspace) error {
		if !ws.Proxy || ws.Bedrock {
			return files.Denied
		}
		raw, err := ws.Jail.ReadNicknameWhitelist()
		if err != nil {
			return err
		}
		parsed, err := parseNicknameWhitelist(raw, protected)
		if err != nil {
			return err
		}
		result = whitelistResult(id, parsed)
		return result.Validate()
	})
	return result, err
}

// MutateAccessWhitelist audits intent and verified outcome; no generic file edit
// is performed, and no restart/dirty flag or backend authentication is changed.
func (m *Manager) MutateAccessWhitelist(id string, protected []string, req contracts.AccessWhitelistMutation) (result contracts.AccessWhitelistSnapshot, err error) {
	if !contracts.ValidWhitelistConfig(id, protected) || req.Validate() != nil {
		return result, files.Invalid
	}
	action := "access.whitelist." + req.Operation
	target := "Nickname: " + req.Nickname
	if err = m.audit(id, action, target, "requested"); err != nil {
		return result, err
	}
	err = m.Access(id, "", func(ws Workspace) error {
		if !ws.Proxy || ws.Bedrock {
			return files.Denied
		}
		verified, e := ws.Jail.TransformNicknameWhitelist(func(before []byte) ([]byte, error) {
			parsed, e := parseNicknameWhitelist(before, protected)
			if e != nil {
				return nil, e
			}
			return parsed.mutate(req)
		})
		if e != nil {
			return e
		}
		parsed, e := parseNicknameWhitelist(verified, protected)
		if e != nil {
			return e
		}
		result = whitelistResult(id, parsed)
		return result.Validate()
	})
	outcome := "success"
	summary := target + "; access file verified"
	if err != nil {
		outcome = "failure"
		summary = target + "; change not verified"
	}
	return result, errors.Join(err, m.audit(id, action, summary, outcome))
}
