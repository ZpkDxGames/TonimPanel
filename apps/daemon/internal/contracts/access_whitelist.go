package contracts

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

const MaxWhitelistEntries = 10000

var whitelistNickname = regexp.MustCompile(`^[A-Za-z0-9_]{1,16}$`)
var whitelistRevision = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Nicknames are deliberately separate from UUID-based authenticated identities.
func ValidWhitelistNickname(name string) bool { return whitelistNickname.MatchString(name) }

func ValidWhitelistConfig(instanceID string, names []string) bool {
	if !InstanceID.MatchString(instanceID) || len(names) == 0 || len(names) > 64 {
		return false
	}
	seen := map[string]bool{}
	for _, name := range names {
		key := strings.ToLower(name)
		if !ValidWhitelistNickname(name) || seen[key] {
			return false
		}
		seen[key] = true
	}
	return true
}

type AccessWhitelistEntry struct {
	Name      string `json:"name"`
	Protected bool   `json:"protected"`
}

type AccessWhitelistSnapshot struct {
	Available  bool                   `json:"available"`
	InstanceID *string                `json:"instance_id"`
	Revision   *string                `json:"revision"`
	Players    []AccessWhitelistEntry `json:"players"`
	Reason     *string                `json:"reason"`
}

func (v AccessWhitelistSnapshot) Validate() error {
	invalid := errors.New("invalid whitelist snapshot")
	if v.Players == nil || len(v.Players) > MaxWhitelistEntries || (v.InstanceID != nil && !InstanceID.MatchString(*v.InstanceID)) {
		return invalid
	}
	if !v.Available {
		if v.Revision != nil || len(v.Players) != 0 || v.Reason == nil || *v.Reason == "" || len(*v.Reason) > 256 || !utf8.ValidString(*v.Reason) || strings.IndexFunc(*v.Reason, unicode.IsControl) >= 0 {
			return invalid
		}
		return nil
	}
	if v.InstanceID == nil || v.Revision == nil || !whitelistRevision.MatchString(*v.Revision) || v.Reason != nil {
		return invalid
	}
	seen := map[string]bool{}
	protected := false
	for _, player := range v.Players {
		key := strings.ToLower(player.Name)
		if !ValidWhitelistNickname(player.Name) || seen[key] {
			return invalid
		}
		seen[key] = true
		protected = protected || player.Protected
	}
	if !protected {
		return invalid
	}
	return nil
}

type AccessWhitelistMutation struct {
	Operation string `json:"operation"`
	Nickname  string `json:"nickname"`
	Revision  string `json:"revision"`
	Confirm   bool   `json:"confirm"`
}

func (v AccessWhitelistMutation) Validate() error {
	if (v.Operation != "add" && v.Operation != "remove") || !ValidWhitelistNickname(v.Nickname) || !whitelistRevision.MatchString(v.Revision) || !v.Confirm {
		return errors.New("invalid whitelist mutation")
	}
	return nil
}

// Mutation requests must have one exact JSON object: duplicate keys and a
// trailing JSON value are rejected even when the last value looks valid.
func DecodeAccessWhitelistMutation(data []byte, target *AccessWhitelistMutation) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	if err := rejectDuplicatePermissionsJSON(dec, 0); err != nil {
		return errors.New("invalid whitelist mutation")
	}
	if _, err := dec.Token(); err != io.EOF {
		return errors.New("invalid whitelist mutation")
	}
	return Decode(data, target)
}
