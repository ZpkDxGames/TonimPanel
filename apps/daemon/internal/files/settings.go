package files

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"sort"
	"strconv"
	"strings"
)

var defaults = map[string]string{"online-mode": "true", "motd": "A Minecraft Server", "max-players": "20", "view-distance": "10", "simulation-distance": "10", "difficulty": "easy", "gamemode": "survival", "white-list": "false", "pvp": "true", "spawn-protection": "16", "allow-flight": "false"}

var bdsDefaults = map[string]string{"server-name": "Bedrock Server", "allow-list": "true", "gamemode": "survival", "difficulty": "easy", "max-players": "10", "view-distance": "10", "tick-distance": "4", "allow-cheats": "false"}

func (j *PathJail) validateEdit(key, value string) error {
	if !j.bedrock {
		return validate(key, value)
	}
	if _, ok := bdsDefaults[key]; !ok {
		return Denied
	}
	switch key {
	case "server-name":
		if len(value) == 0 || len(value) > 100 || strings.ContainsAny(value, ";=\x00\n\r\\") || strings.TrimSpace(value) != value {
			return Invalid
		}
	case "allow-list", "allow-cheats":
		if value != "true" && value != "false" {
			return Invalid
		}
	case "view-distance", "tick-distance":
		n, e := strconv.Atoi(value)
		if e != nil || key == "view-distance" && (n < 5 || n > 32) || key == "tick-distance" && (n < 4 || n > 12) {
			return Invalid
		}
	case "gamemode":
		if value == "spectator" {
			return Invalid
		}
		return validate(key, value)
	default:
		return validate(key, value)
	}
	return nil
}
func validate(key, value string) error {
	if _, ok := defaults[key]; !ok {
		return Denied
	}
	if strings.ContainsAny(value, "\x00\r\n\\") || strings.TrimSpace(value) != value {
		return Invalid
	}
	switch key {
	case "motd":
		if len(value) > 256 {
			return Invalid
		}
	case "difficulty":
		if value != "peaceful" && value != "easy" && value != "normal" && value != "hard" {
			return Invalid
		}
	case "gamemode":
		if value != "survival" && value != "creative" && value != "adventure" && value != "spectator" {
			return Invalid
		}
	case "online-mode", "white-list", "pvp", "allow-flight":
		if value != "true" && value != "false" {
			return Invalid
		}
	default:
		n, err := strconv.Atoi(value)
		low, high := 1, 10000
		if key == "spawn-protection" {
			low = 0
		}
		if key == "view-distance" || key == "simulation-distance" {
			low, high = 3, 32
		}
		if err != nil || n < low || n > high {
			return Invalid
		}
	}
	return nil
}
func (j *PathJail) settings() (Settings, []string, error) {
	var s Settings
	b, e := read(j.root, "server.properties")
	if e != nil {
		return s, nil, e
	}
	s.Revision = fmt.Sprintf("%x", sha256.Sum256(b))
	s.Locked = []string{"server-port", "server-ip", "management-server-*"}
	fields := defaults
	if j.bedrock {
		fields = bdsDefaults
		s.Locked = []string{"server-port", "server-portv6", "enable-lan-visibility", "online-mode", "level-name"}
	}
	values := map[string]string{}
	var preserved []string
	for _, line := range strings.Split(strings.ReplaceAll(string(b), "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "!") {
			preserved = append(preserved, line)
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok || strings.ContainsAny(k, "\\: \t\f") || strings.Contains(line, "\r") || strings.HasSuffix(trimmed, "\\") {
			return s, nil, Denied
		}
		if _, allowed := fields[k]; !allowed {
			preserved = append(preserved, line)
			continue
		}
		if _, dup := values[k]; dup || j.secret != "" && strings.Contains(v, j.secret) {
			return s, nil, Denied
		}
		values[k] = v
	}
	for k, v := range fields {
		if old, ok := values[k]; ok {
			v = old
		}
		s.Entries = append(s.Entries, Property{k, v})
	}
	sort.Slice(s.Entries, func(i, k int) bool { return s.Entries[i].Key < s.Entries[k].Key })
	if j.bedrock {
		return s, preserved, nil
	}
	eula, e := read(j.root, "eula.txt")
	if e != nil && !errors.Is(e, unix.ENOENT) {
		return s, nil, e
	}
	for _, line := range strings.Split(string(eula), "\n") {
		if strings.HasPrefix(line, "eula=") {
			s.EULA = strings.TrimSpace(line) == "eula=true"
		}
	}
	return s, preserved, nil
}
func (j *PathJail) Settings() (Settings, error) { s, _, e := j.settings(); return s, e }
func (j *PathJail) Update(p Patch) error {
	changes := map[string]string{}
	for _, edit := range p.Changes {
		if j.secret != "" && strings.Contains(edit.Value, j.secret) {
			return Denied
		}
		if e := j.validateEdit(edit.Key, edit.Value); e != nil {
			return e
		}
		if _, dup := changes[edit.Key]; dup {
			return Denied
		}
		changes[edit.Key] = edit.Value
	}
	s, lines, e := j.settings()
	if e != nil {
		return e
	}
	if s.Revision != p.Revision {
		return Conflict
	}
	original, e := read(j.root, "server.properties")
	if e != nil {
		return e
	}
	if fmt.Sprintf("%x", sha256.Sum256(original)) != s.Revision {
		return Conflict
	}
	for _, item := range s.Entries {
		v, ok := changes[item.Key]
		if !ok {
			if !strings.Contains("\n"+string(original), "\n"+item.Key+"=") {
				continue
			}
			v = item.Value
		}
		lines = append(lines, item.Key+"="+v)
	}
	data := []byte(strings.Join(lines, "\n") + "\n")
	if len(data) >= TextLimit {
		return Invalid
	}
	return save(j.root, "server.properties", data)
}
func (j *PathJail) Accept(yes bool) error {
	if !yes {
		return Denied
	}
	return save(j.root, "eula.txt", []byte("eula=true\n"))
}
