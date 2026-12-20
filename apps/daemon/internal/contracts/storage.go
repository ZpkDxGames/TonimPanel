package contracts

type StorageOverview struct {
	Instances []InstanceStorage `json:"instances"`
}

type InstanceStorage struct {
	InstanceID               string          `json:"instance_id"`
	SampledAt                *string         `json:"sampled_at"`
	FilesystemAvailableBytes *uint64         `json:"filesystem_available_bytes"`
	SizeBytes                *uint64         `json:"size_bytes"`
	Worlds                   *[]WorldStorage `json:"worlds"`
}

type WorldStorage struct {
	Name      string  `json:"name"`
	SizeBytes *uint64 `json:"size_bytes"`
}
