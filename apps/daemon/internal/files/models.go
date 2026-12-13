package files

type Item struct {
	Name      string `json:"name"`
	Directory bool   `json:"directory"`
	Size      uint64 `json:"size"`
	Editable  bool   `json:"editable"`
}
type Listing struct {
	Entries []Item `json:"entries"`
}
type Text struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}
type Delete struct {
	Path    string `json:"path"`
	Confirm bool   `json:"confirm"`
}
type Property struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}
type Settings struct {
	Revision string     `json:"revision"`
	Entries  []Property `json:"entries"`
	Locked   []string   `json:"locked"`
	EULA     bool       `json:"eula"`
	Restart  bool       `json:"restart_required"`
}
type Patch struct {
	Revision string     `json:"revision"`
	Changes  []Property `json:"changes"`
}
type Acceptance struct {
	Accept bool `json:"accept"`
}
type Mod struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	Enabled bool   `json:"enabled"`
	Size    uint64 `json:"size"`
}
type Mods struct {
	Folder  string `json:"folder"`
	Items   []Mod  `json:"items"`
	Restart bool   `json:"restart_required"`
}
type Toggle struct {
	Name string `json:"name"`
}
type Backup struct {
	Name      string `json:"name"`
	World     string `json:"world"`
	Size      uint64 `json:"size"`
	SHA       string `json:"sha256"`
	Timestamp string `json:"timestamp"`
	Verified  string `json:"verified_at"`
}
type Backups struct {
	Items  []Backup `json:"items"`
	Worlds []string `json:"worlds"`
}
type BackupAction struct {
	Operation string `json:"operation"`
	Name      string `json:"name"`
	Confirm   string `json:"confirm_name"`
}
